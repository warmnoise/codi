import React, { useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  formatMxn,
  parseMxnStringToCents,
  type Cents,
  type CreateSalePaymentLegInput,
  type PaymentMethod,
} from '../../../../packages/domain/src/mobile';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { CodiChargeModal, type ActiveCodiCharge } from '../components/CodiChargeModal';
import type { PeyPaymentIntentStatusDto } from '../services/apiClient';

export interface PosCartItem {
  localId: string;
  productId: string | null;
  name: string;
  barcode: string | null;
  qtyMilli: number;
  unitPriceCents: Cents;
}

interface PosCatalogProduct {
  id: string;
  name: string;
  barcode: string | null;
  priceCents: Cents | null;
  stockQtyMilli: number;
}

interface Props {
  products?: PosCatalogProduct[];
  customers: Array<{ id: string; fullName: string }>;
  onLookupBarcode: (barcode: string) => { id: string; name: string; priceCents: Cents | null } | null;
  onCheckout: (params: {
    items: PosCartItem[];
    payments: CreateSalePaymentLegInput[];
    customerId?: string | null;
    checkoutIdempotencyKey: string;
    saveCodiPendingOffline?: boolean;
  }) => Promise<{
    saleId?: string;
    paymentIntentId?: string;
    codiQrId?: string | null;
    numRef?: string | null;
    concept?: string;
    qrString?: string;
    qrPayload?: string;
    paymentUrl?: string;
    expiresAt?: string;
    savedPendingOffline?: boolean;
    status: string;
  }>;
  onRefreshCodiStatus?: (paymentIntentId: string) => Promise<PeyPaymentIntentStatusDto>;
}

export function PosScreen({ products = [], customers, onLookupBarcode, onCheckout, onRefreshCodiStatus }: Props) {
  const [quickName, setQuickName] = useState('Venta mostrador');
  const [quickAmountText, setQuickAmountText] = useState('');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [cart, setCart] = useState<PosCartItem[]>([]);
  const [splitLegs, setSplitLegs] = useState<CreateSalePaymentLegInput[]>([]);
  const [splitAmountText, setSplitAmountText] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [pendingStatusText, setPendingStatusText] = useState<string | null>(null);
  const [activeCodiCharge, setActiveCodiCharge] = useState<ActiveCodiCharge | null>(null);
  const [codiModalVisible, setCodiModalVisible] = useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(customers[0]?.id ?? null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const inFlightLockRef = useRef(false);
  const cartAttemptKeyRef = useRef(`attempt_${Date.now()}`);

  const totalCents = cart.reduce((acc, item) => acc + Math.round((item.unitPriceCents * item.qtyMilli) / 1000), 0);
  const assignedCents = splitLegs.reduce((acc, leg) => acc + leg.tenderedCents, 0);
  const remainingCents = Math.max(0, totalCents - assignedCents);
  const effectiveCustomerId =
    (selectedCustomerId && customers.some((c) => c.id === selectedCustomerId) ? selectedCustomerId : customers[0]?.id) ??
    null;

  const handleAddQuickItem = () => {
    try {
      const cents = parseMxnStringToCents(quickAmountText);
      if (cents <= 0) return;
      setCart((prev) => [
        ...prev,
        {
          localId: `${Date.now()}_${prev.length}`,
          productId: null,
          name: quickName.trim() || 'Artículo manual',
          barcode: null,
          qtyMilli: 1000,
          unitPriceCents: cents,
        },
      ]);
      setQuickAmountText('');
    } catch {
      Alert.alert('Monto inválido', 'Ingresa un importe válido en MXN (ej. 250.00).');
    }
  };

  const handleBarcode = (barcode: string) => {
    setScannerOpen(false);
    const found = onLookupBarcode(barcode);
    if (!found) {
      Alert.alert(
        'Producto no registrado',
        `Código ${barcode} no existe en inventario. Puedes capturarlo manualmente sin inventar costo ni precio.`,
      );
      setQuickName(`Artículo (${barcode})`);
      return;
    }
    if (found.priceCents === null) {
      Alert.alert('Precio pendiente', `${found.name} no tiene precio asignado. Captura el precio manualmente.`);
      setQuickName(found.name);
      return;
    }
    setCart((prev) => [
      ...prev,
      {
        localId: `${Date.now()}_${prev.length}`,
        productId: found.id,
        name: found.name,
        barcode,
        qtyMilli: 1000,
        unitPriceCents: found.priceCents!,
      },
    ]);
  };

  const handleAddSplitLeg = (method: PaymentMethod) => {
    if (totalCents <= 0) return;
    let amt = remainingCents;
    if (splitAmountText.trim()) {
      try {
        amt = parseMxnStringToCents(splitAmountText);
      } catch {
        Alert.alert('Monto dividido inválido', 'Usa formato MXN válido (ej. 150.00).');
        return;
      }
    }
    if (amt <= 0) return;
    setSplitLegs((prev) => [...prev, { method, tenderedCents: amt }]);
    setSplitAmountText('');
  };

  const executeCheckout = async (
    payments: CreateSalePaymentLegInput[],
    options?: { saveCodiPendingOffline?: boolean },
  ) => {
    if (totalCents <= 0 || payments.length === 0 || inFlightLockRef.current) return;
    inFlightLockRef.current = true;
    setIsSubmitting(true);
    const needsCustomer = payments.some((p) => p.method === 'FIADO');
    const codiLeg = payments.find((p) => p.method === 'CODI_QR');
    try {
      const res = await onCheckout({
        items: cart,
        payments,
        customerId: needsCustomer ? effectiveCustomerId : null,
        checkoutIdempotencyKey: cartAttemptKeyRef.current,
        saveCodiPendingOffline: options?.saveCodiPendingOffline,
      });
      const qrStr = res.qrString ?? res.qrPayload ?? null;
      if (codiLeg && (qrStr || res.savedPendingOffline)) {
        setActiveCodiCharge({
          paymentIntentId: res.paymentIntentId ?? 'pendiente',
          codiQrId: res.codiQrId ?? null,
          saleId: res.saleId ?? '',
          amountCents: codiLeg.tenderedCents,
          concept: res.concept ?? 'Cobro Merchant OS',
          numRef: res.numRef ?? null,
          qrString: qrStr,
          expiresAt: res.expiresAt ?? null,
          displayStatus: 'PENDING',
          errorMessage: res.savedPendingOffline
            ? 'Intención guardada localmente como PENDIENTE sin conexión. No marcada como pagada.'
            : null,
        });
        setCodiModalVisible(true);
        setPendingStatusText(
          res.savedPendingOffline
            ? `Intención CoDi guardada offline (PENDIENTE · Ref: ${res.paymentIntentId ?? 'local'})`
            : `CoDi PENDIENTE · Ref ${res.numRef ?? '-'} — Toca para ver QR`,
        );
      } else if (res.paymentUrl) {
        setPendingStatusText(`PENDING_PAYMENT_CONFIRMATION — Enlace pey: ${res.paymentUrl}`);
      } else {
        setPendingStatusText(null);
      }
      setCart([]);
      setSplitLegs([]);
      cartAttemptKeyRef.current = `attempt_${Date.now()}`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Verifica invariantes o conexión con pey.';
      const isOfflineNetworkErr = /network request failed|failed to fetch|timed out|abort/i.test(msg);
      if (codiLeg && !options?.saveCodiPendingOffline && isOfflineNetworkErr) {
        Alert.alert(
          'Sin conexión para emitir QR CoDi',
          `${msg}\n\nPuedes guardar la venta como intención CoDi PENDIENTE localmente (nunca se marcará pagada) o cancelar.`,
          [
            { text: 'Cancelar', style: 'cancel' },
            {
              text: 'Guardar pendiente (Offline)',
              onPress: () => {
                void executeCheckout(payments, { saveCodiPendingOffline: true });
              },
            },
          ],
        );
      } else {
        Alert.alert('No se pudo completar cobro', msg);
      }
    } finally {
      inFlightLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Punto de Venta Rápido</Text>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Buscar en Catálogo Local (Offline)</Text>
        <TextInput placeholderTextColor="#6B7280"
          style={styles.input}
          value={catalogSearch}
          onChangeText={setCatalogSearch}
          placeholder="Buscar producto por nombre o código..."
        />
        {products
          .filter((p) => {
            const q = catalogSearch.trim().toLowerCase();
            if (!q) return true;
            return p.name.toLowerCase().includes(q) || (p.barcode ?? '').toLowerCase().includes(q);
          })
          .slice(0, 6)
          .map((p) => (
            <View key={p.id} style={styles.lineRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.lineText}>
                  {p.name} ({(p.stockQtyMilli / 1000).toFixed(1)} disp.)
                </Text>
              </View>
              <Pressable
                style={[styles.smallAddBtn, p.priceCents === null && { backgroundColor: '#9CA3AF' }]}
                onPress={() => {
                  if (p.priceCents === null) {
                    Alert.alert('Sin precio', `${p.name} no tiene precio definido. Edítalo en Stock o captura manual.`);
                    return;
                  }
                  setCart((prev) => [
                    ...prev,
                    {
                      localId: `${Date.now()}_${prev.length}`,
                      productId: p.id,
                      name: p.name,
                      barcode: p.barcode,
                      qtyMilli: 1000,
                      unitPriceCents: p.priceCents!,
                    },
                  ]);
                }}
              >
                <Text style={styles.btnText}>
                  + {p.priceCents !== null ? formatMxn(p.priceCents) : 'S/P'}
                </Text>
              </Pressable>
            </View>
          ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Concepto / Artículo Manual</Text>
        <TextInput placeholderTextColor="#6B7280" style={styles.input} value={quickName} onChangeText={setQuickName} placeholder="Ej. Servicio / Producto" />
        <Text style={styles.label}>Precio (MXN)</Text>
        <TextInput placeholderTextColor="#6B7280"
          style={styles.input}
          value={quickAmountText}
          onChangeText={setQuickAmountText}
          keyboardType="decimal-pad"
          placeholder="250.00"
        />
        <View style={styles.row}>
          <Pressable style={styles.primaryBtn} onPress={handleAddQuickItem}>
            <Text style={styles.btnText}>+ Agregar</Text>
          </Pressable>
          <Pressable style={styles.secondaryBtn} onPress={() => setScannerOpen(true)}>
            <Text style={styles.btnText}>Escanear Código</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Carrito ({cart.length})</Text>
        {cart.map((item) => (
          <View key={item.localId} style={styles.lineRow}>
            <Text style={styles.lineText}>{item.name}</Text>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <Text style={styles.linePrice}>{formatMxn(item.unitPriceCents)}</Text>
              <Pressable onPress={() => setCart((prev) => prev.filter((x) => x.localId !== item.localId))}>
                <Text style={{ color: '#DC2626', fontWeight: '800' }}>✕</Text>
              </Pressable>
            </View>
          </View>
        ))}
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>TOTAL</Text>
          <Text style={styles.totalValue}>{formatMxn(totalCents)}</Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Pago Dividido (Restante: {formatMxn(remainingCents)})</Text>
        {customers.length > 0 ? (
          <View style={{ marginBottom: 4 }}>
            <Text style={styles.label}>Cliente para Fiado:</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 4 }}>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {customers.map((c) => {
                  const selected = c.id === effectiveCustomerId;
                  return (
                    <Pressable
                      key={c.id}
                      onPress={() => setSelectedCustomerId(c.id)}
                      style={[
                        styles.customerChip,
                        selected && styles.customerChipActive,
                      ]}
                    >
                      <Text style={[styles.customerChipText, selected && styles.customerChipTextActive]}>
                        {c.fullName}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
          </View>
        ) : null}
        <TextInput placeholderTextColor="#6B7280"
          style={styles.input}
          value={splitAmountText}
          onChangeText={setSplitAmountText}
          keyboardType="decimal-pad"
          placeholder={`Importe parcial o vacío para ${formatMxn(remainingCents)}`}
        />
        <View style={styles.row}>
          <Pressable style={[styles.chipBtn, { backgroundColor: '#059669' }]} onPress={() => handleAddSplitLeg('CASH')}>
            <Text style={styles.btnText}>+ Efectivo</Text>
          </Pressable>
          <Pressable style={[styles.chipBtn, { backgroundColor: '#0F766E' }]} onPress={() => handleAddSplitLeg('CARD_EXTERNAL')}>
            <Text style={styles.btnText}>+ Tarjeta</Text>
          </Pressable>
          <Pressable style={[styles.chipBtn, { backgroundColor: '#D97706' }]} onPress={() => handleAddSplitLeg('FIADO')}>
            <Text style={styles.btnText}>+ Fiado</Text>
          </Pressable>
          <Pressable style={[styles.chipBtn, { backgroundColor: '#2563EB' }]} onPress={() => handleAddSplitLeg('CODI_QR')}>
            <Text style={styles.btnText}>+ CoDi</Text>
          </Pressable>
        </View>
        {splitLegs.map((leg, idx) => (
          <View key={`${leg.method}_${idx}`} style={styles.lineRow}>
            <Text style={styles.lineText}>{leg.method}</Text>
            <Text style={styles.linePrice}>{formatMxn(leg.tenderedCents)}</Text>
          </View>
        ))}
        {splitLegs.length > 0 ? (
          <Pressable style={styles.primaryBtn} onPress={() => void executeCheckout(splitLegs)}>
            <Text style={styles.btnText}>Confirmar Pago Dividido</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.payGrid}>
        <Pressable
          style={[styles.payBtn, { backgroundColor: '#059669', opacity: isSubmitting ? 0.5 : 1 }]}
          disabled={isSubmitting}
          onPress={() => void executeCheckout([{ method: 'CASH', tenderedCents: totalCents }])}
        >
          <Text style={styles.btnText}>Cobro Rápido Efectivo (Offline)</Text>
        </Pressable>
        <Pressable
          style={[styles.payBtn, { backgroundColor: '#0F766E', opacity: isSubmitting ? 0.5 : 1 }]}
          disabled={isSubmitting}
          onPress={() => void executeCheckout([{ method: 'CARD_EXTERNAL', tenderedCents: totalCents }])}
        >
          <Text style={styles.btnText}>Pago con Tarjeta Externa (Offline)</Text>
        </Pressable>
        <Pressable
          style={[styles.payBtn, { backgroundColor: '#D97706', opacity: isSubmitting ? 0.5 : 1 }]}
          disabled={isSubmitting}
          onPress={() => void executeCheckout([{ method: 'FIADO', tenderedCents: totalCents }])}
        >
          <Text style={styles.btnText}>Anotar Fiado Total (Offline)</Text>
        </Pressable>
        <Pressable
          style={[styles.payBtn, { backgroundColor: '#2563EB', opacity: isSubmitting ? 0.5 : 1 }]}
          disabled={isSubmitting}
          onPress={() => void executeCheckout([{ method: 'CODI_QR', tenderedCents: totalCents }])}
        >
          <Text style={styles.btnText}>QR CoDi Dinámico (Requiere Red / pey)</Text>
        </Pressable>
        <Pressable
          style={[styles.payBtn, { backgroundColor: '#4F46E5', opacity: isSubmitting ? 0.5 : 1 }]}
          disabled={isSubmitting}
          onPress={() => void executeCheckout([{ method: 'PAYMENT_LINK', tenderedCents: totalCents }])}
        >
          <Text style={styles.btnText}>Enlace de Pago (Requiere Red / pey)</Text>
        </Pressable>
      </View>

      {pendingStatusText ? (
        <Pressable
          style={styles.pendingBox}
          onPress={() => {
            if (activeCodiCharge) setCodiModalVisible(true);
          }}
        >
          <Text style={styles.pendingTitle}>Cobro Electrónico Pendiente (pey)</Text>
          <Text style={styles.pendingText}>{pendingStatusText}</Text>
          {activeCodiCharge ? (
            <Text style={{ color: '#1D4ED8', fontWeight: '700', fontSize: 12 }}>
              Toca aquí para abrir pantalla CoDi / consultar estado
            </Text>
          ) : null}
        </Pressable>
      ) : null}

      <CodiChargeModal
        visible={codiModalVisible}
        charge={activeCodiCharge}
        onClose={() => setCodiModalVisible(false)}
        onRefreshStatus={onRefreshCodiStatus}
        onStatusChanged={(updated) => {
          setActiveCodiCharge(updated);
          if (updated.displayStatus === 'PAID') {
            setPendingStatusText(
              `CoDi PAGADO · Ref ${updated.numRef ?? '-'} · Tx ${updated.providerTransactionId ?? 'verificada'}`,
            );
          } else if (updated.displayStatus === 'ADDITIONAL_PAYMENT_REVIEW') {
            setPendingStatusText(
              `CoDi PAGO ADICIONAL / REVISIÓN · Ref ${updated.numRef ?? '-'} — Toca para conciliar`,
            );
          } else if (updated.displayStatus === 'EXPIRED') {
            setPendingStatusText(`CoDi EXPIRADO · Ref ${updated.numRef ?? '-'}`);
          }
        }}
      />

      <BarcodeScannerModal
        visible={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onBarcodeScanned={handleBarcode}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F3F4F6' },
  content: { padding: 16, gap: 12 },
  title: { fontSize: 20, fontWeight: '800', color: '#111827' },
  card: { backgroundColor: '#FFFFFF', padding: 14, borderRadius: 12, gap: 8 },
  label: { fontSize: 12, fontWeight: '600', color: '#4B5563' },
  input: { color: '#111827',  borderWidth: 1, borderColor: '#D1D5DB', borderRadius: 8, padding: 10, fontSize: 15 },
  row: { flexDirection: 'row', gap: 8, marginTop: 4 },
  primaryBtn: { flex: 1, backgroundColor: '#111827', padding: 12, borderRadius: 8, alignItems: 'center' },
  secondaryBtn: { flex: 1, backgroundColor: '#374151', padding: 12, borderRadius: 8, alignItems: 'center' },
  chipBtn: { flex: 1, padding: 10, borderRadius: 8, alignItems: 'center' },
  customerChip: { borderWidth: 1, borderColor: '#D1D5DB', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: '#F9FAFB' },
  customerChipActive: { borderColor: '#B45309', backgroundColor: '#FEF3C7' },
  customerChipText: { fontSize: 12, fontWeight: '600', color: '#374151' },
  customerChipTextActive: { color: '#92400E', fontWeight: '800' },
  smallAddBtn: { backgroundColor: '#059669', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  btnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#111827' },
  lineRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
  lineText: { color: '#1F2937', fontSize: 14 },
  linePrice: { color: '#111827', fontWeight: '700', fontSize: 14 },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
    paddingTop: 10,
    marginTop: 6,
  },
  totalLabel: { fontSize: 16, fontWeight: '800', color: '#111827' },
  totalValue: { fontSize: 18, fontWeight: '800', color: '#059669' },
  payGrid: { gap: 10 },
  payBtn: { padding: 14, borderRadius: 10, alignItems: 'center' },
  pendingBox: {
    backgroundColor: '#FEF3C7',
    borderColor: '#F59E0B',
    borderWidth: 1,
    padding: 12,
    borderRadius: 10,
    gap: 8,
    alignItems: 'center',
  },
  pendingTitle: { fontWeight: '800', color: '#92400E' },
  pendingText: { color: '#78350F', fontSize: 12, textAlign: 'center' },
});
