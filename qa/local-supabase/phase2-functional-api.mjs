import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { API, DB, STATE, docker, localSql, localStatus } from './runtime.mjs';

const baseline = process.argv.includes('--baseline');
assert.ok(baseline || process.argv.includes('--verify'));
const { ANON_KEY } = localStatus();
const report = { run: baseline ? 'baseline' : 'fixed', origin: API, cases: [] };
const outfile = STATE + '/evidence/phase2-functional-api-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
const q = value => "'" + String(value).replaceAll("'", "''") + "'";
const sql = query => JSON.parse(localSql(query));
const catalogCounts = () => sql(`SELECT jsonb_build_array(
  (SELECT count(*) FROM public.fragrances), (SELECT count(*) FROM public.fragrance_text_enrichment),
  (SELECT count(*) FROM public.fragrance_canonical_aliases_v1), (SELECT count(*) FROM public.user_collection));`);

function verifyRollbackFixtures(sessions) {
  const before = catalogCounts();
  const [canonical,alias,variant,unresolved,conflicting,review] = Array.from({length:6}, () => randomUUID());
  const catalog = [
    [canonical,'Phaseqacatalog','EDP',2024],
    [alias,'Phaseqaalias','EDP',2024],
    [variant,'Phaseqacatalog EDT','EDT',2024],
    [unresolved,'Phaseqacatalog Archive','EDP',2025],
    [conflicting,'Phaseqaconflict','PARFUM',2024],
  ];
  const phases = [
    ['missing', {}, []], ['json-null', {top_notes:null,heart_notes:null,base_notes:null}, []],
    ['empty', {top_notes:[],heart_notes:[],base_notes:[]}, []],
    ['scalars', {top_notes:'bad',heart_notes:7,base_notes:false}, []],
    ['objects', {top_notes:{bad:'why'},heart_notes:{},base_notes:{note:'not a list'}}, []],
    ['valid', {top_notes:['fixture one','fixture two'],heart_notes:['fixture one','fixture two'],base_notes:['fixture one','fixture two']},
      ['fixture one','fixture two']],
    ['mixed', {top_notes:[null,'fixture one',{}],heart_notes:[1,'fixture one',false],base_notes:[[], 'fixture one']}, ['fixture one']],
    ['sql-null', null, []],
  ];
  const account = a => q(JSON.stringify({role:'authenticated',sub:a.id}));
  const uuid = value => q(value) + '::uuid';
  const fixtureSql = `BEGIN;
    INSERT INTO public.fragrances(id,name,brand,concentration,release_year,match_key)
      VALUES ${catalog.map(([id,n,c,y]) => `(${uuid(id)},${q(n)},'Phase QA',${q(c)},${y},${q(id)})`).join(',')};
    INSERT INTO public.fragrance_canonical_identity_reviews_v1(id,canonical_identity_key,decision_status,reviewed_fragrance_ids,canonical_fragrance_id,actor_label)
      VALUES(${uuid(review)},'phaseqa','canonical_selected',ARRAY[${uuid(canonical)},${uuid(alias)},${uuid(conflicting)}],${uuid(canonical)},'isolated-test');
    INSERT INTO public.fragrance_canonical_aliases_v1(canonical_identity_key,decision_review_id,canonical_fragrance_id,alias_fragrance_id,alias_status,actor_label)
      VALUES ('phaseqa',${uuid(review)},${uuid(canonical)},${uuid(alias)},'active','isolated-test'),
             ('phaseqa',${uuid(review)},${uuid(canonical)},${uuid(conflicting)},'active','isolated-test');
    INSERT INTO public.user_collection(user_id,fragrance_id,status)
      VALUES(${uuid(sessions[0].id)},${uuid(alias)},'owned'),(${uuid(sessions[1].id)},${uuid(variant)},'owned');
    INSERT INTO public.fragrance_text_enrichment (fragrance_id,provider,provider_payload,source_url)
      VALUES(${uuid(canonical)},'phaseqa','{}','https://example.invalid/isolation-fixture');
    ${phases.map(([name,payload]) => `
      ${payload === null
        ? 'DELETE FROM public.fragrance_text_enrichment'
        : 'UPDATE public.fragrance_text_enrichment SET provider_payload=' + q(JSON.stringify(payload)) + '::jsonb'}
      WHERE fragrance_id=${uuid(canonical)};
      SELECT jsonb_build_object('case',${q(name)},'profile',public.get_fragrance_profile_v1(NULL,${uuid(canonical)}));`).join('\n')}
    SET SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claims = ${account(sessions[0])};
    SELECT jsonb_build_object('case','alias','rows',jsonb_agg(jsonb_build_object('id',r.fragrance_id,'owned',r.in_collection)))
      FROM public.search_odara_v3(${uuid(sessions[0].id)}, 'Phaseqaalias', true, 20) r WHERE r.section_key='fragrances';
    SELECT jsonb_build_object('case','catalog','rows',jsonb_agg(jsonb_build_object('id',r.fragrance_id,'owned',r.in_collection)))
      FROM public.search_odara_v3(${uuid(sessions[0].id)}, 'Phaseqacatalog', false, 20) r WHERE r.section_key='fragrances';
    SELECT jsonb_build_object('case','conflicting','rows',jsonb_agg(r.fragrance_id))
      FROM public.search_odara_v3(${uuid(sessions[0].id)}, 'Phaseqaconflict', false, 20) r WHERE r.section_key='fragrances';
    SET LOCAL request.jwt.claims = ${account(sessions[1])};
    SELECT jsonb_build_object('case','other-owner','rows',jsonb_agg(jsonb_build_object('id',r.fragrance_id,'owned',r.in_collection)))
      FROM public.search_odara_v3(${uuid(sessions[1].id)}, 'Phaseqacatalog', false, 20) r WHERE r.section_key='fragrances';
    ROLLBACK;`;
  const output = docker(['exec','-i',DB,'sh','-c',
    'export PGPASSWORD="$POSTGRES_PASSWORD"; exec psql -X -v ON_ERROR_STOP=1 -U supabase_admin -d postgres -At'],
  { input:fixtureSql });
  const results = new Map(output.split('\n').filter(line => line.startsWith('{')).map(line => {
    const parsed = JSON.parse(line); return [parsed.case,parsed];
  }));
  for (const [name,,expected] of phases) {
    const p = results.get(name)?.profile;
    report.cases.push({ label:'profile ' + name, rollback:true, arrays:[p?.top_notes,p?.middle_notes,p?.base_notes] });
    assert.deepEqual([p?.top_notes,p?.middle_notes,p?.base_notes],[expected,expected,expected],name);
    assert.equal(p.source_url,name === 'sql-null' ? null : 'https://example.invalid/isolation-fixture');
  }
  assert.deepEqual(results.get('alias')?.rows,[{id:canonical,owned:true}]);
  const expected = new Set([canonical,variant,unresolved]);
  const ids = name => (results.get(name)?.rows ?? []).map(r => r.id);
  assert.deepEqual(new Set(ids('catalog')),expected);
  assert.deepEqual(results.get('conflicting')?.rows,[conflicting]);
  assert.deepEqual(new Set(ids('other-owner')),expected);
  assert.deepEqual(results.get('other-owner').rows.filter(r => r.owned),[{id:variant,owned:true}]);
  for (const name of ['alias','catalog','conflicting','other-owner']) {
    report.cases.push({label:'search ' + name, rollback:true, rows:results.get(name)?.rows?.length});
  }
  assert.deepEqual(catalogCounts(),before,'Rollback must preserve the isolated fixture counts.');
}
async function request(path, token, params) {
  const url = new URL(path, API + '/');
  assert.equal(url.origin, 'http://127.0.0.1:55421');
  const response = await fetch(url, { method:'POST', redirect:'error',
    headers:{ apikey:ANON_KEY, 'Content-Type':'application/json', ...(token ? { Authorization:'Bearer ' + token } : {}) },
    body:JSON.stringify(params) });
  return { status:response.status, body:await response.json() };
}
async function rpc(label, name, token, params) {
  const result = await request('rest/v1/rpc/' + name, token, params);
  report.cases.push({ label, name, status:result.status, code:result.body?.code ?? null,
    count:Array.isArray(result.body) ? result.body.length : null });
  return result;
}
try {
  assert.equal(localSql("SELECT synthetic FROM qa.environment WHERE project='vesper-isolated-qa';"), 't');
  const accounts = JSON.parse(readFileSync(STATE + '/accounts.private.json'));
  assert.deepEqual(accounts.map(a => a.label).sort(), ['A','B']);
  const sessions = [];
  for (const a of accounts) {
    assert.equal(localSql('SELECT synthetic FROM qa.accounts WHERE user_id=' + q(a.id)), 't');
    const login = await request('auth/v1/token?grant_type=password', null, { email:a.email, password:a.password });
    assert.equal(login.status, 200);
    assert.equal(login.body.user.id, a.id);
    sessions.push({ id:a.id, label:a.label, token:login.body.access_token });
  }
  const cairo = localSql("SELECT id FROM public.fragrances WHERE name='Cairo Summer'");
  assert.match(cairo, /^[a-f0-9-]{36}$/);
  const exact = (id, text, ownedOnly = false) => ({p_user:id,p_query:text,p_in_collection_only:ownedOnly,p_limit_per_section:8});
  const profile = user => ({p_user:user,p_fragrance_id:cairo});
  for (const a of sessions) {
    for (const name of ['search_odara_v1','search_odara_v2','search_odara_v3']) {
      const found = await rpc(a.label + ' exact', name, a.token, exact(a.id,'Karnak Temple'));
      if (baseline) assert.equal(found.body.code, '42703');
      else {
        assert.equal(found.status, 200);
        assert.equal(found.body.filter(r => r.section_key === 'fragrances' && r.title === 'Karnak Temple').length, 1);
      }
    }
    const p = await rpc(a.label + ' Cairo Summer', 'get_fragrance_profile_v1', a.token, profile(a.id));
    if (baseline) assert.equal(p.body.code, '22023');
    else {
      assert.equal(p.status, 200);
      assert.ok(p.body.found && p.body.fragrance_id === cairo);
      const notes = sql("SELECT jsonb_build_array(top_notes,heart_notes,base_notes) FROM public.fragrances WHERE id=" + q(cairo));
      assert.deepEqual([p.body.top_notes,p.body.middle_notes,p.body.base_notes], notes.map(v => v ?? []));
    }
  }
  if (!baseline) {
    for (const [i,a] of sessions.entries()) {
      const b = sessions[1-i];
      for (const [label, term, match, owned] of [
        ['partial','Karnak','Karnak Temple',false], ['brand','Alexandria',null,false],
        ['empty','  ',null,false], ['no result','zzqaunmatchable',null,false],
        ['owned','Alexandria',null,true],
      ]) {
        const result = await rpc(a.label + ' ' + label,'search_odara_v3',a.token,exact(a.id,term,owned));
        assert.equal(result.status,200);
        const fragrances = result.body.filter(r => r.section_key === 'fragrances');
        if (match) assert.ok(fragrances.some(r => r.title === match));
        if (label === 'brand') assert.ok(fragrances.some(r => r.payload.brand === 'Alexandria Fragrances'));
        if (label === 'empty' || label === 'no result') assert.deepEqual(result.body,[]);
        if (owned) {
          assert.ok(fragrances.length > 0);
          assert.ok(fragrances.every(r => r.in_collection && ['owned','signature'].includes(r.collection_status)));
          const returnedIds = new Set(fragrances.map(r => r.fragrance_id));
          const ownIds = new Set(sql(`SELECT jsonb_agg(uc.fragrance_id) FROM public.user_collection uc
            WHERE uc.status IN ('owned','signature') AND uc.user_id=` + q(a.id)));
          // The sanitized fixture has no reviewed redirects. Its raw rows, not
          // the older product redirect table, are the ownership ground truth.
          assert.equal(localSql('SELECT count(*) FROM public.fragrance_canonical_resolution_v1 WHERE is_alias'), '0');
          assert.ok([...returnedIds].every(id => ownIds.has(id)));
        }
      }
      assert.equal((await rpc(a.label + ' foreign search','search_odara_v3',a.token,exact(b.id,'Karnak'))).body.code,'42501');
      assert.equal((await rpc(a.label + ' foreign profile','get_fragrance_profile_v1',a.token,profile(b.id))).body.code,'42501');
    }
    const anonSearch = await rpc('anonymous search','search_odara_v3',ANON_KEY,exact(sessions[0].id,'Karnak'));
    assert.equal(anonSearch.body.code,'42501');
    const anonProfile = await rpc('anonymous catalog profile','get_fragrance_profile_v1',ANON_KEY,profile(null));
    assert.equal(anonProfile.status,200);
    assert.equal(anonProfile.body.why_it_fits_wardrobe,null);
    verifyRollbackFixtures(sessions);
  }
  report.status = baseline ? 'REPRODUCED' : 'PASS';
} catch (error) {
  report.status = 'FAIL';
  report.error = error.message;
  process.exitCode = 1;
}
writeFileSync(outfile,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({status:report.status,cases:report.cases.length,report:outfile,error:report.error},null,2));
