import React, { useCallback, useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { formatMxn, type Cents } from '../../../../packages/domain/src/mobile';
import type { CodiDisplayStatus, PeyPaymentIntentStatusDto } from '../services/apiClient';
import { QrCodeSvg } from './QrCodeSvg';

export interface ActiveCodiCharge {
  paymentIntentId: string;
  codiQrId: string | null;
  saleId: string;
  amountCents: Cents;
  concept: string;
  numRef: string | null;
  qrString: string | null;
  expiresAt: string | null;
  displayStatus: CodiDisplayStatus;
  providerTransactionId?: string | null;
  additionalPaymentCount?: number;
  additionalPaymentTotalCents?: Cents;
  reviewReason?: string | null;
  errorMessage?: string | null;
}

interface Props {
  visible: boolean;
  charge: ActiveCodiCharge | null;
  onClose: () => void;
  onRefreshStatus?: (paymentIntentId: string) => Promise<PeyPaymentIntentStatusDto>;
  onStatusChanged?: (updated: ActiveCodiCharge) => void;
}

const STATUS_META: Record<CodiDisplayStatus, { label: string; bg: string; fg: string; subtitle: string }> = {
  PENDING: {
    label: 'PENDIENTE',
    bg: '#DBEAFE',
    fg: '#1D4ED8',
    subtitle: 'Esperando confirmación bancaria autenticada (webhook pey). Nunca se marca pagado localmente.',
  },
  PAID: {
    label: 'PAGADO',
    bg: '#D1FAE5',
    fg: '#047857',
    subtitle: 'Pago confirmado mediante webhook verificado de pey y conciliado con la venta.',
  },
  EXPIRED: {
    label: 'EXPIRADO',
    bg: '#F3F4F6',
    fg: '#4B5563',
    subtitle: 'El tiempo de vigencia del código QR terminó sin confirmación de pago.',
  },
  ERROR: {
    label: 'ERROR',
    bg: '#FEE2E2',
    fg: '#B91C1C',
    subtitle: 'No se pudo completar o consultar el cobro CoDi.',
  },
  ADDITIONAL_PAYMENT_REVIEW: {
    label: 'PAGO ADICIONAL / REVISIÓN',
    bg: '#FEF3C7',
    fg: '#B45309',
    subtitle:
      'La venta ya fue liquidada, pero pey reportó uno o más pagos adicionales sobre este QR. Requiere conciliación sin duplicar la venta.',
  },
};

function formatCountdown(expiresAt: string | null, nowMs: number): string {
  if (!expiresAt) return 'Sin expiración definida';
  const expMs = Date.parse(expiresAt);
  if (!Number.isFinite(expMs)) return expiresAt;
  const diffSec = Math.floor((expMs - nowMs) / 1000);
  if (diffSec <= 0) return 'Expirado';
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s restantes`;
}

/**
 * Dedicated CoDi payment modal driven strictly by persisted backend status events.
 * Local clock countdown is purely informational and NEVER marks a sale as PAID.
 */
export function CodiChargeModal({ visible, charge, onClose, onRefreshStatus, onStatusChanged }: Props) {
  const [liveCharge, setLiveCharge] = useState<ActiveCodiCharge | null>(charge);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setLiveCharge(charge);
    setCheckError(null);
  }, [charge]);

  // Informational clock tick only (never transitions status to PAID!)
  useEffect(() => {
    if (!visible) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [visible]);

  const handleRefresh = useCallback(async () => {
    if (!liveCharge?.paymentIntentId || !onRefreshStatus) return;
    setChecking(true);
    setCheckError(null);
    try {
      const dto = await onRefreshStatus(liveCharge.paymentIntentId);
      setLiveCharge((prev) => {
        if (!prev) return prev;
        const next: ActiveCodiCharge = {
          ...prev,
          codiQrId: dto.codiQrId ?? prev.codiQrId,
          numRef: dto.numRef ?? prev.numRef,
          concept: dto.concept || prev.concept,
          qrString: dto.qrString ?? prev.qrString,
          expiresAt: dto.expiresAt ?? prev.expiresAt,
          displayStatus: dto.displayStatus,
          providerTransactionId: dto.providerTransactionId,
          additionalPaymentCount: dto.additionalPaymentCount,
          additionalPaymentTotalCents: dto.additionalPaymentTotalCents,
          reviewReason: dto.reviewReason,
        };
        if (next.displayStatus !== prev.displayStatus && onStatusChanged) {
          onStatusChanged(next);
        }
        return next;
      });
    } catch (err) {
      setCheckError(err instanceof Error ? err.message : 'No se pudo consultar el servidor');
    } finally {
      setChecking(false);
    }
  }, [liveCharge?.paymentIntentId, onRefreshStatus, onStatusChanged]);

  // Safe background status lookup while modal is visible and still PENDING (3s interval for responsive demo)
  useEffect(() => {
    if (!visible || !onRefreshStatus || !liveCharge?.paymentIntentId) return;
    if (liveCharge.paymentIntentId.startsWith('pi_off_')) return;
    if (liveCharge.displayStatus !== 'PENDING') return;
    const id = setInterval(() => {
      void handleRefresh();
    }, 3000);
    return () => clearInterval(id);
  }, [visible, onRefreshStatus, liveCharge?.paymentIntentId, liveCharge?.displayStatus, handleRefresh]);

  if (!liveCharge) return null;

  const badge = STATUS_META[liveCharge.displayStatus];

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={onClose}>
      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        <Text style={styles.title}>Cobro CoDi® (pey)</Text>

        <View style={[styles.statusBanner, { backgroundColor: badge.bg }]}>
          <Text style={[styles.statusLabel, { color: badge.fg }]}>{badge.label}</Text>
          <Text style={[styles.statusSub, { color: badge.fg }]}>{badge.subtitle}</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.amount}>{formatMxn(liveCharge.amountCents)}</Text>
          <Text style={styles.concept}>{liveCharge.concept}</Text>

          {liveCharge.qrString ? (
            <View style={styles.qrCenter}>
              <QrCodeSvg value={liveCharge.qrString} size={260} />
            </View>
          ) : (
            <View style={styles.noQrBox}>
              <Text style={styles.noQrText}>
                Sin código QR emitido (cobro guardado como pendiente o con error).
              </Text>
            </View>
          )}

          <DetailRow label="Referencia numérica" value={liveCharge.numRef ?? 'Pendiente'} />
          <DetailRow label="ID de cobro" value={liveCharge.paymentIntentId} />
          {liveCharge.codiQrId ? <DetailRow label="ID QR CoDi (pey)" value={liveCharge.codiQrId} /> : null}
          <DetailRow label="Expiración" value={formatCountdown(liveCharge.expiresAt, nowMs)} />
          {liveCharge.providerTransactionId ? (
            <DetailRow label="Transacción verificada" value={liveCharge.providerTransactionId} />
          ) : null}
        </View>

        {liveCharge.displayStatus === 'ADDITIONAL_PAYMENT_REVIEW' ? (
          <View style={styles.reviewCard}>
            <Text style={styles.reviewTitle}>Conciliación requerida: Pago adicional detectado</Text>
            <Text style={styles.reviewText}>
              Pagos extra recibidos: {liveCharge.additionalPaymentCount ?? 1} · Total adicional:{' '}
              {formatMxn(liveCharge.additionalPaymentTotalCents ?? 0)}
            </Text>
            {liveCharge.reviewReason ? <Text style={styles.reviewText}>{liveCharge.reviewReason}</Text> : null}
          </View>
        ) : null}

        {liveCharge.errorMessage || checkError ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{liveCharge.errorMessage ?? checkError}</Text>
          </View>
        ) : null}

        {onRefreshStatus && liveCharge.paymentIntentId && !liveCharge.paymentIntentId.startsWith('pi_off_') ? (
          <Pressable
            style={[styles.primaryBtn, checking && styles.disabledBtn]}
            disabled={checking}
            onPress={() => void handleRefresh()}
          >
            <Text style={styles.btnText}>
              {checking ? 'Consultando servidor...' : 'Consultar estado en servidor'}
            </Text>
          </Pressable>
        ) : null}

        <Pressable style={styles.secondaryBtn} onPress={onClose}>
          <Text style={styles.btnText}>Cerrar pantalla CoDi</Text>
        </Pressable>
      </ScrollView>
    </Modal>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue} selectable>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F3F4F6' },
  content: { padding: 20, gap: 14 },
  title: { fontSize: 22, fontWeight: '800', color: '#111827', textAlign: 'center' },
  statusBanner: { padding: 14, borderRadius: 12, gap: 4 },
  statusLabel: { fontSize: 16, fontWeight: '900', letterSpacing: 0.5 },
  statusSub: { fontSize: 12, fontWeight: '600' },
  card: { backgroundColor: '#FFFFFF', borderRadius: 14, padding: 16, gap: 10 },
  amount: { fontSize: 28, fontWeight: '900', color: '#111827', textAlign: 'center' },
  concept: { fontSize: 14, color: '#4B5563', textAlign: 'center', fontWeight: '600' },
  qrCenter: { alignItems: 'center', paddingVertical: 8 },
  noQrBox: { backgroundColor: '#F9FAFB', borderRadius: 10, padding: 16, borderWidth: 1, borderColor: '#E5E7EB' },
  noQrText: { color: '#4B5563', textAlign: 'center', fontSize: 13 },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
    paddingTop: 8,
  },
  detailLabel: { fontSize: 12, color: '#6B7280', fontWeight: '600' },
  detailValue: { fontSize: 12, color: '#111827', fontWeight: '700', flexShrink: 1, textAlign: 'right' },
  reviewCard: { backgroundColor: '#FFFBEB', borderColor: '#F59E0B', borderWidth: 1, borderRadius: 12, padding: 14, gap: 6 },
  reviewTitle: { fontSize: 14, fontWeight: '800', color: '#92400E' },
  reviewText: { fontSize: 12, color: '#78350F' },
  errorCard: { backgroundColor: '#FEF2F2', borderColor: '#EF4444', borderWidth: 1, borderRadius: 12, padding: 12 },
  errorText: { fontSize: 12, color: '#991B1B', fontWeight: '700' },
  primaryBtn: { backgroundColor: '#2563EB', padding: 14, borderRadius: 10, alignItems: 'center' },
  disabledBtn: { backgroundColor: '#93C5FD' },
  secondaryBtn: { backgroundColor: '#111827', padding: 14, borderRadius: 10, alignItems: 'center' },
  btnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 14 },
});
