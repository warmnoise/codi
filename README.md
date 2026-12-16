# Merchant OS — El Punto de Venta Completo en tu Celular

> **Convierte cualquier teléfono Android en una terminal de cobro omnicanal, caja registradora, libreta de fiado, inventario con escáner y centro administrativo de equipo — sin rentas mensuales, sin lectores costosos y sin depender de una computadora.**

---

## El problema que resolvemos

Millones de tienditas, abarrotes, fondas, papelerías y comercios de barrio siguen fuera del ecosistema digital porque los puntos de venta tradicionales exigen **hardware propietario caro, computadoras fijas, terminales con comisiones o rentas mensuales**.

**Merchant OS** invierte ese modelo: **todo gira en torno al celular**. Un solo teléfono (o un grupo de teléfonos sincronizados para dueño, gerentes y cajeros) basta para cobrar, controlar la caja, fiar con límites, escanear productos y cerrar el día.

---

## ¿Qué puede hacer Merchant OS hoy?

### 1. Cobros omnicanal desde el celular (`VENDER`)
- **QR CoDi en vivo (Banxico / `api.pey.mx`)**: genera códigos QR CoDi reales con referencia numérica bancaria de 7 dígitos (`REF. BANCO`), `ID CODI / PEY`, monto exacto, expiración configurable (`600s`) y pantalla de comprobante compartible/descargable.
- **Link de cobro**: genera enlaces de pago listos para compartir por WhatsApp o portapapeles.
- **Pago en Efectivo y Pago con Tarjeta (`OTROS`)**: registra cobros alternativos en un toque y te lleva directo al **Historial del día**, actualizando ventas y movimientos de caja al instante.
- **Escáner de código de barras con la cámara del celular (`OTROS`)**: lectura en tiempo real (`BarcodeDetector` + entrada manual) conectada al inventario de **Stock** para cargar nombre y precio directo en la calculadora.

### 2. Operación completa de tienda en el bolsillo
- **Cajas y Finanzas (`CAJA`)**:
  - Cálculo en tiempo real de **Utilidad Operativa Estimada** y **Efectivo Esperado en Caja**.
  - Desglose financiero: *Ventas Netas*, *Cobros Efectivos (Caja + Digital)*, *Cuentas por Cobrar (Fiado)*, *Costo Mercancía (COGS)*, *Ingresos sin Costo Conocido* y *Gastos Operativos*.
  - Registro de **entradas y gastos extraordinarios** con motivo obligatorio.
  - **Exportación CSV mensual para contador** en un clic.
- **Libreta de Fiado (`FIADO`)**:
  - Alta de clientes con teléfono (10 dígitos) y **límite de crédito**.
  - Botón **`+ FIAR`** (valida que no se exceda el límite) y **`ABONAR`** (abono parcial o liquidación total con registro automático en caja).
- **Stock e Inventario (`STOCK`)**:
  - Alta manual de productos (nombre, SKU, código de barras, precio de venta y costo unitario) y listado inmediato de productos registrados.
  - Directorio de **proveedores** con teléfono.
- **Historial de Operaciones (`HISTORIAL`)**:
  - Auditoría de **ventas registradas del día** (CoDi, Efectivo, Tarjeta) y **movimientos de caja** filtrables (`TODOS`, `ENTRADAS`, `GASTOS`).

### 3. Administración en grupo y operación Offline-First (`EQUIPO`)
- **Roles por tienda**: el dueño (`OWNER`) puede operar como dispositivo principal, crear usuarios para **cajeros** y **gerentes**, rotar credenciales y controlar accesos.
- **Funciona con o sin servidor**:
  - **Modo autónomo en APK**: persistencia local en el teléfono (`localStorage` para ventas, caja, fiado y stock) y generación directa de QR CoDi vía `CapacitorHttp` contra `https://api.pey.mx`.
  - **Modo sincronizado con API**: respaldo en SQLite, sesiones Bearer, idempotencia, recuperación por snapshot (`/restore`) y recepción de webhooks CoDi (`Standard Webhooks`).

---

## Arquitectura del Monorepo

```text
codi/
├── apps/
│   ├── front/          # React 19 + TypeScript + Vite + Tailwind + Capacitor 7 (Web & APK Android)
│   └── api/            # Node.js + TypeScript + SQLite + Adaptador oficial api.pey.mx + Webhooks
└── packages/
    └── domain/         # Contratos, máquina de estados de pago, cliente API y controlador compartido
```

### Ramas del repositorio
- `merchant-os`: rama principal del producto completo (App Android nativa con Capacitor + Web + API + documentación).
- `feat/android-apk`: rama de trabajo de la integración Capacitor Android y flujo directo en celular.
- `web`: versión web pura de `apps/front`.
- `main`: base original del backend (`@merchant-os/api`) y dominio (`@merchant-os/domain`).

---

## Stack Tecnológico

- **Mobile Nativo & Web**: React 19, TypeScript, Vite 8, Tailwind CSS v4, React Router, Capacitor 7 (`CapacitorHttp`, `Camera`), `qrcode` (ISO/IEC 18004 versiones 1–40).
- **Backend & Pagos**: Node.js 24 (`--experimental-strip-types`), SQLite (`node:sqlite`), integración oficial `https://api.pey.mx` (`POST /codi/qr`, `POST /payment-link/create`), verificación HMAC `Standard Webhooks`.
- **Monorepo**: `pnpm` workspaces.

---

## Guía rápida de ejecución

### 1. Instalar dependencias y verificar tipos
```bash
pnpm install
pnpm typecheck
```

### 2. Levantar la API local (opcional para modo grupo / webhooks)
Copia `apps/api/.env.example` a `apps/api/.env`, completa tus llaves de `portal.pey.mx` y ejecuta:
```bash
pnpm --filter @merchant-os/api dev
```

### 3. Ejecutar en Web
```bash
pnpm --filter pinocchio-r-front dev --host
```

### 4. Compilar e instalar el APK nativo en Android
Configura `apps/front/.env.production` si deseas habilitar el modo QR directo (`VITE_PEY_DIRECT_QR=true`, `VITE_PEY_BASE_URL=https://api.pey.mx`, `VITE_PEY_API_KEY=...`) y ejecuta:
```bash
pnpm --filter pinocchio-r-front android:apk
adb install -r apps/front/android/app/build/outputs/apk/debug/app-debug.apk
```

---

## Seguridad y cumplimiento (Hackatón México)
- **Nombre e independencia**: **Merchant OS** es una solución independiente integrada con **CoDi** mediante el API oficial de **pey** (no es un producto oficial de pey ni de Banco de México).
- **Resguardo de credenciales**: las llaves (`PEY_API_KEY`, `PEY_WEBHOOK_SECRET`, `AUTH_TOKEN_SECRET`) viven exclusivamente en el backend (`apps/api/.env`, excluido de Git) y **nunca** deben incluirse en repositorios públicos ni en compilaciones cliente distribuidas a terceros. El modo directo (`VITE_PEY_DIRECT_QR`) es únicamente para pruebas locales controladas en dispositivo de desarrollo.
- **Validación criptográfica**: `apps/api` verifica las firmas `webhook-id`, `webhook-timestamp` y `webhook-signature` (`Standard Webhooks`) con `timingSafeEqual` y deduplicación por `provider_transaction_id`.
- **Originalidad y dependencias**: la integración con CoDi vía el API de pey, el backend SQLite, el dominio compartido y la app móvil Android con Capacitor se construyeron durante el Periodo de Construcción usando librerías open source (`React`, `Vite`, `Tailwind CSS`, `Capacitor`, `qrcode`).
