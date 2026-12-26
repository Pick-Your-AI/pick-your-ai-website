/*
 * Provider selection by build-time configuration. See docs/DATA_INTEGRATION.md.
 *   VITE_DATA_MODE        fixture (default) | http
 *   VITE_API_BASE_URL     contract API base, e.g. https://api.example/v1   (http mode)
 *   VITE_CATALOG_SNAPSHOT catalog snapshot id to load                    (http mode)
 *   VITE_PRICEBOOK_ID     pricebook id                                    (http mode, optional)
 *   VITE_BUILD_STORE      local (default) | http — where builds are saved
 *   DEV                   set by Vite: the dev server gets the fixture providers' simulated latency
 */
import { createFixtureProviders } from './fixture/providers';
import { createHttpProviders } from './http/providers';
import type { DataProviders } from './types';

export interface DataEnv {
  VITE_DATA_MODE?: string;
  VITE_API_BASE_URL?: string;
  VITE_CATALOG_SNAPSHOT?: string;
  VITE_PRICEBOOK_ID?: string;
  VITE_BUILD_STORE?: string;
  DEV?: boolean;
}

export class DataConfigError extends Error {}

export function createProviders(env: DataEnv): DataProviders {
  const mode = env.VITE_DATA_MODE || 'fixture';
  // The delay exists to make loading states visible while developing. A production build would
  // only make every visitor wait for data that is already in the bundle.
  if (mode === 'fixture') return createFixtureProviders({ latencyMs: env.DEV ? 120 : 0 });
  if (mode !== 'http')
    throw new DataConfigError(`VITE_DATA_MODE must be "fixture" or "http", got "${mode}".`);
  if (!env.VITE_API_BASE_URL)
    throw new DataConfigError('VITE_API_BASE_URL is required when VITE_DATA_MODE=http.');
  if (!env.VITE_CATALOG_SNAPSHOT)
    throw new DataConfigError('VITE_CATALOG_SNAPSHOT is required when VITE_DATA_MODE=http.');
  return createHttpProviders({
    baseUrl: env.VITE_API_BASE_URL,
    catalogSnapshotId: env.VITE_CATALOG_SNAPSHOT,
    pricebookId: env.VITE_PRICEBOOK_ID || undefined,
    remoteBuilds: env.VITE_BUILD_STORE === 'http',
  });
}
