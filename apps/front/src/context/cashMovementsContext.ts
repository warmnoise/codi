import { createContext, useContext } from "react";
import type {
  CashMovement,
  ExtraordinaryMovementInput,
  FinancialSummary,
  RegisterMovementResult,
  SaleRecord,
} from "../utils/financeTypes";

export interface CashMovementsContextValue {
  summary: FinancialSummary;
  movements: readonly CashMovement[];
  sales: readonly SaleRecord[];
  activeCashSessionId: string | null;
  ensureOpenCashSession: () => Promise<string | null>;
  registerExtraordinaryMovement: (
    input: ExtraordinaryMovementInput,
  ) => Promise<RegisterMovementResult>;
  registerDirectSale: (input: {
    amount: number;
    method: "EFECTIVO" | "TARJETA" | "CODI";
  }) => void;
  exportMonthlyCsv: () => void;
}

export const CashMovementsContext =
  createContext<CashMovementsContextValue | null>(null);

export function useCashMovements(): CashMovementsContextValue {
  const context = useContext(CashMovementsContext);
  if (!context) {
    throw new Error("useCashMovements debe usarse dentro de CashMovementsProvider.");
  }

  return context;
}
