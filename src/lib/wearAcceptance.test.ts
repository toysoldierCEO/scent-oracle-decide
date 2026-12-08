import { describe, expect, it } from 'vitest';
import { buildLayerModeScopeKey } from './layerModeSwitchOrchestration';
import { buildWearAcceptanceRpcParams, resolveVisibleLayerFeedback, resolveVisibleWearAcceptance } from './wearAcceptance';

const scope = { userId: 'account-a', isGuestMode: false, date: '2026-12-04', context: 'daily', temperature: 65 };
const scopeKey = buildLayerModeScopeKey(scope);

function input(overrides: Partial<Parameters<typeof resolveVisibleWearAcceptance>[0]> = {}) {
  return {
    userId: scope.userId, isGuestMode: false, isReadOnly: false, slotChanged: false,
    scopeKey, currentScopeKey: scopeKey, scopeEpoch: 2, currentScopeEpoch: 2,
    wearDate: scope.date, context: scope.context, temperature: scope.temperature,
    wearMode: 'layered' as const, fragranceId: 'visible-anchor', renderedFragranceId: 'visible-anchor',
    layerFragranceId: 'visible-companion', renderedLayerFragranceId: 'visible-companion',
    isLayeringUnlocked: true, layerMode: 'balance' as const, layerStatus: 'available' as const,
    isAuthoritativeLayer: true, isEligibleCompanion: true, isSameFragrance: false,
    isExcludedCompanion: false, recommendationIdentity: 'visible-recommendation',
    ...overrides,
  };
}

describe('visible wear acceptance', () => {
  it('accepts Solo without depending on a hidden, pending, or invalid companion', () => {
    const selection = resolveVisibleWearAcceptance(input({
      wearMode: 'solo', isLayeringUnlocked: false, layerMode: 'wild', layerStatus: 'loading',
      isAuthoritativeLayer: false, isEligibleCompanion: false, isSameFragrance: true,
      isExcludedCompanion: true, renderedLayerFragranceId: 'a-different-hidden-companion',
    }));
    expect(selection).toMatchObject({ wearMode: 'solo', fragranceId: 'visible-anchor', layerFragranceId: null, layerMode: null });
    expect(selection?.recommendationIdentity).not.toContain('companion');
  });

  it('captures only the current visible qualified layered pair', () => {
    expect(resolveVisibleWearAcceptance(input())).toMatchObject({
      userId: 'account-a', wearMode: 'layered', fragranceId: 'visible-anchor',
      layerFragranceId: 'visible-companion', layerMode: 'balance', scopeKey, scopeEpoch: 2,
    });
  });

  it.each(['unloaded', 'loading', 'no-match', 'error'] as const)('rejects a %s layered lane before a write or lock', (layerStatus) => {
    expect(resolveVisibleWearAcceptance(input({ layerStatus }))).toBeNull();
  });

  it.each([
    { layerFragranceId: null },
    { renderedLayerFragranceId: 'a-different-layer' },
    { layerFragranceId: 'visible-anchor', renderedLayerFragranceId: 'visible-anchor' },
    { isSameFragrance: true },
    { isLayeringUnlocked: false },
    { isAuthoritativeLayer: false },
    { isEligibleCompanion: false },
    { isExcludedCompanion: true },
    { layerMode: 'wild' as const },
  ])('rejects an invalid layered selection: %j', (override) => {
    expect(resolveVisibleWearAcceptance(input(override))).toBeNull();
  });

  it.each([
    { userId: null }, { isGuestMode: true }, { isReadOnly: true }, { slotChanged: true },
    { renderedFragranceId: 'stale-anchor' }, { currentScopeKey: 'another-account-or-slot' },
    { currentScopeEpoch: 3 }, { scopeEpoch: 1 }, { wearDate: 'not-a-date' },
  ])('rejects stale or ineligible wear confirmation in either mode: %j', (override) => {
    expect(resolveVisibleWearAcceptance(input(override))).toBeNull();
    expect(resolveVisibleWearAcceptance(input({ ...override, wearMode: 'solo' }))).toBeNull();
  });
});

describe('wear acceptance RPC boundary', () => {
  const current = { userId: 'account-a', canWrite: true, scopeKey };

  it('forces null for Solo even if a caller supplies a hidden companion', () => {
    const selection = resolveVisibleWearAcceptance(input({ wearMode: 'solo' }))!;
    expect(buildWearAcceptanceRpcParams('visible-anchor', 'hidden-companion', selection, current)).toEqual({
      p_user: 'account-a', p_fragrance_id: 'visible-anchor', p_layer_fragrance_id: null,
      p_context: 'daily', p_wear_date: '2026-12-04',
    });
  });

  it('sends only supported RPC fields for a visible layered selection', () => {
    const selection = { ...resolveVisibleWearAcceptance(input())!, ratioLabel: '2 anchor : 1 companion' };
    expect(buildWearAcceptanceRpcParams('visible-anchor', 'visible-companion', selection, current)).toEqual({
      p_user: 'account-a', p_fragrance_id: 'visible-anchor', p_layer_fragrance_id: 'visible-companion',
      p_context: 'daily', p_wear_date: '2026-12-04',
    });
  });

  it.each([
    { userId: 'account-b' }, { canWrite: false },
    { scopeKey: buildLayerModeScopeKey({ ...scope, date: '2026-12-05' }) },
    { scopeKey: buildLayerModeScopeKey({ ...scope, context: 'work' }) },
    { scopeKey: buildLayerModeScopeKey({ ...scope, temperature: 40 }) },
  ])('rejects a stale scope or authorization at the final write boundary: %j', (override) => {
    const selection = { ...resolveVisibleWearAcceptance(input())!, ratioLabel: '2:1' };
    expect(() => buildWearAcceptanceRpcParams('visible-anchor', 'visible-companion', selection, { ...current, ...override })).toThrow('selection has changed');
  });

  it('rejects mismatched visible identities and incomplete layered presentation', () => {
    const selection = { ...resolveVisibleWearAcceptance(input())!, ratioLabel: '2:1' };
    expect(() => buildWearAcceptanceRpcParams('different-anchor', 'visible-companion', selection, current)).toThrow();
    expect(() => buildWearAcceptanceRpcParams('visible-anchor', 'different-companion', selection, current)).toThrow();
    expect(() => buildWearAcceptanceRpcParams('visible-anchor', null, selection, current)).toThrow();
    expect(() => buildWearAcceptanceRpcParams('visible-anchor', 'visible-companion', { ...selection, ratioLabel: null }, current)).toThrow();
  });
});

describe('feedback on a restored locked pairing', () => {
  const lock = {
    fragranceId: 'visible-anchor', companionId: 'visible-companion', mode: 'balance' as const,
    wearDate: scope.date, context: scope.context,
  };
  const seeded = { isAuthoritativeLayer: false, layerStatus: 'loading' as const };

  it('uses the exact lock instead of the unrelated provisional lane without loosening wear acceptance', () => {
    expect(resolveVisibleLayerFeedback(input(seeded), lock)).toMatchObject({
      fragranceId: lock.fragranceId, layerFragranceId: lock.companionId, layerMode: lock.mode, scopeKey,
    });
    expect(resolveVisibleLayerFeedback(input(seeded), null)).toBeNull();
    expect(resolveVisibleLayerFeedback(input(), null)).toMatchObject({ layerFragranceId: lock.companionId });
    expect(resolveVisibleWearAcceptance(input(seeded))).toBeNull();
  });

  it.each([
    { fragranceId: 'prior-anchor' }, { companionId: null }, { companionId: 'another-layer' },
    { mode: 'bold' as const }, { wearDate: '2026-12-03' }, { context: 'work' }, { context: null },
  ])('does not promote a seeded lane using a mismatched lock: %j', (override) => {
    expect(resolveVisibleLayerFeedback(input(seeded), { ...lock, ...override })).toBeNull();
  });

  it.each([
    { userId: 'account-b' }, { currentScopeEpoch: 3 }, { slotChanged: true },
    { renderedLayerFragranceId: 'other-layer' }, { isReadOnly: true }, { isGuestMode: true },
    { isEligibleCompanion: false }, { isExcludedCompanion: true }, { isLayeringUnlocked: false },
    { wearMode: 'solo' as const },
  ])('does not bypass a non-lane constraint even for the exact lock: %j', (override) => {
    expect(resolveVisibleLayerFeedback(input({ ...seeded, ...override }), lock)).toBeNull();
  });
});
