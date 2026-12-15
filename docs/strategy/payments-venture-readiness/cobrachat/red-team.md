# CobraChat — Independent Red-Team Audit (`red-team.md`)

**Risk Profile Verdict:** **HIGH RISK** *(Critical with US→MX diaspora; **MEDIUM-HIGH** if strictly MX-only V1)*

## Top Kill-Switches Identified (Cycle 7)
1. **Legal/Regulatory Kill-Switch (FinCEN/MTL + Meta Bans + LFPDPPP):** Including US→MX diaspora in V1 triggers US federal FinCEN MSB + state MTL scrutiny unless legally ring-fenced via a licensed US partner. Unofficial WhatsApp automation or aggressive reminder frequency risks Meta WABA bans.
2. **Business Kill-Switch (Incumbent Commoditization & Churn):** Mercado Pago, Clip, and Nu can ship free SPEI/DiMo voice/app alerts subsidized by lending, leaving a thin-moat standalone alert tool exposed to 8–10%+ monthly SMB churn and $4/tx BaaS COGS compression.

## Mandatory Mitigations Before Go-Live
- **Cut US→MX diaspora from V1** (defer to V2 after US counsel sign-off).
- Anchor retention on **multi-staff receptionist workflows + automated appointment/*fiado* reminders** (not just payment alerts).
- Enforce strict per-plan tx overages and LFPDPPP Art. 8 opt-in on first customer message.
