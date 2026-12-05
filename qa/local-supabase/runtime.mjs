import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export const PROJECT = 'vesper-isolated-qa';
export const NETWORK = 'vesper-qa-internal';
export const API = 'http://127.0.0.1:55421';
export const STATE = process.env.VESPER_QA_STATE ?? '/private/tmp/vesper-isolated-qa';
export const DOCKER = process.env.VESPER_QA_DOCKER ?? '/opt/homebrew/bin/docker';
export const DOCKER_CONTEXT = 'colima-vesper-qa';
export const DB = `supabase_db_${PROJECT}`;
export function docker(args, options = {}) {
  return execFileSync(DOCKER, ['--context', DOCKER_CONTEXT, ...args], {
    encoding: 'utf8', timeout: 30_000, ...options,
  }).trim();
}
export function assertIsolatedContainers() {
  const [network] = JSON.parse(docker(['network', 'inspect', NETWORK]));
  if (!network.Internal || network.Driver !== 'bridge') throw new Error('QA network is not an internal bridge.');
  const names = docker(['ps', '--format', '{{.Names}}']).split('\n').filter(n => n.endsWith(`_${PROJECT}`));
  for (const required of ['db', 'auth', 'rest', 'kong']) {
    if (!names.includes(`supabase_${required}_${PROJECT}`)) throw new Error(`Missing local ${required} service.`);
  }
  const containers = JSON.parse(docker(['inspect', ...names]));
  const expectedIds = new Set(containers.map(c => c.Id));
  if (Object.keys(network.Containers ?? {}).some(id => !expectedIds.has(id))) {
    throw new Error('Unexpected container attached to the private QA network.');
  }
  for (const c of containers) {
    const nets = Object.keys(c.NetworkSettings.Networks);
    if (nets.length !== 1 || nets[0] !== NETWORK || c.HostConfig.Privileged
      || c.HostConfig.NetworkMode === 'host' || c.HostConfig.PidMode === 'host') {
      throw new Error(`Unsafe container topology: ${c.Name}`);
    }
    if (c.Mounts.some(m => /docker\.sock|\/Users\/|\.ssh|\.aws|\.supabase/.test(m.Source))) {
      throw new Error(`Unsafe mount: ${c.Name}`);
    }
    if (c.Config.Env.some(e => /https?:\/\/[^\s]*(?:supabase\.co|supabase\.com)/i.test(e))) {
      throw new Error(`Hosted endpoint in local container: ${c.Name}`);
    }
  }
  return { internal: true, network: NETWORK, containers: containers.map(c => ({
    name: c.Name.slice(1), image: c.Config.Image, networks: Object.keys(c.NetworkSettings.Networks),
    mounts: c.Mounts.map(m => ({ type: m.Type, destination: m.Destination })),
  })) };
}
export function localStatus() {
  assertIsolatedContainers();
  const status = JSON.parse(readFileSync(`${STATE}/status.private.json`, 'utf8'));
  if (status.API_URL?.replace(/\/$/, '') !== API || !status.ANON_KEY || !status.SERVICE_ROLE_KEY) {
    throw new Error('Private status is not for the explicit local QA API.');
  }
  return status;
}
export function localSql(sql) {
  assertIsolatedContainers();
  return docker(['exec', '-i', DB, 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres', '-At'], { input: sql });
}
