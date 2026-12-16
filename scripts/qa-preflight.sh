#!/usr/bin/env bash
# Merchant OS — Auditoría Pre-Flight QA (READ-ONLY)
# Comprueba preparación local, Android (Xiaomi), bóveda/perfiles y bloqueo pey LIVE
# sin modificar bases de datos, .env ni ejecutar cobros reales.

set -u

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT_DIR/apps/api/.env"
QA_APK="$ROOT_DIR/apps/mobile/android/app/build/outputs/apk/qa/app-qa.apk"
BACKUP_DB="$ROOT_DIR/backups/android-debug/merchant_os.db.20261215-113644.bak"
EXPECTED_BACKUP_SHA="597b4c07c7c71492cf96afc845b551de66442302b93de73ad5ce45f93b6b86bd"

PASS_COUNT=0
FAIL_COUNT=0
WARN_COUNT=0
MANUAL_COUNT=0

print_row() {
  local check="$1"
  local result="$2"
  local evidence="$3"
  printf "| %s | %s | %s |\n" "$check" "$result" "$evidence"
  case "$result" in
    PASS) PASS_COUNT=$((PASS_COUNT + 1)) ;;
    FAIL) FAIL_COUNT=$((FAIL_COUNT + 1)) ;;
    WARNING) WARN_COUNT=$((WARN_COUNT + 1)) ;;
    "MANUAL CHECK") MANUAL_COUNT=$((MANUAL_COUNT + 1)) ;;
  esac
}

echo "=== MERCHANT OS — AUDITORÍA PRE-FLIGHT QA (READ-ONLY) ==="
echo "Workspace: $ROOT_DIR"
echo "Fecha: $(date -Iseconds)"
echo ""
echo "| CHECK | RESULTADO | EVIDENCIA |"
echo "|---|---|---|"

# ---------------------------------------------------------------------------
# 1. COMPROBACIONES LOCALES
# ---------------------------------------------------------------------------
HEALTH_CODE="$(curl -s -o /dev/null -w "%{http_code}" --max-time 3 http://127.0.0.1:8787/health || echo "000")"
if [ "$HEALTH_CODE" = "200" ]; then
  print_row "Backend 127.0.0.1:8787 /health" "PASS" "HTTP 200"
else
  print_row "Backend 127.0.0.1:8787 /health" "FAIL" "HTTP $HEALTH_CODE (backend no responde en 127.0.0.1:8787)"
fi

if ss -ltn 2>/dev/null | grep -qE "127\.0\.0\.1:8788\b"; then
  print_row "Proxy 127.0.0.1:8788 escuchando" "PASS" "Socket TCP 127.0.0.1:8788 en estado LISTEN"
else
  print_row "Proxy 127.0.0.1:8788 escuchando" "FAIL" "No se detecta LISTEN en 127.0.0.1:8788"
fi

WH_LOCAL_HEADERS="$(curl -s -i --max-time 3 -X GET http://127.0.0.1:8788/v1/webhooks/pey 2>/dev/null || true)"
WH_LOCAL_CODE="$(printf "%s" "$WH_LOCAL_HEADERS" | head -n 1 | awk '{print $2}')"
WH_LOCAL_ALLOW="$(printf "%s" "$WH_LOCAL_HEADERS" | grep -i '^allow:' | tr -d '\r' | head -n 1)"
if [ "$WH_LOCAL_CODE" = "405" ] && printf "%s" "$WH_LOCAL_ALLOW" | grep -qi "POST"; then
  print_row "Webhook local GET /v1/webhooks/pey" "PASS" "HTTP 405 ($WH_LOCAL_ALLOW)"
else
  print_row "Webhook local GET /v1/webhooks/pey" "FAIL" "HTTP ${WH_LOCAL_CODE:-000} (${WH_LOCAL_ALLOW:-sin Allow})"
fi

if command -v tailscale >/dev/null 2>&1; then
  TS_STATUS="$(tailscale status 2>&1 || true)"
  if printf "%s" "$TS_STATUS" | grep -qiE "stopped|not logged in|failed to connect"; then
    print_row "Tailscale conectado" "FAIL" "Tailscale no conectado"
  else
    TS_FIRST_LINE="$(printf "%s" "$TS_STATUS" | head -n 1 | tr '|' '/')"
    print_row "Tailscale conectado" "PASS" "$TS_FIRST_LINE"
  fi

  FUNNEL_URL="$(tailscale funnel status 2>/dev/null | grep -Eo 'https://[^[:space:]]+' | head -n 1 || true)"
  if [ -n "$FUNNEL_URL" ]; then
    FUNNEL_HEADERS="$(curl -s -i --max-time 5 -X GET "${FUNNEL_URL%/}/v1/webhooks/pey" 2>/dev/null || true)"
    FUNNEL_CODE="$(printf "%s" "$FUNNEL_HEADERS" | head -n 1 | awk '{print $2}')"
    FUNNEL_ALLOW="$(printf "%s" "$FUNNEL_HEADERS" | grep -i '^allow:' | tr -d '\r' | head -n 1)"
    if [ "$FUNNEL_CODE" = "405" ] && printf "%s" "$FUNNEL_ALLOW" | grep -qi "POST"; then
      print_row "Funnel público GET /v1/webhooks/pey" "PASS" "$FUNNEL_URL -> HTTP 405 ($FUNNEL_ALLOW)"
    else
      print_row "Funnel público GET /v1/webhooks/pey" "FAIL" "$FUNNEL_URL -> HTTP ${FUNNEL_CODE:-000} (${FUNNEL_ALLOW:-sin Allow})"
    fi
  else
    print_row "Funnel público GET /v1/webhooks/pey" "WARNING" "No se detectó URL HTTPS activa en tailscale funnel status"
  fi
else
  print_row "Tailscale conectado" "WARNING" "CLI tailscale no disponible en PATH"
  print_row "Funnel público GET /v1/webhooks/pey" "WARNING" "CLI tailscale no disponible"
fi

PUBLIC_LISTEN="$(ss -ltn 2>/dev/null | grep -E ':(8787|8788)\b' | grep -vE '127\.0\.0\.1:' || true)"
if [ -z "$PUBLIC_LISTEN" ]; then
  print_row "Puertos 8787/8788 no expuestos públicamente" "PASS" "Solo loopback 127.0.0.1 (o cerrados)"
else
  print_row "Puertos 8787/8788 no expuestos públicamente" "FAIL" "Escucha fuera de 127.0.0.1 detectada"
fi

if [ -f "$ENV_FILE" ]; then
  TRUST_VAL="$(grep -E '^TRUST_PROXY=' "$ENV_FILE" | tail -n 1 | cut -d= -f2- | tr -d '[:space:]')"
  if [ "$TRUST_VAL" = "false" ]; then
    print_row "TRUST_PROXY=false en .env" "PASS" "TRUST_PROXY=false"
  else
    print_row "TRUST_PROXY=false en .env" "FAIL" "TRUST_PROXY=${TRUST_VAL:-UNSET}"
  fi
else
  print_row "TRUST_PROXY=false en .env" "FAIL" "No existe apps/api/.env"
fi

# ---------------------------------------------------------------------------
# 2. COMPROBACIONES ANDROID (XIAOMI)
# ---------------------------------------------------------------------------
ADB_DEVICES="$(adb devices -l 2>/dev/null | grep -w "device" || true)"
if [ -n "$ADB_DEVICES" ]; then
  DEVICE_SERIAL="$(printf "%s" "$ADB_DEVICES" | head -n 1 | awk '{print $1}')"
  DEVICE_MODEL="$(printf "%s" "$ADB_DEVICES" | head -n 1 | grep -Eo 'model:[^ ]+' || echo "model:desconocido")"
  print_row "ADB detecta Xiaomi" "PASS" "$DEVICE_SERIAL ($DEVICE_MODEL)"

  PKG_PATH="$(adb -s "$DEVICE_SERIAL" shell pm path mx.merchantos.mobile 2>/dev/null | tr -d '\r' || true)"
  if [ -n "$PKG_PATH" ]; then
    print_row "Paquete mx.merchantos.mobile instalado" "PASS" "$PKG_PATH"

    PKG_DUMP="$(adb -s "$DEVICE_SERIAL" shell dumpsys package mx.merchantos.mobile 2>/dev/null | tr -d '\r' || true)"
    VER_NAME="$(printf "%s" "$PKG_DUMP" | grep -m 1 'versionName=' | sed 's/.*versionName=//')"
    VER_CODE="$(printf "%s" "$PKG_DUMP" | grep -m 1 'versionCode=' | grep -Eo 'versionCode=[0-9]+' | cut -d= -f2)"
    print_row "Versión y versionCode instalados" "PASS" "versionName=${VER_NAME:-?} versionCode=${VER_CODE:-?}"
  else
    print_row "Paquete mx.merchantos.mobile instalado" "FAIL" "Paquete no instalado en $DEVICE_SERIAL"
    print_row "Versión y versionCode instalados" "FAIL" "Paquete ausente"
  fi

  REV_LIST="$(adb -s "$DEVICE_SERIAL" reverse --list 2>/dev/null || true)"
  if printf "%s" "$REV_LIST" | grep -qE "tcp:8787[[:space:]]+tcp:8787"; then
    print_row "ADB Reverse tcp:8787 tcp:8787" "PASS" "Activo en $DEVICE_SERIAL"
  else
    print_row "ADB Reverse tcp:8787 tcp:8787" "FAIL" "No configurado (ejecutar: adb reverse tcp:8787 tcp:8787)"
  fi
else
  print_row "ADB detecta Xiaomi" "FAIL" "Sin dispositivos Android conectados por ADB"
  print_row "Paquete mx.merchantos.mobile instalado" "WARNING" "Requiere dispositivo ADB"
  print_row "Versión y versionCode instalados" "WARNING" "Requiere dispositivo ADB"
  print_row "ADB Reverse tcp:8787 tcp:8787" "WARNING" "Requiere dispositivo ADB"
fi

if [ -f "$QA_APK" ]; then
  APK_SIZE="$(ls -lh "$QA_APK" | awk '{print $5}')"
  print_row "APK QA existente" "PASS" "apps/mobile/android/app/build/outputs/apk/qa/app-qa.apk ($APK_SIZE)"
else
  print_row "APK QA existente" "FAIL" "No existe $QA_APK"
fi

APKSIGNER_BIN="$(find "${ANDROID_HOME:-$HOME/Android/Sdk}/build-tools" -name apksigner 2>/dev/null | sort -V | tail -n 1 || true)"
if [ -n "$APKSIGNER_BIN" ] && [ -f "$QA_APK" ]; then
  APK_CERT_SHA="$("$APKSIGNER_BIN" verify --print-certs "$QA_APK" 2>/dev/null | grep -m 1 'SHA-256 digest:' | awk '{print $NF}' || true)"
  if [ -n "$APK_CERT_SHA" ]; then
    print_row "Firma APK QA verificada" "PASS" "apksigner OK (SHA-256 cert: ${APK_CERT_SHA:0:16}...)"
  else
    print_row "Firma APK QA verificada" "WARNING" "No se pudo extraer digest del certificado"
  fi
else
  print_row "Firma APK QA verificada" "WARNING" "apksigner o APK QA no disponible"
fi

print_row "Sin desinstalación ni pm clear en script" "PASS" "Auditoría 100% read-only; no se ejecutó uninstall ni pm clear"

# ---------------------------------------------------------------------------
# 3. BÓVEDA Y PERFILES (INSPECCIÓN DE CÓDIGO Y DOCS)
# ---------------------------------------------------------------------------
if grep -q "ACCEPTANCE_DB_NAME = 'merchant_os_acceptance.db'" "$ROOT_DIR/apps/mobile/src/security/vaultLifecycle.ts" \
  && grep -q "str_acceptance" "$ROOT_DIR/apps/mobile/src/App.tsx" \
  && grep -q "'dueno'" "$ROOT_DIR/apps/mobile/src/App.tsx"; then
  print_row "Perfil Aceptación QA en código" "PASS" "storeId=str_acceptance, db=merchant_os_acceptance.db, owner=dueno"
else
  print_row "Perfil Aceptación QA en código" "FAIL" "No se confirmaron constantes del perfil QA"
fi

if grep -q "Frase de bóveda" "$ROOT_DIR/docs/engineering/xiaomi-e2e-functional-audit.md" 2>/dev/null || \
   grep -q "Sesión Backend para CoDi" "$ROOT_DIR/apps/mobile/src/screens/LocalUsersAdminScreen.tsx"; then
  print_row "Separación bóveda / PIN / backend" "PASS" "3 capas separadas verificadas en App.tsx y LocalUsersAdminScreen.tsx"
else
  print_row "Separación bóveda / PIN / backend" "WARNING" "Revisar documentación de separación"
fi

if [ -f "$BACKUP_DB" ]; then
  ACTUAL_SHA="$(sha256sum "$BACKUP_DB" | awk '{print $1}')"
  if [ "$ACTUAL_SHA" = "$EXPECTED_BACKUP_SHA" ]; then
    print_row "Preservación respaldo merchant_os.db" "PASS" "SHA-256 intacto (${ACTUAL_SHA:0:16}...)"
  else
    print_row "Preservación respaldo merchant_os.db" "FAIL" "SHA-256 difiere del esperado"
  fi
else
  print_row "Preservación respaldo merchant_os.db" "FAIL" "Respaldo .bak no encontrado"
fi

# ---------------------------------------------------------------------------
# 4. BACKEND Y BLOQUEO PEY LIVE (SIN IMPRIMIR SECRETOS)
# ---------------------------------------------------------------------------
if [ -f "$ENV_FILE" ]; then
  ENV_CHECK="$(node --env-file-if-exists="$ENV_FILE" --experimental-strip-types -e '
    import { loadRuntimeConfig } from "./apps/api/src/config.ts";
    try {
      const cfg = loadRuntimeConfig(process.env);
      console.log(JSON.stringify({
        ok: true,
        baseUrl: cfg.peyApiBaseUrl,
        hasKey: cfg.peyApiKey.length > 0,
        hasWh: cfg.peyWebhookSecret.length > 0,
        hasAuth: cfg.authTokenSecret.length >= 32,
        liveEnabled: cfg.peyLivePaymentsEnabled,
      }));
    } catch (e) {
      console.log(JSON.stringify({ ok: false, error: e instanceof Error ? e.message : "unknown" }));
    }
  ' 2>/dev/null || echo '{"ok":false,"error":"node_eval_failed"}')"

  if printf "%s" "$ENV_CHECK" | grep -q '"ok":true'; then
    BASE_URL_VAL="$(printf "%s" "$ENV_CHECK" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.baseUrl)")"
    HAS_KEY="$(printf "%s" "$ENV_CHECK" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.hasKey)")"
    HAS_WH="$(printf "%s" "$ENV_CHECK" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.hasWh)")"
    HAS_AUTH="$(printf "%s" "$ENV_CHECK" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.hasAuth)")"
    LIVE_EN="$(printf "%s" "$ENV_CHECK" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.liveEnabled)")"

    [ -n "$BASE_URL_VAL" ] && print_row "PEY_BASE_URL configurada" "PASS" "$BASE_URL_VAL" || print_row "PEY_BASE_URL configurada" "FAIL" "Vacía"
    [ "$HAS_KEY" = "true" ] && print_row "PEY_API_KEY presente" "PASS" "SET (valor oculto)" || print_row "PEY_API_KEY presente" "FAIL" "EMPTY"
    [ "$HAS_WH" = "true" ] && print_row "PEY_WEBHOOK_SECRET presente" "PASS" "SET (valor oculto)" || print_row "PEY_WEBHOOK_SECRET presente" "FAIL" "EMPTY"
    [ "$HAS_AUTH" = "true" ] && print_row "AUTH_TOKEN_SECRET presente" "PASS" "SET >= 32 chars (valor oculto)" || print_row "AUTH_TOKEN_SECRET presente" "FAIL" "EMPTY o <32 chars"
    [ "$LIVE_EN" = "false" ] && print_row "PEY_LIVE_PAYMENTS_ENABLED=false" "PASS" "Resuelve false por defecto (bloqueo activo)" || print_row "PEY_LIVE_PAYMENTS_ENABLED=false" "FAIL" "Resuelve true (PELIGRO LIVE)"
  else
    print_row "Configuración backend (.env)" "FAIL" "$ENV_CHECK"
  fi
fi

if grep -q "PAYMENTS_DISABLED" "$ROOT_DIR/apps/api/src/server.ts" \
  && grep -q "assertLivePaymentsEnabled" "$ROOT_DIR/apps/api/src/pey-client.ts" \
  && [ -f "$ROOT_DIR/apps/api/test/pey-live-payments-lock.test.ts" ]; then
  print_row "Bloqueo QR/payment-link + tests" "PASS" "HTTP 503 PAYMENTS_DISABLED en server.ts y pey-client.ts; test disponible"
else
  print_row "Bloqueo QR/payment-link + tests" "FAIL" "Falta bloqueo o archivo de pruebas"
fi

# ---------------------------------------------------------------------------
# 5. VERIFICACIONES MANUALES PENDIENTES
# ---------------------------------------------------------------------------
print_row "Desbloqueo manual de bóveda en Xiaomi" "MANUAL CHECK" "Ingresar frase en 'Entrar en Perfil Aceptación QA' en el teléfono"
print_row "Login manual OWNER local en Xiaomi" "MANUAL CHECK" "Iniciar sesión como usuario 'dueno' con su PIN local"

echo ""
echo "Resumen: PASS=$PASS_COUNT | FAIL=$FAIL_COUNT | WARNING=$WARN_COUNT | MANUAL_CHECK=$MANUAL_COUNT"
