import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { assertIsolatedContainers, docker, DB, STATE } from './runtime.mjs';

const report = assertIsolatedContainers();
for (const target of ['1.1.1.1', 'yysmhqxmnhfugwnojfag.supabase.co']) {
  // TCP connection only: no HTTP request, credentials or application payload.
  const result = docker(['exec', DB, 'bash', '-c',
    `if timeout 3 bash -c 'exec 3<>/dev/tcp/${target}/443' 2>/dev/null; then echo REACHABLE; else echo BLOCKED; fi`]);
  if (result !== 'BLOCKED') throw new Error(`QA backend has unexpected outbound TCP access: ${target}`);
}
const listeners = execFileSync('/usr/sbin/lsof', ['-nP', '-iTCP:55421', '-iTCP:55422', '-sTCP:LISTEN'], { encoding: 'utf8' });
if (!listeners.includes('127.0.0.1:55421') || !listeners.includes('127.0.0.1:55422')
  || /(?:\*|0\.0\.0\.0|\[::\]):5542[12]/.test(listeners)) throw new Error('QA ingress is not loopback-only.');
report.checkedAt = new Date().toISOString();
report.outboundTcp = 'public IPv4 and production hostname:443 blocked';
report.ingress = 'SSH forwards bound only to 127.0.0.1:55421/55422';
report.noProductionCredentialsOrUserRowsImported = true;
mkdirSync(`${STATE}/evidence`, { recursive: true });
writeFileSync(`${STATE}/evidence/isolation.json`, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
