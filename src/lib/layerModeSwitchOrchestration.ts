export function buildLayerModeScopeKey(input: {
  userId: string | null | undefined;
  isGuestMode: boolean;
  date: string;
  context: string;
  temperature: number | null | undefined;
}) {
  return JSON.stringify([
    input.userId ?? null,
    input.isGuestMode,
    input.date,
    input.context,
    input.temperature ?? null,
  ]);
}

export function shouldCommitLayerModeSelection(input: {
  requestId: number;
  latestRequestId: number;
  requestedAnchorId: string;
  activeAnchorId: string | null | undefined;
  requestedScope: string;
  activeScope: string;
  requestedEpoch: number;
  activeEpoch: number;
  resolvedCandidateCount: number;
  allowEmpty?: boolean;
}) {
  return input.requestId === input.latestRequestId
    && input.requestedAnchorId === input.activeAnchorId
    && input.requestedScope === input.activeScope
    && input.requestedEpoch === input.activeEpoch
    && (input.resolvedCandidateCount > 0 || input.allowEmpty === true);
}

/** A superseded request must not remove its replacement's in-flight entry. */
export function ownsLayerModeRequest<T>(
  requests: ReadonlyMap<string, T>,
  key: string,
  request: T,
) {
  return requests.get(key) === request;
}
