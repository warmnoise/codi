import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  centsToPesos,
  generateIdempotencyKey,
  getOrCreateDeviceId,
  pesosToCents,
} from "../services/apiConfig";
import { getApiErrorMessage } from "../services/httpClient";
import {
  fetchStoreRestoreSnapshot,
  sendSyncMutationWithRecovery,
} from "../services/syncApi";
import {
  INITIAL_MOVEMENTS,
  buildMonthlyFinancesCsv,
  calculateFinancialSummary,
  parseMovementAmount,
} from "../utils/financeCalculations";
import type {
  CashMovement,
  CashMovementType,
  ExtraordinaryMovementInput,
  RegisterMovementResult,
  SaleRecord,
} from "../utils/financeTypes";
import { useAuth } from "./authContext";
import { CashMovementsContext } from "./cashMovementsContext";

function mapServerMovementType(rawType: unknown): CashMovementType {
  const value = String(rawType ?? "").toUpperCase();
  if (value.includes("OPEN")) return "opening";
  if (value.includes("EXPENSE") || value.includes("WITHDRAW") || value.includes("REFUND")) {
    return "expense";
  }
  return "income";
}

function parseSnapshotMovements(
  rows: Record<string, unknown>[] | undefined,
): CashMovement[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  return rows
    .map((row, index) => {
      const amountCents = Number(row.amount_cents ?? row.amountCents ?? 0);
      const code = String(row.type ?? row.code ?? "MOVEMENT");
      return {
        id: String(row.id ?? `srv-mov-${index}`),
        code,
        type: mapServerMovementType(code),
        reason: String(row.reason ?? row.note ?? code),
        amount: Math.abs(centsToPesos(Number.isFinite(amountCents) ? amountCents : 0)),
      };
    })
    .reverse();
}

function parseSnapshotSales(
  rows: Record<string, unknown>[] | undefined,
): SaleRecord[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  return rows
    .map((row, index) => {
      const totalCents = Number(row.total_cents ?? row.totalCents ?? 0);
      return {
        id: String(row.id ?? `sale-${index}`),
        total: centsToPesos(Number.isFinite(totalCents) ? totalCents : 0),
        status: String(row.status ?? "FULLY_PAID"),
        createdAt: typeof row.created_at === "string" ? row.created_at : undefined,
      };
    })
    .reverse();
}

function findOpenCashSessionId(
  rows: Record<string, unknown>[] | undefined,
): string | null {
  if (!Array.isArray(rows)) return null;

  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row && String(row.status ?? "").toUpperCase() === "OPEN" && typeof row.id === "string") {
      return row.id;
    }
  }

  return null;
}

const MOVEMENTS_STORAGE_KEY = "pinocchio_movements";
const SALES_STORAGE_KEY = "pinocchio_sales";

function readStoredArray<T>(key: string, fallback: readonly T[]): T[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [...fallback];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? (parsed as T[]) : [...fallback];
  } catch {
    return [...fallback];
  }
}

export function CashMovementsProvider({ children }: { children: ReactNode }) {
  const { token, storeId, claims } = useAuth();
  const isOwner = claims?.role === "OWNER";
  const [movements, setMovements] = useState<CashMovement[]>(() =>
    readStoredArray<CashMovement>(MOVEMENTS_STORAGE_KEY, INITIAL_MOVEMENTS),
  );
  const [sales, setSales] = useState<SaleRecord[]>(() =>
    readStoredArray<SaleRecord>(SALES_STORAGE_KEY, []),
  );
  const [activeCashSessionId, setActiveCashSessionId] = useState<string | null>(null);
  const cashSessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(MOVEMENTS_STORAGE_KEY, JSON.stringify(movements));
    } catch {
      // Sin acceso a almacenamiento local
    }
  }, [movements]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SALES_STORAGE_KEY, JSON.stringify(sales));
    } catch {
      // Sin acceso a almacenamiento local
    }
  }, [sales]);

  // Si hay sesión OWNER, hidrata movimientos, ventas y sesión de caja abierta desde /restore
  useEffect(() => {
    if (!token || !storeId || !isOwner) return;

    const controller = new AbortController();

    fetchStoreRestoreSnapshot(token, storeId, { limit: 200, signal: controller.signal })
      .then((snapshot) => {
        const openSessionId = findOpenCashSessionId(snapshot.cashSessions);
        if (openSessionId) {
          cashSessionIdRef.current = openSessionId;
          setActiveCashSessionId(openSessionId);
        }

        const restoredMovements = parseSnapshotMovements(snapshot.cashMovements);
        const restoredSales = parseSnapshotSales(snapshot.sales);

        if (restoredMovements.length > 0) {
          setMovements(restoredMovements);
        }
        if (restoredSales.length > 0) {
          setSales(restoredSales);
        }
      })
      .catch(() => {
        // Conserva el estado local si el servidor no responde
      });

    return () => controller.abort();
  }, [isOwner, storeId, token]);

  const summary = useMemo(
    () => calculateFinancialSummary(movements),
    [movements],
  );

  async function ensureOpenCashSession(): Promise<string | null> {
    if (cashSessionIdRef.current) {
      return cashSessionIdRef.current;
    }

    if (!token || !storeId || !claims?.userId) {
      return null;
    }

    const sessionId = generateIdempotencyKey("cs");
    const openedAt = new Date().toISOString();

    await sendSyncMutationWithRecovery(
      token,
      {
        storeId,
        deviceId: getOrCreateDeviceId(),
        eventType: "CASH_SESSION_OPENED",
        idempotencyKey: `open_${sessionId}`,
        payloadJson: JSON.stringify({
          cashSession: {
            id: sessionId,
            openedByEmployeeId: claims.userId,
            openingFloatCents: 0,
            openedAt,
          },
        }),
      },
      { isOwner },
    );

    cashSessionIdRef.current = sessionId;
    setActiveCashSessionId(sessionId);
    return sessionId;
  }

  async function registerExtraordinaryMovement(
    input: ExtraordinaryMovementInput,
  ): Promise<RegisterMovementResult> {
    const parsedAmount = parseMovementAmount(input.amountText);
    if (parsedAmount === null) {
      return {
        ok: false,
        errorMessage: "Ingresa un monto válido mayor a $0.",
      };
    }

    const trimmedReason = input.reason.trim();
    if (!trimmedReason) {
      return {
        ok: false,
        errorMessage: "El motivo es obligatorio.",
      };
    }

    const movementId = generateIdempotencyKey("cm");
    const eventType = input.type === "income" ? "CASH_ENTRY" : "EXPENSE";
    const positiveCents = pesosToCents(parsedAmount);
    const signedCents = input.type === "income" ? positiveCents : -positiveCents;
    const nowIso = new Date().toISOString();

    let synced = false;
    if (token && storeId && claims?.userId) {
      try {
        const cashSessionId = await ensureOpenCashSession();
        if (!cashSessionId) {
          return {
            ok: false,
            errorMessage: "No se pudo abrir la sesión de caja en el servidor.",
          };
        }

        await sendSyncMutationWithRecovery(
          token,
          {
            storeId,
            deviceId: getOrCreateDeviceId(),
            eventType,
            idempotencyKey: movementId,
            payloadJson: JSON.stringify({
              cashMovement: {
                id: movementId,
                cashSessionId,
                storeId,
                employeeId: claims.userId,
                type: eventType,
                amountCents: signedCents,
                currency: "MXN",
                reason: trimmedReason,
                referenceId: movementId,
                idempotencyKey: movementId,
                createdAt: nowIso,
              },
            }),
          },
          { isOwner },
        );
        synced = true;
      } catch (error) {
        return {
          ok: false,
          errorMessage: getApiErrorMessage(
            error,
            "No se pudo sincronizar el movimiento con el servidor.",
          ),
        };
      }
    }

    const newMovement: CashMovement = {
      id: movementId,
      code: eventType,
      type: input.type,
      reason: trimmedReason,
      amount: parsedAmount,
    };

    setMovements((current) => [newMovement, ...current]);
    return { ok: true, synced };
  }

  function registerDirectSale(input: {
    amount: number;
    method: "EFECTIVO" | "TARJETA" | "CODI";
  }) {
    if (!Number.isFinite(input.amount) || input.amount <= 0) return;

    const saleId = generateIdempotencyKey("sale");
    const movementId = generateIdempotencyKey("cm");
    const nowIso = new Date().toISOString();

    const newSale: SaleRecord = {
      id: saleId,
      total: input.amount,
      status: `PAGADO (${input.method})`,
      createdAt: nowIso,
    };

    const code =
      input.method === "EFECTIVO"
        ? "CASH_SALE"
        : input.method === "TARJETA"
          ? "CARD_SALE"
          : "CODI_SALE";
    const reason =
      input.method === "EFECTIVO"
        ? "Cobro en efectivo"
        : input.method === "TARJETA"
          ? "Cobro con tarjeta"
          : "Cobro digital CoDi";

    const newMovement: CashMovement = {
      id: movementId,
      code,
      type: "income",
      reason,
      amount: input.amount,
    };

    setSales((current) => [newSale, ...current]);
    setMovements((current) => [newMovement, ...current]);
  }

  function exportMonthlyCsv() {
    const csvContent = buildMonthlyFinancesCsv(summary, movements);
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const objectUrl = URL.createObjectURL(blob);

    const downloadLink = document.createElement("a");
    downloadLink.href = objectUrl;
    downloadLink.download = "cajas-y-finanzas-mensual.csv";
    downloadLink.click();

    URL.revokeObjectURL(objectUrl);
  }

  return (
    <CashMovementsContext.Provider
      value={{
        summary,
        movements,
        sales,
        activeCashSessionId,
        ensureOpenCashSession,
        registerExtraordinaryMovement,
        registerDirectSale,
        exportMonthlyCsv,
      }}
    >
      {children}
    </CashMovementsContext.Provider>
  );
}
