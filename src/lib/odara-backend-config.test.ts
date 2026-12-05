import { describe, expect, it, vi } from 'vitest';
import { createLocalQaFetch, LOCAL_QA_API_URL, LOCAL_QA_PROJECT, resolveOdaraBackendConfig } from './odara-backend-config';

const production = { url: 'https://production.example.invalid', anonKey: 'production-key-must-not-be-used' };
const qa = {
  VITE_ODARA_BACKEND: 'local-qa',
  VITE_ODARA_QA_PROJECT: LOCAL_QA_PROJECT,
  VITE_ODARA_QA_URL: LOCAL_QA_API_URL,
  VITE_ODARA_QA_ANON_KEY: 'synthetic-local-key',
  VITE_SUPABASE_URL: LOCAL_QA_API_URL,
  VITE_SUPABASE_PUBLISHABLE_KEY: 'synthetic-local-key',
};

describe('explicit isolated QA backend routing', () => {
  it('preserves the existing production route unless QA is explicitly selected', () => {
    expect(resolveOdaraBackendConfig({}, production)).toMatchObject({ mode: 'production', ...production });
  });
  it('uses a distinct auth namespace and explicit dedicated loopback route', () => {
    expect(resolveOdaraBackendConfig(qa, production)).toMatchObject({
      mode: 'local-qa', url: LOCAL_QA_API_URL, authStorageKey: 'vesper-isolated-qa-auth-v1',
    });
  });
  it.each([
    { VITE_ODARA_QA_URL: undefined },
    { VITE_ODARA_QA_URL: production.url },
    { VITE_ODARA_QA_URL: 'http://localhost:55421' },
    { VITE_ODARA_QA_URL: 'http://127.0.0.1:54321' },
    { VITE_ODARA_QA_URL: `${LOCAL_QA_API_URL}/?target=remote` },
    { VITE_ODARA_QA_URL: 'http://user:password@127.0.0.1:55421' },
    { VITE_ODARA_QA_PROJECT: undefined },
    { VITE_ODARA_QA_ANON_KEY: production.anonKey },
    { VITE_SUPABASE_URL: production.url },
    { VITE_SUPABASE_PUBLISHABLE_KEY: 'different-key' },
  ])('fails closed for incomplete, mixed or remote QA configuration: %j', (override) => {
    expect(() => resolveOdaraBackendConfig({ ...qa, ...override }, production)).toThrow();
  });
  it('rejects an unknown mode instead of defaulting to production', () => {
    expect(() => resolveOdaraBackendConfig({ VITE_ODARA_BACKEND: 'qa-typo' }, production)).toThrow();
  });
  it('blocks hosted, disguised and other local destinations before transport', async () => {
    const transport = vi.fn().mockResolvedValue(new Response('{}'));
    const guarded = createLocalQaFetch(transport);
    for (const url of [production.url, 'https://another.example.invalid/rest/v1/test',
      'http://127.0.0.1:55421@production.example.invalid', 'http://127.0.0.1:55422', '/rest/v1/test']) {
      await expect(guarded(url, { method: 'POST', body: '{}' })).rejects.toThrow();
    }
    expect(transport).not.toHaveBeenCalled();
    await guarded(`${LOCAL_QA_API_URL}/rest/v1/local_fixture`, { method: 'POST', body: '{}' });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenLastCalledWith(`${LOCAL_QA_API_URL}/rest/v1/local_fixture`,
      expect.objectContaining({ redirect: 'error' }));
  });
});
