export const VESPER_ESTABLISHED_WARDROBE_QA_UUID = '330006e3-331c-4451-a321-d0e6f3ba454c';

export type VesperQaIdentityCounts = {
  raw: number;
  effective: number;
  recommendationEligible: number;
  uiVisibleOwnedOrSignature: number;
};

export type VesperQaIdentityGateInput = {
  expectedLargeProfile: boolean;
  testedUuid: string;
  counts: VesperQaIdentityCounts;
};

export type VesperQaIdentityGateResult = {
  proceed: boolean;
  reasons: string[];
};

export type VesperCollectionEvidenceStatus =
  | 'owned'
  | 'signature'
  | 'liked'
  | 'disliked'
  | string;

export function isWearableVesperCollectionStatus(status: VesperCollectionEvidenceStatus | null | undefined) {
  const normalized = status?.trim().toLowerCase();
  return normalized === 'owned' || normalized === 'signature';
}

export function isVesperPreferenceEvidenceStatus(status: VesperCollectionEvidenceStatus | null | undefined) {
  const normalized = status?.trim().toLowerCase();
  return normalized === 'liked' || normalized === 'disliked';
}

const LARGE_PROFILE_MINIMUMS: VesperQaIdentityCounts = {
  raw: 40,
  effective: 40,
  recommendationEligible: 35,
  uiVisibleOwnedOrSignature: 35,
};

export function evaluateVesperQaIdentityGate(
  input: VesperQaIdentityGateInput,
): VesperQaIdentityGateResult {
  if (!input.expectedLargeProfile) return { proceed: true, reasons: [] };

  const reasons: string[] = [];
  if (input.testedUuid !== VESPER_ESTABLISHED_WARDROBE_QA_UUID) {
    reasons.push('wrong_established_wardrobe_uuid');
  }

  for (const key of Object.keys(LARGE_PROFILE_MINIMUMS) as Array<keyof VesperQaIdentityCounts>) {
    if (input.counts[key] < LARGE_PROFILE_MINIMUMS[key]) {
      reasons.push(`unexpected_small_${key}_count`);
    }
  }

  if (input.counts.effective > input.counts.raw) {
    reasons.push('effective_count_exceeds_raw_count');
  }
  if (input.counts.recommendationEligible > input.counts.effective) {
    reasons.push('recommendation_count_exceeds_effective_count');
  }
  if (input.counts.uiVisibleOwnedOrSignature > input.counts.effective) {
    reasons.push('ui_visible_count_exceeds_effective_count');
  }

  return { proceed: reasons.length === 0, reasons };
}
