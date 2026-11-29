import { describe, expect, it } from 'vitest';
import { applyWeeklyPlanDayToOracle, assembleWeeklyPlannerQueue, buildWeeklyPlannerPlan,
  getAuthoritativeWeeklyPlannerQueue } from './weeklyPlanner';

// Exercises the raw RPC-response boundary used by Index, not a prebuilt candidate array.
// Backend collection eligibility is intentionally outside this test's proof boundary.
function planFromRows(rows: unknown[]) {
  return buildWeeklyPlannerPlan({
    userId: 'fixture-user',
    days: Array.from({ length: 7 }, (_, index) => ({
      dateKey: `2026-11-${20 + index}`,
      contextKey: 'daily', temperatureF: 60 + index, weatherSource: 'forecast' as const,
      queueInput: assembleWeeklyPlannerQueue(rows),
      oracle: { today_pick: { fragrance_id: 'scent-0', name: 'Scent 0' }, alternates: [] },
    })),
  });
}

describe('production queue assembly into weekly planning', () => {
  it('preserves authoritative ranks even when an eligible legacy hero has a conflicting priority', () => {
    const plan = buildWeeklyPlannerPlan({ days: [{
      dateKey: '2026-12-01', contextKey: 'daily', temperatureF: 60, weatherSource: 'fallback',
      candidateUniverse: 'authoritative_queue',
      queueInput: assembleWeeklyPlannerQueue([
        { fragrance_id: 'best-ranked', name: 'Best ranked', queue_rank: 1 },
        { fragrance_id: 'legacy-hero', name: 'Legacy hero', queue_rank: 2 },
      ]),
      oracle: { today_pick: { fragrance_id: 'legacy-hero', name: 'Legacy hero' } },
    }] });
    expect(plan.days[0].candidateIds).toEqual(['best-ranked', 'legacy-hero']);
    expect(plan.days[0].main?.fragranceId).toBe('best-ranked');
    expect(plan.days[0].candidateAudit.totalInputCount).toBe(2);
  });

  it('does not let legacy heroes, queues, or provided extras expand an authoritative universe', () => {
    const plan = buildWeeklyPlannerPlan({ days: [{
      dateKey: '2026-12-01', contextKey: 'daily', temperatureF: 60, weatherSource: 'fallback',
      candidateUniverse: 'authoritative_queue',
      queueInput: assembleWeeklyPlannerQueue([{ fragrance_id: 'eligible', name: 'Eligible' }]),
      candidates: [{ fragranceId: 'untrusted-extra', name: 'Untrusted extra' }],
      oracle: { today_pick: { fragrance_id: 'retired-hero', name: 'Retired hero' },
        queue: [{ fragrance_id: 'disliked-extra', name: 'Disliked extra' }] },
    }] });
    expect(plan.days[0].candidateIds).toEqual(['eligible']);
    expect(plan.days[0].main?.fragranceId).toBe('eligible');
  });

  it('keeps an empty authoritative pool unavailable instead of rescuing it with a legacy hero', () => {
    const source = { today_pick: { fragrance_id: 'ineligible', name: 'Ineligible' },
      layer: { fragrance_id: 'legacy-layer' }, oracle_layer: { fragrance_id: 'legacy-layer' },
      alternates: [{ fragrance_id: 'ineligible-extra', name: 'Ineligible extra' }],
      queue: [{ fragrance_id: 'ineligible-extra', name: 'Ineligible extra' }],
      __v6: { hero: { fragrance_id: 'ineligible', name: 'Ineligible' },
        layer: { fragrance_id: 'legacy-layer' }, queue: [{ fragrance_id: 'ineligible-extra', name: 'Ineligible extra' }] } };
    const plan = buildWeeklyPlannerPlan({ days: [{
      dateKey: '2026-12-01', contextKey: 'daily', temperatureF: 60, weatherSource: 'fallback',
      candidateUniverse: 'authoritative_queue', queueInput: assembleWeeklyPlannerQueue([]),
      oracle: source,
    }] });
    expect(plan.days[0].candidateIds).toEqual([]);
    expect(plan.days[0].main).toBeNull();
    expect(plan.days[0].selectionReason).toBe('no_eligible_candidates');
    const rendered = applyWeeklyPlanDayToOracle(source, plan.days[0]);
    expect(rendered.today_pick).toBeNull();
    expect(rendered.layer).toBeNull();
    expect(rendered.oracle_layer).toBeNull();
    expect(rendered.alternates).toEqual([]);
    expect(rendered.queue).toEqual([]);
    expect(rendered.__v6).toMatchObject({ hero: null, layer: null, queue: [] });
    expect(getAuthoritativeWeeklyPlannerQueue(rendered)).toEqual([]);
    expect(source.today_pick.fragrance_id).toBe('ineligible');
  });

  it('does not preserve ineligible legacy alternatives in an authoritative rendered payload', () => {
    const source = { today_pick: { fragrance_id: 'retired', name: 'Retired' },
      alternates: [{ fragrance_id: 'retired', name: 'Retired' }],
      queue: [{ fragrance_id: 'disliked', name: 'Disliked' }],
      __v6: { hero: { fragrance_id: 'retired', name: 'Retired' },
        queue: [{ fragrance_id: 'retired', name: 'Retired' }, { fragrance_id: 'eligible-2', name: 'Stale duplicate' }] } };
    const plan = buildWeeklyPlannerPlan({ days: [{ dateKey: '2026-12-01', contextKey: 'daily',
      temperatureF: 60, weatherSource: 'fallback', candidateUniverse: 'authoritative_queue',
      queueInput: assembleWeeklyPlannerQueue([
        { fragrance_id: 'eligible', name: 'Eligible', queue_rank: 1 },
        { fragrance_id: 'eligible-2', name: 'Fresh eligible second', queue_rank: 2 },
      ]), oracle: source }] });
    const rendered = applyWeeklyPlanDayToOracle(source, plan.days[0]);
    expect(rendered.today_pick.fragrance_id).toBe('eligible');
    expect(rendered.queue.map((row: any) => row.fragrance_id)).toEqual(['eligible-2']);
    expect(rendered.__v6.queue).toEqual(rendered.queue);
    expect(rendered.__v6.queue[0].name).toBe('Fresh eligible second');
    expect(rendered.alternates).toEqual([]);
    expect(getAuthoritativeWeeklyPlannerQueue(rendered)).toEqual(rendered.__v6.queue);
  });

  it('reserves legacy queue reads for non-authoritative payloads', () => {
    expect(getAuthoritativeWeeklyPlannerQueue(null)).toBeNull();
    expect(getAuthoritativeWeeklyPlannerQueue({ __v6: { queue: [] } })).toBeNull();
    expect(getAuthoritativeWeeklyPlannerQueue({ weekly_planner_candidate_universe: 'authoritative_queue' })).toEqual([]);
  });

  it('records null and primitive rows without exposing arbitrary backend details', () => {
    const input = assembleWeeklyPlannerQueue([null, 42, 'invalid', { error: 'private database detail' }]);
    expect(input.rawInputCount).toBe(4);
    expect(input.candidates).toEqual([]);
    expect(input.excluded).toHaveLength(4);
    expect(input.excluded.every((row) => row.fragranceId === null && row.name === null)).toBe(true);
    expect(JSON.stringify(input)).not.toContain('private database detail');
    expect(assembleWeeklyPlannerQueue(null)).toEqual({ candidates: [], rawInputCount: 0, excluded: [] });
  });

  it('accounts for malformed raw rows instead of silently dropping them before the audit', () => {
    const rows = [
      { fragrance_id: 'scent-0', name: 'Scent 0', queue_rank: 1 },
      { fragrance_id: 'missing-name', queue_rank: 2 },
      { name: 'Missing ID', queue_rank: 3 },
      { fragrance_id: 'scent-1', name: 'Scent 1', queue_rank: 4 },
    ];
    expect(assembleWeeklyPlannerQueue(rows).rawInputCount).toBe(4);
    for (const day of planFromRows(rows).days) {
      expect(day.candidateIds).toEqual(['scent-0', 'scent-1']);
      expect(day.candidateAudit.totalInputCount).toBe(5); // four queue rows plus hero
      expect(day.candidateAudit.queueInput).toEqual({ rawInputCount: 4, normalizedCount: 2 });
      expect(day.candidateAudit.excluded).toEqual(expect.arrayContaining([
        { fragranceId: 'missing-name', name: null, source: 'queue', reasons: ['missing_required_data'] },
        { fragranceId: null, name: 'Missing ID', source: 'queue', reasons: ['missing_required_data'] },
      ]));
      expect(day.candidateAudit.totalInputCount).toBe(
        day.candidateAudit.included.length + day.candidateAudit.excluded.length,
      );
    }
  });

  it('passes all seven raw queue identities through despite only one Today pick and no alternates', () => {
    const rows = Array.from({ length: 7 }, (_, index) => ({
      fragrance_id: `scent-${index}`, name: `Scent ${index}`, queue_rank: index + 1,
      collection_status: 'owned', is_in_collection: true,
      preview: { notes: ['Amber'] },
    }));
    const before = JSON.stringify(rows);
    const plan = planFromRows(rows);
    expect(new Set(plan.days.map((day) => day.main?.fragranceId)).size).toBe(7);
    for (const day of plan.days) {
      expect(day.candidateIds).toEqual(rows.map((row) => row.fragrance_id));
      expect(day.candidateAudit.finalPlannerCandidateCount).toBe(7);
    }
    expect(JSON.stringify(rows)).toBe(before);
    expect(plan.plannerOnlyDiversity.createdWearEvents).toBe(false);
  });

  it('retains preview identities, ranks, and records without optional enrichment', () => {
    const payload = { queue_rank: 9, preview: { fragrance_id: 'preview-id', name: 'Preview Scent' } };
    const input = assembleWeeklyPlannerQueue([payload, { fragrance_id: 'minimal-id', name: 'Minimal' }]);
    expect(input.excluded).toEqual([]);
    expect(input.candidates[0]).toMatchObject({ fragranceId: 'preview-id', sourceRank: 9, payload });
    expect(input.candidates[1]).toMatchObject({ fragranceId: 'minimal-id', sourceRank: 2, notes: [], accords: [] });
  });
});
