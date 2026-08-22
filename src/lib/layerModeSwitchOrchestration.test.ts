import { describe, expect, it } from 'vitest';
import {
  shouldCommitLayerModeSelection,
  shouldWaitForPriorLayerModeRequest,
} from './layerModeSwitchOrchestration';

describe('layer mode switch orchestration', () => {
  it('does not serialize behind a prior refresh when that lane already has a candidate', () => {
    expect(shouldWaitForPriorLayerModeRequest({
      resolvedCandidateCount: 1,
      hasMoodRequestInFlight: true,
      hasLaneRequestInFlight: true,
    })).toBe(false);
  });

  it('waits for an unresolved prior lane that is actively loading', () => {
    expect(shouldWaitForPriorLayerModeRequest({
      resolvedCandidateCount: 0,
      hasMoodRequestInFlight: true,
      hasLaneRequestInFlight: false,
    })).toBe(true);
  });

  it('does not wait when no prior request can provide another exclusion', () => {
    expect(shouldWaitForPriorLayerModeRequest({
      resolvedCandidateCount: 0,
      hasMoodRequestInFlight: false,
      hasLaneRequestInFlight: false,
    })).toBe(false);
  });

  it('commits only the latest resolved request for the active anchor', () => {
    const current = {
      requestId: 4,
      latestRequestId: 4,
      requestedAnchorId: 'anchor-a',
      activeAnchorId: 'anchor-a',
      resolvedCandidateCount: 1,
    };

    expect(shouldCommitLayerModeSelection(current)).toBe(true);
    expect(shouldCommitLayerModeSelection({ ...current, requestId: 3 })).toBe(false);
    expect(shouldCommitLayerModeSelection({ ...current, activeAnchorId: 'anchor-b' })).toBe(false);
    expect(shouldCommitLayerModeSelection({ ...current, resolvedCandidateCount: 0 })).toBe(false);
  });
});
