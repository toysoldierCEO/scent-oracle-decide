import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRuntimeSelect, buildRuntimeTransaction, resolveRuntimeConfig, runLayerEvidenceShadow, validateRuntimeResult } from './vesper-layer-evidence-runtime.mjs';
import { LIVE_CONTRACT } from './vesper-layer-evidence-live-guard.mjs';

const options = { projectRef: LIVE_CONTRACT.projectRef, userId:'00000000-0000-0000-0000-000000000001',
  anchorId:'00000000-0000-0000-0000-000000000002',mode:'balance',wearDate:'2026-12-19' };
const enabled = { VESPER_LAYER_EVIDENCE_SHADOW_ENABLED:'1',PGHOST:`db.${LIVE_CONTRACT.projectRef}.supabase.co`,
  PGUSER:'operator',PGSSLMODE:'verify-full',PGSSLROOTCERT:'/synthetic/ca.pem',PGPASSFILE:'/synthetic/pgpass' };
const valid = {contract_state:'verified',row_count:4,override_count:0,
  state_counts:{recall_positive_confirmed_application:2,review_missing_performance:2},production_approval_override:false};

test('disabled by default with no transport invocation or input validation', async () => {
  let calls=0; const r=await runLayerEvidenceShadow(null,{},()=>{calls++; throw Error('unexpected');});
  assert.equal(calls,0); assert.equal(r.contract_state,'disabled');
});
test('rejects demo, alternate connection, insecure TLS and connection overrides', () => {
  for (const override of [{PGHOST:'db.ejuhyhlefeonvunkegid.supabase.co'}, {PGPORT:'6543'}, {PGDATABASE:'other'},
    {PGSSLMODE:'require'}, {PGSSLROOTCERT:''}, {PGHOSTADDR:'127.0.0.1'}, {PGSERVICE:'other'},
    {PGOPTIONS:'-c statement_timeout=0'}, {PGCONNECT_TIMEOUT:'999'}, {PGUSER:'foo bar'}])
    assert.throws(()=>resolveRuntimeConfig({...enabled,...override}),/verified project/);
  assert.throws(()=>resolveRuntimeConfig({...enabled,PGPASSFILE:undefined}),/credential/);
});
test('only reviewed libpq configuration is passed; no unrelated secrets', () => {
  const config=resolveRuntimeConfig({...enabled,SECRET_API_KEY:'must-not-propagate',PGAPPNAME:'other'});
  assert.equal(config.childEnv.PGAPPNAME,'vesper_layer_shadow_v1');
  assert.equal(config.childEnv.PGSSLMODE,'verify-full'); assert.equal(config.childEnv.PGCONNECT_TIMEOUT,'3');
  assert.equal(config.childEnv.SECRET_API_KEY,undefined);
});
test('SQL is bound to one guarded live candidate evaluation, aggregated, in read-only rollback transaction', () => {
  const sql=buildRuntimeTransaction(options);
  assert.match(sql,/^BEGIN READ ONLY;\nSET LOCAL statement_timeout='4000ms';\nSET LOCAL lock_timeout='1000ms';/);
  assert.match(sql,/ROLLBACK;\n$/);
  assert.equal((sql.match(/CROSS JOIN LATERAL private\.get_layer_mode_candidate_scores_v1\(/g)||[]).length,1);
  assert.match(sql,/blocked_candidate_budget/);
  assert.match(buildRuntimeSelect(options),/AS runtime_shadow/);
  assert.doesNotMatch(sql.replace(/^--.*$/gm,''),/\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|CREATE|GRANT|REVOKE|COMMIT)\b/i);
});
test('runtime passes bounded read-only transaction to transport, sanitizes result and never returns raw data', async () => {
  let calls=0; const r=await runLayerEvidenceShadow(options,enabled,async(sql,config)=>{
    calls++; assert.match(sql,/BEGIN READ ONLY/); assert.equal(config.childEnv.PGHOST,enabled.PGHOST);
    return {...valid,shadow_rows:[{name:'private'}],user_id:'private'};
  });
  assert.equal(calls,1); assert.deepEqual(r,{contract_state:'verified',row_count:4,state_counts:valid.state_counts,production_approval_override:false});
});
test('blocked cases return no rows; reject unsafe override, inconsistent counts, or unexpected states', () => {
  for(const state of ['blocked_contract_drift_or_privilege','blocked_candidate_budget']) {
    assert.deepEqual(validateRuntimeResult({contract_state:state,row_count:null,override_count:0,state_counts:{},production_approval_override:false}),
      {contract_state:state,row_count:null,state_counts:{},production_approval_override:false});
  }
  for (const bad of [{...valid,production_approval_override:true},{...valid,override_count:1},{...valid,row_count:251},
    {...valid,state_counts:{review_missing_performance:3}},{...valid,state_counts:{unknown:4}},
    {...valid,contract_state:'blocked_candidate_budget'},{...valid,contract_state:'unexpected'}])
    assert.throws(()=>validateRuntimeResult(bad),/invalid|unsafe|blocked/i);
});
test('transport failure yields no fabricated result and no retry', async () => {
  let calls=0;
  await assert.rejects(runLayerEvidenceShadow(options,enabled,async()=>{calls++;throw Error('transport unavailable');}),/transport unavailable/);
  assert.equal(calls,1);
});

test('real process adapter uses stdin, no shell, whitelisted env and parses only aggregate JSON', async (t) => {
  if (process.platform === 'win32') return t.skip('psql executable fixture uses POSIX shebang');
  const { mkdtemp,writeFile,chmod,rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join,delimiter } = await import('node:path');
  const folder=await mkdtemp(join(tmpdir(),'vesper-psql-test-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const fixture=join(folder,'psql');
  await writeFile(fixture,`#!/usr/bin/env node
let s='';process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>{
 if (!s.startsWith('BEGIN READ ONLY;')||!s.endsWith('ROLLBACK;\\n')||process.env.PGSSLMODE!=='verify-full'
 ||process.env.UNRELATED_SECRET||!process.argv.includes('--no-psqlrc')||!process.argv.includes('--no-password')
 ||process.argv.length!==8) process.exit(9);
 process.stdout.write(${JSON.stringify(JSON.stringify(valid))}+'\\n');
});\n`);
  await chmod(fixture,0o700);
  const r=await runLayerEvidenceShadow(options,{...enabled,PATH:folder+delimiter+process.env.PATH,UNRELATED_SECRET:'sensitive'});
  assert.equal(r.contract_state,'verified');assert.equal(r.row_count,4);
});
