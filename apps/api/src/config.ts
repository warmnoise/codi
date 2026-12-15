export type AppEnvironment = 'local' | 'sandbox' | 'production';

export interface RuntimeConfig {
  env: AppEnvironment;
  host: string;
  port: number;
  dbPath: string;
  peyApiBaseUrl: string;
  peyApiKey: string;
  peyWebhookSecret: string;
  authTokenSecret: string;
  allowedOrigins: string[];
  trustProxy: boolean;
}

const DEFAULT_PEY_BASE_URL: Record<AppEnvironment, string> = {
  local: 'https://sandbox.api.pey.mx',
  sandbox: 'https://sandbox.api.pey.mx',
  production: 'https://api.pey.mx',
};

/**
 * Separates local, sandbox and production runtime configuration via environment variables.
 * Never hardcodes localhost as the only listen address and fails closed on missing secrets.
 */
export function loadRuntimeConfig(envMap: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const rawEnv = (envMap.APP_ENV ?? 'local').trim().toLowerCase();
  if (rawEnv !== 'local' && rawEnv !== 'sandbox' && rawEnv !== 'production') {
    throw new Error(`Invalid APP_ENV "${rawEnv}". Expected local | sandbox | production.`);
  }
  const env: AppEnvironment = rawEnv;

  // Local defaults to loopback 127.0.0.1; sandbox/production configure HOST explicitly (e.g. private VPC/reverse-proxy interface)
  const host = (envMap.HOST ?? (env === 'local' ? '127.0.0.1' : '')).trim();
  if (!host) {
    throw new Error(`HOST must be explicitly configured when APP_ENV=${env}`);
  }

  const port = Number(envMap.PORT ?? '8787');
  if (!Number.isSafeInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid PORT: ${String(envMap.PORT)}`);
  }

  const peyWebhookSecret = (envMap.PEY_WEBHOOK_SECRET ?? '').trim();
  const authTokenSecret = (envMap.AUTH_TOKEN_SECRET ?? '').trim();
  if (!peyWebhookSecret) {
    throw new Error('PEY_WEBHOOK_SECRET must be configured via environment / secret manager.');
  }
  if (!authTokenSecret || authTokenSecret.length < 32) {
    throw new Error('AUTH_TOKEN_SECRET (>= 32 chars) must be configured via environment / secret manager.');
  }

  const peyApiKey = (envMap.PEY_API_KEY ?? '').trim();
  if (env !== 'local' && !peyApiKey) {
    throw new Error(`PEY_API_KEY is required when APP_ENV=${env}`);
  }

  const peyApiBaseUrl = (envMap.PEY_API_BASE_URL ?? DEFAULT_PEY_BASE_URL[env]).replace(/\/$/, '');
  if (env === 'production' && !peyApiBaseUrl.startsWith('https://')) {
    throw new Error('PEY_API_BASE_URL must use HTTPS in production.');
  }

  const allowedOrigins = (envMap.CORS_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    env,
    host,
    port,
    dbPath: (envMap.DB_PATH ?? './merchant-os-api.db').trim(),
    peyApiBaseUrl,
    peyApiKey,
    peyWebhookSecret,
    authTokenSecret,
    allowedOrigins,
    trustProxy: envMap.TRUST_PROXY === 'true',
  };
}
