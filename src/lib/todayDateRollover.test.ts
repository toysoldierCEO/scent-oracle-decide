import { describe, expect, it } from 'vitest';

import { resolveDateAfterLocalDayRollover } from './todayDateRollover';

describe('resolveDateAfterLocalDayRollover', () => {
  it('moves the selected date to the new local today when the user was viewing the prior today', () => {
    expect(resolveDateAfterLocalDayRollover({
      selectedDate: '2026-08-05',
      previousTodayKey: '2026-08-05',
      currentTodayKey: '2026-08-06',
    })).toBe('2026-08-06');
  });

  it('does not override a deliberately selected non-today date', () => {
    expect(resolveDateAfterLocalDayRollover({
      selectedDate: '2026-08-09',
      previousTodayKey: '2026-08-05',
      currentTodayKey: '2026-08-06',
    })).toBe('2026-08-09');
  });

  it('keeps same-day requests deterministic', () => {
    expect(resolveDateAfterLocalDayRollover({
      selectedDate: '2026-08-05',
      previousTodayKey: '2026-08-05',
      currentTodayKey: '2026-08-05',
    })).toBe('2026-08-05');
  });

  it('does not map unrelated stale dates to today', () => {
    expect(resolveDateAfterLocalDayRollover({
      selectedDate: '2026-08-03',
      previousTodayKey: '2026-08-05',
      currentTodayKey: '2026-08-06',
    })).toBe('2026-08-03');
  });
});
