import { useState } from "react";
import type { FormEvent } from "react";
import NeoButton from "../../../components/NeoButton";
import plusIcon from "../../../icons/plus.svg";
import type { ActionResult, RegisterClientInput } from "../utils/fiadoTypes";
import { sanitizePhoneInput } from "../utils/fiadoValidation";

interface RegisterClientCardProps {
  onRegister: (input: RegisterClientInput) => Promise<ActionResult>;
}

function RegisterClientCard({ onRegister }: RegisterClientCardProps) {
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [creditLimitText, setCreditLimitText] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isSubmitting) return;

    setIsSubmitting(true);
    try {
      const result = await onRegister({ fullName, phone, creditLimitText });
      if (!result.ok) {
        setErrorMessage(result.errorMessage ?? "Revisa los campos.");
        return;
      }

      setFullName("");
      setPhone("");
      setCreditLimitText("");
      setErrorMessage(null);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="shrink-0 bg-white neo-border overflow-hidden text-black">
      <div className="bg-lilac border-b-3 border-black px-3.5 py-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold tracking-tight">
          Registrar cliente
        </h2>
        {errorMessage && (
          <span
            role="alert"
            className="bg-pink-neo neo-border-sm px-1.5 py-0.5 font-mono text-[9px] font-bold truncate"
          >
            {errorMessage}
          </span>
        )}
      </div>

      <form onSubmit={(event) => void handleSubmit(event)} className="p-3 flex flex-col gap-2">
        <input
          type="text"
          aria-label="Nombre completo"
          value={fullName}
          onChange={(event) => {
            setFullName(event.target.value);
            if (errorMessage) setErrorMessage(null);
          }}
          placeholder="Nombre completo"
          className="w-full px-3 py-2 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
        />

        <input
          type="tel"
          inputMode="numeric"
          aria-label="Teléfono 10 dígitos"
          value={phone}
          onChange={(event) => {
            setPhone(sanitizePhoneInput(event.target.value));
            if (errorMessage) setErrorMessage(null);
          }}
          placeholder="Teléfono 10 dígitos"
          className="w-full px-3 py-2 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
        />

        <input
          type="text"
          inputMode="decimal"
          aria-label="Límite crédito MXN"
          value={creditLimitText}
          onChange={(event) => {
            setCreditLimitText(event.target.value);
            if (errorMessage) setErrorMessage(null);
          }}
          placeholder="Límite crédito MXN (ej. 2000.00)"
          className="w-full px-3 py-2 bg-surface neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none focus:bg-white"
        />

        <NeoButton
          type="submit"
          disabled={isSubmitting}
          className="mt-0.5 w-full py-2.5 px-4 flex items-center justify-center gap-2 bg-blue-neo font-mono text-xs font-bold uppercase tracking-wide"
        >
          <img src={plusIcon} alt="" aria-hidden="true" className="size-3 object-contain" />
          {isSubmitting ? "Guardando..." : "Guardar Cliente"}
        </NeoButton>
      </form>
    </section>
  );
}

export default RegisterClientCard;
