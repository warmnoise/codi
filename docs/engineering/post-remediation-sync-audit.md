# Auditoría Post-Remediación de Sincronización, Recuperación, Criptografía y Escalabilidad

**Misión:** `M-MERCHANT-OS — AUDITORÍA POST-REMEDIACIÓN DE SINCRONIZACIÓN Y RECUPERACIÓN`  
**Rama:** `feat/merchant-os-mobile-mvp`  
**Fecha:** 2026-12-15  
**Auditoría independiente inicial:** Subagente de solo lectura `T-31` (`gemini-4-neon-high`, modo plan) + validación y remediación controlada por el orquestador.

---

## 0. Veredicto Ejecutivo

> **ESTADO GLOBAL DE SINCRONIZACIÓN PARA PRODUCCIÓN: `NO LISTA PARA PRODUCCIÓN` (Bloqueadores externos y de infraestructura pendientes)**

Los defectos críticos descubiertos tras la remediación del "elefante blanco" —descargo silencioso de 7+ tipos de mutaciones, restauración abierta a rol `CASHIER` e incompleta en 5 tablas contables, KDF sin salt ni estiramiento para SQLCipher, fuga de manejadores SQLCipher, consulta N+1 en `getSnapshot()` y polling superpuesto sin backoff— **han sido corregidos, acotados y verificados con 17/17 pruebas automatizadas (`PASS`) y bundle Metro Android (`1.2 MB`, `PASS`)**.

Sin embargo, **no se declara la sincronización lista para producción** mientras permanezcan abiertos los siguientes bloqueadores verificados:
1. **Cifrado en reposo y respaldos del servidor (`BLOCKED`):** La base de datos SQLite del servidor (`apps/api`) almacena datos sensibles (`rfc`, `payout_clabe`, teléfonos de clientes y movimientos financieros) en texto claro sobre disco sin KMS, cifrado TDE ni backups automatizados cifrados.
2. **Almacenamiento nativo de salt/clave en Android Keystore (`BLOCKED`):** `App.tsx` ahora deriva la clave SQLCipher con `PBKDF2-HMAC-SHA256` (`100,000` rondas) y salt CSPRNG de 16 bytes y acepta `vaultSaltHex` inyectado desde capa nativa, pero el puente nativo Kotlin (`EncryptedSharedPreferences` / Android Keystore) para persistir dicho salt entre reinicios en frío no está integrado todavía.
3. **Migración a PostgreSQL para operación multi-tienda real (`BLOCKED`):** SQLite WAL en un único archivo sirve para MVP/piloto pequeño (≤20–50 tiendas activas), pero impide escalado horizontal, alta disponibilidad y aislamiento fuerte con Row-Level Security.
4. **Verificación en dispositivo Android físico y sandbox oficial de `pey` (`BLOCKED`):** Pendiente recompilar APK actualizado y probar en teléfono físico (`adb devices = 0`) + credenciales sandbox de `pey`.

---

## Tabla Resumen de Veredictos

| Área Auditada | Estado | Evidencia Principal |
|---|---|---|
| 1. Restauración y aislamiento (`/restore`, RBAC, paginación, reanudación) | **PASS** *(Simulado E2E)* | `post-remediation-sync-audit.test.ts` (Audit 1): `401` sin token, `403` `CASHIER`, `403` cross-tenant, 15 tablas restauradas con paginación `pageSize=2` interrumpida y reanudada sin duplicados, P&L idéntico al centavo exacto. |
| 2. Sincronización concurrente (2 dispositivos, fiados, cierre de caja, transfer) | **PASS** *(MVP 1 dispositivo principal)* / **LIMITACIÓN DOCUMENTADA** *(Multi-dispositivo activo-activo)* | `post-remediation-sync-audit.test.ts` (Audit 2): `409 DEVICE_CONFLICT`, `422 OVER_ABONO_CONFLICT`, `PENDING_ELECTRONIC_PAYMENTS_EXIST`, `POST /transfer-device` `OWNER`-only, parada head-of-line FIFO, restauración bajo mutaciones concurrentes. |
| 3. Seguridad criptográfica (KDF SQLCipher, PIN, sesiones, servidor/backups) | **PASS** *(KDF/PIN/Argon2id)* / **BLOCKED** *(Keystore nativo + cifrado BD servidor)* | `post-remediation-sync-audit.test.ts` (Audit 3): paridad byte-a-byte RFC 2898 `PBKDF2-HMAC-SHA256` (incl. surrogates UTF-8/emoji) contra `node:crypto.pbkdf2Sync`, salt CSPRNG único. Pendiente Keystore nativo y cifrado en reposo en servidor. |
| 4. Integridad de replicación (atomicidad, `SYNCED`, caída de servidor) | **PASS** | `post-remediation-sync-audit.test.ts` (Audit 3 & 4) + `offline-outbox-recovery.test.ts`: 15/15 eventos replicados; JSON inválido / evento desconocido / tienda inexistente devuelven `422`/`409` con rollback atómico; supervivencia tras cierre abrupto de `server.db`. |
| 5. Rendimiento y escalabilidad (polling, N+1, benchmark real 10 tiendas) | **PASS** *(Medición real + N+1/polling corregidos)* / **BLOCKED** *(Migración PostgreSQL para producción)* | `post-remediation-sync-audit.test.ts` (Audit 5): `10 tiendas × 100 ventas = 1,000 ventas` (`360 mut/s`, `restore1Store = 1.8 ms`, `getSnapshot = 1.21 ms` en `21` queries constantes `O(1)`). |

---

## 1. Restauración y Aislamiento

### Hallazgos Críticos Detectados (Auditoría Independiente `T-31`)
1. **Exposición de respaldo completo al rol `CASHIER` (`apps/api/src/server.ts`):** `GET /v1/stores/:storeId/restore` invocaba `requireAuth(req, storeId)` sin exigir `'OWNER'`, permitiendo a cualquier cajero descargar todo el historial financiero y teléfonos de clientes.
2. **Restauración truncada e inconsistente (`packages/domain/src/outbox-sync.ts`, `apps/mobile/src/controller/merchantController.ts`):**
   - `exportStoreRestoreSnapshot` carecía de paginación/cursores, ejecutaba consultas fuera de una transacción consistente y omitía `employees`, `suppliers`, `purchases`, `purchase_items`, `payment_intents` y `lastPaymentEventSeq`.
   - `restoreFromServer()` no insertaba `sale_items`, `payment_legs`, `receivable_entries`, `cash_movements` ni `stock_movements` (rompiendo COGS, devoluciones, cobros y flujo de caja tras restaurar), sobrescribía `employee_id` con el empleado local y usaba `INSERT OR IGNORE` (dejando saldos/stocks obsoletos al reanudar).
   - Si el teléfono de reemplazo ejecutaba `bootstrapIfEmpty()` antes de restaurar, su sesión de caja vacía con timestamp más reciente ocultaba la sesión restaurada en `getSnapshot()`.

### Correcciones Implementadas
- **`apps/api/src/server.ts`:**
  - `GET /v1/stores/:storeId/restore` restringido estrictamente a `requireAuth(req, storeId, 'OWNER')`, aceptando `?cursor=&limit=`.
  - Nuevo endpoint `POST /v1/stores/:storeId/transfer-device` restringido a `requireAuth(req, storeId, 'OWNER')` para transferir el lease `primary_device_id` a un teléfono de reemplazo.
- **`packages/domain/src/outbox-sync.ts`:**
  - `exportStoreRestoreSnapshot(storeId, { cursor, limit })` opera dentro de una **única transacción consistente**, pagina mediante cursor determinista keyset (`tableIndex:lastId`, garantizando en `sales` que `kind = 'SALE'` preceda siempre a `kind = 'RETURN'` incluso entre páginas) y exporta **todas las 15 tablas del dominio** + `lastPaymentEventSeq` y `snapshotAt`.
- **`apps/mobile/src/controller/merchantController.ts`:**
  - `restoreFromServer({ pageSize, resumeCursor, maxPages })` recorre las páginas hasta `!hasMore`, restaura las 15 tablas en orden estricto de llaves foráneas preservando `employee_id` originales, actualiza entidades mutables con `ON CONFLICT(id) DO UPDATE`, depura de forma segura sesiones bootstrap vacías de `$0.00` si el servidor trae sesiones reales, y sincroniza `sync_checkpoints.last_payment_event_seq`.

### Evidencia Verificada
- `Audit 1` (`apps/api/test/post-remediation-sync-audit.test.ts`):
  - Sin token → `401`; `CASHIER` de la misma tienda → `403`; `OWNER` de Tienda B sobre Tienda A → `403` (tanto en `/restore` como en `/transfer-device`).
  - Restauración paginada (`pageSize=2`) interrumpida tras 3 páginas, re-ejecutando página 1 de forma redundante y reanudando desde `nextCursor` hasta completar: **0 duplicados** en las 9 tablas transaccionales verificadas contra el servidor, stock exacto (`prodA = 6000`, `prodB = 4000`), y `phone2Snap.summary` **idéntico al centavo exacto** a `phone1Snap.summary`.

---

## 2. Sincronización Concurrente

### Hallazgos Críticos Detectados
1. **Clamping silencioso en abonos concurrentes (`outbox-sync.ts`):** `RECEIVABLE_PAYMENT_APPLIED` aplicaba `Math.min(rec.balance_cents, amt)` ocultando sobre-abonos cuando dos dispositivos cobraban al mismo fiado.
2. **Cierre de caja sin protección ante pagos electrónicos pendientes (`store-engine.ts`):** `closeCashSession` permitía cerrar caja con cobros CoDi aún en `PENDING_PAYMENT_CONFIRMATION`.
3. **Ruptura de orden causal ante fallos de red (`outbox-sync.ts`):** `OutboxSyncWorker.flushOnce` ordenaba por `created_at` (empate en el mismo milisegundo) y continuaba enviando mutaciones posteriores aunque fallara la primera.

### Correcciones Implementadas
- **`packages/domain/src/outbox-sync.ts`:**
  - `OutboxSyncWorker.getPendingEvents()` ordena por `rowid ASC`.
  - `OutboxSyncWorker.flushOnce()` detiene inmediatamente el ciclo (**head-of-line stop**) ante el primer `TRANSIENT_ERROR`, `DEVICE_CONFLICT` o `REJECTED_INVALID`, preservando estricto orden causal FIFO.
  - `RECEIVABLE_PAYMENT_APPLIED` rechaza con `422 REJECTED_INVALID` (`OVER_ABONO_CONFLICT`) cualquier abono cuyo importe supere el saldo actual en servidor o sobre un fiado ya liquidado/cancelado, en lugar de recortar silenciosamente el monto.
- **`packages/domain/src/store-engine.ts`:**
  - `closeCashSession` verifica `payment_legs` con estado `PENDING_PAYMENT_CONFIRMATION` en la sesión y lanza `DomainInvariantError('PENDING_ELECTRONIC_PAYMENTS_EXIST')` salvo anulación explícita (`allowCloseWithPendingElectronic: true`).

### Escenarios Simulados y Verificados (`Audit 2`)
- **Venta + ajuste de inventario concurrentes (2 dispositivos en `Promise.all`):** Dispositivo primario aplica (`SYNCED`); dispositivo secundario bloqueado por `409 DEVICE_CONFLICT` y exhibido en `conflictMessage`. Stock del servidor intacto (`7000`).
- **Dos ventas simultáneas del mismo producto:** Mismo aislamiento determinista; ningún movimiento financiero perdido ni duplicado.
- **Abonos simultáneos al mismo fiado:** Tras `POST /transfer-device` autorizado por `OWNER`, el abono obsoleto de `$30.00` sobre un saldo real de `$15.00` es rechazado con `422 OVER_ABONO_CONFLICT`; el saldo en servidor permanece intacto en `$15.00`.
- **Cierre de caja con CoDi pendiente:** Bloqueado con `PENDING_ELECTRONIC_PAYMENTS_EXIST`; tras recibir webhook autenticado `codi.qr.payment_received` y recuperar estado, el cierre procede con diferencia `0`.
- **Reintentos tras desconexión:** `offline-outbox-recovery.test.ts` verifica parada head-of-line (`retried = 1`, `synced = 0`), reconexión ordenada (`synced = 2`) y replay idempotente (`DUPLICATE_OK`).
- **Restauración mientras llegan nuevas mutaciones:** Dispositivo #3 restaura 2 páginas (`pageSize=2`), el dispositivo primario registra y sincroniza un nuevo producto durante el proceso, y dispositivo #3 completa la reanudación y convergencia final sin errores ni duplicados.

> **Límite arquitectónico documentado (MVP):** El MVP soporta estrictamente **un dispositivo principal activo por tienda** (`primary_device_id`) con transferencia explícita de dispositivo (`OWNER`-only). Soportar múltiples cajas cobrando offline simultáneamente requerirá migrar a PostgreSQL con políticas explícitas de resolución por agregado (inventario con reservas/compensaciones y saldos de fiado con conciliación en servidor).

---

## 3. Seguridad Criptográfica

### Hallazgos Críticos Detectados
1. **Derivación débil de clave SQLCipher (`apps/mobile/src/App.tsx`):** Usaba un solo paso de `sha256Hex('merchant-os-sqlcipher-v1:' + setupPassphrase)` sin salt aleatorio ni función de estiramiento de clave (KDF).
2. **Salt inseguro (`Math.random()`) y SHA-256 de 256 rondas en `crypto-provider.ts`:** El hash portable de PIN local usaba `Math.random()` y 256 iteraciones simples, además de codificación UTF-8 incompleta para pares sustitutos UTF-16.
3. **Fuga de manejador SQLCipher (`apps/mobile/src/App.tsx`):** `onPress` abría una segunda instancia de `OpSqliteExecutor` sobre `merchant_os.db` en paralelo al `useMemo`.

### Correcciones Implementadas
- **`packages/domain/src/crypto-provider.ts` & `packages/domain/src/ids.ts`:**
  - Implementación portable RFC 6234 SHA-256 (UTF-8 correcto vía `TextEncoder` + respaldo completo para surrogates UTF-16), RFC 2104 `hmacSha256Bytes`, RFC 2898 `deriveKeyPbkdf2Sha256` (mínimo `10,000` iteraciones; `100,000` por defecto) y `csprngBytes`/`generateSaltHex` respaldados estrictamente por `globalThis.crypto.getRandomValues` (cero `Math.random()`).
  - `portableCryptoProvider.hashPin`/`verifyPin` migrado a `pbkdf2_sha256:10000:<salt-hex-32>:<derived-hex-64>` con comparación en tiempo constante.
- **`apps/mobile/src/App.tsx`:**
  - Clave SQLCipher derivada con `deriveKeyPbkdf2Sha256({ passphrase, saltHex: vaultSaltHex ?? generateSaltHex(16), iterations: 100_000, keyLengthBytes: 32 })`.
  - Eliminada la apertura duplicada de `OpSqliteExecutor`: un único handle administrado vía `useRef` con cierre limpio en desmontaje (`unmount`).
- **Autenticación de servidor (`auth-security.ts`):** Mantiene Argon2id nativo de Node 24 (`m=65536 KiB, t=3, p=1`), bloqueo tras 5 fallos (`429`), tokens de sesión firmados con HMAC-SHA256 y revocación total de sesiones activas al confirmar recuperación de cuenta.

### Análisis de Pérdida de Contraseña, Cambio de Dispositivo y Respaldos (Honesto)
- **Pérdida de frase secreta de bóveda local (SQLCipher):** Si el comerciante olvida su frase secreta local, los datos aún **no sincronizados (`PENDING_SYNC`)** dentro del archivo cifrado local son criptográficamente irrecuperables (propiedad esperada de cifrado local). Todos los datos ya sincronizados (`SYNCED`) permanecen recuperables tras autenticarse (o recuperar contraseña de cuenta en servidor) y ejecutar `/restore` + `/transfer-device`.
- **Cambio o robo de dispositivo:** El propietario recupera su cuenta en el servidor (revocando sesiones previas del teléfono robado), inicia sesión en el teléfono nuevo, ejecuta `POST /v1/stores/:storeId/transfer-device` (invalidando inmediatamente escrituras de sincronización del dispositivo robado vía `409 DEVICE_CONFLICT`) y restaura el historial completo con `GET /v1/stores/:storeId/restore`.
- **Bloqueadores pendientes para producción:**
  1. **Persistencia de `vaultSaltHex` en Android Keystore:** Sin un módulo nativo (`EncryptedSharedPreferences` / Keystore), un reinicio en frío de la app necesita recuperar el mismo `vaultSaltHex` para re-derivar la misma clave SQLCipher. La prop `vaultSaltHex` ya deja lista la interfaz para el puente nativo.
  2. **Cifrado de datos en servidor y respaldos:** El archivo SQLite del servidor **no está cifrado en reposo** actualmente y carece de política automatizada de respaldos cifrados y pruebas de restauración periódicas. Requisito bloqueante previo a producción.

---

## 4. Integridad de Replicación

### Hallazgos Críticos Detectados
1. **7+ eventos descartados silenciosamente como `SYNCED`:** `ServerSyncReceiver` insertaba en `server_applied_mutations` y respondía `APPLIED` ignorando `SALE_CANCELLED`, `SALE_RETURNED`, `SHRINKAGE_MERMA`, `MANUAL_ADJUSTMENT`, `PURCHASE_RECEIVED`, `EXPENSE`, `CASH_WITHDRAWAL`, `CASH_DIFFERENCE_ADJUSTMENT` y `FIADO_CASH_COLLECTION`; además `addSupplier` y `createPendingPurchase` ni siquiera encolaban eventos en `outbox_events`.
2. **Falso `APPLIED` ante JSON malformado, evento desconocido o tienda inexistente:** `ServerSyncReceiver` ignoraba errores de `JSON.parse` y devolvía `APPLIED`, y omitía validar `!store`.
3. **Estado `SYNCED` incompleto en móvil:** `OutboxSyncWorker` únicamente promovía `sales.sync_state`, dejando `cash_movements`, `stock_movements` y `payment_legs` permanentemente en `PENDING_SYNC`.

### Correcciones Implementadas
- **`packages/domain/src/store-engine.ts` & `apps/mobile/src/controller/merchantController.ts`:** Enriquecidos los payloads con IDs canónicos idénticos entre móvil y servidor para las 15 mutaciones (`SUPPLIER_REGISTERED`, `CUSTOMER_REGISTERED`, `PRODUCT_REGISTERED`, `CASH_SESSION_OPENED`, `CASH_SESSION_CLOSED`, `SALE_CREATED`, `SALE_CANCELLED`, `SALE_RETURNED`, `RECEIVABLE_PAYMENT_APPLIED`, `SHRINKAGE_MERMA`, `MANUAL_ADJUSTMENT`, `PURCHASE_CREATED`, `PURCHASE_RECEIVED`, `EXPENSE`, `CASH_WITHDRAWAL`).
- **`packages/domain/src/outbox-sync.ts`:**
  - `ServerSyncReceiver.receiveMutation` valida existencia de `store` (`DEVICE_CONFLICT` si falta), valida `payloadJson` y ejecuta `replicateDomainPayload` **antes** de insertar en `server_applied_mutations` dentro de la misma transacción SQLite: cualquier `SyncPayloadError` dispara rollback total y retorna `REJECTED_INVALID` (`HTTP 422`).
  - `OutboxSyncWorker.flushOnce` promueve `outbox_events`, `sales`, `payment_legs`, `cash_movements` y `stock_movements` a `'SYNCED'` únicamente tras recibir `APPLIED` o `DUPLICATE_OK` del servidor.

### Evidencia Verificada (`Audit 3 & 4`)
- JSON malformado, `eventType` desconocido (`PHANTOM_UNHANDLED_EVENT`) y tienda inexistente son rechazados sin insertar fila en `server_applied_mutations`.
- Prueba de caída del servidor en disco (`server.db`): se persiste una mutación, se cierra abruptamente el handle SQLite, se reabre el archivo desde disco y se confirma persistencia intacta + replay idempotente (`DUPLICATE_OK`, 0 duplicados).

---

## 5. Rendimiento y Escalabilidad (Medición Real)

### Mejoras Aplicadas
1. **Eliminación de consulta N+1 (`apps/mobile/src/controller/merchantController.ts`):** `getSnapshot()` reemplazó 30 consultas individuales `SELECT ... FROM sale_items WHERE sale_id = ?` por una única consulta por lote `WHERE sale_id IN (...)`.
2. **Índices y concurrencia SQLite (`packages/domain/src/schema.ts`, `sqlite-executor.ts`):** Añadido `PRAGMA busy_timeout = 5000;` junto con WAL y 7 índices compuestos (`idx_sales_store_created`, `idx_sale_items_sale`, `idx_payment_legs_sale`, `idx_receivables_store_status`, `idx_cash_movements_store_session`, `idx_stock_movements_store_prod`, `idx_outbox_store_state`).
3. **Polling adaptativo single-flight (`apps/mobile/src/App.tsx`):** Reemplazado `setInterval(3000)` por mutex `syncInFlightRef` + `setTimeout` con backoff exponencial (`3s → 6s → 12s → 30s`), reiniciado a `3s` cuando hay progreso o retorno a primer plano, y pausado automáticamente cuando `AppState !== 'active'`.

### Entorno y Resultados Reales del Benchmark (`Audit 5`)
- **Host Linux real:** `Linux 7.0.0-43-generic`, CPU `AMD Ryzen 7 8700G` (`16` hilos), RAM `27 GiB` (`18 GiB` disponibles), `Node v24.24.0`, `pnpm 12.29.0`, SQLite nativo (`node:sqlite`) sobre disco real en `/tmp` con `WAL` + `busy_timeout=5000`.
- **Carga ejecutada:** `10 tiendas` independientes × `100 ventas` cada una = **`1,000` ventas** (`1,020` mutaciones outbox totales sincronizadas a un único archivo `bench-server.db`).
- **Resultados medidos (salida real de `pnpm test`):**
  - Creación local de 10 BD móviles + 1,000 ventas + 1,020 outbox events: **`2,345.7 ms`**
  - Ingesta y replicación completa en servidor (`1,020` mutaciones transaccionales en disco): **`2,836.1 ms`** (**`360 mutaciones/segundo`**)
  - Restauración paginada de 1 tienda completa (`limit=100`, `6 páginas`, sobre BD compartida de 10 tiendas): **`1.8 ms`**
  - `MerchantController.getSnapshot()` con 100 ventas (retornando últimas 30): **`1.21 ms`** en exactamente **`21` consultas SQL constantes `O(1)`** (vs. ~50 consultas con el N+1 anterior)
  - Tamaño del archivo `bench-server.db` en disco: **`1,744,896 bytes` (`1.66 MiB`)**

### Límites de SQLite y Requisitos para Migración a PostgreSQL
- **Límites reales de SQLite en el servidor (`apps/api`):**
  - Un solo escritor concurrente por archivo (bloqueos `SQLITE_BUSY` bajo picos simultáneos de cientos de tiendas haciendo sync + webhooks `pey`).
  - Imposibilidad de desplegar múltiples réplicas de API sin estado (bloquea despliegue HA / cero downtime).
  - Sin Row-Level Security nativo, sin cifrado TDE/KMS gestionado y sin streaming PITR nativo.
- **Requisitos concretos para migración a PostgreSQL (previo a escalar >25–50 tiendas o producción real):**
  1. Implementar `PostgresExecutor` tras la interfaz `SqliteExecutor` / repositorio dedicado con pool (`pg.Pool`) y parámetros `$1..$N`.
  2. Activar **Row-Level Security (RLS)** por `store_id` y roles separados de aplicación/migración.
  3. Utilizar `SERIALIZABLE` o `SELECT ... FOR UPDATE` en `receivables`, `payment_intents` y `stores.primary_device_id`.
  4. Configurar TLS obligatorio (`sslmode=verify-full`), cifrado en reposo gestionado (KMS) y backups PITR cifrados con prueba mensual de restauración.
  5. Reemplazar el polling adaptativo de pagos por notificaciones push (FCM) + SSE/WebSocket como canal principal, manteniendo `/payment-events?sinceSeq=` como recuperación garantizada.

---

## 6. Archivos Modificados y Pruebas Ejecutadas

### Cambios Acotados Realizados
- [crypto-provider.ts](file:///home/lainux-mint/codi/packages/domain/src/crypto-provider.ts) — RFC 6234 SHA-256 (UTF-8/surrogates), RFC 2104 HMAC-SHA256, RFC 2898 PBKDF2-HMAC-SHA256, `csprngBytes`/`generateSaltHex`.
- [ids.ts](file:///home/lainux-mint/codi/packages/domain/src/ids.ts) — Dispatch de verificación de PIN `pbkdf2_sha256:`.
- [sqlite-executor.ts](file:///home/lainux-mint/codi/packages/domain/src/sqlite-executor.ts) — `PRAGMA busy_timeout = 5000`.
- [schema.ts](file:///home/lainux-mint/codi/packages/domain/src/schema.ts) — 7 índices de rendimiento multi-tienda.
- [store-engine.ts](file:///home/lainux-mint/codi/packages/domain/src/store-engine.ts) — Payloads completos con IDs canónicos en las 15 mutaciones + guardia `PENDING_ELECTRONIC_PAYMENTS_EXIST` en cierre de caja.
- [outbox-sync.ts](file:///home/lainux-mint/codi/packages/domain/src/outbox-sync.ts) — Replicación atómica fail-closed de los 15 eventos, `transferPrimaryDevice`, `exportStoreRestoreSnapshot` paginado por cursor en transacción consistente, `OutboxSyncWorker` FIFO `rowid ASC` + head-of-line stop + promoción real a `SYNCED`.
- [server.ts](file:///home/lainux-mint/codi/apps/api/src/server.ts) — `/restore` restringido a `OWNER` con `?cursor=&limit=`, nuevo `POST /v1/stores/:storeId/transfer-device` (`OWNER`-only), HTTP `422` en `REJECTED_INVALID`.
- [apiClient.ts](file:///home/lainux-mint/codi/apps/mobile/src/services/apiClient.ts) — Soporte `422`, paginación en `fetchRestoreSnapshot` y `transferPrimaryDevice`.
- [merchantController.ts](file:///home/lainux-mint/codi/apps/mobile/src/controller/merchantController.ts) — Restauración paginada/reanudable de 15 tablas, `SUPPLIER_REGISTERED` y `PURCHASE_CREATED` en outbox, eliminación de N+1 en `getSnapshot()`.
- [App.tsx](file:///home/lainux-mint/codi/apps/mobile/src/App.tsx) — Derivación PBKDF2-HMAC-SHA256 (`100,000` iteraciones + salt CSPRNG / `vaultSaltHex`), eliminación de fuga de handle `OpSqliteExecutor`, polling single-flight con backoff exponencial y pausa en background.
- [post-remediation-sync-audit.test.ts](file:///home/lainux-mint/codi/apps/api/test/post-remediation-sync-audit.test.ts) — Suite integral de regresión y benchmark real multi-tienda (4 pruebas nuevas).
- [offline-outbox-recovery.test.ts](file:///home/lainux-mint/codi/packages/domain/test/offline-outbox-recovery.test.ts) y [api-e2e.test.ts](file:///home/lainux-mint/codi/apps/api/test/api-e2e.test.ts) — Actualizados para enviar `payloadJson` real y verificar parada head-of-line.

### Comandos de Verificación Ejecutados
1. `pnpm -r typecheck` → **PASS** (`0` errores en `packages/domain`, `apps/api`, `apps/mobile`).
2. `pnpm test` → **PASS** (**17/17 pruebas PASS**: `domain` 7/7, `api` 8/8, `mobile` 2/2).
3. `pnpm --filter @merchant-os/mobile bundle:android` → **PASS** (`1.2 MB`, cero importaciones `node:*` en Hermes/RN; archivo temporal eliminado de `/tmp`).

**Restricciones respetadas:** Sin `git commit`, sin `git push`, sin despliegue, sin pagos reales y sin exposición de secretos ni puertos públicos.
