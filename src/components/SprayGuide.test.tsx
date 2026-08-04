import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import SprayGuide from './SprayGuide';
import { buildPlacementGuide } from '@/lib/sprayPlacement';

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

function guideItem({
  fragrance,
  colorToken,
  sprayCount,
  placementText,
}: {
  fragrance: string;
  colorToken: string;
  sprayCount: number;
  placementText: string;
}) {
  const guide = buildPlacementGuide({
    fragrance,
    role: 'Placement',
    colorToken,
    placementText,
  });
  return {
    fragrance,
    colorToken,
    sprayCount,
    placements: guide.placements,
  };
}

function renderGuide(items: ReturnType<typeof guideItem>[]) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(<SprayGuide items={items} />);
  });
  return container;
}

describe('SprayGuide', () => {
  it('renders one unified layered guide with two dynamic fragrance rows, counts, markers, and skin/fabric instruction', () => {
    renderGuide([
      guideItem({
        fragrance: 'Tomcat',
        colorToken: '#5A3A2E',
        sprayCount: 2,
        placementText: '2 sprays chest / close to body',
      }),
      guideItem({
        fragrance: 'Miraculous Oud',
        colorToken: '#D4A373',
        sprayCount: 1,
        placementText: '1 spray upper shirt',
      }),
    ]);

    expect(document.querySelectorAll('[data-spray-guide]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-spray-guide-row]')).toHaveLength(2);
    expect(document.body.textContent).toContain('SPRAY GUIDE');
    expect(document.querySelector('[data-spray-guide-row="Tomcat"]')?.textContent).toContain('Tomcat · 2 sprays');
    expect(document.querySelector('[data-spray-guide-row="Miraculous Oud"]')?.textContent).toContain('Miraculous Oud · 1 spray');
    expect(document.querySelectorAll('[data-spray-guide-dot][data-fragrance="Tomcat"]')).toHaveLength(2);
    expect(document.querySelectorAll('[data-spray-guide-dot][data-fragrance="Miraculous Oud"]')).toHaveLength(1);
    expect(document.querySelector('[data-spray-guide-icon="body"]')).not.toBeNull();
    expect(document.querySelector('[data-spray-guide-icon="shirt"]')).not.toBeNull();
    expect(document.querySelector('[data-spray-guide-instruction]')?.textContent).toBe('Keep Tomcat on skin; place Miraculous Oud on fabric.');
  });

  it('renders a solo guide with one fragrance row and no layered-only instruction', () => {
    renderGuide([
      guideItem({
        fragrance: 'Sienna Brume',
        colorToken: '#5BC0DE',
        sprayCount: 1,
        placementText: '1 spray neck',
      }),
    ]);

    expect(document.querySelectorAll('[data-spray-guide-row]')).toHaveLength(1);
    expect(document.querySelector('[data-spray-guide-row="Sienna Brume"]')?.textContent).toContain('1 spray');
    expect(document.querySelector('[data-spray-guide-row="Layer"]')).toBeNull();
    expect(document.querySelector('[data-spray-guide-instruction]')?.textContent).toBe('Keep Sienna Brume on skin.');
  });

  it('updates names, counts, colors, markers, and instructions when recommendation data changes', () => {
    renderGuide([
      guideItem({
        fragrance: 'Apple Crumb',
        colorToken: '#C77DFF',
        sprayCount: 3,
        placementText: '3 sprays chest',
      }),
      guideItem({
        fragrance: 'Agar',
        colorToken: '#7FAF8E',
        sprayCount: 2,
        placementText: '2 sprays back neck',
      }),
    ]);

    expect(document.body.textContent).not.toContain('Tomcat');
    expect(document.body.textContent).not.toContain('Miraculous Oud');
    expect(document.querySelector('[data-spray-guide-row="Apple Crumb"]')?.textContent).toContain('Apple Crumb · 3 sprays');
    expect(document.querySelector('[data-spray-guide-row="Agar"]')?.textContent).toContain('Agar · 2 sprays');
    expect(document.querySelectorAll('[data-spray-guide-dot][data-fragrance="Apple Crumb"]')).toHaveLength(3);
    expect(document.querySelectorAll('[data-spray-guide-dot][data-fragrance="Agar"]')).toHaveLength(2);
    expect(document.querySelector('[data-spray-guide-dot][data-fragrance="Apple Crumb"]')?.getAttribute('style')).toContain('#C77DFF');
    expect(document.querySelector('[data-spray-guide-dot][data-fragrance="Agar"]')?.getAttribute('style')).toContain('#7FAF8E');
    expect(document.querySelector('[data-spray-guide-instruction]')?.textContent).toBe('Keep Apple Crumb and Agar on skin.');
  });

  it('fails honestly when placement data is incomplete and does not invent markers', () => {
    renderGuide([
      guideItem({
        fragrance: 'Quiet Skin',
        colorToken: '#888888',
        sprayCount: 1,
        placementText: 'keep it easy',
      }),
    ]);

    expect(document.querySelectorAll('[data-spray-guide-dot]')).toHaveLength(0);
    expect(document.querySelector('[data-spray-guide-fallback]')?.textContent).toContain('Placement guidance is not available for this recommendation.');
  });

  it('exposes accessible fragrance-to-marker associations beyond color', () => {
    renderGuide([
      guideItem({
        fragrance: 'Tomcat',
        colorToken: '#5A3A2E',
        sprayCount: 2,
        placementText: '2 sprays chest',
      }),
    ]);

    expect(document.querySelector('[data-spray-guide]')?.getAttribute('aria-label')).toContain('Tomcat: 2 sprays on chest');
    expect(document.querySelector('[data-spray-guide-marker="Tomcat"]')).not.toBeNull();
  });
});
