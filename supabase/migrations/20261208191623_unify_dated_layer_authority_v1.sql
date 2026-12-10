-- Signed-in recommendation selection and acceptance only. No data backfill.
DO $phase3$
DECLARE
  baseline record;
  target regprocedure;
  original text;
  updated text;
BEGIN
  PERFORM set_config('search_path', 'pg_catalog, public, extensions', true);
  PERFORM set_config('lock_timeout', '5s', true);

  IF md5(pg_get_viewdef('private.recommendation_eligible_items_v1'::regclass, true))
        IS DISTINCT FROM 'ad902b95c3b57b215158edaf5b621103'
     OR md5(pg_get_viewdef('public.fragrance_canonical_resolution_v1'::regclass, true))
        IS DISTINCT FROM 'ec9c1abdb67d5d103003ead728e06546'
     OR NOT EXISTS (
       SELECT 1 FROM pg_index
       WHERE indexrelid = to_regclass('public.fragrance_canonical_aliases_v1_one_active_alias_idx')
         AND indisunique AND indisvalid
     ) THEN
    RAISE EXCEPTION 'Layer identity/eligibility dependency drift';
  END IF;
  FOR baseline IN SELECT * FROM (VALUES
    ('private.get_layer_mode_candidate_scores_v1(uuid,uuid,text,text,numeric,text,text,uuid[],uuid)', '2bf0b3010c19152ad8e0bccf8716e664', true, '{postgres=X/postgres,=X/postgres}'),
    ('private.pick_layer_mode_candidate_v1(uuid,uuid,text,text,numeric,text,text,uuid[],uuid)', '596d47bc2da890e34c9d4b0d5d448ab7', true, '{postgres=X/postgres,=X/postgres}'),
    ('private.pick_layer_mode_candidate_by_date_v1(uuid,uuid,text,text,numeric,text,text,uuid[],uuid)', '70099bbac40a7b345c63194004e9550c', true, '{postgres=X/postgres}'),
    ('public.get_layer_for_card_mode_v1(uuid,uuid,text,text,numeric,text,text,uuid[])', 'a2600a3e65d253428b55fbd048763d7a', true, '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_layer_for_card_mode_v2(uuid,uuid,text,text,numeric,text,text,uuid[])', '44e6f9175d90edc19054bb04a05356b8', true, '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_layer_for_card_v1(uuid,uuid,text,numeric,text,text)', '3e60614fd4d03ca335a9f0432de79117', true, '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_layer_for_pick_v1(uuid,uuid,numeric,text,text,text)', '05dbae23dacf6e7e7639b7c612a6c835', true, '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_layer_for_pick_v2(uuid,uuid,numeric,text,text,text)', 'afc24e95a580ec4aa96d0acbd724d54a', true, '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_signed_in_card_contract_v7(uuid,numeric,text,text,text,integer)', 'a10398d3841653e1182ef4a929fb611a', true, '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_weekly_planner_candidates_v1(uuid,text,numeric,text,text)', '4f899fcc778308b5281376c635353039', true, '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.accept_oracle_selection_v1(uuid,uuid,uuid,text,text)', '393dbd6bee4498055069cb9589905e1e', true, '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('private.accept_pick_with_layer_v2(uuid,uuid,uuid,text,text)', 'df58b8db216c78b7c0abb66866067b60', true, '{postgres=X/postgres,service_role=X/postgres}'),
    ('public.accept_pick_with_layer_v2(uuid,uuid,uuid,text,text)', 'ca466164fadfc1511e09b978820c61d7', false, '{postgres=X/postgres}'),
    ('public.log_layer_wear_event_v1(uuid,uuid,uuid,text,text)', '624bd8b9ad8fedb4b6f5788f0942db91', false, '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.resolve_layer_spray_pattern_v1(uuid,uuid,text,text)', '3c5115cbfa5ca8401b6bfc8d95f69db1', true, '{=X/postgres,postgres=X/postgres,service_role=X/postgres}'),
    ('public.get_guest_oracle_home_v6(numeric,text,text,text)', '2b9e6606ffaa7ae5f7077079fb13f693', true, '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}')
  ) AS expected(signature, fingerprint, definer, acl)
  LOOP
    target := to_regprocedure(baseline.signature);
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p WHERE p.oid = target
      AND md5(pg_get_functiondef(p.oid)) = baseline.fingerprint
      AND pg_get_userbyid(p.proowner) = 'postgres' AND p.prosecdef = baseline.definer
      AND coalesce(p.proacl, acldefault('f', p.proowner)) @> baseline.acl::aclitem[]
      AND coalesce(p.proacl, acldefault('f', p.proowner)) <@ baseline.acl::aclitem[]
    ) THEN
      RAISE EXCEPTION 'Layer contract or permission drift: %', baseline.signature;
    END IF;
  END LOOP;

  -- Resolve only active, reviewed, single-hop aliases with compatible concentration.
  CREATE FUNCTION private.resolve_wearable_fragrance_identity_v1(p_id uuid)
  RETURNS uuid LANGUAGE sql STABLE STRICT SET search_path = ''
  AS $fn$
    SELECT coalesce((
      SELECT target.id
      FROM public.fragrance_canonical_aliases_v1 a
      JOIN public.fragrances source ON source.id = a.alias_fragrance_id
      JOIN public.fragrances target ON target.id = a.canonical_fragrance_id
      WHERE a.alias_fragrance_id = p_id AND a.alias_status = 'active' AND a.superseded_at IS NULL
        AND (
          upper(btrim(coalesce(source.concentration, ''))) IN ('', 'UNKNOWN')
          OR upper(btrim(coalesce(target.concentration, ''))) IN ('', 'UNKNOWN')
          OR upper(btrim(source.concentration)) = upper(btrim(target.concentration))
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.fragrance_canonical_aliases_v1 next_alias
          WHERE next_alias.alias_fragrance_id = target.id
            AND next_alias.alias_status = 'active' AND next_alias.superseded_at IS NULL
        )
    ), p_id);
  $fn$;

  CREATE FUNCTION private.recommendation_blocked_identities_v1(p_user uuid)
  RETURNS TABLE(identity_id uuid) LANGUAGE sql STABLE SET search_path = ''
  AS $fn$
    SELECT private.resolve_wearable_fragrance_identity_v1(r.fragrance_id)
    FROM public.user_fragrance_retirement_preferences_v1 r WHERE r.user_id = p_user AND r.retired
    UNION
    SELECT private.resolve_wearable_fragrance_identity_v1(p.fragrance_id)
    FROM public.user_fragrance_preferences_v1 p WHERE p.user_id = p_user AND p.preference_state = 'disliked'
    UNION
    SELECT private.resolve_wearable_fragrance_identity_v1(e.representative_fragrance_id)
    FROM public.user_collection_effective_items_v2 e
    WHERE e.user_id = p_user AND (e.effective_status = 'disliked' OR e.has_disliked)
  $fn$;

  CREATE FUNCTION private.is_recommendation_wearable_v1(p_user uuid, p_id uuid)
  RETURNS boolean LANGUAGE sql STABLE SET search_path = ''
  AS $fn$
    WITH target AS (SELECT private.resolve_wearable_fragrance_identity_v1(p_id) AS id)
    SELECT EXISTS (
      SELECT 1 FROM private.recommendation_eligible_items_v1 e CROSS JOIN target
      WHERE e.user_id = p_user
        AND private.resolve_wearable_fragrance_identity_v1(e.representative_fragrance_id) = target.id
        AND NOT EXISTS (SELECT 1 FROM private.recommendation_blocked_identities_v1(p_user) b WHERE b.identity_id = target.id)
    );
  $fn$;

  REVOKE ALL ON FUNCTION private.resolve_wearable_fragrance_identity_v1(uuid),
    private.recommendation_blocked_identities_v1(uuid),
    private.is_recommendation_wearable_v1(uuid,uuid)
    FROM PUBLIC, anon, authenticated, service_role;

  -- Keep the scorer and all its contributions, changing only eligibility inputs.
  SELECT pg_get_functiondef('private.get_layer_mode_candidate_scores_v1(uuid,uuid,text,text,numeric,text,text,uuid[],uuid)'::regprocedure) INTO original;
  updated := replace(original, $old$
anchor as (
$old$, $new$
anchor_identity as materialized (
  select private.resolve_wearable_fragrance_identity_v1(p_fragrance_id) as id
),
hard_feedback as materialized (
  select private.resolve_wearable_fragrance_identity_v1(f.anchor_fragrance_id) as anchor_id,
         private.resolve_wearable_fragrance_identity_v1(f.companion_fragrance_id) as companion_id
  from public.layer_recommendation_feedback_v1 f
  where f.user_id = p_user and f.feedback_type = 'doesnt_work'
),
blocked as materialized (
  select id from anchor_identity
  union select identity_id from private.recommendation_blocked_identities_v1(p_user)
  union select private.resolve_wearable_fragrance_identity_v1(id)
        from unnest(coalesce(p_exclude_fragrance_ids, '{}'::uuid[])) excluded(id) where id is not null
  union select f.companion_id from hard_feedback f join anchor_identity a on a.id = f.anchor_id
  union select f.anchor_id from hard_feedback f join anchor_identity a on a.id = f.companion_id
),
anchor as (
$new$);
  updated := replace(updated, 'where f.id = p_fragrance_id',
    'where f.id = p_fragrance_id and private.is_recommendation_wearable_v1(p_user, f.id)');
  updated := replace(updated, $old$    and f.id <> p_fragrance_id
    and not (f.id = any(coalesce(p_exclude_fragrance_ids, '{}'::uuid[])))$old$,
    $new$    and not exists (
      select 1 from blocked b where b.id = private.resolve_wearable_fragrance_identity_v1(f.id)
    )$new$);
  IF strpos(updated, 'hard_feedback as materialized') = 0
     OR strpos(updated, 'private.is_recommendation_wearable_v1(p_user, f.id)') = 0
     OR strpos(updated, 'select 1 from blocked b') = 0 THEN
    RAISE EXCEPTION 'Could not apply scorer eligibility edits';
  END IF;
  EXECUTE updated;

  -- A non-dated compatibility entry point is no longer an independent selector.
  SELECT pg_get_functiondef('public.get_layer_for_card_mode_v1(uuid,uuid,text,text,numeric,text,text,uuid[])'::regprocedure) INTO original;
  EXECUTE split_part(original, 'AS $function$', 1) || $body$AS $function$
begin
  return query select * from public.get_layer_for_card_mode_v2(
    p_user, p_fragrance_id, p_mode, p_context, p_temperature, p_brand, p_wear_date, p_exclude_fragrance_ids
  );
end;
$function$$body$;

  SELECT pg_get_functiondef('private.pick_layer_mode_candidate_v1(uuid,uuid,text,text,numeric,text,text,uuid[],uuid)'::regprocedure) INTO original;
  EXECUTE split_part(original, 'AS $function$', 1) || $body$AS $function$
  select * from private.pick_layer_mode_candidate_by_date_v1(
    p_user, p_fragrance_id, p_mode, p_context, p_temperature, p_brand,
    p_wear_date, p_exclude_fragrance_ids, p_distinct_from_fragrance_id
  );
$function$$body$;

  SELECT pg_get_functiondef('public.get_layer_for_pick_v1(uuid,uuid,numeric,text,text,text)'::regprocedure) INTO original;
  EXECUTE replace(original, 'from public.get_layer_for_card_mode_v1(', 'from public.get_layer_for_card_mode_v2(');

  SELECT pg_get_functiondef('public.get_layer_for_pick_v2(uuid,uuid,numeric,text,text,text)'::regprocedure) INTO original;
  -- Preserve its authorization and tuple shape, and carry context/date through.
  updated := replace(replace(original, E'\r', ''), $old$from public.get_layer_choice_for_context_day_v2(
    p_user,
    p_temperature,
    p_context,
    p_brand,
    p_wear_date,
    p_pick_fragrance_id
  );$old$, $new$from public.get_layer_for_pick_v1(
    p_user, p_pick_fragrance_id, p_temperature, p_context, p_brand, p_wear_date
  );$new$);
  IF strpos(updated, 'from public.get_layer_for_pick_v1(') = 0 THEN
    RAISE EXCEPTION 'Could not bridge pick compatibility contract';
  END IF;
  EXECUTE updated;

  SELECT pg_get_functiondef('public.get_layer_for_card_v1(uuid,uuid,text,numeric,text,text)'::regprocedure) INTO original;
  EXECUTE replace(original, E'      v_effective_context,\n      p_brand\n    )',
    E'      v_effective_context,\n      p_brand,\n      p_wear_date\n    )');

  SELECT pg_get_functiondef('public.get_signed_in_card_contract_v7(uuid,numeric,text,text,text,integer)'::regprocedure) INTO original;
  -- Home opens in Balance; report that lane, including a genuine empty result.
  updated := replace(original, $old$      'ratio_hint',
        case
          when lower(coalesce(x.spray_guidance, '')) like '2 sprays anchor / 1 spray layer%' then '2:1'
          when lower(coalesce(x.spray_guidance, '')) like '1 spray each%' then '1:1'
          when lower(coalesce(x.spray_guidance, '')) like '1 spray anchor / 2 sprays layer%' then '1:2'
          when lower(coalesce(x.spray_guidance, '')) like '% - 2:1.%' then '2:1'
          when lower(coalesce(x.spray_guidance, '')) like '% - 1:1.%' then '1:1'
          when lower(coalesce(x.spray_guidance, '')) like '% - 1:2.%' then '1:2'
          else null
        end,$old$, $new$      'ratio_hint', x.ratio_hint,$new$);
  updated := replace(updated, 'x.placement_guidance', 'x.placement_hint');
  updated := replace(updated, 'x.layer_mode', 'x.requested_mode');
  updated := replace(updated, $old$    from public.get_layer_for_pick_v1(
      p_user_id::uuid,
      v_hero_id::uuid,
      p_temperature::numeric,
      v_effective_context::text,
      p_brand::text,
      v_effective_wear_date::text
    ) x$old$, $new$    from public.get_layer_for_card_mode_v2(
      p_user_id, v_hero_id, 'balance', v_effective_context,
      p_temperature, p_brand, v_effective_wear_date, '{}'::uuid[]
    ) x$new$);
  updated := replace(updated, $old$      'layer_modes_deferred', true,$old$,
    $new$      'layer_modes_deferred', true,
      'layer_selection_authority', 'dated_v2',$new$);
  IF strpos(updated, 'from public.get_layer_for_card_mode_v2(') = 0
     OR strpos(updated, 'x.ratio_hint') = 0 THEN
    RAISE EXCEPTION 'Could not bridge signed-in home contract';
  END IF;
  EXECUTE updated;

  SELECT pg_get_functiondef('public.accept_pick_with_layer_v2(uuid,uuid,uuid,text,text)'::regprocedure) INTO original;
  -- Existing exact observations can be acknowledged even if the wardrobe changed.
  -- An existing Solo wear does not authorize adding a new, now-ineligible pair.
  updated := replace(original, $old$begin
  insert into public.wear_events ($old$, $new$begin
  IF NOT coalesce(p_user IS NOT NULL AND (
    auth.role() = 'service_role' OR session_user = 'postgres'
    OR (auth.role() = 'authenticated' AND auth.uid() = p_user)
  ), false) THEN
    RAISE EXCEPTION 'Access denied for recommendation acceptance' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    EXISTS (SELECT 1 FROM public.wear_events w
      WHERE w.user_id = p_user AND w.fragrance_id = p_fragrance_id
        AND w.wear_date = v_wear_date AND w.context = v_context)
    AND (p_layer_fragrance_id IS NULL OR EXISTS (
      SELECT 1 FROM public.layer_wear_events w
      WHERE w.user_id = p_user AND w.anchor_fragrance_id = p_fragrance_id
        AND w.layer_fragrance_id = p_layer_fragrance_id
        AND w.wear_date = v_wear_date AND w.context = v_context
    ))
  ) THEN
    IF NOT private.is_recommendation_wearable_v1(p_user, p_fragrance_id)
       OR (p_layer_fragrance_id IS NOT NULL AND (
         NOT private.is_recommendation_wearable_v1(p_user, p_layer_fragrance_id)
         OR private.resolve_wearable_fragrance_identity_v1(p_fragrance_id)
            = private.resolve_wearable_fragrance_identity_v1(p_layer_fragrance_id)
       )) THEN
      RAISE EXCEPTION 'Recommendation requires distinct eligible owned or signature fragrances' USING ERRCODE = '22023';
    END IF;
  END IF;

  insert into public.wear_events ($new$);
  updated := replace(updated, $old$  insert into public.user_collection (
    user_id,
    fragrance_id,
    status
  )
  values (
    p_user,
    p_fragrance_id,
    'owned'
  )
  on conflict (user_id, fragrance_id)
  do update
     set status = 'owned',
         updated_at = now()
   where public.user_collection.status is null
      or (
        public.user_collection.status is distinct from 'disliked'
        and public.user_collection.status is distinct from 'signature'
        and public.user_collection.status is distinct from 'owned'
      );

$old$, '');
  IF strpos(updated, 'private.is_recommendation_wearable_v1(p_user, p_fragrance_id)') = 0
     OR strpos(updated, 'insert into public.user_collection') <> 0 THEN
    RAISE EXCEPTION 'Could not isolate recommendation acceptance from collection writes';
  END IF;
  EXECUTE updated;
END;
$phase3$;
