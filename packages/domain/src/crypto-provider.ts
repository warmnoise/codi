/**
 * Cross-platform cryptographic & ID primitives (zero `node:*` imports so Hermes / React Native bundles cleanly).
 * Implements RFC 6234 SHA-256, RFC 2104 HMAC-SHA256, and RFC 2898 PBKDF2-HMAC-SHA256 using CSPRNG salts.
 */

export interface CryptoProvider {
  makeId(prefix: string): string;
  hashPin(pin: string, saltHex?: string): string;
  verifyPin(pin: string, storedHash: string): boolean;
}

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function utf8Encode(str: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let cp = str.codePointAt(i)!;
    if (cp > 0xffff) i++; // handle UTF-16 surrogate pair properly
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return new Uint8Array(out);
}

function bytesToHex(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    s += bytes[i]!.toString(16).padStart(2, '0');
  }
  return s;
}

export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) throw new Error('Invalid hex string length');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function csprngBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  const g = globalThis as unknown as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } };
  if (g.crypto && typeof g.crypto.getRandomValues === 'function') {
    g.crypto.getRandomValues(out);
    return out;
  }
  throw new Error('CSPRNG (crypto.getRandomValues) is required for secure salt generation');
}

export function generateSaltHex(byteLength = 16): string {
  if (byteLength < 16) {
    throw new Error('Salt length must be at least 16 bytes');
  }
  return bytesToHex(csprngBytes(byteLength));
}

export function sha256Bytes(data: Uint8Array): Uint8Array {
  const bitLen = data.length * 8;
  const padLen = ((56 - ((data.length + 1) % 64)) + 64) % 64;
  const padded = new Uint8Array(data.length + 1 + padLen + 8);
  padded.set(data);
  padded[data.length] = 0x80;
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  const o = padded.length - 8;
  padded[o] = (hi >>> 24) & 0xff;
  padded[o + 1] = (hi >>> 16) & 0xff;
  padded[o + 2] = (hi >>> 8) & 0xff;
  padded[o + 3] = hi & 0xff;
  padded[o + 4] = (lo >>> 24) & 0xff;
  padded[o + 5] = (lo >>> 16) & 0xff;
  padded[o + 6] = (lo >>> 8) & 0xff;
  padded[o + 7] = lo & 0xff;

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] =
        ((padded[offset + i * 4]! << 24) |
          (padded[offset + i * 4 + 1]! << 16) |
          (padded[offset + i * 4 + 2]! << 8) |
          padded[offset + i * 4 + 3]!) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const words = [h0, h1, h2, h3, h4, h5, h6, h7];
  for (let i = 0; i < 8; i++) {
    const v = words[i]!;
    out[i * 4] = (v >>> 24) & 0xff;
    out[i * 4 + 1] = (v >>> 16) & 0xff;
    out[i * 4 + 2] = (v >>> 8) & 0xff;
    out[i * 4 + 3] = v & 0xff;
  }
  return out;
}

export function sha256Hex(input: string): string {
  return bytesToHex(sha256Bytes(utf8Encode(input)));
}

export function hmacSha256Bytes(key: Uint8Array, message: Uint8Array): Uint8Array {
  const blockSize = 64;
  const k0 = new Uint8Array(blockSize);
  if (key.length > blockSize) {
    k0.set(sha256Bytes(key));
  } else {
    k0.set(key);
  }
  const ipad = new Uint8Array(blockSize + message.length);
  const opad = new Uint8Array(blockSize + 32);
  for (let i = 0; i < blockSize; i++) {
    ipad[i] = k0[i]! ^ 0x36;
    opad[i] = k0[i]! ^ 0x5c;
  }
  ipad.set(message, blockSize);
  const inner = sha256Bytes(ipad);
  opad.set(inner, blockSize);
  return sha256Bytes(opad);
}

export type NativePbkdf2Sha256SyncFn = (
  passphrase: string,
  saltHex: string,
  iterations: number,
  keyLengthBytes: number,
) => string;

let nativePbkdf2Sha256SyncImpl: NativePbkdf2Sha256SyncFn | null = null;

/**
 * Registers an optional platform-native RFC 2898 PBKDF2-HMAC-SHA256 implementation
 * (e.g. Android JCA Conscrypt via `VaultKeystoreModule`) to avoid pure-JS Hermes stalls
 * while preserving identical 100,000-round vectors and deterministic fallback.
 */
export function setNativePbkdf2Sha256Impl(impl: NativePbkdf2Sha256SyncFn | null): void {
  nativePbkdf2Sha256SyncImpl = impl;
}

/**
 * Pure-JS RFC 2898 PBKDF2-HMAC-SHA256 fallback (zero `node:*` imports).
 */
export function deriveKeyPbkdf2Sha256PureJs(params: {
  passphrase: string;
  saltHex: string;
  iterations?: number;
  keyLengthBytes?: number;
}): string {
  const iterations = params.iterations ?? 100_000;
  const keyLen = params.keyLengthBytes ?? 32;
  if (iterations < 10_000) {
    throw new Error('PBKDF2 iterations must be >= 10,000');
  }
  const pwdBytes = utf8Encode(params.passphrase);
  const saltBytes = hexToBytes(params.saltHex);
  if (saltBytes.length < 16) {
    throw new Error('Salt must be at least 16 bytes (32 hex chars)');
  }

  const blocks = Math.ceil(keyLen / 32);
  const derived = new Uint8Array(blocks * 32);

  for (let blockIdx = 1; blockIdx <= blocks; blockIdx++) {
    const saltBlock = new Uint8Array(saltBytes.length + 4);
    saltBlock.set(saltBytes);
    saltBlock[saltBytes.length] = (blockIdx >>> 24) & 0xff;
    saltBlock[saltBytes.length + 1] = (blockIdx >>> 16) & 0xff;
    saltBlock[saltBytes.length + 2] = (blockIdx >>> 8) & 0xff;
    saltBlock[saltBytes.length + 3] = blockIdx & 0xff;

    let u = hmacSha256Bytes(pwdBytes, saltBlock);
    const t = new Uint8Array(u);
    for (let iter = 1; iter < iterations; iter++) {
      u = hmacSha256Bytes(pwdBytes, u);
      for (let j = 0; j < 32; j++) {
        t[j] = t[j]! ^ u[j]!;
      }
    }
    derived.set(t, (blockIdx - 1) * 32);
  }

  return bytesToHex(derived.slice(0, keyLen));
}

/**
 * RFC 2898 PBKDF2-HMAC-SHA256 (portable, zero `node:*` imports, CSPRNG salt).
 * Delegates to native platform JCA/OpenSSL when registered, otherwise falls back to pure-JS.
 */
export function deriveKeyPbkdf2Sha256(params: {
  passphrase: string;
  saltHex: string;
  iterations?: number;
  keyLengthBytes?: number;
}): string {
  const iterations = params.iterations ?? 100_000;
  const keyLen = params.keyLengthBytes ?? 32;
  if (iterations < 10_000) {
    throw new Error('PBKDF2 iterations must be >= 10,000');
  }
  const saltBytes = hexToBytes(params.saltHex);
  if (saltBytes.length < 16) {
    throw new Error('Salt must be at least 16 bytes (32 hex chars)');
  }

  if (nativePbkdf2Sha256SyncImpl) {
    const nativeHex = nativePbkdf2Sha256SyncImpl(
      params.passphrase,
      params.saltHex.trim().toLowerCase(),
      iterations,
      keyLen,
    );
    if (typeof nativeHex === 'string' && nativeHex.length === keyLen * 2 && /^[0-9a-f]+$/.test(nativeHex)) {
      return nativeHex;
    }
  }

  return deriveKeyPbkdf2Sha256PureJs({
    passphrase: params.passphrase,
    saltHex: params.saltHex,
    iterations,
    keyLengthBytes: keyLen,
  });
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

const PIN_PBKDF2_ITERATIONS = 10_000;
let idCounter = 0;

export const portableCryptoProvider: CryptoProvider = {
  makeId(prefix: string): string {
    idCounter = (idCounter + 1) % 0xffff;
    const ts = Date.now().toString(36).padStart(9, '0');
    const randHex = bytesToHex(csprngBytes(4));
    const seq = idCounter.toString(16).padStart(4, '0');
    return `${prefix}_${ts}_${randHex}${seq}`;
  },

  hashPin(pin: string, saltHex?: string): string {
    if (!/^\d{4,6}$/.test(pin)) {
      throw new Error('Owner PIN must be 4 to 6 digits');
    }
    const salt = saltHex ?? bytesToHex(csprngBytes(16));
    const derived = deriveKeyPbkdf2Sha256({
      passphrase: pin,
      saltHex: salt,
      iterations: PIN_PBKDF2_ITERATIONS,
      keyLengthBytes: 32,
    });
    return `pbkdf2_sha256:${PIN_PBKDF2_ITERATIONS}:${salt}:${derived}`;
  },

  verifyPin(pin: string, storedHash: string): boolean {
    const parts = storedHash.split(':');
    if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') {
      return false;
    }
    const iter = Number(parts[1]);
    const salt = parts[2];
    const expected = parts[3];
    if (!Number.isSafeInteger(iter) || iter < 10_000 || !salt || !expected) return false;
    const actual = deriveKeyPbkdf2Sha256({
      passphrase: pin,
      saltHex: salt,
      iterations: iter,
      keyLengthBytes: 32,
    });
    return constantTimeEqualHex(actual, expected);
  },
};
