import type { FetchHomeOracleParams } from './oracle-access';
import { assembleWeeklyPlannerQueue, type WeeklyPlannerLayerCandidate } from './weeklyPlanner';

export type WeeklyPlannerLayerRead =
  | { status: 'available'; candidate: WeeklyPlannerLayerCandidate }
  | { status: 'no-match' }
  | { status: 'error' };

export type WeeklyPlannerDayLayerStatus = {
  anchorId: string;
  status: WeeklyPlannerLayerRead['status'];
};

export async function readWeeklyPlannerLayer(
  read: () => PromiseLike<{ data: unknown; error: unknown }>,
  normalize: (row: unknown) => WeeklyPlannerLayerCandidate | null,
): Promise<WeeklyPlannerLayerRead> {
  try {
    const { data, error } = await read();
    if (error || !Array.isArray(data)) return { status: 'error' };
    if (data.length === 0) return { status: 'no-match' };
    const candidate = normalize(data[0]);
    return candidate ? { status: 'available', candidate } : { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

export interface WeeklyPlannerQueueArgs {
  p_user: string;
  p_context: string;
  p_temperature: number;
  p_brand: string | null;
  p_wear_date: string;
}

export interface WeeklyPlannerReadServices {
  fetchOracle: (params: FetchHomeOracleParams) => PromiseLike<{ data: any }>;
  fetchQueue: (args: WeeklyPlannerQueueArgs) => PromiseLike<{ data: unknown; error: unknown }>;
}

// Shared by Index and executable request-boundary tests. The backend still owns eligibility.
export async function fetchWeeklyPlannerDayInputs(
  input: Omit<FetchHomeOracleParams, 'brand' | 'diagnostic'>,
  services: WeeklyPlannerReadServices,
) {
  if (!input.access.isSignedIn || !input.access.signedInUserId) {
    throw new Error('Weekly planning requires a signed-in collection');
  }
  const [{ data }, queue] = await Promise.all([
    services.fetchOracle({
      access: input.access,
      temperature: input.temperature,
      context: input.context,
      // Do not impose a brand filter on signed-in main picks, matching Today.
      brand: null,
      wearDate: input.wearDate,
    }),
    services.fetchQueue({
      p_user: input.access.signedInUserId,
      p_context: input.context,
      p_temperature: input.temperature,
      p_brand: null,
      p_wear_date: input.wearDate,
    }),
  ]);
  if (queue.error) throw queue.error;
  return { data, queueCandidates: assembleWeeklyPlannerQueue(queue.data),
    candidateUniverse: 'authoritative_queue' as const };
}
