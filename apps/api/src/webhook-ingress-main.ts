import {
  ALLOWED_WEBHOOK_PATH,
  DEFAULT_UPSTREAM_HOST,
  DEFAULT_UPSTREAM_PORT,
  WEBHOOK_INGRESS_HOST,
  WEBHOOK_INGRESS_PORT,
  createWebhookIngressServer,
} from './webhook-ingress.ts';

const server = createWebhookIngressServer({
  upstreamHost: DEFAULT_UPSTREAM_HOST,
  upstreamPort: DEFAULT_UPSTREAM_PORT,
  upstreamPath: ALLOWED_WEBHOOK_PATH,
});

server.listen(WEBHOOK_INGRESS_PORT, WEBHOOK_INGRESS_HOST, () => {
  console.log(
    `[webhook-ingress] listening ONLY on http://${WEBHOOK_INGRESS_HOST}:${WEBHOOK_INGRESS_PORT} ` +
      `| allow=POST ${ALLOWED_WEBHOOK_PATH} -> http://${DEFAULT_UPSTREAM_HOST}:${DEFAULT_UPSTREAM_PORT}${ALLOWED_WEBHOOK_PATH}`,
  );
});

const shutdown = (signal: string) => {
  console.log(`[webhook-ingress] received ${signal}, shutting down...`);
  server.close(() => process.exit(0));
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
