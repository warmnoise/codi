import type { ReactNode } from "react";
import { formatPaymentAmount } from "../utils/formatPayment";

interface TotalToPayProps {
  amount: number;
  currency?: string;
  title?: string;
  subtitle?: string;
  bgClassName?: string;
  children?: ReactNode;
}

function getAmountSizeClass(formattedAmount: string): string {
  if (formattedAmount.length >= 10) return "text-3xl";
  if (formattedAmount.length >= 8) return "text-4xl";
  return "text-5xl";
}

function TotalToPay({
  amount,
  currency = "MXN",
  title = "TOTAL A PAGAR",
  subtitle = "PAGO DIGITAL VÍA CODI",
  bgClassName = "bg-blue-neo",
  children,
}: TotalToPayProps) {
  const formattedAmount = formatPaymentAmount(amount);
  const amountSizeClass = getAmountSizeClass(formattedAmount);

  return (
    <header className={`shrink-0 ${bgClassName} px-5 pt-5 pb-4 flex flex-col text-black`}>
      <span className="text-base font-bold tracking-tight uppercase">
        {title}
      </span>

      <div className="mt-2.5 flex items-baseline justify-center gap-1.5">
        <output className={`${amountSizeClass} font-bold leading-none tabular-nums`}>
          ${formattedAmount}
        </output>
        <span className="text-sm font-bold uppercase">
          {currency}
        </span>
      </div>

      <span className="mt-2.5 self-end font-mono text-[11px] font-bold tracking-wide uppercase">
        {subtitle}
      </span>

      {children}
    </header>
  );
}

export default TotalToPay;
