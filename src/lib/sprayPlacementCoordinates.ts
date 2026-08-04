export const SPRAY_PLACEMENT_KEYS = [
  'CHEST',
  'CENTER_CHEST',
  'LEFT_CHEST',
  'RIGHT_CHEST',
  'UPPER_CHEST',
  'NECK',
  'BACK_NECK',
  'UPPER_BACK',
  'CENTER_BACK',
  'LOWER_BACK',
  'LEFT_SHOULDER',
  'RIGHT_SHOULDER',
  'LEFT_WRIST',
  'RIGHT_WRIST',
  'WRISTS',
  'INNER_ELBOW',
  'SHIRT',
  'UPPER_SHIRT',
  'OUTER_LAYER',
  'HAIR',
  'BACK_OF_HEAD',
] as const;

export type SprayPlacementLocation = typeof SPRAY_PLACEMENT_KEYS[number];
export type SprayPlacementSide = 'front' | 'back';

export type SprayPlacementCoordinate = {
  side: SprayPlacementSide;
  x: number;
  y: number;
  label: string;
};

export const SPRAY_PLACEMENT_COORDINATES: Record<SprayPlacementLocation, SprayPlacementCoordinate> = {
  CHEST: { side: 'front', x: 0.5, y: 0.43, label: 'chest' },
  CENTER_CHEST: { side: 'front', x: 0.5, y: 0.43, label: 'center chest' },
  LEFT_CHEST: { side: 'front', x: 0.4, y: 0.43, label: 'left chest' },
  RIGHT_CHEST: { side: 'front', x: 0.6, y: 0.43, label: 'right chest' },
  UPPER_CHEST: { side: 'front', x: 0.5, y: 0.36, label: 'collarbone' },
  NECK: { side: 'front', x: 0.5, y: 0.25, label: 'neck' },
  BACK_NECK: { side: 'back', x: 0.5, y: 0.25, label: 'back neck' },
  UPPER_BACK: { side: 'back', x: 0.5, y: 0.36, label: 'upper back' },
  CENTER_BACK: { side: 'back', x: 0.5, y: 0.48, label: 'center back' },
  LOWER_BACK: { side: 'back', x: 0.5, y: 0.63, label: 'lower back' },
  LEFT_SHOULDER: { side: 'back', x: 0.36, y: 0.34, label: 'left shoulder' },
  RIGHT_SHOULDER: { side: 'back', x: 0.64, y: 0.34, label: 'right shoulder' },
  LEFT_WRIST: { side: 'front', x: 0.27, y: 0.72, label: 'left wrist' },
  RIGHT_WRIST: { side: 'front', x: 0.73, y: 0.72, label: 'right wrist' },
  WRISTS: { side: 'front', x: 0.5, y: 0.72, label: 'wrists' },
  INNER_ELBOW: { side: 'front', x: 0.32, y: 0.53, label: 'inner elbow' },
  SHIRT: { side: 'front', x: 0.5, y: 0.43, label: 'shirt' },
  UPPER_SHIRT: { side: 'front', x: 0.5, y: 0.36, label: 'shirt' },
  OUTER_LAYER: { side: 'front', x: 0.5, y: 0.47, label: 'shirt' },
  HAIR: { side: 'back', x: 0.5, y: 0.16, label: 'hair' },
  BACK_OF_HEAD: { side: 'back', x: 0.5, y: 0.18, label: 'back of head' },
};

export function getSprayPlacementCoordinate(location: SprayPlacementLocation) {
  return SPRAY_PLACEMENT_COORDINATES[location];
}
