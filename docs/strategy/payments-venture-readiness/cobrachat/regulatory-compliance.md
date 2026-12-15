# CobraChat — Regulatory & Legal Compliance (`regulatory-compliance.md`)

*See [source-registry.md](file:///home/lainux-mint/codi/docs/strategy/payments-venture-readiness/source-registry.md) and [regulatory-change-log.md](file:///home/lainux-mint/codi/docs/strategy/payments-venture-readiness/regulatory-change-log.md).*

## Money Flow & Responsibility Matrix (V1 MX-Only)
1. **Orders & Initiates Payment:** End-customer via their Mexican bank app (SPEI/DiMo).
2. **Receives & Custodies Funds:** Licensed MX BaaS/IFPE/Bank partner (LRITF Art. 46) — **CobraChat never touches or custodies funds**.
3. **Confirms Credit:** Licensed BaaS partner via signed webhook.
4. **Notifies & Issues Receipt:** CobraChat via official WhatsApp Cloud API.
5. **KYC/PLD/FT & Disputes:** Owned by licensed BaaS/IFPE partner; CobraChat owns SaaS support.

## Platform, Privacy & Cross-Border Rules
- **WhatsApp Policy (T1):** Must use official Cloud API (unofficial WA Business App automation = instant ban); explicit end-customer opt-in required before outbound Utility templates.
- **Privacy (New LFPDPPP 2025, T1):** *Aviso de Privacidad* citing **Secretaría Anticorrupción y Buen Gobierno**; Art. 8 express consent for financial/patrimonial data on first customer interaction.
- **PROFECO (LFPC Art. 76 Bis, T1):** Transparent MXN subscription pricing, easy cancellation, clear T&Cs.
- **US–MX Cross-Border (V2 Only, T1/T3):** Triggering FinCEN MSB + State MTLs is avoided only by cutting diaspora from V1 and requiring US fintech counsel sign-off + licensed US MSB partner in V2.
