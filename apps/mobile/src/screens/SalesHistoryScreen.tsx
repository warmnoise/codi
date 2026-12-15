import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { formatMxn, type Cents, type QtyMilli, type SyncState } from '../../../../packages/domain/src/mobile';

export interface SaleHistoryView {
  id: string;
  kind: 'SALE' | 'RETURN';
  status: string;
  syncState: SyncState;
  totalCents: Cents;
  paidCents: Cents;
  amountDueCents: Cents;
  originalSaleId: string | null;
  createdAt: string;
  items: Array<{ id: string; productName: string; qtyMilli: QtyMilli; unitPriceCents: Cents }>;
}

interface Props {
  sales: SaleHistoryView[];
  onCancelSale: (saleId: string, ownerPin: string, reason: string) => void;
  onReturnItem: (originalSaleId: string, saleItemId: string, qtyMilli: QtyMilli, reason: string) => void;
}

export function SalesHistoryScreen({ sales, onCancelSale, onReturnItem }: Props) {
  const [ownerPin, setOwnerPin] = useState('');
  const [reason, setReason] = useState('');

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Historial, Devoluciones y Cancelaciones</Text>

      <View style={styles.card}>
        <Text style={styles.sub}>Autorización requerida para cancelar (PIN Dueño) o devolver</Text>
        <TextInput placeholderTextColor="#6B7280"
          style={styles.input}
          placeholder="PIN Dueño (4-6 dígitos)"
          value={ownerPin}
          onChangeText={setOwnerPin}
          secureTextEntry
          keyboardType="number-pad"
        />
        <TextInput placeholderTextColor="#6B7280"
          style={styles.input}
          placeholder="Motivo obligatorio (ej. Error de captura / Producto defectuoso)"
          value={reason}
          onChangeText={setReason}
        />
      </View>

      {sales.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.sub}>Aún no hay ventas registradas.</Text>
        </View>
      ) : (
        sales.map((s) => (
          <View key={s.id} style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.saleTitle}>
                {s.kind === 'RETURN' ? 'DEVOLUCIÓN' : 'VENTA'} · {s.status}
              </Text>
              <Text style={styles.amount}>{formatMxn(s.totalCents)}</Text>
            </View>
            <Text style={styles.sub}>
              Sync: {s.syncState} · Cobrado: {formatMxn(s.paidCents)} · Pendiente: {formatMxn(s.amountDueCents)}
            </Text>
            {s.originalSaleId ? <Text style={styles.sub}>Vinculada a venta: {s.originalSaleId}</Text> : null}

            {s.kind === 'SALE' && s.status !== 'CANCELLED' ? (
              <View style={styles.actions}>
                <Pressable
                  style={[styles.btn, { backgroundColor: '#991B1B' }]}
                  onPress={() => {
                    try {
                      onCancelSale(s.id, ownerPin, reason || 'Cancelación en mostrador');
                    } catch (e) {
                      Alert.alert('Cancelación rechazada', e instanceof Error ? e.message : 'Error');
                    }
                  }}
                >
                  <Text style={styles.btnText}>Cancelar (PIN)</Text>
                </Pressable>
                {s.items[0] ? (
                  <Pressable
                    style={[styles.btn, { backgroundColor: '#B45309' }]}
                    onPress={() => {
                      try {
                        onReturnItem(s.id, s.items[0]!.id, s.items[0]!.qtyMilli, reason || 'Devolución cliente');
                      } catch (e) {
                        Alert.alert('Devolución rechazada', e instanceof Error ? e.message : 'Error');
                      }
                    }}
                  >
                    <Text style={styles.btnText}>Devolver 1er Artículo</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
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
  card: { backgroundColor: '#FFFFFF', padding: 14, borderRadius: 12, gap: 6 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between' },
  saleTitle: { fontSize: 14, fontWeight: '800', color: '#111827' },
  amount: { fontSize: 15, fontWeight: '800', color: '#059669' },
  sub: { fontSize: 12, color: '#6B7280' },
  input: { color: '#111827',  borderWidth: 1, borderColor: '#D1D5DB', borderRadius: 8, padding: 10 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 6 },
  btn: { flex: 1, padding: 10, borderRadius: 8, alignItems: 'center' },
  btnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12 },
});
