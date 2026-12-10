import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { API, DB, STATE, docker, localSql, localStatus } from './runtime.mjs';

const before = process.argv.includes('--baseline');
assert.ok(before || process.argv.includes('--verify'));
const fullInventory = process.argv.includes('--inventory');
const file = STATE + '/evidence/phase3-selectors-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
const report = { baseline: before, environment: 'isolated', samples: [], assertions: [] };
const { ANON_KEY } = localStatus();
const brand = 'Alexandria Fragrances';
const modes = ['balance', 'bold', 'smooth', 'wild'];
const scenarios = [['2026-09-23', 'daily', 84], ['2026-09-24', 'work', 69],
  ['2026-09-25', 'date', 75], ['2026-09-26', 'hangout', 81]];
const layer = (row) => row && [
  row.layer_fragrance_id ?? row.fragrance_id, row.layer_name ?? row.name,
  row.ratio_hint, row.placement_hint, row.spray_guidance,
];

async function request(path, token, args) {
  const url = new URL(path, API + '/');
  assert.equal(url.origin, 'http://127.0.0.1:55421');
  const start = performance.now();
  const r = await fetch(url, { method: 'POST', redirect: 'error',
    headers: { apikey: ANON_KEY, 'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(args) });
  return { status: r.status, ms: +(performance.now() - start).toFixed(2), data: await r.json() };
}

async function rpc(account, name, args) {
  const result = await request('rest/v1/rpc/' + name, account.token, args);
  assert.equal(result.status, 200, name + ': ' + (result.data?.code ?? result.status));
  return result;
}

try {
  assert.equal(localSql("SELECT synthetic FROM qa.environment WHERE project='vesper-isolated-qa';"), 't');
  const accounts = JSON.parse(readFileSync(STATE + '/accounts.private.json'));
  assert.deepEqual(accounts.map(a => a.label).sort(), ['A', 'B']);
  for (const a of accounts) {
    assert.match(a.id, /^[a-f\d-]{36}$/);
    assert.equal(localSql("SELECT synthetic FROM qa.accounts WHERE user_id='" + a.id + "'"), 't');
    const login = await request('auth/v1/token?grant_type=password', null, { email: a.email, password: a.password });
    assert.equal(login.status, 200);
    assert.equal(login.data.user.id, a.id);
    const account = { id: a.id, label: a.label, token: login.data.access_token };
    for (const [p_wear_date, p_context, p_temperature] of scenarios) {
      const common = { p_wear_date, p_context, p_temperature };
      const oracle = await rpc(account, 'get_signed_in_card_contract_v7', { ...common, p_user_id: a.id });
      const anchor = oracle.data.hero?.fragrance_id ?? oracle.data.hero?.preview?.fragrance_id;
      assert.ok(anchor, 'Expected canonical hero in the matched scenario');
      const queue = await rpc(account, 'get_weekly_planner_candidates_v1', { ...common, p_user: a.id });
      assert.ok(queue.data.some(row => row.fragrance_id === anchor));
      const embedded = oracle.data.layer;
      const defaultMode = embedded?.layer_mode ?? embedded?.preview?.layer_mode ?? 'balance';
      const chosen = embedded?.layer ?? embedded?.preview ?? embedded;
      for (const p_mode of modes) {
        const params = { ...common, p_user: a.id, p_fragrance_id: anchor, p_mode };
        const dated = await rpc(account, 'get_layer_for_card_mode_v2', params);
        const repeat = await rpc(account, 'get_layer_for_card_mode_v2', params);
        assert.deepEqual(repeat.data, dated.data);
        const filtered = await rpc(account, 'get_layer_for_card_mode_v2', { ...params, p_brand: brand });
        assert.ok(filtered.data.every(row => row.layer_brand === brand));
        const legacy = await rpc(account, 'get_layer_for_card_mode_v1', { ...params, ...(before ? { p_brand: brand } : {}) });
        if (!before) {
          assert.deepEqual(legacy.data, dated.data, 'Compatibility and dated selectors must match');
          if (p_mode === defaultMode) {
            const embeddedId = chosen?.fragrance_id ?? chosen?.layer_fragrance_id;
            assert.equal(embeddedId ?? null, dated.data[0]?.layer_fragrance_id ?? null);
            assert.deepEqual(layer(chosen) ?? null, layer(dated.data[0]) ?? null,
              'Embedded ratio, placement and spray guidance must match dated Balance');
          }
        }
        report.samples.push({ account: a.label, ...common, anchor, p_mode, defaultMode,
          queueCount: queue.data.length, oracleMs: oracle.ms, datedMs: dated.ms, repeatMs: repeat.ms,
          embedded: layer(chosen), dated: layer(dated.data[0]), filtered: layer(filtered.data[0]),
          datedBrand: dated.data[0]?.layer_brand, legacy: layer(legacy.data[0]), legacyMs: legacy.ms,
        });
      }
      if (fullInventory) {
        assert.ok(!before, 'Inventory equality is a verification gate, not a fabricated baseline.');
        const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
        const input = `WITH inputs AS (
            SELECT e.user_id, e.representative_fragrance_id AS anchor, m.mode
            FROM private.recommendation_eligible_items_v1 e
            CROSS JOIN unnest(ARRAY['balance','bold','smooth','wild']) m(mode)
            WHERE e.user_id=${quote(a.id)}::uuid
          )
          SELECT jsonb_build_object('compared',count(*),'noMatch',count(*) FILTER (WHERE x.layer_fragrance_id IS NULL),
            'mismatches',count(*) FILTER (WHERE to_jsonb(x) IS DISTINCT FROM to_jsonb(y)),
            'differences',coalesce(jsonb_agg(jsonb_build_object('anchor',i.anchor,'mode',i.mode,'dated',to_jsonb(x),
              'compatibility',to_jsonb(y))) FILTER (WHERE to_jsonb(x) IS DISTINCT FROM to_jsonb(y)),'[]'::jsonb),
            'outOfInventory',count(*) FILTER (WHERE x.layer_fragrance_id IS NOT NULL
              AND NOT private.is_recommendation_wearable_v1(i.user_id,x.layer_fragrance_id)))
          FROM inputs i
          LEFT JOIN LATERAL public.get_layer_for_card_mode_v2(i.user_id,i.anchor,i.mode,${quote(p_context)},
            ${p_temperature},NULL,${quote(p_wear_date)}) x ON true
          LEFT JOIN LATERAL public.get_layer_for_card_mode_v1(i.user_id,i.anchor,i.mode,${quote(p_context)},
            ${p_temperature},NULL,${quote(p_wear_date)}) y ON true;`;
        const result = docker(['exec','-i',DB,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],
          { input, timeout:135_000 });
        const coverage = JSON.parse(result);
        (report.inventory ??= []).push({account:a.label,...common,...coverage});
        assert.ok(coverage.compared >= queue.data.length * modes.length);
        assert.deepEqual([coverage.mismatches,coverage.outOfInventory],[0,0]);
      }
    }
  }
  report.assertions.push('Matched input, deterministic repeat, explicit brand constraint; signed-in API sessions for both fixture accounts');
} catch (e) {
  report.failure = e.message;
  throw e;
} finally {
  writeFileSync(file, JSON.stringify(report, null, 2));
  console.log(file);
}
