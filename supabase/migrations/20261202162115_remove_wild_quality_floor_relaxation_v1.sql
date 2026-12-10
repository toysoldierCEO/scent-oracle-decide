-- Wild must satisfy the same existing qualification standard as other modes.
-- Retain distinctness penalties, score calculations, output shape, ownership and ACL.
SET LOCAL lock_timeout = '5s';
DO $repair$
DECLARE
  target regprocedure := 'private.get_layer_mode_candidate_scores_v1(uuid,uuid,text,text,numeric,text,text,uuid[],uuid)'::regprocedure;
  original text;
  needle text := $needle$      when w.mode_key = 'wild'
           and w.distinct_from_id is not null
           and w.layer_fragrance_id = w.distinct_from_id
           and w.distinct_candidate_pool_count = 0
           and w.raw_mode_score >= (w.quality_floor - 0.05) then true
$needle$;
  revised text;
BEGIN
  original := pg_get_functiondef(target);
  IF md5(original) <> '80c0d8677e56962dacf98b4f4e0f0f11' THEN
    RAISE EXCEPTION 'Shared scorer drifted; aborting Wild quality-floor repair';
  END IF;
  IF (length(original)-length(replace(original,needle,''))) <> length(needle) THEN
    RAISE EXCEPTION 'Expected exactly one relaxed quality-floor condition';
  END IF;
  revised := replace(original,needle,'');
  EXECUTE revised;
END
$repair$;
