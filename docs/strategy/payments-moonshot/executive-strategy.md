# Executive Strategy Report — Mission M-PAYMENTS-MOONSHOT-02

**Status:** Final (Saturation Achieved after 8 Research Cycles & 2 Consecutive Zero-Gap Audits)  
**Date:** December 14, 2026  
**Director:** Antigravity — fabri — Gemini Neon  

---

## 1. Diagnóstico del Mercado (Market Diagnosis)
- **El punto de partida (Terminal CoDi) queda refutado por la evidencia primaria:** CoDi procesa solo **~12,000–15,000 operaciones/día** en todo México (4.4M/año; -18% YoY), frente a **20.3 millones de operaciones/día en SPEI** (7,410.6M/año, +36.8% YoY) con un ticket promedio en caída libre (-25% YoY). Los mexicanos **ya pagan a pequeños comercios con SPEI de forma informal**, no con CoDi.
- **México sigue dominado por efectivo en tickets bajos e informalidad creciente:** Existen **5.45M–5.46M unidades económicas privadas** (95.5% microempresas) y la informalidad **subió a 64.3%** (INEGI CE 2024). El **85.2% de los adultos** paga en efectivo en compras <$500 MXN (ENIF 2024).
- **La verdadera oportunidad no es "aceptar pagos" (ya comoditizado), sino orquestar el flujo completo WhatsApp → SPEI verificado → Conciliación → CFDI/SAT** en segmentos de ticket medio/alto (>$500 MXN y B2B) donde el MDR de tarjeta (~4.1% efectivo) duele y los comprobantes falsos de transferencia generan pérdidas diarias.

## 2. Problemas Reales y Segmentos Afectados
1. **Mayoristas Regionales Tier-2/3 y Centrales de Abasto (156,961 unidades, >$9.7T MXN/año):** Reciben cientos de pedidos diarios por WhatsApp y transferencias SPEI con capturas de pantalla (*comprobantes*). Conciliar manualmente SPEI + pedido + CFDI 4.0 / Complementos de Pago genera fraude, retrasos de despacho y caos contable.
2. **PyMEs Urbanas de Servicios y Comercio Social (>$500 MXN/ticket: clínicas, talleres, estéticas, vendedores por WhatsApp/IG):** Sufren comprobantes falsos de SPEI, pierden horas conciliando chats contra apps bancarias y rechazan pagar ~4.1% MDR a Clip/Mercado Pago.
3. **Microempresas Ya Formales en RESICO:** El SAT expulsó automáticamente a **~25% de los contribuyentes RESICO** por fallos administrativos menores (Buzón Tributario, e.firma, CFDI no emitido al cobro), empujándolos al Régimen General (~30% ISR). Las herramientas actuales (Heru, Alegra, Konta) son **retrospectivas** (fin de mes), no en tiempo real al recibir el SPEI.
4. **Tienditas Informales (<$150 MXN/ticket):** Rechazan terminales de tarjeta (4.1% MDR destruye 20%–40% de su margen neto) y **rechazan activamente cualquier software que les dé visibilidad ante el SAT**. No son el segmento inicial viable para una startup sin balance masivo.

## 3. Mapa Competitivo
- **Adquirentes POS (Mercado Pago 3.5%+IVA, Clip 3.6%+IVA, Spin Negocios $299/mes):** Protegen su margen de MDR de tarjeta; **ninguno** ofrece reconciliación automática WhatsApp-SPEI ni checkout SPEI 0%-MDR.
- **Banca Digital / Fintech (Nu México, Stori):** Ofrecen cuentas SPEI gratuitas y rendimiento (~6%–13%), pero no flujos operativos de comercio/conciliación B2B ni CFDI en tiempo real.
- **Software Contable RESICO (Heru $599–$799/mes, Alegra $499–$1,999/mes, Konta, Bind):** Retrospectivos; no capturan el pago SPEI en vivo ni previenen la expulsión RESICO en el momento del cobro.
- **CPG Tier-1 (FEMSA *Juntos+*, Bimbo *Bily*, Tienda Pago, Yalo):** Ya capturaron la distribución y crédito B2B de grandes embotelladoras/panificadoras, pero dejan intacto el universo fragmentado de mayoristas regionales Tier-2/3.
- **Infraestructura API (STP, Prometeo, Fintoc, Belvo):** Habilitan CLABEs virtuales, webhooks en tiempo real y Open Finance sin necesidad de licencia IFPE desde el Día 1 (vía BaaS/patrocinio).

## 4. Infraestructuras y Restricciones Regulatorias
- **CoDi / DiMo / SPEI:** En diciembre 2026 entra en vigor la homologación UX de Banxico (≤4 pasos en pantalla principal, validación de beneficiario) y cuentas Nivel 2 Bis (~$134.7k MXN/mes), creando un viento de cola para SPEI/DiMo en 2027.
- **Trampa del CEP de Banxico:** No existe API REST pública para consultar CEPs individuales (el portal tiene CAPTCHAs/límites) y los bancos receptores tienen hasta **30 minutos** para confirmar el abono. El *scraping* de CEP **no sirve para POS instantáneo**.
- **Frontera Regulatoria (Ley Fintech / Circular 16/2026):** Una licencia IFPE toma **14–24+ meses** y **~$4.5M+ MXN** de capital mínimo, además de controles estrictos de ciberseguridad (Circular 16/2026). Emitir CLABEs virtuales propias requiere licencia o patrocinio BaaS/IFPE/STP. **Regla de oro:** Lanzar 100% no-custodial o sobre BaaS patrocinado (STP/Prometeo/Fintoc), nunca bloquear el Día 1 en una licencia IFPE.

## 5. Portafolio de Oportunidades (Evaluado sobre 50 puntos)
*(Ver detalle completo en [opportunities.md](file:///home/lainux-mint/codi/docs/strategy/payments-moonshot/opportunities.md))*
- **Top 5 Prioritarias:** OPP-C (46/50), OPP-A (43/50), OPP-B (42/50), OPP-E (39/50), OPP-D (38/50).
- **Refutadas / Descartadas:** Terminal CoDi dedicada (20/50), SoftPOS/Crypto-POS doméstico (24/50), Rebates CPG Tier-1 (26/50), Soundbox CEP-scraping <$150 MXN (28/50), Puente Informal-a-RESICO (30/50), Fiado BNPL con balance propio (30/50).

## 6. Cinco Oportunidades Prioritarias
1. **OPP-C (46/50) — OS B2B WhatsApp → SPEI → CFDI para Mayoristas Regionales Tier-2/3 y Centrales de Abasto:** Automatiza pedidos en WhatsApp, genera CLABEs/referencias SPEI únicas vía BaaS, confirma abono por webhook (cero comprobantes falsos) y timbra CFDI 4.0 / Complemento de Pago al instante. Tickets de $2,000–$50,000 MXN absorben sin problema el costo de API/webhook.
2. **OPP-A (43/50) — OS de Cobro SPEI Verificado y Comercio Conversacional en WhatsApp para PyMEs (>$500 MXN):** Clínicas, talleres, estéticas y vendedores sociales. Reemplaza el caos de capturas de pantalla con confirmación automática en chat, agenda/seguimiento y suscripción SaaS.
3. **OPP-B (42/50) — "Escudo Anti-Expulsión RESICO" + Conciliación SPEI-a-CFDI en Tiempo Real:** Para microempresas **ya formales** en RESICO. Captura cobros SPEI en vivo, emite CFDI de flujo de efectivo en 1 clic, monitorea el tope de $3.5M MXN y alerta sobre Buzón Tributario/e.firma antes de una expulsión del SAT.
4. **OPP-E (39/50) — Libro de *Fiado* Digital y Cobranza Automatizada (Cero Riesgo de Balance):** Recordatorios automáticos por WhatsApp con enlace SPEI para clientes recurrentes; el riesgo de crédito permanece en el comercio (sin exposición a NPLs de dos dígitos).
5. **OPP-D (38/50) — Módulo Embebido "Paga desde EE. UU. → SPEI Instantáneo" (Diáspora-a-Comercio Local):** Corredor de >$60B USD/año. Permite a migrantes pagar directamente a clínicas, escuelas, ferreterías o talleres locales dentro de OPP-A sin pasar por remesa P2P.

## 7. Tres Conceptos de Producto Diferenciados
1. **Concepto 1 — "AbastoPay OS" (Basado en OPP-C — Enfoque Infraestructura B2B):** Sistema operativo de cobranza y conciliación para mayoristas Tier-2/3 y Centrales de Abasto. WhatsApp Bot toma pedido → genera referencia SPEI única (vía STP/Prometeo) → webhook libera orden de almacén en segundos → timbra CFDI 4.0 automáticamente. *Modelo:* SaaS ($1,500–$4,500 MXN/mes) + centavos por folio/webhook.
2. **Concepto 2 — "CobraChat" (Basado en OPP-A + OPP-D + OPP-E — Enfoque Experiencia PyME):** Asistente de WhatsApp para negocios de servicios (>$500 MXN) que cobra por SPEI/DiMo sin comisiones de tarjeta, elimina comprobantes falsos, automatiza recordatorios de *fiado*/anticipos y añade botón de pago desde EE. UU. *Modelo:* SaaS ($299–$799 MXN/mes) + spread FX en pagos desde EE. UU.
3. **Concepto 3 — "Escudo RESICO" (Basado en OPP-B — Enfoque Compliance + Flujo de Caja):** Plataforma para negocios ya formales en RESICO que conecta sus entradas SPEI en tiempo real con timbrado CFDI 4.0 instantáneo, semáforo de tope anual ($3.5M) y auditoría preventiva anti-expulsión SAT. *Modelo:* SaaS ($499–$999 MXN/mes).

## 8. Comparación de Viabilidad y Modelos de Negocio
| Dimensión | Concepto 1: AbastoPay OS (B2B) | Concepto 2: CobraChat (PyME WA) | Concepto 3: Escudo RESICO |
| :--- | :--- | :--- | :--- |
| **Ticket Promedio** | $2,000 – $50,000 MXN | $500 – $5,000 MXN | $500 – $20,000 MXN |
| **Unit Economics (API/SPEI)** | **Excelente** (costo webhook <0.1% del ticket) | **Buena** (cubierta por SaaS) | **Buena** (cubierta por SaaS) |
| **Willingness to Pay** | **Muy Alta** (ahorra horas de AR + fraude) | **Media-Alta** (ahorra 4.1% MDR + fraude) | **Alta** (evita saltar de 2.5% a 30% ISR) |
| **Adquisición / CAC** | Venta consultiva local / nodos CEDA | Viralidad en recibos WhatsApp | Contadores + búsqueda orgánica SAT |
| **Defensibilidad** | **Muy Alta** (efecto red mayorista↔tiendita) | Media (riesgo de copia por MP/Nu) | Media-Alta (lock-in fiscal/contable) |

## 9. Riesgos y Argumentos Contrarios
- **Riesgo de Incumbentes:** Mercado Pago o Nu podrían lanzar alertas de voz SPEI gratuitas; por ello **nunca** debemos competir solo en "alerta de pago", sino en **conciliación WhatsApp + ERP/almacén + CFDI 4.0**.
- **Riesgo de Costos de API (Meta + BaaS):** Las conversaciones de WhatsApp Business API y las CLABEs virtuales tienen costo por evento; cualquier incursión en tickets <$150 MXN destruye el margen.
- **Riesgo Regulatorio:** Tocar fondos de terceros sin patrocinio BaaS/IFPE viola la Ley Fintech. Todo MVP debe operar bajo arquitectura patrocinada (STP/Prometeo/Fintoc) o estrictamente no-custodial.

## 10. Experimentos para Validar Demanda (Sin Escribir Código de Producción ni Licencias)
1. **Experimento B2B (AbastoPay OS — 2 semanas):** Entrevistar a 15 mayoristas en una Central de Abasto local (o distribuidores regionales de abarrotes/ferretería). Ofrecer un piloto manual ("Concierge") de conciliación WhatsApp→SPEI→CFDI por $2,000 MXN/mes; meta: ≥3 cartas de intención o pilotos pagados.
2. **Experimento PyME (CobraChat — 2 semanas):** Landing + demo en video en grupos de WhatsApp/FB de clínicas dentales, talleres mecánicos y estéticas; medir tasa de registro a lista de espera pagada ($299 MXN/mes) y frecuencia reportada de comprobantes falsos.
3. **Experimento RESICO (Escudo RESICO — 2 semanas):** Encuesta + entrevista con 15 contadores que atienden RESICO y 15 negocios RESICO para validar si pagarían $599 MXN/mes por timbrado SPEI en tiempo real + alerta anti-expulsión.

## 11. Roadmap de Desarrollo (Referencial, Post-Decisión del OWNER)
- **Fase 0 (Semanas 1–3):** Validación de demanda (Experimentos 1–3) y cotización formal con BaaS (Prometeo/STP/Fintoc) + PAC (Facturama).
- **Fase 1 (Semanas 4–10 — MVP):** Integración WhatsApp Business API + CLABEs virtuales patrocinadas + webhook de conciliación + timbrado CFDI 4.0 con 5–10 clientes piloto pagando.
- **Fase 2 (Meses 3–6 — Escala y Retención):** Automatización de cobranza (*fiado* sin balance), módulo de pago desde EE. UU. (si aplica Concepto 2) y expansión por nodos regionales.

## 12. Preguntas Estratégicas que Debe Responder el OWNER
1. **¿Qué perfil de cliente prefieres atender desde el Día 1:** mayoristas B2B de ticket alto y venta más consultiva (**Concepto 1: AbastoPay OS**), PyMEs urbanas masivas con distribución viral en WhatsApp (**Concepto 2: CobraChat**), o microempresas formales con dolor fiscal agudo (**Concepto 3: Escudo RESICO**)?
2. **¿Cuál es tu acceso real a distribución inicial?** (¿Tienes contactos en Centrales de Abasto/distribuidores, red de contadores, o comunidad de PyMEs/servicios?)
3. **¿Qué presupuesto inicial y horizonte de tiempo tienes para infraestructura BaaS (STP/Prometeo) antes de generar ingresos recurrentes?**
