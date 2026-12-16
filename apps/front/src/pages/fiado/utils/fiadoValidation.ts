export const PHONE_LENGTH = 10;

export function sanitizePhoneInput(rawPhone: string): string {
  return rawPhone.replace(/\D/g, "").slice(0, PHONE_LENGTH);
}

export function isValidPhone(phone: string): boolean {
  return phone.length === PHONE_LENGTH && /^\d{10}$/.test(phone);
}

export function parsePositiveAmount(rawAmount: string): number | null {
  const normalized = rawAmount.trim().replaceAll(",", "");
  if (!normalized) return null;

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;

  return Math.round(parsed * 100) / 100;
}

export function formatMXN(amount: number): string {
  const formatted = amount.toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return `$${formatted} MXN`;
}
