import React from "react";

import SprayPlacementVisuals from "@/components/SprayPlacementVisuals";
import {
  formatPlacementSummary,
  type SprayPlacement,
} from "@/lib/sprayPlacement";
import {
  type SprayPlacementLocation,
} from "@/lib/sprayPlacementCoordinates";

export type SprayGuideItem = {
  fragrance: string;
  colorToken?: string | null;
  sprayCount?: number | null;
  placements: SprayPlacement[];
};

type SprayGuideProps = {
  items: SprayGuideItem[];
  className?: string;
};

type SprayGuideSurface = 'skin' | 'fabric';

const CLOTHING_LOCATIONS = new Set<SprayPlacementLocation>(['SHIRT', 'UPPER_SHIRT', 'OUTER_LAYER']);

function cleanName(value: string | null | undefined) {
  return value?.trim() || 'Fragrance';
}

function cleanColor(value: string | null | undefined) {
  return value?.trim() || '#888';
}

function getPlacementSurface(location: SprayPlacementLocation): SprayGuideSurface {
  return CLOTHING_LOCATIONS.has(location) ? 'fabric' : 'skin';
}

function countPlacements(placements: SprayPlacement[]) {
  return placements.reduce((total, placement) => total + Math.max(0, placement.count), 0);
}

function resolveDisplayCount(item: SprayGuideItem) {
  const placementCount = countPlacements(item.placements);
  if (placementCount > 0) return placementCount;
  return Number.isFinite(item.sprayCount) && (item.sprayCount ?? 0) > 0
    ? Number(item.sprayCount)
    : null;
}

function sprayCountLabel(count: number | null) {
  if (!count) return 'placement pending';
  return `${count} spray${count === 1 ? '' : 's'}`;
}

function surfaceSetFor(item: SprayGuideItem) {
  return new Set(item.placements.map((placement) => getPlacementSurface(placement.location)));
}

function surfacePhraseFor(item: SprayGuideItem) {
  const surfaces = surfaceSetFor(item);
  if (surfaces.has('skin') && surfaces.has('fabric')) return 'skin and fabric';
  if (surfaces.has('fabric')) return 'fabric';
  if (surfaces.has('skin')) return 'skin';
  return '';
}

function buildInstruction(items: SprayGuideItem[]) {
  const visible = items.filter((item) => item.placements.length > 0);
  if (visible.length === 0) return '';
  if (visible.length === 1) {
    const surface = surfacePhraseFor(visible[0]);
    return surface ? `Keep ${cleanName(visible[0].fragrance)} on ${surface}.` : '';
  }

  const [first, second, ...rest] = visible;
  const firstSurface = surfacePhraseFor(first);
  const secondSurface = surfacePhraseFor(second);
  if (visible.length === 2 && firstSurface && firstSurface === secondSurface) {
    const verb = firstSurface === 'skin' ? 'Keep' : 'Place';
    return `${verb} ${cleanName(first.fragrance)} and ${cleanName(second.fragrance)} on ${firstSurface}.`;
  }

  const clauses = [
    firstSurface ? `Keep ${cleanName(first.fragrance)} on ${firstSurface}` : '',
    secondSurface ? `place ${cleanName(second.fragrance)} on ${secondSurface}` : '',
    ...rest.map((item) => {
      const surface = surfacePhraseFor(item);
      return surface ? `place ${cleanName(item.fragrance)} on ${surface}` : '';
    }),
  ].filter(Boolean);
  return clauses.length ? `${clauses.join('; ')}.` : '';
}

function buildAccessibleLabel(items: SprayGuideItem[]) {
  const summaries = items
    .map((item) => {
      const count = resolveDisplayCount(item);
      const placementSummary = formatPlacementSummary(item.placements);
      return placementSummary
        ? `${cleanName(item.fragrance)}: ${placementSummary}`
        : `${cleanName(item.fragrance)}: ${sprayCountLabel(count)}`;
    })
    .join('. ');
  return summaries ? `Spray Guide. ${summaries}` : 'Spray Guide';
}


export default function SprayGuide({ items, className = '' }: SprayGuideProps) {
  const normalizedItems = items
    .map((item) => ({
      ...item,
      fragrance: cleanName(item.fragrance),
      colorToken: cleanColor(item.colorToken),
      placements: Array.isArray(item.placements) ? item.placements : [],
    }))
    .filter((item) => item.fragrance);
  const hasPlacements = normalizedItems.some((item) => item.placements.length > 0);
  const instruction = buildInstruction(normalizedItems);

  return (
    <section
      className={`rounded-[18px] border border-white/10 bg-[#0d0b0c]/72 px-3.5 py-3 text-left ${className}`}
      data-spray-guide
      aria-label={buildAccessibleLabel(normalizedItems)}
    >
      <div className="mb-2.5 text-[9px] font-medium uppercase tracking-[0.08em] text-white/52">SPRAY GUIDE</div>

      <div className="space-y-1.5">
        {normalizedItems.map((item) => {
          const count = resolveDisplayCount(item);
          return (
            <div
              key={item.fragrance}
              className="flex min-w-0 items-center gap-2 text-[13px] leading-tight text-white/84"
              data-spray-guide-row={item.fragrance}
            >
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                data-spray-guide-marker={item.fragrance}
                style={{ backgroundColor: item.colorToken }}
                aria-hidden="true"
              />
              <span className="min-w-0 truncate">{item.fragrance}</span>
              <span className="shrink-0 text-white/42" aria-hidden="true">{' · '}</span>
              <span className="shrink-0 font-medium text-white/76">{sprayCountLabel(count)}</span>
            </div>
          );
        })}
      </div>

      {hasPlacements ? (
        <SprayPlacementVisuals
          items={normalizedItems}
          compact
          showFallbackText={false}
          className="mt-3"
        />
      ) : (
        <p
          className="mt-3 text-[12px] leading-relaxed text-white/58"
          data-spray-guide-fallback
        >
          Placement guidance is not available for this recommendation.
        </p>
      )}

      {instruction ? (
        <p
          className="mt-2.5 text-[12px] leading-snug text-white/68"
          data-spray-guide-instruction
        >
          {instruction}
        </p>
      ) : null}
    </section>
  );
}
