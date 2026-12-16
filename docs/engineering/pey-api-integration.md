# Merchant OS — Guía Oficial de Integración `pey` API CoDi® (Producción / LIVE)

**Estado:** Implementación completa en dominio, backend y móvil; pruebas automatizadas **29/29 PASS**; APK DEBUG y QA compilados.  
**Pruebas LIVE / cobros reales:** **NO ejecutados todavía** — requieren configuración protegida de credenciales, túnel/servidor HTTPS público y autorización humana explícita del importe y cuenta bancaria receptora.

---

## 1. Documentación oficial de referencia (`docs.pey.mx`)

- API CoDi: https://docs.pey.mx/docs/api/codi-api/
- Crear QR (`POST /codi/qr`): https://docs.pey.mx/docs/api/create-qr/
- Configurar webhooks: https://docs.pey.mx/docs/tutorials/getting-started/set-up-webhooks/
- Webhook QR pagado (`codi.qr.payment_received`): https://docs.pey.mx/docs/webhooks/codi/qr/
- Crear API Key: https://docs.pey.mx/docs/tutorials/getting-started/create-an-api-key/

> **Aviso de entorno LIVE:** La documentación oficial de `pey` marca Sandbox como *«Coming soon»*. La URL oficial **`https://api.pey.mx`** corresponde a **PRODUCCIÓN LIVE (dinero real vía Banxico CoDi)**. Nunca asumir que una API Key es sandbox por su nombre.

---

## 2. Variables de entorno requeridas (solo en el backend — NUNCA en móvil ni Git)

| Variable | Requerida | Descripción | Ejemplo de formato (sin secretos reales) |
|---|---|---|---|
| `APP_ENV` | Sí | Entorno de ejecución (`local` \| `sandbox` \| `production`). | `production` (o `local` en pruebas con `adb reverse`) |
| `HOST` | Sí en prod | Interfaz de escucha del API (`127.0.0.1` por defecto en `local`). | `127.0.0.1` |
| `PORT` | Opcional | Puerto HTTP local del backend (`8787` por defecto). | `8787` |
| `DB_PATH` | Opcional | Ruta del archivo SQLite del backend (`./merchant-os-api.db`). | `/var/lib/merchant-os/api.db` |
| `PEY_BASE_URL` | Opcional | URL oficial de `pey` (`https://api.pey.mx` por defecto; requiere HTTPS en `production`). Acepta fallback `PEY_API_BASE_URL`. | `https://api.pey.mx` |
| `PEY_API_KEY` | Sí para CoDi | API Key de `portal.pey.mx` vinculada a la cuenta receptora CoDi. | *(inyectar desde secret manager / shell protegido)* |
| `PEY_WEBHOOK_SECRET` | Sí | Secreto de firma Standard Webhooks del portal `pey` (prefijo `whsec_`). | *(inyectar desde secret manager / shell protegido)* |
| `AUTH_TOKEN_SECRET` | Sí | Secreto HMAC de ≥ 32 caracteres para firmar sesiones Bearer del backend. | *(generar con `openssl rand -hex 32`)* |
| `CORS_ALLOWED_ORIGINS` | Opcional | Lista separada por comas de orígenes permitidos. | `https://app.tu-comercio.mx` |
| `TRUST_PROXY` | Opcional | `true` si corre detrás de reverse proxy / túnel HTTPS (Caddy, Nginx, Cloudflare Tunnel). | `true` |

### Arranque seguro del backend en Linux (variables solo en memoria del proceso)
```bash
export APP_ENV=local
export HOST=127.0.0.1
export PORT=8787
export PEY_BASE_URL=https://api.pey.mx
export PEY_API_KEY="<TU_PEY_API_KEY>"
export PEY_WEBHOOK_SECRET="<TU_WHSEC_DE_PEY>"
export AUTH_TOKEN_SECRET="$(openssl rand -hex 32)"
export TRUST_PROXY=true

pnpm --filter @merchant-os/api start
```

Comprobación rápida de salud:
```bash
curl -s http://127.0.0.1:8787/health
# => {"ok":true,"service":"merchant-os-api"}
```

---

## 3. Contrato oficial implementado

### A. Generación de QR (`POST /v1/payments/codi-qr` → `POST https://api.pey.mx/codi/qr`)
- **Backend valida:** autenticación Bearer + pertenencia a `storeId` + `amountCents > 0` + estado de venta (`OPEN`/`PARTIALLY_PAID`) y saldo pendiente (`amountCents <= amount_due_cents`) + idempotencia por `idempotencyKey` y guardia única por venta activa.
- **Payload enviado a `pey`:**
  ```json
  {
    "amount": 150.5,
    "concept": "Venta Cafe Molido 500g",
    "numRef": "7654321",
    "expiration": 600,
    "metadata": {
      "storeId": "str_acceptance",
      "saleId": "sal_...",
      "paymentIntentId": "pi_..."
    }
  }
  ```
- **Reglas estrictas:**
  - `amount`: número JSON en pesos MXN derivado de centavos enteros (`Number((amountCents / 100).toFixed(2))`).
  - `concept`: saneado y limitado a máximo **40 caracteres**.
  - `numRef`: referencia numérica estricta `^[0-9]{1,7}$` (1–7 dígitos).
  - `expiration`: entero en segundos (`0` o `>= 360`; por defecto `600`).
  - **Nunca marca la venta como pagada** por recibir HTTP `201` ni por mostrar el QR.
- **Respuesta guardada y devuelta a la app móvil:** `paymentIntentId`, `codiQrId`, `numRef`, `concept`, `qrString` (y alias `qrPayload`), `expirationSeconds`, `expiresAt`, más respaldo completo `provider_raw_response` en `payment_intent_reconciliation`.
- **Manejo de errores `pey`:**
  - `400`/`422` → `FAILED` (`400 PEY_BAD_REQUEST`)
  - `401`/`403` → `FAILED` (`502 PEY_AUTH_FAILED`)
  - `429` → `PROCESSING` incierto (`429 PEY_RATE_LIMITED`, bloquea emisión de 2.º QR)
  - `500`/`502`/`503`/`504`/timeout → `PROCESSING` incierto (`502`/`503`/`504`, bloquea emisión de 2.º QR hasta conciliar)

### B. Recepción y verificación de webhooks (`POST /v1/webhooks/pey`)
- Lee el cuerpo HTTP crudo exacto (`readRawBody`) **antes** de parsear JSON.
- Valida firma **Standard Webhooks** (`webhook-id`, `webhook-timestamp`, `webhook-signature` `v1,...`) con `timingSafeEqual` y ventana anti-replay de ±300 s.
- Soporta el payload plano oficial `codi.qr.payment_received` (`codiQrId`, `numRef`, `amount`, `concept`, `datePaid`, `transactionId`, `apiKeyId`, `metadata`).
- **Deduplicación doble:** por `webhook-id` **y** por `provider_transaction_id` (`transactionId`).
- **Protección contra pagos múltiples en un mismo QR vigente:**
  - Si un QR ya está `CONFIRMED` y llega un segundo pago auténtico con un nuevo `transactionId`:
    - **No** duplica la venta ni altera `sales.paid_cents` ni el cajón de efectivo.
    - Registra `DISCREPANCY_FLAGGED` (`ADDITIONAL_PAYMENT_RECEIVED`) en `payment_webhook_events`.
    - Incrementa `additional_payment_count` y `additional_payment_total_cents` en `payment_intent_reconciliation`.
    - Emite un evento recuperable `ADDITIONAL_PAYMENT_REVIEW` en `payment_status_events` para que la app muestre **`PAGO ADICIONAL / REVISIÓN`** y permita conciliar el dinero extra recibido sin perderlo.

### C. Consulta de estado y recuperación con app cerrada
- `GET /v1/payments/:paymentIntentId` (autenticado por tienda): devuelve estado autoritativo persistido (`displayStatus`: `PENDING` | `PAID` | `EXPIRED` | `ERROR` | `ADDITIONAL_PAYMENT_REVIEW`), `providerTransactionId`, `additionalPaymentCount`, `additionalPaymentTotalCents` y `reviewReason`.
- `GET /v1/stores/:storeId/payment-events?sinceSeq=N`: cursor monotónico para reconciliar confirmaciones y revisiones de pago adicional incluso si Merchant OS estuvo cerrado durante el pago.

---

## 4. Cómo habilitar el endpoint HTTPS público para webhooks de `pey`

`pey` **NO** puede enviar webhooks a `http://127.0.0.1:8787`. Para pruebas LIVE controladas o producción, expón únicamente el backend mediante HTTPS TLS válido:

### Opción A (Producción recomendada — servidor propio / VPS + Reverse Proxy TLS)
- Despliega `@merchant-os/api` escuchando en `127.0.0.1:8787` (`TRUST_PROXY=true`).
- Configura Caddy o Nginx con certificado TLS automático apuntando `https://api.tu-dominio.mx` → `http://127.0.0.1:8787`.
- Registra en `portal.pey.mx` → **Developer → Webhooks** la URL:
  `https://api.tu-dominio.mx/v1/webhooks/pey`
- Suscribe el evento: `codi.qr.payment_received` (y opcionalmente `payment_link.status_updated`).
- Copia el secreto `whsec_...` generado por `pey` a `PEY_WEBHOOK_SECRET` y reinicia el backend.

### Opción B (Desarrollo controlado con túnel HTTPS temporal + Xiaomi USB)
1. Instalar `cloudflared` (sin abrir puertos en el router):
   ```bash
   cloudflared tunnel --url http://127.0.0.1:8787
   ```
2. Verificar accesibilidad externa:
   ```bash
   curl -s https://<subdominio>.trycloudflare.com/health
   # Debe responder {"ok":true,"service":"merchant-os-api"}
   ```
3. Registrar `https://<subdominio>.trycloudflare.com/v1/webhooks/pey` en `portal.pey.mx` y asignar el `whsec_...` resultante a `PEY_WEBHOOK_SECRET`.
4. Para que el Xiaomi físico acceda al backend local durante desarrollo:
   ```bash
   adb -s YLSOGYCA4H5579WO reverse tcp:8787 tcp:8787
   ```
   *(Para `app-debug.apk` agregar también `adb reverse tcp:8081 tcp:8081`; `app-qa.apk` lleva el bundle JS embebido.)*
5. En Merchant OS (perfil `ENTORNO ACEPTACIÓN QA`), ir a **Equipo → Sync (Opc.)**, indicar `http://127.0.0.1:8787` e iniciar sesión remota con la cuenta OWNER del backend.

---

## 5. Requisitos pendientes antes de ejecutar la primera transacción real (LIVE)

1. **Credenciales LIVE en entorno protegido:** definir `PEY_API_KEY`, `PEY_WEBHOOK_SECRET` y `AUTH_TOKEN_SECRET` únicamente en variables de entorno del backend.
2. **Endpoint HTTPS público verificado:** desplegar el backend con TLS o levantar túnel HTTPS temporal y confirmar `GET /health` desde internet + registro del webhook en `portal.pey.mx`.
3. **Verificación de cuenta bancaria receptora:** confirmar en `portal.pey.mx` que la cuenta CoDi vinculada a la API Key pertenece exclusivamente al propietario (nunca terceros sin autorización).
4. **Autorización humana explícita pre-pago:** aprobar el entorno **LIVE (`https://api.pey.mx`)**, la cuenta receptora y el importe exacto de micro-prueba (ej. `$0.01 MXN` o `$1.00 MXN`) antes de emitir el QR real y escanearlo desde el segundo teléfono bancario.
5. **Instalación de la APK actualizada (`app-qa.apk` o `app-debug.apk`) in-place** (`adb install -r`, sin `pm clear` ni desinstalación, operando exclusivamente en `merchant_os_acceptance.db`).
