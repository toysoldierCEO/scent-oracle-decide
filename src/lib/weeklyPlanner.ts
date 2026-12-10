export const WEEKLY_PLANNER_VERSION = 'weekly-planner-v4-authoritative-candidates';
export const PLANNER_LAYER_MODES = ['balance', 'bold', 'smooth'] as const;

export type PlannerLayerMode = typeof PLANNER_LAYER_MODES[number];
export type PlannerWeatherSource = 'current' | 'forecast' | 'fallback';

export interface WeeklyPlannerCandidate {
  fragranceId: string;
  name: string;
  brand?: string | null;
  familyKey?: string | null;
  reason?: string | null;
  notes?: string[] | null;
  accords?: string[] | null;
  sourceRank?: number | null;
  source?: 'today_pick' | 'queue' | 'provided';
  payload?: Record<string, unknown> | null;
}

export type WeeklyPlannerCandidateExclusionReason =
  | 'missing_required_data'
  | 'duplicate_candidate';

export interface WeeklyPlannerCandidateAuditEntry {
  fragranceId: string | null;
  name: string | null;
  source: WeeklyPlannerCandidate['source'] | 'unknown';
  reasons: WeeklyPlannerCandidateExclusionReason[];
}

export interface WeeklyPlannerCandidateAudit {
  plannerVersion: string;
  totalInputCount: number;
  queueInput?: {
    rawInputCount: number;
    normalizedCount: number;
  };
  finalPlannerCandidateCount: number;
  included: Array<{
    fragranceId: string;
    name: string;
    source: WeeklyPlannerCandidate['source'];
  }>;
  excluded: WeeklyPlannerCandidateAuditEntry[];
  sources: Record<string, number>;
  snapshot: {
    version: string;
    hit: false;
  };
}

export interface WeeklyPlannerLayerCandidate {
  anchorFragranceId: string;
  companionFragranceId: string;
  mode: PlannerLayerMode;
  sourceRank?: number | null;
  payload?: Record<string, unknown> | null;
}

export interface WeeklyPlannerDayInput {
  dateKey: string;
  contextKey: string;
  temperatureF: number | null;
  weatherSource: PlannerWeatherSource;
  oracle?: any;
  candidates?: WeeklyPlannerCandidate[];
  queueInput?: WeeklyPlannerQueueInput;
  // The installed weekly contract is authoritative; other callers keep legacy behavior.
  candidateUniverse?: 'authoritative_queue';
  layerCandidates?: WeeklyPlannerLayerCandidate[];
  actualRecentFragranceIds?: string[];
}

export interface WeeklyPlannerQueueInput {
  candidates: WeeklyPlannerCandidate[];
  rawInputCount: number;
  excluded: WeeklyPlannerCandidateAuditEntry[];
}

export interface WeeklyPlannerDay {
  dateKey: string;
  contextKey: string;
  temperatureF: number | null;
  weatherSource: PlannerWeatherSource;
  snapshotKey: string;
  main: WeeklyPlannerCandidate | null;
  layer: WeeklyPlannerLayerCandidate | null;
  candidateIds: string[];
  authoritativeCandidates?: WeeklyPlannerCandidate[];
  candidateAudit: WeeklyPlannerCandidateAudit;
  excludedMainIdsBeforeSelection: string[];
  selectionReason: 'unique_candidate_available' | 'eligible_pool_reused_after_exhaustion' | 'no_eligible_candidates';
}

export interface WeeklyPlannerPlan {
  version: string;
  days: WeeklyPlannerDay[];
  plannerOnlyDiversity: {
    usedMainFragranceIds: string[];
    usedLayerPairKeys: string[];
    createdWearEvents: false;
  };
}

export function getLocalPlannerDateKey(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date);
}

export function buildPlannerSnapshotKey(input: {
  userId?: string | null;
  dateKey: string;
  contextKey: string;
  plannerVersion?: string;
}) {
  const userKey = cleanString(input.userId) || 'anonymous';
  const contextKey = normalizeContextKey(input.contextKey);
  const version = cleanString(input.plannerVersion) || WEEKLY_PLANNER_VERSION;
  return [userKey, input.dateKey, contextKey, version].join('|');
}

export function buildWeeklyPlannerPlan(input: {
  days: WeeklyPlannerDayInput[];
  userId?: string | null;
  plannerVersion?: string;
}): WeeklyPlannerPlan {
  const usedMainIds: string[] = [];
  const usedMainIdSet = new Set<string>();
  const reuseCounts = new Map<string, number>();
  const usedLayerPairKeys: string[] = [];
  const usedLayerPairSet = new Set<string>();

  const days = input.days.map((day): WeeklyPlannerDay => {
    const plannerInputs = day.candidateUniverse === 'authoritative_queue'
      ? (day.queueInput?.candidates ?? [])
      : [
          ...(day.queueInput?.candidates ?? []),
          ...(day.candidates ?? []),
          ...extractWeeklyPlannerCandidates(day.oracle),
        ];
    const { candidates, audit: candidateAudit } = normalizeCandidatesWithAudit(plannerInputs);
    if (day.queueInput) {
      candidateAudit.queueInput = {
        rawInputCount: day.queueInput.rawInputCount,
        normalizedCount: day.queueInput.candidates.length,
      };
      candidateAudit.totalInputCount += day.queueInput.excluded.length;
      candidateAudit.excluded.unshift(...day.queueInput.excluded);
      candidateAudit.sources.queue = (candidateAudit.sources.queue ?? 0) + day.queueInput.excluded.length;
    }
    const candidateIds = candidates.map((candidate) => candidate.fragranceId);
    const { candidate: selectedMain, selectionReason } = resolvePlannerMainCandidate(candidates, {
      usedMainIdSet,
      reuseCounts,
      actualRecentFragranceIds: day.actualRecentFragranceIds ?? [],
    });

    const excludedBeforeSelection = Array.from(usedMainIdSet);
    if (selectedMain) {
      usedMainIds.push(selectedMain.fragranceId);
      usedMainIdSet.add(selectedMain.fragranceId);
      reuseCounts.set(selectedMain.fragranceId, (reuseCounts.get(selectedMain.fragranceId) ?? 0) + 1);
    }

    const layer = selectedMain
      ? selectPlannerLayerCandidate({
          anchorFragranceId: selectedMain.fragranceId,
          candidates: day.layerCandidates ?? [],
          previouslyUsedPairs: usedLayerPairKeys,
        })
      : null;

    if (layer) {
      const pairKey = buildPlannerLayerPairKey(layer.anchorFragranceId, layer.companionFragranceId);
      usedLayerPairKeys.push(pairKey);
      usedLayerPairSet.add(pairKey);
    }

    return {
      dateKey: day.dateKey,
      contextKey: normalizeContextKey(day.contextKey),
      temperatureF: day.temperatureF,
      weatherSource: day.weatherSource,
      snapshotKey: buildPlannerSnapshotKey({
        userId: input.userId,
        dateKey: day.dateKey,
        contextKey: day.contextKey,
        plannerVersion: input.plannerVersion,
      }),
      main: selectedMain,
      layer,
      candidateIds,
      ...(day.candidateUniverse === 'authoritative_queue' ? { authoritativeCandidates: candidates } : {}),
      candidateAudit,
      excludedMainIdsBeforeSelection: excludedBeforeSelection,
      selectionReason,
    };
  });

  return {
    version: WEEKLY_PLANNER_VERSION,
    days,
    plannerOnlyDiversity: {
      usedMainFragranceIds: usedMainIds,
      usedLayerPairKeys: Array.from(usedLayerPairSet),
      createdWearEvents: false,
    },
  };
}

export function selectPlannerLayerCandidate(input: {
  anchorFragranceId: string;
  candidates: WeeklyPlannerLayerCandidate[];
  previouslyUsedPairs?: string[];
}): WeeklyPlannerLayerCandidate | null {
  const anchorId = cleanString(input.anchorFragranceId);
  if (!anchorId) return null;

  const seen = new Set<string>();
  const normalized = input.candidates
    .map(normalizeLayerCandidate)
    .filter((candidate): candidate is WeeklyPlannerLayerCandidate => {
      if (!candidate || candidate.anchorFragranceId !== anchorId) return false;
      if (seen.has(candidate.companionFragranceId)) return false;
      seen.add(candidate.companionFragranceId);
      return true;
    })
    .sort(compareLayerCandidates);

  if (normalized.length === 0) return null;

  const usedPairs = new Set(input.previouslyUsedPairs ?? []);
  const unused = normalized.find((candidate) => (
    !usedPairs.has(buildPlannerLayerPairKey(candidate.anchorFragranceId, candidate.companionFragranceId))
  ));
  return unused ?? normalized[0] ?? null;
}

export function applyWeeklyPlanDayToOracle(sourceOracle: any, day: WeeklyPlannerDay): any {
  const source = sourceOracle && typeof sourceOracle === 'object' ? sourceOracle : {};
  const main = day.main;
  const rawV6 = source.__v6 && typeof source.__v6 === 'object' ? source.__v6 : {};
  const authoritative = Array.isArray(day.authoritativeCandidates);
  const authoritativeMetadata = authoritative
    ? { weekly_planner_candidate_universe: 'authoritative_queue', alternates: [],
        layer_modes: null, seeded_balance_mode: null }
    : {};
  if (!main) {
    return {
      ...source,
      ...authoritativeMetadata,
      today_pick: null,
      layer: null,
      oracle_layer: null,
      queue: [],
      alternates: [],
      __v6: { ...rawV6, hero: null, layer: null, queue: [], layer_modes: null, seeded_balance_mode: null },
      requested_context: day.contextKey,
      context_key: day.contextKey,
      wear_date: day.dateKey,
      weekly_planner_snapshot_key: day.snapshotKey,
      weekly_planner_version: WEEKLY_PLANNER_VERSION,
      weekly_planner_candidate_audit: day.candidateAudit,
    };
  }

  const todayPick = plannerCandidateToOraclePick(main);
  const layer = day.layer ? plannerLayerCandidateToOracleLayer(day.layer) : null;
  const queue = authoritative
    ? day.authoritativeCandidates!.filter((candidate) => candidate.fragranceId !== main.fragranceId)
        .map((candidate, index) => ({ ...plannerCandidateToOraclePick(candidate),
          family_key: candidate.familyKey ?? '', queue_rank: index + 1,
          why_this: candidate.reason ?? '', source: 'scored', is_in_collection: true,
          collection_status: candidate.payload?.collection_status ?? null }))
    : Array.isArray(rawV6.queue)
      ? rawV6.queue.filter((row: any) => normalizeFragranceId(row?.fragrance_id) !== main.fragranceId)
      : rawV6.queue;

  return {
    ...source,
    ...authoritativeMetadata,
    ...(authoritative ? { queue } : {}),
    today_pick: todayPick,
    layer,
    oracle_layer: layer,
    requested_context: day.contextKey,
    context_key: day.contextKey,
    wear_date: day.dateKey,
    weekly_planner_snapshot_key: day.snapshotKey,
    weekly_planner_version: WEEKLY_PLANNER_VERSION,
    weekly_planner_candidate_audit: day.candidateAudit,
    weekly_planner_excluded_main_ids: day.excludedMainIdsBeforeSelection,
    __v6: {
      ...rawV6,
      ...(authoritative ? { layer_modes: null, seeded_balance_mode: null } : {}),
      hero: {
        ...(rawV6.hero && typeof rawV6.hero === 'object' ? rawV6.hero : {}),
        fragrance_id: main.fragranceId,
        id: main.fragranceId,
        name: main.name,
        brand: main.brand ?? '',
        family: main.familyKey ?? '',
        family_key: main.familyKey ?? '',
        reason: main.reason ?? '',
        notes: Array.isArray(main.notes) ? main.notes : [],
        accords: Array.isArray(main.accords) ? main.accords : [],
      },
      layer,
      queue,
      requested_context: day.contextKey,
      context_key: day.contextKey,
      wear_date: day.dateKey,
      weekly_planner_snapshot_key: day.snapshotKey,
      weekly_planner_version: WEEKLY_PLANNER_VERSION,
      weekly_planner_candidate_audit: day.candidateAudit,
    },
  };
}

// null permits the non-weekly legacy read; [] is an authoritative empty result.
export function getAuthoritativeWeeklyPlannerQueue(oracle: any): any[] | null {
  if (oracle?.weekly_planner_candidate_universe !== 'authoritative_queue') return null;
  return Array.isArray(oracle.__v6?.queue) ? oracle.__v6.queue : [];
}

export function buildPlannerLayerPairKey(anchorFragranceId: string, companionFragranceId: string) {
  return `${normalizeFragranceId(anchorFragranceId)}::${normalizeFragranceId(companionFragranceId)}`;
}

export function buildForwardPlannerDateKeys(startDateKey: string, dayCount = 7) {
  const start = parseLocalDateKey(startDateKey);
  return Array.from({ length: Math.max(0, dayCount) }, (_, index) => {
    const next = new Date(start);
    next.setDate(start.getDate() + index);
    return formatLocalDateKey(next);
  });
}

function resolvePlannerMainCandidate(
  candidates: WeeklyPlannerCandidate[],
  state: {
    usedMainIdSet: Set<string>;
    reuseCounts: Map<string, number>;
    actualRecentFragranceIds: string[];
  },
) {
  if (candidates.length === 0) {
    return {
      candidate: null,
      selectionReason: 'no_eligible_candidates' as const,
    };
  }

  const actualRecent = new Set(state.actualRecentFragranceIds.map(normalizeFragranceId).filter(Boolean));
  const unused = candidates.find((candidate) => !state.usedMainIdSet.has(candidate.fragranceId));
  if (unused) {
    return {
      candidate: unused,
      selectionReason: 'unique_candidate_available' as const,
    };
  }

  const candidate = [...candidates].sort((a, b) => {
    const reuseDelta = (state.reuseCounts.get(a.fragranceId) ?? 0) - (state.reuseCounts.get(b.fragranceId) ?? 0);
    if (reuseDelta !== 0) return reuseDelta;

    const actualRecentDelta = Number(actualRecent.has(a.fragranceId)) - Number(actualRecent.has(b.fragranceId));
    if (actualRecentDelta !== 0) return actualRecentDelta;

    return compareCandidates(a, b);
  })[0] ?? null;
  return {
    candidate,
    selectionReason: 'eligible_pool_reused_after_exhaustion' as const,
  };
}

function extractWeeklyPlannerCandidates(oracle: any): WeeklyPlannerCandidate[] {
  if (!oracle || typeof oracle !== 'object') return [];

  const result: WeeklyPlannerCandidate[] = [];
  const hero = oracle.today_pick ?? oracle.__v6?.hero ?? null;
  const heroCandidate = normalizeHeroCandidate(hero);
  if (heroCandidate) result.push(heroCandidate);

  const queue = Array.isArray(oracle.__v6?.queue)
    ? oracle.__v6.queue
    : Array.isArray(oracle.queue)
      ? oracle.queue
      : [];

  queue.forEach((row: any, index: number) => {
    const normalized = normalizeQueueCandidate(row, index + 1);
    if (normalized) result.push(normalized);
  });

  return result;
}

export function normalizeWeeklyPlannerQueueCandidate(value: any, fallbackRank: number): WeeklyPlannerCandidate | null {
  return normalizeQueueCandidate(value, fallbackRank);
}

export function assembleWeeklyPlannerQueue(data: unknown): WeeklyPlannerQueueInput {
  const rows = Array.isArray(data) ? data : [];
  const candidates: WeeklyPlannerCandidate[] = [];
  const excluded: WeeklyPlannerCandidateAuditEntry[] = [];
  rows.forEach((row, index) => {
    const candidate = normalizeWeeklyPlannerQueueCandidate(row, index + 1);
    if (candidate) {
      candidates.push(candidate);
      return;
    }
    // Preserve safe identity fields only; never copy arbitrary RPC payloads into diagnostics.
    excluded.push({
      fragranceId: normalizeFragranceId(row?.fragrance_id ?? row?.id ?? row?.preview?.fragrance_id) || null,
      name: cleanString(row?.name ?? row?.preview?.name) || null,
      source: 'queue',
      reasons: ['missing_required_data'],
    });
  });
  return { candidates, rawInputCount: rows.length, excluded };
}

function normalizeCandidatesWithAudit(values: WeeklyPlannerCandidate[]): {
  candidates: WeeklyPlannerCandidate[];
  audit: WeeklyPlannerCandidateAudit;
} {
  const seen = new Set<string>();
  const candidates: WeeklyPlannerCandidate[] = [];
  const excluded: WeeklyPlannerCandidateAuditEntry[] = [];
  const sources: Record<string, number> = {};

  values.forEach((value) => {
    const rawSource = value?.source ?? 'unknown';
    const candidate = normalizeCandidate(value);
    if (!candidate) {
      sources[rawSource] = (sources[rawSource] ?? 0) + 1;
      excluded.push({
        fragranceId: normalizeFragranceId(value?.fragranceId) || null,
        name: cleanString(value?.name) || null,
        source: rawSource,
        reasons: ['missing_required_data'],
      });
      return;
    }

    sources[candidate.source ?? 'provided'] = (sources[candidate.source ?? 'provided'] ?? 0) + 1;
    if (seen.has(candidate.fragranceId)) {
      excluded.push({
        fragranceId: candidate.fragranceId,
        name: candidate.name,
        source: candidate.source,
        reasons: ['duplicate_candidate'],
      });
      return;
    }

    seen.add(candidate.fragranceId);
    candidates.push(candidate);
  });

  const sorted = candidates.sort(compareCandidates);
  return {
    candidates: sorted,
    audit: {
      plannerVersion: WEEKLY_PLANNER_VERSION,
      totalInputCount: values.length,
      finalPlannerCandidateCount: sorted.length,
      included: sorted.map((candidate) => ({
        fragranceId: candidate.fragranceId,
        name: candidate.name,
        source: candidate.source ?? 'provided',
      })),
      excluded,
      sources,
      snapshot: {
        version: WEEKLY_PLANNER_VERSION,
        hit: false as const,
      },
    },
  };
}

function normalizeCandidate(value: WeeklyPlannerCandidate | null | undefined): WeeklyPlannerCandidate | null {
  if (!value) return null;
  const fragranceId = normalizeFragranceId(value.fragranceId);
  const name = cleanString(value.name);
  if (!fragranceId || !name) return null;
  return {
    fragranceId,
    name,
    brand: cleanString(value.brand) || null,
    familyKey: cleanString(value.familyKey) || null,
    reason: cleanString(value.reason) || null,
    notes: Array.isArray(value.notes) ? value.notes.map(cleanString).filter(Boolean) : [],
    accords: Array.isArray(value.accords) ? value.accords.map(cleanString).filter(Boolean) : [],
    sourceRank: Number.isFinite(value.sourceRank) ? Number(value.sourceRank) : 999,
    source: value.source ?? 'provided',
    payload: value.payload ?? null,
  };
}

function normalizeHeroCandidate(value: any): WeeklyPlannerCandidate | null {
  if (!value || typeof value !== 'object') return null;
  return normalizeCandidate({
    fragranceId: value.fragrance_id ?? value.id,
    name: value.name,
    brand: value.brand,
    familyKey: value.family ?? value.family_key,
    reason: value.reason,
    notes: value.notes,
    accords: value.accords,
    sourceRank: 0,
    source: 'today_pick',
    payload: value,
  });
}

function normalizeQueueCandidate(value: any, fallbackRank: number): WeeklyPlannerCandidate | null {
  if (!value || typeof value !== 'object') return null;
  return normalizeCandidate({
    fragranceId: value.fragrance_id ?? value.id ?? value.preview?.fragrance_id,
    name: value.name ?? value.preview?.name,
    brand: value.brand ?? value.preview?.brand,
    familyKey: value.family_key ?? value.family ?? value.preview?.family_key ?? value.preview?.family,
    reason: value.why_this ?? value.reason ?? value.preview?.why_this,
    notes: value.notes ?? value.preview?.notes,
    accords: value.accords ?? value.preview?.accords,
    sourceRank: Number.isFinite(value.queue_rank) ? Number(value.queue_rank) : fallbackRank,
    source: 'queue',
    payload: value,
  });
}

function normalizeLayerCandidate(value: WeeklyPlannerLayerCandidate | null | undefined): WeeklyPlannerLayerCandidate | null {
  if (!value) return null;
  const anchorFragranceId = normalizeFragranceId(value.anchorFragranceId);
  const companionFragranceId = normalizeFragranceId(value.companionFragranceId);
  const mode = PLANNER_LAYER_MODES.includes(value.mode) ? value.mode : null;
  if (!anchorFragranceId || !companionFragranceId || !mode) return null;
  return {
    anchorFragranceId,
    companionFragranceId,
    mode,
    sourceRank: Number.isFinite(value.sourceRank) ? Number(value.sourceRank) : 999,
    payload: value.payload ?? null,
  };
}

function plannerCandidateToOraclePick(candidate: WeeklyPlannerCandidate) {
  return {
    fragrance_id: candidate.fragranceId,
    name: candidate.name,
    family: candidate.familyKey ?? '',
    reason: candidate.reason ?? '',
    brand: candidate.brand ?? '',
    notes: Array.isArray(candidate.notes) ? candidate.notes : [],
    accords: Array.isArray(candidate.accords) ? candidate.accords : [],
    reason_chip_label: (candidate.payload as any)?.reason_chip_label ?? (candidate.payload as any)?.preview?.reason_chip_label ?? null,
    reason_chip_explanation: (candidate.payload as any)?.reason_chip_explanation ?? (candidate.payload as any)?.preview?.reason_chip_explanation ?? null,
  };
}

function plannerLayerCandidateToOracleLayer(candidate: WeeklyPlannerLayerCandidate) {
  const payload = candidate.payload && typeof candidate.payload === 'object' ? candidate.payload as any : {};
  return {
    fragrance_id: candidate.companionFragranceId,
    name: cleanString(payload.name ?? payload.layer_name) || '',
    family: cleanString(payload.family ?? payload.family_key ?? payload.layer_family) || '',
    brand: cleanString(payload.brand ?? payload.layer_brand) || '',
    notes: Array.isArray(payload.notes ?? payload.layer_notes) ? (payload.notes ?? payload.layer_notes) : [],
    accords: Array.isArray(payload.accords ?? payload.layer_accords) ? (payload.accords ?? payload.layer_accords) : [],
    reason: cleanString(payload.reason) || '',
    ratio_hint: payload.ratio_hint ?? undefined,
    application_style: payload.application_style ?? undefined,
    placement_hint: payload.placement_hint ?? payload.placement_guidance ?? undefined,
    spray_guidance: payload.spray_guidance ?? undefined,
    why_it_works: payload.why_it_works ?? undefined,
    layer_score: payload.layer_score ?? undefined,
    layer_mode: candidate.mode,
    selection_authority: payload.selection_authority === 'dated_v2' ? 'dated_v2' : undefined,
    spray_pattern: payload.spray_pattern ?? null,
    spray_pattern_key: payload.spray_pattern_key ?? null,
    spray_pattern_name: payload.spray_pattern_name ?? null,
    halo: payload.halo ?? null,
    trail: payload.trail ?? null,
    anchor_sprays: payload.anchor_sprays ?? null,
    layer_sprays: payload.layer_sprays ?? null,
  };
}

function compareCandidates(a: WeeklyPlannerCandidate, b: WeeklyPlannerCandidate) {
  return (a.sourceRank ?? 999) - (b.sourceRank ?? 999)
    || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    || a.fragranceId.localeCompare(b.fragranceId);
}

function compareLayerCandidates(a: WeeklyPlannerLayerCandidate, b: WeeklyPlannerLayerCandidate) {
  return (a.sourceRank ?? 999) - (b.sourceRank ?? 999)
    || a.companionFragranceId.localeCompare(b.companionFragranceId);
}

function normalizeContextKey(value: unknown) {
  return cleanString(value).toLowerCase() || 'daily';
}

function normalizeFragranceId(value: unknown) {
  return cleanString(value).toLowerCase();
}

function cleanString(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function parseLocalDateKey(dateKey: string) {
  return new Date(`${dateKey}T12:00:00`);
}

function formatLocalDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
