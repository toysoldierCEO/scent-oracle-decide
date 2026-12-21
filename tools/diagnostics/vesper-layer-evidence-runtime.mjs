/** Trusted server/operator runtime. No frontend import, RPC, migration, or ranking hook. */
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { buildGuardedLayerEvidenceSql, LIVE_CONTRACT } from './vesper-layer-evidence-live-guard.mjs';
import { cliArgs } from './vesper-layer-evidence-shadow.mjs';

const MAX_OUTPUT_BYTES = 256 * 1024;
const MAX_COMPANIONS = 250;
const STATEMENT_TIMEOUT_MS = 4000;
const PROCESS_TIMEOUT_MS = 6500;
const STATES = new Set([
  'not_in_existing_candidate_pool', 'no_retest', 'review_conflicting_observations',
  'recall_failed_as_tested', 'recall_positive_confirmed_application',
  'recall_positive_incomplete_application', 'review_missing_performance',
  'review_unverified_performance',
]);

/** No request-supplied host or credentials; direct verified project host only. */
export function resolveRuntimeConfig(env) {
  if (env.VESPER_LAYER_EVIDENCE_SHADOW_ENABLED !== '1') return { enabled: false };
  if (env.PGHOST !== `db.${LIVE_CONTRACT.projectRef}.supabase.co`
    || (env.PGPORT || '5432') !== '5432' || (env.PGDATABASE || 'postgres') !== 'postgres'
    || !/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(env.PGUSER || '')
    || env.PGSSLMODE !== 'verify-full' || !env.PGSSLROOTCERT
    || env.PGHOSTADDR || env.PGSERVICE || env.PGSERVICEFILE || env.PGOPTIONS || env.PGCONNECT_TIMEOUT)
    throw new Error('Runtime requires explicit verified project host, role and TLS verification; connection overrides forbidden');
  // Pass only reviewed libpq options; never send secrets via argv or print them.
  const childEnv = {
    PATH: env.PATH || '/usr/bin:/bin',
    PGHOST: env.PGHOST, PGPORT: '5432', PGDATABASE: 'postgres', PGUSER: env.PGUSER,
    PGSSLMODE: 'verify-full', PGSSLROOTCERT: env.PGSSLROOTCERT, PGCONNECT_TIMEOUT: '3',
    PGAPPNAME: 'vesper_layer_shadow_v1',
  };
  if (env.PGPASSFILE) childEnv.PGPASSFILE = env.PGPASSFILE;
  else if (env.PGPASSWORD) childEnv.PGPASSWORD = env.PGPASSWORD;
  else throw new Error('Trusted operator credential must be supplied through an approved environment or password file');
  return { enabled: true, childEnv };
}

/** Same actual candidate scorer, but only aggregate evidence is returned. */
export function buildRuntimeSelect(options) {
  const guarded = buildGuardedLayerEvidenceSql(options).trim().replace(/;$/, '');
  return `WITH guarded AS MATERIALIZED (${guarded}), counts AS (
 SELECT count(*)::integer row_count,
   count(*) FILTER (WHERE item->'production_approval_override' IS DISTINCT FROM 'false'::jsonb)::integer override_count
 FROM guarded CROSS JOIN LATERAL jsonb_array_elements(coalesce(shadow_rows,'[]'::jsonb)) item
), states AS (
 SELECT coalesce(jsonb_object_agg(shadow_state,state_count),'{}'::jsonb) state_counts
 FROM (SELECT item->>'shadow_state' shadow_state,count(*)::integer state_count
       FROM guarded CROSS JOIN LATERAL jsonb_array_elements(coalesce(shadow_rows,'[]'::jsonb)) item
       GROUP BY item->>'shadow_state') per_state
)
SELECT jsonb_build_object(
 'contract_state',CASE WHEN guarded.contract_state='verified' AND counts.row_count>${MAX_COMPANIONS}
    THEN 'blocked_candidate_budget' ELSE guarded.contract_state END,
 'row_count',CASE WHEN guarded.contract_state='verified' AND counts.row_count<=${MAX_COMPANIONS} THEN counts.row_count ELSE NULL END,
 'override_count',counts.override_count,
 'state_counts',CASE WHEN guarded.contract_state='verified' AND counts.row_count<=${MAX_COMPANIONS} THEN states.state_counts ELSE '{}'::jsonb END,
 'production_approval_override',guarded.production_approval_override
) AS runtime_shadow
FROM guarded CROSS JOIN counts CROSS JOIN states;`;
}

export function buildRuntimeTransaction(options) {
  return `BEGIN READ ONLY;
SET LOCAL statement_timeout='${STATEMENT_TIMEOUT_MS}ms';
SET LOCAL lock_timeout='1000ms';
${buildRuntimeSelect(options)}
ROLLBACK;
`;
}

function executeReadOnlyPsql(sql, config) {
  return new Promise((resolve, reject) => {
    const child = spawn('psql', ['--no-psqlrc','--no-password','--quiet','--tuples-only','--no-align','--set=ON_ERROR_STOP=1'],
      { env: config.childEnv, stdio: ['pipe','pipe','pipe'], shell: false });
    let stdout = '', bytes = 0, settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err); else resolve(value);
    };
    const abort = () => {
      // A killed connection aborts its read-only transaction. Never return partial data.
      child.kill('SIGKILL');
      finish(new Error('Shadow transport failed or exceeded its budget'));
    };
    const timer = setTimeout(abort, PROCESS_TIMEOUT_MS);
    child.on('error', () => finish(new Error('Shadow transport unavailable')));
    child.stdout.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > MAX_OUTPUT_BYTES) { abort(); return; }
      stdout += chunk.toString('utf8');
    });
    // Drain but never propagate potentially sensitive server errors.
    child.stderr.on('data', () => {});
    child.stdin.on('error', abort);
    child.on('close', code => {
      if (code !== 0) return finish(new Error('Read-only shadow query failed'));
      try { finish(null, JSON.parse(stdout.trim())); }
      catch { finish(new Error('Invalid shadow transport response')); }
    });
    child.stdin.end(sql);
  });
}

/** Only returns bounded aggregate counts, even if the transport is malformed. */
export function validateRuntimeResult(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || value.production_approval_override !== false || value.override_count !== 0)
    throw new Error('Invalid or unsafe shadow result');
  if (value.contract_state === 'blocked_contract_drift_or_privilege' || value.contract_state === 'blocked_candidate_budget') {
    if (value.row_count !== null || !value.state_counts || Object.keys(value.state_counts).length)
      throw new Error('Blocked shadow returned data');
    return { contract_state: value.contract_state, row_count: null, state_counts: {}, production_approval_override: false };
  }
  if (value.contract_state !== 'verified' || !Number.isSafeInteger(value.row_count)
    || value.row_count < 0 || value.row_count > MAX_COMPANIONS || !value.state_counts
    || typeof value.state_counts !== 'object' || Array.isArray(value.state_counts))
    throw new Error('Invalid shadow result');
  const counts = Object.entries(value.state_counts);
  if (counts.some(([state,count]) => !STATES.has(state) || !Number.isSafeInteger(count) || count<=0)
    || counts.reduce((n,[,count])=>n+count,0)!==value.row_count)
    throw new Error('Invalid shadow state totals');
  return { contract_state: 'verified', row_count: value.row_count,
    state_counts: Object.fromEntries(counts), production_approval_override: false };
}

export async function runLayerEvidenceShadow(options, env = process.env, transport = executeReadOnlyPsql) {
  const config = resolveRuntimeConfig(env);
  if (!config.enabled) return { contract_state: 'disabled', row_count: null, state_counts: {}, production_approval_override: false };
  const sql = buildRuntimeTransaction(options);
  return validateRuntimeResult(await transport(sql, config));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runLayerEvidenceShadow(cliArgs(process.argv.slice(2)));
    process.stdout.write(JSON.stringify(result)+'\n');
    if (result.contract_state.startsWith('blocked_')) process.exitCode=2;
  } catch {
    process.stderr.write('Vesper runtime shadow unavailable; no result or approval produced.\n');
    process.exitCode=1;
  }
}
