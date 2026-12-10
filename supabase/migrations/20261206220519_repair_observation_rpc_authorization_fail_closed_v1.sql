-- Only the two approved observation RPC authorization guards change.
SET LOCAL search_path = pg_catalog, public, private, extensions;
DO $drift$ BEGIN
  if md5(pg_get_functiondef('public.submit_daily_layer_wear_memory_v1(uuid,text,uuid,uuid,uuid,uuid,text,text,integer,integer,jsonb,text,numeric,text,jsonb,text,uuid)'::regprocedure)) is distinct from 'e8c4d6d9fbab2ba0a292ace2bef68e95' then raise exception 'Authorization repair drift detected: submit_daily_layer_wear_memory_v1'; end if;
  if (select pg_get_userbyid(proowner) <> 'postgres' or proacl::text is distinct from '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}' from pg_proc where oid='public.submit_daily_layer_wear_memory_v1(uuid,text,uuid,uuid,uuid,uuid,text,text,integer,integer,jsonb,text,numeric,text,jsonb,text,uuid)'::regprocedure) then raise exception 'Authorization repair metadata drift: submit_daily_layer_wear_memory_v1'; end if;
  if md5(pg_get_functiondef('public.submit_layer_recommendation_feedback_v1(uuid,text,uuid,uuid,text,text,text,text,text,integer,integer,text,numeric,text,jsonb,uuid)'::regprocedure)) is distinct from '357eba3b6847566c3adce3e083aa8620' then raise exception 'Authorization repair drift detected: submit_layer_recommendation_feedback_v1'; end if;
  if (select pg_get_userbyid(proowner) <> 'postgres' or proacl::text is distinct from '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}' from pg_proc where oid='public.submit_layer_recommendation_feedback_v1(uuid,text,uuid,uuid,text,text,text,text,text,integer,integer,text,numeric,text,jsonb,uuid)'::regprocedure) then raise exception 'Authorization repair metadata drift: submit_layer_recommendation_feedback_v1'; end if;
END $drift$;

CREATE OR REPLACE FUNCTION public.submit_daily_layer_wear_memory_v1(p_user uuid, p_wear_date text, p_anchor_fragrance_id uuid, p_companion_fragrance_id uuid, p_lead_fragrance_id uuid, p_accent_fragrance_id uuid, p_layer_mode text, p_ratio_label text DEFAULT NULL::text, p_anchor_sprays integer DEFAULT NULL::integer, p_companion_sprays integer DEFAULT NULL::integer, p_placement jsonb DEFAULT '{}'::jsonb, p_context text DEFAULT NULL::text, p_temperature numeric DEFAULT NULL::numeric, p_recommendation_identity text DEFAULT NULL::text, p_presentation_payload jsonb DEFAULT '{}'::jsonb, p_acceptance_source text DEFAULT 'layered_double_tap_lock'::text, p_idempotency_key uuid DEFAULT gen_random_uuid())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_auth_user uuid := auth.uid();
  v_request_role text := coalesce(auth.role(), '');
  v_layer_mode text := lower(coalesce(nullif(p_layer_mode, ''), ''));
  v_acceptance_source text := lower(coalesce(nullif(p_acceptance_source, ''), ''));
  v_event_id uuid;
  v_inserted boolean := false;
  v_wear_date date;
  v_idempotency_key uuid := coalesce(p_idempotency_key, gen_random_uuid());
  v_placement jsonb := coalesce(p_placement, '{}'::jsonb);
  v_presentation_payload jsonb := coalesce(p_presentation_payload, '{}'::jsonb);
begin
  if not coalesce(
    p_user is not null
    and (
      v_request_role = 'service_role'
      or session_user = 'postgres'
      or (v_request_role = 'authenticated' and p_user = v_auth_user)
    ),
    false
  ) then
    raise exception 'Access denied: p_user must match auth.uid() for daily layer memory.'
      using errcode = '42501';
  end if;

  if p_wear_date is null or p_wear_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Daily layer memory requires an ISO wear date.'
      using errcode = '22023';
  end if;
  v_wear_date := p_wear_date::date;

  if p_anchor_fragrance_id is null
    or p_companion_fragrance_id is null
    or p_lead_fragrance_id is null
    or p_accent_fragrance_id is null
  then
    raise exception 'Daily layer memory requires anchor, companion, lead, and accent fragrance IDs.'
      using errcode = '23502';
  end if;

  if p_anchor_fragrance_id = p_companion_fragrance_id then
    raise exception 'Daily layer memory requires two distinct paired fragrances.'
      using errcode = '22023';
  end if;

  if p_lead_fragrance_id = p_accent_fragrance_id then
    raise exception 'Daily layer memory requires distinct lead and accent fragrances.'
      using errcode = '22023';
  end if;

  if p_lead_fragrance_id not in (p_anchor_fragrance_id, p_companion_fragrance_id)
    or p_accent_fragrance_id not in (p_anchor_fragrance_id, p_companion_fragrance_id)
  then
    raise exception 'Daily layer memory lead and accent must match the displayed pair.'
      using errcode = '22023';
  end if;

  if v_layer_mode not in ('balance', 'bold', 'smooth', 'wild') then
    raise exception 'Invalid daily layer memory mode: %', p_layer_mode
      using errcode = '22023';
  end if;

  if v_acceptance_source not in ('layered_double_tap_lock', 'layer_card_wear_confirmed', 'today_card_accept') then
    raise exception 'Invalid daily layer memory acceptance source: %', p_acceptance_source
      using errcode = '22023';
  end if;

  if jsonb_typeof(v_placement) <> 'object' then
    raise exception 'Daily layer memory placement must be a JSON object.'
      using errcode = '22023';
  end if;

  if jsonb_typeof(v_presentation_payload) <> 'object' then
    raise exception 'Daily layer memory presentation payload must be a JSON object.'
      using errcode = '22023';
  end if;

  insert into public.daily_layer_wear_memory_v1 (
    user_id,
    wear_date,
    anchor_fragrance_id,
    companion_fragrance_id,
    lead_fragrance_id,
    accent_fragrance_id,
    layer_mode,
    ratio_label,
    anchor_sprays,
    companion_sprays,
    placement,
    context_key,
    temperature,
    recommendation_identity,
    presentation_payload,
    acceptance_source,
    idempotency_key
  )
  values (
    p_user,
    v_wear_date,
    p_anchor_fragrance_id,
    p_companion_fragrance_id,
    p_lead_fragrance_id,
    p_accent_fragrance_id,
    v_layer_mode,
    nullif(p_ratio_label, ''),
    p_anchor_sprays,
    p_companion_sprays,
    v_placement,
    nullif(lower(coalesce(p_context, '')), ''),
    p_temperature,
    nullif(p_recommendation_identity, ''),
    v_presentation_payload,
    v_acceptance_source,
    v_idempotency_key
  )
  on conflict (user_id, idempotency_key) do nothing
  returning id into v_event_id;

  if v_event_id is not null then
    v_inserted := true;
  else
    select id
    into v_event_id
    from public.daily_layer_wear_memory_v1
    where user_id = p_user
      and idempotency_key = v_idempotency_key;
  end if;

  if v_event_id is null then
    raise exception 'Daily layer memory idempotency lookup failed.'
      using errcode = '23505';
  end if;

  return jsonb_build_object(
    'status', 'recorded',
    'event_id', v_event_id,
    'inserted', v_inserted,
    'layer_mode', v_layer_mode
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.submit_layer_recommendation_feedback_v1(p_user uuid, p_feedback_type text, p_anchor_fragrance_id uuid, p_companion_fragrance_id uuid, p_recommendation_identity text DEFAULT NULL::text, p_layer_mode text DEFAULT NULL::text, p_lead_role text DEFAULT NULL::text, p_companion_role text DEFAULT NULL::text, p_ratio_label text DEFAULT NULL::text, p_anchor_sprays integer DEFAULT NULL::integer, p_companion_sprays integer DEFAULT NULL::integer, p_context text DEFAULT NULL::text, p_temperature numeric DEFAULT NULL::numeric, p_wear_date text DEFAULT NULL::text, p_presentation_payload jsonb DEFAULT '{}'::jsonb, p_idempotency_key uuid DEFAULT gen_random_uuid())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_auth_user uuid := auth.uid();
  v_request_role text := coalesce(auth.role(), '');
  v_feedback_type text := lower(coalesce(nullif(p_feedback_type, ''), ''));
  v_event_id uuid;
  v_inserted boolean := false;
  v_wear_date date := null;
  v_idempotency_key uuid := coalesce(p_idempotency_key, gen_random_uuid());
  v_presentation_payload jsonb := coalesce(p_presentation_payload, '{}'::jsonb);
begin
  if not coalesce(
    p_user is not null
    and (
      v_request_role = 'service_role'
      or session_user = 'postgres'
      or (v_request_role = 'authenticated' and p_user = v_auth_user)
    ),
    false
  ) then
    raise exception 'Access denied: p_user must match auth.uid() for layer feedback.'
      using errcode = '42501';
  end if;

  if v_feedback_type not in ('too_strong', 'too_weak', 'doesnt_work') then
    raise exception 'Invalid layer feedback type: %', p_feedback_type
      using errcode = '22023';
  end if;

  if p_anchor_fragrance_id is null or p_companion_fragrance_id is null then
    raise exception 'Layer feedback requires anchor and companion fragrance IDs.'
      using errcode = '23502';
  end if;

  if p_anchor_fragrance_id = p_companion_fragrance_id then
    raise exception 'Layer feedback requires two distinct fragrances.'
      using errcode = '22023';
  end if;

  if p_layer_mode is not null
    and nullif(lower(p_layer_mode), '') is not null
    and lower(p_layer_mode) not in ('balance', 'bold', 'smooth', 'wild')
  then
    raise exception 'Invalid layer mode: %', p_layer_mode
      using errcode = '22023';
  end if;

  if jsonb_typeof(v_presentation_payload) <> 'object' then
    raise exception 'Layer feedback presentation payload must be a JSON object.'
      using errcode = '22023';
  end if;

  if p_wear_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    v_wear_date := p_wear_date::date;
  end if;

  insert into public.layer_recommendation_feedback_v1 (
    user_id,
    feedback_type,
    anchor_fragrance_id,
    companion_fragrance_id,
    recommendation_identity,
    layer_mode,
    lead_role,
    companion_role,
    ratio_label,
    anchor_sprays,
    companion_sprays,
    context_key,
    temperature,
    wear_date,
    presentation_payload,
    idempotency_key
  )
  values (
    p_user,
    v_feedback_type,
    p_anchor_fragrance_id,
    p_companion_fragrance_id,
    nullif(p_recommendation_identity, ''),
    nullif(lower(coalesce(p_layer_mode, '')), ''),
    nullif(p_lead_role, ''),
    nullif(p_companion_role, ''),
    nullif(p_ratio_label, ''),
    p_anchor_sprays,
    p_companion_sprays,
    nullif(lower(coalesce(p_context, '')), ''),
    p_temperature,
    v_wear_date,
    v_presentation_payload,
    v_idempotency_key
  )
  on conflict (user_id, idempotency_key) do nothing
  returning id into v_event_id;

  if v_event_id is not null then
    v_inserted := true;
  else
    select id
    into v_event_id
    from public.layer_recommendation_feedback_v1
    where user_id = p_user
      and idempotency_key = v_idempotency_key;
  end if;

  if v_event_id is null then
    raise exception 'Layer feedback idempotency lookup failed.'
      using errcode = '23505';
  end if;

  return jsonb_build_object(
    'status', 'recorded',
    'event_id', v_event_id,
    'inserted', v_inserted,
    'feedback_type', v_feedback_type
  );
end;
$function$;

DO $verify$ BEGIN
  if md5(pg_get_functiondef('public.submit_daily_layer_wear_memory_v1(uuid,text,uuid,uuid,uuid,uuid,text,text,integer,integer,jsonb,text,numeric,text,jsonb,text,uuid)'::regprocedure)) is distinct from 'ac8078639bc910187ec50a8883dbb77c' then raise exception 'Authorization repair verification failed: submit_daily_layer_wear_memory_v1'; end if;
  if (select pg_get_userbyid(proowner) <> 'postgres' or proacl::text is distinct from '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}' from pg_proc where oid='public.submit_daily_layer_wear_memory_v1(uuid,text,uuid,uuid,uuid,uuid,text,text,integer,integer,jsonb,text,numeric,text,jsonb,text,uuid)'::regprocedure) then raise exception 'Authorization repair changed owner/grants: submit_daily_layer_wear_memory_v1'; end if;
  if md5(pg_get_functiondef('public.submit_layer_recommendation_feedback_v1(uuid,text,uuid,uuid,text,text,text,text,text,integer,integer,text,numeric,text,jsonb,uuid)'::regprocedure)) is distinct from '3f8e0249dc360483e7a2dce65f930953' then raise exception 'Authorization repair verification failed: submit_layer_recommendation_feedback_v1'; end if;
  if (select pg_get_userbyid(proowner) <> 'postgres' or proacl::text is distinct from '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}' from pg_proc where oid='public.submit_layer_recommendation_feedback_v1(uuid,text,uuid,uuid,text,text,text,text,text,integer,integer,text,numeric,text,jsonb,uuid)'::regprocedure) then raise exception 'Authorization repair changed owner/grants: submit_layer_recommendation_feedback_v1'; end if;
END $verify$;
