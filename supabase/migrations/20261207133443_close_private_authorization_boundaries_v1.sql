-- Phase 1B. Fail closed at reviewed user-data boundaries. The position-based
-- edits are pinned to exact catalog definition and ACL fingerprints below.
SET LOCAL search_path = pg_catalog, public, extensions;
SET LOCAL lock_timeout = '5s';

DO $preflight$
DECLARE
  expected record;
  object_id oid;
BEGIN
  FOR expected IN
    SELECT * FROM (VALUES
      ('user_collection_conflict_items_v2', '33d34c5738adc9ca34b004f5aba653de', '{postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}'),
      ('user_collection_effective_items_v2', '7812ca4b31c61993e4bbf569f6ca97c6', '{postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}'),
      ('user_collection_truth_rollup_v2', '25dd2dc5fa2d7fda6eaad01c8ec921ce', '{postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}')
    ) AS baseline(name, definition_hash, acl)
  LOOP
    object_id := to_regclass('public.' || expected.name);
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c
      WHERE c.oid = object_id AND c.relkind = 'v'
        AND pg_get_userbyid(c.relowner) = 'postgres' AND c.reloptions IS NULL
        AND c.relacl @> expected.acl::aclitem[] AND c.relacl <@ expected.acl::aclitem[]
        AND md5(pg_get_viewdef(c.oid, true)) = expected.definition_hash
        AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attacl IS NOT NULL)
        AND has_any_column_privilege('anon', object_id, 'SELECT')
        AND has_any_column_privilege('authenticated', object_id, 'SELECT')
    ) THEN
      RAISE EXCEPTION 'Private collection view drift: %', expected.name;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    WHERE c.oid = 'public.user_collection_truth_cache_v1'::regclass
      AND pg_get_userbyid(c.relowner) = 'postgres' AND c.relrowsecurity AND NOT c.relforcerowsecurity
      AND c.relacl @> '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}'::aclitem[] AND c.relacl <@ '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}'::aclitem[]
      AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid)
      AND NOT has_any_column_privilege('anon', c.oid, 'SELECT')
      AND NOT has_any_column_privilege('authenticated', c.oid, 'SELECT')
  ) THEN
    RAISE EXCEPTION 'Collection truth cache security drift';
  END IF;

  FOR expected IN
    SELECT * FROM (VALUES
      ('public.add_to_collection_v2(uuid,text,text,integer,text,text,smallint,smallint)', '4469bcbea95092e67f1ba92dc0da71ff', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
      ('public.get_guest_oracle_home_v6(numeric,text,text,text)', '2b9e6606ffaa7ae5f7077079fb13f693', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
      ('public.get_main_reason_chip_v1(uuid,uuid,text,numeric,text,numeric,numeric,numeric,numeric)', '07f35b061041e3ba95a18c229f7ca94f', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
      ('public.get_todays_oracle_v3(uuid,numeric,text,text,text)', 'fef8bbe93c15883b769e0f4e7df9adbd', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}')
    ) AS baseline(signature, definition_hash, acl)
  LOOP
    object_id := to_regprocedure(expected.signature);
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p
      WHERE p.oid = object_id AND p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres'
        AND p.proacl @> expected.acl::aclitem[] AND p.proacl <@ expected.acl::aclitem[]
        AND md5(pg_get_functiondef(p.oid)) = expected.definition_hash
    ) THEN
      RAISE EXCEPTION 'Reason-chip or collection-add contract drift: %', expected.signature;
    END IF;
  END LOOP;
END
$preflight$;

DO $repair$
DECLARE
  expected record;
  object_id oid;
  previous_definition text;
  replacement text;
  updated_definition text;
BEGIN
  FOR expected IN
    SELECT * FROM (VALUES
      ('public.accept_oracle_selection_v1(uuid,uuid,uuid,text,text)', '2021e611ba2e70b5bcb01cf9859e6886', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 402, 240, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for accept_oracle_selection_v1.' USING ERRCODE = '42501';$patch$, false),
      ('public.add_to_collection_v2(uuid,text,text,integer,text,text,smallint,smallint,smallint,smallint)', '09223d44edf5ef18456588e6157b295a', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 609, 477, $patch$IF NOT coalesce(
    p_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user_id must match auth.uid().' USING ERRCODE = '42501';$patch$, false),
      ('public.get_alternates_for_card_v1(uuid,uuid,text,numeric,text,text)', 'c983ae3731b1ac8858460be01c71c6dd', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 525, 231, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for alternates lookup.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_best_named_culinary_recipes_for_user_v1(uuid,text,numeric,date,integer,boolean,boolean,integer)', '22e5281323cc74583bd43c7fc9887f02', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 997, 240, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = auth.uid())
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for culinary ranking access.' USING ERRCODE = '42501';$patch$, true),
      ('public.get_collection_wardrobe_v1(uuid,text,text)', 'f0e493f9bd559c32f0bde99ad7b7866f', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 618, 212, $patch$IF NOT coalesce(
    v_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND v_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid().' USING ERRCODE = '42501';$patch$, false),
      ('public.get_culinary_recipe_detail_v1(uuid,bigint)', '98848497a9180eb392617df31527178e', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 280, 234, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = auth.uid())
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for culinary recipe detail.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_explore_feed_v1(uuid,text,integer)', 'f1450ac311929924128aeeb772c903c3', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 668, 224, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = auth.uid())
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for explore feed.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_fragrance_profile_card_v1(uuid,uuid)', 'f9e89264c3f98ab16d13292360d3a666', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 307, 234, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = auth.uid())
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for fragrance profile card.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_home_card_queue_v1(uuid,text,numeric,text,text,integer)', '165d2bfd66a9c66f49ffe14ff1a9a57c', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 751, 224, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for home queue.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_home_payload_v1(uuid,text,numeric,text,text,integer,boolean)', '5aa05fa0017d93526e9f409f253433bb', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 658, 224, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = auth.uid())
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for home payload.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_layer_baseline_choice_for_context_day_v1(uuid,numeric,text,text,text)', '9dfd8b5b61d1521de1d4a7bfd9379fb3', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 566, 240, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for baseline layer choice.' USING ERRCODE = '42501';$patch$, true),
      ('public.get_layer_candidate_pool_v1(uuid,uuid,numeric,text,text,text,integer)', '9cdf29edf652c93837ac696cde78b611', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 774, 236, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for layer pool lookup.' USING ERRCODE = '42501';$patch$, true),
      ('public.get_layer_card_modes_v1(uuid,uuid,text,numeric,text,text)', '7ea073269c88a6ff92494632fa047979', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 651, 230, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for layer card modes.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_layer_choice_for_context_day_v1(uuid,numeric,text,text,text)', '1c8a29e017e24e6127e0274f5183c192', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 853, 235, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for layer day choice.' USING ERRCODE = '42501';$patch$, true),
      ('public.get_layer_choice_for_context_day_v2(uuid,numeric,text,text,text,uuid)', '158189a637ecfe9d1706e34570ae42ff', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 940, 243, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for context-day layer choice.' USING ERRCODE = '42501';$patch$, true),
      ('public.get_layer_for_card_v1(uuid,uuid,text,numeric,text,text)', '3523808b5ae7d4999d2b8a268be171ee', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 690, 226, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for layer lookup.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_layer_for_pick_v2(uuid,uuid,numeric,text,text,text)', 'c2bec0fe074fd0b6e6ff486e497d60c6', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 641, 231, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for layer lookup.' USING ERRCODE = '42501';$patch$, true),
      ('public.get_named_culinary_recipes_for_user_v1(uuid,boolean,boolean,integer)', '74b6cc9594918c9ba02dc633496097d4', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 804, 239, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = auth.uid())
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for culinary recipe access.' USING ERRCODE = '42501';$patch$, true),
      ('public.get_odara_profile_dossier_v1(uuid,text)', '6d4a002258d72d8ef4c8994b79b478df', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 715, 247, $patch$IF NOT coalesce(
      v_user_id IS NOT NULL
      AND (
        auth.role() = 'service_role'
        OR session_user = 'postgres'
        OR (auth.role() = 'authenticated' AND v_user_id = v_auth_user)
      ),
      false
    ) THEN
      raise exception 'Access denied: p_user_id must match auth.uid() for signed-in dossier.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_odara_profile_saved_items_v1(uuid)', 'f6075b132da86cc6aea4b45853c6d0c8', '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}', 425, 215, $patch$IF NOT coalesce(
    v_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND v_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user_id must match auth.uid().' USING ERRCODE = '42501';$patch$, false),
      ('public.get_oracle_main_pick_v1(uuid,numeric,text,text,text)', '37ee64dfc8a1bb2bfe97d708f1c37661', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 499, 204, $patch$IF NOT coalesce(
    p_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Not authorized for requested user_id' USING ERRCODE = '42501';$patch$, false),
      ('public.get_signed_in_card_contract_v1(uuid,numeric,text,text,text,integer)', 'b8f0b9dbb52a9e0447f4fd8d2643e3a2', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 727, 248, $patch$IF NOT coalesce(
    p_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user_id must match auth.uid() for signed-in card contract.' USING ERRCODE = '42501';$patch$, true),
      ('public.get_signed_in_card_contract_v2(uuid,numeric,text,text,text,integer)', 'aae705309cf4be9b75a192de0b5cdd18', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 787, 251, $patch$IF NOT coalesce(
    p_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user_id must match auth.uid() for signed-in card contract v2.' USING ERRCODE = '42501';$patch$, true),
      ('public.get_signed_in_card_contract_v3(uuid,numeric,text,text,text,integer)', 'a4174e01887e4f0dd43cf2d73e99b261', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 787, 251, $patch$IF NOT coalesce(
    p_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user_id must match auth.uid() for signed-in card contract v3.' USING ERRCODE = '42501';$patch$, true),
      ('public.get_signed_in_card_contract_v4(uuid,numeric,text,text,text,integer)', '94ccc1dec519d636248ff9443babded4', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 772, 246, $patch$IF NOT coalesce(
    p_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user_id must match auth.uid() for signed-in card contract v4.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_signed_in_card_contract_v6(uuid,numeric,text,text,text,integer)', '01bc40c3c053c0de431f0af2d00e127f', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 778, 246, $patch$IF NOT coalesce(
    p_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user_id must match auth.uid() for signed-in card contract v6.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_signed_in_card_contract_v7(uuid,numeric,text,text,text,integer)', '3fac4dd06b6f340282d25e2edb54a315', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 1321, 246, $patch$IF NOT coalesce(
    p_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user_id must match auth.uid() for signed-in card contract v7.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_signed_in_layer_mode_stacks_v1(uuid,uuid,text,numeric,text,text,integer)', '17c1fe28ba74dc761f537f160e4d04b0', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 871, 241, $patch$IF NOT coalesce(
    p_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user_id must match auth.uid() for signed-in mode stacks.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_signed_in_layer_mode_stacks_v2(uuid,uuid,text,numeric,text,text,integer)', 'c13c9f72992b66ab6299429c4976f07d', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 2017, 244, $patch$IF NOT coalesce(
    p_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user_id must match auth.uid() for signed-in mode stacks v2.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_signed_in_queue_json_v1(uuid,text,numeric,text,text,integer)', 'cfe330e121a24d9ecc9b9454dc87057a', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 703, 249, $patch$IF NOT coalesce(
    p_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user_id must match auth.uid() for signed-in queue contract.' USING ERRCODE = '42501';$patch$, true),
      ('public.get_signed_in_recent_layer_rotation_exclusions_v1(uuid,text,numeric,text,text,integer)', '00e25c02f9767512e975a175a3ca3fbd', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 979, 253, $patch$IF NOT coalesce(
    p_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user_id must match auth.uid() for signed-in recent layer exclusions.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_signed_in_recent_layer_rotation_exclusions_v2(uuid,uuid,text,numeric,text,text,integer)', '5d4b7cba4d67ed7b9e9a1e7e1e1a17ba', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 1147, 253, $patch$IF NOT coalesce(
    p_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user_id must match auth.uid() for signed-in recent layer exclusions.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_todays_culinary_recipe_v1(uuid,text,numeric,date,integer,boolean)', '90fe9c8747bc1d0698227f1fb8ae1bef', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 1151, 248, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = auth.uid())
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for today''s culinary recipe access.' USING ERRCODE = '42501';$patch$, true),
      ('public.get_user_collection_preferences_v1(uuid)', '47ac0f2335cceec541fdace29d6f3995', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 427, 215, $patch$IF NOT coalesce(
    v_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND v_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user_id must match auth.uid().' USING ERRCODE = '42501';$patch$, false),
      ('public.get_user_collection_taxonomy_v1(uuid)', '687efe6ea0394515955287544ef6d241', '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}', 424, 212, $patch$IF NOT coalesce(
    v_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND v_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid().' USING ERRCODE = '42501';$patch$, false),
      ('public.get_user_collection_wishlist_signals_v1(uuid)', '858ffde0ed2949de9234e4fb852a5242', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 437, 215, $patch$IF NOT coalesce(
    v_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND v_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user_id must match auth.uid().' USING ERRCODE = '42501';$patch$, false),
      ('public.get_user_dossier_taxonomy_v1(uuid)', '76ea439bc6c0e745a9fbaf3c23c2af73', '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}', 418, 212, $patch$IF NOT coalesce(
    v_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND v_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid().' USING ERRCODE = '42501';$patch$, false),
      ('public.get_user_fragrance_preference_signals_v1(uuid)', 'f2c21152d24d6359add7861d3c9b84f5', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 440, 215, $patch$IF NOT coalesce(
    v_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND v_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user_id must match auth.uid().' USING ERRCODE = '42501';$patch$, false),
      ('public.search_odara_v1(uuid,text,boolean,integer)', '7093870fa6add1e658ea4263933fb5ec', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 506, 224, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = auth.uid())
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for Odara search.' USING ERRCODE = '42501';$patch$, false),
      ('public.search_odara_v2(uuid,text,boolean,integer)', '8fe42db7b2ffba7c9474f1edd93f3f40', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 506, 224, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = auth.uid())
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for Odara search.' USING ERRCODE = '42501';$patch$, false),
      ('public.search_odara_v3(uuid,text,boolean,integer)', 'ce25b59a04b90f0974e6a9173229cc37', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 506, 235, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = auth.uid())
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for canonical search access.' USING ERRCODE = '42501';$patch$, false),
      ('public.skip_oracle_selection_v1(uuid,uuid,text,text)', '2455e17eccec05e01e56f4458d26e1af', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 354, 238, $patch$IF NOT coalesce(
    p_user IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for skip_oracle_selection_v1.' USING ERRCODE = '42501';$patch$, false),
      ('public.get_fragrance_profile_v1(uuid,uuid)', '235c6dbcda24c51967d472b458eceb5a', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}', 461, 254, $patch$IF v_user_id IS NOT NULL AND NOT coalesce(
    v_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND v_user_id = v_auth_user)
    ),
    false
  ) THEN
    raise exception 'Access denied: p_user must match auth.uid() for fragrance profile.' USING ERRCODE = '42501';$patch$, false)
    ) AS reviewed(signature, definition_hash, acl, edit_start, edit_length, edit_text, uses_crlf)
  LOOP
    object_id := to_regprocedure(expected.signature);
    SELECT pg_get_functiondef(p.oid) INTO previous_definition FROM pg_proc p
    WHERE p.oid = object_id AND p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres'
      AND p.proacl @> expected.acl::aclitem[] AND p.proacl <@ expected.acl::aclitem[];
    IF md5(previous_definition) IS DISTINCT FROM expected.definition_hash THEN
      RAISE EXCEPTION 'Authorization definition or grant drift: %', expected.signature;
    END IF;
    replacement := CASE WHEN expected.uses_crlf THEN replace(expected.edit_text, E'\n', E'\r\n') ELSE expected.edit_text END;
    updated_definition := overlay(previous_definition placing replacement from expected.edit_start for expected.edit_length);
    EXECUTE updated_definition;
    IF pg_get_functiondef(object_id) IS DISTINCT FROM updated_definition OR NOT EXISTS (
      SELECT 1 FROM pg_proc p WHERE p.oid = object_id AND p.prosecdef
        AND pg_get_userbyid(p.proowner) = 'postgres' AND p.proacl @> expected.acl::aclitem[] AND p.proacl <@ expected.acl::aclitem[]
    ) THEN
      RAISE EXCEPTION 'Authorization-only rewrite did not match review: %', expected.signature;
    END IF;
  END LOOP;
END
$repair$;

-- The dedicated guest function supplies NULL and reaches only catalog-derived
-- reason chips. Non-null account identities always require authorization.
CREATE OR REPLACE FUNCTION public.get_main_reason_chip_v1(p_user_id uuid, p_fragrance_id uuid, p_context text DEFAULT NULL::text, p_temperature numeric DEFAULT NULL::numeric, p_wear_date text DEFAULT NULL::text, p_identity_similarity numeric DEFAULT NULL::numeric, p_weather_fit numeric DEFAULT NULL::numeric, p_rotation_fit numeric DEFAULT NULL::numeric, p_performance_fit numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_user_id IS NOT NULL AND NOT coalesce(
    p_user_id IS NOT NULL
    AND (
      auth.role() = 'service_role'
      OR session_user = 'postgres'
      OR (auth.role() = 'authenticated' AND p_user_id = auth.uid())
    ),
    false
  ) THEN
    RAISE EXCEPTION 'The requested reason-chip account is not authorized.' USING ERRCODE = '42501';
  END IF;

  RETURN (
with params as (
  select
    lower(coalesce(nullif(p_context, ''), 'daily')) as context_key,
    coalesce(nullif(p_wear_date, ''), current_date::text)::date as wear_date
),
fragrance_row as (
  select
    f.id,
    coalesce(f.family_key, '') as family_key,
    coalesce(g.bright_dark, f.bright_dark, 0.5) as bright_dark,
    coalesce(g.dry_sweet, f.dry_sweet, 0.5) as dry_sweet,
    coalesce(g.clean_dirty, f.clean_dirty, 0.5) as clean_dirty,
    coalesce(g.fresh_warm, 0.5) as fresh_warm,
    coalesce(g.smooth_textured, f.smooth_textured, 0.5) as smooth_textured,
    coalesce(g.natural_synthetic, f.natural_synthetic, 0.5) as natural_synthetic,
    coalesce(g.intimate_projective, f.intimate_projective, 0.5) as intimate_projective,
    coalesce(g.familiar_avant, f.familiar_avant, 0.5) as familiar_avant,
    coalesce(g.longevity_score, f.longevity_score, 0.5) as longevity_score,
    coalesce(g.projection_score, f.projection_score, 0.5) as projection_score,
    coalesce(g.linear_evolutive, f.linear_evolutive, 0.5) as linear_evolutive,
    coalesce(g.soft_sharp, 0.5) as soft_sharp
  from public.fragrances f
  left join public.fragrance_genome g
    on g.fragrance_id = f.id
  where f.id = p_fragrance_id
),
identity_seed as (
  select
    s.user_id,
    s.bright_dark,
    s.dry_sweet,
    s.clean_dirty,
    s.natural_synthetic,
    s.linear_evolutive,
    s.intimate_projective,
    s.smooth_textured,
    s.familiar_avant
  from public.user_identity_seed_v3 s
  where s.user_id = p_user_id
),
recent_family_mix as (
  select
    coalesce(max(case when rf.family_key = fr.family_key then rf.wear_count else 0 end), 0) as current_family_recent_count,
    coalesce(max(rf.wear_count), 0) as max_recent_family_count
  from fragrance_row fr
  cross join params p
  left join lateral (
    select
      coalesce(f2.family_key, '') as family_key,
      count(*)::int as wear_count
    from public.wear_events we
    join public.fragrances f2
      on f2.id = we.fragrance_id
    where p_user_id is not null
      and we.user_id = p_user_id
      and we.wear_date >= (p.wear_date - 7)
      and we.wear_date < p.wear_date
    group by coalesce(f2.family_key, '')
  ) rf
    on true
),
signals as (
  select
    fr.*,
    exists (
      select 1
      from public.user_collection_canonical_product_v1 uc
      where uc.user_id = p_user_id
        and uc.fragrance_id = p_fragrance_id
        and uc.status = 'signature'
    ) as is_signature,
    coalesce(
      p_identity_similarity,
      case
        when seed.user_id is not null then
          1 - (
            abs(fr.bright_dark - seed.bright_dark) +
            abs(fr.dry_sweet - seed.dry_sweet) +
            abs(fr.clean_dirty - seed.clean_dirty) +
            abs(fr.natural_synthetic - seed.natural_synthetic) +
            abs(fr.linear_evolutive - seed.linear_evolutive) +
            abs(fr.intimate_projective - seed.intimate_projective) +
            abs(fr.smooth_textured - seed.smooth_textured) +
            abs(fr.familiar_avant - seed.familiar_avant)
          ) / 8.0
        else null::numeric
      end
    ) as identity_similarity,
    coalesce(
      p_weather_fit,
      public.get_weather_multiplier_v2(p_temperature, fr.family_key)
    ) as weather_fit,
    coalesce(
      p_rotation_fit,
      case
        when p_user_id is not null then public.get_rotation_multiplier_v3(p_user_id, p_fragrance_id)
        else null::numeric
      end,
      1.0
    ) as rotation_fit,
    coalesce(
      p_performance_fit,
      ((fr.longevity_score * 0.6) + (fr.projection_score * 0.4))
    ) as performance_fit,
    coalesce(rfm.current_family_recent_count, 0) as current_family_recent_count,
    coalesce(rfm.max_recent_family_count, 0) as max_recent_family_count
  from fragrance_row fr
  left join identity_seed seed
    on true
  left join recent_family_mix rfm
    on true
),
picked as (
  select
    case
      when is_signature
        and coalesce(identity_similarity, 0) >= 0.88
      then 'Signature'

      when p_temperature is not null
        and p_temperature <= 60
        and coalesce(weather_fit, 1.0) >= 1.05
        and (
          family_key in ('oud-amber', 'dark-leather', 'tobacco-boozy', 'sweet-gourmand')
          or fresh_warm >= 0.58
        )
      then 'Cool-Day Warmth'

      when p_temperature is not null
        and p_temperature >= 75
        and coalesce(weather_fit, 1.0) >= 1.05
        and (
          family_key in ('citrus-cologne', 'fresh-blue', 'woody-clean')
          or fresh_warm <= 0.42
        )
      then 'Warm-Day Fresh'

      when longevity_score >= 0.78
        and linear_evolutive >= 0.48
        and coalesce(performance_fit, 0) >= 0.70
        and (bright_dark < 0.72 or fresh_warm < 0.70)
      then 'All-Day Drydown'

      when projection_score <= 0.40
        and intimate_projective <= 0.42
      then 'Quiet Projection'

      when longevity_score >= 0.84
        and bright_dark >= 0.72
        and linear_evolutive >= 0.50
      then 'Deep Drydown'

      when smooth_textured >= 0.68
        and longevity_score >= 0.68
        and linear_evolutive >= 0.42
      then 'Smooth Drydown'

      when p_user_id is not null
        and coalesce(rotation_fit, 1.0) >= 0.95
        and max_recent_family_count >= 2
        and current_family_recent_count = 0
      then 'Rotation Balance'

      when smooth_textured >= 0.66
        and soft_sharp <= 0.40
      then 'Soft Edge'

      when bright_dark >= 0.78
        and smooth_textured >= 0.52
        and fresh_warm >= 0.60
      then 'Dark Polish'

      else null::text
    end as reason_chip_label
  from signals
)
select coalesce(
  (
    select jsonb_build_object(
      'reason_chip_label', p.reason_chip_label,
      'reason_chip_explanation',
        case p.reason_chip_label
          when 'Signature' then 'This sits close to the center of what you consistently reach for.'
          when 'Rain-Ready' then 'Damp air won’t flatten this one; it keeps its shape when the weather turns wet.'
          when 'Cool-Day Warmth' then 'Cooler air lets the warmer parts of this scent show up without feeling heavy.'
          when 'Warm-Day Fresh' then 'Heat can thicken denser scents, so this one wins by staying lighter and cleaner in warm air.'
          when 'All-Day Drydown' then 'The drydown is the strength here; it stays good long after the opening fades.'
          when 'Quiet Projection' then 'It stays present without filling the room, which is why it wins today.'
          when 'Rotation Balance' then 'You’ve leaned one way lately, and this restores balance without feeling random.'
          when 'Smooth Drydown' then 'The finish is soft and blended, which is the main reason it works today.'
          when 'Soft Edge' then 'There’s definition here, but it’s rounded enough to stay easy to wear.'
          when 'Dark Polish' then 'Richer darker notes win here, but they stay refined instead of rough.'
          when 'Deep Drydown' then 'The later hours are the payoff here; the base gets fuller and more resonant as it wears.'
          else null::text
        end
    )
    from picked p
  ),
  jsonb_build_object(
    'reason_chip_label', null,
    'reason_chip_explanation', null
  )
)
  );
END;
$function$;

REVOKE ALL PRIVILEGES ON
  public.user_collection_truth_rollup_v2,
  public.user_collection_conflict_items_v2,
  public.user_collection_effective_items_v2
FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION
  public.add_to_collection_v2(uuid,text,text,integer,text,text,smallint,smallint),
  public.add_to_collection_v2(uuid,text,text,integer,text,text,smallint,smallint,smallint,smallint),
  public.get_main_reason_chip_v1(uuid,uuid,text,numeric,text,numeric,numeric,numeric,numeric)
FROM PUBLIC, anon;

DO $verify$
DECLARE
  name text;
  object_id oid;
BEGIN
  FOREACH name IN ARRAY ARRAY['user_collection_truth_rollup_v2', 'user_collection_conflict_items_v2', 'user_collection_effective_items_v2'] LOOP
    object_id := to_regclass('public.' || name);
    IF has_any_column_privilege('anon', object_id, 'SELECT')
      OR has_any_column_privilege('authenticated', object_id, 'SELECT')
      OR NOT has_table_privilege('service_role', object_id, 'SELECT')
    THEN
      RAISE EXCEPTION 'Unexpected effective collection view privileges: %', name;
    END IF;
  END LOOP;
  FOREACH name IN ARRAY ARRAY['public.add_to_collection_v2(uuid,text,text,integer,text,text,smallint,smallint)', 'public.add_to_collection_v2(uuid,text,text,integer,text,text,smallint,smallint,smallint,smallint)', 'public.get_main_reason_chip_v1(uuid,uuid,text,numeric,text,numeric,numeric,numeric,numeric)'] LOOP
    object_id := to_regprocedure(name);
    IF has_function_privilege('anon', object_id, 'EXECUTE')
      OR NOT has_function_privilege('authenticated', object_id, 'EXECUTE')
      OR NOT has_function_privilege('service_role', object_id, 'EXECUTE')
    THEN
      RAISE EXCEPTION 'Unexpected effective function privileges: %', name;
    END IF;
  END LOOP;
END
$verify$;
