/* eslint-disable @typescript-eslint/no-explicit-any -- Execute production closures with controlled React state and transport bindings. */
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildLayerModeScopeKey } from '@/lib/layerModeSwitchOrchestration';
import { buildWearAcceptanceRpcParams, resolveVisibleWearAcceptance } from '@/lib/wearAcceptance';
import { prepareDailyLayerWearAction } from '@/lib/dailyLayerMemory';
import { submitPreparedObservationAction } from '@/lib/observationActionLedger';
import { resolveLayerRatioGuide } from '@/lib/layerRatioIntelligence';

const sources = new Map<string, string>();
const parsedFiles = new Map<string, { source: ts.SourceFile; callbacks: Map<string, ts.Expression | undefined> }>();

// Cold tests extract several callbacks from the same large component. Parse and
// index each source file once; keep the existing last-matching-declaration semantics.
function getCallbackIndex(file: string) {
  const cached = parsedFiles.get(file);
  if (cached) return cached;
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const callbacks = new Map<string, ts.Expression | undefined>();
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)
      && node.initializer && ts.isCallExpression(node.initializer)) {
      callbacks.set(node.name.text, node.initializer.arguments[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const indexed = { source, callbacks };
  parsedFiles.set(file, indexed);
  return indexed;
}

function productionCallback(file: string, name: string, bindings: Record<string, unknown>) {
  const key = `${file}:${name}`;
  let text = sources.get(key);
  if (!text) {
    const { source, callbacks } = getCallbackIndex(file);
    text = callbacks.get(name)?.getText(source);
    if (!text) throw new Error(`Production callback not found: ${key}`);
    text = ts.transpileModule(`const callback = ${text};`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText;
    sources.set(key, text);
  }
  return new Function(...Object.keys(bindings), `${text}\nreturn callback;`)(...Object.values(bindings));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('crypto', webcrypto);
  vi.spyOn(window, 'setTimeout').mockImplementation(() => 0 as unknown as ReturnType<typeof window.setTimeout>);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function harness() {
  const state: any = {
    userId: 'account-a', isGuestMode: false, selectedDate: '2026-12-04', selectedContext: 'daily',
    resolvedTemperature: 65, effectiveWearMode: 'solo', selectedMood: 'balance', lockState: 'neutral',
    signedInIsReadOnlyHistoryCard: false, slotChangedSinceLastCommit: false,
    layerFeedbackExclusionsReady: true,
    isWearModeLayeringUnlocked: true, layerStatus: 'available', authoritative: true, eligible: true,
    sameFragrance: false, excluded: false, error: null,
  };
  const anchor = { fragrance_id: 'anchor-a', name: 'Fixture Amber', brand: 'Fixture', family: 'oud-amber', notes: ['Amber'], accords: ['Woody'] };
  const layer = { id: 'companion-a', name: 'Fixture Neroli', brand: 'Fixture', family_key: 'floral-musk', notes: ['Neroli'], accords: ['Musk'], projection: null };
  const rpc = vi.fn().mockResolvedValue({ data: {}, error: null });
  const lock = vi.fn(() => { state.lockState = 'locked'; return true; });
  const scopeRef = { current: { key: '', epoch: 0 } };
  const acceptanceScopeRef = { current: { userId: '', canWrite: true, scopeKey: '', epoch: 0 } };
  const bindings: Record<string, any> = {
    resolveVisibleWearAcceptance, resolveLayerRatioGuide, prepareDailyLayerWearAction,
    submitPreparedObservationAction, odaraSupabase: { rpc },
    buildMoodLaneKey: (slot: string, id: string, mood: string) => `${slot}|${id}|${mood}`,
    layerModeScopeRef: scopeRef, moodRequestStateRef: { current: new Map() },
    seededHomeLayerLaneKeysRef: { current: new Set() },
    layerDetailIdentityKey: 'fixture-daily-layer', visibleHeroDetail: null, visibleHeroSprayCount: 2, visibleLayerSprayCount: 1,
    collectLayerFeedbackImmediateExclusionIds: () => state.excluded ? [layer.id] : [],
    isSameFragranceIdentity: () => state.sameFragrance,
    visibleCard: anchor, visibleResolvedCurrentCard: anchor, visibleResolvedLayer: layer,
    activeMainCardRender: { visibleCardId: anchor.fragrance_id, resolvedCurrentCard: anchor, activeLayer: layer, selectedMode: 'balance' },
    suppressCardClickRef: { current: false }, lastTapRef: { current: { time: 0, x: 0, y: 0 } },
    lastWearTapIdentityRef: { current: null }, wearAcceptancePendingRef: { current: new Set() },
    wearAcceptanceLockRef: { current: 'neutral' },
    wearAcceptanceOwnerRef: { current: { userId: 'account-a', isGuestMode: false } },
    DOUBLE_TAP_MS: 350, DOUBLE_TAP_DIST: 30,
    guestLocked: false, engageGuestLock: vi.fn(), unlockGuestCard: vi.fn(),
    clearUnlockTimeout: vi.fn(), clearLockedSelection: vi.fn(), pulseLock: vi.fn(), haptic: vi.fn(),
    setUnlockFlash: vi.fn(), setLikeFlash: vi.fn(), setLockFlash: vi.fn(),
    setLockState: (next: string) => { state.lockState = next; },
    engageSignedInLock: lock,
    setWearAcceptanceError: (error: string | null) => { state.error = error; },
    buildCurrentWearAcceptanceRef: { current: () => render().buildCurrentWearAcceptance() },
    buildCurrentDailyLayerMemoryInputRef: { current: () => render().buildCurrentDailyLayerMemoryInput() },
    persistDailyLayerWearMemoryRef: { current: (action: unknown) => render().persistDailyLayerWearMemory(action) },
  };
  const render = () => {
    const scopeKey = buildLayerModeScopeKey({
      userId: state.userId, isGuestMode: state.isGuestMode, date: state.selectedDate,
      context: state.selectedContext, temperature: state.resolvedTemperature,
    });
    if (scopeRef.current.key && scopeRef.current.key !== scopeKey) scopeRef.current.epoch += 1;
    scopeRef.current.key = scopeKey;
    Object.assign(bindings, state, {
      layerModeScopeKey: scopeKey, layerModeScopeEpoch: scopeRef.current.epoch,
      visibleResolvedSelectedMood: state.selectedMood,
      signedInLayerEligibleFragranceIds: new Set(state.eligible ? [anchor.fragrance_id, layer.id] : [anchor.fragrance_id]),
    });
    const key = bindings.buildMoodLaneKey(scopeKey, anchor.fragrance_id, state.selectedMood);
    bindings.moodRequestStateRef.current.set(key, { status: state.layerStatus, error: null });
    if (state.authoritative) bindings.seededHomeLayerLaneKeysRef.current.delete(key);
    else bindings.seededHomeLayerLaneKeysRef.current.add(key);
    bindings.wearAcceptanceLockRef.current = state.lockState;
    bindings.wearAcceptanceOwnerRef.current = { userId: state.userId, isGuestMode: state.isGuestMode };
    acceptanceScopeRef.current = { userId: state.userId, canWrite: !state.isGuestMode && !state.signedInIsReadOnlyHistoryCard, scopeKey, epoch: scopeRef.current.epoch };
    bindings.onAccept = productionCallback('src/pages/Index.tsx', 'handleAccept', {
      buildWearAcceptanceRpcParams, wearAcceptanceScopeRef: acceptanceScopeRef,
      wearAcceptanceScopeKey: scopeKey, wearAcceptanceScopeEpoch: scopeRef.current.epoch,
      odaraSupabase: { rpc },
    });
    for (const name of ['captureCurrentVisibleWearAcceptance', 'buildCurrentDailyLayerMemoryInput', 'buildCurrentWearAcceptance', 'persistDailyLayerWearMemory', 'handleCardClick']) {
      bindings[name] = productionCallback('src/pages/OdaraScreen.tsx', name, bindings);
    }
    return { ...bindings };
  };
  const event = () => ({ target: document.createElement('div'), clientX: 40, clientY: 60 });
  const click = () => render().handleCardClick(event()) as Promise<void>;
  return {
    state, bindings, rpc, lock, render,
    change: (next: Record<string, unknown>) => { Object.assign(state, next); render(); },
    click,
    confirm: async () => { await click(); await click(); },
  };
}

// Actual production closures with synthetic fixtures and mocked transport only.
describe('wear confirmation production callbacks', () => {
  it('sends Solo with a null companion despite an already loaded hidden layer', async () => {
    const h = harness();
    await h.confirm();
    expect(h.lock).toHaveBeenCalledTimes(1);
    expect(h.rpc.mock.calls).toEqual([['accept_oracle_selection_v1', {
      p_user: 'account-a', p_fragrance_id: 'anchor-a', p_layer_fragrance_id: null,
      p_context: 'daily', p_wear_date: '2026-12-04',
    }]]);
  });

  it.each(['loading', 'no-match', 'error', 'unloaded'])('Solo remains independent of a hidden %s layer', async (layerStatus) => {
    const h = harness(); h.change({ layerStatus, eligible: false, authoritative: false });
    await h.confirm();
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(h.rpc.mock.calls[0][1].p_layer_fragrance_id).toBeNull();
  });

  it('does not restart a Solo double tap when only the hidden layer changes between taps', async () => {
    const h = harness();
    await h.click();
    h.bindings.activeMainCardRender.activeLayer = { id: 'new-hidden-layer' };
    h.change({ layerStatus: 'loading', selectedMood: 'bold' });
    await h.click();
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(h.rpc.mock.calls[0][1].p_layer_fragrance_id).toBeNull();
  });

  it('sends the visible layered pair, then its matching factual positive-memory snapshot', async () => {
    const h = harness(); h.change({ effectiveWearMode: 'layered' });
    await h.confirm();
    expect(h.rpc.mock.calls.map(([name]) => name)).toEqual(['accept_oracle_selection_v1', 'submit_daily_layer_wear_memory_v1']);
    expect(h.rpc.mock.calls[0][1]).toMatchObject({ p_fragrance_id: 'anchor-a', p_layer_fragrance_id: 'companion-a' });
    const memory = h.rpc.mock.calls[1][1];
    expect(memory).toMatchObject({ p_user: 'account-a', p_anchor_fragrance_id: 'anchor-a', p_companion_fragrance_id: 'companion-a', p_context: 'daily', p_wear_date: '2026-12-04', p_layer_mode: 'balance' });
    expect(memory.p_ratio_label).toContain('Fixture Amber');
    expect(memory.p_placement.anchor).toContain('Fixture Amber');
    expect(memory.p_placement.companion).toContain('Fixture Neroli');
  });

  it.each([
    { layerStatus: 'no-match' }, { layerStatus: 'loading' }, { layerStatus: 'unloaded' },
    { layerStatus: 'error' }, { authoritative: false }, { eligible: false },
    { sameFragrance: true }, { excluded: true }, { selectedMood: 'wild' },
    { slotChangedSinceLastCommit: true },
    { layerFeedbackExclusionsReady: false },
  ])('rejects an unavailable/stale/invalid Layered confirmation before lock: %j', async (override) => {
    const h = harness(); h.change({ effectiveWearMode: 'layered', ...override });
    await h.confirm();
    expect(h.lock).not.toHaveBeenCalled();
    expect(h.rpc).not.toHaveBeenCalled();
    expect(h.state.error).toContain('Load a valid layer or choose Solo');
  });

  it('keeps guest confirmations local and past-day confirmations read-only', async () => {
    const guest = harness(); guest.change({ isGuestMode: true }); await guest.confirm();
    expect(guest.bindings.engageGuestLock).toHaveBeenCalledTimes(1);
    expect(guest.rpc).not.toHaveBeenCalled();
    const past = harness(); past.change({ signedInIsReadOnlyHistoryCard: true }); await past.confirm();
    expect(past.lock).not.toHaveBeenCalled(); expect(past.rpc).not.toHaveBeenCalled();
  });

  it('uses a locked-card double tap only to unlock', async () => {
    const h = harness(); h.change({ lockState: 'locked', effectiveWearMode: 'layered' });
    await h.confirm();
    expect(h.state.lockState).toBe('neutral'); expect(h.rpc).not.toHaveBeenCalled();
  });

  it('does not accept a card while a skip transition is in progress', async () => {
    const h = harness(); h.change({ lockState: 'skipping', effectiveWearMode: 'layered' });
    await h.confirm();
    expect(h.lock).not.toHaveBeenCalled(); expect(h.rpc).not.toHaveBeenCalled();
  });

  it('never submits positive memory when wear acceptance fails', async () => {
    const h = harness(); h.change({ effectiveWearMode: 'layered' });
    h.rpc.mockResolvedValue({ data: null, error: new Error('offline') });
    await h.confirm();
    expect(h.rpc.mock.calls.map(([name]) => name)).toEqual(['accept_oracle_selection_v1']);
    expect(h.state.error).toContain('Couldn’t finish saving');
  });

  it('fails before lock/transport when a durable memory receipt cannot be stored', async () => {
    const h = harness(); h.change({ effectiveWearMode: 'layered' });
    h.bindings.prepareDailyLayerWearAction = vi.fn().mockRejectedValue(new Error('storage unavailable'));
    await h.confirm();
    expect(h.lock).not.toHaveBeenCalled(); expect(h.rpc).not.toHaveBeenCalled();
  });

  it('rechecks the visible scope after preparation and ignores superseded actions', async () => {
    const h = harness(); h.change({ effectiveWearMode: 'layered' });
    const prepared = deferred<any>();
    h.bindings.prepareDailyLayerWearAction = vi.fn(() => prepared.promise);
    await h.click(); const pending = h.click();
    h.change({ selectedContext: 'work' });
    prepared.resolve({ userId: 'account-a' }); await pending;
    expect(h.lock).not.toHaveBeenCalled(); expect(h.rpc).not.toHaveBeenCalled();
  });

  it('deduplicates rapid confirmation while durable preparation is pending', async () => {
    const h = harness(); h.change({ effectiveWearMode: 'layered' });
    const prepared = deferred<any>();
    const prepare = vi.fn(() => prepared.promise);
    h.bindings.prepareDailyLayerWearAction = prepare;
    await h.click(); const first = h.click(); await h.click(); await h.click();
    expect(prepare).toHaveBeenCalledTimes(1);
    h.change({ selectedContext: 'work' }); prepared.resolve({ userId: 'account-a' }); await first;
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it('never rebuilds pending positive memory under another account after acceptance resolves', async () => {
    const h = harness(); h.change({ effectiveWearMode: 'layered' });
    const accepted = deferred<any>();
    h.rpc.mockImplementation((name) => name === 'accept_oracle_selection_v1' ? accepted.promise : Promise.resolve({ data: {}, error: null }));
    await h.click(); const pending = h.click();
    await vi.waitFor(() => expect(h.rpc).toHaveBeenCalledTimes(1));
    h.change({ userId: 'account-b' }); accepted.resolve({ data: {}, error: null }); await pending;
    expect(h.rpc.mock.calls.map(([name]) => name)).toEqual(['accept_oracle_selection_v1']);
    expect(h.rpc.mock.calls[0][1].p_user).toBe('account-a');
    expect(h.state.error).toBeNull();
  });

  it('rechecks the account immediately before positive-memory transport after receipt loading', async () => {
    const h = harness(); h.change({ effectiveWearMode: 'layered' });
    const permitSend = deferred<void>();
    const pausedSubmit = vi.fn(async (action, send) => {
      await permitSend.promise;
      await send(action.params);
    });
    h.bindings.submitPreparedObservationAction = pausedSubmit;
    await h.click(); const pending = h.click();
    await vi.waitFor(() => expect(pausedSubmit).toHaveBeenCalledTimes(1));
    h.change({ userId: 'account-b' }); permitSend.resolve(); await pending;
    expect(h.rpc.mock.calls.map(([name]) => name)).toEqual(['accept_oracle_selection_v1']);
  });

  it('guards a captured Index callback against account/date/context/weather changes', async () => {
    const h = harness();
    const firstRender = h.render();
    const selection = firstRender.buildCurrentWearAcceptance();
    for (const update of [{ userId: 'account-b' }, { userId: 'account-a', selectedDate: '2026-12-05' }, { selectedDate: '2026-12-04', selectedContext: 'work' }, { selectedContext: 'daily', resolvedTemperature: 40 }]) {
      h.change(update);
      await expect(firstRender.onAccept('anchor-a', null, selection)).rejects.toThrow('selection has changed');
    }
    h.change({ userId: 'account-a', selectedDate: '2026-12-04', selectedContext: 'daily', resolvedTemperature: 65 });
    await expect(firstRender.onAccept('anchor-a', null, selection)).rejects.toThrow('selection has changed');
    expect(h.rpc).not.toHaveBeenCalled();
  });
});
