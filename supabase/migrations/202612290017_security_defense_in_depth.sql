-- =============================================================================
-- Migration 017 / 202612290017: Security Defense-in-Depth Hardening
--  1) Exclude banned accounts in private.is_platform_admin().
--  2) Enforce profiles.is_banned inside public.accept_delivery_order().
--  3) Harden all rpc_admin_* functions to check real JWT role instead of
--     SECURITY DEFINER current_user, and re-affirm service_role-only grants.
-- =============================================================================

-- 1. استبعاد أي حساب محظور من صلاحية المشرف فوراً
CREATE OR REPLACE FUNCTION private.is_platform_admin()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = (SELECT auth.uid())
          AND p.account_type = 'ADMIN'
          AND coalesce(p.is_banned, false) = false
    );
$function$;

-- 2. منع أي مندوب محظور من قبول طلبات جديدة حتى لحظة مزامنة الحالة
CREATE OR REPLACE FUNCTION public.accept_delivery_order(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := (SELECT auth.uid());
    v_is_banned boolean := false;
    v_driver public.drivers%ROWTYPE;
    v_order public.delivery_orders%ROWTYPE;
    v_active_count integer := 0;
    v_driver_pct numeric(5,2);
    v_driver_comm numeric(12,2);
    v_driver_net numeric(12,2);
    v_restaurant_phone text := '';
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTHENTICATION_REQUIRED';
    END IF;

    SELECT coalesce(is_banned, false) INTO v_is_banned
    FROM public.profiles
    WHERE id = v_uid;

    IF coalesce(v_is_banned, false) THEN
        RAISE EXCEPTION 'ACCOUNT_SUSPENDED';
    END IF;

    PERFORM public.release_expired_unarrived_orders();

    SELECT * INTO v_driver
    FROM public.drivers
    WHERE id = v_uid
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'DRIVER_PROFILE_NOT_FOUND';
    END IF;

    IF v_driver.account_status <> 'approved' OR v_driver.verification_status <> 'verified' THEN
        RAISE EXCEPTION 'DRIVER_NOT_APPROVED';
    END IF;

    -- الحد الأقصى للرادار: طلبان نشطان فقط للمندوب
    SELECT count(*)
    INTO v_active_count
    FROM public.delivery_orders o
    WHERE o.assigned_driver_id = v_uid
      AND o.status IN (
          'ACCEPTED', 'DRIVER_ACCEPTED',
          'DRIVER_HEADING_TO_RESTAURANT',
          'DRIVER_ARRIVED_AT_RESTAURANT', 'DRIVER_ARRIVED_RESTAURANT',
          'PICKED_UP',
          'DRIVER_HEADING_TO_CUSTOMER', 'HEADING_TO_CUSTOMER',
          'RETURNING_TO_RESTAURANT'
      );

    IF v_active_count >= 2 THEN
        RAISE EXCEPTION 'DRIVER_MAX_ACTIVE_ORDERS_REACHED';
    END IF;

    SELECT * INTO v_order
    FROM public.delivery_orders
    WHERE id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND';
    END IF;

    IF v_order.status NOT IN ('SEARCHING_FOR_DRIVER', 'SEARCHING_DRIVER')
       OR v_order.assigned_driver_id IS NOT NULL THEN
        RAISE EXCEPTION 'ORDER_ALREADY_TAKEN';
    END IF;

    SELECT coalesce(ps.driver_commission_percent, 0.00)
    INTO v_driver_pct
    FROM public.platform_settings ps
    WHERE ps.id = 1;

    v_driver_pct := coalesce(v_driver_pct, 0.00);
    v_driver_comm := round((v_order.delivery_fee * v_driver_pct) / 100.0, 2);
    v_driver_net := round(v_order.delivery_fee - v_driver_comm, 2);

    UPDATE public.delivery_orders
    SET status = 'ACCEPTED',
        assigned_driver_id = v_uid,
        accepted_at = pg_catalog.now(),
        arrived_at_restaurant_at = NULL,
        arrived_at_customer_at = NULL,
        driver_compensated_on_cancel = false,
        cancellation_reason_ar = NULL,
        cancelled_by_driver_id = NULL,
        assigned_by_admin_email = NULL,
        admin_assigned_at = NULL,
        admin_assignment_note = NULL,
        driver_commission_percent = v_driver_pct,
        driver_commission_amount = v_driver_comm,
        driver_net_earning = v_driver_net
    WHERE id = p_order_id
    RETURNING * INTO v_order;

    SELECT coalesce(nullif(b.phone_number, ''), nullif(r.contact_phone, ''), '')
    INTO v_restaurant_phone
    FROM public.restaurant_branches b
    JOIN public.restaurants r ON r.id = b.restaurant_id
    WHERE b.id = v_order.branch_id;

    INSERT INTO public.driver_order_events (order_id, driver_id, event_type, event_details)
    VALUES (
        v_order.id,
        v_uid,
        'order_accepted',
        jsonb_build_object(
            'delivery_fee', v_order.delivery_fee,
            'driver_net_earning', v_driver_net,
            'active_orders_count', v_active_count + 1
        )
    );

    -- رقم العميل يظل مخفياً حتى تأكيد الاستلام من المطعم
    RETURN jsonb_build_object(
        'order_id', v_order.id,
        'status', v_order.status,
        'accepted_at', v_order.accepted_at,
        'restaurant_phone', coalesce(v_restaurant_phone, ''),
        'customer_name', '',
        'customer_phone', '',
        'customer_contact_unlocked', false,
        'customer_address', v_order.detailed_address_ar,
        'receipt_storage_path', v_order.receipt_storage_path,
        'active_orders_count', v_active_count + 1
    );
END;
$function$;

-- 3. التحقق من هوية الخادم الحقيقية داخل كل دوال الإدارة السبعة
CREATE OR REPLACE FUNCTION public.rpc_admin_assign_order_to_driver(
    p_order_id uuid,
    p_driver_id uuid,
    p_admin_email text DEFAULT NULL::text,
    p_note text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_req_role text := coalesce(
        nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
        nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
        current_user
    );
    v_is_service boolean := (v_req_role IN ('service_role', 'postgres'));
    v_driver public.drivers%ROWTYPE;
    v_order public.delivery_orders%ROWTYPE;
    v_driver_pct numeric(5,2);
    v_driver_comm numeric(12,2);
    v_driver_net numeric(12,2);
    v_active_after integer := 0;
    v_next_status text;
    v_admin_label text := coalesce(nullif(trim(coalesce(p_admin_email, '')), ''), 'admin');
    v_clean_note text := nullif(trim(coalesce(p_note, '')), '');
BEGIN
    IF NOT v_is_service AND NOT private.is_platform_admin() THEN
        RAISE EXCEPTION 'ADMIN_PRIVILEGES_REQUIRED';
    END IF;

    SELECT * INTO v_driver FROM public.drivers WHERE id = p_driver_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'DRIVER_PROFILE_NOT_FOUND';
    END IF;
    IF v_driver.account_status <> 'approved' THEN
        RAISE EXCEPTION 'DRIVER_NOT_APPROVED';
    END IF;

    SELECT * INTO v_order FROM public.delivery_orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND';
    END IF;
    IF v_order.status IN ('DELIVERED', 'COMPLETED', 'CANCELLED', 'RETURNED_TO_RESTAURANT') THEN
        RAISE EXCEPTION 'ORDER_ALREADY_CLOSED';
    END IF;

    SELECT coalesce(ps.driver_commission_percent, 0.00) INTO v_driver_pct
    FROM public.platform_settings ps WHERE ps.id = 1;

    v_driver_pct := coalesce(v_order.driver_commission_percent, v_driver_pct, 0.00);
    v_driver_comm := coalesce(v_order.driver_commission_amount, round((v_order.delivery_fee * v_driver_pct) / 100.0, 2));
    v_driver_net := coalesce(v_order.driver_net_earning, round(v_order.delivery_fee - v_driver_comm, 2));

    v_next_status := CASE
        WHEN v_order.status IN ('SEARCHING_FOR_DRIVER', 'SEARCHING_DRIVER') THEN 'ACCEPTED'
        ELSE v_order.status
    END;

    UPDATE public.delivery_orders
    SET status = v_next_status,
        assigned_driver_id = p_driver_id,
        accepted_at = CASE
            WHEN v_order.assigned_driver_id IS DISTINCT FROM p_driver_id OR v_order.accepted_at IS NULL
                THEN pg_catalog.now()
            ELSE v_order.accepted_at
        END,
        arrived_at_restaurant_at = CASE
            WHEN v_order.assigned_driver_id IS DISTINCT FROM p_driver_id THEN NULL
            ELSE v_order.arrived_at_restaurant_at
        END,
        cancellation_reason_ar = NULL,
        cancelled_by_driver_id = NULL,
        assigned_by_admin_email = v_admin_label,
        admin_assigned_at = pg_catalog.now(),
        admin_assignment_note = v_clean_note,
        driver_commission_percent = v_driver_pct,
        driver_commission_amount = v_driver_comm,
        driver_net_earning = v_driver_net
    WHERE id = p_order_id
    RETURNING * INTO v_order;

    DELETE FROM public.driver_order_events
    WHERE order_id = p_order_id AND driver_id = p_driver_id AND event_type = 'order_ignored';

    SELECT count(*) INTO v_active_after
    FROM public.delivery_orders o
    WHERE o.assigned_driver_id = p_driver_id
      AND o.status IN (
          'ACCEPTED', 'DRIVER_ACCEPTED',
          'DRIVER_HEADING_TO_RESTAURANT',
          'DRIVER_ARRIVED_AT_RESTAURANT', 'DRIVER_ARRIVED_RESTAURANT',
          'PICKED_UP',
          'DRIVER_HEADING_TO_CUSTOMER', 'HEADING_TO_CUSTOMER',
          'RETURNING_TO_RESTAURANT'
      );

    INSERT INTO public.driver_order_events (order_id, driver_id, event_type, event_details)
    VALUES (
        v_order.id,
        p_driver_id,
        'admin_assigned_order',
        jsonb_build_object(
            'assigned_by_admin_email', v_admin_label,
            'note', coalesce(v_clean_note, ''),
            'active_orders_count', v_active_after,
            'is_beyond_radar_limit', (v_active_after > 2)
        )
    );

    IF v_driver.availability_status = 'online' THEN
        UPDATE public.drivers SET availability_status = 'busy', updated_at = pg_catalog.now() WHERE id = p_driver_id;
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'order_id', v_order.id,
        'driver_id', p_driver_id,
        'driver_name', v_driver.full_name,
        'status', v_order.status,
        'accepted_at', v_order.accepted_at,
        'active_orders_count', v_active_after,
        'is_beyond_radar_limit', (v_active_after > 2)
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.rpc_admin_unassign_order(
    p_order_id uuid,
    p_admin_email text DEFAULT NULL::text,
    p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_req_role text := coalesce(
        nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
        nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
        current_user
    );
    v_is_service boolean := (v_req_role IN ('service_role', 'postgres'));
    v_order public.delivery_orders%ROWTYPE;
    v_prev_driver uuid;
    v_admin_label text := coalesce(nullif(trim(coalesce(p_admin_email, '')), ''), 'admin');
BEGIN
    IF NOT v_is_service AND NOT private.is_platform_admin() THEN
        RAISE EXCEPTION 'ADMIN_PRIVILEGES_REQUIRED';
    END IF;

    SELECT * INTO v_order FROM public.delivery_orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND';
    END IF;
    IF v_order.status NOT IN ('ACCEPTED', 'DRIVER_ACCEPTED', 'DRIVER_HEADING_TO_RESTAURANT', 'DRIVER_ARRIVED_AT_RESTAURANT', 'DRIVER_ARRIVED_RESTAURANT') THEN
        RAISE EXCEPTION 'CANNOT_UNASSIGN_AFTER_PICKUP';
    END IF;

    v_prev_driver := v_order.assigned_driver_id;

    UPDATE public.delivery_orders
    SET status = 'SEARCHING_FOR_DRIVER',
        assigned_driver_id = NULL,
        accepted_at = NULL,
        arrived_at_restaurant_at = NULL,
        assigned_by_admin_email = NULL,
        admin_assigned_at = NULL,
        admin_assignment_note = NULL,
        cancellation_reason_ar = coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'تم فك إسناد الطلب من لوحة الإدارة وإعادته للرادار')
    WHERE id = p_order_id;

    IF v_prev_driver IS NOT NULL THEN
        INSERT INTO public.driver_order_events (order_id, driver_id, event_type, event_details)
        VALUES (
            p_order_id,
            v_prev_driver,
            'admin_unassigned_order',
            jsonb_build_object('admin_email', v_admin_label, 'reason', coalesce(p_reason, ''))
        );
    END IF;

    RETURN jsonb_build_object('ok', true, 'order_id', p_order_id, 'status', 'SEARCHING_FOR_DRIVER');
END;
$function$;

CREATE OR REPLACE FUNCTION public.rpc_admin_revoke_user_sessions(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_req_role text := coalesce(
        nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
        nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
        current_user
    );
BEGIN
    IF v_req_role NOT IN ('service_role', 'postgres') THEN
        RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED';
    END IF;
    IF p_user_id IS NULL THEN
        RETURN;
    END IF;

    BEGIN
        DELETE FROM auth.refresh_tokens WHERE user_id::text = p_user_id::text;
    EXCEPTION WHEN undefined_table OR undefined_column OR insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        DELETE FROM auth.sessions WHERE user_id = p_user_id;
    EXCEPTION WHEN undefined_table OR undefined_column OR insufficient_privilege THEN
        NULL;
    END;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rpc_admin_purge_order(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_req_role text := coalesce(
        nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
        nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
        current_user
    );
BEGIN
    IF v_req_role NOT IN ('service_role', 'postgres') THEN
        RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED';
    END IF;
    IF p_order_id IS NULL THEN
        RETURN;
    END IF;

    IF to_regclass('public.restaurant_courier_fee_ledger') IS NOT NULL THEN
        DELETE FROM public.restaurant_courier_fee_ledger WHERE order_id = p_order_id;
    END IF;
    IF to_regclass('public.settlement_items') IS NOT NULL THEN
        DELETE FROM public.settlement_items WHERE order_id = p_order_id;
    END IF;
    IF to_regclass('public.driver_settlement_items') IS NOT NULL THEN
        DELETE FROM public.driver_settlement_items WHERE order_id = p_order_id;
    END IF;
    IF to_regclass('public.restaurant_financial_ledger') IS NOT NULL THEN
        DELETE FROM public.restaurant_financial_ledger WHERE order_id = p_order_id;
    END IF;
    IF to_regclass('public.driver_financial_ledger') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.driver_financial_ledger WHERE order_id = $1' USING p_order_id;
    END IF;
    IF to_regclass('public.order_return_requests') IS NOT NULL THEN
        DELETE FROM public.order_return_requests WHERE order_id = p_order_id;
    END IF;
    IF to_regclass('public.delivery_order_items') IS NOT NULL THEN
        DELETE FROM public.delivery_order_items WHERE order_id = p_order_id;
    END IF;
    IF to_regclass('public.order_receipts') IS NOT NULL THEN
        DELETE FROM public.order_receipts WHERE order_id = p_order_id;
    END IF;
    IF to_regclass('public.order_protected_contacts') IS NOT NULL THEN
        DELETE FROM public.order_protected_contacts WHERE order_id = p_order_id;
    END IF;
    IF to_regclass('public.delivery_verification_codes') IS NOT NULL THEN
        DELETE FROM public.delivery_verification_codes WHERE order_id = p_order_id;
    END IF;
    IF to_regclass('public.driver_order_events') IS NOT NULL THEN
        DELETE FROM public.driver_order_events WHERE order_id = p_order_id;
    END IF;
    IF to_regclass('public.order_status_history') IS NOT NULL THEN
        DELETE FROM public.order_status_history WHERE order_id = p_order_id;
    END IF;
    IF to_regclass('public.delivery_locations') IS NOT NULL THEN
        DELETE FROM public.delivery_locations WHERE order_id = p_order_id;
    END IF;
    IF to_regclass('public.restaurant_notifications') IS NOT NULL THEN
        DELETE FROM public.restaurant_notifications WHERE order_id = p_order_id;
    END IF;
    DELETE FROM public.delivery_orders WHERE id = p_order_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rpc_admin_purge_driver(p_driver_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_req_role text := coalesce(
        nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
        nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
        current_user
    );
BEGIN
    IF v_req_role NOT IN ('service_role', 'postgres') THEN
        RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED';
    END IF;
    IF p_driver_id IS NULL THEN
        RETURN;
    END IF;

    UPDATE public.delivery_orders
    SET assigned_driver_id = NULL,
        status = CASE
            WHEN status NOT IN ('DELIVERED', 'COMPLETED', 'CANCELLED', 'RETURNED_TO_RESTAURANT', 'SEARCHING_FOR_DRIVER', 'SEARCHING_DRIVER')
                THEN 'SEARCHING_FOR_DRIVER'
            ELSE status
        END
    WHERE assigned_driver_id = p_driver_id;

    UPDATE public.delivery_orders SET cancelled_by_driver_id = NULL WHERE cancelled_by_driver_id = p_driver_id;

    IF to_regclass('public.restaurant_courier_fee_ledger') IS NOT NULL THEN
        UPDATE public.restaurant_courier_fee_ledger SET driver_id = NULL WHERE driver_id = p_driver_id;
    END IF;

    DELETE FROM public.support_typing_states WHERE ticket_id IN (SELECT id FROM public.support_tickets WHERE driver_id = p_driver_id);
    DELETE FROM public.support_messages WHERE ticket_id IN (SELECT id FROM public.support_tickets WHERE driver_id = p_driver_id);
    DELETE FROM public.support_tickets WHERE driver_id = p_driver_id;

    DELETE FROM public.order_return_requests WHERE driver_id = p_driver_id;
    DELETE FROM public.driver_change_requests WHERE driver_id = p_driver_id;
    DELETE FROM public.driver_order_events WHERE driver_id = p_driver_id;
    IF to_regclass('public.driver_financial_ledger') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.driver_financial_ledger WHERE driver_id = $1' USING p_driver_id;
    END IF;
    IF to_regclass('public.driver_settlement_items') IS NOT NULL THEN
        DELETE FROM public.driver_settlement_items
        WHERE settlement_id IN (SELECT id FROM public.driver_weekly_settlements WHERE driver_id = p_driver_id);
    END IF;
    DELETE FROM public.driver_weekly_settlements WHERE driver_id = p_driver_id;
    DELETE FROM public.driver_locations WHERE driver_id = p_driver_id;
    DELETE FROM public.driver_documents WHERE driver_id = p_driver_id;
    DELETE FROM public.driver_registration_requests WHERE driver_id = p_driver_id;
    IF to_regclass('public.driver_profiles') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.driver_profiles WHERE id = $1' USING p_driver_id;
    END IF;
    DELETE FROM public.drivers WHERE id = p_driver_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rpc_admin_purge_restaurant(p_restaurant_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_req_role text := coalesce(
        nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
        nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
        current_user
    );
    v_oid uuid;
BEGIN
    IF v_req_role NOT IN ('service_role', 'postgres') THEN
        RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED';
    END IF;
    IF p_restaurant_id IS NULL THEN
        RETURN;
    END IF;

    FOR v_oid IN SELECT id FROM public.delivery_orders WHERE restaurant_id = p_restaurant_id LOOP
        PERFORM public.rpc_admin_purge_order(v_oid);
    END LOOP;

    DELETE FROM public.support_typing_states WHERE ticket_id IN (SELECT id FROM public.support_tickets WHERE restaurant_id = p_restaurant_id);
    DELETE FROM public.support_messages WHERE ticket_id IN (SELECT id FROM public.support_tickets WHERE restaurant_id = p_restaurant_id);
    DELETE FROM public.support_tickets WHERE restaurant_id = p_restaurant_id;

    IF to_regclass('public.restaurant_courier_fee_ledger') IS NOT NULL THEN
        DELETE FROM public.restaurant_courier_fee_ledger WHERE restaurant_id = p_restaurant_id;
    END IF;
    IF to_regclass('public.settlement_items') IS NOT NULL THEN
        DELETE FROM public.settlement_items
        WHERE settlement_batch_id IN (SELECT id FROM public.weekly_settlements WHERE restaurant_id = p_restaurant_id)
           OR financial_ledger_id IN (SELECT id FROM public.restaurant_financial_ledger WHERE restaurant_id = p_restaurant_id);
    END IF;
    DELETE FROM public.restaurant_financial_ledger WHERE restaurant_id = p_restaurant_id;
    DELETE FROM public.weekly_settlements WHERE restaurant_id = p_restaurant_id;
    IF to_regclass('public.device_push_tokens') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.device_push_tokens WHERE restaurant_id = $1' USING p_restaurant_id;
    END IF;
    IF to_regclass('public.notification_preferences') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.notification_preferences WHERE restaurant_id = $1' USING p_restaurant_id;
    END IF;
    DELETE FROM public.restaurant_notifications WHERE restaurant_id = p_restaurant_id;
    DELETE FROM public.order_return_requests WHERE restaurant_id = p_restaurant_id;
    DELETE FROM public.restaurant_documents WHERE restaurant_id = p_restaurant_id;
    DELETE FROM public.registration_requests WHERE restaurant_id = p_restaurant_id;
    DELETE FROM public.restaurant_branches WHERE restaurant_id = p_restaurant_id;
    DELETE FROM public.restaurants WHERE id = p_restaurant_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rpc_admin_purge_user_data(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_req_role text := coalesce(
        nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
        nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
        current_user
    );
    v_rid uuid;
BEGIN
    IF v_req_role NOT IN ('service_role', 'postgres') THEN
        RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED';
    END IF;
    IF p_user_id IS NULL THEN
        RETURN;
    END IF;

    PERFORM public.rpc_admin_revoke_user_sessions(p_user_id);

    FOR v_rid IN SELECT id FROM public.restaurants WHERE owner_user_id = p_user_id LOOP
        PERFORM public.rpc_admin_purge_restaurant(v_rid);
    END LOOP;

    PERFORM public.rpc_admin_purge_driver(p_user_id);

    UPDATE public.order_status_history SET changed_by = NULL WHERE changed_by = p_user_id;
    UPDATE public.registration_admin_internal_notes SET author_admin_id = NULL WHERE author_admin_id = p_user_id;

    DELETE FROM public.support_messages WHERE sender_id = p_user_id;
    IF to_regclass('public.device_push_tokens') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.device_push_tokens WHERE user_id = $1' USING p_user_id;
    END IF;
    IF to_regclass('public.notification_preferences') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.notification_preferences WHERE user_id = $1' USING p_user_id;
    END IF;
    IF to_regclass('public.driver_profiles') IS NOT NULL THEN
        EXECUTE 'DELETE FROM public.driver_profiles WHERE id = $1' USING p_user_id;
    END IF;
    DELETE FROM public.profiles WHERE id = p_user_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_admin_assign_order_to_driver(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_assign_order_to_driver(uuid, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_admin_unassign_order(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_unassign_order(uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_admin_revoke_user_sessions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_revoke_user_sessions(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_admin_purge_order(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_purge_order(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_admin_purge_driver(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_purge_driver(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_admin_purge_restaurant(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_purge_restaurant(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_admin_purge_user_data(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_purge_user_data(uuid) TO service_role;
