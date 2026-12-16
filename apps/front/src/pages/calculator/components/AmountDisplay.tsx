interface AmountDisplayProps {
  formattedAmount: string;
  isLimitReached: boolean;
}

function getAmountSizeClass(formattedAmount: string): string {
  if (formattedAmount.length >= 10) return "text-3xl";
  if (formattedAmount.length >= 8) return "text-4xl";
  return "text-5xl";
}

function AmountDisplay({ formattedAmount, isLimitReached }: AmountDisplayProps) {
  const amountSizeClass = getAmountSizeClass(formattedAmount);

  return (
    <div
      className={`shrink-0 p-5 flex flex-col gap-4 neo-border bg-lilac ${
        isLimitReached ? "animate-shake" : ""
      }`.trim()}
    >
      <div className="flex items-center justify-between text-xs">
        <span className={isLimitReached ? "text-lilac-dark" : ""}>
          {isLimitReached ? "MÁXIMO $1,000,000" : "MONTO A COBRAR"}
        </span>
        <span className="px-2 py-1 neo-border-sm bg-blue-neo">MXN</span>
      </div>

      <div className={`h-12 flex items-baseline justify-between gap-2 ${amountSizeClass}`}>
        <span aria-hidden="true">$</span>
        <output aria-live="polite" className="tabular-nums">
          {formattedAmount}
        </output>
      </div>
    </div>
  );
}

export default AmountDisplay;
