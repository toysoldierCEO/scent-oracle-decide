SET LOCAL lock_timeout='5s';
CREATE VIEW private.recommendation_eligible_items_v1 WITH (security_invoker=true) AS
SELECT e.* FROM public.user_collection_effective_items_v2 e
WHERE e.effective_status IN ('owned','signature') AND NOT coalesce(e.has_disliked,false)
AND NOT EXISTS (SELECT 1 FROM public.user_fragrance_retirement_preferences_v1 r WHERE r.user_id=e.user_id AND r.fragrance_id=e.representative_fragrance_id AND r.retired=true)
AND NOT EXISTS (SELECT 1 FROM public.user_fragrance_preferences_v1 p WHERE p.user_id=e.user_id AND p.fragrance_id=e.representative_fragrance_id AND p.preference_state='disliked');
REVOKE ALL ON private.recommendation_eligible_items_v1 FROM PUBLIC,anon,authenticated;
GRANT SELECT ON private.recommendation_eligible_items_v1 TO service_role;
DO $migration$ DECLARE d text; BEGIN
SELECT pg_get_functiondef(oid) INTO STRICT d FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='get_todays_pick_with_alternates_v11';
IF md5(d) <> '8bdaa34d7befc2b5ab6ad708181802b8' THEN RAISE EXCEPTION 'Definition drift: get_todays_pick_with_alternates_v11'; END IF;
d := replace(d, $old$from public.user_collection_effective_items_v2 collection_item$old$, $new$from private.recommendation_eligible_items_v1 collection_item$new$);
EXECUTE d;
SELECT pg_get_functiondef(oid) INTO STRICT d FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='get_layer_candidate_pool_v1';
IF md5(d) <> '567e9fe5e4965f32a0f0c16f7ee8d6aa' THEN RAISE EXCEPTION 'Definition drift: get_layer_candidate_pool_v1'; END IF;
d := replace(d, $old$and uc.status in ('signature','owned','liked')$old$, $new$and uc.status in ('signature','owned')
      and exists (select 1 from private.recommendation_eligible_items_v1 eligible_item where eligible_item.user_id = p_user and eligible_item.representative_fragrance_id = f.id)$new$);
EXECUTE d;
SELECT pg_get_functiondef(oid) INTO STRICT d FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='get_todays_oracle_v3';
IF md5(d) <> '9e4ad58df1c6fed43676c39f47825c38' THEN RAISE EXCEPTION 'Definition drift: get_todays_oracle_v3'; END IF;
d := replace(d, $old$and uc.status in ('owned','signature')
      and (p_brand is null or f.brand = p_brand)$old$, $new$and uc.status in ('owned','signature')
      and exists (select 1 from private.recommendation_eligible_items_v1 eligible_item where eligible_item.user_id = p_user_id and eligible_item.representative_fragrance_id = f.id)
      and (p_brand is null or f.brand = p_brand)$new$);
EXECUTE d;
SELECT pg_get_functiondef(oid) INTO STRICT d FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='get_home_card_queue_v1';
IF md5(d) <> '2618a4b4a3524774ffc2724de29807e1' THEN RAISE EXCEPTION 'Definition drift: get_home_card_queue_v1'; END IF;
d := replace(d, $old$and uc.status in ('signature', 'owned')$old$, $new$and uc.status in ('signature', 'owned')
      and exists (select 1 from private.recommendation_eligible_items_v1 eligible_item where eligible_item.user_id = p_user and eligible_item.representative_fragrance_id = uc.fragrance_id)$new$);
EXECUTE d;
SELECT pg_get_functiondef(oid) INTO STRICT d FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='get_layer_for_card_mode_v1';
IF md5(d) <> '17287c71b465ce468594834b113e7a1a' THEN RAISE EXCEPTION 'Definition drift: get_layer_for_card_mode_v1'; END IF;
d := replace(d, $old$from public.user_collection_effective_items_v2 ucei$old$, $new$from private.recommendation_eligible_items_v1 ucei$new$);
EXECUTE d;
SELECT pg_get_functiondef(oid) INTO STRICT d FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='get_weekly_planner_candidates_v1';
IF md5(d) <> '1ce03d33eac81165f89c6e0c7f7063b2' THEN RAISE EXCEPTION 'Definition drift: get_weekly_planner_candidates_v1'; END IF;
d := replace(d, $old$FROM public.user_collection_effective_items_v2 c$old$, $new$FROM private.recommendation_eligible_items_v1 c$new$);
EXECUTE d;
SELECT pg_get_functiondef(oid) INTO STRICT d FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='get_layer_mode_candidate_scores_v1';
IF md5(d) <> 'da6c86f028440e1f69f82df036152c19' THEN RAISE EXCEPTION 'Definition drift: get_layer_mode_candidate_scores_v1'; END IF;
d := replace(d, $old$from public.user_collection_effective_items_v2 ucei$old$, $new$from private.recommendation_eligible_items_v1 ucei$new$);
EXECUTE d;
END $migration$;
