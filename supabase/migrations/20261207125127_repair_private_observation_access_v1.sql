-- Phase 1: only scoped private views and observation logging are changed.
SET LOCAL search_path = pg_catalog, public, extensions;
SET LOCAL lock_timeout = '5s';

LOCK TABLE public.user_scent_decision_events, public.user_wear_trials IN ACCESS EXCLUSIVE MODE;

DO $guard$
DECLARE
  expected record;
  object_id oid;
  relation_id oid;
BEGIN
  FOR expected IN
    SELECT * FROM (VALUES
      ('user_collection_canonical_product_v1', '83155af827c7d6e1e168110ae810086c', '{postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', true, true),
      ('user_collection_canonicalized_v1', '65cf11f66cac277524c93daa62c9f818', '{postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', true, true),
      ('user_collection_runtime_canonical_v1', '6ebc3e53f8bf658f4ab251ca9ba28ac5', '{postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', true, true),
      ('user_collection_truth_rollup_v1', '9db02bb906873397011415f29ea7ab28', '{postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', true, true),
      ('user_culinary_pool_v1', '92a870a7324a7a0d6f579db0005444c6', '{postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', true, true),
      ('user_fragrance_wear_trial_summary_v1', '089a314b764afd1c01453df3bf4384da', '{postgres=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', false, true),
      ('user_pair_wear_trial_summary_v1', '2cbe8710ddf683f297dbadecc5880de7', '{postgres=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', false, true),
      ('user_scent_decision_feed_v1', '2e6f62e79bdea0ff0c90d89001dfedbb', '{postgres=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', false, true),
      ('user_scent_pair_signal_summary_v1', 'c8b52c8c8e6bd33cbe135282fffdd271', '{postgres=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', false, true),
      ('user_scent_signal_summary_v1', 'd59583bda6b4de3ed1363d948fbdea4f', '{postgres=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', false, true),
      ('user_top_family_balance_v1', '598b841de7a403eb3d07a506c4a48db7', '{postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', true, true),
      ('user_wear_trial_feed_v1', '6c3706b7171000ae43239228a4ef074b', '{postgres=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', false, true),
      ('v_recs_brand_counts', 'b7ea1e4f0b3f8df93ae975d9c64811e0', '{postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', true, true)
    ) AS baseline(name, definition_hash, acl, anon_select, authenticated_select)
  LOOP
    object_id := to_regclass('public.' || expected.name);
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c
      WHERE c.oid = object_id
        AND c.relkind = 'v'
        AND pg_get_userbyid(c.relowner) = 'postgres'
        AND c.reloptions IS NULL
        AND c.relacl @> expected.acl::aclitem[]
        AND c.relacl <@ expected.acl::aclitem[]
        AND md5(pg_get_viewdef(c.oid, true)) = expected.definition_hash
        AND has_table_privilege('anon', c.oid, 'SELECT') = expected.anon_select
        AND has_table_privilege('authenticated', c.oid, 'SELECT') = expected.authenticated_select
        AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attacl IS NOT NULL)
    ) THEN
      RAISE EXCEPTION 'Private view baseline drift: %', expected.name;
    END IF;
  END LOOP;

  FOR expected IN
    SELECT * FROM (VALUES
      ('user_semantic_bias_v1', 'f53e770924619d2cebc2c97482cf52a6'),
      ('user_semantic_weights_v1', 'd48243b2c942c75cfeeddcf27070aed4'),
      ('user_culinary_identity_v1', '795fa643c4e056fa1f1e3065fefed0ac'),
      ('user_culinary_named_recipes_v1', '13b75830a87e7a3856436b564c4f96f8'),
      ('user_culinary_pool_category_bridge_v1', '47f16aedc5bcfc63c3a7420b01d1e3c6'),
      ('user_culinary_recipe_feed_v1', '0b4cb8712c294dab85eed4c9e8ae5587'),
      ('user_culinary_resolver_bridge_v1', 'ada5006429a6be93f07822bdfd6d5bb3'),
      ('user_culinary_resolver_bridge_v2', '93da2f6526aa7f33f0bb0bf41c830484'),
      ('user_culinary_target_matches_v1', 'da20ddea762c5a3db173b705ec165745')
    ) AS dependencies(name, definition_hash)
  LOOP
    object_id := to_regclass('public.' || expected.name);
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c
      WHERE c.oid = object_id
        AND c.relkind = 'v'
        AND pg_get_userbyid(c.relowner) = 'postgres'
        AND c.reloptions IS NULL
        AND c.relacl @> '{postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}'::aclitem[]
        AND c.relacl <@ '{postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}'::aclitem[]
        AND md5(pg_get_viewdef(c.oid, true)) = expected.definition_hash
        AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attacl IS NOT NULL)
    ) THEN
      RAISE EXCEPTION 'Private view dependency drift: %', expected.name;
    END IF;
  END LOOP;

  FOR expected IN
    SELECT * FROM (VALUES
      ('public.get_main_reason_chip_v1(uuid,uuid,text,numeric,text,numeric,numeric,numeric,numeric)', '07f35b061041e3ba95a18c229f7ca94f', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
      ('public.log_scent_lock_v1(uuid,uuid,uuid,text,text,text,text,text,text,jsonb,text,text,text,jsonb)', 'eabfce86768d7aee4dc57e13f2dc1993', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
      ('public.log_scent_mood_event_v1(uuid,uuid,uuid,text,text,text,text,text,text,jsonb,text,text,text,jsonb,boolean)', '6f2b43ba521356d2666f202e9abbf4cf', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
      ('public.log_scent_save_v1(uuid,uuid,uuid,text,text,text,text,text,text,jsonb,text,text,text,jsonb)', 'bb1a02e440200b35f93c6ab798ff000c', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
      ('public.log_scent_skip_v1(uuid,uuid,uuid,text,text,text,text,text,text,jsonb,text,text,text,jsonb)', 'ef5fef4cf2dd3a43287dc3ab8196bdd9', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
      ('public.log_user_scent_decision_v1(uuid,text,uuid,uuid,text,text,text,text,text,text,jsonb,text,text,text,jsonb)', '44b54c399474ca8427c7c753fb0fcd53', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
      ('public.log_user_wear_trial_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,text,jsonb,jsonb,text,text,text,smallint,numeric,text,text,jsonb,jsonb,text,text,text)', '044f25470e629598fb4fd7beb4bf475a', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
      ('public.submit_daily_layer_wear_memory_v1(uuid,text,uuid,uuid,uuid,uuid,text,text,integer,integer,jsonb,text,numeric,text,jsonb,text,uuid)', 'ac8078639bc910187ec50a8883dbb77c', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
      ('public.submit_layer_recommendation_feedback_v1(uuid,text,uuid,uuid,text,text,text,text,text,integer,integer,text,numeric,text,jsonb,uuid)', '3f8e0249dc360483e7a2dce65f930953', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}')
    ) AS baseline(signature, definition_hash, acl)
  LOOP
    object_id := to_regprocedure(expected.signature);
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p
      WHERE p.oid = object_id
        AND pg_get_userbyid(p.proowner) = 'postgres'
        AND p.prosecdef
        AND p.proacl @> expected.acl::aclitem[]
        AND p.proacl <@ expected.acl::aclitem[]
        AND md5(pg_get_functiondef(p.oid)) = expected.definition_hash
    ) THEN
      RAISE EXCEPTION 'Observation function baseline drift: %', expected.signature;
    END IF;
  END LOOP;

  FOR expected IN
    SELECT * FROM (VALUES
      ('user_scent_decision_events', 'user_scent_decision_events_idempotency_key_key'),
      ('user_wear_trials', 'user_wear_trials_idempotency_key_key')
    ) AS baseline(relation_name, constraint_name)
  LOOP
    relation_id := to_regclass('public.' || expected.relation_name);
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c
      WHERE c.oid = relation_id
        AND pg_get_userbyid(c.relowner) = 'postgres'
        AND c.relrowsecurity AND NOT c.relforcerowsecurity
        AND c.relacl::text = '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}'
        AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid)
        AND EXISTS (
          SELECT 1 FROM pg_attribute a
          WHERE a.attrelid = c.oid AND a.attname = 'user_id' AND a.atttypid = 'uuid'::regtype AND a.attnotnull
        )
    ) OR NOT EXISTS (
      SELECT 1 FROM pg_constraint c
      JOIN pg_index i ON i.indexrelid = c.conindid
      WHERE c.conrelid = relation_id AND c.conname = expected.constraint_name
        AND c.contype = 'u' AND c.convalidated AND NOT c.condeferrable
        AND pg_get_constraintdef(c.oid) = 'UNIQUE (idempotency_key)'
        AND i.indisunique AND i.indisvalid
        AND pg_get_indexdef(i.indexrelid) =
          format('CREATE UNIQUE INDEX %I ON public.%I USING btree (idempotency_key)', expected.constraint_name, expected.relation_name)
    ) OR EXISTS (
      SELECT 1 FROM pg_index i
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attname = 'idempotency_key'
      WHERE i.indrelid = relation_id AND i.indisunique AND a.attnum = ANY(i.indkey)
        AND i.indexrelid <> to_regclass('public.' || expected.constraint_name)
    ) THEN
      RAISE EXCEPTION 'Observation table or idempotency baseline drift: %', expected.relation_name;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid = 'public.user_wear_trials'::regclass
      AND c.confrelid = 'public.user_scent_decision_events'::regclass
      AND c.conname = 'user_wear_trials_decision_event_id_fkey'
      AND c.convalidated AND NOT c.condeferrable
      AND pg_get_constraintdef(c.oid) = 'FOREIGN KEY (decision_event_id) REFERENCES user_scent_decision_events(id) ON DELETE SET NULL'
  ) THEN
    RAISE EXCEPTION 'Wear-trial decision link baseline drift';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.user_wear_trials t
    JOIN public.user_scent_decision_events d ON d.id = t.decision_event_id
    WHERE t.user_id IS DISTINCT FROM d.user_id
  ) THEN
    RAISE EXCEPTION 'Existing linked wear trials have inconsistent ownership. Review separately without rewriting history.';
  END IF;
END
$guard$;

-- Definer consumers retain their vetted internal access. For direct or nested
-- client queries, the view keeps its caller identity and filters before client predicates.
CREATE OR REPLACE VIEW public.user_collection_canonical_product_v1
WITH (security_barrier = true) AS
SELECT source.*
FROM (
  SELECT uc.user_id,
      r.canonical_id AS fragrance_id,
      max(uc.status) AS status
     FROM user_collection uc
       JOIN fragrance_identity_redirects_product_v1 r ON r.original_id = uc.fragrance_id
    GROUP BY uc.user_id, r.canonical_id
) AS source
WHERE source.user_id IS NOT NULL
  AND (
    current_user IN ('postgres', 'service_role')
    OR (auth.role() = 'authenticated' AND source.user_id = (SELECT auth.uid()))
  );

CREATE OR REPLACE VIEW public.user_collection_canonicalized_v1
WITH (security_barrier = true) AS
SELECT source.*
FROM (
  SELECT uc.user_id,
      uc.fragrance_id AS source_fragrance_id,
      fc.canonical_fragrance_id,
      fc.canonical_name AS name,
      fc.canonical_brand AS brand,
      fc.canonical_release_year AS release_year,
      fc.canonical_concentration AS concentration,
      fc.canonical_family_key AS family_key,
      uc.status,
      uc.longevity_feedback,
      uc.projection_feedback,
      uc.created_at,
      uc.updated_at
     FROM user_collection uc
       JOIN fragrances_canonicalized_v1 fc ON fc.source_fragrance_id = uc.fragrance_id
) AS source
WHERE source.user_id IS NOT NULL
  AND (
    current_user IN ('postgres', 'service_role')
    OR (auth.role() = 'authenticated' AND source.user_id = (SELECT auth.uid()))
  );

-- Scope this pool before DISTINCT ON so another owner's duplicate cannot hide an owned row.
CREATE OR REPLACE VIEW public.user_culinary_pool_v1
WITH (security_barrier = true) AS
SELECT DISTINCT ON (u.fragrance_id) u.user_id,
    u.status,
    u.fragrance_id,
    p.name,
    p.brand,
    p.family_key,
    p.longevity_score,
    p.projection_score,
    p.matched_term_count,
    p.edible_match_count,
    p.anchor_term_count,
    p.support_term_count,
    p.trace_term_count,
    p.reject_term_count,
    p.average_positive_score,
    p.food_likeness_score,
    p.culinary_role,
    p.has_edible_signal,
    p.allowed_categories,
    p.signature_edible_terms,
    p.blocked_terms,
    p.needs_manual_override,
    p.override_enabled,
    p.override_culinary_role,
    p.force_reject,
    p.force_manual_review,
    p.allowed_categories_override,
    p.blocked_categories_override,
    p.forced_signature_terms,
    p.override_notes,
    p.override_priority
   FROM user_collection u
     JOIN fragrances f ON f.id = u.fragrance_id
     LEFT JOIN fragrance_culinary_profile_final_v1 p ON p.fragrance_id = f.id
     LEFT JOIN fragrance_culinary_performance_v1 perf ON perf.fragrance_id = f.id
  WHERE (u.status = ANY (ARRAY['owned'::text, 'signature'::text])) AND COALESCE(p.food_likeness_score, 0::numeric) > 0::numeric AND COALESCE(p.culinary_role, 'reject'::text) <> 'reject'::text
    AND u.user_id IS NOT NULL
    AND (
      current_user IN ('postgres', 'service_role')
      OR (auth.role() = 'authenticated' AND u.user_id = (SELECT auth.uid()))
    )
  ORDER BY u.fragrance_id, (
        CASE
            WHEN u.status = 'signature'::text THEN 0
            ELSE 1
        END), (COALESCE(u.updated_at, u.created_at::timestamp with time zone)) DESC, (COALESCE(p.food_likeness_score, 0::numeric)) DESC, (COALESCE(perf.culinary_strength_index, 0::numeric)) DESC, u.ctid DESC;

-- Authenticated invoker RPCs still need SELECT on the canonical product view.
REVOKE ALL PRIVILEGES ON public.user_collection_canonical_product_v1 FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.user_collection_canonical_product_v1 TO authenticated;

REVOKE ALL PRIVILEGES ON
  public.user_collection_canonicalized_v1,
  public.user_collection_runtime_canonical_v1,
  public.user_collection_truth_rollup_v1,
  public.user_culinary_pool_v1,
  public.user_fragrance_wear_trial_summary_v1,
  public.user_pair_wear_trial_summary_v1,
  public.user_scent_decision_feed_v1,
  public.user_scent_pair_signal_summary_v1,
  public.user_scent_signal_summary_v1,
  public.user_top_family_balance_v1,
  public.user_wear_trial_feed_v1,
  public.v_recs_brand_counts
FROM PUBLIC, anon, authenticated;

ALTER TABLE public.user_scent_decision_events
  DROP CONSTRAINT user_scent_decision_events_idempotency_key_key,
  ADD CONSTRAINT user_scent_decision_events_user_idempotency_key UNIQUE (user_id, idempotency_key),
  ADD CONSTRAINT user_scent_decision_events_user_event_key UNIQUE (user_id, id);

ALTER TABLE public.user_wear_trials
  DROP CONSTRAINT user_wear_trials_idempotency_key_key,
  ADD CONSTRAINT user_wear_trials_user_idempotency_key UNIQUE (user_id, idempotency_key),
  DROP CONSTRAINT user_wear_trials_decision_event_id_fkey,
  ADD CONSTRAINT user_wear_trials_owner_decision_event_fkey
    FOREIGN KEY (user_id, decision_event_id)
    REFERENCES public.user_scent_decision_events (user_id, id)
    ON DELETE SET NULL (decision_event_id);

CREATE OR REPLACE FUNCTION public.log_user_scent_decision_v1(p_user uuid, p_action_type text, p_primary_fragrance_id uuid, p_secondary_fragrance_id uuid DEFAULT NULL::uuid, p_context text DEFAULT NULL::text, p_wear_date text DEFAULT NULL::text, p_active_mood text DEFAULT NULL::text, p_active_mode text DEFAULT NULL::text, p_selection_type text DEFAULT NULL::text, p_placement_setting text DEFAULT NULL::text, p_spray_plan jsonb DEFAULT '{}'::jsonb, p_event_source text DEFAULT 'main_card'::text, p_surface_type text DEFAULT 'signed_in'::text, p_idempotency_key text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_event_id uuid;
  v_selection_type text;
  v_auth_user uuid := auth.uid();
  v_request_role text := coalesce(auth.role(), '');
  v_effective_wear_date date;
  v_effective_idempotency_key text := nullif(trim(p_idempotency_key), '');
begin
  IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      v_request_role = 'service_role'
      OR session_user = 'postgres'
      OR (v_request_role = 'authenticated' AND p_user = v_auth_user)
    ),
    false
  ) THEN
    RAISE EXCEPTION 'The target account is not authorized for observation logging.' USING ERRCODE = '42501';
  END IF;

  IF coalesce(p_surface_type, 'signed_in') <> 'signed_in' THEN
    RAISE EXCEPTION 'Observation logging requires the signed-in surface.' USING ERRCODE = '42501';
  END IF;

  v_effective_wear_date := coalesce(nullif(trim(p_wear_date), '')::date, current_date);

  v_selection_type := coalesce(
    nullif(trim(p_selection_type), ''),
    case when p_secondary_fragrance_id is null then 'single' else 'layer' end
  );

  insert into public.user_scent_decision_events (
    user_id,
    action_type,
    selection_type,
    primary_fragrance_id,
    secondary_fragrance_id,
    context,
    wear_date,
    active_mood,
    active_mode,
    placement_setting,
    spray_plan,
    event_source,
    surface_type,
    idempotency_key,
    metadata
  )
  values (
    p_user,
    p_action_type,
    v_selection_type,
    p_primary_fragrance_id,
    p_secondary_fragrance_id,
    p_context,
    v_effective_wear_date,
    p_active_mood,
    p_active_mode,
    p_placement_setting,
    coalesce(p_spray_plan, '{}'::jsonb),
    coalesce(nullif(trim(p_event_source), ''), 'main_card'),
    coalesce(nullif(trim(p_surface_type), ''), 'signed_in'),
    v_effective_idempotency_key,
    coalesce(p_metadata, '{}'::jsonb)
  )
  on conflict (user_id, idempotency_key)
  do update
     set idempotency_key = excluded.idempotency_key
  returning id
  into v_event_id;

  return v_event_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.log_user_wear_trial_v1(p_user uuid, p_primary_fragrance_id uuid, p_secondary_fragrance_id uuid DEFAULT NULL::uuid, p_decision_event_id uuid DEFAULT NULL::uuid, p_context text DEFAULT NULL::text, p_wear_date text DEFAULT NULL::text, p_active_mood text DEFAULT NULL::text, p_active_mode text DEFAULT NULL::text, p_selection_type text DEFAULT NULL::text, p_placement_setting text DEFAULT NULL::text, p_wear_surface text DEFAULT NULL::text, p_ratio_used jsonb DEFAULT '{}'::jsonb, p_spray_plan jsonb DEFAULT '{}'::jsonb, p_dominant_at_opening text DEFAULT NULL::text, p_dominant_at_drydown text DEFAULT NULL::text, p_masking_outcome text DEFAULT NULL::text, p_perceived_coherence smallint DEFAULT NULL::smallint, p_longevity_result_hours numeric DEFAULT NULL::numeric, p_overall_reaction text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_weather_at_test jsonb DEFAULT '{}'::jsonb, p_metadata jsonb DEFAULT '{}'::jsonb, p_event_source text DEFAULT 'manual_trial'::text, p_surface_type text DEFAULT 'signed_in'::text, p_idempotency_key text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_trial_id uuid;
  v_selection_type text;
  v_auth_user uuid := auth.uid();
  v_request_role text := coalesce(auth.role(), '');
  v_effective_wear_date date;
  v_effective_idempotency_key text := nullif(trim(p_idempotency_key), '');
begin
  IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      v_request_role = 'service_role'
      OR session_user = 'postgres'
      OR (v_request_role = 'authenticated' AND p_user = v_auth_user)
    ),
    false
  ) THEN
    RAISE EXCEPTION 'The target account is not authorized for observation logging.' USING ERRCODE = '42501';
  END IF;

  IF coalesce(p_surface_type, 'signed_in') <> 'signed_in' THEN
    RAISE EXCEPTION 'Observation logging requires the signed-in surface.' USING ERRCODE = '42501';
  END IF;

  IF p_decision_event_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.user_scent_decision_events
    WHERE user_id = p_user AND id = p_decision_event_id
  ) THEN
    RAISE EXCEPTION 'The linked decision is not available to the target account.' USING ERRCODE = '42501';
  END IF;

  v_effective_wear_date := coalesce(nullif(trim(p_wear_date), '')::date, current_date);

  v_selection_type := coalesce(
    nullif(trim(p_selection_type), ''),
    case when p_secondary_fragrance_id is null then 'single' else 'layer' end
  );

  insert into public.user_wear_trials (
    user_id,
    decision_event_id,
    selection_type,
    primary_fragrance_id,
    secondary_fragrance_id,
    context,
    wear_date,
    active_mood,
    active_mode,
    placement_setting,
    wear_surface,
    ratio_used,
    spray_plan,
    dominant_at_opening,
    dominant_at_drydown,
    masking_outcome,
    perceived_coherence,
    longevity_result_hours,
    overall_reaction,
    notes,
    weather_at_test,
    metadata,
    event_source,
    surface_type,
    idempotency_key
  )
  values (
    p_user,
    p_decision_event_id,
    v_selection_type,
    p_primary_fragrance_id,
    p_secondary_fragrance_id,
    p_context,
    v_effective_wear_date,
    p_active_mood,
    p_active_mode,
    p_placement_setting,
    p_wear_surface,
    coalesce(p_ratio_used, '{}'::jsonb),
    coalesce(p_spray_plan, '{}'::jsonb),
    p_dominant_at_opening,
    p_dominant_at_drydown,
    p_masking_outcome,
    p_perceived_coherence,
    p_longevity_result_hours,
    p_overall_reaction,
    p_notes,
    coalesce(p_weather_at_test, '{}'::jsonb),
    coalesce(p_metadata, '{}'::jsonb),
    coalesce(nullif(trim(p_event_source), ''), 'manual_trial'),
    coalesce(nullif(trim(p_surface_type), ''), 'signed_in'),
    v_effective_idempotency_key
  )
  on conflict (user_id, idempotency_key)
  do update
     set idempotency_key = excluded.idempotency_key
  returning id
  into v_trial_id;

  return v_trial_id;
end;
$function$;

DO $verify$
DECLARE
  expected record;
  object_id oid;
BEGIN
  FOR expected IN
    SELECT * FROM (VALUES
      ('user_collection_canonical_product_v1', '8d6cb974831c55fa708aa165c63cf09c', '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres,authenticated=r/postgres}', ARRAY['security_barrier=true']),
      ('user_collection_canonicalized_v1', '0cf9406f563346e538cd41f7583f2683', '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', ARRAY['security_barrier=true']),
      ('user_collection_runtime_canonical_v1', '6ebc3e53f8bf658f4ab251ca9ba28ac5', '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', NULL::text[]),
      ('user_collection_truth_rollup_v1', '9db02bb906873397011415f29ea7ab28', '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', NULL::text[]),
      ('user_culinary_pool_v1', 'eaa0ae4d4b136dacb839a6619d2c5eac', '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', ARRAY['security_barrier=true']),
      ('user_fragrance_wear_trial_summary_v1', '089a314b764afd1c01453df3bf4384da', '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', NULL::text[]),
      ('user_pair_wear_trial_summary_v1', '2cbe8710ddf683f297dbadecc5880de7', '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', NULL::text[]),
      ('user_scent_decision_feed_v1', '2e6f62e79bdea0ff0c90d89001dfedbb', '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', NULL::text[]),
      ('user_scent_pair_signal_summary_v1', 'c8b52c8c8e6bd33cbe135282fffdd271', '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', NULL::text[]),
      ('user_scent_signal_summary_v1', 'd59583bda6b4de3ed1363d948fbdea4f', '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', NULL::text[]),
      ('user_top_family_balance_v1', '598b841de7a403eb3d07a506c4a48db7', '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', NULL::text[]),
      ('user_wear_trial_feed_v1', '6c3706b7171000ae43239228a4ef074b', '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', NULL::text[]),
      ('v_recs_brand_counts', 'b7ea1e4f0b3f8df93ae975d9c64811e0', '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}', NULL::text[])
    ) AS repaired(name, definition_hash, acl, options)
  LOOP
    object_id := to_regclass('public.' || expected.name);
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c
      WHERE c.oid = object_id
        AND pg_get_userbyid(c.relowner) = 'postgres'
        AND c.relacl @> expected.acl::aclitem[]
        AND c.relacl <@ expected.acl::aclitem[]
        AND c.reloptions IS NOT DISTINCT FROM expected.options
        AND md5(pg_get_viewdef(c.oid, true)) = expected.definition_hash
    ) THEN
      RAISE EXCEPTION 'Repaired view does not match review: %', expected.name;
    END IF;
    IF has_any_column_privilege('anon', object_id, 'SELECT')
      OR has_any_column_privilege('authenticated', object_id, 'SELECT') <> (expected.name = 'user_collection_canonical_product_v1')
      OR NOT has_table_privilege('service_role', object_id, 'SELECT')
      OR has_table_privilege('authenticated', object_id, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      OR has_table_privilege('anon', object_id, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
    THEN
      RAISE EXCEPTION 'Unexpected effective client privileges: %', expected.name;
    END IF;
  END LOOP;

  FOR expected IN
    SELECT * FROM (VALUES
      ('log_user_scent_decision_v1', '8c52b290aff5de8acf44bac9bfa5f8bb'),
      ('log_user_wear_trial_v1', 'e0667221fc608df0bc311b18fad2b236')
    ) AS repaired(name, definition_hash)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace
        AND p.proname = expected.name
        AND p.prosecdef
        AND pg_get_userbyid(p.proowner) = 'postgres'
        AND p.proacl @> '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'::aclitem[]
        AND p.proacl <@ '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'::aclitem[]
        AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
        AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
        AND has_function_privilege('service_role', p.oid, 'EXECUTE')
        AND md5(pg_get_functiondef(p.oid)) = expected.definition_hash
    ) THEN
      RAISE EXCEPTION 'Repaired logging function does not match review: %', expected.name;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid = 'public.user_wear_trials'::regclass
      AND c.conname = 'user_wear_trials_owner_decision_event_fkey'
      AND c.convalidated
      AND pg_get_constraintdef(c.oid) =
        'FOREIGN KEY (user_id, decision_event_id) REFERENCES user_scent_decision_events(user_id, id) ON DELETE SET NULL (decision_event_id)'
  ) THEN
    RAISE EXCEPTION 'Repaired wear-trial ownership constraint does not match review';
  END IF;
END
$verify$;
