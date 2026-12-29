-- =============================================================================
-- Migration 015 / 202612290015:
--  1) Instant Multi-Device Account / Restaurant / Driver Ban & Session Revocation
--  2) Atomic Admin Hard-Delete Purges (Orders, Restaurants, Drivers, Auth Users)
--  3) Separate 5 EGP Courier Order Fee Ledger on Restaurants (Delivered / Returned / Cancelled)
--     Strictly isolated from optional percentage invoice commission (`restaurant_financial_ledger`)
--  4) Live Realtime Publication Sync for restaurants, drivers, profiles & app_controls
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Account Ban State on profiles + Realtime Publication Expansion
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS is_banned boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS ban_reason_ar text NULL,
    ADD COLUMN IF NOT EXISTS banned_at timestamptz NULL,
    ADD COLUMN IF NOT EXISTS force_logout_after timestamptz NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_is_banned
    ON public.profiles (id, is_banned)
    WHERE is_banned = true;

CREATE OR REPLACE FUNCTION public.protect_profile_account_type()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_req_role text := coalesce(
        nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
        nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
        current_user
    );
BEGIN
    IF v_req_role IN ('authenticated', 'anon') THEN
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
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

-- Include restaurants, drivers, profiles & app_controls in Realtime publication
-- so ban / suspend / delete locks out every open phone within seconds.
DO $$
DECLARE
    v_tbl text;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH v_tbl IN ARRAY ARRAY[
            'restaurants',
            'drivers',
            'profiles',
            'app_controls',
            'registration_requests',
            'driver_registration_requests'
        ] LOOP
            IF to_regclass('public.' || v_tbl) IS NOT NULL
               AND NOT EXISTS (
                SELECT 1
                FROM pg_publication_tables
                WHERE pubname = 'supabase_realtime'
                  AND schemaname = 'public'
                  AND tablename = v_tbl
            ) THEN
                EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
            END IF;
        END LOOP;
    END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. Strict Banned/Suspended Enforcement Across Driver & Restaurant Access Helpers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.is_eligible_driver()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.drivers d
        JOIN public.profiles p ON p.id = d.id
        WHERE d.id = (SELECT auth.uid())
          AND p.account_type = 'DRIVER'
          AND coalesce(p.is_banned, false) = false
          AND d.account_status = 'approved'
          AND d.verification_status = 'verified'
    );
$$;

CREATE OR REPLACE FUNCTION public.rpc_get_driver_registration_status()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := (SELECT auth.uid());
    v_profile public.profiles%ROWTYPE;
    v_driver public.drivers%ROWTYPE;
    v_req public.driver_registration_requests%ROWTYPE;
    v_has_req boolean := false;
    v_docs_count integer := 0;
    v_pending_changes integer := 0;
    v_gate_state text;
    v_profile_image text;
    v_is_banned boolean := false;
    v_ban_reason text := NULL;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTHENTICATION_REQUIRED';
    END IF;

    SELECT * INTO v_profile
    FROM public.profiles
    WHERE id = v_uid;

    v_is_banned := coalesce(v_profile.is_banned, false);
    v_ban_reason := nullif(trim(coalesce(v_profile.ban_reason_ar, '')), '');

    SELECT * INTO v_driver
    FROM public.drivers
    WHERE id = v_uid;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'gate_state', CASE WHEN v_is_banned THEN 'SUSPENDED' ELSE 'NEEDS_REGISTRATION' END,
            'driver_id', v_uid,
            'driver_code', '',
            'full_name', coalesce(v_profile.full_name, ''),
            'phone', coalesce(v_profile.phone, ''),
            'email', coalesce(v_profile.email, ''),
            'profile_image', '',
            'vehicle_type', '',
            'vehicle_model', '',
            'vehicle_plate_number', '',
            'account_status', CASE WHEN v_is_banned THEN 'suspended' ELSE 'pending' END,
            'verification_status', 'pending',
            'availability_status', 'offline',
            'documents_count', 0,
            'pending_change_requests_count', 0,
            'administrator_notes_ar', v_ban_reason,
            'allow_resubmission', NOT v_is_banned,
            'is_banned', v_is_banned,
            'ban_reason_ar', v_ban_reason
        );
    END IF;

    SELECT * INTO v_req
    FROM public.driver_registration_requests
    WHERE driver_id = v_uid
    ORDER BY submission_number DESC
    LIMIT 1;
    v_has_req := FOUND;

    SELECT count(*)::integer INTO v_docs_count
    FROM public.driver_documents
    WHERE driver_id = v_uid;

    SELECT count(*)::integer INTO v_pending_changes
    FROM public.driver_change_requests
    WHERE driver_id = v_uid
      AND status = 'PENDING_REVIEW';

    v_profile_image := nullif(trim(coalesce(v_driver.profile_image, '')), '');
    IF v_profile_image IS NULL THEN
        SELECT d.storage_path INTO v_profile_image
        FROM public.driver_documents d
        WHERE d.driver_id = v_uid AND d.document_type = 'personal_photo'
        ORDER BY d.updated_at DESC
        LIMIT 1;
    END IF;

    IF v_is_banned OR v_driver.account_status = 'suspended' THEN
        v_gate_state := 'SUSPENDED';
    ELSIF v_driver.account_status = 'approved' AND v_driver.verification_status = 'verified' THEN
        v_gate_state := 'APPROVED';
    ELSIF v_has_req AND v_req.status = 'PENDING_REVIEW' THEN
        v_gate_state := 'PENDING_REVIEW';
    ELSIF v_has_req AND v_req.status = 'REJECTED' THEN
        v_gate_state := CASE WHEN coalesce(v_req.allow_resubmission, true) THEN 'REJECTED_CAN_RESUBMIT' ELSE 'SUSPENDED' END;
    ELSE
        v_gate_state := 'NEEDS_REGISTRATION';
    END IF;

    RETURN jsonb_build_object(
        'gate_state', v_gate_state,
        'driver_id', v_driver.id,
        'driver_code', coalesce(v_driver.driver_code, ''),
        'full_name', coalesce(v_driver.full_name, ''),
        'phone', coalesce(v_driver.phone, ''),
        'email', coalesce(v_driver.email, v_profile.email, ''),
        'profile_image', coalesce(v_profile_image, ''),
        'vehicle_type', coalesce(v_driver.vehicle_type, ''),
        'vehicle_model', coalesce(v_driver.vehicle_model, ''),
        'vehicle_plate_number', coalesce(v_driver.vehicle_plate_number, ''),
        'account_status', CASE WHEN v_is_banned THEN 'suspended' ELSE coalesce(v_driver.account_status, 'pending') END,
        'verification_status', coalesce(v_driver.verification_status, 'pending'),
        'availability_status', CASE WHEN v_is_banned THEN 'offline' ELSE coalesce(v_driver.availability_status, 'offline') END,
        'request_id', CASE WHEN v_has_req THEN v_req.id ELSE NULL END,
        'registration_status', CASE WHEN v_is_banned THEN 'SUSPENDED' WHEN v_has_req THEN v_req.status ELSE NULL END,
        'administrator_notes_ar', coalesce(
            v_ban_reason,
            CASE WHEN v_has_req THEN v_req.administrator_notes_ar ELSE NULL END
        ),
        'allow_resubmission', CASE WHEN v_is_banned THEN false WHEN v_has_req THEN coalesce(v_req.allow_resubmission, true) ELSE true END,
        'submitted_at', CASE WHEN v_has_req THEN v_req.submitted_at ELSE NULL END,
        'reviewed_at', CASE WHEN v_has_req THEN v_req.reviewed_at ELSE NULL END,
        'documents_count', v_docs_count,
        'pending_change_requests_count', v_pending_changes,
        'is_banned', v_is_banned,
        'ban_reason_ar', v_ban_reason
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_get_restaurant_registration_status()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := (SELECT auth.uid());
    v_profile public.profiles%ROWTYPE;
    v_rest public.restaurants%ROWTYPE;
    v_req public.registration_requests%ROWTYPE;
    v_has_rest boolean := false;
    v_has_req boolean := false;
    v_is_banned boolean := false;
    v_ban_reason text := NULL;
    v_effective_status text;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    SELECT * INTO v_profile
    FROM public.profiles
    WHERE id = v_uid;

    v_is_banned := coalesce(v_profile.is_banned, false);
    v_ban_reason := nullif(trim(coalesce(v_profile.ban_reason_ar, '')), '');

    SELECT * INTO v_rest
    FROM public.restaurants
    WHERE owner_user_id = v_uid
    LIMIT 1;
    v_has_rest := FOUND;

    IF NOT v_has_rest THEN
        IF v_is_banned THEN
            RETURN jsonb_build_object(
                'id', NULL,
                'client_request_id', NULL,
                'restaurant_id', NULL,
                'status', 'SUSPENDED',
                'administrator_notes_ar', coalesce(v_ban_reason, 'تم حظر هذا الحساب وإيقافه من قِبل الإدارة.'),
                'allow_resubmission', false,
                'is_banned', true,
                'ban_reason_ar', v_ban_reason
            );
        END IF;
        RETURN NULL;
    END IF;

    SELECT * INTO v_req
    FROM public.registration_requests
    WHERE restaurant_id = v_rest.id
    ORDER BY created_at DESC
    LIMIT 1;
    v_has_req := FOUND;

    v_effective_status := CASE
        WHEN v_is_banned OR v_rest.verification_status = 'SUSPENDED' OR NOT coalesce(v_rest.is_active, true) THEN 'SUSPENDED'
        ELSE coalesce(v_rest.verification_status, CASE WHEN v_has_req THEN v_req.status ELSE 'PENDING_REVIEW' END)
    END;

    RETURN jsonb_build_object(
        'id', CASE WHEN v_has_req THEN v_req.id ELSE NULL END,
        'client_request_id', CASE WHEN v_has_req THEN v_req.client_request_id ELSE NULL END,
        'restaurant_id', v_rest.id,
        'status', v_effective_status,
        'is_active', (NOT v_is_banned AND coalesce(v_rest.is_active, true)),
        'administrator_notes_ar', coalesce(
            v_ban_reason,
            CASE WHEN v_has_req THEN v_req.administrator_notes_ar ELSE NULL END
        ),
        'allow_resubmission', CASE WHEN v_is_banned THEN false WHEN v_has_req THEN coalesce(v_req.allow_resubmission, false) ELSE coalesce(v_rest.allow_resubmission, false) END,
        'submitted_at', CASE WHEN v_has_req THEN v_req.submitted_at ELSE v_rest.created_at END,
        'reviewed_at', CASE WHEN v_has_req THEN v_req.reviewed_at ELSE v_rest.updated_at END,
        'is_banned', v_is_banned,
        'ban_reason_ar', v_ban_reason
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_get_restaurant_registration_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_get_restaurant_registration_status() TO authenticated, service_role;

-- Update rpc_publish_delivery_order to also block banned profiles explicitly
DROP FUNCTION IF EXISTS public.rpc_publish_delivery_order(
    uuid, uuid, numeric, numeric, text, text, text, text, text, text, text, text, double precision, double precision, text, text, bigint, double precision, double precision
);

CREATE OR REPLACE FUNCTION public.rpc_publish_delivery_order(
    p_client_request_id uuid,
    p_branch_id uuid,
    p_invoice_total numeric,
    p_delivery_fee numeric,
    p_customer_phone text,
    p_customer_name text,
    p_detailed_address_ar text,
    p_building_number text,
    p_floor_number text,
    p_apartment_number text,
    p_landmark_ar text,
    p_delivery_instructions_ar text,
    p_customer_latitude double precision,
    p_customer_longitude double precision,
    p_receipt_storage_path text,
    p_receipt_mime_type text,
    p_receipt_file_size_bytes bigint,
    p_pickup_latitude double precision DEFAULT NULL,
    p_pickup_longitude double precision DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := (SELECT auth.uid());
    v_is_banned boolean := false;
    v_existing public.delivery_orders%ROWTYPE;
    v_branch public.restaurant_branches%ROWTYPE;
    v_rest public.restaurants%ROWTYPE;
    v_order public.delivery_orders%ROWTYPE;
    v_min_fee numeric(12,2) := 50.00;
    v_food_enabled boolean := true;
    v_pickup_lat double precision;
    v_pickup_lng double precision;
    v_dist_km numeric(8,2);
    v_eta_min integer;
    v_dlat double precision;
    v_dlng double precision;
    v_a double precision;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    SELECT coalesce(is_banned, false) INTO v_is_banned
    FROM public.profiles
    WHERE id = v_uid;

    IF coalesce(v_is_banned, false) THEN
        RAISE EXCEPTION 'ACCOUNT_SUSPENDED';
    END IF;

    SELECT coalesce(sekka_food_enabled, true) AND coalesce(sekka_restaurants_enabled, true)
    INTO v_food_enabled
    FROM public.app_controls
    WHERE id = 1;

    IF NOT coalesce(v_food_enabled, true) THEN
        RAISE EXCEPTION 'APP_MAINTENANCE_MODE';
    END IF;

    -- Idempotency check
    SELECT * INTO v_existing
    FROM public.delivery_orders
    WHERE client_request_id = p_client_request_id;

    IF FOUND THEN
        IF NOT public.user_owns_restaurant(v_existing.restaurant_id) THEN
            RAISE EXCEPTION 'Unauthorized duplicate order request';
        END IF;
        RETURN jsonb_build_object(
            'id', v_existing.id,
            'order_number', v_existing.order_number,
            'order_reference_number', v_existing.order_reference_number,
            'order_suffix_3', v_existing.order_suffix_3,
            'restaurant_id', v_existing.restaurant_id,
            'branch_id', v_existing.branch_id,
            'status', v_existing.status,
            'invoice_total', v_existing.invoice_total,
            'delivery_fee', v_existing.delivery_fee,
            'receipt_storage_path', v_existing.receipt_storage_path,
            'pickup_latitude', coalesce(v_existing.pickup_latitude_snapshot, 0),
            'pickup_longitude', coalesce(v_existing.pickup_longitude_snapshot, 0),
            'created_at', v_existing.created_at
        );
    END IF;

    SELECT * INTO v_branch
    FROM public.restaurant_branches
    WHERE id = p_branch_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Selected restaurant branch not found';
    END IF;

    SELECT * INTO v_rest
    FROM public.restaurants
    WHERE id = v_branch.restaurant_id
      AND owner_user_id = v_uid;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Not authorized for this restaurant branch';
    END IF;

    IF v_rest.verification_status <> 'APPROVED' OR NOT coalesce(v_rest.is_active, true) THEN
        RAISE EXCEPTION 'Only approved active restaurants can publish delivery orders';
    END IF;

    IF NOT v_branch.is_active THEN
        RAISE EXCEPTION 'Selected branch is currently inactive';
    END IF;

    SELECT GREATEST(50.00, coalesce(min_delivery_fee, 50.00))
    INTO v_min_fee
    FROM public.platform_settings
    WHERE id = 1;
    v_min_fee := GREATEST(50.00, coalesce(v_min_fee, 50.00));

    IF p_invoice_total IS NULL OR p_invoice_total <= 0 THEN
        RAISE EXCEPTION 'Invalid invoice total';
    END IF;
    IF p_delivery_fee IS NULL OR p_delivery_fee < v_min_fee THEN
        RAISE EXCEPTION 'Delivery fee must be at least % EGP', v_min_fee;
    END IF;
    IF coalesce(trim(p_customer_phone), '') = '' THEN
        RAISE EXCEPTION 'Customer phone number is required';
    END IF;
    IF coalesce(trim(p_detailed_address_ar), '') = '' THEN
        RAISE EXCEPTION 'Detailed customer address is required';
    END IF;
    IF p_customer_latitude NOT BETWEEN -90 AND 90 OR p_customer_longitude NOT BETWEEN -180 AND 180 THEN
        RAISE EXCEPTION 'Invalid customer map coordinates';
    END IF;
    IF coalesce(trim(p_receipt_storage_path), '') = '' THEN
        RAISE EXCEPTION 'Mandatory receipt image is required';
    END IF;
    IF position(v_rest.id::text || '/' IN trim(p_receipt_storage_path)) <> 1 THEN
        RAISE EXCEPTION 'Receipt storage path does not belong to authenticated restaurant';
    END IF;
    IF coalesce(p_receipt_mime_type, '') NOT IN ('image/jpeg', 'image/jpg', 'image/png', 'image/webp') THEN
        RAISE EXCEPTION 'Unsupported receipt image type';
    END IF;
    IF p_receipt_file_size_bytes IS NULL OR p_receipt_file_size_bytes <= 0 OR p_receipt_file_size_bytes > 5242880 THEN
        RAISE EXCEPTION 'Invalid receipt image size';
    END IF;

    IF p_pickup_latitude IS NOT NULL AND p_pickup_longitude IS NOT NULL
       AND p_pickup_latitude BETWEEN -90 AND 90 AND p_pickup_longitude BETWEEN -180 AND 180
       AND NOT (p_pickup_latitude = 0 AND p_pickup_longitude = 0) THEN
        v_pickup_lat := p_pickup_latitude;
        v_pickup_lng := p_pickup_longitude;
    ELSE
        v_pickup_lat := v_branch.pickup_latitude;
        v_pickup_lng := v_branch.pickup_longitude;
    END IF;

    v_dlat := radians(p_customer_latitude - v_pickup_lat);
    v_dlng := radians(p_customer_longitude - v_pickup_lng);
    v_a := power(sin(v_dlat / 2.0), 2)
        + cos(radians(v_pickup_lat)) * cos(radians(p_customer_latitude)) * power(sin(v_dlng / 2.0), 2);
    v_dist_km := round((6371.0 * 2.0 * atan2(sqrt(v_a), sqrt(greatest(0.0, 1.0 - v_a))) * 1.25)::numeric, 2);
    v_eta_min := greatest(10, round((v_dist_km / 24.0) * 60.0 + 10.0)::integer);

    INSERT INTO public.delivery_orders (
        client_request_id, restaurant_id, branch_id,
        invoice_total, delivery_fee,
        customer_name, detailed_address_ar,
        building_number, floor_number, apartment_number,
        landmark_ar, delivery_instructions_ar,
        customer_latitude, customer_longitude,
        pickup_branch_name_snapshot_ar, pickup_address_snapshot_ar,
        pickup_latitude_snapshot, pickup_longitude_snapshot,
        receipt_storage_path,
        distance_km, estimated_delivery_minutes,
        status
    )
    VALUES (
        p_client_request_id, v_rest.id, v_branch.id,
        p_invoice_total, p_delivery_fee,
        nullif(trim(coalesce(p_customer_name, '')), ''), trim(p_detailed_address_ar),
        nullif(trim(coalesce(p_building_number, '')), ''), nullif(trim(coalesce(p_floor_number, '')), ''), nullif(trim(coalesce(p_apartment_number, '')), ''),
        nullif(trim(coalesce(p_landmark_ar, '')), ''), nullif(trim(coalesce(p_delivery_instructions_ar, '')), ''),
        p_customer_latitude, p_customer_longitude,
        v_branch.name_ar, v_branch.address_ar,
        v_pickup_lat, v_pickup_lng,
        trim(p_receipt_storage_path),
        v_dist_km, v_eta_min,
        'SEARCHING_FOR_DRIVER'
    )
    RETURNING * INTO v_order;

    INSERT INTO public.order_protected_contacts (order_id, customer_phone)
    VALUES (v_order.id, trim(p_customer_phone));

    INSERT INTO public.order_receipts (
        order_id, storage_path, entered_invoice_amount, verification_status
    )
    VALUES (
        v_order.id, trim(p_receipt_storage_path), p_invoice_total, 'PENDING_REVIEW'
    );

    INSERT INTO public.order_status_history (order_id, status, changed_by, note_ar)
    VALUES (v_order.id, 'SEARCHING_FOR_DRIVER', v_uid, 'تم نشر الطلب من المطعم');

    INSERT INTO public.restaurant_financial_ledger (
        order_id, restaurant_id, invoice_total, delivery_fee,
        commission_status, settlement_status, financial_event_type
    )
    VALUES (
        v_order.id, v_rest.id, p_invoice_total, p_delivery_fee,
        'NOT_YET_DUE', 'OPEN', 'ORDER_CREATED'
    )
    ON CONFLICT (order_id) DO NOTHING;

    RETURN jsonb_build_object(
        'id', v_order.id,
        'order_number', v_order.order_number,
        'order_reference_number', v_order.order_reference_number,
        'order_suffix_3', v_order.order_suffix_3,
        'restaurant_id', v_order.restaurant_id,
        'branch_id', v_order.branch_id,
        'status', v_order.status,
        'invoice_total', v_order.invoice_total,
        'delivery_fee', v_order.delivery_fee,
        'receipt_storage_path', v_order.receipt_storage_path,
        'pickup_latitude', v_pickup_lat,
        'pickup_longitude', v_pickup_lng,
        'created_at', v_order.created_at
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_publish_delivery_order(
    uuid, uuid, numeric, numeric, text, text, text, text, text, text, text, text, double precision, double precision, text, text, bigint, double precision, double precision
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_publish_delivery_order(
    uuid, uuid, numeric, numeric, text, text, text, text, text, text, text, text, double precision, double precision, text, text, bigint, double precision, double precision
) TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. Allow Service-Role Admin Purges While Protecting Client Tampering
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_restaurant_ledger_tampering()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_req_role text := coalesce(
        nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
        nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
        current_user
    );
BEGIN
    IF v_req_role IN ('authenticated', 'anon') THEN
        IF TG_OP = 'DELETE' THEN
            RAISE EXCEPTION 'Financial ledger records cannot be deleted';
        END IF;
        RAISE EXCEPTION 'Financial ledger is strictly read-only for restaurants';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    IF OLD.commission_status IN ('DUE', 'SETTLED') AND (
        NEW.invoice_total IS DISTINCT FROM OLD.invoice_total
        OR NEW.delivery_fee IS DISTINCT FROM OLD.delivery_fee
        OR NEW.commission_rate_percent IS DISTINCT FROM OLD.commission_rate_percent
        OR NEW.commission_amount IS DISTINCT FROM OLD.commission_amount
        OR NEW.net_restaurant_amount IS DISTINCT FROM OLD.net_restaurant_amount
        OR NEW.recognized_at IS DISTINCT FROM OLD.recognized_at
    ) THEN
        RAISE EXCEPTION 'Historical financial figures are locked once recognized';
    END IF;

    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_driver_ledger_tampering()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_req_role text := coalesce(
        nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
        nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
        current_user
    );
BEGIN
    IF v_req_role IN ('authenticated', 'anon') THEN
        IF TG_OP = 'DELETE' THEN
            RAISE EXCEPTION 'Driver financial ledger records cannot be deleted';
        END IF;
        RAISE EXCEPTION 'Driver financial ledger cannot be modified by clients';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    IF OLD.commission_status IN ('DUE', 'SETTLED') AND (
        NEW.delivery_fee IS DISTINCT FROM OLD.delivery_fee
        OR NEW.driver_commission_rate_percent IS DISTINCT FROM OLD.driver_commission_rate_percent
        OR NEW.driver_commission_amount IS DISTINCT FROM OLD.driver_commission_amount
        OR NEW.driver_net_earnings IS DISTINCT FROM OLD.driver_net_earnings
    ) THEN
        RAISE EXCEPTION 'Historical driver financial figures are locked once recognized';
    END IF;

    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_branch_delete_with_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_req_role text := coalesce(
        nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
        nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
        current_user
    );
BEGIN
    IF v_req_role IN ('service_role', 'postgres') THEN
        RETURN OLD;
    END IF;
    IF EXISTS (SELECT 1 FROM public.delivery_orders o WHERE o.branch_id = OLD.id) THEN
        RAISE EXCEPTION 'Branch has existing delivery orders and cannot be deleted; deactivate it instead';
    END IF;
    RETURN OLD;
END;
$$;

-- Revoke active Supabase Auth refresh tokens + sessions when Owner bans or deletes an account
CREATE OR REPLACE FUNCTION public.rpc_admin_revoke_user_sessions(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF current_user NOT IN ('service_role', 'postgres') THEN
        RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED';
    END IF;
    IF p_user_id IS NULL THEN
        RETURN;
    END IF;

    BEGIN
        DELETE FROM auth.refresh_tokens
        WHERE user_id::text = p_user_id::text;
    EXCEPTION WHEN undefined_table OR undefined_column OR insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        DELETE FROM auth.sessions
        WHERE user_id = p_user_id;
    EXCEPTION WHEN undefined_table OR undefined_column OR insufficient_privilege THEN
        NULL;
    END;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_revoke_user_sessions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_revoke_user_sessions(uuid) TO service_role;

-- -----------------------------------------------------------------------------
-- 4. Separate Fixed 5 EGP Courier Commission Ledger on Restaurants
--    Counts 5.00 EGP (configurable) per restaurant order delivered OR cancelled/returned.
--    100% separate from optional percentage invoice commission.
-- -----------------------------------------------------------------------------
ALTER TABLE public.platform_settings
    ADD COLUMN IF NOT EXISTS restaurant_courier_fee_egp numeric(12,2) NOT NULL DEFAULT 5.00;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_platform_settings_courier_fee_egp') THEN
        ALTER TABLE public.platform_settings
            ADD CONSTRAINT chk_platform_settings_courier_fee_egp
            CHECK (restaurant_courier_fee_egp >= 0);
    END IF;
END $$;

UPDATE public.platform_settings
SET restaurant_courier_fee_egp = coalesce(restaurant_courier_fee_egp, 5.00)
WHERE id = 1;

CREATE TABLE IF NOT EXISTS public.restaurant_courier_fee_ledger (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id uuid NOT NULL UNIQUE REFERENCES public.delivery_orders(id) ON DELETE CASCADE,
    restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
    driver_id uuid NULL,
    order_number bigint NULL,
    order_reference_number text NULL,
    order_final_status text NOT NULL,
    event_reason text NOT NULL CHECK (event_reason IN ('DELIVERED', 'RETURNED', 'CANCELLED')),
    had_driver_assigned boolean NOT NULL DEFAULT false,
    fee_amount_egp numeric(12,2) NOT NULL DEFAULT 5.00 CHECK (fee_amount_egp >= 0),
    fee_status text NOT NULL DEFAULT 'DUE' CHECK (fee_status IN ('DUE', 'SETTLED', 'WAIVED')),
    note_ar text NULL,
    recognized_at timestamptz NOT NULL DEFAULT now(),
    settled_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_courier_fee_ledger_rest_status
    ON public.restaurant_courier_fee_ledger (restaurant_id, fee_status, recognized_at DESC);

ALTER TABLE public.restaurant_courier_fee_ledger ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.restaurant_courier_fee_ledger FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.restaurant_courier_fee_ledger TO authenticated, service_role;
GRANT INSERT, UPDATE, DELETE ON TABLE public.restaurant_courier_fee_ledger TO service_role;

DROP POLICY IF EXISTS courier_fee_ledger_select_own ON public.restaurant_courier_fee_ledger;
CREATE POLICY courier_fee_ledger_select_own
    ON public.restaurant_courier_fee_ledger
    FOR SELECT
    TO authenticated
    USING (public.user_owns_restaurant(restaurant_id));

CREATE OR REPLACE FUNCTION private.sync_restaurant_courier_fee_on_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_fee numeric(12,2) := 5.00;
    v_reason text;
    v_had_driver boolean;
    v_recognized timestamptz;
BEGIN
    IF NEW.status NOT IN ('DELIVERED', 'COMPLETED', 'RETURNED_TO_RESTAURANT', 'CANCELLED') THEN
        RETURN NEW;
    END IF;

    SELECT coalesce(ps.restaurant_courier_fee_egp, 5.00)
    INTO v_fee
    FROM public.platform_settings ps
    WHERE ps.id = 1;
    v_fee := coalesce(v_fee, 5.00);

    v_reason := CASE
        WHEN NEW.status IN ('DELIVERED', 'COMPLETED') THEN 'DELIVERED'
        WHEN NEW.status = 'RETURNED_TO_RESTAURANT' THEN 'RETURNED'
        ELSE 'CANCELLED'
    END;

    v_had_driver := (NEW.assigned_driver_id IS NOT NULL OR NEW.cancelled_by_driver_id IS NOT NULL);
    v_recognized := coalesce(
        NEW.delivered_at,
        NEW.returned_to_restaurant_at,
        NEW.cancelled_at,
        NEW.updated_at,
        pg_catalog.now()
    );

    INSERT INTO public.restaurant_courier_fee_ledger (
        order_id,
        restaurant_id,
        driver_id,
        order_number,
        order_reference_number,
        order_final_status,
        event_reason,
        had_driver_assigned,
        fee_amount_egp,
        fee_status,
        recognized_at
    )
    VALUES (
        NEW.id,
        NEW.restaurant_id,
        coalesce(NEW.assigned_driver_id, NEW.cancelled_by_driver_id),
        NEW.order_number,
        NEW.order_reference_number,
        NEW.status,
        v_reason,
        v_had_driver,
        v_fee,
        'DUE',
        v_recognized
    )
    ON CONFLICT (order_id) DO UPDATE SET
        order_final_status = EXCLUDED.order_final_status,
        event_reason = EXCLUDED.event_reason,
        driver_id = coalesce(EXCLUDED.driver_id, public.restaurant_courier_fee_ledger.driver_id),
        had_driver_assigned = (public.restaurant_courier_fee_ledger.had_driver_assigned OR EXCLUDED.had_driver_assigned),
        updated_at = pg_catalog.now()
    WHERE public.restaurant_courier_fee_ledger.fee_status = 'DUE';

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_restaurant_courier_fee ON public.delivery_orders;
CREATE TRIGGER trg_sync_restaurant_courier_fee
    AFTER INSERT OR UPDATE OF status ON public.delivery_orders
    FOR EACH ROW
    EXECUTE FUNCTION private.sync_restaurant_courier_fee_on_order();

REVOKE ALL ON FUNCTION private.sync_restaurant_courier_fee_on_order() FROM PUBLIC, anon, authenticated;

-- Backfill existing historical finalized orders safely & idempotently (ZERO double counting)
INSERT INTO public.restaurant_courier_fee_ledger (
    order_id,
    restaurant_id,
    driver_id,
    order_number,
    order_reference_number,
    order_final_status,
    event_reason,
    had_driver_assigned,
    fee_amount_egp,
    fee_status,
    recognized_at
)
SELECT
    o.id,
    o.restaurant_id,
    coalesce(o.assigned_driver_id, o.cancelled_by_driver_id),
    o.order_number,
    o.order_reference_number,
    o.status,
    CASE
        WHEN o.status IN ('DELIVERED', 'COMPLETED') THEN 'DELIVERED'
        WHEN o.status = 'RETURNED_TO_RESTAURANT' THEN 'RETURNED'
        ELSE 'CANCELLED'
    END,
    (o.assigned_driver_id IS NOT NULL OR o.cancelled_by_driver_id IS NOT NULL),
    coalesce((SELECT ps.restaurant_courier_fee_egp FROM public.platform_settings ps WHERE ps.id = 1), 5.00),
    'DUE',
    coalesce(o.delivered_at, o.returned_to_restaurant_at, o.cancelled_at, o.updated_at, o.created_at)
FROM public.delivery_orders o
WHERE o.status IN ('DELIVERED', 'COMPLETED', 'RETURNED_TO_RESTAURANT', 'CANCELLED')
ON CONFLICT (order_id) DO NOTHING;

-- Extend rpc_get_restaurant_financial_overview additively (100% backwards-compatible)
CREATE OR REPLACE FUNCTION public.rpc_get_restaurant_financial_overview(
    p_from timestamptz DEFAULT NULL,
    p_to timestamptz DEFAULT NULL,
    p_limit integer DEFAULT 25,
    p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := (SELECT auth.uid());
    v_rest_id uuid;
    v_safe_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
    v_safe_offset integer := greatest(coalesce(p_offset, 0), 0);
    v_total_invoice numeric(12,2) := 0;
    v_total_delivery numeric(12,2) := 0;
    v_total_comm numeric(12,2) := 0;
    v_total_net numeric(12,2);
    v_pending numeric(12,2) := 0;
    v_settled numeric(12,2) := 0;
    v_eligible_count integer := 0;
    v_has_rate boolean := false;
    v_records jsonb := '[]'::jsonb;
    v_settlements jsonb := '[]'::jsonb;
    v_total_rows integer := 0;
    v_courier_fee_unit numeric(12,2) := 5.00;
    v_courier_fee_total numeric(12,2) := 0;
    v_courier_fee_pending numeric(12,2) := 0;
    v_courier_fee_settled numeric(12,2) := 0;
    v_courier_fee_orders_count integer := 0;
    v_courier_fee_delivered_count integer := 0;
    v_courier_fee_cancelled_count integer := 0;
    v_courier_fee_records jsonb := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    SELECT coalesce(ps.restaurant_courier_fee_egp, 5.00)
    INTO v_courier_fee_unit
    FROM public.platform_settings ps
    WHERE ps.id = 1;
    v_courier_fee_unit := coalesce(v_courier_fee_unit, 5.00);

    SELECT id INTO v_rest_id
    FROM public.restaurants
    WHERE owner_user_id = v_uid
    LIMIT 1;

    IF v_rest_id IS NULL THEN
        RETURN jsonb_build_object(
            'total_invoice_value', 0,
            'total_delivery_fees', 0,
            'total_restaurant_commissions', 0,
            'total_restaurant_net_earnings', null,
            'pending_settlement_amount', 0,
            'settled_amount', 0,
            'eligible_orders_count', 0,
            'is_commission_configured', false,
            'has_more_records', false,
            'order_records', '[]'::jsonb,
            'settlements', '[]'::jsonb,
            'courier_fee_per_order_egp', v_courier_fee_unit,
            'total_courier_orders_fee_egp', 0,
            'pending_courier_fee_egp', 0,
            'settled_courier_fee_egp', 0,
            'courier_fee_orders_count', 0,
            'courier_fee_delivered_count', 0,
            'courier_fee_cancelled_count', 0,
            'courier_fee_records', '[]'::jsonb
        );
    END IF;

    SELECT
        coalesce(sum(l.invoice_total), 0),
        coalesce(sum(l.delivery_fee), 0),
        coalesce(sum(l.commission_amount), 0),
        CASE WHEN count(l.commission_amount) > 0 THEN coalesce(sum(coalesce(l.net_restaurant_amount, l.invoice_total - coalesce(l.commission_amount, 0))), 0) ELSE NULL END,
        coalesce(sum(CASE WHEN l.commission_status = 'DUE' AND l.settlement_status <> 'SETTLED' THEN coalesce(l.commission_amount, 0) ELSE 0 END), 0),
        coalesce(sum(CASE WHEN l.commission_status = 'SETTLED' OR l.settlement_status = 'SETTLED' THEN coalesce(l.commission_amount, 0) ELSE 0 END), 0),
        count(*),
        (count(l.commission_rate_percent) > 0)
    INTO
        v_total_invoice, v_total_delivery, v_total_comm, v_total_net,
        v_pending, v_settled, v_eligible_count, v_has_rate
    FROM public.restaurant_financial_ledger l
    WHERE l.restaurant_id = v_rest_id
      AND l.commission_status IN ('DUE', 'SETTLED', 'WAIVED')
      AND (p_from IS NULL OR coalesce(l.recognized_at, l.created_at) >= p_from)
      AND (p_to IS NULL OR coalesce(l.recognized_at, l.created_at) <= p_to);

    SELECT count(*) INTO v_total_rows
    FROM public.restaurant_financial_ledger l
    WHERE l.restaurant_id = v_rest_id
      AND (p_from IS NULL OR coalesce(l.recognized_at, l.created_at) >= p_from)
      AND (p_to IS NULL OR coalesce(l.recognized_at, l.created_at) <= p_to);

    SELECT coalesce(jsonb_agg(item), '[]'::jsonb) INTO v_records
    FROM (
        SELECT jsonb_build_object(
            'order_id', l.order_id,
            'order_number', o.order_number,
            'invoice_total', l.invoice_total,
            'delivery_fee', l.delivery_fee,
            'commission_rate_percent', l.commission_rate_percent,
            'commission_amount', l.commission_amount,
            'net_restaurant_amount', coalesce(l.net_restaurant_amount, CASE WHEN l.commission_amount IS NOT NULL THEN l.invoice_total - l.commission_amount ELSE NULL END),
            'commission_status', l.commission_status,
            'settlement_status', l.settlement_status,
            'financial_event_type', l.financial_event_type,
            'recognized_at', l.recognized_at,
            'created_at', l.created_at
        ) AS item
        FROM public.restaurant_financial_ledger l
        JOIN public.delivery_orders o ON o.id = l.order_id
        WHERE l.restaurant_id = v_rest_id
          AND (p_from IS NULL OR coalesce(l.recognized_at, l.created_at) >= p_from)
          AND (p_to IS NULL OR coalesce(l.recognized_at, l.created_at) <= p_to)
        ORDER BY coalesce(l.recognized_at, l.created_at) DESC
        LIMIT v_safe_limit
        OFFSET v_safe_offset
    ) sub;

    SELECT coalesce(jsonb_agg(s_item), '[]'::jsonb) INTO v_settlements
    FROM (
        SELECT jsonb_build_object(
            'id', ws.id,
            'reference_code', ws.reference_code,
            'period_start', ws.period_start,
            'period_end', ws.period_end,
            'orders_count', ws.orders_count,
            'total_invoice_volume', ws.total_invoice_volume,
            'total_delivery_fees', ws.total_delivery_fees,
            'total_restaurant_commission_due', ws.total_restaurant_commission_due,
            'total_net_restaurant_amount', ws.total_net_restaurant_amount,
            'status', ws.status,
            'confirmed_settled_at', ws.confirmed_settled_at
        ) AS s_item
        FROM public.weekly_settlements ws
        WHERE ws.restaurant_id = v_rest_id
        ORDER BY ws.period_start DESC
        LIMIT 20
    ) ssub;

    SELECT
        coalesce(sum(CASE WHEN cf.fee_status <> 'WAIVED' THEN cf.fee_amount_egp ELSE 0 END), 0),
        coalesce(sum(CASE WHEN cf.fee_status = 'DUE' THEN cf.fee_amount_egp ELSE 0 END), 0),
        coalesce(sum(CASE WHEN cf.fee_status = 'SETTLED' THEN cf.fee_amount_egp ELSE 0 END), 0),
        count(*) FILTER (WHERE cf.fee_status <> 'WAIVED')::integer,
        count(*) FILTER (WHERE cf.fee_status <> 'WAIVED' AND cf.event_reason = 'DELIVERED')::integer,
        count(*) FILTER (WHERE cf.fee_status <> 'WAIVED' AND cf.event_reason IN ('CANCELLED', 'RETURNED'))::integer
    INTO
        v_courier_fee_total,
        v_courier_fee_pending,
        v_courier_fee_settled,
        v_courier_fee_orders_count,
        v_courier_fee_delivered_count,
        v_courier_fee_cancelled_count
    FROM public.restaurant_courier_fee_ledger cf
    WHERE cf.restaurant_id = v_rest_id
      AND (p_from IS NULL OR cf.recognized_at >= p_from)
      AND (p_to IS NULL OR cf.recognized_at <= p_to);

    SELECT coalesce(jsonb_agg(cf_item), '[]'::jsonb) INTO v_courier_fee_records
    FROM (
        SELECT jsonb_build_object(
            'id', cf.id,
            'order_id', cf.order_id,
            'order_number', coalesce(cf.order_number::text, ''),
            'order_reference_number', coalesce(cf.order_reference_number, ''),
            'event_reason', cf.event_reason,
            'order_final_status', cf.order_final_status,
            'fee_amount_egp', cf.fee_amount_egp,
            'fee_status', cf.fee_status,
            'recognized_at', cf.recognized_at,
            'settled_at', cf.settled_at
        ) AS cf_item
        FROM public.restaurant_courier_fee_ledger cf
        WHERE cf.restaurant_id = v_rest_id
          AND (p_from IS NULL OR cf.recognized_at >= p_from)
          AND (p_to IS NULL OR cf.recognized_at <= p_to)
        ORDER BY cf.recognized_at DESC
        LIMIT 50
    ) csub;

    RETURN jsonb_build_object(
        'total_invoice_value', v_total_invoice,
        'total_delivery_fees', v_total_delivery,
        'total_restaurant_commissions', v_total_comm,
        'total_restaurant_net_earnings', v_total_net,
        'pending_settlement_amount', v_pending,
        'settled_amount', v_settled,
        'eligible_orders_count', v_eligible_count,
        'is_commission_configured', v_has_rate,
        'has_more_records', (v_safe_offset + v_safe_limit) < v_total_rows,
        'order_records', v_records,
        'settlements', v_settlements,
        'courier_fee_per_order_egp', v_courier_fee_unit,
        'total_courier_orders_fee_egp', v_courier_fee_total,
        'pending_courier_fee_egp', v_courier_fee_pending,
        'settled_courier_fee_egp', v_courier_fee_settled,
        'courier_fee_orders_count', v_courier_fee_orders_count,
        'courier_fee_delivered_count', v_courier_fee_delivered_count,
        'courier_fee_cancelled_count', v_courier_fee_cancelled_count,
        'courier_fee_records', v_courier_fee_records
    );
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Atomic Admin Purge RPCs (Never Fail on FK RESTRICT / Ledger Locks)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_purge_order(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF current_user NOT IN ('service_role', 'postgres') THEN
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
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_purge_order(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_purge_order(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.rpc_admin_purge_restaurant(p_restaurant_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_oid uuid;
BEGIN
    IF current_user NOT IN ('service_role', 'postgres') THEN
        RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED';
    END IF;
    IF p_restaurant_id IS NULL THEN
        RETURN;
    END IF;

    FOR v_oid IN
        SELECT id FROM public.delivery_orders WHERE restaurant_id = p_restaurant_id
    LOOP
        PERFORM public.rpc_admin_purge_order(v_oid);
    END LOOP;

    DELETE FROM public.support_typing_states
    WHERE ticket_id IN (SELECT id FROM public.support_tickets WHERE restaurant_id = p_restaurant_id);
    DELETE FROM public.support_messages
    WHERE ticket_id IN (SELECT id FROM public.support_tickets WHERE restaurant_id = p_restaurant_id);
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
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_purge_restaurant(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_purge_restaurant(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.rpc_admin_purge_driver(p_driver_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF current_user NOT IN ('service_role', 'postgres') THEN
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

    UPDATE public.delivery_orders
    SET cancelled_by_driver_id = NULL
    WHERE cancelled_by_driver_id = p_driver_id;

    IF to_regclass('public.restaurant_courier_fee_ledger') IS NOT NULL THEN
        UPDATE public.restaurant_courier_fee_ledger
        SET driver_id = NULL
        WHERE driver_id = p_driver_id;
    END IF;

    DELETE FROM public.support_typing_states
    WHERE ticket_id IN (SELECT id FROM public.support_tickets WHERE driver_id = p_driver_id);
    DELETE FROM public.support_messages
    WHERE ticket_id IN (SELECT id FROM public.support_tickets WHERE driver_id = p_driver_id);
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
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_purge_driver(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_purge_driver(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.rpc_admin_purge_user_data(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_rid uuid;
BEGIN
    IF current_user NOT IN ('service_role', 'postgres') THEN
        RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED';
    END IF;
    IF p_user_id IS NULL THEN
        RETURN;
    END IF;

    PERFORM public.rpc_admin_revoke_user_sessions(p_user_id);

    FOR v_rid IN
        SELECT id FROM public.restaurants WHERE owner_user_id = p_user_id
    LOOP
        PERFORM public.rpc_admin_purge_restaurant(v_rid);
    END LOOP;

    PERFORM public.rpc_admin_purge_driver(p_user_id);

    UPDATE public.order_status_history
    SET changed_by = NULL
    WHERE changed_by = p_user_id;

    UPDATE public.registration_admin_internal_notes
    SET author_admin_id = NULL
    WHERE author_admin_id = p_user_id;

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
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_purge_user_data(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_purge_user_data(uuid) TO service_role;
