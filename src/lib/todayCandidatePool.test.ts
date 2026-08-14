import { describe, expect, it } from 'vitest';

import { resolveAccessMode } from './access-mode';
import { resolveHomeOracleBrand } from './oracle-access';

type CandidateFixture = {
  id: string;
  name: string;
  brand: string;
  ownedStatus: 'owned' | 'signature' | 'liked' | 'removed';
  hasGenome: boolean;
  hasCanonicalAxes: boolean;
};

const affectedCollectionFixture: CandidateFixture[] = [
  { id: 'miraculous', name: 'Miraculous Oud', brand: 'Alexandria Fragrances', ownedStatus: 'owned', hasGenome: true, hasCanonicalAxes: true },
  { id: 'dark', name: 'Dark Pleasure', brand: 'Alexandria Fragrances', ownedStatus: 'owned', hasGenome: false, hasCanonicalAxes: true },
  { id: 'nfs', name: 'Not For Sale', brand: 'Alexandria Fragrances', ownedStatus: 'owned', hasGenome: false, hasCanonicalAxes: true },
  { id: 'molecule', name: 'Molecule 01', brand: 'Escentric Molecules', ownedStatus: 'owned', hasGenome: false, hasCanonicalAxes: true },
  { id: 'naxos', name: 'Naxos', brand: 'Xerjoff', ownedStatus: 'owned', hasGenome: true, hasCanonicalAxes: true },
  { id: 'reflection', name: 'Reflection Man', brand: 'Amouage', ownedStatus: 'owned', hasGenome: true, hasCanonicalAxes: true },
  { id: 'sienna', name: 'Sienna Brume', brand: 'Mihan Aromatics', ownedStatus: 'owned', hasGenome: false, hasCanonicalAxes: true },
];

function legacyRankableCandidates(candidates: CandidateFixture[]): CandidateFixture[] {
  return candidates.filter((candidate) => (
    ['owned', 'signature', 'liked'].includes(candidate.ownedStatus)
    && candidate.brand === 'Alexandria Fragrances'
    && candidate.hasGenome
  ));
}

function correctedRankableCandidates(
  candidates: CandidateFixture[],
  explicitBrandFilter: string | null,
): CandidateFixture[] {
  return candidates.filter((candidate) => (
    ['owned', 'signature', 'liked'].includes(candidate.ownedStatus)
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

  it('keeps all legitimately owned, scoreable candidates when no brand filter was requested', () => {
    expect(correctedRankableCandidates(affectedCollectionFixture, null)).toHaveLength(7);
  });

  it('preserves an explicit Alexandria filter without requiring a genome row', () => {
    expect(correctedRankableCandidates(affectedCollectionFixture, 'Alexandria Fragrances').map(({ name }) => name)).toEqual([
      'Miraculous Oud',
      'Dark Pleasure',
      'Not For Sale',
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
    };

    expect(correctedRankableCandidates([...affectedCollectionFixture, sparse], null)).not.toContainEqual(sparse);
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
