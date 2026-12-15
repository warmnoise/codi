# Escudo RESICO — Technical Architecture (`technical-architecture.md`)

*Inherits shared `PayCore MX` components defined in [shared-platform-assessment.md](file:///home/lainux-mint/codi/docs/strategy/payments-venture-readiness/shared-platform-assessment.md).*

## Strict Isolation Boundary
- Runs in a **strictly read-only financial boundary** — **zero** fund-movement APIs, zero virtual CLABEs, zero payment initiation permissions.

## Isolated Escudo RESICO Modules
- **Ingestion Layer:** Read-only Open Finance connector (Belvo/Fintoc) + resilient **automated bank-statement PDF/CSV parser** (mitigating Mexican bank MFA scraper breaks) + SAT *Descarga Masiva* via authorized aggregator (Syntage/CIEC).
- **Reconciliation & Alert Engine:** Matches SPEI credits against SAT XMLs (PUE, PPD, REP 2.0, 1.25% retentions) and computes real-time cash-basis (*flujo de efectivo*) totals.
- **Despacho Multi-Client Console:** Role-based dashboard allowing 1 accountant to manage 30–150 isolated client RFCs (`tenant_id` + `client_rfc_id` via PostgreSQL RLS).
- **PAC Adapter & 5-Year Vault:** Facturama/SW Sapien API for approved CFDI drafts + S3/R2 Object Lock (5-yr WORM XML vault).
