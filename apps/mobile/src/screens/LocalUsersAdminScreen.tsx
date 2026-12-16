import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type {
  LocalAuthAuditEntry,
  LocalEmployeeAccount,
  LocalEmployeePermissions,
} from '../../../../packages/domain/src/mobile';

export interface LocalUsersAdminScreenProps {
  currentEmployeeId: string;
  currentRole: 'OWNER' | 'CASHIER';
  accounts: LocalEmployeeAccount[];
  auditLogs: LocalAuthAuditEntry[];
  syncSettings: { syncEnabled: boolean; apiBaseUrl: string | null };
  pendingOutboxCount: number;
  onCreateCashier: (input: {
    fullName: string;
    username: string;
    pin: string;
    permissions: Partial<LocalEmployeePermissions>;
  }) => void;
  onTogglePermission: (
    targetEmployeeId: string,
    key: keyof LocalEmployeePermissions,
    nextVal: boolean,
  ) => void;
  onSetActiveOrUnlock: (targetEmployeeId: string, opts: { active?: boolean; unlock?: boolean }) => void;
  onResetPin: (targetEmployeeId: string, newPin: string) => void;
  onSaveSyncSettings: (input: { syncEnabled: boolean; apiBaseUrl: string | null }) => void;
  onManualSyncNow: () => Promise<string>;
  remoteBackendConnected?: boolean;
  onConnectRemoteBackend?: (input: { apiBaseUrl: string; email: string; password: string }) => Promise<string>;
}

type Section = 'EMPLOYEES' | 'AUDIT' | 'SYNC';

export function LocalUsersAdminScreen({
  currentEmployeeId,
  currentRole,
  accounts,
  auditLogs,
  syncSettings,
  pendingOutboxCount,
  onCreateCashier,
  onTogglePermission,
  onSetActiveOrUnlock,
  onResetPin,
  onSaveSyncSettings,
  onManualSyncNow,
  remoteBackendConnected = false,
  onConnectRemoteBackend,
}: LocalUsersAdminScreenProps) {
  const [section, setSection] = useState<Section>('EMPLOYEES');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [permExpense, setPermExpense] = useState(false);
  const [permMerma, setPermMerma] = useState(true);
  const [permMetrics, setPermMetrics] = useState(false);
  const [permPurchase, setPermPurchase] = useState(false);

  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPinValue, setResetPinValue] = useState('');

  const [apiUrlText, setApiUrlText] = useState(syncSettings.apiBaseUrl ?? '');
  const [remoteEmail, setRemoteEmail] = useState('');
  const [remotePassword, setRemotePassword] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (currentRole !== 'OWNER') {
    return (
      <View style={styles.deniedBox}>
        <Text style={styles.deniedTitle}>Acceso exclusivo OWNER</Text>
        <Text style={styles.deniedText}>
          Los empleados CASHIER no pueden administrar usuarios, permisos, PINs ni sincronización.
        </Text>
      </View>
    );
  }

  const runSyncAction = (fn: () => void, okMsg: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      fn();
      setStatusMsg(okMsg);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al aplicar cambio local.');
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Administración Local (OWNER · Offline)</Text>

      <View style={styles.tabs}>
        {(['EMPLOYEES', 'AUDIT', 'SYNC'] as const).map((t) => (
          <Pressable
            key={t}
            style={[styles.tabBtn, section === t && styles.tabBtnActive]}
            onPress={() => setSection(t)}
          >
            <Text style={[styles.tabText, section === t && styles.tabTextActive]}>
              {t === 'EMPLOYEES'
                ? `Equipo (${accounts.length})`
                : t === 'AUDIT'
                  ? `Accesos (${auditLogs.length})`
                  : 'Sync (Opc.)'}
            </Text>
          </Pressable>
        ))}
      </View>

      {statusMsg ? (
        <View style={styles.okBox}>
          <Text style={styles.okText}>{statusMsg}</Text>
        </View>
      ) : null}
      {errorMsg ? (
        <View style={styles.errBox}>
          <Text style={styles.errText}>{errorMsg}</Text>
        </View>
      ) : null}

      {section === 'EMPLOYEES' ? (
        <>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Alta de Empleado CASHIER (100% Offline)</Text>
            <TextInput placeholderTextColor="#6B7280"
              style={styles.input}
              placeholder="Nombre completo (ej. Carlos Pérez)"
              value={fullName}
              onChangeText={setFullName}
            />
            <TextInput placeholderTextColor="#6B7280"
              style={styles.input}
              placeholder="Usuario local (ej. cajero1)"
              value={username}
              onChangeText={setUsername}
              autoCapitalize="none"
            />
            <TextInput placeholderTextColor="#6B7280"
              style={styles.input}
              placeholder="PIN independiente (4-6 dígitos)"
              value={pin}
              onChangeText={setPin}
              secureTextEntry
              keyboardType="number-pad"
              maxLength={6}
            />
            <Text style={styles.label}>Permisos del CASHIER:</Text>
            <View style={styles.permGrid}>
              <PermChip label="Gastos" active={permExpense} onPress={() => setPermExpense((v) => !v)} />
              <PermChip label="Mermas" active={permMerma} onPress={() => setPermMerma((v) => !v)} />
              <PermChip label="Ver Caja" active={permMetrics} onPress={() => setPermMetrics((v) => !v)} />
              <PermChip label="Compras" active={permPurchase} onPress={() => setPermPurchase((v) => !v)} />
            </View>
            <Pressable
              style={styles.primaryBtn}
              onPress={() =>
                runSyncAction(() => {
                  onCreateCashier({
                    fullName,
                    username,
                    pin,
                    permissions: {
                      canRecordExpense: permExpense,
                      canRecordMerma: permMerma,
                      canViewCashboxMetrics: permMetrics,
                      canCreatePurchase: permPurchase,
                    },
                  });
                  setFullName('');
                  setUsername('');
                  setPin('');
                }, 'Empleado CASHIER creado localmente en SQLCipher.')
              }
            >
              <Text style={styles.primaryBtnText}>Crear CASHIER Local</Text>
            </Pressable>
          </View>

          {accounts.map((acc) => (
            <View key={acc.employeeId} style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.empName}>
                  {acc.fullName} {acc.employeeId === currentEmployeeId ? '(Tú)' : ''}
                </Text>
                <Text style={[styles.badge, acc.role === 'OWNER' ? styles.badgeOwner : styles.badgeCashier]}>
                  {acc.role}
                </Text>
              </View>
              <Text style={styles.meta}>
                @{acc.username} · {acc.active ? 'ACTIVA' : 'DESACTIVADA'} · Bloqueo:{' '}
                {acc.isLocked ? 'BLOQUEADA' : 'Normal'} · Fallos: {acc.failedAttempts}
              </Text>

              {acc.role === 'CASHIER' ? (
                <View style={styles.permGrid}>
                  <PermChip
                    label="Gastos"
                    active={acc.permissions.canRecordExpense}
                    onPress={() =>
                      runSyncAction(
                        () => onTogglePermission(acc.employeeId, 'canRecordExpense', !acc.permissions.canRecordExpense),
                        `Permiso actualizado para @${acc.username}.`,
                      )
                    }
                  />
                  <PermChip
                    label="Mermas"
                    active={acc.permissions.canRecordMerma}
                    onPress={() =>
                      runSyncAction(
                        () => onTogglePermission(acc.employeeId, 'canRecordMerma', !acc.permissions.canRecordMerma),
                        `Permiso actualizado para @${acc.username}.`,
                      )
                    }
                  />
                  <PermChip
                    label="Ver Caja"
                    active={acc.permissions.canViewCashboxMetrics}
                    onPress={() =>
                      runSyncAction(
                        () =>
                          onTogglePermission(
                            acc.employeeId,
                            'canViewCashboxMetrics',
                            !acc.permissions.canViewCashboxMetrics,
                          ),
                        `Permiso actualizado para @${acc.username}.`,
                      )
                    }
                  />
                  <PermChip
                    label="Compras"
                    active={acc.permissions.canCreatePurchase}
                    onPress={() =>
                      runSyncAction(
                        () => onTogglePermission(acc.employeeId, 'canCreatePurchase', !acc.permissions.canCreatePurchase),
                        `Permiso actualizado para @${acc.username}.`,
                      )
                    }
                  />
                </View>
              ) : null}

              <View style={styles.actionRow}>
                {acc.employeeId !== currentEmployeeId ? (
                  <Pressable
                    style={[styles.smallBtn, acc.active ? styles.warnBtn : styles.okBtn]}
                    onPress={() =>
                      runSyncAction(
                        () => onSetActiveOrUnlock(acc.employeeId, { active: !acc.active }),
                        acc.active ? `Cuenta @${acc.username} desactivada.` : `Cuenta @${acc.username} reactivada.`,
                      )
                    }
                  >
                    <Text style={styles.smallBtnText}>{acc.active ? 'Desactivar' : 'Reactivar'}</Text>
                  </Pressable>
                ) : null}

                {acc.isLocked || acc.failedAttempts > 0 ? (
                  <Pressable
                    style={[styles.smallBtn, styles.okBtn]}
                    onPress={() =>
                      runSyncAction(
                        () => onSetActiveOrUnlock(acc.employeeId, { unlock: true }),
                        `Bloqueo eliminado para @${acc.username}.`,
                      )
                    }
                  >
                    <Text style={styles.smallBtnText}>Desbloquear</Text>
                  </Pressable>
                ) : null}

                <Pressable
                  style={styles.smallBtn}
                  onPress={() => {
                    setResetTargetId(resetTargetId === acc.employeeId ? null : acc.employeeId);
                    setResetPinValue('');
                  }}
                >
                  <Text style={styles.smallBtnText}>Restablecer PIN</Text>
                </Pressable>
              </View>

              {resetTargetId === acc.employeeId ? (
                <View style={styles.resetBox}>
                  <TextInput placeholderTextColor="#6B7280"
                    style={styles.input}
                    placeholder="Nuevo PIN (4-6 dígitos)"
                    value={resetPinValue}
                    onChangeText={setResetPinValue}
                    secureTextEntry
                    keyboardType="number-pad"
                    maxLength={6}
                  />
                  <Pressable
                    style={styles.primaryBtn}
                    onPress={() =>
                      runSyncAction(() => {
                        onResetPin(acc.employeeId, resetPinValue);
                        setResetTargetId(null);
                        setResetPinValue('');
                      }, `PIN restablecido para @${acc.username}.`)
                    }
                  >
                    <Text style={styles.primaryBtnText}>Guardar Nuevo PIN</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ))}
        </>
      ) : null}

      {section === 'AUDIT' ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Bitácora Local de Accesos y Cambios</Text>
          {auditLogs.length === 0 ? <Text style={styles.meta}>Sin eventos registrados aún.</Text> : null}
          {auditLogs.map((l) => (
            <View key={l.id} style={styles.auditRow}>
              <Text style={styles.auditEvent}>{l.eventType}</Text>
              <Text style={styles.metaSmall}>
                Actor: {l.actorName ?? '-'} · Objetivo: {l.targetName ?? '-'}
              </Text>
              <Text style={styles.metaSmall}>{l.createdAt}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {section === 'SYNC' ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Sincronización Remota (Opcional)</Text>
          <Text style={styles.meta}>
            Estado actual: {syncSettings.syncEnabled ? 'HABILITADA' : 'DESACTIVADA (Modo 100% Autónomo)'} · Eventos
            en outbox local: {pendingOutboxCount}
          </Text>
          <Text style={styles.metaSmall}>
            Merchant OS opera completamente sin internet ni backend. Activa esta opción solo si deseas sincronizar tu
            outbox con un servidor propio o usar cobros externos CoDi/pey.
          </Text>
          <TextInput placeholderTextColor="#6B7280"
            style={styles.input}
            placeholder="http://localhost:8787 (USB) o https://api.tu-comercio.mx"
            value={apiUrlText}
            onChangeText={setApiUrlText}
            autoCapitalize="none"
          />
          <Text style={styles.metaSmall}>
            Por USB con ADB Reverse usa http://localhost:8787 (HTTP, sin 's' en https).
          </Text>
          <View style={styles.actionRow}>
            <Pressable
              style={[styles.primaryBtn, { flex: 1 }]}
              onPress={() =>
                runSyncAction(
                  () =>
                    onSaveSyncSettings({
                      syncEnabled: !syncSettings.syncEnabled,
                      apiBaseUrl: apiUrlText.trim() || null,
                    }),
                  !syncSettings.syncEnabled
                    ? 'Sincronización opcional habilitada.'
                    : 'Sincronización remota desactivada (modo 100% offline).',
                )
              }
            >
              <Text style={styles.primaryBtnText}>
                {syncSettings.syncEnabled ? 'Desactivar Sync' : 'Habilitar Sync Opcional'}
              </Text>
            </Pressable>
            {syncSettings.syncEnabled ? (
              <Pressable
                style={[styles.smallBtn, { justifyContent: 'center', paddingHorizontal: 14 }]}
                onPress={() => {
                  setErrorMsg(null);
                  setStatusMsg(null);
                  void onManualSyncNow()
                    .then((msg) => setStatusMsg(msg))
                    .catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Sin conexión con backend.'));
                }}
              >
                <Text style={styles.smallBtnText}>Sincronizar</Text>
              </Pressable>
            ) : null}
          </View>

          {onConnectRemoteBackend ? (
            <View style={{ marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#E5E7EB', gap: 8 }}>
              <Text style={styles.cardTitle}>
                Sesión Backend para CoDi / pey ({remoteBackendConnected ? 'CONECTADA' : 'DESCONECTADA'})
              </Text>
              <Text style={styles.metaSmall}>
                Las credenciales de pey viven exclusivamente en el backend. Inicia sesión remota solo cuando desees
                emitir códigos QR CoDi desde este dispositivo.
              </Text>
              <TextInput
                placeholderTextColor="#6B7280"
                style={styles.input}
                placeholder="Correo de cuenta backend (ej. owner@comercio.mx)"
                value={remoteEmail}
                onChangeText={setRemoteEmail}
                autoCapitalize="none"
                keyboardType="email-address"
              />
              <TextInput
                placeholderTextColor="#6B7280"
                style={styles.input}
                placeholder="Contraseña de cuenta backend"
                value={remotePassword}
                onChangeText={setRemotePassword}
                secureTextEntry
              />
              <Pressable
                style={styles.primaryBtn}
                onPress={() => {
                  setErrorMsg(null);
                  setStatusMsg(null);
                  const targetUrl = apiUrlText.trim() || syncSettings.apiBaseUrl || 'http://localhost:8787';
                  void onConnectRemoteBackend({
                    apiBaseUrl: targetUrl,
                    email: remoteEmail.trim(),
                    password: remotePassword,
                  })
                    .then((msg) => {
                      setRemotePassword('');
                      setStatusMsg(msg);
                    })
                    .catch((e) => {
                      const raw = e instanceof Error ? e.message : 'No se pudo conectar con backend.';
                      if (/network request failed/i.test(raw) && /^https:\/\/(localhost|127\.0\.0\.1)/i.test(targetUrl)) {
                        setErrorMsg(
                          'Error de red/TLS: el servidor local USB escucha HTTP, no HTTPS. Cambia a http://localhost:8787.',
                        );
                        return;
                      }
                      setErrorMsg(raw);
                    });
                }}
              >
                <Text style={styles.primaryBtnText}>Conectar Sesión Backend (CoDi)</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

function PermChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable style={[styles.permChip, active && styles.permChipActive]} onPress={onPress}>
      <Text style={[styles.permChipText, active && styles.permChipTextActive]}>
        {active ? '✓ ' : '✕ '}
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { padding: 14, gap: 12 },
  title: { fontSize: 18, fontWeight: '800', color: '#111827' },
  tabs: { flexDirection: 'row', gap: 6 },
  tabBtn: { flex: 1, paddingVertical: 8, borderRadius: 6, backgroundColor: '#E5E7EB', alignItems: 'center' },
  tabBtnActive: { backgroundColor: '#111827' },
  tabText: { fontSize: 12, fontWeight: '700', color: '#374151' },
  tabTextActive: { color: '#FFFFFF' },
  card: { backgroundColor: '#FFFFFF', borderRadius: 10, padding: 12, gap: 8, borderWidth: 1, borderColor: '#E5E7EB' },
  cardTitle: { fontSize: 14, fontWeight: '800', color: '#111827' },
  label: { fontSize: 12, fontWeight: '700', color: '#374151' },
  input: { color: '#111827',  borderWidth: 1, borderColor: '#D1D5DB', borderRadius: 8, padding: 10, backgroundColor: '#F9FAFB' },
  permGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  permChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#D1D5DB',
  },
  permChipActive: { backgroundColor: '#DCFCE7', borderColor: '#16A34A' },
  permChipText: { fontSize: 11, fontWeight: '700', color: '#4B5563' },
  permChipTextActive: { color: '#166534' },
  primaryBtn: { backgroundColor: '#059669', padding: 11, borderRadius: 8, alignItems: 'center' },
  primaryBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  empName: { fontSize: 14, fontWeight: '700', color: '#111827' },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4, fontSize: 11, fontWeight: '800', overflow: 'hidden' },
  badgeOwner: { backgroundColor: '#DBEAFE', color: '#1E40AF' },
  badgeCashier: { backgroundColor: '#FEF3C7', color: '#92400E' },
  meta: { fontSize: 12, color: '#374151' },
  metaSmall: { fontSize: 11, color: '#6B7280' },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  smallBtn: { backgroundColor: '#374151', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  warnBtn: { backgroundColor: '#B91C1C' },
  okBtn: { backgroundColor: '#047857' },
  smallBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 11 },
  resetBox: { marginTop: 6, gap: 6, borderTopWidth: 1, borderTopColor: '#E5E7EB', paddingTop: 8 },
  auditRow: { borderTopWidth: 1, borderTopColor: '#F3F4F6', paddingTop: 8, gap: 2 },
  auditEvent: { fontSize: 12, fontWeight: '800', color: '#1F2937' },
  okBox: { backgroundColor: '#DCFCE7', padding: 10, borderRadius: 8, borderWidth: 1, borderColor: '#16A34A' },
  okText: { color: '#166534', fontWeight: '700', fontSize: 12 },
  errBox: { backgroundColor: '#FEE2E2', padding: 10, borderRadius: 8, borderWidth: 1, borderColor: '#EF4444' },
  errText: { color: '#991B1B', fontWeight: '700', fontSize: 12 },
  deniedBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 8 },
  deniedTitle: { fontSize: 18, fontWeight: '800', color: '#991B1B' },
  deniedText: { fontSize: 13, color: '#4B5563', textAlign: 'center' },
});
