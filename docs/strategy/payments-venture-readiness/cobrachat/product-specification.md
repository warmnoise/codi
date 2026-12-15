# CobraChat — Product Specification (`product-specification.md`)

## Core MVP Scope (V1 — Mexico-Only)
1. **<5-Minute Self-Serve Onboarding:**
   - Meta Embedded Signup binds merchant's existing WhatsApp Business number (2 min).
   - BaaS KYC-lite (INE + CURP/RFC + payout CLABE) provisions a dedicated virtual CLABE + DiMo alias (2 min).
   - Live $1 MXN SPEI test proves instant `PAGADO` WhatsApp confirmation (1 min).
2. **Fraud-Proof SPEI/DiMo Verification:** Zero screenshot OCR. Unique reference/virtual CLABE per cobro; only a signed BaaS/STP webhook (`clave_rastreo` + amount) flips status to `PAGADO` and sends a tamper-proof branded receipt.
3. **Receptionist / Staff Role:** Staff can issue payment requests and see `PAGADO` badges without ever seeing the owner's bank balance or credentials.
4. **Automated Deposit & Merchant-Recourse *Fiado* Reminders:** Meta-approved Utility templates for appointment deposits and repeat-buyer balances (zero balance-sheet credit risk).

## Explicitly Cut from V1 (Per Red-Team Cycle 7)
- **US→MX Diaspora Pay:** Deferred to V2 (only after US FinCEN/MTL counsel sign-off + licensed US MSB partner integration).
- Full ERP/accounting or balance-sheet BNPL lending.
