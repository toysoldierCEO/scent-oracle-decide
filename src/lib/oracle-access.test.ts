import { describe, expect, it, vi } from 'vitest';
import { resolveAccessMode } from './access-mode';
import { fetchHomeOracle } from './oracle-access';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('./odara-client', () => ({ odaraSupabase: { rpc } }));
const input = { access: resolveAccessMode({ id: 'owner-a' }, false),
  temperature: 41, context: 'daily', wearDate: '2026-12-09' };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe('canonical home transport coordination', () => {
  it('shares identical pending reads, preserves the payload, then allows a fresh read', async () => {
    const held = deferred<{data: unknown; error: null}>();
    rpc.mockReset().mockReturnValueOnce(held.promise).mockResolvedValue({data: null, error: null});
    const a = fetchHomeOracle(input);
    const b = fetchHomeOracle({...input, brand: null, diagnostic: {requestGeneration: 2}});
    expect(a).toBe(b);
    expect(rpc).toHaveBeenCalledTimes(1);
    const payload = {hero: {fragrance_id: 'canonical', name: 'Canonical'},
      layer_selection_authority: 'dated_v2', layer: {layer_fragrance_id:'companion', ratio_hint:'2:1', placement_hint:'unchanged'}};
    held.resolve({data: payload, error: null});
    const result = await a;
    expect(result.data.__v6).toBe(payload);
    expect(result.data.layer).toEqual({...payload.layer,selection_authority:'dated_v2'});
    await fetchHomeOracle(input);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('does not join another account, date, context, temperature, brand or guest request', async () => {
    const held = deferred<{data: null; error: null}>();
    rpc.mockReset().mockReturnValue(held.promise);
    const variants = [input,
      {...input,access:resolveAccessMode({id:'owner-b'},false)},
      {...input,wearDate:'2026-12-10'}, {...input,context:'work'},
      {...input,temperature:42}, {...input,brand:'Other house'},
      {...input,access:resolveAccessMode(null,true)}];
    const requests = variants.map(fetchHomeOracle);
    expect(rpc).toHaveBeenCalledTimes(variants.length);
    held.resolve({data:null,error:null});
    await Promise.all(requests);
  });

  it('releases a failed shared request so retry actually reaches the backend', async () => {
    const held = deferred<{data:null;error:{code:string}}>();
    rpc.mockReset().mockReturnValueOnce(held.promise).mockResolvedValue({data:null,error:null});
    const a = fetchHomeOracle(input), b = fetchHomeOracle(input);
    const results = Promise.allSettled([a,b]);
    held.resolve({data:null,error:{code:'57014'}});
    expect((await results).every(r=>r.status==='rejected')).toBe(true);
    await expect(fetchHomeOracle(input)).resolves.toMatchObject({rpcUsed:'get_signed_in_card_contract_v7'});
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('starts a fresh post-mutation read and prevents the older read from erasing its pending owner', async () => {
    const older = deferred<{data: unknown; error: null}>();
    const newer = deferred<{data: unknown; error: null}>();
    rpc.mockReset().mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const oldRead = fetchHomeOracle(input);
    const freshRead = fetchHomeOracle({...input, refresh: true});
    expect(freshRead).not.toBe(oldRead);
    expect(fetchHomeOracle(input)).toBe(freshRead);
    older.resolve({data:{hero:{fragrance_id:'before-mutation'}},error:null});
    await oldRead;
    expect(fetchHomeOracle(input)).toBe(freshRead);
    newer.resolve({data:{hero:{fragrance_id:'after-mutation'}},error:null});
    expect((await freshRead).data.today_pick.fragrance_id).toBe('after-mutation');
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls.every(([,args])=>!('refresh' in args))).toBe(true);
  });
});
