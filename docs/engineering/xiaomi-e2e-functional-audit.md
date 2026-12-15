# Merchant OS — Auditoría Funcional E2E en Xiaomi Físico (Ronda 1 + Remediación + Ronda 2)

**Fecha de ejecución:** 2026-12-15 (reloj dispositivo: 2026-12-14 21:30–22:14)  
**Dispositivo físico:** Xiaomi `24094RAD4I` · Android `16` · Serial ADB `YLSOGYCA4H5579WO`  
**Aplicación:** `mx.merchantos.mobile` · React Native `0.79.2` · `@op-engineering/op-sqlite` (SQLCipher) · `react-native-vision-camera`  
**Variante auditada:** `app-qa.apk` (instalación in-place `adb install -r` con bundle JS embebido `assets/index.android.bundle` y perfil aislado `merchant_os_acceptance.db`)  
**Rama:** `feat/merchant-os-mobile-mvp`

---

## 1. Resumen ejecutivo

### Veredicto Ronda 1 (Pre-remediación): `FAIL / NO APROBADO`
En la primera auditoría física sobre el Xiaomi se detectaron y documentaron sin correcciones silenciosas **7 hallazgos reales (`BUG-01`..`BUG-07`)**, destacando `BUG-01` (`OpSqliteExecutor.initSchema()` rompía `SCHEMA_SQL` en el `;` del comentario `schema.ts:55`, dejando bases parciales de `40,960 B`), `BUG-02` (`PBKDF2-100k` en JS puro congelaba Hermes ~49–55s) y `BUG-03` (`TextInput` invisibles blanco-sobre-blanco en Android 16/HyperOS).

### Veredicto Ronda 2 (Post-remediación autorizada): **`PASS — FUNCIONAL LOCAL-FIRST VERIFICADO EN XIAOMI FÍSICO`**
Tras recibir autorización expresa del propietario para aplicar el write-set completo (`BUG-01`..`BUG-07`) —más la corrección de un bug adicional de layout Android 16 detectado en vivo durante la Ronda 2 (`BUG-08`: barra de pestañas oculta detrás de `NavigationBar0` por edge-to-edge en Android 16, resuelto con `WindowInsetsCompat` en `MainActivity.kt`)— se recompiló `app-qa.apk` y se ejecutaron **todas las Fases 0 a 7 completas en el Xiaomi físico sin Wi-Fi, sin datos móviles, sin Metro (`:8081`), sin `adb reverse` y sin backend (`:8787`)**.

Se cumplieron **todos los criterios de aprobación Local-First en dispositivo físico**:
- Arranca en frío sin Metro (`assets/index.android.bundle` embebido).
- No necesita backend ni internet para operar ni autenticarse.
- Autenticación local OWNER / CASHIER, RBAC, desactivación, bloqueo tras 5 intentos fallidos y bitácora local funcionan 100% offline.
- Operaciones comerciales completas (Inventario con SKU y edición, POS efectivo/tarjeta externa/fiado, abono parcial, Caja con entrada/gasto/movimientos/cierre/reapertura, Historial y Cámara `VisionCamera` con escaneo real de código de barras EAN-13) funcionan 100% offline con exactitud contable al centavo.
- Todos los datos cifrados persisten íntegros tras `am force-stop` y reinicio en frío sin regenerar sal ni duplicar bootstrap.
- Las bases originales (`merchant_os.db` y `merchant_os_demo.db`) y el respaldo `.bak` permanecieron **bit-a-bit intactos**.

> **Nota honesta de alcance:** No se ejecutó reinicio físico completo del sistema operativo (`adb reboot`), aunque sí múltiples `am force-stop` + arranques en frío verificando persistencia en Android Keystore y SQLCipher. Además, se registró una mejora UX menor no bloqueante (`P2-UX-01`: selector de cliente en POS para ventas a Fiado cuando existen múltiples clientes).

---

## 2. Matriz funcional de módulos (Ronda 2 — Post-remediación)

> Distinción rigurosa entre **Prueba real en Xiaomi físico**, **Prueba automatizada (Node.js)** e **Inspección estática**.

| Módulo / Capacidad | Prueba real en Xiaomi físico | Prueba automatizada (Node 24) | Evidencia principal |
|---|---|---|---|
| Arranque en frío 100% offline sin Metro (`app-qa.apk`) | **PASS** | N/A | `r2_phase1_boot.png` (`wifi_on=0`, `mobile_data=0`, `:8081` y `:8787` cerrados) |
| Protección `EXISTING_DB_WITHOUT_SALT` sobre `merchant_os.db` | **PASS** | **PASS** | `r2_phase1_boot.png` + SHA-256 sin cambios |
| Aislamiento perfil `ENTORNO ACEPTACIÓN QA` (`merchant_os_acceptance.db`) | **PASS** | **PASS** | Prefs `vault_meta_acceptance.xml` y alias Keystore propios |
| Android Keystore + SQLCipher + PBKDF2-100k nativo Android | **PASS** | **PASS** (vectores RFC 2898) | Desbloqueo bajó de ~50s a <3s; BD creció de 40 KB a 397 KB; 0 errores HMAC |
| Rechazo frase incorrecta sin modificar BD (`hmac check failed for pgno=1`) | **PASS** | **PASS** | `phase2_wrong_passphrase.png` + 0 bytes modificados |
| Contraste de `TextInput` y `secureTextEntry` en Android 16 / HyperOS | **PASS** | N/A | `r2_phase1_boot.png`, `r2_phase2_fast_unlock_recovery.png` |
| Insets Edge-to-Edge Android 16 (`WindowInsetsCompat`) | **PASS** | N/A | `r2_p3_owner_pos.png` (las 6 pestañas visibles y clicables sobre `NavigationBar0`) |
| Autenticación local OWNER / CASHIER, RBAC, desactivación, lockout 5 intentos y bitácora | **PASS** | **PASS** | `r2_p3_login_screen.png`, `r2_p3_cashier_rbac.png`, `r2_p3_cashier_blocked.png`, `r2_p3_lockout.png`, `r2_p3_audit_log.png` |
| Inventario (alta con SKU + código barras + precio + costo, edición, ajuste PIN, descuento automático) | **PASS** | **PASS** | `r2_p4_stock_created.png`, `r2_p4_stock_edited.png`, `r2_p4_stock_edited_adjusted.png`, `r2_p5_restart_stock.png` |
| Punto de Venta (catálogo local, carrito, venta efectivo, descuento de stock) | **PASS** | **PASS** | `r2_p4_pos_cart_added.png`, `r2_p4_pos_cash_sale.png` (`Stock: 5.00 -> 4.00`) |
| Fiado (alta de cliente, venta a crédito, abono parcial `$10.00`, saldo `$20.00 PARTIALLY_PAID`) | **PASS** (con nota `P2-UX-01`) | **PASS** | `r2_p4_fiado_abono.png` |
| Caja (entrada manual `$200`, gasto `$20`, movimientos, métricas exactas, cierre `$220` y reapertura `$100`) | **PASS** | **PASS** | `r2_p4_cashbox_totals.png`, `r2_p4_cashbox_movs_list.png`, `r2_p4_cashbox_closed.png` |
| Historial (3 ventas con estados `FULLY_PAID` / `PARTIALLY_PAID` y `PENDING_SYNC`) | **PASS** | **PASS** | `r2_p4_history.png` |
| Cámara (`VisionCamera` + MLKit escaneo real de código EAN-13 `7798422620304` + guardia sin inventar precio) | **PASS** | N/A | `r2_p4_camera_perm.png`, `r2_p4_camera_live.png` |
| Pagos offline (`CASH`, `CARD_EXTERNAL`, rechazo honesto de CoDi offline sin confirmar pago) | **PASS** | **PASS** | `r2_p6_card_external_sale.png`, `r2_p6_codi_offline_refused.png` |
| Persistencia completa tras `am force-stop` y arranque en frío 100% offline | **PASS** | **PASS** | `r2_p5_restart_stock.png`, `r2_p5_restart_caja.png`, SHA-256 de sal idéntico |

---

## 3. Matriz de pruebas offline (Fases 0–7 ejecutadas en el Xiaomi físico)

| Fase / ID | Prueba | Acción efectuada realmente | Resultado observado en Xiaomi | Estado | Evidencia |
|---|---|---|---|---|---|
| F0 | Preflight, respaldo y build `app-qa.apk` | `pnpm -r typecheck`, `pnpm test` (**26/26 PASS**), `./gradlew assembleQa`, `adb install -r` | APK `75 MB` con `assets/index.android.bundle` (`1.21 MB`), `libop-sqlite.so`, `libVisionCamera.so`. Instalación in-place `Success`. | **PASS** | Salida build + `unzip -l` |
| F1 | Autonomía real sin Metro ni red | Metro detenido, `adb reverse --remove-all`, `svc wifi disable`, `svc data disable`, `am force-stop`, `am start -W` | Arranque en frío (`LaunchState: COLD`), `wifi_on=0`, `mobile_data=0`, `:8081` y `:8787` cerrados, 0 errores `Unable to load script`. | **PASS** | `r2_phase1_boot.png` |
| F2-A | Desbloqueo rápido con PBKDF2 nativo + recuperación `BUG-04` + `initSchema` atómico | Ingreso de frase de 21 chars en `Entrar en Perfil Aceptación QA` | En **<3s** (vs 50s en Ronda 1), derivó la misma clave RFC 2898, expandió `merchant_os_acceptance.db` de `40,960 B` -> `380,928 B` y mostró campos de configuración inicial. | **PASS** | `r2_phase2_fast_unlock_recovery.png` |
| F2-B | Alta inicial OWNER (`Abarrotes QA`, `Ana QA`, `dueno`, PIN `2580`) | Llenado de formulario y tap `Desbloquear Bóveda` | Acceso inmediato al POS como `Ana QA (@dueno) · OWNER` en modo 100% offline. | **PASS** | `r2_phase2_owner_unlocked.png` |
| F2-C | Rechazo frase incorrecta y 0 fugas en logcat | Frase errónea (19 chars) + inspección `adb logcat -d` | SQLCipher `hmac check failed for pgno=1`, mensaje seguro en UI, 0 bytes modificados, 0 secretos en logcat. | **PASS** | `phase2_wrong_passphrase.png` |
| F3-A | Login OWNER offline + creación `CASHIER` (`Carlos QA`, `@cajeroqa`, PIN `4321`) | `LocalLoginScreen` -> `Equipo` -> `Crear CASHIER Local` | `Empleado CASHIER creado localmente en SQLCipher.` (`Equipo (2)`). | **PASS** | `r2_p3_login_screen.png`, `r2_p3_cashier_created.png` |
| F3-B | Login `CASHIER` y aislamiento RBAC | `Cerrar sesión` -> login `@cajeroqa` | `Carlos QA (@cajeroqa) · CASHIER` solo ve 5 pestañas (`Vender`, `Caja`, `Fiado`, `Stock`, `Historial`); **`Equipo` oculta**. | **PASS** | `r2_p3_cashier_rbac.png` |
| F3-C | Desactivación de cajero y bloqueo de acceso | OWNER -> `Desactivar` `@cajeroqa` -> intento login `@cajeroqa` | UI mostró `Esta cuenta local está desactivada. Solicita activación al propietario (OWNER).` | **PASS** | `r2_p3_cashier_deactivated.png`, `r2_p3_cashier_blocked.png` |
| F3-D | Reactivación, 5 PINs incorrectos -> bloqueo temporal y auditoría local | OWNER -> `Reactivar` -> 5 intentos con PIN `9999` -> OWNER -> `Accesos (20)` | Intentos 1..4: `PIN incorrecto (intento N de 5).`; intento 5: `Demasiados intentos fallidos (5). Cuenta bloqueada temporalmente.` Bitácora registró `ACCOUNT_LOCKED_BRUTE_FORCE` y `LOGIN_FAILED_BAD_PIN`. | **PASS** | `r2_p3_lockout.png`, `r2_p3_audit_log.png` |
| F4-A | Inventario: crear con SKU + barcode + precio/costo, editar, ajustar stock con PIN | Alta `Refresco Cola QA` (`QA-REF-600`, `7501112223334`, `$25`, costo `$15`), +5 ajustes con PIN, edición a `QA-REF-600E` / `$30.00` | Mostró `Stock: 5.00 · SKU: QA-REF-600E · Cód: 7501112223334 · Precio: $30.00 MXN · Costo: $15.00 MXN`. | **PASS** | `r2_p4_stock_edited.png` |
| F4-B | Caja: entrada manual `$200`, gasto `$20`, movimientos | `Entrada` (`$200`, `Fondo cambio QA`) + `Gasto` (`$20`, `Hielo QA`) | `Gastos Operativos: $20.00`, `Efectivo Esperado en Caja: $180.00`, `Movimientos Recientes de Caja` actualizado. | **PASS** | `r2_p4_cashbox_movements.png` |
| F4-C | POS: venta en efectivo `$30.00` y descuento de stock | Catálogo -> `+ $30.00 MXN` -> `Cobro Rápido Efectivo (Offline)` | Venta registrada offline, stock bajó de `5.00` a `4.00`, efectivo en caja subió `+$30.00`. | **PASS** | `r2_p4_pos_cart_added.png`, `r2_p4_pos_cash_sale.png` |
| F4-D | Fiado: alta cliente, venta a crédito `$30.00` y abono parcial `$10.00` | Alta `Cliente QA` -> venta `Anotar Fiado Total` -> abono parcial `$10.00` | Saldo bajó de `$30.00` a `$20.00 MXN`, estado `PARTIALLY_PAID`, stock `4.00 -> 3.00`, caja `+$10.00`. | **PASS** | `r2_p4_fiado_abono.png` |
| F4-E | Caja: totales exactos, cierre `$220.00` y reapertura `$100.00` | Validación P&L (`Ventas $90`, `Cobros $70`, `Fiado $20`, `COGS $45`, `Gastos $20`, `Utilidad $25`, `Caja $220`) -> cierre -> reapertura `$100` | Todos los totales exactos al centavo; cierre mostró `Caja Cerrada — Abrir Nueva Sesión`; reapertura inició con `$100.00 MXN`. | **PASS** | `r2_p4_cashbox_totals.png`, `r2_p4_cashbox_closed.png` |
| F4-F | Historial de ventas | Pestaña `Historial` | 3 ventas visibles (`FULLY_PAID $30`, `PARTIALLY_PAID $30 / Cobrado $10 / Pendiente $20`, `FULLY_PAID $30`), todas `PENDING_SYNC`. | **PASS** | `r2_p4_history.png` |
| F4-G | Cámara (`VisionCamera`) | Tap `Escanear Código` en POS | Se mostró pantalla de permiso (`r2_p4_camera_perm.png`), `VisionCamera` + MLKit activó la cámara física y decodificó el código EAN-13 real `7798422620304`, mostrando la guardia `Producto no registrado... sin inventar costo ni precio`. | **PASS** | `r2_p4_camera_perm.png`, `r2_p4_camera_live.png` |
| F5 | Persistencia y reinicio en frío 100% offline | `am force-stop` -> `am start -W` -> desbloqueo bóveda (`4.18s` con tap+dump) -> login OWNER | Stock (`2.00`, `QA-REF-600E`, `$30.00`), Fiado (`$20.00 PARTIALLY_PAID`), Caja (`$100.00`), Historial (`3 ventas`), Equipo (`2 cuentas`, `22 accesos`) intactos. **0 bootstrap duplicado, SHA-256 de sal idéntico (`9c3ff792...9a093`)**. | **PASS** | `r2_p5_restart_stock.png`, `r2_p5_restart_caja.png` |
| F6 | Pagos offline (`CARD_EXTERNAL` + rechazo CoDi sin red) | Venta `Pago con Tarjeta Externa (Offline)` (`$30`) + intento `QR CoDi Dinámico (Requiere Red / pey)` | Tarjeta externa completó offline (`Stock 3.00 -> 2.00`, no sumó efectivo en cajón, sí a `Ventas Netas` y `Cobros Efectivos`). CoDi rechazó limpiamente (`No se pudo completar cobro: Network request failed`) **sin fabricar confirmación ni venta**. Outbox en `PENDING_SYNC (17 movs)`. | **PASS** | `r2_p6_card_external_sale.png`, `r2_p6_codi_offline_refused.png` |
| F7 | Restauración de conectividad e integridad final | `svc wifi enable`, `svc data disable`, `adb reverse tcp:8081 tcp:8081`, `sha256sum` final | `wifi_on=1`, `mobile_data=0`, `adb reverse tcp:8081` restaurado; `merchant_os.db`, `.bak` y `merchant_os_demo.db` 100% intactos; `merchant_os_acceptance.db` conservada. | **PASS** | Sección 11 |

---

## 4. Resultado de autenticación OWNER / CASHIER

**Estado en Xiaomi físico: `PASS` (100% offline, 0 llamadas HTTP).**
- Inicio de sesión OWNER (`@dueno`, PIN `2580`) autenticado contra `local_auth_credentials` (PBKDF2-HMAC-SHA256 100,000 rondas nativo Android).
- Alta de empleado `CASHIER` (`Carlos QA`, `@cajeroqa`, PIN `4321`) con permisos granulares (`✕ Gastos`, `✓ Mermas`, `✕ Ver Caja`, `✕ Compras`).
- Inicio de sesión `CASHIER` ocultó la pestaña administrativa `Equipo` (RBAC verificado en UI).
- Desactivación por OWNER bloqueó inmediatamente el acceso de `@cajeroqa` con mensaje claro.
- 5 intentos fallidos consecutivos de PIN (`9999`) activaron bloqueo temporal (`Demasiados intentos fallidos (5). Cuenta bloqueada temporalmente.`).
- Bitácora local `Accesos` registró 22 eventos auditables (`LOCAL_LOGIN_SUCCESS`, `LOCAL_LOGOUT`, `EMPLOYEE_ACTIVATED`, `LOGIN_FAILED_BAD_PIN`, `ACCOUNT_LOCKED_BRUTE_FORCE`, etc.).

---

## 5. Resultado de SQLCipher y Android Keystore

**Estado en Xiaomi físico: `PASS`.**
- Sal CSPRNG (`SecureRandom`, 16 bytes) cifrada con AES-256-GCM en Android Keystore bajo alias exclusivo `mx.merchantos.mobile.vault_salt_wrapping_key_acceptance_v1`.
- Derivación nativa Android `javax.crypto.SecretKeyFactory("PBKDF2WithHmacSHA256")` (100,000 rondas, 256 bits) en hilo de fondo + zeroización de `char[]` y `ByteArray` en `finally`:
  - **Latencia:** bajó de **~49–55 segundos** (JS puro en Ronda 1) a **<3 segundos** (nativo Conscrypt en Ronda 2).
  - **Compatibilidad vectorial:** abrió exactamente la misma `merchant_os_acceptance.db` creada originalmente con el KDF pure-JS (0 errores HMAC), confirmando equivalencia byte-a-byte RFC 2898.
- Frase incorrecta rechazada por SQLCipher (`sqlcipher_page_cipher: hmac check failed for pgno=1`) con 0 bytes modificados.
- `EXISTING_DB_WITHOUT_SALT` permaneció activo protegiendo `merchant_os.db`.
- Cero secretos (frases, PINs, sales o claves) en `logcat`.

---

## 6. Resultado de persistencia tras reinicio

**Estado en Xiaomi físico: `PASS`.**
- Tras `adb shell am force-stop mx.merchantos.mobile` y arranque en frío 100% offline:
  - SHA-256 de `mx.merchantos.mobile.vault_meta_acceptance.xml` antes y después: `9c3ff7921e283a72e6b9d5e2c8392eb251e33cd0db18e7c43ed06b85a1b9a093` (**idéntico — sin regeneración de sal**).
  - Productos (`Refresco Cola QA`, `SKU: QA-REF-600E`, `$30.00`, `Stock: 2.00`), Fiados (`$20.00 MXN PARTIALLY_PAID`), Caja (`$100.00 MXN` en sesión abierta), Historial (`3 ventas`) y Equipo (`2 cuentas`, `22 accesos`) persistieron íntegros sin bootstrap duplicado.

---

## 7. Resultado de la cámara

**Estado en Xiaomi físico: `PASS`.**
- Al presionar `Escanear Código` en POS:
  - Se visualizó la pantalla de permiso de cámara (`r2_p4_camera_perm.png`).
  - `VisionCamera` + MLKit inicializó la cámara física del Xiaomi y leyó en vivo el código de barras EAN-13 real `7798422620304` (`r2_p4_camera_live.png`).
  - La aplicación ejecutó correctamente la regla de integridad de negocio: `Producto no registrado — Código 7798422620304 no existe en inventario. Puedes capturarlo manualmente sin inventar costo ni precio.`

---

## 8. Resultado de pagos y sincronización

**Estado en Xiaomi físico: `PASS` (operación offline y no-simulación verificadas).**
- **Efectivo (`CASH`):** `$30.00 MXN` registrado offline, sumó a `Ventas Netas`, `Cobros Efectivos` y `Efectivo Esperado en Caja`.
- **Tarjeta externa (`CARD_EXTERNAL`):** `$30.00 MXN` registrado offline sin fingir procesamiento bancario; sumó a `Ventas Netas` y `Cobros Efectivos`, y **no** infló el efectivo físico en caja.
- **Fiado + abono parcial:** `$30.00` a crédito + `$10.00` abono efectivo -> saldo `$20.00` en `Cuentas por Cobrar` y `+$10.00` en caja.
- **CoDi / pey offline:** Al pulsar `QR CoDi Dinámico (Requiere Red / pey)` sin internet, falló limpiamente (`No se pudo completar cobro: Network request failed`), conservó el carrito y **no** creó ninguna venta ni confirmación ficticia.
- **Outbox local:** Registró `PENDING_SYNC (17 movs en outbox local)` listo para sincronización diferida opcional cuando exista red y el OWNER la habilite.

---

## 9. Errores encontrados, remediación aplicada y estado final

| ID | Gravedad | Descripción | Estado tras Ronda 2 | Archivos modificados |
|---|---|---|---|---|
| `BUG-01` | **P0 (Blocker)** | `OpSqliteExecutor.initSchema()` usaba `.split(';')`, rompiendo en el `;` del comentario `schema.ts:55` (BD parcial de 40 KB). | **FIXED & VERIFIED ON XIAOMI** | `packages/domain/src/schema.ts`, `apps/mobile/src/db/opSqliteExecutor.ts` |
| `BUG-02` | **P0 (Perf/ANR)** | `PBKDF2-100k` en JS puro congelaba Hermes ~49–55s por derivación. | **FIXED & VERIFIED ON XIAOMI** (<3s) | `VaultKeystoreModule.kt`, `packages/domain/src/crypto-provider.ts`, `androidVaultStorage.ts`, `vaultLifecycle.ts`, `App.tsx` |
| `BUG-03` | **P1 (UX)** | 0/57 `TextInput` tenían `placeholderTextColor`; bullets `secureTextEntry` invisibles en Android 16/HyperOS. | **FIXED & VERIFIED ON XIAOMI** | `App.tsx` + 9 pantallas en `apps/mobile/src/screens/*.tsx` |
| `BUG-04` | **P1 (Recovery)** | BD parcialmente inicializada (`hasSalt && databaseExists && storeCount === 0`) ocultaba campos de alta inicial tras reiniciar. | **FIXED & VERIFIED ON XIAOMI** | `vaultLifecycle.ts`, `App.tsx` |
| `BUG-05` | **P1 (Observability)** | Errores de esquema se disfrazaban como fallo de frase secreta sin etapa diagnóstica segura. | **FIXED & VERIFIED ON XIAOMI** | `vaultLifecycle.ts`, `App.tsx` |
| `BUG-06` | **P2 (UI Gap)** | `InventoryScreen.tsx` y `MobileSnapshot.products` no exponían `SKU`. | **FIXED & VERIFIED ON XIAOMI** | `merchantController.ts`, `InventoryScreen.tsx` |
| `BUG-07` | **P2 (UI Gap)** | `CashboxScreen.tsx` y `StoreEngine` no tenían acción de «Entrada manual de efectivo» (`CASH_ENTRY`) ni lista visible de movimientos. | **FIXED & VERIFIED ON XIAOMI** | `entities.ts`, `schema.ts`, `store-engine.ts`, `merchantController.ts`, `CashboxScreen.tsx`, `App.tsx` |
| `BUG-08` | **P0/P1 (Android 16)** | Detectado en vivo en Ronda 2: edge-to-edge en Android 16 colocaba la barra de pestañas debajo de `NavigationBar0`, bloqueando los toques. | **FIXED & VERIFIED ON XIAOMI** | `apps/mobile/android/app/src/main/java/mx/merchantos/mobile/MainActivity.kt` |
| `P2-UX-01` | **P2 (Mejora UX menor)** | Detectado en Ronda 2: en `PosScreen.tsx`, `Anotar Fiado Total` selecciona por defecto `customers[0]` (`Cliente Mostrador Fiado`) sin mostrar un selector rápido para elegir otro cliente recién creado (`Cliente QA`). | **ABIERTO (no bloqueante)** | Pendiente en `PosScreen.tsx` |

---

## 10. Capturas y logs técnicos (censurados)

Todas las capturas reales del Xiaomi (7 de Ronda 1 + 24 de Ronda 2 = 31 capturas) se conservan en `docs/engineering/qa-xiaomi-evidence/`:
- **Autonomía y Bóveda:** `r2_phase1_boot.png`, `r2_phase2_fast_unlock_recovery.png`, `r2_phase2_owner_unlocked.png`, `phase2_wrong_passphrase.png`
- **Auth Local & RBAC:** `r2_p3_login_screen.png`, `r2_p3_owner_pos.png`, `r2_p3_equipo_screen.png`, `r2_p3_cashier_created.png`, `r2_p3_cashier_rbac.png`, `r2_p3_cashier_deactivated.png`, `r2_p3_cashier_blocked.png`, `r2_p3_lockout.png`, `r2_p3_audit_log.png`
- **Operaciones Comerciales & Cámara:** `r2_p4_stock_created.png`, `r2_p4_stock_edited.png`, `r2_p4_stock_edited_adjusted.png`, `r2_p4_pos_cart_added.png`, `r2_p4_pos_cash_sale.png`, `r2_p4_cashbox_movements.png`, `r2_p4_cashbox_totals.png`, `r2_p4_cashbox_movs_list.png`, `r2_p4_cashbox_closed.png`, `r2_p4_fiado_abono.png`, `r2_p4_history.png`, `r2_p4_camera_perm.png`, `r2_p4_camera_live.png`
- **Pagos Offline y Reinicio en Frío:** `r2_p6_card_external_sale.png`, `r2_p6_codi_offline_refused.png`, `r2_p5_restart_stock.png`, `r2_p5_restart_caja.png`

**Pruebas automatizadas ejecutadas antes de compilar `app-qa.apk`:**
- `pnpm -r typecheck`: **0 errores** (`packages/domain`, `apps/api`, `apps/mobile`).
- `pnpm test`: **26/26 PASS** (7 `@merchant-os/domain` + 9 `@merchant-os/api` + 10 `@merchant-os/mobile`, incluyendo `apps/mobile/test/xiaomi-qa-remediation.test.ts`).
- `adb logcat -d` higiene de secretos: **0 coincidencias** para frases secretas, claves derivadas o `PRAGMA key`.

---

## 11. Integridad de las bases originales y entorno restaurado

| Archivo | Ubicación | Tamaño Final | SHA-256 Preflight (Fase 0) | SHA-256 Final (Fase 7 Ronda 2) | Estado |
|---|---|---|---|---|---|
| `merchant_os.db` | Dispositivo (`databases/`) | `40,960 B` (`2026-12-14 20:29`) | `597b4c07c7c71492cf96afc845b551de66442302b93de73ad5ce45f93b6b86bd` | `597b4c07c7c71492cf96afc845b551de66442302b93de73ad5ce45f93b6b86bd` | **INTACTA (0 escrituras)** |
| `merchant_os.db.20261215-113644.bak` | Host (`backups/android-debug/`) | `40,960 B` | `597b4c07c7c71492cf96afc845b551de66442302b93de73ad5ce45f93b6b86bd` | `597b4c07c7c71492cf96afc845b551de66442302b93de73ad5ce45f93b6b86bd` | **COINCIDE 100%** |
| `merchant_os_demo.db` | Dispositivo (`databases/`) | `40,960 B` (`2026-12-14 20:58`) | `6e9921f692852f1a3fa79682348a456cd4347d5fc36fb1903a44875b11fa010f` | `6e9921f692852f1a3fa79682348a456cd4347d5fc36fb1903a44875b11fa010f` | **INTACTA (0 escrituras)** |
| `mx.merchantos.mobile.vault_meta_demo.xml` | Dispositivo (`shared_prefs/`) | `350 B` (`2026-12-14 20:57`) | `855e8816bbd665100b3b48ed9f15dc97ba0401c5243220a7b8104a6e6f1b0c86` | `855e8816bbd665100b3b48ed9f15dc97ba0401c5243220a7b8104a6e6f1b0c86` | **INTACTA** |
| `merchant_os_acceptance.db` | Dispositivo (`databases/`) | `397,312 B` (`2026-12-14 22:13`) | No existía | `1671f777e1f6fe764af3cb25baba1e9bfdb3dec918154936f03fff8165f223e9` | **CONSERVADA para inspección** |
| `mx.merchantos.mobile.vault_meta_acceptance.xml` | Dispositivo (`shared_prefs/`) | `350 B` (`2026-12-14 21:32`) | No existía | `9c3ff7921e283a72e6b9d5e2c8392eb251e33cd0db18e7c43ed06b85a1b9a093` | **CONSERVADA (inalterada tras reinicios)** |

- **Operaciones destructivas:** Ninguna (`pm clear` NO ejecutado, app NO desinstalada, ninguna BD eliminada).
- **Conectividad restaurada:** `wifi_on=1`, `mobile_data=0`, `adb reverse tcp:8081 tcp:8081`.

---

## 12. Mejoras menores pendientes (post-aprobación)

1. **`P2-UX-01` (Selector de cliente Fiado en POS):** Agregar selector horizontal de clientes en `apps/mobile/src/screens/PosScreen.tsx` cuando se marca Fiado para elegir entre `Cliente Mostrador Fiado` u otros clientes registrados.
2. **`P2-QA-01` (Prueba tras `adb reboot`):** Ejecutar opcionalmente un reinicio completo del hardware Xiaomi para revalidar la recuperación de Android Keystore tras reboot del SO (ya validada tras múltiples `am force-stop` + cold launch).
3. **`P2-RELEASE-01` (Firma Release productiva y sandbox `pey`):** Cuando el propietario decida pasar a pruebas con pagos electrónicos reales en sandbox `pey`, configurar firma release y credenciales de sandbox fuera del repositorio.
