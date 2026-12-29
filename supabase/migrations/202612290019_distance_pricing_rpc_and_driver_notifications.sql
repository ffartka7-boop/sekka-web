-- ============================================================================
-- Migration 019: Live Distance/KM Pricing Calculator RPC & Driver Notifications
-- Unified across SEKKA Food, SEKKA Delivery, and SEKKA Web Admin
-- ============================================================================

-- 1. Ensure platform_settings is in supabase_realtime for instant live pricing sync
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'platform_settings'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.platform_settings;
    END IF;
END $$;

-- 2. Live Distance / KM Delivery Fee Calculator RPC
--    Minimum delivery fee is enforced >= 50 EGP (configurable in Admin Panel).
--    Every km beyond base_distance_km is charged at price_per_extra_km (controlled by Admin Panel).
CREATE OR REPLACE FUNCTION public.rpc_estimate_delivery_fee(
    p_pickup_lat double precision,
    p_pickup_lng double precision,
    p_dropoff_lat double precision,
    p_dropoff_lng double precision,
    p_route_distance_km double precision DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_min_fee numeric := 50.00;
    v_base_km numeric := 3.00;
    v_per_extra_km numeric := 5.00;
    v_dlat double precision;
    v_dlng double precision;
    v_a double precision;
    v_haversine_km double precision;
    v_distance_km numeric;
    v_extra_km numeric;
    v_extra_fee numeric;
    v_estimated_fee numeric;
BEGIN
    SELECT
        GREATEST(50.00, coalesce(ps.min_delivery_fee, 50.00)),
        GREATEST(0.00, coalesce(ps.base_distance_km, 3.00)),
        GREATEST(0.00, coalesce(ps.price_per_extra_km, 5.00))
    INTO v_min_fee, v_base_km, v_per_extra_km
    FROM public.platform_settings ps
    WHERE ps.id = 1;

    IF p_route_distance_km IS NOT NULL AND p_route_distance_km > 0 THEN
        v_distance_km := round(p_route_distance_km::numeric, 2);
    ELSE
        v_dlat := radians(p_dropoff_lat - p_pickup_lat);
        v_dlng := radians(p_dropoff_lng - p_pickup_lng);
        v_a := power(sin(v_dlat / 2.0), 2)
             + cos(radians(p_pickup_lat)) * cos(radians(p_dropoff_lat)) * power(sin(v_dlng / 2.0), 2);
        v_haversine_km := 2.0 * 6371.0 * asin(least(1.0, sqrt(greatest(0.0, v_a))));
        v_distance_km := round((v_haversine_km * 1.28)::numeric, 2);
    END IF;

    v_extra_km := GREATEST(0.00, round((v_distance_km - v_base_km)::numeric, 2));
    v_extra_fee := round((v_extra_km * v_per_extra_km)::numeric, 2);
    v_estimated_fee := GREATEST(v_min_fee, round((v_min_fee + v_extra_fee)::numeric, 0));

    RETURN jsonb_build_object(
        'distance_km', v_distance_km,
        'min_delivery_fee', v_min_fee,
        'base_distance_km', v_base_km,
        'price_per_extra_km', v_per_extra_km,
        'extra_distance_km', v_extra_km,
        'extra_distance_fee', v_extra_fee,
        'estimated_delivery_fee', v_estimated_fee
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_estimate_delivery_fee(double precision, double precision, double precision, double precision, double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_estimate_delivery_fee(double precision, double precision, double precision, double precision, double precision) TO authenticated, service_role;

-- 3. Driver Notifications Center Table (Real-time + RLS)
CREATE TABLE IF NOT EXISTS public.driver_notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    driver_id uuid NOT NULL REFERENCES public.drivers(id) ON DELETE CASCADE,
    order_id uuid REFERENCES public.delivery_orders(id) ON DELETE SET NULL,
    notification_type text NOT NULL DEFAULT 'GENERAL',
    title_ar text NOT NULL,
    body_ar text NOT NULL,
    is_read boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    related_entity_id uuid,
    related_entity_type text,
    event_dedupe_key text UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_driver_notifications_driver_created
    ON public.driver_notifications (driver_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_driver_notifications_driver_unread
    ON public.driver_notifications (driver_id, is_read)
    WHERE is_read = false;

ALTER TABLE public.driver_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS driver_notifications_select_own ON public.driver_notifications;
CREATE POLICY driver_notifications_select_own
    ON public.driver_notifications
    FOR SELECT
    TO authenticated
    USING (driver_id = auth.uid());

DROP POLICY IF EXISTS driver_notifications_update_own ON public.driver_notifications;
CREATE POLICY driver_notifications_update_own
    ON public.driver_notifications
    FOR UPDATE
    TO authenticated
    USING (driver_id = auth.uid())
    WITH CHECK (driver_id = auth.uid());

GRANT SELECT, UPDATE ON public.driver_notifications TO authenticated;
GRANT ALL ON public.driver_notifications TO service_role;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'driver_notifications'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.driver_notifications;
    END IF;
END $$;

-- 4. Driver Notification Read RPCs
CREATE OR REPLACE FUNCTION public.rpc_mark_driver_notification_read(p_notification_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid uuid := auth.uid();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED';
    END IF;

    UPDATE public.driver_notifications
    SET is_read = true
    WHERE id = p_notification_id
      AND driver_id = v_uid;

    RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_mark_all_driver_notifications_read()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_count integer := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED';
    END IF;

    UPDATE public.driver_notifications
    SET is_read = true
    WHERE driver_id = v_uid
      AND is_read = false;

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN jsonb_build_object('ok', true, 'updated', v_count);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_mark_driver_notification_read(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_mark_driver_notification_read(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rpc_mark_all_driver_notifications_read() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_mark_all_driver_notifications_read() TO authenticated, service_role;

-- 5. Automatic Triggers populating driver_notifications in Real Time
CREATE OR REPLACE FUNCTION public.fn_notify_driver_on_order_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_ref text;
    v_rest_name text;
    v_fee numeric;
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

    -- Case 2: Assigned order cancelled
    IF NEW.assigned_driver_id IS NOT NULL
       AND TG_OP = 'UPDATE'
       AND NEW.status = 'CANCELLED'
       AND OLD.status IS DISTINCT FROM 'CANCELLED' THEN
        INSERT INTO public.driver_notifications (
            driver_id, order_id, notification_type, title_ar, body_ar,
            related_entity_id, related_entity_type, event_dedupe_key
        ) VALUES (
            NEW.assigned_driver_id,
            NEW.id,
            'ORDER_CANCELLED',
            'تم إلغاء الطلب (' || v_ref || ')',
            'يرجى مراجعة حالة الطلب وإرجاعه إلى ' || coalesce(v_rest_name, 'المطعم') || ' وإدخال كود الإرجاع إذا كنت قد استلمته.',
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

DROP TRIGGER IF EXISTS trg_driver_notify_on_order_change ON public.delivery_orders;
CREATE TRIGGER trg_driver_notify_on_order_change
    AFTER INSERT OR UPDATE OF assigned_driver_id, status
    ON public.delivery_orders
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_notify_driver_on_order_change();

CREATE OR REPLACE FUNCTION public.fn_notify_driver_on_return_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.driver_id IS NOT NULL THEN
        INSERT INTO public.driver_notifications (
            driver_id, order_id, notification_type, title_ar, body_ar,
            related_entity_id, related_entity_type, event_dedupe_key
        ) VALUES (
            NEW.driver_id,
            NEW.order_id,
            'ORDER_RETURN',
            'طلب إرجاع أوردر للمطعم',
            coalesce(nullif(NEW.reason_ar, ''), 'يرجى إعادة الطلب للمطعم والحصول على كود تأكيد الإرجاع لإغلاق المهمة.'),
            NEW.order_id,
            'ORDER',
            'drv_return_req_' || NEW.id::text
        ) ON CONFLICT (event_dedupe_key) DO NOTHING;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_driver_notify_on_return_request ON public.order_return_requests;
CREATE TRIGGER trg_driver_notify_on_return_request
    AFTER INSERT
    ON public.order_return_requests
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_notify_driver_on_return_request();

CREATE OR REPLACE FUNCTION public.fn_notify_driver_on_support_reply()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_driver_id uuid;
    v_title text;
    v_body text;
BEGIN
    IF lower(coalesce(NEW.sender_role, '')) NOT IN ('support', 'admin') THEN
        RETURN NEW;
    END IF;

    SELECT st.driver_id INTO v_driver_id
    FROM public.support_tickets st
    WHERE st.id = NEW.ticket_id;

    IF v_driver_id IS NULL THEN
        RETURN NEW;
    END IF;

    v_title := CASE lower(coalesce(NEW.message_type, 'text'))
        WHEN 'audio' THEN 'رسالة صوتية من دعم سِكّة'
        WHEN 'image' THEN 'صورة جديدة من دعم سِكّة'
        ELSE 'رد جديد من دعم سِكّة'
    END;

    v_body := CASE lower(coalesce(NEW.message_type, 'text'))
        WHEN 'audio' THEN 'استمع للرسالة الصوتية من داخل شاشة الدعم الفني.'
        WHEN 'image' THEN coalesce(nullif(NEW.message_text, ''), 'أرسلت الإدارة صورة توضيحية داخل محادثة الدعم.')
        ELSE left(coalesce(NEW.message_text, 'لديك رد جديد من فريق الدعم الفني.'), 220)
    END;

    INSERT INTO public.driver_notifications (
        driver_id, notification_type, title_ar, body_ar,
        related_entity_id, related_entity_type, event_dedupe_key
    ) VALUES (
        v_driver_id,
        'SUPPORT_REPLY',
        v_title,
        v_body,
        NEW.ticket_id,
        'SUPPORT',
        'drv_support_msg_' || NEW.id::text
    ) ON CONFLICT (event_dedupe_key) DO NOTHING;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_driver_notify_on_support_reply ON public.support_messages;
CREATE TRIGGER trg_driver_notify_on_support_reply
    AFTER INSERT
    ON public.support_messages
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_notify_driver_on_support_reply();

CREATE OR REPLACE FUNCTION public.fn_notify_driver_on_change_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status AND upper(NEW.status) IN ('APPROVED', 'REJECTED') THEN
        INSERT INTO public.driver_notifications (
            driver_id, notification_type, title_ar, body_ar,
            related_entity_id, related_entity_type, event_dedupe_key
        ) VALUES (
            NEW.driver_id,
            'CHANGE_REQUEST',
            CASE upper(NEW.status)
                WHEN 'APPROVED' THEN 'تمت الموافقة على طلب تحديث المستند'
                ELSE 'ملاحظة على طلب تحديث المستند'
            END,
            coalesce(
                nullif(NEW.admin_notes_ar, ''),
                CASE upper(NEW.status)
                    WHEN 'APPROVED' THEN 'تم اعتماد التحديث بنجاح وتطبيقه على حسابك.'
                    ELSE 'لم يتم اعتماد الطلب، يرجى مراجعة البيانات وإعادة الإرسال.'
                END
            ),
            NEW.id,
            'ACCOUNT',
            'drv_change_req_' || NEW.id::text || '_' || upper(NEW.status)
        ) ON CONFLICT (event_dedupe_key) DO NOTHING;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_driver_notify_on_change_request ON public.driver_change_requests;
CREATE TRIGGER trg_driver_notify_on_change_request
    AFTER UPDATE OF status
    ON public.driver_change_requests
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_notify_driver_on_change_request();

-- Seed one welcome update notification for existing drivers (idempotent)
INSERT INTO public.driver_notifications (
    driver_id, notification_type, title_ar, body_ar,
    related_entity_type, event_dedupe_key
)
SELECT
    d.id,
    'ADMIN_BROADCAST',
    'أهلاً بك في مركز إشعارات سِكّة توصيل المحدّث',
    'ستصلك هنا فوراً كل تنبيهات الطلبات المعيّنة، إلغاءات وإرجاعات الطلبات، ردود الدعم الفني، وتنبيهات الإدارة لحظة بلحظة.',
    'SYSTEM',
    'drv_welcome_v102_' || d.id::text
FROM public.drivers d
ON CONFLICT (event_dedupe_key) DO NOTHING;
