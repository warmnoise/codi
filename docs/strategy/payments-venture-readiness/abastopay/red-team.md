# AbastoPay OS — Independent Red-Team Audit (`red-team.md`)

**Risk Profile Verdict:** **MEDIUM-HIGH RISK** *(Tier 3 MX Fintech & Tax Counsel mandatory before go-live)*

## Top Kill-Switches Identified (Cycle 7)
1. **Legal/Regulatory Kill-Switch (CNBV *Captación Irregular* + CSD Custody):** Touching or directing virtual CLABE settlement without a strict tripartite BaaS/*comisionista* contract where the licensed entity owns KYC/PLD/funds risks CNBV shutdown. Holding bodega CSD private keys creates SAT fine (CFF Arts. 83–84) and civil liability if leaked or if REP 2.0 is mis-allocated.
2. **Business Kill-Switch (Informality Wall & COGS Compression):** If CEDA bodegas keep >60% of sales in cash to avoid SAT visibility, auto-CFDI becomes a deterrent. High-touch onboarding + $5.14/tx COGS can erode the 47.2% gross margin.

## Mandatory Mitigations Before Go-Live
- Execute tripartite BaaS contract keeping 100% of funds and PLD/KYC inside the licensed IFPE/STP partner.
- Delegate CSD custody to PAC vault or KMS Envelope Encryption + explicit ToS liability caps.
- Restrict beachhead strictly to formal *Abarrotes/Cremería* corridors serving restaurants/hotels where CFDI 4.0 is already mandatory.
