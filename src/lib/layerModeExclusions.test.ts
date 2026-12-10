import { describe, expect, it } from 'vitest';
import { collectLayerModeExclusionIds } from './layerModeExclusions';

describe('layer mode exclusions', () => {
  it('leaves an initial mode lookup unrestricted by other modes', () => {
    expect(collectLayerModeExclusionIds({})).toEqual([]);
  });

  it('keeps the same explicit exclusions across mode visit orders', () => {
    const orders = [
      ['balance', 'bold', 'smooth'],
      ['smooth', 'balance', 'bold'],
      ['bold', 'smooth', 'balance'],
    ];
    const requests = orders.map((modes) => Object.fromEntries(modes.map((mode) => [
      mode,
      collectLayerModeExclusionIds({ feedbackExcludeIds: ['rejected-pair'] }),
    ])));

    for (const request of requests) {
      expect(request).toEqual({
        balance: ['rejected-pair'],
        bold: ['rejected-pair'],
        smooth: ['rejected-pair'],
      });
    }
  });

  it('excludes only explicit same-lane cycle candidates', () => {
    expect(collectLayerModeExclusionIds({
      cycleExcludeIds: ['current-companion', 'already-cycled-companion'],
    })).toEqual(['current-companion', 'already-cycled-companion']);
    expect(collectLayerModeExclusionIds({})).toEqual([]);
  });

  it('preserves immediate feedback and carryover protections alongside cycling', () => {
    expect(collectLayerModeExclusionIds({
      cycleExcludeIds: ['current-companion'],
      feedbackExcludeIds: ['rejected-pair', 'reverse-rejected-pair'],
      carryoverExcludeIds: ['previous-card'],
    })).toEqual(['current-companion', 'rejected-pair', 'reverse-rejected-pair', 'previous-card']);
  });

  it('trims empty ids and deduplicates overlapping exclusion reasons', () => {
    expect(collectLayerModeExclusionIds({
      cycleExcludeIds: [' current-companion ', '', 'current-companion'],
      feedbackExcludeIds: ['current-companion', ' rejected-pair ', ' '],
      carryoverExcludeIds: ['rejected-pair', ' previous-card '],
    })).toEqual(['current-companion', 'rejected-pair', 'previous-card']);
  });

  it('does not mutate readonly caller-owned exclusion lists', () => {
    const cycleExcludeIds = Object.freeze([' current ']);
    const feedbackExcludeIds = Object.freeze(['feedback']);
    const carryoverExcludeIds = Object.freeze(['carryover']);
    const input = { cycleExcludeIds, feedbackExcludeIds, carryoverExcludeIds };
    collectLayerModeExclusionIds(input);
    expect(input).toEqual({
      cycleExcludeIds: [' current '],
      feedbackExcludeIds: ['feedback'],
      carryoverExcludeIds: ['carryover'],
    });
  });
});
