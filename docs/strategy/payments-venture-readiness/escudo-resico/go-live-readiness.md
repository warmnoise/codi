# Escudo RESICO — Go-Live Readiness Checklist (`go-live-readiness.md`)

*No production deployment, bank connection, or live tax/funds processing occurs in this mission.*

| Category | Requirement | Classification | Owner | Status | Blocker |
|---|---|---|---|---|---|
| **Legal** | S.A.P.I. de C.V. + IMPI trademark (Classes 9, 36, 42) | Mandatory | Legal/Founder | Pending | Formation |
| **Legal** | Tier 3 MX Tax/Civil Liability counsel review of ToS (RESICO expulsion disclaimers) | Mandatory | MX Counsel | Pending | Legal draft |
| **Legal** | LFPDPPP 2025 *Aviso de Privacidad* (Secretaría Anticorrupción) + Art. 8 consent + DPAs | Mandatory | MX Counsel | Pending | Legal draft |
| **Commercial** | Signed contracts with Belvo/Fintoc, Syntage, and Facturama/SW Sapien PAC | Contractual | Founder | Pending | KYB |
| **Security** | Zero raw credential storage, KMS CSD vaulting, PostgreSQL RLS, MFA, 5-yr WORM vault | Mandatory | Eng/Sec | Pending | Build phase |
| **Product** | PDF/CSV bank-statement parser fallback live alongside Open Finance sync | Recommended | Eng | Pending | Build phase |
| **Validation** | 30-day pilot: 10 despachos (200+ clients), ≥50% active sync, ≥7/10 renew post day-17 | Recommended | GTM | Pending | Pilot launch |
