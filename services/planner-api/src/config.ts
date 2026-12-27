/*
 * Pilot configuration. Tokens here are local shared secrets for exercising the separation of
 * read and ingestion credentials. They are not a token-issuance, identity or authorization
 * design; canonical authority remains with website #17 and the research decisions it cites.
 */
export type SeedMode = 'contract-examples' | 'none';

export interface PilotConfig {
  host: string;
  port: number;
  readToken: string;
  ingestEnabled: boolean;
  ingestToken: string | null;
  seed: SeedMode;
  pageSize: number;
  maxBodyBytes: number;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const MIN_TOKEN_LENGTH = 16;

function token(env: NodeJS.ProcessEnv, name: string): string | null {
  const value = env[name];
  if (value === undefined || value === '') return null;
  if (value !== value.trim() || value.length < MIN_TOKEN_LENGTH) {
    throw new ConfigError(`${name} must be at least ${MIN_TOKEN_LENGTH} characters, unpadded.`);
  }
  return value;
}

function positiveInt(env: NodeJS.ProcessEnv, name: string, fallback: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  if (!/^[1-9][0-9]*$/.test(raw) || Number(raw) > max) {
    throw new ConfigError(`${name} must be an integer from 1 to ${max}.`);
  }
  return Number(raw);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): PilotConfig {
  const readToken = token(env, 'PLANNER_API_READ_TOKEN');
  if (!readToken) throw new ConfigError('PLANNER_API_READ_TOKEN is required.');

  const ingestFlag = env.PLANNER_API_INGEST_ENABLED ?? 'false';
  if (ingestFlag !== 'true' && ingestFlag !== 'false') {
    throw new ConfigError('PLANNER_API_INGEST_ENABLED must be exactly "true" or "false".');
  }
  const ingestEnabled = ingestFlag === 'true';
  const ingestToken = token(env, 'PLANNER_API_INGEST_TOKEN');
  if (ingestEnabled && !ingestToken) {
    throw new ConfigError('PLANNER_API_INGEST_TOKEN is required when ingestion is enabled.');
  }
  if (ingestToken && ingestToken === readToken) {
    throw new ConfigError('The ingestion token must differ from the read token.');
  }

  const seed = env.PLANNER_API_SEED ?? 'contract-examples';
  if (seed !== 'contract-examples' && seed !== 'none') {
    throw new ConfigError('PLANNER_API_SEED must be "contract-examples" or "none".');
  }

  return {
    // Loopback by default: the pilot is for local testing, not public exposure.
    host: env.PLANNER_API_HOST || '127.0.0.1',
    port: positiveInt(env, 'PORT', 8787, 65535),
    readToken,
    ingestEnabled,
    ingestToken,
    seed,
    // Page size is a pilot choice; research SO-1 leaves page bounds to #40.
    pageSize: positiveInt(env, 'PLANNER_API_PAGE_SIZE', 50, 500),
    maxBodyBytes: positiveInt(env, 'PLANNER_API_MAX_BODY_BYTES', 5 * 1024 * 1024, 64 * 1024 * 1024),
  };
}
