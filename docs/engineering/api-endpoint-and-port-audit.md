# Auditoría de API, Endpoints, Puertos y Exposición de Red (`api-endpoint-and-port-audit.md`)

**Fecha:** 2026-12-15 | **Rama:** `feat/merchant-os-mobile-mvp`

---

## 1. Inventario y Clasificación de Endpoints (`apps/api/src/server.ts`)

| Endpoint | Método | Clasificación | Autenticación / Autorización | Validación y Límites | Estado |
|---|---|---|---|---|---|
| `/health` | `GET` | **Público** | Ninguna (solo estado mínimo `{ok:true}`) | Rate limit IP (120 req/min) | **PASS** |
| `/v1/auth/register` | `POST` | **Público** | Política de contraseña ≥12 chars + Argon2id | Email válido, payload ≤1 MiB, rate limit | **PASS** |
| `/v1/auth/login` | `POST` | **Público** | Argon2id + bloqueo tras 5 fallos (15 min) | Payload ≤1 MiB, rate limit | **PASS** |
| `/v1/auth/recover/request` | `POST` | **Público** | Emite token criptográfico de un solo uso (hash SHA-256 en DB) | Rate limit | **PASS** |
| `/v1/auth/recover/confirm` | `POST` | **Público** | Valida token hash + vigencia 15m + revoca sesiones previas | Política Argon2id | **PASS** |
| `/v1/webhooks/pey` | `POST` | **Webhook** | Standard Webhooks HMAC-SHA256 sobre bytes crudos + ventana 300s | Idempotencia `webhook-id`, payload ≤1 MiB | **PASS** |
| `/v1/payments/codi-qr` | `POST` | **Autenticado** | `Bearer` válido + `claims.storeId === body.storeId` | Entero positivo, `idempotencyKey`, bloqueo duplicado por venta | **PASS** |
| `/v1/payments/payment-link` | `POST` | **Autenticado** | `Bearer` válido + `claims.storeId === body.storeId` | Entero positivo, `idempotencyKey`, bloqueo duplicado por venta | **PASS** |
| `/v1/payments/:intentId/expire` | `POST` | **Autenticado** | `Bearer` válido + `claims.storeId === intent.store_id` | FSM estricta (`assertPaymentTransition`) | **PASS** |
| `/v1/stores/:storeId/payment-events` | `GET` | **Autenticado** | `Bearer` válido + `claims.storeId === :storeId` (`403` cross-tenant) | Cursor entero `sinceSeq >= 0` | **PASS** |
| `/v1/sync/mutations` | `POST` | **Autenticado** | `Bearer` válido + `claims.storeId === body.storeId` | Lease de dispositivo primario (`409`), idempotencia | **PASS** |
| `/v1/products` | `POST` | **Autenticado** | `Bearer` válido + `claims.storeId === body.storeId` | Índices `UNIQUE` anti-duplicados (`409`) | **PASS** |
| `/v1/stores/:storeId/discrepancies` | `GET` | **Administrativo** | `Bearer` + `claims.storeId === :storeId` + **`role === 'OWNER'`** (`403` a cajeros) | Solo eventos de la propia tienda | **PASS** |

---

## 2. Cabeceras de Seguridad, CORS, HTTPS y Manejo de Errores
- **Cabeceras aplicadas en toda respuesta (`PASS`):** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`.
- **CORS (`PASS`):** Lista blanca estricta por variable `CORS_ALLOWED_ORIGINS` (por defecto vacío — sin `*` abierto).
- **Errores (`PASS`):** Respuestas JSON mínimas sin stack traces ni secretos (`500 { error: 'INTERNAL_ERROR' }`).
- **TLS / Firewall en producción (`BLOCKED` hasta despliegue autorizado):** El servidor Node escucha estrictamente en `127.0.0.1` (`apps/api/src/index.ts`); en producción debe ubicarse detrás de un proxy inverso TLS (Nginx/Caddy/Cloudflare) con firewall cerrando el puerto interno.

---

## 3. Auditoría de Puertos e Interfaces de Escucha (Host Linux)
Comando ejecutado: `ss -tuln`

| Puerto / Interfaz | Protocolo | Proceso / Origen | Finalidad y Justificación | Exposición Pública | Estado |
|---|---|---|---|---|---|
| `127.0.0.1:39021` | TCP LISTEN | Servicio interno del entorno sandbox/Deska | Comunicación interna local | **NO** (solo loopback `127.0.0.1`) | **PASS** |
| `127.0.0.1:8787` *(cuando `apps/api` corre)* | TCP LISTEN | `merchant-os-api` ([index.ts](file:///home/lainux-mint/codi/apps/api/src/index.ts)) | API backend vinculada explícitamente a `127.0.0.1` (nunca `0.0.0.0`) | **NO** (sin puertos públicos abiertos) | **PASS** |
| `0.0.0.0:*` | — | Ningún servicio de Merchant OS escucha en `0.0.0.0` | Cumple restricción de no exponer servicios internos | **NO** | **PASS** |
