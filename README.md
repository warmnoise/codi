# Merchant OS

**Tu celular Android es todo el punto de venta de tu tienda: cobra con CoDi (vía `pey`), efectivo, tarjeta o link, escanea códigos de barras, lleva tu caja, libreta de fiado, inventario y equipo — sin terminales caras, sin PC y sin rentas mensuales.**

> Proyecto independiente integrado con **CoDi** de Banco de México mediante el API oficial de **pey** para el **Hackatón México 2026**.

---

## En 30 segundos: ¿Qué resuelve Merchant OS?

Millones de tienditas, abarrotes, fondas, papelerías y comercios de barrio operan sin software de punto de venta porque las soluciones tradicionales exigen **hardware propietario, computadoras fijas, lectores con comisiones por venta o rentas mensuales**.

**Merchant OS** convierte **cualquier teléfono Android** (y un grupo de teléfonos sincronizados para dueño y cajeros) en una terminal completa de mostrador y administración comercial:

- **Cero hardware externo**: cobras, escaneas productos con la cámara del celular, cierras caja y administras tu equipo desde el mismo teléfono.
- **Cobros omnicanal**: QR CoDi en vivo (vía `api.pey.mx`), Link de cobro, Efectivo y Tarjeta desde un teclado rápido.
- **Operación real de tienda**: Caja y utilidad operativa en tiempo real, Libreta de fiado con límites y abonos, Stock con escáner de barras, Historial del día y exportación CSV para contador.
- **Offline-first + Modo Grupo**: funciona de forma autónoma en el celular (`localStorage` + APK nativo) o sincronizado por tienda con roles (`OWNER` y `CASHIER`) sobre SQLite.

<p align="center">
  <img src="docs/assets/capturas/demo-flujo.gif" width="240" alt="Demostración en vivo en Xiaomi: escáner de código de barras cargando precio automático e historial del día" />
</p>

---

## Impacto y contexto en México

- **Más de 1 millón de abarrotes**: los [Censos Económicos 2024 del INEGI](https://www.inegi.org.mx/contenidos/programas/ce/2024/doc/rd_infcom_ce24.pdf) registran **1,063,448 establecimientos** y **2,132,756 personas ocupadas** en el comercio al por menor de abarrotes y alimentos.
- **Baja adopción de terminales**: en la [Encuesta #25 Pulso de la Tiendita de Barrio 2025 de ANPEC](https://www.anpec.com.mx/encuestas/10Encuesta25.pdf), solo **13.8%** de 3,000 comerciantes encuestados cuenta con terminal bancaria.
- **El costo de las comisiones**: según [Banxico](https://www.banxico.org.mx/sistemas-de-pago/codi-cobro-digital-banco-me.html), CoDi no genera comisiones adicionales por transferencia electrónica, mientras que las tasas de descuento de tarjeta por agregador promedian entre **1.42% y 3.55%** ([reporte Banxico](https://www.banxico.org.mx/servicios/tasas-de-descuento-para-tarjetas-de-debito-por-gir/%7B26C0F4CD-F244-5486-EFD5-E0B212ACF2D3%7D.pdf)).

---

## Cómo funciona en mostrador (en 3 pasos)

1. **Captura o escanea**: ingresa el monto en la calculadora **VENDER** o escanea el código de barras del producto con la cámara (**OTROS → Escanear código de barras**) para cargar su precio automáticamente desde **Stock**.
2. **Elige cómo cobrar**: genera un **QR CoDi** en vivo (`api.pey.mx`), envía un **Link de cobro**, o registra **Efectivo / Tarjeta** en un toque.
3. **Control total al instante**: cada cobro actualiza **Historial**, **Cajas y Finanzas** (utilidad, efectivo esperado y CSV contable) y, si es a crédito, la **Libreta de fiado**.

---

## Evidencia visual real (Xiaomi físico — Android)

<table>
  <tr>
    <td align="center"><img src="docs/assets/capturas/01-vender-otros.png" width="185" alt="Calculadora y menú Otros métodos" /></td>
    <td align="center"><img src="docs/assets/capturas/02-codi-qr.png" width="185" alt="QR CoDi en vivo con referencia bancaria e ID pey" /></td>
    <td align="center"><img src="docs/assets/capturas/03-pago-confirmado.png" width="185" alt="Comprobante de pago confirmado" /></td>
    <td align="center"><img src="docs/assets/capturas/07-escaner-barras.png" width="185" alt="Auto-carga de precio al escanear código de barras" /></td>
  </tr>
  <tr>
    <td align="center"><b>1. Vender y Otros</b><br/>Efectivo, Tarjeta y Escáner.</td>
    <td align="center"><b>2. QR CoDi en vivo</b><br/>Payload Banxico completo + <code>REF. BANCO</code>.</td>
    <td align="center"><b>3. Pago confirmado</b><br/>Comprobante con referencia y hora.</td>
    <td align="center"><b>4. Escáner → Precio</b><br/>Lee código y carga <code>$22.00</code> automático.</td>
  </tr>
  <tr>
    <td align="center"><img src="docs/assets/capturas/04-caja-finanzas.png" width="185" alt="Cajas y Finanzas con desglose y CSV" /></td>
    <td align="center"><img src="docs/assets/capturas/05-fiado.png" width="185" alt="Libreta de fiado con +Fiar y Abonar" /></td>
    <td align="center"><img src="docs/assets/capturas/06-stock.png" width="185" alt="Inventario Stock y proveedores" /></td>
    <td align="center"><img src="docs/assets/capturas/09-equipo.png" width="185" alt="Equipo y roles de tienda" /></td>
  </tr>
  <tr>
    <td align="center"><b>5. Caja y Finanzas</b><br/>Utilidad, efectivo y CSV mensual.</td>
    <td align="center"><b>6. Libreta de Fiado</b><br/><code>+ FIAR</code> con límite y <code>ABONAR</code>.</td>
    <td align="center"><b>7. Stock y Proveedores</b><br/>Alta con SKU, barras y costo.</td>
    <td align="center"><b>8. Equipo (Grupo)</b><br/>Roles <code>OWNER</code> / <code>CASHIER</code> y sync.</td>
  </tr>
</table>

---

## Flujo de integración CoDi con `pey`

```mermaid
sequenceDiagram
    participant C as Celular (Merchant OS)
    participant API as Backend (@merchant-os/api)
    participant PEY as API pey (https://api.pey.mx)
    participant B as App Bancaria del Cliente

    C->>API: POST /v1/payments/codi-qr (monto, concepto, idempotencyKey)
    API->>PEY: POST /codi/qr (amount MXN, concept <=40, numRef 7 digitos, expiration >=360s)
    PEY-->>API: id + qrString (payload Banxico CoDi)
    API-->>C: qrString + numRef + codiQrId
    C->>C: Renderiza QR ISO/IEC 18004 (versiones 1-40, libreria qrcode)
    B->>PEY: Cliente escanea QR y autoriza pago CoDi
    PEY->>API: POST /v1/webhooks/pey (Standard Webhooks HMAC + anti-replay)
    API-->>C: Estado CONFIRMED via polling /v1/payments/:id
```

> **Nota sobre modos de ejecución:** En **modo sincronizado con backend** (`apps/api` expuesto con HTTPS TLS público registrado en `portal.pey.mx`), la confirmación automática llega por webhook firmado (`Standard Webhooks`) y se refleja vía polling. En **modo APK autónomo de prueba** (`VITE_PEY_DIRECT_QR=true`), el teléfono genera el QR CoDi directo contra `api.pey.mx` vía `CapacitorHttp` y utiliza confirmación manual en pantalla (`CONFIRMAR PAGO RECIBIDO`) al no contar el teléfono con endpoint HTTPS público para webhooks.

---

## Arquitectura actual (rama `merchant-os`)

```mermaid
flowchart LR
    subgraph Mobile["App Android Nativa / Web (apps/front)"]
        UI["React 19 + Vite 8 + Tailwind v4"]
        CAP["Capacitor 7 (Android APK + CapacitorHttp)"]
        LS["Persistencia local (localStorage)"]
    end

    subgraph Shared["Dominio Compartido (packages/domain)"]
        FSM["Maquina de estados de pago + Dinero en centavos"]
        SYNC["Outbox Sync + Standard Webhooks + Auth"]
    end

    subgraph Server["Backend Opcional Grupo (apps/api)"]
        HTTP["Node.js 24 HTTP + Bearer Auth + RBAC"]
        DB["SQLite (node:sqlite, 15+ tablas)"]
        PEY["HttpPeyClient (api.pey.mx)"]
    end

    UI --> CAP
    UI --> LS
    UI --> Shared
    CAP -->|HTTPS /api| HTTP
    HTTP --> Shared
    HTTP --> DB
    HTTP --> PEY
```

### Estructura del monorepo
- `apps/front/`: frontend React 19 + TypeScript + Vite 8 + Tailwind CSS v4 + **Capacitor 7** (`apps/front/android/`). Es la app móvil y web activa en esta rama.
- `apps/api/`: servidor Node.js 24 con SQLite (`node:sqlite`), autenticación Bearer/PBKDF2, sincronización multi-dispositivo (`/v1/sync/mutations`, `/v1/stores/:id/restore`), adaptador `api.pey.mx` (`HttpPeyClient`) e ingress aislado para webhooks (`webhook-ingress`).
- `packages/domain/`: contratos de dominio, máquina de estados de pago, motor de tienda, aritmética entera en centavos y utilidades de validación HMAC.
- `docs/engineering/`: auditorías técnicas y [benchmark comparativo de README](docs/engineering/readme-benchmark.md).

*(Nota: la antigua carpeta `apps/mobile` de React Native fue removida en el historial de esta rama y reemplazada por `apps/front` + Capacitor 7.)*

---

## Estado real de las funcionalidades (auditoría verificada)

| Capacidad | Estado | Evidencia / Detalle real |
|---|---|---|
| **Calculadora VENDER y cobro Efectivo / Tarjeta** | `IMPLEMENTADA Y VERIFICADA` | `apps/front/src/pages/calculator/Calculator.tsx` probado en Xiaomi; registra venta y navega a Historial. |
| **Generación de QR CoDi (`POST /codi/qr`)** | `IMPLEMENTADA Y VERIFICADA` | `HttpPeyClient` + `createDirectPeyCodiQr` + encoder `qrcode` (versiones 1–40 para payloads Banxico de 472 bytes). Probado en vivo contra `https://api.pey.mx`. |
| **Confirmación automática CoDi por webhook** | `IMPLEMENTADA` | `POST /v1/webhooks/pey` con verificación `Standard Webhooks` (`timingSafeEqual`) probada en suite E2E; requiere servidor con HTTPS público registrado en `portal.pey.mx`. |
| **Confirmación manual de cobro CoDi en APK** | `IMPLEMENTADA Y VERIFICADA` | Botón `CONFIRMAR PAGO RECIBIDO` en `QRWindow` con `REF. BANCO`, `ID CODI / PEY` y comprobante en `PaymentApproved`. |
| **Link de cobro (`POST /payment-link/create`)** | `IMPLEMENTADA` | Endpoint en `apps/api` y cliente en `apps/front` (requiere sesión de tienda en `Equipo`). |
| **Escáner de código de barras + enlace a Stock** | `IMPLEMENTADA Y VERIFICADA` | `BarcodeScannerModal` (cámara `BarcodeDetector` + captura manual) conectado a `pinocchio_stock_products` para cargar precio automático. |
| **Cajas, Finanzas y exportación CSV** | `IMPLEMENTADA Y VERIFICADA` | `CashAndFinances.tsx` + `financeCalculations.ts`; ventas netas, efectivo esperado, entradas/gastos extraordinarios y CSV contable. |
| **Libreta de Fiado (`+ FIAR` y `ABONAR`)** | `IMPLEMENTADA Y VERIFICADA` | `Fiado.tsx` + `useFiadoBook.ts`; alta de clientes, validación de límite de crédito, abono parcial/total con reflejo en caja y persistencia local. |
| **Stock y Proveedores** | `IMPLEMENTADA Y VERIFICADA` | `Stock.tsx` + `useStockManager.ts`; alta, listado y persistencia local + hidratación vía `/restore` con sesión `OWNER`. |
| **Equipo, roles (`OWNER`/`CASHIER`) y Sync** | `IMPLEMENTADA Y VERIFICADA` | `Team.tsx` + `apps/api` SQLite; alta de usuarios, cambio de rol, desactivación y pruebas multi-dispositivo verificadas. |
| **Pruebas automatizadas (`domain` + `api`)** | `IMPLEMENTADA Y VERIFICADA` | `pnpm typecheck` en verde y `pnpm test` con **35/35 pruebas pasando** (13 en `@merchant-os/domain`, 22 en `@merchant-os/api`). |

---

## Pruébalo en 2 minutos

### Requisitos
- Node.js `>= 24.0.0` y `pnpm` (`pnpm@12.29.0`)
- Para compilar APK Android: JDK 17 y Android SDK (opcional si solo pruebas en Web)

### 1. Clonar, instalar y verificar pruebas
```bash
git clone -b merchant-os https://github.com/warmnoise/codi.git
cd codi
pnpm install
pnpm typecheck
pnpm test
```

### 2. Levantar el backend local (`@merchant-os/api`)
```bash
cp apps/api/.env.example apps/api/.env
# Edita apps/api/.env con tus credenciales de portal.pey.mx (PEY_API_KEY, PEY_WEBHOOK_SECRET)
pnpm --filter @merchant-os/api dev
```

### 3. Probar en Web (navegador o celular en la misma red)
```bash
pnpm --filter pinocchio-r-front dev --host
```

### 4. Compilar e instalar el APK nativo en Android
```bash
pnpm --filter pinocchio-r-front android:apk
adb install -r apps/front/android/app/build/outputs/apk/debug/app-debug.apk
```

---

## Seguridad y cumplimiento (Hackatón México)

- **Independencia de marca**: **Merchant OS** es un producto independiente integrado con **CoDi** mediante el API oficial de **pey** (no representa un producto oficial de pey ni de Banco de México).
- **Resguardo de credenciales**: `apps/api/.env`, `apps/front/.env.production` y `*.db` están excluidos en `.gitignore`. En distribución pública, las credenciales `PEY_API_KEY` y `PEY_WEBHOOK_SECRET` deben vivir **exclusivamente en el servidor** (`apps/api`), nunca embebidas en clientes públicos.
- **Integridad de webhooks**: `apps/api` valida firma HMAC (`webhook-id`, `webhook-timestamp`, `webhook-signature`) con `timingSafeEqual`, ventana anti-replay y deduplicación por `provider_transaction_id`.

---

## Roadmap

- **Corto plazo**: publicación de backend con TLS + webhook público en `portal.pey.mx` para confirmación push automática en el APK sin servidor local; lectura de códigos de barras directos en pantalla de Stock.
- **Mediano plazo**: impresión térmica Bluetooth ESC/POS de tickets y cortes de caja desde Android; recordatorios de abono de fiado por WhatsApp.
- **Largo plazo**: analítica de inventario de baja rotación y reportes fiscales simplificados para comercios de barrio.
