export function shouldWaitForPriorLayerModeRequest(input: {
  resolvedCandidateCount: number;
  hasMoodRequestInFlight: boolean;
  hasLaneRequestInFlight: boolean;
}) {
  return input.resolvedCandidateCount === 0
    && (input.hasMoodRequestInFlight || input.hasLaneRequestInFlight);
}

export function shouldCommitLayerModeSelection(input: {
  requestId: number;
  latestRequestId: number;
  requestedAnchorId: string;
  activeAnchorId: string | null | undefined;
  resolvedCandidateCount: number;
}) {
  return input.requestId === input.latestRequestId
    && input.requestedAnchorId === input.activeAnchorId
    && input.resolvedCandidateCount > 0;
}
