import { describe, expect, it } from 'vitest';
import { normalizeOracleHomePayload } from './normalizeOracleHomePayload';

describe('dated Layer authority metadata', () => {
  it('does not confuse a legacy first-paint seed with an authoritative Balance result', () => {
    const layer = { fragrance_id: 'companion', layer_mode: 'balance', ratio_hint: '2:1' };
    expect(normalizeOracleHomePayload({ layer }).seededBalanceLayer).toMatchObject({
      isAuthoritativeBalance: false, fragranceId: 'companion', ratioHint: '2:1',
    });
    expect(normalizeOracleHomePayload({ layer: { ...layer, selection_authority: 'dated_v2' } }).seededBalanceLayer)
      .toMatchObject({ isAuthoritativeBalance: true, fragranceId: 'companion', ratioHint: '2:1' });
  });

  it('does not treat a tagged non-Balance result or null as a normal Balance selection', () => {
    const layer = { fragrance_id: 'companion', layer_mode: 'smooth', selection_authority: 'dated_v2' };
    expect(normalizeOracleHomePayload({ layer }).seededBalanceLayer?.isAuthoritativeBalance).toBe(false);
    expect(normalizeOracleHomePayload({ layer: null }).seededBalanceLayer).toBeNull();
  });
});
