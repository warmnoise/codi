import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  LocalAuthError,
  type LocalEmployeeAccount,
  type LocalSession,
} from '../../../../packages/domain/src/mobile';

export interface LocalLoginScreenProps {
  storeName: string;
  accounts: LocalEmployeeAccount[];
  notice?: string | null;
  onLogin: (username: string, pin: string) => LocalSession;
  onLockVault: () => void;
}

export function LocalLoginScreen({
  storeName,
  accounts,
  notice,
  onLogin,
  onLockVault,
}: LocalLoginScreenProps) {
  const [selectedUsername, setSelectedUsername] = useState<string>(accounts[0]?.username ?? '');
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(notice ?? null);

  const handleSubmit = async () => {
    if (submitting) return;
    setError(null);
    const cleanUser = selectedUsername.trim().toLowerCase();
    if (!cleanUser) {
      setError('Selecciona o escribe tu usuario local.');
      return;
    }
    if (!/^\d{4,6}$/.test(pin)) {
      setError('Ingresa tu PIN local de 4 a 6 dígitos.');
      return;
    }
    setSubmitting(true);
    try {
      // Yield one frame so loading state renders before 100k-round PBKDF2 verification
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
      onLogin(cleanUser, pin);
      setPin('');
    } catch (err) {
      if (err instanceof LocalAuthError || err instanceof Error) {
        setError(err.message);
      } else {
        setError('No se pudo validar tu PIN local.');
      }
      setPin('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>{storeName}</Text>
      <Text style={styles.subtitle}>
        Inicio de sesión local (100% offline sobre SQLCipher — sin internet ni servidor requerido).
      </Text>

      {accounts.length > 0 ? (
        <View style={styles.card}>
          <Text style={styles.label}>Selecciona tu cuenta local</Text>
          <View style={styles.accountGrid}>
            {accounts.map((acc) => {
              const selected = selectedUsername.trim().toLowerCase() === acc.username;
              return (
                <Pressable
                  key={acc.employeeId}
                  style={[
                    styles.accountChip,
                    selected && styles.accountChipSelected,
                    !acc.active && styles.accountChipDisabled,
                  ]}
                  onPress={() => {
                    setSelectedUsername(acc.username);
                    setError(null);
                  }}
                >
                  <Text style={[styles.accountName, selected && styles.accountNameSelected]}>
                    {acc.fullName}
                  </Text>
                  <Text style={[styles.accountMeta, selected && styles.accountMetaSelected]}>
                    @{acc.username} · {acc.role}
                    {!acc.active ? ' · INACTIVA' : acc.isLocked ? ' · BLOQUEADA' : ''}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.label}>Usuario local</Text>
        <TextInput placeholderTextColor="#6B7280"
          style={styles.input}
          placeholder="ej. dueno o cajero1"
          value={selectedUsername}
          onChangeText={setSelectedUsername}
          autoCapitalize="none"
          editable={!submitting}
        />

        <Text style={styles.label}>PIN local (4-6 dígitos)</Text>
        <TextInput placeholderTextColor="#6B7280"
          style={styles.input}
          placeholder="••••"
          value={pin}
          onChangeText={setPin}
          secureTextEntry
          keyboardType="number-pad"
          maxLength={6}
          editable={!submitting}
        />

        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        <Pressable
          style={[styles.primaryBtn, submitting && styles.btnDisabled]}
          disabled={submitting}
          onPress={() => void handleSubmit()}
        >
          <Text style={styles.primaryBtnText}>
            {submitting ? 'Verificando PIN...' : 'Entrar al Punto de Venta'}
          </Text>
        </Pressable>
      </View>

      <Pressable style={styles.lockBtn} disabled={submitting} onPress={onLockVault}>
        <Text style={styles.lockBtnText}>Bloquear Bóveda SQLCipher</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, padding: 20, justifyContent: 'center', gap: 14, backgroundColor: '#F3F4F6' },
  title: { fontSize: 22, fontWeight: '800', color: '#111827' },
  subtitle: { fontSize: 13, color: '#4B5563' },
  card: { backgroundColor: '#FFFFFF', borderRadius: 12, padding: 14, gap: 8, borderWidth: 1, borderColor: '#E5E7EB' },
  label: { fontSize: 12, fontWeight: '700', color: '#374151' },
  accountGrid: { gap: 8 },
  accountChip: {
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#D1D5DB',
    backgroundColor: '#F9FAFB',
  },
  accountChipSelected: { borderColor: '#059669', backgroundColor: '#ECFDF5' },
  accountChipDisabled: { opacity: 0.6 },
  accountName: { fontSize: 14, fontWeight: '700', color: '#111827' },
  accountNameSelected: { color: '#065F46' },
  accountMeta: { fontSize: 11, color: '#6B7280' },
  accountMetaSelected: { color: '#047857', fontWeight: '600' },
  input: {
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    padding: 12,
    backgroundColor: '#FFFFFF',
    color: '#111827',
    fontSize: 15,
  },
  errorBox: { backgroundColor: '#FEE2E2', borderWidth: 1, borderColor: '#EF4444', borderRadius: 8, padding: 10 },
  errorText: { color: '#991B1B', fontWeight: '700', fontSize: 12 },
  primaryBtn: { backgroundColor: '#059669', padding: 14, borderRadius: 10, alignItems: 'center', marginTop: 4 },
  btnDisabled: { backgroundColor: '#9CA3AF' },
  primaryBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
  lockBtn: { padding: 10, alignItems: 'center' },
  lockBtnText: { color: '#4B5563', fontWeight: '700', fontSize: 13 },
});
