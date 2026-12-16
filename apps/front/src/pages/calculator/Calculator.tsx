import { useState } from "react";
import { useNavigate } from "react-router";
import NeoButton from "../../components/NeoButton";
import { useAuth } from "../../context/authContext";
import dotsIcon from "../../icons/dots.svg";
import linkIcon from "../../icons/link.svg";
import qrIcon from "../../icons/QR.svg";
import { APP_ROUTES, type PaymentRouteState } from "../../routes/routes";
import { generateIdempotencyKey, pesosToCents } from "../../services/apiConfig";
import { getApiErrorMessage } from "../../services/httpClient";
import { createPaymentLink } from "../../services/paymentsApi";
import AmountDisplay from "./components/AmountDisplay";
import NumberButton from "./components/NumberButton";
import { useCalculatorAmount } from "./hooks/useCalculatorAmount";
import type { CalculatorKey } from "./utils/amount";

const KEYPAD_KEYS: readonly CalculatorKey[] = [
  "1", "2", "3",
  "4", "5", "6",
  "7", "8", "9",
  "C", "0", ".",
];

const KEY_ARIA_LABELS: Partial<Record<CalculatorKey, string>> = {
  C: "Borrar último dígito. Mantén presionado para limpiar todo",
  ".": "Punto decimal",
};

function Calculator() {
  const navigate = useNavigate();
  const { token, storeId } = useAuth();
  const { displayAmount, numericAmount, canCharge, isLimitReached, pressKey, clearAll } =
    useCalculatorAmount();
  const [isCreatingLink, setIsCreatingLink] = useState(false);
  const [linkFeedback, setLinkFeedback] = useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);

  function handleChargeWithQR() {
    if (!canCharge) return;

    const routeState: PaymentRouteState = {
      amount: numericAmount,
      concept: "COBRO EN TERMINAL",
      idempotencyKey: generateIdempotencyKey("qr"),
    };

    navigate(APP_ROUTES.qr, { state: routeState });
  }

  async function handleChargeWithLink() {
    if (!canCharge || isCreatingLink) return;

    if (!token || !storeId) {
      setLinkFeedback({
        kind: "error",
        text: "Inicia sesión en Equipo para generar links de cobro.",
      });
      return;
    }

    setIsCreatingLink(true);
    setLinkFeedback(null);

    try {
      const response = await createPaymentLink(token, {
        storeId,
        amountCents: pesosToCents(numericAmount),
        concept: "COBRO EN TERMINAL",
        idempotencyKey: generateIdempotencyKey("lnk"),
      });

      if (response.paymentUrl) {
        if (navigator.share) {
          try {
            await navigator.share({
              title: "Link de cobro",
              url: response.paymentUrl,
            });
          } catch {
            // Usuario canceló compartir
          }
        } else if (navigator.clipboard) {
          await navigator.clipboard.writeText(response.paymentUrl);
        }

        setLinkFeedback({
          kind: "info",
          text: `Link listo: ${response.paymentUrl}`,
        });
      }
    } catch (error) {
      setLinkFeedback({
        kind: "error",
        text: getApiErrorMessage(error, "No se pudo generar el link de cobro."),
      });
    } finally {
      setIsCreatingLink(false);
    }
  }

  return (
    <main className="flex-1 min-h-0 w-full p-4 flex flex-col gap-3 font-bold">
      <AmountDisplay
        formattedAmount={displayAmount}
        isLimitReached={isLimitReached}
      />

      {linkFeedback && (
        <p
          role={linkFeedback.kind === "error" ? "alert" : "status"}
          className={`shrink-0 px-3 py-1.5 neo-border-sm font-mono text-[10px] font-bold truncate ${
            linkFeedback.kind === "error" ? "bg-pink-neo" : "bg-yellow-neo"
          }`}
        >
          {linkFeedback.text}
        </p>
      )}

      <div className="flex-1 grid grid-cols-3 grid-rows-4 gap-2 min-h-0">
        {KEYPAD_KEYS.map((key) => (
          <NumberButton
            key={key}
            label={key}
            ariaLabel={KEY_ARIA_LABELS[key]}
            onPress={() => {
              if (linkFeedback) setLinkFeedback(null);
              pressKey(key);
            }}
            onLongPress={key === "C" ? clearAll : undefined}
          />
        ))}
      </div>

      <div className="shrink-0 grid grid-cols-2 gap-3">
        <NeoButton
          onClick={handleChargeWithQR}
          disabled={!canCharge}
          className="p-3 flex flex-col items-center justify-center gap-2 text-center text-xs bg-yellow-neo"
        >
          <img src={qrIcon} alt="" aria-hidden="true" className="size-6 object-contain" />
          COBRAR CON QR
        </NeoButton>

        <NeoButton
          onClick={() => void handleChargeWithLink()}
          disabled={!canCharge || isCreatingLink}
          className="p-3 flex flex-col items-center justify-center gap-2 text-center text-xs bg-pink-neo"
        >
          <img src={linkIcon} alt="" aria-hidden="true" className="size-6 object-contain" />
          {isCreatingLink ? "GENERANDO..." : "COBRAR CON LINK"}
        </NeoButton>

        <NeoButton className="col-span-2 px-3 py-2 flex flex-col items-center justify-center gap-1 text-center text-xs bg-blue-neo">
          <img src={dotsIcon} alt="" aria-hidden="true" className="size-6 object-contain" />
          OTROS
        </NeoButton>
      </div>
    </main>
  );
}

export default Calculator;