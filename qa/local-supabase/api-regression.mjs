/** Legitimate-session API checks against the proven, disposable local stack only. */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { API, PROJECT, STATE, localSql, localStatus } from './runtime.mjs';

const TABLES = ['wear_events', 'layer_wear_events', 'daily_layer_wear_memory_v1', 'layer_recommendation_feedback_v1'];
const DATE = process.env.VESPER_QA_API_DATE ?? '2026-12-02';
if (!/^\d{4}-\d{2}-\d{2}$/.test(DATE) || Number.isNaN(Date.parse(`${DATE}T00:00:00Z`))
  || new Date(`${DATE}T00:00:00Z`).toISOString().slice(0,10) !== DATE) throw new Error('Use an explicit valid QA date.');
const NEXT_DATE = new Date(Date.parse(`${DATE}T00:00:00Z`) + 86_400_000).toISOString().slice(0,10);
const RESERVED_DATES = [DATE, NEXT_DATE];
const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const safeError = (error) => String(error?.message ?? error)
  .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted-token]')
  .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]').slice(0, 700);
const evidenceBase = process.env.VESPER_QA_API_EVIDENCE_BASENAME ?? 'api-regression';
assert.match(evidenceBase, /^[a-z0-9-]+$/);
const expectedRepairSqlPath = process.env.VESPER_QA_REPAIR_SQL;
const evidencePath = `${STATE}/evidence/${evidenceBase}.json`;
const report = {
  project: PROJECT, api: API, synthetic: true, sensoryObservation: false,
  startedAt: new Date().toISOString(), status: 'RUNNING',
  reservedWearDates: RESERVED_DATES,
  scope: 'Actual local password-authenticated API requests; administrative local SQL verifies exact synthetic row deltas only.',
  accounts: [], authentication: [], requests: [], checks: [], writeDeltas: [], authorizationFailures: [],
  limitations: ['This script does not claim browser reload behavior; UI and persistent client-ledger tests are separate.',
    'Feedback RPC persistence alone does not inject exclusions into recommendation arguments; explicit exclusion inputs are verified separately.'],
};
let status;
let accounts;
let signatures;

function save() {
  mkdirSync(`${STATE}/evidence`, { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(report, null, 2) + '\n');
}
function localJson(sql) {
  return JSON.parse(localSql(sql));
}
function historySnapshot(wearDates = RESERVED_DATES) {
  const users = accounts.map((a) => quote(a.id)).join(',');
  const dates = wearDates.map(quote).join(',');
  return localJson(`SELECT jsonb_build_object(${TABLES.map((table) => `${quote(table)},(
    SELECT coalesce(jsonb_object_agg(user_id::text,n),'{}'::jsonb) FROM (
      SELECT user_id,count(*) AS n FROM public.${table}
      WHERE user_id IN (${users}) AND wear_date IN (${dates}) GROUP BY user_id
    ) s)`).join(',')});`);
}
function count(snapshot, table, account) {
  return Number(snapshot[table]?.[account.id] ?? 0);
}
function assertDelta(before, after, owner, expected, label) {
  const observed = {};
  for (const account of accounts) {
    observed[account.label] = {};
    for (const table of TABLES) {
      const delta = count(after, table, account) - count(before, table, account);
      observed[account.label][table] = delta;
      assert.equal(delta, account.id === owner?.id ? expected[table] ?? 0 : 0,
        `${label}: ${account.label}/${table} unexpected delta`);
    }
  }
  report.writeDeltas.push({ label, expectedOwner: owner?.label ?? null, expected, observed });
  save();
}
async function check(label, run) {
  try {
    const failuresBefore = report.authorizationFailures.length;
    await run();
    report.checks.push({ label, status: report.authorizationFailures.length > failuresBefore ? 'FAIL' : 'PASS' });
    save();
  } catch (error) {
    report.checks.push({ label, status: 'FAIL', error: safeError(error) });
    save();
    throw error;
  }
}
function assertLocalUrl(url) {
  const parsed = new URL(url);
  assert.equal(parsed.origin, API);
  assert.equal(parsed.hostname, '127.0.0.1');
  assert.equal(parsed.port, '55421');
  assert.equal(parsed.protocol, 'http:');
}
async function login(account) {
  const url = `${API}/auth/v1/token?grant_type=password`;
  assertLocalUrl(url);
  const response = await fetch(url, {
    method: 'POST', redirect: 'error',
    headers: { apikey: status.ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: account.email, password: account.password }),
  });
  const body = await response.json();
  assert.ok(response.ok && body.access_token && body.user?.id === account.id,
    `Legitimate local login failed for ${account.label}: HTTP${response.status}`);
  const verify = await fetch(`${API}/auth/v1/user`, {
    redirect: 'error', headers: { apikey: status.ANON_KEY, Authorization: `Bearer ${body.access_token}` },
  });
  const user = await verify.json();
  assert.ok(verify.ok && user.id === account.id, `Authenticated UUID mismatch for ${account.label}`);
  report.authentication.push({ label: account.label, userId: user.id, loginHttpStatus: response.status, verifiedHttpStatus: verify.status });
  return { account, token: body.access_token };
}
function rpcArgs(fn, params) {
  const candidates = signatures.filter((item) => item.name === fn);
  assert.ok(candidates.length > 0, `Required local RPC missing: ${fn}`);
  const candidate = candidates.find((item) => item.names.slice(0, item.required).every((name) => name in params)) ?? candidates[0];
  const args = Object.fromEntries(Object.entries(params).filter(([name]) => candidate.names.includes(name)));
  for (const name of candidate.names.slice(0, candidate.required)) assert.ok(name in args, `${fn} missing required ${name}`);
  // User identity must never silently disappear during overload adaptation.
  for (const name of ['p_user', 'p_user_id']) if (name in params) assert.ok(name in args, `${fn} dropped target identity`);
  return args;
}
async function rpc(session, fn, params) {
  const url = `${API}/rest/v1/rpc/${fn}`;
  assertLocalUrl(url);
  const args = rpcArgs(fn, params);
  const started = performance.now();
  const response = await fetch(url, {
    method: 'POST', redirect: 'error',
    headers: { apikey: status.ANON_KEY, Authorization: `Bearer ${session?.token ?? status.ANON_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  const item = {
    actor: session?.account.label ?? 'anonymous', targetUserId: args.p_user ?? args.p_user_id ?? null,
    fn, httpStatus: response.status, durationMs: Math.round((performance.now() - started) * 10) / 10,
    inputs: args, error: response.ok ? null : { code: data?.code ?? null, message: safeError(data?.message ?? text) },
    result: response.ok ? { count: Array.isArray(data) ? data.length : null,
      inserted: data?.inserted ?? null, eventId: data?.event_id ?? null,
      mainLogged: data?.main_logged ?? null, layerLogged: data?.layer?.logged ?? null } : null,
  };
  report.requests.push(item);
  save();
  return { ok: response.ok, status: response.status, data, item };
}
function allowed(result, label) {
  assert.ok(result.ok, `${label}: HTTP${result.status}/${result.data?.code ?? 'unknown'} ${safeError(result.data?.message ?? '')}`);
  return result.data;
}
function denied(result, label) {
  assert.ok(!result.ok, `${label}: unexpectedly allowed`);
  assert.ok(['42501', 'P0001'].includes(result.data?.code), `${label}: failed for a reason other than authorization (${result.data?.code})`);
  assert.match(String(result.data?.message ?? ''), /access denied|permission denied|p_user.*auth\.uid/i, `${label}: missing authorization denial`);
}
async function authorizationProbe(session, fn, params, label) {
  const before = historySnapshot();
  const result = await rpc(session, fn, params);
  const after = historySnapshot();
  if (result.ok) {
    const deltas = Object.fromEntries(accounts.map((account) => [account.label,
      Object.fromEntries(TABLES.map((table) => [table, count(after, table, account) - count(before, table, account)]))]));
    report.authorizationFailures.push({ label, actor: session?.account.label ?? 'anonymous',
      targetUserId: params.p_user ?? params.p_user_id, fn, httpStatus: result.status,
      eventId: result.data?.event_id ?? null, inserted: result.data?.inserted ?? null, deltas });
    save();
  } else {
    denied(result, label);
    assertDelta(before, after, null, {}, label);
  }
}
async function diagnoseLocalRequestClaims(session, foreignUserId) {
  const name = 'qa_local_auth_context_v1';
  assert.equal(localSql(`SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname=${quote(name)};`), '0', 'Temporary QA diagnostic name already exists');
  localSql(`CREATE FUNCTION public.${name}(p_user uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER
    SET search_path=public,pg_catalog AS $body$
    SELECT jsonb_build_object('currentUser',current_user,'sessionUser',session_user,'authUid',auth.uid(),
      'authRole',auth.role(),'legacyRole',nullif(current_setting('request.jwt.claim.role',true),''),
      'claimsJsonRole',current_setting('request.jwt.claims',true)::jsonb->>'role',
      'legacyGuardWouldRaise',NOT(nullif(current_setting('request.jwt.claim.role',true),'')='service_role'
        OR session_user='postgres' OR (auth.uid() IS NOT NULL AND p_user=auth.uid())),
      'repairedGuardWouldRaise',NOT coalesce(p_user IS NOT NULL AND (coalesce(auth.role(),'')='service_role'
        OR session_user='postgres' OR (coalesce(auth.role(),'')='authenticated' AND p_user=auth.uid())),false)) $body$;
    REVOKE ALL ON FUNCTION public.${name}(uuid) FROM PUBLIC,anon;
    GRANT EXECUTE ON FUNCTION public.${name}(uuid) TO authenticated;
    NOTIFY pgrst,'reload schema';`);
  signatures.push({ name, names: ['p_user'], required: 1 });
  try {
    let result;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      result = await rpc(session, name, { p_user: foreignUserId });
      if (result.data?.code !== 'PGRST202') break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    report.requestClaimsDiagnostic = allowed(result, 'Temporary local JWT context diagnostic');
    assert.equal(report.requestClaimsDiagnostic.currentUser, 'authenticated');
    assert.equal(report.requestClaimsDiagnostic.sessionUser, 'authenticator');
    assert.equal(report.requestClaimsDiagnostic.authUid, session.account.id);
    assert.equal(report.requestClaimsDiagnostic.authRole, 'authenticated');
    assert.equal(report.requestClaimsDiagnostic.claimsJsonRole, 'authenticated');
    assert.equal(report.requestClaimsDiagnostic.legacyRole, null);
    assert.equal(report.requestClaimsDiagnostic.legacyGuardWouldRaise, null);
    assert.equal(report.requestClaimsDiagnostic.repairedGuardWouldRaise, true);
    const definitions = localJson(`SELECT jsonb_agg(jsonb_build_object('name',p.proname,'definition',pg_get_functiondef(p.oid),'body',p.prosrc))
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
      AND p.proname IN ('submit_daily_layer_wear_memory_v1','submit_layer_recommendation_feedback_v1');`);
    const manifest = JSON.parse(readFileSync(new URL('./bootstrap/schema-manifest.json', import.meta.url), 'utf8'));
    const archive = gunzipSync(readFileSync(new URL('./bootstrap/bootstrap.sql.gz', import.meta.url))).toString('utf8');
    report.sourceParity = definitions.map(({ name: fn, definition, body }) => {
      const start = archive.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
      assert.ok(start >= 0, `Missing source archive definition for ${fn}`);
      const bodyStart = archive.indexOf('AS $function$', start) + 'AS $function$'.length;
      const bodyEnd = archive.indexOf('$function$;', bodyStart);
      const sourceBody = archive.slice(bodyStart, bodyEnd);
      let expectedBody = sourceBody;
      if (expectedRepairSqlPath) {
        const repairSql = readFileSync(expectedRepairSqlPath, 'utf8');
        const repairStart = repairSql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
        assert.ok(repairStart >= 0, `Missing reviewed repair definition for ${fn}`);
        const repairBodyStart = repairSql.indexOf('AS $function$', repairStart) + 'AS $function$'.length;
        expectedBody = repairSql.slice(repairBodyStart, repairSql.indexOf('$function$;', repairBodyStart));
      }
      assert.equal(body, expectedBody, `${fn} function body differs from explicitly expected source`);
      const source = manifest.functions.find((item) => item.name === fn);
      const definitionSha256 = createHash('sha256').update(definition).digest('hex');
      const originalDefinitionSha256 = createHash('sha256').update(definition.replace(body, () => sourceBody)).digest('hex');
      assert.equal(originalDefinitionSha256, source.sha256, `${fn} ABI/default/wrapper differs beyond the explicitly expected body`);
      return { fn, authorizedRepairExpected: Boolean(expectedRepairSqlPath || source.authorizedChange), exactExpectedBodyMatch: true, unchangedWrapperDefaultsAbi: true, currentDefinitionSha256: definitionSha256,
        expectedManifestDefinitionSha256: source.sha256, originalReadOnlySnapshotDefinitionSha256: source.originalSha256 ?? source.sha256,
        actualBodySha256: createHash('sha256').update(body).digest('hex'),
        expectedSnapshotBodySha256: createHash('sha256').update(sourceBody).digest('hex'),
        originalDefinitionSha256, exactOriginalBodyMatch: body === sourceBody };
    });
    report.authorizationDiagnosis = report.sourceParity.every((item) => item.authorizedRepairExpected)
      ? 'Expected reviewed repair body matches exactly; ABI/default/wrapper matches the reviewed bootstrap manifest. JSON claims give a true denial under the repaired guard; legacy guard would be NULL. This test does not change either application function.'
      : 'Imported source exact match; current local PostgREST supplies JSON claims but no singular role setting. The original IF NOT authorization condition is NULL for a foreign authenticated user. This test does not change either application function.';
    save();
  } finally {
    localSql(`DROP FUNCTION public.${name}(uuid); NOTIFY pgrst,'reload schema';`);
    report.temporaryDiagnosticRemoved = true;
    save();
  }
}
function layerRow(result, session, anchorId, eligible) {
  const data = allowed(result, `Owner ${session.account.label} layer read`);
  const row = Array.isArray(data) ? data[0] : data;
  assert.ok(row?.layer_fragrance_id && row.layer_fragrance_id !== anchorId, 'Missing or self companion');
  assert.ok(eligible.includes(row.layer_fragrance_id), 'Companion outside owner eligible fixture collection');
  return row;
}
function acceptParams(userId, anchor, companion, context = 'daily', date = DATE) {
  return { p_user: userId, p_fragrance_id: anchor, p_layer_fragrance_id: companion, p_context: context, p_wear_date: date };
}
function memoryParams(userId, anchor, companion, mode = 'balance', ratio = '2:1', context = 'work', date = DATE) {
  const [anchorSprays, companionSprays] = ratio.split(':').map(Number);
  return {
    p_user: userId, p_wear_date: date, p_anchor_fragrance_id: anchor, p_companion_fragrance_id: companion,
    p_lead_fragrance_id: anchor, p_accent_fragrance_id: companion, p_layer_mode: mode, p_ratio_label: ratio,
    p_anchor_sprays: anchorSprays, p_companion_sprays: companionSprays,
    p_placement: { anchor: 'Synthetic QA chest placement', companion: 'Synthetic QA shirt placement' },
    p_context: context, p_temperature: 42, p_recommendation_identity: `synthetic-api|${date}|${context}|${anchor}|${companion}|${mode}|${ratio}`,
    p_presentation_payload: { synthetic: true, sensory_observation: false, scenario: 'api-regression' },
    p_acceptance_source: 'layered_double_tap_lock', p_idempotency_key: randomUUID(),
  };
}
function feedbackParams(memory, type = 'too_weak') {
  return {
    p_user: memory.p_user, p_feedback_type: type, p_anchor_fragrance_id: memory.p_anchor_fragrance_id,
    p_companion_fragrance_id: memory.p_companion_fragrance_id,
    p_recommendation_identity: memory.p_recommendation_identity, p_layer_mode: memory.p_layer_mode,
    p_lead_role: 'Lead', p_companion_role: 'Accent', p_ratio_label: memory.p_ratio_label,
    p_anchor_sprays: memory.p_anchor_sprays, p_companion_sprays: memory.p_companion_sprays,
    p_context: memory.p_context, p_temperature: memory.p_temperature, p_wear_date: memory.p_wear_date,
    p_presentation_payload: { synthetic: true, sensory_observation: false, scenario: 'api-regression' }, p_idempotency_key: randomUUID(),
  };
}
async function successfulWrite(label, session, fn, params, delta) {
  const before = historySnapshot();
  const data = allowed(await rpc(session, fn, params), label);
  const after = historySnapshot();
  assertDelta(before, after, session.account, delta, label);
  return data;
}

async function finishReadOnlyChecks(a, b) {
  report.historyReads = [];
  await check('Authenticated history reads remain own-user scoped after observations exist', async () => {
    for (const [actor, target] of [[a, b], [b, a]]) {
      for (const table of TABLES) {
        const url = `${API}/rest/v1/${table}?select=id,user_id&user_id=eq.${target.account.id}`;
        assertLocalUrl(url);
        const response = await fetch(url, { redirect: 'error', headers: { apikey: status.ANON_KEY, Authorization: `Bearer ${actor.token}` } });
        const rows = await response.json();
        const isDenied = response.ok ? Array.isArray(rows) && rows.length === 0
          : [401, 403].includes(response.status) && rows?.code === '42501';
        const record = { actor: actor.account.label, target: target.account.label, table,
          httpStatus: response.status, returnedRowCount: Array.isArray(rows) ? rows.length : null,
          errorCode: response.ok ? null : rows?.code ?? null, denied: isDenied };
        report.historyReads.push(record);
        if (!isDenied) report.authorizationFailures.push({ kind: 'history-read', ...record });
        save();
      }
    }
  });
  await check('Every isolated observation is marked synthetic and registered', async () => {
    const evidence = localJson(`SELECT jsonb_build_object(
      'unregistered',(${TABLES.map((table) => `(SELECT count(*) FROM public.${table} t WHERE t.user_id IN (${accounts.map((a) => quote(a.id)).join(',')}) AND t.wear_date IN (${RESERVED_DATES.map(quote).join(',')}) AND NOT EXISTS(SELECT 1 FROM qa.synthetic_observations q WHERE q.table_name=${quote(table)} AND q.record_id=t.id AND q.user_id=t.user_id AND q.synthetic))`).join('+')}),
      'unmarked_memory',(SELECT count(*) FROM public.daily_layer_wear_memory_v1 WHERE user_id IN (${accounts.map((a) => quote(a.id)).join(',')}) AND presentation_payload#>>'{_qa,synthetic}' IS DISTINCT FROM 'true'),
      'unmarked_feedback',(SELECT count(*) FROM public.layer_recommendation_feedback_v1 WHERE user_id IN (${accounts.map((a) => quote(a.id)).join(',')}) AND presentation_payload#>>'{_qa,sensory_observation}' IS DISTINCT FROM 'false'));`);
    assert.deepEqual(evidence, { unregistered: 0, unmarked_memory: 0, unmarked_feedback: 0 });
    report.syntheticMarkers = evidence;
  });
  report.finalCounts = historySnapshot();
  report.preflightPreservedCounts = historySnapshot(['2026-12-01']);
  report.allApiScenarioCounts = historySnapshot(['2026-12-01', ...RESERVED_DATES]);
  report.allApiScenarioCountScope = `Both QA accounts, Dec1 preserved failed preflight plus main ${RESERVED_DATES.join('/')}; excludes browser scenarios. No cleanup.`;
  report.functionalVerdict = 'PASS';
  report.authorizationVerdict = report.authorizationFailures.length ? 'FAIL' : 'PASS';
  report.completedAt = new Date().toISOString();
  report.status = report.authorizationFailures.length ? 'PARTIAL' : 'PASS';
  save();
  const summary = [
    `Isolated authenticated API regression: ${report.status}`, 
    `Local project/API: ${PROJECT} / ${API}`,
    `Checks: ${report.checks.filter((item) => item.status === 'PASS').length}/${report.checks.length} passed; RPC requests: ${report.requests.length}; history GETs: ${report.historyReads.length}`,
    `Functional verdict: ${report.functionalVerdict}; authorization verdict: ${report.authorizationVerdict}`, 
    `Synthetic reserved wear dates: ${RESERVED_DATES.join(', ')}`,
    `Authorization failures: ${report.authorizationFailures.length}; see exact foreign-write deltas and JWT diagnosis in JSON.`,
    'Owner, anonymous, forward/reverse cross-account requests exercised with actual local sessions.',
    'Solo/Layered/Too Weak and distinct-action cases verified by exact four-table deltas; repeated keys/fresh sessions did not duplicate.',
    report.authorizationFailures.length ? 'Foreign write failures are preserved; this test did not change application database functions.' : 'All foreign writes denied; expected reviewed repair was applied separately from this test.',
    ...accounts.map((account) => `API scenario totals ${account.label} (Dec1 preserved preflight + ${RESERVED_DATES.join('/')}): ` + TABLES.map((table) => `${table}=${count(report.allApiScenarioCounts, table, account)}`).join(', ')),
    'No production endpoint, account, history or permission changes. No actual sensory observations.' ,
    'Browser reload and client-ledger behavior are separate runtime/unit checks.',
    `Evidence: ${evidencePath}`, '',
  ].join('\n');
  writeFileSync(`${STATE}/evidence/${evidenceBase}.txt`, summary);
  console.log(summary);
  if (report.authorizationFailures.length) process.exitCode = 1;
}

async function main() {
  if (!process.argv.includes('--run')) {
    console.log('Usage: node qa/local-supabase/api-regression.mjs --run (proven isolated fixtures only)');
    return;
  }
  status = localStatus(); // Verifies loopback configuration and internal-only container topology.
  assert.ok(existsSync(`${STATE}/evidence/isolation.json`), 'Run isolation verification first.');
  assert.equal(localSql('SELECT 1;'), '1', 'Local health gate failed');
  assert.equal(localSql(`SELECT synthetic FROM qa.environment WHERE project=${quote(PROJECT)};`), 't', 'Missing synthetic environment marker');
  accounts = JSON.parse(readFileSync(`${STATE}/accounts.private.json`, 'utf8'));
  assert.equal(accounts.length, 2);
  assert.deepEqual(accounts.map((a) => a.label).sort(), ['A', 'B']);
  for (const account of accounts) {
    assert.match(account.id, /^[0-9a-f-]{36}$/i);
    assert.ok(!['330006e3-331c-4451-a321-d0e6f3ba454c', 'ce606a1c-c01e-4c79-b621-c5ee87e95658'].includes(account.id), 'Personal/historical UUID is not a QA identity');
    assert.equal(localSql(`SELECT synthetic FROM qa.accounts WHERE user_id=${quote(account.id)};`), 't', 'Unregistered QA identity');
  }
  report.accounts = accounts.map(({ label, id, ownedCount }) => ({ label, id, fixtureOwnedCount: ownedCount }));
  signatures = localJson(`SELECT jsonb_agg(jsonb_build_object('name',p.proname,'names',p.proargnames[1:p.pronargs],
    'required',p.pronargs-p.pronargdefaults)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname IN ('get_guest_oracle_home_v6','get_signed_in_card_contract_v7',
      'get_layer_for_card_mode_v2','get_layer_for_card_mode_v1','accept_oracle_selection_v1',
      'submit_daily_layer_wear_memory_v1','submit_layer_recommendation_feedback_v1');`);
  const inventory = localJson(`SELECT jsonb_object_agg(user_id,items) FROM (SELECT user_id,jsonb_agg(representative_fragrance_id ORDER BY representative_fragrance_id) AS items
    FROM private.recommendation_eligible_items_v1 WHERE user_id IN (${accounts.map((a) => quote(a.id)).join(',')}) GROUP BY user_id) x;`);
  for (const account of accounts) assert.ok(inventory[account.id]?.length >= 7, `Insufficient Layered fixture inventory for ${account.label}`);
  const common = inventory[accounts[0].id].filter((id) => inventory[accounts[1].id].includes(id));
  assert.ok(common.length >= 3, 'Need three common eligible fixture identities');
  const anchor = common[0];
  const sessions = {};
  for (const account of accounts) sessions[account.label] = await login(account);
  if (process.argv.includes('--resume-read-only')) {
    const saved = JSON.parse(readFileSync(evidencePath, 'utf8'));
    assert.ok(saved.checks.some((item) => item.label.startsWith('Distinct mode, ratio') && item.status === 'PASS'),
      'Read-only completion requires an existing completed functional run');
    assert.deepEqual(historySnapshot(), saved.failureCounts ?? saved.finalCounts,
      'Reserved-date history changed after the saved run; refusing to merge evidence');
    const authentication = report.authentication;
    Object.assign(report, saved);
    report.authentication.push(...authentication);
    report.readOnlyContinuation = { startedAt: new Date().toISOString(), priorStop: report.error,
      note: 'Fixed harness classification: permission-denied history SELECT is a denial, not evidence of retrieved rows. All remaining reads run without repeating writes.' };
    report.checks = report.checks.filter((item) => !item.label.startsWith('Authenticated history reads'));
    delete report.error;
    delete report.failureCounts;
    await finishReadOnlyChecks(sessions.A, sessions.B);
    return;
  }
  report.initialCounts = historySnapshot();
  for (const account of accounts) for (const table of TABLES) {
    assert.equal(count(report.initialCounts, table, account), 0,
      `Reserved API dates already contain ${account.label}/${table} rows; no cleanup performed. Use a fresh isolated fixture environment.`);
  }
  save();

  const pair = {};
  const layerArgs = (userId) => ({ p_user: userId, p_fragrance_id: anchor, p_context: 'daily', p_temperature: 42,
    p_brand: 'Alexandria Fragrances', p_wear_date: DATE, p_mode: 'balance' });
  const homeArgs = (userId) => ({ p_user_id: userId, p_context: 'daily', p_temperature: 42, p_brand: null, p_wear_date: DATE });
  await check('Anonymous guest demo remains callable', async () => {
    const data = allowed(await rpc(null, 'get_guest_oracle_home_v6', { p_context: 'daily', p_temperature: 42,
      p_brand: 'Alexandria Fragrances', p_wear_date: DATE }), 'Guest demo');
    assert.ok(data && typeof data === 'object' && Object.keys(data).length > 0, 'Guest demo returned no payload');
    report.guestPayloadTopLevelKeys = Object.keys(data);
  });
  for (const account of accounts) {
    await check(`Authenticated owner ${account.label} retains Today, dated and legacy access`, async () => {
      allowed(await rpc(sessions[account.label], 'get_signed_in_card_contract_v7', homeArgs(account.id)), 'Owner home');
      pair[account.label] = layerRow(await rpc(sessions[account.label], 'get_layer_for_card_mode_v2', layerArgs(account.id)), sessions[account.label], anchor, inventory[account.id]);
      layerRow(await rpc(sessions[account.label], 'get_layer_for_card_mode_v1', layerArgs(account.id)), sessions[account.label], anchor, inventory[account.id]);
    });
  }
  report.pairs = accounts.map((account) => ({ label: account.label, anchor, companion: pair[account.label].layer_fragrance_id,
    mode: 'balance', date: DATE, context: 'daily', temperature: 42 }));
  const a = sessions.A;
  const b = sessions.B;
  const aCompanion = pair.A.layer_fragrance_id;
  const bCompanion = pair.B.layer_fragrance_id;
  const positiveA = memoryParams(a.account.id, anchor, aCompanion);
  const negativeA = feedbackParams(positiveA);
  const writeCases = [
    { fn: 'accept_oracle_selection_v1', params: acceptParams(a.account.id, anchor, aCompanion) },
    { fn: 'submit_daily_layer_wear_memory_v1', params: positiveA },
    { fn: 'submit_layer_recommendation_feedback_v1', params: negativeA },
  ];
  await check('Actual JWT claims diagnose imported authorization condition without changing application functions', async () => {
    await diagnoseLocalRequestClaims(a, b.account.id);
  });
  const authorizationBefore = historySnapshot();
  for (const account of accounts) {
    await check(`Anonymous signed-in recommendation and write calls denied for ${account.label}`, async () => {
      for (const [fn, params] of [
        ['get_signed_in_card_contract_v7', homeArgs(account.id)],
        ['get_layer_for_card_mode_v2', layerArgs(account.id)],
        ['get_layer_for_card_mode_v1', layerArgs(account.id)],
        ...writeCases.map((item) => [item.fn, { ...item.params, p_user: account.id }]),
      ]) await authorizationProbe(null, fn, params, `Anonymous ${fn}`);
    });
  }
  for (const [actor, target] of [[a, b], [b, a]]) {
    await check(`${actor.account.label} cannot retrieve or write ${target.account.label} recommendations/observations`, async () => {
      for (const [fn, params] of [
        ['get_signed_in_card_contract_v7', homeArgs(target.account.id)],
        ['get_layer_for_card_mode_v2', layerArgs(target.account.id)],
        ['get_layer_for_card_mode_v1', layerArgs(target.account.id)],
        ...writeCases.map((item) => [item.fn, { ...item.params, p_user: target.account.id,
          ...(item.fn.startsWith('submit_') ? { p_context: 'qa_auth_probe', p_idempotency_key: randomUUID() } : {}) }]),
      ]) await authorizationProbe(actor, fn, params, `${actor.account.label}→${target.account.label} ${fn}`);
    });
  }
  report.authorizationCountsBefore = authorizationBefore;
  report.authorizationCountsAfter = historySnapshot();
  if (report.authorizationFailures.length === 0) assertDelta(authorizationBefore, report.authorizationCountsAfter, null, {}, 'Denied calls cause zero history writes');
  report.functionalCasesBaseline = historySnapshot();

  await check('Solo acceptance inserts one wear only; concurrent repeat and fresh login do not duplicate', async () => {
    const params = acceptParams(a.account.id, anchor, null);
    await successfulWrite('Solo first acceptance', a, 'accept_oracle_selection_v1', params, { wear_events: 1 });
    const before = historySnapshot();
    await Promise.all([rpc(a, 'accept_oracle_selection_v1', params), rpc(a, 'accept_oracle_selection_v1', params)]).then((results) => results.forEach((r) => allowed(r, 'Solo concurrent repeat')));
    const newSession = await login(a.account);
    allowed(await rpc(newSession, 'accept_oracle_selection_v1', params), 'Solo fresh-session repeat');
    assertDelta(before, historySnapshot(), a.account, {}, 'Solo repeated/session-restored confirmation');
  });
  await check('Layered acceptance records one pair and one positive memory; retries preserve IDs and immutable payload', async () => {
    const accept = acceptParams(a.account.id, anchor, aCompanion, 'work');
    await successfulWrite('Layered first acceptance', a, 'accept_oracle_selection_v1', accept, { wear_events: 1, layer_wear_events: 1 });
    const inserted = await successfulWrite('Positive memory first submission', a, 'submit_daily_layer_wear_memory_v1', positiveA, { daily_layer_wear_memory_v1: 1 });
    assert.equal(inserted.inserted, true);
    const before = historySnapshot();
    allowed(await rpc(a, 'accept_oracle_selection_v1', accept), 'Layered accept repeat');
    const repeated = allowed(await rpc(await login(a.account), 'submit_daily_layer_wear_memory_v1', positiveA), 'Positive memory fresh-session same-key retry');
    assert.equal(repeated.inserted, false);
    assert.equal(repeated.event_id, inserted.event_id);
    allowed(await rpc(a, 'submit_daily_layer_wear_memory_v1', { ...positiveA, p_ratio_label: '99:1' }), 'Same key changed-payload retry');
    const recordedRatio = localSql(`SELECT ratio_label FROM public.daily_layer_wear_memory_v1 WHERE id=${quote(inserted.event_id)};`);
    assert.equal(recordedRatio, positiveA.p_ratio_label, 'A repeated key modified the original action payload');
    assertDelta(before, historySnapshot(), a.account, {}, 'Layered repeated/session-restored confirmation');
  });
  await check('Too Weak records one correction without positive/wear side effects; repeated key does not duplicate', async () => {
    const inserted = await successfulWrite('Too Weak first submission', a, 'submit_layer_recommendation_feedback_v1', negativeA, { layer_recommendation_feedback_v1: 1 });
    assert.equal(inserted.inserted, true);
    const before = historySnapshot();
    const results = await Promise.all([rpc(a, 'submit_layer_recommendation_feedback_v1', negativeA), rpc(await login(a.account), 'submit_layer_recommendation_feedback_v1', negativeA)]);
    for (const result of results) {
      const repeated = allowed(result, 'Too Weak repeated key');
      assert.equal(repeated.event_id, inserted.event_id);
      assert.equal(repeated.inserted, false);
    }
    assertDelta(before, historySnapshot(), a.account, {}, 'Too Weak repeated/session-restored correction');
    const filtered = allowed(await rpc(a, 'get_layer_for_card_mode_v2', { ...layerArgs(a.account.id), p_exclude_fragrance_ids: [aCompanion] }), 'Explicit pairing exclusion');
    assert.ok((Array.isArray(filtered) ? filtered : [filtered]).every((row) => !row || row.layer_fragrance_id !== aCompanion), 'Rejected companion was returned despite explicit exclusion');
  });
  await check('Distinct mode, ratio, day, context, pair, correction type and owner remain separate actions', async () => {
    for (const [label, input] of [
      ['new mode', memoryParams(a.account.id, anchor, aCompanion, 'bold')],
      ['new ratio', memoryParams(a.account.id, anchor, aCompanion, 'balance', '1:1')],
    ]) await successfulWrite(label, a, 'submit_daily_layer_wear_memory_v1', input, { daily_layer_wear_memory_v1: 1 });
    await successfulWrite('Different correction type', a, 'submit_layer_recommendation_feedback_v1', feedbackParams(positiveA, 'too_strong'), { layer_recommendation_feedback_v1: 1 });
    for (const [label, companion, context, date] of [
      ['new day', aCompanion, 'work', NEXT_DATE], ['new context', aCompanion, 'date', DATE],
      ['new pair', common.find((id) => ![anchor, aCompanion].includes(id)), 'work', DATE],
    ]) {
      const expectedWear = label === 'new pair' ? 0 : 1;
      await successfulWrite(`${label} acceptance`, a, 'accept_oracle_selection_v1', acceptParams(a.account.id, anchor, companion, context, date),
        { wear_events: expectedWear, layer_wear_events: 1 });
      await successfulWrite(`${label} positive memory`, a, 'submit_daily_layer_wear_memory_v1', memoryParams(a.account.id, anchor, companion, 'balance', '2:1', context, date), { daily_layer_wear_memory_v1: 1 });
    }
    await successfulWrite('Account B own layered acceptance', b, 'accept_oracle_selection_v1', acceptParams(b.account.id, anchor, bCompanion, 'work'), { wear_events: 1, layer_wear_events: 1 });
    const positiveB = memoryParams(b.account.id, anchor, bCompanion);
    await successfulWrite('Account B own positive memory', b, 'submit_daily_layer_wear_memory_v1', positiveB, { daily_layer_wear_memory_v1: 1 });
    await successfulWrite('Account B own correction', b, 'submit_layer_recommendation_feedback_v1', feedbackParams(positiveB), { layer_recommendation_feedback_v1: 1 });
  });
  await finishReadOnlyChecks(a, b);
}

main().catch((error) => {
  report.status = 'FAIL';
  report.error = safeError(error);
  if (accounts) {
    try { report.failureCounts = historySnapshot(); } catch { /* Preserve the original failure. */ }
  }
  report.completedAt = new Date().toISOString();
  save();
  console.error(`Isolated API regression failed: ${report.error}\nSanitized evidence: ${evidencePath}`);
  process.exitCode = 1;
});
