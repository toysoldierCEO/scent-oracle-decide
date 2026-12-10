/* eslint-disable @typescript-eslint/no-explicit-any -- Execute production callbacks with controlled transport/state. */
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {describe,expect,it,vi} from 'vitest';

const source=readFileSync('src/pages/OdaraScreen.tsx','utf8');
const ast=ts.createSourceFile('screen.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
function bind(name:string,b:Record<string,any>){
  let callback='';
  const visit=(n:ts.Node)=>{
    if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name)&&n.name.text===name&&n.initializer&&ts.isCallExpression(n.initializer))callback=n.initializer.arguments[0].getText(ast);
    ts.forEachChild(n,visit);
  };visit(ast);
  if(!callback)throw Error('Missing production callback '+name);
  const js=ts.transpileModule('const callback='+callback,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  return new Function(...Object.keys(b),js+';return callback;')(...Object.values(b));
}
function deferred(){let resolve!:(v:any)=>void;const promise=new Promise<any>(r=>{resolve=r;});return{resolve,promise};}
const empty=()=>({manualHeroCard:null,manualLayerCard:null});
const result=(id='canonical')=>({fragrance_id:id,title:'Catalog identity',brand:'Catalog brand'});
function harness(){
  const detail=deferred(),layer=deferred(),alternates=deferred();
  const b:Record<string,any>={isGuestMode:false,signedInSearchPreviewDisabledReason:null,
    searchPreviewRequestIdRef:{current:0},stateKey:'owner-a|date|daily',activeSlotRef:{current:'owner-a|date|daily'},
    layerModeScopeRef:{current:{epoch:0}},signedInDayStateMapRef:{current:{}},currentDayStateKey:'date|daily',
    createDefaultSignedInDayState:empty,clearSearchPreviewFromSelectedDay:vi.fn(),
    fetchFragranceDetail:vi.fn(()=>detail.promise),fetchMoodForCard:vi.fn(()=>layer.promise),
    resolveAlternatesForCard:vi.fn(()=>alternates.promise),
    searchResultToDisplayCard:(r:any)=>({fragrance_id:r.fragrance_id,name:r.title,brand:r.brand}),
    resolveDisplayCardWithDetails:(card:any,d:any)=>({...card,...(d?{name:d.name}:{} )}),
    captureSignedInSearchPreviewSnapshot:vi.fn(),showSearchFeedback:vi.fn(),haptic:vi.fn(),
    setSearchAddPendingFragranceId:vi.fn(),applySignedInSearchPreviewDecision:vi.fn(),
    updateSignedInDayState:vi.fn(),resolveSearchPreviewDecision:(day:any)=>({visibleCard:day.manualHeroCard}),
    fragranceDetailSurfaceStateToDisplayCard:(d:any)=>({fragrance_id:d.fragrance_id,name:d.name}),
    setFragranceDetailSheet:vi.fn(),setMenuPage:vi.fn(),setGuestLayerExpanded:vi.fn(),setLayerExpanded:vi.fn(),
  };
  b.primeSignedInPreviewTopCard=bind('primeSignedInPreviewTopCard',b);
  const add=()=>bind('handleAddSearchResultToSelectedDay',b);
  const open=()=>bind('handleOpenLayerToolFromDetail',b);
  return{b,detail,layer,alternates,add,open};
}
async function flush(){for(let i=0;i<12;i++)await Promise.resolve();}

describe('production search preview critical path',()=>{
  it('starts ID-only priming before detail resolves but never renders provisional details',async()=>{
    const h=harness();const pending=h.add()(result());
    expect(h.b.fetchMoodForCard).toHaveBeenCalledExactlyOnceWith('canonical','balance');
    expect(h.b.resolveAlternatesForCard).toHaveBeenCalledExactlyOnceWith({fragrance_id:'canonical'});
    h.layer.resolve({layer_fragrance_id:'eligible-companion',ratio_hint:'2:1',placement_hint:'unchanged'});
    h.alternates.resolve([{fragrance_id:'eligible-alternate'}]);await flush();
    expect(h.b.applySignedInSearchPreviewDecision).not.toHaveBeenCalled();
    h.detail.resolve({id:'canonical',name:'Hydrated name'});await pending;
    expect(h.b.applySignedInSearchPreviewDecision).toHaveBeenCalledExactlyOnceWith(
      {visibleCard:{fragrance_id:'canonical',name:'Hydrated name',brand:'Catalog brand'}},
      {prefetchedAlternates:[{fragrance_id:'eligible-alternate'}]});
  });

  it.each(['account','date','context','temperature','account round trip'])('rejects stale %s completion',async()=>{
    const h=harness();const pending=h.add()(result());
    // Same key after an account/date round trip still has a different epoch.
    h.b.layerModeScopeRef.current.epoch++;
    h.detail.resolve({id:'canonical',name:'Hydrated'});h.layer.resolve(null);h.alternates.resolve([]);await pending;
    expect(h.b.updateSignedInDayState).not.toHaveBeenCalled();
    expect(h.b.applySignedInSearchPreviewDecision).not.toHaveBeenCalled();
  });

  it('does not let an older search action overwrite a newer preview in the same slot',async()=>{
    const h=harness(),newDetail=deferred();
    h.b.fetchFragranceDetail.mockImplementation((id:string)=>id==='new'?newDetail.promise:h.detail.promise);
    h.layer.resolve(null);h.alternates.resolve([]);
    const older=h.add()(result('old')),newer=h.add()(result('new'));
    newDetail.resolve({name:'New hydrated'});await newer;
    h.detail.resolve({name:'Old hydrated'});await older;
    expect(h.b.applySignedInSearchPreviewDecision).toHaveBeenCalledTimes(1);
    expect(h.b.applySignedInSearchPreviewDecision.mock.calls[0][0].visibleCard.fragrance_id).toBe('new');
  });

  it('preserves locked/guest validation and does not prime a new main when adding a manual layer',async()=>{
    for(const changes of [{isGuestMode:true},{signedInSearchPreviewDisabledReason:'Locked'}]){
      const h=harness();Object.assign(h.b,changes);await h.add()(result());
      expect(h.b.fetchFragranceDetail).not.toHaveBeenCalled();expect(h.b.fetchMoodForCard).not.toHaveBeenCalled();
    }
    const h=harness();h.b.signedInDayStateMapRef.current['date|daily']={manualHeroCard:{fragrance_id:'existing'},manualLayerCard:null};
    h.b.resolveSearchPreviewDecision=()=>({visibleCard:{fragrance_id:'existing'}});
    const pending=h.add()(result());expect(h.b.fetchMoodForCard).not.toHaveBeenCalled();
    h.detail.resolve({name:'Hydrated'});h.alternates.resolve([]);await pending;
    expect(h.b.fetchMoodForCard).not.toHaveBeenCalled();
  });

  it('also primes the detail-to-layer entry point without bypassing its hydration gate',async()=>{
    const h=harness();const pending=h.open()({fragrance_id:'canonical',name:'Existing detail'});
    expect(h.b.fetchMoodForCard).toHaveBeenCalledExactlyOnceWith('canonical','balance');
    h.layer.resolve(null);h.alternates.resolve([]);await flush();
    expect(h.b.applySignedInSearchPreviewDecision).not.toHaveBeenCalled();
    h.detail.resolve({name:'Hydrated detail'});await pending;
    expect(h.b.applySignedInSearchPreviewDecision).toHaveBeenCalledTimes(1);
  });
});
