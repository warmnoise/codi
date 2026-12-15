# Contradictions, Refuted Hypotheses & Risks — M-PAYMENTS-MOONSHOT-02

Tracks disagreements between sources/agents, refuted assumptions, and critical risks that could invalidate strategic conclusions.

---

## Refuted / Challenged Hypotheses

### H-001: "A dedicated CoDi payment terminal is a strong standalone product in Mexico" — **REFUTED**
- **Evidence:** CoDi processes only ~12,000–15,000 operations/day nationwide vs. 20.3M SPEI operations/day (E-001, E-002). Building hardware or a product solely around CoDi targets a rail with near-zero consumer pull.
- **Strategic Implication:** Any instant-payment merchant product must be **SPEI-first** (and DiMo-ready), treating CoDi as a secondary protocol, not the core wedge.

## Open Risks & Tensions
- **R-001 (SAT Fiscalization Fear):** Even with Banxico's Nivel 2 Bis accounts (~MXN 134.7k/mo), informal micro-merchants fear SAT tax visibility. Needs deeper verification in Cycle 2 (micro-merchant ethnography) and Cycle 5 (contrarian red-team).
- **R-002 (Banxico UX Homologation Impact):** Will Banxico's Dec 2026 home-screen QR mandate revive CoDi/DiMo, or will consumers keep using raw SPEI/cards/cash? Needs monitoring and stress-testing.

---

## Cycle 5 — Contrarian Red-Team Stress-Test (T-7)

### H-002: "Non-custodial Banxico CEP scraping can power instant POS SPEI verification" — **REFUTED**
- **Evidence:** Banxico has no public REST API for individual CEP queries (web portal has CAPTCHAs/rate limits), and receiving banks have up to **30 minutes** to confirm credit before a CEP is generated (E-015).
- **Implication:** Real-time SPEI confirmation requires sponsored BaaS/IFPE/STP webhooks (which carry per-tx costs) or bank-notification/Open Finance listeners, NOT CEP scraping.

### H-003: "0%-MDR SPEI via virtual CLABEs works for <$150 MXN tiendita tickets" — **REFUTED**
- **Evidence:** Virtual CLABE / BaaS / WhatsApp API per-transaction fees destroy unit economics on <$150 MXN tickets unless subsidized by a massive lending/ecosystem balance sheet.
- **Implication:** A lean startup must target **>$500 MXN tickets** (services, clinics, *talleres*, WhatsApp commerce, B2B wholesale) and monetize via **SaaS subscription + workflow automation**.

### H-004: "Informal micro-merchants want a 'Safe Bridge to RESICO'" — **REFUTED**
- **Evidence:** SAT automatically expelled ~25% of RESICO taxpayers for minor administrative misses (Buzón Tributario, e.firma, late filings), dumping them into the ~30% General Regime (E-016). Informal merchants view formalization tools as a SAT honeypot.
- **Implication:** Pivot from "converting informal merchants" to **"RESICO Expulsion Shield + Automated SPEI-to-CFDI Reconciliation" for already-formal RESICO SMBs**.

### H-005: "A lean startup can underwrite informal WhatsApp *fiado* or extract 1–2% rebates from Coca-Cola/Bimbo" — **REFUTED**
- **Evidence:** Informal BNPL in Mexico suffered double-digit NPL spikes in 2024–2025; FEMSA (*Juntos+*) and Bimbo (*Bily*) already own Tier-1 CPG B2B credit (E-017, E-018).
- **Implication:** Keep *fiado* strictly merchant-recourse (software ledger + automated WhatsApp reminders, zero balance-sheet risk); for B2B, target **fragmented Tier-2/3 regional wholesalers & *Centrales de Abasto***, not Tier-1 CPG giants.
