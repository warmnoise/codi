# AbastoPay OS — Regulatory & Legal Compliance (`regulatory-compliance.md`)

*See [source-registry.md](file:///home/lainux-mint/codi/docs/strategy/payments-venture-readiness/source-registry.md) and [regulatory-change-log.md](file:///home/lainux-mint/codi/docs/strategy/payments-venture-readiness/regulatory-change-log.md) for primary citations.*

## Money Flow & Responsibility Matrix
1. **Orders & Initiates Payment:** Buyer (*Tiendita*/Restaurant) from their own bank app via SPEI.
2. **Receives & Custodies Funds:** Licensed BaaS/IFPE/Bank partner (*cuenta concentradora*, LRITF Art. 46) — **AbastoPay NEVER touches or custodies funds**.
3. **Processes Transfer:** Banxico SPEI + Direct Participant (Circular 14/2017).
4. **Confirms Credit:** Licensed BaaS partner via signed webhook.
5. **Reconciles & Releases Order:** AbastoPay OS software.
6. **Stamps CFDI 4.0 / REP 2.0:** SAT-authorized PAC (RMF 2026 Sección 2.7.2) using wholesaler's CSD.
7. **Handles Disputes/PLD:** Licensed BaaS/IFPE handles KYC/PLD/FT and settlement disputes; AbastoPay handles SaaS uptime/reconciliation support.

## Legal Viability Tiers
- **T1 (Normative):** LRITF Arts. 22–25, 46; Banxico Circular 14/2017 & 9/2026; CFF Arts. 29, 29-A, 30; RMF 2026 Reglas 2.7.1.32/34–35; New LFPDPPP 2025 (Secretaría Anticorrupción y Buen Gobierno, Art. 8 express consent for RFC/CLABE/CFDI).
- **T2 (Interpretation):** Non-custodial tech orchestrator model avoids CNBV IFPE licensing.
- **T3 (Pending Mexican Counsel Validation):** Tripartite BaaS/*comisionista* contract review (zero *captación irregular* exposure), CSD vaulting liability caps, and LFPDPPP 2025 *Aviso de Privacidad* + DPA.
