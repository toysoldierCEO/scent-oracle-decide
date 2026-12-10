export const LOCAL_QA_PROJECT = 'vesper-isolated-qa';
export const LOCAL_QA_API_URL = 'http://127.0.0.1:55421';

export interface OdaraBackendEnvironment {
  VITE_ODARA_BACKEND?: string;
  VITE_ODARA_QA_PROJECT?: string;
  VITE_ODARA_QA_URL?: string;
  VITE_ODARA_QA_ANON_KEY?: string;
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}

export interface OdaraBackendConfig {
  mode: 'production' | 'local-qa';
  url: string;
  anonKey: string;
  projectRef: string;
  authStorageKey: string;
}

/** QA is opt-in and cannot silently fall back to a hosted backend. */
export function resolveOdaraBackendConfig(
  env: OdaraBackendEnvironment,
  production: { url: string; anonKey: string },
): OdaraBackendConfig {
  const mode = env.VITE_ODARA_BACKEND ?? 'production';
  if (mode === 'production') {
    const projectRef = new URL(production.url).hostname.split('.')[0];
    return { mode, ...production, projectRef, authStorageKey: `sb-${projectRef}-auth-token` };
  }
  if (mode !== 'local-qa') throw new Error('Unknown Odara backend mode.');
  if (env.VITE_ODARA_QA_PROJECT !== LOCAL_QA_PROJECT) {
    throw new Error('Local QA requires its explicit project marker.');
  }
  let url: URL;
  try { url = new URL(env.VITE_ODARA_QA_URL ?? ''); }
  catch { throw new Error('Local QA requires an explicit loopback backend URL.'); }
  if (url.origin !== LOCAL_QA_API_URL || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error('Local QA backend must be the dedicated loopback endpoint.');
  }
  const anonKey = env.VITE_ODARA_QA_ANON_KEY?.trim();
  if (!anonKey || anonKey === production.anonKey) {
    throw new Error('Local QA requires a newly generated local key.');
  }
  if (env.VITE_SUPABASE_URL?.replace(/\/$/, '') !== LOCAL_QA_API_URL
    || env.VITE_SUPABASE_PUBLISHABLE_KEY !== anonKey) {
    throw new Error('Every frontend Supabase client must use the same local QA backend.');
  }
  return {
    mode,
    url: LOCAL_QA_API_URL,
    anonKey,
    projectRef: LOCAL_QA_PROJECT,
    authStorageKey: 'vesper-isolated-qa-auth-v1',
  };
}

/** Defense in depth alongside the QA server CSP and internal container network. */
export function createLocalQaFetch(nativeFetch: typeof fetch): typeof fetch {
  return async (input, init) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    let url: URL;
    try { url = new URL(raw); }
    catch { throw new TypeError('Local QA blocked a request without an absolute local URL.'); }
    if (url.origin !== LOCAL_QA_API_URL || url.username || url.password) {
      throw new TypeError('Local QA blocked a request outside its isolated backend.');
    }
    return nativeFetch(input, { ...init, redirect: 'error' });
  };
}
