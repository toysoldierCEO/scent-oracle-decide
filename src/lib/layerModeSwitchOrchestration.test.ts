import { describe, expect, it } from 'vitest';
import {
  buildLayerModeScopeKey,
  ownsLayerModeRequest,
  shouldCommitLayerModeSelection,
} from './layerModeSwitchOrchestration';

const slot = {
  userId: 'account-a',
  isGuestMode: false,
  date: '2026-12-03',
  context: 'daily',
  temperature: 12,
};
const scope = buildLayerModeScopeKey(slot);

function selection(overrides: Partial<Parameters<typeof shouldCommitLayerModeSelection>[0]> = {}) {
  return {
    requestId: 4,
    latestRequestId: 4,
    requestedAnchorId: 'anchor-a',
    activeAnchorId: 'anchor-a',
    requestedScope: scope,
    activeScope: scope,
    requestedEpoch: 2,
    activeEpoch: 2,
    resolvedCandidateCount: 1,
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => { resolve = complete; });
  return { promise, resolve };
}

describe('layer mode request scope', () => {
  it('is stable for the same recommendation inputs', () => {
    expect(buildLayerModeScopeKey({ ...slot })).toBe(scope);
  });

  it.each([
    { userId: 'account-b' },
    { userId: null },
    { isGuestMode: true },
    { date: '2026-12-04' },
    { context: 'evening' },
    { temperature: 13 },
  ])('isolates a changed recommendation input: %j', (changed) => {
    expect(buildLayerModeScopeKey({ ...slot, ...changed })).not.toBe(scope);
    expect(shouldCommitLayerModeSelection(selection({
      activeScope: buildLayerModeScopeKey({ ...slot, ...changed }),
    }))).toBe(false);
  });

  it('distinguishes unknown temperature from zero and normalizes absent values', () => {
    const unknown = buildLayerModeScopeKey({ ...slot, temperature: null });
    expect(buildLayerModeScopeKey({ ...slot, temperature: undefined })).toBe(unknown);
    expect(buildLayerModeScopeKey({ ...slot, temperature: 0 })).not.toBe(unknown);
    expect(buildLayerModeScopeKey({ ...slot, userId: undefined })).toBe(
      buildLayerModeScopeKey({ ...slot, userId: null }),
    );
  });

  it('keeps delimiters inside account and context fields unambiguous', () => {
    expect(buildLayerModeScopeKey({ ...slot, userId: 'a|b', context: 'c' })).not.toBe(
      buildLayerModeScopeKey({ ...slot, userId: 'a', context: 'b|c' }),
    );
  });
});

describe('layer mode selection and cycling completion', () => {
  it('commits a resolved current request', () => {
    expect(shouldCommitLayerModeSelection(selection())).toBe(true);
  });

  it('rejects an outdated user intent, a changed anchor, and an unresolved result', () => {
    expect(shouldCommitLayerModeSelection(selection({ requestId: 3 }))).toBe(false);
    expect(shouldCommitLayerModeSelection(selection({ activeAnchorId: 'anchor-b' }))).toBe(false);
    expect(shouldCommitLayerModeSelection(selection({ activeAnchorId: null }))).toBe(false);
    expect(shouldCommitLayerModeSelection(selection({ resolvedCandidateCount: 0 }))).toBe(false);
  });

  it('permits a confirmed empty or failed view only for the current request', () => {
    const empty = selection({ resolvedCandidateCount: 0, allowEmpty: true });
    expect(shouldCommitLayerModeSelection(empty)).toBe(true);
    expect(shouldCommitLayerModeSelection({ ...empty, requestId: 3 })).toBe(false);
    expect(shouldCommitLayerModeSelection({ ...empty, activeAnchorId: 'anchor-b' })).toBe(false);
    expect(shouldCommitLayerModeSelection({ ...empty, activeScope: 'other' })).toBe(false);
    expect(shouldCommitLayerModeSelection({ ...empty, activeEpoch: 3 })).toBe(false);
  });

  it('rejects an old request after navigating away and back to the identical scope', () => {
    expect(shouldCommitLayerModeSelection(selection({ activeEpoch: 4 }))).toBe(false);
  });

  it('does not let a slow cycle replace a newer mode selection', async () => {
    const pendingCycle = deferred<number>();
    let activeLayer = 'balance-1';
    let latestRequestId = 4;
    const cycle = pendingCycle.promise.then((count) => {
      if (shouldCommitLayerModeSelection(selection({
        latestRequestId,
        resolvedCandidateCount: count,
      }))) activeLayer = 'balance-2';
    });

    latestRequestId = 5;
    activeLayer = 'smooth-1';
    pendingCycle.resolve(2);
    await cycle;
    expect(activeLayer).toBe('smooth-1');
  });

  it('does not let a slow selection replace a newer cycle on the visible mode', async () => {
    const pendingSelection = deferred<number>();
    let activeLayer = 'balance-1';
    let latestRequestId = 4;
    const select = pendingSelection.promise.then((count) => {
      if (shouldCommitLayerModeSelection(selection({
        latestRequestId,
        resolvedCandidateCount: count,
      }))) activeLayer = 'bold-1';
    });

    latestRequestId = 5;
    activeLayer = 'balance-2';
    pendingSelection.resolve(1);
    await select;
    expect(activeLayer).toBe('balance-2');
  });
});

describe('layer mode in-flight request ownership', () => {
  it('cleans up the current request when it finishes', async () => {
    const pending = deferred<void>();
    const requests = new Map([['balance', pending.promise]]);
    const completion = pending.promise.finally(() => {
      if (ownsLayerModeRequest(requests, 'balance', pending.promise)) requests.delete('balance');
    });
    pending.resolve();
    await completion;
    expect(requests.size).toBe(0);
  });

  it('preserves a replacement request when an old request finishes', async () => {
    const first = deferred<void>();
    const replacement = deferred<void>();
    const requests = new Map([['balance', first.promise]]);
    const oldCompletion = first.promise.finally(() => {
      if (ownsLayerModeRequest(requests, 'balance', first.promise)) requests.delete('balance');
    });
    requests.set('balance', replacement.promise);
    first.resolve();
    await oldCompletion;
    expect(requests.get('balance')).toBe(replacement.promise);
    replacement.resolve();
  });

  it('keeps other modes independent when one mode completes', async () => {
    const balance = deferred<void>();
    const bold = deferred<void>();
    const requests = new Map([
      ['balance', balance.promise],
      ['bold', bold.promise],
    ]);
    const boldCompletion = bold.promise.finally(() => {
      if (ownsLayerModeRequest(requests, 'bold', bold.promise)) requests.delete('bold');
    });
    bold.resolve();
    await boldCompletion;
    expect(requests.get('balance')).toBe(balance.promise);
    expect(requests.has('bold')).toBe(false);
    balance.resolve();
  });
});
