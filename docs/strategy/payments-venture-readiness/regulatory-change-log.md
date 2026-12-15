# Regulatory Change Log — M-PAYMENTS-VENTURE-READINESS-01

Tracks critical 2025–2026 normative changes that materially alter architecture, privacy notices, or go-live checklists.

| Date | Normative Change | Authority | Products Affected | Practical Consequence | Validation Tier |
|---|---|---|---|---|---|
| **2025-03-21** | **New LFPDPPP enters into force** (DOF 20/03/2025); INAI dissolved, oversight transferred to **Secretaría Anticorrupción y Buen Gobierno**. | Congreso / Ejecutivo | All 3 | All *Avisos de Privacidad* must cite the new authority (never INAI). Art. 8 express consent mandatory for RFC, CLABE, CFDI, and payment history. | T1 (Law) / T3 (Counsel draft) |
| **2025-07-01 / 2026-10** | **Meta WhatsApp Cloud API per-delivered-message pricing** (MX: Utility $0.0085 USD, Marketing $0.0397 USD; MXN billing Jan 2026). | Meta | All 3 | Utility templates (payment links, receipts, alerts) are ~$0.17 MXN/msg; 24h customer-initiated service window has 1,000 free/mo. Unofficial WA Business App bots = instant ban. | T1 (Platform Policy) |
| **2026-01-01** | **RMF 2026 Reglas 2.7.1.34–35 (REP 2.0 Cancellation):** Complementos de Pago now require recipient acceptance via Buzón Tributario (3 business days) to cancel. | SAT | AbastoPay OS, Escudo RESICO | AbastoPay must validate payment data *before* auto-stamping REP 2.0 to avoid stuck cancellations; Escudo RESICO must track REP cancellation status. | T1 (RMF 2026) |
| **2026-01-01** | **SAS Revenue Cap Updated** to MXN $7,678,849.94 (LGSM Art. 260). | Secretaría de Economía | All 3 | SAS remains unsuitable for VC/fintech; use **S.A.P.I. de C.V.** | T1 |
| **2026-12-14** | **Banxico Circulares 9/2026 & 10/2026 (UX Homologation)** mandatory for banks (≤4 steps, home-screen QR/transfers, beneficiary verification). | Banxico | AbastoPay OS, CobraChat | Strong tailwind for SPEI/DiMo retail & B2B adoption in 2027. | T1 |
| **2026 (Pending)** | **RESICO Revenue Cap Update ($3.5M → $5M MXN proposal/update).** | SAT / SHCP | Escudo RESICO | Make annual revenue cap a configurable parameter in Escudo RESICO; verify exact 2026/2027 DOF text with tax counsel before launch. | T3 (Pending Verification) |
