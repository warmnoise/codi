import { useEffect, useState } from "react";
import { useAuth } from "../../../context/authContext";
import { generateIdempotencyKey, pesosToCents } from "../../../services/apiConfig";
import { getApiErrorMessage } from "../../../services/httpClient";
import {
  IS_DIRECT_PEY_QR_ENABLED,
  createCodiQrPayment,
  createDirectPeyCodiQr,
  getPaymentIntentStatus,
  type PaymentIntentLookupResponse,
} from "../../../services/paymentsApi";
import { resolveQrImageUrl } from "../../../utils/qrCodeSvg";

const POLL_INTERVAL_MS = 3000;

export type PaymentLiveOutcome = "pending" | "processing" | "approved" | "rejected";

interface UsePaymentQROptions {
  amount: number;
  concept: string;
  initialTransactionId: string;
  idempotencyKey?: string;
}

interface UsePaymentQRResult {
  qrImageUrl: string | null;
  paymentIntentId: string | null;
  transactionId: string;
  isLoading: boolean;
  errorMessage: string | null;
  requiresAuth: boolean;
  outcome: PaymentLiveOutcome;
}

interface PaymentRequestState {
  requestKey: string;
  qrImageUrl: string | null;
  paymentIntentId: string | null;
  transactionId: string | null;
  errorMessage: string | null;
  outcome: PaymentLiveOutcome;
}

function classifyPaymentStatus(
  lookup: Pick<PaymentIntentLookupResponse, "status" | "displayStatus">,
): PaymentLiveOutcome {
  if (
    lookup.displayStatus === "PAID" ||
    lookup.displayStatus === "ADDITIONAL_PAYMENT_REVIEW" ||
    lookup.status === "CONFIRMED"
  ) {
    return "approved";
  }

  if (
    lookup.displayStatus === "ERROR" ||
    lookup.displayStatus === "EXPIRED" ||
    lookup.status === "FAILED" ||
    lookup.status === "EXPIRED"
  ) {
    return "rejected";
  }

  if (lookup.status === "PROCESSING") {
    return "processing";
  }

  return "pending";
}

export function usePaymentQR({
  amount,
  concept,
  initialTransactionId,
  idempotencyKey,
}: UsePaymentQROptions): UsePaymentQRResult {
  const { token, storeId, isRestoringSession } = useAuth();
  const [fallbackKey] = useState(() => generateIdempotencyKey("qr"));
  const effectiveIdempotencyKey = idempotencyKey ?? fallbackKey;

  const useDirectPey = IS_DIRECT_PEY_QR_ENABLED && !(token && storeId);
  const canRequestQr = useDirectPey
    ? amount > 0
    : !isRestoringSession && Boolean(token && storeId) && amount > 0;
  const requestKey = `${useDirectPey ? "direct" : storeId ?? ""}:${amount}:${concept}:${effectiveIdempotencyKey}`;

  const [requestState, setRequestState] = useState<PaymentRequestState | null>(null);

  // 1. Solicitar la creación del QR CoDi (directo a pey.mx o vía backend)
  useEffect(() => {
    if (!canRequestQr) return;
    if (!useDirectPey && (!token || !storeId)) return;

    const controller = new AbortController();

    const qrPromise = useDirectPey
      ? createDirectPeyCodiQr(
          {
            amountCents: pesosToCents(amount),
            concept,
          },
          controller.signal,
        )
      : createCodiQrPayment(
          token!,
          {
            storeId: storeId!,
            amountCents: pesosToCents(amount),
            concept,
            idempotencyKey: effectiveIdempotencyKey,
          },
          controller.signal,
        );

    qrPromise
      .then((response) => {
        const rawQr = response.qrString ?? response.qrPayload;
        if (!rawQr) {
          setRequestState({
            requestKey,
            qrImageUrl: null,
            paymentIntentId: response.paymentIntentId,
            transactionId: response.numRef ?? response.codiQrId ?? response.paymentIntentId,
            errorMessage: "El backend no devolvió un código QR válido.",
            outcome: "pending",
          });
          return;
        }

        const initialOutcome: PaymentLiveOutcome =
          response.status === "CONFIRMED"
            ? "approved"
            : response.status === "PROCESSING"
              ? "processing"
              : response.status === "FAILED" || response.status === "EXPIRED"
                ? "rejected"
                : "pending";

        setRequestState({
          requestKey,
          qrImageUrl: resolveQrImageUrl(rawQr),
          paymentIntentId: response.paymentIntentId,
          transactionId: response.numRef ?? response.codiQrId ?? response.paymentIntentId,
          errorMessage: null,
          outcome: initialOutcome,
        });
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }

        setRequestState({
          requestKey,
          qrImageUrl: null,
          paymentIntentId: null,
          transactionId: null,
          errorMessage: getApiErrorMessage(
            error,
            "No se pudo generar el código QR CoDi.",
          ),
          outcome: "pending",
        });
      });

    return () => controller.abort();
  }, [amount, canRequestQr, concept, effectiveIdempotencyKey, requestKey, storeId, token, useDirectPey]);

  const activeState =
    requestState?.requestKey === requestKey ? requestState : null;
  const activeIntentId = activeState?.paymentIntentId ?? null;
  const activeOutcome = activeState?.outcome ?? "pending";

  // 2. Consultar periódicamente el estado del intento mientras siga pendiente
  useEffect(() => {
    if (!token || !activeIntentId || activeOutcome !== "pending") return;

    const currentToken = token;
    const currentIntentId = activeIntentId;
    let activeController: AbortController | null = null;

    async function checkPaymentStatus() {
      activeController?.abort();
      activeController = new AbortController();

      try {
        const lookup = await getPaymentIntentStatus(
          currentToken,
          currentIntentId,
          activeController.signal,
        );
        const nextOutcome = classifyPaymentStatus(lookup);
        if (nextOutcome !== "pending") {
          setRequestState((prev) =>
            prev && prev.requestKey === requestKey
              ? { ...prev, outcome: nextOutcome }
              : prev,
          );
        }
      } catch {
        // Error temporal de red: se reintentará en el siguiente ciclo
      }
    }

    const intervalId = window.setInterval(() => {
      void checkPaymentStatus();
    }, POLL_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
      activeController?.abort();
    };
  }, [activeIntentId, activeOutcome, requestKey, token]);

  const requiresAuth = !useDirectPey && !isRestoringSession && (!token || !storeId);
  const isLoading = (!useDirectPey && isRestoringSession) || (canRequestQr && activeState === null);

  let errorMessage = activeState?.errorMessage ?? null;
  if (requiresAuth) {
    errorMessage = "Inicia sesión para generar el QR CoDi.";
  } else if (!isRestoringSession && amount <= 0) {
    errorMessage = "El monto a cobrar debe ser mayor a $0.";
  }

  return {
    qrImageUrl: activeState?.qrImageUrl ?? null,
    paymentIntentId: activeIntentId,
    transactionId: activeState?.transactionId ?? initialTransactionId,
    isLoading,
    errorMessage,
    requiresAuth,
    outcome: activeOutcome,
  };
}
