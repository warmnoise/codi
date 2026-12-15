import { formatMxn, type FinancialSummary } from '../../../../packages/domain/src/mobile.ts';

/**
 * 1-tap Monthly CSV accounting handoff for semi-formal ICP accountants (Gap Review Round 2).
 */
export function buildAccountantSummaryCsv(params: {
  storeName: string;
  periodLabel: string;
  summary: FinancialSummary;
}): string {
  const rows: Array<[string, string, number]> = [
    ['Ventas Brutas', formatMxn(params.summary.grossSalesCents), params.summary.grossSalesCents],
    ['Devoluciones', formatMxn(params.summary.returnsCents), params.summary.returnsCents],
    ['Ventas Netas', formatMxn(params.summary.netSalesCents), params.summary.netSalesCents],
    ['Cobros Efectivo', formatMxn(params.summary.cashCollectionsCents), params.summary.cashCollectionsCents],
    ['Cobros Digitales (CoDi/Enlace)', formatMxn(params.summary.digitalCollectionsCents), params.summary.digitalCollectionsCents],
    ['Cuentas por Cobrar (Fiado Abierto)', formatMxn(params.summary.openReceivablesCents), params.summary.openReceivablesCents],
    ['Costo de Mercancia Vendida (COGS)', formatMxn(params.summary.cogsCents), params.summary.cogsCents],
    ['Ingresos con Costo Desconocido', formatMxn(params.summary.unknownCostRevenueCents), params.summary.unknownCostRevenueCents],
    ['Gastos Operativos', formatMxn(params.summary.operatingExpensesCents), params.summary.operatingExpensesCents],
    ['Retiros de Efectivo (No Gasto)', formatMxn(params.summary.cashWithdrawalsCents), params.summary.cashWithdrawalsCents],
    ['Mermas (Costo)', formatMxn(params.summary.shrinkageCostCents), params.summary.shrinkageCostCents],
    ['Utilidad Bruta Estimada', formatMxn(params.summary.estimatedGrossProfitCents), params.summary.estimatedGrossProfitCents],
    ['Utilidad Operativa Estimada', formatMxn(params.summary.estimatedNetOperatingProfitCents), params.summary.estimatedNetOperatingProfitCents],
    ['Efectivo Esperado en Caja', formatMxn(params.summary.expectedCashInDrawerCents), params.summary.expectedCashInDrawerCents],
  ];

  const header = `Tienda,${params.storeName}\nPeriodo,${params.periodLabel}\nConcepto,Importe MXN,Centavos\n`;
  return header + rows.map(([label, formatted, cents]) => `"${label}","${formatted}",${cents}`).join('\n');
}
