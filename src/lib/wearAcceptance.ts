import { buildLayerModeScopeKey } from './layerModeSwitchOrchestration';
import type { LayerModeStatus, LayerMood } from '@/components/ModeSelector';

export type WearAcceptanceSelection = {
  userId: string;
  scopeKey: string;
  scopeEpoch: number;
  wearDate: string;
  context: string;
  temperature: number | null;
  wearMode: 'solo' | 'layered';
  fragranceId: string;
  layerFragranceId: string | null;
  layerMode: LayerMood | null;
  ratioLabel: string | null;
  recommendationIdentity: string;
};

type VisibleWearAcceptanceInput = {
  userId: string | null;
  isGuestMode: boolean;
  isReadOnly: boolean;
  slotChanged: boolean;
  scopeKey: string;
  currentScopeKey: string;
  scopeEpoch: number;
  currentScopeEpoch: number;
  wearDate: string;
  context: string;
  temperature: number | null;
  wearMode: 'solo' | 'layered';
  fragranceId: string | null | undefined;
  renderedFragranceId: string | null | undefined;
  layerFragranceId: string | null | undefined;
  renderedLayerFragranceId: string | null | undefined;
  isLayeringUnlocked: boolean;
  layerMode: LayerMood;
  layerStatus: LayerModeStatus;
  isAuthoritativeLayer: boolean;
  isEligibleCompanion: boolean;
  isSameFragrance: boolean;
  isExcludedCompanion: boolean;
  recommendationIdentity: string;
};

/** Capture the wear the user can see, before engaging a lock or sending a write. */
export function resolveVisibleWearAcceptance(input: VisibleWearAcceptanceInput): WearAcceptanceSelection | null {
  const fragranceId = input.fragranceId?.trim();
  if (
    !input.userId || input.isGuestMode || input.isReadOnly || input.slotChanged
    || !/^\d{4}-\d{2}-\d{2}$/.test(input.wearDate) || !input.context.trim()
    || !fragranceId || fragranceId !== input.renderedFragranceId
    || input.scopeKey !== input.currentScopeKey || input.scopeEpoch !== input.currentScopeEpoch
    || input.scopeKey !== buildLayerModeScopeKey({
      userId: input.userId, isGuestMode: false, date: input.wearDate,
      context: input.context, temperature: input.temperature,
    })
  ) return null;

  // Solo never depends on a prefetched, pending, or hidden layer.
  let layerFragranceId: string | null = null;
  if (input.wearMode === 'layered') {
    layerFragranceId = input.layerFragranceId?.trim() || null;
    if (
      !input.isLayeringUnlocked || !layerFragranceId
      || layerFragranceId !== input.renderedLayerFragranceId
      || layerFragranceId === fragranceId || input.isSameFragrance
      || input.layerMode === 'wild' || input.layerStatus !== 'available'
      || !input.isAuthoritativeLayer || !input.isEligibleCompanion || input.isExcludedCompanion
    ) return null;
  }

  return {
    userId: input.userId, scopeKey: input.scopeKey, scopeEpoch: input.scopeEpoch,
    wearDate: input.wearDate, context: input.context, temperature: input.temperature,
    wearMode: input.wearMode, fragranceId, layerFragranceId,
    layerMode: input.wearMode === 'layered' ? input.layerMode : null,
    ratioLabel: null,
    recommendationIdentity: input.wearMode === 'solo'
      ? JSON.stringify([input.wearDate, input.context, fragranceId, 'solo'])
      : input.recommendationIdentity,
  };
}

type RestoredLayerFeedbackLock = {
  fragranceId: string;
  companionId: string | null;
  mode: LayerMood;
  wearDate: string;
  context: string | null;
};

/** A resolved lock owns its visible pair independently of the provisional mode lane. */
export function resolveVisibleLayerFeedback(
  input: VisibleWearAcceptanceInput,
  lock: RestoredLayerFeedbackLock | null,
): WearAcceptanceSelection | null {
  if (input.wearMode !== 'layered') return null;
  const matchesLock = !!lock?.companionId
    && lock.fragranceId === input.fragranceId
    && lock.companionId === input.layerFragranceId
    && lock.mode === input.layerMode
    && lock.wearDate === input.wearDate
    && lock.context === input.context;
  return resolveVisibleWearAcceptance(matchesLock
    ? { ...input, isAuthoritativeLayer: true, layerStatus: 'available' }
    : input);
}

/** Recheck the captured action at the RPC boundary; send only existing RPC fields. */
export function buildWearAcceptanceRpcParams(
  fragranceId: string,
  layerFragranceId: string | null,
  selection: WearAcceptanceSelection,
  current: { userId: string | null; canWrite: boolean; scopeKey: string },
) {
  if (
    !selection || !current.canWrite || !current.userId
    || selection.userId !== current.userId || selection.scopeKey !== current.scopeKey
    || selection.fragranceId !== fragranceId || !fragranceId
    || selection.scopeKey !== buildLayerModeScopeKey({
      userId: selection.userId, isGuestMode: false, date: selection.wearDate,
      context: selection.context, temperature: selection.temperature,
    })
    || (selection.wearMode !== 'solo' && selection.wearMode !== 'layered')
    || (selection.wearMode === 'layered' && (
      !layerFragranceId || selection.layerFragranceId !== layerFragranceId
      || layerFragranceId === fragranceId || !selection.layerMode
      || !['balance', 'bold', 'smooth'].includes(selection.layerMode)
      || !selection.ratioLabel?.trim()
    ))
  ) throw new Error('This wear selection has changed. Confirm the current card again.');

  return {
    p_user: selection.userId,
    p_fragrance_id: selection.fragranceId,
    p_layer_fragrance_id: selection.wearMode === 'solo' ? null : selection.layerFragranceId,
    p_context: selection.context,
    p_wear_date: selection.wearDate,
  };
}
