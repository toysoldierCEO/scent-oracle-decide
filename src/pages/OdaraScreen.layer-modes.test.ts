/* eslint-disable @typescript-eslint/no-explicit-any -- Dynamic bindings execute unexported production closures; transport and state are controlled test doubles. */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { collectLayerModeExclusionIds } from '@/lib/layerModeExclusions';
import { buildLayerFeedbackRpcParams, type LayerFeedbackDisplayInput } from '@/lib/layerFeedbackMemory';
import { describe, expect, it, vi } from 'vitest';
import {
  buildLayerModeScopeKey,
  ownsLayerModeRequest,
  shouldCommitLayerModeSelection,
} from '@/lib/layerModeSwitchOrchestration';

type Mood = 'balance' | 'bold' | 'smooth' | 'wild';
type Entry = { layer_fragrance_id: string; layer_name: string; mode?: Mood };
type RpcResult = { data: Entry[] | null; error: { message: string } | null };
const modes: Mood[] = ['balance', 'bold', 'smooth', 'wild'];
const source = readFileSync('src/pages/OdaraScreen.tsx', 'utf8');
const ast = ts.createSourceFile('OdaraScreen.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const callbackSources = new Map<string, string>();

// Execute the production callbacks themselves, with only the surrounding React
// state and transport supplied by this harness. This avoids mounting unrelated
// screen effects or copying the mode-request implementation into the tests.
function bindProductionCallback(name: string, bindings: Record<string, unknown>) {
  let callback = callbackSources.get(name);
  if (!callback) {
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)
        && node.name.text === name && node.initializer && ts.isCallExpression(node.initializer)) {
        callback = node.initializer.arguments[0]?.getText(ast);
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
    if (!callback) throw new Error(`Production callback not found: ${name}`);
    callback = ts.transpileModule(`const extracted = ${callback};`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText;
    callbackSources.set(name, callback);
  }
  return new Function(...Object.keys(bindings), `${callback}\nreturn extracted;`)(...Object.values(bindings));
}

function deferred<T>() {
  let resolve!: (result: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const entry = (id: string): Entry => ({ layer_fragrance_id: id, layer_name: id });
const result = (id?: string): RpcResult => ({ data: id ? [entry(id)] : [], error: null });
async function flushPromises() {
  for (let step = 0; step < 16; step += 1) await Promise.resolve();
}

function harness() {
  const state = {
    selectedMood: 'balance' as Mood,
    indices: { balance: 0, bold: 0, smooth: 0, wild: 0 },
    anchorId: 'anchor-a',
    version: 0,
  };
  let scope = {
    userId: 'account-a', isGuestMode: false, date: '2026-12-03', context: 'daily', temperature: 65,
  };
  const rpc = vi.fn<(...args: unknown[]) => Promise<RpcResult>>().mockResolvedValue(result());
  const bindings: Record<string, any> = {
    buildMoodLaneKey: (prefix: string, anchor: string, mood: Mood) => `${prefix}|${anchor}|${mood}`,
    ownsLayerModeRequest,
    shouldCommitLayerModeSelection,
    collectLayerModeExclusionIds,
    buildLayerFeedbackRpcParams,
    LAYER_MODE_ORDER: modes,
    getBetaSafeLayerMood: (mood: Mood | null) => mood && mood !== 'wild' ? mood : 'balance',
    signedInIsReadOnlyHistoryCard: false,
    layerFeedbackImmediateExclusionsRef: { current: [] },
    layerFeedbackHydrationRef: { current: { userId: 'account-a', status: 'ready', promise: null, error: null } },
    readAcknowledgedLayerFeedbackActions: vi.fn(async () => []),
    prepareLayerFeedbackAction: vi.fn(async (userId, input) => ({ userId, params: buildLayerFeedbackRpcParams(
      userId, input, '00000000-0000-8000-8000-000000000001',
    ) })),
    submitPreparedObservationAction: vi.fn(async (action, send) => {
      await send(action.params);
      return { status: 'acknowledged', idempotencyKey: action.params.p_idempotency_key };
    }),
    captureCurrentLayerFeedbackRef: { current: () => null },
    setLayerExpanded: vi.fn(),
    moodCacheRef: { current: new Map<string, Entry>() },
    moodLaneStackRef: { current: new Map<string, Entry[]>() },
    moodInFlightRef: { current: new Map<string, Promise<Entry | null>>() },
    moodLaneInFlightRef: { current: new Map<string, Promise<Entry[]>>() },
    moodRequestStateRef: { current: new Map<string, { status: string; error: string | null }>() },
    seededHomeLayerLaneKeysRef: { current: new Set<string>() },
    layerModeScopeRef: { current: { key: buildLayerModeScopeKey(scope), epoch: 0 } },
    visibleCardIdRef: { current: state.anchorId },
    moodSelectionRequestIdRef: { current: 0 },
    pendingMoodSelectionRef: { current: null },
    layerModeViewRef: { current: { editable: true } },
    signedInLayerIdxByMoodRef: { current: state.indices },
    signedInModeHistoryRef: { current: [] },
    signedInResolvedDayDecisionSource: 'oracle',
    signedInVerifiedPredecessorBaton: null,
    odaraSupabase: { rpc },
    collectLayerFeedbackImmediateExclusionIds: vi.fn(() => [] as string[]),
    isLayerCompanionInCurrentWardrobe: vi.fn((id: string) => id !== 'not-owned'),
    // Row normalization and identity matching have separate contract tests.
    modeValueToBackendModeEntry: (row: Entry | null, mood: Mood) => row ? { ...row, mode: mood } : null,
    isSameBackendModeEntryIdentity: (a: Entry | null, b: Entry | null) => !!a && !!b && a.layer_fragrance_id === b.layer_fragrance_id,
    appendUniqueBackendModeEntries: (old: Entry[], next: Array<Entry | null>) => {
      const combined = [...old];
      for (const candidate of next) {
        if (candidate && !combined.some((item) => item.layer_fragrance_id === candidate.layer_fragrance_id)) {
          combined.push(candidate);
        }
      }
      return combined;
    },
    EXHAUSTED_LAYER_POOL_MESSAGE: 'No other layer is ready right now.',
    EXHAUSTED_LAYER_POOL_RETRY_FAILED_MESSAGE: "No other layer is ready right now. Couldn't refresh. Try again.",
    isExhaustedLayerPoolError: (error: string) => error?.startsWith('No other layer is ready right now.'),
    setLayerDebugSource: vi.fn(),
    setMoodCacheVersion: (update: (version: number) => number) => { state.version = update(state.version); },
    setSignedInModeHistory: vi.fn(),
    setSelectedMood: (mood: Mood) => { state.selectedMood = mood; },
    setSignedInLayerIdxByMood: (update: (current: typeof state.indices) => typeof state.indices) => {
      state.indices = update(state.indices);
      bindings.signedInLayerIdxByMoodRef.current = state.indices;
    },
  };
  let collectExclusions: (anchorId: string) => string[];
  bindings.collectLayerFeedbackImmediateExclusionIds = vi.fn((anchorId: string) => collectExclusions(anchorId));
  const render = () => {
    Object.assign(bindings, {
      userId: scope.userId, isGuestMode: scope.isGuestMode,
      selectedDate: scope.date, selectedContext: scope.context, resolvedTemperature: scope.temperature,
      layerModeScopeKey: buildLayerModeScopeKey(scope), visibleCard: { fragrance_id: state.anchorId },
      betaSafeSignedInMood: state.selectedMood, signedInLayerIdxByMood: state.indices,
      layerFeedbackExclusionsReady: scope.isGuestMode || (bindings.layerFeedbackHydrationRef.current.userId === scope.userId
        && bindings.layerFeedbackHydrationRef.current.status === 'ready'),
    });
    collectExclusions = bindProductionCallback('collectLayerFeedbackImmediateExclusionIds', bindings);
    for (const name of [
      'readMoodLaneStack', 'writeMoodLaneStack', 'syncMoodLaneSelectedEntry', 'getResolvedMoodLaneEntry',
      'updateMoodRequestState', 'ensureLayerFeedbackExclusionsReady', 'fetchMoodForCard', 'ensureMoodLaneDepth', 'handleMoodSelect', 'handleLayerFeedback',
    ]) bindings[name] = bindProductionCallback(name, bindings);
    bindings.captureCurrentLayerFeedbackRef.current = () => {
      const current = bindings.getResolvedMoodLaneEntry(state.anchorId, state.selectedMood);
      return current ? { userId: scope.userId, wearMode: 'layered', fragranceId: state.anchorId,
        layerFragranceId: current.layer_fragrance_id, layerMode: state.selectedMood,
        wearDate: scope.date, context: scope.context, ratioLabel: '2:1' } : null;
    };
    return { ...bindings };
  };
  const key = (mood: Mood, anchor = state.anchorId) => `${buildLayerModeScopeKey(scope)}|${anchor}|${mood}`;
  return {
    state, bindings, rpc, render, key,
    status: (mood: Mood, anchor = state.anchorId) => bindings.moodRequestStateRef.current.get(key(mood, anchor)),
    seed(mood: Mood, ids: string[], seededHome = false) {
      render().writeMoodLaneStack(key(mood), ids.map(entry));
      if (seededHome) bindings.seededHomeLayerLaneKeysRef.current.add(key(mood));
    },
    fetch: (mood: Mood, retry = false, exclusions: string[] = []) =>
      render().fetchMoodForCard(state.anchorId, mood, retry, exclusions) as Promise<Entry | null>,
    ensure: (mood: Mood, index: number, exclusions: string[] = [], retry = false) =>
      render().ensureMoodLaneDepth(state.anchorId, mood, index, exclusions, retry) as Promise<Entry[]>,
    select: (mood: Mood, retry = false) => render().handleMoodSelect(mood, retry),
    resolved: (mood: Mood) => render().getResolvedMoodLaneEntry(state.anchorId, mood) as Entry | null,
    feedback: (input: LayerFeedbackDisplayInput) => render().handleLayerFeedback({ ...input,
      layerMode: input.layerMode ?? state.selectedMood, wearDate: input.wearDate ?? scope.date,
      context: input.context ?? scope.context, ratioLabel: input.ratioLabel ?? '2:1',
    }) as Promise<void>,
    changeScope(update: Partial<typeof scope>) {
      scope = { ...scope, ...update };
      const feedbackOwner = scope.isGuestMode ? null : scope.userId;
      if (bindings.layerFeedbackHydrationRef.current.userId !== feedbackOwner) {
        bindings.layerFeedbackHydrationRef.current = { userId: feedbackOwner, status: 'unloaded', promise: null, error: null };
        bindings.layerFeedbackImmediateExclusionsRef.current = [];
      }
      bindings.layerModeScopeRef.current = {
        key: buildLayerModeScopeKey(scope), epoch: bindings.layerModeScopeRef.current.epoch + 1,
      };
      // The screen clears these maps when its full recommendation scope changes.
      for (const ref of ['moodCacheRef', 'moodLaneStackRef', 'moodInFlightRef', 'moodLaneInFlightRef', 'moodRequestStateRef']) {
        bindings[ref].current.clear();
      }
      bindings.moodSelectionRequestIdRef.current += 1;
      bindings.pendingMoodSelectionRef.current = null;
    },
    changeAnchor(anchor: string) {
      state.anchorId = anchor;
      bindings.visibleCardIdRef.current = anchor;
      bindings.moodSelectionRequestIdRef.current += 1;
    },
  };
}

// These are frontend contract tests with synthetic data, not live engine QA.
describe('OdaraScreen layer mode request integration', () => {
  it('resolves an unrelated mode while an earlier mode is pending and permits the same companion', async () => {
    const h = harness();
    const balance = deferred<RpcResult>();
    const bold = deferred<RpcResult>();
    h.rpc.mockImplementation((_name, args: any) => args.p_mode === 'balance' ? balance.promise : bold.promise);
    const pendingBalance = h.ensure('balance', 0);
    const pendingBold = h.ensure('bold', 0);
    await flushPromises();
    expect(h.rpc).toHaveBeenCalledTimes(2);
    expect(h.rpc.mock.calls.map(([, args]: any) => args.p_mode)).toEqual(['balance', 'bold']);
    expect(h.rpc.mock.calls.every(([, args]: any) => args.p_exclude_fragrance_ids === undefined)).toBe(true);
    bold.resolve(result('shared-companion'));
    expect((await pendingBold)[0].layer_fragrance_id).toBe('shared-companion');
    expect(h.status('balance')?.status).toBe('loading');
    balance.resolve(result('shared-companion'));
    expect((await pendingBalance)[0].layer_fragrance_id).toBe('shared-companion');
  });

  it.each([
    ['balance', 'bold', 'smooth'], ['balance', 'smooth', 'bold'],
    ['bold', 'balance', 'smooth'], ['bold', 'smooth', 'balance'],
    ['smooth', 'balance', 'bold'], ['smooth', 'bold', 'balance'],
  ] as Mood[][])('keeps recommendations independent of visit order: %s, %s, %s', async (...order: Mood[]) => {
    const h = harness();
    h.rpc.mockImplementation(async (_name, args: any) => result(`${args.p_mode}-choice`));
    for (const mood of order) await h.fetch(mood);
    for (const mood of ['balance', 'bold', 'smooth'] as Mood[]) {
      expect(h.bindings.moodCacheRef.current.get(h.key(mood))?.layer_fragrance_id).toBe(`${mood}-choice`);
    }
    expect(h.rpc.mock.calls.every(([, args]: any) => args.p_exclude_fragrance_ids === undefined)).toBe(true);
  });

  it('reuses its own cached companion and excludes only lane history, feedback and explicit exclusions when cycling', async () => {
    const h = harness();
    h.seed('balance', ['balance-current']);
    h.seed('bold', ['other-mode']);
    expect((await h.fetch('balance'))?.layer_fragrance_id).toBe('balance-current');
    expect(h.rpc).not.toHaveBeenCalled();
    h.bindings.collectLayerFeedbackImmediateExclusionIds.mockReturnValue(['feedback-rejected']);
    h.rpc.mockResolvedValue(result('balance-next'));
    const stack = await h.ensure('balance', 1, ['carryover-anchor']);
    expect(stack.map((item) => item.layer_fragrance_id)).toEqual(['balance-current', 'balance-next']);
    expect((h.rpc.mock.calls[0][1] as any).p_exclude_fragrance_ids).toEqual([
      'carryover-anchor', 'balance-current', 'feedback-rejected',
    ]);
  });

  it('does not exclude the fast home seed from its authoritative dated refresh', async () => {
    const h = harness();
    h.seed('balance', ['fast-home-seed'], true);
    h.rpc.mockResolvedValue(result('fast-home-seed'));
    await h.fetch('balance');
    expect((h.rpc.mock.calls[0][1] as any).p_exclude_fragrance_ids).toBeUndefined();
    expect(h.bindings.seededHomeLayerLaneKeysRef.current.has(h.key('balance'))).toBe(false);
  });

  it('keeps a confirmed no-match state without refetching until an explicit retry', async () => {
    const h = harness();
    h.select('bold');
    await flushPromises();
    expect(h.state.selectedMood).toBe('bold');
    expect(h.status('bold')).toEqual({ status: 'no-match', error: null });
    expect(h.status('smooth')).toBeUndefined();
    await h.fetch('bold');
    expect(h.rpc).toHaveBeenCalledTimes(1);
    h.rpc.mockResolvedValue(result('bold-after-retry'));
    h.select('bold', true);
    await flushPromises();
    expect(h.status('bold')?.status).toBe('available');
    expect(h.bindings.moodCacheRef.current.get(h.key('bold'))?.layer_fragrance_id).toBe('bold-after-retry');
  });

  it('supersedes an empty home seed but preserves a valid current layer on cycle exhaustion', async () => {
    const h = harness();
    h.seed('balance', ['home-seed'], true);
    await h.fetch('balance');
    expect(h.status('balance')?.status).toBe('no-match');
    expect(h.bindings.readMoodLaneStack(h.key('balance'))).toEqual([]);
    h.seed('bold', ['current-bold']);
    const stack = await h.ensure('bold', 1);
    expect(stack.map((item) => item.layer_fragrance_id)).toEqual(['current-bold']);
    expect(h.status('bold')?.status).toBe('available');
  });

  it('shows a transport failure separately from no-match and permits a successful retry', async () => {
    const h = harness();
    h.rpc.mockRejectedValueOnce(new Error('Connection interrupted'));
    h.select('smooth');
    await flushPromises();
    expect(h.state.selectedMood).toBe('smooth');
    expect(h.status('smooth')).toEqual({ status: 'error', error: 'Connection interrupted' });
    h.rpc.mockResolvedValue(result('smooth-retry'));
    h.select('smooth', true);
    await flushPromises();
    expect(h.status('smooth')).toEqual({ status: 'available', error: null });
  });

  it.each([
    { label: 'same mode chip', explicitRetry: false },
    { label: 'explicit Retry action', explicitRetry: true },
  ])('retries a failed mode with a cached fallback through $label', async ({ explicitRetry }) => {
    const h = harness();
    h.seed('balance', ['cached-fallback']);
    h.rpc.mockRejectedValueOnce(new Error('Temporary mode failure'));
    await h.fetch('balance', true);
    expect(h.status('balance')?.status).toBe('error');
    expect(h.bindings.moodCacheRef.current.get(h.key('balance'))?.layer_fragrance_id).toBe('cached-fallback');
    const retried = deferred<RpcResult>();
    h.rpc.mockReturnValueOnce(retried.promise);
    h.select('balance', explicitRetry);
    await flushPromises();
    expect(h.rpc).toHaveBeenCalledTimes(2);
    expect((h.rpc.mock.calls[1][1] as any).p_exclude_fragrance_ids).toBeUndefined();
    expect(h.status('balance')?.status).toBe('loading');
    expect(h.bindings.moodCacheRef.current.get(h.key('balance'))?.layer_fragrance_id).toBe('cached-fallback');
    retried.resolve(result('dated-retry-result'));
    await flushPromises();
    expect(h.status('balance')).toEqual({ status: 'available', error: null });
    expect(h.state.selectedMood).toBe('balance');
    expect(h.state.indices.balance).toBe(0);
    expect(h.bindings.readMoodLaneStack(h.key('balance')).map((item: Entry) => item.layer_fragrance_id)).toEqual([
      'dated-retry-result',
    ]);
  });

  it.each(['anchor-a', 'not-owned'])('rejects an invalid returned companion %s', async (invalidId) => {
    const h = harness();
    h.rpc.mockResolvedValue(result(invalidId));
    expect(await h.fetch('balance')).toBeNull();
    expect(h.status('balance')?.status).toBe('no-match');
    expect(h.bindings.moodCacheRef.current.size).toBe(0);
  });

  it('deduplicates a same-lane retry while allowing the other lanes to load', async () => {
    const h = harness();
    const pending = deferred<RpcResult>();
    h.rpc.mockReturnValue(pending.promise);
    const first = h.fetch('bold');
    const retry = h.fetch('bold', true);
    await flushPromises();
    expect(h.rpc).toHaveBeenCalledTimes(1);
    pending.resolve(result('bold-result'));
    expect((await first)?.layer_fragrance_id).toBe('bold-result');
    expect((await retry)?.layer_fragrance_id).toBe('bold-result');
  });

  it.each([
    { date: '2026-12-04' }, { context: 'evening' }, { temperature: 40 }, { userId: 'account-b' },
  ])('ignores old scope results after %j changes', async (scopeChange) => {
    const h = harness();
    const pending = deferred<RpcResult>();
    h.rpc.mockReturnValue(pending.promise);
    const first = h.ensure('balance', 0);
    await flushPromises();
    h.changeScope(scopeChange);
    pending.resolve(result('stale-companion'));
    expect(await first).toEqual([]);
    expect(h.bindings.moodCacheRef.current.size).toBe(0);
    expect(h.bindings.moodLaneStackRef.current.size).toBe(0);
    expect(h.bindings.moodRequestStateRef.current.size).toBe(0);
  });

  it('rejects an earlier A request after A → B → A and preserves both replacement in-flight owners', async () => {
    const h = harness();
    const old = deferred<RpcResult>();
    const replacement = deferred<RpcResult>();
    h.rpc.mockReturnValueOnce(old.promise).mockReturnValueOnce(replacement.promise);
    const first = h.ensure('balance', 0);
    await flushPromises();
    h.changeScope({ context: 'evening' });
    h.changeScope({ context: 'daily' });
    const latest = h.ensure('balance', 0);
    await flushPromises();
    const latestMoodOwner = h.bindings.moodInFlightRef.current.get(h.key('balance'));
    const latestLaneOwner = h.bindings.moodLaneInFlightRef.current.get(h.key('balance'));
    old.resolve(result('old-a-result'));
    expect(await first).toEqual([]);
    expect(h.bindings.moodInFlightRef.current.get(h.key('balance'))).toBe(latestMoodOwner);
    expect(h.bindings.moodLaneInFlightRef.current.get(h.key('balance'))).toBe(latestLaneOwner);
    expect(h.status('balance')?.status).toBe('loading');
    expect(h.bindings.moodCacheRef.current.size).toBe(0);
    replacement.resolve(result('new-a-result'));
    expect((await latest)[0].layer_fragrance_id).toBe('new-a-result');
    expect(h.bindings.moodInFlightRef.current.size).toBe(0);
    expect(h.bindings.moodLaneInFlightRef.current.size).toBe(0);
  });

  it('keeps the latest requested mode selected when responses arrive in reverse order', async () => {
    const h = harness();
    h.seed('balance', ['balance-current']);
    const bold = deferred<RpcResult>();
    const smooth = deferred<RpcResult>();
    h.rpc.mockImplementation((_name, args: any) => args.p_mode === 'bold' ? bold.promise : smooth.promise);
    h.select('bold');
    h.select('smooth');
    await flushPromises();
    expect(h.state.selectedMood).toBe('balance');
    smooth.resolve(result('smooth-result'));
    await flushPromises();
    expect(h.state.selectedMood).toBe('smooth');
    bold.resolve(result('bold-result'));
    await flushPromises();
    expect(h.state.selectedMood).toBe('smooth');
    expect(h.bindings.moodLaneStackRef.current.get(h.key('bold'))[0].layer_fragrance_id).toBe('bold-result');
  });

  it('prevents an old cycle completion from advancing a mode after a newer cached selection', async () => {
    const h = harness();
    h.seed('balance', ['balance-current']);
    h.seed('bold', ['bold-current']);
    const cycle = deferred<RpcResult>();
    h.rpc.mockReturnValue(cycle.promise);
    h.select('balance');
    await flushPromises();
    h.select('bold');
    expect(h.state.selectedMood).toBe('bold');
    cycle.resolve(result('balance-next'));
    await flushPromises();
    expect(h.state.selectedMood).toBe('bold');
    expect(h.state.indices.balance).toBe(0);
    expect(h.bindings.moodCacheRef.current.get(h.key('balance'))?.layer_fragrance_id).toBe('balance-current');
  });

  it('lets a current-mode re-tap supersede a pending switch to another mode', async () => {
    const h = harness();
    h.seed('balance', ['balance-current']);
    const bold = deferred<RpcResult>();
    const cycle = deferred<RpcResult>();
    h.rpc.mockImplementation((_name, args: any) => args.p_mode === 'bold' ? bold.promise : cycle.promise);
    h.select('bold');
    h.select('balance');
    await flushPromises();
    cycle.resolve(result('balance-next'));
    await flushPromises();
    expect(h.state.selectedMood).toBe('balance');
    expect(h.state.indices.balance).toBe(1);
    bold.resolve(result('bold-late'));
    await flushPromises();
    expect(h.state.selectedMood).toBe('balance');
    expect(h.state.indices.balance).toBe(1);
  });

  it('warms only the old anchor lane without changing the new anchor selection or status', async () => {
    const h = harness();
    const pending = deferred<RpcResult>();
    h.rpc.mockReturnValue(pending.promise);
    h.select('bold');
    await flushPromises();
    h.changeAnchor('anchor-b');
    pending.resolve(result('anchor-a-bold'));
    await flushPromises();
    expect(h.state.selectedMood).toBe('balance');
    expect(h.status('bold')).toBeUndefined();
    expect(h.status('bold', 'anchor-a')?.status).toBe('available');
  });

  it('blocks mode mutations on locked/read-only cards and never calls signed-in Wild or guest requests', async () => {
    const h = harness();
    h.bindings.layerModeViewRef.current.editable = false;
    h.select('bold');
    await flushPromises();
    expect(h.rpc).not.toHaveBeenCalled();
    expect(await h.fetch('wild')).toBeNull();
    expect(await h.ensure('wild', 0)).toEqual([]);
    h.changeScope({ isGuestMode: true });
    expect(await h.fetch('balance')).toBeNull();
    expect(await h.ensure('balance', 0)).toEqual([]);
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it('wraps an exhausted explicit cycle through its existing qualified lane and remains available', async () => {
    const h = harness();
    h.seed('balance', ['first-qualified', 'second-qualified']);
    h.bindings.setSignedInLayerIdxByMood(() => ({ ...h.state.indices, balance: 1 }));
    h.render().syncMoodLaneSelectedEntry(h.key('balance'), 1);
    h.select('balance');
    await flushPromises();
    expect((h.rpc.mock.calls[0][1] as any).p_exclude_fragrance_ids).toEqual([
      'first-qualified', 'second-qualified',
    ]);
    expect(h.status('balance')?.status).toBe('available');
    expect(h.state.selectedMood).toBe('balance');
    expect(h.state.indices.balance).toBe(0);
    expect(h.bindings.moodCacheRef.current.get(h.key('balance'))?.layer_fragrance_id).toBe('first-qualified');
    expect(h.bindings.readMoodLaneStack(h.key('balance')).map((item: Entry) => item.layer_fragrance_id)).toEqual([
      'first-qualified', 'second-qualified',
    ]);
  });

  it('waits for the authoritative home-seed refresh before cycling and never restores the stale seed', async () => {
    const h = harness();
    h.seed('balance', ['stale-home-seed'], true);
    const refresh = deferred<RpcResult>();
    const cycle = deferred<RpcResult>();
    h.rpc.mockReturnValueOnce(refresh.promise).mockReturnValueOnce(cycle.promise);
    const pendingRefresh = h.fetch('balance');
    await flushPromises();
    h.select('balance');
    await flushPromises();
    expect(h.rpc).toHaveBeenCalledTimes(1);
    refresh.resolve(result('dated-first'));
    await pendingRefresh;
    await flushPromises();
    expect(h.rpc).toHaveBeenCalledTimes(2);
    expect((h.rpc.mock.calls[1][1] as any).p_exclude_fragrance_ids).toEqual(['dated-first']);
    cycle.resolve(result('dated-second'));
    await flushPromises();
    expect(h.state.indices.balance).toBe(1);
    expect(h.bindings.readMoodLaneStack(h.key('balance')).map((item: Entry) => item.layer_fragrance_id)).toEqual([
      'dated-first', 'dated-second',
    ]);
    expect(h.bindings.moodCacheRef.current.get(h.key('balance'))?.layer_fragrance_id).toBe('dated-second');
  });

  it('invalidates pre-feedback requests and keeps the feedback replacement owner and exclusions', async () => {
    const h = harness();
    h.seed('balance', ['rejected-companion']);
    const beforeFeedback = deferred<RpcResult>();
    const replacement = deferred<RpcResult>();
    let datedRequestCount = 0;
    h.rpc.mockImplementation((name) => {
      if (name === 'submit_layer_recommendation_feedback_v1') return Promise.resolve(result());
      datedRequestCount += 1;
      return datedRequestCount === 1 ? beforeFeedback.promise : replacement.promise;
    });
    h.select('balance');
    await flushPromises();
    const pendingFeedback = h.feedback({
      feedbackType: 'doesnt_work', anchorFragranceId: 'anchor-a',
      companionFragranceId: 'rejected-companion', layerMode: 'balance',
      context: 'daily', wearDate: '2026-12-03',
    });
    await flushPromises();
    const replacementMoodOwner = h.bindings.moodInFlightRef.current.get(h.key('balance'));
    const replacementLaneOwner = h.bindings.moodLaneInFlightRef.current.get(h.key('balance'));
    expect(replacementMoodOwner).toBeDefined();
    expect(replacementLaneOwner).toBeDefined();
    expect((h.rpc.mock.calls[2][1] as any).p_exclude_fragrance_ids).toEqual(['rejected-companion']);
    beforeFeedback.resolve(result('old-before-feedback'));
    await flushPromises();
    expect(h.bindings.moodInFlightRef.current.get(h.key('balance'))).toBe(replacementMoodOwner);
    expect(h.bindings.moodLaneInFlightRef.current.get(h.key('balance'))).toBe(replacementLaneOwner);
    expect(h.bindings.moodCacheRef.current.has(h.key('balance'))).toBe(false);
    expect(h.status('balance')?.status).toBe('loading');
    replacement.resolve(result('feedback-replacement'));
    await pendingFeedback;
    expect(h.status('balance')?.status).toBe('available');
    expect(h.bindings.readMoodLaneStack(h.key('balance')).map((item: Entry) => item.layer_fragrance_id)).toEqual([
      'feedback-replacement',
    ]);
    expect(h.rpc.mock.calls.map(([name]) => name)).toEqual([
      'get_layer_for_card_mode_v2', 'submit_layer_recommendation_feedback_v1', 'get_layer_for_card_mode_v2',
    ]);
  });

  it('keeps a newer cached cycle selected when an older retry resolves', async () => {
    const h = harness();
    h.seed('balance', ['cached-a', 'cached-b']);
    h.render().updateMoodRequestState(h.key('balance'), 'error', 'Retry this mode');
    const retry = deferred<RpcResult>();
    h.rpc.mockReturnValue(retry.promise);
    h.select('balance', true);
    await flushPromises();
    expect(h.status('balance')?.status).toBe('loading');
    // The next accepted tap can advance through the existing qualified lane
    // while its older retry is pending.
    h.select('balance');
    expect(h.state.indices.balance).toBe(1);
    expect(h.resolved('balance')?.layer_fragrance_id).toBe('cached-b');
    retry.resolve(result('older-retry-c'));
    await flushPromises();
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(h.state.selectedMood).toBe('balance');
    expect(h.state.indices.balance).toBe(1);
    expect(h.bindings.readMoodLaneStack(h.key('balance')).map((item: Entry) => item.layer_fragrance_id)).toEqual([
      'cached-a', 'cached-b',
    ]);
    expect(h.resolved('balance')?.layer_fragrance_id).toBe('cached-b');
  });

  it('records successful feedback after a newer mode selection without replacing that selection', async () => {
    const h = harness();
    h.seed('balance', ['rejected-companion', 'balance-safe']);
    h.seed('bold', ['bold-safe', 'rejected-companion']);
    const oldSmooth = deferred<RpcResult>();
    const submitted = deferred<RpcResult>();
    h.rpc.mockImplementation((name) => name === 'submit_layer_recommendation_feedback_v1'
      ? submitted.promise : oldSmooth.promise);
    const pendingSmooth = h.ensure('smooth', 0);
    await flushPromises();
    const feedback = h.feedback({
      feedbackType: 'doesnt_work', anchorFragranceId: 'anchor-a',
      companionFragranceId: 'rejected-companion', layerMode: 'balance',
    });
    await flushPromises();
    h.select('bold');
    expect(h.state.selectedMood).toBe('bold');
    expect(h.resolved('bold')?.layer_fragrance_id).toBe('bold-safe');
    submitted.resolve(result());
    await feedback;
    expect(h.bindings.collectLayerFeedbackImmediateExclusionIds('anchor-a')).toEqual(['rejected-companion']);
    expect(h.bindings.readMoodLaneStack(h.key('balance')).map((item: Entry) => item.layer_fragrance_id)).toEqual([
      'balance-safe',
    ]);
    expect(h.bindings.readMoodLaneStack(h.key('bold')).map((item: Entry) => item.layer_fragrance_id)).toEqual([
      'bold-safe',
    ]);
    expect(h.bindings.moodInFlightRef.current.has(h.key('smooth'))).toBe(false);
    expect(h.bindings.moodLaneInFlightRef.current.has(h.key('smooth'))).toBe(false);
    expect(h.state.selectedMood).toBe('bold');
    expect(h.resolved('bold')?.layer_fragrance_id).toBe('bold-safe');
    expect(h.bindings.setLayerExpanded).not.toHaveBeenCalled();
    oldSmooth.resolve(result('rejected-companion'));
    expect(await pendingSmooth).toEqual([]);
    expect(h.status('smooth')?.status).toBe('unloaded');
    expect(h.bindings.moodCacheRef.current.has(h.key('smooth'))).toBe(false);
    expect(h.rpc.mock.calls.map(([name]) => name)).toEqual([
      'get_layer_for_card_mode_v2', 'submit_layer_recommendation_feedback_v1',
    ]);
  });

  it.each(['old-first', 'replacement-first'] as const)(
    'resumes a pending newer mode with fresh feedback exclusions (%s)',
    async (completionOrder) => {
      const h = harness();
      h.seed('balance', ['rejected-companion']);
      const submitted = deferred<RpcResult>();
      const oldBold = deferred<RpcResult>();
      const freshBold = deferred<RpcResult>();
      let datedRequestCount = 0;
      h.rpc.mockImplementation((name) => {
        if (name === 'submit_layer_recommendation_feedback_v1') return submitted.promise;
        datedRequestCount += 1;
        return datedRequestCount === 1 ? oldBold.promise : freshBold.promise;
      });
      const feedback = h.feedback({
        feedbackType: 'doesnt_work', anchorFragranceId: 'anchor-a',
        companionFragranceId: 'rejected-companion', layerMode: 'balance',
      });
      h.select('bold');
      await flushPromises();
      expect(h.rpc).toHaveBeenCalledTimes(2);
      expect(h.state.selectedMood).toBe('balance');
      expect(h.bindings.pendingMoodSelectionRef.current).not.toBeNull();
      submitted.resolve(result());
      await feedback;
      await flushPromises();
      expect(h.rpc).toHaveBeenCalledTimes(3);
      const datedCalls = h.rpc.mock.calls.filter(([name]) => name === 'get_layer_for_card_mode_v2');
      expect((datedCalls[0][1] as any).p_exclude_fragrance_ids).toBeUndefined();
      expect((datedCalls[1][1] as any).p_exclude_fragrance_ids).toEqual(['rejected-companion']);
      expect(h.status('bold')?.status).toBe('loading');
      const replacementOwner = h.bindings.moodInFlightRef.current.get(h.key('bold'));
      if (completionOrder === 'old-first') {
        oldBold.resolve(result('rejected-companion'));
        await flushPromises();
        expect(h.state.selectedMood).toBe('balance');
        expect(h.status('bold')?.status).toBe('loading');
        expect(h.bindings.moodInFlightRef.current.get(h.key('bold'))).toBe(replacementOwner);
        freshBold.resolve(result('fresh-bold'));
      } else {
        freshBold.resolve(result('fresh-bold'));
        await flushPromises();
        expect(h.state.selectedMood).toBe('bold');
        oldBold.resolve(result('rejected-companion'));
      }
      await flushPromises();
      expect(h.state.selectedMood).toBe('bold');
      expect(h.resolved('bold')?.layer_fragrance_id).toBe('fresh-bold');
      expect(h.status('bold')?.status).toBe('available');
      expect(h.bindings.pendingMoodSelectionRef.current).toBeNull();
      expect(h.bindings.signedInModeHistoryRef.current).toEqual([{ mood: 'balance', layerIndex: 0 }]);
      expect(h.bindings.setSignedInModeHistory).toHaveBeenCalledTimes(1);
      expect(h.bindings.setLayerExpanded).not.toHaveBeenCalled();
      expect(h.rpc.mock.calls.filter(([name]) => name === 'submit_layer_recommendation_feedback_v1')).toHaveLength(1);
    },
  );

  it('keeps a resumed cached retry pending until its fresh generation resolves', async () => {
    const h = harness();
    h.seed('balance', ['rejected-companion', 'still-qualified']);
    h.render().updateMoodRequestState(h.key('balance'), 'error', 'Mode refresh failed');
    const submitted = deferred<RpcResult>();
    const oldRetry = deferred<RpcResult>();
    const freshRetry = deferred<RpcResult>();
    let datedRequestCount = 0;
    h.rpc.mockImplementation((name) => {
      if (name === 'submit_layer_recommendation_feedback_v1') return submitted.promise;
      datedRequestCount += 1;
      return datedRequestCount === 1 ? oldRetry.promise : freshRetry.promise;
    });
    const feedback = h.feedback({
      feedbackType: 'doesnt_work', anchorFragranceId: 'anchor-a',
      companionFragranceId: 'rejected-companion', layerMode: 'balance',
    });
    h.select('balance', true);
    await flushPromises();
    submitted.resolve(result());
    await feedback;
    await flushPromises();
    expect(h.rpc).toHaveBeenCalledTimes(3);
    expect((h.rpc.mock.calls[2][1] as any).p_exclude_fragrance_ids).toEqual(['rejected-companion']);
    oldRetry.resolve(result('obsolete-retry'));
    await flushPromises();
    expect(h.bindings.pendingMoodSelectionRef.current).not.toBeNull();
    expect(h.status('balance')?.status).toBe('loading');
    expect(h.resolved('balance')?.layer_fragrance_id).toBe('still-qualified');
    freshRetry.resolve(result('fresh-retry'));
    await flushPromises();
    expect(h.bindings.pendingMoodSelectionRef.current).toBeNull();
    expect(h.status('balance')?.status).toBe('available');
    expect(h.resolved('balance')?.layer_fragrance_id).toBe('fresh-retry');
    expect(h.bindings.readMoodLaneStack(h.key('balance')).map((item: Entry) => item.layer_fragrance_id)).toEqual([
      'fresh-retry',
    ]);
    expect(h.bindings.setSignedInModeHistory).not.toHaveBeenCalled();
    expect(h.bindings.setLayerExpanded).not.toHaveBeenCalled();
  });

  it('refreshes a deeper seeded lane before accepting a cached cycle candidate', async () => {
    const h = harness();
    h.seed('balance', ['seed-a', 'seed-b'], true);
    const refresh = deferred<RpcResult>();
    const cycle = deferred<RpcResult>();
    h.rpc.mockReturnValueOnce(refresh.promise).mockReturnValueOnce(cycle.promise);
    h.select('balance');
    await flushPromises();
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(h.state.indices.balance).toBe(0);
    expect(h.resolved('balance')?.layer_fragrance_id).toBe('seed-a');
    refresh.resolve(result('dated-c'));
    await flushPromises();
    expect(h.rpc).toHaveBeenCalledTimes(2);
    expect((h.rpc.mock.calls[1][1] as any).p_exclude_fragrance_ids).toEqual(['dated-c']);
    cycle.resolve(result('dated-d'));
    await flushPromises();
    expect(h.state.indices.balance).toBe(1);
    expect(h.resolved('balance')?.layer_fragrance_id).toBe('dated-d');
    expect(h.bindings.readMoodLaneStack(h.key('balance')).map((item: Entry) => item.layer_fragrance_id)).toEqual([
      'dated-c', 'dated-d',
    ]);
  });

  it('hydrates saved exclusions once before exposing caches or launching parallel mode reads', async () => {
    const h = harness();
    h.seed('balance', ['rejected-companion']);
    const saved = deferred<any[]>();
    h.bindings.layerFeedbackHydrationRef.current.status = 'unloaded';
    h.bindings.readAcknowledgedLayerFeedbackActions.mockReturnValue(saved.promise);
    h.rpc.mockImplementation(async (_name, args: any) => result(`${args.p_mode}-fresh`));
    const balance = h.fetch('balance');
    const bold = h.ensure('bold', 0);
    await flushPromises();
    expect(h.rpc).not.toHaveBeenCalled();
    expect(h.resolved('balance')).toBeNull();
    expect(h.bindings.readAcknowledgedLayerFeedbackActions).toHaveBeenCalledTimes(1);
    saved.resolve([{ p_anchor_fragrance_id: 'anchor-a', p_companion_fragrance_id: 'rejected-companion',
      p_feedback_type: 'too_weak', p_wear_date: '2026-12-03', p_context: 'daily' }]);
    expect((await balance)?.layer_fragrance_id).toBe('balance-fresh');
    expect((await bold)[0].layer_fragrance_id).toBe('bold-fresh');
    expect(h.rpc).toHaveBeenCalledTimes(2);
    expect(h.rpc.mock.calls.every(([, args]: any) => args.p_exclude_fragrance_ids.includes('rejected-companion'))).toBe(true);
    expect(h.resolved('balance')?.layer_fragrance_id).toBe('balance-fresh');
  });

  it('merges acknowledged and newly recorded exclusions instead of losing either set', async () => {
    const h = harness();
    h.bindings.layerFeedbackHydrationRef.current.status = 'unloaded';
    h.bindings.layerFeedbackImmediateExclusionsRef.current = [
      { anchorId: 'anchor-a', companionId: 'current-correction', feedbackType: 'too_strong',
        wearDate: '2026-12-03', context: 'daily' },
    ];
    h.bindings.readAcknowledgedLayerFeedbackActions.mockResolvedValue([
      { p_anchor_fragrance_id: 'anchor-a', p_companion_fragrance_id: 'saved-correction',
        p_feedback_type: 'too_weak', p_wear_date: '2026-12-03', p_context: 'daily' },
    ]);
    await h.render().ensureLayerFeedbackExclusionsReady();
    expect(h.bindings.collectLayerFeedbackImmediateExclusionIds('anchor-a')).toEqual([
      'saved-correction', 'current-correction',
    ]);
  });

  it('restores application corrections only in their slot, and hard feedback across slots and directions', async () => {
    const h = harness();
    h.bindings.layerFeedbackHydrationRef.current.status = 'unloaded';
    h.bindings.readAcknowledgedLayerFeedbackActions.mockResolvedValue([
      { p_anchor_fragrance_id: 'anchor-a', p_companion_fragrance_id: 'forward-weak',
        p_feedback_type: 'too_weak', p_wear_date: '2026-12-03', p_context: 'daily' },
      { p_anchor_fragrance_id: 'reverse-rejected', p_companion_fragrance_id: 'anchor-a', p_feedback_type: 'doesnt_work' },
      { p_anchor_fragrance_id: 'reverse-strong', p_companion_fragrance_id: 'anchor-a',
        p_feedback_type: 'too_strong', p_wear_date: '2026-12-03', p_context: 'daily' },
    ]);
    await h.render().ensureLayerFeedbackExclusionsReady();
    expect(h.bindings.collectLayerFeedbackImmediateExclusionIds('anchor-a')).toEqual(['forward-weak', 'reverse-rejected']);
    h.changeScope({ date: '2026-12-05' });
    h.render();
    expect(h.bindings.collectLayerFeedbackImmediateExclusionIds('anchor-a')).toEqual(['reverse-rejected']);
    h.changeScope({ date: '2026-12-03', context: 'work' });
    h.render();
    expect(h.bindings.collectLayerFeedbackImmediateExclusionIds('anchor-a')).toEqual(['reverse-rejected']);
    expect(h.bindings.readAcknowledgedLayerFeedbackActions).toHaveBeenCalledTimes(1);
  });

  it('fails closed on saved-receipt errors and allows an explicit hydration retry', async () => {
    const h = harness();
    h.seed('balance', ['cached-layer']);
    h.bindings.layerFeedbackHydrationRef.current.status = 'unloaded';
    h.bindings.readAcknowledgedLayerFeedbackActions.mockRejectedValueOnce(new Error('Corrupt saved receipt'));
    expect(await h.fetch('balance')).toBeNull();
    expect(h.rpc).not.toHaveBeenCalled();
    expect(h.resolved('balance')).toBeNull();
    expect(h.status('balance')?.status).toBe('error');
    h.bindings.readAcknowledgedLayerFeedbackActions.mockResolvedValue([]);
    h.rpc.mockResolvedValue(result('retried-layer'));
    expect((await h.fetch('balance', true))?.layer_fragrance_id).toBe('retried-layer');
    expect(h.bindings.layerFeedbackHydrationRef.current.status).toBe('ready');
  });

  it('ignores an old account hydration result after an account switch', async () => {
    const h = harness();
    const accountA = deferred<any[]>();
    h.bindings.layerFeedbackHydrationRef.current.status = 'unloaded';
    h.bindings.readAcknowledgedLayerFeedbackActions.mockImplementation((userId: string) => userId === 'account-a'
      ? accountA.promise : Promise.resolve([
        { p_anchor_fragrance_id: 'anchor-a', p_companion_fragrance_id: 'account-b-correction',
          p_feedback_type: 'too_weak', p_wear_date: '2026-12-03', p_context: 'daily' },
      ]));
    const stale = h.fetch('balance');
    await flushPromises();
    h.changeScope({ userId: 'account-b' });
    h.rpc.mockResolvedValue(result('account-b-layer'));
    expect((await h.fetch('balance'))?.layer_fragrance_id).toBe('account-b-layer');
    accountA.resolve([{ p_anchor_fragrance_id: 'anchor-a', p_companion_fragrance_id: 'account-a-correction', p_feedback_type: 'too_strong' }]);
    expect(await stale).toBeNull();
    expect(h.bindings.collectLayerFeedbackImmediateExclusionIds('anchor-a')).toEqual(['account-b-correction']);
    expect(h.bindings.layerFeedbackHydrationRef.current.userId).toBe('account-b');
  });

  it('uses only the dated read RPC during selection and cycling', async () => {
    const h = harness();
    h.rpc.mockResolvedValueOnce(result('bold-first')).mockResolvedValueOnce(result('bold-next'));
    h.select('bold');
    await flushPromises();
    h.select('bold');
    await flushPromises();
    expect(h.rpc).toHaveBeenCalledTimes(2);
    expect(h.rpc.mock.calls.every(([name]) => name === 'get_layer_for_card_mode_v2')).toBe(true);
    expect(modes.map((mood) => h.state.indices[mood])).toEqual([0, 1, 0, 0]);
  });
});
