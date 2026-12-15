# Merchant OS MVP — Operational State & Checkpoint (`merchant-os-mvp-state.md`)

**Branch:** `feat/merchant-os-mobile-mvp`  
**Last Updated:** 2026-12-15  
**Status:** **VALIDATION PHASE EXECUTED — NOT DECLARED FINALLY CLOSED** (All software, test, Metro bundle & native Android APK builds **PASS**; 3 physical-device & live `pey` sandbox runtime checks are **BLOCKED** awaiting OWNER hardware/credentials).

Full item-by-item evidence: [validation-report.md](file:///home/lainux-mint/codi/docs/engineering/validation-report.md).

---

## Verified PASS Milestones
- [x] **pnpm install & typecheck:** `pnpm install` clean (`pnpm v12.29.0`); `pnpm -r typecheck` **0 errors** across `domain`, `api`, `mobile`.
- [x] **Automated Test Suite (`pnpm test`):** **10/10 PASS** covering all 8 invariants, 9-state FSM, simulated `pey` Standard Webhooks (raw body HMAC, replay, tampering, amount mismatch, discrepancy review, expiration, closed-app recovery), full business flows (Sale→Payment→Inventory→Cashbox & Fiado→Abono→Liquidation), multi-store isolation, Owner-PIN role enforcement, and file-backed offline crash/restart/conflict recovery.
- [x] **Android Native Toolchain:** Gradle `8.13` wrapper (`@react-native/gradle-plugin@0.79.2`), `cmake/3.22.1`, `ndk/27.1.12297006`, `platforms/android-35`, `build-tools/36.0.0` & `35.0.0`.
- [x] **Native Debug APK Build (`./gradlew assembleDebug`):** **BUILD SUCCESSFUL (1m 11s)** → `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk` (**73 MB**).
- [x] **Native SQLCipher & VisionCamera Packaging (`android analyze` + `unzip -l`):** Verified `[OP-SQLITE] using SQLCipher 🔒` (`libop-sqlite.so` + `libcrypto.so`) and `[VisionCamera] VisionCamera_enableCodeScanner is set to true!` (`libVisionCamera.so` + `libbarhopper_v3.so` + `CAMERA` permission) for both `arm64-v8a` and `armeabi-v7a`.

---

## Active BLOCKED Gates Required Before Declaring MVP Fully Closed
1. **Physical Android Device Smoke Test (Items 4B, 5B, 6B — BLOCKED):** `adb devices -l` reports 0 connected devices. Once OWNER connects a physical Android phone via USB debugging:
   - Install & launch APK: `android run apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`
   - Verify app boot, SQLCipher encrypted DB read/write across restart, and VisionCamera live barcode scan.
2. **Live `pey` Sandbox Integration Test (Item 7B — BLOCKED):** `PEY_API_KEY` and `PEY_WEBHOOK_SECRET` are not configured. Once OWNER provides sandbox credentials (in local `.env`, never committed) and a webhook tunnel URL:
   - Run live `POST /v1/payments/codi-qr` → pay in `pey` sandbox → verify live `POST /v1/webhooks/pey` signature & sale confirmation.
3. **Git Commit / Push (Held for OWNER Approval):** No commits, pushes, real payments, or production deploys have been performed.

---

## Security, `pey`, API & Transactional Integrity Addendum (2026-12-15)
- [x] **Argon2id Auth + Brute-Force Lockout + Account Recovery:** Implemented native Node 24 Argon2id (`m=65536,t=3,p=1`), ≥12-char policy, 5-attempt lockout (`429`), single-use SHA-256 recovery tokens, Bearer session auth & role/tenant checks; removed hardcoded `'1234'` PIN & dev Keystore placeholder from `App.tsx`.
- [x] **Duplicate Product & Duplicate Charge Guards:** Added SQLite partial `UNIQUE` indexes (`uq_products_store_barcode`, `uq_products_store_sku`, `uq_products_store_name_nobarcode`, `uq_payment_intents_active_sale_method`), UI double-tap lock, and timeout-safe `PROCESSING` guard (never auto-spawns a 2nd QR on timeout).
- [x] **All 10 Mandatory Security Tests Passing:** `pnpm test` = **11/11 PASS**, `pnpm -r typecheck` = **0 errors**, Metro Android bundle (`--dev false`) = **1.2 MB PASS**.
- [x] **4 Security Audit Docs Authored:** `pey-api-integration.md`, `api-endpoint-and-port-audit.md`, `authentication-security-audit.md`, `duplicate-prevention-audit.md`.
- [ ] **Remaining External Blockers:** Physical Android USB device smoke test + official `pey` sandbox credentials + out-of-band SMTP/SMS recovery delivery before Go-Live.

---

## Adversarial Independent Audit & Sandbox Preparation (2026-12-15 — Subagent T-29 `gemini-4-neon-high`)

### Files Independently Reviewed
- `packages/domain/src/auth-security.ts`
- `packages/domain/src/schema.ts`
- `packages/domain/src/store-engine.ts`
- `packages/domain/src/pey-webhooks.ts`
- `apps/api/src/config.ts` (added for env separation), `apps/api/src/index.ts`, `apps/api/src/server.ts`, `apps/api/src/pey-client.ts`
- `apps/mobile/src/App.tsx`, `apps/mobile/src/screens/PosScreen.tsx`, `apps/mobile/src/controller/merchantController.ts`

### Findings Identified by Adversarial Audit & Verified Corrections
1. **[CRITICAL — FIXED → PASS] Unauthenticated `OWNER` registration on existing store (`server.ts`):** Enforced `requireAuth(req, body.storeId, 'OWNER')` once a store has any registered user; distinguished SQLite `UNIQUE` vs `FK` errors cleanly.
2. **[CRITICAL — FIXED → PASS] Plaintext `recoveryToken` leaked in HTTP JSON + email enumeration (`server.ts`, `auth-security.ts`):** Removed `recoveryToken` from HTTP responses (now delivered solely via out-of-band `onRecoveryToken` hook), stopped returning `404` for unknown emails, added dummy Argon2id constant-time login mitigation, added `POST /v1/auth/logout`, and invalidated all unused recovery tokens + all active sessions upon password reset.
3. **[CRITICAL — FIXED → PASS] Lost-response `pey` webhook lookup bug (`pey-webhooks.ts`):** Fixed short-circuiting on `qrId` so webhooks carrying both `qrId` and `reference` match by `provider_reference` after a timeout and backfill `provider_intent_id`.
4. **[HIGH — FIXED → PASS] Hardcoded `127.0.0.1` & missing env separation (`index.ts` → `config.ts`):** Added `loadRuntimeConfig` separating `local`, `sandbox`, and `production` (`HOST`, `PORT`, `PEY_API_BASE_URL`, `TRUST_PROXY`), CORS `OPTIONS` preflight, `400` on malformed JSON, and separate rate-limit bucket for `/v1/webhooks/pey`.
5. **[HIGH — FIXED → PASS] Same-name products with different SKUs blocked without barcode (`schema.ts`):** Scoped `uq_products_store_name_nobarcode` strictly to rows where BOTH `barcode` and `sku` are empty; verified duplicate collisions never mutate the original product.
6. **[HIGH — FIXED → PASS] Payment edge cases (`pey-webhooks.ts`, `server.ts`, `schema.ts`):** Added post-expiration check (`nowIso > expires_at` → `DISCREPANCY_FLAGGED`), overpayment/underpayment & `PARTIAL` txId/amount validation, cancelled-sale & zero-balance receivable guards, `idempotencyKey` parameter-mismatch `409`, single active `pey` intent across all methods per `sale_id` / `receivable_id`, `requireAuth` before DB lookup on `/expire`, and blocked manual expiry of uncertain `PROCESSING` intents (`409`).

### Verification Results (Post-Fix)
- **A. Autenticación (Argon2id, salt, sesiones, revocación, roles/tiendas):** **PASS** (`pnpm test` — `adversarial-audit.test.ts` & `security-and-duplicates.test.ts`).
- **B. API y Red (`local`/`sandbox`/`production`, `HOST`, CORS, cabeceras, puertos):** **PASS** (local/config); **BLOCKED** (TLS/proxy inverso real hasta despliegue autorizado).
- **C. Integridad de Productos (duplicados, mismos nombres + SKUs distintos, concurrencia, no mutación):** **PASS** (`adversarial-audit.test.ts`).
- **D. Integridad de Pagos `pey`/CoDi (concurrencia, respuesta perdida, fuera de orden, sobrepago, post-expiración, conciliación):** **PASS** *(Simulado E2E)*; **BLOCKED** *(Sandbox oficial `pey` sin credenciales)*.
- **E. Documentación de Integración Oficial Sandbox:** **PASS** ([pey-api-integration.md](file:///home/lainux-mint/codi/docs/engineering/pey-api-integration.md)).
- **Suite Global (`pnpm -r typecheck && pnpm test`):** **0 errores de tipos**, **12/12 pruebas PASS** (`domain`: 7/7, `api`: 4/4, `mobile`: 1/1).

### Pending External Dependencies (MVP Still NOT Declared Closed)
1. Official `pey` sandbox credentials (`PEY_API_KEY`, `PEY_WEBHOOK_SECRET`) + HTTPS webhook tunnel for live sandbox verification.
2. Physical Android device connected via USB (`adb devices`) for on-device APK launch, SQLCipher runtime, and VisionCamera hardware scan verification.
3. Out-of-band SMTP/SMS delivery provider for recovery tokens + production TLS reverse proxy & OWNER authorization before any commit/push/deploy.

---

## Elephant-in-the-Room Structural Audit & Remediation (2026-12-15 — Subagent T-30 `gemini-4-neon-high`)
- **Full Report:** [elephant-in-the-room-audit.md](file:///home/lainux-mint/codi/docs/engineering/elephant-in-the-room-audit.md)
- [x] **Resolved #1 Elephant (Phantom Sync & Split-Brain):** Upgraded `StoreEngine`, `apiClient`, `server.ts`, and `ServerSyncReceiver` to replicate full domain records (`cash_sessions`, `products`, `customers`, `sales`, `sale_items`, `payment_legs`, `receivables`, `receivable_entries`) to server DB + added `GET /v1/stores/:storeId/restore` and `restoreFromServer()` disaster recovery.
- [x] **Resolved #2 (Unbootable Real App):** Replaced dead-end screen in `App.tsx` with bootable passphrase-derived SQLCipher onboarding & configurable API URL (zero hardcoded keys/PINs).
- [x] **Resolved #3 (RAM Cursor & Fiado Liquidation):** Added SQLite `sync_checkpoints` table, idempotent `paid_cents` recomputation, and Fiado `receivable_id` settlement on webhook recovery.
- [x] **Resolved #4 (Day-2 Lockout & UX Dead-Ends):** Wired Day-2 `openCashSession`, customer registration, partial Fiado abono, wired `createFiadoPaymentLink`, removed invented `$10` purchase cost, added cart item removal and 3s live polling on pending CoDi QR.
- [x] **Resolved #5 (Cross-Tenant Discrepancy Leak & Split Electronic Bug):** Restricted `/discrepancies` strictly to `INNER JOIN payment_intents WHERE pi.store_id = ?`, preserved `providerIntentId`, and rejected >1 electronic leg per checkout.
- [x] **Verified:** `pnpm -r typecheck` (0 errors), `pnpm test` (**13/13 PASS**, incl. `elephant-sync-and-recovery.test.ts`), Metro Android bundle (**1.2 MB PASS**).
- [ ] **Remaining Before Full MVP Closure:** Rebuild updated `app-debug.apk` + smoke test on physical Android USB device, execute live `pey` sandbox test with OWNER credentials, and obtain OWNER sign-off for commit/push.

---

## Post-Remediation Sync, Recovery, Cryptography & Scalability Audit (2026-12-15 — Subagent T-31 `gemini-4-neon-high`)
- **Full Report:** [post-remediation-sync-audit.md](file:///home/lainux-mint/codi/docs/engineering/post-remediation-sync-audit.md)
- **Sync Production Readiness Verdict:** **NOT PRODUCTION-READY YET** (all code-level sync, RBAC, concurrency, KDF, atomicity, N+1, and polling defects remediated & verified; server DB encryption/PostgreSQL migration, native Android Keystore salt persistence, physical USB device smoke test, and live `pey` sandbox remain BLOCKED).
- [x] **Restore RBAC & Full 15-Table Resumable Snapshot:** Restricted `GET /v1/stores/:storeId/restore` strictly to `OWNER` (`401`/`403` verified for unauth/`CASHIER`/cross-tenant); added keyset-paginated consistent-snapshot restore across all 15 tables + `lastPaymentEventSeq` with interrupted-resume zero-duplicate & exact-centavo P&L fidelity.
- [x] **Concurrent Sync & Lease Handoff:** Added `OWNER`-only `POST /v1/stores/:storeId/transfer-device`, fail-closed `422 OVER_ABONO_CONFLICT` (eliminated silent abono clamping), `PENDING_ELECTRONIC_PAYMENTS_EXIST` guard on cashbox close, `rowid ASC` ordering, and head-of-line stop on transient errors/conflicts.
- [x] **Replication Integrity (15/15 Events):** Eliminated all 7+ silently dropped event types (`SALE_CANCELLED`, `SALE_RETURNED`, `SHRINKAGE_MERMA`, `MANUAL_ADJUSTMENT`, `PURCHASE_CREATED`, `PURCHASE_RECEIVED`, `EXPENSE`, `CASH_WITHDRAWAL`, `SUPPLIER_REGISTERED`, `CASH_DIFFERENCE_ADJUSTMENT`, `FIADO_CASH_COLLECTION`); atomic rollback on malformed/unknown payloads; real `SYNCED` promotion across `outbox_events`, `sales`, `payment_legs`, `cash_movements`, and `stock_movements`; verified disk SQLite crash/restart recovery.
- [x] **Cryptographic KDF & Handle Safety:** Upgraded portable crypto to RFC 2898 `PBKDF2-HMAC-SHA256` (`100,000` rounds SQLCipher, `10,000` rounds local PIN) with CSPRNG 16-byte salt (verified byte-for-byte against `node:crypto.pbkdf2Sync`); eliminated duplicate `OpSqliteExecutor` handle leak in `App.tsx`.
- [x] **Performance & Real Multi-Store Benchmark:** Eliminated N+1 in `getSnapshot()` (`21` constant `O(1)` queries, `1.21 ms`), added `busy_timeout = 5000` + 7 indexes, replaced `setInterval(3000)` with single-flight exponential-backoff polling paused in background, and executed real disk benchmark (`10 stores × 100 sales = 1,000 sales`, `360 mut/s` server sync, `1.8 ms` 1-store restore).
- [x] **Verified:** `pnpm -r typecheck` (**0 errors**), `pnpm test` (**17/17 PASS** across `domain` 7/7, `api` 8/8, `mobile` 2/2), Metro Android bundle (**1.2 MB PASS**).
- [ ] **Remaining Production Blockers:** (1) Server DB encryption at rest / managed PostgreSQL + encrypted PITR backups, (2) Native Android Keystore bridge for persisting `vaultSaltHex`, (3) Recompiled APK smoke test on physical Android device (`adb devices = 0`), (4) Live `pey` sandbox test with OWNER credentials, (5) OWNER sign-off before any commit/push/deploy.
