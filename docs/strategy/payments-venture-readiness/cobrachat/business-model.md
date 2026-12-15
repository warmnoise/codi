# CobraChat — Business Model & Unit Economics (`business-model.md`)

**Pricing Tiers [Estimate, MXN]:** *Starter* $299/mo (30 SPEI tx) · *Pro* $549/mo (60 SPEI tx + *fiado*/appointment reminders + receptionist role) · *Clinic/Team* $799/mo (100 SPEI tx + multi-staff; V2 optional US→MX ~0.4% FX spread). Strict per-tx overage billing above bundle caps.  
**Unit COGS:** BaaS SPEI ~$4.00/tx `[Estimate]` ($2.50 at Direct STP scale) + Meta MX Utility ~$0.17 MXN/msg `[Verified Benchmark]` + $35/mo infra/support `[Estimate]`. Fixed burn: **$200k MXN/mo** `[Estimate]`.

| Metric (MXN/mo) `[Estimate]` | Conservative | Base | Optimistic |
| :--- | :---: | :---: | :---: |
| **Blended ARPU** | $349 | **$549** | $749 *(+$100 V2 FX)* |
| **SPEI Vol / WA Msgs** | 30 tx / 60 msgs | **55 tx / 120 msgs** | 75 tx / 180 msgs |
| **COGS** | $165 | **$275** | $249 *($2.50/tx)* |
| **Gross Profit / GM%** | $184 (52.7%) | **$274 (49.9%)** | $500 (66.8%) |
| **CAC (Ads + Viral Loop)** | $1,200 | **$750** | $450 |
| **Payback (months)** | 6.5 | **2.7** | 0.9 |
| **Monthly Churn / LTV (LTV:CAC)** | 10% / $1,840 (1.5x) | **8% / $3,425 (4.6x)** | 6% / $8,333 (18.5x) |
| **Break-Even Merchants** | 1,087 | **730** | 400 |

- **#1 Model-Killing Assumption:** BaaS SPEI cost ($4/tx) vs. bundled volume without strict overage enforcement or migrating to <$1.50/tx Direct STP, plus >10% monthly SMB churn.
