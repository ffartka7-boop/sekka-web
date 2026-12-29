-- =============================================================================
-- Migration 020 / 202612290020: Stabilize Order Cancellation & Full Trip Lifecycle
--
-- Fixes & guarantees:
-- 1. Ensures table tampering guard triggers (`prevent_order_tampering_by_restaurant`,
--    `prevent_restaurant_self_approval`, `private.guard_driver_restricted_columns`,
--    `protect_profile_account_type`) run as SECURITY INVOKER checking `current_user`,
--    so direct client writes via PostgREST remain 100% blocked while authorized
--    SECURITY DEFINER RPCs (`rpc_restaurant_cancel_order`, `accept_delivery_order`,
--    `update_delivery_order_status`, `confirm_order_pickup_with_proof`,
--    `complete_delivery_with_proof`, `cancel_order_before_restaurant`,
--    `initiate_order_return_to_restaurant`, `confirm_order_return_with_code`)
--    ALWAYS succeed cleanly without false tampering errors.
-- 2. Upgrades `rpc_restaurant_cancel_order` to be:
--    - Idempotent if the order is already CANCELLED or RETURNING_TO_RESTAURANT
--      (preventing errors on double-tap or slow-network retries).
--    - Consistent in JSON return payload: includes BOTH `return_code` and
--      `return_code_plain` so every client version reads the 4-digit return code.
--    - Complete in side effects: records `driver_order_events` when cancelling a
--      driver-assigned pre-pickup order and creates a `restaurant_notifications`
--      entry with the 4-digit return code on post-pickup cancellation.
-- 3. Upgrades `enforce_delivery_order_transition` to log `cancellation_reason_ar`
--    in `order_status_history` when transitioning to `CANCELLED`.
-- 4. Refines `fn_notify_driver_on_order_change` so pre-pickup cancellations tell
--    the driver clearly that the order was cancelled before pickup (no return
--    needed), while post-pickup returns use the dedicated return notification.
-- =============================================================================

-- 1. Keep tampering guards SECURITY INVOKER with `current_user` check
--    (Direct PostgREST client calls run as `authenticated`/`anon` -> BLOCKED;
--     authorized SECURITY DEFINER RPCs run as `postgres` -> ALLOWED).
CREATE OR REPLACE FUNCTION public.prevent_order_tampering_by_restaurant()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF current_user IN ('authenticated', 'anon') THEN
        IF NEW.restaurant_id IS DISTINCT FROM OLD.restaurant_id THEN
            RAISE EXCEPTION 'Order restaurant ownership cannot be changed';
        END IF;
        IF NEW.assigned_driver_id IS DISTINCT FROM OLD.assigned_driver_id THEN
            RAISE EXCEPTION 'Restaurant cannot assign or change the driver';
        END IF;
        IF NEW.status IS DISTINCT FROM OLD.status THEN
            RAISE EXCEPTION 'Protected order status can only be changed through authorized backend operations';
        END IF;
        IF NEW.invoice_total IS DISTINCT FROM OLD.invoice_total THEN
            RAISE EXCEPTION 'Invoice total cannot be altered silently after publication';
        END IF;
        IF NEW.receipt_storage_path IS DISTINCT FROM OLD.receipt_storage_path THEN
            RAISE EXCEPTION 'Receipt attachment cannot be replaced after publication';
        END IF;
        IF NEW.driver_commission_percent IS DISTINCT FROM OLD.driver_commission_percent
           OR NEW.driver_commission_amount IS DISTINCT FROM OLD.driver_commission_amount
           OR NEW.driver_net_earning IS DISTINCT FROM OLD.driver_net_earning THEN
            RAISE EXCEPTION 'Order financial earnings cannot be modified by clients';
        END IF;
        IF NEW.delivery_fee IS DISTINCT FROM OLD.delivery_fee
           AND (OLD.delivery_fee_locked_at IS NOT NULL OR OLD.assigned_driver_id IS NOT NULL) THEN
            RAISE EXCEPTION 'Delivery fee cannot be changed after a driver accepts the order';
        END IF;
    END IF;
    NEW.updated_at := pg_catalog.now();
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_restaurant_self_approval()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF current_user IN ('authenticated', 'anon') THEN
        IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id THEN
            RAISE EXCEPTION 'Restaurant ownership cannot be changed by the user';
        END IF;
        IF NEW.verification_status IS DISTINCT FROM OLD.verification_status THEN
            RAISE EXCEPTION 'Verification status can only be changed by platform administration';
        END IF;
        IF NEW.allow_resubmission IS DISTINCT FROM OLD.allow_resubmission THEN
            RAISE EXCEPTION 'Resubmission permission can only be changed by platform administration';
        END IF;
        IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
            RAISE EXCEPTION 'Account active flag can only be changed by platform administration';
        END IF;
    END IF;
    NEW.updated_at := pg_catalog.now();
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_driver_restricted_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF current_user IN ('authenticated', 'anon') AND NOT private.is_platform_admin() THEN
        IF NEW.id IS DISTINCT FROM OLD.id THEN
            RAISE EXCEPTION 'DRIVER_ID_IMMUTABLE';
        END IF;
        IF NEW.driver_code IS DISTINCT FROM OLD.driver_code THEN
            RAISE EXCEPTION 'DRIVER_CODE_IMMUTABLE';
        END IF;
        IF NEW.account_status IS DISTINCT FROM OLD.account_status THEN
            RAISE EXCEPTION 'DRIVER_ACCOUNT_STATUS_RESTRICTED';
        END IF;
        IF NEW.verification_status IS DISTINCT FROM OLD.verification_status THEN
            RAISE EXCEPTION 'DRIVER_VERIFICATION_STATUS_RESTRICTED';
        END IF;
        IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
            RAISE EXCEPTION 'CREATED_AT_IMMUTABLE';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_profile_account_type()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF current_user IN ('authenticated', 'anon') THEN
        IF NEW.account_type IS DISTINCT FROM OLD.account_type THEN
            RAISE EXCEPTION 'account_type cannot be modified by the user';
        END IF;
        IF NEW.id IS DISTINCT FROM OLD.id THEN
            RAISE EXCEPTION 'profile id cannot be changed';
        END IF;
        IF NEW.is_banned IS DISTINCT FROM OLD.is_banned
           OR NEW.banned_at IS DISTINCT FROM OLD.banned_at
           OR NEW.ban_reason_ar IS DISTINCT FROM OLD.ban_reason_ar
           OR NEW.force_logout_after IS DISTINCT FROM OLD.force_logout_after THEN
            RAISE EXCEPTION 'ban state cannot be modified by the user';
        END IF;
    END IF;
    NEW.updated_at := pg_catalog.now();
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_order_tampering_by_restaurant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_restaurant_self_approval() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.guard_driver_restricted_columns() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_profile_account_type() FROM PUBLIC, anon, authenticated;

-- 2. Record cancellation reason cleanly in order_status_history on CANCELLED
CREATE OR REPLACE FUNCTION public.enforce_delivery_order_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
    v_old text := CASE old.status
        WHEN 'SEARCHING_DRIVER' THEN 'SEARCHING_FOR_DRIVER'
        WHEN 'DRIVER_ACCEPTED' THEN 'ACCEPTED'
        WHEN 'DRIVER_ARRIVED_RESTAURANT' THEN 'DRIVER_ARRIVED_AT_RESTAURANT'
        WHEN 'HEADING_TO_CUSTOMER' THEN 'DRIVER_HEADING_TO_CUSTOMER'
        ELSE old.status
    END;
    v_new text := CASE new.status
        WHEN 'SEARCHING_DRIVER' THEN 'SEARCHING_FOR_DRIVER'
        WHEN 'DRIVER_ACCEPTED' THEN 'ACCEPTED'
        WHEN 'DRIVER_ARRIVED_RESTAURANT' THEN 'DRIVER_ARRIVED_AT_RESTAURANT'
        WHEN 'HEADING_TO_CUSTOMER' THEN 'DRIVER_HEADING_TO_CUSTOMER'
        ELSE new.status
    END;
    v_rate numeric(5,2);
    v_commission numeric(12,2);
BEGIN
    IF v_old = v_new THEN
        RETURN new;
    END IF;

    IF NOT (
        (v_old = 'SEARCHING_FOR_DRIVER' AND v_new IN ('ACCEPTED', 'CANCELLED')) OR
        (v_old = 'ACCEPTED' AND v_new IN ('DRIVER_HEADING_TO_RESTAURANT', 'DRIVER_ARRIVED_AT_RESTAURANT', 'SEARCHING_FOR_DRIVER', 'CANCELLED')) OR
        (v_old = 'DRIVER_HEADING_TO_RESTAURANT' AND v_new IN ('DRIVER_ARRIVED_AT_RESTAURANT', 'SEARCHING_FOR_DRIVER', 'CANCELLED')) OR
        (v_old = 'DRIVER_ARRIVED_AT_RESTAURANT' AND v_new IN ('PICKED_UP', 'DRIVER_HEADING_TO_CUSTOMER', 'SEARCHING_FOR_DRIVER', 'CANCELLED')) OR
        (v_old = 'PICKED_UP' AND v_new IN ('DRIVER_HEADING_TO_CUSTOMER', 'DELIVERED', 'RETURNING_TO_RESTAURANT')) OR
        (v_old = 'DRIVER_HEADING_TO_CUSTOMER' AND v_new IN ('DELIVERED', 'RETURNING_TO_RESTAURANT')) OR
        (v_old = 'RETURNING_TO_RESTAURANT' AND v_new = 'RETURNED_TO_RESTAURANT') OR
        (v_old = 'DELIVERED' AND v_new = 'COMPLETED')
    ) THEN
        RAISE EXCEPTION 'Invalid order status transition from % to %', old.status, new.status;
    END IF;

    -- Lock delivery fee permanently once a driver accepts
    IF v_new = 'ACCEPTED' AND new.delivery_fee_locked_at IS NULL THEN
        new.delivery_fee_locked_at := now();
    END IF;

    -- Record restaurant arrival timestamp automatically
    IF v_new = 'DRIVER_ARRIVED_AT_RESTAURANT' AND new.arrived_at_restaurant_at IS NULL THEN
        new.arrived_at_restaurant_at := now();
    END IF;

    -- Append status history event with accurate Arabic note
    INSERT INTO public.order_status_history (order_id, status, changed_by, note_ar)
    VALUES (
        new.id,
        v_new,
        (SELECT auth.uid()),
        CASE
            WHEN v_new = 'SEARCHING_FOR_DRIVER' AND v_old IN ('ACCEPTED', 'DRIVER_HEADING_TO_RESTAURANT', 'DRIVER_ARRIVED_AT_RESTAURANT')
                THEN coalesce(nullif(trim(coalesce(new.cancellation_reason_ar, '')), ''), 'إعادة الطلب للرادار لاختيار مندوب آخر')
            WHEN v_new = 'CANCELLED'
                THEN coalesce(nullif(trim(coalesce(new.cancellation_reason_ar, '')), ''), 'تم إلغاء الطلب من المطعم')
            WHEN v_new = 'RETURNING_TO_RESTAURANT'
                THEN coalesce(nullif(trim(coalesce(new.cancellation_reason_ar, '')), ''), 'جاري إرجاع الطلب للفرع')
            ELSE NULL
        END
    );

    -- Create/update restaurant commission ledger strictly on PICKED_UP (or direct DRIVER_HEADING_TO_CUSTOMER on pickup proof)
    IF v_new IN ('PICKED_UP', 'DRIVER_HEADING_TO_CUSTOMER')
       AND v_old IN ('DRIVER_ARRIVED_AT_RESTAURANT', 'DRIVER_HEADING_TO_RESTAURANT', 'ACCEPTED') THEN
        SELECT restaurant_commission_percent
        INTO v_rate
        FROM public.platform_settings
        WHERE id = 1;

        IF v_rate IS NOT NULL THEN
            v_commission := round(new.invoice_total * (v_rate / 100.0), 2);
        ELSE
            v_commission := NULL;
        END IF;

        INSERT INTO public.restaurant_financial_ledger (
            order_id, restaurant_id, invoice_total, delivery_fee,
            commission_rate_percent, commission_amount,
            commission_status, settlement_status
        )
        VALUES (
            new.id, new.restaurant_id, new.invoice_total, new.delivery_fee,
            v_rate, v_commission, 'DUE', 'OPEN'
        )
        ON CONFLICT (order_id) DO UPDATE SET
            commission_rate_percent = excluded.commission_rate_percent,
            commission_amount = excluded.commission_amount,
            commission_status = 'DUE',
            updated_at = now()
        WHERE public.restaurant_financial_ledger.commission_status = 'NOT_YET_DUE';
    ELSIF v_new IN ('CANCELLED', 'RETURNED_TO_RESTAURANT') THEN
        UPDATE public.restaurant_financial_ledger
        SET commission_status = 'CANCELLED',
            updated_at = now()
        WHERE order_id = new.id
          AND settlement_status = 'OPEN';
    END IF;

    new.updated_at := now();
    RETURN new;
END;
$$;

-- 3. Clear driver notification wording for pre-pickup cancellations
CREATE OR REPLACE FUNCTION public.fn_notify_driver_on_order_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
    v_ref text;
    v_rest_name text;
    v_fee numeric;
    v_cancel_body text;
BEGIN
    v_ref := coalesce(nullif(NEW.order_reference_number, ''), '#' || coalesce(NEW.order_number::text, left(NEW.id::text, 6)));
    v_fee := coalesce(NEW.delivery_fee, 0);

    SELECT coalesce(r.name_ar, 'المطعم')
    INTO v_rest_name
    FROM public.restaurants r
    WHERE r.id = NEW.restaurant_id;

    -- Case 1: Order newly assigned to a driver
    IF NEW.assigned_driver_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR OLD.assigned_driver_id IS DISTINCT FROM NEW.assigned_driver_id) THEN
        INSERT INTO public.driver_notifications (
            driver_id, order_id, notification_type, title_ar, body_ar,
            related_entity_id, related_entity_type, event_dedupe_key
        ) VALUES (
            NEW.assigned_driver_id,
            NEW.id,
            'ORDER_ASSIGNED',
            'تم تعيين طلب جديد لك (' || v_ref || ')',
            'استلم الطلب من ' || coalesce(v_rest_name, 'المطعم') || ' — أجرة التوصيل ' || round(v_fee)::text || ' ج.م.',
            NEW.id,
            'ORDER',
            'drv_order_assigned_' || NEW.id::text || '_' || NEW.assigned_driver_id::text
        ) ON CONFLICT (event_dedupe_key) DO NOTHING;
    END IF;

    -- Case 2: Assigned order cancelled before pickup
    IF NEW.assigned_driver_id IS NOT NULL
       AND TG_OP = 'UPDATE'
       AND NEW.status = 'CANCELLED'
       AND OLD.status IS DISTINCT FROM 'CANCELLED' THEN
        v_cancel_body := 'ألغى ' || coalesce(v_rest_name, 'المطعم') || ' الطلب قبل الاستلام';
        IF nullif(trim(coalesce(NEW.cancellation_reason_ar, '')), '') IS NOT NULL THEN
            v_cancel_body := v_cancel_body || ' — السبب: ' || trim(NEW.cancellation_reason_ar);
        END IF;
        v_cancel_body := v_cancel_body || '. يمكنك قبول طلبات جديدة من الرادار الآن.';

        INSERT INTO public.driver_notifications (
            driver_id, order_id, notification_type, title_ar, body_ar,
            related_entity_id, related_entity_type, event_dedupe_key
        ) VALUES (
            NEW.assigned_driver_id,
            NEW.id,
            'ORDER_CANCELLED',
            'تم إلغاء الطلب (' || v_ref || ')',
            v_cancel_body,
            NEW.id,
            'ORDER',
            'drv_order_cancelled_' || NEW.id::text || '_' || NEW.assigned_driver_id::text
        ) ON CONFLICT (event_dedupe_key) DO NOTHING;
    END IF;

    -- Case 3: Order delivered / completed
    IF NEW.assigned_driver_id IS NOT NULL
       AND TG_OP = 'UPDATE'
       AND NEW.status IN ('DELIVERED', 'COMPLETED')
       AND OLD.status NOT IN ('DELIVERED', 'COMPLETED') THEN
        INSERT INTO public.driver_notifications (
            driver_id, order_id, notification_type, title_ar, body_ar,
            related_entity_id, related_entity_type, event_dedupe_key
        ) VALUES (
            NEW.assigned_driver_id,
            NEW.id,
            'ORDER_DELIVERED',
            'تم تسليم الطلب بنجاح (' || v_ref || ')',
            'أحسنت! تم إغلاق الطلب وتسجيل مستحقاتك في محفظتك.',
            NEW.id,
            'ORDER',
            'drv_order_delivered_' || NEW.id::text || '_' || NEW.assigned_driver_id::text
        ) ON CONFLICT (event_dedupe_key) DO NOTHING;
    END IF;

    RETURN NEW;
END;
$$;

-- 4. Bulletproof, idempotent `rpc_restaurant_cancel_order`
CREATE OR REPLACE FUNCTION public.rpc_restaurant_cancel_order(
    p_order_id uuid,
    p_reason_ar text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := (SELECT auth.uid());
    v_order public.delivery_orders%ROWTYPE;
    v_reason text := trim(coalesce(p_reason_ar, ''));
    v_return_code text;
    v_code_hash text;
    v_existing_code text;
    v_prev_driver uuid;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTHENTICATION_REQUIRED';
    END IF;

    IF length(v_reason) < 3 THEN
        v_reason := 'إلغاء الطلب من المطعم';
    END IF;

    SELECT * INTO v_order
    FROM public.delivery_orders
    WHERE id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND';
    END IF;

    IF NOT public.user_owns_restaurant(v_order.restaurant_id) THEN
        RAISE EXCEPTION 'UNAUTHORIZED_ORDER_ACCESS';
    END IF;

    -- Idempotent retry: already cancelled
    IF v_order.status = 'CANCELLED' THEN
        RETURN jsonb_build_object(
            'order_id', v_order.id,
            'status', v_order.status,
            'return_code', NULL,
            'return_code_plain', NULL,
            'already_cancelled', true
        );
    END IF;

    -- Idempotent retry: already returning to restaurant -> return active 4-digit code
    IF v_order.status = 'RETURNING_TO_RESTAURANT' THEN
        SELECT r.return_code_plain
        INTO v_existing_code
        FROM public.order_return_requests r
        WHERE r.order_id = v_order.id
        ORDER BY r.created_at DESC
        LIMIT 1;

        RETURN jsonb_build_object(
            'order_id', v_order.id,
            'status', v_order.status,
            'return_code', v_existing_code,
            'return_code_plain', v_existing_code,
            'already_returning', true
        );
    END IF;

    -- Case A: Pre-pickup cancellation -> direct CANCELLED
    IF v_order.status IN (
        'SEARCHING_FOR_DRIVER', 'SEARCHING_DRIVER',
        'ACCEPTED', 'DRIVER_ACCEPTED',
        'DRIVER_HEADING_TO_RESTAURANT',
        'DRIVER_ARRIVED_AT_RESTAURANT', 'DRIVER_ARRIVED_RESTAURANT'
    ) THEN
        v_prev_driver := v_order.assigned_driver_id;

        UPDATE public.delivery_orders
        SET status = 'CANCELLED',
            cancelled_at = coalesce(cancelled_at, pg_catalog.now()),
            cancellation_reason_ar = v_reason
        WHERE id = p_order_id
        RETURNING * INTO v_order;

        IF v_prev_driver IS NOT NULL THEN
            INSERT INTO public.driver_order_events (order_id, driver_id, event_type, event_details)
            VALUES (
                v_order.id,
                v_prev_driver,
                'order_cancelled',
                jsonb_build_object('source', 'restaurant', 'stage', 'before_pickup', 'reason_ar', v_reason)
            );
        END IF;

        RETURN jsonb_build_object(
            'order_id', v_order.id,
            'status', v_order.status,
            'return_code', NULL,
            'return_code_plain', NULL
        );
    END IF;

    -- Case B: Post-pickup cancellation -> initiate RETURNING_TO_RESTAURANT + 4-digit Return Code
    IF v_order.status IN ('PICKED_UP', 'DRIVER_HEADING_TO_CUSTOMER', 'HEADING_TO_CUSTOMER')
       AND v_order.assigned_driver_id IS NOT NULL THEN
        v_return_code := lpad(((1000 + (abs(('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::int) % 9000)))::text, 4, '0');
        v_code_hash := extensions.crypt(v_return_code, extensions.gen_salt('bf'));

        UPDATE public.delivery_orders
        SET status = 'RETURNING_TO_RESTAURANT',
            returning_to_restaurant_at = coalesce(returning_to_restaurant_at, pg_catalog.now()),
            cancellation_reason_ar = v_reason
        WHERE id = p_order_id
        RETURNING * INTO v_order;

        UPDATE public.delivery_verification_codes
        SET expires_at = pg_catalog.now()
        WHERE order_id = v_order.id
          AND code_type = 'RETURN_CODE'
          AND verified_at IS NULL;

        INSERT INTO public.delivery_verification_codes (
            order_id, code_type, code_hash, expires_at
        )
        VALUES (
            v_order.id, 'RETURN_CODE', v_code_hash, pg_catalog.now() + interval '6 hours'
        );

        INSERT INTO public.order_return_requests (
            order_id, restaurant_id, driver_id, reason_ar, return_code_plain, status
        )
        VALUES (
            v_order.id, v_order.restaurant_id, v_order.assigned_driver_id,
            CASE WHEN length(v_reason) < 5 THEN v_reason || ' (إلغاء)' ELSE v_reason END,
            v_return_code, 'PENDING_RETURN'
        );

        INSERT INTO public.driver_order_events (order_id, driver_id, event_type, event_details)
        VALUES (
            v_order.id, v_order.assigned_driver_id, 'return_initiated',
            jsonb_build_object('source', 'restaurant', 'reason_ar', v_reason)
        );

        INSERT INTO public.restaurant_notifications (
            restaurant_id, order_id, notification_type, title_ar, body_ar
        )
        VALUES (
            v_order.restaurant_id,
            v_order.id,
            'ORDER_RETURN_INITIATED',
            'تم بدء إرجاع الطلب — كود الاستلام: ' || v_return_code,
            'تم تحويل طلب #' || v_order.order_number || ' إلى جاري الإرجاع للمطعم. أعطِ المندوب كود الإرجاع (' || v_return_code || ') بعد استلام الطلب منه.'
        );

        RETURN jsonb_build_object(
            'order_id', v_order.id,
            'status', v_order.status,
            'return_code', v_return_code,
            'return_code_plain', v_return_code
        );
    END IF;

    RAISE EXCEPTION 'ORDER_CANNOT_BE_CANCELLED_IN_CURRENT_STATUS';
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_restaurant_cancel_order(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_restaurant_cancel_order(uuid, text) TO authenticated, service_role;
