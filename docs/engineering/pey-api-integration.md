# Integración con `pey` y CoDi — Auditoría y Contrato (`pey-api-integration.md`)

**Fecha:** 2026-12-15 | **Rama:** `feat/merchant-os-mobile-mvp`  
**Veredicto Global:** **CÓDIGO PREPARADO Y VALIDADO CON SIMULACIÓN (PASS)** · **SANDBOX OFICIAL DE `pey`: BLOCKED** *(Faltan credenciales oficiales `PEY_API_KEY` y `PEY_WEBHOOK_SECRET` del propietario; no se declara la integración operativa hasta probar contra sandbox oficial).*

---

## 1. Endpoints Oficiales Contrastados con `docs.pey.mx`

| Operación | Método y Ruta Oficial (`docs.pey.mx`) | Autenticación | Parámetros Clave | Respuesta Esperada | Errores / Manejo | Estado |
|---|---|---|---|---|---|---|
| **Crear QR CoDi® Dinámico** | `POST https://api.pey.mx/codi/qr` | `Authorization: Bearer <PEY_API_KEY>` | `amount` (MXN string `"350.00"`), `concept`, `reference`, `expirationSeconds` | `qrId`/`id`, `qrPayload`/`qr`, `expiresAt` | HTTP ≠ 2xx o timeout → deja `PaymentIntent` en `PROCESSING` (incierto) y devuelve `504` sin generar un segundo QR automático | **Código: PASS** · **Sandbox: BLOCKED** |
| **Crear Link de Pago (CoDi + Tarjetas)** | `POST https://api.pey.mx/payment-link/create` | `Authorization: Bearer <PEY_API_KEY>` | `amount` (MXN string), `concept`, `reference`, `redirectUrl?` | `paymentLinkId` (ULID), `paymentUrl`/`url`, `expiresAt` | Mismo manejo seguro ante timeout y reintentos idempotentes | **Código: PASS** · **Sandbox: BLOCKED** |

*Nota de rigor:* No se inventaron endpoints adicionales (ej. reembolsos o cancelación remota en `pey`). Si se habilitan en documentación de partner, se agregan al adaptador `HttpPeyClient` ([pey-client.ts](file:///home/lainux-mint/codi/apps/api/src/pey-client.ts)).

---

## 2. Eventos Webhook Documentados y Mapeo Estricto (`Standard Webhooks`)

- **Cabeceras verificadas sobre bytes crudos (`rawBody`):** `webhook-id`, `webhook-timestamp`, `webhook-signature` (`v1,<base64>` HMAC-SHA256 con secreto `whsec_...`).
- **Anti-replay:** Rechaza `|now - webhook-timestamp| > 300s` y bloquea `webhook-id` repetidos vía restricción `UNIQUE` en `payment_webhook_events`.

| Evento `pey` (`docs.pey.mx`) | Estatus `pey` | Estado Interno | Validaciones Obligatorias |
|---|---|---|---|
| `codi.qr.payment_received` | N/A | `CONFIRMED` | Firma HMAC cruda, `currency = MXN`, `amount == amount_cents`, `transactionId` presente |
| `payment_link.status_updated` | `PROCESSING` | `PROCESSING` | Firma HMAC cruda, `paymentLinkId` existente |
| `payment_link.status_updated` | `PARTIAL` | `PARTIALLY_PAID` | Firma HMAC cruda, suma de `transactions[]` registrada |
| `payment_link.status_updated` | `PAID` | `CONFIRMED` | Firma HMAC cruda, suma de `transactions[] == amount_cents`, `transactionId` presente |
| *Cualquier evento no documentado* | *No mapeado* | `UNMAPPED_EVENT` (HTTP 202) | Registrado en `payment_webhook_events` para revisión en `/v1/stores/:storeId/discrepancies` |

---

## 3. Higiene de Secretos y Configuración Pendiente

| Control | Estado | Evidencia |
|---|---|---|
| Credenciales vía variables de entorno (`PEY_API_KEY`, `PEY_WEBHOOK_SECRET`, `AUTH_TOKEN_SECRET`) | **PASS** | [apps/api/src/index.ts](file:///home/lainux-mint/codi/apps/api/src/index.ts) falla cerrado (`exit(1)`) si faltan `PEY_WEBHOOK_SECRET` o `AUTH_TOKEN_SECRET`. |
| Cero API keys, secretos o llaves privadas en React Native, APK, repositorio o logs | **PASS** | Escaneo `grep` en `packages/domain/src`, `apps/api/src` y `apps/mobile/src` devolvió **0 secretos embebidos** (solo constante literal `'whsec_'` en el parser de prefijo). |
| Conexión de cuenta CLABE del comercio y pruebas en sandbox oficial de `pey` | **BLOCKED** | Pendiente: (1) registrar cuenta de comercio y CLABE en portal `pey`, (2) generar API Key y Webhook Secret `whsec_...` en sandbox, (3) configurar URL HTTPS pública hacia `POST /v1/webhooks/pey` y cargar secretos en gestor de secretos / `.env` local. |

---

## 4. Guía Operativa de Integración Oficial en Sandbox (Sección E — Sin Credenciales en Repo)

### 4.1 Variables de Entorno Requeridas (`apps/api/src/config.ts`)
Configurar exclusivamente vía gestor de secretos o `.env` local (ignorado en `.gitignore`):

| Variable | Local | Sandbox | Producción | Obligatoria |
|---|---|---|---|---|
| `APP_ENV` | `local` | `sandbox` | `production` | Sí |
| `HOST` | `127.0.0.1` (default) | IP privada/contenedor explícita | IP privada detrás de proxy TLS | Sí en sandbox/prod |
| `PORT` | `8787` | `8787` (interno) | Interno detrás de Nginx/Caddy | No (default `8787`) |
| `DB_PATH` | `./merchant-os-api.db` | Ruta persistente cifrada | Ruta persistente + backups PITR | No |
| `PEY_API_BASE_URL` | `https://sandbox.api.pey.mx` | `https://sandbox.api.pey.mx` | `https://api.pey.mx` (HTTPS obligatorio) | No (default por entorno) |
| `PEY_API_KEY` | Opcional (mock) | API Key Sandbox de `pey` | API Key Producción (gestor secretos) | Sí en sandbox/prod |
| `PEY_WEBHOOK_SECRET` | `whsec_...` local | Secreto Webhook Sandbox `whsec_...` | Secreto Webhook Prod `whsec_...` | **Sí (siempre)** |
| `AUTH_TOKEN_SECRET` | ≥32 caracteres aleatorios | ≥32 caracteres aleatorios | ≥32 caracteres rotables (KMS/Secrets) | **Sí (siempre)** |
| `CORS_ALLOWED_ORIGINS` | Vacío o origen dev | Origen app sandbox | `https://app.<dominio>` | Recomendada |
| `TRUST_PROXY` | `false` | `true` (si usa túnel/proxy) | `true` (proxy TLS) | Según proxy |

### 4.2 Procedimiento de Registro de Webhook en `pey`
1. Exponer temporalmente `POST /v1/webhooks/pey` detrás de un túnel HTTPS (ej. Cloudflare Tunnel / proxy TLS) asegurando que el proxy **NO modifique ni re-serialice los bytes crudos del cuerpo HTTP**.
2. En el panel de desarrollador de `pey` (`docs.pey.mx`), registrar la URL HTTPS `https://<host-sandbox>/v1/webhooks/pey` y suscribirse a `codi.qr.payment_received` y `payment_link.status_updated`.
3. Copiar el secreto `whsec_...` al gestor de secretos / `.env` local como `PEY_WEBHOOK_SECRET` (nunca en el repositorio ni en React Native).

### 4.3 Verificación de Firmas (`Standard Webhooks`)
1. Leer bytes crudos exactos (`rawBody`).
2. Extraer `webhook-id`, `webhook-timestamp` y `webhook-signature`.
3. Verificar `|nowSec - Number(webhook-timestamp)| <= 300` (anti-replay).
4. Calcular `HMAC-SHA256(base64_decode(whsec_secret), "${webhook-id}.${webhook-timestamp}.${rawBody}")` y comparar con `timingSafeEqual` contra cada firma `v1,<base64>`.
5. Verificar unicidad de `webhook-id` en `payment_webhook_events` antes de aplicar cambios.

### 4.4 Procedimiento de Prueba de Pago en Sandbox (Sin Dinero Real)
1. Iniciar API en modo sandbox (`APP_ENV=sandbox HOST=127.0.0.1 ... pnpm --filter @merchant-os/api dev`).
2. Registrar usuario inicial `OWNER` (`POST /v1/auth/register`) y obtener token Bearer (`POST /v1/auth/login`).
3. Crear cobro CoDi QR (`POST /v1/payments/codi-qr` con `idempotencyKey` único) y verificar respuesta `201` (`status: PENDING`, `qrPayload`).
4. Simular o completar el pago **únicamente en entorno sandbox de `pey`** (nunca cargos reales).
5. Verificar en logs de `pey` respuesta HTTP `200`, en DB actualización a `CONFIRMED`, y desde el cliente móvil `GET /v1/stores/:storeId/payment-events?sinceSeq=0`.

### 4.5 Procedimiento de Conciliación y Recuperación
1. **Intención incierta (`PROCESSING` por timeout / respuesta perdida):** NO generar otro QR automático; el reintento devuelve `409 PAYMENT_INTENT_IN_FLIGHT_OR_UNCERTAIN` y `/expire` bloquea expiración manual (`409`). Si `pey` sí creó el QR y posteriormente llega el webhook con `reference = intentId`, `PeyWebhookProcessor` lo concilia automáticamente y rellena `provider_intent_id`.
2. **Discrepancias (sobrepago, pago post-expiración, venta cancelada, evento fuera de orden o no mapeado):** Consultar `GET /v1/stores/:storeId/discrepancies` con token `OWNER` para revisión manual y acción compensatoria documentada.
3. **Recuperación tras cierre/reinicio de app móvil:** Al volver a primer plano, la app consulta `GET /v1/stores/:storeId/payment-events?sinceSeq=<lastSeq>` y sincroniza localmente los cobros confirmados.
