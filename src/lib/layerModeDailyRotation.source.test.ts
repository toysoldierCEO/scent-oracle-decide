import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  'supabase/migrations/20260813043000_add_date_aware_layer_mode_v2.sql',
  'utf8',
);
const odaraScreen = readFileSync(
  'src/pages/OdaraScreen.tsx',
  'utf8',
);

function datedCandidateRank(dateKey: string, candidateCount: number) {
  if (candidateCount <= 0) return null;
  const day = Math.abs(Math.floor(
    (Date.parse(`${dateKey}T00:00:00Z`) - Date.parse('2000-01-01T00:00:00Z')) / 86_400_000,
  ));
  return (day % candidateCount) + 1;
}

describe('dated layer mode selection source contract', () => {
  it('rotates only within the existing eligible quality-floor candidate set', () => {
    expect(migration).toContain('private.get_layer_mode_candidate_scores_v1');
    expect(migration).toContain('where not scores.layer_dominates_anchor');
    expect(migration).toContain("spray_pattern->>'is_layer_allowed'");
    expect(migration).toContain('where eligible.quality_floor_met');
    expect(migration).toContain('eligible.final_score desc');
    expect(migration).not.toContain('random()');
  });

  it('uses local wear date to choose a stable candidate rank', () => {
    expect(migration).toContain("coalesce(nullif(p_wear_date, '')::date, current_date)");
    expect(migration).toContain("normalized.wear_date - date '2000-01-01'");
    expect(migration).toContain('preferred_ranked.candidate_count');
    expect(migration).toContain('preferred_ranked.candidate_rank');
  });

  it('is same-day deterministic and advances through valid candidates by date', () => {
    expect(datedCandidateRank('2026-08-13', 3)).toBe(datedCandidateRank('2026-08-13', 3));
    expect(new Set([
      datedCandidateRank('2026-08-13', 3),
      datedCandidateRank('2026-08-14', 3),
      datedCandidateRank('2026-08-15', 3),
    ])).toEqual(new Set([1, 2, 3]));
    expect(datedCandidateRank('2026-08-13', 1)).toBe(1);
    expect(datedCandidateRank('2026-08-14', 1)).toBe(1);
  });

  it('keeps ownership, dislike, feedback, and exhausted behavior on established paths', () => {
    expect(migration).toContain('p_exclude_fragrance_ids');
    expect(odaraScreen).toContain('collectLayerFeedbackImmediateExclusionIds(fragranceId)');
    expect(odaraScreen).toContain('EXHAUSTED_LAYER_POOL_MESSAGE');
    expect(odaraScreen).toContain('isLayerCompanionInCurrentWardrobe');
  });

  it('does not permit cross-user execution', () => {
    expect(migration).toContain('p_user = v_auth_user');
    expect(migration).toContain("raise exception 'Access denied: p_user must match auth.uid() for dated mood layer lookup.'");
    expect(migration).toContain('revoke all on function public.get_layer_for_card_mode_v2');
  });

  it('refreshes the fast home seed only when the signed-in canonical Layered surface opens', () => {
    expect(odaraScreen).toContain("odaraSupabase.rpc('get_layer_for_card_mode_v2' as any");
    expect(odaraScreen).toContain("effectiveWearMode !== 'layered'");
    expect(odaraScreen).toContain("signedInResolvedDayDecisionSource !== 'oracle'");
    expect(odaraScreen).toContain('seededHomeLayerLaneKeysRef.current.has(moodKey)');
    expect(odaraScreen).toContain('seededHomeLayerRefreshAttemptedRef.current.has(moodKey)');
    expect(odaraScreen).toContain('writeMoodLaneStack(moodKey, [entry], 0)');
  });

  it('renders dated identity before optional detail enrichment', () => {
    const moodFetcherStart = odaraScreen.indexOf('const fetchMoodForCard = useCallback');
    const moodFetcherEnd = odaraScreen.indexOf('const ensureMoodLaneDepth = useCallback');
    const moodFetcher = odaraScreen.slice(moodFetcherStart, moodFetcherEnd);

    expect(moodFetcher.match(/get_layer_for_card_mode_v2/g)).toHaveLength(1);
    expect(moodFetcher).not.toContain('await fetchFragranceDetail');
    expect(moodFetcher).toContain('moodCacheRef.current.set(moodKey, entry)');
  });

  it('keeps the current layer mounted until an uncached requested mode resolves', () => {
    expect(odaraScreen).toContain('shouldCommitLayerModeSelection({');
    expect(odaraScreen).toContain('activeAnchorId: visibleCardIdRef.current');
    expect(odaraScreen).toContain('requestedScope:');
    expect(odaraScreen).toContain('activeScope:');
    expect(odaraScreen).toContain('requestedEpoch,');
    expect(odaraScreen).toContain('activeEpoch:');
    expect(odaraScreen).not.toContain('waitForPriorMoodRequests');
    expect(odaraScreen).not.toContain('shouldWaitForPriorLayerModeRequest');
  });

  it('does not write wear, positive memory, or feedback memory', () => {
    expect(migration).not.toContain('insert into public.wear_events');
    expect(migration).not.toContain('insert into public.daily_layer_wear_memory_v1');
    expect(migration).not.toContain('insert into public.layer_recommendation_feedback_v1');
    expect(migration).not.toContain('Dark Pleasure');
  });
});
