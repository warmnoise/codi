# AbastoPay OS — Security & Operations (`security-operations.md`)

- **PCI DSS Scope:** **Out of scope** (100% SPEI/A2A; zero card PAN/CVV).
- **Standards:** Target **OWASP ASVS Level 2** + annual pentest (required by BaaS/STP onboarding questionnaires); SOC 2 Type II / ISO 27001 for enterprise expansion.
- **CSD Key Vaulting:** Wholesaler CSD (`.cer`/`.key`) stored encrypted via AWS/GCP KMS Envelope Encryption (per-tenant DEK) or delegated directly to PAC vault; **never** custody `e.firma` private keys.
- **Multi-Tenant & Role Separation:** PostgreSQL RLS (`tenant_id`) + strict RBAC separating `Owner` (pricing/fiscal config) from `Dispatch Clerk` (view-only `PAID` status, zero bank/fiscal access).
- **SPEI Anti-Fraud & Idempotency:** HMAC/mTLS webhook signature check → SQS → atomic DB insert (`UNIQUE(provider, clave_rastreo)`) + nightly reconciliation against BaaS ledger.
- **SRE & DR:** Mandatory MFA for admins; PostgreSQL PITR backups (**RPO ≤ 5 min, RTO ≤ 1 hr**); S3 Object Lock (5-yr WORM); <24h BaaS incident notification playbook.
