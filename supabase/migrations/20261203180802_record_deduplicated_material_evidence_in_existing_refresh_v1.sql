-- Preserve current application cautions while recording deduplicated material evidence
-- in the existing feature record. These are uncalibrated dictionary proxies,
-- not measured projection, longevity, or independent source counts.
SET LOCAL lock_timeout = '5s';
CREATE FUNCTION private.summarize_deduplicated_material_evidence_v1(p_fragrance_id uuid, p_signal_model text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $summary$
WITH raw AS MATERIALIZED (
  SELECT s.signal_key,s.detection_source,s.confidence,s.evidence_json,s.id
  FROM public.fragrance_material_signals_v1 s
  WHERE s.fragrance_id=p_fragrance_id AND s.is_active AND s.model_version=p_signal_model
), one_per_key AS (
  SELECT DISTINCT ON (signal_key) signal_key,confidence,evidence_json
  FROM raw
  ORDER BY signal_key,confidence DESC NULLS LAST,detection_source,id
), metrics AS (
  SELECT count(*) n,
    round(least(1,greatest(0,sum(coalesce((evidence_json->'effects'->>'projection')::numeric,0)*confidence)*.55+max(coalesce((evidence_json->'effects'->>'projection')::numeric,0)*confidence)*.45)),3) projection_proxy,
    round(least(1,greatest(0,sum(coalesce((evidence_json->'effects'->>'tenacity')::numeric,0)*confidence)*.55+max(coalesce((evidence_json->'effects'->>'tenacity')::numeric,0)*confidence)*.45)),3) tenacity_proxy,
    round(least(1,greatest(0,sum(coalesce((evidence_json->'effects'->>'odor_impact')::numeric,0)*confidence)*.55+max(coalesce((evidence_json->'effects'->>'odor_impact')::numeric,0)*confidence)*.45)),3) odor_impact_proxy,
    round(least(1,greatest(0,sum(coalesce((evidence_json->'effects'->>'density')::numeric,0)*confidence)*.55)),3) density_proxy,
    round(least(1,greatest(0,sum(coalesce((evidence_json->'effects'->>'base_weight')::numeric,0)*confidence)*.55)),3) base_weight_proxy
  FROM one_per_key
), counts AS (SELECT count(*) n,count(DISTINCT detection_source) categories FROM raw)
SELECT jsonb_build_object(
  'version','deduplicated_material_evidence_v1',
  'signal_model',p_signal_model,
  'status',CASE WHEN m.n=0 THEN 'no_recognized_signal' ELSE 'uncalibrated_signal_proxies' END,
  'raw_signal_count',c.n,
  'distinct_dictionary_key_count',m.n,
  'duplicate_reference_count',c.n-m.n,
  'detection_category_count',c.categories,
  'independent_source_count',NULL::integer,
  'measured_performance',false,
  'proxy_scope','one strongest existing confidence row per dictionary key; not verified concentrations or independent evidence',
  'projection_proxy',CASE WHEN m.n>0 THEN m.projection_proxy END,
  'tenacity_proxy',CASE WHEN m.n>0 THEN m.tenacity_proxy END,
  'odor_impact_proxy',CASE WHEN m.n>0 THEN m.odor_impact_proxy END,
  'density_proxy',CASE WHEN m.n>0 THEN m.density_proxy END,
  'base_weight_proxy',CASE WHEN m.n>0 THEN m.base_weight_proxy END,
  'application_caution_policy','legacy_caution_retained_pending_validation'
) FROM metrics m CROSS JOIN counts c
$summary$;
REVOKE ALL ON FUNCTION private.summarize_deduplicated_material_evidence_v1(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.summarize_deduplicated_material_evidence_v1(uuid,text) TO service_role;
DO $repair$
DECLARE target regprocedure := 'public.refresh_fragrance_performance_features_v1(uuid)'::regprocedure; original text; revised text;
  needle text := $needle$'sweet_base_persistence_likelihood', s.sweet_base_persistence_likelihood) as evidence_json,$needle$;
  replacement text := $replacement$'sweet_base_persistence_likelihood', s.sweet_base_persistence_likelihood, 'deduplicated_material_evidence', private.summarize_deduplicated_material_evidence_v1(s.fragrance_id, v_signal_model)) as evidence_json,$replacement$;
BEGIN
  original:=pg_get_functiondef(target);
  IF md5(original)<>'5e35199095d443e3149f3fc02c5022ea' THEN RAISE EXCEPTION 'Refresh function drifted'; END IF;
  IF length(original)-length(replace(original,needle,''))<>length(needle) THEN RAISE EXCEPTION 'Unexpected evidence JSON structure'; END IF;
  revised:=replace(original,needle,replacement);
  EXECUTE revised;
END
$repair$;
