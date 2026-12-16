import { useEffect, useRef, useState } from "react";
import { buildPaymentShareText } from "../../../utils/formatPayment";
import type { CreateQRPaymentRequest } from "../../../utils/paymentTypes";
import { buildReceiptSvgDataUrl } from "../utils/buildReceiptSvg";

const FEEDBACK_DURATION_MS = 1600;

interface UseReceiptActionsOptions {
  payment: CreateQRPaymentRequest;
  taxesLabel: string;
}

export function useReceiptActions({
  payment,
  taxesLabel,
}: UseReceiptActionsOptions) {
  const [isSharedFallbackCopied, setIsSharedFallbackCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  function showCopiedFallbackFeedback() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }

    setIsSharedFallbackCopied(true);
    timerRef.current = window.setTimeout(() => {
      setIsSharedFallbackCopied(false);
    }, FEEDBACK_DURATION_MS);
  }

  async function shareReceipt() {
    const receiptText = `¡Pago recibido!\n${buildPaymentShareText(payment)}`;

    if (navigator.share) {
      try {
        await navigator.share({
          title: "Comprobante de pago CoDi",
          text: receiptText,
        });
        return;
      } catch {
        return;
      }
    }

    if (!navigator.clipboard) return;

    try {
      await navigator.clipboard.writeText(receiptText);
      showCopiedFallbackFeedback();
    } catch {
      // Sin acceso al portapapeles
    }
  }

  function saveReceipt() {
    const receiptUrl = buildReceiptSvgDataUrl(payment, taxesLabel);
    const downloadLink = document.createElement("a");
    downloadLink.href = receiptUrl;
    downloadLink.download = `comprobante-${payment.transactionId}.svg`;
    downloadLink.click();
  }

  return {
    isSharedFallbackCopied,
    shareReceipt,
    saveReceipt,
  };
}
