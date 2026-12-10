import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const source = readFileSync('src/pages/Index.tsx', 'utf8');
const weeklyPlannerSource = readFileSync('src/lib/weeklyPlanner.ts', 'utf8');

describe('Index Today pick day rollover', () => {
  it('keeps the hero oracle slot date-sensitive after a local-day rollover', () => {
    expect(source).toContain('resolveDateAfterLocalDayRollover({');
    expect(source).toContain('previousTodayKey: lastObservedTodayKeyRef.current');
    expect(source).toContain('currentTodayKey');
    expect(source).toContain('setSelectedDate(nextSelectedDate)');
    expect(source).toContain('wearDate: selectedDate');
  });

  it('keeps the current-day Today hero on the canonical oracle instead of the weekly planner snapshot', () => {
    expect(source).toContain('const isSelectedDateToday = selectedDate === plannerTodayKey');
    expect(source).toContain('&& !isSelectedDateToday');
    expect(source).toContain('oracle={selectedDateInWeeklyPlanner ? selectedWeeklyPlannerOracle : oracle}');
    expect(source).not.toContain('setOracle(selectedWeeklyPlannerOracle)');
  });

  it('does not implement the Today hero fix by changing weekly planner rotation logic', () => {
    expect(weeklyPlannerSource).toContain('export function buildWeeklyPlannerPlan');
    expect(weeklyPlannerSource).not.toContain('resolveDateAfterLocalDayRollover');
  });
});
