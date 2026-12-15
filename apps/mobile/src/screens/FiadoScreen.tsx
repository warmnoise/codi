import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { formatMxn, parseMxnStringToCents, type Cents } from '../../../../packages/domain/src/mobile.ts';
import { buildWhatsAppFiadoReminderUrl, openWhatsAppDeepLink } from '../services/whatsapp';

export interface FiadoListItem {
  receivableId: string;
  customerName: string;
  customerPhone: string;
  balanceCents: Cents;
  status: string;
}

interface Props {
  storeName: string;
  items: FiadoListItem[];
  onAddCustomer: (input: { fullName: string; phone: string; creditLimitCents: Cents }) => void;
  onApplyCashAbono: (receivableId: string, amountCents: Cents) => void;
  onGeneratePaymentLink: (receivableId: string, balanceCents: Cents) => Promise<string | null>;
}

export function FiadoScreen({
  storeName,
  items,
  onAddCustomer,
  onApplyCashAbono,
  onGeneratePaymentLink,
}: Props) {
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custLimit, setCustLimit] = useState('');
  const [partialText, setPartialText] = useState('');

  const handleWhatsApp = async (item: FiadoListItem) => {
    let paymentUrl: string | null = null;
    try {
      paymentUrl = await onGeneratePaymentLink(item.receivableId, item.balanceCents);
    } catch {
      // Offline fallback: zero-cost reminder without pey link
    }
    const url = buildWhatsAppFiadoReminderUrl({
      phoneMexico10Digits: item.customerPhone,
      customerName: item.customerName,
      storeName,
      balanceCents: item.balanceCents,
      paymentUrl,
    });
    const opened = await openWhatsAppDeepLink(url);
    if (!opened) {
      Alert.alert('WhatsApp no disponible', url);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Libreta de Fiado (Crédito del Comercio)</Text>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Registrar Cliente de Fiado</Text>
        <TextInput placeholderTextColor="#6B7280" style={styles.input} placeholder="Nombre completo" value={custName} onChangeText={setCustName} />
        <TextInput placeholderTextColor="#6B7280" style={styles.input} placeholder="Teléfono 10 dígitos" value={custPhone} onChangeText={setCustPhone} keyboardType="phone-pad" />
        <TextInput placeholderTextColor="#6B7280" style={styles.input} placeholder="Límite crédito MXN (ej. 2000.00)" value={custLimit} onChangeText={setCustLimit} keyboardType="decimal-pad" />
        <Pressable
          style={[styles.btn, { backgroundColor: '#111827' }]}
          onPress={() => {
            if (!custName.trim() || !custPhone.trim()) {
              Alert.alert('Datos requeridos', 'Ingresa nombre y teléfono del cliente.');
              return;
            }
            try {
              onAddCustomer({
                fullName: custName.trim(),
                phone: custPhone.trim(),
                creditLimitCents: custLimit.trim() ? parseMxnStringToCents(custLimit) : 0,
              });
              setCustName('');
              setCustPhone('');
              setCustLimit('');
            } catch {
              Alert.alert('Límite inválido', 'Usa formato MXN válido.');
            }
          }}
        >
          <Text style={styles.btnText}>+ Guardar Cliente</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.sub}>Abono parcial opcional (dejar vacío para liquidar saldo total)</Text>
        <TextInput placeholderTextColor="#6B7280"
          style={styles.input}
          placeholder="Monto abono parcial MXN (opcional)"
          value={partialText}
          onChangeText={setPartialText}
          keyboardType="decimal-pad"
        />
      </View>

      {items.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.empty}>Sin saldos de fiado pendientes.</Text>
        </View>
      ) : (
        items.map((item) => (
          <View key={item.receivableId} style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.name}>{item.customerName}</Text>
              <Text style={styles.balance}>{formatMxn(item.balanceCents)}</Text>
            </View>
            <Text style={styles.sub}>Tel: {item.customerPhone} · Estado: {item.status}</Text>
            <View style={styles.actions}>
              <Pressable
                style={[styles.btn, { backgroundColor: '#059669' }]}
                onPress={() => {
                  try {
                    const amt = partialText.trim() ? parseMxnStringToCents(partialText) : item.balanceCents;
                    onApplyCashAbono(item.receivableId, amt);
                    setPartialText('');
                  } catch (e) {
                    Alert.alert('Error en abono', e instanceof Error ? e.message : 'Monto inválido');
                  }
                }}
              >
                <Text style={styles.btnText}>Abonar / Liquidar</Text>
              </Pressable>
              <Pressable
                style={[styles.btn, { backgroundColor: '#16A34A' }]}
                onPress={() => void handleWhatsApp(item)}
              >
                <Text style={styles.btnText}>Cobrar WhatsApp</Text>
              </Pressable>
            </View>
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F3F4F6' },
  content: { padding: 16, gap: 12 },
  title: { fontSize: 20, fontWeight: '800', color: '#111827' },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#111827' },
  card: { backgroundColor: '#FFFFFF', padding: 14, borderRadius: 12, gap: 8 },
  input: { color: '#111827',  borderWidth: 1, borderColor: '#D1D5DB', borderRadius: 8, padding: 10 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between' },
  name: { fontSize: 16, fontWeight: '700', color: '#111827' },
  balance: { fontSize: 16, fontWeight: '800', color: '#DC2626' },
  sub: { fontSize: 12, color: '#6B7280' },
  empty: { color: '#6B7280', textAlign: 'center', padding: 16 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 4 },
  btn: { flex: 1, padding: 10, borderRadius: 8, alignItems: 'center' },
  btnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
});
