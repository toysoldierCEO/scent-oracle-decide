import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { API, DB, PROJECT, STATE, docker, localSql, localStatus } from './runtime.mjs';

const schema = JSON.parse(readFileSync(new URL('./bootstrap/schema-manifest.json', import.meta.url), 'utf8'));
const ROLES = ['authenticated', 'anon', 'service_role', 'postgres'];
const args = value => value ? value.split(', ').map(a => [a.slice(0, a.indexOf(' ')), a.slice(a.indexOf(' ') + 1)]) : [];
const q = value => value == null ? 'NULL' : "'" + String(value).replaceAll("'", "''") + "'";
const json = sql => JSON.parse(localSql(sql));
const cases = [];
const api = [];
const report = { isolatedProject: PROJECT, synthetic: true, cases, api, status: 'RUNNING' };
const ownedTables = ['user_collection', 'user_collection_truth_cache_v1', 'wear_events', 'layer_wear_events',
  'daily_layer_wear_memory_v1', 'layer_recommendation_feedback_v1', 'user_scent_decision_events', 'user_wear_trials'];
const snapshot = () => json('SELECT jsonb_build_array(' + ownedTables.map(table => '(SELECT count(*) FROM public.' + table + ')').join(',') + ');');
const DATE = '2026-11-26';
const reason = 'get_main_reason_chip_v1';
const collectionAdd = 'add_to_collection_v2';
const fnNames = new Set(schema.phaseOneBFunctions.map(f => f.name));

function verifyCatalog() {
  assert.equal(schema.phaseOneBFunctions.length, 44);
  assert.equal(schema.phaseOneBFunctions.filter(f => f.category === 'F-20').length, 42);
  const checks = schema.phaseOneBFunctions.map(f => {
    let expected = f.hash;
    for (const phase of [schema.phaseTwoFunctions, schema.phaseThreeFunctions]) {
      const overlay = phase?.find(current => current.signature === f.signature);
      if (!overlay) continue;
      assert.equal(overlay.previousMd5, expected, 'A functional repair must trace to its verified security baseline.');
      expected = overlay.md5;
    }
    return '(' + q(f.signature) + ',' + q(expected) + ',' + f.anon + ')';
  });
  const drift = json("SELECT coalesce(jsonb_agg(c.signature),'[]'::jsonb) FROM (VALUES " +
    checks.join(',') + ") c(signature,hash,anon) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(c.signature) " +
    "WHERE md5(pg_get_functiondef(p.oid)) IS DISTINCT FROM c.hash " +
    "OR has_function_privilege('anon',p.oid,'EXECUTE') IS DISTINCT FROM c.anon;");
  assert.deepEqual(drift, [], 'The reviewed Phase 1B definitions must be installed before running QA.');
  report.anonymousExecuteDeniedByGrant = schema.phaseOneBFunctions.filter(f => !f.anon).map(f => f.signature);
  const selectors = schema.phaseOneBPrivateViews.map(v => q(v.name)).join(',');
  const allowed = json("SELECT coalesce(jsonb_agg(relname),'[]'::jsonb) FROM pg_class WHERE " +
    "relnamespace='public'::regnamespace AND relname IN (" + selectors + ") AND (" +
    "has_any_column_privilege('anon',oid,'SELECT') OR has_any_column_privilege('authenticated',oid,'SELECT') OR " +
    "NOT has_table_privilege('service_role',oid,'SELECT'));");
  assert.deepEqual(allowed, [], 'Expected private-view grant boundary is absent.');
  const signatures = schema.phaseOneBExecuteRestricted.map(q);
  const restricted = json("SELECT jsonb_agg(has_function_privilege('anon',signature,'EXECUTE')) FROM unnest(ARRAY[" +
    signatures.join(',') + "]) signature;");
  assert.deepEqual(restricted, [false, false, false]);
}

function localTransaction(sql) {
  return docker(['exec', '-i', DB, 'sh', '-c',
    'export PGPASSWORD="$POSTGRES_PASSWORD"; exec psql -X -q -At -v ON_ERROR_STOP=1 -U supabase_admin -d postgres'],
  { input: sql, stdio: ['pipe', 'pipe', 'pipe'] });
}

function fixtureArguments(item, target, sample) {
  const text = {
    p_context: 'daily', p_wear_date: DATE, p_skip_date: DATE, p_mode: 'balance', p_surface: 'signed_in',
    p_name: sample.name, p_brand: sample.brand, p_concentration: sample.concentration,
    p_status: 'owned', p_filter: 'all', p_sort: 'role', p_query: sample.name,
  };
  return args(item.args).map(([name, type]) => {
    let value;
    if (['p_user', 'p_user_id'].includes(name)) value = target;
    else if (name === 'p_release_year') value = sample.release_year;
    else if (name === 'p_layer_fragrance_id') value = null;
    else if (type === 'uuid') value = sample.id;
    else if (type === 'text') value = text[name] ?? null;
    else if (type === 'date') value = DATE;
    else if (type === 'boolean') value = false;
    else if (type === 'numeric') value = name === 'p_temperature' ? 61 : null;
    else if (type === 'smallint') value = null;
    else if (type === 'integer' || type === 'bigint') value = 3;
    else assert.fail('Unsupported parameter type in review: ' + type);
    return name + ' => ' + q(value) + '::' + type;
  }).join(', ');
}

function matrix(label, rows, role, claims, target, sample, expected, admin = false) {
  assert.ok(ROLES.includes(role));
  const start = 'BEGIN;\nSET SESSION AUTHORIZATION ' + (admin ? 'postgres' : 'authenticator') +
    ';\nSET LOCAL ROLE ' + role + ';\nSET LOCAL request.jwt.claims = ' + q(JSON.stringify(claims)) + ';\n';
  const body = rows.map(item => {
    assert.ok(fnNames.has(item.name));
    const stated = typeof expected === 'function' ? expected(item) : expected;
    assert.ok(stated.length > 0);
    return 'DO $case$\nDECLARE observed text := \'00000\';\nBEGIN\n' +
      '  BEGIN PERFORM public.' + item.name + '(' + fixtureArguments(item, target, sample) + ');\n' +
      '  EXCEPTION WHEN OTHERS THEN observed := SQLSTATE;\n  END;\n' +
      '  IF NOT (observed = ANY (ARRAY[' + stated.map(q).join(',') + '])) THEN\n' +
      "    RAISE EXCEPTION 'Unexpected SQLSTATE for %: %', " + q(item.signature) + ', observed;\n  END IF;\n' +
      '  RAISE NOTICE \'phase1b case % %\', ' + q(item.name) + ', observed;\nEND\n$case$;';
  }).join('\n');
  localTransaction(start + body + '\nROLLBACK;');
  for (const item of rows) cases.push({ label, fn: item.signature, expected: typeof expected === 'function' ? expected(item) : expected, passed: true });
}

async function main() {
  assert.deepEqual(process.argv.slice(2), ['--run']);
  const status = localStatus();
  assert.equal(localSql("SELECT synthetic FROM qa.environment WHERE project='vesper-isolated-qa';"), 't');
  verifyCatalog();
  const accounts = JSON.parse(readFileSync(STATE + '/accounts.private.json', 'utf8'));
  assert.deepEqual(accounts.map(a => a.label).sort(), ['A', 'B']);
  for (const a of accounts) assert.equal(localSql('SELECT synthetic FROM qa.accounts WHERE user_id=' + q(a.id) + ';'), 't');
  const sample = json('SELECT to_jsonb(s) FROM (SELECT f.id,f.name,f.brand,f.concentration,f.release_year ' +
    'FROM public.fragrances f JOIN public.user_collection c ON c.fragrance_id=f.id WHERE c.user_id=' + q(accounts[0].id) +
    " AND c.status='owned' AND f.name='Karnak Temple' LIMIT 1) s;");
  assert.ok(sample?.id && sample?.name && sample?.brand, 'Expected local catalog fixture unavailable.');
  report.before = snapshot();

  async function request(path, token, input) {
    const url = new URL(path, API + '/');
    assert.equal(url.origin, 'http://127.0.0.1:55421');
    const headers = { apikey: status.ANON_KEY };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (input) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, { headers, redirect: 'error',
      method: input ? 'POST' : 'GET', body: input ? JSON.stringify(input) : undefined });
    return { ok: response.ok, status: response.status, data: await response.json() };
  }
  const sessions = [];
  for (const a of accounts) {
    const login = await request('auth/v1/token?grant_type=password', null, { email: a.email, password: a.password });
    assert.ok(login.ok && login.data.user?.id === a.id && login.data.access_token, 'Local fixture login failed.');
    const token = login.data.access_token;
    const verified = await request('auth/v1/user', token);
    assert.ok(verified.ok && verified.data.id === a.id);
    sessions.push({ ...a, token });
  }
  const actors = [{ label: 'anon', token: status.ANON_KEY }, ...sessions];
  for (const view of schema.phaseOneBPrivateViews) {
    for (const actor of actors) {
      const result = await request('rest/v1/' + view.name + '?select=user_id&limit=0', actor.token);
      assert.ok(!result.ok && result.data?.code === '42501', 'Expected scoped view denial.');
      api.push({ object: view.name, actor: actor.label, state: result.data.code, status: result.status });
    }
    const service = await request('rest/v1/' + view.name + '?select=user_id&limit=0', status.SERVICE_ROLE_KEY);
    assert.ok(service.ok);
    api.push({ object: view.name, actor: 'service', status: service.status });
  }

  const rpc = (name, token, input) => request('rest/v1/rpc/' + name, token, input);
  const reasonInput = user => ({ p_user_id: user, p_fragrance_id: sample.id, p_context: 'daily', p_temperature: 61, p_wear_date: DATE });
  const anonReason = await rpc(reason, status.ANON_KEY, reasonInput(null));
  assert.ok(!anonReason.ok && anonReason.data?.code === '42501');
  api.push({ object: reason, actor: 'anon', state: anonReason.data.code, status: anonReason.status });
  for (let i = 0; i < sessions.length; i += 1) {
    const user = sessions[i];
    const owner = await rpc(reason, user.token, reasonInput(user.id));
    assert.ok(owner.ok && Object.hasOwn(owner.data, 'reason_chip_label'));
    api.push({ object: reason, actor: user.label, scenario: 'owner', status: owner.status });
    const wardrobe = await rpc('get_collection_wardrobe_v1', user.token, { p_user: user.id, p_filter: 'all', p_sort: 'role' });
    assert.ok(wardrobe.ok && wardrobe.data != null);
    api.push({ object: 'get_collection_wardrobe_v1', actor: user.label, scenario: 'owner', status: wardrobe.status });
  }
  const guest = await rpc('get_guest_oracle_home_v6', status.ANON_KEY,
    { p_temperature: 61, p_context: 'daily', p_brand: null, p_wear_date: DATE });
  assert.ok(guest.ok && guest.data != null);
  assert.ok(sessions.every(a => !JSON.stringify(guest.data).includes(a.id)), 'Guest response referenced a real QA account.');
  api.push({ object: 'get_guest_oracle_home_v6', actor: 'anon', scenario: 'catalog guest', status: guest.status });

  const rows = schema.phaseOneBFunctions;
  const ownedOnly = rows.filter(f => f.category === 'F-20' && f.target !== 'v_user_id');
  for (let i = 0; i < accounts.length; i += 1) {
    const account = accounts[i];
    matrix('different owner', rows, 'authenticated', { role: 'authenticated', sub: account.id },
      accounts[1 - i].id, sample, ['42501']);
    matrix('missing role', rows, 'authenticated', { sub: account.id }, account.id, sample, ['42501']);
    matrix('null required target', ownedOnly, 'authenticated', { role: 'authenticated', sub: account.id },
      null, sample, ['42501']);
  }
  matrix('missing claims', rows, 'authenticated', {}, accounts[0].id, sample, ['42501']);
  matrix('null subject and role', rows, 'authenticated', { sub: null, role: null }, accounts[0].id, sample, ['42501']);
  // Only enter functions that anon can execute. The others have a separately verified ACL boundary.
  matrix('anonymous role', rows.filter(f => f.anon), 'anon', { role: 'anon' }, accounts[0].id, sample, ['42501']);

  const add = rows.find(f => f.name === collectionAdd);
  const chip = rows.find(f => f.name === reason);
  for (const scenario of [
    ['collection owner and reason chip', 'authenticated', { role: 'authenticated', sub: accounts[0].id }, false],
    ['service without subject', 'service_role', { role: 'service_role' }, false],
    ['Postgres administrator', 'postgres', {}, true],
  ]) {
    matrix(scenario[0], [add, chip], scenario[1], scenario[2], accounts[0].id, sample, ['00000'], scenario[3]);
  }

  const legacySignature = schema.phaseOneBExecuteRestricted.find(s => s.endsWith('text,smallint,smallint)'));
  const legacy = json('SELECT jsonb_build_object(\'md5\',md5(pg_get_functiondef(' + q(legacySignature) + '::regprocedure)),' +
    "'anon',has_function_privilege('anon'," + q(legacySignature) + "::regprocedure,'EXECUTE'));");
  assert.deepEqual(legacy, { md5: '4469bcbea95092e67f1ba92dc0da71ff', anon: false });
  report.legacyCollectionAdd = { definitionUnchanged: true, anonymousExecute: false, delegatesToGuardedExtendedOverload: true };

  report.after = snapshot();
  assert.deepEqual(report.after, report.before, 'Read-only and rollback-only QA changed persisted history.');
  report.status = 'PASS';
}

try { await main(); }
catch (error) {
  report.status = 'FAIL';
  report.error = String(error.message).replace(/eyJ[A-Za-z0-9._-]+/g, '[redacted]').slice(0, 1000);
  process.exitCode = 1;
}
const evidence = STATE + '/evidence/phase1b-security-regression-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
writeFileSync(evidence, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ status: report.status, sqlCases: cases.length, apiCases: api.length,
  countsPreserved: JSON.stringify(report.before) === JSON.stringify(report.after), evidence, error: report.error }, null, 2));
