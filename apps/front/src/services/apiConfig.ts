const DEVICE_ID_STORAGE_KEY = "pinocchio_device_id";

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "")
  .trim()
  .replace(/\/$/, "");

export function pesosToCents(amountMxn: number): number {
  return Math.round(amountMxn * 100);
}

export function centsToPesos(amountCents: number): number {
  return Math.round(amountCents) / 100;
}

export function generateIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }

  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function getOrCreateDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.trim()) {
      return existing;
    }

    const created = generateIdempotencyKey("dev_web");
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return generateIdempotencyKey("dev_web");
  }
}
