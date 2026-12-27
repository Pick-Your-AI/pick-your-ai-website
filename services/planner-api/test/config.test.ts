import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigError, loadConfig } from '../src/config.ts';
import { INGEST, READ } from './helpers.ts';

test('requires a read token and defaults to loopback with ingestion disabled', () => {
  assert.throws(() => loadConfig({}), ConfigError);
  const config = loadConfig({ PLANNER_API_READ_TOKEN: READ });
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.ingestEnabled, false);
  assert.equal(config.ingestToken, null);
  assert.equal(config.seed, 'contract-examples');
});

test('rejects short, padded or shared tokens and loose flags', () => {
  assert.throws(() => loadConfig({ PLANNER_API_READ_TOKEN: 'short' }), ConfigError);
  assert.throws(() => loadConfig({ PLANNER_API_READ_TOKEN: ` ${READ}` }), ConfigError);
  assert.throws(
    () => loadConfig({ PLANNER_API_READ_TOKEN: READ, PLANNER_API_INGEST_ENABLED: 'true' }),
    /INGEST_TOKEN is required/,
  );
  assert.throws(
    () =>
      loadConfig({
        PLANNER_API_READ_TOKEN: READ,
        PLANNER_API_INGEST_TOKEN: READ,
        PLANNER_API_INGEST_ENABLED: 'true',
      }),
    /must differ/,
  );
  assert.throws(
    () => loadConfig({ PLANNER_API_READ_TOKEN: READ, PLANNER_API_INGEST_ENABLED: 'yes' }),
    ConfigError,
  );
  assert.throws(
    () => loadConfig({ PLANNER_API_READ_TOKEN: READ, PLANNER_API_SEED: 'real' }),
    ConfigError,
  );
  assert.throws(
    () => loadConfig({ PLANNER_API_READ_TOKEN: READ, PLANNER_API_PAGE_SIZE: '0' }),
    ConfigError,
  );
  assert.ok(
    loadConfig({
      PLANNER_API_READ_TOKEN: READ,
      PLANNER_API_INGEST_TOKEN: INGEST,
      PLANNER_API_INGEST_ENABLED: 'true',
    }).ingestEnabled,
  );
});
