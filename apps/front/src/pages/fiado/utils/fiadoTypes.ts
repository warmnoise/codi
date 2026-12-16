export interface FiadoClient {
  id: string;
  fullName: string;
  phone: string;
  creditLimit: number;
  balance: number;
  activeReceivableId?: string | null;
}

export interface RegisterClientInput {
  fullName: string;
  phone: string;
  creditLimitText: string;
}

export interface ActionResult {
  ok: boolean;
  errorMessage?: string;
}
