import type { CreateQRPaymentRequest } from "./paymentTypes";

export function formatPaymentAmount(amount: number): string {
  if (Number.isInteger(amount)) {
    return amount.toLocaleString("es-MX");
  }

  return amount.toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function buildPaymentShareText(payment: CreateQRPaymentRequest): string {
  const formattedAmount = formatPaymentAmount(payment.amount);

  return [
    `Total a pagar: $${formattedAmount} MXN`,
    `Concepto: ${payment.concept}`,
    `Transacción: ${payment.transactionId}`,
  ].join("\n");
}

export function buildQRFileName(transactionId: string, qrImageUrl: string): string {
  const extension = qrImageUrl.startsWith("data:image/svg") ? "svg" : "png";
  return `qr-cobro-${transactionId}.${extension}`;
}
