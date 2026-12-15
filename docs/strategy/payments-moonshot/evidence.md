# Evidence Registry — M-PAYMENTS-MOONSHOT-02

All claims distinguish **Facts** (verified from primary/reputable sources), **Hypotheses**, **Inferences**, and **Recommendations**.

---

## Cycle 1 — Mexican Payment Rails & Regulatory Landscape (T-3)

- **ID:** E-001
  - **Claim:** SPEI processed 7,410.6M operations (~7.41B) totaling MXN 594.2 trillion in FY 2025 (~20.3M ops/day, up +36.8% YoY from 14.8M/day in 2024), while average ticket size fell ~25% from MXN 106,929 to MXN 80,175.
  - **Type:** Fact
  - **Source & URL:** Banco de México (Banxico) Official SPEI Statistics (FY 2024–2025)
  - **Publication / Data Date:** FY 2025 / 2026
  - **Evidence Found:** Strong shift toward retail/small-ticket SPEI transfers; Mexicans already use SPEI informally for merchant payments.
  - **Limitations:** Aggregate SPEI figures include P2P, B2B, and P2M; exact P2M share is not disaggregated by Banxico.
  - **Confidence:** High

- **ID:** E-002
  - **Claim:** CoDi has 22.1M validated accounts, but only ~4.4M operations/year (~12,000–15,000 ops/day nationwide; MXN 3.9B total value; avg ticket ~MXN 875), with stagnant/declining usage (~-18% YoY in 2024) and only ~2.2M–2.4M accounts ever having transacted.
  - **Type:** Fact
  - **Source & URL:** Banco de México (Banxico) Official CoDi Statistics (FY 2024–2025)
  - **Publication / Data Date:** FY 2025 / 2026
  - **Evidence Found:** CoDi has near-zero organic consumer pull relative to SPEI (12k–15k/day vs 20.3M/day — less than 0.08% of SPEI volume).
  - **Limitations:** None material; official central bank figures.
  - **Confidence:** High

- **ID:** E-003
  - **Claim:** DiMo (Dinero Móvil) reached 16.4M phone-linked users (up from 11M in 2024) with 3.1M inter-institutional operations (~10,000 ops/day, up from 5,400/day; avg ticket MXN 1,186).
  - **Type:** Fact
  - **Source & URL:** Banco de México (Banxico) Official DiMo Statistics (FY 2024–2025)
  - **Publication / Data Date:** FY 2025 / 2026
  - **Evidence Found:** Growing rapidly from a small base, but still tiny compared to raw SPEI (CLABE) transfers.
  - **Limitations:** Depends on bank app UX adoption.
  - **Confidence:** High

- **ID:** E-004
  - **Claim:** Banxico's Dec 2026 UX Homologation mandates banks put QR/transfers on the home screen, and Nivel 2 Bis accounts allow up to ~MXN 134.7k/month without heavy RFC friction.
  - **Type:** Fact
  - **Source & URL:** Banco de México circulars / regulatory roadmap (2025–2026)
  - **Publication / Data Date:** 2025–2026
  - **Evidence Found:** Lowers onboarding friction for micro-merchants entering digital rails, creating a 2026–2027 timing window.
  - **Limitations:** Actual bank compliance speed and consumer habit change remain to be verified.
  - **Confidence:** Medium-High

- **ID:** E-005
  - **Claim:** An IFPE license under Ley Fintech takes 14–24+ months and ~MXN 4.5M+ in locked capital plus heavy AML/CNBV compliance overhead, whereas a non-custodial tech provider (Tier A: SPEI/DiMo/CoDi acceptance, CEP verification, merchant ledger/analytics) requires zero financial license on Day 1.
  - **Type:** Fact + Inference
  - **Source & URL:** Ley para Regular las Instituciones de Tecnología Financiera (Ley Fintech) / CNBV / Banxico
  - **Publication / Data Date:** 2024–2026
  - **Evidence Found:** Launching non-custodial or partnering with an existing SOFIPO/IFPE/STP avoids multi-year regulatory lockup.
  - **Limitations:** Exact boundary of non-custodial vs. payment aggregator must be vetted by Mexican fintech counsel if funds ever touch startup accounts.
  - **Confidence:** High

---

## Cycle 2 — Micro-Merchant & SMB Reality in Mexico (T-4)

- **ID:** E-006
  - **Claim:** Mexico has ~7.0M total establishments (5.45M–5.46M private/parastatal economic units); micro-businesses (0–10 staff) represent 95.4%–95.5%, and informality rose to 64.3% (up from 62.6% in 2018).
  - **Type:** Fact
  - **Source & URL:** INEGI Censos Económicos 2024 (https://www.inegi.org.mx/programas/ce/2024/)
  - **Publication / Data Date:** 2025 (2024 data)
  - **Evidence Found:** Informality is structurally growing, not shrinking; any mass-market micro-merchant product must account for informal/semi-formal reality.
  - **Limitations:** Census captures physical/established units; purely digital/home-based WhatsApp sellers may be undercounted.
  - **Confidence:** High

- **ID:** E-007
  - **Claim:** 85.2% of Mexican adults use cash for purchases <$500 MXN (73.5% for >$500 MXN); only 45.5% of adults say most places they shop accept cards or transfers.
  - **Type:** Fact
  - **Source & URL:** INEGI/CNBV ENIF 2024 (https://www.inegi.org.mx/programas/enif/2024/)
  - **Publication / Data Date:** 2025 (2024 data)
  - **Evidence Found:** Cash dominates small tickets, creating a massive greenfield if digital acceptance can beat card economics and cash friction.
  - **Limitations:** Self-reported survey data.
  - **Confidence:** High

- **ID:** E-008
  - **Claim:** Card aggregators (Clip, Mercado Pago, Zettle) charge ~4.06%–4.18% effective MDR (3.5%–3.6% + 16% IVA), which wipes out 20%–40% of net margin for thin-margin *tienditas* and *fondas*.
  - **Type:** Fact + Inference
  - **Source & URL:** Official aggregator pricing / INEGI CE 2024 margin structures
  - **Publication / Data Date:** 2025
  - **Evidence Found:** Uniform ~4.1% MDR is structurally unviable for small-ticket retail (<$200 MXN).
  - **Limitations:** Larger formal merchants can negotiate lower MDR with banks, but micro-merchants cannot.
  - **Confidence:** High

- **ID:** E-009
  - **Claim:** 98% of card-accepting SMBs adopt digital payments because customers demand it, reporting up to +68% monthly sales lifts in early months; urban services, *fondas*/cafés, and WhatsApp/Instagram sellers are high-demand adopters.
  - **Type:** Fact
  - **Source & URL:** Visa / Secretaría de Economía / AMVO (https://www.visa.com.mx/, https://www.gob.mx/se/)
  - **Publication / Data Date:** 2025
  - **Evidence Found:** Clear segmentation between pull-driven urban/social-commerce merchants vs. margin-constrained/SAT-fearing informal *tienditas*.
  - **Limitations:** Industry studies (Visa) may overstate sales lift due to selection bias.
  - **Confidence:** Medium-High

---

## Cycle 3 — Global Instant Payments & Infrastructure Benchmarks (T-5)

- **ID:** E-010
  - **Claim:** In India (0% MDR UPI), Paytm/PhonePe/BharatPe monetized offline micro-merchants via IoT Soundboxes (~$1.10–$1.20/mo subscription on ~$9.50 hardware capex, 13M–15M Paytm devices by 2025) as top-of-funnel infrastructure to underwrite collateral-free working capital repaid via automated Daily Installments (EDIs).
  - **Type:** Fact
  - **Source & URL:** Paytm filings / MarkHub24 (https://markhub24.com) / BharatPe Money (https://bharatpemoney.com)
  - **Publication / Data Date:** 2025
  - **Evidence Found:** Zero-MDR instant payments can be monetized profitably via SaaS/hardware-lite verification + EDI merchant credit.
  - **Limitations:** India had mandatory UPI QR + massive VC subsidy for initial hardware rollout; Mexico requires leaner distribution (e.g., Android audio app first, IoT hardware second).
  - **Confidence:** High

- **ID:** E-011
  - **Claim:** SoftPOS (Tap to Phone) removes hardware capex in Mexico but does not fix the ~4.1% effective card MDR; stablecoin rails (Bitso Business, Felix Pago, DolarApp) create real value for US–MX cross-border B2B and remittances, but are hype for domestic *tiendita* checkout where SPEI is already free/instant in MXN.
  - **Type:** Fact + Inference
  - **Source & URL:** PayFelix (https://payfelix.com), Mexico Business News (https://mexicobusiness.news), Bitso (https://bitso.com), Stellar (https://stellar.org)
  - **Publication / Data Date:** 2025
  - **Evidence Found:** Eliminates two common "hype traps" (SoftPOS-only and domestic crypto-POS).
  - **Limitations:** Remittance-to-merchant direct spend remains an interesting niche wedge.
  - **Confidence:** High

---

## Cycle 4 — Competitive Landscape & Infra APIs in Mexico (T-6)

- **ID:** E-012
  - **Claim:** None of Mexico's major merchant incumbents (Mercado Pago at 3.5%+IVA, Clip at 3.6%+IVA, Spin Negocios at $299 MXN/mo, Nu México) offer a SPEI Soundbox, automated WhatsApp SPEI verification/reconciliation, or 0%-MDR SPEI checkout.
  - **Type:** Fact
  - **Source & URL:** Mercado Pago (https://www.mercadopago.com.mx), Clip (https://www.clip.mx), Spin Negocios (https://www.spinnegocios.com), Nu México (https://www.nubank.com.mx)
  - **Publication / Data Date:** 2025–2026
  - **Evidence Found:** Clear incumbent blind spot driven by structural card-MDR cannibalization risk.
  - **Limitations:** Nu México or Mercado Pago could theoretically add a SPEI alert feature to their apps, though they lack WhatsApp-native multi-bank reconciliation.
  - **Confidence:** High

- **ID:** E-013
  - **Claim:** Lean startups can integrate virtual CLABEs, real-time SPEI webhooks, and automated Banxico CEP retrieval without an IFPE license via API providers like Prometeo, Fintoc, and Belvo (Open Finance underwriting + A2A SPEI).
  - **Type:** Fact
  - **Source & URL:** Prometeo (https://prometeoapi.com), Belvo (https://belvo.com), Conekta (https://www.conekta.com)
  - **Publication / Data Date:** 2025
  - **Evidence Found:** Technical feasibility is high with low Day-1 regulatory friction.
  - **Limitations:** Per-call API costs must be modeled carefully for low-ticket retail; direct STP requires higher volume/compliance.
  - **Confidence:** High

- **ID:** E-014
  - **Claim:** Early fragmented tools (APICEP, CheckFile, n8n OCR+Banxico bots) exist for fake-SPEI verification, proving the pain is real, while Yalo (1M+ tienditas via WhatsApp CPG) and Tienda Pago (asset-light SOFOM) proved CPG-embedded distribution beats Chiper-style field sales.
  - **Type:** Fact + Inference
  - **Source & URL:** APICEP (https://apicep.cloud), CheckFile (https://checkfile.ai), Yalo (https://yalo.ai), Tienda Pago (https://tiendapago.com)
  - **Publication / Data Date:** 2025–2026
  - **Evidence Found:** Validates both the fake-SPEI pain point and the low-CAC distribution playbook (CPG + viral WhatsApp loops).
  - **Limitations:** None material.
  - **Confidence:** High

---

## Cycle 5 — Red-Team Verification (T-7)

- **ID:** E-015
  - **Claim:** Banxico has no public REST API for individual CEP queries (portal uses CAPTCHAs/rate limits) and receiving banks have up to 30 minutes to confirm credit before a CEP exists; issuing individualized virtual CLABEs tied to a *cuenta concentradora* crosses into regulated IFPE/aggregator territory unless sponsored by a licensed IFPE/bank.
  - **Type:** Fact
  - **Source & URL:** Banxico CEP (https://www.banxico.org.mx/cep/) / CNBV (https://www.cnbv.gob.mx)
  - **Publication / Data Date:** 2024–2025
  - **Evidence Found:** Eliminates naive CEP-scraping POS products; clarifies exact BaaS/IFPE boundary.
  - **Limitations:** None material.
  - **Confidence:** High

- **ID:** E-016
  - **Claim:** SAT automatically expelled ~25% of RESICO taxpayers for minor administrative misses (Buzón Tributario, e.firma, late filings), pushing them into the ~30% General Regime.
  - **Type:** Fact
  - **Source & URL:** SAT / Emprendedor / AmeliCA (https://www.gob.mx/sat)
  - **Publication / Data Date:** 2024–2025
  - **Evidence Found:** Explains both why informal merchants fear RESICO AND why already-formal RESICO SMBs have an acute, high-willingness-to-pay compliance/reconciliation pain.
  - **Limitations:** Exact expulsion counts vary by fiscal year.
  - **Confidence:** High

- **ID:** E-017
  - **Claim:** ~70% of Mexican BNPL users lack traditional credit; digital consumer lenders saw double-digit NPL spikes in 2024–2025, requiring $50M+ institutional debt lines to survive.
  - **Type:** Fact
  - **Source & URL:** EBANX / GBM / Aplazo (https://www.aplazo.mx)
  - **Publication / Data Date:** 2024–2025
  - **Evidence Found:** Rules out balance-sheet informal *fiado* underwriting for a lean startup.
  - **Limitations:** None material.
  - **Confidence:** High

- **ID:** E-018
  - **Claim:** Coca-Cola FEMSA (*Juntos+* / *Mi Tiendita Juntos*) and Grupo Bimbo (*Bily*) already operate proprietary B2B ordering, loyalty, and 8–30 day QR credit for *tienditas*.
  - **Type:** Fact
  - **Source & URL:** Expansión / Mi Tiendita Juntos (https://www.mitienditajuntos.com)
  - **Publication / Data Date:** 2024–2025
  - **Evidence Found:** Tier-1 CPG B2B settlement is already captured by incumbents; whitespace is in Tier-2/3 regional wholesalers.
  - **Limitations:** None material.
  - **Confidence:** High

---

## Cycle 6 — Gap Review Round 1 (T-8)

- **ID:** E-019
  - **Claim:** Mexico's wholesale trade sector (SCIAN Sector 43) has 156,961 economic units (>1.8M employees, >$9.7T MXN/year revenue; ~24% groceries/food/beverages); CDMX's Central de Abasto alone has >900 formal wholesale units moving ~30,000 tons/day.
  - **Type:** Fact
  - **Source & URL:** INEGI Censos Económicos 2024 (https://www.inegi.org.mx/programas/ce/2024/), Mexico Industry (https://mexicoindustry.com/), CEC (https://www.cec.org/)
  - **Publication / Data Date:** 2024–2025
  - **Evidence Found:** Massive, high-ticket ($2k–$50k MXN) B2B segment where WhatsApp-to-SPEI-to-CFDI 4.0 reconciliation is manual and chaotic.
  - **Limitations:** None material.
  - **Confidence:** High

- **ID:** E-020
  - **Claim:** Existing RESICO accounting tools (Heru at $599–$799 MXN/mo, Alegra at $499–$1,999 MXN/mo, Konta, Bind ERP) are retrospective (month-end bank/XML reconciliation); none embed real-time SPEI pay-in capture enforcing cash-basis CFDI issuance and real-time $3.5M RESICO cap monitoring.
  - **Type:** Fact + Inference
  - **Source & URL:** Heru (https://www.heru.app/), Bind (https://www.bind.com.mx/), Konta (https://www.konta.com/)
  - **Publication / Data Date:** 2025–2026
  - **Evidence Found:** Clear product whitespace at the intersection of real-time SPEI collection and proactive SAT/RESICO expulsion prevention.
  - **Limitations:** None material.
  - **Confidence:** High

- **ID:** E-021
  - **Claim:** The US–Mexico remittance corridor exceeds $60B/year; Félix Pago and DolarApp solved P2P remittances and Tier-1 utility bill pay, leaving long-tail local merchants (clinics, dentists, schools, hardware stores, talleres) unintegrated for direct US-to-merchant instant SPEI pay.
  - **Type:** Fact + Hypothesis
  - **Source & URL:** RemitSCOPE (https://remitscope.org/), Félix Pago (https://www.felixpago.com/), DolarApp (https://www.dolarapp.com/)
  - **Publication / Data Date:** 2024–2026
  - **Evidence Found:** Strong high-margin add-on feature ("Pay from US → Instant SPEI") for Wedge A, though not a standalone startup.
  - **Limitations:** Requires FX/cross-border rail partner (e.g., Bitso Business, Bridge/Circle, or Félix/Arcus API).
  - **Confidence:** Medium
