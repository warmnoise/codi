# Auditoría de Contraseñas, Autenticación y Autorización (`authentication-security-audit.md`)

**Fecha:** 2026-12-15 | **Rama:** `feat/merchant-os-mobile-mvp`

---

## 1. Controles Verificados

| Requisito de Seguridad | Implementación Verificada | Estado | Evidencia Reproducible |
|---|---|---|---|
| **Política de contraseñas (longitud y complejidad)** | Mínimo 12 y máximo 128 caracteres, mayúscula, minúscula, dígito y símbolo; rechaza contraseñas comunes y PINs de 4 dígitos como contraseña de cuenta ([auth-security.ts](file:///home/lainux-mint/codi/packages/domain/src/auth-security.ts)). | **PASS** | `security-and-duplicates.test.ts` verifica HTTP `400` al intentar registrar contraseña `'1234'`. |
| **Hashing exclusivo con Argon2id y salt individual** | Nativo de Node 24 (`crypto.argon2Sync('argon2id', { memory: 65536, passes: 3, parallelism: 1, tagLength: 32 })`) con salt aleatorio individual de 16 bytes y comparación `timingSafeEqual`. Formato: `$argon2id$v=19$m=65536,t=3,p=1$<salt>$<tag>`. | **PASS** | Verificado con `assert.match(argonHash, /^\$argon2id\$v=19\$m=65536,t=3,p=1\$/)` en `security-and-duplicates.test.ts`. |
| **Cero contraseñas predeterminadas, puertas traseras ni credenciales compartidas** | Defecto detectado y corregido: se eliminaron `ownerPin: '1234'` y `'merchant-os-dev-keystore-key-placeholder'` de [App.tsx](file:///home/lainux-mint/codi/apps/mobile/src/App.tsx). La app exige llave SQLCipher desde Keystore/Keychain y configuración inicial explícita. | **PASS** | Escaneo `grep` en `packages/domain/src`, `apps/api/src` y `apps/mobile/src` = **0 coincidencias**. |
| **Límites de intentos y protección contra fuerza bruta** | `AuthService.login` cuenta intentos fallidos consecutivos en `auth_users`; al 5.º intento bloquea la cuenta 15 minutos (`429 ACCOUNT_LOCKED`) + rate limiter por IP (120 req/min). | **PASS** | `security-and-duplicates.test.ts` verifica 4 respuestas `401` seguidas de `429` en el 5.º fallo. |
| **Recuperación segura de cuenta** | `requestAccountRecovery` genera token criptográfico de 32 bytes de un solo uso (persiste solo SHA-256 en `auth_recovery_tokens`, vigencia 15 min); `confirmAccountRecovery` exige política Argon2id, desbloquea cuenta y **revoca todas las sesiones previas**. | **PASS** | Probado E2E en `security-and-duplicates.test.ts`. |
| **Autorización por roles y aislamiento entre comercios** | Tokens Bearer firmados con HMAC-SHA256 vinculados a `(sessionId, userId, storeId, role)`. `CASHIER` recibe `403` en rutas `OWNER` (`/discrepancies`); `OWNER B` recibe `403` al intentar consultar tienda A. En el POS local, descuentos >10%, retiros, cancelaciones y ajustes manuales exigen PIN de supervisor adicional a la sesión autenticada. | **PASS** | Verificado en `security-and-duplicates.test.ts` y `security-isolation.test.ts`. |
| **No usar PIN de 4 dígitos como único mecanismo** | La autenticación de cuenta usa exclusivamente email + contraseña **Argon2id** + token de sesión; el PIN local opera únicamente como segunda autorización de supervisor en mostrador sobre un dispositivo ya autenticado. | **PASS** | Arquitectura verificada en `auth-security.ts` y `App.tsx`. |
| **Entrega out-of-band de token de recuperación (SMTP/SMS)** | El endpoint de pruebas devuelve el token para validación E2E; antes de producción debe suprimirse de la respuesta HTTP y enviarse por proveedor de correo/SMS verificado. | **BLOCKED** *(Pre-producción)* | Requiere proveedor SMTP/SMS autorizado por el propietario antes de Go-Live. |
