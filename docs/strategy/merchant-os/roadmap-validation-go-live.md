# Roadmap (MVP → V1 → V2), Validación y Checklist Go-Live (`roadmap-validation-go-live.md`)

## 1. Experimentos de Validación de Demanda (Semanas 1–4 — Antes de Escribir Código de Producción)
1. **Experimento 1 — Entrevistas + Demostración Concierge (30 comercios del ICP):** Visitar/contactar 30 negocios semi-formales (10 ferreterías/talleres, 10 estéticas/clínicas, 10 farmacias/boutiques) en 2 corredores urbanos. Mostrar prototipo interactivo del flujo: *venta rápida → enlace/QR SPEI verificado → fiado `wa.me` → cierre con PIN dueño → Excel contador*. **Meta:** ≥10 cartas de intención o preventa simbólica ($199 MXN/mes).
2. **Experimento 2 — Test de Frecuencia de Dolor (Comprobantes Falsos & Fiados):** Medir cuántos cobros SPEI ≥$250 MXN y cuántos fiados manejan por semana, y confirmar que ya poseen RFC/CLABE y teléfono Android/iOS compatible.
3. **Experimento 3 — Canal Contadores (B2B2C V1 Pre-Check):** Entrevistar a 10 contadores independientes para validar si recomendarían la app a sus clientes a cambio del Excel mensual limpio (MVP) y portal RESICO gratuito (V1).

## 2. Roadmap por Fases con Compuertas Verificables (Gates)

- **MVP (Semanas 5–14 — 8 a 10 semanas de ingeniería):**
  - App móvil React Native (Android/iOS) offline-first (1 dispositivo SQLite + respaldo cifrado en nube).
  - POS Calculadora rápida + escáner de cámara ML Kit opcional + pagos divididos.
  - Caja (apertura/cierre) + **PIN de 4 dígitos del dueño** para cancelaciones y descuentos >10%.
  - Cobros verificados por webhook: **QR/Enlace SPEI Dinámico (≥$250 MXN)** vía BaaS/STP + **Enlace Tarjeta/MSI** (Stripe MX/Conekta) enviados por **`wa.me` ($0 API)**.
  - Libreta digital de **fiado** (sin riesgo propio) auto-conciliable al pagarse el enlace.
  - Resumen nocturno de caja + **Exportación mensual 1-clic Excel/CSV** para contador.
  - Suscripción cobrada por **Web/WhatsApp** ($249 MXN/mes tras prueba de 14 días).
  - **Compuerta de avance a V1:** **≥150 comercios pagando** y **>40% retención D30**.

- **V1 (Meses 4–8 — Expansión de Inteligencia, Pagos y Formalización):**
  - **Tap-to-Phone opt-in** (Stripe Terminal MX Android NFC & Apple Tap to Pay on iPhone).
  - **PowerSync multi-dispositivo / multi-sucursal** + RBAC completo por empleado.
  - **Catálogo pre-cargado MX (~40k SKUs `750`)** + lotes, caducidades y mermas.
  - **Foto-a-Inventario IA** (ticket de proveedor → stock y costo unitario) + **Asistente IA Determinista de Tienda** (voz en español MX, anomalías, liquidez, combos).
  - **Modo Formal / RESICO (Opt-In, OFF por defecto):** CFDI 4.0 (PAC), **QR Autofacturación**, bóveda XML 5 años, portal solo-lectura para contadores ($449 MXN/mes).
  - Soporte para impresoras térmicas Bluetooth 58mm (ESC/POS) y automatización WABA opcional.

- **V2 (Meses 9–15 — Ecosistema y Escala):**
  - **Puente B2B *"Proveedores & Mayoreo"*** (conexión con AbastoPay OS o distribuidores regionales desde alertas de stock bajo).
  - Migración a **STP Directo** (bajando costo SPEI de ~$3.50 a ~$0.50–$1.50 MXN/tx).
  - Evaluación de expansión LATAM (Colombia/Perú/Chile) o servicios financieros embebidos vía socios regulados (nunca balance propio sin capital/licencia).

## 3. Checklist de Preparación para Lanzamiento (Go-Live)
*En esta misión NO se despliega nada en producción, no se conectan bancos ni se firman contratos.*

| Categoría | Requisito | Tipo | Estado | Bloqueo Actual |
|---|---|---|---|---|
| **Legal** | Constituir S.A.P.I. de C.V. + registro de marca IMPI (Clases 9, 36, 42) | Obligatorio | Pendiente | Decisión OWNER |
| **Legal** | Dictamen Tier 3 abogado Fintech MX sobre contrato tripartito BaaS (no custodia) | Obligatorio | Pendiente | Contratar asesoría |
| **Legal** | *Aviso de Privacidad* LFPDPPP 2025 (Secretaría Anticorrupción) + Art. 8 + T&C PROFECO | Obligatorio | Pendiente | Redacción legal |
| **Comercial** | Contratos firmados con BaaS/STP (SPEI) y Stripe MX/Conekta (enlaces tarjeta/MSI) | Contractual | Pendiente | KYB de la S.A.P.I. |
| **Billing** | Pasarela Web/WhatsApp configurada con facturación CFDI 4.0 (cumpliendo Apple 3.1.3(c)) | Obligatorio | Pendiente | Desarrollo MVP |
| **Seguridad** | SQLCipher local, PostgreSQL RLS, webhooks HMAC/mTLS + SQS idempotente, OWASP ASVS L2 | Contractual | Pendiente | Desarrollo MVP |
| **Operación** | Flujo de restauración de respaldo ante robo de celular + soporte async por WhatsApp | Obligatorio | Pendiente | Desarrollo MVP |
| **Validación** | Piloto 30 días con 30 comercios del ICP (≥10 preventas/LOIs) | Recomendado | Pendiente | Aprobación OWNER |

## 4. Decisiones Pendientes del OWNER
1. **Aprobación del ICP Día 1:** ¿Confirmas arrancar con **comercios y servicios urbanos semi-formales ($250–$2,500 MXN/ticket)** en lugar de intentar monetizar tienditas 100% informales desde el Día 1?
2. **Aprobación del Alcance MVP (8–10 semanas):** ¿Confirmas el MVP recortado (POS rápido + SPEI/MSI por `wa.me` + caja con PIN + fiado + Excel contador), dejando IA, Tap-to-Phone y Modo Formal RESICO para V1 tras superar 150 clientes pagando?
3. **Estrategia de Portafolio:** ¿Confirmas integrar **CobraChat** (módulo core) y **Escudo RESICO** (add-on opt-in V1), manteniendo **AbastoPay OS** como iniciativa B2B independiente?
4. **Siguiente Paso Inmediato:** ¿Autorizas preparar el guion y materiales del **Experimento de Validación de 30 días** (sin costo de infraestructura ni contratos todavía)?
