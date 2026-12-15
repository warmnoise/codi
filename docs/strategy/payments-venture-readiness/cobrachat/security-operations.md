# CobraChat — Security & Operations (`security-operations.md`)

- **PCI DSS Scope:** **Out of scope** (100% SPEI/DiMo/A2A; SAQ-A only if hosted card redirect added later).
- **WhatsApp Account & Opt-In Safety:** Strict template governance (Utility-only, zero spam/marketing abuse) to prevent Meta WABA suspension; automated opt-out (`STOP`/`BAJA`) honored immediately.
- **Multi-Tenant & Staff Isolation:** PostgreSQL RLS (`tenant_id`) + RBAC separating `Owner` from `Receptionist` (can request/view `PAGADO` status, zero payout-CLABE edit rights).
- **SPEI Webhook Integrity:** HMAC/mTLS verification → SQS idempotent queue (`UNIQUE(provider, clave_rastreo)`) + nightly BaaS ledger reconciliation.
- **SRE & DR:** Mandatory MFA for owner payout changes; PostgreSQL PITR (**RPO ≤ 5 min, RTO ≤ 1 hr**); OWASP ASVS L2 controls + annual pentest.
