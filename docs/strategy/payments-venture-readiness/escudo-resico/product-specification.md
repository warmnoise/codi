# Escudo RESICO — Product Specification (`product-specification.md`)

## Core MVP Scope (V1 — Strictly Informative & Preventive Software)
1. **Continuous Read-Only Sync (with PDF/CSV Fallback):** Daily read-only bank/SPEI feed (Belvo/Fintoc) + automated PDF/email bank-statement parser fallback + SAT XML sync (CIEC/Syntage).
2. **Unmatched SPEI Deposit Alerts:** Flags SPEI deposits without a matching CFDI 4.0 or REP 2.0 (including 1.25% Persona Moral retention checks under LISR Art. 113-J) via WhatsApp & despacho dashboard.
3. **1-Click CFDI 4.0 Draft & Accountant Approval:** Generates draft CFDI 4.0 for unmatched deposits; **accountant or taxpayer explicitly reviews and approves** PAC timbrado (via CSD delegated to PAC).
4. **Configurable Annual Cap & Obligation Radar:** Real-time cash-basis revenue tracker against statutory RESICO cap (configurable for 2026/2027 DOF cap updates) + day-17 filing & Buzón Tributario reminders.
5. **5-Year Immutable XML Vault:** Auto-indexed by RFC, month, and UUID (CFF Art. 30).

## Explicitly Prohibited (Legal-Safe Boundaries)
- **NEVER** promise to prevent SAT expulsion or present algorithmic alerts as binding fiscal conclusions.
- **NEVER** custody raw `e.firma` private keys or auto-submit SAT tax returns without explicit taxpayer/accountant action.
- **NEVER** provide aggressive tax-planning advice (*Esquemas Reportables*, CFF Arts. 197–202).
