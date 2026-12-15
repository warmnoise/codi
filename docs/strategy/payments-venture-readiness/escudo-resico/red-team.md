# Escudo RESICO — Independent Red-Team Audit (`red-team.md`)

**Risk Profile Verdict:** **MEDIUM RISK** *(Lowest regulatory friction of the 3 ventures — zero funds custody, 20-despacho break-even)*

## Top Kill-Switches Identified (Cycle 7)
1. **Legal/Regulatory Kill-Switch (Credential & RESICO Expulsion Liability):** Proxying bank/SAT credentials involves sensitive patrimonial data (LFPDPPP Art. 8). Because RESICO expulsion is permanent, a missed alert or erroneous 1-click CFDI draft could trigger client/despacho lawsuits if ToS boundaries are weak.
2. **Business Kill-Switch (Aggregator Fragility & Incumbent Bundling):** Mexican bank MFA and SAT captchas frequently break scrapers; Contpaqi, Alegra, and Heru already own accounting stacks and could ship deposit-matching alerts as a free retention feature.

## Mandatory Mitigations Before Go-Live
- Zero raw credential storage (100% delegated to SOC 2 / regulated aggregators with breach-indemnifying DPAs) + built-in **PDF/CSV bank-statement fallback**.
- Explicit ToS disclaimer positioning Escudo RESICO strictly as an *informative drafting & alert aid* (accountant/taxpayer validates and approves all filings) + immutable 5-year WORM XML vault.
- Tier 3 Mexican Tax/Civil Liability & LFPDPPP counsel sign-off before public launch.
