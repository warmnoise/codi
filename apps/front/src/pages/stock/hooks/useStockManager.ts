import { useEffect, useState } from "react";
import { useAuth } from "../../../context/authContext";
import {
  centsToPesos,
  generateIdempotencyKey,
  getOrCreateDeviceId,
  pesosToCents,
} from "../../../services/apiConfig";
import { getApiErrorMessage } from "../../../services/httpClient";
import { createManualProduct } from "../../../services/productsApi";
import {
  fetchStoreRestoreSnapshot,
  sendSyncMutationWithRecovery,
} from "../../../services/syncApi";
import type {
  CreateProductInput,
  CreateSupplierInput,
  StockActionResult,
  StockProduct,
  Supplier,
} from "../utils/stockTypes";
import {
  isValidOptionalPhone,
  parseOptionalPrice,
  sanitizeOptionalPhone,
} from "../utils/stockValidation";

export const STOCK_PRODUCTS_STORAGE_KEY = "pinocchio_stock_products";
export const STOCK_SUPPLIERS_STORAGE_KEY = "pinocchio_stock_suppliers";

function readStoredList<T>(key: string): T[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function useStockManager() {
  const { token, storeId, claims } = useAuth();
  const isOwner = claims?.role === "OWNER";
  const [products, setProducts] = useState<StockProduct[]>(() =>
    readStoredList<StockProduct>(STOCK_PRODUCTS_STORAGE_KEY),
  );
  const [suppliers, setSuppliers] = useState<Supplier[]>(() =>
    readStoredList<Supplier>(STOCK_SUPPLIERS_STORAGE_KEY),
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(STOCK_PRODUCTS_STORAGE_KEY, JSON.stringify(products));
    } catch {
      // Sin acceso a almacenamiento local
    }
  }, [products]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STOCK_SUPPLIERS_STORAGE_KEY, JSON.stringify(suppliers));
    } catch {
      // Sin acceso a almacenamiento local
    }
  }, [suppliers]);

  // Hidrata productos y proveedores existentes desde /restore cuando inicia sesión OWNER
  useEffect(() => {
    if (!token || !storeId || !isOwner) return;

    const controller = new AbortController();

    fetchStoreRestoreSnapshot(token, storeId, { limit: 200, signal: controller.signal })
      .then((snapshot) => {
        if (Array.isArray(snapshot.products)) {
          setProducts(
            snapshot.products.map((row, index) => ({
              id: String(row.id ?? `prod-${index}`),
              name: String(row.name ?? ""),
              sku: typeof row.sku === "string" ? row.sku : null,
              barcode: typeof row.barcode === "string" ? row.barcode : null,
              salePrice:
                typeof row.price_cents === "number"
                  ? centsToPesos(row.price_cents)
                  : null,
              unitCost:
                typeof row.cost_cents === "number"
                  ? centsToPesos(row.cost_cents)
                  : null,
            })),
          );
        }

        if (Array.isArray(snapshot.suppliers)) {
          setSuppliers(
            snapshot.suppliers.map((row, index) => ({
              id: String(row.id ?? `sup-${index}`),
              name: String(row.name ?? ""),
              phone: typeof row.phone === "string" ? row.phone : null,
            })),
          );
        }
      })
      .catch(() => {
        // Conserva estado local si falla la hidratación
      });

    return () => controller.abort();
  }, [isOwner, storeId, token]);

  async function addProduct(input: CreateProductInput): Promise<StockActionResult> {
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      return { ok: false, errorMessage: "Nombre obligatorio." };
    }

    const parsedSalePrice = parseOptionalPrice(input.salePriceText);
    if (!parsedSalePrice.valid) {
      return { ok: false, errorMessage: "Precio venta inválido." };
    }

    const parsedUnitCost = parseOptionalPrice(input.unitCostText);
    if (!parsedUnitCost.valid) {
      return { ok: false, errorMessage: "Costo unitario inválido." };
    }

    const sku = input.sku.trim() || null;
    const barcode = input.barcode.trim() || null;
    let productId = generateIdempotencyKey("prod");

    if (token && storeId) {
      try {
        const created = await createManualProduct(token, {
          storeId,
          name: trimmedName,
          sku,
          barcode,
          unit: "UNIT",
          priceCents:
            parsedSalePrice.value !== null ? pesosToCents(parsedSalePrice.value) : null,
          costCents:
            parsedUnitCost.value !== null ? pesosToCents(parsedUnitCost.value) : null,
        });
        productId = created.id;
      } catch (error) {
        return {
          ok: false,
          errorMessage: getApiErrorMessage(error, "Error al guardar producto."),
        };
      }
    }

    const newProduct: StockProduct = {
      id: productId,
      name: trimmedName,
      sku,
      barcode,
      salePrice: parsedSalePrice.value,
      unitCost: parsedUnitCost.value,
    };

    setProducts((current) => [newProduct, ...current]);
    return { ok: true };
  }

  async function addSupplier(input: CreateSupplierInput): Promise<StockActionResult> {
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      return { ok: false, errorMessage: "Nombre obligatorio." };
    }

    const cleanPhone = sanitizeOptionalPhone(input.phone);
    if (!isValidOptionalPhone(cleanPhone)) {
      return { ok: false, errorMessage: "Teléfono de 10 dígitos." };
    }

    const supplierId = generateIdempotencyKey("sup");
    const nowIso = new Date().toISOString();

    if (token && storeId) {
      try {
        await sendSyncMutationWithRecovery(
          token,
          {
            storeId,
            deviceId: getOrCreateDeviceId(),
            eventType: "SUPPLIER_REGISTERED",
            idempotencyKey: supplierId,
            payloadJson: JSON.stringify({
              supplier: {
                id: supplierId,
                name: trimmedName,
                phone: cleanPhone || null,
                notes: null,
                createdAt: nowIso,
              },
            }),
          },
          { isOwner },
        );
      } catch (error) {
        return {
          ok: false,
          errorMessage: getApiErrorMessage(error, "No se pudo guardar el proveedor."),
        };
      }
    }

    const newSupplier: Supplier = {
      id: supplierId,
      name: trimmedName,
      phone: cleanPhone || null,
    };

    setSuppliers((current) => [newSupplier, ...current]);
    return { ok: true };
  }

  return {
    products,
    suppliers,
    addProduct,
    addSupplier,
  };
}
