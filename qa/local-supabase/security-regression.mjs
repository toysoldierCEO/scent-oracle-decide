/** Regression of the two repaired observation RPCs; never connects to a hosted API. */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { API, DB, PROJECT, STATE, docker, localSql, localStatus } from './runtime.mjs';

const FUNCTIONS = ['submit_daily_layer_wear_memory_v1', 'submit_layer_recommendation_feedback_v1'];
const TABLES = ['wear_events', 'layer_wear_events', 'daily_layer_wear_memory_v1', 'layer_recommendation_feedback_v1'];
const DATE = process.env.VESPER_QA_SECURITY_DATE ?? '2026-11-15';
assert.match(DATE, /^\d{4}-\d{2}-\d{2}$/);
assert.equal(new Date(`${DATE}T00:00:00Z`).toISOString().slice(0, 10), DATE);
const quote = (value) => value === null ? 'NULL' : `'${String(value).replaceAll("'", "''")}'`;
const scrub = (value) => String(value?.message ?? value).replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted-token]')
  .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]').slice(0, 800);
const evidenceName = process.env.VESPER_QA_SECURITY_EVIDENCE_BASENAME ?? 'security-regression';
assert.match(evidenceName, /^[a-z0-9-]+$/);
const output = `${STATE}/evidence/${evidenceName}`;
const report = { project: PROJECT, api: API, synthetic: true, sensoryObservation: false, wearDate: DATE,
  startedAt: new Date().toISOString(), status: 'RUNNING', accounts: [], authentications: [], requests: [], sqlCases: [], checks: [], deltas: [],
  scope: 'Local-only legitimate JWT requests and rollback-only SQL claim matrices against the actual repaired functions. No function, grant, role, policy, or production changes by this test.',
};
let status;
let accounts;
let anchor;
let companion;
function save() {
  mkdirSync(`${STATE}/evidence`, { recursive: true });
  writeFileSync(`${output}.json`, JSON.stringify(report, null, 2) + '\n');
}
const localJson = (sql) => JSON.parse(localSql(sql));
function snapshotExpression() {
  return `jsonb_build_object(${TABLES.map((table) => `${quote(table)},(SELECT coalesce(jsonb_object_agg(user_id::text,n),'{}'::jsonb) FROM
    (SELECT user_id,count(*) AS n FROM public.${table} WHERE wear_date=${quote(DATE)}
    AND user_id IN (${accounts.map((a) => quote(a.id)).join(',')}) GROUP BY user_id) s)`).join(',')})`;
}
function snapshot() { return localJson(`SELECT ${snapshotExpression()};`); }
function delta(before, after) {
  return Object.fromEntries(accounts.map((a) => [a.label, Object.fromEntries(TABLES.map((t) => [t, Number(after[t]?.[a.id] ?? 0) - Number(before[t]?.[a.id] ?? 0)]))]));
}
function expectDelta(before, after, label, account = null, table = null, n = 0) {
  const observed = delta(before, after);
  report.deltas.push({ label, observed });
  save();
  for (const a of accounts) for (const t of TABLES) assert.equal(observed[a.label][t], a.id === account?.id && t === table ? n : 0, `${label}: ${a.label}/${t}`);
}
async function check(label, action) {
  try { await action(); report.checks.push({ label, status: 'PASS' }); save(); }
  catch (error) { report.checks.push({ label, status: 'FAIL', error: scrub(error) }); save(); throw error; }
}
function endpoint(path) {
  const url = new URL(path, `${API}/`);
  assert.equal(url.origin, 'http://127.0.0.1:55421');
  return url.href;
}
async function login(account) {
  const response = await fetch(endpoint('auth/v1/token?grant_type=password'), { method: 'POST', redirect: 'error',
    headers: { apikey: status.ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: account.email, password: account.password }) });
  const data = await response.json();
  assert.ok(response.ok && data.access_token && data.user?.id === account.id, `Legitimate ${account.label} login failed: HTTP${response.status}`);
  const verify = await fetch(endpoint('auth/v1/user'), { redirect: 'error', headers: { apikey: status.ANON_KEY, Authorization: `Bearer ${data.access_token}` } });
  const user = await verify.json();
  assert.ok(verify.ok && user.id === account.id, `Verified ${account.label} UUID mismatch`);
  report.authentications.push({ account: account.label, userId: account.id, loginHttp: response.status, verifiedHttp: verify.status });
  return { label: account.label, account, token: data.access_token };
}
function params(fn, userId, changes = {}) {
  const common = { p_user: userId, p_wear_date: DATE, p_anchor_fragrance_id: anchor, p_companion_fragrance_id: companion,
    p_recommendation_identity: `synthetic-security|${DATE}|${anchor}|${companion}`, p_layer_mode: 'balance', p_ratio_label: '2:1',
    p_anchor_sprays: 2, p_companion_sprays: 1, p_context: 'qa_security', p_temperature: 42,
    p_presentation_payload: { synthetic: true, sensory_observation: false, scenario: 'security-regression' }, p_idempotency_key: randomUUID() };
  return { ...common, ...(fn === FUNCTIONS[0]
    ? { p_lead_fragrance_id: anchor, p_accent_fragrance_id: companion, p_placement: { anchor: 'Synthetic chest', companion: 'Synthetic shirt' }, p_acceptance_source: 'layered_double_tap_lock' }
    : { p_feedback_type: 'too_weak', p_lead_role: 'Lead', p_companion_role: 'Accent' }), ...changes };
}
async function rpc(actor, fn, input, { noAuthorization = false, noApiKey = false } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (!noApiKey) headers.apikey = status.ANON_KEY;
  if (!noAuthorization) headers.Authorization = `Bearer ${actor?.token ?? status.ANON_KEY}`;
  const response = await fetch(endpoint(`rest/v1/rpc/${fn}`), { method: 'POST', redirect: 'error', headers, body: JSON.stringify(input) });
  let body;
  try { body = await response.json(); } catch { body = null; }
  const record = { actor: actor?.label ?? 'anonymous', fn, targetUserId: input.p_user ?? null, httpStatus: response.status,
    errorCode: response.ok ? null : body?.code ?? null, errorMessage: response.ok ? null : scrub(body?.message ?? ''),
    inserted: response.ok ? body?.inserted ?? null : null, eventId: response.ok ? body?.event_id ?? null : null,
    idempotencyKey: input.p_idempotency_key ?? null, noAuthorization, noApiKey };
  report.requests.push(record); save();
  return { ok: response.ok, status: response.status, body, record };
}
function expectDenied(result, label) {
  assert.equal(result.ok, false, `${label}: unexpectedly allowed`);
  assert.equal(result.body?.code, '42501', `${label}: expected authorization denial, got ${result.body?.code}`);
  assert.match(String(result.body?.message ?? ''), /access denied|permission denied/i, `${label}: unexpected error message`);
}
function expectAllowed(result, label) {
  assert.ok(result.ok, `${label}: HTTP${result.status}/${result.body?.code} ${scrub(result.body?.message ?? '')}`);
  assert.ok(result.body?.event_id, `${label}: missing event ID`);
  return result.body;
}
function namedArguments(input) {
  return Object.entries(input).map(([name, value]) => {
    assert.match(name, /^p_[a-z_]+$/);
    const encoded = value !== null && typeof value === 'object' ? `${quote(JSON.stringify(value))}::jsonb`
      : typeof value === 'number' ? String(value) : quote(value);
    return `${name} => ${encoded}`;
  }).join(',');
}
function sqlClaimCase(fn, { label, sessionUser = 'authenticator', role = 'authenticated', claims,
  legacyRole, legacySub, target = accounts[0].id, expectedState = '42501', changes = {} }) {
  assert.ok(['authenticator', 'postgres'].includes(sessionUser));
  assert.ok(['authenticated', 'anon', 'service_role', 'postgres'].includes(role));
  const input = params(fn, target, changes);
  const before = snapshot();
  // The initial local supabase_admin connection is only the harness. SET SESSION AUTHORIZATION
  // makes the actual function call's session_user authenticator (or the explicit admin test).
  // Every call is inside a transaction that is always rolled back, including successful writes.
  const sql = `BEGIN;
SET SESSION AUTHORIZATION ${sessionUser};
SET LOCAL ROLE ${role};
${claims === undefined ? '' : `SET LOCAL request.jwt.claims=${quote(JSON.stringify(claims))};`}
${legacyRole === undefined ? '' : `SET LOCAL request.jwt.claim.role=${quote(legacyRole)};`}
${legacySub === undefined ? '' : `SET LOCAL request.jwt.claim.sub=${quote(legacySub)};`}
SELECT jsonb_build_object('kind','context','currentUser',current_user,'sessionUser',session_user,
  'authUid',auth.uid(),'authRole',auth.role());
SAVEPOINT observation_call;
\\set ON_ERROR_STOP off
SELECT public.${fn}(${namedArguments(input)});
\\set observation_state :SQLSTATE
\\set observation_error :ERROR
\\if :observation_error
ROLLBACK TO SAVEPOINT observation_call;
\\endif
\\set ON_ERROR_STOP on
RESET ROLE;
RESET SESSION AUTHORIZATION;
SELECT jsonb_build_object('kind','result','sqlState',:'observation_state','counts',${snapshotExpression()});
ROLLBACK;
`;
  const text = docker(['exec', '-i', DB, 'sh', '-c', 'export PGPASSWORD="$POSTGRES_PASSWORD"; exec psql -X -q -v ON_ERROR_STOP=1 -U supabase_admin -d postgres -At'], { input: sql, stdio: ['pipe', 'pipe', 'pipe'] });
  const rows = text.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
  const context = rows.find((row) => row.kind === 'context');
  const result = rows.find((row) => row.kind === 'result');
  const receipt = rows.find((row) => row.event_id);
  assert.ok(context && result, `${label}: missing SQL matrix evidence`);
  const observed = delta(before, result.counts);
  report.sqlCases.push({ label, fn, targetUserId: target, role, sessionUser, claims: claims ?? null,
    legacyRole: legacyRole ?? null, legacySub: legacySub ?? null, context, sqlState: result.sqlState,
    expectedState, inserted: receipt?.inserted ?? null, eventId: receipt?.event_id ?? null,
    transactionalDelta: observed, persistedDelta: delta(before, snapshot()), rolledBack: true });
  save();
  assert.equal(context.sessionUser, sessionUser, `${label}: test bypassed intended session identity`);
  assert.equal(context.currentUser, role, `${label}: test bypassed intended current role`);
  assert.equal(result.sqlState, expectedState, `${label}: unexpected SQLSTATE`);
  if (expectedState === '00000') {
    assert.equal(receipt?.inserted, true, `${label}: authorized call did not insert`);
    const owner = accounts.find((a) => a.id === target);
    expectDelta(before, result.counts, `${label} rollback-only authorized insert`, owner,
      fn === FUNCTIONS[0] ? TABLES[2] : TABLES[3], 1);
  } else assert.deepEqual(result.counts, before, `${label}: rejected call changed observation counts`);
  assert.deepEqual(snapshot(), before, `${label}: rollback-only case persisted observations`);
}

async function main() {
  if (!process.argv.includes('--run')) { console.log('Usage: node qa/local-supabase/security-regression.mjs --run (isolated repaired local stack only)'); return; }
  status = localStatus();
  assert.ok(existsSync(`${STATE}/evidence/isolation.json`), 'Missing isolation proof');
  assert.equal(localSql('SELECT 1;'), '1');
  assert.equal(localSql(`SELECT synthetic FROM qa.environment WHERE project=${quote(PROJECT)};`), 't');
  accounts = JSON.parse(readFileSync(`${STATE}/accounts.private.json`, 'utf8'));
  assert.deepEqual(accounts.map((a) => a.label).sort(), ['A', 'B']);
  for (const a of accounts) assert.equal(localSql(`SELECT synthetic FROM qa.accounts WHERE user_id=${quote(a.id)};`), 't');
  report.accounts = accounts.map(({ id, label }) => ({ id, label }));
  const inventory = localJson(`SELECT jsonb_object_agg(user_id,items) FROM (SELECT user_id,jsonb_agg(representative_fragrance_id ORDER BY representative_fragrance_id) items
    FROM private.recommendation_eligible_items_v1 WHERE user_id IN (${accounts.map((a) => quote(a.id)).join(',')}) GROUP BY user_id) x;`);
  const common = inventory[accounts[0].id].filter((id) => inventory[accounts[1].id].includes(id));
  assert.ok(common.length >= 2, 'Need a valid common fixture pair');
  [anchor, companion] = common;
  const definitions = localJson(`SELECT jsonb_agg(jsonb_build_object('name',p.proname,'definition',pg_get_functiondef(p.oid)))
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN (${FUNCTIONS.map(quote).join(',')});`);
  report.functionDefinitions = definitions.map(({ name, definition }) => {
    assert.match(definition, /coalesce\(auth\.role\(\),\s*''\)/i, `${name}: missing repaired role reader`);
    assert.match(definition, /p_user is not null/i, `${name}: missing nonnull target guard`);
    assert.match(definition, /v_request_role\s*=\s*'authenticated'\s+and\s+p_user\s*=\s*v_auth_user/i, `${name}: missing explicit owner role guard`);
    return { name, sha256: createHash('sha256').update(definition).digest('hex') };
  });
  report.initialCounts = snapshot();
  for (const table of TABLES) assert.deepEqual(report.initialCounts[table], {}, `Security date already has ${table} rows; no cleanup performed`);
  save();
  const sessions = {};
  for (const account of accounts) sessions[account.label] = await login(account);
  const a = sessions.A;
  const b = sessions.B;
  const service = { label: 'service_role', token: status.SERVICE_ROLE_KEY };
  await check('Actual signed-in A/B foreign writes deny in both directions with zero four-table changes', async () => {
    for (const [actor, target] of [[a, b], [b, a]]) for (const fn of FUNCTIONS) {
      const before = snapshot();
      expectDenied(await rpc(actor, fn, params(fn, target.account.id)), `${actor.label}→${target.label}/${fn}`);
      expectDelta(before, snapshot(), `${actor.label}→${target.label}/${fn}`);
    }
  });
  await check('Anonymous and missing Authorization cannot call either protected function', async () => {
    for (const fn of FUNCTIONS) for (const target of accounts) for (const noAuthorization of [false, true]) {
      const before = snapshot();
      expectDenied(await rpc(null, fn, params(fn, target.id), { noAuthorization }), `Anonymous/${fn}/${target.label}`);
      expectDelta(before, snapshot(), `Anonymous/${fn}/${target.label}/${noAuthorization}`);
    }
  });
  await check('Null target identity denies valid owner and service tokens before all writes', async () => {
    for (const actor of [a, b, service]) for (const fn of FUNCTIONS) {
      const before = snapshot();
      expectDenied(await rpc(actor, fn, params(fn, null)), `${actor.label}/null-target/${fn}`);
      expectDelta(before, snapshot(), `${actor.label}/null-target/${fn}`);
    }
  });
  await check('Missing/null/foreign/anonymous claims deny without postgres bypass; legitimate claim paths remain available', async () => {
    for (const fn of FUNCTIONS) {
      for (const item of [
        { label: 'claims absent' }, { label: 'empty claims object', claims: {} }, { label: 'JSON null claims', claims: null },
        { label: 'null owner UID', claims: { role: 'authenticated', sub: null } },
        { label: 'owner UID but missing role', claims: { sub: a.account.id } },
        { label: 'owner UID but null role', claims: { role: null, sub: a.account.id } },
        { label: 'anonymous role with owner UID', role: 'authenticated', claims: { role: 'anon', sub: a.account.id } },
        { label: 'foreign UID', claims: { role: 'authenticated', sub: b.account.id } },
        { label: 'authenticated claims with null target', claims: { role: 'authenticated', sub: a.account.id }, target: null },
        { label: 'service claims with null target', role: 'service_role', claims: { role: 'service_role' }, target: null },
        { label: 'postgres admin with null target', sessionUser: 'postgres', role: 'postgres', target: null },
        { label: 'JSON owner claims', claims: { role: 'authenticated', sub: a.account.id }, expectedState: '00000' },
        { label: 'legacy owner claims', legacyRole: 'authenticated', legacySub: a.account.id, expectedState: '00000' },
        { label: 'service claims without UID', role: 'service_role', claims: { role: 'service_role' }, expectedState: '00000' },
        { label: 'postgres admin without JWT', sessionUser: 'postgres', role: 'postgres', expectedState: '00000' },
      ]) sqlClaimCase(fn, { ...item, label: `${fn}/${item.label}` });
    }
  });
  await check('Owner and service API writes preserve idempotency and immutable payloads', async () => {
    for (const actor of [a, b, service]) for (const fn of FUNCTIONS) {
      const owner = actor.account ?? a.account;
      const input = params(fn, owner.id, { p_context: actor.label === 'service_role' ? 'qa_security_service' : 'qa_security_owner' });
      const table = fn === FUNCTIONS[0] ? TABLES[2] : TABLES[3];
      let before = snapshot();
      const first = expectAllowed(await rpc(actor, fn, input), `${actor.label}/${fn}`);
      assert.equal(first.inserted, true);
      expectDelta(before, snapshot(), `${actor.label}/${fn} first`, owner, table, 1);
      before = snapshot();
      const fresh = actor.account ? await login(actor.account) : actor;
      const repeated = await Promise.all([rpc(actor, fn, input), rpc(fresh, fn, input)]);
      for (const result of repeated) {
        const receipt = expectAllowed(result, `${actor.label}/${fn} retry`);
        assert.equal(receipt.inserted, false); assert.equal(receipt.event_id, first.event_id);
      }
      const changed = expectAllowed(await rpc(actor, fn, { ...input, p_ratio_label: '9:1' }), 'Same-key changed-payload replay');
      assert.equal(changed.event_id, first.event_id); assert.equal(changed.inserted, false);
      assert.equal(localSql(`SELECT ratio_label FROM public.${table} WHERE id=${quote(first.event_id)};`), '2:1');
      expectDelta(before, snapshot(), `${actor.label}/${fn} repeated key`);
      before = snapshot();
      const distinct = expectAllowed(await rpc(actor, fn, { ...input, p_idempotency_key: randomUUID(), p_ratio_label: '1:1' }), 'Distinct action key');
      assert.equal(distinct.inserted, true); assert.notEqual(distinct.event_id, first.event_id);
      expectDelta(before, snapshot(), `${actor.label}/${fn} distinct action`, owner, table, 1);
    }
  });
  await check('Existing payload validation still rejects invalid date, pair, mode, and correction', async () => {
    for (const fn of FUNCTIONS) for (const [label, changes, expectedCode] of [
      ['self pair', { p_companion_fragrance_id: anchor }, '22023'],
      ['unknown mode', { p_layer_mode: 'not_a_mode' }, '22023'],
      ['invalid calendar date', { p_wear_date: '2026-02-30' }, '22008'],
      ...(fn === FUNCTIONS[0] ? [['invalid required date format', { p_wear_date: 'not-a-date' }, '22023']] : []),
      ...(fn === FUNCTIONS[1] ? [['unknown feedback type', { p_feedback_type: 'not_a_correction' }, '22023']] : []),
    ]) {
      const before = snapshot();
      const result = await rpc(a, fn, params(fn, a.account.id, changes));
      assert.equal(result.ok, false, `${label} unexpectedly accepted`); assert.equal(result.body?.code, expectedCode, `${label} validation code changed`);
      expectDelta(before, snapshot(), `${fn}/${label}`);
    }
  });
  await check('Every security observation remains synthetic and registered', async () => {
    const invalid = localJson(`SELECT jsonb_build_object('unregistered',(${TABLES.map((t) => `(SELECT count(*) FROM public.${t} x WHERE wear_date=${quote(DATE)} AND NOT EXISTS
      (SELECT 1 FROM qa.synthetic_observations q WHERE q.table_name=${quote(t)} AND q.record_id=x.id AND q.user_id=x.user_id AND q.synthetic))`).join('+')}),
      'unmarked',(SELECT count(*) FROM public.daily_layer_wear_memory_v1 WHERE wear_date=${quote(DATE)} AND presentation_payload#>>'{_qa,synthetic}' IS DISTINCT FROM 'true')+
      (SELECT count(*) FROM public.layer_recommendation_feedback_v1 WHERE wear_date=${quote(DATE)} AND presentation_payload#>>'{_qa,synthetic}' IS DISTINCT FROM 'true'));`);
    assert.deepEqual(invalid, { unregistered: 0, unmarked: 0 }); report.syntheticMarkers = invalid;
  });
  report.finalCounts = snapshot(); report.status = 'PASS'; report.completedAt = new Date().toISOString(); save();
  const summary = [`Observation RPC security regression: ${report.status}`, `Local project/API: ${PROJECT} / ${API}`, `Synthetic date: ${DATE}`,
    `Checks: ${report.checks.length}; HTTP calls: ${report.requests.length}; rollback-only SQL claim cases: ${report.sqlCases.length}`,
    'Foreign account, anonymous, missing/null claims, and null targets rejected; owner, service, legacy, and postgres admin paths preserved.',
    'Exact four-table deltas, idempotent concurrent/fresh-session retries, immutable payloads, distinct action keys, and existing validation verified.',
    'No production requests or changes; no permissions, roles, functions, schema, or synthetic-history cleanup performed by this script.', `Evidence: ${output}.json`, ''].join('\n');
  writeFileSync(`${output}.txt`, summary); console.log(summary);
}
main().catch((error) => {
  report.status = 'FAIL'; report.error = scrub(error); report.completedAt = new Date().toISOString();
  if (accounts) try { report.failureCounts = snapshot(); } catch { /* Preserve original error. */ }
  save(); console.error(`Local security regression failed: ${report.error}\nEvidence: ${output}.json`); process.exitCode = 1;
});
