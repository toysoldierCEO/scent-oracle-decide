-- Enforce the shared quality and dominance contract in the legacy non-Wild selector.
-- Keep its ranking and response format; the existing Wild branch already uses the shared selector.
SET LOCAL lock_timeout = '5s';
DO $repair$
DECLARE
  target regprocedure := 'public.get_layer_for_card_mode_v1(uuid,uuid,text,text,numeric,text,text,uuid[])'::regprocedure;
  original text;
  revised text;
  anchor_needle text := E'  return query\n  with anchor as (';
  gate_needle text := $needle$    where not layer_dominates_anchor
      and coalesce((spray_pattern->>'is_layer_allowed')::boolean, true)$needle$;
BEGIN
  original := pg_get_functiondef(target);
  IF md5(original) <> '37d5ab5cd5f1fa4dcee637d8e45cc9e5' THEN
    RAISE EXCEPTION 'Legacy selector definition drifted; aborting';
  END IF;
  IF length(original) - length(replace(original, anchor_needle, '')) <> length(anchor_needle)
     OR length(original) - length(replace(original, gate_needle, '')) <> length(gate_needle) THEN
    RAISE EXCEPTION 'Unexpected legacy selector shape; aborting';
  END IF;
  revised := replace(original, anchor_needle, $body$  return query
  with shared_qualified as materialized (
    select s.layer_fragrance_id
    from private.get_layer_mode_candidate_scores_v1(
      p_user, p_fragrance_id, v_mode, v_context, p_temperature, p_brand, p_wear_date, p_exclude_fragrance_ids, null
    ) s
    where s.quality_floor_met and not s.layer_dominates_anchor
  ),
  anchor as ($body$);
  revised := replace(revised, gate_needle, gate_needle || E'\n      and patterned.layer_fragrance_id in (select sq.layer_fragrance_id from shared_qualified sq)');
  EXECUTE revised;
END
$repair$;
