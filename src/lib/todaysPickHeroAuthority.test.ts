import { describe, expect, it } from 'vitest';

import { resolveSignedInTodayHeroEnrichment } from './todaysPickHeroAuthority';
import { scoreTodaysPickCandidates, type TodaysPickProfile } from './todaysPickScoring';

const canonicalMiraculousOud: TodaysPickProfile = {
  id: '0ef253de-f5e3-4b3b-be6a-b7545eb757f0',
  name: 'Miraculous Oud',
  brand: 'Alexandria Fragrances',
  familyKey: 'oud-amber',
  collectionStatus: 'today_pick',
  owned: true,
  profileReady: true,
  notes: [],
  accords: [],
  sourceRank: 0,
};

const richerDarkPleasure: TodaysPickProfile = {
  id: 'f48cd341-8f8f-4bc5-8607-2b3843d0b541',
  name: 'Dark Pleasure',
  brand: 'Alexandria Fragrances',
  familyKey: 'dark-leather',
  collectionStatus: 'owned',
  owned: true,
  profileReady: true,
  notes: [
    'May Rose',
    'Turkish Rose',
    'Bulgarian Rose',
    'Roasted Coffee',
    'Patchouli',
    'Incense',
    'Black Pepper',
  ],
  accords: ['floral', 'rose', 'coffee', 'incense', 'patchouli', 'spicy'],
  sourceRank: 1,
};

describe('signed-in Today hero authority', () => {
  it('keeps the canonical v7 hero when richer queue evidence wins client scoring', () => {
    const scoring = scoreTodaysPickCandidates(
      [canonicalMiraculousOud, richerDarkPleasure],
      {
        occasion: 'daily',
        temperatureF: 75,
        recentFragranceIds: [],
        recentFamilyKeys: [],
        recentBrandNames: [],
      },
    );

    const canonicalScore = scoring.candidates.find(
      (candidate) => candidate.id === canonicalMiraculousOud.id,
    );
    expect(scoring.winner?.id).toBe(richerDarkPleasure.id);
    expect(scoring.winner?.finalScore).toBeGreaterThanOrEqual((canonicalScore?.finalScore ?? 0) + 4);

    const canonicalCard = {
      fragrance_id: canonicalMiraculousOud.id,
      name: canonicalMiraculousOud.name,
      reason_chip_label: null as string | null,
    };
    const queueCard = {
      fragrance_id: richerDarkPleasure.id,
      name: richerDarkPleasure.name,
      reason_chip_label: scoring.winner?.reasonChipLabel ?? null,
    };

    expect(resolveSignedInTodayHeroEnrichment({
      resolvedHero: canonicalCard,
      localWinnerCard: queueCard,
      localWinnerId: scoring.winner?.id,
    })).toEqual({
      card: canonicalCard,
      enrichmentCard: null,
      enrichmentAllowed: false,
    });
  });

  it('allows metadata enrichment when the client winner has the same identity', () => {
    const canonicalCard = {
      fragrance_id: canonicalMiraculousOud.id,
      name: canonicalMiraculousOud.name,
      reason_chip_label: null as string | null,
    };
    const enrichedCanonicalCard = {
      ...canonicalCard,
      reason_chip_label: 'Balanced Pick',
    };

    expect(resolveSignedInTodayHeroEnrichment({
      resolvedHero: canonicalCard,
      localWinnerCard: enrichedCanonicalCard,
      localWinnerId: canonicalMiraculousOud.id,
    })).toEqual({
      card: canonicalCard,
      enrichmentCard: enrichedCanonicalCard,
      enrichmentAllowed: true,
    });
  });

  it('rejects mismatched winner metadata even if the supplied card copies the hero ID', () => {
    const canonicalCard = {
      fragrance_id: canonicalMiraculousOud.id,
      name: canonicalMiraculousOud.name,
    };
    const mislabeledCard = {
      fragrance_id: canonicalMiraculousOud.id,
      name: richerDarkPleasure.name,
    };

    expect(resolveSignedInTodayHeroEnrichment({
      resolvedHero: canonicalCard,
      localWinnerCard: mislabeledCard,
      localWinnerId: richerDarkPleasure.id,
    })).toEqual({
      card: canonicalCard,
      enrichmentCard: null,
      enrichmentAllowed: false,
    });
  });
});
