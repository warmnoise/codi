# Escudo RESICO — Security & Operations (`security-operations.md`)

- **PCI DSS Scope:** **Out of scope** (zero card data; Stripe/Mercado Pago handles SaaS subscription billing via hosted checkout → SAQ-A).
- **Zero Raw Credential Storage:** Delegate 100% of bank/SAT credential handling to SOC 2 / regulated aggregators (Belvo, Syntage) with breach-indemnifying DPAs; **never** store raw `e.firma` private keys; CSD stored via KMS Envelope Encryption or PAC vault.
- **Multi-Tenant Despacho Isolation:** PostgreSQL RLS enforcing strict isolation between despachos and between individual client RFCs; mandatory TOTP/WebAuthn MFA for all accountants.
- **Immutable 5-Year XML Vault:** S3/R2 Object Lock (WORM) + SHA-256 checksums + PITR PostgreSQL backups (**RPO ≤ 5 min, RTO ≤ 1 hr**).
- **Aggregator Resilience:** Automated health checks on bank/SAT sync jobs; instant fallback prompt to PDF/CSV statement upload if a bank MFA token expires.
