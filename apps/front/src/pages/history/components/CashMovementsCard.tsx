import { useState } from "react";
import { formatMovementAmount } from "../../../utils/financeCalculations";
import type { CashMovement, CashMovementType } from "../../../utils/financeTypes";

type MovementFilter = "all" | "income" | "expense";

interface CashMovementsCardProps {
  movements: readonly CashMovement[];
}

const FILTER_OPTIONS: readonly { id: MovementFilter; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "income", label: "Entradas" },
  { id: "expense", label: "Gastos" },
];

function getMovementBadgeStyle(type: CashMovementType): string {
  if (type === "income") return "bg-blue-neo";
  if (type === "expense") return "bg-pink-neo";
  return "bg-lilac-light";
}

function getMovementTagLabel(movement: CashMovement): string {
  if (movement.type === "income") return "ENTRADA";
  if (movement.type === "expense") return "GASTO";
  return movement.code;
}

function CashMovementsCard({ movements }: CashMovementsCardProps) {
  const [filter, setFilter] = useState<MovementFilter>("all");

  const filteredMovements =
    filter === "all"
      ? movements
      : movements.filter((movement) => movement.type === filter);

  return (
    <section className="flex-1 min-h-0 bg-white neo-border flex flex-col overflow-hidden text-black">
      <div className="shrink-0 bg-yellow-neo border-b-3 border-black px-3.5 py-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold tracking-tight">
          Movimientos de caja
        </h2>
        <span className="shrink-0 bg-white neo-border-sm px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums">
          {filteredMovements.length}
        </span>
      </div>

      <div className="shrink-0 px-3.5 py-2 border-b-2 border-black bg-surface flex items-center gap-2">
        {FILTER_OPTIONS.map((option) => {
          const isSelected = filter === option.id;

          return (
            <button
              key={option.id}
              type="button"
              onClick={() => setFilter(option.id)}
              className={`px-2.5 py-1 neo-border-sm font-mono text-[10px] font-bold uppercase cursor-pointer select-none ${
                isSelected ? "bg-black text-white" : "bg-white text-black"
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        {filteredMovements.length === 0 ? (
          <p className="px-4 py-8 text-center font-mono text-xs font-bold text-black/60">
            Sin movimientos registrados en esta categoría.
          </p>
        ) : (
          <ul className="divide-y-2 divide-dashed divide-lilac-light">
            {filteredMovements.map((movement) => (
              <li
                key={movement.id}
                className="px-3.5 py-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 flex flex-col gap-1">
                  <span
                    className={`w-fit px-1.5 py-0.5 neo-border-sm font-mono text-[10px] font-bold uppercase ${getMovementBadgeStyle(movement.type)}`}
                  >
                    {getMovementTagLabel(movement)}
                  </span>
                  <span className="text-xs font-bold text-black-soft break-words">
                    {movement.reason}
                  </span>
                </div>

                <span className="shrink-0 font-mono text-xs font-bold tabular-nums">
                  {formatMovementAmount(movement)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export default CashMovementsCard;
