import { describe, expect, it } from 'vitest';

import {
  PLANNER_LAYER_MODES,
  WEEKLY_PLANNER_VERSION,
  applyWeeklyPlanDayToOracle,
  buildPlannerSnapshotKey,
  buildWeeklyPlannerPlan,
  getLocalPlannerDateKey,
  normalizeWeeklyPlannerQueueCandidate,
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

function candidateAudit(ids: string[]) {
  return {
    plannerVersion: WEEKLY_PLANNER_VERSION,
    totalInputCount: ids.length,
    finalPlannerCandidateCount: ids.length,
    included: ids.map((id) => ({
      fragranceId: id,
      name: `Scent ${id.toUpperCase()}`,
      source: 'provided' as const,
    })),
    excluded: [],
    sources: { provided: ids.length },
    snapshot: {
      version: WEEKLY_PLANNER_VERSION,
      hit: false as const,
    },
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

  it('uses a full dated queue candidate pool even when first-paint oracle only exposes a tiny hero queue', () => {
    const fullQueueIds = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const inputs = dates.map((dateKey) => ({
      dateKey,
      contextKey: 'daily',
      temperatureF: 72,
      weatherSource: 'forecast' as const,
      oracle: oracle(dateKey, ['a', 'b']),
      candidates: fullQueueIds.map((id, index) => candidate(id, index + 1)),
    }));

    const plan = buildWeeklyPlannerPlan({ days: inputs });

    expect(plan.days).toHaveLength(7);
    for (const day of plan.days) {
      expect(day.candidateIds).toEqual(fullQueueIds);
      expect(day.candidateAudit.finalPlannerCandidateCount).toBe(7);
      expect(day.candidateAudit.sources.provided).toBe(7);
      expect(day.candidateAudit.sources.today_pick).toBe(1);
      expect(day.candidateAudit.sources.queue).toBe(1);
    }
    expect(new Set(plan.days.map((day) => day.main?.fragranceId)).size).toBe(7);
  });

  it('does not repeat Brooklyn Fragrance Lover across every day when eligible alternatives enter the planner', () => {
    const inputs = dates.map((dateKey) => ({
      dateKey,
      contextKey: 'daily',
      temperatureF: 70,
      weatherSource: 'forecast' as const,
      oracle: oracle(dateKey, ['brooklyn']),
      candidates: [
        {
          ...candidate('brooklyn', 1),
          name: 'Brooklyn Fragrance Lover',
        },
        candidate('miraculous-oud', 2),
        candidate('tomcat', 3),
      ],
    }));

    const plan = buildWeeklyPlannerPlan({ days: inputs });
    const picked = plan.days.map((day) => day.main?.name);

    expect(new Set(picked).size).toBeGreaterThan(1);
    expect(picked).not.toEqual(Array(7).fill('Brooklyn Fragrance Lover'));
    expect(plan.days[0].candidateAudit.finalPlannerCandidateCount).toBe(3);
  });

  it('does not immediately repeat a main fragrance when at least two candidates are eligible', () => {
    const inputs = dates.map((dateKey) => ({
      dateKey,
      contextKey: 'daily',
      temperatureF: 72,
      weatherSource: 'forecast' as const,
      candidates: [candidate('a', 1), candidate('b', 2)],
    }));

    const plan = buildWeeklyPlannerPlan({ days: inputs });
    const picked = plan.days.map((day) => day.main?.fragranceId);

    expect(picked).toEqual(['a', 'b', 'a', 'b', 'a', 'b', 'a']);
    for (let index = 1; index < picked.length; index += 1) {
      expect(picked[index]).not.toBe(picked[index - 1]);
    }
  });

  it('returns explicit unavailable days when no candidates are eligible', () => {
    const inputs = dates.map((dateKey) => ({
      dateKey,
      contextKey: 'daily',
      temperatureF: null,
      weatherSource: 'fallback' as const,
      candidates: [],
    }));

    const plan = buildWeeklyPlannerPlan({ days: inputs });

    expect(plan.days).toHaveLength(7);
    expect(plan.days.every((day) => day.main === null)).toBe(true);
    expect(plan.days.every((day) => day.selectionReason === 'no_eligible_candidates')).toBe(true);
    expect(plan.days.every((day) => day.candidateAudit.finalPlannerCandidateCount === 0)).toBe(true);
  });

  it('allows one-candidate repetition honestly without cloning eligibility', () => {
    const inputs = dates.map((dateKey) => ({
      dateKey,
      contextKey: 'daily',
      temperatureF: 72,
      weatherSource: 'forecast' as const,
      candidates: [candidate('only', 1)],
    }));

    const plan = buildWeeklyPlannerPlan({ days: inputs });

    expect(plan.days.map((day) => day.main?.fragranceId)).toEqual(Array(7).fill('only'));
    expect(plan.days.every((day) => day.candidateAudit.finalPlannerCandidateCount === 1)).toBe(true);
    expect(plan.days.slice(1).every((day) => day.selectionReason === 'eligible_pool_reused_after_exhaustion')).toBe(true);
  });

  it('creates distinct day and main objects even when caller reuses candidate object references', () => {
    const sharedCandidates = [candidate('a', 1), candidate('b', 2), candidate('c', 3)];
    const inputs = dates.map((dateKey) => ({
      dateKey,
      contextKey: 'daily',
      temperatureF: 72,
      weatherSource: 'forecast' as const,
      candidates: sharedCandidates,
    }));

    const plan = buildWeeklyPlannerPlan({ days: inputs });

    expect(new Set(plan.days.map((day) => day.dateKey)).size).toBe(7);
    for (let index = 1; index < plan.days.length; index += 1) {
      expect(plan.days[index]).not.toBe(plan.days[index - 1]);
      expect(plan.days[index].main).not.toBe(plan.days[index - 1].main);
    }
  });

  it('audits invalid and duplicate planner candidates instead of silently losing them', () => {
    const plan = buildWeeklyPlannerPlan({
      days: [{
        dateKey: dates[0],
        contextKey: 'daily',
        temperatureF: 72,
        weatherSource: 'forecast',
        candidates: [
          candidate('a', 1),
          candidate('a', 2),
          { fragranceId: '', name: '', sourceRank: 3 },
          candidate('b', 4),
        ],
      }],
    });

    const audit = plan.days[0].candidateAudit;
    expect(plan.days[0].candidateIds).toEqual(['a', 'b']);
    expect(audit.totalInputCount).toBe(4);
    expect(audit.finalPlannerCandidateCount).toBe(2);
    expect(audit.excluded).toEqual([
      expect.objectContaining({ fragranceId: 'a', reasons: ['duplicate_candidate'] }),
      expect.objectContaining({ fragranceId: null, reasons: ['missing_required_data'] }),
    ]);
  });

  it('normalizes backend queue rows into planner candidates without fabricating incomplete previews', () => {
    expect(normalizeWeeklyPlannerQueueCandidate({
      queue_rank: 3,
      fragrance_id: 'queue-a',
      name: 'Queue A',
      brand: 'Fixture House',
      family_key: 'woody-clean',
      why_this: 'Ranked by backend queue',
      collection_status: 'owned',
      is_in_collection: true,
    }, 99)).toMatchObject({
      fragranceId: 'queue-a',
      name: 'Queue A',
      sourceRank: 3,
      source: 'queue',
    });

    expect(normalizeWeeklyPlannerQueueCandidate({
      queue_rank: 4,
      fragrance_id: '',
      preview: { fragrance_id: '', name: '' },
    }, 4)).toBeNull();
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
      candidateAudit: candidateAudit(['a', 'b', 'c']),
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
