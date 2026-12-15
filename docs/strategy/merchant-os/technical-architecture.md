# Arquitectura Técnica — Offline-First, Móvil e IA (`technical-architecture.md`)

## 1. Stack Móvil y Presupuestos para Android Gama Baja
- **Framework Móvil:** **React Native (New Architecture / JSI + Hermes)** para Android + iOS. Elegido sobre Flutter porque Stripe mantiene oficialmente `@stripe/stripe-terminal-react-native` (crítico para Tap-to-Pay Android & iPhone en V1) y permite compartir esquemas TypeScript con el backend.
- **Presupuestos de Rendimiento (Android 10–14, 2–4GB RAM):**
  - Tamaño APK **<50 MB** (ABI splits `arm64-v8a` / `armeabi-v7a`, Hermes bytecode, WebP/SVG).
  - Arranque en frío **<1.8 seg** (arranca directo al POS sobre SQLite local; analítica e IA con carga diferida).
  - Consumo RAM **<150 MB**.

## 2. Persistencia Local, Funcionamiento Offline y Sincronización
- **Base de Datos Local:** **SQLite (`op-sqlite` + cifrado SQLCipher)** con respaldo automático cifrado en la nube (PostgreSQL multi-tenant con Row-Level Security `tenant_id`).
- **MVP (1 dispositivo):** SQLite local + cola de sincronización idempotente (*outbox*) hacia Postgres para respaldo y recuperación inmediata ante robo/pérdida del teléfono (vía OTP/WhatsApp).
- **V1 (Multi-dispositivo / Multi-tienda):** **PowerSync** transmitiendo deltas WAL entre Postgres y SQLite.
- **Resolución de Conflictos (Regla de Oro):** **NUNCA usar Last-Write-Wins (LWW) para inventario o caja.** Usar un **log inmutable de eventos delta** (`SALE_ITEM -2`, `RESTOCK +24`, `CASH_IN +500`, `VOID`) con **Hybrid Logical Clocks (HLC)** + `device_id`. Los saldos de inventario y caja son vistas materializadas deterministas sobre el log. Solo metadatos (nombre/precio) usan LWW por campo.

## 3. Escáner de Cámara, Catálogo MX y Periféricos
- **Escáner <1 seg Offline:** `react-native-vision-camera` + **Google ML Kit** (Android) / **Apple Vision** (iOS) para lectura offline instantánea de EAN-13 (`750` MX).
- **Catálogo de Productos:** En MVP, consulta bajo demanda por código de barras + captura rápida (evita peso inicial innecesario). En V1, catálogo SQLite FTS5 comprimido (~20 MB) con ~40,000 SKUs CPG mexicanos (Open Food Facts MX + grafo colaborativo anonimizado).
- **Periféricos Opcionales (V1):** Impresoras térmicas Bluetooth 58mm económicas ($350–$600 MXN) vía puente nativo **ESC/POS** + recibos digitales por `wa.me` ($0 papel).

## 4. Arquitectura del Asistente IA de la Tienda (V1 — Cero Alucinaciones)
- **Patrón Determinista (Tool-Calling):** El LLM **nunca hace aritmética**. La consulta de voz/texto en español mexicano pasa por STT + enrutador de intención → invoca herramientas tipadas de solo lectura sobre SQLite/Postgres (`get_daily_pnl`, `get_overdue_fiados(days)`, `get_cashbox_anomalies`, `get_expiring_batches(days)`) → el motor SQL devuelve cifras exactas en MXN → el LLM solo redacta la recomendación clara en español.
- **Foto-a-Inventario (V1):** Foto del ticket de proveedor → recorte/compresión WebP en dispositivo → Vision LLM extrae JSON estructurado (proveedor, productos, cantidades, costo unitario) → *fuzzy-match* con SKUs locales → confirmación en 1 toque del dueño.
- **Costo Estimado de IA:** ~30 fotos de factura + ~150 consultas voz/texto/mes vía modelos Flash + STT = **$0.20–$0.35 USD/comercio activo/mes (~$4–$7 MXN/mes)**.

## 5. Infraestructura Cloud (AWS/GCP + Cloudflare)
- Backend API + Worker de webhooks (Node.js/TypeScript) + **PostgreSQL (RLS)** + **Redis/SQS** (colas idempotentes de webhooks SPEI/Stripe con DLQ) + **S3/R2 Object Lock** (bóveda XML 5 años en V1) + OpenTelemetry.
- **Costo Cloud Base Estimado:** **$120–$250 USD/mes** (MVP <100 comercios) → **$850–$1,600 USD/mes** (escala 1,000–2,000 comercios).
