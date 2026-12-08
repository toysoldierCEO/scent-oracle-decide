import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { API, DB, PROJECT, STATE, docker, localSql, localStatus } from './runtime.mjs';

const CANONICAL = 'user_collection_canonical_product_v1';
const VIEWS = [
  CANONICAL, 'user_collection_canonicalized_v1', 'user_collection_runtime_canonical_v1',
  'user_collection_truth_rollup_v1', 'user_culinary_pool_v1', 'user_top_family_balance_v1',
  'v_recs_brand_counts', 'user_scent_decision_feed_v1', 'user_wear_trial_feed_v1',
  'user_fragrance_wear_trial_summary_v1', 'user_pair_wear_trial_summary_v1',
  'user_scent_signal_summary_v1', 'user_scent_pair_signal_summary_v1',
];
const NESTED_VIEWS = [
  'user_semantic_bias_v1', 'user_semantic_weights_v1', 'user_culinary_identity_v1',
  'user_culinary_named_recipes_v1', 'user_culinary_pool_category_bridge_v1',
  'user_culinary_recipe_feed_v1', 'user_culinary_resolver_bridge_v1',
  'user_culinary_resolver_bridge_v2', 'user_culinary_target_matches_v1',
];
const DECISION = 'log_user_scent_decision_v1';
const TRIAL = 'log_user_wear_trial_v1';
const WRAPPERS = ['log_scent_lock_v1', 'log_scent_save_v1', 'log_scent_skip_v1', 'log_scent_mood_event_v1'];
const LOGGERS = [DECISION, TRIAL, ...WRAPPERS];
const TABLES = ['wear_events', 'layer_wear_events', 'daily_layer_wear_memory_v1',
  'layer_recommendation_feedback_v1', 'user_scent_decision_events', 'user_wear_trials'];
const report = { project: PROJECT, synthetic: true, viewChecks: [], rpcChecks: [], claimChecks: [] };
const q = value => value == null ? 'NULL' : "'" + String(value).replaceAll("'", "''") + "'";
const json = sql => JSON.parse(localSql(sql));
const counts = (sql = localSql) => JSON.parse(sql('SELECT jsonb_build_array(' +
  TABLES.map(name => '(SELECT count(*) FROM public.' + name + ')').join(',') + ');'));

function assertRepairedCatalog() {
  const actual = json("SELECT jsonb_agg(md5(pg_get_functiondef(oid)) ORDER BY proname) FROM pg_proc " +
    "WHERE pronamespace='public'::regnamespace AND proname IN (" + [DECISION, TRIAL].map(q).join(',') + ');');
  assert.deepEqual(actual, ['8c52b290aff5de8acf44bac9bfa5f8bb', 'e0667221fc608df0bc311b18fad2b236'],
    'The reviewed logging repair must be installed before any exercise.');
  const grants = json("SELECT jsonb_object_agg(relname,jsonb_build_array(" +
    "has_any_column_privilege('anon',oid,'SELECT'),has_any_column_privilege('authenticated',oid,'SELECT')," +
    "has_table_privilege('service_role',oid,'SELECT'))) FROM pg_class WHERE " +
    "relnamespace='public'::regnamespace AND relname IN (" + VIEWS.map(q).join(',') + ');');
  assert.deepEqual(grants, Object.fromEntries(VIEWS.map(view => [view, [false, view === CANONICAL, true]])));
  const previous = json("SELECT jsonb_agg(md5(pg_get_functiondef(oid)) ORDER BY proname) FROM pg_proc " +
    "WHERE pronamespace='public'::regnamespace AND proname IN " +
    "('submit_daily_layer_wear_memory_v1','submit_layer_recommendation_feedback_v1');");
  assert.deepEqual(previous, ['ac8078639bc910187ec50a8883dbb77c', '3f8e0249dc360483e7a2dce65f930953']);
}

async function main() {
  assert.deepEqual(process.argv.slice(2), ['--run'], 'Pass --run for the isolated synthetic stack.');
  const status = localStatus();
  assert.equal(localSql("SELECT synthetic FROM qa.environment WHERE project = 'vesper-isolated-qa';"), 't');
  assertRepairedCatalog();
  const accounts = JSON.parse(readFileSync(STATE + '/accounts.private.json', 'utf8'));
  assert.deepEqual(accounts.map(a => a.label).sort(), ['A', 'B']);
  for (const account of accounts) {
    assert.equal(localSql('SELECT synthetic FROM qa.accounts WHERE user_id=' + q(account.id) + ';'), 't');
    const inventory = json('SELECT coalesce(jsonb_agg(fragrance_id ORDER BY fragrance_id),\'[]\'::jsonb) ' +
      'FROM public.' + CANONICAL + ' WHERE user_id=' + q(account.id) + ';');
    assert.ok(inventory.length > 0);
    account.inventory = inventory;
  }
  const fixtureSets = accounts.map(a => JSON.stringify(a.inventory));
  assert.notEqual(fixtureSets[0], fixtureSets[1], 'Identical inventories do not prove owner isolation.');

  async function request(path, { token, input } = {}) {
    const url = new URL(path, API + '/');
    assert.equal(url.origin, 'http://127.0.0.1:55421');
    const headers = { apikey: status.ANON_KEY };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (input) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, {
      method: input ? 'POST' : 'GET',
      headers,
      body: input ? JSON.stringify(input) : undefined,
      redirect: 'error',
    });
    return { ok: response.ok, status: response.status, body: await response.json() };
  }

  const sessions = [];
  for (const account of accounts) {
    const login = await request('auth/v1/token?grant_type=password', {
      input: { email: account.email, password: account.password },
    });
    assert.ok(login.ok && login.body.access_token && login.body.user?.id === account.id,
      'Local authentication failed for fixture ' + account.label);
    const token = login.body.access_token;
    const verified = await request('auth/v1/user', { token });
    assert.ok(verified.ok && verified.body.id === account.id);
    sessions.push({ ...account, token });
  }

  const countBeforeReads = counts();
  for (const view of VIEWS) {
    const denied = await request('rest/v1/' + view + '?select=user_id&limit=0', { token: status.ANON_KEY });
    assert.equal(denied.body?.code, '42501', 'Expected anonymous SELECT denial for ' + view);
    assert.equal(denied.ok, false);
    report.viewChecks.push({ view, role: 'anon', http: denied.status, code: denied.body.code });
    for (const actor of sessions) {
      const path = 'rest/v1/' + view + '?select=user_id' +
        (view === CANONICAL ? ',fragrance_id&order=fragrance_id' : '&limit=0');
      const result = await request(path, { token: actor.token });
      if (view === CANONICAL) {
        assert.ok(result.ok, 'Canonical owner read failed.');
        assert.equal(result.body.length, actor.inventory.length);
        assert.ok(result.body.every(row => row.user_id === actor.id), 'Owner scope violation.');
        assert.deepEqual(result.body.map(row => row.fragrance_id), actor.inventory);
      } else {
        assert.equal(result.body?.code, '42501', 'Expected authenticated SELECT denial for ' + view);
        assert.equal(result.ok, false);
      }
      report.viewChecks.push({ view, role: actor.label, http: result.status, ownerRows: result.ok ? result.body.length : 0 });
    }
  }

  for (const view of NESTED_VIEWS) {
    const path = 'rest/v1/' + view + '?select=user_id';
    const anonymous = await request(path, { token: status.ANON_KEY });
    assert.ok(anonymous.ok && anonymous.body.length === 0, 'Nested view exposed anonymous rows: ' + view);
    report.viewChecks.push({ view, role: 'anon', http: anonymous.status, ownerRows: 0 });
    for (const actor of sessions) {
      const result = await request(path, { token: actor.token });
      assert.ok(result.ok && result.body.every(row => row.user_id === actor.id), 'Nested view owner scope: ' + view);
      report.viewChecks.push({ view, role: actor.label, http: result.status, ownerRows: result.body.length });
    }
  }
  const adminRead = await request('rest/v1/' + CANONICAL + '?select=user_id', { token: status.SERVICE_ROLE_KEY });
  assert.ok(adminRead.ok && sessions.every(a => adminRead.body.some(row => row.user_id === a.id)));
  report.viewChecks.push({ view: CANONICAL, role: 'service_role', http: adminRead.status });
  assert.deepEqual(counts(), countBeforeReads);
  report.before = countBeforeReads;

  const marker = 'qa-phase1-' + randomUUID();
  const metadata = { synthetic: true, sensory_observation: false, scenario: marker };
  const key = suffix => marker + '-' + suffix;
  const inputs = (actor, fn, suffix, extra = {}) => ({
    p_user: actor.id, p_primary_fragrance_id: actor.inventory[0], p_context: 'daily',
    p_idempotency_key: key(suffix), p_metadata: metadata,
    ...(fn === DECISION ? { p_action_type: 'save' } : {}),
    ...extra,
  });
  async function log(actor, fn, input) {
    const result = await request('rest/v1/rpc/' + fn, { token: actor.token, input });
    assert.ok(result.ok && typeof result.body === 'string' && /^[a-f0-9-]{36}$/.test(result.body),
      'Authorized logging failed: ' + fn + ' HTTP ' + result.status + ' ' + (result.body?.code ?? ''));
    report.rpcChecks.push({ fn, actor: actor.label, status: result.status });
    return result.body;
  }

  for (const fn of LOGGERS) {
    for (const token of [undefined, status.ANON_KEY]) {
      const input = inputs({ ...sessions[0], id: null }, fn, 'anonymous-denial');
      const result = await request('rest/v1/rpc/' + fn, { token, input });
      assert.equal(result.ok, false, 'Anonymous logging unexpectedly succeeded.');
      assert.equal(result.body?.code, '42501', 'Unexpected anonymous logging result for ' + fn);
      report.rpcChecks.push({ fn, actor: token ? 'anon' : 'missing-authorization', status: result.status });
    }
  }
  assert.deepEqual(counts(), countBeforeReads);

  async function duplicateReceipts(fn, byAccount) {
    const perAccount = await Promise.all(sessions.map((actor, index) => {
      const input = byAccount(actor, index);
      return Promise.all([log(actor, fn, input), log(actor, fn, input), log(actor, fn, input)]);
    }));
    assert.ok(perAccount.every(ids => new Set(ids).size === 1), 'In-account concurrent retry returned distinct receipts.');
    assert.notEqual(perAccount[0][0], perAccount[1][0], 'Accounts shared a receipt.');
    return perAccount.map(ids => ids[0]);
  }
  const decisions = await duplicateReceipts(DECISION, actor => inputs(actor, DECISION, 'shared-decision'));
  const trials = await duplicateReceipts(TRIAL, (actor, i) =>
    inputs(actor, TRIAL, 'shared-trial', { p_decision_event_id: decisions[i] }));

  for (const fn of WRAPPERS) {
    const sameAccount = inputs(sessions[0], fn, fn);
    assert.equal(await log(sessions[0], fn, sameAccount), await log(sessions[0], fn, sameAccount));
  }

  const receiptOwnership = json('SELECT jsonb_build_array(' +
    "(SELECT jsonb_agg(jsonb_build_array(user_id,id) ORDER BY user_id) FROM public.user_scent_decision_events WHERE idempotency_key=" +
    q(key('shared-decision')) + '),' +
    "(SELECT jsonb_agg(jsonb_build_array(user_id,id,decision_event_id) ORDER BY user_id) FROM public.user_wear_trials WHERE idempotency_key=" +
    q(key('shared-trial')) + '));');
  assert.deepEqual(receiptOwnership[0], sessions.map((a, i) => [a.id, decisions[i]]).sort());
  assert.deepEqual(receiptOwnership[1], sessions.map((a, i) => [a.id, trials[i], decisions[i]]).sort());

  const expectedPositive = [...countBeforeReads];
  expectedPositive[4] += 2 + WRAPPERS.length;
  expectedPositive[5] += 2;
  assert.deepEqual(counts(), expectedPositive);

  // Run denied cases only after the repaired fingerprints and privileges are verified.
  // All cases use the local fixture database and the harness rolls back each SQL transaction.
  const localAdmin = sql => docker(['exec', '-i', DB, 'sh', '-c',
    'export PGPASSWORD="$POSTGRES_PASSWORD"; exec psql -X -q -v ON_ERROR_STOP=1 -U supabase_admin -d postgres -At'],
  { input: sql, stdio: ['pipe', 'pipe', 'pipe'] });
  function claimCase(label, fn, role, sub, target, expected, extra = {}, admin = false) {
    const args = Object.entries(inputs(target, fn, 'matrix-' + randomUUID(), extra)).map(([name, value]) =>
      name + ' => ' + (typeof value === 'object' && value !== null ? q(JSON.stringify(value)) + '::jsonb' : q(value))).join(', ');
    const claims = role === null ? '' : "SET LOCAL request.jwt.claims = " + q(JSON.stringify({ role, sub })) + ';\n';
    const sql = 'BEGIN;\nSET SESSION AUTHORIZATION ' + (admin ? 'postgres' : 'authenticator') + ';\n' +
      'SET LOCAL ROLE ' + (admin ? 'postgres' : role === 'service_role' ? 'service_role' : 'authenticated') + ';\n' + claims +
      'SAVEPOINT guarded_call;\n\\set ON_ERROR_STOP off\nSELECT public.' + fn + '(' + args + ');\n' +
      '\\set case_state :SQLSTATE\n\\set case_error :ERROR\n\\if :case_error\nROLLBACK TO SAVEPOINT guarded_call;\n\\endif\n' +
      "\\set ON_ERROR_STOP on\nRESET ROLE;\nRESET SESSION AUTHORIZATION;\nSELECT :'case_state';\nROLLBACK;\n";
    const result = localAdmin(sql).split('\n').at(-1);
    assert.equal(result, expected, label);
    report.claimChecks.push({ label, fn, sqlstate: result, rolledBack: true });
  }

  for (const fn of LOGGERS) {
    for (const [i, actor] of sessions.entries()) {
      claimCase('foreign account', fn, 'authenticated', actor.id, sessions[1 - i], '42501');
      claimCase('null target', fn, 'authenticated', actor.id, { ...actor, id: null }, '42501');
      claimCase('guest surface', fn, 'authenticated', actor.id, actor, '42501', { p_surface_type: 'fallback_preview' });
    }
    claimCase('missing claims', fn, null, null, sessions[0], '42501');
    claimCase('missing subject', fn, 'authenticated', null, sessions[0], '42501');
    claimCase('service', fn, 'service_role', null, sessions[0], '00000');
    claimCase('admin', fn, null, null, sessions[0], '00000', {}, true);
  }
  for (const [i, actor] of sessions.entries()) {
    claimCase('foreign decision', TRIAL, 'authenticated', actor.id, actor, '42501',
      { p_decision_event_id: decisions[1 - i] });
  }
  for (const fn of [DECISION, TRIAL]) {
    claimCase('service null target', fn, 'service_role', null, { ...sessions[0], id: null }, '42501');
    claimCase('admin null target', fn, null, null, { ...sessions[0], id: null }, '42501', {}, true);
  }
  report.after = counts();
  assert.deepEqual(report.after, expectedPositive);
  report.status = 'PASS';
}

try {
  await main();
} catch (error) {
  report.status = 'FAIL';
  report.error = error.message;
  process.exitCode = 1;
}
const evidence = STATE + '/evidence/private-observation-regression-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
writeFileSync(evidence, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({
  status: report.status, views: report.viewChecks.length, rpcs: report.rpcChecks.length,
  claimCases: report.claimChecks.length, before: report.before, after: report.after, evidence, error: report.error,
}, null, 2));
