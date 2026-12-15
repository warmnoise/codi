import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { formatMxn, parseMxnStringToCents, type Cents } from '../../../../packages/domain/src/mobile';

export interface InventoryItemView {
  id: string;
  sku: string | null;
  name: string;
  barcode: string | null;
  priceCents: Cents | null;
  costCents: Cents | null;
  stockQtyMilli: number;
}

interface Props {
  products: InventoryItemView[];
  suppliers: Array<{ id: string; name: string }>;
  purchases: Array<{ id: string; supplierName: string; status: string; totalCents: Cents }>;
  canRecordMerma?: boolean;
  canCreatePurchase?: boolean;
  onRegisterManualProduct: (input: {
    name: string;
    sku?: string;
    barcode?: string;
    priceCents: Cents | null;
    costCents: Cents | null;
  }) => void;
  onUpdateProduct?: (input: {
    productId: string;
    name: string;
    sku?: string | null;
    barcode?: string | null;
    priceCents: Cents | null;
    costCents: Cents | null;
  }) => void;
  onAddSupplier?: (input: { name: string; phone?: string }) => void;
  onRecordMerma: (productId: string, qtyMilli: number, reason: string) => void;
  onManualAdjust: (productId: string, qtyDeltaMilli: number, reason: string, ownerPin: string) => void;
  onCreatePendingPurchase: (supplierId: string, productId: string, qtyMilli: number, unitCostCents: Cents) => void;
  onReceivePurchase: (purchaseId: string, paidFromCashCents: Cents) => void;
}

export function InventoryScreen({
  products,
  suppliers,
  purchases,
  canRecordMerma = true,
  canCreatePurchase = true,
  onRegisterManualProduct,
  onUpdateProduct,
  onAddSupplier,
  onRecordMerma,
  onManualAdjust,
  onCreatePendingPurchase,
  onReceivePurchase,
}: Props) {
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [priceText, setPriceText] = useState('');
  const [costText, setCostText] = useState('');
  const [ownerPin, setOwnerPin] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editSku, setEditSku] = useState('');
  const [editBarcode, setEditBarcode] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editCost, setEditCost] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [supplierPhone, setSupplierPhone] = useState('');

  const handleSave = () => {
    if (!name.trim()) {
      Alert.alert('Nombre requerido', 'No se puede inventar la identidad de un producto.');
      return;
    }
    try {
      const priceCents = priceText.trim() ? parseMxnStringToCents(priceText) : null;
      const costCents = costText.trim() ? parseMxnStringToCents(costText) : null;
      onRegisterManualProduct({
        name: name.trim(),
        sku: sku.trim() || undefined,
        barcode: barcode.trim() || undefined,
        priceCents,
        costCents,
      });
      setName('');
      setSku('');
      setBarcode('');
      setPriceText('');
      setCostText('');
    } catch {
      Alert.alert('Formato inválido', 'Usa cantidades válidas en MXN o déjalo vacío si se desconoce.');
    }
  };

  const defaultSupplierId = suppliers[0]?.id;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Inventario, Mermas y Compras</Text>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Alta Manual (sin inventar costo ni precio)</Text>
        <TextInput style={styles.input} placeholderTextColor="#6B7280" placeholder="Nombre del producto" value={name} onChangeText={setName} />
        <TextInput style={styles.input} placeholderTextColor="#6B7280" placeholder="SKU (opcional, ej. SKU-001)" value={sku} onChangeText={setSku} autoCapitalize="characters" />
        <TextInput style={styles.input} placeholderTextColor="#6B7280" placeholder="Código de barras (opcional)" value={barcode} onChangeText={setBarcode} />
        <TextInput style={styles.input} placeholderTextColor="#6B7280" placeholder="Precio venta MXN (opcional)" value={priceText} onChangeText={setPriceText} keyboardType="decimal-pad" />
        <TextInput style={styles.input} placeholderTextColor="#6B7280" placeholder="Costo unitario MXN (opcional)" value={costText} onChangeText={setCostText} keyboardType="decimal-pad" />
        <Pressable style={styles.primaryBtn} onPress={handleSave}>
          <Text style={styles.btnText}>Guardar Producto</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.sub}>PIN Dueño para ajustes manuales de inventario</Text>
        <TextInput
          style={styles.input}
          placeholderTextColor="#6B7280"
          placeholder="PIN Dueño (ej. 1234)"
          value={ownerPin}
          onChangeText={setOwnerPin}
          secureTextEntry
          keyboardType="number-pad"
        />
      </View>

      {products.map((p) => (
        <View key={p.id} style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.prodName}>{p.name}</Text>
            <Text style={styles.stock}>Stock: {(p.stockQtyMilli / 1000).toFixed(2)}</Text>
          </View>
          <Text style={styles.sub}>
            {p.sku ? `SKU: ${p.sku} · ` : ''}
            {p.barcode ? `Cód: ${p.barcode} · ` : ''}
            Precio: {p.priceCents !== null ? formatMxn(p.priceCents) : 'No definido'} · Costo:{' '}
            {p.costCents !== null ? formatMxn(p.costCents) : 'Desconocido'}
          </Text>
          <View style={styles.row}>
            {canRecordMerma ? (
              <Pressable style={[styles.actionBtn, { backgroundColor: '#B91C1C' }]} onPress={() => onRecordMerma(p.id, -1000, 'Merma / producto dañado')}>
                <Text style={styles.btnText}>-1 Merma</Text>
              </Pressable>
            ) : null}
            <Pressable
              style={[styles.actionBtn, { backgroundColor: '#1D4ED8' }]}
              onPress={() => {
                try {
                  onManualAdjust(p.id, 1000, 'Ajuste conteo físico', ownerPin);
                } catch (e) {
                  Alert.alert('Ajuste rechazado', e instanceof Error ? e.message : 'PIN inválido');
                }
              }}
            >
              <Text style={styles.btnText}>+1 Ajuste (PIN)</Text>
            </Pressable>
            {onUpdateProduct ? (
              <Pressable
                style={[styles.actionBtn, { backgroundColor: '#374151' }]}
                onPress={() => {
                  if (editingId === p.id) {
                    setEditingId(null);
                  } else {
                    setEditingId(p.id);
                    setEditName(p.name);
                    setEditSku(p.sku ?? '');
                    setEditBarcode(p.barcode ?? '');
                    setEditPrice(p.priceCents !== null ? (p.priceCents / 100).toFixed(2) : '');
                    setEditCost(p.costCents !== null ? (p.costCents / 100).toFixed(2) : '');
                  }
                }}
              >
                <Text style={styles.btnText}>{editingId === p.id ? 'Cerrar' : 'Editar'}</Text>
              </Pressable>
            ) : null}
            {canCreatePurchase && defaultSupplierId ? (
              <Pressable
                style={[styles.actionBtn, { backgroundColor: '#047857' }]}
                onPress={() => {
                  if (p.costCents === null) {
                    Alert.alert(
                      'Costo unitario requerido',
                      'No se inventa el costo de productos desconocidos. Registra primero un costo unitario válido.',
                    );
                    return;
                  }
                  onCreatePendingPurchase(defaultSupplierId, p.id, 5000, p.costCents);
                }}
              >
                <Text style={styles.btnText}>+5 Compra</Text>
              </Pressable>
            ) : null}
          </View>
          {editingId === p.id && onUpdateProduct ? (
            <View style={{ gap: 6, marginTop: 8 }}>
              <TextInput style={styles.input} placeholderTextColor="#6B7280" placeholder="Nombre" value={editName} onChangeText={setEditName} />
              <TextInput style={styles.input} placeholderTextColor="#6B7280" placeholder="SKU (opcional)" value={editSku} onChangeText={setEditSku} autoCapitalize="characters" />
              <TextInput style={styles.input} placeholderTextColor="#6B7280" placeholder="Código de barras" value={editBarcode} onChangeText={setEditBarcode} />
              <TextInput style={styles.input} placeholderTextColor="#6B7280" placeholder="Precio MXN" value={editPrice} onChangeText={setEditPrice} keyboardType="decimal-pad" />
              <TextInput style={styles.input} placeholderTextColor="#6B7280" placeholder="Costo MXN" value={editCost} onChangeText={setEditCost} keyboardType="decimal-pad" />
              <Pressable
                style={styles.primaryBtn}
                onPress={() => {
                  try {
                    onUpdateProduct({
                      productId: p.id,
                      name: editName.trim(),
                      sku: editSku.trim() || null,
                      barcode: editBarcode.trim() || null,
                      priceCents: editPrice.trim() ? parseMxnStringToCents(editPrice) : null,
                      costCents: editCost.trim() ? parseMxnStringToCents(editCost) : null,
                    });
                    setEditingId(null);
                  } catch (e) {
                    Alert.alert('Error al editar', e instanceof Error ? e.message : 'Datos inválidos');
                  }
                }}
              >
                <Text style={styles.btnText}>Guardar Cambios</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ))}

      {canCreatePurchase && onAddSupplier ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Registrar Proveedor (Offline)</Text>
          <TextInput style={styles.input} placeholderTextColor="#6B7280" placeholder="Nombre del proveedor" value={supplierName} onChangeText={setSupplierName} />
          <TextInput style={styles.input} placeholderTextColor="#6B7280" placeholder="Teléfono (opcional)" value={supplierPhone} onChangeText={setSupplierPhone} keyboardType="phone-pad" />
          <Pressable
            style={styles.primaryBtn}
            onPress={() => {
              if (!supplierName.trim()) {
                Alert.alert('Nombre requerido', 'Ingresa el nombre del proveedor.');
                return;
              }
              onAddSupplier({ name: supplierName.trim(), phone: supplierPhone.trim() || undefined });
              setSupplierName('');
              setSupplierPhone('');
            }}
          >
            <Text style={styles.btnText}>+ Guardar Proveedor</Text>
          </Pressable>
        </View>
      ) : null}

      {purchases.length > 0 ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Compras a Proveedores</Text>
          {purchases.map((pur) => (
            <View key={pur.id} style={styles.purchaseRow}>
              <View>
                <Text style={styles.prodName}>{pur.supplierName}</Text>
                <Text style={styles.sub}>
                  {pur.status} · {formatMxn(pur.totalCents)}
                </Text>
              </View>
              {pur.status === 'PENDING' ? (
                <Pressable style={styles.receiveBtn} onPress={() => onReceivePurchase(pur.id, pur.totalCents)}>
                  <Text style={styles.btnText}>Recibir Mercancía</Text>
                </Pressable>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F3F4F6' },
  content: { padding: 16, gap: 12 },
  title: { fontSize: 20, fontWeight: '800', color: '#111827' },
  card: { backgroundColor: '#FFFFFF', padding: 14, borderRadius: 12, gap: 8 },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#111827' },
  input: {
    color: '#111827',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    padding: 10,
  },
  primaryBtn: { backgroundColor: '#111827', padding: 12, borderRadius: 8, alignItems: 'center' },
  row: { flexDirection: 'row', gap: 6, marginTop: 4 },
  actionBtn: { flex: 1, padding: 8, borderRadius: 8, alignItems: 'center' },
  receiveBtn: { backgroundColor: '#059669', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
  btnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between' },
  purchaseRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6 },
  prodName: { fontSize: 14, fontWeight: '700', color: '#111827' },
  stock: { fontSize: 14, fontWeight: '700', color: '#2563EB' },
  sub: { fontSize: 12, color: '#6B7280' },
});
