/**
 * Operator-only connection to the verified live scoring contract.
 * Outputs a single SELECT; never connects, writes, logs observations, or approves.
 * The operator must independently select the verified Supabase project.
 */
import { pathToFileURL } from 'node:url';
import { buildLayerEvidenceShadowSql, cliArgs, normalizeOptions } from './vesper-layer-evidence-shadow.mjs';

export const LIVE_CONTRACT = Object.freeze({
  projectRef: 'yysmhqxmnhfugwnojfag',
  candidateMd5: '666a30ea393108f14a7e2d332f2bc99a',
  placementMd5: '3c5115cbfa5ca8401b6bfc8d95f69db1',
});
const MD5 = /^[a-f0-9]{32}$/;
const UUID_SIGNATURE = 'private.get_layer_mode_candidate_scores_v1(uuid,uuid,text,text,numeric,text,text,uuid[],uuid)';
const PLACEMENT_SIGNATURE = 'public.resolve_layer_spray_pattern_v1(uuid,uuid,text,text)';

/**
 * Fingerprints are reviewed configuration, not learned from the target at execution.
 * Override parameter supports isolated drift tests; CLI uses the pinned contract.
 */
export function buildGuardedLayerEvidenceSql(input, contract = LIVE_CONTRACT) {
  const options = normalizeOptions(input);
  if (options.projectRef !== LIVE_CONTRACT.projectRef || contract.projectRef !== LIVE_CONTRACT.projectRef)
    throw new Error('Explicit verified live project ref required; do not target the generated demo backend');
  if (![contract.candidateMd5, contract.placementMd5].every(v => typeof v === 'string' && MD5.test(v)))
    throw new Error('Reviewed function fingerprints required');
  const shadow = buildLayerEvidenceShadowSql(options).trim().replace(/;$/, '');
  return `-- Expected project: ${LIVE_CONTRACT.projectRef}. Verify connector destination independently.
-- One SELECT. No DDL, DML, new RPC, client access, or production recommendation impact.
WITH actual AS MATERIALIZED (
 SELECT md5(pg_get_functiondef(to_regprocedure('${UUID_SIGNATURE}'))) candidate_md5,
        md5(pg_get_functiondef(to_regprocedure('${PLACEMENT_SIGNATURE}'))) placement_md5,
        coalesce((SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('public.user_wear_trials')),false) trials_rls,
        coalesce(has_schema_privilege('anon',to_regnamespace('private'),'USAGE'),true) anon_private_usage,
        coalesce(has_schema_privilege('authenticated',to_regnamespace('private'),'USAGE'),true) authenticated_private_usage,
        coalesce(has_table_privilege('anon',to_regclass('public.user_wear_trials'),'SELECT'),true) anon_trials_select,
        coalesce(has_table_privilege('authenticated',to_regclass('public.user_wear_trials'),'SELECT'),true) authenticated_trials_select,
        coalesce(has_schema_privilege(current_user,to_regnamespace('private'),'USAGE'),false) operator_private_usage,
        coalesce(has_table_privilege(current_user,to_regclass('public.user_wear_trials'),'SELECT'),false) operator_trials_select
), gate AS MATERIALIZED (
 SELECT *, coalesce(candidate_md5='${contract.candidateMd5}' AND placement_md5='${contract.placementMd5}'
   AND trials_rls AND NOT anon_private_usage AND NOT authenticated_private_usage
   AND NOT anon_trials_select AND NOT authenticated_trials_select
   AND operator_private_usage AND operator_trials_select,false) contract_ok
 FROM actual
)
SELECT CASE WHEN contract_ok THEN 'verified' ELSE 'blocked_contract_drift_or_privilege' END contract_state,
       candidate_md5,placement_md5,trials_rls,anon_private_usage,authenticated_private_usage,
       anon_trials_select,authenticated_trials_select, false production_approval_override,
       CASE WHEN contract_ok THEN (SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.companion,s.companion_id),'[]'::jsonb)
           FROM (${shadow}) s) ELSE NULL::jsonb END shadow_rows
FROM gate;
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.stdout.write(buildGuardedLayerEvidenceSql(cliArgs(process.argv.slice(2)))); }
  catch (e) { process.stderr.write('Vesper live shadow: '+e.message+'\n'); process.exitCode=1; }
}
