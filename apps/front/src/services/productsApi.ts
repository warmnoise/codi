import { apiRequest } from "./httpClient";

export interface CreateManualProductPayload {
  storeId: string;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  unit?: "UNIT" | "KG" | "LITER";
  priceCents?: number | null;
  costCents?: number | null;
}

export interface CreatedProductResponse {
  id: string;
  storeId?: string;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  priceCents?: number | null;
  costCents?: number | null;
}

export function createManualProduct(
  token: string,
  payload: CreateManualProductPayload,
) {
  return apiRequest<CreatedProductResponse>("/v1/products", {
    method: "POST",
    token,
    body: payload,
  });
}
