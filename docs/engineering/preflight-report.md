# Linux Pre-Flight & Compatibility Report (`M-MERCHANT-OS-01`)

**Date:** 2026-12-15  
**Branch:** `feat/merchant-os-mobile-mvp` (created cleanly preserving all `docs/strategy/` files)

## 1. Verified Linux Host Environment
| Component | Status | Verified Path / Version |
|---|---|---|
| **`android-cli` Skill** | **Verified** | `~/.gemini/skills/android-cli/SKILL.md` & `~/.gemini/antigravity-cli/skills/android-cli/SKILL.md` |
| **`android` CLI Binary** | **Verified** | `/home/lainux-mint/Android/Sdk/cmdline-tools/latest/bin/android` (`v1.1.17205650`) |
| **Java / JDK 17** | **Verified** | `/usr/lib/jvm/java-17-openjdk-amd64` (`OpenJDK 17.0.21.1`) |
| **Node.js 24 & pnpm 12** | **Verified** | `/home/lainux-mint/.nvm/versions/node/v24.24.0/bin/node` (`v24.24.0`), `pnpm` (`12.29.0`) |
| **Android SDK** | **Verified** | `/home/lainux-mint/Android/Sdk` |
| **Android Platforms** | **Verified** | `android-35`, `android-37.0` |
| **Build Tools** | **Verified** | `36.0.0` |
| **SDK Licenses** | **Verified** | `android-sdk-license` accepted |
| **ADB** | **Verified** | `/usr/bin/adb` (`34.0.4-debian`) |

## 2. Environment Notes & Missing Optional Dependencies
1. **Non-interactive shell env vars:** `JAVA_HOME`, `ANDROID_HOME`, and Node 24 nvm PATH are not exported in non-interactive shells; build scripts explicitly set:
   ```bash
   export PATH="/home/lainux-mint/.nvm/versions/node/v24.24.0/bin:/home/lainux-mint/Android/Sdk/cmdline-tools/latest/bin:/home/lainux-mint/Android/Sdk/platform-tools:$PATH"
   export JAVA_HOME="/usr/lib/jvm/java-17-openjdk-amd64"
   export ANDROID_HOME="$HOME/Android/Sdk"
   ```
2. **Android NDK / CMake:** Not pre-installed in `$HOME/Android/Sdk` (`ndk/` and `cmake/` absent).
   - **Impact:** Native C++ React Native builds (New Architecture / JSI / `op-sqlite` with SQLCipher / `react-native-vision-camera`) require Android NDK when compiling native Android APKs via Gradle. Gradle auto-downloads the exact NDK version required by React Native (`ndkVersion`) when `ANDROID_HOME` is writable during an online Gradle build, OR we install only the single required NDK package via `android sdk install` when compiling native Android.
3. **Physical Device:** No physical Android device attached via USB at pre-flight; per instructions, we do NOT depend on an emulator and verify domain/API/offline/SQLite/UI via deterministic automated tests + Android Gradle build verification.

## 3. Compatibility Matrix (React Native + Gradle + JDK 17 + Camera + SQLCipher)
- **React Native `0.79.x` (TypeScript):** Compatible with **JDK 17**, **Gradle 8.13**, **AGP 8.8**, **Android compileSdk 35 / targetSdk 35**, and **Build Tools 36.0.0 / 35.0.0**.
- **Camera / Barcode (`react-native-vision-camera` v4):** Compatible with RN 0.79 + Android API 35 (Camera2 / ML Kit code scanner).
- **Encrypted Local SQLite (`@op-engineering/op-sqlite` with SQLCipher flag):** Compatible with RN 0.79 JSI/New Architecture; for deterministic Node.js offline/crash/recovery unit tests we run the exact same SQL schema & transaction engine against Node's built-in `node:sqlite` (`DatabaseSync`, native in Node 24!) behind a clean `SqliteExecutor` interface so 100% of our SQLite ACID transactions, constraints, and outbox tests run natively on Linux in milliseconds!

## 4. `react-native doctor` Diagnostic Results (Verified)
- **Passed:** `Node.js` (v24.24.0), `JDK` (OpenJDK 17.0.21.1), `ANDROID_HOME` (`/home/lainux-mint/Android/Sdk`), `npm`/`pnpm` (12.29.0).
- **Documented Missing Items (Deferred Until Native APK Build on Host):**
  1. `apps/mobile/android/gradlew` (Gradle 8.13 wrapper script + `gradle/wrapper/gradle-wrapper.jar`): add via `gradle wrapper --gradle-version 8.13` or RN template init when compiling APK.
  2. `Android NDK 27.1.12297006` & `CMake`: required only when compiling native C++ JSI modules (`op-sqlite` SQLCipher & `react-native-vision-camera`) into an Android APK (`android sdk install ndk;27.1.12297006 cmake;3.22.1`).
  3. `Android Studio` / `Adb`: not required until physical Android device hardware testing (per Pre-Flight instructions, no emulator dependency).
