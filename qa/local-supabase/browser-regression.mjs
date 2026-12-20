import { chromium, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { API, STATE, PROJECT, localSql, assertIsolatedContainers } from './runtime.mjs';

const UI = 'http://127.0.0.1:4190';
const dateParts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
}).formatToParts(new Date()).map(p => [p.type, p.value]));
const clockDate = process.env.VESPER_QA_BROWSER_DATE;
const DATE = clockDate ?? `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
const CONTEXT = 'daily';
const OUT = `${STATE}/evidence/browser/${new Date().toISOString().replace(/[:.]/g, '-')}`;
const RUN = process.argv.includes('--run');
const FRESH_ONLY = process.argv.includes('--fresh-only');
const AUTHORIZATION_ONLY = process.argv.includes('--authorization-only');
const PLANNER_PROBE = process.argv.includes('--planner-probe');
const PLANNER_BASELINE = process.argv.includes('--planner-baseline');
const MODE_TIMINGS_ONLY = process.argv.includes('--mode-timings-only');
const CROSS_DEVICE_FEEDBACK = process.argv.includes('--cross-device-feedback');
if (MODE_TIMINGS_ONLY && RUN) throw new Error('Mode timings must not enable observation writes.');
if (CROSS_DEVICE_FEEDBACK && (!RUN || !FRESH_ONLY || PLANNER_PROBE || AUTHORIZATION_ONLY)) {
  throw new Error('Use cross-device feedback only on an unused synthetic date.');
}
if (PLANNER_PROBE && (!RUN || !FRESH_ONLY || AUTHORIZATION_ONLY)) throw new Error('Use --planner-probe with --run --fresh-only.');
const FEEDBACK_RETRY_ONLY = process.argv.includes('--feedback-retry-only');
const DELAY_FEEDBACK_REHYDRATION = process.argv.includes('--delay-feedback-rehydration');
const CHECK_STALE_FEEDBACK = process.argv.includes('--check-stale-feedback');
if (AUTHORIZATION_ONLY && (!RUN || !FRESH_ONLY)) throw new Error('Use --authorization-only with --run --fresh-only.');
if ((FEEDBACK_RETRY_ONLY || DELAY_FEEDBACK_REHYDRATION || CHECK_STALE_FEEDBACK) && (!RUN || !FRESH_ONLY || AUTHORIZATION_ONLY)) {
  throw new Error('Use feedback retry options with --run --fresh-only, not --authorization-only.');
}
if (clockDate && (!FRESH_ONLY || !/^\d{4}-\d{2}-\d{2}$/.test(clockDate)
    || new Date(clockDate + 'T12:00:00Z').toISOString().slice(0, 10) !== clockDate)) {
  throw new Error('Use an ISO synthetic browser date only with --fresh-only.');
}
const accounts = JSON.parse(readFileSync(`${STATE}/accounts.private.json`, 'utf8'));
if (accounts.length !== 2 || accounts.some(a => !a.ready || !/^[a-f0-9-]{36}$/.test(a.id))) {
  throw new Error('The two isolated local fixture accounts must be ready.');
}
assertIsolatedContainers();
if (localSql(`SELECT synthetic FROM qa.environment WHERE project='${PROJECT}';`) !== 't') {
  throw new Error('Missing synthetic-only local environment marker.');
}
mkdirSync(OUT, { recursive: true });

function sanitize(value) {
  let text = typeof value === 'string' ? value : JSON.stringify(value);
  for (const account of accounts) {
    text = text.replaceAll(account.password, '[redacted-local-password]').replaceAll(account.email, `[local-account-${account.label}]`);
  }
  return text.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted-token]');
}
const evidence = {
  environment: PROJECT, ui: UI, api: API, date: DATE, context: CONTEXT,
  synthetic: true, sensoryObservations: false, startedAt: new Date().toISOString(),
  controlledBrowserDate: clockDate ?? null,
  feedbackRetryOnly: FEEDBACK_RETRY_ONLY,
  delayedFeedbackRehydration: DELAY_FEEDBACK_REHYDRATION,
  method: 'Real Playwright public DOM interactions and local authenticated RPCs; no React-state injection or stubbed RPC success.',
  viewport: { width: 390, height: 844 }, accounts: accounts.map(({ label, id, ownedCount }) => ({ label, id, ownedCount })),
  checks: [], rpc: [], errors: [], blockedExternal: [], screenshots: [],
  modeTimings: [],
  sourceIdentity: {
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    frontendSha256: Object.fromEntries([
      'src/pages/OdaraScreen.tsx', 'src/pages/Index.tsx', 'src/lib/wearAcceptance.ts',
      'src/lib/observationActionLedger.ts', 'src/lib/odara-client.ts', 'src/lib/odara-backend-config.ts',
    ].map(path => [path, createHash('sha256').update(readFileSync(path)).digest('hex')])),
  },
};
const safeFields = new Set(['p_user','p_user_id','p_fragrance_id','p_layer_fragrance_id','p_anchor_fragrance_id',
  'p_companion_fragrance_id','p_lead_fragrance_id','p_accent_fragrance_id','p_wear_date','p_context','p_mode',
  'p_layer_mode','p_ratio_label','p_anchor_sprays','p_companion_sprays','p_feedback_type','p_idempotency_key',
  'p_exclude_fragrance_ids','p_temperature','p_brand','p_acceptance_source','p_recommendation_identity']);

const quotedUsers = accounts.map(a => `'${a.id}'::uuid`).join(',');
function counts(account) {
  return JSON.parse(localSql(`SELECT jsonb_build_object(${[
    ['wear_events','context'],['layer_wear_events','context'],['daily_layer_wear_memory_v1','context_key'],['layer_recommendation_feedback_v1','context_key'],
  ].map(([table,column]) => `'${table}',(SELECT count(*) FROM public.${table} WHERE user_id='${account.id}'::uuid AND wear_date='${DATE}' AND ${column}='${CONTEXT}')`).join(',')});`));
}
evidence.identity = accounts.map(a => ({ label:a.label, userId:a.id,
  ...JSON.parse(localSql(`SELECT jsonb_build_object('raw',(SELECT count(*) FROM public.user_collection WHERE user_id='${a.id}'),
    'effective',(SELECT count(*) FROM public.user_collection_effective_items_v2 WHERE user_id='${a.id}'),
    'eligible',(SELECT count(*) FROM private.recommendation_eligible_items_v1 WHERE user_id='${a.id}'));`)) }));
if (evidence.identity.some(i => i.raw !== accounts.find(a=>a.id===i.userId).ownedCount || i.eligible < 7)) throw new Error('Unexpected synthetic QA collection identity/scale.');
if (RUN) {
  evidence.setup = { filter:{users:accounts.map(a=>a.id),date:DATE,context:CONTEXT,syntheticOnly:true}, before:accounts.map(a=>({label:a.label,...counts(a)})) };
  if (FRESH_ONLY) {
    const canStart = evidence.setup.before.every(({ label, ...tableCounts }) => Object.values(tableCounts).every(n => n === 0))
      && localSql(`SELECT count(*) FROM public.odara_signed_in_day_memory
        WHERE user_id IN(${quotedUsers}) AND date_key='${DATE}' AND context_key='${CONTEXT}';`) === '0';
    if (!canStart) throw new Error('Fresh-only QA date is occupied. Existing records were preserved.');
    evidence.setup.didReset = false;
  } else {
    const reset = [];
    for (const [table,column] of [['wear_events','context'],['layer_wear_events','context'],['daily_layer_wear_memory_v1','context_key'],['layer_recommendation_feedback_v1','context_key']]) {
      reset.push(`DELETE FROM qa.synthetic_observations q USING public.${table} t WHERE q.table_name='${table}' AND q.record_id=t.id AND t.user_id IN(${quotedUsers}) AND t.wear_date='${DATE}' AND t.${column}='${CONTEXT}';`);
      reset.push(`DELETE FROM public.${table} WHERE user_id IN(${quotedUsers}) AND wear_date='${DATE}' AND ${column}='${CONTEXT}';`);
    }
    reset.push(`DELETE FROM public.odara_signed_in_day_memory WHERE user_id IN(${quotedUsers}) AND date_key='${DATE}' AND context_key='${CONTEXT}';`);
    localSql(`BEGIN; ${reset.join('\n')} COMMIT;`);
  }
  evidence.setup.after = accounts.map(a=>({label:a.label,...counts(a)}));
}
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: evidence.viewport, isMobile: true, hasTouch: true, timezoneId: 'America/New_York',
  deviceScaleFactor: 1, serviceWorkers: 'block' });
await context.route('**/*', async route => {
  const url = new URL(route.request().url());
  if (url.origin === UI || url.origin === API) return route.continue();
  evidence.blockedExternal.push({ origin: url.origin, path: url.pathname, method: route.request().method() });
  return route.abort('blockedbyclient');
});
const page = await context.newPage();
const plannerRequests = [];
let plannerReadMode = 'abort';
let releasePlannerRead;
if (PLANNER_PROBE) {
  const target = new Date(DATE + 'T12:00:00Z');
  target.setUTCDate(target.getUTCDate() + 1);
  const targetDate = target.toISOString().slice(0,10);
  const catalogIds = JSON.parse(localSql('SELECT jsonb_agg(id) FROM public.fragrances;'));
  await context.route(API + '/rest/v1/rpc/get_signed_in_card_contract_v7', async route => {
    if (route.request().postDataJSON()?.p_wear_date !== targetDate) return route.fallback();
    // Exercise the real dated layer-read branch by omitting the optional fast seed.
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const result = await response.json();
    await route.fulfill({ response, json:{...result, layer:null, layer_modes:null, seeded_balance_mode:null} });
  });
  await context.route(API + '/rest/v1/rpc/get_layer_for_card_mode_v2', async route => {
    const params = route.request().postDataJSON();
    const date = params.p_wear_date;
    if (!params.p_user || date !== targetDate) return route.fallback();
    const mode = plannerReadMode;
    const entry = { date, status:mode === 'abort' ? 'aborted' : mode, anchor:params.p_fragrance_id, user:params.p_user, context:params.p_context };
    plannerRequests.push(entry);
    if (mode === 'abort') {
      plannerReadMode = 'real';
      return route.abort('failed');
    }
    if (mode === 'empty' || mode === 'held') {
      if (mode === 'held') plannerReadMode = 'real';
      const response = await route.fetch({postData:{...params,p_exclude_fragrance_ids:catalogIds}});
      entry.http = response.status();
      const body = await response.json();
      entry.rows = Array.isArray(body) ? body.length : null;
      if (mode === 'held') {
        const gate = Promise.withResolvers();
        releasePlannerRead = gate.resolve;
        await gate.promise;
      }
      try { await route.fulfill({response}); entry.delivered = true; }
      catch { entry.delivered = false; }
      return;
    }
    return route.fallback();
  });
}
if (clockDate) await page.clock.setFixedTime(new Date(clockDate + 'T16:00:00Z'));
page.setDefaultTimeout(20_000);
page.on('pageerror', error => evidence.errors.push({ category: 'pageerror', message: sanitize(error.message) }));
page.on('console', message => {
  if (['error','warning'].includes(message.type())) evidence.errors.push({ category: message.type(), message: sanitize(message.text()) });
});
const requestRows = new WeakMap();
page.on('request', request => {
  const url = new URL(request.url());
  if (url.origin !== API || !url.pathname.startsWith('/rest/v1/rpc/')) return;
  let params = {}; try { params=request.postDataJSON()??{}; } catch {}
  const row = { rpc:url.pathname.split('/').pop(), status:null, startedAt:new Date().toISOString(), startedMs:performance.now(),
    params:Object.fromEntries(Object.entries(params).filter(([key])=>safeFields.has(key))) };
  if (MODE_TIMINGS_ONLY) row.dispatchMs = row.startedMs;
  if (row.rpc === 'submit_layer_recommendation_feedback_v1') {
    row.transportSha256 = createHash('sha256').update(request.postData() ?? '').digest('hex');
  }
  requestRows.set(request,row); evidence.rpc.push(row);
});
page.on('requestfinished', request=>{
  const row=requestRows.get(request); if(row) { row.elapsedMs=performance.now()-row.startedMs; delete row.startedMs; }
});
page.on('requestfailed', request=>{
  const row=requestRows.get(request); if(row) { row.elapsedMs=performance.now()-row.startedMs; row.transportFailure=request.failure()?.errorText; delete row.startedMs; }
});
page.on('response', async response => {
  const request = response.request();
  const url = new URL(response.url());
  if (response.status() >= 400 && [UI, API].includes(url.origin) && !url.pathname.startsWith('/rest/v1/rpc/')) {
    const entry = { category: 'http-error', path: url.pathname, status: response.status() };
    try { const body = await response.json(); entry.code = body.code; entry.message = sanitize(body.message ?? ''); } catch { /* Asset response. */ }
    evidence.errors.push(entry);
  }
  if (url.origin !== API || !url.pathname.startsWith('/rest/v1/rpc/')) return;
  const row=requestRows.get(request); if(!row)return; row.status=response.status();
  if (!response.ok()) {
    try { const body = await response.json(); row.error = { code: body.code, message: sanitize(body.message ?? '') }; } catch { /* No JSON error. */ }
  }
});

function snapshot(name) {
  const path = `${OUT}/${name}.png`;
  evidence.screenshots.push(path);
  return page.screenshot({ path, fullPage: true, animations: 'disabled' });
}
async function signIn(label) {
  const account = accounts.find(a => a.label === label);
  await page.getByPlaceholder('Email', { exact: true }).fill(account.email);
  await page.getByPlaceholder('Password', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  try { await expect(page.locator('[data-wear-mode-toggle]')).toBeVisible({ timeout: 12000 }); } catch { evidence.checks.push({check:'Fresh sign-in loading recovery',status:'WARN',detail:'Initial requests completed but the existing oracle effect remained loading; one actual reload was required.'}); await snapshot('fresh-sign-in-loading'); await page.reload({waitUntil:'domcontentloaded'}); await expect(page.locator('[data-wear-mode-toggle]')).toBeVisible({timeout:30000}); }
  await expect.poll(() => evidence.rpc.some(r => (r.params.p_user ?? r.params.p_user_id) === account.id)).toBe(true);
  evidence.checks.push({ check: `public DOM sign-in ${label}`, status: 'PASS', userId: account.id });
}
const heroShell = () => page.locator('[data-card-footer-shell]').locator('..');
const heroName = () => page.locator('[data-odara-hero-title-button]').innerText();
const layerName = () => page.locator('[data-odara-layer-title-button]').innerText();
const feedbackFallbackModes = ['balance', 'bold', 'smooth'];
async function waitForLayerOutcome(excludedName, {settleFeedbackFallbacks = false} = {}) {
  let outcome;
  await expect.poll(async () => {
    if (await page.locator('[data-layer-no-match]').isVisible()) {
      if (settleFeedbackFallbacks) {
        const modes = await page.locator('[data-mode-chip]').evaluateAll(chips => Object.fromEntries(
          chips.map(chip => [chip.textContent.trim().toLowerCase(), chip.getAttribute('data-mode-status')]),
        ));
        const settled = feedbackFallbackModes.every(mode => modes[mode] === 'no-match');
        const trace = evidence.exhaustionStates ??= [];
        if (JSON.stringify(trace.at(-1)?.modes) !== JSON.stringify(modes)) trace.push({modes, settled});
        if (!settled) return (outcome = null);
      }
      return (outcome = { exhausted:true });
    }
    const title = page.locator('[data-odara-layer-title-button]');
    const name = await title.isVisible() ? await title.textContent() : null;
    outcome = name && name.trim() !== excludedName ? { exhausted:false, name:name.trim() } : null;
    return outcome;
  }).not.toBeNull();
  return outcome;
}
const dayLabel = date => new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(date)
  + ' ' + date.getUTCDate();
async function selectDay(date) {
  await page.getByRole('button', { name: dayLabel(date), exact: true }).click();
  await expect.poll(() => page.locator('#odara-auth-trace').textContent()).toContain(
    '"targetDate":"' + date.toISOString().slice(0, 10) + '"',
  );
}
async function verifyReadSurfaces() {
  const today = await heroName();
  const before = accounts.map(counts);
  const todayKey = new Date(DATE + 'T12:00:00Z');
  const nextKey = new Date(todayKey);
  nextKey.setUTCDate(nextKey.getUTCDate() + 1);
  await selectDay(nextKey);
  await expect(page.locator('[data-odara-hero-title-button]')).toBeVisible();
  const planned = await heroName();
  await selectDay(todayKey);
  await expect(page.locator('[data-odara-hero-title-button]')).toHaveText(today);
  evidence.checks.push({ check: 'Dated planner card and canonical Today restoration', status: 'PASS', today, planned });

  await page.getByRole('button', { name: 'Open menu', exact: true }).click();
  await page.getByRole('button', { name: 'Collection', exact: true }).click();
  await page.getByRole('button', { name: 'Open Karnak Temple profile', exact: true }).click();
  const close = page.getByRole('button', { name: 'Close fragrance detail', exact: true });
  await expect(close).toBeVisible();
  await close.click();
  await page.getByRole('button', { name: "Go to Today's Pick" }).click();
  await expect(page.locator('[data-odara-hero-title-button]')).toHaveText(today);
  expect(accounts.map(counts)).toEqual(before);
  evidence.checks.push({ check: 'Collection and base fragrance detail, with zero observation writes', status: 'PASS' });
}
async function doubleTap() { await heroShell().dblclick({position:{x:10,y:14},delay:80}); }
async function unlock() { if(await page.getByRole('button',{name:'Next',exact:true}).isDisabled()) { await doubleTap(); await expect(page.getByRole('button',{name:'Next',exact:true})).toBeEnabled(); } }
async function expandLayer() {
  if (!await page.locator('[data-layer-ratio-visual]').isVisible()) await page.locator('[data-layer-section]').click({position:{x:8,y:8}});
  await expect(page.locator('[data-layer-ratio-visual]')).toBeVisible();
}
async function mode(mood) {
  const chip=page.locator('[data-mode-chip]').filter({hasText:new RegExp(`^${mood}$`)});
  const before=evidence.rpc.length, start=performance.now(); await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed','true');
  await expect(chip).toHaveAttribute('data-mode-status','available');
  await expect(page.locator('[data-odara-layer-title-button]')).toBeVisible();
  await recordModeTiming(mood, before, start);
}
async function recordModeTiming(mood, before, start) {
  const rendered = performance.now();
  const requests = evidence.rpc.slice(before).filter(r=>r.rpc==='get_layer_for_card_mode_v2'
    && r.params.p_wear_date === DATE && r.params.p_mode === mood);
  evidence.modeTimings.push({mode:mood, elapsedMs:rendered-start, requests:requests.length,
    core: requests.map(r => ({dispatchMs:r.dispatchMs-start, networkMs:r.elapsedMs,
      renderAfterResponseMs:rendered-r.dispatchMs-r.elapsedMs, params:r.params, status:r.status})),
    anchor:await heroName(),companion:await layerName()});
}
async function measureModes() {
  const a = accounts.find(account => account.label === 'A');
  const beforeCounts = counts(a);
  for (let sample=0; sample<3; sample++) {
    if (sample>0) await reloadHome();
    const layered = page.getByRole('button',{name:'Layered',exact:true});
    if (await layered.getAttribute('aria-pressed') === 'true') {
      await page.getByRole('button',{name:'Solo',exact:true}).click();
    }
    const before=evidence.rpc.length, start=performance.now();
    await layered.click();
    await expect(page.locator('[data-mode-chip][aria-pressed="true"]')).toHaveText(/balance/i);
    await expect(page.locator('[data-mode-chip][aria-pressed="true"]')).toHaveAttribute('data-mode-status','available');
    await expect(page.locator('[data-odara-layer-title-button]')).toBeVisible();
    await recordModeTiming('balance', before, start);
    for (const mood of ['bold','smooth','balance','bold','smooth']) await mode(mood);
  }
  expect(counts(a)).toEqual(beforeCounts);
  evidence.checks.push({ check:'Cold and cached mode timings without observation writes', status:'PASS' });
}
async function verifyCrossDeviceFeedback() {
  const a = accounts.find(account => account.label === 'A');
  const before = counts(a);
  await page.getByRole('button',{name:'Layered',exact:true}).click();
  await expect(page.locator('[data-odara-layer-title-button]')).toBeVisible();
  const anchor = await heroName(), rejected = await layerName();
  await expandLayer();
  await page.locator('[data-layer-feedback-button]').click();
  await page.getByRole('menuitem',{name:/^doesn.t work$/i}).click();
  await expect.poll(() => feedbackCalls()[0]?.status).toBe(200);
  const submitted = feedbackCalls()[0].params;
  expect(submitted.p_user).toBe(a.id);
  expect(submitted.p_feedback_type).toBe('doesnt_work');
  await waitForLayerOutcome(rejected);
  const expected = {...before,layer_recommendation_feedback_v1:before.layer_recommendation_feedback_v1+1};
  await waitCounts(a, expected);

  const fresh = await browser.newContext({viewport:evidence.viewport,isMobile:true,hasTouch:true,
    timezoneId:'America/New_York',deviceScaleFactor:1,serviceWorkers:'block'});
  try {
    await fresh.route('**/*', async route => {
      const {origin} = new URL(route.request().url());
      return origin === UI || origin === API ? route.continue() : route.abort('blockedbyclient');
    });
    expect((await fresh.storageState()).origins).toEqual([]);
    const freshPage = await fresh.newPage();
    if (clockDate) await freshPage.clock.setFixedTime(new Date(clockDate + 'T16:00:00Z'));
    const init = await freshPage.goto(UI,{waitUntil:'domcontentloaded'});
    expect(init.headers()['x-vesper-environment']).toBe(PROJECT);
    await freshPage.getByPlaceholder('Email',{exact:true}).fill(a.email);
    await freshPage.getByPlaceholder('Password',{exact:true}).fill(a.password);
    const isCurrentOracle = r => r.url() === API + '/rest/v1/rpc/get_signed_in_card_contract_v7'
      && r.request().postDataJSON()?.p_user_id === a.id
      && r.request().postDataJSON()?.p_wear_date === DATE;
    const oracleRead = freshPage.waitForResponse(isCurrentOracle);
    await freshPage.getByRole('button',{name:'Sign In',exact:true}).click();
    const response = await oracleRead;
    expect(response.ok()).toBe(true);
    const oracle = await response.json();
    expect(oracle.hero.fragrance_id).toBe(submitted.p_anchor_fragrance_id);
    expect(oracle.layer?.fragrance_id).not.toBe(submitted.p_companion_fragrance_id);
    await expect(freshPage.locator('[data-odara-hero-title-button]')).toHaveText(anchor);
    await freshPage.getByRole('button',{name:'Layered',exact:true}).click();
    expect(oracle.layer?.fragrance_id).toBeTruthy();
    await expect(freshPage.locator('[data-odara-layer-title-button]')).toHaveText(oracle.layer.name);
    const receiptCount = await freshPage.evaluate(() =>
      Object.keys(localStorage).filter(key=>key.startsWith('odara.observation-action.v1:')).length);
    expect(receiptCount).toBe(0);
    expect(counts(a)).toEqual(expected);
    evidence.checks.push({check:'Stored Does Not Work survives a fresh authenticated browser profile with no local ledger',
      status:'PASS',anchor,anchorId:oracle.hero.fragrance_id,rejected,rejectedId:submitted.p_companion_fragrance_id,
      rendered:oracle.layer.name,renderedId:oracle.layer.fragrance_id,persistedFeedbackDelta:1});
  } finally {
    await fresh.close();
  }
}
async function restorePair(companion) {
  const seen=[];
  for(let i=0;i<45;i++){
    const current=await layerName(); if(current===companion)return; seen.push(current); await mode('balance');
  }
  throw new Error('Could not restore the same logical pair through public cycling: '+JSON.stringify({companion,seen}));
}
async function accepted(account) {
  const n=evidence.rpc.length;
  await doubleTap();
  await expect.poll(()=>evidence.rpc.slice(n).find(r=>r.rpc==='accept_oracle_selection_v1')?.status).toBe(200);
  await expect(page.getByRole('button',{name:'Next',exact:true})).toBeDisabled();
  return evidence.rpc.slice(n).find(r=>r.rpc==='accept_oracle_selection_v1');
}
async function waitCounts(account, expected) { await expect.poll(()=>counts(account)).toEqual(expected); }
function dropCommittedResponse(rpc) {
  const proof={rpc,kind:'real backend commit then intentionally dropped response; no success stub'};
  context.route(`${API}/rest/v1/rpc/${rpc}`,async route=>{
    const response=await route.fetch({maxRedirects:0}); proof.backendStatus=response.status();
    await route.abort('failed');
  },{times:1});
  return proof;
}
async function savedLock(account) {
  await expect.poll(()=>localSql(`SELECT state_json->>'lockState' FROM public.odara_signed_in_day_memory WHERE user_id='${account.id}' AND date_key='${DATE}' AND context_key='${CONTEXT}';`)).toBe('locked');
}
async function relockDuringCommittedUnlock(account, original) {
  const endpoint = url => url.origin === API && url.pathname === '/rest/v1/odara_signed_in_day_memory';
  const hold = Promise.withResolvers();
  const proof = evidence.lockRace = { deleteStatus: null, committedBeforeRelock: false, relockedBeforeResponse: false };
  const waitForDelete = async route => {
    const url = new URL(route.request().url());
    if (route.request().method() !== 'DELETE'
      || url.searchParams.get('user_id') !== 'eq.' + account.id
      || url.searchParams.get('context_key') !== 'eq.' + CONTEXT
      || !url.searchParams.get('date_key')?.includes(DATE)) return route.fallback();
    const response = await route.fetch({maxRedirects:0});
    proof.deleteStatus = response.status();
    await hold.promise;
    await route.fulfill({response});
  };
  await context.route(endpoint, waitForDelete);
  try {
    await unlock();
    await expect.poll(() => proof.deleteStatus).toBe(204);
    expect(localSql(`SELECT count(*) FROM public.odara_signed_in_day_memory
      WHERE user_id='${account.id}' AND date_key='${DATE}' AND context_key='${CONTEXT}';`)).toBe('0');
    proof.committedBeforeRelock = true;
    const relock = await accepted(account);
    expect(relock.params).toEqual(original.params);
    proof.relockedBeforeResponse = true;
  } finally {
    hold.resolve();
    await context.unroute(endpoint, waitForDelete);
  }
  await savedLock(account);
  proof.persistedAfterResponse = true;
}
async function reloadHome() { await page.reload({waitUntil:'domcontentloaded'}); await expect(page.locator('[data-wear-mode-toggle]')).toBeVisible(); }
async function restoreFeedbackAnchor(anchor) {
  const hero = page.locator('[data-odara-hero-title-button]');
  await expect(hero).toBeVisible();
  await expect(page.getByRole('button',{name:'Next',exact:true})).toBeEnabled();
  const reloadedAnchor = await hero.textContent();
  if (reloadedAnchor?.trim() !== anchor) {
    await page.getByRole('button',{name:'Open search',exact:true}).click();
    await page.getByPlaceholder('Search fragrances, notes, accords…').fill(anchor);
    await page.getByRole('button',{name:new RegExp('^Add ' + RegExp.escape(anchor) + ' to ')}).click();
    await expect(hero).toHaveText(anchor);
    const close = page.getByRole('button',{name:'Close search',exact:true});
    if (await close.isVisible()) await close.click();
  }
  await expect(hero).toHaveText(anchor);
  return reloadedAnchor?.trim();
}
async function feedback() {
  await page.locator('[data-layer-feedback-button]').click();
  await page.locator('[data-layer-feedback-option="Too weak"]').click();
}
async function captureFeedback(label, account) {
  const prefix = 'odara.observation-action.v1:' + encodeURIComponent(account.id) + ':layer-feedback:' + encodeURIComponent(API) + ':';
  const snapshot = await page.evaluate(({ prefix, date, context }) => {
    const text = selector => document.querySelector(selector)?.textContent?.trim() ?? null;
    const receipts = Object.keys(localStorage).filter(key => key.startsWith(prefix)).map(key => JSON.parse(localStorage.getItem(key)))
      .filter(r => r.params.p_wear_date === date && r.params.p_context === context)
      .map(r => ({ state: r.state, key: r.idempotencyKey, payload: r.payloadSignature, backend: r.backendScope, user: r.userId,
        anchor: r.params.p_anchor_fragrance_id, companion: r.params.p_companion_fragrance_id, mode: r.params.p_layer_mode,
        date: r.params.p_wear_date, context: r.params.p_context }));
    return { hero: text('[data-odara-hero-title-button]'), companion: text('[data-odara-layer-title-button]'),
      mood: text('[data-mode-chip][aria-pressed="true"]'), error: text('[data-layer-feedback-error]'), receipts };
  }, { prefix, date: DATE, context: CONTEXT });
  const state = { label, ...snapshot, calls: feedbackCalls().length };
  (evidence.feedbackStates ??= []).push(state);
  return state;
}
const feedbackCalls = () => evidence.rpc.filter(r => r.rpc === 'submit_layer_recommendation_feedback_v1');

async function reloadForFeedback(account) {
  if (!DELAY_FEEDBACK_REHYDRATION) return reloadHome();
  const dayMemory = url => url.origin === API && url.pathname === '/rest/v1/odara_signed_in_day_memory'
    && url.searchParams.has('date_key');
  let received = false;
  const { promise: hold, resolve: release } = Promise.withResolvers();
  const routeHandler = async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch({maxRedirects:0});
    received = true;
    await hold;
    await route.fulfill({ response });
  };
  await context.route(dayMemory, routeHandler);
  try {
    await page.reload({waitUntil:'domcontentloaded'});
    await expect.poll(() => received).toBe(true);
    const state = await captureFeedback('reload with day-memory response held', account);
    expect(state.calls).toBe(1);
    expect(state.receipts).toHaveLength(1);
    expect(state.receipts[0].state).toBe('pending');
  } finally {
    release();
    await context.unroute(dayMemory, routeHandler);
  }
  await expect(page.locator('[data-wear-mode-toggle]')).toBeVisible();
}
async function signOut() {
  await page.getByRole('button',{name:'Open menu',exact:true}).click();
  await page.getByRole('button',{name:'Sign out',exact:true}).click();
  await expect(page.getByPlaceholder('Email',{exact:true})).toBeVisible();
}
async function verifyPlannerReadFailure() {
  const a = accounts.find(a => a.label === 'A');
  const before = accounts.map(counts);
  await expect.poll(() => plannerRequests.some(r => r.status === 'aborted')).toBe(true);
  const failed = plannerRequests.find(r => r.status === 'aborted');
  expect(failed.user).toBe(a.id);
  await selectDay(new Date(failed.date + 'T12:00:00Z'));
  await expect(page.locator('[data-odara-hero-title-button]')).toBeVisible();
  evidence.plannerRequests = plannerRequests;
  if (PLANNER_BASELINE) {
    await expect(page.locator('[data-weekly-planner-error]')).toHaveCount(0);
    evidence.checks.push({check:'Baseline planner ignores layer transport failure and renders an ordinary day',status:'PASS',failed});
  } else {
    const error = page.locator('[data-weekly-planner-error]');
    await expect(error).toBeVisible();
    await expect(page.locator('[data-layer-no-match]')).toHaveCount(0);
    const previousReads = plannerRequests.length;
    await error.getByRole('button',{name:'Retry planner'}).click();
    await expect.poll(() => plannerRequests.slice(previousReads).some(r => r.date === failed.date && r.status === 'real')).toBe(true);
    await expect(error).toBeHidden();
    await expect(page.locator('[data-odara-hero-title-button]')).toBeVisible();
    evidence.checks.push({check:'Planner failure preserves hero and retries the real date-scoped request',status:'PASS',failed});

    const date = new Date(failed.date + 'T12:00:00Z');
    plannerReadMode = 'empty';
    await reloadHome();
    await selectDay(date);
    await page.getByRole('button',{name:'Layered',exact:true}).click();
    await expect(page.locator('[data-layer-no-match]')).toBeVisible();
    await expect(error).toHaveCount(0);
    expect(plannerRequests.some(r => r.status === 'empty' && r.http === 200 && r.rows === 0)).toBe(true);
    evidence.checks.push({check:'A successful empty planner RPC is a no-match, not a request failure',status:'PASS'});

    plannerReadMode = 'held';
    await reloadHome();
    await expect.poll(() => typeof releasePlannerRead).toBe('function');
    try {
      await selectDay(date);
      await expect(page.locator('[data-weekly-planner-loading]')).toBeVisible();
      await selectDay(new Date(DATE + 'T12:00:00Z'));
      await expect(page.locator('[data-weekly-planner-loading]')).toHaveCount(0);
      await expect(page.locator('[data-odara-hero-title-button]')).toBeVisible();
      await signOut();
      await signIn('B');
      await selectDay(date);
      await expect(page.locator('[data-odara-hero-title-button]')).toBeVisible();
      const b = accounts.find(a => a.label === 'B');
      expect(plannerRequests.some(r => r.user === b.id && r.status === 'real')).toBe(true);
      const bHero = await heroName();
      releasePlannerRead();
      await expect.poll(() => plannerRequests.find(r => r.status === 'held')?.delivered).toBe(true);
      await expect(page.locator('[data-odara-hero-title-button]')).toHaveText(bHero);
      await expect(error).toHaveCount(0);
      evidence.checks.push({check:'Held planner response cannot overwrite Today or another signed-in account',status:'PASS'});
    } finally {
      releasePlannerRead?.();
    }

    const cairoId = localSql("SELECT id FROM public.fragrances WHERE name='Cairo Summer';");
    const readStart = evidence.rpc.length;
    await page.getByRole('button',{name:'Open search',exact:true}).click();
    await page.getByPlaceholder('Search fragrances, notes, accords…').fill('Cairo Summer');
    await expect.poll(() => evidence.rpc.slice(readStart).find(r => r.rpc === 'search_odara_v3')?.status).toBe(200);
    await page.getByRole('button',{name:/^Cairo Summer/}).first().click();
    await expect(page.getByRole('button',{name:'Close fragrance detail',exact:true})).toBeVisible();
    await expect.poll(() => evidence.rpc.find(r => r.rpc === 'get_fragrance_profile_v1'
      && r.params.p_fragrance_id === cairoId)?.status).toBe(200);
    await snapshot('cairo-summer-profile');
    evidence.checks.push({check:'Authenticated browser search and Cairo Summer profile both return HTTP 200',status:'PASS'});
  }
  expect(accounts.map(counts)).toEqual(before);
}
async function verifyStaleFeedback(a, pending, rejectedName) {
  const key = 'odara.observation-action.v1:' + encodeURIComponent(a.id) + ':layer-feedback:'
    + encodeURIComponent(API) + ':' + pending.receipts[0].key;
  const today = new Date(DATE + 'T12:00:00Z');
  const next = new Date(today);
  next.setUTCDate(next.getUTCDate()+1);
  const before = accounts.map(counts);
  for (const kind of ['date scope', 'authenticated account']) {
    // Hold the real per-receipt Web Lock so the selection is captured in the old scope,
    // but the ledger cannot prepare or submit until after the scope has changed.
    await page.evaluate(key => new Promise(ready => {
      void navigator.locks.request(key, async () => {
        const hold = Promise.withResolvers();
        window.__vesperReleaseFeedbackProbe = hold.resolve;
        ready();
        await hold.promise;
      });
    }), key);
    try {
      await feedback();
      await expect.poll(() => page.evaluate(async key =>
        (await navigator.locks.query()).pending.some(lock => lock.name === key), key)).toBe(true);
      if (kind === 'date scope') await selectDay(next);
      else { await signOut(); await signIn('B'); }
    } finally {
      await page.evaluate(async key => {
        if (!window.__vesperReleaseFeedbackProbe) throw new Error('Expected the same browser document during scope change.');
        window.__vesperReleaseFeedbackProbe();
        delete window.__vesperReleaseFeedbackProbe;
        await navigator.locks.request(key, () => {});
      }, key);
    }
    expect(feedbackCalls()).toHaveLength(1);
    expect(accounts.map(counts)).toEqual(before);
    if (kind === 'date scope') await selectDay(today);
    else { await signOut(); await signIn('A'); }
    await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
    await expect(page.locator('[data-odara-layer-title-button]')).toHaveText(rejectedName);
    const restored = await captureFeedback('pending action restored after ' + kind + ' change', a);
    expect(restored.receipts).toEqual(pending.receipts);
    expect(restored.calls).toBe(1);
    evidence.checks.push({check:'Stale feedback transport blocked after ' + kind + ' change',status:'PASS'});
  }
}
async function runFlows() {
  const a=accounts.find(a=>a.label==='A'), b=accounts.find(a=>a.label==='B');
  await page.getByRole('button',{name:'Solo',exact:true}).click();
  const initial=counts(a); const solo=await accepted(a);
  expect(solo.params.p_layer_fragrance_id).toBeNull(); expect(solo.params.p_wear_date).toBe(DATE);
  const soloExpected={...initial,wear_events:initial.wear_events+1}; await waitCounts(a,soloExpected);
  await savedLock(a);
  await snapshot('solo-accepted');
  await relockDuringCommittedUnlock(a, solo); await waitCounts(a,soloExpected);
  await reloadHome(); await expect(page.getByRole('button',{name:'Next',exact:true})).toBeDisabled();
  await unlock(); await accepted(a); await waitCounts(a,soloExpected);
  evidence.checks.push({check:'Solo actual acceptance/repeat/refresh',status:'PASS',before:initial,after:soloExpected,payload:solo.params});

  await unlock(); await page.getByRole('button',{name:'Layered',exact:true}).click();
  await expect(page.locator('[data-mode-chip]')).toHaveCount(4);
  await expect(page.locator('[data-mode-chip]').filter({hasText:/^wild$/})).toBeDisabled();
  for(const mood of ['bold','smooth','balance','balance']) await mode(mood);
  await expandLayer();
  const visible={anchor:await heroName(),companion:await layerName(),ratio:await page.locator('[data-layer-ratio-visual]').getAttribute('aria-label')};
  const layered=await accepted(a); const layeredExpected={...soloExpected,layer_wear_events:1,daily_layer_wear_memory_v1:1};
  await waitCounts(a,layeredExpected); await snapshot('layered-accepted-expanded');
  expect(layered.params.p_layer_fragrance_id).toBeTruthy();
  const rows=JSON.parse(localSql(`SELECT jsonb_agg(jsonb_build_object('anchor',anchor_fragrance_id,'companion',companion_fragrance_id,'mode',layer_mode,'ratio',ratio_label,'sprays',jsonb_build_array(anchor_sprays,companion_sprays),'placement',placement,'synthetic',presentation_payload->'_qa')) FROM public.daily_layer_wear_memory_v1 WHERE user_id='${a.id}' AND wear_date='${DATE}' AND context_key='${CONTEXT}';`));
  expect(rows[0].anchor).toBe(layered.params.p_fragrance_id); expect(rows[0].companion).toBe(layered.params.p_layer_fragrance_id);
  await unlock(); await accepted(a); await waitCounts(a,layeredExpected); await savedLock(a); await reloadHome();
  await expandLayer(); expect(await layerName()).toBe(visible.companion); expect(await page.locator('[data-layer-ratio-visual]').getAttribute('aria-label')).toBe(visible.ratio);
  await unlock(); await restorePair(visible.companion); await accepted(a); await waitCounts(a,layeredExpected);
  evidence.checks.push({check:'Layered visible pair/ratio/placement/lock/repeat/rehydration',status:'PASS',visible,record:rows[0],before:soloExpected,after:layeredExpected});

  await unlock(); await mode('balance'); await expandLayer();
  const memoryRetryCompanion=await layerName();
  const memoryLoss=dropCommittedResponse('submit_daily_layer_wear_memory_v1');
  await accepted(a); await expect(page.locator('[data-wear-acceptance-error]')).toBeVisible();
  const retriedExpected={...layeredExpected,layer_wear_events:2,daily_layer_wear_memory_v1:2}; await waitCounts(a,retriedExpected);
  await savedLock(a); await reloadHome(); await unlock(); await restorePair(memoryRetryCompanion); await accepted(a); await waitCounts(a,retriedExpected);
  expect(memoryLoss.backendStatus).toBe(200);
  evidence.checks.push({check:'Positive-memory committed-response loss/reload/retry idempotency',status:'PASS',fault:memoryLoss,before:layeredExpected,after:retriedExpected});

  await savedLock(a);
  const rejectedAnchor=await heroName(), rejectedName=await layerName(), beforeFeedback=counts(a);
  const feedbackLoss=dropCommittedResponse('submit_layer_recommendation_feedback_v1');
  await captureFeedback('before submission', a);
  await feedback(); await expect(page.locator('[data-layer-feedback-error]')).toBeVisible();
  const feedbackExpected={...beforeFeedback,layer_recommendation_feedback_v1:beforeFeedback.layer_recommendation_feedback_v1+1}; await waitCounts(a,feedbackExpected);
  const pending = await captureFeedback('committed response discarded', a);
  expect(feedbackLoss.backendStatus).toBe(200);
  expect(pending.calls).toBe(1);
  expect(pending.receipts).toHaveLength(1);
  expect(pending.receipts[0]).toMatchObject({state:'pending',key:feedbackCalls()[0].params.p_idempotency_key,
    user:a.id,backend:API,date:DATE,context:CONTEXT,anchor:feedbackCalls()[0].params.p_anchor_fragrance_id,
    companion:feedbackCalls()[0].params.p_companion_fragrance_id,mode:feedbackCalls()[0].params.p_layer_mode});
  await reloadForFeedback(a);
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await expect(page.locator('[data-odara-layer-title-button]')).toHaveText(rejectedName);
  const restored = await captureFeedback('immediately before retry after reload', a);
  expect(restored.receipts).toEqual(pending.receipts);
  if (CHECK_STALE_FEEDBACK) await verifyStaleFeedback(a, pending, rejectedName);
  await feedback();
  await expect.poll(() => feedbackCalls()[1]?.status).toBe(200);
  await expect(page.locator('[data-layer-feedback-ack]')).toBeVisible();
  const acknowledged = await captureFeedback('retry acknowledged', a);
  expect(acknowledged.calls).toBe(2);
  expect(acknowledged.receipts).toEqual([{...pending.receipts[0],state:'acknowledged'}]);
  expect(feedbackCalls()[1].transportSha256).toBe(feedbackCalls()[0].transportSha256);
  await waitCounts(a,feedbackExpected);
  const unlockReadStart = evidence.rpc.length;
  await unlock();
  const afterUnlock = await waitForLayerOutcome(rejectedName);
  const rejectedPair = feedbackCalls()[1].params;
  const unlockReads = evidence.rpc.slice(unlockReadStart).filter(r=>r.rpc==='get_layer_for_card_mode_v2'
    && r.params.p_wear_date===DATE && r.params.p_fragrance_id===rejectedPair.p_anchor_fragrance_id);
  expect(unlockReads.every(r=>r.params.p_exclude_fragrance_ids?.includes(rejectedPair.p_companion_fragrance_id))).toBe(true);
  evidence.feedbackUnlock = { outcome:afterUnlock, scopedReads:unlockReads.length };
  await snapshot('too-weak-retried-and-excluded');
  await expect.poll(()=>localSql(`SELECT state_json->>'lockState' FROM public.odara_signed_in_day_memory WHERE user_id='${a.id}' AND date_key='${DATE}' AND context_key='${CONTEXT}';`)).not.toBe('locked');
  const reloadReadStart = evidence.rpc.length;
  await reloadHome();
  const reloadedAnchor = await restoreFeedbackAnchor(rejectedAnchor);
  let outcome = await waitForLayerOutcome(rejectedName);
  const hasScopedExclusion = r=>r.rpc==='get_layer_for_card_mode_v2' && r.status===200
    && r.params.p_user===a.id && r.params.p_context===CONTEXT && r.params.p_wear_date===DATE
    && r.params.p_fragrance_id===rejectedPair.p_anchor_fragrance_id
    && r.params.p_exclude_fragrance_ids?.includes(rejectedPair.p_companion_fragrance_id);
  await expect.poll(()=>evidence.rpc.slice(reloadReadStart).some(hasScopedExclusion)).toBe(true);
  evidence.feedbackReload = {reloadedAnchor,rejectedAnchor,scopedExclusion:true};
  const final = await captureFeedback('acknowledgment and exclusion persisted across reload', a);
  expect(final.receipts).toEqual(acknowledged.receipts);
  expect(final.calls).toBe(2);
  await waitCounts(a,feedbackExpected);
  evidence.checks.push({check:'TooWeak committed-response loss/reload/retry/exclusion; no positive memory',status:'PASS',rejectedName,fault:feedbackLoss,before:beforeFeedback,after:feedbackExpected});
  if (FEEDBACK_RETRY_ONLY) return;

  const stressBefore=counts(a); let corrections=0;
  while(!outcome.exhausted && corrections<45) {
    const prior=outcome.name, rpcStart=evidence.rpc.length;
    await feedback();
    await expect.poll(()=>evidence.rpc.slice(rpcStart).find(r=>r.rpc==='submit_layer_recommendation_feedback_v1')?.status).toBe(200);
    outcome = await waitForLayerOutcome(prior, {settleFeedbackFallbacks:true});
    corrections+=1;
  }
  await expect(page.locator('[data-layer-no-match]')).toBeVisible();
  const wearWriteCalls = () => evidence.rpc.filter(r=>['accept_oracle_selection_v1','submit_daily_layer_wear_memory_v1'].includes(r.rpc)).length;
  const exhausted=counts(a), acceptStart=wearWriteCalls();
  await doubleTap(); await expect(page.locator('[data-wear-acceptance-error]')).toContainText('Load a valid layer');
  expect(wearWriteCalls()).toBe(acceptStart); expect(counts(a)).toEqual(exhausted);
  await snapshot('exhausted-layer-blocked-acceptance');
  await reloadHome(); await restoreFeedbackAnchor(rejectedAnchor);
  await expect(page.locator('[data-layer-no-match]')).toBeVisible();
  expect(wearWriteCalls()).toBe(acceptStart); expect(counts(a)).toEqual(exhausted);
  evidence.checks.push({check:'Real feedback pool exhaustion and blocked Layered acceptance/reload',status:'PASS',
    syntheticStressCorrections:corrections,before:stressBefore,after:exhausted,wearWriteRequests:0});

  await verifyAccountSwitches(a, b, solo.params.p_fragrance_id);
}

async function verifyAccountSwitches(a, b, priorAnchor = null) {
  await signOut(); const bStart=evidence.rpc.length; await signIn('B');
  await page.getByRole('button',{name:'Layered',exact:true}).click(); await mode('bold'); await expandLayer();
  const bReads=evidence.rpc.slice(bStart).filter(r=>r.rpc==='get_layer_for_card_mode_v2');
  expect(bReads.length).toBeGreaterThan(0); expect(bReads.every(r=>r.params.p_user===b.id)).toBe(true);
  expect(bReads.every(r=>!r.params.p_exclude_fragrance_ids?.length)).toBe(true);
  await snapshot('account-B-after-real-UI-switch');
  evidence.checks.push({check:'Actual A→B sign-out/sign-in mode/cache/exclusion isolation',status:'PASS',userId:b.id,reads:bReads.length,ownedCount:b.ownedCount});
  await signOut(); const aReturnStart=evidence.rpc.length; await signIn('A');
  await page.getByRole('button',{name:'Layered',exact:true}).click();
  const returnedChip=page.locator('[data-mode-chip]').filter({hasText:/^bold$/});
  await returnedChip.click();
  await expect.poll(()=>returnedChip.getAttribute('data-mode-status')).toMatch(/^(available|no-match)$/);
  const aReturnReads=evidence.rpc.slice(aReturnStart).filter(r=>r.rpc==='get_layer_for_card_mode_v2');
  expect(aReturnReads.length).toBeGreaterThan(0);
  expect(aReturnReads.every(r=>r.params.p_user===a.id)).toBe(true);
  const rejectedIds=new Set(evidence.rpc.filter(r=>r.rpc==='submit_layer_recommendation_feedback_v1'
    && r.params.p_user===a.id && r.params.p_anchor_fragrance_id===priorAnchor)
    .map(r=>r.params.p_companion_fragrance_id));
  const restored=aReturnReads.filter(r=>r.params.p_fragrance_id===priorAnchor);
  expect(restored.every(r=>[...rejectedIds].every(id=>r.params.p_exclude_fragrance_ids?.includes(id)))).toBe(true);
  await snapshot('account-A-restored-after-B');
  evidence.checks.push({check:'Actual B→A return uses A recommendation/cache scope',status:'PASS',userId:a.id,
    reads:aReturnReads.length,priorAnchorCorrectionScopeExercised:restored.length>0,
    restoredRejectedPairs:restored.length?rejectedIds.size:null,modeStatus:await returnedChip.getAttribute('data-mode-status')});
  await signOut(); await page.getByRole('button',{name:'Skip for now',exact:true}).click();
  await expect(page.locator('[data-odara-hero-title-button]')).toBeVisible(); await snapshot('guest-demo');
  evidence.checks.push({check:'Actual guest demo',status:'PASS'});
}

try {
  const response = await page.goto(UI, { waitUntil: 'domcontentloaded' });
  if (response.headers()['x-vesper-environment'] !== PROJECT) throw new Error('The browser is not on the isolated QA frontend.');
  evidence.csp = response.headers()['content-security-policy'];
  evidence.buildIdentity = {
    commit: await page.locator('html').getAttribute('data-odara-build-commit'),
    buildTime: await page.locator('html').getAttribute('data-odara-build-time'),
  };
  await signIn('A');
  await snapshot('initial-signed-in-A');
  if (MODE_TIMINGS_ONLY) {
    await measureModes();
  } else if (CROSS_DEVICE_FEEDBACK) {
    await verifyCrossDeviceFeedback();
  } else if (PLANNER_PROBE) {
    await verifyPlannerReadFailure();
  } else if (AUTHORIZATION_ONLY) {
    evidence.authorizationOnly = true;
    const [a,b] = ['A','B'].map(label => accounts.find(account => account.label === label));
    const before = [counts(a), counts(b)];
    await verifyReadSurfaces();
    await verifyAccountSwitches(a, b);
    expect([counts(a), counts(b)]).toEqual(before);
    evidence.checks.push({check:'Authorization browser scenarios made zero observation writes',status:'PASS'});
  } else if (RUN) {
    if (FRESH_ONLY) await verifyReadSurfaces();
    await runFlows();
  }
  if (process.argv.includes('--explore')) {
    await page.getByRole('button', { name: 'Open search', exact: true }).click();
    await page.getByPlaceholder('Search fragrances, notes, accords…').fill('Karnak Temple');
    await expect(page.getByText('Searching scents…', { exact: true })).toBeHidden();
    evidence.searchDom = sanitize(await page.locator('body').innerText());
    evidence.searchLabels = await page.getByRole('button').evaluateAll(buttons => buttons.map(b => ({ text: b.textContent, ariaLabel: b.getAttribute('aria-label') })));
    await snapshot('search-karnak');
    await page.getByRole('button', { name: 'Close search', exact: true }).click();
    await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    await page.getByRole('button', { name: 'Collection', exact: true }).click();
    await page.getByRole('button',{name:'Search your collection',exact:true}).click();
    await page.getByPlaceholder('Search your collection').fill('Karnak Temple');
    await page.getByRole('button', { name: 'Open Karnak Temple profile', exact: true }).click();
    evidence.detailDom = sanitize(await page.locator('body').innerText());
    evidence.detailLabels = await page.getByRole('button').evaluateAll(buttons => buttons.map(b => ({ text: b.textContent, ariaLabel: b.getAttribute('aria-label') })));
    await snapshot('collection-karnak-detail');
  }
  evidence.publicDom = sanitize(await page.locator('body').innerText());
  evidence.buttons = await page.getByRole('button').allTextContents();
  evidence.buttonLabels = await page.getByRole('button').evaluateAll(buttons => buttons.map(b => ({ text: b.textContent, ariaLabel: b.getAttribute('aria-label') })));
  evidence.status = RUN || MODE_TIMINGS_ONLY ? 'PASS' : 'PROBE';
} catch (error) {
  evidence.status = 'FAIL'; evidence.failure = sanitize(error.stack ?? error.message);
  await snapshot('failure').catch(() => {});
  process.exitCode = 1;
} finally {
  evidence.finishedAt = new Date().toISOString();
  const median=values=>{const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);return sorted.length
    ? (sorted[Math.floor((sorted.length-1)/2)]+sorted[Math.ceil((sorted.length-1)/2)])/2 : null;};
  const successful=evidence.rpc.filter(r=>r.status===200);
  evidence.timingSummary = {environment:'isolated local frontend/backend; separate from historical baseline comparison',
    requestCount:evidence.rpc.length,successfulRequests:successful.length,
    failedRequests:evidence.rpc.filter(r=>r.status!==200).length,
    successfulRpcMedianMs:median(successful.map(r=>r.elapsedMs)),
    modeSwitchSamples:evidence.modeTimings.length,modeSwitchMedianMs:median(evidence.modeTimings.map(t=>t.elapsedMs)),
    cachedModeSwitches:evidence.modeTimings.filter(t=>t.requests===0).length,
  };
  writeFileSync(`${OUT}/browser-regression.json`, sanitize(JSON.stringify(evidence, null, 2)) + '\n');
  writeFileSync(`${STATE}/evidence/browser/latest.json`, sanitize(JSON.stringify(evidence, null, 2)) + '\n');
  console.log(JSON.stringify({ status: evidence.status, checks: evidence.checks, failure: evidence.failure,
    screenshots: evidence.screenshots, rpcCount: evidence.rpc.length }, null, 2));
  await browser.close();
}
