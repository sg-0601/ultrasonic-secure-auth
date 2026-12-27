'use strict';
/* =====================================================================
   protocol.js  –  the "engine room" of the simulation
   Real implementations of:
     • SHA-256 and HMAC-SHA256          (Layer 4 – authentication)
     • CRC-16-CCITT                     (Layer 3 – error detection)
     • Packet builder / decoder         (Layer 3 – our custom frame)
     • Noisy ultrasonic channel + OOK   (Layer 1/2 – physics + decoding)
   No external libraries. Works in the browser and in Node (for tests).
   ===================================================================== */
const UC = (function () {

  /* ---------- helpers ---------- */
  const concat = (...arrs) => {
    let n = 0; arrs.forEach(a => n += a.length);
    const out = new Uint8Array(n); let o = 0;
    arrs.forEach(a => { out.set(a, o); o += a.length; });
    return out;
  };
  const toHex = (b, sep = '') => Array.from(b).map(x => x.toString(16).padStart(2, '0')).join(sep);
  const utf8 = s => new TextEncoder().encode(s);
  const u32bytes = n => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
  const equalBytes = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; }; // constant-time style
  function bytesToBits(bytes) { const bits = []; for (const b of bytes) for (let i = 7; i >= 0; i--) bits.push((b >> i) & 1); return bits; }
  function bitsToBytes(bits) { const out = new Uint8Array(Math.floor(bits.length / 8)); for (let i = 0; i < out.length; i++) { let v = 0; for (let k = 0; k < 8; k++) v = (v << 1) | bits[i * 8 + k]; out[i] = v; } return out; }

  /* ---------- SHA-256 (constants derived from primes, as in FIPS 180-4) ---------- */
  const primes = [];
  for (let n = 2; primes.length < 64; n++) { let p = true; for (const q of primes) { if (q * q > n) break; if (n % q === 0) { p = false; break; } } if (p) primes.push(n); }
  const frac = x => Math.floor((x - Math.floor(x)) * 4294967296);
  const K256 = primes.map(p => frac(Math.cbrt(p)));
  const H256 = primes.slice(0, 8).map(p => frac(Math.sqrt(p)));
  const ror = (x, n) => (x >>> n) | (x << (32 - n));

  function sha256(msg) {
    const l = msg.length;
    const padded = new Uint8Array(((l + 9 + 63) >> 6) << 6);
    padded.set(msg); padded[l] = 0x80;
    const dv = new DataView(padded.buffer);
    dv.setUint32(padded.length - 8, Math.floor((l * 8) / 4294967296));
    dv.setUint32(padded.length - 4, (l * 8) >>> 0);
    let H = H256.slice(); const w = new Uint32Array(64);
    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = ror(w[i - 15], 7) ^ ror(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = ror(w[i - 2], 17) ^ ror(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = ror(e, 6) ^ ror(e, 11) ^ ror(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K256[i] + w[i]) >>> 0;
        const S0 = ror(a, 2) ^ ror(a, 13) ^ ror(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H = [H[0] + a, H[1] + b, H[2] + c, H[3] + d, H[4] + e, H[5] + f, H[6] + g, H[7] + h].map(x => x >>> 0);
    }
    const out = new Uint8Array(32); const odv = new DataView(out.buffer);
    H.forEach((x, i) => odv.setUint32(i * 4, x));
    return out;
  }

  function hmacSha256(key, msg) {
    if (key.length > 64) key = sha256(key);
    const k = new Uint8Array(64); k.set(key);
    const ipad = k.map(b => b ^ 0x36), opad = k.map(b => b ^ 0x5c);
    return sha256(concat(opad, sha256(concat(ipad, msg))));
  }

  /* ---------- CRC-16-CCITT (poly 0x1021, init 0xFFFF) ---------- */
  function crc16(bytes) {
    let crc = 0xFFFF;
    for (const b of bytes) { crc ^= b << 8; for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF; }
    return crc;
  }

  /* ---------- Layer 3: our custom packet ----------
     | Preamble 16 | Sync 16 | Version 8 | Msg type 8 | Device ID 32 | Payload len 16 | Payload (var) | CRC 16 | */
  const PREAMBLE = [0xAA, 0xAA], SYNC = [0x2D, 0xD4], VERSION = 0x01, MAX_PAYLOAD = 64;
  const MSGNAME = { 1: 'HELLO', 2: 'CHALLENGE', 3: 'RESPONSE' };

  function buildPacket(type, deviceId, payload) {
    const len = payload.length;
    const body = concat(new Uint8Array([VERSION, type]), u32bytes(deviceId), new Uint8Array([(len >> 8) & 255, len & 255]), payload);
    const crc = crc16(body);
    const bytes = concat(new Uint8Array(PREAMBLE), new Uint8Array(SYNC), body, new Uint8Array([crc >> 8, crc & 255]));
    const hx = n => '0x' + n.toString(16).toUpperCase().padStart(2, '0');
    const pv = len === 0 ? '(empty)' : (len > 6 ? toHex(payload.slice(0, 6)) + '… (' + len + ' B)' : toHex(payload) + ' (' + len + ' B)');
    let off = 0; const fields = [];
    const add = (key, name, bitLen, val, role) => { fields.push({ key, name, bitOff: off, bitLen, val, role }); off += bitLen; };
    add('pre', 'Preamble', 16, '0xAAAA', 'Alternating 1010… pattern: lets the receiver calibrate its threshold and bit timing.');
    add('sync', 'Sync word', 16, '0x2DD4', 'Fixed pattern that marks the exact first bit of the header.');
    add('ver', 'Version', 8, hx(VERSION), 'Protocol version, so future changes stay compatible.');
    add('type', 'Message type', 8, hx(type) + ' ' + MSGNAME[type], '1 = HELLO, 2 = CHALLENGE, 3 = RESPONSE.');
    add('id', 'Device ID', 32, '0x' + toHex(u32bytes(deviceId)).toUpperCase(), 'Identifies the sender.');
    add('len', 'Payload length', 16, String(len) + ' B', 'How many payload bytes follow.');
    add('payload', 'Payload', len * 8, pv, 'Variable part: challenge (nonce) or HMAC response.');
    add('crc', 'CRC-16', 16, '0x' + crc.toString(16).toUpperCase().padStart(4, '0'), 'Checksum over Version…Payload: detects bit errors.');
    return { bytes, fields, type, deviceId, payload, crc, nBits: off };
  }

  /* Layer 3 receive side: search the sync word in the received bit stream, parse, verify CRC. */
  function decodeBits(bits) {
    const sync = bytesToBits(SYNC);
    let idx = -1;
    for (let i = 0; i + 16 <= bits.length; i++) { let m = true; for (let k = 0; k < 16; k++) if (bits[i + k] !== sync[k]) { m = false; break; } if (m) { idx = i; break; } }
    if (idx < 0) return { ok: false, stage: 'sync', reason: 'Sync word 0x2DD4 not found – the receiver never locks onto a frame, so everything is ignored.' };
    let p = idx + 16;
    if (p + 64 > bits.length) return { ok: false, stage: 'parse', syncIdx: idx, reason: 'Frame truncated – header incomplete.' };
    const rd = n => { let v = 0; for (let i = 0; i < n; i++) v = v * 2 + bits[p + i]; p += n; return v; };
    const ver = rd(8), type = rd(8), devId = rd(32), len = rd(16);
    if (len > MAX_PAYLOAD) return { ok: false, stage: 'parse', syncIdx: idx, ver, type, devId, len, reason: 'Payload length field = ' + len + ' B is impossible (max ' + MAX_PAYLOAD + ') – header was corrupted.' };
    if (p + len * 8 + 16 > bits.length) return { ok: false, stage: 'parse', syncIdx: idx, ver, type, devId, len, reason: 'Frame truncated – payload/CRC missing.' };
    const payload = bitsToBytes(bits.slice(p, p + len * 8)); p += len * 8;
    const crcRx = rd(16);
    const body = concat(new Uint8Array([ver, type]), u32bytes(devId), new Uint8Array([(len >> 8) & 255, len & 255]), payload);
    const crcCalc = crc16(body);
    const base = { syncIdx: idx, ver, type, devId, len, payload, crcRx, crcCalc };
    if (crcRx !== crcCalc) return Object.assign({ ok: false, stage: 'crc', reason: 'CRC mismatch (received 0x' + crcRx.toString(16).toUpperCase().padStart(4, '0') + ', calculated 0x' + crcCalc.toString(16).toUpperCase().padStart(4, '0') + ') – bits were corrupted in the air.' }, base);
    if (ver !== VERSION) return Object.assign({ ok: false, stage: 'ver', reason: 'Unsupported protocol version.' }, base);
    return Object.assign({ ok: true, reason: 'OK' }, base);
  }

  /* ---------- Layer 1/2: noisy channel + receiver chain ----------
     We model the receiver at the "envelope" level: for every bit period the envelope detector
     outputs   level = (tone present ? A : 0) + noise.
     A shrinks with distance, noise is gaussian. The comparator threshold is calibrated from the
     preamble (average of its "1" levels and "0" levels). */
  function gauss() { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

  function channel(bits, opt) {
    const d = opt.distance, noise = opt.noise;
    const A = 1 / (1 + 0.35 * d * d);          // attenuation with distance
    const sigma = (noise / 100) * 0.5;          // envelope noise std-dev
    const flips = new Set(opt.flips || []);
    const air = bits.map((b, i) => flips.has(i) ? (b ? 0.05 * A : 0.95 * A) : (b ? A : 0));
    const levels = air.map(a => Math.max(0, a + gauss() * sigma));
    let s1 = 0, n1 = 0, s0 = 0, n0 = 0;
    for (let i = 0; i < 16; i++) { if (bits[i]) { s1 += levels[i]; n1++; } else { s0 += levels[i]; n0++; } }
    const thr = (s1 / n1 + s0 / n0) / 2;
    const rxBits = levels.map(l => l > thr ? 1 : 0);
    const errors = new Set(); rxBits.forEach((b, i) => { if (b !== bits[i]) errors.add(i); });
    return { A, sigma, air, levels, thr, rxBits, errors, flips };
  }

  return { concat, toHex, utf8, u32bytes, equalBytes, bytesToBits, bitsToBytes, sha256, hmacSha256, crc16, buildPacket, decodeBits, channel, MSGNAME };
})();
if (typeof module !== 'undefined') module.exports = UC;
