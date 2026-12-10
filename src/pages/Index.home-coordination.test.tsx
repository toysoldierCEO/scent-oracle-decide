import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Index from './Index';

const h = vi.hoisted(() => ({session:{user:{id:'owner-a'}}, listener: null as null | ((event:string,session:unknown)=>void),
  rpc:vi.fn(), temperature:()=>50, weatherByDate:{}}));
vi.mock('@/lib/odara-client',()=>({ODARA_AUTH_STORAGE_KEY:'test-auth',odaraSupabase:{rpc:h.rpc,auth:{
  getSession:async()=>({data:{session:h.session}}), getUser:async()=>({data:{user:h.session.user}}),
  onAuthStateChange:(fn:typeof h.listener)=>{h.listener=fn;return{data:{subscription:{unsubscribe:vi.fn()}}};},
}}}));
vi.mock('@/hooks/useWeather',()=>({useWeather:()=>({weatherByDate:h.weatherByDate,getTemperature:h.temperature,currentTemperature:50,weatherLoading:false})}));
vi.mock('@/components/AuthDiagnosticPanel',()=>({AuthDiagnosticPanel:()=>null}));
vi.mock('@/components/LoginRecoveryPanel',()=>({LoginRecoveryPanel:()=>null}));
vi.mock('./OdaraScreen',()=>({default:(p:any)=><div>
  <output data-testid="state">{JSON.stringify({user:p.userId,date:p.selectedDate,context:p.selectedContext,
    hero:p.oracle?.today_pick?.fragrance_id,loading:p.oracleLoading,error:p.oracleError})}</output>
  <button onClick={()=>{const d=new Date(p.selectedDate+'T12:00:00');d.setDate(d.getDate()+1);p.onDateChange(d.toISOString().slice(0,10));}}>Tomorrow</button>
  <button onClick={()=>p.onContextChange('work')}>Work</button>
  <button onClick={()=>p.weeklyPlannerReadState?.retry()}>Retry planner</button>
  </div>}));

function deferred() {
  let resolve!: (value:any)=>void;
  const promise=new Promise<any>(r=>{resolve=r;});
  return {promise,resolve};
}
function home(a:any) {
  const id=`${a.p_user_id}-${a.p_context}-${a.p_wear_date}`;
  return {data:{hero:{fragrance_id:id,name:id},wear_date:a.p_wear_date,requested_context:a.p_context,
    layer_selection_authority:'dated_v2',layer:{fragrance_id:'companion',name:'Companion',ratio_hint:'2:1',placement_hint:'unchanged'}},error:null};
}
function respond(name:string,a:any) {
  if(name==='get_signed_in_card_contract_v7')return Promise.resolve(home(a));
  if(name==='get_weekly_planner_candidates_v1')return Promise.resolve({data:[{
    fragrance_id:`${a.p_user}-${a.p_context}-${a.p_wear_date}`,name:'Canonical',queue_rank:1}],error:null});
  if(name==='get_layer_for_card_mode_v2')return Promise.resolve({data:[{layer_fragrance_id:'companion',layer_name:'Companion',ratio_hint:'2:1',placement_hint:'unchanged'}],error:null});
  return Promise.resolve({data:null,error:null});
}
const state=()=>JSON.parse(screen.getByTestId('state').textContent!);
const requests=(name:string)=>h.rpc.mock.calls.filter(([n])=>n===name);
beforeEach(()=>{localStorage.clear();sessionStorage.clear();h.session={user:{id:'owner-a'}};h.rpc.mockReset().mockImplementation(respond);});
afterEach(cleanup);

describe('real Index home/planner effects',()=>{
  it('paints Today before planning, reuses its exact result and bounds planner home concurrency',async()=>{
    const held=deferred();let active=0,maxActive=0;
    h.rpc.mockImplementation((name,a)=>{
      if(name==='get_signed_in_card_contract_v7'){
        active++;maxActive=Math.max(maxActive,active);
        return (requests(name).length===1?held.promise:Promise.resolve(home(a))).finally(()=>{active--;});
      }
      return respond(name,a);
    });
    render(<Index/>);
    await waitFor(()=>expect(requests('get_signed_in_card_contract_v7')).toHaveLength(1));
    expect(requests('get_weekly_planner_candidates_v1')).toHaveLength(0);
    const first=requests('get_signed_in_card_contract_v7')[0][1];
    await act(async()=>held.resolve(home(first)));
    await waitFor(()=>expect(requests('get_weekly_planner_candidates_v1')).toHaveLength(7));
    expect(requests('get_signed_in_card_contract_v7')).toHaveLength(7);
    expect(requests('get_signed_in_card_contract_v7').filter(([,a])=>a.p_wear_date===first.p_wear_date)).toHaveLength(1);
    expect(maxActive).toBe(1);
    expect(state().hero).toBe(first.p_user_id+'-daily-'+first.p_wear_date);
  });

  it('does not publish a previous account or dispatch its remaining planner days',async()=>{
    const held=deferred();
    h.rpc.mockImplementation((n,a)=>n==='get_signed_in_card_contract_v7'&&a.p_user_id==='owner-a'?held.promise:respond(n,a));
    render(<Index/>);
    await waitFor(()=>expect(requests('get_signed_in_card_contract_v7')).toHaveLength(1));
    const old=requests('get_signed_in_card_contract_v7')[0][1];
    await act(async()=>{h.session={user:{id:'owner-b'}};h.listener!('SIGNED_IN',h.session);});
    await waitFor(()=>expect(state().hero).toContain('owner-b'));
    await waitFor(()=>expect(requests('get_weekly_planner_candidates_v1')).toHaveLength(7));
    await act(async()=>held.resolve(home(old)));
    expect(state().hero).toContain('owner-b');
    expect(requests('get_weekly_planner_candidates_v1').every(([,a])=>a.p_user==='owner-b')).toBe(true);
  });

  it('hides a completed previous-account payload while the new account is loading',async()=>{
    render(<Index/>);
    await waitFor(()=>expect(requests('get_weekly_planner_candidates_v1')).toHaveLength(7));
    expect(state().hero).toContain('owner-a');
    const held=deferred();let newArgs:any;
    h.rpc.mockImplementation((n,a)=>{
      if(n==='get_signed_in_card_contract_v7'&&a.p_user_id==='owner-b'&&!newArgs){newArgs=a;return held.promise;}
      return respond(n,a);
    });
    await act(async()=>{h.session={user:{id:'owner-b'}};h.listener!('SIGNED_IN',h.session);});
    const hidden=state().hero===undefined;
    await waitFor(()=>expect(newArgs).toBeTruthy());
    await act(async()=>held.resolve(home(newArgs)));
    await waitFor(()=>expect(state().hero).toContain('owner-b'));
    expect(hidden).toBe(true);
  });

  it('shares an in-flight Today read when navigating early and cannot overwrite the selected date',async()=>{
    const held=deferred();let first:any;
    h.rpc.mockImplementation((n,a)=>{
      if(n==='get_signed_in_card_contract_v7'&&!first){first=a;return held.promise;}
      return respond(n,a);
    });
    render(<Index/>);
    await waitFor(()=>expect(first).toBeTruthy());
    fireEvent.click(screen.getByText('Tomorrow'));
    await waitFor(()=>expect(requests('get_weekly_planner_candidates_v1')).toHaveLength(1));
    await act(async()=>held.resolve(home(first)));
    await waitFor(()=>expect(state().hero).toContain(state().date));
    expect(state().date).not.toBe(first.p_wear_date);
    expect(requests('get_signed_in_card_contract_v7').filter(([,a])=>a.p_wear_date===first.p_wear_date)).toHaveLength(1);
  });

  it('rejects an old context response after the active context changes',async()=>{
    const held=deferred();let first:any;
    h.rpc.mockImplementation((n,a)=>{
      if(n==='get_signed_in_card_contract_v7'&&a.p_context==='daily'){first=a;return held.promise;}
      return respond(n,a);
    });
    render(<Index/>);
    await waitFor(()=>expect(first).toBeTruthy());
    fireEvent.click(screen.getByText('Work'));
    await waitFor(()=>expect(state().hero).toContain('-work-'));
    await act(async()=>held.resolve(home(first)));
    expect(state().context).toBe('work');expect(state().hero).toContain('-work-');
  });

  it('surfaces a planner transport error and retries the real read',async()=>{
    let failed=false;
    h.rpc.mockImplementation((n,a)=>{
      if(n==='get_weekly_planner_candidates_v1'&&requests(n).length===2&&!failed){failed=true;return Promise.resolve({data:null,error:new Error('controlled failure')});}
      return respond(n,a);
    });
    render(<Index/>);
    await waitFor(()=>expect(failed).toBe(true));
    fireEvent.click(screen.getByText('Tomorrow'));
    await waitFor(()=>expect(state().error).toBe('Could not load the weekly planner.'));
    fireEvent.click(screen.getByText('Retry planner'));
    await waitFor(()=>expect(state().hero).toContain(state().date));
    expect(state().error).toBeNull();
    expect(requests('get_weekly_planner_candidates_v1').length).toBeGreaterThan(2);
  });
});
