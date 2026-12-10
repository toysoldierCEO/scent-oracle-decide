import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { localStatus, API, PROJECT } from './runtime.mjs';

const status = localStatus();
Object.assign(process.env, {
  VITE_ODARA_BACKEND: 'local-qa', VITE_ODARA_QA_PROJECT: PROJECT,
  VITE_ODARA_QA_URL: API, VITE_ODARA_QA_ANON_KEY: status.ANON_KEY,
  VITE_SUPABASE_URL: API, VITE_SUPABASE_PUBLISHABLE_KEY: status.ANON_KEY,
});
const root = fileURLToPath(new URL('../../', import.meta.url));
const csp = ["default-src 'self'", `connect-src 'self' ${API} ws://127.0.0.1:55421 ws://127.0.0.1:4190`,
  "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
  "font-src 'self' data:", "form-action 'self'", "frame-src 'none'", "object-src 'none'", "base-uri 'self'"].join('; ');
const server = await createServer({ root, configFile: false, plugins: [react()],
  resolve: { alias: { '@': `${root}src` } },
  define: {
    'import.meta.env.VITE_ODARA_BUILD_COMMIT': JSON.stringify(execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()),
    'import.meta.env.VITE_ODARA_BUILD_TIME': JSON.stringify(new Date().toISOString()),
  },
  server: { host: '127.0.0.1', port: 4190, strictPort: true,
    headers: { 'Content-Security-Policy': csp, 'X-Vesper-Environment': PROJECT } },
});
await server.listen();
console.log('Isolated QA UI: http://127.0.0.1:4190 (local backend only)');
