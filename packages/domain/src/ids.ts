import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { portableCryptoProvider, type CryptoProvider } from './crypto-provider.ts';

export function makeId(prefix: string): string {
  const ts = Date.now().toString(36).padStart(9, '0');
  const rand = randomBytes(6).toString('hex');
  return `${prefix}_${ts}_${rand}`;
}

export function hashOwnerPin(pin: string, saltHex?: string): string {
  if (!/^\d{4,6}$/.test(pin)) {
    throw new Error('Owner PIN must be 4 to 6 digits');
  }
  const salt = saltHex ?? randomBytes(16).toString('hex');
  const derived = scryptSync(pin, salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyOwnerPin(pin: string, storedHash: string): boolean {
  if (storedHash.startsWith('pbkdf2_sha256:')) {
    return portableCryptoProvider.verifyPin(pin, storedHash);
  }
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actual = scryptSync(pin, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export const nodeCryptoProvider: CryptoProvider = {
  makeId,
  hashPin: hashOwnerPin,
  verifyPin: verifyOwnerPin,
};
