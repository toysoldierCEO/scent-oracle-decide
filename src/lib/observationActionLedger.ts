import { ODARA_SUPABASE_URL } from './odara-auth-constants';

/**
 * Durable client receipts for explicit user observations. A retry, reload, or
 * another tab derives the same UUID for the same logical action; the database
 * unique(user_id, idempotency_key) remains the final duplicate-write guard.
 *
 * Identity version 1 never rotates keys with time, transport failures, or UI
 * remounts. A different date/context/pair/mode/ratio/correction is a new action.
 * Display enrichment and weather refreshes do not create new observations.
 */
export type ObservationActionKind = 'wear-acceptance' | 'daily-layer-wear' | 'layer-feedback';
export type ObservationActionState = 'pending' | 'acknowledged';

export interface ActionReceiptStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  readonly length: number;
  key(index: number): string | null;
}

export interface ObservationActionDescriptor {
  userId: string;
  kind: ObservationActionKind;
  identity: object;
}

export interface PreparedObservationAction<Params extends object> {
  readonly userId: string;
  readonly backendScope: string;
  readonly kind: ObservationActionKind;
  readonly idempotencyKey: string;
  readonly identitySignature: string;
  readonly payloadSignature: string;
  readonly params: Readonly<Params>;
}

export interface ObservationActionReceipt {
  status: 'acknowledged' | 'already-acknowledged';
  idempotencyKey: string;
}

type StoredAction = {
  version: 1;
  userId: string;
  backendScope: string;
  kind: ObservationActionKind;
  idempotencyKey: string;
  identitySignature: string;
  payloadSignature: string;
  params: object;
  state: ObservationActionState;
  createdAt: number;
  acknowledgedAt: number | null;
};

type LedgerOptions = {
  storage: () => ActionReceiptStorage | null;
  backendScope?: string;
  digest?: (value: string) => Promise<string>;
  now?: () => number;
  lock?: <T>(key: string, run: () => Promise<T>) => Promise<T>;
};

const VERSION = 1;
export const OBSERVATION_ACTION_STORAGE_PREFIX = 'odara.observation-action.v1:';

function canonicalJson(value: unknown): string {
  const json = JSON.stringify(value);
  if (json === undefined) throw new Error('An observation requires a complete action snapshot.');
  const sort = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(sort);
    if (item && typeof item === 'object') {
      return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
        .map(([key, entry]) => [key, sort(entry)]));
    }
    return item;
  };
  return JSON.stringify(sort(JSON.parse(json)));
}

async function sha256(value: string) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('A secure browser context is required to save this confirmation safely.');
  }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Names and enrichment copy are presentation; the numeric application is identity. */
export function observationRatioIdentity(label: string | null, anchorSprays: number | null, companionSprays: number | null) {
  const text = label?.trim() ?? '';
  const plain = text.match(/^(\d+(?:\.\d+)?)\s*[:∶]\s*(\d+(?:\.\d+)?)$/);
  const displayParts = text.split(/\s+[:∶]\s+/);
  const left = displayParts.length === 2 ? displayParts[0].match(/^(\d+(?:\.\d+)?)\b/) : null;
  const right = displayParts.length === 2 ? displayParts[1].match(/^(\d+(?:\.\d+)?)\b/) : null;
  if (plain || (left && right)) {
    return `${Number(plain?.[1] ?? left![1])}:${Number(plain?.[2] ?? right![1])}`;
  }
  return anchorSprays !== null && companionSprays !== null
    ? `${anchorSprays}:${companionSprays}` : text.toLowerCase() || null;
}

function actionUuid(signature: string) {
  // RFC 9562 UUIDv8: application-defined SHA-256 name digest, RFC variant bits.
  if (!/^[a-f0-9]{64}$/i.test(signature)) throw new Error('Invalid observation identity digest.');
  const hex = signature.toLowerCase().slice(0, 32).split('');
  hex[12] = '8';
  hex[16] = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
  const text = hex.join('');
  return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`;
}

function receiptPrefix(userId: string, kind: ObservationActionKind, backendScope: string) {
  return `${OBSERVATION_ACTION_STORAGE_PREFIX}${encodeURIComponent(userId)}:${kind}:${encodeURIComponent(backendScope)}:`;
}

function receiptKey(action: Pick<PreparedObservationAction<object>, 'userId' | 'backendScope' | 'kind' | 'idempotencyKey'>) {
  return `${receiptPrefix(action.userId, action.kind, action.backendScope)}${action.idempotencyKey}`;
}

function freezeSnapshot<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeSnapshot);
    Object.freeze(value);
  }
  return value;
}

function prepared<Params extends object>(record: StoredAction): PreparedObservationAction<Params> {
  return Object.freeze({
    userId: record.userId,
    backendScope: record.backendScope,
    kind: record.kind,
    idempotencyKey: record.idempotencyKey,
    identitySignature: record.identitySignature,
    payloadSignature: record.payloadSignature,
    params: freezeSnapshot(JSON.parse(canonicalJson(record.params))) as Readonly<Params>,
  });
}

/** A separate instance is useful for isolated fixtures and reload tests. */
export function createObservationActionLedger(options: LedgerOptions) {
  const backendScope = options.backendScope ?? 'default';
  const digest = options.digest ?? sha256;
  const now = options.now ?? Date.now;
  const inFlight = new Map<string, Promise<ObservationActionReceipt>>();
  const withLock = options.lock ?? (async <T>(_key: string, run: () => Promise<T>) => run());

  const storage = () => {
    try {
      const backend = options.storage();
      if (backend) return backend;
    } catch { /* Report one actionable failure without touching transport. */ }
    throw new Error('Browser storage is unavailable. This confirmation was not sent; restore storage and retry.');
  };

  const load = async (action: Pick<PreparedObservationAction<object>, 'userId' | 'backendScope' | 'kind' | 'idempotencyKey' | 'identitySignature'>) => {
    let raw: string | null;
    try { raw = storage().getItem(receiptKey(action)); } catch {
      throw new Error('Could not read the saved confirmation. Nothing was sent.');
    }
    if (raw === null) return null;
    let record: StoredAction;
    try { record = JSON.parse(raw); } catch {
      throw new Error('The saved confirmation is unreadable. Nothing was sent.');
    }
    if (record?.version !== VERSION || record.userId !== action.userId || record.backendScope !== backendScope
      || record.backendScope !== action.backendScope || record.kind !== action.kind
      || record.idempotencyKey !== action.idempotencyKey || record.identitySignature !== action.identitySignature
      || !/^[a-f0-9]{64}$/i.test(record.identitySignature) || actionUuid(record.identitySignature) !== record.idempotencyKey
      || !record.params || typeof record.params !== 'object' || Array.isArray(record.params)
      || !['pending', 'acknowledged'].includes(record.state)
      || record.payloadSignature !== await digest(canonicalJson(record.params))) {
      throw new Error('The saved confirmation does not match this action. Nothing was sent.');
    }
    const params = record.params as { p_user?: unknown; p_user_id?: unknown };
    if ((params.p_user ?? params.p_user_id) !== action.userId) {
      throw new Error('The saved confirmation belongs to another account. Nothing was sent.');
    }
    return record;
  };

  const save = (record: StoredAction) => {
    const key = receiptKey(record);
    const value = canonicalJson(record);
    try {
      const backend = storage();
      backend.setItem(key, value);
      if (backend.getItem(key) !== value) throw new Error('Receipt verification failed');
    } catch {
      throw new Error('Could not preserve the confirmation receipt. Retry this action when browser storage is available.');
    }
  };

  const prepare = async <Params extends object>(
    descriptor: ObservationActionDescriptor,
    buildParams: (idempotencyKey: string) => Params,
  ): Promise<PreparedObservationAction<Params>> => {
    const userId = descriptor.userId.trim();
    if (!userId) throw new Error('An observation requires an authenticated account.');
    const kind = descriptor.kind;
    const identitySignature = await digest(canonicalJson({ version: VERSION, userId, backendScope, kind, identity: descriptor.identity }));
    const action = { userId, backendScope, kind, idempotencyKey: actionUuid(identitySignature), identitySignature };
    return withLock(receiptKey(action), async () => {
      const existing = await load(action);
      if (existing) return prepared<Params>(existing);
      const params = JSON.parse(canonicalJson(buildParams(action.idempotencyKey))) as Params;
      const account = params as { p_user?: unknown; p_user_id?: unknown };
      if ((account.p_user ?? account.p_user_id) !== userId) {
        throw new Error('This confirmation does not match the authenticated account. Nothing was sent.');
      }
      const record: StoredAction = {
        version: VERSION, ...action, params,
        payloadSignature: await digest(canonicalJson(params)), state: 'pending', createdAt: now(), acknowledgedAt: null,
      };
      // Re-read after hashing so a concurrent preparation cannot casually
      // overwrite a payload already durably captured by the same action.
      const createdWhilePreparing = await load(action);
      if (createdWhilePreparing) return prepared<Params>(createdWhilePreparing);
      save(record);
      return prepared<Params>(record);
    });
  };

  const submit = <Params extends object>(
    action: PreparedObservationAction<Params>,
    send: (params: Readonly<Params>) => Promise<void>,
  ): Promise<ObservationActionReceipt> => {
    if (action.backendScope !== backendScope) {
      return Promise.reject(new Error('This confirmation belongs to a different backend. Nothing was sent.'));
    }
    const key = receiptKey(action);
    const pending = inFlight.get(key);
    if (pending) return pending;
    const request = Promise.resolve().then(() => withLock(key, async () => {
      const record = await load(action);
      if (!record || record.payloadSignature !== action.payloadSignature) {
        throw new Error('The prepared confirmation is no longer available. Nothing was sent.');
      }
      if (record.state === 'acknowledged') {
        return { status: 'already-acknowledged' as const, idempotencyKey: action.idempotencyKey };
      }
      // Failed or ambiguous transport leaves the pending payload/key intact.
      await send(prepared<Params>(record).params);
      const latest = await load(action);
      if (!latest) throw new Error('The confirmation was sent but its receipt is unavailable. Retry to verify it.');
      save({ ...latest, state: 'acknowledged', acknowledgedAt: now() });
      return { status: 'acknowledged' as const, idempotencyKey: action.idempotencyKey };
    })).finally(() => {
      if (inFlight.get(key) === request) inFlight.delete(key);
    });
    inFlight.set(key, request);
    return request;
  };

  const readAcknowledged = async <Params extends object>(userId: string, kind: ObservationActionKind) => {
    const accountId = userId.trim();
    if (!accountId) return [];
    const prefix = receiptPrefix(accountId, kind, backendScope);
    const backend = storage();
    const keys: string[] = [];
    for (let index = 0; index < backend.length; index += 1) {
      const key = backend.key(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    const records: StoredAction[] = [];
    for (const key of keys) {
      // Never read auth/session values or another account's action payloads.
      const raw = backend.getItem(key);
      if (raw === null) continue;
      let saved: StoredAction;
      try { saved = JSON.parse(raw); } catch {
        throw new Error('A saved observation receipt is unreadable.');
      }
      if (saved.state !== 'acknowledged') continue;
      const record = await load({ userId: accountId, backendScope, kind,
        idempotencyKey: key.slice(prefix.length), identitySignature: saved.identitySignature });
      if (record?.state === 'acknowledged') records.push(record);
    }
    return records.sort((a, b) => a.createdAt - b.createdAt).map((record) => prepared<Params>(record));
  };

  return { prepare, submit, readAcknowledged };
}

const browserLedger = createObservationActionLedger({
  storage: () => typeof window === 'undefined' ? null : window.localStorage,
  backendScope: ODARA_SUPABASE_URL,
  lock: async <T>(key: string, run: () => Promise<T>): Promise<T> => {
    if (typeof navigator !== 'undefined' && navigator.locks) {
      return await navigator.locks.request(key, run);
    }
    return await run();
  },
});

export const prepareObservationAction = browserLedger.prepare;
export const submitPreparedObservationAction = browserLedger.submit;

export const readAcknowledgedObservationActions = browserLedger.readAcknowledged;
