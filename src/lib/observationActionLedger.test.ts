import { createHash, webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createObservationActionLedger,
  OBSERVATION_ACTION_STORAGE_PREFIX,
  type ActionReceiptStorage,
  type ObservationActionDescriptor,
} from './observationActionLedger';
import { prepareDailyLayerWearAction } from './dailyLayerMemory';
import { prepareLayerFeedbackAction } from './layerFeedbackMemory';

const digest = async (value: string) => createHash('sha256').update(value).digest('hex');
const descriptor: ObservationActionDescriptor = {
  userId: 'account-a', kind: 'daily-layer-wear',
  identity: { date: '2026-12-04', context: 'daily', anchor: 'anchor-a', companion: 'layer-a', mode: 'balance', ratio: '2:1' },
};
const params = (key: string) => ({ p_user: 'account-a', p_idempotency_key: key, presentation: { label: 'Original snapshot' } });

function storageFixture() {
  const values = new Map<string, string>();
  const backend: ActionReceiptStorage = {
    get length() { return values.size; },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
  };
  return { values, backend, ledger: () => createObservationActionLedger({ storage: () => backend, digest }) };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => { resolve = res; });
  return { promise, resolve };
}

describe('persistent observation action lifecycle', () => {
  it('durably captures an account-scoped immutable snapshot before sending', async () => {
    const fixture = storageFixture();
    const ledger = fixture.ledger();
    const action = await ledger.prepare(descriptor, params);
    expect(action.idempotencyKey).toMatch(/^[\da-f]{8}-[\da-f]{4}-8[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
    expect([...fixture.values.keys()][0]).toContain(`${OBSERVATION_ACTION_STORAGE_PREFIX}account-a:daily-layer-wear:`);
    const stored = JSON.parse([...fixture.values.values()][0]);
    expect(stored).toMatchObject({ version: 1, state: 'pending', userId: 'account-a', idempotencyKey: action.idempotencyKey });
    expect(stored.payloadSignature).toMatch(/^[\da-f]{64}$/);
    const send = vi.fn(async (payload) => {
      expect(JSON.parse([...fixture.values.values()][0]).state).toBe('pending');
      expect(payload).toEqual(action.params);
      expect(Object.isFrozen(payload)).toBe(true);
      expect(Object.isFrozen(payload.presentation)).toBe(true);
    });
    await ledger.submit(action, send);
    expect(JSON.parse([...fixture.values.values()][0]).state).toBe('acknowledged');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('reuses the action after response loss and reload, even if optional display metadata changes', async () => {
    const fixture = storageFixture();
    const firstPage = fixture.ledger();
    const action = await firstPage.prepare(descriptor, params);
    const inserted = new Set<string>();
    const ambiguousSend = vi.fn(async (payload: ReturnType<typeof params>) => {
      inserted.add(payload.p_idempotency_key); // Simulate commit, then response loss.
      throw new Error('Response lost');
    });
    await expect(firstPage.submit(action, ambiguousSend)).rejects.toThrow('Response lost');
    expect(JSON.parse([...fixture.values.values()][0]).state).toBe('pending');
    const reloadedPage = fixture.ledger();
    const retry = await reloadedPage.prepare(descriptor, (key) => ({ ...params(key), presentation: { label: 'Later enrichment' } }));
    expect(retry.idempotencyKey).toBe(action.idempotencyKey);
    expect(retry.params.presentation.label).toBe('Original snapshot');
    const retrySend = vi.fn(async (payload: ReturnType<typeof params>) => { inserted.add(payload.p_idempotency_key); });
    await reloadedPage.submit(retry, retrySend);
    expect(inserted.size).toBe(1);
    const anotherReload = fixture.ledger();
    const repeated = await anotherReload.prepare(descriptor, params);
    const receipt = await anotherReload.submit(repeated, retrySend);
    expect(receipt.status).toBe('already-acknowledged');
    expect(retrySend).toHaveBeenCalledTimes(1);
  });

  it('shares a pending send and acknowledges a successful repeated action without another request', async () => {
    const fixture = storageFixture();
    const ledger = fixture.ledger();
    const action = await ledger.prepare(descriptor, params);
    const pending = deferred();
    const send = vi.fn(() => pending.promise);
    const first = ledger.submit(action, send);
    const duplicate = ledger.submit(action, send);
    expect(duplicate).toBe(first);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    pending.resolve();
    await first;
    await ledger.submit(action, send);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('derives the same server key across separate clients and protects against a shared storage miss', async () => {
    const fixture = storageFixture();
    const first = fixture.ledger();
    const action = await first.prepare(descriptor, params);
    fixture.values.clear(); // Even deleting local receipts never rotates a logical action's UUID.
    const second = fixture.ledger();
    const recovered = await second.prepare(descriptor, params);
    expect(recovered.idempotencyKey).toBe(action.idempotencyKey);
    const serverRows = new Set<string>();
    const send = async (payload: ReturnType<typeof params>) => { serverRows.add(payload.p_idempotency_key); };
    await Promise.all([first.submit(action, send), second.submit(recovered, send)]);
    expect(serverRows.size).toBe(1);
  });

  it.each([
    { date: '2026-12-05' }, { context: 'work' }, { anchor: 'anchor-b' },
    { companion: 'layer-b' }, { mode: 'smooth' }, { ratio: '1:1' },
  ])('preserves a distinct action after identity change %j', async (change) => {
    const fixture = storageFixture();
    const ledger = fixture.ledger();
    const original = await ledger.prepare(descriptor, params);
    const changed = await ledger.prepare({ ...descriptor, identity: { ...descriptor.identity, ...change } }, params);
    expect(changed.idempotencyKey).not.toBe(original.idempotencyKey);
    const send = vi.fn(async () => undefined);
    await ledger.submit(original, send);
    await ledger.submit(changed, send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('keeps account and action-kind keys separate, without rebinding a stored account', async () => {
    const fixture = storageFixture();
    const ledger = fixture.ledger();
    const a = await ledger.prepare(descriptor, params);
    const b = await ledger.prepare({ ...descriptor, userId: 'account-b' }, (key) => ({ ...params(key), p_user: 'account-b' }));
    const feedback = await ledger.prepare({ ...descriptor, kind: 'layer-feedback' }, params);
    expect(new Set([a.idempotencyKey, b.idempotencyKey, feedback.idempotencyKey]).size).toBe(3);
    const send = vi.fn(async () => undefined);
    await expect(ledger.prepare({ ...descriptor, userId: 'account-b' }, params)).resolves.toMatchObject({ userId: 'account-b' });
    // Existing account-b preparation retains its original account-b payload.
    await expect(ledger.submit({ ...a, userId: 'account-b' }, send)).rejects.toThrow('no longer available');
    expect(send).not.toHaveBeenCalled();
  });

  it('separates local and production backend receipts even with the same fixture account UUID', async () => {
    const fixture = storageFixture();
    const production = createObservationActionLedger({ storage: () => fixture.backend, digest, backendScope: 'https://production.invalid' });
    const isolated = createObservationActionLedger({ storage: () => fixture.backend, digest, backendScope: 'http://127.0.0.1:54321' });
    const a = await production.prepare(descriptor, params);
    await production.submit(a, async () => undefined);
    const b = await isolated.prepare(descriptor, params);
    expect(b.idempotencyKey).not.toBe(a.idempotencyKey);
    const send = vi.fn(async () => undefined);
    await expect(isolated.submit(a, send)).rejects.toThrow('different backend');
    expect(send).not.toHaveBeenCalled();
    expect(await isolated.readAcknowledged('account-a', 'daily-layer-wear')).toEqual([]);
  });

  it('ignores identity property order and does not rotate receipts on clock changes', async () => {
    const fixture = storageFixture();
    let clock = 1;
    const ledger = createObservationActionLedger({ storage: () => fixture.backend, digest, now: () => clock });
    const a = await ledger.prepare(descriptor, params);
    await ledger.submit(a, async () => undefined);
    clock = 9_999_999_999_999;
    const b = await ledger.prepare({ ...descriptor, identity: Object.fromEntries(Object.entries(descriptor.identity).reverse()) }, params);
    expect(b.idempotencyKey).toBe(a.idempotencyKey);
    expect((await ledger.submit(b, async () => { throw new Error('Must not resend'); })).status).toBe('already-acknowledged');
  });

  it('does not send when storage cannot preserve the initial action', async () => {
    const fixture = storageFixture();
    vi.mocked(fixture.backend.setItem).mockImplementation(() => { throw new Error('Quota'); });
    await expect(fixture.ledger().prepare(descriptor, params)).rejects.toThrow('Could not preserve');
    const missing = createObservationActionLedger({ storage: () => null, digest });
    await expect(missing.prepare(descriptor, params)).rejects.toThrow('Could not read');
  });

  it('fails closed for a malformed or modified persisted action instead of making a new random key', async () => {
    const fixture = storageFixture();
    const ledger = fixture.ledger();
    const a = await ledger.prepare(descriptor, params);
    const [key, value] = [...fixture.values][0];
    fixture.values.set(key, '{corrupt');
    await expect(fixture.ledger().prepare(descriptor, params)).rejects.toThrow('unreadable');
    const changed = JSON.parse(value);
    changed.params.p_user = 'account-b';
    fixture.values.set(key, JSON.stringify(changed));
    const send = vi.fn(async () => undefined);
    await expect(ledger.submit(a, send)).rejects.toThrow('does not match');
    expect(send).not.toHaveBeenCalled();
  });

  it('rehydrates acknowledged actions only for the requested account and kind', async () => {
    const fixture = storageFixture();
    const ledger = fixture.ledger();
    const acknowledged = await ledger.prepare({ ...descriptor, kind: 'layer-feedback' }, params);
    const pending = await ledger.prepare({ ...descriptor, kind: 'layer-feedback', identity: { ...descriptor.identity, ratio: '1:1' } }, params);
    const accountB = await ledger.prepare({ ...descriptor, kind: 'layer-feedback', userId: 'account-b' },
      (key) => ({ ...params(key), p_user: 'account-b' }));
    const positive = await ledger.prepare(descriptor, params);
    await ledger.submit(acknowledged, async () => undefined);
    await ledger.submit(accountB, async () => undefined);
    await ledger.submit(positive, async () => undefined);
    fixture.values.set('sb-project-auth-token', 'never-read');
    vi.mocked(fixture.backend.getItem).mockClear();
    const reloaded = fixture.ledger();
    const actions = await reloaded.readAcknowledged<ReturnType<typeof params>>('account-a', 'layer-feedback');
    expect(actions.map((action) => action.idempotencyKey)).toEqual([acknowledged.idempotencyKey]);
    expect(actions.map((action) => action.idempotencyKey)).not.toContain(pending.idempotencyKey);
    expect(vi.mocked(fixture.backend.getItem).mock.calls.every(([key]) => key.startsWith(
      `${OBSERVATION_ACTION_STORAGE_PREFIX}account-a:layer-feedback:`,
    ))).toBe(true);
  });

  it('retains pending identity if acknowledgement storage fails after server success', async () => {
    const fixture = storageFixture();
    const ledger = fixture.ledger();
    const a = await ledger.prepare(descriptor, params);
    const serverRows = new Set<string>();
    vi.mocked(fixture.backend.setItem).mockImplementation((key, value) => {
      if (JSON.parse(value).state === 'acknowledged') throw new Error('Storage failed after commit');
      fixture.values.set(key, value);
    });
    const send = vi.fn(async (payload: ReturnType<typeof params>) => { serverRows.add(payload.p_idempotency_key); });
    await expect(ledger.submit(a, send)).rejects.toThrow('Could not preserve');
    expect(JSON.parse([...fixture.values.values()][0]).state).toBe('pending');
    vi.mocked(fixture.backend.setItem).mockImplementation((key, value) => { fixture.values.set(key, value); });
    const reload = fixture.ledger();
    const retry = await reload.prepare(descriptor, params);
    await reload.submit(retry, send);
    expect(serverRows.size).toBe(1);
    expect(retry.idempotencyKey).toBe(a.idempotencyKey);
  });
});

const wear = {
  anchorFragranceId: 'anchor-a', companionFragranceId: 'layer-a', wearDate: '2026-12-04', context: 'daily',
  layerMode: 'balance', ratioLabel: '2 Anchor : 1 Layer', anchorSprays: 2, companionSprays: 1,
};

describe('wear and correction logical action identity', () => {
  beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto);
    window.localStorage.clear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps positive-memory keys and original payloads through rehydration metadata changes', async () => {
    const first = await prepareDailyLayerWearAction('account-a', { ...wear, temperature: 42, presentation: { detail: 'Initial' } });
    const refreshed = await prepareDailyLayerWearAction('account-a', {
      ...wear, context: 'Daily', temperature: 43, recommendationIdentity: 'rehydrated-detail-key',
      presentation: { detail: 'Hydrated later' }, acceptanceSource: 'layer_card_wear_confirmed',
    });
    expect(refreshed.idempotencyKey).toBe(first.idempotencyKey);
    expect(refreshed.params).toEqual(first.params);
  });

  it('does not mint another wear or feedback action when display names in a ratio rehydrate', async () => {
    const first = await prepareDailyLayerWearAction('account-a', wear);
    const renamed = { ...wear, ratioLabel: '2 Canonical Anchor Name : 1 Canonical Companion Name' };
    expect((await prepareDailyLayerWearAction('account-a', renamed)).idempotencyKey).toBe(first.idempotencyKey);
    const feedback = await prepareLayerFeedbackAction('account-a', { ...wear, feedbackType: 'too_weak' });
    expect((await prepareLayerFeedbackAction('account-a', { ...renamed, feedbackType: 'too_weak' })).idempotencyKey)
      .toBe(feedback.idempotencyKey);
    expect((await prepareLayerFeedbackAction('account-a', { ...wear, ratioLabel: '1:1', feedbackType: 'too_weak' })).idempotencyKey)
      .not.toBe(feedback.idempotencyKey);
  });

  it('keeps distinct positive pair, date, mode, ratio and spray actions distinct', async () => {
    const actions = await Promise.all([
      wear, { ...wear, companionFragranceId: 'layer-b' }, { ...wear, wearDate: '2026-12-05' },
      { ...wear, layerMode: 'bold' }, { ...wear, ratioLabel: '1:1' }, { ...wear, companionSprays: 2 },
    ].map((input) => prepareDailyLayerWearAction('account-a', input)));
    expect(new Set(actions.map((a) => a.idempotencyKey)).size).toBe(actions.length);
  });

  it('keeps a recommendation confirmation immutable when automatic dosage enriches after reload', async () => {
    const options = { applicationIdentity: 'recommendation' } as const;
    const first = await prepareDailyLayerWearAction('account-a', wear, options);
    const refreshed = await prepareDailyLayerWearAction('account-a', {
      ...wear, ratioLabel: '3 Canonical Anchor : 1 Canonical Layer', anchorSprays: 3,
    }, options);
    expect(refreshed.idempotencyKey).toBe(first.idempotencyKey);
    expect(refreshed.params).toEqual(first.params);
    expect(refreshed.params.p_anchor_sprays).toBe(2);
    const differentMode = await prepareDailyLayerWearAction('account-a', { ...wear, layerMode: 'bold' }, options);
    expect(differentMode.idempotencyKey).not.toBe(first.idempotencyKey);
  });

  it('does not duplicate a recommendation correction when automatic dosage and role labels refresh', async () => {
    const options = { applicationIdentity: 'recommendation' } as const;
    const first = await prepareLayerFeedbackAction('account-a', { ...wear, feedbackType: 'too_weak', leadRole: 'Lead' }, options);
    const refreshed = await prepareLayerFeedbackAction('account-a', {
      ...wear, feedbackType: 'too_weak', ratioLabel: '3:1', anchorSprays: 3, leadRole: 'Anchor',
    }, options);
    expect(refreshed.idempotencyKey).toBe(first.idempotencyKey);
    expect(refreshed.params).toEqual(first.params);
    const differentType = await prepareLayerFeedbackAction('account-a', { ...wear, feedbackType: 'too_strong' }, options);
    expect(differentType.idempotencyKey).not.toBe(first.idempotencyKey);
  });

  it('deduplicates Too Weak retries/reloads while preserving different factual corrections and contexts', async () => {
    const a = await prepareLayerFeedbackAction('account-a', { ...wear, feedbackType: 'too_weak' });
    const retry = await prepareLayerFeedbackAction('account-a', { ...wear, context: 'DAILY', feedbackType: 'too_weak', temperature: 45 });
    const strong = await prepareLayerFeedbackAction('account-a', { ...wear, feedbackType: 'too_strong' });
    const anotherContext = await prepareLayerFeedbackAction('account-a', { ...wear, context: 'work', feedbackType: 'too_weak' });
    expect(retry.idempotencyKey).toBe(a.idempotencyKey);
    expect(strong.idempotencyKey).not.toBe(a.idempotencyKey);
    expect(anotherContext.idempotencyKey).not.toBe(a.idempotencyKey);
    expect(a.params.p_feedback_type).toBe('too_weak');
  });

  it('rejects incomplete identities instead of inventing a day or self-pair observation', async () => {
    await expect(prepareDailyLayerWearAction('account-a', { ...wear, wearDate: null })).rejects.toThrow('explicit wear date');
    await expect(prepareLayerFeedbackAction('account-a', { ...wear, wearDate: '2026-02-31', feedbackType: 'too_weak' })).rejects.toThrow('explicit wear date');
    await expect(prepareLayerFeedbackAction('account-a', { ...wear, companionFragranceId: 'anchor-a', feedbackType: 'too_weak' })).rejects.toThrow('displayed pair');
  });
});
