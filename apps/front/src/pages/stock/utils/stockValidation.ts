const PHONE_LENGTH = 10;

export function sanitizeOptionalPhone(rawPhone: string): string {
  return rawPhone.replace(/\D/g, "").slice(0, PHONE_LENGTH);
}

export function isValidOptionalPhone(phone: string): boolean {
  if (!phone) return true;
  return phone.length === PHONE_LENGTH && /^\d{10}$/.test(phone);
}

export function parseOptionalPrice(rawValue: string): {
  valid: boolean;
  value: number | null;
} {
  const normalized = rawValue.trim().replaceAll(",", "");
  if (!normalized) {
    return { valid: true, value: null };
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return { valid: false, value: null };
  }

  return {
    valid: true,
    value: Math.round(parsed * 100) / 100,
  };
}
