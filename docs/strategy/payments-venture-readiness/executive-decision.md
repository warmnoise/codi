# Executive Decision Brief — M-PAYMENTS-VENTURE-READINESS-01

**Purpose:** Answer all 15 OWNER strategic questions across **AbastoPay OS**, **CobraChat**, and **Escudo RESICO** without unilaterally picking a winner.

## Answers to the 15 OWNER Questions

1. **¿Qué negocio es cada producto?**
   - **AbastoPay OS:** SaaS + orquestación de pagos B2B para mayoristas regionales y Centrales de Abasto (WhatsApp → SPEI verificado → CFDI 4.0/REP 2.0).
   - **CobraChat:** SaaS de cobros SPEI/DiMo verificados y operación comercial en WhatsApp para PyMEs urbanas de ticket >$500 MXN (V1 solo México; V2 opcional pago desde EE. UU.).
   - **Escudo RESICO:** SaaS B2B2C (vía despachos contables) de conciliación SPEI-a-CFDI, bóveda XML 5 años y alertas preventivas fiscales para contribuyentes RESICO ya formales.
2. **¿Qué problema resuelve?**
   - **AbastoPay OS:** Caos de conciliar cientos de capturas SPEI en WhatsApp contra pedidos, fraude de comprobantes falsos y retraso en despacho/CFDI 4.0.
   - **CobraChat:** Fraude de comprobantes falsos, pérdida de tiempo validando transferencias sin dar acceso bancario a recepcionistas, y comisiones de tarjeta (~4.1% MDR).
   - **Escudo RESICO:** Contadores persiguiendo estados de cuenta el día 15 y contribuyentes RESICO sufriendo expulsiones automáticas del SAT (~25%) por depósitos SPEI sin facturar.
3. **¿Quién lo utilizaría y por qué?**
   - **AbastoPay OS:** Bodegueros/despachadores en corredores formales de CEDA (abarrotes/cremería que venden a restaurantes/hoteles) porque ahorra 2–4 hrs/día y frena fraude.
   - **CobraChat:** Dueñas/os de clínicas, talleres y estéticas + recepcionistas porque libera al dueño de revisar su app bancaria en cada cobro.
   - **Escudo RESICO:** Contadores independientes/despachos (30–150 clientes RESICO) porque reemplaza horas de personal junior y reduce riesgo de errores del día 17.
4. **¿Qué tan fácil resulta utilizarlo?**
   - **AbastoPay OS:** PWA ligera (<500KB) offline-first en tablet Android barata; pantalla de despacho ROJO→VERDE en 3–10 seg.
   - **CobraChat:** Onboarding <5 min vía Meta Embedded Signup + BaaS KYC-lite + prueba en vivo de $1 MXN SPEI.
   - **Escudo RESICO:** Conexión read-only bancaria (o fallback PDF/CSV) + CIEC/Syntage → alertas automáticas en panel de despacho.
5. **¿Qué lo hace diferente?**
   - **AbastoPay OS:** Ningún adquirente POS (Clip/MP) ni ERP (Bind/Contpaqi) une WhatsApp + CLABE dinámica + pantalla de almacén + CFDI 4.0/REP 2.0.
   - **CobraChat:** Confirmación por webhook bancario real (cero OCR de capturas) + recordatorios automáticos de anticipos/*fiado* sin riesgo de balance.
   - **Escudo RESICO:** Conciliación continua/preventiva (no retrospectiva a fin de mes como Heru/Alegra/Konta) enfocada en despachos contables.
6. **¿Qué tecnología necesita?**
   - Base compartida `PayCore MX` (AWS/GCP, PostgreSQL con RLS, Redis/SQS, WhatsApp Cloud API, KMS envelope encryption, S3 Object Lock 5 años) + módulos aislados por producto.
7. **¿Qué proveedores necesitamos?**
   - **BaaS/SPEI:** Prometeo / Fintoc / STP (AbastoPay, CobraChat). **PAC CFDI 4.0:** Facturama (primario) + SW Sapien (respaldo). **WhatsApp:** Meta Tech Provider (Cloud API). **Open Finance / SAT:** Belvo/Fintoc + Syntage (Escudo RESICO).
8. **¿Qué leyes y obligaciones debe cumplir?**
   - **Todos:** Nueva LFPDPPP 2025 (Secretaría Anticorrupción y Buen Gobierno, Art. 8 consentimiento expreso), LFPC Art. 76 Bis (PROFECO), Código de Comercio, Políticas Meta Cloud API.
   - **AbastoPay / CobraChat:** Ley Fintech Arts. 22–25/46 (operar estrictamente no-custodial vía contrato tripartito BaaS/IFPE), Banxico Circular 14/2017 y Circulares 9/2026 & 10/2026. *(CobraChat V2 Diáspora: FinCEN MSB/MTL en EE. UU. — recortar de V1).*
   - **AbastoPay / Escudo RESICO:** CFF Arts. 17-K, 29, 29-A, 30 (5 años XML), RMF 2026 (REP 2.0 cancelación 3 días), LISR Arts. 113-E–113-J (RESICO), evitando *Esquemas Reportables* (CFF 197–202).
9. **¿Qué estructura empresarial necesita?**
   - Iniciar los 3 bajo **una sola S.A.P.I. de C.V.** (marcas IMPI Clases 9, 36, 42); separar entidades legales *antes* de asumir riesgo regulado (crédito/SOFOM o remesas EE. UU.).
10. **¿Cuánto cuesta construirlo y operarlo?**
    - Infra cloud compartida: **$120–$250 USD/mes** (MVP) → **$850–$1,600 USD/mes** (1,000 comercios). Burn operativo base estimado: $150k MXN/mes (Escudo RESICO), $200k MXN/mes (CobraChat), $280k MXN/mes (AbastoPay OS).
11. **¿Cómo genera ingresos?**
    - Suscripciones SaaS mensuales (AbastoPay $1,990–$4,990 MXN; CobraChat $299–$799 MXN; Escudo RESICO $149–$249 MXN/cliente vía despachos o $499 directo) + excedentes de volumen.
12. **¿Cómo conseguimos los primeros clientes?**
    - **AbastoPay:** Auditoría gratuita "anti-SPEI falso" en 1 corredor formal de CEDA + referidos entre bodegas vecinas.
    - **CobraChat:** Venta directa en 2 corredores urbanos (clínicas/estéticas/talleres) + loop viral en recibos de WhatsApp.
    - **Escudo RESICO:** Auditoría gratuita de "5 clientes SPEI vs. CFDI" a 100 contadores independientes (IMCP/grupos de contadores).
13. **¿Qué falta para ponerlo en línea?**
    - Validación jurídica Tier 3 (abogado Fintech/Fiscal/Privacidad MX), alta como Meta Tech Provider, contrato BaaS/PAC, pruebas de seguridad OWASP ASVS L2 y ejecución del piloto de 30 días.
14. **¿Qué impide su lanzamiento hoy?**
    - Sin validación de demanda pagada (experimentos de 30 días), sin dictamen legal Tier 3 sobre contratos BaaS/ToS RESICO, y sin acuerdos comerciales firmados con BaaS/PAC.
15. **¿Qué ventaja tendría a largo plazo?**
    - **AbastoPay:** Efecto de red mayorista↔comprador y grafo de reputación de pago B2B.
    - **CobraChat:** Distribución viral orgánica en recibos de WhatsApp y capa de comercio conversacional/IA.
    - **Escudo RESICO:** Lock-in operativo en despachos contables (bajo churn, 74% margen bruto, cero custodia de fondos).
