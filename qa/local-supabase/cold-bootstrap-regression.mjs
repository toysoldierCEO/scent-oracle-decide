import { readFileSync,writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { assertIsolatedContainers,docker,DB,STATE } from './runtime.mjs';
assertIsolatedContainers();
const out=`${STATE}/evidence/cold-bootstrap-phase1b-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
const db=`vesper_bootstrap_probe_${process.pid}_${Date.now()}`;
if(!/^[a-z][a-z0-9_]+$/.test(db))throw new Error('Invalid temporary database name');
const psql=(target,sql,{transaction=false,timeout=120000}={})=>docker(['exec','-i',DB,'sh','-c',`export PGPASSWORD="$POSTGRES_PASSWORD"; exec psql -X -q -A -t -v ON_ERROR_STOP=1 -U supabase_admin -d ${target} ${transaction?'--single-transaction ':''}-f -`],{input:sql,timeout,maxBuffer:16*1024*1024});
const sha=s=>createHash('sha256').update(s).digest('hex');
const base=fileURLToPath(new URL('./',import.meta.url));
const manifest=JSON.parse(readFileSync(`${base}/bootstrap/manifest.json`,'utf8'));
const expected=JSON.parse(readFileSync(`${base}/bootstrap/schema-manifest.json`,'utf8'));
const archive=readFileSync(`${base}/bootstrap/bootstrap.sql.gz`);
if(sha(archive)!==manifest.compressedSha256)throw new Error('Archive mismatch');
const snapshot=gunzipSync(archive).toString('utf8');
if(sha(snapshot)!==manifest.uncompressedSha256)throw new Error('SQL mismatch');
const synthetic=readFileSync(`${base}/synthetic-environment.sql`,'utf8');
const activeMetadataSql="SELECT json_build_object('database',current_database(),'databaseOid',(SELECT oid FROM pg_database WHERE datname=current_database()),'databaseOwner',(SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()),'authUsers',(SELECT count(*) FROM auth.users),'registeredQaAccounts',(SELECT count(*) FROM qa.accounts))::text;";
const report={startedAt:new Date().toISOString(),temporaryDatabase:db,activeDatabase:'postgres',productionConnections:false,productionWrites:0,authRecordsCopied:false,temporaryAccountsCreated:0,snapshotSha256:manifest.uncompressedSha256,pass:false,temporaryDatabaseRemoved:false};
report.activeBefore=JSON.parse(psql('postgres',activeMetadataSql));
let created=false;
try{
 let coreSchema=docker(['exec',DB,'sh','-c','export PGPASSWORD="$POSTGRES_PASSWORD"; exec pg_dump -U supabase_admin -d postgres --schema-only --schema=auth'],{timeout:120000,maxBuffer:16*1024*1024});
 if(/^(?:COPY|INSERT INTO)\s+(?:"?auth"?\.)/mi.test(coreSchema))throw new Error('Runtime schema dump unexpectedly contains auth data');
 // Active Auth carries the production application's user-created trigger.
 // Its unchanged definition is already applied by the snapshot after functions.
 const deferredTriggers=[];
 coreSchema=coreSchema.replace(/^CREATE (?:CONSTRAINT )?TRIGGER[\s\S]*?;\n/gm, statement=>{
   if(/EXECUTE (?:FUNCTION|PROCEDURE) (?:public|private|qa)\./.test(statement)){
     deferredTriggers.push(statement.match(/^CREATE (?:CONSTRAINT )?TRIGGER ([^ ]+)/)[1]);return '';
   }
   return statement;
 });
 coreSchema='CREATE SCHEMA extensions;\n'+coreSchema;
 report.runtimeAppTriggersDeferredToSnapshot=deferredTriggers;
 report.localRuntimeSchemaOnlyBytes=Buffer.byteLength(coreSchema);
 if(!/^[a-z_][a-z0-9_]*$/.test(report.activeBefore.databaseOwner))throw new Error('Unexpected database owner');
 psql('postgres',`CREATE DATABASE "${db}" OWNER "${report.activeBefore.databaseOwner}" TEMPLATE template0;`);created=true;
 psql(db,coreSchema,{transaction:true});
 report.coreRuntimeSchemasCreated=true;
 const started=Date.now();
 psql(db,`SET vesper.isolated_qa='true';\n${snapshot}\n${synthetic}`,{transaction:true});
 report.bootstrapMilliseconds=Date.now()-started;
 const validationSql=`SELECT json_build_object('functions',(SELECT json_agg(json_build_object('schema',n.nspname,'name',p.proname,'arguments',pg_get_function_identity_arguments(p.oid),'owner',pg_get_userbyid(p.proowner),'definition',pg_get_functiondef(p.oid))) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','private') AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')),'publicTables',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'),'views',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','private') AND c.relkind='v'),'catalogRows',(SELECT count(*) FROM public.fragrances),'authUsers',(SELECT count(*) FROM auth.users),'registeredQaAccounts',(SELECT count(*) FROM qa.accounts),'syntheticMarker',(SELECT synthetic FROM qa.environment WHERE project='vesper-isolated-qa'),'observations',json_build_object('wear_events',(SELECT count(*) FROM public.wear_events),'layer_wear_events',(SELECT count(*) FROM public.layer_wear_events),'daily_layer_wear_memory_v1',(SELECT count(*) FROM public.daily_layer_wear_memory_v1),'layer_recommendation_feedback_v1',(SELECT count(*) FROM public.layer_recommendation_feedback_v1)))::text;`;
 const actual=JSON.parse(psql(db,validationSql));
 const key=f=>`${f.schema}.${f.name}(${f.arguments})`;
 const actualMap=new Map(actual.functions.map(f=>[key(f),f]));
 const mismatch=expected.functions.filter(f=>{const a=actualMap.get(key(f));return !a||a.owner!=='postgres'||sha(a.definition)!==f.sha256;}).map(key);
 report.validation={publicTables:actual.publicTables,views:actual.views,catalogRows:actual.catalogRows,matchedExpectedFunctionDefinitions:expected.functions.length-mismatch.length,unchangedOriginalFunctionDefinitions:expected.unchangedOriginalFunctionCount??expected.functionCount,authorizedGuardRepairs:expected.authorizedGuardRepairs?.length??0,missingOrChangedFunctions:mismatch, firstMismatchDetails:actual.functions.filter(f=>mismatch.includes(key(f))).slice(0,2),authUsers:actual.authUsers,registeredQaAccounts:actual.registeredQaAccounts,syntheticMarker:actual.syntheticMarker,observations:actual.observations};
 const privateViews = [...expected.phaseOnePrivateViews, ...expected.phaseOneBPrivateViews];
 if (privateViews.length !== 16
   || privateViews.some(v => !/^[a-z][a-z0-9_]+$/.test(v.name))) {
   throw new Error('Missing Phase 1 private view manifest');
 }
 const accessSql = `SET search_path = pg_catalog, public, extensions;
 SELECT jsonb_build_object(
   'views', (SELECT jsonb_agg(jsonb_build_object(
     'name', c.relname, 'hash', md5(pg_get_viewdef(c.oid, true)), 'acl', c.relacl::text,
     'options', c.reloptions, 'owner', pg_get_userbyid(c.relowner),
     'anon', has_any_column_privilege('anon', c.oid, 'SELECT'),
     'authenticated', has_any_column_privilege('authenticated', c.oid, 'SELECT'),
     'service', has_table_privilege('service_role', c.oid, 'SELECT')
   )) FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
     AND c.relname IN (${privateViews.map(v => "'" + v.name + "'").join(',')})),
   'constraints', (SELECT jsonb_object_agg(conname, pg_get_constraintdef(oid)) FROM pg_constraint
     WHERE convalidated AND conrelid IN ('public.user_wear_trials'::regclass, 'public.user_scent_decision_events'::regclass)
       AND conname IN ('user_scent_decision_events_user_idempotency_key', 'user_wear_trials_user_idempotency_key',
                       'user_wear_trials_owner_decision_event_fkey', 'user_scent_decision_events_user_event_key',
                       'user_scent_decision_events_idempotency_key_key', 'user_wear_trials_idempotency_key_key',
                       'user_wear_trials_decision_event_id_fkey')),
   'loggingRowCount', (SELECT count(*) FROM public.user_scent_decision_events) + (SELECT count(*) FROM public.user_wear_trials),
   'restrictedFunctions', (SELECT jsonb_object_agg(signature, jsonb_build_array(
     has_function_privilege('anon', signature, 'EXECUTE'),
     has_function_privilege('authenticated', signature, 'EXECUTE'),
     has_function_privilege('service_role', signature, 'EXECUTE')
   )) FROM unnest(ARRAY[${expected.phaseOneBExecuteRestricted.map(signature => "'" + signature + "'").join(',')}]) signature),
   'phaseThreePrivateHelpers', (SELECT jsonb_object_agg(signature, jsonb_build_array(
     has_function_privilege('anon', signature, 'EXECUTE'),
     has_function_privilege('authenticated', signature, 'EXECUTE'),
     has_function_privilege('service_role', signature, 'EXECUTE')
   )) FROM unnest(ARRAY[${expected.phaseThreePrivateHelpers.map(signature => "'" + signature + "'").join(',')}]) signature)
 );`;
 const access = JSON.parse(psql(db, accessSql));
 const normalizeAcl = acl => acl.slice(1, -1).split(',').sort().join(',');
 report.privateViewMismatches = privateViews.filter(v => {
   const found = access.views.find(item => item.name === v.name);
   return !found || found.hash !== v.hash || found.owner !== 'postgres'
     || normalizeAcl(found.acl) !== normalizeAcl(v.acl)
     || JSON.stringify(found.options) !== JSON.stringify(v.options)
     || found.anon || found.authenticated !== v.authenticated || !found.service;
 }).map(v => v.name);
 report.accountScopedConstraints = access.constraints;
 report.loggingRowCount = access.loggingRowCount;
 report.phaseOneBRestrictedFunctions = access.restrictedFunctions;
 report.phaseThreePrivateHelpers = access.phaseThreePrivateHelpers;
 const privateHelpersCorrect = expected.phaseThreePrivateHelpers.length === 3
   && expected.phaseThreePrivateHelpers.every(signature =>
     JSON.stringify(access.phaseThreePrivateHelpers[signature]) === '[false,false,false]');
 const restrictedCorrect = expected.phaseOneBExecuteRestricted.length === 3
   && expected.phaseOneBExecuteRestricted.every(signature =>
     JSON.stringify(access.restrictedFunctions[signature]) === '[false,true,true]');
 const constraintsCorrect = Object.keys(access.constraints).length === 4
   && access.constraints.user_scent_decision_events_user_idempotency_key === 'UNIQUE (user_id, idempotency_key)'
   && access.constraints.user_wear_trials_user_idempotency_key === 'UNIQUE (user_id, idempotency_key)'
   && access.constraints.user_scent_decision_events_user_event_key === 'UNIQUE (user_id, id)'
   && access.constraints.user_wear_trials_owner_decision_event_fkey
     === 'FOREIGN KEY (user_id, decision_event_id) REFERENCES user_scent_decision_events(user_id, id) ON DELETE SET NULL (decision_event_id)';
 const dataManifest=JSON.parse(readFileSync(`${base}/bootstrap/reference-data-manifest.json`,'utf8'));
 const countSql=`SELECT json_object_agg(table_name,row_count)::text FROM (${Object.keys(dataManifest.dataRowCounts).map(name=>`SELECT '${name}' AS table_name,count(*) AS row_count FROM public."${name}"`).join(' UNION ALL ')})t;`;
 const counts=JSON.parse(psql(db,countSql));
 report.referenceRows=Object.values(counts).reduce((a,b)=>a+b,0);
 report.referenceCountMismatches=Object.entries(dataManifest.dataRowCounts).filter(([name,count])=>counts[name]!==count).map(([name,count])=>({name,expected:count,actual:counts[name]}));
 report.pass=actual.publicTables===190&&actual.views===113&&actual.catalogRows===52&&mismatch.length===0&&actual.authUsers===0&&actual.registeredQaAccounts===0&&actual.syntheticMarker&&Object.values(actual.observations).every(n=>n===0)&&report.referenceRows===3936&&report.referenceCountMismatches.length===0
   && report.privateViewMismatches.length === 0 && constraintsCorrect && restrictedCorrect
   && privateHelpersCorrect && access.loggingRowCount === 0;
}catch(error){report.error=String(error.message??error).slice(0,6000);}
finally{
 if(created){try{psql('postgres',`DROP DATABASE "${db}";`);report.temporaryDatabaseRemoved=true;}catch(error){report.cleanupError=String(error.message??error).slice(0,2000);}}
 try {
   report.activeAfter=JSON.parse(psql('postgres',activeMetadataSql));
   report.activeDatabaseIdentityUnchanged=report.activeBefore.databaseOid===report.activeAfter.databaseOid;
   report.activeAccountsCountUnchanged=report.activeBefore.authUsers===report.activeAfter.authUsers&&report.activeBefore.registeredQaAccounts===report.activeAfter.registeredQaAccounts;
 } catch(error) { report.activeVerificationError=String(error.message??error).slice(0,2000); }
 report.pass=report.pass&&report.temporaryDatabaseRemoved&&report.activeDatabaseIdentityUnchanged===true&&report.activeAccountsCountUnchanged===true;
 report.completedAt=new Date().toISOString();
 writeFileSync(out,JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(report,null,2));
}
if(!report.pass)process.exitCode=1;
