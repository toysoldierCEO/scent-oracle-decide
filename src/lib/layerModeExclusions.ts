interface LayerModeExclusionInput {
  cycleExcludeIds?: readonly string[];
  feedbackExcludeIds?: readonly string[];
  carryoverExcludeIds?: readonly string[];
}

/** Exclusions come from explicit actions; other modes never reserve a companion. */
export function collectLayerModeExclusionIds({
  cycleExcludeIds = [],
  feedbackExcludeIds = [],
  carryoverExcludeIds = [],
}: LayerModeExclusionInput): string[] {
  return Array.from(new Set([
    ...cycleExcludeIds,
    ...feedbackExcludeIds,
    ...carryoverExcludeIds,
  ].map((id) => id.trim()).filter(Boolean)));
}
