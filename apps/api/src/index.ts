import { NodeSqliteExecutor } from '../../../packages/domain/src/index.ts';
import { loadRuntimeConfig } from './config.ts';
import { loadLocalEnvFile } from './env.ts';
import { HttpPeyClient } from './pey-client.ts';
import { createApiServer } from './server.ts';

loadLocalEnvFile();

const cfg = loadRuntimeConfig(process.env);
const db = new NodeSqliteExecutor(cfg.dbPath);
db.initSchema();

const peyClient = cfg.peyApiKey
  ? new HttpPeyClient({
      apiKey: cfg.peyApiKey,
      baseUrl: cfg.peyApiBaseUrl,
      livePaymentsEnabled: cfg.peyLivePaymentsEnabled,
    })
  : undefined;

const server = createApiServer({
  db,
  peyWebhookSecret: cfg.peyWebhookSecret,
  authTokenSecret: cfg.authTokenSecret,
  peyClient,
  peyLivePaymentsEnabled: cfg.peyLivePaymentsEnabled,
  allowedOrigins: cfg.allowedOrigins,
  trustProxy: cfg.trustProxy,
});

server.listen(cfg.port, cfg.host, () => {
  const peyStatus = !cfg.peyLivePaymentsEnabled
    ? `PAYMENTS_DISABLED (PEY_LIVE_PAYMENTS_ENABLED=false | target=${cfg.peyApiBaseUrl})`
    : cfg.peyApiKey
      ? cfg.isLivePeyEnvironment
        ? `ENABLED_LIVE (${cfg.peyApiBaseUrl})`
        : `ENABLED_CUSTOM (${cfg.peyApiBaseUrl})`
      : 'DISABLED (PEY_API_KEY not set)';
  console.log(`merchant-os-api [${cfg.env}] listening on http://${cfg.host}:${cfg.port} | CoDi/pey=${peyStatus}`);
});
