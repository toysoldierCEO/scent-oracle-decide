import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const source = readFileSync('src/pages/Index.tsx', 'utf8');
const plannerSource = readFileSync('src/lib/weeklyPlanner.ts', 'utf8');

describe('Index weekly planner integration', () => {
  it('builds a dated weekly plan instead of rendering one shared Today oracle across the rail', () => {
    expect(source).toContain('buildForwardPlannerDateKeys(plannerTodayKey, WEEKLY_PLANNER_DAY_COUNT)');
    expect(source).toContain('buildWeeklyPlannerPlan({');
    expect(source).toContain('applyWeeklyPlanDayToOracle(');
    expect(source).toContain('weeklyPlannerOracleByDate[selectedDate]');
    expect(source).toContain('setOracle(selectedWeeklyPlannerOracle)');
  });

  it('requests canonical oracle and layer contracts with explicit target dates', () => {
    expect(source).toContain('wearDate: dateKey');
    expect(source).toContain("odaraSupabase.rpc('get_layer_for_card_mode_v1' as any");
    expect(source).toContain('p_wear_date: dateKey');
  });

  it('feeds weekly planning from a dated ranked queue instead of only the first-paint oracle payload', () => {
    expect(source).toContain("odaraSupabase.rpc('get_home_card_queue_v1' as any");
    expect(source).toContain('p_wear_date: dateKey');
    expect(source).toContain('p_limit: WEEKLY_PLANNER_CANDIDATE_LIMIT');
    expect(source).toContain('candidates: queueCandidates');
  });

  it('keys planner snapshots by dated payloads and carries planner-only exclusions', () => {
    expect(source).toContain('weeklyPlannerRequestKey');
    expect(plannerSource).toContain('weekly_planner_snapshot_key');
    expect(plannerSource).toContain('weekly_planner_excluded_main_ids');
  });

  it('uses only supported layer modes for weekly planning', () => {
    expect(source).toContain('PLANNER_LAYER_MODES[0]');
    expect(plannerSource).toContain("export const PLANNER_LAYER_MODES = ['balance', 'bold', 'smooth']");
  });
});
