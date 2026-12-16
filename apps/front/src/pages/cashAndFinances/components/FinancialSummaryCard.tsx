import NeoButton from "../../../components/NeoButton";
import downloadIcon from "../../../icons/download.svg";
import {
  formatAmountCompact,
  formatCurrencyMXN,
} from "../../../utils/financeCalculations";
import type { FinancialSummary } from "../../../utils/financeTypes";

interface FinancialSummaryCardProps {
  summary: FinancialSummary;
  onExportCsv: () => void;
}

interface SummaryRow {
  label: string;
  amount: number;
}

function FinancialSummaryCard({
  summary,
  onExportCsv,
}: FinancialSummaryCardProps) {
  const detailRows: readonly SummaryRow[] = [
    { label: "Ventas Netas", amount: summary.netSales },
    { label: "Cobros Efectivos (Caja + Digital)", amount: summary.effectiveCollections },
    { label: "Cuentas por Cobrar (Fiado)", amount: summary.accountsReceivable },
    { label: "Costo Mercancía (COGS)", amount: summary.costOfGoodsSold },
    { label: "Ingresos sin Costo Conocido", amount: summary.untrackedIncome },
    { label: "Gastos Operativos", amount: summary.operatingExpenses },
  ];

  return (
    <section className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <article className="bg-blue-neo neo-border p-3.5 flex flex-col justify-between gap-2 text-black">
          <span className="font-mono text-[10px] font-bold uppercase leading-tight">
            Utilidad Operativa Estimada
          </span>
          <div className="flex items-baseline gap-1 flex-wrap">
            <output className="text-xl font-bold leading-none tabular-nums">
              {formatAmountCompact(summary.estimatedOperatingProfit)}
            </output>
            <span className="font-mono text-[10px] font-bold">MXN</span>
          </div>
        </article>

        <article className="bg-yellow-neo neo-border p-3.5 flex flex-col justify-between gap-2 text-black">
          <span className="font-mono text-[10px] font-bold uppercase leading-tight">
            Efectivo Esperado en Caja
          </span>
          <div className="flex items-baseline gap-1 flex-wrap">
            <output className="text-xl font-bold leading-none tabular-nums">
              {formatAmountCompact(summary.expectedCashInDrawer)}
            </output>
            <span className="font-mono text-[10px] font-bold">MXN</span>
          </div>
        </article>
      </div>

      <div className="bg-white neo-border overflow-hidden text-black">
        <div className="bg-lilac-light border-b-3 border-black px-4 py-2.5 flex items-center justify-between">
          <h2 className="font-mono text-xs font-bold uppercase tracking-wide">
            Desglose Financiero
          </h2>
          <span className="bg-white neo-border-sm px-1.5 py-0.5 font-mono text-[10px] font-bold">
            MXN
          </span>
        </div>

        <dl className="px-4 divide-y-2 divide-dashed divide-lilac-light">
          {detailRows.map((row) => (
            <div
              key={row.label}
              className="py-2.5 flex items-baseline justify-between gap-3"
            >
              <dt className="text-xs font-medium text-black-soft leading-snug">
                {row.label}
              </dt>
              <dd className="shrink-0 font-mono text-xs font-bold tabular-nums">
                {formatCurrencyMXN(row.amount)}
              </dd>
            </div>
          ))}
        </dl>

        <div className="p-4 pt-3 border-t-3 border-black bg-surface">
          <NeoButton
            onClick={onExportCsv}
            className="w-full py-2.5 px-4 flex items-center justify-center gap-2.5 bg-lilac font-mono text-xs font-bold uppercase tracking-wide"
          >
            <img src={downloadIcon} alt="" aria-hidden="true" className="size-3.5 object-contain" />
            Exportar CSV Mensual para Contador
          </NeoButton>
        </div>
      </div>
    </section>
  );
}

export default FinancialSummaryCard;
