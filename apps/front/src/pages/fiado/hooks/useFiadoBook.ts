import { useEffect, useState } from "react";
import { useAuth } from "../../../context/authContext";
import { useCashMovements } from "../../../context/cashMovementsContext";
import {
  centsToPesos,
  generateIdempotencyKey,
  getOrCreateDeviceId,
  pesosToCents,
} from "../../../services/apiConfig";
import { getApiErrorMessage } from "../../../services/httpClient";
import {
  fetchStoreRestoreSnapshot,
  sendSyncMutationWithRecovery,
} from "../../../services/syncApi";
import type {
  ActionResult,
  FiadoClient,
  RegisterClientInput,
} from "../utils/fiadoTypes";
import {
  isValidPhone,
  parsePositiveAmount,
  sanitizePhoneInput,
} from "../utils/fiadoValidation";

const FIADO_STORAGE_KEY = "pinocchio_fiado_clients";

function readStoredClients(): FiadoClient[] {
  try {
    const raw = window.localStorage.getItem(FIADO_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FiadoClient[]) : [];
  } catch {
    return [];
  }
}

export function useFiadoBook() {
  const { token, storeId, claims } = useAuth();
  const { ensureOpenCashSession, registerDirectSale } = useCashMovements();
  const isOwner = claims?.role === "OWNER";
  const [clients, setClients] = useState<FiadoClient[]>(() => readStoredClients());
  const [partialPaymentText, setPartialPaymentText] = useState("");
  const [paymentError, setPaymentError] = useState<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(FIADO_STORAGE_KEY, JSON.stringify(clients));
    } catch {
      // Sin acceso a almacenamiento local
    }
  }, [clients]);

  // Hidrata clientes y cuentas por cobrar abiertas desde /restore cuando inicia sesión OWNER
  useEffect(() => {
    if (!token || !storeId || !isOwner) return;

    const controller = new AbortController();

    fetchStoreRestoreSnapshot(token, storeId, { limit: 200, signal: controller.signal })
      .then((snapshot) => {
        if (!Array.isArray(snapshot.customers)) return;

        const openReceivableByCustomer = new Map<
          string,
          { receivableId: string; balanceCents: number }
        >();

        if (Array.isArray(snapshot.receivables)) {
          for (const rec of snapshot.receivables) {
            const status = String(rec.status ?? "").toUpperCase();
            if (status === "PAID" || status === "CANCELLED") continue;
            const customerId = String(rec.customer_id ?? rec.customerId ?? "");
            const receivableId = String(rec.id ?? "");
            const balanceCents = Number(rec.balance_cents ?? rec.balanceCents ?? 0);
            if (customerId && receivableId && balanceCents > 0) {
              openReceivableByCustomer.set(customerId, {
                receivableId,
                balanceCents,
              });
            }
          }
        }

        setClients(
          snapshot.customers.map((row, index) => {
            const id = String(row.id ?? `cus-${index}`);
            const openRec = openReceivableByCustomer.get(id);
            const limitCents = Number(
              row.credit_limit_cents ?? row.creditLimitCents ?? 0,
            );

            return {
              id,
              fullName: String(row.full_name ?? row.fullName ?? ""),
              phone: String(row.phone ?? ""),
              creditLimit: centsToPesos(Number.isFinite(limitCents) ? limitCents : 0),
              balance: openRec ? centsToPesos(openRec.balanceCents) : 0,
              activeReceivableId: openRec?.receivableId ?? null,
            };
          }),
        );
      })
      .catch(() => {
        // Conserva estado local si falla la hidratación
      });

    return () => controller.abort();
  }, [isOwner, storeId, token]);

  async function registerClient(input: RegisterClientInput): Promise<ActionResult> {
    const trimmedName = input.fullName.trim();
    if (!trimmedName) {
      return { ok: false, errorMessage: "Ingresa el nombre completo." };
    }

    const cleanPhone = sanitizePhoneInput(input.phone);
    if (!isValidPhone(cleanPhone)) {
      return { ok: false, errorMessage: "El teléfono debe tener 10 dígitos." };
    }

    const parsedLimit = parsePositiveAmount(input.creditLimitText);
    if (parsedLimit === null) {
      return { ok: false, errorMessage: "Ingresa un límite de crédito válido." };
    }

    const clientId = generateIdempotencyKey("cus");
    const nowIso = new Date().toISOString();

    if (token && storeId) {
      try {
        await sendSyncMutationWithRecovery(
          token,
          {
            storeId,
            deviceId: getOrCreateDeviceId(),
            eventType: "CUSTOMER_REGISTERED",
            idempotencyKey: clientId,
            payloadJson: JSON.stringify({
              customer: {
                id: clientId,
                fullName: trimmedName,
                phone: cleanPhone,
                creditLimitCents: pesosToCents(parsedLimit),
                createdAt: nowIso,
              },
            }),
          },
          { isOwner },
        );
      } catch (error) {
        return {
          ok: false,
          errorMessage: getApiErrorMessage(error, "No se pudo guardar el cliente."),
        };
      }
    }

    const newClient: FiadoClient = {
      id: clientId,
      fullName: trimmedName,
      phone: cleanPhone,
      creditLimit: parsedLimit,
      balance: 0,
      activeReceivableId: null,
    };

    setClients((current) => [newClient, ...current]);
    return { ok: true };
  }

  async function applyPaymentToClient(clientId: string): Promise<ActionResult> {
    setPaymentError(null);

    const hasPartialValue = partialPaymentText.trim().length > 0;
    const partialAmount = hasPartialValue
      ? parsePositiveAmount(partialPaymentText)
      : null;

    if (hasPartialValue && partialAmount === null) {
      const msg = "Monto de abono parcial inválido.";
      setPaymentError(msg);
      return { ok: false, errorMessage: msg };
    }

    const targetClient = clients.find((client) => client.id === clientId);
    if (!targetClient || targetClient.balance <= 0) {
      return { ok: false, errorMessage: "El cliente no tiene saldo pendiente." };
    }

    const appliedAmount =
      partialAmount === null ? targetClient.balance : partialAmount;

    if (appliedAmount > targetClient.balance) {
      const msg = "El abono supera el saldo pendiente del cliente.";
      setPaymentError(msg);
      return { ok: false, errorMessage: msg };
    }

    if (token && storeId && claims?.userId) {
      if (!targetClient.activeReceivableId) {
        const msg = "No se encontró el folio de cuenta por cobrar (receivableId).";
        setPaymentError(msg);
        return { ok: false, errorMessage: msg };
      }

      try {
        const cashSessionId = await ensureOpenCashSession();
        const nowIso = new Date().toISOString();

        await sendSyncMutationWithRecovery(
          token,
          {
            storeId,
            deviceId: getOrCreateDeviceId(),
            eventType: "RECEIVABLE_PAYMENT_APPLIED",
            idempotencyKey: generateIdempotencyKey("abono"),
            payloadJson: JSON.stringify({
              receivableId: targetClient.activeReceivableId,
              amountCents: pesosToCents(appliedAmount),
              method: "CASH",
              employeeId: claims.userId,
              cashSessionId,
              createdAt: nowIso,
            }),
          },
          { isOwner },
        );
      } catch (error) {
        const msg = getApiErrorMessage(error, "No se pudo registrar el abono.");
        setPaymentError(msg);
        return { ok: false, errorMessage: msg };
      }
    }

    setClients((current) =>
      current.map((client) => {
        if (client.id !== clientId) return client;

        const nextBalance = Math.max(
          0,
          Math.round((client.balance - appliedAmount) * 100) / 100,
        );

        return {
          ...client,
          balance: nextBalance,
          activeReceivableId: nextBalance === 0 ? null : client.activeReceivableId,
        };
      }),
    );

    registerDirectSale({ amount: appliedAmount, method: "EFECTIVO" });

    if (hasPartialValue) {
      setPartialPaymentText("");
    }

    return { ok: true };
  }

  function addDebtToClient(clientId: string): ActionResult {
    const client = clients.find((c) => c.id === clientId);
    if (!client) {
      return { ok: false, errorMessage: "Cliente no encontrado." };
    }

    const parsedAmount = parsePositiveAmount(partialPaymentText);
    if (parsedAmount === null) {
      const message = "Ingresa arriba el monto MXN a fiar.";
      setPaymentError(message);
      return { ok: false, errorMessage: message };
    }

    const nextBalance = Math.round((client.balance + parsedAmount) * 100) / 100;
    if (nextBalance > client.creditLimit) {
      const message = `Excede el límite de crédito ($${client.creditLimit.toFixed(2)} MXN).`;
      setPaymentError(message);
      return { ok: false, errorMessage: message };
    }

    setPaymentError(null);
    setClients((current) =>
      current.map((c) => (c.id === clientId ? { ...c, balance: nextBalance } : c)),
    );
    setPartialPaymentText("");
    return { ok: true };
  }

  return {
    clients,
    partialPaymentText,
    paymentError,
    setPartialPaymentText: (value: string) => {
      setPartialPaymentText(value);
      if (paymentError) setPaymentError(null);
    },
    registerClient,
    addDebtToClient,
    applyPaymentToClient,
  };
}
