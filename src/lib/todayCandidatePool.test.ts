import { describe, expect, it } from 'vitest';

import { resolveAccessMode } from './access-mode';
import { resolveHomeOracleBrand } from './oracle-access';

type CandidateFixture = {
  id: string;
  name: string;
  brand: string;
  ownedStatus: 'owned' | 'signature' | 'liked' | 'disliked' | 'removed';
  hasGenome: boolean;
  hasCanonicalAxes: boolean;
  hasValidFragranceRecord: boolean;
  mappedCanonicalExists: boolean;
};

const affectedCollectionFixture: CandidateFixture[] = [
  { id: 'miraculous', name: 'Miraculous Oud', brand: 'Alexandria Fragrances', ownedStatus: 'owned', hasGenome: true, hasCanonicalAxes: true, hasValidFragranceRecord: true, mappedCanonicalExists: true },
  { id: 'dark', name: 'Dark Pleasure', brand: 'Alexandria Fragrances', ownedStatus: 'owned', hasGenome: false, hasCanonicalAxes: true, hasValidFragranceRecord: true, mappedCanonicalExists: true },
  { id: 'nfs', name: 'Not For Sale', brand: 'Alexandria Fragrances', ownedStatus: 'owned', hasGenome: false, hasCanonicalAxes: true, hasValidFragranceRecord: true, mappedCanonicalExists: true },
  { id: 'molecule', name: 'Molecule 01', brand: 'Escentric Molecules', ownedStatus: 'owned', hasGenome: false, hasCanonicalAxes: true, hasValidFragranceRecord: true, mappedCanonicalExists: true },
  { id: 'naxos', name: 'Naxos', brand: 'Xerjoff', ownedStatus: 'owned', hasGenome: true, hasCanonicalAxes: true, hasValidFragranceRecord: true, mappedCanonicalExists: true },
  { id: 'reflection', name: 'Reflection Man', brand: 'Amouage', ownedStatus: 'owned', hasGenome: true, hasCanonicalAxes: true, hasValidFragranceRecord: true, mappedCanonicalExists: true },
  { id: 'sienna', name: 'Sienna Brume', brand: 'Mihan Aromatics', ownedStatus: 'owned', hasGenome: false, hasCanonicalAxes: true, hasValidFragranceRecord: true, mappedCanonicalExists: true },
  { id: 'hafez', name: 'Hafez 1984', brand: 'Alexandria Fragrances', ownedStatus: 'owned', hasGenome: true, hasCanonicalAxes: true, hasValidFragranceRecord: true, mappedCanonicalExists: false },
  { id: 'jazz', name: 'Jazz Club', brand: 'Maison Margiela', ownedStatus: 'owned', hasGenome: true, hasCanonicalAxes: true, hasValidFragranceRecord: true, mappedCanonicalExists: false },
  { id: 'green-irish-tweed', name: 'Green Irish Tweed', brand: 'Creed', ownedStatus: 'owned', hasGenome: true, hasCanonicalAxes: true, hasValidFragranceRecord: true, mappedCanonicalExists: false },
];

const largeProfileRestoredCandidates: CandidateFixture[] = [
  { id: 'anubis', name: 'Anubis Kiss', brand: 'Alexandria Fragrances', ownedStatus: 'owned', hasGenome: true, hasCanonicalAxes: true, hasValidFragranceRecord: true, mappedCanonicalExists: false },
  { id: 'cairo', name: 'Cairo Summer', brand: 'Alexandria Fragrances', ownedStatus: 'owned', hasGenome: true, hasCanonicalAxes: true, hasValidFragranceRecord: true, mappedCanonicalExists: false },
  { id: 'hafez', name: 'Hafez 1984', brand: 'Alexandria Fragrances', ownedStatus: 'signature', hasGenome: true, hasCanonicalAxes: true, hasValidFragranceRecord: true, mappedCanonicalExists: false },
  { id: 'jazz', name: 'Jazz Club', brand: 'Maison Margiela', ownedStatus: 'liked', hasGenome: true, hasCanonicalAxes: true, hasValidFragranceRecord: true, mappedCanonicalExists: false },
  { id: 'layton', name: 'Layton', brand: 'Parfums de Marly', ownedStatus: 'liked', hasGenome: true, hasCanonicalAxes: true, hasValidFragranceRecord: true, mappedCanonicalExists: false },
  { id: 'valley', name: 'Valley of the Kings', brand: 'Alexandria Fragrances', ownedStatus: 'signature', hasGenome: true, hasCanonicalAxes: true, hasValidFragranceRecord: true, mappedCanonicalExists: false },
];

const largeProfileFixture: CandidateFixture[] = [
  ...largeProfileRestoredCandidates,
  ...Array.from({ length: 39 }, (_, index): CandidateFixture => ({
    id: `rankable-${index}`,
    name: `Rankable ${index}`,
    brand: index % 3 === 0 ? 'Alexandria Fragrances' : `House ${index}`,
    ownedStatus: index % 11 === 0 ? 'signature' : 'owned',
    hasGenome: index % 2 === 0,
    hasCanonicalAxes: true,
    hasValidFragranceRecord: true,
    mappedCanonicalExists: true,
  })),
  ...Array.from({ length: 6 }, (_, index): CandidateFixture => ({
    id: `disliked-${index}`,
    name: `Disliked ${index}`,
    brand: `Excluded House ${index}`,
    ownedStatus: 'disliked',
    hasGenome: true,
    hasCanonicalAxes: true,
    hasValidFragranceRecord: true,
    mappedCanonicalExists: true,
  })),
];

function legacyRankableCandidates(candidates: CandidateFixture[]): CandidateFixture[] {
  return candidates.filter((candidate) => (
    ['owned', 'signature', 'liked'].includes(candidate.ownedStatus)
    && candidate.brand === 'Alexandria Fragrances'
    && candidate.hasGenome
    && candidate.mappedCanonicalExists
  ));
}

function mappedCanonicalRankableCandidates(
  candidates: CandidateFixture[],
  explicitBrandFilter: string | null,
): CandidateFixture[] {
  return candidates.filter((candidate) => (
    ['owned', 'signature', 'liked'].includes(candidate.ownedStatus)
    && (explicitBrandFilter === null || candidate.brand === explicitBrandFilter)
    && (candidate.hasGenome || candidate.hasCanonicalAxes)
    && candidate.mappedCanonicalExists
  ));
}

function effectiveCollectionRankableCandidates(
  candidates: CandidateFixture[],
  explicitBrandFilter: string | null,
): CandidateFixture[] {
  return candidates.filter((candidate) => (
    ['owned', 'signature'].includes(candidate.ownedStatus)
    && candidate.hasValidFragranceRecord
    && (explicitBrandFilter === null || candidate.brand === explicitBrandFilter)
    && (candidate.hasGenome || candidate.hasCanonicalAxes)
  ));
}

describe('Today candidate-pool eligibility regression', () => {
  it('reproduces the production one-candidate collapse under the legacy assumptions', () => {
    expect(legacyRankableCandidates(affectedCollectionFixture).map(({ name }) => name)).toEqual([
      'Miraculous Oud',
    ]);
  });

  it('reproduces the seven-candidate collapse caused by missing mapped target rows', () => {
    expect(mappedCanonicalRankableCandidates(affectedCollectionFixture, null)).toHaveLength(7);
  });

  it('feeds all ten legitimately owned, scoreable effective items into Today', () => {
    expect(effectiveCollectionRankableCandidates(affectedCollectionFixture, null)).toHaveLength(10);
  });

  it('restores four physical scents without treating liked-only evidence as wearable inventory', () => {
    expect(largeProfileFixture).toHaveLength(51);
    expect(mappedCanonicalRankableCandidates(largeProfileFixture, null)).toHaveLength(39);
    expect(effectiveCollectionRankableCandidates(largeProfileFixture, null)).toHaveLength(43);
    expect(effectiveCollectionRankableCandidates(largeProfileFixture, null)).toEqual(
      expect.arrayContaining(largeProfileRestoredCandidates.filter(({ ownedStatus }) => (
        ownedStatus === 'owned' || ownedStatus === 'signature'
      ))),
    );
    expect(effectiveCollectionRankableCandidates(largeProfileFixture, null).map(({ name }) => name))
      .not.toEqual(expect.arrayContaining(['Jazz Club', 'Layton']));
  });

  it('keeps liked-only fragrance evidence out of wearable Today candidates', () => {
    const likedOnly = largeProfileRestoredCandidates.filter(({ ownedStatus }) => ownedStatus === 'liked');

    expect(likedOnly.map(({ name }) => name)).toEqual(['Jazz Club', 'Layton']);
    expect(effectiveCollectionRankableCandidates(likedOnly, null)).toEqual([]);
  });

  it('preserves an explicit Alexandria filter without requiring a genome row', () => {
    expect(effectiveCollectionRankableCandidates(affectedCollectionFixture, 'Alexandria Fragrances').map(({ name }) => name)).toEqual([
      'Miraculous Oud',
      'Dark Pleasure',
      'Not For Sale',
      'Hafez 1984',
    ]);
  });

  it('fails closed when neither genome nor complete canonical axes are available', () => {
    const sparse = {
      id: 'sparse',
      name: 'Sparse Evidence',
      brand: 'Fixture House',
      ownedStatus: 'owned' as const,
      hasGenome: false,
      hasCanonicalAxes: false,
      hasValidFragranceRecord: true,
      mappedCanonicalExists: true,
    };

    expect(effectiveCollectionRankableCandidates([...affectedCollectionFixture, sparse], null)).not.toContainEqual(sparse);
  });

  it('keeps effective dislikes out and fails explicitly broken source rows closed', () => {
    const disliked = { ...affectedCollectionFixture[0], id: 'disliked', ownedStatus: 'disliked' as const };
    const broken = { ...affectedCollectionFixture[1], id: 'broken', hasValidFragranceRecord: false };

    expect(effectiveCollectionRankableCandidates([...affectedCollectionFixture, disliked, broken], null)).toHaveLength(10);
  });

  it('leaves ordinary signed-in Today unfiltered while preserving explicit filters', () => {
    const signedIn = resolveAccessMode({ id: 'fixture-user' }, false);

    expect(resolveHomeOracleBrand(signedIn, undefined)).toBeNull();
    expect(resolveHomeOracleBrand(signedIn, 'Alexandria Fragrances')).toBe('Alexandria Fragrances');
  });

  it('preserves the existing guest source constraint', () => {
    const guest = resolveAccessMode(null, true);

    expect(resolveHomeOracleBrand(guest, undefined)).toBe('Alexandria Fragrances');
  });
});
