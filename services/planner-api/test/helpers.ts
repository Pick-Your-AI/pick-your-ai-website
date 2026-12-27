import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHandler } from '../src/app.ts';
import { loadConfig, type PilotConfig } from '../src/config.ts';
import { seedStore } from '../src/seed.ts';
import { PilotStore } from '../src/store.ts';

// Local test-only secrets; not credentials for any environment.
export const READ = 'pilot-test-read-token-0001';
export const INGEST = 'pilot-test-ingest-token-0001';

export interface Harness {
  base: string;
  store: PilotStore;
  config: PilotConfig;
  close: () => Promise<void>;
  call: (
    method: string,
    path: string,
    opts?: {
      token?: string | null;
      body?: unknown;
      raw?: string;
      headers?: Record<string, string>;
    },
  ) => Promise<{ status: number; json: unknown; text: string; headers: Headers }>;
}

export async function startPilot(env: Record<string, string> = {}): Promise<Harness> {
  const config = loadConfig({
    PLANNER_API_READ_TOKEN: READ,
    PLANNER_API_INGEST_TOKEN: INGEST,
    PLANNER_API_INGEST_ENABLED: 'true',
    ...env,
  });
  const store = new PilotStore();
  seedStore(store, config.seed);
  const server: Server = createServer(createHandler(store, config));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  return {
    base,
    store,
    config,
    close: () => new Promise((resolve) => server.close(() => resolve())),
    async call(method, path, opts = {}) {
      const token = opts.token === undefined ? READ : opts.token;
      const headers: Record<string, string> = { ...(opts.headers ?? {}) };
      if (token !== null) headers.Authorization = `Bearer ${token}`;
      let body: string | undefined;
      if (opts.raw !== undefined || opts.body !== undefined) {
        body = opts.raw ?? JSON.stringify(opts.body);
        headers['Content-Type'] ??= 'application/json';
      }
      const response = await fetch(`${base}${path}`, { method, headers, body });
      const text = await response.text();
      let json: unknown = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      return { status: response.status, json, text, headers: response.headers };
    },
  };
}

export const ingestHeaders = (key = 'test-key') => ({ 'Idempotency-Key': key });
