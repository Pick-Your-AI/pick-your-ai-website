/*
 * Local entry point: `npm start` from this directory (Node 22.18+ runs the TypeScript sources
 * directly through type stripping; there is no build step and no bundling into the website).
 */
import { createServer } from 'node:http';
import { createHandler, PILOT_SERVICE } from './app.ts';
import { ConfigError, loadConfig } from './config.ts';
import { seedStore } from './seed.ts';
import { PilotStore } from './store.ts';

try {
  const config = loadConfig();
  const store = new PilotStore();
  seedStore(store, config.seed);
  const server = createServer(createHandler(store, config));
  server.listen(config.port, config.host, () => {
    console.log(
      `${PILOT_SERVICE} listening on http://${config.host}:${config.port} ` +
        `(seed=${config.seed}, ingestion=${config.ingestEnabled ? 'enabled' : 'disabled'})`,
    );
  });
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(`Configuration error: ${error.message}`);
    process.exit(2);
  }
  throw error;
}
