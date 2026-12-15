import { Linking } from 'react-native';
import { formatMxn, type Cents } from '../../../../packages/domain/src/mobile';

/**
 * Zero-cost `wa.me` deep-link builder (MVP — $0 Meta WABA cost, zero shared-number ban risk).
 */
export function buildWhatsAppFiadoReminderUrl(params: {
  phoneMexico10Digits: string;
  customerName: string;
  storeName: string;
  balanceCents: Cents;
  paymentUrl?: string | null;
}): string {
  const digits = params.phoneMexico10Digits.replace(/\D/g, '');
  const fullPhone = digits.length === 10 ? `52${digits}` : digits;
  const amountText = formatMxn(params.balanceCents);
  const linkLine = params.paymentUrl
    ? `\nPuedes liquidar de forma segura aquí: ${params.paymentUrl}`
    : '';
  const msg = `Hola ${params.customerName}, te saludamos de ${params.storeName}. Tienes un saldo pendiente de ${amountText}.${linkLine}\n¡Muchas gracias!`;
  return `https://wa.me/${fullPhone}?text=${encodeURIComponent(msg)}`;
}

export async function openWhatsAppDeepLink(url: string): Promise<boolean> {
  const supported = await Linking.canOpenURL(url);
  if (!supported) return false;
  await Linking.openURL(url);
  return true;
}
