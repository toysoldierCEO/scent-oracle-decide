import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { assertIsolatedContainers, docker, DB } from './runtime.mjs';

const args = process.argv.slice(2);
if (args.some(arg => arg !== '--check') || args.length > 1) {
  throw new Error('Usage: node qa/local-supabase/init-bootstrap.mjs [--check]');
}
const checkOnly = args.includes('--check');
const base = new URL('./bootstrap/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', base), 'utf8'));
const sha256 = data => createHash('sha256').update(data).digest('hex');
if (manifest.formatVersion !== 1 || manifest.artifact !== 'bootstrap.sql.gz'
  || !Number.isSafeInteger(manifest.uncompressedBytes) || manifest.uncompressedBytes > 32 * 1024 * 1024) {
  throw new Error('Unsupported or oversized QA bootstrap snapshot.');
}
const archive = readFileSync(new URL(manifest.artifact, base));
if (archive.length !== manifest.compressedBytes || sha256(archive) !== manifest.compressedSha256) {
  throw new Error('QA bootstrap archive checksum mismatch.');
}
const snapshot = gunzipSync(archive, { maxOutputLength: manifest.uncompressedBytes + 1 });
if (snapshot.length !== manifest.uncompressedBytes || sha256(snapshot) !== manifest.uncompressedSha256) {
  throw new Error('QA bootstrap SQL checksum mismatch.');
}
for (const [name, expected] of Object.entries(manifest.accompanyingFiles)) {
  if (!/^[a-z0-9][a-z0-9.-]*\.json$/.test(name)) throw new Error('Invalid manifest file name.');
  const data = readFileSync(new URL(name, base));
  if (data.length !== expected.bytes || sha256(data) !== expected.sha256) {
    throw new Error(`QA bootstrap companion checksum mismatch: ${name}`);
  }
}

assertIsolatedContainers();
// Password expansion occurs only inside the already isolated database container.
// Neither credentials nor the database URL are accepted as script arguments.
const psql = (sql, transaction = false) => docker([
  'exec', '-i', DB, 'sh', '-c',
  `export PGPASSWORD="$POSTGRES_PASSWORD"; exec psql -X -q -A -t -v ON_ERROR_STOP=1 -U supabase_admin -d postgres ${transaction ? '--single-transaction ' : ''}-f -`,
], { input: sql, timeout: 120_000, maxBuffer: 4 * 1024 * 1024 });
const preflight = JSON.parse(psql(`
SELECT json_build_object(
  'appRelations', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('public','private') AND c.relkind IN ('r','v','m','S')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e')),
  'appFunctions', (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname IN ('public','private')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')),
  'qaSchemaExists', to_regnamespace('qa') IS NOT NULL,
  'authUsers', (SELECT count(*) FROM auth.users)
)::text;
`));
const bootstrapAllowed = preflight.appRelations === 0 && preflight.appFunctions === 0
  && preflight.qaSchemaExists === false && preflight.authUsers === 0;
if (checkOnly) {
  console.log(JSON.stringify({ snapshotVerified: true, isolated: true, bootstrapAllowed, ...preflight, writesAttempted: false }, null, 2));
} else {
  if (!bootstrapAllowed) {
    throw new Error('Refusing bootstrap: local application schemas, QA marker, or auth users already exist. This command never resets or overwrites an existing environment.');
  }
  assertIsolatedContainers();
  const syntheticEnvironment = readFileSync(new URL('./synthetic-environment.sql', import.meta.url), 'utf8');
  psql(`SET vesper.isolated_qa = 'true';\n${snapshot.toString('utf8')}\n${syntheticEnvironment}\n`, true);
  console.log(JSON.stringify({ bootstrapped: true, isolated: true, synthetic: true,
    tables: manifest.schemaTables, functions: manifest.schemaFunctions, views: manifest.schemaViews,
    referenceRows: manifest.referenceRows, catalogRows: manifest.catalogRows,
    productionAuthRowsImported: 0, productionCollectionRowsImported: 0, productionHistoryRowsImported: 0,
    accountsCreated: 0 }, null, 2));
}
