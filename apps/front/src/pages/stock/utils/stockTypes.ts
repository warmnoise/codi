export interface StockProduct {
  id: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  salePrice: number | null;
  unitCost: number | null;
}

export interface Supplier {
  id: string;
  name: string;
  phone: string | null;
}

export interface CreateProductInput {
  name: string;
  sku: string;
  barcode: string;
  salePriceText: string;
  unitCostText: string;
}

export interface CreateSupplierInput {
  name: string;
  phone: string;
}

export interface StockActionResult {
  ok: boolean;
  errorMessage?: string;
}
