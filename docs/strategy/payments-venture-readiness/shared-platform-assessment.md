# Shared Platform Assessment (`PayCore MX`) — M-PAYMENTS-VENTURE-READINESS-01

## 1. Build-Once Shared Core vs. Isolated Product Boundaries

| Component | Shared Core (`PayCore MX`)? | Rationale |
|---|---|---|
| **Identity, Auth, RBAC & MFA** | **YES** | Unified multi-tenant auth (`tenant_id` via PostgreSQL RLS), TOTP/WebAuthn MFA for admins/ops. |
| **WhatsApp Cloud API Gateway** | **YES** | Single Meta Tech Provider registration (Embedded Signup), rate-limited Utility template dispatcher, webhook verifier. |
| **SPEI Webhook & Reconciliation Engine** | **YES** (AbastoPay + CobraChat) | Unified BaaS/STP/Prometeo webhook ingestion, HMAC/mTLS verification, SQS idempotency (`UNIQUE(provider, clave_rastreo)`), nightly ledger recon. |
| **CFDI 4.0 PAC Adapter** | **YES** (AbastoPay + Escudo) | Abstracted Facturama (primary) + SW Sapien (failover) adapter for timbrado, REP 2.0, and cancellation tracking. |
| **5-Year Immutable XML Vault** | **YES** (AbastoPay + Escudo) | S3/R2 Object Lock (WORM) encrypted storage indexed by `tenant_id`, RFC, UUID (CFF Art. 30). |
| **Observability & Audit Logs** | **YES** | OpenTelemetry traces, immutable audit logs, PagerDuty/alerting. |
| **Product-Specific Isolated Modules** | **NO (Isolated)** | AbastoPay B2B order-book/dispatch; CobraChat checkout/anti-fraud & isolated V2 US→MX partner boundary; Escudo RESICO read-only bank/SAT sync & tax-cap engine (zero fund-movement permissions). |

## 2. Shared Cloud & API Unit Cost Benchmarks
- **Base Cloud Infrastructure:** **$120–$250 USD/mo** (MVP, <50 merchants) → **$850–$1,600 USD/mo** (Scale, 1,000 merchants / ~100k tx/mo) on AWS/GCP + PostgreSQL RLS + Redis/SQS + Cloudflare WAF.
- **Meta WhatsApp Cloud API (MX Utility):** ~$0.0085 USD/msg (~$0.17 MXN/msg); 1,000 free 24h service windows/mo.
- **PAC CFDI 4.0 Folio:** $0.01–$0.08 USD ($0.50–$1.50 MXN/timbre) depending on volume.
- **BaaS SPEI Virtual CLABE:** ~$3–$8 MXN/tx ($0.15–$0.40 USD) via BaaS reseller → ~$1.50–$2.50 MXN/tx via Direct STP at scale (~$15k–$30k MXN/mo minimum).

## 3. Shared Security & Corporate Baseline
- **Corporate Entity:** Validate all 3 under **one S.A.P.I. de C.V.** (IMPI trademarks in Nice Classes 9, 36, 42); spin off separate entities *before* taking regulated financial/credit/cross-border risk.
- **PCI DSS:** **Out of scope** for 100% SPEI/DiMo/A2A (SAQ-A only if adding hosted card redirects).
- **Security Standards:** Target **OWASP ASVS Level 2** + annual pentest for BaaS onboarding; pursue SOC 2 Type II / ISO 27001 when closing enterprise B2B/bank deals.
- **Key Vaulting:** CSD (`.cer`/`.key`) via KMS Envelope Encryption or PAC vault; **NEVER custody `e.firma` private keys**.
