/**
 * Codificador ISO/IEC 18004 QR (modo Byte, nivel de corrección L, versiones 1–10)
 * sin dependencias externas, pensado para payloads CoDi / URLs devueltos por la API.
 */

interface VersionSpec {
  version: number;
  size: number;
  ecPerBlock: number;
  blocks: readonly number[];
  alignment: readonly number[];
  versionBits?: number;
}

const VERSION_SPECS: readonly VersionSpec[] = [
  { version: 1, size: 21, ecPerBlock: 7, blocks: [19], alignment: [] },
  { version: 2, size: 25, ecPerBlock: 10, blocks: [34], alignment: [6, 18] },
  { version: 3, size: 29, ecPerBlock: 15, blocks: [55], alignment: [6, 22] },
  { version: 4, size: 33, ecPerBlock: 20, blocks: [80], alignment: [6, 26] },
  { version: 5, size: 37, ecPerBlock: 26, blocks: [108], alignment: [6, 30] },
  { version: 6, size: 41, ecPerBlock: 18, blocks: [68, 68], alignment: [6, 34] },
  { version: 7, size: 45, ecPerBlock: 20, blocks: [78, 78], alignment: [6, 22, 38], versionBits: 0x07c94 },
  { version: 8, size: 49, ecPerBlock: 24, blocks: [97, 97], alignment: [6, 24, 42], versionBits: 0x085bc },
  { version: 9, size: 53, ecPerBlock: 30, blocks: [116, 116], alignment: [6, 26, 46], versionBits: 0x09a99 },
  { version: 10, size: 57, ecPerBlock: 18, blocks: [68, 68, 69, 69], alignment: [6, 28, 50], versionBits: 0x0a4d3 },
];

// BCH(15,5) XOR 0x5412 para nivel de corrección L (01) y máscaras 0..7
const FORMAT_BITS_L = [
  0x77c4, 0x72f3, 0x7daa, 0x789d,
  0x662f, 0x6318, 0x6c41, 0x6976,
];

function gfMultiply(a: number, b: number): number {
  let result = 0;
  let x = a;
  let y = b;
  while (y > 0) {
    if (y & 1) result ^= x;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
    y >>= 1;
  }
  return result;
}

function buildRsGenerator(degree: number): number[] {
  let poly = [1];
  let root = 1;
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]!;
      next[j + 1] ^= gfMultiply(poly[j]!, root);
    }
    poly = next;
    root = gfMultiply(root, 2);
  }
  return poly;
}

function computeRsRemainder(data: readonly number[], ecLength: number): number[] {
  const generator = buildRsGenerator(ecLength);
  const remainder = new Array<number>(ecLength).fill(0);

  for (const byte of data) {
    const factor = byte ^ remainder.shift()!;
    remainder.push(0);
    if (factor !== 0) {
      for (let i = 0; i < ecLength; i++) {
        remainder[i] ^= gfMultiply(generator[i + 1]!, factor);
      }
    }
  }
  return remainder;
}

function selectVersion(byteLength: number): VersionSpec {
  for (const spec of VERSION_SPECS) {
    const totalData = spec.blocks.reduce((sum, count) => sum + count, 0);
    const headerBytes = spec.version >= 10 ? 3 : 2;
    if (byteLength + headerBytes <= totalData) {
      return spec;
    }
  }
  return VERSION_SPECS[VERSION_SPECS.length - 1]!;
}

function buildCodewords(bytes: Uint8Array, spec: VersionSpec): number[] {
  const totalData = spec.blocks.reduce((sum, count) => sum + count, 0);
  const bits: number[] = [];

  const pushBits = (value: number, count: number) => {
    for (let i = count - 1; i >= 0; i--) {
      bits.push((value >>> i) & 1);
    }
  };

  // Modo Byte (0100) + longitud
  pushBits(0b0100, 4);
  pushBits(bytes.length, spec.version >= 10 ? 16 : 8);
  for (const byte of bytes) {
    pushBits(byte, 8);
  }

  // Terminador y relleno a bytes
  const maxBits = totalData * 8;
  const terminator = Math.min(4, maxBits - bits.length);
  pushBits(0, terminator);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b++) {
      byte = (byte << 1) | bits[i + b]!;
    }
    dataBytes.push(byte);
  }

  let padToggle = true;
  while (dataBytes.length < totalData) {
    dataBytes.push(padToggle ? 0xec : 0x11);
    padToggle = !padToggle;
  }

  // Dividir en bloques y calcular Reed-Solomon
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;
  for (const blockLen of spec.blocks) {
    const slice = dataBytes.slice(offset, offset + blockLen);
    offset += blockLen;
    dataBlocks.push(slice);
    ecBlocks.push(computeRsRemainder(slice, spec.ecPerBlock));
  }

  // Intercalar bloques de datos y EC
  const interleaved: number[] = [];
  const maxBlockLen = Math.max(...spec.blocks);
  for (let i = 0; i < maxBlockLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) interleaved.push(block[i]!);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecBlocks) {
      interleaved.push(ec[i]!);
    }
  }

  return interleaved;
}

function createMatrix(size: number) {
  const modules = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const reserved = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));

  const setFunction = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r]![c] = dark;
    reserved[r]![c] = true;
  };

  return { modules, reserved, setFunction };
}

function drawFinder(
  setFunction: (r: number, c: number, dark: boolean) => void,
  top: number,
  left: number,
) {
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const inSquare = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const isBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const isCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      setFunction(top + dr, left + dc, inSquare && (isBorder || isCenter));
    }
  }
}

function drawAlignment(
  setFunction: (r: number, c: number, dark: boolean) => void,
  centerR: number,
  centerC: number,
) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      setFunction(centerR + dr, centerC + dc, dist !== 1);
    }
  }
}

function maskCondition(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function writeFormatInfo(
  setFunction: (r: number, c: number, dark: boolean) => void,
  size: number,
  mask: number,
) {
  const format = FORMAT_BITS_L[mask]!;
  for (let i = 0; i <= 5; i++) setFunction(8, i, ((format >>> (14 - i)) & 1) === 1);
  setFunction(8, 7, ((format >>> 8) & 1) === 1);
  setFunction(8, 8, ((format >>> 7) & 1) === 1);
  setFunction(7, 8, ((format >>> 6) & 1) === 1);
  for (let i = 0; i <= 5; i++) setFunction(5 - i, 8, ((format >>> (5 - i)) & 1) === 1);

  for (let i = 0; i <= 6; i++) setFunction(size - 1 - i, 8, ((format >>> i) & 1) === 1);
  for (let i = 0; i <= 7; i++) setFunction(8, size - 8 + i, ((format >>> (7 + i)) & 1) === 1);
  setFunction(size - 8, 8, true);
}

function writeVersionInfo(
  setFunction: (r: number, c: number, dark: boolean) => void,
  size: number,
  versionBits: number,
) {
  for (let i = 0; i < 18; i++) {
    const bit = ((versionBits >>> i) & 1) === 1;
    const r = Math.floor(i / 3);
    const c = size - 11 + (i % 3);
    setFunction(r, c, bit);
    setFunction(c, r, bit);
  }
}

function buildQrMatrix(text: string): boolean[][] {
  const encoded = new TextEncoder().encode(text);
  const spec = selectVersion(encoded.length);
  const size = spec.size;
  const codewords = buildCodewords(encoded, spec);
  const { modules, reserved, setFunction } = createMatrix(size);

  drawFinder(setFunction, 0, 0);
  drawFinder(setFunction, 0, size - 7);
  drawFinder(setFunction, size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setFunction(6, i, i % 2 === 0);
    setFunction(i, 6, i % 2 === 0);
  }

  for (const r of spec.alignment) {
    for (const c of spec.alignment) {
      if (reserved[r]![c]) continue;
      drawAlignment(setFunction, r, c);
    }
  }

  // Reservar formato y versión antes de colocar datos
  const chosenMask = 0;
  writeFormatInfo(setFunction, size, chosenMask);
  if (spec.versionBits !== undefined) {
    writeVersionInfo(setFunction, size, spec.versionBits);
  }

  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (const col of [rightCol, rightCol - 1]) {
        if (reserved[row]![col]) continue;
        let dark = false;
        if (bitIndex < totalBits) {
          const byte = codewords[bitIndex >>> 3]!;
          dark = ((byte >>> (7 - (bitIndex & 7))) & 1) === 1;
          bitIndex++;
        }
        modules[row]![col] = maskCondition(chosenMask, row, col) ? !dark : dark;
      }
    }
    upward = !upward;
  }

  return modules;
}

export function resolveQrImageUrl(qrPayloadOrUrl: string): string {
  const trimmed = qrPayloadOrUrl.trim();
  if (
    trimmed.startsWith("data:image/") ||
    /^https?:\/\/.+\.(png|jpg|jpeg|svg|webp)(\?.*)?$/i.test(trimmed)
  ) {
    return trimmed;
  }

  const matrix = buildQrMatrix(trimmed);
  const size = matrix.length;
  const quietZone = 2;
  const viewSize = size + quietZone * 2;
  const paths: string[] = [];

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (matrix[r]![c]) {
        paths.push(`M${c + quietZone} ${r + quietZone}h1v1h-1z`);
      }
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" shape-rendering="crispEdges"><rect width="${viewSize}" height="${viewSize}" fill="#FFFFFF"/><path d="${paths.join("")}" fill="#1B1B1B"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
