import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiClientError, MerchantApiClient } from '../services/apiClient';
import type { PersistedAuthSession } from '../security/androidVaultStorage';

export interface AuthScreenProps {
  apiBaseUrl: string;
  onChangeApiBaseUrl: (url: string) => void;
  defaultStoreId: string;
  defaultStoreName: string;
  deviceId: string;
  isDemoMode: boolean;
  initialNotice?: string | null;
  onAuthenticated: (session: PersistedAuthSession) => Promise<void>;
}

export function AuthScreen({
  apiBaseUrl,
  onChangeApiBaseUrl,
  defaultStoreId,
  defaultStoreName,
  deviceId,
  isDemoMode,
  initialNotice,
  onAuthenticated,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'LOGIN' | 'REGISTER'>('LOGIN');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [storeName, setStoreName] = useState(defaultStoreName);
  const [ownerName, setOwnerName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(initialNotice ?? null);

  const handleSubmit = async () => {
    if (loading) return;
    setError(null);
    const cleanEmail = email.trim().toLowerCase();
    const cleanUrl = apiBaseUrl.trim().replace(/\/$/, '');

    if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://')) {
      setError('Ingresa una URL de servidor válida (http:// o https://).');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Ingresa un correo electrónico válido.');
      return;
    }
    if (!password) {
      setError('Ingresa tu contraseña.');
      return;
    }

    if (mode === 'REGISTER') {
      if (password.length < 12) {
        setError('La contraseña debe tener al menos 12 caracteres (mayúscula, minúscula, número y símbolo).');
        return;
      }
      if (password !== confirmPassword) {
        setError('Las contraseñas no coinciden.');
        return;
      }
      if (!storeName.trim()) {
        setError('Ingresa el nombre del comercio.');
        return;
      }
    }

    setLoading(true);
    try {
      const client = new MerchantApiClient(cleanUrl, null);
      if (mode === 'REGISTER') {
        await client.registerFirstOwner({
          storeId: defaultStoreId,
          storeName: storeName.trim(),
          ownerName: ownerName.trim() || undefined,
          primaryDeviceId: deviceId,
          email: cleanEmail,
          password,
        });
      }
      const loginRes = await client.login(cleanEmail, password);
      const session: PersistedAuthSession = {
        token: loginRes.token,
        sessionId: loginRes.sessionId,
        userId: loginRes.userId,
        email: loginRes.email,
        role: loginRes.role,
        storeId: loginRes.storeId,
        expSec: loginRes.expSec,
        apiBaseUrl: cleanUrl,
      };
      setPassword('');
      setConfirmPassword('');
      await onAuthenticated(session);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(`No se pudo conectar con el servidor (${err.message}).`);
      } else {
        setError('Error inesperado al autenticar.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>
        {mode === 'REGISTER' ? 'Registrar Primer OWNER' : 'Acceso a Merchant OS'}
      </Text>
      <Text style={styles.subtitle}>
        {isDemoMode
          ? 'Autenticación aislada contra servidor para Tienda Demo. Sin cuentas predeterminadas.'
          : 'Inicia sesión con tu correo y contraseña o registra la primera cuenta OWNER del comercio.'}
      </Text>

      <View style={styles.modeRow}>
        <Pressable
          style={[styles.modeBtn, mode === 'LOGIN' && styles.modeBtnActive]}
          onPress={() => {
            setMode('LOGIN');
            setError(null);
          }}
        >
          <Text style={[styles.modeBtnText, mode === 'LOGIN' && styles.modeBtnTextActive]}>
            Iniciar sesión
          </Text>
        </Pressable>
        <Pressable
          style={[styles.modeBtn, mode === 'REGISTER' && styles.modeBtnActive]}
          onPress={() => {
            setMode('REGISTER');
            setError(null);
          }}
        >
          <Text style={[styles.modeBtnText, mode === 'REGISTER' && styles.modeBtnTextActive]}>
            Registrar OWNER
          </Text>
        </Pressable>
      </View>

      <Text style={styles.label}>Servidor API</Text>
      <TextInput placeholderTextColor="#6B7280"
        style={styles.input}
        placeholder="http://127.0.0.1:8787"
        value={apiBaseUrl}
        onChangeText={onChangeApiBaseUrl}
        autoCapitalize="none"
        editable={!loading}
      />

      {mode === 'REGISTER' ? (
        <>
          <Text style={styles.label}>Nombre del comercio</Text>
          <TextInput placeholderTextColor="#6B7280"
            style={styles.input}
            placeholder="Ej. Abarrotes La Estrella"
            value={storeName}
            onChangeText={setStoreName}
            editable={!loading}
          />
          <Text style={styles.label}>Nombre del propietario (opcional)</Text>
          <TextInput placeholderTextColor="#6B7280"
            style={styles.input}
            placeholder="Ej. María López"
            value={ownerName}
            onChangeText={setOwnerName}
            editable={!loading}
          />
        </>
      ) : null}

      <Text style={styles.label}>Correo electrónico</Text>
      <TextInput placeholderTextColor="#6B7280"
        style={styles.input}
        placeholder="dueno@comercio.mx"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        keyboardType="email-address"
        editable={!loading}
      />

      <Text style={styles.label}>Contraseña</Text>
      <TextInput placeholderTextColor="#6B7280"
        style={styles.input}
        placeholder={mode === 'REGISTER' ? 'Mín. 12 caracteres (Mayús, minús, # y símbolo)' : 'Tu contraseña'}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        editable={!loading}
      />

      {mode === 'REGISTER' ? (
        <>
          <Text style={styles.label}>Confirmar contraseña</Text>
          <TextInput placeholderTextColor="#6B7280"
            style={styles.input}
            placeholder="Repite tu contraseña"
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            secureTextEntry
            editable={!loading}
          />
        </>
      ) : null}

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <Pressable
        style={[styles.submitBtn, loading && styles.submitBtnDisabled]}
        disabled={loading}
        onPress={() => {
          void handleSubmit();
        }}
      >
        <Text style={styles.submitBtnText}>
          {loading
            ? 'Verificando...'
            : mode === 'REGISTER'
              ? 'Crear Cuenta OWNER e Iniciar'
              : 'Iniciar Sesión'}
        </Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, padding: 20, justifyContent: 'center', gap: 10, backgroundColor: '#F3F4F6' },
  title: { fontSize: 22, fontWeight: '800', color: '#111827' },
  subtitle: { fontSize: 13, color: '#4B5563', marginBottom: 4 },
  modeRow: { flexDirection: 'row', gap: 8, marginBottom: 6 },
  modeBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#E5E7EB',
    alignItems: 'center',
  },
  modeBtnActive: { backgroundColor: '#111827' },
  modeBtnText: { fontWeight: '700', color: '#374151', fontSize: 13 },
  modeBtnTextActive: { color: '#FFFFFF' },
  label: { fontSize: 12, fontWeight: '700', color: '#374151' },
  input: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    padding: 12,
    color: '#111827',
  },
  errorBox: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#EF4444',
    borderRadius: 8,
    padding: 10,
  },
  errorText: { color: '#991B1B', fontWeight: '700', fontSize: 13 },
  submitBtn: {
    backgroundColor: '#059669',
    padding: 14,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 6,
  },
  submitBtnDisabled: { backgroundColor: '#9CA3AF' },
  submitBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
});
