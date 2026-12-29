-- =============================================================================
-- Migration 016 / 202612290016: Critical Security Hardening & Lockdown
--  1) Fix SECURITY DEFINER current_user bypass in restaurant/order/driver guards
--     by checking real JWT role (`request.jwt.claim.role` / `request.jwt.claims`).
--  2) Revoke ALL TRUNCATE / direct write grants from anon & authenticated on
--     admin, system, financial, audit, and RPC-managed tables (TRUNCATE bypasses RLS).
--  3) Revoke EXECUTE from PUBLIC, anon, authenticated on admin-only RPCs
--     (rpc_admin_assign_order_to_driver, rpc_admin_unassign_order,
--      rpc_admin_review_driver_change_request, rpc_admin_review_driver_registration).
--  4) Revoke EXECUTE from PUBLIC, anon on authenticated-only SECURITY DEFINER RPCs
--     and revoke trigger helper execution from anon/authenticated.
-- =============================================================================

-- 1. Harden trigger guard functions using real JWT role instead of current_user
CREATE OR REPLACE FUNCTION public.prevent_restaurant_self_approval()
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
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_order_tampering_by_restaurant()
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
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_driver_restricted_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_req_role text := coalesce(
        nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
        nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
        current_user
    );
BEGIN
    IF v_req_role IN ('authenticated', 'anon') AND NOT private.is_platform_admin() THEN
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

-- 2. Revoke TRUNCATE / direct write privileges from anon & authenticated (RLS does NOT block TRUNCATE)
REVOKE ALL ON TABLE
    public.platform_admins,
    public.admin_audit_logs,
    public.registration_admin_internal_notes,
    public.delivery_verification_codes,
    public.web_applications
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
    public.platform_admins,
    public.admin_audit_logs,
    public.registration_admin_internal_notes,
    public.delivery_verification_codes,
    public.web_applications
TO service_role;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE
    public.app_controls,
    public.storage_cleanup_runs,
    public.operating_cities,
    public.operating_zones,
    public.order_return_requests,
    public.driver_change_requests,
    public.support_typing_states,
    public.radar_available_orders,
    public.driver_assigned_orders
FROM PUBLIC, anon, authenticated;

-- Preserve legitimate client read access (still filtered by RLS where enabled)
GRANT SELECT ON TABLE public.operating_cities TO anon, authenticated;
GRANT SELECT ON TABLE
    public.app_controls,
    public.operating_zones,
    public.order_return_requests,
    public.driver_change_requests,
    public.support_typing_states,
    public.radar_available_orders,
    public.driver_assigned_orders
TO authenticated;

-- Also strip any stray TRUNCATE / REFERENCES / TRIGGER across every public table for anon/authenticated
DO $$
DECLARE
    v_tbl record;
BEGIN
    FOR v_tbl IN
        SELECT schemaname, tablename
        FROM pg_tables
        WHERE schemaname = 'public'
    LOOP
        EXECUTE format('REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE %I.%I FROM PUBLIC, anon, authenticated', v_tbl.schemaname, v_tbl.tablename);
    END LOOP;
END $$;

-- 3. Restrict admin-only RPCs strictly to service_role (Edge Function verifies Google Owner/Admin token)
REVOKE ALL ON FUNCTION public.rpc_admin_assign_order_to_driver(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_assign_order_to_driver(uuid, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_admin_unassign_order(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_unassign_order(uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_admin_review_driver_change_request(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_review_driver_change_request(uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_admin_review_driver_registration(uuid, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_review_driver_registration(uuid, text, text, boolean) TO service_role;

-- 4. Lock down authenticated-only SECURITY DEFINER RPCs from anonymous callers
REVOKE ALL ON FUNCTION public.mark_driver_arrived_at_customer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_driver_arrived_at_customer(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.upsert_driver_location(double precision, double precision, numeric, numeric, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_driver_location(double precision, double precision, numeric, numeric, numeric, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.send_support_message(uuid, text, text, text, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_support_message(uuid, text, text, text, text, numeric, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.set_support_typing(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_support_typing(uuid, boolean) TO authenticated, service_role;

-- 5. Revoke direct execution of internal trigger functions from anon/authenticated
REVOKE ALL ON FUNCTION public.prevent_restaurant_ledger_tampering() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_driver_ledger_tampering() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_branch_delete_with_history() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_restaurant_self_approval() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_order_tampering_by_restaurant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_profile_account_type() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_delivery_orders_track_proof_timestamps() FROM PUBLIC, anon, authenticated;
