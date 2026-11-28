// Generates the app icons (no dependencies): two overlapping circles (person A terracotta,
// person B teal) on the indigo accent. Run with `npm run icons`; outputs are committed.
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const ACCENT = [0x46, 0x55, 0xa8];
const PERSON_A = [0xe5, 0x8f, 0x72];
const PERSON_B = [0x5c, 0xc2, 0xbc];
const OVERLAP = [0xfb, 0xfa, 0xf7];

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const S = 4; // supersampling
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const c = pixel((x + (sx + 0.5) / S) / size, (y + (sy + 0.5) / S) / size);
        if (c) { r += c[0]; g += c[1]; b += c[2]; a += 255; }
      }
      const n = S * S, i = y * (size * 4 + 1) + 1 + x * 4;
      const cov = a / 255;
      raw[i] = cov ? Math.round(r / cov) : 0;
      raw[i + 1] = cov ? Math.round(g / cov) : 0;
      raw[i + 2] = cov ? Math.round(b / cov) : 0;
      raw[i + 3] = Math.round(a / n);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}
function design({ fullBleed, scale }) {
  const radius = 0.22, cr = 0.2 * scale, cy = 0.5, ax = 0.5 - 0.11 * scale, bx = 0.5 + 0.11 * scale;
  return (u, v) => {
    if (!fullBleed) {
      const dx = Math.max(Math.abs(u - 0.5) - (0.5 - radius), 0);
      const dy = Math.max(Math.abs(v - 0.5) - (0.5 - radius), 0);
      if (dx * dx + dy * dy > radius * radius) return null;
    }
    const inA = (u - ax) ** 2 + (v - cy) ** 2 <= cr * cr;
    const inB = (u - bx) ** 2 + (v - cy) ** 2 <= cr * cr;
    if (inA && inB) return OVERLAP;
    if (inA) return PERSON_A;
    if (inB) return PERSON_B;
    return ACCENT;
  };
}
mkdirSync(join(root, 'icons'), { recursive: true });
writeFileSync(join(root, 'icons', 'icon-192.png'), png(192, design({ fullBleed: false, scale: 1 })));
writeFileSync(join(root, 'icons', 'icon-512.png'), png(512, design({ fullBleed: false, scale: 1 })));
writeFileSync(join(root, 'icons', 'maskable-512.png'), png(512, design({ fullBleed: true, scale: 0.78 })));
writeFileSync(join(root, 'icons', 'apple-touch-icon-180.png'), png(180, design({ fullBleed: true, scale: 0.85 })));
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#4655A8"/><circle cx="25" cy="32" r="12.8" fill="#E58F72"/><circle cx="39" cy="32" r="12.8" fill="#5CC2BC"/><path d="M32 21.4a12.8 12.8 0 0 1 0 21.2a12.8 12.8 0 0 1 0-21.2z" fill="#FBFAF7"/></svg>\n`;
writeFileSync(join(root, 'favicon.svg'), svg);
console.log('icons written to', root);
