import { useEffect, useRef, useState } from "react";
import NeoButton from "../../../components/NeoButton";
import plusIcon from "../../../icons/plus.svg";
import type {
  ExtraordinaryMovementInput,
  RegisterMovementResult,
} from "../../../utils/financeTypes";

const SUCCESS_FEEDBACK_MS = 2000;

interface ExtraordinaryMovementFormProps {
  onRegister: (
    input: ExtraordinaryMovementInput,
  ) => Promise<RegisterMovementResult>;
}

function ExtraordinaryMovementForm({
  onRegister,
}: ExtraordinaryMovementFormProps) {
  const [amountText, setAmountText] = useState("");
  const [reason, setReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const successTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current);
      }
    };
  }, []);

  function clearFeedback() {
    if (errorMessage) setErrorMessage(null);
    if (successMessage) setSuccessMessage(null);
  }

  async function handleSubmit(type: "income" | "expense") {
    if (isSubmitting) return;
    setIsSubmitting(true);

    try {
      const result = await onRegister({ type, amountText, reason });

      if (!result.ok) {
        setSuccessMessage(null);
        setErrorMessage(result.errorMessage ?? "Revisa los campos ingresados.");
        return;
      }

      setAmountText("");
      setReason("");
      setErrorMessage(null);
      setSuccessMessage(
        type === "income"
          ? result.synced
            ? "Entrada sincronizada y registrada en Historial."
            : "Entrada registrada localmente en Historial."
          : result.synced
            ? "Gasto sincronizado y registrado en Historial."
            : "Gasto registrado localmente en Historial.",
      );

      if (successTimerRef.current !== null) {
        window.clearTimeout(successTimerRef.current);
      }

      successTimerRef.current = window.setTimeout(() => {
        setSuccessMessage(null);
      }, SUCCESS_FEEDBACK_MS);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="bg-white neo-border overflow-hidden text-black">
      <div className="bg-lilac border-b-3 border-black px-4 py-3">
        <h2 className="text-base font-bold tracking-tight">
          Registrar finanza extraordinaria
        </h2>
      </div>

      <div className="p-4 flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="extraordinary-amount"
            className="font-mono text-[11px] font-bold uppercase"
          >
            Monto MXN
          </label>
          <input
            id="extraordinary-amount"
            type="text"
            inputMode="decimal"
            value={amountText}
            onChange={(event) => {
              setAmountText(event.target.value);
              clearFeedback();
            }}
            placeholder="Monto MXN (ej. 150.00)"
            className="w-full px-3 py-2.5 bg-surface neo-border-sm font-mono text-sm font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="extraordinary-reason"
            className="font-mono text-[11px] font-bold uppercase"
          >
            Motivo
          </label>
          <input
            id="extraordinary-reason"
            type="text"
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
              clearFeedback();
            }}
            placeholder="Motivo obligatorio"
            className="w-full px-3 py-2.5 bg-surface neo-border-sm font-mono text-sm font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
          />
        </div>

        {errorMessage && (
          <p
            role="alert"
            className="px-3 py-2 bg-pink-neo neo-border-sm font-mono text-[11px] font-bold"
          >
            {errorMessage}
          </p>
        )}

        {successMessage && (
          <p
            role="status"
            className="px-3 py-2 bg-blue-neo neo-border-sm font-mono text-[11px] font-bold"
          >
            {successMessage}
          </p>
        )}

        <div className="pt-1 grid grid-cols-2 gap-3">
          <NeoButton
            disabled={isSubmitting}
            onClick={() => void handleSubmit("income")}
            className="py-2.5 px-3 flex items-center justify-center gap-2 bg-blue-neo font-mono text-xs font-bold uppercase tracking-wide"
          >
            <img src={plusIcon} alt="" aria-hidden="true" className="size-3 object-contain" />
            Entrada
          </NeoButton>

          <NeoButton
            disabled={isSubmitting}
            onClick={() => void handleSubmit("expense")}
            className="py-2.5 px-3 flex items-center justify-center gap-2 bg-pink-neo font-mono text-xs font-bold uppercase tracking-wide"
          >
            <span aria-hidden="true" className="text-sm leading-none font-bold">
              −
            </span>
            Gasto
          </NeoButton>
        </div>
      </div>
    </section>
  );
}

export default ExtraordinaryMovementForm;
