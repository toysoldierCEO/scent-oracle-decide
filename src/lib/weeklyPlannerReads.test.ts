import { describe, expect, it, vi } from 'vitest';
import { resolveAccessMode } from './access-mode';
import { buildPlannerSnapshotKey, buildWeeklyPlannerPlan, WEEKLY_PLANNER_VERSION } from './weeklyPlanner';
import { fetchWeeklyPlannerDayInputs, readWeeklyPlannerDays, readWeeklyPlannerLayer, type WeeklyPlannerReadServices } from './weeklyPlannerReads';

const access = resolveAccessMode({ id: 'fixture-user' }, false);
const input = { access, context: 'daily', temperature: 60, wearDate: '2026-11-27' };

describe('planner layer transport contract', () => {
  const candidate = { anchorFragranceId:'anchor', companionFragranceId:'companion', mode:'balance' as const };
  const normalize = (row: unknown) => row === 'row' ? candidate : null;

  it('distinguishes an authoritative empty response from a valid candidate or malformed payload', async () => {
    await expect(readWeeklyPlannerLayer(async () => ({data:[],error:null}), normalize))
      .resolves.toEqual({status:'no-match'});
    await expect(readWeeklyPlannerLayer(async () => ({data:['row'],error:null}), normalize))
      .resolves.toEqual({status:'available',candidate});
    for (const data of [null, {}, [null], ['bad']]) {
      await expect(readWeeklyPlannerLayer(async () => ({data,error:null}), normalize))
        .resolves.toEqual({status:'error'});
    }
  });

  it('returns an error on rejected transport or returned RPC errors and can recover', async () => {
    const read = vi.fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({data:[],error:{code:'57014'}})
      .mockResolvedValueOnce({data:['row'],error:null});
    await expect(readWeeklyPlannerLayer(read, normalize)).resolves.toEqual({status:'error'});
    await expect(readWeeklyPlannerLayer(read, normalize)).resolves.toEqual({status:'error'});
    await expect(readWeeklyPlannerLayer(read, normalize)).resolves.toEqual({status:'available',candidate});
  });
});

describe('weekly main-scent request boundary', () => {
  it('bounds dated work to one day and stops dispatching superseded dates', async () => {
    let current = true;
    let release!: (value: string) => void;
    const held = new Promise<string>(r => { release = r; });
    const read = vi.fn(() => held);
    const pending = readWeeklyPlannerDays(['one','two','three'], read, () => current);
    expect(read).toHaveBeenCalledExactlyOnceWith('one');
    current = false;
    release('one');
    await expect(pending).resolves.toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
    await expect(readWeeklyPlannerDays(['one','two'], async date => date, () => true))
      .resolves.toEqual(['one','two']);
  });

  it('joins pending queue reads and retries failures without caching them', async () => {
    let release!: (value: {data:unknown;error:unknown}) => void;
    const queue = new Promise<{data:unknown;error:unknown}>(r => {release=r;});
    const services = {fetchOracle:vi.fn(async()=>({data:null})),
      fetchQueue:vi.fn().mockReturnValueOnce(queue).mockResolvedValue({data:[],error:null})};
    const pending = Promise.allSettled([fetchWeeklyPlannerDayInputs(input,services),fetchWeeklyPlannerDayInputs(input,services)]);
    await Promise.resolve();
    expect(services.fetchQueue).toHaveBeenCalledTimes(1);
    release({data:null,error:new Error('transient')});
    expect((await pending).every(r=>r.status==='rejected')).toBe(true);
    await fetchWeeklyPlannerDayInputs(input,services);
    expect(services.fetchQueue).toHaveBeenCalledTimes(2);
  });
  it('does not reuse the old brand-restricted planner identity', () => {
    const scope = { userId: 'fixture-user', dateKey: input.wearDate, contextKey: input.context };
    const key = buildPlannerSnapshotKey(scope);
    expect(WEEKLY_PLANNER_VERSION).toBe('weekly-planner-v4-authoritative-candidates');
    expect(key).not.toBe(buildPlannerSnapshotKey({ ...scope, plannerVersion: 'weekly-planner-v3-all-owned-brands' }));
    expect(key).not.toBe(buildPlannerSnapshotKey({ ...scope, plannerVersion: 'weekly-planner-v2-full-candidate-pool' }));
    expect(key).toBe(buildPlannerSnapshotKey(scope));
    expect(key).not.toBe(buildPlannerSnapshotKey({ ...scope, dateKey: '2026-11-28' }));
  });

  it('rejects guest access before making either request', async () => {
    const services = { fetchOracle: vi.fn(), fetchQueue: vi.fn() };
    await expect(fetchWeeklyPlannerDayInputs({ ...input, access: resolveAccessMode(null, true) }, services))
      .rejects.toThrow('Weekly planning requires a signed-in collection');
    expect(services.fetchOracle).not.toHaveBeenCalled();
    expect(services.fetchQueue).not.toHaveBeenCalled();
  });

  it('keeps Oracle and queue failures visible instead of substituting candidates', async () => {
    const failure = new Error('Fixture request failed');
    await expect(fetchWeeklyPlannerDayInputs(input, {
      fetchOracle: async () => { throw failure; },
      fetchQueue: async () => ({ data: [], error: null }),
    })).rejects.toBe(failure);
    await expect(fetchWeeklyPlannerDayInputs(input, {
      fetchOracle: async () => ({ data: null }),
      fetchQueue: async () => ({ data: [], error: failure }),
    })).rejects.toBe(failure);
  });

  it('forwards each date, temperature, context, and user unchanged to both reads', async () => {
    const services = {
      fetchOracle: vi.fn(async () => ({ data: null })),
      fetchQueue: vi.fn(async () => ({ data: [], error: null })),
    };
    for (let index = 0; index < 7; index++) {
      const wearDate = `2026-12-0${index + 1}`;
      const context = index % 2 ? 'work' : 'daily';
      await fetchWeeklyPlannerDayInputs({ ...input, wearDate, context, temperature: 50 + index }, services);
      expect(services.fetchOracle).toHaveBeenNthCalledWith(index + 1, {
        access, context, temperature: 50 + index, wearDate, brand: null,
      });
      expect(services.fetchQueue).toHaveBeenNthCalledWith(index + 1, {
        p_user: access.signedInUserId, p_context: context, p_temperature: 50 + index,
        p_wear_date: wearDate, p_brand: null,
      });
    }
  });

  it('does not impose a brand on either dated main-scent read', async () => {
    const services = {
      fetchOracle: vi.fn(async () => ({ data: null })),
      fetchQueue: vi.fn(async () => ({ data: [], error: null })),
    };
    await fetchWeeklyPlannerDayInputs(input, services);
    expect(services.fetchOracle).toHaveBeenCalledExactlyOnceWith({
      access, context: 'daily', temperature: 60, wearDate: '2026-11-27', brand: null,
    });
    expect(services.fetchQueue).toHaveBeenCalledExactlyOnceWith({
      p_user: 'fixture-user', p_context: 'daily', p_temperature: 60,
      p_wear_date: '2026-11-27', p_brand: null,
    });
  });

  it('passes all seven backend-supplied cross-brand identities into dated planning', async () => {
    // Contract fixture, NOT a substitute for real SQL collection/eligibility proof.
    const eligibleRows = Array.from({ length: 7 }, (_, index) => ({
      fragrance_id: `scent-${index}`, name: `Scent ${index}`, queue_rank: index + 1,
      brand: index < 2 ? 'Alexandria Fragrances' : 'Other Owned House',
    }));
    const services: WeeklyPlannerReadServices = {
      fetchOracle: async (args) => ({ data: {
        today_pick: eligibleRows.find((row) => !args.brand || row.brand === args.brand), alternates: [],
      } }),
      fetchQueue: async (args) => ({
        data: eligibleRows.filter((row) => !args.p_brand || row.brand === args.p_brand), error: null,
      }),
    };
    const days = await Promise.all(Array.from({ length: 7 }, async (_, index) => {
      const dateKey = `2026-12-0${index + 1}`;
      const result = await fetchWeeklyPlannerDayInputs({ ...input, wearDate: dateKey, temperature: 60 + index }, services);
      return { dateKey, contextKey: input.context, temperatureF: 60 + index,
        weatherSource: 'forecast' as const, oracle: result.data, queueInput: result.queueCandidates,
        candidateUniverse: result.candidateUniverse };
    }));
    const plan = buildWeeklyPlannerPlan({ userId: access.signedInUserId, days });
    for (const day of plan.days) {
      expect(day.candidateIds).toEqual(eligibleRows.map((row) => row.fragrance_id));
    }
    expect(new Set(plan.days.map((day) => day.main?.fragranceId)).size).toBe(7);
  });

  it('carries the authoritative boundary from the read into planning and rejects legacy extras', async () => {
    for (const rows of [[], [{ fragrance_id: 'eligible', name: 'Eligible', queue_rank: 1 }]]) {
      const result = await fetchWeeklyPlannerDayInputs(input, {
        fetchOracle: async () => ({ data: { today_pick: { fragrance_id: 'retired', name: 'Retired' },
          __v6: { queue: [{ fragrance_id: 'disliked', name: 'Disliked' }] } } }),
        fetchQueue: async () => ({ data: rows, error: null }),
      });
      expect(result.candidateUniverse).toBe('authoritative_queue');
      const plan = buildWeeklyPlannerPlan({ days: [{ dateKey: input.wearDate, contextKey: input.context,
        temperatureF: input.temperature, weatherSource: 'fallback', oracle: result.data,
        queueInput: result.queueCandidates, candidateUniverse: result.candidateUniverse }] });
      expect(plan.days[0].candidateIds).toEqual(rows.map((row) => row.fragrance_id));
      expect(plan.days[0].main?.fragranceId ?? null).toBe(rows.length ? 'eligible' : null);
    }
  });
});
