import { NodeSqliteExecutor } from '../../../packages/domain/src/index.ts';
import { loadRuntimeConfig } from './config.ts';
import { HttpPeyClient } from './pey-client.ts';
import { createApiServer } from './server.ts';

const cfg = loadRuntimeConfig(process.env);
const db = new NodeSqliteExecutor(cfg.dbPath);
db.initSchema();

const peyClient = cfg.peyApiKey
  ? new HttpPeyClient({ apiKey: cfg.peyApiKey, baseUrl: cfg.peyApiBaseUrl })
  : undefined;

const server = createApiServer({
  db,
  peyWebhookSecret: cfg.peyWebhookSecret,
  authTokenSecret: cfg.authTokenSecret,
  peyClient,
  allowedOrigins: cfg.allowedOrigins,
  trustProxy: cfg.trustProxy,
});

server.listen(cfg.port, cfg.host, () => {
  console.log(`merchant-os-api [${cfg.env}] listening on http://${cfg.host}:${cfg.port}`);
});
