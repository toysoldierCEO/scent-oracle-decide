-- Enforce the approved no-match contract for dated mode recommendations.
-- Preserve the function signature, ownership, ACL, score calculations and rotation.
SET LOCAL lock_timeout = '5s';
DO $repair$
DECLARE
  target regprocedure := 'private.pick_layer_mode_candidate_by_date_v1(uuid,uuid,text,text,numeric,text,text,uuid[],uuid)'::regprocedure;
  original text;
  start_pos integer;
  end_pos integer;
  revised text;
BEGIN
  original := pg_get_functiondef(target);
  IF md5(original) <> 'cfc53bc867fd09cc1a4378a65d3cfb41' THEN
    RAISE EXCEPTION 'Dated layer picker drifted; aborting quality-floor repair';
  END IF;
  start_pos := strpos(original, E',\nfallback as (');
  end_pos := strpos(original, E'\nselect\n  chosen.anchor_fragrance_id');
  IF start_pos = 0 OR end_pos <= start_pos OR strpos(original, 'where eligible.quality_floor_met') = 0 THEN
    RAISE EXCEPTION 'Expected quality-floor selection structure not found';
  END IF;
  revised := left(original, start_pos - 1) || E',\nchosen as (\n  select * from rotated_preferred\n)' || substr(original, end_pos);
  EXECUTE revised;
END
$repair$;
