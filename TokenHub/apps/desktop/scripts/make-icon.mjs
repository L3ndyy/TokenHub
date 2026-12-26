// Генерирует src-tauri/icons/icon.png (512x512) без внешних зависимостей.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SIZE = 512;
const UP = 4; // суперсэмплинг для сглаживания
const W = SIZE * UP;

const bg = [13, 15, 20];
const accent = [139, 92, 246];
const accent2 = [167, 139, 250];

// Холст RGBA
const px = new Uint8Array(W * W * 4);
function set(x, y, c, a = 255) {
  const i = (y * W + x) * 4;
  px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = a;
}

// Скруглённый квадрат-фон
const radius = W * 0.22;
function insideRound(x, y) {
  const cx = Math.min(Math.max(x, radius), W - radius);
  const cy = Math.min(Math.max(y, radius), W - radius);
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
}

// Рисуем "TH" геометрически: T и H толстыми штрихами
// T: горизонталь сверху + вертикаль по центру левой половины
// H: две вертикали + горизонталь посередине
const bar = W * 0.075;
const half = W / 2;
const tCx = W * 0.30;
const hCx = W * 0.70;
const top = W * 0.30;
const bottom = W * 0.72;
const tWidth = W * 0.30;
const hWidth = W * 0.30;

function isT(x, y) {
  const inTopBar = y >= top && y <= top + bar && Math.abs(x - tCx) <= tWidth / 2;
  const inStem = Math.abs(x - tCx) <= bar / 2 && y >= top && y <= bottom;
  return inTopBar || inStem;
}

function isH(x, y) {
  const leftStem = Math.abs(x - (hCx - hWidth / 2 + bar / 2)) <= bar / 2;
  const rightStem = Math.abs(x - (hCx + hWidth / 2 - bar / 2)) <= bar / 2;
  const midY = (top + bottom) / 2;
  const inMid = Math.abs(y - midY) <= bar / 2;
  const inRow = y >= top && y <= bottom;
  return ((leftStem || rightStem) && inRow) || (inMid && x >= hCx - hWidth / 2 && x <= hCx + hWidth / 2);
}

for (let y = 0; y < W; y++) {
  for (let x = 0; x < W; x++) {
    if (!insideRound(x + 0.5, y + 0.5)) {
      set(x, y, [0, 0, 0], 0);
      continue;
    }
    // лёгкий градиент фона
    const t = y / W;
    const c = [
      Math.round(bg[0] + 12 * t),
      Math.round(bg[1] + 10 * t),
      Math.round(bg[2] + 20 * t),
    ];
    set(x, y, c, 255);
    if (isT(x + 0.5, y + 0.5) || isH(x + 0.5, y + 0.5)) {
      const g = x / W;
      const col = [
        Math.round(accent[0] + (accent2[0] - accent[0]) * g),
        Math.round(accent[1] + (accent2[1] - accent[1]) * g),
        Math.round(accent[2] + (accent2[2] - accent[2]) * g),
      ];
      set(x, y, col, 255);
    }
  }
}

// Даунсэмплинг
const out = new Uint8Array(SIZE * SIZE * 4);
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let dy = 0; dy < UP; dy++) {
      for (let dx = 0; dx < UP; dx++) {
        const i = ((y * UP + dy) * W + (x * UP + dx)) * 4;
        const al = px[i + 3];
        r += px[i] * al; g += px[i + 1] * al; b += px[i + 2] * al; a += al;
      }
    }
    const o = (y * SIZE + x) * 4;
    if (a === 0) { out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0; }
    else {
      out[o] = Math.round(r / a);
      out[o + 1] = Math.round(g / a);
      out[o + 2] = Math.round(b / a);
      out[o + 3] = Math.round(a / (UP * UP));
    }
  }
}

// PNG
const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crcBuf]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;  // bit depth
ihdr[9] = 6;  // RGBA
ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0;
  Buffer.from(out.buffer, out.byteOffset + y * SIZE * 4, SIZE * 4)
    .copy(raw, y * (SIZE * 4 + 1) + 1);
}

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

const here = dirname(fileURLToPath(import.meta.url));
const target = resolve(here, '..', 'src-tauri', 'icons', 'icon.png');
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, png);
console.log('icon.png:', png.length, 'bytes ->', target);
