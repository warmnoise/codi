import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { SyncState } from '../../../../packages/domain/src/mobile';

interface Props {
  pendingOutboxCount: number;
  pendingElectronicCount: number;
  lastState: SyncState;
  conflictMessage?: string | null;
}

export function SyncStatusBanner({
  pendingOutboxCount,
  pendingElectronicCount,
  lastState,
  conflictMessage,
}: Props) {
  const bg = conflictMessage
    ? '#991B1B'
    : pendingElectronicCount > 0
      ? '#92400E'
      : pendingOutboxCount > 0
        ? '#1E40AF'
        : '#065F46';

  const label = conflictMessage
    ? `CONFLICTO DISPOSITIVO: ${conflictMessage}`
    : pendingElectronicCount > 0
      ? `PENDING_PAYMENT_CONFIRMATION (${pendingElectronicCount}) — Esperando confirmación real de pey`
      : pendingOutboxCount > 0
        ? `PENDING_SYNC (${pendingOutboxCount} movs en outbox local)`
        : `SYNCED — Estado: ${lastState}`;

  return (
    <View style={[styles.banner, { backgroundColor: bg }]}>
      <Text style={styles.text}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { paddingHorizontal: 12, paddingVertical: 8 },
  text: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
});
