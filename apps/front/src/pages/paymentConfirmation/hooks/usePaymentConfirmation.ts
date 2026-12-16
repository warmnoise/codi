import { useEffect, useState } from "react";
import { useAuth } from "../../../context/authContext";
import { getPaymentIntentStatus } from "../../../services/paymentsApi";

const STATUS_MESSAGES = [
  "Conectando con tu banco...",
  "Validando operación CoDi...",
  "Esperando respuesta bancaria...",
] as const;

const MESSAGE_INTERVAL_MS = 3500;
const STATUS_POLL_INTERVAL_MS = 2500;

export type PaymentConfirmationStatus = "pending" | "approved" | "rejected";

interface UsePaymentConfirmationResult {
  status: PaymentConfirmationStatus;
  statusMessage: string;
}

export function usePaymentConfirmation(
  transactionId: string,
  paymentIntentId?: string,
): UsePaymentConfirmationResult {
  const { token } = useAuth();
  const [messageIndex, setMessageIndex] = useState(0);
  const [status, setStatus] = useState<PaymentConfirmationStatus>("pending");

  // Rotar mensajes de estado mientras la operación sigue pendiente
  useEffect(() => {
    if (!transactionId || status !== "pending") return;

    const intervalId = window.setInterval(() => {
      setMessageIndex((current) => (current + 1) % STATUS_MESSAGES.length);
    }, MESSAGE_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [status, transactionId]);

  // Consultar el estado real en el backend cuando existe paymentIntentId y sesión
  useEffect(() => {
    if (!token || !paymentIntentId || status !== "pending") return;

    const activeToken = token;
    const activeIntentId = paymentIntentId;
    let activeController: AbortController | null = null;

    async function pollStatus() {
      activeController?.abort();
      activeController = new AbortController();

      try {
        const lookup = await getPaymentIntentStatus(
          activeToken,
          activeIntentId,
          activeController.signal,
        );

        if (
          lookup.displayStatus === "PAID" ||
          lookup.displayStatus === "ADDITIONAL_PAYMENT_REVIEW" ||
          lookup.status === "CONFIRMED"
        ) {
          setStatus("approved");
        } else if (
          lookup.displayStatus === "ERROR" ||
          lookup.displayStatus === "EXPIRED" ||
          lookup.status === "FAILED" ||
          lookup.status === "EXPIRED"
        ) {
          setStatus("rejected");
        }
      } catch {
        // Reintentar en el próximo ciclo si falla temporalmente la red
      }
    }

    void pollStatus();
    const intervalId = window.setInterval(() => {
      void pollStatus();
    }, STATUS_POLL_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
      activeController?.abort();
    };
  }, [paymentIntentId, status, token]);

  return {
    status,
    statusMessage: STATUS_MESSAGES[messageIndex],
  };
}
