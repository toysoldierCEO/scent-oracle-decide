import React from "react";

import skinFrontAsset from "@/assets/placement/skin-front.svg?url";
import skinBackAsset from "@/assets/placement/skin-back.svg?url";
import wristAsset from "@/assets/placement/wrist.svg?url";
import shirtFrontAsset from "@/assets/placement/shirt-front.svg?url";
import shirtBackAsset from "@/assets/placement/shirt-back.svg?url";
import {
  formatPlacementSummary,
  type SprayPlacement,
} from "@/lib/sprayPlacement";
import {
  getPlacementVisualCoordinate,
  getPlacementVisualViews,
  type PlacementVisualView,
} from "@/lib/placementVisuals";

export type SprayPlacementVisualItem = {
  fragrance: string;
  colorToken?: string | null;
  placements: SprayPlacement[];
};

type SprayPlacementVisualsProps = {
  items: SprayPlacementVisualItem[];
  className?: string;
  compact?: boolean;
  fallbackText?: string | null;
  showFallbackText?: boolean;
};

const VIEW_ASSETS: Record<PlacementVisualView, string> = {
  'skin-front': skinFrontAsset,
  'skin-back': skinBackAsset,
  wrist: wristAsset,
  'shirt-front': shirtFrontAsset,
  'shirt-back': shirtBackAsset,
};

const VIEW_LABELS: Record<PlacementVisualView, string> = {
  'skin-front': 'skin front',
  'skin-back': 'skin back',
  wrist: 'wrist',
  'shirt-front': 'shirt front',
  'shirt-back': 'shirt back',
};

const DOT_OFFSETS: Record<number, Array<[number, number]>> = {
  1: [[0, 0]],
  2: [[-4, 0], [4, 0]],
  3: [[0, -3.5], [-4, 3.5], [4, 3.5]],
};

function cleanName(value: string | null | undefined) {
  return value?.trim() || 'Fragrance';
}

function cleanColor(value: string | null | undefined) {
  return value?.trim() || '#8f8f8f';
}

function countPlacements(placements: SprayPlacement[]) {
  return placements.reduce((total, placement) => total + Math.max(0, placement.count), 0);
}

function buildAccessibleLabel(items: SprayPlacementVisualItem[]) {
  const summaries = items
    .map((item) => {
      const summary = formatPlacementSummary(item.placements);
      return summary ? `${cleanName(item.fragrance)}: ${summary}` : '';
    })
    .filter(Boolean);
  return summaries.length ? `Spray placement. ${summaries.join('. ')}` : 'Spray placement';
}

function getViewPlacements(items: SprayPlacementVisualItem[], view: PlacementVisualView) {
  return items.flatMap((item, itemIndex) => (
    item.placements
      .map((placement) => ({ item, itemIndex, placement, coordinate: getPlacementVisualCoordinate(placement) }))
      .filter((entry) => entry.coordinate?.view === view)
  ));
}

function renderMarker(
  item: SprayPlacementVisualItem,
  placement: SprayPlacement,
  itemIndex: number,
  itemCount: number,
) {
  const coordinate = getPlacementVisualCoordinate(placement);
  if (!coordinate) return null;

  const count = Math.max(1, placement.count);
  const offsets = DOT_OFFSETS[Math.min(count, 3)];
  const color = cleanColor(item.colorToken);
  const fragrance = cleanName(item.fragrance);
  const itemSpread = itemCount > 1 ? (itemIndex - ((itemCount - 1) / 2)) * 7 : 0;
  const optional = placement.optional === true;
  const surface = coordinate.view.includes('shirt') ? 'fabric' : 'skin';

  if (count > 3) {
    return (
      <span
        key={`${fragrance}-${placement.location}-${optional ? 'optional' : 'required'}-count`}
        className="absolute grid h-4 min-w-4 place-items-center rounded-full text-[8px] font-semibold text-white/90"
        data-placement-visual-marker
        data-spray-guide-dot
        data-spray-placement-dot
        data-fragrance={fragrance}
        data-location={placement.location}
        data-semantic-location={placement.location}
        data-visual-view={coordinate.view}
        data-surface={surface}
        data-count={count}
        data-optional={optional ? 'true' : 'false'}
        style={{
          left: `calc(${coordinate.xPercent}% + ${itemSpread}px)`,
          top: `${coordinate.yPercent}%`,
          transform: 'translate(-50%, -50%)',
          backgroundColor: color,
          boxShadow: `0 0 0 2px color-mix(in srgb, ${color} 32%, transparent), 0 0 16px ${color}9a, 0 0 28px ${color}44`,
          opacity: optional ? 0.52 : 0.95,
        }}
      >
        x{count}
      </span>
    );
  }

  return offsets.map(([dx, dy], index) => (
    <span
      key={`${fragrance}-${placement.location}-${optional ? 'optional' : 'required'}-${index}`}
        className="absolute h-3 w-3 rounded-full"
      data-placement-visual-marker
      data-spray-guide-dot
      data-spray-placement-dot
      data-fragrance={fragrance}
      data-location={placement.location}
      data-semantic-location={placement.location}
      data-visual-view={coordinate.view}
      data-surface={surface}
      data-count="1"
      data-optional={optional ? 'true' : 'false'}
      style={{
        left: `calc(${coordinate.xPercent}% + ${itemSpread + dx}px)`,
        top: `calc(${coordinate.yPercent}% + ${dy}px)`,
        transform: 'translate(-50%, -50%)',
        background: `radial-gradient(circle, rgba(255,255,255,0.98) 0 24%, color-mix(in srgb, ${color} 76%, white) 36%, ${color} 72%, transparent 74%)`,
        border: optional ? `1px solid ${color}` : '0',
        boxShadow: `0 0 0 2px color-mix(in srgb, ${color} 34%, transparent), 0 0 8px rgba(255,255,255,0.22), 0 0 16px ${color}c2, 0 0 30px ${color}66`,
        opacity: optional ? 0.58 : 0.98,
      }}
    />
  ));
}

export default function SprayPlacementVisuals({
  items,
  className = '',
  compact = false,
  fallbackText,
  showFallbackText = true,
}: SprayPlacementVisualsProps) {
  const normalizedItems = items
    .map((item) => ({
      ...item,
      fragrance: cleanName(item.fragrance),
      colorToken: cleanColor(item.colorToken),
      placements: Array.isArray(item.placements) ? item.placements : [],
    }))
    .filter((item) => item.fragrance);
  const views = Array.from(new Set(normalizedItems.flatMap((item) => getPlacementVisualViews(item.placements))));
  const hasVisuals = views.length > 0 && normalizedItems.some((item) => countPlacements(item.placements) > 0);

  if (!hasVisuals) {
    if (!showFallbackText || !fallbackText?.trim()) return null;
    return (
      <p className={`text-[12px] leading-relaxed text-white/58 ${className}`} data-placement-visual-fallback>
        {fallbackText.trim()}
      </p>
    );
  }

  return (
    <div
      className={`flex items-center justify-center gap-3 ${className}`}
      data-placement-visuals
      aria-label={buildAccessibleLabel(normalizedItems)}
    >
      <span className="sr-only">{buildAccessibleLabel(normalizedItems)}</span>
      {views.map((view) => {
        const entries = getViewPlacements(normalizedItems, view);
        const isWrist = view === 'wrist';
        return (
          <div
            key={view}
            className={[
              'relative shrink-0',
              isWrist
                ? (compact ? 'h-[64px] w-[48px]' : 'h-[74px] w-[56px]')
                : (compact ? 'h-[96px] w-[76px]' : 'h-[112px] w-[88px]'),
            ].join(' ')}
            data-placement-visual-view={view}
            data-spray-guide-icon={view.includes('shirt') ? 'shirt' : view === 'wrist' ? 'wrist' : 'body'}
            aria-hidden="true"
          >
            <img
              src={VIEW_ASSETS[view]}
              alt=""
              draggable={false}
              className="h-full w-full select-none object-contain opacity-90"
              data-placement-visual-asset={VIEW_LABELS[view]}
            />
            {entries.map(({ item, itemIndex, placement }) => renderMarker(item, placement, itemIndex, normalizedItems.length))}
          </div>
        );
      })}
    </div>
  );
}
