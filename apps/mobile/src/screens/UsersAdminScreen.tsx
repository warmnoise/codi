import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  ApiClientError,
  type AdminAuditLogDto,
  type ManagedSessionDto,
  type ManagedUserDto,
  type MerchantApiClient,
} from '../services/apiClient';

export interface UsersAdminScreenProps {
  apiClient: MerchantApiClient;
  storeId: string;
  currentUserId: string;
  currentRole: 'OWNER' | 'CASHIER';
}

type SectionTab = 'USERS' | 'SESSIONS' | 'AUDIT';

export function UsersAdminScreen({
  apiClient,
  storeId,
  currentUserId,
  currentRole,
}: UsersAdminScreenProps) {
  const [section, setSection] = useState<SectionTab>('USERS');
  const [users, setUsers] = useState<ManagedUserDto[]>([]);
  const [sessions, setSessions] = useState<ManagedSessionDto[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create employee form
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'CASHIER' | 'OWNER'>('CASHIER');

  // Password reset inline state
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');

  const loadAll = useCallback(async () => {
    if (currentRole !== 'OWNER') return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [u, s, a] = await Promise.all([
        apiClient.listStoreUsers(storeId),
        apiClient.listStoreSessions(storeId),
        apiClient.listAdminAuditLogs(storeId),
      ]);
      setUsers(u);
      setSessions(s);
      setAuditLogs(a);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudieron cargar los datos de usuarios.');
    } finally {
      setLoading(false);
    }
  }, [apiClient, storeId, currentRole]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Hard UI guard in addition to server-side 403 OWNER enforcement
  if (currentRole !== 'OWNER') {
    return (
      <View style={styles.deniedBox}>
        <Text style={styles.deniedTitle}>Acceso restringido</Text>
        <Text style={styles.deniedText}>
          Solo un usuario con rol OWNER puede administrar cuentas, roles, sesiones y auditoría.
        </Text>
      </View>
    );
  }

  const runAction = async (fn: () => Promise<void>, okMessage: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await fn();
      setStatusMsg(okMessage);
      await loadAll();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError || err instanceof Error
          ? err.message
          : 'Error al ejecutar la operación administrativa.',
      );
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Administración de Usuarios (OWNER)</Text>
        <Pressable style={styles.refreshBtn} onPress={() => void loadAll()}>
          <Text style={styles.refreshBtnText}>{loading ? '...' : 'Actualizar'}</Text>
        </Pressable>
      </View>

      <View style={styles.subTabs}>
        {(['USERS', 'SESSIONS', 'AUDIT'] as const).map((t) => (
          <Pressable
            key={t}
            style={[styles.subTab, section === t && styles.subTabActive]}
            onPress={() => setSection(t)}
          >
            <Text style={[styles.subTabText, section === t && styles.subTabTextActive]}>
              {t === 'USERS' ? `Usuarios (${users.length})` : t === 'SESSIONS' ? `Sesiones (${sessions.length})` : 'Auditoría'}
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

      {section === 'USERS' ? (
        <>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Alta de Empleado / Cuenta</Text>
            <TextInput placeholderTextColor="#6B7280"
              style={styles.input}
              placeholder="correo@comercio.mx"
              value={newEmail}
              onChangeText={setNewEmail}
              autoCapitalize="none"
              keyboardType="email-address"
            />
            <TextInput placeholderTextColor="#6B7280"
              style={styles.input}
              placeholder="Contraseña segura (≥12 chars, Mayús, minús, # y símbolo)"
              value={newPassword}
              onChangeText={setNewPassword}
              secureTextEntry
            />
            <View style={styles.roleRow}>
              {(['CASHIER', 'OWNER'] as const).map((r) => (
                <Pressable
                  key={r}
                  style={[styles.roleChip, newRole === r && styles.roleChipActive]}
                  onPress={() => setNewRole(r)}
                >
                  <Text style={[styles.roleChipText, newRole === r && styles.roleChipTextActive]}>
                    Rol: {r}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Pressable
              style={styles.primaryBtn}
              onPress={() =>
                void runAction(async () => {
                  await apiClient.createStoreUser(storeId, {
                    email: newEmail,
                    password: newPassword,
                    role: newRole,
                  });
                  setNewEmail('');
                  setNewPassword('');
                }, `Usuario ${newRole} creado correctamente.`)
              }
            >
              <Text style={styles.primaryBtnText}>Crear Cuenta</Text>
            </Pressable>
          </View>

          {users.map((u) => (
            <View key={u.id} style={styles.card}>
              <View style={styles.userHeader}>
                <Text style={styles.userEmail}>
                  {u.email} {u.id === currentUserId ? '(Tú)' : ''}
                </Text>
                <Text style={[styles.badge, u.role === 'OWNER' ? styles.badgeOwner : styles.badgeCashier]}>
                  {u.role}
                </Text>
              </View>
              <Text style={styles.meta}>
                Estado: {u.active ? 'ACTIVA' : 'DESACTIVADA'} · Bloqueo:{' '}
                {u.isLocked ? 'BLOQUEADA' : 'Normal'} · Fallos: {u.failedAttempts} · Sesiones activas:{' '}
                {u.activeSessionCount}
              </Text>
              <Text style={styles.metaSmall}>Alta: {u.createdAt}</Text>

              <View style={styles.actionRow}>
                <Pressable
                  style={styles.smallBtn}
                  onPress={() =>
                    void runAction(
                      () => apiClient.updateUserRole(storeId, u.id, u.role === 'OWNER' ? 'CASHIER' : 'OWNER').then(() => undefined),
                      `Rol actualizado para ${u.email}.`,
                    )
                  }
                >
                  <Text style={styles.smallBtnText}>
                    Cambiar a {u.role === 'OWNER' ? 'CASHIER' : 'OWNER'}
                  </Text>
                </Pressable>

                <Pressable
                  style={[styles.smallBtn, u.active ? styles.warnBtn : styles.okBtn]}
                  onPress={() =>
                    void runAction(
                      () => apiClient.updateUserStatus(storeId, u.id, { active: !u.active }).then(() => undefined),
                      u.active ? `Cuenta ${u.email} desactivada.` : `Cuenta ${u.email} reactivada.`,
                    )
                  }
                >
                  <Text style={styles.smallBtnText}>{u.active ? 'Desactivar' : 'Activar'}</Text>
                </Pressable>

                {u.isLocked || u.failedAttempts > 0 ? (
                  <Pressable
                    style={[styles.smallBtn, styles.okBtn]}
                    onPress={() =>
                      void runAction(
                        () => apiClient.updateUserStatus(storeId, u.id, { unlock: true }).then(() => undefined),
                        `Bloqueo limpiado para ${u.email}.`,
                      )
                    }
                  >
                    <Text style={styles.smallBtnText}>Desbloquear</Text>
                  </Pressable>
                ) : null}

                <Pressable
                  style={styles.smallBtn}
                  onPress={() => {
                    setResetTargetId(resetTargetId === u.id ? null : u.id);
                    setResetPassword('');
                  }}
                >
                  <Text style={styles.smallBtnText}>Restablecer clave</Text>
                </Pressable>
              </View>

              {resetTargetId === u.id ? (
                <View style={styles.resetBox}>
                  <TextInput placeholderTextColor="#6B7280"
                    style={styles.input}
                    placeholder="Nueva contraseña segura (≥12 caracteres)"
                    value={resetPassword}
                    onChangeText={setResetPassword}
                    secureTextEntry
                  />
                  <Pressable
                    style={styles.primaryBtn}
                    onPress={() =>
                      void runAction(async () => {
                        await apiClient.adminResetUserPassword(storeId, u.id, resetPassword);
                        setResetTargetId(null);
                        setResetPassword('');
                      }, `Contraseña restablecida y sesiones revocadas para ${u.email}.`)
                    }
                  >
                    <Text style={styles.primaryBtnText}>Confirmar Restablecimiento</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ))}
        </>
      ) : null}

      {section === 'SESSIONS' ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Sesiones Registradas</Text>
          {sessions.length === 0 ? <Text style={styles.meta}>Sin sesiones registradas.</Text> : null}
          {sessions.map((s) => (
            <View key={s.id} style={styles.listRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.userEmail}>
                  {s.email} ({s.role})
                </Text>
                <Text style={styles.metaSmall}>
                  Estado: {s.isActive ? 'ACTIVA' : s.revoked ? 'REVOCADA' : 'EXPIRADA'} · Creada: {s.createdAt}
                </Text>
              </View>
              {s.isActive ? (
                <Pressable
                  style={[styles.smallBtn, styles.warnBtn]}
                  onPress={() =>
                    void runAction(
                      () => apiClient.revokeStoreSession(storeId, s.id),
                      `Sesión revocada para ${s.email}.`,
                    )
                  }
                >
                  <Text style={styles.smallBtnText}>Revocar</Text>
                </Pressable>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {section === 'AUDIT' ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Auditoría Administrativa</Text>
          {auditLogs.length === 0 ? <Text style={styles.meta}>Sin eventos de auditoría aún.</Text> : null}
          {auditLogs.map((log) => (
            <View key={log.id} style={styles.listRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.auditAction}>{log.action}</Text>
                <Text style={styles.metaSmall}>
                  Actor: {log.actorEmail ?? log.actorUserId} → Objetivo: {log.targetEmail ?? log.targetUserId ?? '-'}
                </Text>
                <Text style={styles.metaSmall}>{log.createdAt}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 14, gap: 12 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 17, fontWeight: '800', color: '#111827', flex: 1 },
  refreshBtn: { backgroundColor: '#111827', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6 },
  refreshBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12 },
  subTabs: { flexDirection: 'row', gap: 6 },
  subTab: { flex: 1, paddingVertical: 8, borderRadius: 6, backgroundColor: '#E5E7EB', alignItems: 'center' },
  subTabActive: { backgroundColor: '#1D4ED8' },
  subTabText: { fontSize: 12, fontWeight: '700', color: '#374151' },
  subTabTextActive: { color: '#FFFFFF' },
  card: { backgroundColor: '#FFFFFF', borderRadius: 10, padding: 12, gap: 8, borderWidth: 1, borderColor: '#E5E7EB' },
  cardTitle: { fontSize: 14, fontWeight: '800', color: '#111827' },
  input: { color: '#111827',  borderWidth: 1, borderColor: '#D1D5DB', borderRadius: 8, padding: 10, backgroundColor: '#F9FAFB' },
  roleRow: { flexDirection: 'row', gap: 8 },
  roleChip: { flex: 1, padding: 8, borderRadius: 6, backgroundColor: '#E5E7EB', alignItems: 'center' },
  roleChipActive: { backgroundColor: '#111827' },
  roleChipText: { fontSize: 12, fontWeight: '700', color: '#374151' },
  roleChipTextActive: { color: '#FFFFFF' },
  primaryBtn: { backgroundColor: '#059669', padding: 11, borderRadius: 8, alignItems: 'center' },
  primaryBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  userHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  userEmail: { fontSize: 14, fontWeight: '700', color: '#111827' },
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
  resetBox: { marginTop: 8, gap: 6, borderTopWidth: 1, borderTopColor: '#E5E7EB', paddingTop: 8 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: '#F3F4F6', paddingTop: 8 },
  auditAction: { fontSize: 12, fontWeight: '800', color: '#1F2937' },
  okBox: { backgroundColor: '#DCFCE7', padding: 10, borderRadius: 8, borderWidth: 1, borderColor: '#16A34A' },
  okText: { color: '#166534', fontWeight: '700', fontSize: 12 },
  errBox: { backgroundColor: '#FEE2E2', padding: 10, borderRadius: 8, borderWidth: 1, borderColor: '#EF4444' },
  errText: { color: '#991B1B', fontWeight: '700', fontSize: 12 },
  deniedBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 8 },
  deniedTitle: { fontSize: 18, fontWeight: '800', color: '#991B1B' },
  deniedText: { fontSize: 13, color: '#4B5563', textAlign: 'center' },
});
