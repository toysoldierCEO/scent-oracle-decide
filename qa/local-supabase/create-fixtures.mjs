import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { API, STATE, localStatus, localSql } from './runtime.mjs';

const status = localStatus();
if (!existsSync(`${STATE}/evidence/isolation.json`)) throw new Error('Run isolation verification before creating QA accounts.');
if (localSql("SELECT synthetic FROM qa.environment WHERE project='vesper-isolated-qa';") !== 't') throw new Error('Missing local synthetic marker.');
const fixture = JSON.parse(readFileSync(fileURLToPath(new URL('./bootstrap/catalog-fixture-list.json', import.meta.url)), 'utf8'));
const accounts = existsSync(`${STATE}/accounts.private.json`)
  ? JSON.parse(readFileSync(`${STATE}/accounts.private.json`, 'utf8')) : [];
const quote = value => `'${String(value).replaceAll("'", "''")}'`;
for (const label of ['A', 'B']) {
  if (accounts.some(a => a.label === label && a.ready)) continue;
  const email = `vesper-qa-${label.toLowerCase()}@example.test`;
  const password = `${randomBytes(24).toString('base64url')}aA1!`;
  const response = await fetch(`${API}/auth/v1/admin/users`, {
    method: 'POST', redirect: 'error',
    headers: { apikey: status.SERVICE_ROLE_KEY, Authorization: `Bearer ${status.SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, email_confirm: true,
      app_metadata: { isolated_qa: true }, user_metadata: { display_name: `Synthetic QA ${label}` } }),
  });
  let user = await response.json();
  if (!response.ok) {
    const listed = await fetch(`${API}/auth/v1/admin/users?per_page=100`, { redirect: 'error',
      headers: { apikey: status.SERVICE_ROLE_KEY, Authorization: `Bearer ${status.SERVICE_ROLE_KEY}` } });
    const existing = (await listed.json()).users?.find(u => u.email === email && u.app_metadata?.isolated_qa === true);
    if (!existing) throw new Error(`Local account ${label} creation failed: ${response.status}`);
    const reset = await fetch(`${API}/auth/v1/admin/users/${existing.id}`, { method: 'PUT', redirect: 'error',
      headers: { apikey: status.SERVICE_ROLE_KEY, Authorization: `Bearer ${status.SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }) });
    user = await reset.json();
    if (!reset.ok) throw new Error(`Could not recover interrupted local fixture ${label}.`);
  }
  if (!user.id) throw new Error(`Local account ${label} has no identity.`);
  const owned = label === 'A' ? fixture.fragrances : fixture.fragrances.filter((f, index) => index % 2 === 0);
  const entry = { label, id: user.id, email, password, ownedCount: owned.length, ready: false };
  const prior = accounts.findIndex(a => a.label === label);
  if (prior >= 0) accounts[prior] = entry; else accounts.push(entry);
  writeFileSync(`${STATE}/accounts.private.json`, JSON.stringify(accounts, null, 2), { mode: 0o600 });
  chmodSync(`${STATE}/accounts.private.json`, 0o600);
  localSql(`BEGIN;
    INSERT INTO public.app_users(id,email) VALUES (${quote(user.id)},${quote(email)}) ON CONFLICT(id) DO NOTHING;
    INSERT INTO public.user_profiles(user_id) VALUES (${quote(user.id)}) ON CONFLICT(user_id) DO NOTHING;
    INSERT INTO qa.accounts(user_id,label) VALUES (${quote(user.id)},${quote(`Synthetic QA ${label}: no actual sensory observations`)}) ON CONFLICT(user_id) DO NOTHING;
    INSERT INTO public.user_collection(user_id,fragrance_id,status,source,performance_notes)
    VALUES ${owned.map(f => `(${quote(user.id)},${quote(f.id)},'owned','import','Synthetic inventory fixture; not a sensory observation.')`).join(',')};
    COMMIT;`);
  entry.ready = true;
  // Persist immediately so interruption cannot orphan a disposable identity.
  writeFileSync(`${STATE}/accounts.private.json`, JSON.stringify(accounts, null, 2), { mode: 0o600 });
  chmodSync(`${STATE}/accounts.private.json`, 0o600);
}
console.log(JSON.stringify(accounts.map(({ label, id, email, ownedCount }) => ({ label, id, email, ownedCount })), null, 2));
