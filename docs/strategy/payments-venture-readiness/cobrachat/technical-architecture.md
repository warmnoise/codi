# CobraChat — Technical Architecture (`technical-architecture.md`)

*Inherits shared `PayCore MX` components defined in [shared-platform-assessment.md](file:///home/lainux-mint/codi/docs/strategy/payments-venture-readiness/shared-platform-assessment.md).*

## Isolated CobraChat Modules
- **Checkout & Link Generator:** Generates unique SPEI virtual CLABE / DiMo payment requests via WhatsApp Cloud API.
- **Anti-Fraud & Velocity Engine:** Matches BaaS webhook `clave_rastreo` + exact amount; flags duplicate/mismatched attempts; enforces per-merchant tx caps and overage billing.
- **Reminder Scheduler:** Cron/queue dispatcher sending Meta-approved Utility templates with strict frequency caps and opt-out handling.
- **V2 Isolated Cross-Border Adapter (Deferred):** Strictly segregated KYC/AML/FX boundary for future licensed US MSB partner (Bridge/Circle, Bitso, Félix Pago/Arcus).

## Integrations
- **Meta WhatsApp Business Platform (Cloud API):** Registered as **Meta Tech Provider** (Embedded Signup) to avoid BSP markups; Utility templates ~$0.0085 USD (~$0.17 MXN/msg).
- **BaaS/SPEI:** Licensed MX BaaS/STP partner (Prometeo/Fintoc/STP) via HMAC/mTLS webhooks + SQS idempotency.
