interface PartialPaymentCardProps {
  value: string;
  errorMessage?: string | null;
  onChange: (value: string) => void;
}

function PartialPaymentCard({
  value,
  errorMessage,
  onChange,
}: PartialPaymentCardProps) {
  return (
    <section className="shrink-0 bg-yellow-neo neo-border p-3 flex flex-col gap-1.5 text-black">
      <label
        htmlFor="partial-payment-amount"
        className="font-mono text-[10px] font-bold leading-tight"
      >
        Abono parcial opcional (dejar vacío para liquidar saldo total)
      </label>

      <input
        id="partial-payment-amount"
        type="text"
        inputMode="decimal"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Monto abono parcial MXN (opcional)"
        className="w-full px-3 py-2 bg-white neo-border-sm font-mono text-xs font-bold placeholder:font-normal placeholder:text-black/45 focus:outline-none"
      />

      {errorMessage && (
        <p role="alert" className="font-mono text-[10px] font-bold text-lilac-dark">
          {errorMessage}
        </p>
      )}
    </section>
  );
}

export default PartialPaymentCard;
