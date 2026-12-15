# Auditoría de Prevención de Productos y Pagos Duplicados (`duplicate-prevention-audit.md`)

**Fecha:** 2026-12-15 | **Rama:** `feat/merchant-os-mobile-mvp`

---

## 1. Prevención de Productos Duplicados (Addendum #4)

| Control | Implementación Verificada | Estado | Evidencia |
|---|---|---|---|
| **Unicidad de código de barras por tienda** | Índice parcial `UNIQUE` `uq_products_store_barcode` en `(store_id, barcode) WHERE barcode IS NOT NULL AND trim(barcode) != '' AND active = 1` ([schema.ts](file:///home/lainux-mint/codi/packages/domain/src/schema.ts)). | **PASS** | Dos solicitudes `POST /v1/products` concurrentes con el mismo código en Tienda A devolvieron exactamente `[201, 409]`. |
| **Unicidad de SKU por tienda** | Índice parcial `UNIQUE` `uq_products_store_sku` en `(store_id, sku)`. | **PASS** | Enforced en SQLite DDL y mapeado a `DomainInvariantError('DUPLICATE_PRODUCT')`. |
| **Productos sin código de barras** | Índice parcial `UNIQUE` `uq_products_store_name_nobarcode` en `(store_id, lower(trim(name)), unit)` cuando `barcode` es nulo/vacío. | **PASS** | `'  Tornillo 1/4  '` y `'tornillo 1/4'` en misma tienda → `201` y `409`. |
| **Aislamiento multi-tienda en catálogo** | Todos los índices `UNIQUE` incluyen `store_id` como primera columna. | **PASS** | Tienda B registró el mismo código `7501055300075` que Tienda A con HTTP `201`. |

---

## 2. Prevención de Pagos y Cargos Duplicados — Especialmente `pey` / CoDi (Addendum #5)

| Control | Implementación Verificada | Estado | Evidencia |
|---|---|---|---|
| **Doble toque en «Cobrar»** | Candado en memoria `inFlightLockRef` + `disabled={isSubmitting}` en [PosScreen.tsx](file:///home/lainux-mint/codi/apps/mobile/src/screens/PosScreen.tsx) + `checkoutInFlightKeys` en [merchantController.ts](file:///home/lainux-mint/codi/apps/mobile/src/controller/merchantController.ts). | **PASS** | Test #1 disparó dos `checkoutSale` simultáneos → 1.º cumplió, 2.º rechazado; `peyCreateQrCalls === 1`. |
| **Reenvío de red / Idempotencia por intento** | `idempotency_key UNIQUE` en `payment_intents`; reenvío idéntico devuelve HTTP `200` con la intención existente sin llamar de nuevo a `pey`. | **PASS** | Test #2 confirmó `peyCreateQrCalls === 1` tras reenvío idéntico. |
| **Timeout tras enviar a `pey` (sin segundo QR automático)** | Si la llamada a `pey` expira o falla con resultado incierto, el intent queda en `PROCESSING` (`504`); un reintento con la misma llave devuelve `409 PAYMENT_INTENT_IN_FLIGHT_OR_UNCERTAIN` y **NO** crea otro QR. | **PASS** | Test #3 verificó `504` → reintento `409` sin incrementar `peyCreateQrCalls`. |
| **Dos dispositivos intentando cobrar la misma venta** | Índice parcial `UNIQUE` `uq_payment_intents_active_sale_method` en `(store_id, sale_id, method)` para estados activos + chequeo explícito en [server.ts](file:///home/lainux-mint/codi/apps/api/src/server.ts). | **PASS** | Test #6: segundo dispositivo con llave nueva sobre misma venta → `409 DUPLICATE_ACTIVE_PAYMENT`, `peyCreateQrCalls === 1`. |
| **Webhooks duplicados, manipulados o incompatibles** | Firma HMAC-SHA256 sobre `rawBody`, ventana 300s, `webhook_id UNIQUE` (`DUPLICATE_IGNORED`), validación de monto/moneda/referencia (`DISCREPANCY_FLAGGED`). | **PASS** | Tests #5 y `payment-fsm-and-pey-webhooks.test.ts` (tampering `401`, replay `401`, monto erróneo `DISCREPANCY_FLAGGED`, duplicado `DUPLICATE_IGNORED`). |
| **No liquidar dos veces ni simular pago local** | `receivable_entries.idempotency_key UNIQUE`, transacción ACID en `PeyWebhookProcessor`, y estado `PENDING_PAYMENT_CONFIRMATION` mantenido incluso tras reinicio de app hasta webhook auténtico. | **PASS** | Tests #10, `invariants-and-financials.test.ts` y `mobile-controller.test.ts`. |

---

## 3. Matriz de las 10 Pruebas Obligatorias (Addendum #6)

Ejecutadas mediante `pnpm test` (`apps/api/test/security-and-duplicates.test.ts`, exit code `0`):

1. **Doble toque en el botón de pago:** **PASS**
2. **Reenvío de la misma solicitud HTTP:** **PASS**
3. **Timeout después de enviar solicitud a `pey`:** **PASS** *(Simulado)*
4. **Pérdida de conexión durante el cobro:** **PASS** *(Simulado)*
5. **Webhook recibido varias veces:** **PASS**
6. **Dos dispositivos intentando cobrar la misma venta:** **PASS**
7. **Dos solicitudes concurrentes registrando el mismo producto:** **PASS**
8. **Intentos de acceso a otra tienda (`403` cross-tenant + `403` rol cajero):** **PASS**
9. **Contraseña incorrecta, política débil y fuerza bruta (`Argon2id` + lockout `429`):** **PASS**
10. **Reinicio de la app con pago pendiente (SQLite en disco + recuperación vía cursor):** **PASS**
