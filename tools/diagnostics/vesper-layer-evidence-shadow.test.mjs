import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildLayerEvidenceShadowSql, normalizeOptions, cliArgs } from './vesper-layer-evidence-shadow.mjs';

// Synthetic identifiers only. No account data or private observations in the repo.
const base = {
  projectRef:'abcdefghijklmnopqrst',userId:'11111111-1111-4111-8111-111111111111',
  anchorId:'22222222-2222-4222-8222-222222222222',mode:'balance',wearDate:'2026-12-19'
};
const accent='33333333-3333-4333-8333-333333333333';
const sql=()=>buildLayerEvidenceShadowSql(base);

test('explicit account, project, anchor, mode and date required', ()=>{
  for (const k of ['projectRef','userId','anchorId','mode','wearDate']) {
    assert.throws(()=>buildLayerEvidenceShadowSql({...base,[k]:undefined}),Error,k);
  }
});
test('invalid/injection-like inputs rejected across all interpolated fields', ()=>{
  const bad={projectRef:"x' OR '1'='1",userId:"'::uuid; DROP TABLE x; --",anchorId:"a' OR 1=1--",
    mode:"wild');--",context:"work';--",wearDate:"2026-12-19';--",excludeIds:["x');--"],distinctFromId:"'--",temperature:"'--"};
  for(const [k,v] of Object.entries(bad)) assert.throws(()=>buildLayerEvidenceShadowSql({...base,[k]:v}),Error,k);
  assert.throws(()=>buildLayerEvidenceShadowSql({...base,wearDate:'2026-02-30'}));
  assert.throws(()=>buildLayerEvidenceShadowSql({...base,temperature:Infinity}));
});
test('options normalized and repeated exclusions deduplicated', ()=>{
  const o=normalizeOptions({...base,excludeIds:[accent,accent],distinctFromId:accent,temperature:22.5});
  assert.deepEqual(o.excludeIds,[accent]);
  assert.equal(o.context,'daily');
  const q=buildLayerEvidenceShadowSql(o);
  assert.match(q,/ARRAY\['33333333-3333-4333-8333-333333333333'::uuid\]::uuid\[\]/);
  assert.match(q,/'22\.5'::numeric temperature/);
  assert.match(q,/p\.exclude_ids,p\.distinct_from_id/);
});
test('SELECT-only query with a single trailing semicolon and no mutation verbs', ()=>{
  const q=sql().split('\n').filter(l=>!l.trimStart().startsWith('--')).join('\n');
  assert.match(q,/^WITH params AS MATERIALIZED/);
  assert.equal((q.match(/;/g)||[]).length,1);
  assert.doesNotMatch(q,/\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|CALL|DO)\b/i);
  assert.match(q,/false production_approval_override/);
});
test('bounded anchor, exact account and canonical existing candidate path', ()=>{
  const q=sql();
  assert.match(q,/JOIN eligible e ON e\.id=p\.anchor_id/);
  assert.match(q,/get_layer_mode_candidate_scores_v1\(/);
  assert.equal((q.match(/get_layer_mode_candidate_scores_v1\(/g)||[]).length,1);
  assert.match(q,/w\.user_id=p\.user_id/);
  assert.match(q,/w\.primary_fragrance_id=a\.id OR w\.secondary_fragrance_id=a\.id/);
  assert.match(q,/WHERE a\.id<>b\.id/);
});
test('no default performance number or measured confidence', ()=>{
  const q=sql();
  assert.match(q,/'legacy_unverified'/);
  assert.match(q,/'partial_or_catalog_unverified'/);
  assert.match(q,/'missing'/);
  assert.doesNotMatch(q,/coalesce\(g\.(projection_score|longevity_score)/);
});
test('candidate exclusion precedes no-retest, conflicting and positive evidence', ()=>{
  const q=sql();
  const states=["THEN 'not_in_existing_candidate_pool'","THEN 'no_retest'","THEN 'review_conflicting_observations'","THEN 'recall_failed_as_tested'","THEN 'recall_positive_confirmed_application'","THEN 'recall_positive_incomplete_application'"];
  let prior=-1;
  for (const s of states) {let i=q.indexOf(s);assert.ok(i>prior,s);prior=i;}
  assert.match(q,/least\(a\.id,b\.id\).*greatest\(a\.id,b\.id\)/);
  assert.match(q,/o\.anchor_id=a\.id AND o\.companion_id=b\.id/);
  assert.match(q,/application_confirmed'='true'::jsonb AND has_application/);
});
test('CLI rejects positional and unknown flags; valid output matches API', ()=>{
  assert.throws(()=>cliArgs(['--unknown','x']));
  assert.throws(()=>cliArgs(['stray']));
  const args=['--project-ref',base.projectRef,'--user-id',base.userId,'--anchor-id',base.anchorId,
    '--mode',base.mode,'--wear-date',base.wearDate];
  const script=fileURLToPath(new URL('./vesper-layer-evidence-shadow.mjs',import.meta.url));
  const run=spawnSync(process.execPath,[script,...args],{encoding:'utf8'});
  assert.equal(run.status,0);assert.equal(run.stdout,sql());assert.equal(run.stderr,'');
  const invalid=spawnSync(process.execPath,[script,'--project-ref',base.projectRef],{encoding:'utf8'});
  assert.equal(invalid.status,1);assert.equal(invalid.stdout,'');
});
