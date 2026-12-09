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

const queueInFlight = new Map<string, Promise<{ data: unknown; error: unknown }>>();

function readSharedQueue(args: WeeklyPlannerQueueArgs, services: WeeklyPlannerReadServices) {
  const key = JSON.stringify([args.p_user, args.p_context, args.p_temperature, args.p_brand, args.p_wear_date]);
  const existing = queueInFlight.get(key);
  if (existing) return existing;
  const request = Promise.resolve().then(() => services.fetchQueue(args)).finally(() => {
    if (queueInFlight.get(key) === request) queueInFlight.delete(key);
  });
  queueInFlight.set(key, request);
  return request;
}

// Keep the dated inputs in their original order without launching seven full
// home contracts and seven ranked queues at once. Stop dispatching old work as
// soon as its account/context/weather generation has been superseded.
export async function readWeeklyPlannerDays<T>(
  dates: readonly string[],
  read: (date: string) => Promise<T>,
  isCurrent: () => boolean,
): Promise<T[] | null> {
  const results: T[] = [];
  for (const date of dates) {
    if (!isCurrent()) return null;
    results.push(await read(date));
  }
  return isCurrent() ? results : null;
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
    readSharedQueue({
      p_user: input.access.signedInUserId,
      p_context: input.context,
      p_temperature: input.temperature,
      p_brand: null,
      p_wear_date: input.wearDate,
    }, services),
  ]);
  if (queue.error) throw queue.error;
  return { data, queueCandidates: assembleWeeklyPlannerQueue(queue.data),
    candidateUniverse: 'authoritative_queue' as const };
}
