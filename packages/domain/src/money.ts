/**
 * Integer minor-unit (centavos) monetary primitives.
 * Floating-point arithmetic is strictly forbidden for money.
 * 1 MXN = 100 centavos. Quantities use integer thousandths (qtyMilli: 1000 = 1.000 unit).
 */

export type Cents = number;
export type QtyMilli = number;

export class MonetaryInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MonetaryInvariantError';
  }
}

export function assertIntCents(value: number, fieldName: string): Cents {
  if (!Number.isSafeInteger(value)) {
    throw new MonetaryInvariantError(
      `${fieldName} must be a safe integer in centavos; received ${String(value)}`,
    );
  }
  return value;
}

export function assertNonNegativeCents(value: number, fieldName: string): Cents {
  assertIntCents(value, fieldName);
  if (value < 0) {
    throw new MonetaryInvariantError(
      `${fieldName} must be >= 0 centavos; received ${value}`,
    );
  }
  return value;
}

export function assertPositiveCents(value: number, fieldName: string): Cents {
  assertIntCents(value, fieldName);
  if (value <= 0) {
    throw new MonetaryInvariantError(
      `${fieldName} must be > 0 centavos; received ${value}`,
    );
  }
  return value;
}

export function assertPositiveQtyMilli(value: number, fieldName: string): QtyMilli {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new MonetaryInvariantError(
      `${fieldName} must be a positive integer in thousandths (1000 = 1 unit); received ${String(value)}`,
    );
  }
  return value;
}

/**
 * Exact integer line calculation using BigInt intermediate to prevent overflow
 * and rounding half-up deterministically without floating-point drift.
 */
export function computeLineCents(unitPriceCents: Cents, qtyMilli: QtyMilli): Cents {
  assertIntCents(unitPriceCents, 'unitPriceCents');
  if (!Number.isSafeInteger(qtyMilli)) {
    throw new MonetaryInvariantError(`qtyMilli must be a safe integer; received ${String(qtyMilli)}`);
  }
  const numerator = BigInt(unitPriceCents) * BigInt(qtyMilli);
  const sign = numerator < 0n ? -1n : 1n;
  const absNum = numerator < 0n ? -numerator : numerator;
  const rounded = (absNum + 500n) / 1000n;
  const result = Number(sign * rounded);
  if (!Number.isSafeInteger(result)) {
    throw new MonetaryInvariantError('Line total overflowed safe integer range');
  }
  return result;
}

/**
 * Parse a decimal MXN string (e.g. "150.50") into integer centavos without float parsing.
 */
export function parseMxnStringToCents(raw: string): Cents {
  const trimmed = raw.trim();
  const match = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) {
    throw new MonetaryInvariantError(`Invalid MXN amount string: "${raw}"`);
  }
  const neg = match[1] === '-';
  const pesos = BigInt(match[2]!);
  const fracRaw = (match[3] ?? '').padEnd(2, '0');
  const centavos = BigInt(fracRaw);
  const total = (pesos * 100n + centavos) * (neg ? -1n : 1n);
  const num = Number(total);
  return assertIntCents(num, 'parsedAmount');
}

export function formatMxn(cents: Cents): string {
  assertIntCents(cents, 'formatMxn.cents');
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const pesos = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, '0');
  return `${sign}$${pesos.toLocaleString('en-US')}.${rem} MXN`;
}
