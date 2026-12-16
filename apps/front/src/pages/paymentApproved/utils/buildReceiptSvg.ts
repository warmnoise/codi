import { formatPaymentAmount } from "../../../utils/formatPayment";
import type { CreateQRPaymentRequest } from "../../../utils/paymentTypes";

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function buildReceiptSvgDataUrl(
  payment: CreateQRPaymentRequest,
  taxesLabel: string,
): string {
  const formattedAmount = formatPaymentAmount(payment.amount);
  const concept = escapeXml(payment.concept.toUpperCase());
  const taxes = escapeXml(taxesLabel.toUpperCase());
  const transactionId = escapeXml(payment.transactionId);

  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="384" height="420" viewBox="0 0 384 420">
  <rect width="384" height="420" fill="#F0EFF7"/>
  <rect width="384" height="156" fill="#94B9D9"/>
  <text x="24" y="42" font-family="sans-serif" font-size="16" font-weight="700" fill="#000000">PAGO CONFIRMADO</text>
  <text x="192" y="102" text-anchor="middle" font-family="sans-serif" font-size="48" font-weight="700" fill="#000000">$${formattedAmount} MXN</text>
  <text x="360" y="136" text-anchor="end" font-family="monospace" font-size="11" font-weight="700" fill="#000000">PAGO DIGITAL VÍA CODI</text>
  <text x="24" y="196" font-family="monospace" font-size="13" font-weight="700" fill="#000000">DETALLE DE OPERACIÓN</text>
  <text x="24" y="232" font-family="monospace" font-size="12" fill="#000000">CONCEPTO</text>
  <text x="360" y="232" text-anchor="end" font-family="monospace" font-size="12" font-weight="700" fill="#000000">${concept}</text>
  <text x="24" y="264" font-family="monospace" font-size="12" fill="#000000">IMPUESTOS</text>
  <text x="360" y="264" text-anchor="end" font-family="monospace" font-size="12" font-weight="700" fill="#000000">${taxes}</text>
  <text x="24" y="296" font-family="monospace" font-size="12" fill="#000000">TRANSACCIÓN</text>
  <text x="360" y="296" text-anchor="end" font-family="monospace" font-size="12" font-weight="700" fill="#000000">${transactionId}</text>
  <line x1="24" y1="326" x2="360" y2="326" stroke="#DCD3EC" stroke-width="2" stroke-dasharray="6 6"/>
  <text x="192" y="366" text-anchor="middle" font-family="sans-serif" font-size="20" font-weight="700" fill="#000000">¡Pago recibido!</text>
  <text x="192" y="392" text-anchor="middle" font-family="monospace" font-size="11" fill="#000000">Comprobante de cobro completado</text>
</svg>
`.trim();

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
