import type { CashMovement, FinancialSummary } from "./financeTypes";

export const INITIAL_MOVEMENTS: readonly CashMovement[] = [
  {
    id: "opening-float",
    code: "OPENING_FLOAT",
    type: "opening",
    reason: "Apertura de caja",
    amount: 0,
  },
];

export function formatCurrencyMXN(amount: number): string {
  const sign = amount < 0 ? "-" : "";
  const formattedNumber = Math.abs(amount).toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return `${sign}$${formattedNumber} MXN`;
}

export function formatAmountCompact(amount: number): string {
  const sign = amount < 0 ? "-" : "";
  const formattedNumber = Math.abs(amount).toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return `${sign}$${formattedNumber}`;
}

export function formatMovementAmount(movement: CashMovement): string {
  const sign = movement.type === "expense" ? "-" : "+";
  const formattedNumber = Math.abs(movement.amount).toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return `${sign}$${formattedNumber} MXN`;
}

export function parseMovementAmount(rawValue: string): number | null {
  const normalized = rawValue.trim().replaceAll(",", "");
  if (!normalized) return null;

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;

  return Math.round(parsed * 100) / 100;
}

export function calculateFinancialSummary(
  movements: readonly CashMovement[],
): FinancialSummary {
  let netSales = 0;
  let effectiveCollections = 0;
  const accountsReceivable = 0;
  const costOfGoodsSold = 0;

  let openingFloat = 0;
  let cashSales = 0;
  let untrackedIncome = 0;
  let operatingExpenses = 0;

  for (const movement of movements) {
    if (movement.type === "opening") {
      openingFloat += movement.amount;
    } else if (movement.type === "income") {
      if (
        movement.code === "CASH_SALE" ||
        movement.code === "CARD_SALE" ||
        movement.code === "CODI_SALE"
      ) {
        netSales += movement.amount;
        effectiveCollections += movement.amount;
        if (movement.code === "CASH_SALE") {
          cashSales += movement.amount;
        }
      } else {
        untrackedIncome += movement.amount;
      }
    } else if (movement.type === "expense") {
      operatingExpenses += movement.amount;
    }
  }

  const estimatedOperatingProfit =
    netSales - costOfGoodsSold + untrackedIncome - operatingExpenses;
  const expectedCashInDrawer =
    openingFloat + cashSales + untrackedIncome - operatingExpenses;

  return {
    netSales,
    effectiveCollections,
    accountsReceivable,
    costOfGoodsSold,
    untrackedIncome,
    operatingExpenses,
    estimatedOperatingProfit,
    expectedCashInDrawer,
  };
}

function escapeCsvCell(value: string): string {
  const safeValue = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safeValue.replaceAll('"', '""')}"`;
}

export function buildMonthlyFinancesCsv(
  summary: FinancialSummary,
  movements: readonly CashMovement[],
): string {
  const summaryRows: [string, string][] = [
    ["Ventas Netas", summary.netSales.toFixed(2)],
    ["Cobros Efectivos (Caja + Digital)", summary.effectiveCollections.toFixed(2)],
    ["Cuentas por Cobrar (Fiado)", summary.accountsReceivable.toFixed(2)],
    ["Costo Mercancía (COGS)", summary.costOfGoodsSold.toFixed(2)],
    ["Ingresos sin Costo Conocido", summary.untrackedIncome.toFixed(2)],
    ["Gastos Operativos", summary.operatingExpenses.toFixed(2)],
    ["Utilidad Operativa Estimada", summary.estimatedOperatingProfit.toFixed(2)],
    ["Efectivo Esperado en Caja", summary.expectedCashInDrawer.toFixed(2)],
  ];

  const lines = [
    "Concepto,Monto (MXN)",
    ...summaryRows.map(([label, amount]) => `${escapeCsvCell(label)},${amount}`),
    "",
    "Código,Tipo,Motivo,Monto (MXN)",
    ...movements.map((movement) => {
      const signedAmount =
        movement.type === "expense"
          ? (-movement.amount).toFixed(2)
          : movement.amount.toFixed(2);
      return [
        escapeCsvCell(movement.code),
        escapeCsvCell(movement.type),
        escapeCsvCell(movement.reason),
        signedAmount,
      ].join(",");
    }),
  ];

  return lines.join("\n");
}
