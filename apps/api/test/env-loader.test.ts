import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadLocalEnvFile } from '../src/env.ts';

test('loadLocalEnvFile loads variables via Node 24 native loader without overriding existing shell env', () => {
  const dir = mkdtempSync(join(tmpdir(), 'merchant-os-env-'));
  const envFile = join(dir, '.env');
  const prevA = process.env.MERCHANT_OS_TEST_ENV_A;
  const prevB = process.env.MERCHANT_OS_TEST_ENV_B;

  try {
    writeFileSync(
      envFile,
      'MERCHANT_OS_TEST_ENV_A=from_file\nMERCHANT_OS_TEST_ENV_B=loaded_from_dotenv\n',
      'utf8',
    );
    process.env.MERCHANT_OS_TEST_ENV_A = 'from_shell_override';
    delete process.env.MERCHANT_OS_TEST_ENV_B;

    const result = loadLocalEnvFile(envFile);
    assert.equal(result.loaded, true);
    assert.equal(result.path, envFile);
    assert.equal(process.env.MERCHANT_OS_TEST_ENV_A, 'from_shell_override');
    assert.equal(process.env.MERCHANT_OS_TEST_ENV_B, 'loaded_from_dotenv');
  } finally {
    if (prevA === undefined) delete process.env.MERCHANT_OS_TEST_ENV_A;
    else process.env.MERCHANT_OS_TEST_ENV_A = prevA;
    if (prevB === undefined) delete process.env.MERCHANT_OS_TEST_ENV_B;
    else process.env.MERCHANT_OS_TEST_ENV_B = prevB;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadLocalEnvFile returns loaded=false gracefully when file is absent', () => {
  const missingPath = join(tmpdir(), 'merchant-os-nonexistent-12345.env');
  const result = loadLocalEnvFile(missingPath);
  assert.equal(result.loaded, false);
  assert.equal(result.path, missingPath);
});
