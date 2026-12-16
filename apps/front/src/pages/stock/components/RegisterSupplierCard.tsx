import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import NeoButton from "../../../components/NeoButton";
import plusIcon from "../../../icons/plus.svg";
import type {
  CreateSupplierInput,
  StockActionResult,
} from "../utils/stockTypes";
import { sanitizeOptionalPhone } from "../utils/stockValidation";

const FEEDBACK_MS = 1800;

interface RegisterSupplierCardProps {
  onSaveSupplier: (input: CreateSupplierInput) => Promise<StockActionResult>;
}

function RegisterSupplierCard({ onSaveSupplier }: RegisterSupplierCardProps) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  function clearFeedback() {
    if (errorMessage) setErrorMessage(null);
    if (savedNotice) setSavedNotice(false);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isSubmitting) return;

    setIsSubmitting(true);
    try {
      const result = await onSaveSupplier({ name, phone });
      if (!result.ok) {
        setSavedNotice(false);
        setErrorMessage(result.errorMessage ?? "Revisa los campos.");
        return;
      }

      setName("");
      setPhone("");
      setErrorMessage(null);
      setSavedNotice(true);

      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }

      timerRef.current = window.setTimeout(() => {
        setSavedNotice(false);
      }, FEEDBACK_MS);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="shrink-0 bg-white neo-border overflow-hidden text-black">
      <div className="bg-yellow-neo border-b-3 border-black px-3.5 py-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold tracking-tight">
          Registrar proveedor
        </h2>

        {errorMessage && (
          <span
            role="alert"
            className="bg-pink-neo neo-border-sm px-1.5 py-0.5 font-mono text-[9px] font-bold truncate"
          >
            {errorMessage}
          </span>
        )}

        {savedNotice && !errorMessage && (
          <span
            role="status"
            className="bg-blue-neo neo-border-sm px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase"
          >
            Guardado
          </span>
        )}
      </div>

      <form onSubmit={(event) => void handleSubmit(event)} className="p-3 flex flex-col gap-2">
        <input
          type="text"
          aria-label="Nombre del proveedor"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            clearFeedback();
          }}
          placeholder="Nombre del proveedor"
          className="w-full px-3 py-1.5 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
        />

        <input
          type="tel"
          inputMode="numeric"
          aria-label="Teléfono opcional"
          value={phone}
          onChange={(event) => {
            setPhone(sanitizeOptionalPhone(event.target.value));
            clearFeedback();
          }}
          placeholder="Teléfono (opcional)"
          className="w-full px-3 py-1.5 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
        />

        <NeoButton
          type="submit"
          disabled={isSubmitting}
          className="mt-0.5 w-full py-2.5 px-4 flex items-center justify-center gap-2 bg-pink-neo font-mono text-xs font-bold uppercase tracking-wide"
        >
          <img src={plusIcon} alt="" aria-hidden="true" className="size-3 object-contain" />
          {isSubmitting ? "Guardando..." : "Guardar Proveedor"}
        </NeoButton>
      </form>
    </section>
  );
}

export default RegisterSupplierCard;
