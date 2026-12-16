export interface CreateQRPaymentRequest {
  amount: number;
  transactionId: string;
  concept: string;
}

export interface CreateQRPaymentResponse {
  qrImageUrl: string;
  transactionId: string;
}

export interface OperationDetailItem {
  label: string;
  value: string;
}
