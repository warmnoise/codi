# Auditoría del Elefante Blanco — M-MERCHANT-OS (`elephant-in-the-room-audit.md`)

**Fecha:** 2026-12-15 | **Rama:** `feat/merchant-os-mobile-mvp` | **Auditoría Independiente:** Revisión transversal + Subagente `T-30` (`gemini-4-neon-high`, solo lectura)

---

## 1. Diagnóstico General
Antes de esta auditoría, el proyecto tenía **12/12 pruebas automatizadas en verde**, pero presentaba una fractura arquitectónica severa entre módulos probados de forma aislada y la operación real de una tienda mexicana:
- La sincronización offline era un **placebo** (marcaba `SYNCED` sin replicar ventas, inventario ni fiados en el servidor).
- La app instalada desde `app-debug.apk` en un teléfono real **no podía arrancar** (pantalla bloqueada sin clave de cifrado ni pantalla de login/configuración).
- Al cerrar caja el Día 1, el comerciante quedaba **bloqueado permanentemente el Día 2** (no existía flujo UI para reabrir caja).
- El cursor de recuperación de pagos vivía únicamente en RAM (`lastPaymentEventSeq = 0`) y el endpoint `/discrepancies` podía filtrar webhooks sin asignar entre comercios.

---

## 2. Los 5 Riesgos Estructurales Más Importantes (Priorizados por Impacto Real)

### Riesgo #1 (EL ELEFANTE BLANCO) — Sincronización Fantasma (*Phantom Sync*) y Libro Mayor Partido (*Split-Brain*)
- **Problema:** `MerchantApiClient.sendMutation` omitía `payloadJson` y `ServerSyncReceiver.receiveMutation` únicamente insertaba un registro en `server_applied_mutations` sin replicar ninguna entidad comercial (`sales`, `sale_items`, `payment_legs`, `receivables`, `products`, `customers`, `cash_sessions`).
- **Evidencia previa:** `apps/mobile/src/services/apiClient.ts`, `packages/domain/src/outbox-sync.ts`, `apps/api/src/server.ts`.
- **Consecuencia para el negocio:** El celular mostraba `SYNCED`, dando una falsa sensación de respaldo. Ante robo, pérdida o fallo del teléfono, el comercio perdía **el 100% de sus ventas, inventario y cuentas por cobrar (fiado)**. Además, el servidor no tenía los `receivable_id` ni `sale_id` para conciliar webhooks de `pey` sobre fiados creados en el celular.
- **Probabilidad / Impacto:** **Alta / Catastrófico**.
- **Causa raíz:** El outbox se diseñó inicialmente como prueba de idempotencia de red sin replicación de dominio ni endpoint de restauración.
- **Solución implementada:** Se enviaron payloads completos de dominio en `StoreEngine` y `apiClient.ts`, se actualizó `ServerSyncReceiver` para replicar atómicamente todas las tablas canónicas en el servidor, se agregó `GET /v1/stores/:storeId/restore` + `MerchantController.restoreFromServer()`, y `createFiadoPaymentLink()` vacía el outbox antes de crear el enlace `pey` vinculado al `receivableId`.

### Riesgo #2 — App Móvil Inarrancable en Hardware Real (`App.tsx` + `index.js`)
- **Problema:** `index.js` montaba `<App />` sin props (`dbEncryptionKey = undefined`), por lo que abrir el APK en un teléfono real mostraba una pantalla muerta *"Llave de cifrado requerida"* sin forma de continuar.
- **Probabilidad / Impacto:** **100% / Crítico**.
- **Solución implementada:** Se agregó pantalla de desbloqueo/onboarding seguro en [App.tsx](file:///home/lainux-mint/codi/apps/mobile/src/App.tsx) que deriva la llave SQLCipher a partir de la frase secreta del usuario (≥12 caracteres, cero llaves o PINs predeterminados) y permite configurar la URL del backend.

### Riesgo #3 — Cursor de Recuperación de Pagos en RAM y Liquidación Incompleta de Fiado
- **Problema:** `lastPaymentEventSeq` se reiniciaba a `0` al cerrar la app; al reabrirse, los eventos previos podían re-procesarse, y `syncAndRecoverPayments` ignoraba `ev.receivable_id` (los enlaces `pey` de fiado nunca liquidaban la libreta local).
- **Probabilidad / Impacto:** **Alta / Crítico (corrupción financiera)**.
- **Solución implementada:** Se añadió tabla `sync_checkpoints` en [schema.ts](file:///home/lainux-mint/codi/packages/domain/src/schema.ts), se recalculó `sale.paid_cents` idempotente desde legs/abonos confirmados (sin resucitar ventas canceladas) y se implementó la liquidación atómica local de `receivables` y `receivable_entries` al recibir `ev.receivable_id`.

### Riesgo #4 — Callejones Operativos Sin Salida (Bloqueo de Caja Día 2, Fiado Incompleto y Costo Inventado)
- **Problema:** (a) Tras cerrar caja el Día 1, no había botón para abrir caja el Día 2; (b) no se podían registrar clientes nuevos ni hacer abonos parciales ni generar enlaces `pey` desde `FiadoScreen`; (c) `InventoryScreen` inventaba un costo de `$10` (`p.costCents ?? 1000`); (d) el carrito no permitía quitar artículos ni consultaba pagos CoDi en vivo.
- **Probabilidad / Impacto:** **Alta / Alto**.
- **Solución implementada:** Se cableó `openCashSession` en [CashboxScreen.tsx](file:///home/lainux-mint/codi/apps/mobile/src/screens/CashboxScreen.tsx), alta de clientes + abono parcial + `createFiadoPaymentLink` en [FiadoScreen.tsx](file:///home/lainux-mint/codi/apps/mobile/src/screens/FiadoScreen.tsx), eliminación de costo inventado en [InventoryScreen.tsx](file:///home/lainux-mint/codi/apps/mobile/src/screens/InventoryScreen.tsx), botón quitar del carrito en [PosScreen.tsx](file:///home/lainux-mint/codi/apps/mobile/src/screens/PosScreen.tsx) y polling cada 3s mientras haya pagos electrónicos pendientes en [App.tsx](file:///home/lainux-mint/codi/apps/mobile/src/App.tsx).

### Riesgo #5 — Fuga Cross-Tenant en `/discrepancies`, `providerIntentId` Truncado y Pata Electrónica Perdida
- **Problema:** (a) `OR pwe.payment_intent_id IS NULL` en `/v1/stores/:storeId/discrepancies` exponía payloads crudos de webhooks no asociados a cualquier `OWNER`; (b) `apiClient.ts` descartaba `providerIntentId`; (c) `checkoutSale` ignoraba una segunda pata electrónica en pagos divididos.
- **Probabilidad / Impacto:** **Media / Crítico (privacidad y conciliación)**.
- **Solución implementada:** `INNER JOIN payment_intents` estricto por `pi.store_id = ?` en [server.ts](file:///home/lainux-mint/codi/apps/api/src/server.ts), preservación de `providerIntentId` en [apiClient.ts](file:///home/lainux-mint/codi/apps/mobile/src/services/apiClient.ts) y rechazo explícito `MULTIPLE_ELECTRONIC_LEGS_NOT_SUPPORTED` en [merchantController.ts](file:///home/lainux-mint/codi/apps/mobile/src/controller/merchantController.ts).

---

## 3. Pruebas Ejecutadas y Resultados (Post-Corrección)
- **`pnpm -r typecheck`:** **PASS** (0 errores en `@merchant-os/domain`, `@merchant-os/api`, `@merchant-os/mobile`).
- **`pnpm test`:** **13/13 PASS (0 fallos)** — incluyendo la nueva prueba de regresión [elephant-sync-and-recovery.test.ts](file:///home/lainux-mint/codi/apps/mobile/test/elephant-sync-and-recovery.test.ts) que demuestra:
  1. Replicación real en el servidor de clientes, productos, ventas y fiados creados offline.
  2. Restauración completa (`restoreFromServer()`) en un segundo teléfono vacío tras simular robo/pérdida del primero.
  3. Generación de enlace `pey` para Fiado + confirmación por webhook + liquidación automática en servidor y celular.
  4. Reinicio del celular sobre SQLite en disco confirmando que `sync_checkpoints` impide doble aplicación.
  5. Cierre de caja Día 1 → apertura de caja Día 2 sin bloqueo.
  6. Rechazo de doble pata electrónica y bloqueo de fuga cross-tenant en `/discrepancies`.
- **Metro Android Bundle (`--dev false`):** **PASS** (`1.2 MB`, 0 módulos faltantes).

---

## 4. Riesgos que Permanecen y Decisiones del Propietario
1. **Riesgo de adopción de CoDi en México (estratégico, ya documentado):** CoDi tiene volumen bajo (~12k–15k ops/día en México frente a 20.3M SPEI/día). Los enlaces de pago de `pey` (que aceptan CoDi + Tarjetas/Apple Pay/Google Pay) mitigan parcialmente esto, pero el propietario debe validar demanda real en campo.
2. **Integración nativa con Android Keystore / Biometría (técnico V1):** Actualmente la llave SQLCipher se deriva de una frase secreta del usuario (arrancable y segura, pero menos cómoda que desbloqueo biométrico vía Android Keystore nativo).
3. **Motor de base de datos del servidor en producción:** `apps/api` usa SQLite (`node:sqlite`), suficiente para MVP/sandbox y pocos comercios, pero deberá migrar a PostgreSQL (con Row-Level Security) antes de escalar a cientos de tiendas concurrentes.
4. **Bloqueos externos que requieren autorización del propietario:**
   - Credenciales oficiales de **sandbox `pey`** (`PEY_API_KEY`, `PEY_WEBHOOK_SECRET`) + túnel HTTPS.
   - Conexión de un **Android físico por USB** para reinstalar el APK recompilado con los cambios de esta auditoría (`./gradlew assembleDebug`) y probar en hardware real (SQLCipher + VisionCamera).
   - Proveedor SMTP/SMS para recuperación de cuentas, proxy TLS de producción y autorización de commit/push.
