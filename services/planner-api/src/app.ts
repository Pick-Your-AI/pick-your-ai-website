/*
 * Planner API pilot: HTTP handler.
 *
 * - `/v1/...` implements one frozen v1 read (`readCatalogSnapshot`) unchanged, so discovery
 *   can be tested end to end. No v1 path, schema or behaviour is added or altered.
 * - `/proposed/...` implements the operations in `openapi/planner-api.proposed.yaml`. They are
 *   an unadopted proposal: the version encoding, error policy and page bounds belong to the
 *   research contract owners (research #40), not to this pilot.
 *
 * Every response is evidence or a pointer, never a compatibility verdict. Missing evidence is
 * an empty collection or a 404, never a fabricated record.
 */
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PilotConfig } from './config.ts';
import type { Activation, PilotStore } from './store.ts';
import { validatePilotContract } from './validation.ts';

export const PILOT_SERVICE = 'planner-api-pilot';
export const PROPOSAL_VERSION = '0.1.0-proposal';
export const FROZEN_CONTRACT_VERSION = '1.0.0';

/** Implemented routes, checked against the proposed OpenAPI by the route-parity test. */
export const ROUTES = {
  health: { method: 'GET', path: '/healthz', spec: 'pilot-only' },
  readSnapshot: { method: 'GET', path: '/v1/catalog/snapshots/{snapshot_id}', spec: 'v1' },
  currentActivation: { method: 'GET', path: '/proposed/catalog/activation', spec: 'proposed' },
  activate: { method: 'POST', path: '/proposed/catalog/activation', spec: 'proposed' },
  listEstimates: {
    method: 'GET',
    path: '/proposed/builds/{build_id}/resource-estimates',
    spec: 'proposed',
  },
  ingestSnapshot: { method: 'POST', path: '/proposed/ingest/catalog-snapshots', spec: 'proposed' },
  ingestEstimate: { method: 'POST', path: '/proposed/ingest/resource-estimates', spec: 'proposed' },
} as const;

interface ErrorBody {
  code: string;
  message: string;
  field_path?: string;
}

class HttpError extends Error {
  readonly status: number;
  readonly body: ErrorBody;
  readonly headers: Record<string, string>;
  constructor(status: number, code: string, message: string, extra: Partial<ErrorBody> = {}) {
    super(message);
    this.status = status;
    this.body = { code, message, ...extra };
    this.headers = {};
  }
}

type Scope = 'read' | 'ingest';

function sameSecret(presented: string, expected: string | null): boolean {
  if (expected === null) return false;
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function authenticate(req: IncomingMessage, config: PilotConfig): Scope {
  const header = req.headers.authorization ?? '';
  const match = /^Bearer ([^\s]+)$/.exec(header);
  if (match?.[1]) {
    if (sameSecret(match[1], config.ingestToken)) return 'ingest';
    if (sameSecret(match[1], config.readToken)) return 'read';
  }
  const error = new HttpError(401, 'unauthenticated', 'A valid bearer token is required.');
  error.headers['WWW-Authenticate'] = 'Bearer';
  throw error;
}

function requireIngest(scope: Scope, config: PilotConfig): void {
  if (!config.ingestEnabled) {
    throw new HttpError(403, 'ingestion_disabled', 'Ingestion is disabled for this deployment.');
  }
  if (scope !== 'ingest') {
    throw new HttpError(
      403,
      'insufficient_scope',
      'This operation needs the ingestion credential.',
    );
  }
}

function send(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(payload.length),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(payload);
}

async function readJsonBody(
  req: IncomingMessage,
  config: PilotConfig,
): Promise<{ bytes: Buffer; data: unknown }> {
  const type = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') {
    throw new HttpError(415, 'unsupported_media_type', 'Send the payload as application/json.');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > config.maxBodyBytes) {
      throw new HttpError(413, 'payload_too_large', 'The payload exceeds the configured limit.');
    }
    chunks.push(buffer);
  }
  const bytes = Buffer.concat(chunks);
  try {
    return { bytes, data: JSON.parse(bytes.toString('utf8')) as unknown };
  } catch {
    throw new HttpError(400, 'invalid_json', 'The payload is not valid JSON.');
  }
}

function requireIdempotencyKey(req: IncomingMessage): void {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || key.length < 1 || key.length > 200) {
    throw new HttpError(400, 'idempotency_key_required', 'Send an Idempotency-Key header.');
  }
}

// --- Revision-scoped cursor (research SO-1) ---------------------------------------------

interface CursorState {
  v: 1;
  b: string;
  r: number;
  o: number;
}

export function encodeCursor(buildId: string, revision: number, offset: number): string {
  const state: CursorState = { v: 1, b: buildId, r: revision, o: offset };
  return Buffer.from(JSON.stringify(state)).toString('base64url');
}

function decodeCursor(cursor: string, buildId: string, revision: number, total: number): number {
  let state: Partial<CursorState> | null;
  try {
    state = JSON.parse(
      Buffer.from(cursor, 'base64url').toString('utf8'),
    ) as Partial<CursorState> | null;
  } catch {
    throw new HttpError(400, 'invalid_cursor', 'The cursor is not valid.', {
      field_path: 'cursor',
    });
  }
  if (!state || state.v !== 1 || typeof state.o !== 'number' || !Number.isInteger(state.o)) {
    throw new HttpError(400, 'invalid_cursor', 'The cursor is not valid.', {
      field_path: 'cursor',
    });
  }
  if (state.b !== buildId || state.r !== revision) {
    throw new HttpError(
      400,
      'cursor_scope_mismatch',
      'The cursor belongs to another build revision.',
      {
        field_path: 'cursor',
      },
    );
  }
  if (state.o < 1 || state.o > total) {
    throw new HttpError(400, 'invalid_cursor', 'The cursor is not valid.', {
      field_path: 'cursor',
    });
  }
  return state.o;
}

function parseRevision(raw: string | null): number {
  if (raw === null) {
    throw new HttpError(400, 'build_revision_required', 'build_revision is required.', {
      field_path: 'build_revision',
    });
  }
  if (!/^[1-9][0-9]{0,14}$/.test(raw)) {
    throw new HttpError(400, 'invalid_build_revision', 'build_revision must be an integer >= 1.', {
      field_path: 'build_revision',
    });
  }
  return Number(raw);
}

// --- Handlers ------------------------------------------------------------------------------

function activationBody(activation: Activation) {
  return { ...activation, snapshot_path: `/v1/catalog/snapshots/${activation.snapshot_id}` };
}

function handleListEstimates(url: URL, buildId: string, store: PilotStore, config: PilotConfig) {
  const revision = parseRevision(url.searchParams.get('build_revision'));
  // Pilot choice: an unknown build or revision is 404. Whether unauthorized existence is
  // concealed the same way is an open owner decision (research SO-1).
  if (!store.hasBuild(buildId)) {
    throw new HttpError(404, 'build_not_found', 'No build with this identifier.');
  }
  if (!store.hasBuildRevision(buildId, revision)) {
    throw new HttpError(404, 'build_revision_not_found', 'No such revision for this build.');
  }
  const all = store.estimatesFor(buildId, revision);
  const cursor = url.searchParams.get('cursor');
  const start = cursor === null ? 0 : decodeCursor(cursor, buildId, revision, all.length);
  const end = Math.min(start + config.pageSize, all.length);
  const items = all.slice(start, end).map((stored) => stored.record);
  return {
    build_id: buildId,
    build_revision: revision,
    items,
    next_cursor: end < all.length ? encodeCursor(buildId, revision, end) : null,
  };
}

async function handleIngestSnapshot(req: IncomingMessage, store: PilotStore, config: PilotConfig) {
  requireIdempotencyKey(req);
  const { bytes, data } = await readJsonBody(req, config);
  const result = validatePilotContract('CatalogSnapshot', data);
  if (!result.ok) {
    throw new HttpError(422, 'invalid_payload', result.message, { field_path: result.fieldPath });
  }
  const seen = new Set<string>();
  for (const [index, item] of result.value.items.entries()) {
    if (seen.has(item.id)) {
      throw new HttpError(422, 'duplicate_item_id', `Item ${item.id} appears more than once.`, {
        field_path: `/items/${index}/id`,
      });
    }
    seen.add(item.id);
  }
  const put = store.putSnapshot(result.value, bytes);
  if (put.status === 'conflict') {
    throw new HttpError(
      409,
      'immutable_conflict',
      'This snapshot id already holds different bytes.',
    );
  }
  const stored = store.getSnapshot(result.value.id);
  return {
    status: put.status === 'created' ? 201 : 200,
    body: {
      snapshot_id: result.value.id,
      revision: result.value.revision,
      sha256: stored?.sha256,
      replayed: put.status === 'replayed',
      activated: false,
    },
  };
}

async function handleIngestEstimate(req: IncomingMessage, store: PilotStore, config: PilotConfig) {
  requireIdempotencyKey(req);
  const { bytes, data } = await readJsonBody(req, config);
  const result = validatePilotContract('ResourceEstimate', data);
  if (!result.ok) {
    throw new HttpError(422, 'invalid_payload', result.message, { field_path: result.fieldPath });
  }
  const record = result.value;
  if (!store.hasBuildRevision(record.build_id, record.build_revision)) {
    throw new HttpError(
      422,
      'unknown_build_revision',
      'The referenced build revision does not exist.',
      {
        field_path: '/build_revision',
      },
    );
  }
  const selections = store.selectionIds(record.build_id, record.build_revision);
  for (const [index, estimate] of record.estimates.entries()) {
    const position = estimate.selection_ids.findIndex((id) => !selections.has(id));
    if (position !== -1) {
      throw new HttpError(
        422,
        'unknown_selection_id',
        'An estimate references a selection that the build revision does not contain.',
        { field_path: `/estimates/${index}/selection_ids/${position}` },
      );
    }
  }
  const put = store.putEstimate(record, bytes);
  if (put.status === 'conflict') {
    throw new HttpError(
      409,
      'immutable_conflict',
      'This estimate id already holds different bytes.',
    );
  }
  return { status: put.status === 'created' ? 201 : 200, body: record };
}

async function handleActivate(req: IncomingMessage, store: PilotStore, config: PilotConfig) {
  const { data } = await readJsonBody(req, config);
  const body = data as Record<string, unknown> | null;
  const allowed = new Set(['snapshot_id', 'sha256', 'expected_activation_id']);
  if (
    typeof body !== 'object' ||
    body === null ||
    Array.isArray(body) ||
    Object.keys(body).some((key) => !allowed.has(key)) ||
    typeof body.snapshot_id !== 'string' ||
    typeof body.sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(body.sha256) ||
    !('expected_activation_id' in body) ||
    !(body.expected_activation_id === null || typeof body.expected_activation_id === 'string')
  ) {
    throw new HttpError(
      422,
      'invalid_payload',
      'Send snapshot_id, sha256 (64 lowercase hex) and expected_activation_id (string or null).',
    );
  }
  const result = store.activate(body.snapshot_id, body.sha256, body.expected_activation_id);
  switch (result.status) {
    case 'activated':
      return { status: 201, body: activationBody(result.activation) };
    case 'stale':
      throw new HttpError(
        409,
        'stale_activation',
        'The current activation is not the one expected.',
      );
    case 'unknown_snapshot':
      throw new HttpError(422, 'unknown_snapshot', 'Ingest the snapshot before activating it.', {
        field_path: '/snapshot_id',
      });
    case 'digest_mismatch':
      throw new HttpError(422, 'digest_mismatch', 'The stored snapshot has a different digest.', {
        field_path: '/sha256',
      });
  }
}

function methodNotAllowed(allow: string): never {
  const error = new HttpError(405, 'method_not_allowed', `Allowed: ${allow}.`);
  error.headers.Allow = allow;
  throw error;
}

export function createHandler(store: PilotStore, config: PilotConfig) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const url = new URL(req.url ?? '/', 'http://pilot.invalid');
      const method = req.method ?? 'GET';
      const path = url.pathname;

      if (path === '/healthz') {
        if (method !== 'GET') methodNotAllowed('GET');
        send(res, 200, {
          status: 'ok',
          service: PILOT_SERVICE,
          frozen_contract_version: FROZEN_CONTRACT_VERSION,
          proposal_version: PROPOSAL_VERSION,
          ingestion_enabled: config.ingestEnabled,
        });
        return;
      }

      const scope = authenticate(req, config);

      const snapshotMatch = /^\/v1\/catalog\/snapshots\/([^/]+)$/.exec(path);
      if (snapshotMatch?.[1]) {
        if (method !== 'GET') methodNotAllowed('GET');
        const stored = store.getPublishedSnapshot(decodeURIComponent(snapshotMatch[1]));
        if (!stored)
          throw new HttpError(404, 'not_found', 'Requested immutable resource not found.');
        send(res, 200, stored.bytes, {
          ETag: `"sha256:${stored.sha256}"`,
          'Cache-Control': 'private, max-age=31536000, immutable',
        });
        return;
      }

      if (path === '/proposed/catalog/activation') {
        if (method === 'GET') {
          const current = store.currentActivation();
          if (!current) {
            throw new HttpError(
              404,
              'no_active_snapshot',
              'No catalog snapshot has been activated.',
            );
          }
          send(res, 200, activationBody(current), { ETag: `"${current.activation_id}"` });
          return;
        }
        if (method === 'POST') {
          requireIngest(scope, config);
          const out = await handleActivate(req, store, config);
          send(res, out.status, out.body);
          return;
        }
        methodNotAllowed('GET, POST');
      }

      const estimatesMatch = /^\/proposed\/builds\/([^/]+)\/resource-estimates$/.exec(path);
      if (estimatesMatch?.[1]) {
        if (method !== 'GET') methodNotAllowed('GET');
        const buildId = decodeURIComponent(estimatesMatch[1]);
        send(res, 200, handleListEstimates(url, buildId, store, config));
        return;
      }

      if (path === '/proposed/ingest/catalog-snapshots') {
        if (method !== 'POST') methodNotAllowed('POST');
        requireIngest(scope, config);
        const out = await handleIngestSnapshot(req, store, config);
        send(res, out.status, out.body);
        return;
      }

      if (path === '/proposed/ingest/resource-estimates') {
        if (method !== 'POST') methodNotAllowed('POST');
        requireIngest(scope, config);
        const out = await handleIngestEstimate(req, store, config);
        send(res, out.status, out.body);
        return;
      }

      throw new HttpError(404, 'not_found', 'No such route.');
    } catch (error) {
      if (error instanceof HttpError) {
        send(res, error.status, error.body, error.headers);
        return;
      }
      if (error instanceof URIError) {
        send(res, 400, { code: 'invalid_path', message: 'The request path is not valid.' });
        return;
      }
      // Never echo request bodies, tokens or internal details.
      send(res, 500, { code: 'internal', message: 'Internal error.' });
    }
  };
}
