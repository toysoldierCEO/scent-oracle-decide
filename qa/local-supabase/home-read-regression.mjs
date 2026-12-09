// Read-only application regression. Authentication uses existing isolated QA accounts.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {API,STATE,PROJECT,localSql,localStatus} from './runtime.mjs';

if(!process.argv.includes('--verify'))throw Error('Use --verify; this runner never submits observations.');
const status=localStatus();
assert.equal(API,'http://127.0.0.1:55421');
const accounts=JSON.parse(readFileSync(`${STATE}/accounts.private.json`,'utf8'));
assert.equal(accounts.length,2);assert(accounts.every(a=>a.ready));
const out=`${STATE}/evidence/home-read-${new Date().toISOString().replace(/[:.]/g,'-')}.json`;
const report={project:PROJECT,synthetic:true,observationWrites:false,startedAt:new Date().toISOString(),checks:[],requests:[]};
const tables=['wear_events','layer_wear_events','daily_layer_wear_memory_v1','layer_recommendation_feedback_v1'];
const query=s=>JSON.parse(localSql(`BEGIN READ ONLY; ${s} COMMIT;`).split('\n').find(x=>x.startsWith('[')||x.startsWith('{')));
const counts=()=>query(`SELECT jsonb_build_object(${tables.map(t=>`'${t}',(SELECT count(*) FROM public.${t})`).join(',')});`);
const before=counts();
const functions=query(`SELECT jsonb_agg(jsonb_build_object('schema',n.nspname,'name',p.proname,'arguments',pg_get_function_identity_arguments(p.oid),'definition',pg_get_functiondef(p.oid))) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN('public','private') AND p.proname IN('accept_oracle_selection_v1','accept_pick_with_layer_v2','submit_daily_layer_wear_memory_v1','submit_layer_recommendation_feedback_v1','search_odara_v3','get_fragrance_profile_v1','get_signed_in_card_contract_v7','get_layer_for_card_mode_v2');`);
const manifest=JSON.parse(readFileSync(new URL('./bootstrap/schema-manifest.json',import.meta.url),'utf8'));
for(const fn of functions){
  const expected=manifest.functions.find(f=>f.schema===fn.schema&&f.name===fn.name&&f.arguments===fn.arguments);
  assert(expected,'Missing bootstrap fingerprint '+fn.name);
  const sha=createHash('sha256').update(fn.definition).digest('hex');
  assert.equal(sha,expected.sha256,'Installed definition drift '+fn.name);
  report.checks.push({name:`Unchanged reviewed ${fn.schema}.${fn.name}`,sha256:sha,status:'PASS'});
}
async function request(path,token,params){
  const url=new URL(path,API+'/');assert.equal(url.origin,API);
  const start=performance.now();
  const r=await fetch(url,{method:'POST',redirect:'error',headers:{apikey:status.ANON_KEY,'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify(params)});
  const body=await r.json();
  if(path.startsWith('rest/'))report.requests.push({rpc:path.split('/').at(-1),status:r.status,code:body?.code??null,elapsedMs:performance.now()-start});
  assert(r.ok,`${path}: HTTP ${r.status}, code ${body?.code??'none'}`);return body;
}
function layerIdentity(layer){return layer?{
  id:layer.layer_fragrance_id??layer.fragrance_id,ratio:layer.ratio_hint??null,
  application:layer.application_style??null,placement:layer.placement_hint??null,sprays:layer.spray_guidance??null,
}:null;}
try{
  for(const account of accounts){
    const auth=await request('auth/v1/token?grant_type=password',null,{email:account.email,password:account.password});
    assert.equal(auth.user.id,account.id);const token=auth.access_token;
    const search=await request('rest/v1/rpc/search_odara_v3',token,{p_user:account.id,p_query:'Cairo',p_in_collection_only:true,p_limit_per_section:10});
    assert(Array.isArray(search));report.checks.push({name:`${account.label}: current search`,status:'PASS',errorCode:null});
    for(const context of ['daily','work'])for(let day=4;day<=10;day++){
      const date=`2027-01-${String(day).padStart(2,'0')}`;
      const h=await request('rest/v1/rpc/get_signed_in_card_contract_v7',token,{p_user_id:account.id,p_temperature:41,p_context:context,p_brand:null,p_wear_date:date});
      const queue=await request('rest/v1/rpc/get_weekly_planner_candidates_v1',token,{p_user:account.id,p_temperature:41,p_context:context,p_brand:null,p_wear_date:date});
      assert(Array.isArray(queue));assert(h.hero?.fragrance_id,'Missing canonical home identity');
      const layers=await request('rest/v1/rpc/get_layer_for_card_mode_v2',token,{p_user:account.id,p_fragrance_id:h.hero.fragrance_id,p_mode:'balance',p_temperature:41,p_context:context,p_brand:null,p_wear_date:date});
      assert.deepEqual(layerIdentity(h.layer),layerIdentity(layers[0]??null),'Home identity/ratio/placement must match dated authority');
      report.checks.push({name:`${account.label}: ${context} ${date} home/layer parity`,status:'PASS',hero:h.hero.fragrance_id,layer:layerIdentity(h.layer),queueCount:queue.length});
      if(day===4){
        const p=await request('rest/v1/rpc/get_fragrance_profile_v1',token,{p_user:account.id,p_fragrance_id:h.hero.fragrance_id});
        assert(p.found);assert.equal(p.fragrance_id,h.hero.fragrance_id);
        report.checks.push({name:`${account.label}: ${context} current profile`,status:'PASS',errorCode:null});
      }
    }
  }
  report.before=before;report.after=counts();assert.deepEqual(report.after,before,'Observation counts changed');
  report.status='PASS';
}catch(error){report.status='FAIL';report.error=String(error.message).replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g,'[redacted]');process.exitCode=1;}
report.finishedAt=new Date().toISOString();mkdirSync(`${STATE}/evidence`,{recursive:true});writeFileSync(out,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({status:report.status,checks:report.checks.length,requests:report.requests.length,error:report.error??null,evidence:out}));
