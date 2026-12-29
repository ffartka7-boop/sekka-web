-- =============================================================================
-- Migration 021 / 202612290021: Exclude CANCELLED Orders from Separate 5 EGP Courier Fee
--
-- Changes:
-- 1. Updates `private.sync_restaurant_courier_fee_on_order()` so CANCELLED orders
--    NEVER incur the separate 5 EGP courier fee on the restaurant. If an order
--    transitions to CANCELLED, any open/DUE row for that order is deleted.
--    Only DELIVERED, COMPLETED, and RETURNED_TO_RESTAURANT orders are counted.
-- 2. Cleans up existing unpaid (DUE) CANCELLED rows in
--    `public.restaurant_courier_fee_ledger` immediately.
-- 3. Updates `public.rpc_get_restaurant_financial_overview` to exclude
--    `event_reason = 'CANCELLED'` from courier fee totals, counts, and records.
-- =============================================================================

-- 1. Trigger function: only DELIVERED, COMPLETED, RETURNED_TO_RESTAURANT incur courier fee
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
    -- Never charge 5 EGP for cancelled orders; remove any unpaid entry if cancelled
    IF NEW.status = 'CANCELLED' THEN
        DELETE FROM public.restaurant_courier_fee_ledger
        WHERE order_id = NEW.id
          AND fee_status = 'DUE';
        RETURN NEW;
    END IF;

    IF NEW.status NOT IN ('DELIVERED', 'COMPLETED', 'RETURNED_TO_RESTAURANT') THEN
        RETURN NEW;
    END IF;

    SELECT coalesce(ps.restaurant_courier_fee_egp, 5.00)
    INTO v_fee
    FROM public.platform_settings ps
    WHERE ps.id = 1;
    v_fee := coalesce(v_fee, 5.00);

    v_reason := CASE
        WHEN NEW.status IN ('DELIVERED', 'COMPLETED') THEN 'DELIVERED'
        ELSE 'RETURNED'
    END;

    v_had_driver := (NEW.assigned_driver_id IS NOT NULL OR NEW.cancelled_by_driver_id IS NOT NULL);
    v_recognized := coalesce(
        NEW.delivered_at,
        NEW.returned_to_restaurant_at,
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

-- 2. Remove existing unpaid CANCELLED entries so restaurant balances reflect the rule immediately
DELETE FROM public.restaurant_courier_fee_ledger
WHERE (event_reason = 'CANCELLED' OR order_final_status = 'CANCELLED')
  AND fee_status = 'DUE';

-- 3. Update restaurant financial overview RPC to exclude CANCELLED rows from courier fee totals & list
CREATE OR REPLACE FUNCTION public.rpc_get_restaurant_financial_overview(
    p_from timestamptz DEFAULT NULL,
    p_to timestamptz DEFAULT NULL,
    p_limit integer DEFAULT 25,
    p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := (SELECT auth.uid());
    v_rest_id uuid;
    v_safe_limit integer := greatest(1, least(coalesce(p_limit, 25), 100));
    v_safe_offset integer := greatest(0, coalesce(p_offset, 0));
    v_total_invoice numeric(14,2) := 0;
    v_total_delivery numeric(14,2) := 0;
    v_total_comm numeric(14,2) := 0;
    v_total_net numeric(14,2) := NULL;
    v_pending numeric(14,2) := 0;
    v_settled numeric(14,2) := 0;
    v_eligible_count integer := 0;
    v_has_rate boolean := false;
    v_total_rows integer := 0;
    v_records jsonb := '[]'::jsonb;
    v_settlements jsonb := '[]'::jsonb;
    v_courier_fee_unit numeric(12,2) := 5.00;
    v_courier_fee_total numeric(14,2) := 0;
    v_courier_fee_pending numeric(14,2) := 0;
    v_courier_fee_settled numeric(14,2) := 0;
    v_courier_fee_orders_count integer := 0;
    v_courier_fee_delivered_count integer := 0;
    v_courier_fee_returned_count integer := 0;
    v_courier_fee_records jsonb := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTHENTICATION_REQUIRED';
    END IF;

    SELECT id INTO v_rest_id
    FROM public.restaurants
    WHERE owner_user_id = v_uid
    LIMIT 1;

    SELECT coalesce(ps.restaurant_courier_fee_egp, 5.00)
    INTO v_courier_fee_unit
    FROM public.platform_settings ps
    WHERE ps.id = 1;
    v_courier_fee_unit := coalesce(v_courier_fee_unit, 5.00);

    IF v_rest_id IS NULL THEN
        RETURN jsonb_build_object(
            'total_invoice_value', 0,
            'total_delivery_fees', 0,
            'total_restaurant_commissions', 0,
            'total_restaurant_net_earnings', NULL,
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
        coalesce(sum(coalesce(l.commission_amount, 0)), 0),
        CASE WHEN count(l.commission_amount) > 0
            THEN coalesce(sum(coalesce(l.net_restaurant_amount, l.invoice_total - l.commission_amount)), 0)
            ELSE NULL
        END,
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

    -- Exclude CANCELLED orders completely from courier order fee totals & counts
    SELECT
        coalesce(sum(CASE WHEN cf.fee_status <> 'WAIVED' THEN cf.fee_amount_egp ELSE 0 END), 0),
        coalesce(sum(CASE WHEN cf.fee_status = 'DUE' THEN cf.fee_amount_egp ELSE 0 END), 0),
        coalesce(sum(CASE WHEN cf.fee_status = 'SETTLED' THEN cf.fee_amount_egp ELSE 0 END), 0),
        count(*) FILTER (WHERE cf.fee_status <> 'WAIVED')::integer,
        count(*) FILTER (WHERE cf.fee_status <> 'WAIVED' AND cf.event_reason = 'DELIVERED')::integer,
        count(*) FILTER (WHERE cf.fee_status <> 'WAIVED' AND cf.event_reason = 'RETURNED')::integer
    INTO
        v_courier_fee_total,
        v_courier_fee_pending,
        v_courier_fee_settled,
        v_courier_fee_orders_count,
        v_courier_fee_delivered_count,
        v_courier_fee_returned_count
    FROM public.restaurant_courier_fee_ledger cf
    WHERE cf.restaurant_id = v_rest_id
      AND cf.event_reason <> 'CANCELLED'
      AND cf.order_final_status <> 'CANCELLED'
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
          AND cf.event_reason <> 'CANCELLED'
          AND cf.order_final_status <> 'CANCELLED'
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
        'courier_fee_cancelled_count', v_courier_fee_returned_count,
        'courier_fee_records', v_courier_fee_records
    );
END;
$$;
