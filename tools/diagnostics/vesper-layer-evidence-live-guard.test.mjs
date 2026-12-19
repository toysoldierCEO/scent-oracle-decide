import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGuardedLayerEvidenceSql, LIVE_CONTRACT } from './vesper-layer-evidence-live-guard.mjs';
const base = {
  projectRef: LIVE_CONTRACT.projectRef,
  userId: '00000000-0000-0000-0000-000000000001',
  anchorId: '00000000-0000-0000-0000-000000000002',
  mode: 'balance', wearDate: '2026-12-19'
};
test('requires the independently reviewed live target', () => {
  assert.throws(()=>buildGuardedLayerEvidenceSql({...base,projectRef:'ejuhyhlefeonvunkegid'}),/verified live project/);
  assert.throws(()=>buildGuardedLayerEvidenceSql({...base,projectRef:'abcdefghijklmnopqrst'}),/verified live project/);
});
test('rejects malformed fingerprints before interpolation', () => {
  assert.throws(()=>buildGuardedLayerEvidenceSql(base,{...LIVE_CONTRACT,candidateMd5:"' OR true"}),/fingerprints/);
});
test('pins both exact deployed definition fingerprints', () => {
  const sql=buildGuardedLayerEvidenceSql(base);
  assert.ok(sql.includes(LIVE_CONTRACT.candidateMd5));
  assert.ok(sql.includes(LIVE_CONTRACT.placementMd5));
  assert.match(sql,/pg_get_functiondef\(to_regprocedure\('private\.get_layer_mode_candidate_scores_v1\(/);
});
test('privacy and operator privileges must hold before rows are returned', () => {
  const sql=buildGuardedLayerEvidenceSql(base);
  assert.match(sql,/AND trials_rls AND NOT anon_private_usage AND NOT authenticated_private_usage/);
  assert.match(sql,/AND NOT anon_trials_select AND NOT authenticated_trials_select/);
  assert.match(sql,/AND operator_private_usage AND operator_trials_select,false\)/);
  assert.match(sql,/CASE WHEN contract_ok THEN \(SELECT coalesce\(jsonb_agg/);
  assert.match(sql,/ELSE NULL::jsonb END shadow_rows/);
});
test('one SELECT and no approval override or data mutation', () => {
  const sql=buildGuardedLayerEvidenceSql(base).replace(/^--.*$/gm,'').trim();
  assert.equal(sql.match(/;/g)?.length,1);
  assert.match(sql,/^WITH actual AS MATERIALIZED/);
  assert.doesNotMatch(sql,/\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|CREATE|GRANT|REVOKE)\b/i);
  assert.match(sql,/false production_approval_override/);
});
