import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import QRCode from 'qrcode';

interface Props {
  value: string;
  size?: number;
}

/**
 * Renders a standards-compliant ISO 18004 QR code using `qrcode` matrix + native `<View>` cells.
 * Zero native SVG/codegen overhead; crisp scannability on low-end Android devices.
 */
export function QrCodeSvg({ value, size = 200 }: Props) {
  const { count, rows } = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const n = qr.modules.size;
    const grid: boolean[][] = [];
    for (let r = 0; r < n; r++) {
      const row: boolean[] = [];
      for (let c = 0; c < n; c++) {
        row.push(Boolean(qr.modules.get(r, c)));
      }
      grid.push(row);
    }
    return { count: n, rows: grid };
  }, [value]);

  const cellSize = Math.max(2, Math.floor(size / (count + 8)));
  const quietZone = cellSize * 4;

  return (
    <View style={[styles.wrapper, { padding: quietZone }]}>
      {rows.map((row, rIdx) => (
        <View key={rIdx} style={styles.row}>
          {row.map((dark, cIdx) => (
            <View
              key={cIdx}
              style={{
                width: cellSize,
                height: cellSize,
                backgroundColor: dark ? '#000000' : '#FFFFFF',
              }}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
  },
  row: {
    flexDirection: 'row',
  },
});
