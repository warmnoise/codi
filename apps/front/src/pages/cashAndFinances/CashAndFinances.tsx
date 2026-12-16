import { useCashMovements } from "../../context/cashMovementsContext";
import ExtraordinaryMovementForm from "./components/ExtraordinaryMovementForm";
import FinancialSummaryCard from "./components/FinancialSummaryCard";

function CashAndFinances() {
  const {
    summary,
    registerExtraordinaryMovement,
    exportMonthlyCsv,
  } = useCashMovements();

  return (
    <main className="w-full px-4 py-5 flex flex-col gap-5 text-black">
      <header className="flex flex-col gap-2.5">
        <span className="w-fit bg-yellow-neo neo-border-sm px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-wide">
          Control financiero
        </span>

        <h1 className="text-3xl font-bold tracking-tight leading-none">
          Cajas y Finanzas
        </h1>
      </header>

      <FinancialSummaryCard
        summary={summary}
        onExportCsv={exportMonthlyCsv}
      />

      <ExtraordinaryMovementForm
        onRegister={registerExtraordinaryMovement}
      />
    </main>
  );
}

export default CashAndFinances;
