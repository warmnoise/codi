import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Pressable, SafeAreaView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  LocalAuthError,
  setNativePbkdf2Sha256Impl,
  type LocalAuthAuditEntry,
  type LocalEmployeeAccount,
  type LocalSession,
} from '../../../packages/domain/src/mobile';
import { SyncStatusBanner } from './components/SyncStatusBanner';
import { PosScreen } from './screens/PosScreen';
import { CashboxScreen } from './screens/CashboxScreen';
import { FiadoScreen } from './screens/FiadoScreen';
import { InventoryScreen } from './screens/InventoryScreen';
import { SalesHistoryScreen } from './screens/SalesHistoryScreen';
import { LocalLoginScreen } from './screens/LocalLoginScreen';
import { LocalUsersAdminScreen } from './screens/LocalUsersAdminScreen';
import { MerchantApiClient } from './services/apiClient';
import { OpSqliteExecutor } from './db/opSqliteExecutor';
import { MerchantController, type MobileSnapshot } from './controller/merchantController';
import {
  createAndroidAcceptanceVaultStorage,
  createAndroidAuthSessionStorage,
  createAndroidDemoVaultStorage,
  createAndroidVaultStorage,
  deriveNativeAndroidPbkdf2Sha256,
  isNativeDebugDemoAllowed,
  registerNativeAndroidPbkdf2Provider,
} from './security/androidVaultStorage';
import {
  ACCEPTANCE_DB_NAME,
  DEMO_DB_NAME,
  PRODUCTION_DB_NAME,
  VAULT_MIN_PASSPHRASE_LENGTH,
  VaultError,
  formatSafeVaultErrorMessage,
  unlockEncryptedVault,
  type VaultProfile,
  type VaultStatus,
  type VaultStorageAdapter,
} from './security/vaultLifecycle';

type Tab = 'POS' | 'CASHBOX' | 'FIADO' | 'INVENTORY' | 'HISTORY' | 'USERS';

export interface AppProps {
  /** Optional injected controller for testing */
  controller?: MerchantController;
  /** SQLCipher key supplied explicitly for automated tests */
  dbEncryptionKey?: string;
  /** Optional explicit salt override for testing or explicit controlled recovery */
  vaultSaltHex?: string;
  /** Optional production vault storage adapter override for testing */
  vaultStorage?: VaultStorageAdapter;
  /** Optional DEBUG-only demo vault storage adapter override for testing */
  demoVaultStorage?: VaultStorageAdapter;
  /** Optional explicit override for automated tests; defaults strictly to native BuildConfig.DEBUG */
  allowDebugDemo?: boolean;
  /** Optional backend API URL (only used if OWNER explicitly enables optional remote sync) */
  apiBaseUrl?: string;
}

export function App({
  controller: injectedController,
  dbEncryptionKey,
  vaultSaltHex,
  vaultStorage: injectedVaultStorage,
  demoVaultStorage: injectedDemoVaultStorage,
  allowDebugDemo,
  apiBaseUrl = 'http://localhost:8787',
}: AppProps) {
  const [tab, setTab] = useState<Tab>('POS');
  const [activeProfile, setActiveProfile] = useState<VaultProfile>('production');
  const [demoAllowed, setDemoAllowed] = useState<boolean>(false);

  // Vault onboarding inputs (zero default secrets/PINs)
  const [setupPassphrase, setSetupPassphrase] = useState('');
  const [setupStoreName, setSetupStoreName] = useState('');
  const [setupOwnerName, setSetupOwnerName] = useState('');
  const [setupOwnerUsername, setSetupOwnerUsername] = useState('dueno');
  const [setupOwnerPin, setSetupOwnerPin] = useState('');
  const [setupDone, setSetupDone] = useState(Boolean(injectedController));
  const [setupError, setSetupError] = useState<string | null>(null);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [needsBootstrapCompletion, setNeedsBootstrapCompletion] = useState(false);
  const [vaultStatus, setVaultStatus] = useState<VaultStatus | null>(null);

  // 100% Local SQLCipher Auth & RBAC state
  const [localSession, setLocalSession] = useState<LocalSession | null>(null);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const [localAccounts, setLocalAccounts] = useState<LocalEmployeeAccount[]>([]);
  const [localAuditLogs, setLocalAuditLogs] = useState<LocalAuthAuditEntry[]>([]);
  const [syncSettings, setSyncSettings] = useState<{ syncEnabled: boolean; apiBaseUrl: string | null }>({
    syncEnabled: false,
    apiBaseUrl: null,
  });

  const prodVaultStorage = useMemo(
    () => injectedVaultStorage ?? createAndroidVaultStorage(),
    [injectedVaultStorage],
  );
  const demoVaultStorage = useMemo(
    () => injectedDemoVaultStorage ?? createAndroidDemoVaultStorage(),
    [injectedDemoVaultStorage],
  );
  const acceptanceVaultStorage = useMemo(() => createAndroidAcceptanceVaultStorage(), []);
  const authSessionStorage = useMemo(() => createAndroidAuthSessionStorage(activeProfile), [activeProfile]);

  const isDemoMode = activeProfile === 'demo';
  const isAcceptanceMode = activeProfile === 'acceptance';
  const isNonProdMode = isDemoMode || isAcceptanceMode;
  const activeDbName = isAcceptanceMode
    ? ACCEPTANCE_DB_NAME
    : isDemoMode
      ? DEMO_DB_NAME
      : PRODUCTION_DB_NAME;
  const activeStoreId = isAcceptanceMode ? 'str_acceptance' : isDemoMode ? 'str_demo' : 'str_local';
  const activeDeviceId = isAcceptanceMode
    ? 'dev_acceptance_android'
    : isDemoMode
      ? 'dev_demo_android'
      : 'dev_primary_android';
  const activeVaultStorage = isAcceptanceMode
    ? acceptanceVaultStorage
    : isDemoMode
      ? demoVaultStorage
      : prodVaultStorage;

  const ownedDbRef = useRef<OpSqliteExecutor | null>(null);
  const unlockingRef = useRef(false);
  const [localController, setLocalController] = useState<MerchantController | null>(null);
  const controller = injectedController ?? localController;

  // Register native Android JCA/Conscrypt PBKDF2-HMAC-SHA256 for fast (~35ms) 100k-round local PIN auth
  useEffect(() => {
    registerNativeAndroidPbkdf2Provider(setNativePbkdf2Sha256Impl);
  }, []);

  // Authoritative native gate (`BuildConfig.ALLOW_QA_ACCEPTANCE`, strictly false in RELEASE; works in embedded QA bundle!)
  useEffect(() => {
    if (injectedController) return;
    let active = true;
    const resolveDebugFlag = async () => {
      if (allowDebugDemo !== undefined) {
        if (active) setDemoAllowed(Boolean(allowDebugDemo));
        return;
      }
      const nativeAllowed = await isNativeDebugDemoAllowed();
      if (active) setDemoAllowed(nativeAllowed);
    };
    void resolveDebugFlag();
    return () => {
      active = false;
    };
  }, [injectedController, allowDebugDemo]);

  // Inspect persistent Android Keystore salt & existing DB status for active profile
  useEffect(() => {
    if (injectedController) return;
    let active = true;
    setVaultStatus(null);
    void activeVaultStorage
      .getVaultStatus(activeDbName)
      .then((status) => {
        if (active) setVaultStatus(status);
      })
      .catch((err) => {
        if (active) setSetupError(formatSafeVaultErrorMessage(err));
      });
    return () => {
      active = false;
    };
  }, [injectedController, activeVaultStorage, activeDbName]);

  // Close owned SQLCipher handle cleanly on unmount
  useEffect(() => {
    return () => {
      ownedDbRef.current?.close();
      ownedDbRef.current = null;
    };
  }, []);

  const [snapshot, setSnapshot] = useState<MobileSnapshot | null>(() =>
    controller && setupDone ? controller.getSnapshot() : null,
  );

  const refreshLocalState = useCallback(
    (targetCtrl: MerchantController | null = controller) => {
      if (!targetCtrl) return;
      setSnapshot(targetCtrl.getSnapshot());
      setLocalAccounts(targetCtrl.localAuth.listAccounts(activeStoreId));
      setLocalAuditLogs(targetCtrl.localAuth.listAuditLogs(activeStoreId));
      setSyncSettings(targetCtrl.getSyncSettings());
    },
    [controller, activeStoreId],
  );

  // Touch local session on user interaction and enforce 10-minute inactivity auto-lock
  const touchLocalSessionOrLock = useCallback((): boolean => {
    if (!controller || !localSession) return true;
    try {
      const updated = controller.localAuth.validateAndTouchSession(localSession.sessionId);
      setLocalSession(updated);
      return true;
    } catch (err) {
      setLocalSession(null);
      setTab('POS');
      setLoginNotice(
        err instanceof LocalAuthError
          ? err.message
          : 'Sesión bloqueada por inactividad. Ingresa tu PIN local.',
      );
      refreshLocalState(controller);
      return false;
    }
  }, [controller, localSession, refreshLocalState]);

  const refresh = useCallback(() => {
    if (!controller) return;
    touchLocalSessionOrLock();
    refreshLocalState(controller);
  }, [controller, touchLocalSessionOrLock, refreshLocalState]);

  // Periodic inactivity check (60s) + foreground resume check (ZERO network unless syncEnabled === true!)
  const syncInFlightRef = useRef(false);
  const appActiveRef = useRef(AppState.currentState === 'active');

  const runOptionalRemoteSync = useCallback(async (): Promise<boolean> => {
    if (!controller || !syncSettings.syncEnabled || syncInFlightRef.current) return false;
    syncInFlightRef.current = true;
    try {
      const res = await controller.syncAndRecoverPayments();
      refreshLocalState(controller);
      return res.recoveredPayments > 0 || res.synced > 0;
    } catch {
      return false;
    } finally {
      syncInFlightRef.current = false;
    }
  }, [controller, syncSettings.syncEnabled, refreshLocalState]);

  useEffect(() => {
    if (!controller || !setupDone) return;
    const inactivityTimer = setInterval(() => {
      if (localSession) {
        touchLocalSessionOrLock();
      }
    }, 60_000);

    const sub = AppState.addEventListener('change', (state) => {
      appActiveRef.current = state === 'active';
      if (state === 'active') {
        if (localSession) {
          touchLocalSessionOrLock();
        }
        if (syncSettings.syncEnabled) {
          void runOptionalRemoteSync();
        }
      }
    });
    return () => {
      clearInterval(inactivityTimer);
      sub.remove();
    };
  }, [controller, setupDone, localSession, syncSettings.syncEnabled, touchLocalSessionOrLock, runOptionalRemoteSync]);

  // Adaptive polling ONLY when optional remote sync is enabled AND pending electronic pey payments exist
  useEffect(() => {
    if (
      !controller ||
      !setupDone ||
      !syncSettings.syncEnabled ||
      !snapshot ||
      snapshot.pendingElectronicCount <= 0
    ) {
      return;
    }
    let cancelled = false;
    let delayMs = 3000;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = () => {
      if (cancelled) return;
      timeoutId = setTimeout(async () => {
        if (cancelled) return;
        if (appActiveRef.current) {
          const hadProgress = await runOptionalRemoteSync();
          delayMs = hadProgress ? 3000 : Math.min(30_000, delayMs * 2);
        }
        scheduleNext();
      }, delayMs);
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [controller, setupDone, syncSettings.syncEnabled, snapshot?.pendingElectronicCount, runOptionalRemoteSync]);

  const isExistingProvisionedVault = Boolean(vaultStatus?.hasSalt && vaultStatus?.databaseExists);
  const showBootstrapFields = !isExistingProvisionedVault || needsBootstrapCompletion;
  const isProtectedExistingDbWithoutSalt = Boolean(
    !vaultSaltHex && !dbEncryptionKey && vaultStatus && !vaultStatus.hasSalt && vaultStatus.databaseExists,
  );

  const handleUnlockVault = useCallback(async () => {
    if (unlockingRef.current) return;
    unlockingRef.current = true;
    setIsUnlocking(true);
    setSetupError(null);

    try {
      if (!dbEncryptionKey && setupPassphrase.length < VAULT_MIN_PASSPHRASE_LENGTH) {
        setSetupError(
          `La frase secreta de cifrado local debe tener al menos ${VAULT_MIN_PASSPHRASE_LENGTH} caracteres.`,
        );
        return;
      }

      if (showBootstrapFields && (!setupStoreName.trim() || !/^\d{4,6}$/.test(setupOwnerPin))) {
        setSetupError('Ingresa nombre de comercio y un PIN local de 4 a 6 dígitos para el OWNER.');
        return;
      }

      // Yield one frame so loading state renders before KDF executes
      await new Promise<void>((resolve) => setTimeout(resolve, 16));

      if (ownedDbRef.current) {
        ownedDbRef.current.close();
        ownedDbRef.current = null;
      }

      let builtController: MerchantController | null = null;
      let builtSnapshot: MobileSnapshot | null = null;
      let initialSession: LocalSession | null = null;

      const unlocked = await unlockEncryptedVault({
        dbName: activeDbName,
        passphrase: setupPassphrase,
        dbEncryptionKeyOverride: dbEncryptionKey,
        injectedSaltHex: vaultSaltHex,
        profile: activeProfile,
        isDebugBuild: demoAllowed,
        storage: activeVaultStorage,
        deriveKeyAsync: deriveNativeAndroidPbkdf2Sha256,
        openDb: (cfg) => new OpSqliteExecutor(cfg),
        onUnlocked: ({ db, isExistingStore }) => {
          try {
            db.initSchema();
          } catch (schemaErr) {
            console.warn(
              '[MerchantOS Vault] VAULT_STAGE=INIT_SCHEMA failed:',
              schemaErr instanceof Error ? schemaErr.message : 'unknown',
            );
            throw new VaultError(
              'SCHEMA_INIT_FAILED',
              'Bóveda descifrada, pero falló la inicialización del esquema SQLite local.',
            );
          }
          const apiClient = new MerchantApiClient(apiBaseUrl, null);
          const ownerEmpId = isAcceptanceMode
            ? 'emp_acceptance_owner'
            : isDemoMode
              ? 'emp_demo_owner'
              : 'emp_owner';
          const ctrl = new MerchantController({
            db,
            apiClient,
            storeId: activeStoreId,
            employeeId: ownerEmpId,
            deviceId: activeDeviceId,
          });
          const persistedSync = ctrl.getSyncSettings();
          if (persistedSync.apiBaseUrl) {
            ctrl.configureRemoteSession({ apiBaseUrl: persistedSync.apiBaseUrl });
          }
          if (!isExistingStore) {
            if (!setupStoreName.trim() || !/^\d{4,6}$/.test(setupOwnerPin)) {
              throw new VaultError(
                'STORE_BOOTSTRAP_REQUIRED',
                'Bóveda descifrada correctamente, pero falta completar el nombre del comercio y el PIN inicial del OWNER.',
              );
            }
            const cleanUsername = setupOwnerUsername.trim().toLowerCase() || 'dueno';
            try {
              ctrl.bootstrapIfEmpty({
                ownerName: setupOwnerName.trim() || (isAcceptanceMode ? 'Dueño QA' : isDemoMode ? 'Dueño Demo' : 'Dueño'),
                ownerPhone: '5500000000',
                ownerPin: setupOwnerPin,
                ownerUsername: cleanUsername,
                storeName: setupStoreName.trim(),
                openingFloatCents: 0,
              });
              // Auto-open local OWNER session on clean first provisioning (zero HTTP!)
              initialSession = ctrl.localAuth.loginLocal({
                storeId: activeStoreId,
                username: cleanUsername,
                pin: setupOwnerPin,
              });
              ctrl.setActiveEmployee(initialSession.employeeId);
            } catch (bootErr) {
              console.warn(
                '[MerchantOS Vault] VAULT_STAGE=BOOTSTRAP failed:',
                bootErr instanceof Error ? bootErr.message : 'unknown',
              );
              throw new VaultError(
                'STORE_BOOTSTRAP_FAILED',
                'Bóveda descifrada, pero no se pudo completar el alta inicial del comercio local.',
              );
            }
          } else {
            // Non-destructive upgrade for pre-existing local DBs (e.g. merchant_os_demo.db)
            ctrl.ensureLocalAuthMigrated();
            // Always require local PIN on cold vault unlock for clear multi-user (OWNER/CASHIER) security
            initialSession = null;
          }
          builtSnapshot = ctrl.getSnapshot();
          builtController = ctrl;
        },
      });

      if (!builtController || !builtSnapshot) {
        unlocked.db.close();
        throw new Error('No se pudo cargar el estado inicial del comercio.');
      }

      ownedDbRef.current = unlocked.db;
      // Restore optional remote backend Bearer token (encrypted in Android Keystore) if valid and non-expired
      try {
        const savedRemote = await authSessionStorage.loadSession();
        if (
          savedRemote &&
          savedRemote.storeId === activeStoreId &&
          savedRemote.expSec > Math.floor(Date.now() / 1000)
        ) {
          (builtController as MerchantController).configureRemoteSession({
            apiBaseUrl: savedRemote.apiBaseUrl,
            bearerToken: savedRemote.token,
          });
        }
      } catch {
        // Non-blocking: Local-First mode always starts cleanly without remote session
      }
      setLocalController(builtController);
      setSnapshot(builtSnapshot);
      setLocalSession(initialSession);
      setLoginNotice(null);
      setLocalAccounts((builtController as MerchantController).localAuth.listAccounts(activeStoreId));
      setLocalAuditLogs((builtController as MerchantController).localAuth.listAuditLogs(activeStoreId));
      setSyncSettings((builtController as MerchantController).getSyncSettings());
      setSetupPassphrase('');
      setSetupOwnerPin('');
      setNeedsBootstrapCompletion(false);
      setSetupError(null);
      setSetupDone(true);
    } catch (err) {
      if (err instanceof VaultError && err.code === 'STORE_BOOTSTRAP_REQUIRED') {
        setNeedsBootstrapCompletion(true);
      } else if (!(err instanceof VaultError)) {
        console.warn(
          '[MerchantOS Vault] VAULT_STAGE=UNLOCK_UNHANDLED:',
          err instanceof Error ? err.name : 'unknown',
        );
      }
      setSetupDone(false);
      setSetupError(formatSafeVaultErrorMessage(err));
    } finally {
      unlockingRef.current = false;
      setIsUnlocking(false);
    }
  }, [
    activeDbName,
    activeDeviceId,
    activeProfile,
    activeStoreId,
    activeVaultStorage,
    apiBaseUrl,
    dbEncryptionKey,
    demoAllowed,
    isAcceptanceMode,
    isDemoMode,
    showBootstrapFields,
    setupOwnerName,
    setupOwnerPin,
    setupOwnerUsername,
    setupPassphrase,
    setupStoreName,
    vaultSaltHex,
  ]);

  const handleLockVault = useCallback(() => {
    if (controller && localSession) {
      controller.localAuth.logoutSession(localSession.sessionId);
    }
    ownedDbRef.current?.close();
    ownedDbRef.current = null;
    setLocalController(null);
    setLocalSession(null);
    setSnapshot(null);
    setSetupDone(false);
    setTab('POS');
  }, [controller, localSession]);

  const handleLocalLogout = useCallback(() => {
    if (controller && localSession) {
      controller.localAuth.logoutSession(localSession.sessionId);
      refreshLocalState(controller);
    }
    setLocalSession(null);
    setLoginNotice(null);
    setTab('POS');
  }, [controller, localSession, refreshLocalState]);

  // === STAGE 1: SQLCIPHER VAULT UNLOCK / FIRST PROVISIONING (100% LOCAL) ===
  if (!controller || !setupDone || !snapshot) {
    return (
      <SafeAreaView style={styles.setupContainer}>
        {isNonProdMode ? (
          <View style={styles.demoBanner}>
            <Text style={styles.demoBannerTitle}>
              {isAcceptanceMode ? 'ENTORNO ACEPTACIÓN QA' : 'ENTORNO DE PRUEBAS'}
            </Text>
            <Text style={styles.demoBannerSub}>
              Base aislada: {activeDbName} · merchant_os.db protegida e intacta
            </Text>
          </View>
        ) : null}
        <Text style={styles.setupTitle}>
          {isAcceptanceMode
            ? 'Aceptación QA — Bóveda Local'
            : isDemoMode
              ? 'Tienda Demo — Bóveda Local'
              : 'Merchant OS — Bóveda Local'}
        </Text>
        <Text style={styles.setupText}>
          {isProtectedExistingDbWithoutSalt
            ? `Se detectó una base de datos cifrada existente (${Math.round(
                (vaultStatus?.databaseSizeBytes ?? 0) / 1024,
              )} KB) sin sal registrada en Android Keystore. La creación automática de sal está bloqueada para evitar sobrescritura o pérdida de datos.`
            : isExistingProvisionedVault
              ? isDemoMode
                ? 'Bóveda demo cifrada detectada. Ingresa tu frase secreta para desbloquear offline.'
                : 'Bóveda local cifrada detectada. Ingresa tu frase secreta para desbloquear offline.'
              : isDemoMode
                ? 'Primer inicio de Tienda Demo (100% offline): crea frase secreta de bóveda, nombre del comercio y PIN del OWNER.'
                : 'Primer inicio autónomo (100% offline): crea frase secreta de bóveda (≥12 caracteres), nombre del comercio y PIN del OWNER.'}
        </Text>
        {!dbEncryptionKey ? (
          <TextInput
            style={styles.setupInput}
            placeholderTextColor="#6B7280"
            selectionColor="#059669"
            placeholder={
              isDemoMode
                ? 'Frase secreta de Tienda Demo (≥12 caracteres)'
                : 'Frase secreta de bóveda local (≥12 caracteres)'
            }
            value={setupPassphrase}
            onChangeText={setSetupPassphrase}
            secureTextEntry
            editable={!isUnlocking}
          />
        ) : null}
        {showBootstrapFields ? (
          <>
            <TextInput
              style={styles.setupInput}
              placeholderTextColor="#6B7280"
              selectionColor="#059669"
              placeholder={isDemoMode ? 'Nombre del comercio demo' : 'Nombre del comercio'}
              value={setupStoreName}
              onChangeText={setSetupStoreName}
              editable={!isUnlocking}
            />
            <TextInput
              style={styles.setupInput}
              placeholderTextColor="#6B7280"
              selectionColor="#059669"
              placeholder="Nombre del propietario OWNER (opcional)"
              value={setupOwnerName}
              onChangeText={setSetupOwnerName}
              editable={!isUnlocking}
            />
            <TextInput
              style={styles.setupInput}
              placeholderTextColor="#6B7280"
              selectionColor="#059669"
              placeholder="Usuario local OWNER (ej. dueno)"
              value={setupOwnerUsername}
              onChangeText={setSetupOwnerUsername}
              autoCapitalize="none"
              editable={!isUnlocking}
            />
            <TextInput
              style={styles.setupInput}
              placeholderTextColor="#6B7280"
              selectionColor="#059669"
              placeholder="PIN local del OWNER (4-6 dígitos)"
              value={setupOwnerPin}
              onChangeText={setSetupOwnerPin}
              secureTextEntry
              keyboardType="number-pad"
              maxLength={6}
              editable={!isUnlocking}
            />
          </>
        ) : null}
        {setupError ? <Text style={styles.setupError}>{setupError}</Text> : null}
        <Pressable
          style={[styles.setupBtn, (isUnlocking || isProtectedExistingDbWithoutSalt) && styles.setupBtnDisabled]}
          disabled={isUnlocking || isProtectedExistingDbWithoutSalt}
          onPress={() => {
            void handleUnlockVault();
          }}
        >
          <Text style={styles.setupBtnText}>
            {isUnlocking
              ? 'Desbloqueando bóveda...'
              : isProtectedExistingDbWithoutSalt
                ? 'Bloqueado (Base existente sin sal)'
                : isExistingProvisionedVault
                  ? isDemoMode
                    ? 'Desbloquear Tienda Demo'
                    : 'Desbloquear Bóveda'
                  : isDemoMode
                    ? 'Crear e Iniciar Tienda Demo'
                    : 'Desbloquear e Iniciar'}
          </Text>
        </Pressable>

        {!isNonProdMode && demoAllowed ? (
          <>
            <Pressable
              style={styles.demoEntryBtn}
              disabled={isUnlocking}
              onPress={() => {
                setSetupError(null);
                setNeedsBootstrapCompletion(false);
                setSetupPassphrase('');
                setSetupOwnerPin('');
                setSetupStoreName('');
                setActiveProfile('demo');
              }}
            >
              <Text style={styles.demoEntryBtnText}>Entrar en Tienda Demo</Text>
            </Pressable>
            <Pressable
              style={[styles.demoEntryBtn, { backgroundColor: '#6D28D9' }]}
              disabled={isUnlocking}
              onPress={() => {
                setSetupError(null);
                setNeedsBootstrapCompletion(false);
                setSetupPassphrase('');
                setSetupOwnerPin('');
                setSetupStoreName('');
                setActiveProfile('acceptance');
              }}
            >
              <Text style={styles.demoEntryBtnText}>Entrar en Perfil Aceptación QA</Text>
            </Pressable>
          </>
        ) : null}

        {isNonProdMode ? (
          <Pressable
            style={styles.demoBackBtn}
            disabled={isUnlocking}
            onPress={() => {
              setSetupError(null);
              setNeedsBootstrapCompletion(false);
              setSetupPassphrase('');
              setSetupOwnerPin('');
              setSetupStoreName('');
              setActiveProfile('production');
            }}
          >
            <Text style={styles.demoBackBtnText}>Volver a Inicio Principal</Text>
          </Pressable>
        ) : null}
      </SafeAreaView>
    );
  }

  // === STAGE 2: LOCAL PIN LOGIN (OWNER / CASHIER — 100% OFFLINE SOBRE SQLCIPHER) ===
  if (!injectedController && !localSession) {
    return (
      <SafeAreaView style={styles.root}>
        {isNonProdMode ? (
          <View style={styles.demoBanner}>
            <Text style={styles.demoBannerTitle}>
              {isAcceptanceMode ? 'ENTORNO ACEPTACIÓN QA' : 'ENTORNO DE PRUEBAS'}
            </Text>
            <Text style={styles.demoBannerSub}>
              {activeDbName} · 100% Local / Sin Internet
            </Text>
          </View>
        ) : null}
        <LocalLoginScreen
          storeName={snapshot.storeName}
          accounts={localAccounts}
          notice={loginNotice}
          onLogin={(username, pin) => {
            const session = controller.localAuth.loginLocal({
              storeId: activeStoreId,
              username,
              pin,
            });
            controller.setActiveEmployee(session.employeeId);
            setLocalSession(session);
            setLoginNotice(null);
            setTab('POS');
            refreshLocalState(controller);
            return session;
          }}
          onLockVault={handleLockVault}
        />
      </SafeAreaView>
    );
  }

  const effectiveRole: 'OWNER' | 'CASHIER' = localSession?.role ?? 'OWNER';
  const effectivePerms = localSession?.permissions ?? {
    canRecordExpense: true,
    canRecordMerma: true,
    canViewCashboxMetrics: true,
    canCreatePurchase: true,
  };
  const visibleTabs: readonly Tab[] =
    effectiveRole === 'OWNER'
      ? (['POS', 'CASHBOX', 'FIADO', 'INVENTORY', 'HISTORY', 'USERS'] as const)
      : (['POS', 'CASHBOX', 'FIADO', 'INVENTORY', 'HISTORY'] as const);

  // === STAGE 3: AUTONOMOUS OFFLINE-FIRST POS & MANAGEMENT ===
  return (
    <SafeAreaView style={styles.root}>
      {isNonProdMode ? (
        <View style={styles.demoBanner}>
          <Text style={styles.demoBannerTitle}>
            {isAcceptanceMode ? 'ENTORNO ACEPTACIÓN QA' : 'ENTORNO DE PRUEBAS'}
          </Text>
          <Text style={styles.demoBannerSub}>
            {activeDbName} · {syncSettings.syncEnabled ? 'Sync Opcional Activa' : 'Modo 100% Offline'}
          </Text>
        </View>
      ) : null}

      {localSession ? (
        <View style={styles.sessionBar}>
          <Text style={styles.sessionInfo} numberOfLines={1}>
            {localSession.fullName} (@{localSession.username}) · {localSession.role}
          </Text>
          <Pressable style={styles.logoutBtn} onPress={handleLocalLogout}>
            <Text style={styles.logoutBtnText}>Cerrar sesión</Text>
          </Pressable>
        </View>
      ) : null}

      <SyncStatusBanner
        pendingOutboxCount={snapshot.pendingOutboxCount}
        pendingElectronicCount={snapshot.pendingElectronicCount}
        lastState={snapshot.syncState}
        conflictMessage={snapshot.conflictMessage}
      />

      <View style={styles.body}>
        {tab === 'POS' && (
          <PosScreen
            products={snapshot.products}
            customers={snapshot.customers}
            onLookupBarcode={(barcode) => {
              const p = snapshot.products.find((item) => item.barcode === barcode);
              return p ? { id: p.id, name: p.name, priceCents: p.priceCents } : null;
            }}
            onCheckout={async ({ items, payments, customerId, checkoutIdempotencyKey, saveCodiPendingOffline }) => {
              const res = await controller.checkoutSale({
                items: items.map((i) => ({
                  productId: i.productId,
                  productName: i.name,
                  barcode: i.barcode,
                  qtyMilli: i.qtyMilli,
                  unitPriceCents: i.unitPriceCents,
                })),
                payments,
                customerId,
                checkoutIdempotencyKey,
                saveCodiPendingOffline,
              });
              refresh();
              return {
                saleId: res.sale.id,
                paymentIntentId: res.paymentIntentId,
                codiQrId: res.codiQrId,
                numRef: res.numRef,
                concept: res.concept,
                qrString: res.qrString,
                qrPayload: res.qrPayload,
                paymentUrl: res.paymentUrl,
                expiresAt: res.expiresAt,
                savedPendingOffline: res.savedPendingOffline,
                status: res.sale.status,
              };
            }}
            onRefreshCodiStatus={async (paymentIntentId) => {
              const dto = await controller.fetchCodiIntentStatus(paymentIntentId);
              refresh();
              return dto;
            }}
          />
        )}

        {tab === 'CASHBOX' && (
          <CashboxScreen
            storeName={snapshot.storeName}
            activeCashSessionId={snapshot.activeCashSessionId}
            summary={snapshot.summary}
            cashMovements={snapshot.cashMovements}
            onOpenCashbox={(openingFloatCents) => {
              controller.openCashSession(openingFloatCents);
              refresh();
            }}
            onRecordCashEntry={(amountCents, reason) => {
              controller.recordCashEntry(amountCents, reason);
              refresh();
            }}
            onRecordExpense={(amountCents, reason) => {
              if (!effectivePerms.canRecordExpense) {
                Alert.alert('Permiso restringido', 'Tu cuenta CASHIER no tiene permiso para registrar gastos.');
                return;
              }
              controller.recordExpense(amountCents, reason);
              refresh();
            }}
            onRecordWithdrawal={(amountCents, reason, pin) => {
              controller.recordWithdrawal(amountCents, reason, pin);
              refresh();
            }}
            onCloseCashbox={(countedCents) => {
              controller.closeCashSession(countedCents);
              refresh();
            }}
          />
        )}

        {tab === 'FIADO' && (
          <FiadoScreen
            storeName={snapshot.storeName}
            items={snapshot.fiados}
            onAddCustomer={(input) => {
              controller.addCustomer(input);
              refresh();
            }}
            onApplyCashAbono={(receivableId, amountCents) => {
              controller.applyCashFiadoAbono(receivableId, amountCents);
              refresh();
            }}
            onGeneratePaymentLink={async (receivableId, balanceCents) => {
              if (!syncSettings.syncEnabled) {
                throw new Error('Los enlaces de pago pey requieren habilitar conexión/sincronización opcional.');
              }
              const res = await controller.createFiadoPaymentLink(receivableId, balanceCents);
              refresh();
              return res.paymentUrl;
            }}
          />
        )}

        {tab === 'INVENTORY' && (
          <InventoryScreen
            products={snapshot.products}
            suppliers={snapshot.suppliers}
            purchases={snapshot.purchases}
            canRecordMerma={effectivePerms.canRecordMerma}
            canCreatePurchase={effectivePerms.canCreatePurchase}
            onRegisterManualProduct={(input) => {
              controller.registerManualProduct(input);
              refresh();
            }}
            onUpdateProduct={(input) => {
              controller.updateProduct(input);
              refresh();
            }}
            onAddSupplier={(input) => {
              controller.addSupplier(input);
              refresh();
            }}
            onRecordMerma={(productId, qtyDeltaMilli, reason) => {
              controller.recordMerma(productId, qtyDeltaMilli, reason);
              refresh();
            }}
            onManualAdjust={(productId, qtyDeltaMilli, reason, pin) => {
              controller.recordManualStockAdjustment(productId, qtyDeltaMilli, reason, pin);
              refresh();
            }}
            onCreatePendingPurchase={(supplierId, productId, qtyMilli, unitCostCents) => {
              controller.createPendingPurchase(supplierId, productId, qtyMilli, unitCostCents);
              refresh();
            }}
            onReceivePurchase={(purchaseId, paidFromCashCents) => {
              controller.receivePurchase(purchaseId, paidFromCashCents);
              refresh();
            }}
          />
        )}

        {tab === 'HISTORY' && (
          <SalesHistoryScreen
            sales={snapshot.sales}
            onCancelSale={(saleId, pin, reason) => {
              controller.cancelSale(saleId, pin, reason);
              refresh();
            }}
            onReturnItem={(origId, itemId, qtyMilli, reason) => {
              controller.returnSaleItem(origId, itemId, qtyMilli, reason);
              refresh();
            }}
          />
        )}

        {tab === 'USERS' && localSession && (
          <LocalUsersAdminScreen
            currentEmployeeId={localSession.employeeId}
            currentRole={localSession.role}
            accounts={localAccounts}
            auditLogs={localAuditLogs}
            syncSettings={syncSettings}
            pendingOutboxCount={snapshot.pendingOutboxCount}
            onCreateCashier={(input) => {
              controller.localAuth.createCashier({
                storeId: activeStoreId,
                actorEmployeeId: localSession.employeeId,
                fullName: input.fullName,
                username: input.username,
                pin: input.pin,
                permissions: input.permissions,
              });
              refresh();
            }}
            onTogglePermission={(targetEmployeeId, key, nextVal) => {
              controller.localAuth.updateCashierPermissions({
                storeId: activeStoreId,
                actorEmployeeId: localSession.employeeId,
                targetEmployeeId,
                permissions: { [key]: nextVal },
              });
              refresh();
            }}
            onSetActiveOrUnlock={(targetEmployeeId, opts) => {
              controller.localAuth.setEmployeeActiveOrUnlock({
                storeId: activeStoreId,
                actorEmployeeId: localSession.employeeId,
                targetEmployeeId,
                active: opts.active,
                unlock: opts.unlock,
              });
              refresh();
            }}
            onResetPin={(targetEmployeeId, newPin) => {
              controller.localAuth.resetEmployeePin({
                storeId: activeStoreId,
                actorEmployeeId: localSession.employeeId,
                targetEmployeeId,
                newPin,
              });
              refresh();
            }}
            onSaveSyncSettings={(next) => {
              controller.setSyncSettings(next);
              refresh();
            }}
            onManualSyncNow={async () => {
              const res = await controller.syncAndRecoverPayments();
              refresh();
              return `Sincronizados: ${res.synced} · Pagos recuperados: ${res.recoveredPayments} · Conflictos: ${res.conflicts}`;
            }}
            remoteBackendConnected={controller.hasRemoteSession()}
            onConnectRemoteBackend={async ({ apiBaseUrl: targetUrl, email, password }) => {
              controller.setSyncSettings({ syncEnabled: true, apiBaseUrl: targetUrl });
              controller.configureRemoteSession({ apiBaseUrl: targetUrl });
              const auth = await controller.loginRemoteBackend(email, password);
              try {
                await authSessionStorage.saveSession({
                  token: auth.token,
                  sessionId: auth.sessionId,
                  userId: auth.userId,
                  email: auth.email,
                  role: auth.role,
                  storeId: auth.storeId,
                  expSec: auth.expSec,
                  apiBaseUrl: targetUrl,
                });
              } catch {
                // Non-fatal if native keystore session save is unavailable in test environment
              }
              refresh();
              return `Sesión backend conectada (${auth.email} · ${auth.role}).`;
            }}
          />
        )}
      </View>

      <View style={styles.tabBar}>
        {visibleTabs.map((t) => (
          <Pressable
            key={t}
            style={[styles.tabBtn, tab === t && styles.tabActive]}
            onPress={() => {
              if (touchLocalSessionOrLock()) {
                setTab(t);
              }
            }}
          >
            <Text style={[styles.tabText, tab === t && styles.tabTextActive]}>
              {t === 'POS'
                ? 'Vender'
                : t === 'CASHBOX'
                  ? 'Caja'
                  : t === 'FIADO'
                    ? 'Fiado'
                    : t === 'INVENTORY'
                      ? 'Stock'
                      : t === 'HISTORY'
                        ? 'Historial'
                        : 'Equipo'}
            </Text>
          </Pressable>
        ))}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F3F4F6' },
  body: { flex: 1 },
  tabBar: { flexDirection: 'row', backgroundColor: '#111827', paddingBottom: 8, paddingTop: 8 },
  tabBtn: { flex: 1, alignItems: 'center', paddingVertical: 8 },
  tabActive: { borderTopWidth: 2, borderTopColor: '#10B981' },
  tabText: { color: '#9CA3AF', fontWeight: '600', fontSize: 12 },
  tabTextActive: { color: '#FFFFFF', fontWeight: '800' },
  setupContainer: { flex: 1, backgroundColor: '#F3F4F6', justifyContent: 'center', padding: 24, gap: 10 },
  setupTitle: { fontSize: 22, fontWeight: '800', color: '#111827' },
  setupText: { fontSize: 13, color: '#4B5563' },
  setupInput: {
    backgroundColor: '#FFFFFF',
    color: '#111827',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    padding: 12,
  },
  setupError: { color: '#B91C1C', fontWeight: '700' },
  setupBtn: { backgroundColor: '#059669', padding: 14, borderRadius: 10, alignItems: 'center' },
  setupBtnDisabled: { backgroundColor: '#9CA3AF' },
  setupBtnText: { color: '#FFFFFF', fontWeight: '800' },
  demoBanner: {
    backgroundColor: '#D97706',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 6,
    alignItems: 'center',
  },
  demoBannerTitle: { color: '#FFFFFF', fontWeight: '900', fontSize: 13, letterSpacing: 1 },
  demoBannerSub: { color: '#FEF3C7', fontWeight: '600', fontSize: 11 },
  demoEntryBtn: {
    backgroundColor: '#1D4ED8',
    padding: 14,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 4,
  },
  demoEntryBtnText: { color: '#FFFFFF', fontWeight: '800' },
  demoBackBtn: { padding: 10, alignItems: 'center' },
  demoBackBtnText: { color: '#374151', fontWeight: '700', fontSize: 13 },
  sessionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1F2937',
    paddingHorizontal: 12,
    paddingVertical: 6,
    gap: 8,
  },
  sessionInfo: { color: '#F9FAFB', fontSize: 12, fontWeight: '700', flex: 1 },
  logoutBtn: { backgroundColor: '#991B1B', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6 },
  logoutBtnText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
});
