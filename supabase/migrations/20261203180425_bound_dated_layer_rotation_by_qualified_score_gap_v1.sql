-- Limit dated rotation to candidates close to the best qualified score.
-- Preserve existing qualification, dominance, spray and deterministic tie order.
SET LOCAL lock_timeout = '5s';
DO $repair$
DECLARE
  target regprocedure := 'private.pick_layer_mode_candidate_by_date_v1(uuid,uuid,text,text,numeric,text,text,uuid[],uuid)'::regprocedure;
  original text;
  revised text;
  old1 text := $old$preferred_ranked as (
  select
    eligible.*,$old$;
  new1 text := $new$qualified_scored as (
  select eligible.*, max(eligible.final_score) over () as best_qualified_score
  from eligible
  where eligible.quality_floor_met
),
preferred_ranked as (
  select
    eligible.*,$new$;
  old2 text := $old$  from eligible
  where eligible.quality_floor_met
),
rotated_preferred as ($old$;
  new2 text := $new$  from qualified_scored eligible
  where eligible.best_qualified_score - eligible.final_score <=
    case when lower(coalesce(nullif(p_mode, ''), 'balance')) = 'smooth' then 0.20 else 0.10 end
),
rotated_preferred as ($new$;
BEGIN
  original := pg_get_functiondef(target);
  IF md5(original) <> '724815d49cdafec9b6fc45d029b93a3a' THEN RAISE EXCEPTION 'Dated picker drifted; abort'; END IF;
  IF length(original)-length(replace(original,old1,''))<>length(old1)
    OR length(original)-length(replace(original,old2,''))<>length(old2) THEN RAISE EXCEPTION 'Unexpected selection structure'; END IF;
  revised := replace(replace(original,old1,new1),old2,new2);
  EXECUTE revised;
END
$repair$;
