export const APP_ROUTES = {
  cashAndFinances: "/",
  calculator: "/calculator",
  fiado: "/fiado",
  stock: "/stock",
  history: "/historial",
  team: "/equipo",
  login: "/login",
  qr: "/qr",
  paymentConfirmation: "/payment-confirmation",
  paymentApproved: "/payment-approved",
  paymentRejected: "/payment-rejected",
} as const;

export interface PaymentRouteState {
  amount: number;
  concept?: string;
  transactionId?: string;
  paymentIntentId?: string;
  idempotencyKey?: string;
}
