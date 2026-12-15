# AbastoPay OS — Product Specification (`product-specification.md`)

## Core MVP Scope (V1)
1. **WhatsApp Order Capture:** Lightweight PWA (<500KB, offline-first IndexedDB) + WhatsApp Cloud API bot that drafts orders from buyer text/voice notes and custom price lists.
2. **Dynamic SPEI Payment Request:** Generates a unique virtual CLABE/reference per order (via licensed BaaS/STP) and replies on WhatsApp with one-tap copy + exact amount.
3. **Real-Time Warehouse Dispatch Screen:** BaaS SPEI webhook flips order status **RED → GREEN** in ~3–10s with audio chime on low-end Android tablets (3G/flaky Wi-Fi resilient via cached state + SMS/WhatsApp fallback).
4. **Automated CFDI 4.0 & REP 2.0:** Webhook triggers PAC API (Facturama/SW Sapien) to stamp PUE CFDI 4.0 or PPD REP 2.0 (respecting RMF 2026 3-day cancellation rules) and delivers PDF/XML directly in WhatsApp.
5. **5-Year Immutable XML Vault:** Auto-indexed by buyer RFC, order ID, and UUID (CFF Art. 30).

## Explicitly Cut from V1
- Balance-sheet trade credit / BNPL underwriting (defer until verified payment reputation graph matures).
- Complex multi-warehouse ERP manufacturing modules.

## Verifiable Network Effects (Phase 2)
- Shared buyer-wholesaler order & payment ledger across adjacent CEDA aisles.
- Verified B2B payment reputation graph (on-time vs. late PPD payers) enabling safer wholesaler-extended 7–15 day terms.
