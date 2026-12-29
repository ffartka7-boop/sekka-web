-- =============================================================================
-- Migration 018 / 202612290018:
-- Upgrade Restaurant Support Chat RPCs to support:
--  1) Image messages (Camera & Gallery) stored in private `support-images` bucket
--  2) Voice messages (AAC .m4a) stored in private `support-audio` bucket
--  3) Bidirectional typing indicators (`admin_is_typing` via `support_typing_states`)
--  4) Full backward compatibility with existing 2-argument callers
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_or_create_restaurant_support_ticket()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := (SELECT auth.uid());
    v_rest_id uuid;
    v_ticket public.support_tickets%ROWTYPE;
    v_messages jsonb;
    v_admin_typing boolean := false;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTHENTICATION_REQUIRED';
    END IF;

    SELECT id INTO v_rest_id
    FROM public.restaurants
    WHERE owner_user_id = v_uid
    LIMIT 1;

    IF v_rest_id IS NULL THEN
        RAISE EXCEPTION 'RESTAURANT_NOT_FOUND';
    END IF;

    SELECT * INTO v_ticket
    FROM public.support_tickets
    WHERE restaurant_id = v_rest_id
      AND status IN ('open', 'pending_admin')
    ORDER BY updated_at DESC
    LIMIT 1;

    IF NOT FOUND THEN
        INSERT INTO public.support_tickets (restaurant_id, subject, status, participant_type)
        VALUES (v_rest_id, 'دعم فني للمطعم', 'open', 'restaurant')
        RETURNING * INTO v_ticket;

        INSERT INTO public.support_messages (ticket_id, sender_id, sender_role, message_text, is_read, message_type)
        VALUES (v_ticket.id, NULL, 'support', 'أهلاً بك في دعم المطاعم لسِكّة! فريقنا جاهز لمساعدتك فوراً.', true, 'text');
    END IF;

    SELECT coalesce(bool_or(s.is_typing AND s.updated_at >= pg_catalog.now() - interval '12 seconds'), false)
    INTO v_admin_typing
    FROM public.support_typing_states s
    WHERE s.ticket_id = v_ticket.id
      AND s.actor_role IN ('support', 'admin');

    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id,
        'ticket_id', m.ticket_id,
        'sender_role', m.sender_role,
        'message_text', m.message_text,
        'message_type', coalesce(m.message_type, 'text'),
        'image_storage_path', m.image_storage_path,
        'audio_storage_path', m.audio_storage_path,
        'audio_duration_sec', m.audio_duration_sec,
        'audio_mime_type', m.audio_mime_type,
        'is_read', m.is_read,
        'created_at', m.created_at
    ) ORDER BY m.created_at ASC), '[]'::jsonb)
    INTO v_messages
    FROM public.support_messages m
    WHERE m.ticket_id = v_ticket.id;

    RETURN jsonb_build_object(
        'ticket_id', v_ticket.id,
        'status', v_ticket.status,
        'subject', v_ticket.subject,
        'updated_at', v_ticket.updated_at,
        'admin_is_typing', v_admin_typing,
        'ticket', jsonb_build_object(
            'id', v_ticket.id,
            'status', v_ticket.status,
            'subject', v_ticket.subject,
            'updated_at', v_ticket.updated_at
        ),
        'messages', v_messages
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_or_create_restaurant_support_ticket() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_or_create_restaurant_support_ticket() TO authenticated;

DROP FUNCTION IF EXISTS public.send_restaurant_support_message(uuid, text);

CREATE OR REPLACE FUNCTION public.send_restaurant_support_message(
    p_ticket_id uuid,
    p_message_text text DEFAULT ''::text,
    p_message_type text DEFAULT 'text'::text,
    p_image_storage_path text DEFAULT NULL::text,
    p_audio_storage_path text DEFAULT NULL::text,
    p_audio_duration_sec numeric DEFAULT NULL::numeric,
    p_audio_mime_type text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := (SELECT auth.uid());
    v_clean text := trim(coalesce(p_message_text, ''));
    v_type text := lower(trim(coalesce(p_message_type, 'text')));
    v_img_path text := nullif(trim(coalesce(p_image_storage_path, '')), '');
    v_aud_path text := nullif(trim(coalesce(p_audio_storage_path, '')), '');
    v_aud_mime text := nullif(trim(coalesce(p_audio_mime_type, '')), '');
    v_ticket public.support_tickets%ROWTYPE;
    v_msg public.support_messages%ROWTYPE;
    v_now timestamptz := pg_catalog.now();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'AUTHENTICATION_REQUIRED';
    END IF;

    IF v_type NOT IN ('text', 'image', 'audio') THEN
        RAISE EXCEPTION 'INVALID_SUPPORT_MESSAGE_TYPE';
    END IF;

    SELECT * INTO v_ticket
    FROM public.support_tickets
    WHERE id = p_ticket_id
      AND participant_type = 'restaurant'
      AND restaurant_id IS NOT NULL
      AND public.user_owns_restaurant(restaurant_id)
      AND status IN ('open', 'pending_admin')
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SUPPORT_TICKET_NOT_FOUND';
    END IF;

    IF v_type = 'text' THEN
        IF length(v_clean) < 1 OR length(v_clean) > 2000 THEN
            RAISE EXCEPTION 'INVALID_SUPPORT_MESSAGE';
        END IF;
        v_img_path := NULL;
        v_aud_path := NULL;
    ELSIF v_type = 'image' THEN
        IF v_img_path IS NULL OR v_img_path LIKE '%..%' OR left(v_img_path, length(v_ticket.id::text) + 1) <> (v_ticket.id::text || '/') THEN
            RAISE EXCEPTION 'INVALID_SUPPORT_IMAGE_PATH';
        END IF;
        IF v_clean = '' THEN
            v_clean := 'صورة مرسلة من المطعم';
        END IF;
        v_aud_path := NULL;
    ELSIF v_type = 'audio' THEN
        IF v_aud_path IS NULL OR v_aud_path LIKE '%..%' OR left(v_aud_path, length(v_ticket.id::text) + 1) <> (v_ticket.id::text || '/') THEN
            RAISE EXCEPTION 'INVALID_SUPPORT_AUDIO_PATH';
        END IF;
        IF v_clean = '' THEN
            v_clean := 'رسالة صوتية';
        END IF;
        v_img_path := NULL;
    END IF;

    INSERT INTO public.support_messages (
        ticket_id,
        sender_id,
        sender_role,
        message_text,
        message_type,
        image_storage_path,
        audio_storage_path,
        audio_duration_sec,
        audio_mime_type,
        is_read
    )
    VALUES (
        v_ticket.id,
        v_uid,
        'restaurant',
        v_clean,
        v_type,
        v_img_path,
        v_aud_path,
        p_audio_duration_sec,
        v_aud_mime,
        false
    )
    RETURNING * INTO v_msg;

    UPDATE public.support_tickets
    SET status = 'pending_admin',
        updated_at = v_now
    WHERE id = v_ticket.id;

    INSERT INTO public.support_typing_states (ticket_id, actor_role, is_typing, updated_at)
    VALUES (v_ticket.id, 'restaurant', false, v_now)
    ON CONFLICT (ticket_id, actor_role) DO UPDATE SET
        is_typing = false,
        updated_at = v_now;

    RETURN jsonb_build_object(
        'id', v_msg.id,
        'ticket_id', v_msg.ticket_id,
        'sender_role', v_msg.sender_role,
        'message_text', v_msg.message_text,
        'message_type', v_msg.message_type,
        'image_storage_path', v_msg.image_storage_path,
        'audio_storage_path', v_msg.audio_storage_path,
        'audio_duration_sec', v_msg.audio_duration_sec,
        'audio_mime_type', v_msg.audio_mime_type,
        'is_read', v_msg.is_read,
        'created_at', v_msg.created_at
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.send_restaurant_support_message(uuid, text, text, text, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_restaurant_support_message(uuid, text, text, text, text, numeric, text) TO authenticated;
