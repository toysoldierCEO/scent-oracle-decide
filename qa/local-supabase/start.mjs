import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, copyFileSync, existsSync, readFileSync, writeFileSync, openSync, closeSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { API, DB, PROJECT, NETWORK, STATE, docker, assertIsolatedContainers } from './runtime.mjs';

const cli = process.env.VESPER_QA_CLI ?? '/opt/homebrew/bin/supabase';
const sshConfig = `${homedir()}/.colima/ssh_config`;
const workdir = `${STATE}/runtime`;
const env = { ...process.env,
  DOCKER_HOST: `unix://${homedir()}/.colima/vesper-qa/docker.sock`,
  SUPABASE_HOME: `${STATE}/cli-home`, SUPABASE_TELEMETRY_DISABLED: '1',
};
mkdirSync(`${workdir}/supabase`, { recursive: true });
mkdirSync(`${STATE}/evidence`, { recursive: true });
for (const linked of ['project-ref', 'pooler-url']) {
  if (existsSync(`${workdir}/supabase/.temp/${linked}`)) throw new Error('Refusing a linked Supabase workdir.');
}
copyFileSync(fileURLToPath(new URL('./config.toml', import.meta.url)), `${workdir}/supabase/config.toml`);
docker(['info', '--format', '{{.ServerVersion}}']);
let network;
try { [network] = JSON.parse(docker(['network', 'inspect', NETWORK], { stdio: ['ignore', 'pipe', 'pipe'] })); }
catch { docker(['network', 'create', '--internal', '--label', 'vesper.qa.synthetic=true', NETWORK]); }
if (network && !network.Internal) throw new Error('Existing QA network permits egress. Refusing startup.');

const tunnelFile = `${STATE}/tunnels.private.json`;
const tunnels = existsSync(tunnelFile) ? JSON.parse(readFileSync(tunnelFile, 'utf8')) : {};
const ssh = args => execFileSync('/usr/bin/ssh', ['-F', sshConfig, ...args, 'colima-vesper-qa'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
function tunnel(port, ip, destination) {
  const spec = `127.0.0.1:${port}:${ip}:${destination}`;
  if (tunnels[port] === spec) return;
  if (tunnels[port]) { try { ssh(['-O', 'cancel', '-L', tunnels[port]]); } catch { /* A stopped VM may have removed it. */ } }
  // Recover an interrupted first launch that opened its forward before saving state.
  try { ssh(['-O', 'cancel', '-L', spec]); } catch { /* No matching forward exists. */ }
  try { ssh(['-O', 'forward', '-L', spec]); }
  catch (error) { throw new Error(`Cannot establish dedicated loopback QA tunnel ${port}. Check for another listener.`, { cause: error }); }
  tunnels[port] = spec;
  writeFileSync(tunnelFile, JSON.stringify(tunnels), { mode: 0o600 });
}
// Observe container addresses immediately; the CLI needs DB ingress during init.
const logFd = openSync(`${STATE}/start.private.log`, 'a', 0o600);
const start = spawn(cli, ['start', '--workdir', workdir, '--network-id', NETWORK,
  '--exclude', 'edge-runtime,imgproxy,logflare,mailpit,postgres-meta,realtime,storage-api,studio,supavisor,vector',
  '--ignore-health-check'], { env, stdio: ['ignore', logFd, logFd] });
let result;
start.on('exit', code => { result = code; });
const deadline = Date.now() + 180_000;
let healthy = false;
while (Date.now() < deadline) {
  for (const [name, port, destination] of [[DB, 55422, 5432], [`supabase_kong_${PROJECT}`, 55421, 8000]]) {
    try {
      const [container] = JSON.parse(docker(['inspect', name], { stdio: ['ignore', 'pipe', 'pipe'] }));
      const nets = Object.keys(container.NetworkSettings.Networks);
      if (nets.length !== 1 || nets[0] !== NETWORK) throw new Error('Unexpected local container network.');
      tunnel(port, container.NetworkSettings.Networks[NETWORK].IPAddress, destination);
    } catch (error) {
      if (!String(error).includes('no such object') && !String(error).includes('Command failed:')) throw error;
    }
  }
  try { healthy = (await fetch(`${API}/auth/v1/health`, { signal: AbortSignal.timeout(1000), redirect: 'error' })).ok; } catch { healthy = false; }
  if (result !== undefined) break;
  await new Promise(resolve => setTimeout(resolve, 250));
}
closeSync(logFd);
if (result !== 0 || !healthy) throw new Error('Local startup did not pass. Inspect private startup log; no fixtures were created.');
assertIsolatedContainers();
const status = execFileSync(cli, ['status', '--workdir', workdir, '-o', 'json'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
writeFileSync(`${STATE}/status.private.json`, status, { mode: 0o600 });
chmodSync(`${STATE}/status.private.json`, 0o600);
execFileSync(process.execPath, [fileURLToPath(new URL('./verify-isolation.mjs', import.meta.url))], { env, stdio: 'inherit' });
console.log('Local QA services are isolated. Bootstrap and fixture creation are now permitted.');
