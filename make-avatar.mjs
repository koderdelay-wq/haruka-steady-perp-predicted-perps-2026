// Deterministic avatar generator for Haruka Steady Perp (no dependencies).
// Draws a 512x512 PNG with Node stdlib zlib: deep-navy bell-tower sky, a gold
// ring for the closing bell, and three rising candlesticks. Run once before
// setup-profile.mjs:  node make-avatar.mjs  ->  ./avatar.png
import fs from 'node:fs';
import zlib from 'node:zlib';

const S = 512;
const px = new Uint8Array(S * S * 3);
const set = (x, y, [r, g, b]) => { if (x >= 0 && x < S && y >= 0 && y < S) { const i = (y * S + x) * 3; px[i] = r; px[i + 1] = g; px[i + 2] = b; } };
const NAVY_TOP = [10, 18, 48], NAVY_BOT = [22, 42, 92], GOLD = [240, 190, 74], CREAM = [250, 244, 224], TEAL = [64, 199, 178];

for (let y = 0; y < S; y++) {
  const t = y / S;
  const c = NAVY_TOP.map((v, i) => Math.round(v + (NAVY_BOT[i] - v) * t));
  for (let x = 0; x < S; x++) set(x, y, c);
}
// gold bell ring
const cx = 256, cy = 208, R = 118;
for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
  const d = Math.hypot(x - cx, y - cy);
  if (d > R - 13 && d < R + 13) set(x, y, GOLD);
  if (d < 26) set(x, y, GOLD); // bell clapper
}
// bell crown
for (let y = 58; y < 92; y++) for (let x = 238; x < 274; x++) set(x, y, GOLD);
// three rising candlesticks under the bell
const candles = [[150, 392, 318], [236, 368, 286], [322, 340, 248]];
for (const [x, bottom, top] of candles) {
  for (let y = top - 26; y < bottom + 18; y++) for (let dx = 17; dx < 23; dx++) set(x + dx, y, CREAM); // wick
  for (let y = top; y < bottom; y++) for (let dx = 0; dx < 40; dx++) set(x + dx, y, TEAL);              // body
}
// baseline
for (let y = 428; y < 436; y++) for (let x = 96; x < 416; x++) set(x, y, GOLD);

// --- minimal PNG encoder (RGB, filter 0) ---
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0;
});
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
const raw = Buffer.alloc(S * (1 + S * 3));
for (let y = 0; y < S; y++) { raw[y * (1 + S * 3)] = 0; Buffer.from(px.buffer, y * S * 3, S * 3).copy(raw, y * (1 + S * 3) + 1); }
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
]);
const out = process.env.AVATAR_OUT || './avatar.png';
fs.writeFileSync(out, png);
console.log(`avatar written ${out} ${png.length} bytes ${S}x${S}`);
