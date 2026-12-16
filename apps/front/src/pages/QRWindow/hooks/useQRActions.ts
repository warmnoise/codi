import { useEffect, useRef, useState } from "react";
import { buildPaymentShareText, buildQRFileName } from "../../../utils/formatPayment";
import type { CreateQRPaymentRequest } from "../../../utils/paymentTypes";

const COPIED_FEEDBACK_MS = 1600;

interface UseQRActionsOptions {
  payment: CreateQRPaymentRequest;
  qrImageUrl: string | null;
}

export function useQRActions({ payment, qrImageUrl }: UseQRActionsOptions) {
  const [isCopied, setIsCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  function showCopiedFeedback() {
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }

    setIsCopied(true);
    copiedTimerRef.current = window.setTimeout(() => {
      setIsCopied(false);
    }, COPIED_FEEDBACK_MS);
  }

  async function copyReference() {
    if (!navigator.clipboard) return;

    try {
      await navigator.clipboard.writeText(payment.transactionId);
      showCopiedFeedback();
    } catch {
      // El navegador puede rechazar el portapapeles sin contexto seguro (HTTPS)
    }
  }

  function saveQR() {
    if (!qrImageUrl) return;

    const downloadLink = document.createElement("a");
    downloadLink.href = qrImageUrl;
    downloadLink.download = buildQRFileName(payment.transactionId, qrImageUrl);
    downloadLink.click();
  }

  async function sharePayment() {
    const shareText = buildPaymentShareText(payment);

    if (navigator.share) {
      try {
        await navigator.share({
          title: "Cobro digital CoDi",
          text: shareText,
        });
        return;
      } catch {
        // El usuario canceló la hoja de compartir o el dispositivo no lo permitió
        return;
      }
    }

    if (!navigator.clipboard) return;

    try {
      await navigator.clipboard.writeText(shareText);
      showCopiedFeedback();
    } catch {
      // Sin acceso al portapapeles
    }
  }

  return {
    isCopied,
    copyReference,
    saveQR,
    sharePayment,
  };
}
