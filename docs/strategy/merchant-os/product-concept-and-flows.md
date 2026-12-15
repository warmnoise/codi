# Concepto de Producto, Priorización de Módulos y Flujos (`product-concept-and-flows.md`)

## 1. Disciplina de Alcance: Qué Va en MVP vs. V1 vs. V2
*Principio rector (Red Team Cycle 5): No construir un "Frankensystem" de 12 módulos el Día 1. Lanzar un MVP afilado en 8–10 semanas enfocado en los 4 dolores diarios con mayor retención, y desbloquear los módulos avanzados solo tras validar **>40% retención D30 y ≥150 comercios pagando**.*

| Módulo Solicitado | Fase | Alcance Concreto |
|---|---|---|
| **Terminal móvil, POS rápido y pagos divididos** | **MVP** | Calculadora rápida (venta en <10 seg) + escáner de cámara ML Kit opcional + efectivo, SPEI dinámico, enlace tarjeta/MSI y pagos divididos. |
| **Confirmación real de pagos (QR / Enlaces)** | **MVP** | Enlace/QR SPEI dinámico (> $250 MXN) y enlace Tarjeta/MSI con confirmación por **webhook firmado del proveedor** (cero capturas falsas). |
| **Apertura, movimientos y cierre de caja** | **MVP** | Fondo inicial, ingresos/egresos rápidos, **PIN de 4 dígitos del dueño** para cancelaciones o descuentos >10%, y resumen nocturno de cierre. |
| **Clientes, fiados, abonos y recordatorios** | **MVP** | Libreta digital de fiado (sin riesgo crediticio propio), límites por cliente, abonos parciales y recordatorios por **`wa.me` ($0 costo API)** con enlace de pago auto-conciliable. |
| **Historial y exportación contable** | **MVP** | Historial inmutable y **exportación 1-clic a CSV/Excel mensual** (ventas por método, caja, fiado) lista para enviar al contador por WhatsApp. |
| **Productos, inventario, variantes, caducidades y mermas** | **MVP (ligero) → V1 (completo)** | En MVP: catálogo ligero con búsqueda/código de barras opcional. En V1: lotes, alertas de caducidad (7–14 días), mermas, variantes y catálogo pre-cargado MX (`750` EAN-13). |
| **Tap-to-Phone (NFC Android & iPhone)** | **V1** | SDK certificado Stripe Terminal MX como capacidad opt-in en plan Pro (complementando enlaces MSI/SPEI). |
| **Proveedores, compras y Foto-a-Inventario IA** | **V1** | Foto al ticket/nota de compra del proveedor → extracción JSON de artículos, cantidades y costo unitario promedio ponderado → 1 toque para surtir stock. |
| **Asistente Inteligente de la Tienda (IA)** | **V1** | Agente determinista de *tool-calling* sobre SQLite/Postgres (cero matemáticas del LLM): consultas por voz en español MX, anomalías de cancelación/merma, alertas de liquidez (*"Te faltan $3,200 para el proveedor del jueves; cobra estos 4 fiados"*) y combos para stock por caducar. |
| **Usuarios, empleados y múltiples tiendas** | **MVP (PIN dueño) → V1 (RBAC multi-dispositivo)** | En MVP: PIN de dueño en 1 dispositivo. En V1: PowerSync multi-dispositivo, roles por empleado y panel multi-sucursal. |
| **Modo Formal / Facturación RESICO (ex-Escudo RESICO)** | **V1 (Opt-In, OFF por defecto)** | CFDI 4.0 (PAC), **QR de Autofacturación** en recibos digitales, conciliación SPEI-a-CFDI, bóveda XML 5 años y portal gratuito solo-lectura para contadores. |
| **Puente B2B Mayoreo (ex-AbastoPay OS)** | **V2** | Integración de resurtido directo a mayoristas regionales desde alertas de inventario bajo (AbastoPay permanece como producto independiente). |

## 2. Flujo End-to-End de Venta y Cobro Verificado
1. **Armar venta (<10 seg):** Comerciante ingresa monto rápido (modo calculadora) o escanea código de barras con la cámara.
2. **Elegir método(s) (incl. pago dividido):** Efectivo (`SETTLED_LOCAL`), Fiado (`LEDGER_IOU`), SPEI Dinámico (`PENDING_PROVIDER`), o Enlace Tarjeta/MSI (`PENDING_PROVIDER`).
3. **Cobrar:** Muestra QR SPEI dinámico en pantalla o envía enlace por WhatsApp (`wa.me`).
4. **Confirmar con evidencia real:** El servidor recibe el webhook firmado del proveedor (BaaS/STP `abono` o Stripe `payment_intent.succeeded`), valida monto y `clave_rastreo`, y notifica a la app vía WebSocket/Push.
5. **Cerrar ciclo automático:** Se registra la venta inmutable, se descuenta inventario (si hay SKU), se suma al corte de caja del método correcto, se actualiza la cuenta del cliente (si era abono de fiado) y se ofrece recibo digital por WhatsApp o impresora Bluetooth 58mm (V1).
