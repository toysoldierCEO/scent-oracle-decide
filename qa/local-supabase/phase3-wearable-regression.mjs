import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { DB, STATE, docker, localSql } from './runtime.mjs';

assert.ok(process.argv.includes('--verify'));
const report = { environment: 'isolated', rollbackOnly: true };
const evidence = STATE + '/evidence/phase3-wearable-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
const q = value => "'" + String(value).replaceAll("'", "''") + "'";
const uuid = value => q(value) + '::uuid';
const sql = query => JSON.parse(localSql(query));
const snapshot = () => sql(`SELECT jsonb_build_array(${['wear_events','layer_wear_events',
  'user_collection','user_collection_truth_cache_v1','layer_recommendation_feedback_v1',
  'daily_layer_wear_memory_v1','fragrances','fragrance_canonical_aliases_v1'].map(t =>
  `(SELECT jsonb_build_array(count(*), md5(string_agg(md5(to_jsonb(t)::text), '' ORDER BY md5(to_jsonb(t)::text)))) FROM public.${t} t)`).join(',')});`);
const before = snapshot();

try {
  const accounts = JSON.parse(readFileSync(STATE + '/accounts.private.json'));
  assert.deepEqual(accounts.map(a => a.label).sort(), ['A', 'B']);
  const [a,b] = ['A','B'].map(label => accounts.find(account => account.label === label));
  for (const account of [a,b]) {
    assert.match(account.id, /^[a-f\d-]{36}$/);
    assert.equal(localSql('SELECT synthetic FROM qa.accounts WHERE user_id=' + uuid(account.id)), 't');
  }
  const [anchor, companion] = sql(`SELECT jsonb_agg(id) FROM (
    SELECT e.representative_fragrance_id AS id FROM private.recommendation_eligible_items_v1 e
    WHERE e.user_id IN (${uuid(a.id)}, ${uuid(b.id)})
    GROUP BY 1 HAVING count(DISTINCT e.user_id)=2 ORDER BY 1 LIMIT 2
  ) s;`);
  const [rock, brume] = ['Pacific Rock Moss','Sienna Brume'].map(name =>
    localSql('SELECT id FROM public.fragrances WHERE name=' + q(name)));
  for (const id of [anchor,companion,rock,brume]) assert.match(id, /^[a-f\d-]{36}$/);

  const [alias, invalid, liked, retired, disliked, review, feedbackKey] = Array.from({length:7}, () => randomUUID());
  const u = uuid(a.id), v = uuid(b.id), x = uuid(anchor), y = uuid(companion), z = uuid(alias);
  const fixtureDate = '2026-09-20', secondDate = '2026-09-21';
  const claims = account => q(JSON.stringify({role:'authenticated',sub:account.id}));
  const requireState = (label, expr) => `DO $check$ BEGIN
    IF (${expr}) IS NOT TRUE THEN RAISE EXCEPTION 'QA assertion failed: %', ${q(label)}; END IF;
    END $check$; SELECT jsonb_build_object('passed',${q(label)});`;
  const scores = (owner, scent, mode, date, brand = 'NULL') =>
    `private.get_layer_mode_candidate_scores_v1(${owner},${scent},${q(mode)},'daily',72,${brand},${q(date)},'{}',NULL)`;
  const reject = (label, owner, lead, layer = 'NULL') => `DO $check$ BEGIN
    BEGIN PERFORM public.accept_oracle_selection_v1(${owner},${lead},${layer},'daily',${q(secondDate)});
      RAISE EXCEPTION 'QA acceptance should reject: %', ${q(label)};
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
    END $check$; SELECT jsonb_build_object('passed',${q(label)});`;
  const submit = (type, key) => `public.submit_layer_recommendation_feedback_v1(
    p_user => ${u}, p_feedback_type => ${q(type)}, p_anchor_fragrance_id => ${x},
    p_companion_fragrance_id => ${z}, p_layer_mode => 'balance', p_context => 'daily',
    p_wear_date => ${q(fixtureDate)}, p_idempotency_key => ${uuid(key)})`;
  const roles = `
    SET SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claims = ${claims(a)};
  `;
  const statements = `BEGIN;
    INSERT INTO public.fragrances(id,name,brand,concentration,match_key)
      SELECT ${z},'QA phase3 reviewed alias',f.brand,f.concentration,${q(alias)} FROM public.fragrances f WHERE f.id=${y};
    INSERT INTO public.fragrances(id,name,brand,concentration,match_key)
      VALUES ${[[invalid,'nonowned'],[liked,'liked'],[retired,'retired'],[disliked,'disliked']].map(([id,name]) =>
      `(${uuid(id)},${q('QA phase3 '+name)},'QA fixture','EDP',${q(id)})`).join(',')};
    INSERT INTO public.fragrance_canonical_identity_reviews_v1(id,canonical_identity_key,decision_status,reviewed_fragrance_ids,canonical_fragrance_id,actor_label)
      VALUES(${uuid(review)},${q(review)},'canonical_selected',ARRAY[${y},${z}],${y},'isolated-fixture');
    INSERT INTO public.fragrance_canonical_aliases_v1(canonical_identity_key,decision_review_id,canonical_fragrance_id,alias_fragrance_id,alias_status,actor_label)
      VALUES(${q(review)},${uuid(review)},${y},${z},'active','isolated-fixture');
    INSERT INTO public.user_collection(user_id,fragrance_id,status) VALUES
      (${u},${uuid(liked)},'liked'), (${u},${uuid(retired)},'owned'),(${u},${uuid(disliked)},'disliked'),
      (${u},${uuid(rock)},'owned'),(${u},${uuid(brume)},'owned')
      ON CONFLICT(user_id,fragrance_id) DO NOTHING;
    INSERT INTO public.user_fragrance_retirement_preferences_v1(user_id,fragrance_id,retired)
      VALUES(${u},${uuid(retired)},true);
    ${requireState('reviewed alias resolves to existing wearable without adding ownership',
      `private.is_recommendation_wearable_v1(${u},${z})
        AND NOT EXISTS(SELECT 1 FROM public.user_collection WHERE user_id=${u} AND fragrance_id=${z})`)}
    ${requireState('real cross-brand catalog candidates qualify with no new scoring or exclusions',
      `EXISTS (SELECT 1 FROM ${scores(u,x,'balance',fixtureDate)} s
        WHERE s.layer_fragrance_id IN (${uuid(rock)},${uuid(brume)})
          AND s.quality_floor_met AND NOT s.layer_dominates_anchor
          AND (public.resolve_layer_spray_pattern_v1(${x},s.layer_fragrance_id,'daily','balance')->>'is_layer_allowed')::boolean IS NOT FALSE)`)}
    SELECT jsonb_build_object('crossBrand',jsonb_agg(jsonb_build_object('id',s.layer_fragrance_id,'name',s.layer_name,
      'brand',s.layer_brand,'score',s.final_score,'floor',s.quality_floor)))
      FROM ${scores(u,x,'balance',fixtureDate)} s
      WHERE s.layer_fragrance_id IN (${uuid(rock)},${uuid(brume)}) AND s.quality_floor_met AND NOT s.layer_dominates_anchor;
    ${requireState('explicit Alexandria filter restricts companions, not ownership',
      `NOT EXISTS (SELECT 1 FROM ${scores(u,x,'balance',fixtureDate,q('Alexandria Fragrances'))}
        WHERE layer_brand <> 'Alexandria Fragrances')`)}
    ${requireState('both accounts have the candidate before feedback',
      `EXISTS (SELECT 1 FROM ${scores(u,x,'balance',fixtureDate)} WHERE layer_fragrance_id=${y})
        AND EXISTS (SELECT 1 FROM ${scores(v,x,'balance',fixtureDate)} WHERE layer_fragrance_id=${y})
        AND EXISTS (SELECT 1 FROM ${scores(u,y,'smooth',secondDate)} WHERE layer_fragrance_id=${x})`)}
    ${roles}
    ${reject('non-owned anchor',u,uuid(invalid))}
    ${reject('liked-only anchor',u,uuid(liked))}
    ${reject('retired anchor',u,uuid(retired))}
    ${reject('disliked anchor',u,uuid(disliked))}
    ${reject('non-owned companion',u,x,uuid(invalid))}
    ${reject('liked-only companion',u,x,uuid(liked))}
    ${reject('retired companion',u,x,uuid(retired))}
    ${reject('disliked companion',u,x,uuid(disliked))}
    ${reject('self pair',u,x,x)}
    ${reject('canonical self pair',u,y,z)}
    ${requireState('owned Solo acceptance logs no companion',
       `(public.accept_oracle_selection_v1(${u},${x},NULL,'daily',${q(fixtureDate)})->>'main_logged')::boolean`)}
    ${requireState('owned Layered accepts the reviewed alias',
       `(public.accept_oracle_selection_v1(${u},${x},${z},'daily',${q(fixtureDate)})#>>'{layer,logged}')::boolean`)}
    ${requireState('duplicate exact Layered retry does not insert',
       `NOT (public.accept_oracle_selection_v1(${u},${x},${z},'daily',${q(fixtureDate)})#>>'{layer,logged}')::boolean`)}
    SELECT ${submit('too_strong',randomUUID())};
    SELECT ${submit('too_weak',randomUUID())};
    RESET SESSION AUTHORIZATION;
    ${requireState('application feedback is not a permanent reverse ban',
      `EXISTS (SELECT 1 FROM ${scores(u,y,'smooth',secondDate)} WHERE layer_fragrance_id=${x})`)}
    ${requireState('application feedback is not a permanent forward ban',
      `EXISTS (SELECT 1 FROM ${scores(u,x,'balance',secondDate)} WHERE layer_fragrance_id=${y})`)}
    ${roles}
    SELECT ${submit('doesnt_work',feedbackKey)};
    SELECT ${submit('doesnt_work',feedbackKey)};
    RESET SESSION AUTHORIZATION;
    ${requireState('one retry-safe hard feedback row',
       `(SELECT count(*) FROM public.layer_recommendation_feedback_v1
        WHERE user_id=${u} AND idempotency_key=${uuid(feedbackKey)})=1`)}
    ${['balance','bold','smooth','wild'].map(mode => requireState('stored hard exclusion forward and reverse ' + mode,
       `NOT EXISTS (SELECT 1 FROM ${scores(u,x,mode,secondDate)} WHERE layer_fragrance_id=${y})
        AND NOT EXISTS (SELECT 1 FROM ${scores(u,y,mode,secondDate)} WHERE layer_fragrance_id=${x})`)).join('\n')}
    ${requireState('other account is unaffected in both directions',
       `EXISTS (SELECT 1 FROM ${scores(v,x,'balance',secondDate)} WHERE layer_fragrance_id=${y})
        AND EXISTS (SELECT 1 FROM ${scores(v,y,'balance',secondDate)} WHERE layer_fragrance_id=${x})`)}
    ${requireState('cannot fall back to a hard rejection when all other candidates are excluded',
       `NOT EXISTS (SELECT 1 FROM public.get_layer_for_card_mode_v2(${u},${x},'balance','daily',72,NULL,${q(secondDate)},
         ARRAY(SELECT representative_fragrance_id FROM private.recommendation_eligible_items_v1
           WHERE user_id=${u} AND representative_fragrance_id<>${y})))`)}
    ${requireState('no acceptance-created possession and no invalid-date observations',
       `NOT EXISTS(SELECT 1 FROM public.user_collection WHERE user_id=${u} AND fragrance_id IN (${z},${uuid(invalid)}))
        AND EXISTS (SELECT 1 FROM public.user_collection WHERE user_id=${u} AND fragrance_id=${uuid(liked)} AND status='liked')
        AND NOT EXISTS(SELECT 1 FROM public.wear_events WHERE user_id=${u} AND wear_date=${q(secondDate)})
        AND (SELECT count(*) FROM public.layer_wear_events WHERE user_id=${u} AND wear_date=${q(fixtureDate)})=1`)}
    ROLLBACK;`;
  const output = docker(['exec','-i',DB,'sh','-c',
    'export PGPASSWORD="$POSTGRES_PASSWORD"; exec psql -X -q -At -v ON_ERROR_STOP=1 -U supabase_admin -d postgres'],
  { input:statements });
  report.results = output.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
  report.pass = true;
} catch (error) {
  report.failure = error.stderr ?? error.message;
  throw error;
} finally {
  report.protectedCountsAndDigestsUnchanged = JSON.stringify(snapshot()) === JSON.stringify(before);
  writeFileSync(evidence, JSON.stringify(report, null, 2));
  console.log(evidence);
  assert.equal(report.protectedCountsAndDigestsUnchanged, true);
}
