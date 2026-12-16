import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import QRCode from 'qrcode';

interface Props {
  value: string;
  size?: number;
}

/**
 * Renders a standards-compliant ISO 18004 QR code using `qrcode` matrix + native `<View>` cells.
 * Uses ECC level 'L' for long Banxico CoDi JSON strings (>120 chars) so modules stay crisp and
 * easily scannable on Android screens without native SVG overhead.
 */
export function QrCodeSvg({ value, size = 240 }: Props) {
  const matrix = useMemo(() => {
    try {
      const level = value.length > 120 ? 'L' : 'M';
      const qr = QRCode.create(value, { errorCorrectionLevel: level });
      const n = qr.modules.size;
      const grid: boolean[][] = [];
      for (let r = 0; r < n; r++) {
        const row: boolean[] = [];
        for (let c = 0; c < n; c++) {
          row.push(Boolean(qr.modules.get(r, c)));
        }
        grid.push(row);
      }
      return { ok: true as const, count: n, rows: grid };
    } catch {
      return { ok: false as const, count: 0, rows: [] as boolean[][] };
    }
  }, [value]);

  if (!matrix.ok || matrix.count === 0) {
    return (
      <View style={styles.errorBox}>
        <Text style={styles.errorText}>No se pudo renderizar el código QR CoDi.</Text>
      </View>
    );
  }

  const cellSize = Math.max(2, Math.floor(size / (matrix.count + 6)));
  const quietZone = cellSize * 3;

  return (
    <View style={[styles.wrapper, { padding: quietZone }]}>
      {matrix.rows.map((row, rIdx) => (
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
  errorBox: {
    backgroundColor: '#FEE2E2',
    borderRadius: 10,
    padding: 14,
  },
  errorText: {
    color: '#B91C1C',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
});
