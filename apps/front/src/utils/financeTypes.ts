export type CashMovementType = "opening" | "income" | "expense";

export interface CashMovement {
  id: string;
  code: string;
  type: CashMovementType;
  reason: string;
  amount: number;
}

export interface FinancialSummary {
  netSales: number;
  effectiveCollections: number;
  accountsReceivable: number;
  costOfGoodsSold: number;
  untrackedIncome: number;
  operatingExpenses: number;
  estimatedOperatingProfit: number;
  expectedCashInDrawer: number;
}

export interface ExtraordinaryMovementInput {
  type: "income" | "expense";
  amountText: string;
  reason: string;
}

export interface SaleRecord {
  id: string;
  total: number;
  status: string;
  createdAt?: string;
}

export interface RegisterMovementResult {
  ok: boolean;
  errorMessage?: string;
  synced?: boolean;
}
