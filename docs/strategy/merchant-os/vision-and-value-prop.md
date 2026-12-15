# Visión, Propuesta de Valor y Consolidación de Portafolio (`vision-and-value-prop.md`)

## 1. Visión Central
**Convertir el celular del comerciante en la herramienta central para cobrar, vender, controlar su caja/fiados/inventario y tomar decisiones financieras reales — sin computadora, sin terminal física costosa y sin apps desconectadas.**

## 2. Propuesta de Valor Diferenciada
Los competidores en México están partidos en dos mundos rotos:
- **Adquirentes POS (Mercado Pago, Clip):** Resuelven el cobro con tarjeta, pero cobran **~3.5%–3.6% + IVA (~4.1% efectivo)** y **no tienen fiado, caja real, inventario/mermas ni utilidad neta**.
- **Apps de gestión (Yimi, Treinta, Loyverse, Kyte, Cajón, QUIUBO, Abona):** Llevan inventario o fiado, pero **NINGUNA confirma transferencias SPEI automáticamente** (obligan a revisar capturas falsificables y tocar "marcar como pagado") y fallan sin internet o rompen márgenes.

**Smartphone Merchant OS unifica ambos mundos en un solo celular:**
1. **Cobro híbrido con confirmación real del proveedor:** Efectivo, enlaces/QR **SPEI dinámicos verificados por webhook** (sin comprobantes falsos, ideal para tickets >$250 MXN), enlaces de **Tarjeta/MSI** (sin requerir NFC) y **Tap-to-Phone opt-in en V1** (iPhone & Android NFC vía SDK certificado).
2. **Operación instantánea sin fricción:** POS tipo calculadora rápida (con escaneo de código de barras opcional, sin obligar a escanear cada artículo en hora pico), control de caja con **PIN de dueño contra robos/cancelaciones**, y **libreta de fiado conectada a enlaces de cobro auto-conciliables por WhatsApp (`wa.me`)**.
3. **Inteligencia accionable con datos reales (V1):** Foto-a-Inventario (tomar foto al ticket del proveedor para cargar stock y costos) + Asistente IA determinista sobre los números reales de la tienda (cero alucinaciones matemáticas).

## 3. Reevaluación Estratégica: AbastoPay OS, CobraChat y Escudo RESICO
Por mandato estratégico, reevaluamos si los tres negocios previos deben vivir separados o integrarse en **Smartphone Merchant OS**:

| Proyecto Previo | Decisión Estratégica | Justificación Basada en Evidencia |
|---|---|---|
| **CobraChat** | **INTEGRAR como Módulo Core (*"Cobro Remoto & WhatsApp"*)** | Los enlaces de pago SPEI/tarjeta verificados y los recordatorios de *fiado* por WhatsApp son parte del flujo diario de la tienda, no un SaaS independiente defendible frente a Mercado Pago/Nu. Integrarlo dentro del POS y la libreta de fiado convierte deuda muerta en flujo de caja y es el principal gancho de retención. |
| **Escudo RESICO** | **INTEGRAR como Add-On Opt-In (*"Modo Formal / RESICO"*, V1) + Portal Contador** | **Debe permanecer APAGADO por defecto** para no espantar a comercios sensibles al SAT. Activarlo bajo demanda para negocios formales (CFDI 4.0, **QR de Autofacturación**, conciliación SPEI-a-CFDI, bóveda XML 5 años y portal gratuito solo-lectura para contadores) desbloquea un tier superior ($449 MXN/mes) y un canal B2B2C de bajo CAC vía despachos contables. |
| **AbastoPay OS** | **MANTENER SEPARADO (Puente B2B *"Proveedores & Mayoreo"* en V2)** | Los mayoristas de Centrales de Abasto requieren órdenes de compra B2B complejas, pantallas de almacén/despacho, REP 2.0 y venta consultiva en sitio — un producto y canal incompatibles con un POS móvil ligero. Mantenerlo independiente y conectarlo en V2 como puente de resurtido desde alertas de stock bajo. |
