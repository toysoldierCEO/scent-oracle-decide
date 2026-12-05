import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync('src/pages/Index.tsx', 'utf8');
const effect = source.slice(source.indexOf('// --- Oracle effect: keyed state machine ---'),
  source.indexOf('// Accept / Skip RPCs'));
const cleanup = effect.match(/return \(\) => \{([\s\S]*?)\n {4}\};\n {2}\}, \[/)?.[1];
if (!cleanup) throw new Error('Could not find the production oracle cleanup callback.');
const runCleanup = new Function('oracleInFlightKeyRef', 'oracleKey', 'launchTimerId', 'window',
  `let cancelled = false; const requestStarted = true; ${cleanup}; return cancelled;`);

describe('actual oracle request ownership cleanup', () => {
  it('releases a cancelled in-flight slot so a new effect can finish loading', () => {
    const key = { current: 'account|daily|date|temperature' };
    expect(runCleanup(key, key.current, null, { clearTimeout: vi.fn() })).toBe(true);
    expect(key.current).toBeNull();
  });

  it('does not erase a newer slot owner when an older request is cancelled', () => {
    const key = { current: 'new-account|daily|date|temperature' };
    runCleanup(key, 'old-account|daily|date|temperature', null, { clearTimeout: vi.fn() });
    expect(key.current).toBe('new-account|daily|date|temperature');
  });

  it('cancels the actual delayed launch as well as its ownership', () => {
    const clearTimeout = vi.fn();
    const key = { current: 'same-slot' };
    runCleanup(key, 'same-slot', 123, { clearTimeout });
    expect(clearTimeout).toHaveBeenCalledWith(123);
    expect(key.current).toBeNull();
  });
});
