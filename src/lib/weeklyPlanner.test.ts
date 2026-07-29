import { describe, expect, it } from 'vitest';

import {
  PLANNER_LAYER_MODES,
  applyWeeklyPlanDayToOracle,
  buildPlannerSnapshotKey,
  buildWeeklyPlannerPlan,
  getLocalPlannerDateKey,
  selectPlannerLayerCandidate,
} from './weeklyPlanner';

const dates = [
  '2026-07-29',
  '2026-07-30',
  '2026-07-31',
  '2026-08-01',
  '2026-08-02',
  '2026-08-03',
  '2026-08-04',
];

function candidate(id: string, rank: number) {
  return {
    fragranceId: id,
    name: `Scent ${id.toUpperCase()}`,
    brand: 'Fixture House',
    familyKey: rank % 2 === 0 ? 'woody-clean' : 'fresh-blue',
    reason: `Rank ${rank}`,
    sourceRank: rank,
  };
}

function oracle(dateKey: string, ids: string[]) {
  const [heroId, ...queueIds] = ids;
  return {
    today_pick: {
      fragrance_id: heroId,
      name: `Scent ${heroId.toUpperCase()}`,
      brand: 'Fixture House',
      family: 'woody-clean',
      reason: 'Canonical pick',
      notes: [],
      accords: [],
    },
    layer: {
      fragrance_id: `${heroId}-layer`,
      name: `Layer ${heroId.toUpperCase()}`,
      brand: 'Fixture House',
      family: 'fresh-blue',
      reason: 'Canonical layer',
      notes: [],
      accords: [],
    },
    alternates: [],
    requested_context: 'daily',
    context_key: 'daily',
    wear_date: dateKey,
    __v6: {
      requested_context: 'daily',
      context_key: 'daily',
      wear_date: dateKey,
      hero: {
        fragrance_id: heroId,
        name: `Scent ${heroId.toUpperCase()}`,
        brand: 'Fixture House',
        family: 'woody-clean',
      },
      queue: queueIds.map((id, index) => ({
        queue_rank: index + 1,
        fragrance_id: id,
        name: `Scent ${id.toUpperCase()}`,
        brand: 'Fixture House',
        family_key: index % 2 === 0 ? 'fresh-blue' : 'woody-clean',
        why_this: `Queue ${index + 1}`,
        collection_status: 'owned',
        is_in_collection: true,
      })),
    },
  };
}

describe('weekly planner contract', () => {
  it('regresses the current repeated Today replay shape into distinct dated picks when the eligible pool is large enough', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const inputs = dates.map((dateKey, index) => ({
      dateKey,
      contextKey: 'daily',
      temperatureF: 70 + index,
      weatherSource: 'forecast' as const,
      oracle: oracle(dateKey, ids),
    }));
    const repeatedReplay = inputs.map((input) => input.oracle.today_pick.fragrance_id);
    expect(new Set(repeatedReplay).size).toBe(1);

    const plan = buildWeeklyPlannerPlan({ days: inputs });
    expect(plan.days).toHaveLength(7);
    expect(new Set(plan.days.map((day) => day.main?.fragranceId)).size).toBe(7);
    expect(plan.days.map((day) => day.dateKey)).toEqual(dates);
    expect(plan.days.map((day) => day.temperatureF)).toEqual([70, 71, 72, 73, 74, 75, 76]);
  });

  it('uses maximum legitimate variety and deterministic reuse when the eligible pool is smaller than the plan', () => {
    const inputs = dates.map((dateKey, index) => ({
      dateKey,
      contextKey: 'daily',
      temperatureF: 72,
      weatherSource: 'forecast' as const,
      oracle: oracle(dateKey, ['a', 'b', 'c']),
      candidates: [candidate('a', 0), candidate('b', 1), candidate('c', 2)],
      actualRecentFragranceIds: index === 0 ? ['a'] : [],
    }));

    const first = buildWeeklyPlannerPlan({ days: inputs });
    const second = buildWeeklyPlannerPlan({ days: inputs });

    const picked = first.days.map((day) => day.main?.fragranceId);
    expect(new Set(picked)).toEqual(new Set(['a', 'b', 'c']));
    expect(picked.every((id) => id === 'a' || id === 'b' || id === 'c')).toBe(true);
    expect(second.days.map((day) => day.main?.fragranceId)).toEqual(picked);
    expect(first.plannerOnlyDiversity.createdWearEvents).toBe(false);
  });

  it('keeps actual recent wear as a rotation signal without writing planner selections as wear events', () => {
    const threeDayInputs = ['2026-07-29', '2026-07-30', '2026-07-31'].map((dateKey, index) => ({
      dateKey,
      contextKey: 'daily',
      temperatureF: 72,
      weatherSource: 'forecast' as const,
      oracle: oracle(dateKey, ['a', 'b']),
      candidates: [candidate('a', 0), candidate('b', 1)],
      actualRecentFragranceIds: index === 2 ? ['a'] : [],
    }));

    const plan = buildWeeklyPlannerPlan({ days: threeDayInputs });

    expect(plan.days.map((day) => day.main?.fragranceId)).toEqual(['a', 'b', 'b']);
    expect(plan.days[2].selectionReason).toContain('eligible_pool_reused_after_exhaustion');
    expect(plan.plannerOnlyDiversity.createdWearEvents).toBe(false);
  });

  it('keeps per-date snapshots separate and stable', () => {
    const keyA = buildPlannerSnapshotKey({
      userId: 'user-1',
      dateKey: '2026-07-29',
      contextKey: 'daily',
      plannerVersion: 'v1',
    });
    const keyB = buildPlannerSnapshotKey({
      userId: 'user-1',
      dateKey: '2026-07-30',
      contextKey: 'daily',
      plannerVersion: 'v1',
    });

    expect(keyA).not.toBe(keyB);
    expect(keyA).toContain('2026-07-29');
    expect(keyB).toContain('2026-07-30');
  });

  it('calculates local planner date keys around UTC midnight', () => {
    expect(getLocalPlannerDateKey(new Date('2026-07-30T03:30:00.000Z'), 'America/New_York')).toBe('2026-07-29');
    expect(getLocalPlannerDateKey(new Date('2026-07-30T04:30:00.000Z'), 'America/New_York')).toBe('2026-07-30');
  });

  it('selects layers only after the anchor is finalized and avoids exact pair repeats when alternatives exist', () => {
    const first = selectPlannerLayerCandidate({
      anchorFragranceId: 'a',
      candidates: [
        { anchorFragranceId: 'a', companionFragranceId: 'x', mode: 'balance', sourceRank: 0 },
        { anchorFragranceId: 'a', companionFragranceId: 'y', mode: 'balance', sourceRank: 1 },
      ],
      previouslyUsedPairs: [],
    });
    const second = selectPlannerLayerCandidate({
      anchorFragranceId: 'a',
      candidates: [
        { anchorFragranceId: 'a', companionFragranceId: 'x', mode: 'balance', sourceRank: 0 },
        { anchorFragranceId: 'a', companionFragranceId: 'y', mode: 'balance', sourceRank: 1 },
      ],
      previouslyUsedPairs: ['a::x'],
    });

    expect(first?.companionFragranceId).toBe('x');
    expect(second?.companionFragranceId).toBe('y');
  });

  it('does not request or expose Wild as a weekly planner mode', () => {
    expect(PLANNER_LAYER_MODES).toEqual(['balance', 'bold', 'smooth']);
    expect(PLANNER_LAYER_MODES).not.toContain('wild');
  });

  it('applies the selected day to a cloned oracle without sharing generic Today payload identity', () => {
    const source = oracle('2026-07-29', ['a', 'b', 'c']);
    const patched = applyWeeklyPlanDayToOracle(source, {
      dateKey: '2026-07-30',
      contextKey: 'daily',
      temperatureF: 75,
      weatherSource: 'forecast',
      snapshotKey: 'user|2026-07-30|daily|v1',
      main: candidate('b', 1),
      layer: {
        anchorFragranceId: 'b',
        companionFragranceId: 'z',
        mode: 'balance',
        sourceRank: 0,
        payload: {
          fragrance_id: 'z',
          name: 'Layer Z',
          brand: 'Fixture House',
          family: 'fresh-blue',
          reason: 'Real layer',
          notes: [],
          accords: [],
        },
      },
      candidateIds: ['a', 'b', 'c'],
      excludedMainIdsBeforeSelection: ['a'],
      selectionReason: 'unique_candidate_available',
    });

    expect(patched).not.toBe(source);
    expect(patched.today_pick.fragrance_id).toBe('b');
    expect(patched.layer?.fragrance_id).toBe('z');
    expect(patched.wear_date).toBe('2026-07-30');
    expect((patched as any).__v6.wear_date).toBe('2026-07-30');
    expect((patched as any).__v6.hero.fragrance_id).toBe('b');
  });
});
