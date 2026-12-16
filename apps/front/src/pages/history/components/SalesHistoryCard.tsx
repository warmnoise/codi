import { formatCurrencyMXN } from "../../../utils/financeCalculations";
import type { SaleRecord } from "../../../utils/financeTypes";

interface SalesHistoryCardProps {
  sales: readonly SaleRecord[];
}

function SalesHistoryCard({ sales }: SalesHistoryCardProps) {
  return (
    <section className="shrink-0 bg-white neo-border overflow-hidden text-black">
      <div className="bg-lilac border-b-3 border-black px-3.5 py-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold tracking-tight">
          Ventas registradas
        </h2>
        <span className="shrink-0 bg-white neo-border-sm px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums">
          {sales.length}
        </span>
      </div>

      {sales.length === 0 ? (
        <div className="px-4 py-6 text-center">
          <p className="font-mono text-xs font-bold text-black/60">
            Aún no hay ventas registradas.
          </p>
        </div>
      ) : (
        <ul className="max-h-36 overflow-y-auto divide-y-2 divide-dashed divide-lilac-light">
          {sales.map((sale) => (
            <li
              key={sale.id}
              className="px-3.5 py-2.5 flex items-center justify-between gap-3"
            >
              <div className="min-w-0 flex flex-col gap-0.5">
                <span className="text-xs font-bold truncate">
                  {sale.id}
                </span>
                <span className="font-mono text-[10px] uppercase text-black/70">
                  {sale.status}
                </span>
              </div>
              <span className="shrink-0 font-mono text-xs font-bold tabular-nums">
                {formatCurrencyMXN(sale.total)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default SalesHistoryCard;
