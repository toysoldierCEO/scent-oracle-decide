/**
 * Operator-only Vesper evidence-aware layer diagnostic.
 * Produces a single SELECT. Does not connect, authenticate, write, or approve.
 * Explicit project ref is a review label, not a connection or server identity check.
 */
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROJECT = /^[a-z0-9]{20}$/;
const MODES = new Set(['balance', 'smooth', 'bold', 'wild']);
const CONTEXTS = new Set(['daily', 'work', 'hangout', 'date']);
const quote = (s) => "'" + s.replaceAll("'", "''") + "'";
const uuid = (s, field) => {
  if (typeof s !== 'string' || !UUID.test(s)) throw new Error(field + ' must be a UUID');
  return s.toLowerCase();
};
const validDate = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error('wearDate must be YYYY-MM-DD');
  const d = new Date(s + 'T00:00:00Z');
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new Error('wearDate is not a calendar date');
  return s;
};

/** Validates all interpolated input before generating SQL; no raw SQL input. */
export function normalizeOptions(input) {
  if (!input || typeof input !== 'object') throw new Error('options required');
  const { projectRef, userId, anchorId, mode, wearDate, context = 'daily', temperature = null,
    excludeIds = [], distinctFromId = null } = input;
  if (typeof projectRef !== 'string' || !PROJECT.test(projectRef)) throw new Error('projectRef must be an explicit 20-character Supabase project ref');
  if (!MODES.has(mode)) throw new Error('mode must be balance, smooth, bold or wild');
  if (!CONTEXTS.has(context)) throw new Error('context must be daily, work, hangout or date');
  if (temperature !== null && (typeof temperature !== 'number' || !Number.isFinite(temperature))) throw new Error('temperature must be finite or null');
  if (!Array.isArray(excludeIds) || excludeIds.length > 100) throw new Error('excludeIds must be an array of at most 100 UUIDs');
  return {
    projectRef, userId: uuid(userId, 'userId'), anchorId: uuid(anchorId, 'anchorId'), mode,
    wearDate: validDate(wearDate), context, temperature,
    excludeIds: [...new Set(excludeIds.map((v) => uuid(v, 'excludeId')))],
    distinctFromId: distinctFromId === null ? null : uuid(distinctFromId, 'distinctFromId'),
  };
}

export function buildLayerEvidenceShadowSql(options) {
  const o = normalizeOptions(options);
  const exclusions = o.excludeIds.length ? 'ARRAY[' + o.excludeIds.map((id) => quote(id) + '::uuid').join(', ') + ']::uuid[]' : "'{}'::uuid[]";
  return `-- Vesper layer evidence shadow v1. Expected connector project: ${o.projectRef}
-- Verify that selected project separately before execution; this label is not server authentication.
-- One exact anchor, mode, account, and context. SELECT only; never an approval or client endpoint.
WITH params AS MATERIALIZED (
 SELECT ${quote(o.userId)}::uuid user_id, ${quote(o.anchorId)}::uuid anchor_id,
        ${quote(o.mode)}::text mode, ${quote(o.context)}::text context_key,
        ${quote(o.wearDate)}::date wear_date,
        ${o.temperature === null ? 'NULL::numeric' : quote(String(o.temperature)) + '::numeric'} temperature,
        ${exclusions} exclude_ids,
        ${o.distinctFromId === null ? 'NULL::uuid' : quote(o.distinctFromId) + '::uuid'} distinct_from_id
),
eligible AS MATERIALIZED (
 SELECT DISTINCT ON (lower(f.name), lower(f.brand)) f.id, f.name, f.brand,
   CASE WHEN g.projection_score IS NOT NULL AND g.longevity_score IS NOT NULL THEN 'legacy_unverified'
        WHEN g.projection_score IS NOT NULL OR g.longevity_score IS NOT NULL OR f.projection_score IS NOT NULL OR f.longevity_score IS NOT NULL THEN 'partial_or_catalog_unverified'
        ELSE 'missing' END performance_state
 FROM params p
 JOIN private.recommendation_eligible_items_v1 x ON x.user_id=p.user_id
 JOIN public.fragrances f ON f.id=x.representative_fragrance_id
 LEFT JOIN public.fragrance_genome g ON g.fragrance_id=f.id
 WHERE x.effective_status IN ('owned','signature') AND NOT coalesce(x.has_disliked,false)
 AND NOT EXISTS (SELECT 1 FROM public.user_fragrance_retirement_preferences_v1 r
                 WHERE r.user_id=p.user_id AND r.fragrance_id=f.id AND r.retired)
 AND NOT EXISTS (SELECT 1 FROM public.user_fragrance_preferences_v1 r
                 WHERE r.user_id=p.user_id AND r.fragrance_id=f.id AND r.preference_state='disliked')
 ORDER BY lower(f.name),lower(f.brand),CASE WHEN x.effective_status='signature' THEN 0 ELSE 1 END,f.id
),
anchor AS MATERIALIZED (
 SELECT e.* FROM params p JOIN eligible e ON e.id=p.anchor_id
),
candidates AS MATERIALIZED (
 SELECT s.layer_fragrance_id companion_id,s.layer_dominates_anchor,s.quality_floor_met,
        s.bridge_score,s.masking_risk_band_estimate,s.final_score
 FROM params p JOIN anchor a ON a.id=p.anchor_id
 CROSS JOIN LATERAL private.get_layer_mode_candidate_scores_v1(
   p.user_id,a.id,p.mode,p.context_key,p.temperature,NULL,p.wear_date::text,p.exclude_ids,p.distinct_from_id) s
),
observations AS MATERIALIZED (
 SELECT w.primary_fragrance_id anchor_id,w.secondary_fragrance_id companion_id,
        w.metadata->'vesper_observation' observation,
        CASE WHEN jsonb_typeof(w.ratio_used->'anchor_sprays')='number'
               AND jsonb_typeof(w.ratio_used->'companion_sprays')='number'
             THEN (w.ratio_used->>'anchor_sprays')::numeric > 0
               AND (w.ratio_used->>'companion_sprays')::numeric > 0
               AND jsonb_typeof(w.spray_plan->'anchor_placement')='string'
               AND jsonb_typeof(w.spray_plan->'companion_placement')='string'
               AND nullif(btrim(w.spray_plan->>'anchor_placement'),'') IS NOT NULL
               AND nullif(btrim(w.spray_plan->>'companion_placement'),'') IS NOT NULL
             ELSE false END has_application
 FROM params p JOIN anchor a ON a.id=p.anchor_id
 JOIN public.user_wear_trials w ON w.user_id=p.user_id
 WHERE w.selection_type='layer'
   AND w.secondary_fragrance_id IS NOT NULL
   AND (w.primary_fragrance_id=a.id OR w.secondary_fragrance_id=a.id)
   AND w.metadata->'vesper_observation'->>'schema'='vesper_olfactory_observation_v1'
),
observation_rollup AS MATERIALIZED (
 SELECT anchor_id,companion_id,count(*) observation_count,
   bool_or(observation->>'outcome'='failed_as_tested') failed,
   bool_or(observation->>'outcome'='positive') positive,
   bool_or(observation->>'outcome'='positive' AND observation->'application_confirmed'='true'::jsonb AND has_application) confirmed_positive
 FROM observations GROUP BY 1,2
),
no_retest AS MATERIALIZED (
 SELECT DISTINCT least(anchor_id,companion_id) a,greatest(anchor_id,companion_id) b
 FROM observations WHERE observation->'no_retest'='true'::jsonb
)
SELECT a.id anchor_id,a.name anchor,b.id companion_id,b.name companion,p.mode,p.context_key,
   a.performance_state anchor_performance,b.performance_state companion_performance,
   c.companion_id IS NOT NULL in_candidate_pool,
   c.layer_dominates_anchor legacy_dominance_veto,c.quality_floor_met legacy_quality_floor_met,
   c.bridge_score,c.masking_risk_band_estimate,c.final_score,
   CASE WHEN c.companion_id IS NOT NULL THEN
     public.resolve_layer_spray_pattern_v1(a.id,b.id,p.context_key,p.mode)->>'is_layer_allowed'
   END legacy_placement_allowed,
   coalesce(o.observation_count,0) observation_count,
   CASE WHEN o.observation_count>0 THEN 'persisted' END observation_provenance,
   CASE WHEN c.companion_id IS NULL THEN 'not_in_existing_candidate_pool'
        WHEN n.a IS NOT NULL THEN 'no_retest'
        WHEN o.failed AND o.positive THEN 'review_conflicting_observations'
        WHEN o.failed THEN 'recall_failed_as_tested'
        WHEN o.confirmed_positive THEN 'recall_positive_confirmed_application'
        WHEN o.positive THEN 'recall_positive_incomplete_application'
        WHEN a.performance_state='missing' OR b.performance_state='missing' THEN 'review_missing_performance'
        ELSE 'review_unverified_performance' END shadow_state,
   false production_approval_override
FROM params p CROSS JOIN anchor a CROSS JOIN eligible b
LEFT JOIN candidates c ON c.companion_id=b.id
LEFT JOIN observation_rollup o ON o.anchor_id=a.id AND o.companion_id=b.id
LEFT JOIN no_retest n ON n.a=least(a.id,b.id) AND n.b=greatest(a.id,b.id)
WHERE a.id<>b.id
ORDER BY b.name,b.id;
`;
}

export function cliArgs(args) {
  const { values: v } = parseArgs({args, strict:true, allowPositionals:false, options:{
    'project-ref':{type:'string'}, 'user-id':{type:'string'}, 'anchor-id':{type:'string'},
    mode:{type:'string'}, 'wear-date':{type:'string'}, context:{type:'string'},
    temperature:{type:'string'}, exclude:{type:'string',multiple:true}, 'distinct-from':{type:'string'}
  }});
  const rawTemperature = v.temperature;
  if (rawTemperature !== undefined && rawTemperature.trim()==='') throw new Error('temperature must not be blank');
  return {projectRef:v['project-ref'], userId:v['user-id'], anchorId:v['anchor-id'], mode:v.mode,
    wearDate:v['wear-date'], context:v.context, temperature:rawTemperature===undefined?null:Number(rawTemperature),
    excludeIds:v.exclude??[], distinctFromId:v['distinct-from']??null};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.stdout.write(buildLayerEvidenceShadowSql(cliArgs(process.argv.slice(2)))); }
  catch (e) { process.stderr.write('Vesper shadow: '+e.message+'\n'); process.exitCode=1; }
}
