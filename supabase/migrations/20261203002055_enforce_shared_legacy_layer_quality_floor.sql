-- Enforce existing quality qualification in the shared non-dated selector.
-- Preserve its scoring formula, return schema and ranking order.
SET LOCAL lock_timeout = '5s';
DO $repair$
DECLARE
  target regprocedure := 'private.pick_layer_mode_candidate_v1(uuid,uuid,text,text,numeric,text,text,uuid[],uuid)'::regprocedure;
  original text;
  start_pos integer;
  end_pos integer;
  revised text;
BEGIN
  original := pg_get_functiondef(target);
  IF md5(original) <> '906a298fe4a33c7ff33454a1aba6a843' THEN
    RAISE EXCEPTION 'Legacy shared picker drifted; aborting';
  END IF;
  start_pos := strpos(original, E',\nfallback as (');
  end_pos := strpos(original, E'\nselect\n  c.anchor_fragrance_id');
  IF start_pos = 0 OR end_pos <= start_pos OR strpos(original, 'where quality_floor_met') = 0 THEN
    RAISE EXCEPTION 'Expected preferred/fallback selection structure not found';
  END IF;
  revised := left(original, start_pos - 1) || E',\nchosen as (\n  select * from preferred\n)' || substr(original, end_pos);
  EXECUTE revised;
END
$repair$;
