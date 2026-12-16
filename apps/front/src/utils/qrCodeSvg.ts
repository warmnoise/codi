import QRCode from "qrcode";

/**
 * Convierte un payload CoDi (incluyendo JSONs de 450+ bytes) o URL de imagen
 * en una URL renderizable, usando el estándar ISO/IEC 18004 completo (versiones 1–40).
 */
export function resolveQrImageUrl(qrPayloadOrUrl: string): string {
  const trimmed = qrPayloadOrUrl.trim();
  if (
    trimmed.startsWith("data:image/") ||
    /^https?:\/\/.+\.(png|jpg|jpeg|svg|webp)(\?.*)?$/i.test(trimmed)
  ) {
    return trimmed;
  }

  const qr = QRCode.create(trimmed, { errorCorrectionLevel: "M" });
  const size = qr.modules.size;
  const data = qr.modules.data;
  const quietZone = 4;
  const viewSize = size + quietZone * 2;
  const paths: string[] = [];

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (data[r * size + c]) {
        paths.push(`M${c + quietZone} ${r + quietZone}h1v1h-1z`);
      }
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" shape-rendering="crispEdges"><rect width="${viewSize}" height="${viewSize}" fill="#FFFFFF"/><path d="${paths.join("")}" fill="#000000"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
