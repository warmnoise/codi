# AbastoPay OS — Technical Architecture (`technical-architecture.md`)

*Inherits shared `PayCore MX` components defined in [shared-platform-assessment.md](file:///home/lainux-mint/codi/docs/strategy/payments-venture-readiness/shared-platform-assessment.md).*

## Isolated AbastoPay Modules
- **B2B Order-Book State Machine:** `DRAFT → QUOTED → AWAITING_SPEI → PAID_VERIFIED → DISPATCHED → INVOICED`.
- **Dynamic CLABE-per-Invoice Ledger:** Maps each order/invoice to a unique virtual CLABE/reference; supports partial-payment matching for PPD invoices.
- **Offline-First Dispatch PWA:** Service Worker + IndexedDB local cache for low-end Android tablets in spotty CEDA connectivity; WebSocket + WhatsApp/SMS fallback for `PAID_VERIFIED` alerts.

## Integrations & Data Flow
1. **WhatsApp:** Meta Cloud API (Tech Provider, Utility templates ~$0.17 MXN/msg).
2. **SPEI Rails:** Licensed BaaS/IFPE/STP partner (Prometeo/Fintoc/STP) via HMAC/mTLS webhooks + SQS idempotent queue (`UNIQUE(provider, clave_rastreo)`).
3. **PAC Timbrado:** Facturama (primary) + SW Sapien (failover) for CFDI 4.0 & REP 2.0.
4. **Storage:** PostgreSQL with Row-Level Security (`tenant_id`) + S3/R2 Object Lock (5-year WORM XML vault).
