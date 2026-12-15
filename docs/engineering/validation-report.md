# Final Validation Report — Smartphone Merchant OS (`M-MERCHANT-OS`)

**Date:** 2026-12-15  
**Branch:** `feat/merchant-os-mobile-mvp`  
**Overall MVP Verdict:** **PARTIALLY VERIFIED — NOT DECLARED FINALLY CLOSED** *(All build, native APK packaging, domain, API, offline, isolation & simulated integration checks **PASS**; 3 physical-device / live-sandbox runtime checks remain **BLOCKED** pending USB Android device & `pey` sandbox credentials).*

---

## Validation Matrix (Items 1–10)

| # | Check | Status | Exact Command(s) | Hard Evidence / Errors |
|---|---|---|---|---|
| **1** | `pnpm install` completion | **PASS** | `pnpm install` | `Already up to date` — `Done in 8ms using pnpm v12.29.0` (0 errors). |
| **2** | `react-native doctor`, `pnpm -r typecheck`, `pnpm test` | **PASS** | `pnpm -r typecheck && pnpm test` + `react-native doctor` | `typecheck`: **0 errors** across `@merchant-os/domain`, `@merchant-os/api`, `@merchant-os/mobile`. `pnpm test`: **10/10 PASS** (`domain`: 7/7, `api`: 2/2, `mobile`: 1/1). `rn doctor`: `✓ Node.js`, `✓ npm`, `✓ JDK`, `✓ ANDROID_HOME`, `✓ Gradlew` (expected warnings: no `yarn`, no `Android Studio`, no attached `adb` device). |
| **3** | Gradle, NDK & CMake setup (exact RN 0.79.2 versions) | **PASS** | Copied official `@react-native/gradle-plugin@0.79.2` Gradle 8.13 wrapper; `android sdk install cmake/3.22.1 ndk/27.1.12297006` | Gradle `8.13`, `cmake/3.22.1` (21.3 MB), `ndk/27.1.12297006` (633.2 MB / 1.9 GB extracted) installed cleanly (exit 0). Also linked `@react-native/gradle-plugin` & `@react-native/codegen` in `apps/mobile/package.json` for pnpm isolation. |
| **4A** | Debug APK build via Gradle | **PASS** | `cd apps/mobile/android && ./gradlew assembleDebug --no-daemon` | `BUILD SUCCESSFUL in 1m 11s` (139 tasks). Produced `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk` (**73 MB**, AGP `8.8.2`, `mx.merchantos.mobile`). Production Android Metro bundle (`--dev false`) also verified (**1.1 MB**, Metro v0.82.5). |
| **4B** | App launch verification on Android device | **BLOCKED** | `adb devices -l` | `List of devices attached` is empty (0 physical devices connected; per Pre-Flight instructions, no emulator dependency). |
| **5A** | SQLCipher & SQLite native Android build | **PASS** | `android analyze app-debug.apk` + `unzip -l app-debug.apk` | Caught & fixed real bug: switched from ignored `gradle.properties` flag to `"op-sqlite": { "sqlcipher": true }` in `apps/mobile/package.json`. Gradle logged `[OP-SQLITE] using SQLCipher 🔒`; APK contains `libop-sqlite.so` (1.85 MB `arm64-v8a`, 1.08 MB `armeabi-v7a`) + `libcrypto.so` (2.59 MB / 2.20 MB). |
| **5B** | SQLCipher runtime read/write on physical Android | **BLOCKED** | Requires attached Android device | Blocked by #4B (no physical Android device attached via USB). |
| **6A** | Vision Camera & Barcode Scanner native build | **PASS** | `android analyze app-debug.apk` + `unzip -l app-debug.apk` | Caught & fixed real bug: enabled `VisionCamera_enableCodeScanner=true` in `apps/mobile/android/gradle.properties`. Gradle logged `[VisionCamera] VisionCamera_enableCodeScanner is set to true!`; APK contains `libVisionCamera.so` + Google ML Kit `libbarhopper_v3.so` (4.95 MB `arm64-v8a`, 3.24 MB `armeabi-v7a`) + `android.permission.CAMERA`. |
| **6B** | Vision Camera hardware capture test | **BLOCKED** | Requires attached Android device with camera | Blocked by #4B (no physical Android device attached). |
| **7A** | **`pey` Simulated HTTP Integration** (clearly separated) | **PASS** *(Simulated)* | `pnpm --filter @merchant-os/api test && pnpm --filter @merchant-os/mobile test` | Local HTTP server E2E verified CoDi QR creation, Standard Webhooks HMAC-SHA256 on exact raw body, tampering 401, replay rejection, `payment_link.status_updated` (`PROCESSING → PARTIAL → PAID`), discrepancy logging, expiration, and closed-app cursor recovery. |
| **7B** | **`pey` Live Sandbox Integration** | **BLOCKED** | Env check: `PEY_API_KEY`, `PEY_WEBHOOK_SECRET`, `.env` | `PEY_API_KEY_SET=no`, `PEY_WEBHOOK_SECRET_SET=no`, no `.env` file present. Requires OWNER sandbox credentials and public webhook tunnel. |
| **8** | Complete business flows (`Sale→Payment→Stock→Cash` & `Fiado→Abono→Liquidation`) | **PASS** | `pnpm test` (`invariants-and-financials.test.ts`, `security-isolation.test.ts`, `mobile-controller.test.ts`) | Verified exact centavos math, stock deduction, historical cost snapshot, split Cash+Fiado, partial abono + duplicate idempotency + full liquidation (`Receivable: PAID`, `Sale: FULLY_PAID`), cash close difference & CSV export. |
| **9** | Multi-store isolation, role authorization, idempotency & offline recovery | **PASS** | `pnpm test` (`security-isolation.test.ts`, `offline-outbox-recovery.test.ts`, `api-e2e.test.ts`) | Verified Store B cannot sell Store A's products, cancel Store A's sales, or pay Store A's receivables; Cashier cannot discount >10%, withdraw cash, cancel, or adjust stock without Store A's Owner PIN (and Store B's PIN is rejected); file-backed crash/restart, retries, duplicate sync & `409 DEVICE_CONFLICT` all pass. |
| **10** | Documentation & State Update | **PASS** | Updated `validation-report.md` & `merchant-os-mvp-state.md` | All results recorded honestly with exact commands, evidence & blockers. |

---

## Real Defects Discovered & Fixed During Validation
1. **`op-sqlite` silently compiling Vanilla SQLite instead of SQLCipher:** Fixed by moving configuration to `"op-sqlite": { "sqlcipher": true }` in `apps/mobile/package.json` → confirmed `[OP-SQLITE] using SQLCipher 🔒` and `libcrypto.so` inside APK.
2. **`react-native-vision-camera` disabling ML Kit Code Scanner by default:** Fixed by setting `VisionCamera_enableCodeScanner=true` in `apps/mobile/android/gradle.properties` → confirmed `libbarhopper_v3.so` inside APK.
3. **pnpm strict isolation hiding `@react-native/gradle-plugin` & `@react-native/codegen`:** Added explicitly to `apps/mobile/package.json` + resolved canonical path in `settings.gradle`.
4. **Missing template drawable `rn_edit_text_material` in `styles.xml`:** Removed unused template attribute so `:app:processDebugResources` links cleanly.
