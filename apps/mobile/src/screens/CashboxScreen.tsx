import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  formatMxn,
  parseMxnStringToCents,
  type Cents,
  type FinancialSummary,
} from '../../../../packages/domain/src/mobile';
import { buildAccountantSummaryCsv } from '../services/csvExport';

interface Props {
  storeName: string;
  activeCashSessionId: string | null;
  summary: FinancialSummary;
  cashMovements?: Array<{
    id: string;
    type: string;
    amountCents: Cents;
    reason: string;
    createdAt: string;
  }>;
  onOpenCashbox: (openingFloatCents: Cents) => void;
  onRecordCashEntry?: (amountCents: Cents, reason: string) => void;
  onRecordExpense: (amountCents: Cents, reason: string) => void;
  onRecordWithdrawal: (amountCents: Cents, reason: string, ownerPin: string) => void;
  onCloseCashbox: (countedCents: Cents) => void;
}

export function CashboxScreen({
  storeName,
  activeCashSessionId,
  summary,
  cashMovements = [],
  onOpenCashbox,
  onRecordCashEntry,
  onRecordExpense,
  onRecordWithdrawal,
  onCloseCashbox,
}: Props) {
  const [openingText, setOpeningText] = useState('');
  const [amountText, setAmountText] = useState('');
  const [reason, setReason] = useState('');
  const [ownerPin, setOwnerPin] = useState('');
  const [countedText, setCountedText] = useState('');

  const handleExportCsv = async () => {
    const csv = buildAccountantSummaryCsv({
      storeName,
      periodLabel: new Date().toISOString().slice(0, 7),
      summary,
    });
    await Share.share({ message: csv, title: `Resumen Contable ${storeName}` });
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Caja y Finanzas Reales</Text>

      {!activeCashSessionId ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Caja Cerrada — Abrir Nueva Sesión</Text>
          <TextInput
            style={styles.input}
            placeholderTextColor="#6B7280"
            placeholder="Fondo inicial MXN (ej. 500.00)"
            value={openingText}
            onChangeText={setOpeningText}
            keyboardType="decimal-pad"
          />
          <Pressable
            style={[styles.btn, { backgroundColor: '#059669' }]}
            onPress={() => {
              try {
                onOpenCashbox(openingText.trim() ? parseMxnStringToCents(openingText) : 0);
                setOpeningText('');
              } catch (e) {
                Alert.alert('Error', e instanceof Error ? e.message : 'Fondo inválido');
              }
            }}
          >
            <Text style={styles.btnText}>Abrir Caja</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.card}>
        <MetricRow label="Ventas Netas" value={formatMxn(summary.netSalesCents)} />
        <MetricRow label="Cobros Efectivos (Caja + Digital)" value={formatMxn(summary.collectionsCents)} />
        <MetricRow label="Cuentas por Cobrar (Fiado)" value={formatMxn(summary.openReceivablesCents)} />
        <MetricRow label="Costo Mercancía (COGS)" value={formatMxn(summary.cogsCents)} />
        <MetricRow label="Ingresos sin Costo Conocido" value={formatMxn(summary.unknownCostRevenueCents)} />
        <MetricRow label="Gastos Operativos" value={formatMxn(summary.operatingExpensesCents)} />
        <MetricRow label="Retiros de Efectivo (No Gasto)" value={formatMxn(summary.cashWithdrawalsCents)} />
        <MetricRow label="Utilidad Operativa Estimada" value={formatMxn(summary.estimatedNetOperatingProfitCents)} bold />
        <MetricRow label="Efectivo Esperado en Caja" value={formatMxn(summary.expectedCashInDrawerCents)} bold />

        <Pressable style={styles.exportBtn} onPress={() => void handleExportCsv()}>
          <Text style={styles.btnText}>Exportar CSV Mensual para Contador</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Registrar Entrada, Gasto o Retiro (PIN Dueño)</Text>
        <TextInput style={styles.input} placeholderTextColor="#6B7280" placeholder="Monto MXN (ej. 150.00)" value={amountText} onChangeText={setAmountText} keyboardType="decimal-pad" />
        <TextInput style={styles.input} placeholderTextColor="#6B7280" placeholder="Motivo obligatorio" value={reason} onChangeText={setReason} />
        <TextInput style={styles.input} placeholderTextColor="#6B7280" placeholder="PIN Dueño (solo para Retiros)" value={ownerPin} onChangeText={setOwnerPin} secureTextEntry keyboardType="number-pad" />
        <View style={styles.row}>
          {onRecordCashEntry ? (
            <Pressable
              style={[styles.btn, { backgroundColor: '#047857' }]}
              onPress={() => {
                try {
                  onRecordCashEntry(parseMxnStringToCents(amountText), reason);
                  setAmountText('');
                  setReason('');
                } catch (e) {
                  Alert.alert('Error', e instanceof Error ? e.message : 'Datos inválidos');
                }
              }}
            >
              <Text style={styles.btnText}>Entrada</Text>
            </Pressable>
          ) : null}
          <Pressable
            style={[styles.btn, { backgroundColor: '#B45309' }]}
            onPress={() => {
              try {
                onRecordExpense(parseMxnStringToCents(amountText), reason);
                setAmountText('');
                setReason('');
              } catch (e) {
                Alert.alert('Error', e instanceof Error ? e.message : 'Datos inválidos');
              }
            }}
          >
            <Text style={styles.btnText}>Gasto</Text>
          </Pressable>
          <Pressable
            style={[styles.btn, { backgroundColor: '#7C2D12' }]}
            onPress={() => {
              try {
                onRecordWithdrawal(parseMxnStringToCents(amountText), reason, ownerPin);
                setAmountText('');
                setReason('');
                setOwnerPin('');
              } catch (e) {
                Alert.alert('Error', e instanceof Error ? e.message : 'PIN o datos inválidos');
              }
            }}
          >
            <Text style={styles.btnText}>Retiro (PIN)</Text>
          </Pressable>
        </View>
      </View>

      {cashMovements.length > 0 ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Movimientos Recientes de Caja ({cashMovements.length})</Text>
          {cashMovements.slice(0, 10).map((m) => (
            <View key={m.id} style={styles.metricRow}>
              <Text style={styles.metricLabel} numberOfLines={1}>
                {m.type} · {m.reason}
              </Text>
              <Text style={[styles.metricValue, { color: m.amountCents >= 0 ? '#047857' : '#B91C1C', fontWeight: '700' }]}>
                {m.amountCents >= 0 ? `+${formatMxn(m.amountCents)}` : `-${formatMxn(Math.abs(m.amountCents))}`}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Cierre de Caja</Text>
        <TextInput style={styles.input} placeholderTextColor="#6B7280" placeholder="Efectivo contado físico (MXN)" value={countedText} onChangeText={setCountedText} keyboardType="decimal-pad" />
        <Pressable
          style={[styles.btn, { backgroundColor: '#111827' }]}
          onPress={() => {
            try {
              onCloseCashbox(parseMxnStringToCents(countedText));
              setCountedText('');
            } catch (e) {
              Alert.alert('Error', e instanceof Error ? e.message : 'Monto inválido');
            }
          }}
        >
          <Text style={styles.btnText}>Cerrar Caja y Calcular Diferencia</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

function MetricRow({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <View style={styles.metricRow}>
      <Text style={[styles.metricLabel, bold && styles.bold]}>{label}</Text>
      <Text style={[styles.metricValue, bold && styles.bold]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F3F4F6' },
  content: { padding: 16, gap: 12 },
  title: { fontSize: 20, fontWeight: '800', color: '#111827' },
  card: { backgroundColor: '#FFFFFF', padding: 14, borderRadius: 12, gap: 8 },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#111827' },
  metricRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
  metricLabel: { color: '#374151', fontSize: 13 },
  metricValue: { color: '#111827', fontSize: 13 },
  bold: { fontWeight: '800', fontSize: 14 },
  input: {
    color: '#111827',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    padding: 10,
  },
  row: { flexDirection: 'row', gap: 10 },
  btn: { flex: 1, padding: 12, borderRadius: 8, alignItems: 'center' },
  exportBtn: { marginTop: 8, backgroundColor: '#047857', padding: 12, borderRadius: 8, alignItems: 'center' },
  btnText: { color: '#FFFFFF', fontWeight: '700' },
});
