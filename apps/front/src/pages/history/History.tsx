import { useCashMovements } from "../../context/cashMovementsContext";
import CashMovementsCard from "./components/CashMovementsCard";
import SalesHistoryCard from "./components/SalesHistoryCard";

function History() {
  const { movements, sales } = useCashMovements();

  return (
    <main className="flex-1 min-h-0 w-full px-4 py-4 flex flex-col gap-4 text-black overflow-hidden">
      <header className="shrink-0 flex flex-col gap-1">
        <span className="w-fit bg-pink-neo neo-border-sm px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wide">
          Registro de operaciones
        </span>
        <h1 className="text-2xl font-bold tracking-tight leading-none">
          Historial
        </h1>
      </header>

      <SalesHistoryCard sales={sales} />

      <CashMovementsCard movements={movements} />
    </main>
  );
}

export default History;
