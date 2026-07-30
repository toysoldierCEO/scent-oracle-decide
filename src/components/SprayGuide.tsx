import React from "react";

import {
  formatPlacementSummary,
  type SprayPlacement,
} from "@/lib/sprayPlacement";
import {
  SPRAY_PLACEMENT_COORDINATES,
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
const DOT_OFFSETS: Record<number, Array<[number, number]>> = {
  1: [[0, 0]],
  2: [[-3.2, 0], [3.2, 0]],
  3: [[0, -3], [-3.2, 2.8], [3.2, 2.8]],
};

function cleanName(value: string | null | undefined) {
  return value?.trim() || 'Fragrance';
}

function cleanColor(value: string | null | undefined) {
  return value?.trim() || '#888';
}

function getPlacementSurface(location: SprayPlacementLocation): SprayGuideSurface {
  return CLOTHING_LOCATIONS.has(location) ? 'fabric' : 'skin';
}

function getPlacementCoordinate(placement: SprayPlacement) {
  if (getPlacementSurface(placement.location) === 'fabric') {
    return { x: 0.5, y: 0.48 };
  }
  return SPRAY_PLACEMENT_COORDINATES[placement.location];
}

function getVisualLocation(placement: SprayPlacement): SprayPlacementLocation {
  return getPlacementSurface(placement.location) === 'fabric' ? 'SHIRT' : placement.location;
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

function placementEntries(items: SprayGuideItem[], surface: SprayGuideSurface) {
  return items.flatMap((item, itemIndex) => (
    item.placements
      .filter((placement) => getPlacementSurface(placement.location) === surface)
      .map((placement) => ({
        item,
        itemIndex,
        placement,
      }))
  ));
}

function renderPlacementDots(
  item: SprayGuideItem,
  placement: SprayPlacement,
  itemIndex: number,
  itemCount: number,
) {
  const coordinate = getPlacementCoordinate(placement);
  const cx = coordinate.x * 100;
  const cy = coordinate.y * 126;
  const count = Math.max(1, placement.count);
  const offsets = DOT_OFFSETS[Math.min(count, 3)];
  const color = cleanColor(item.colorToken);
  const fragrance = cleanName(item.fragrance);
  const visualLocation = getVisualLocation(placement);
  const surface = getPlacementSurface(placement.location);
  const itemSpread = itemCount > 1 ? (itemIndex - ((itemCount - 1) / 2)) * 6 : 0;

  if (count > 3) {
    return (
      <g
        key={`${fragrance}-${placement.location}-${placement.optional ? 'optional' : 'required'}-count`}
        data-spray-guide-dot
        data-fragrance={fragrance}
        data-location={visualLocation}
        data-semantic-location={placement.location}
        data-surface={surface}
        data-count={count}
        data-optional={placement.optional ? 'true' : 'false'}
      >
        <circle
          cx={cx + itemSpread}
          cy={cy}
          r="3.8"
          fill={color}
          fillOpacity={placement.optional ? 0.42 : 0.96}
          stroke={color}
          strokeOpacity="0.95"
          strokeWidth={placement.optional ? 1.5 : 0}
        />
        <text x={cx + itemSpread + 6} y={cy + 3} fill="rgba(255,255,255,0.78)" fontSize="7" fontWeight="650">
          x{count}
        </text>
      </g>
    );
  }

  return offsets.map(([dx, dy], dotIndex) => (
    <circle
      key={`${fragrance}-${placement.location}-${placement.optional ? 'optional' : 'required'}-${dotIndex}`}
      data-spray-guide-dot
      data-fragrance={fragrance}
      data-location={visualLocation}
      data-semantic-location={placement.location}
      data-surface={surface}
      data-count="1"
      data-optional={placement.optional ? 'true' : 'false'}
      cx={cx + itemSpread + dx}
      cy={cy + dy}
      r={placement.optional ? 3.1 : 3.4}
      fill={color}
      fillOpacity={placement.optional ? 0.42 : 0.96}
      stroke={color}
      strokeOpacity="0.95"
      strokeWidth={placement.optional ? 1.5 : 0}
    />
  ));
}

function BodyGuideIcon({ items }: { items: SprayGuideItem[] }) {
  const entries = placementEntries(items, 'skin');
  if (entries.length === 0) return null;

  return (
    <svg
      className="h-[104px] w-[78px] shrink-0"
      viewBox="0 0 100 126"
      aria-hidden="true"
      data-spray-guide-icon="body"
    >
      <circle cx="50" cy="15" r="10" fill="rgba(255,255,255,0.035)" stroke="rgba(235,235,239,0.36)" strokeWidth="1.2" />
      <path
        d="M33 37 C38 30 62 30 67 37 L76 76 C78 84 71 89 65 82 L60 56 L60 113 L40 113 L40 56 L35 82 C29 89 22 84 24 76 Z"
        fill="rgba(255,255,255,0.025)"
        stroke="rgba(235,235,239,0.36)"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {entries.map(({ item, placement, itemIndex }) => renderPlacementDots(item, placement, itemIndex, items.length))}
    </svg>
  );
}

function ShirtGuideIcon({ items }: { items: SprayGuideItem[] }) {
  const entries = placementEntries(items, 'fabric');
  if (entries.length === 0) return null;

  return (
    <svg
      className="h-[104px] w-[78px] shrink-0"
      viewBox="0 0 100 126"
      aria-hidden="true"
      data-spray-guide-icon="shirt"
    >
      <path
        d="M35 30 L44 24 H56 L65 30 L82 43 L72 58 L64 52 V111 H36 V52 L28 58 L18 43 Z"
        fill="rgba(255,255,255,0.025)"
        stroke="rgba(235,235,239,0.36)"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M44 24 C46 31 54 31 56 24"
        fill="none"
        stroke="rgba(235,235,239,0.26)"
        strokeWidth="1"
      />
      {entries.map(({ item, placement, itemIndex }) => renderPlacementDots(item, placement, itemIndex, items.length))}
    </svg>
  );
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
        <div
          className="mt-3 flex items-center justify-center gap-5"
          data-spray-guide-template
        >
          <BodyGuideIcon items={normalizedItems} />
          <ShirtGuideIcon items={normalizedItems} />
        </div>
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
