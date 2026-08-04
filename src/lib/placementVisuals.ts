import type { SprayPlacement } from './sprayPlacement';
import {
  SPRAY_PLACEMENT_COORDINATES,
  type SprayPlacementLocation,
} from './sprayPlacementCoordinates';

export type PlacementVisualView = 'skin-front' | 'skin-back' | 'wrist' | 'shirt-front' | 'shirt-back';

export type PlacementVisualCoordinate = {
  xPercent: number;
  yPercent: number;
};

export const PLACEMENT_VISUAL_ASSET_FILES: Record<PlacementVisualView, string> = {
  'skin-front': 'src/assets/placement/skin-front.svg',
  'skin-back': 'src/assets/placement/skin-back.svg',
  wrist: 'src/assets/placement/wrist.svg',
  'shirt-front': 'src/assets/placement/shirt-front.svg',
  'shirt-back': 'src/assets/placement/shirt-back.svg',
};

export const PLACEMENT_VISUAL_COORDINATES: Record<PlacementVisualView, Partial<Record<SprayPlacementLocation, PlacementVisualCoordinate>>> = {
  'skin-front': {
    NECK: { xPercent: 50, yPercent: 42 },
    UPPER_CHEST: { xPercent: 50, yPercent: 52 },
    CHEST: { xPercent: 50, yPercent: 63 },
    CENTER_CHEST: { xPercent: 50, yPercent: 63 },
    LEFT_CHEST: { xPercent: 42, yPercent: 63 },
    RIGHT_CHEST: { xPercent: 58, yPercent: 63 },
    INNER_ELBOW: { xPercent: 33, yPercent: 73 },
    LEFT_WRIST: { xPercent: 30, yPercent: 88 },
    RIGHT_WRIST: { xPercent: 70, yPercent: 88 },
  },
  'skin-back': {
    BACK_OF_HEAD: { xPercent: 50, yPercent: 25 },
    HAIR: { xPercent: 50, yPercent: 23 },
    BACK_NECK: { xPercent: 50, yPercent: 42 },
    UPPER_BACK: { xPercent: 50, yPercent: 53 },
    CENTER_BACK: { xPercent: 50, yPercent: 65 },
    LOWER_BACK: { xPercent: 50, yPercent: 78 },
    LEFT_SHOULDER: { xPercent: 37, yPercent: 54 },
    RIGHT_SHOULDER: { xPercent: 63, yPercent: 54 },
    LEFT_WRIST: { xPercent: 30, yPercent: 88 },
    RIGHT_WRIST: { xPercent: 70, yPercent: 88 },
  },
  wrist: {
    WRISTS: { xPercent: 54, yPercent: 62 },
    LEFT_WRIST: { xPercent: 54, yPercent: 62 },
    RIGHT_WRIST: { xPercent: 54, yPercent: 62 },
  },
  'shirt-front': {
    SHIRT: { xPercent: 50, yPercent: 48 },
    UPPER_SHIRT: { xPercent: 50, yPercent: 38 },
    OUTER_LAYER: { xPercent: 50, yPercent: 51 },
    CHEST: { xPercent: 50, yPercent: 48 },
    CENTER_CHEST: { xPercent: 50, yPercent: 48 },
    LEFT_CHEST: { xPercent: 42, yPercent: 48 },
    RIGHT_CHEST: { xPercent: 58, yPercent: 48 },
    LEFT_SHOULDER: { xPercent: 33, yPercent: 40 },
    RIGHT_SHOULDER: { xPercent: 67, yPercent: 40 },
    LEFT_WRIST: { xPercent: 30, yPercent: 62 },
    RIGHT_WRIST: { xPercent: 70, yPercent: 62 },
  },
  'shirt-back': {
    BACK_NECK: { xPercent: 50, yPercent: 32 },
    UPPER_BACK: { xPercent: 50, yPercent: 42 },
    CENTER_BACK: { xPercent: 50, yPercent: 55 },
    LOWER_BACK: { xPercent: 50, yPercent: 70 },
    LEFT_SHOULDER: { xPercent: 33, yPercent: 40 },
    RIGHT_SHOULDER: { xPercent: 67, yPercent: 40 },
    LEFT_WRIST: { xPercent: 30, yPercent: 62 },
    RIGHT_WRIST: { xPercent: 70, yPercent: 62 },
  },
};

const CLOTHING_LOCATIONS = new Set<SprayPlacementLocation>(['SHIRT', 'UPPER_SHIRT', 'OUTER_LAYER']);
const WRIST_LOCATIONS = new Set<SprayPlacementLocation>(['WRISTS', 'LEFT_WRIST', 'RIGHT_WRIST']);

export function getPlacementVisualView(location: SprayPlacementLocation): PlacementVisualView | null {
  if (WRIST_LOCATIONS.has(location)) return 'wrist';
  if (CLOTHING_LOCATIONS.has(location)) return 'shirt-front';
  const coordinate = SPRAY_PLACEMENT_COORDINATES[location];
  if (!coordinate) return null;
  return coordinate.side === 'back' ? 'skin-back' : 'skin-front';
}

export function getPlacementVisualCoordinate(placement: SprayPlacement): (PlacementVisualCoordinate & { view: PlacementVisualView }) | null {
  const view = getPlacementVisualView(placement.location);
  if (!view) return null;
  const coordinate = PLACEMENT_VISUAL_COORDINATES[view][placement.location];
  if (!coordinate) return null;
  return { view, ...coordinate };
}

export function getPlacementVisualViews(placements: SprayPlacement[]) {
  const views: PlacementVisualView[] = [];
  const seen = new Set<PlacementVisualView>();
  for (const placement of placements) {
    const view = getPlacementVisualView(placement.location);
    if (!view || seen.has(view)) continue;
    seen.add(view);
    views.push(view);
  }
  return views;
}
