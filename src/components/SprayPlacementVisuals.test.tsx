import fs from 'node:fs';
import path from 'node:path';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import SprayPlacementVisuals from './SprayPlacementVisuals';
import { buildPlacementGuide } from '@/lib/sprayPlacement';
import {
  PLACEMENT_VISUAL_ASSET_FILES,
  PLACEMENT_VISUAL_COORDINATES,
  getPlacementVisualViews,
  type PlacementVisualView,
} from '@/lib/placementVisuals';

let root: Root | null = null;

afterEach(() => {
  if (root) {
    act(() => {
      root?.unmount();
    });
    root = null;
  }
  document.body.innerHTML = '';
});

function renderVisuals({
  fragrance = 'Tomcat',
  colorToken = '#C89F6A',
  placementText,
  fallbackText,
}: {
  fragrance?: string;
  colorToken?: string;
  placementText: string;
  fallbackText?: string;
}) {
  const guide = buildPlacementGuide({
    fragrance,
    role: 'Solo',
    colorToken,
    placementText,
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <SprayPlacementVisuals
        items={[{ fragrance, colorToken, placements: guide.placements }]}
        fallbackText={fallbackText}
      />,
    );
  });
  return container;
}

describe('placement visual assets', () => {
  it('ships separate transparent SVG silhouettes without baked placement dots', () => {
    for (const assetPath of Object.values(PLACEMENT_VISUAL_ASSET_FILES)) {
      const absolutePath = path.resolve(__dirname, '../../', assetPath);
      expect(fs.existsSync(absolutePath)).toBe(true);
      const source = fs.readFileSync(absolutePath, 'utf8');

      expect(source).toMatch(/<svg\b/);
      expect(source).toContain('fill="none"');
      expect(source).not.toMatch(/<circle\b/i);
      expect(source).not.toMatch(/<rect\b/i);
      expect(source).not.toMatch(/fill=["']#?fff(?:fff)?["']/i);
      expect(source).not.toMatch(/checker/i);
    }
  });

  it('keeps each placement view coordinate normalized', () => {
    for (const coordinates of Object.values(PLACEMENT_VISUAL_COORDINATES)) {
      for (const coordinate of Object.values(coordinates)) {
        expect(coordinate?.xPercent).toBeGreaterThanOrEqual(0);
        expect(coordinate?.xPercent).toBeLessThanOrEqual(100);
        expect(coordinate?.yPercent).toBeGreaterThanOrEqual(0);
        expect(coordinate?.yPercent).toBeLessThanOrEqual(100);
      }
    }
  });
});

describe('SprayPlacementVisuals', () => {
  it('maps chest to skin front and back neck to skin back', () => {
    renderVisuals({
      placementText: '1 spray chest • 1 spray back neck',
    });

    expect(document.querySelector('[data-placement-visual-view="skin-front"]')).not.toBeNull();
    expect(document.querySelector('[data-placement-visual-view="skin-back"]')).not.toBeNull();
    expect(document.querySelector('[data-spray-placement-dot][data-location="CHEST"][data-visual-view="skin-front"]')).not.toBeNull();
    expect(document.querySelector('[data-spray-placement-dot][data-location="BACK_NECK"][data-visual-view="skin-back"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-spray-placement-dot]')).toHaveLength(2);
  });

  it('maps wrist guidance to the compact wrist glyph and distinguishes optional markers', () => {
    renderVisuals({
      placementText: 'optional wrist',
    });

    const marker = document.querySelector('[data-spray-placement-dot][data-visual-view="wrist"]') as HTMLElement;
    expect(document.querySelector('[data-placement-visual-view="wrist"]')).not.toBeNull();
    expect(marker).not.toBeNull();
    expect(marker.dataset.optional).toBe('true');
  });

  it('renders multiple placement points with fragrance color-driven markers', () => {
    renderVisuals({
      fragrance: 'Hafez 1984',
      colorToken: '#7FAF8E',
      placementText: '2 sprays chest • 1 spray neck',
    });

    const markers = Array.from(document.querySelectorAll<HTMLElement>('[data-spray-placement-dot][data-fragrance="Hafez 1984"]'));
    expect(markers).toHaveLength(3);
    expect(markers[0].getAttribute('style')).toContain('#7FAF8E');
    expect(document.querySelector('[data-placement-visuals]')?.getAttribute('aria-label')).toContain('Hafez 1984: 2 sprays on chest');
    expect(document.querySelector('[data-placement-visuals]')?.getAttribute('aria-label')).toContain('1 spray on neck');
  });

  it('falls back to text when placement cannot be mapped confidently', () => {
    renderVisuals({
      placementText: '1 spray ankle',
      fallbackText: '1 spray ankle',
    });

    expect(document.querySelectorAll('[data-spray-placement-dot]')).toHaveLength(0);
    expect(document.querySelector('[data-placement-visual-fallback]')?.textContent).toBe('1 spray ankle');
  });

  it('does not introduce visible chest, neck, or wrist labels', () => {
    renderVisuals({
      placementText: '1 spray chest • 1 spray back neck • optional wrist',
    });

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const visibleTextNodes: string[] = [];
    let node = walker.nextNode();
    while (node) {
      const parent = node.parentElement;
      if (parent && !parent.closest('.sr-only')) {
        visibleTextNodes.push(node.textContent ?? '');
      }
      node = walker.nextNode();
    }
    const visibleText = visibleTextNodes.join(' ');

    expect(visibleText).not.toMatch(/\b(?:chest|neck|wrist)\b/i);
  });

  it('keeps view selection dynamic when recommendation data changes', () => {
    const chestGuide = buildPlacementGuide({
      fragrance: 'Dynamic One',
      role: 'Solo',
      placementText: '1 spray chest',
    });
    const shirtGuide = buildPlacementGuide({
      fragrance: 'Dynamic Two',
      role: 'Solo',
      placementText: '1 spray shirt',
    });

    expect(getPlacementVisualViews(chestGuide.placements)).toEqual<PlacementVisualView[]>(['skin-front']);
    expect(getPlacementVisualViews(shirtGuide.placements)).toEqual<PlacementVisualView[]>(['shirt-front']);
  });
});
