import { describe, expect, it } from 'vitest';

import {
  evaluateVesperQaIdentityGate,
  isVesperPreferenceEvidenceStatus,
  isWearableVesperCollectionStatus,
  VESPER_ESTABLISHED_WARDROBE_QA_UUID,
} from './vesperQaIdentityGate';

describe('Vesper recommendation QA identity Gate 0', () => {
  it('allows the observed large-wardrobe production scale', () => {
    expect(evaluateVesperQaIdentityGate({
      expectedLargeProfile: true,
      testedUuid: VESPER_ESTABLISHED_WARDROBE_QA_UUID,
      counts: {
        raw: 51,
        effective: 51,
        recommendationEligible: 43,
        uiVisibleOwnedOrSignature: 43,
      },
    })).toEqual({ proceed: true, reasons: [] });
  });

  it('allows ordinary collection edits without hardcoding exactly 59 rows', () => {
    expect(evaluateVesperQaIdentityGate({
      expectedLargeProfile: true,
      testedUuid: VESPER_ESTABLISHED_WARDROBE_QA_UUID,
      counts: {
        raw: 55,
        effective: 54,
        recommendationEligible: 49,
        uiVisibleOwnedOrSignature: 47,
      },
    }).proceed).toBe(true);
  });

  it('stops recommendation QA when a ten-scent profile is substituted', () => {
    const result = evaluateVesperQaIdentityGate({
      expectedLargeProfile: true,
      testedUuid: VESPER_ESTABLISHED_WARDROBE_QA_UUID,
      counts: {
        raw: 10,
        effective: 10,
        recommendationEligible: 7,
        uiVisibleOwnedOrSignature: 7,
      },
    });

    expect(result.proceed).toBe(false);
    expect(result.reasons).toEqual([
      'unexpected_small_raw_count',
      'unexpected_small_effective_count',
      'unexpected_small_recommendationEligible_count',
      'unexpected_small_uiVisibleOwnedOrSignature_count',
    ]);
  });

  it('stops before engine conclusions when the established UUID is wrong', () => {
    expect(evaluateVesperQaIdentityGate({
      expectedLargeProfile: true,
      testedUuid: 'ce606a1c-c01e-4c79-b621-c5ee87e95658',
      counts: {
        raw: 59,
        effective: 59,
        recommendationEligible: 53,
        uiVisibleOwnedOrSignature: 51,
      },
    })).toEqual({
      proceed: false,
      reasons: ['wrong_established_wardrobe_uuid'],
    });
  });

  it('does not impose the established-profile gate on isolated small-profile tests', () => {
    expect(evaluateVesperQaIdentityGate({
      expectedLargeProfile: false,
      testedUuid: 'ce606a1c-c01e-4c79-b621-c5ee87e95658',
      counts: {
        raw: 10,
        effective: 10,
        recommendationEligible: 7,
        uiVisibleOwnedOrSignature: 7,
      },
    })).toEqual({ proceed: true, reasons: [] });
  });

  it('keeps preference evidence separate from wearable possession', () => {
    expect(isWearableVesperCollectionStatus('owned')).toBe(true);
    expect(isWearableVesperCollectionStatus('signature')).toBe(true);
    expect(isWearableVesperCollectionStatus('liked')).toBe(false);
    expect(isWearableVesperCollectionStatus('disliked')).toBe(false);

    expect(isVesperPreferenceEvidenceStatus('liked')).toBe(true);
    expect(isVesperPreferenceEvidenceStatus('disliked')).toBe(true);
    expect(isVesperPreferenceEvidenceStatus('owned')).toBe(false);
  });
});
