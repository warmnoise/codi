import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const DEFAULT_API_ENV_PATH = fileURLToPath(new URL('../.env', import.meta.url));

export interface LoadEnvResult {
  loaded: boolean;
  path: string;
}

/**
 * Loads local environment variables from `apps/api/.env` using Node 24's native
 * `process.loadEnvFile()` API (zero external dependencies).
 * Already-defined process environment variables always take precedence.
 */
export function loadLocalEnvFile(envPath: string = DEFAULT_API_ENV_PATH): LoadEnvResult {
  if (!existsSync(envPath)) {
    return { loaded: false, path: envPath };
  }
  process.loadEnvFile(envPath);
  return { loaded: true, path: envPath };
}
