'use strict';
/* =====================================================================
   app.js – the simulation: UI, animation engine and the protocol scenarios
   ===================================================================== */

/* ---------------------------------------------------------------- constants */
const BITRATE = 250, BIT_MS = 1000 / BITRATE;              // 250 bit/s  → 4 ms per bit → 160 carrier cycles per bit
const TOKEN_ID = 0xA1B2C3D4, LOCK_ID = 0x10C40001;
const MSG = { HELLO: 1, CHALLENGE: 2, RESPONSE: 3 };
const MSGNAME = UC.MSGNAME;
const KEY_OK = UC.sha256(UC.utf8('DIC-LAB-ultrasonic-shared-secret'));
const KEY_BAD = UC.sha256(UC.utf8('attacker-guessed-key'));
const SESSION_TIMEOUT_S = 5, DOOR_OPEN_S = 5;
const FC = ['#64748b', '#8b5cf6', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#3b82f6', '#ec4899']; // field colours
const env = { distance: 0.5, noise: 10 };

const $ = (s, r = document) => r.querySelector(s);
const hex = UC.toHex;
const h32 = n => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
const short = (b, n = 8) => hex(b.slice(0, n)) + (b.length > n ? '…' : '');

const LAYERS = {
  5: { name: 'Application & Access-Control', role: 'Final decision – what happens after authentication' },
  4: { name: 'Authentication & Session', role: 'Security layer – HMAC-SHA256 challenge–response' },
  3: { name: 'Packet Communication', role: 'Message understanding – frames bits, adds CRC' },
  2: { name: 'Signal Encoding & Decoding', role: 'Digital info ⇄ on/off tone pattern (OOK)' },
  1: { name: 'Ultrasonic Physical', role: 'Electrical signal ⇄ 40 kHz ultrasound' }
};
const COMP = {
  tok: {
    5: ['Push-button', 'ESP32 firmware (app logic)'],
    4: ['HMAC-SHA256 (mbedTLS)', 'Secret key K in flash'],
    3: ['Packet builder / parser', 'CRC-16-CCITT'],
    2: ['OOK encoder (ESP32 timer)', 'Threshold bit decoder'],
    1: ['TX: PWM → MOSFET driver → 40 kHz transducer', 'RX: receiver → BPF → amp → envelope → comparator']
  },
  lock: {
    5: ['Access-control state machine', 'Lock driver: MOSFET + solenoid/relay'],
    4: ['HMAC-SHA256 verify', 'Random challenge (ESP32 hardware RNG)', 'Session timer + one-time nonce'],
    3: ['Packet builder / parser', 'CRC-16-CCITT'],
    2: ['OOK encoder (ESP32 timer)', 'Threshold bit decoder'],
    1: ['TX: PWM → MOSFET driver → 40 kHz transducer', 'RX: receiver → BPF → amp → envelope → comparator']
  }
};
const HW = {
  tx: [
    { n: 'ESP32', s: 'GPIO / LEDC', cap: 'Layer-2 bit stream arrives on a GPIO pin (3.3 V logic). Bit = 1 → enable the carrier, bit = 0 → carrier off.' },
    { n: 'PWM signal generation', s: '40 kHz, 50 % duty', cap: 'A 40 kHz square wave is generated – but only while the bit is 1 (gated). This makes the On-Off-Keying bursts.' },
    { n: 'MOSFET driver', s: 'gate driver + MOSFET', cap: 'The weak 3.3 V / few-mA PWM signal is boosted to a strong, higher-voltage drive that can swing the transducer.' },
    { n: '40 kHz transducer', s: 'piezo, resonant 40 kHz', cap: 'The piezo disc vibrates at 40 kHz → a mechanical pressure wave is created.' },
    { n: 'Ultrasonic sound', s: 'inaudible (> 20 kHz)', cap: 'Bursts of 40 kHz sound leave the device. A burst = bit 1, silence = bit 0.' }
  ],
  rx: [
    { n: 'Ultrasonic receiver', s: 'piezo, resonant 40 kHz', cap: 'Sound pressure is converted back to a tiny (millivolt) 40 kHz electrical signal – plus noise.' },
    { n: 'Band-pass filter', s: 'centre 40 kHz', cap: 'Passes only ≈ 40 kHz and rejects speech, music, machinery noise.' },
    { n: 'Amplifier', s: 'op-amp, gain ≈ 100–1000', cap: 'The millivolt signal is amplified to volts so the next stages can work with it.' },
    { n: 'Envelope detector', s: 'diode + RC filter', cap: 'Rectifies the 40 kHz carrier and smooths it: tone present → high level, no tone → low level.' },
    { n: 'Comparator', s: 'e.g. LM393', cap: 'Compares the envelope with a threshold → clean digital 1 / 0.' },
    { n: 'ESP32 GPIO', s: 'timer sampling', cap: 'The ESP32 samples the pin once per bit time (4 ms) and hands the bits up to Layer 2.' }
  ]
};
const LSTATES = {
  LOCKED: 'LOCKED', WAITING: 'WAITING-FOR-TOKEN', AUTH: 'AUTHENTICATING', GRANTED: 'ACCESS-GRANTED',
  DENIED: 'ACCESS-DENIED', UNLOCKING: 'UNLOCKING', LOCKING: 'LOCKING', ERROR: 'ERROR'
};

/* ---------------------------------------------------------------- build static UI */
function buildDevice(side) {
  const el = $(side === 'tok' ? '#devTok' : '#devLock');
  el.className = 'device';
  el.id = side === 'tok' ? 'devTok' : 'devLock';
  const layers = [5, 4, 3, 2, 1].map(l => `
    <div class="layer L${l}" id="${side}-L${l}" data-layer="${l}" title="Click to inspect Layer ${l} in the 5-Layer Deep Dive">
      <div class="lay-top"><span class="lnum">L${l}</span><b>${LAYERS[l].name}</b><span class="lay-info" title="Inspect Layer ${l}">ℹ</span></div>
      <div class="lay-role">${LAYERS[l].role}</div>
      <div class="lay-comp">${COMP[side][l].map(c => `<span class="tag">${c}</span>`).join('')}</div>
      <div class="lay-doing" id="${side}-L${l}-doing">—</div>
    </div>`).join('');
  const extra = side === 'tok'
    ? `<div class="tokbtn" id="tokBtn">${typeof GFX !== 'undefined' ? GFX.tokBtnSvg(false) : '🔘'} <span>Activation button</span></div>`
    : `<div class="door" id="door"><div class="door-ico" id="doorIco">${typeof GFX !== 'undefined' ? GFX.doorSvg('locked') : '🔒'}</div><div><div class="door-t" id="doorTxt">DOOR LOCKED</div><div class="door-s" id="solTxt">Bolt extended · MOSFET OFF</div><div class="holdbar"><i id="holdBar"></i></div></div></div>`;
  el.innerHTML = `
    <div class="dev-head"><span class="dev-icon" id="${side}-icon">${side === 'tok' ? '🔑' : '🚪'}</span>
      <div><h2 id="${side}-title">${side === 'tok' ? 'ACCESS TOKEN' : 'LOCK CONTROLLER'}</h2><div class="dev-sub" id="${side}-sub"></div></div>
      <button type="button" class="inside-btn" data-side="${side}" title="See the physical hardware inside">🔍 Inside</button><span class="badge" id="${side}-badge">IDLE</span></div>
    ${layers}${extra}`;
}
buildDevice('tok'); buildDevice('lock');
$('#lock-sub').textContent = 'ID ' + h32(LOCK_ID) + ' · stores key K';
$('#legend').innerHTML = [5, 4, 3, 2, 1].map(l =>
  `<button type="button" class="lg" data-layer="${l}" style="border-color:var(--l${l});color:var(--l${l})">L${l} ${LAYERS[l].name}</button>`
).join('');

function buildHw(kind) {
  $('#hw' + (kind === 'tx' ? 'Tx' : 'Rx')).innerHTML = HW[kind].map((b, i) => `<div class="hw-b" id="hw-${kind}-${i}"><b>${b.n}</b><span>${b.s}</span>${typeof GFX !== 'undefined' ? GFX.hwSparkline(kind, i) : ''}</div>`).join('');
}
buildHw('tx'); buildHw('rx');

/* click any L1-L5 card or legend pill to jump to 5-Layer Deep Dive */
document.addEventListener('click', e => {
  const lg = e.target.closest('#legend .lg');
  if (lg && typeof LAYERS_UI !== 'undefined') { LAYERS_UI.select(+lg.dataset.layer, true); return; }
  const card = e.target.closest('.layer[data-layer]');
  if (card && typeof LAYERS_UI !== 'undefined') { LAYERS_UI.select(+card.dataset.layer, true); }
});

/* state machine drawing */
const NODES = {
  LOCKED: [80, 124], WAITING: [270, 124], AUTH: [460, 124], GRANTED: [650, 124],
  ERROR: [270, 44], DENIED: [460, 44], UNLOCKING: [650, 204], LOCKING: [80, 204]
};
const EDGES = {
  'LOCKED>WAITING': ['M145 124H205', 'HELLO rx', 175, 116, 'middle'],
  'WAITING>AUTH': ['M335 124H395', 'RESP rx', 365, 116, 'middle'],
  'AUTH>GRANTED': ['M525 124H585', 'HMAC ✔', 555, 116, 'middle'],
  'GRANTED>UNLOCKING': ['M650 141V187', 'drive solenoid', 656, 166],
  'UNLOCKING>LOCKING': ['M585 204H145', 'after 5 s hold', 365, 196, 'middle'],
  'LOCKING>LOCKED': ['M80 187V141', 'bolt back', 86, 166],
  'WAITING>ERROR': ['M270 107V61', 'timeout / CRC fail', 276, 86],
  'AUTH>DENIED': ['M460 107V61', 'HMAC ✘', 466, 86],
  'ERROR>LOCKED': ['M205 44H80V107', 'recover', 130, 36],
  'DENIED>LOCKED': ['M460 27V10H60V107', 'reject, stay locked', 260, 3, 'middle']
};
(function drawFsm() {
  const svg = $('#fsm');
  let s = `<defs><filter id="fsmGlow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#3a4a7c"/></marker>
  <marker id="arrOn" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#fbbf24"/></marker></defs>
  <g stroke="rgba(148,163,184,0.06)" stroke-width="1">${Array.from({length: 12}, (_, i) => `<line x1="${i*65}" y1="-12" x2="${i*65}" y2="250"/>`).join('')}${Array.from({length: 6}, (_, i) => `<line x1="0" y1="${i*48-10}" x2="740" y2="${i*48-10}"/>`).join('')}</g>`;
  for (const k in EDGES) { const e = EDGES[k]; s += `<path class="edge" id="e-${k.replace('>', '-')}" d="${e[0]}"/><text class="elabel" id="el-${k.replace('>', '-')}" x="${e[2]}" y="${e[3]}" text-anchor="${e[4] || 'start'}">${e[1]}</text>`; }
  for (const k in NODES) { const [x, y] = NODES[k]; const cls = k === 'GRANTED' ? 'good' : (k === 'DENIED' || k === 'ERROR' ? 'bad' : ''); s += `<g class="node ${cls}" id="n-${k}"><rect x="${x - 65}" y="${y - 17}" width="130" height="34"/><text x="${x}" y="${y}">${LSTATES[k]}</text></g>`; }
  svg.innerHTML = s;
})();

/* ---------------------------------------------------------------- engine */
const E = { gen: 0, mode: 'auto', speed: 1, waiting: null, running: false, paused: false, pauseResolvers: [], stepNo: 0, simT: 0, actor: 'token', airDir: null };
class Abort extends Error { }
function waitIfPaused(g) {
  if (g !== E.gen) return Promise.reject(new Abort());
  if (!E.paused) return Promise.resolve();
  return new Promise(res => E.pauseResolvers.push(res)).then(() => { if (g !== E.gen) throw new Abort(); });
}
function togglePause(force) {
  if (!E.running && force === undefined) return;
  E.paused = force === undefined ? !E.paused : force;
  const btn = $('#btnPause');
  btn.textContent = E.paused ? '▶ Resume' : '⏸ Pause';
  btn.classList.toggle('paused', E.paused);
  if (E.paused) setSysStatus('PAUSED', 'warn');
  else {
    setSysStatus(LSTATES[lock.state] || lock.state, lock.state === 'GRANTED' || lock.state === 'UNLOCKING' ? 'ok' : (lock.state === 'DENIED' || lock.state === 'ERROR' ? 'bad' : ''));
    const list = E.pauseResolvers.splice(0);
    list.forEach(r => r());
  }
}
const rt = ms => {
  const g = E.gen;
  return new Promise(r => setTimeout(r, ms))
    .then(() => { if (g !== E.gen) throw new Abort(); })
    .then(() => waitIfPaused(g));
};
const sleep = ms => rt(ms / E.speed);
function anim(ms, fn) {
  const g = E.gen;
  return new Promise((res, rej) => {
    const d = ms / E.speed;
    let last = performance.now(), elapsed = 0;
    (function f(now) {
      if (g !== E.gen) { rej(new Abort()); return; }
      const dt = now - last; last = now;
      if (!E.paused) elapsed += dt;
      const t = Math.min(1, elapsed / d);
      fn(t);
      if (t < 1) requestAnimationFrame(f); else res();
    })(last);
  });
}
function setNext(on) { $('#btnNext').disabled = !on; $('#btnNext').classList.toggle('pulse', on); }

async function step(info, animFn) {
  const g = E.gen;
  await waitIfPaused(g);
  E.stepNo++;
  showNarr(info);
  if (animFn) await animFn();
  if (g !== E.gen) throw new Abort();
  if (E.mode === 'step') { setNext(true); await new Promise(r => E.waiting = r); setNext(false); E.waiting = null; }
  else await sleep(700 + (info.what ? info.what.replace(/<[^>]+>/g, '').length * 7 : 0));
  if (g !== E.gen) throw new Abort();
  await waitIfPaused(g);
}
function showNarr(info) {
  $('#stepNo').textContent = 'STEP ' + E.stepNo;
  $('#barStep').textContent = 'Step ' + E.stepNo + ' · ' + (info.title || '').replace(/<[^>]+>/g, '');
  $('#narrTitle').innerHTML = info.title || '';
  $('#narrWhat').innerHTML = info.what || '';
  $('#narrComp').innerHTML = info.comp || '';
  $('#narrData').innerHTML = info.data || '';
  $('#narrOut').textContent = ''; $('#narr').classList.remove('good', 'badc');
  highlight(info.hl || []);
  (info.doing || []).forEach(d => setDoing(d[0], d[1], d[2]));
}
function outcome(ok, text) {
  $('#narr').classList.add(ok ? 'good' : 'badc');
  const o = $('#narrOut'); o.textContent = text; o.style.color = ok ? 'var(--ok)' : 'var(--bad)';
  setSysStatus(text, ok ? 'ok' : 'bad');
}
function setSysStatus(text, tone = '') {
  const el = $('#sysStatus');
  if (!el) return;
  el.textContent = text;
  el.className = 'sys-status' + (tone ? ' ' + tone : '');
}
function highlight(list) {
  document.querySelectorAll('.layer.active').forEach(x => x.classList.remove('active'));
  list.forEach(([s, l]) => $('#' + s + '-L' + l).classList.add('active'));
  if (typeof LAYERS_UI !== 'undefined' && typeof LAYERS_UI.syncLive === 'function') {
    LAYERS_UI.syncLive(list.map(x => x[1]));
  }
}
function setDoing(side, layer, text) { $('#' + side + '-L' + layer + '-doing').innerHTML = text; }
function badge(side, text) { $('#' + side + '-badge').textContent = text; }

/* handshake stepper */
function resetHs() {
  document.querySelectorAll('#hsBar .hs-step').forEach(el => el.classList.remove('active', 'ok', 'fail'));
}
function setHs(stage, status) {
  const el = document.querySelector(`#hsBar .hs-step[data-hs="${stage}"]`);
  if (!el) return;
  el.classList.remove('active', 'ok', 'fail');
  if (status) el.classList.add(status);
}

/* simulated clock + log with filters */
let logFilter = 'all';
function applyLogFilter() {
  document.querySelectorAll('#log > div').forEach(d => {
    const kind = d.dataset.kind || 'info';
    const show = logFilter === 'all' || (logFilter === 'crypto' && kind === 'crypto') || (logFilter === 'errors' && (kind === 'bad' || kind === 'warn'));
    d.style.display = show ? '' : 'none';
  });
}
function log(who, msg, cls = '') {
  const d = document.createElement('div');
  const isCrypto = /L4|HMAC|ATTACKER|nonce|replay|MITM/i.test(who + ' ' + msg);
  d.dataset.kind = (cls === 'bad') ? 'bad' : (cls === 'warn' ? 'warn' : (isCrypto ? 'crypto' : 'info'));
  d.innerHTML = `<span class="t">[t=${E.simT.toFixed(2)}s]</span> <b class="s">${who}</b> <span class="${cls}">${msg}</span>`;
  $('#log').appendChild(d);
  applyLogFilter();
  $('#log').scrollTop = 1e9;
}

/* chip (the "packet" that travels through the layers) */
async function chipTo(target, label, kind, sub) {
  const chip = $('#chip'), stage = $('#stage'), el = $('#' + target);
  const wasHidden = chip.classList.contains('hidden');
  chip.className = 'chip k' + (kind || '') + (wasHidden ? ' hidden' : '');
  chip.innerHTML = label + (sub ? `<small>${sub}</small>` : '');
  const st = stage.getBoundingClientRect(), r = el.getBoundingClientRect(), w = chip.offsetWidth;
  let x;
  if (target.startsWith('tok-')) x = r.right - st.left + 6 + w / 2;
  else if (target.startsWith('lock-')) x = r.left - st.left - 6 - w / 2;
  else x = r.left - st.left + r.width / 2;
  const y = r.top - st.top + r.height / 2;
  if (wasHidden) { chip.style.transition = 'none'; chip.style.left = x + 'px'; chip.style.top = y + 'px'; void chip.offsetWidth; chip.style.transition = ''; chip.classList.remove('hidden'); await sleep(150); }
  else { chip.style.left = x + 'px'; chip.style.top = y + 'px'; await sleep(800); }
}
function hideChip() { $('#chip').classList.add('hidden'); }

/* ---------------------------------------------------------------- scope (with scrub, zoom, jump) */
const scope = { canvas: $('#scope'), total: 0, bits: [], ch: null, fields: [], prog: [0, 0, 0, 0, 0], follow: 0, win: 44, manual: false, scrub: 0 };
const ROWLAB = [
  'L2  TX bit stream (ESP32 GPIO out)',
  'L1  Transducer drive – 40 kHz OOK burst',
  'AIR  signal at the receiver transducer (attenuated + noise)',
  'L1  Envelope detector output   (dashed = comparator threshold)',
  'L1→L2  Comparator output → ESP32 RX pin   (red = bit error)'
];
function hashN(i) { let x = (i * 374761393 + 668265263) | 0; x = (x ^ (x >>> 13)) * 1274126177 | 0; return ((x ^ (x >>> 16)) >>> 0) / 4294967295; }
function syncScopeControls() {
  const s = $('#scopeScrub');
  if (!s) return;
  if (!scope.total) { s.disabled = true; s.value = 0; return; }
  s.disabled = false;
  const maxStart = Math.max(0, scope.total - scope.win);
  s.max = maxStart;
  if (scope.manual) s.value = Math.min(maxStart, scope.scrub);
  else {
    const cur = scope.prog[scope.follow];
    s.value = Math.max(0, Math.min(maxStart, Math.round(cur - scope.win * 0.7)));
  }
  $('#scopeAuto').classList.toggle('active', !scope.manual);
}
function drawScope() {
  const c = scope.canvas, dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
  if (!w) return;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  g.font = '11px Segoe UI, Arial'; g.textBaseline = 'middle';
  if (!scope.total) { g.fillStyle = '#6b7bb0'; g.textAlign = 'center'; g.fillText('Waiting for a transmission… (run a scenario)', w / 2, h / 2); return; }
  const WIN = Math.min(scope.win, scope.total), LM = 6, RM = 6, bw = (w - LM - RM) / WIN, stripH = 22, rowH = (h - stripH - 4) / 5;
  const cur = scope.prog[scope.follow];
  const maxStart = Math.max(0, scope.total - WIN);
  const ws = scope.manual ? Math.max(0, Math.min(maxStart, scope.scrub)) : Math.max(0, Math.min(maxStart, cur - WIN * 0.7));
  const X = i => LM + (i - ws) * bw;
  // field strip
  scope.fields.forEach((f, k) => {
    const x0 = Math.max(LM, X(f.bitOff)), x1 = Math.min(w - RM, X(f.bitOff + f.bitLen));
    if (x1 <= x0) return;
    g.fillStyle = FC[k]; g.globalAlpha = .88; g.fillRect(x0, 1, x1 - x0, stripH - 3); g.globalAlpha = 1;
    if (x1 - x0 > 38) { g.fillStyle = '#fff'; g.textAlign = 'center'; g.fillText(f.name, (x0 + x1) / 2, stripH / 2 - 1); }
  });
  const ch = scope.ch;
  for (let r = 0; r < 5; r++) {
    const top = stripH + 4 + r * rowH, mid = top + rowH / 2 + 5, amp = (rowH - 20) / 2;
    g.fillStyle = r % 2 ? 'rgba(255,255,255,.015)' : 'rgba(255,255,255,.04)'; g.fillRect(0, top, w, rowH);
    g.fillStyle = '#8f9cc4'; g.textAlign = 'left'; g.fillText(ROWLAB[r], LM + 2, top + 8);
    const xmax = scope.manual ? (w - RM) : Math.min(w - RM, X(scope.prog[r]));
    if (xmax <= LM) continue;
    g.save(); g.beginPath(); g.rect(LM, top, xmax - LM, rowH); g.clip();
    const i0 = Math.floor(ws), i1 = Math.min(scope.total, Math.ceil(ws + WIN) + 1);
    // interference shading
    if (ch.flips.size && (r === 2 || r === 3)) { g.fillStyle = 'rgba(251,191,36,.18)'; ch.flips.forEach(i => { if (i >= i0 && i < i1) g.fillRect(X(i), top + 12, bw, rowH - 12); }); }
    // bit separators
    g.strokeStyle = 'rgba(255,255,255,.06)'; g.lineWidth = 1; g.beginPath(); for (let i = i0; i <= i1; i++) { g.moveTo(X(i), top + 12); g.lineTo(X(i), top + rowH); } g.stroke();
    if (r === 0 || r === 4) { // digital rows
      const bits = r === 0 ? scope.bits : ch.rxBits, yH = top + 18, yL = top + rowH - 6;
      g.lineWidth = 2; g.strokeStyle = r === 0 ? '#34d399' : '#38bdf8'; g.beginPath();
      for (let i = i0; i < i1; i++) { const y = bits[i] ? yH : yL; if (i === i0) g.moveTo(X(i), y); else g.lineTo(X(i), y); g.lineTo(X(i + 1), y); }
      g.stroke();
      g.textAlign = 'center';
      for (let i = i0; i < i1; i++) {
        const bad = r === 4 && ch.errors.has(i);
        if (bad) { g.fillStyle = 'rgba(239,68,68,.35)'; g.fillRect(X(i), top + 12, bw, rowH - 12); }
        g.fillStyle = bad ? '#fecaca' : '#cfd8ff'; if (bw > 12) g.fillText(bits[i], X(i) + bw / 2, (bits[i] ? yH + 9 : yL - 9));
      }
    } else if (r === 1) { // drive carrier
      g.lineWidth = 1.4; g.strokeStyle = '#f472b6'; g.beginPath();
      for (let i = i0; i < i1; i++) {
        const xa = X(i), xb = X(i + 1);
        if (scope.bits[i]) { for (let px = 0; px <= bw; px += 1.2) { const y = mid - Math.sin(px / bw * Math.PI * 2 * 5) * amp; if (px === 0 && i === i0) g.moveTo(xa, y); else g.lineTo(xa + px, y); } }
        else { if (i === i0) g.moveTo(xa, mid); g.lineTo(xb, mid); }
      }
      g.stroke();
    } else if (r === 2) { // air signal with noise
      g.lineWidth = 1.2; g.strokeStyle = '#fbbf24'; g.beginPath(); let first = true;
      for (let i = i0; i < i1; i++) {
        const xa = X(i), a = ch.air[i];
        for (let px = 0; px <= bw; px += 1.2) {
          const nz = (hashN(i * 977 + Math.floor(px * 3)) - 0.5) * 2 * ch.sigma * 2.2;
          const y = mid - (a * Math.sin(px / bw * Math.PI * 2 * 5) + nz) * amp * 1.05;
          if (first) { g.moveTo(xa + px, y); first = false; } else g.lineTo(xa + px, y);
        }
      }
      g.stroke();
    } else if (r === 3) { // envelope + threshold
      const yb = top + rowH - 6, hh = rowH - 22;
      g.lineWidth = 2; g.strokeStyle = '#34d399'; g.beginPath();
      let v = i0 > 0 ? ch.levels[i0 - 1] : 0, first = true;
      for (let i = i0; i < i1; i++) {
        for (let px = 0; px <= bw; px += 1.5) { v += (ch.levels[i] - v) * (1 - Math.exp(-1.5 / (0.28 * bw))); const y = yb - Math.min(1.15, v) * hh; if (first) { g.moveTo(X(i) + px, y); first = false; } else g.lineTo(X(i) + px, y); }
      }
      g.stroke();
      const yt = yb - ch.thr * hh; g.setLineDash([5, 4]); g.strokeStyle = '#ef4444'; g.lineWidth = 1.3; g.beginPath(); g.moveTo(LM, yt); g.lineTo(w - RM, yt); g.stroke(); g.setLineDash([]);
    }
    g.restore();
  }
  // cursor
  if (!scope.manual) {
    const xc = X(cur);
    if (cur > 0 && cur < scope.total && xc > LM && xc < w - RM) { g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(xc, stripH); g.lineTo(xc, h); g.stroke(); }
  }
  syncScopeControls();
}
(function loop() { drawScope(); requestAnimationFrame(loop); })();

/* scope control bindings */
$('#scopeScrub').oninput = e => {
  if (!scope.total) return;
  scope.manual = true;
  scope.scrub = +e.target.value;
  $('#scopeAuto').classList.remove('active');
};
document.querySelectorAll('.sc-zoom').forEach(btn => {
  btn.onclick = () => {
    scope.win = +btn.dataset.win;
    document.querySelectorAll('.sc-zoom').forEach(b => b.classList.toggle('active', b === btn));
    if (scope.manual) scope.scrub = Math.max(0, Math.min(Math.max(0, scope.total - scope.win), scope.scrub));
  };
});
document.querySelectorAll('.sc-jump').forEach(btn => {
  btn.onclick = () => {
    if (!scope.total || !scope.fields.length) return;
    const f = scope.fields.find(x => x.key === btn.dataset.jump);
    if (!f) return;
    scope.manual = true;
    scope.scrub = Math.max(0, Math.min(Math.max(0, scope.total - scope.win), f.bitOff - 2));
    $('#scopeAuto').classList.remove('active');
  };
});
$('#scopeAuto').onclick = () => {
  scope.manual = false;
  $('#scopeAuto').classList.add('active');
};

/* ---------------------------------------------------------------- packet inspector (interactive field click) */
let lastPkt = null, lastTxBits = [];
function frameBlocks(pkt) {
  return `<div class="fblocks">${pkt.fields.map((f, i) => `<div class="fb" data-fkey="${f.key}" data-idx="${i}" style="--c:${FC[i]}" title="${f.role}"><div class="fb-n">${f.name}</div><div class="fb-b">${f.bitLen} bits</div><div class="fb-v">${f.val}</div></div>`).join('')}</div>`;
}
function bitsHTML(bits, fields, errs) {
  let s = '';
  fields.forEach((f, i) => {
    s += `<span class="bf" data-fkey="${f.key}" style="--c:${FC[i]}" title="${f.name}">`;
    for (let k = f.bitOff; k < f.bitOff + f.bitLen; k++) s += (errs && errs.has(k)) ? `<i>${bits[k]}</i>` : bits[k];
    s += '</span>';
  });
  return s;
}
document.addEventListener('click', e => {
  const fb = e.target.closest('.fb[data-fkey]');
  if (!fb || !lastPkt) return;
  const key = fb.dataset.fkey;
  const field = lastPkt.fields.find(f => f.key === key);
  if (!field) return;
  document.querySelectorAll('.fb.sel').forEach(x => x.classList.remove('sel'));
  document.querySelectorAll('.bf.sel').forEach(x => x.classList.remove('sel'));
  fb.classList.add('sel');
  document.querySelectorAll(`.bf[data-fkey="${key}"]`).forEach(x => x.classList.add('sel'));
  const slice = lastTxBits.slice(field.bitOff, field.bitOff + field.bitLen).join('');
  $('#pktFieldInfo').innerHTML = `
    <b>${field.name}</b> · bits <code>${field.bitOff}–${field.bitOff + Math.max(0, field.bitLen - 1)}</code> (${field.bitLen} bits) · value <code>${field.val}</code><br>
    <span class="muted">${field.role}</span>
    ${slice ? `<div class="pfi-bits">${slice}</div>` : ''}`;
});

/* ---------------------------------------------------------------- crypto panel */
function cp(id, html) { $('#' + id).innerHTML = html; }
function diffHex(a, b) { let o = ''; for (let i = 0; i < a.length; i++) o += (a[i] === b[i]) ? a[i] : `<span class="d">${a[i]}</span>`; return o; }
function updateDiffStat(aHex, bHex) {
  const el = $('#cpDiffStat');
  if (!el) return;
  let diff = 0;
  const len = Math.max(aHex.length, bHex.length);
  for (let i = 0; i < len; i++) if (aHex[i] !== bHex[i]) diff++;
  const pct = len ? Math.round((diff / len) * 100) : 0;
  if (diff === 0) {
    el.className = 'diff-stat ok';
    el.textContent = `Avalanche check: 0 / ${len} hex chars differ (100% exact match)`;
  } else {
    el.className = 'diff-stat bad';
    el.textContent = `Avalanche check: ${diff} / ${len} hex chars differ (${pct}% hex mismatch — HMAC rejects)`;
  }
}

/* ---------------------------------------------------------------- lock state, door, hardware */
const lock = { state: 'LOCKED', sess: null };
function setLockState(s) {
  const prev = lock.state; lock.state = s;
  document.querySelectorAll('#fsm .node.on').forEach(n => n.classList.remove('on'));
  $('#n-' + s).classList.add('on');
  document.querySelectorAll('#fsm .flash').forEach(n => n.classList.remove('flash'));
  const key = prev + '>' + s, id = key.replace('>', '-');
  if (EDGES[key]) { $('#e-' + id).classList.add('flash'); $('#el-' + id).classList.add('flash'); }
  badge('lock', LSTATES[s]);
  setDoing('lock', 5, 'STATE: ' + prev + ' → ' + s);
  setSysStatus(LSTATES[s], s === 'GRANTED' || s === 'UNLOCKING' ? 'ok' : (s === 'DENIED' || s === 'ERROR' ? 'bad' : (s === 'WAITING' || s === 'AUTH' ? 'warn' : '')));
  log('LOCK·L5', 'state ' + LSTATES[prev] + ' → <b>' + LSTATES[s] + '</b>', s === 'GRANTED' ? 'ok' : (s === 'DENIED' || s === 'ERROR' ? 'bad' : ''));
}
function setDoor(mode) {
  const d = $('#door');
  const map = { locked: ['DOOR LOCKED', 'Bolt extended · MOSFET OFF', false], opening: ['UNLOCKING…', 'GPIO → MOSFET ON → solenoid pulls bolt', true], open: ['DOOR UNLOCKED', 'Bolt retracted · solenoid energised', true], closing: ['LOCKING…', 'MOSFET OFF → spring pushes bolt out', false] };
  const m = map[mode];
  $('#doorIco').innerHTML = typeof GFX !== 'undefined' ? GFX.doorSvg(mode) : (m[2] ? '🔓' : '🔒');
  $('#doorTxt').textContent = m[0]; $('#solTxt').textContent = m[1]; d.classList.toggle('open', m[2]);
  if (typeof GFX !== 'undefined') GFX.setAirState({ doorOpen: m[2] });
}
const HWMAP = { tx: ['esp32', 'pwm', 'mosfetdrv', 'txd', null], rx: ['rxd', 'bpf', 'amp', 'env', 'cmp', 'esp32'] };
function exLive(side, ids) { if (typeof EX !== 'undefined') EX.live(side, ids); }
function exClear() { exLive('tok', []); exLive('lock', []); }
function setHw(kind, idx) {
  const n = HW[kind].length;
  exLive((E.hwSide || { tx: 'tok', rx: 'lock' })[kind], idx >= 0 && idx < n && HWMAP[kind][idx] ? [HWMAP[kind][idx]] : []);
  for (let i = 0; i < n; i++) { const b = $(`#hw-${kind}-${i}`); b.className = 'hw-b' + (idx < 0 ? '' : (i < idx ? ' done' : (i === idx ? ' active' : ''))); if (idx >= n) b.className = 'hw-b done'; }
  $('#hw' + (kind === 'tx' ? 'Tx' : 'Rx') + 'Cap').innerHTML = idx >= 0 && idx < n ? '<b>' + HW[kind][idx].n + ':</b> ' + HW[kind][idx].cap : (idx >= n ? 'Done.' : 'Signal: –');
}
function setActor(actor) {
  E.actor = actor;
  const evil = actor !== 'token';
  $('#devTok').classList.toggle('evil', evil);
  const T = {
    token: ['🔑', 'ACCESS TOKEN', 'ID ' + h32(TOKEN_ID) + ' · holds secret key K'],
    clone: ['🧬', 'CLONED TOKEN', 'ID copied · WRONG secret key'],
    attacker: ['🕵', 'ATTACKER REPLAY DEVICE', 'ID copied · no key · replays old packets'],
    mitm: ['🎭', 'ATTACKER MITM FORGERY', 'Valid CRC-16 recomputed · forged payload']
  }[actor];
  $('#tok-icon').textContent = T[0]; $('#tok-title').textContent = T[1]; $('#tok-sub').textContent = T[2];
  if (typeof GFX !== 'undefined') GFX.setAirState({ actor });
}
function setAir(dir, extra) {
  const a = $('#air');
  a.classList.remove('emit-l2r', 'emit-r2l');
  if (dir) a.classList.add(dir === 'tok' ? 'emit-l2r' : 'emit-r2l');
  if (typeof GFX !== 'undefined') GFX.setAirState(Object.assign({ dir: dir || null }, extra || {}));
}
function updateEnvInfo() {
  const A = 1 / (1 + 0.35 * env.distance ** 2), sigma = env.noise / 100 * 0.5, ratio = (A / 2) / Math.max(sigma, 1e-6);
  const q = ratio > 4 ? ['good', 'excellent – no bit errors expected'] : ratio > 2.5 ? ['ok', 'marginal – occasional bit errors (CRC will catch them)'] : ['bad', 'poor – many bit errors, packets will be dropped'];
  $('#snr').innerHTML = `Signal level <b>${A.toFixed(2)}</b> · noise σ <b>${sigma.toFixed(2)}</b> · link quality: <b style="color:${q[0] === 'good' ? 'var(--ok)' : q[0] === 'ok' ? 'var(--l4)' : 'var(--bad)'}">${q[1]}</b>`;
  $('#tof').textContent = `time of flight ${(env.distance / 343 * 1000).toFixed(2)} ms @ ${env.distance.toFixed(1)} m`;
  if (typeof GFX !== 'undefined') {
    GFX.setAirState({ distance: env.distance, noise: env.noise });
    GFX.renderSnrGauge($('#snrGauge'), env.distance, env.noise);
  }
  document.querySelectorAll('#envPresets .ep-btn').forEach(b => {
    b.classList.toggle('active', Math.abs(+b.dataset.d - env.distance) < 0.05 && +b.dataset.n === env.noise);
  });
}

/* ---------------------------------------------------------------- one full transmission (sender L3 → … → air → … → receiver L3) */
async function transmit(o) {
  const S = o.from, R = S === 'tok' ? 'lock' : 'tok';
  const SN = S === 'lock' ? 'Lock' : (E.actor === 'token' ? 'Token' : (E.actor === 'clone' ? 'Cloned token' : (E.actor === 'mitm' ? 'MitM attacker' : 'Attacker device'))), RN = R === 'lock' ? 'Lock' : 'Token';
  const SL = S === 'lock' ? 'LOCK' : 'TOKEN', RL = R === 'lock' ? 'LOCK' : 'TOKEN';
  const name = MSGNAME[o.type];
  const pkt = UC.buildPacket(o.type, o.devId, o.payload);
  const bits = UC.bytesToBits(pkt.bytes), N = bits.length;
  lastPkt = pkt; lastTxBits = bits;
  const po = pkt.fields.find(f => f.key === 'payload').bitOff;
  const flips = o.corrupt ? [po + 37, po + 41, po + 42, po + 90] : [];
  const ch = UC.channel(bits, { distance: env.distance, noise: env.noise, flips });
  const dec = UC.decodeBits(ch.rxBits);
  const airT = N * BIT_MS / 1000;
  scope.total = N; scope.bits = bits; scope.ch = ch; scope.fields = pkt.fields; scope.prog = [0, 0, 0, 0, 0]; scope.follow = 0; scope.manual = false; scope.scrub = 0;
  $('#scopeInfo').innerHTML = `<b>${name}</b> from ${SN} → ${RN} · ${N} bits ÷ ${BITRATE} bit/s = <b>${airT.toFixed(2)} s</b> on air · signal level ${ch.A.toFixed(2)}, noise σ ${ch.sigma.toFixed(2)}, threshold ${ch.thr.toFixed(2)} · ${ch.errors.size} bit error(s)`;
  $('#pktTx').innerHTML = `<div class="muted">Building ${name} frame…</div>`; $('#pktRx').innerHTML = ''; $('#pktFieldInfo').innerHTML = '';
  E.hwSide = { tx: S, rx: R }; exClear();
  setHw('tx', -1); setHw('rx', -1);
  $('#hwTxOwner').textContent = '— in ' + SN; $('#hwRxOwner').textContent = '— in ' + RN;

  /* --- sender: Layer 3 framing --- */
  badge(S, 'SENDING ' + name);
  await step({
    title: `${SN} · Layer 3 builds the <u>${name}</u> packet`,
    what: `Layer 3 wraps the message in our custom frame: <b>Preamble 16 + Sync 16 + Version 8 + Msg type 8 + Device ID 32 + Payload length 16 + Payload (variable) + CRC 16</b>. The CRC is calculated over Version…Payload so the receiver can detect corrupted bits. Result: <b>${N} bits</b>.`,
    comp: 'Packet builder + CRC-16-CCITT routine in ESP32 firmware',
    data: `type=${name} · deviceID=${h32(o.devId)} · payload=${o.payload.length} B${o.payload.length ? ' (' + short(o.payload, 8) + ')' : ''} · CRC=0x${pkt.crc.toString(16).toUpperCase().padStart(4, '0')}`,
    hl: [[S, 3]], doing: [[S, 3, `frame ${name}: ${N} bits, CRC 0x${pkt.crc.toString(16).toUpperCase()}`]]
  }, async () => {
    if (o.origin === 5) await chipTo(S + '-L4', 'Session layer', 4, 'no crypto needed');
    await chipTo(S + '-L3', name + ' frame', 3, N + ' bits');
    $('#pktTx').innerHTML = `<div class="pkt-title">① ${SN} → TX frame (${N} bits · click a field to inspect)</div>${frameBlocks(pkt)}<div class="bitstr">${bitsHTML(bits, pkt.fields)}</div>`;
    log(SL + '·L3', `framed ${name} (${N} bits, CRC 0x${pkt.crc.toString(16).toUpperCase().padStart(4, '0')})`);
  });

  /* --- sender: Layer 2 OOK --- */
  await step({
    title: `${SN} · Layer 2 encodes bits → OOK pattern`,
    what: `Layer 2 turns every bit into an on/off pattern (<b>On-Off Keying</b>): bit <b>1</b> = 40 kHz tone for ${BIT_MS} ms, bit <b>0</b> = silence for ${BIT_MS} ms. At ${BITRATE} bit/s the ${N}-bit frame lasts <b>${airT.toFixed(2)} s</b>. The alternating preamble (1010…) lets the receiver calibrate its threshold; the sync word marks the frame start.`,
    comp: 'OOK encoder – ESP32 hardware timer ticks every 4 ms and outputs the next bit',
    hl: [[S, 2]], doing: [[S, 2, `OOK: 1→tone, 0→silence · ${BITRATE} bit/s`]]
  }, async () => {
    await chipTo(S + '-L2', 'Bit stream', 2, '1 = tone · 0 = quiet');
    scope.follow = 0; await anim(1600, t => scope.prog[0] = t * N);
  });

  /* --- sender: Layer 1 hardware --- */
  await step({
    title: `${SN} · Layer 1 transmit circuit makes the sound`,
    what: `The bit stream now enters the <b>transmitter circuit</b>: ESP32 → PWM signal generation → MOSFET driver → 40 kHz transducer → ultrasonic sound. While a bit is 1 the PWM output toggles at 40 kHz; during a 0 it stays off. Watch the blocks light up in order and the drive waveform being drawn on the scope.`,
    comp: 'ESP32 LEDC PWM (40 kHz) · MOSFET driver · 40 kHz piezo transmitter',
    hl: [[S, 1]], doing: [[S, 1, 'TX chain active → 40 kHz bursts']]
  }, async () => {
    await chipTo(S + '-L1', 'Electrical', 1, '40 kHz drive');
    scope.follow = 1;
    await anim(2600, t => { setHw('tx', Math.min(HW.tx.length - 1, Math.floor(t * HW.tx.length))); scope.prog[1] = t * N; });
    setHw('tx', HW.tx.length);
  });

  /* --- air --- */
  E.simT += airT;
  await step({
    title: `Ultrasound travels through the air (${env.distance.toFixed(1)} m)`,
    what: `The 40 kHz bursts spread through the air at 343 m/s (time of flight ≈ ${(env.distance / 343 * 1000).toFixed(2)} ms). The signal gets <b>weaker with distance</b> (level ${ch.A.toFixed(2)}) and <b>noise is added</b> (σ = ${ch.sigma.toFixed(2)}). ${o.corrupt ? '<b style="color:var(--l4)">A burst of strong interference hits during the payload and flips some bits (yellow bands on the scope).</b>' : ''} Important: sound is a broadcast – <b>anybody</b> in range can record it.`,
    comp: 'Air (40 kHz acoustic channel)',
    hl: [], doing: []
  }, async () => {
    highlight([]);
    await chipTo('air', 'Ultrasound', 'air', '40 kHz');
    setAir(S, { corrupt: !!o.corrupt, sniffing: !!o.sniff, msgName: name }); scope.follow = 2;
    await anim(2600, t => scope.prog[2] = t * N);
    setAir(null, { corrupt: false, sniffing: false, msgName: '' });
    log('AIR', `${name} on air for ${airT.toFixed(2)} s · level ${ch.A.toFixed(2)} · noise σ ${ch.sigma.toFixed(2)}`);
    if (o.sniff) { $('#attCap').classList.add('hot'); $('#attCap').innerHTML = `Recorded the ${name} (${MSGNAME[o.type]} payload = <b>${hex(o.payload)}</b>). Without key K it cannot create a new valid one – but it can play this one back later.`; log('ATTACKER', 'recorded ' + name + ' packet from the air', 'warn'); }
  });

  /* --- receiver: Layer 1 hardware --- */
  badge(R, 'RECEIVING');
  await step({
    title: `${RN} · Layer 1 receive circuit recovers the bits`,
    what: `The <b>receiver circuit</b> reverses the process: receiver transducer → band-pass filter (only ≈ 40 kHz passes) → amplifier → envelope detector (tone present = high, silence = low) → comparator (threshold, calibrated from the preamble = <b>${ch.thr.toFixed(2)}</b>) → ESP32 GPIO. If noise is too high the comparator can make wrong decisions – those are the <span style="color:var(--bad)">red bits</span>.`,
    comp: 'Ultrasonic receiver · band-pass filter · op-amp · diode/RC envelope detector · comparator (e.g. LM393) · ESP32 GPIO',
    hl: [[R, 1]], doing: [[R, 1, `RX chain → ${N} bits sampled, ${ch.errors.size} error(s)`]]
  }, async () => {
    await chipTo(R + '-L1', 'Weak electrical', 1, 'mV + noise');
    scope.follow = 3;
    await anim(2800, t => { setHw('rx', Math.min(HW.rx.length - 1, Math.floor(t * HW.rx.length))); scope.prog[3] = t * N; scope.prog[4] = Math.max(0, t * N - 1); });
    scope.prog[3] = scope.prog[4] = N; setHw('rx', HW.rx.length);
  });

  /* --- receiver: Layer 2 decode --- */
  const errTxt = ch.errors.size ? `<span class="no">${ch.errors.size} bit(s) wrong</span>` : '<span class="ok">0 bit errors</span>';
  await step({
    title: `${RN} · Layer 2 decodes the bit stream`,
    what: dec.stage === 'sync'
      ? `Layer 2 samples the comparator output once per bit time and searches for the <b>sync word 0x2DD4</b>. <span style="color:var(--bad)"><b>${dec.reason}</b></span>`
      : `Layer 2 samples the comparator pin once every ${BIT_MS} ms (timed from the preamble) and builds the received bit stream (${errTxt}). It then searches the stream for the <b>sync word 0x2DD4</b> – found at bit ${dec.syncIdx}, so the exact frame start (and every field boundary) is known.`,
    comp: 'Threshold bit decoder + sync-word correlator (ESP32 firmware)',
    hl: [[R, 2]], doing: [[R, 2, dec.stage === 'sync' ? 'sync word NOT found' : `sync found at bit ${dec.syncIdx}`]]
  }, async () => {
    await chipTo(R + '-L2', 'Raw bits', dec.stage === 'sync' ? 'bad' : 2, ch.errors.size + ' error(s)');
    $('#pktRx').innerHTML = `<div class="pkt-title">② ${RN} ← RX bits (${ch.errors.size ? 'errors in red' : 'clean'})</div><div class="bitstr">${bitsHTML(ch.rxBits, pkt.fields, ch.errors)}</div><div class="res" id="rxRes">Searching sync word… ${dec.stage === 'sync' ? '<span class="no">not found</span>' : '<span class="ok">found at bit ' + dec.syncIdx + '</span>'}</div>`;
    log(RL + '·L2', dec.stage === 'sync' ? 'sync word not found' : `decoded ${N} bits, ${ch.errors.size} error(s), sync at ${dec.syncIdx}`, dec.stage === 'sync' ? 'bad' : '');
  });

  /* --- receiver: Layer 3 parse + CRC --- */
  const crcLine = dec.crcRx !== undefined ? `CRC received 0x${dec.crcRx.toString(16).toUpperCase().padStart(4, '0')} · calculated 0x${dec.crcCalc.toString(16).toUpperCase().padStart(4, '0')} → ${dec.ok ? '<span class="ok">MATCH ✔</span>' : '<span class="no">MISMATCH ✘</span>'}` : '';
  await step({
    title: `${RN} · Layer 3 parses the packet and checks the CRC`,
    what: dec.ok
      ? `Layer 3 reads the fields (version ${dec.ver}, type <b>${MSGNAME[dec.type]}</b>, device ID ${h32(dec.devId)}, ${dec.len} payload bytes), recomputes the CRC-16 and compares: <b>they match</b>, so the packet is intact and is handed up to Layer 4.`
      : `Layer 3 tries to parse the frame. <span style="color:var(--bad)"><b>${dec.reason}</b></span> The packet is <b>dropped</b> – corrupted data is never passed upward, so a damaged packet can never unlock the door by accident.`,
    comp: 'Packet parser + CRC-16 checker (ESP32 firmware)',
    data: crcLine,
    hl: [[R, 3]], doing: [[R, 3, dec.ok ? `${MSGNAME[dec.type]} OK, CRC ✔` : 'DROPPED: ' + dec.stage]]
  }, async () => {
    await chipTo(R + '-L3', dec.ok ? 'Packet ✔' : 'Dropped ✘', dec.ok ? 3 : 'bad', dec.ok ? 'CRC matches' : dec.stage.toUpperCase() + ' error');
    $('#rxRes').innerHTML += dec.ok
      ? `<br>Parsed → version ${dec.ver} · type <b>${MSGNAME[dec.type]}</b> · ID ${h32(dec.devId)} · ${dec.len} B payload<br>${crcLine}`
      : `<br>${crcLine}<br><span class="no">${dec.reason}</span>`;
    log(RL + '·L3', dec.ok ? `${MSGNAME[dec.type]} parsed, CRC OK` : 'packet dropped – ' + dec.reason, dec.ok ? 'ok' : 'bad');
    if (!dec.ok) outcome(false, 'PACKET DROPPED');
  });
  setAir(null);
  return { ok: dec.ok, dec, pkt, ch };
}

/* ---------------------------------------------------------------- session (the full System-Flow from the notes) */
async function lockTimeout(why) {
  await step({
    title: 'Lock: session timer expires',
    what: `${why} The lock waits at most <b>${SESSION_TIMEOUT_S} s</b> (session-management rule). Time is up → state <b>WAITING-FOR-TOKEN → ERROR</b>. The challenge is thrown away (it can never be used again) and the lock returns to <b>LOCKED</b>. The user must re-activate the token to start a fresh session.`,
    comp: 'Session timer (ESP32 timer) + Layer-5 state machine',
    hl: [['lock', 5], ['lock', 4]], doing: [['lock', 4, 'session timeout → nonce discarded']]
  }, async () => {
    hideChip(); exClear();
    await anim(2200, t => { $('#holdBar').style.width = (t * 100) + '%'; $('#holdBar').style.background = 'var(--l4)'; $('#lock-badge').textContent = 'TIMER ' + (t * SESSION_TIMEOUT_S).toFixed(1) + ' s'; });
    E.simT += SESSION_TIMEOUT_S;
    setLockState('ERROR'); await sleep(900); setLockState('LOCKED');
    $('#holdBar').style.width = '0'; $('#holdBar').style.background = 'var(--ok)'; lock.sess = null;
    outcome(false, 'SESSION ABORTED – DOOR STAYS LOCKED');
    log('LOCK·L4', 'session timeout – challenge discarded', 'bad');
  });
  return { outcome: 'timeout' };
}

async function session(o) {
  const actor = o.actor || 'token';
  setActor(actor);
  resetHs();
  const tag = o.tag ? `<span style="color:var(--l4)">[${o.tag}]</span> ` : '';
  const keyTok = actor === 'clone' ? KEY_BAD : KEY_OK;
  badge('tok', 'IDLE');
  cp('cpKeyLock', short(KEY_OK, 6) + ' <span class="muted">(secret – shown as fingerprint)</span>');
  cp('cpKeyTok', (actor === 'attacker' || actor === 'mitm') ? '<span class="r">none – attacker does not know K</span>' : (actor === 'clone' ? '<span class="r">' + short(KEY_BAD, 6) + ' ≠ K<sub>lock</sub></span>' : '<span class="g">' + short(KEY_OK, 6) + ' = K<sub>lock</sub></span>'));
  cp('cpId', h32(TOKEN_ID)); cp('cpNonce', '–'); cp('cpTok', '–'); cp('cpLock', '–'); cp('cpCmp', '–'); cp('cpFresh', '–');
  $('#cpDiffStat').className = 'diff-stat'; $('#cpDiffStat').textContent = '';
  $('#attCap').classList.remove('hot');

  /* 1 – user activates */
  setHs('hello', 'active');
  await step({
    title: tag + (actor === 'attacker' || actor === 'mitm' ? 'Attacker starts a fake session' : 'User activates the access token'),
    what: actor === 'attacker'
      ? `The attacker owns a device that can play ultrasound. Device IDs are not secret (they are sent in every packet), so it copies the token's ID <b>${h32(TOKEN_ID)}</b> and presses its button. It also holds the <b>response recorded earlier</b>.`
      : (actor === 'mitm'
        ? `An active MitM attacker spoofs the public Device ID <b>${h32(TOKEN_ID)}</b> and plans to forge a fresh <code>RESPONSE</code> packet with a <b>valid recomputed CRC-16</b>—proving that Layer 3 CRC alone cannot stop malicious tampering.`
        : `The user presses the button on the Access Token. The ESP32 wakes up and the <b>Application layer (L5)</b> decides to ask the lock for access. The request travels <b>down the stack</b>: L5 → L4 → L3 → L2 → L1.`),
    comp: 'Push-button → ESP32 GPIO wake-up',
    hl: [['tok', 5]], doing: [['tok', 5, 'button pressed → request access']]
  }, async () => {
    hideChip(); exClear(); exLive('tok', ['btn', 'esp32']);
    $('#tokBtn').classList.add('on');
    if (typeof GFX !== 'undefined') $('#tokBtn').innerHTML = GFX.tokBtnSvg(true) + ' <span>Activation button</span>';
    badge('tok', 'ACTIVE');
    log('TOKEN·L5', actor === 'attacker' || actor === 'mitm' ? 'attacker device starts a session (spoofing ID ' + h32(TOKEN_ID) + ')' : 'user pressed the button', (actor === 'attacker' || actor === 'mitm') ? 'warn' : '');
    await chipTo('tok-L5', 'Request access', 5, 'HELLO');
    await sleep(300);
    $('#tokBtn').classList.remove('on');
    if (typeof GFX !== 'undefined') $('#tokBtn').innerHTML = GFX.tokBtnSvg(false) + ' <span>Activation button</span>';
  });

  /* 2 – HELLO */
  const r1 = await transmit({ from: 'tok', type: MSG.HELLO, devId: TOKEN_ID, payload: new Uint8Array(0), origin: 5 });
  if (!r1.ok) {
    setHs('hello', 'fail');
    badge('tok', 'NO ANSWER');
    await step({ title: 'Lock ignores the damaged HELLO', what: 'The lock never saw a valid frame, so nothing happens – it simply stays <b>LOCKED</b>. The user would press the button again.', comp: 'Layer-3 CRC / sync check', hl: [['lock', 5]], doing: [['lock', 5, 'still LOCKED – nothing valid heard']] }, async () => { hideChip(); outcome(false, 'DOOR STAYS LOCKED'); });
    return { outcome: 'lost' };
  }
  setHs('hello', 'ok');

  /* 3 – lock starts session */
  setHs('challenge', 'active');
  const nonce = crypto.getRandomValues(new Uint8Array(16));
  lock.sess = { nonce, t0: E.simT, used: false };
  cp('cpNonce', hex(nonce));
  await step({
    title: 'Lock starts a session and creates a random challenge',
    what: `The HELLO packet moves <b>up</b> the lock's stack to Layer 4, which looks up the secret key for device ID <b>${h32(TOKEN_ID)}</b>, opens a new <b>session</b> and draws a fresh <b>128-bit random challenge</b> (nonce) from the ESP32 hardware random-number generator. Layer 5 changes state <b>LOCKED → WAITING-FOR-TOKEN</b> and starts a ${SESSION_TIMEOUT_S} s timer. Because the nonce is random and used only once, an old recorded answer will be useless.`,
    comp: 'ESP32 hardware RNG · session table + timer · Layer-5 state machine',
    data: 'challenge = ' + hex(nonce, ' ').replace(/(.{47}) /, '$1<br>'),
    hl: [['lock', 4], ['lock', 5]], doing: [['lock', 4, 'new session · nonce ' + short(nonce, 4)]]
  }, async () => {
    badge('tok', 'WAIT CHALLENGE'); exClear(); exLive('lock', ['rng', 'esp32']);
    await chipTo('lock-L4', 'HELLO → new session', 4, 'pick random nonce');
    setLockState('WAITING');
    await chipTo('lock-L5', 'Session started', 5, 'waiting for token');
    await chipTo('lock-L4', 'CHALLENGE', 4, '128-bit nonce');
  });

  /* 4 – CHALLENGE */
  const r2 = await transmit({ from: 'lock', type: MSG.CHALLENGE, devId: LOCK_ID, payload: nonce, origin: 4 });
  if (!r2.ok) {
    setHs('challenge', 'fail');
    await step({ title: 'Token could not decode the challenge', what: 'The damaged CHALLENGE was dropped by the token\'s Layer 3, so the token stays silent. The lock does not know that – it just keeps waiting.', comp: 'Layer-3 CRC check', hl: [['tok', 3]], doing: [['tok', 3, 'dropped – no answer']] }, async () => { badge('tok', 'NO ANSWER'); });
    return await lockTimeout('No response arrived.');
  }
  setHs('challenge', 'ok');

  /* 5 – token answers */
  setHs('response', 'active');
  if (o.silent) {
    setHs('response', 'fail');
    await step({ title: 'Token gets the challenge… but the user walks away', what: 'In this scenario the user moves out of range (or the token\'s battery dies) right after the challenge. No response is ever transmitted.', comp: '—', hl: [['tok', 4]], doing: [['tok', 4, 'no response sent']] }, async () => { await chipTo('tok-L4', 'Challenge received', 4); badge('tok', 'GONE'); hideChip(); });
    return await lockTimeout('No RESPONSE packet arrived.');
  }

  let respPayload, idBytes = UC.u32bytes(TOKEN_ID);
  const input = UC.concat(nonce, idBytes);
  if (actor === 'attacker') {
    respPayload = o.replay;
    cp('cpTok', `<span class="r">${hex(respPayload)}</span><br><span class="muted">(replayed from an OLD session)</span>`);
    await step({
      title: tag + 'Attacker cannot compute an answer – it replays an old one',
      what: `The attacker's device received the new challenge but has <b>no secret key K</b>, so it cannot calculate HMAC-SHA256(K, Challenge ‖ ID). Its only option is to send the <b>response it recorded earlier</b>. That response was computed for a <i>different</i> challenge.`,
      comp: 'Attacker\'s own ultrasonic transmitter (replay of recorded bytes)',
      data: 'replayed response = ' + hex(respPayload),
      hl: [['tok', 4]], doing: [['tok', 4, 'replaying recorded response']]
    }, async () => { badge('tok', 'REPLAYING'); await chipTo('tok-L3', 'Challenge ✔', 3); await chipTo('tok-L4', 'Replay old answer', 4, 'no key K!'); log('ATTACKER', 'replays previously recorded response', 'warn'); });
  } else if (actor === 'mitm') {
    respPayload = new Uint8Array(32).map((_, i) => (i * 19 + 0x5A) & 255);
    cp('cpInput', hex(nonce).slice(0, 12) + '… ‖ ' + hex(idBytes));
    cp('cpTok', `<span class="r">${hex(respPayload)}</span><br><span class="muted">(forged 32 B payload with VALID recomputed CRC-16)</span>`);
    $('#attCap').classList.add('hot');
    $('#attCap').innerHTML = `Active MitM forged a 32-byte payload and computed a <b>valid CRC-16</b> so Layer 3 will ACCEPT the packet.`;
    await step({
      title: tag + 'MitM forges payload + computes a valid CRC-16',
      what: `Anyone can run the public CRC-16 algorithm! The attacker creates a fake 32-byte response and appends the <b>correct CRC-16 checksum</b>. Watch what happens: <b>Layer 3 will pass</b> (no accidental bit errors), so it is up to <b>Layer 4's HMAC-SHA256</b> to catch the forgery.`,
      comp: 'Attacker software framing tool (public CRC-16-CCITT)',
      data: 'forged payload = ' + hex(respPayload),
      hl: [['tok', 4], ['tok', 3]], doing: [['tok', 3, 'valid CRC over forged payload']]
    }, async () => { badge('tok', 'FORGING CRC'); await chipTo('tok-L3', 'Challenge ✔', 3); await chipTo('tok-L4', 'Forged payload', 4, 'valid CRC-16!'); log('MITM', 'forged 32 B payload with valid CRC-16 checksum', 'warn'); });
  } else {
    respPayload = UC.hmacSha256(keyTok, input);
    cp('cpInput', hex(nonce).slice(0, 12) + '… ‖ ' + hex(idBytes)); cp('cpTok', hex(respPayload));
    await step({
      title: tag + (actor === 'clone' ? 'Cloned token computes HMAC with the WRONG key' : 'Token computes the HMAC-SHA256 response'),
      what: actor === 'clone'
        ? `The cloned token copied the ID but not the secret. It still calculates <b>HMAC-SHA256(K<sub>wrong</sub>, Challenge ‖ DeviceID)</b> – a perfectly valid-looking 32-byte value, but computed with the wrong key.`
        : `The challenge climbs up the token's stack (L1 → L2 → L3, CRC ok) into Layer 4. The token now computes <b>Response = HMAC-SHA256(K, Challenge ‖ DeviceID)</b>. Only a device holding the secret key K can produce this 32-byte value. <b>K itself is never transmitted.</b>`,
      comp: 'HMAC-SHA256 (mbedTLS hardware-accelerated on ESP32) · secret key K stored in flash',
      data: 'HMAC(K, ' + short(nonce, 4) + '… ‖ ' + hex(idBytes) + ') = ' + hex(respPayload).slice(0, 32) + '…',
      hl: [['tok', 4]], doing: [['tok', 4, 'HMAC → ' + short(respPayload, 6)]]
    }, async () => {
      badge('tok', 'COMPUTING HMAC'); exClear(); exLive('tok', ['sha', 'flash', 'esp32']);
      if (typeof GFX !== 'undefined') GFX.setHmacStage('compute');
      await chipTo('tok-L3', 'Challenge ✔', 3, 'CRC ok'); await chipTo('tok-L4', 'HMAC-SHA256', 4, 'K + challenge + ID'); await sleep(900); log('TOKEN·L4', 'computed HMAC response ' + short(respPayload, 6));
    });
  }

  /* 6 – RESPONSE */
  const r3 = await transmit({ from: 'tok', type: MSG.RESPONSE, devId: TOKEN_ID, payload: respPayload, origin: 4, corrupt: o.corrupt, sniff: o.record });
  if (!r3.ok) {
    setHs('response', 'fail');
    await step({
      title: 'Lock: CRC failure → ERROR state',
      what: `The lock noticed that something arrived but the frame was damaged (${r3.dec.stage.toUpperCase()} check failed). Layer 3 discarded it, and Layer 5 moves <b>WAITING-FOR-TOKEN → ERROR</b>: <b>error-handling rule</b> – never act on corrupted data. The session (and its challenge) is closed and the lock goes back to <b>LOCKED</b>; the door never opened.`,
      comp: 'CRC-16 check (L3) + error handling in Layer-5 state machine',
      hl: [['lock', 5]], doing: [['lock', 3, 'CRC fail → drop']]
    }, async () => { hideChip(); exClear(); setLockState('ERROR'); await sleep(900); setLockState('LOCKED'); lock.sess = null; badge('tok', 'NO ACCESS'); outcome(false, 'ERROR – DOOR STAYS LOCKED, RETRY'); log('LOCK·L5', 'session aborted after CRC error – user must retry', 'bad'); });
    return { outcome: 'crc-error' };
  }
  setHs('response', 'ok');

  /* 7 – lock verifies */
  setHs('verify', 'active');
  const expected = UC.hmacSha256(KEY_OK, UC.concat(lock.sess.nonce, UC.u32bytes(r3.dec.devId)));
  const match = UC.equalBytes(expected, r3.dec.payload);
  const age = E.simT - lock.sess.t0, fresh = !lock.sess.used && age < SESSION_TIMEOUT_S;
  const okAuth = match && fresh;
  await step({
    title: 'Lock verifies the response',
    what: `The RESPONSE climbs to Layer 4. The lock repeats the calculation with <b>its own stored key</b>: expected = HMAC-SHA256(K<sub>lock</sub>, <i>its own</i> challenge ‖ DeviceID). It also checks that the session is <b>fresh</b> (age ${age.toFixed(1)} s &lt; ${SESSION_TIMEOUT_S} s) and the nonce was <b>not used before</b>. Then it compares expected and received. State: <b>WAITING-FOR-TOKEN → AUTHENTICATING</b>.<br><br>${match ? '<b style="color:var(--ok)">Identical</b> → the sender knows the key.' : '<b style="color:var(--bad)">Different</b> → ' + (actor === 'attacker' ? 'the replayed answer belongs to an OLD challenge, so it cannot match this new one. <u>That is replay-attack prevention.</u>' : (actor === 'mitm' ? 'even though <b>Layer 3 CRC passed ✔</b>, Layer 4 catches the forgery immediately because the attacker lacks K!' : 'the sender does not hold the correct secret key.'))}`,
    comp: 'HMAC-SHA256 + constant-time compare + one-time nonce store (ESP32 firmware)',
    hl: [['lock', 4], ['lock', 5]], doing: [['lock', 4, match ? 'HMAC match ✔ fresh ✔' : 'HMAC MISMATCH ✘']]
  }, async () => {
    exClear(); exLive('lock', ['sha', 'flash', 'esp32']);
    await chipTo('lock-L3', 'Packet ✔', 3, 'CRC ok');
    await chipTo('lock-L4', 'Verify HMAC', 4, 'compare');
    setLockState('AUTH');
    lock.sess.used = true;
    const rxHex = hex(r3.dec.payload), exHex = hex(expected);
    cp('cpLock', exHex);
    cp('cpTok', diffHex(rxHex, exHex));
    cp('cpCmp', match ? '<span class="g">✔ IDENTICAL → authentication valid</span>' : '<span class="r">✘ DIFFERENT → authentication invalid</span>');
    cp('cpFresh', fresh ? `<span class="g">✔ fresh nonce, age ${age.toFixed(1)} s, now marked USED</span>` : '<span class="r">✘ expired / already used</span>');
    updateDiffStat(rxHex, exHex);
    if (typeof GFX !== 'undefined') GFX.setHmacStage(match ? 'ok' : 'bad');
    await sleep(900);
    log('LOCK·L4', match ? 'HMAC match – authentication valid' : 'HMAC mismatch – authentication invalid', match ? 'ok' : 'bad');
  });
  setHs('verify', okAuth ? 'ok' : 'fail');

  if (okAuth) {
    setHs('actuate', 'active');
    await step({
      title: 'Layer 5 decides: ACCESS-GRANTED → drive the lock',
      what: `Authentication was valid, so the decision layer says <b>yes</b>. State: <b>AUTHENTICATING → ACCESS-GRANTED → UNLOCKING</b>. Layer 5 now <b>activates the lock driver</b>: an ESP32 GPIO switches a MOSFET that energises the solenoid/relay, which pulls the bolt back.`,
      comp: 'Layer-5 state machine · GPIO → MOSFET → solenoid / relay lock driver',
      hl: [['lock', 5]], doing: [['lock', 5, 'GRANTED → activate lock driver']]
    }, async () => {
      await chipTo('lock-L5', 'ACCESS GRANTED', 5, 'activate lock driver');
      setLockState('GRANTED'); badge('tok', 'ACCESS OK'); await sleep(900);
      exClear(); exLive('lock', ['esp32', 'lockdrv', 'solenoid']);
      setLockState('UNLOCKING'); setDoor('opening'); await sleep(900); setDoor('open');
      outcome(true, 'DOOR UNLOCKED');
    });
    await step({
      title: 'Door is open for a short time',
      what: `The door stays unlocked for ${DOOR_OPEN_S} s so the user can enter. Meanwhile the used challenge is dead – the same response can never open the door again.`,
      comp: 'Hold timer (ESP32)', hl: [['lock', 5]], doing: [['lock', 5, 'door open – hold timer running']]
    }, async () => { hideChip(); await anim(2400, t => { $('#holdBar').style.width = (100 - t * 100) + '%'; }); E.simT += DOOR_OPEN_S; });
    await step({
      title: 'Lock relocks automatically',
      what: `Hold time over: <b>UNLOCKING → LOCKING → LOCKED</b>. The MOSFET switches off, the spring pushes the bolt out again and the system is ready for the next session.`,
      comp: 'Lock driver (MOSFET OFF) · spring-loaded bolt', hl: [['lock', 5]], doing: [['lock', 5, 'relock → LOCKED']]
    }, async () => { setLockState('LOCKING'); setDoor('closing'); await sleep(900); setLockState('LOCKED'); exClear(); setDoor('locked'); $('#holdBar').style.width = '0'; badge('tok', 'DONE'); lock.sess = null; setHs('actuate', 'ok'); outcome(true, 'COMPLETE – DOOR RELOCKED'); log('LOCK·L5', 'door relocked, ready for next session', 'ok'); });
    return { outcome: 'granted', recorded: respPayload };
  } else {
    setHs('actuate', 'fail');
    await step({
      title: 'Layer 5 decides: ACCESS-DENIED → keep door locked',
      what: `Authentication failed, so the decision layer says <b>no</b>: <b>AUTHENTICATING → ACCESS-DENIED → LOCKED</b>. The request is rejected, the lock driver is never activated, the door stays locked, and this challenge is burned.`,
      comp: 'Layer-5 access-control logic (lock driver stays OFF)',
      hl: [['lock', 5]], doing: [['lock', 5, 'DENIED → door stays locked']]
    }, async () => {
      await chipTo('lock-L5', 'ACCESS DENIED', 'bad', 'reject request');
      exClear(); setLockState('DENIED'); badge('tok', 'DENIED'); await sleep(1100); setLockState('LOCKED'); lock.sess = null;
      outcome(false, 'ACCESS DENIED – DOOR STAYS LOCKED'); log('LOCK·L5', 'request rejected, door stays locked', 'bad');
    });
    return { outcome: 'denied' };
  }
}

/* ---------------------------------------------------------------- scenarios */
const SCEN = {
  valid: {
    short: 'Valid token',
    tag: 'GRANTED',
    tagCls: 'ok',
    sub: 'Full handshake → unlock → relock',
    label: '1 · Valid token → access granted (normal operation)',
    desc: 'The full System-Flow from the design notes: token activated → challenge → HMAC response → verification → unlock → relock.',
    run: async () => { await session({ actor: 'token' }); }
  },
  clone: {
    short: 'Cloned token',
    tag: 'DENIED',
    tagCls: 'bad',
    sub: 'Copied ID, wrong secret key K',
    label: '2 · Cloned token (right ID, wrong secret key) → denied',
    desc: 'An attacker copied the device ID but does not know K. The HMAC it produces is different, so the lock rejects it.',
    run: async () => { await session({ actor: 'clone' }); }
  },
  replay: {
    short: 'Replay attack',
    tag: 'DENIED',
    tagCls: 'bad',
    sub: 'Re-sends old recorded response',
    label: '3 · Replay attack (attacker re-sends a recorded response) → denied',
    desc: 'Session 1: legitimate user opens the door while an attacker records the response. Session 2: attacker replays it – but the lock uses a NEW random challenge.',
    run: async () => {
      const r = await session({ actor: 'token', record: true, tag: 'Session 1 – legitimate user' });
      if (!r || !r.recorded) {
        log('SYSTEM', 'Session 1 did not produce a valid response to record (lower distance/noise and retry)', 'warn');
        return;
      }
      await session({ actor: 'attacker', replay: r.recorded, tag: 'Session 2 – replay attack' });
    }
  },
  noise: {
    short: 'Noise & CRC',
    tag: 'RETRY',
    tagCls: 'warn',
    sub: 'Bit flips caught → clean retry',
    label: '4 · Noise corrupts the response → CRC error → user retries',
    desc: 'Interference flips bits inside the RESPONSE. CRC catches it, the lock enters ERROR and stays locked. The user retries and succeeds.',
    run: async () => {
      await session({ actor: 'token', corrupt: true, tag: 'Attempt 1 – noisy' });
      await session({ actor: 'token', tag: 'Attempt 2 – retry' });
    }
  },
  timeout: {
    short: 'Timeout',
    tag: 'TIMEOUT',
    tagCls: 'warn',
    sub: 'User leaves → 5 s expiry',
    label: '5 · Token never answers → session timeout',
    desc: 'The user moves away after the challenge. The lock\'s session timer expires: WAITING-FOR-TOKEN → ERROR → LOCKED.',
    run: async () => { await session({ actor: 'token', silent: true }); }
  },
  mitm: {
    short: 'MitM forgery',
    tag: 'DENIED',
    tagCls: 'bad',
    sub: 'Valid CRC-16, forged HMAC',
    label: '6 · Active MitM forgery (valid CRC, bad HMAC) → denied',
    desc: 'Attacker recomputes a valid CRC-16 over a forged payload so Layer 3 accepts it. Layer 4 HMAC-SHA256 proves CRC ≠ security and blocks the forgery.',
    run: async () => { await session({ actor: 'mitm', tag: 'Active MitM – valid CRC, fake payload' }); }
  }
};

/* ---------------------------------------------------------------- reset / run / controls */
function syncScenarioSelection(key) {
  $('#scenario').value = key;
  document.querySelectorAll('#scenGrid .sc-card').forEach(c => c.classList.toggle('sel', c.dataset.scen === key));
  $('#scenDesc').textContent = SCEN[key].desc;
}
function resetAll() {
  E.gen++; if (E.waiting) { const w = E.waiting; E.waiting = null; w(); }
  E.paused = false; E.pauseResolvers.splice(0).forEach(r => r());
  E.running = false; E.stepNo = 0; E.simT = 0;
  $('#btnPause').disabled = true; $('#btnPause').textContent = '⏸ Pause'; $('#btnPause').classList.remove('paused');
  setNext(false); hideChip(); setAir(null, { corrupt: false, sniffing: false, msgName: '' }); E.hwSide = null; exClear(); resetHs();
  if (typeof GFX !== 'undefined') GFX.setHmacStage('idle');
  lock.state = 'LOCKED'; lock.sess = null;
  document.querySelectorAll('#fsm .on,#fsm .flash').forEach(n => n.classList.remove('on', 'flash'));
  $('#n-LOCKED').classList.add('on'); badge('lock', 'LOCKED'); setDoor('locked'); $('#holdBar').style.width = '0';
  setActor('token'); badge('tok', 'IDLE'); $('#tokBtn').classList.remove('on');
  if (typeof GFX !== 'undefined') $('#tokBtn').innerHTML = GFX.tokBtnSvg(false) + ' <span>Activation button</span>';
  highlight([]);
  for (const s of ['tok', 'lock']) for (let l = 1; l <= 5; l++) setDoing(s, l, '—');
  setDoing('lock', 5, 'STATE: LOCKED (idle, listening)');
  scope.total = 0; scope.prog = [0, 0, 0, 0, 0]; scope.manual = false; scope.scrub = 0;
  $('#scopeInfo').textContent = 'No transmission yet.';
  $('#pktTx').innerHTML = '<div class="muted">Sender\'s frame will appear here. Click any field block to inspect its exact bits.</div>';
  $('#pktRx').innerHTML = ''; $('#pktFieldInfo').innerHTML = ''; lastPkt = null; lastTxBits = [];
  setHw('tx', -1); setHw('rx', -1); $('#hwTxOwner').textContent = '—'; $('#hwRxOwner').textContent = '—';
  ['cpKeyLock', 'cpKeyTok', 'cpId', 'cpNonce', 'cpTok', 'cpLock', 'cpCmp', 'cpFresh'].forEach(i => cp(i, '–'));
  $('#cpDiffStat').className = 'diff-stat'; $('#cpDiffStat').textContent = '';
  $('#attCap').classList.remove('hot'); $('#attCap').textContent = 'Idle – ultrasound is a broadcast medium: anything sent through the air can be recorded by anyone nearby.';
  $('#log').innerHTML = '';
  $('#stepNo').textContent = 'READY'; $('#barStep').textContent = 'Ready';
  setSysStatus('LOCKED · READY', '');
  $('#narrTitle').textContent = 'Press ▶ Run to start the simulation';
  $('#narrWhat').innerHTML = 'Choose a scenario above or in the bottom bar, then press <b>Run</b>. Use <b>Step-by-step</b> mode to move one step at a time while presenting. Every step tells you <i>what</i> happens, <i>which layer</i> does it, and <i>which component</i> is used. Click any <b>L1–L5</b> card to inspect that layer in detail below.';
  $('#narrComp').innerHTML = ''; $('#narrData').innerHTML = ''; $('#narrOut').textContent = ''; $('#narr').classList.remove('good', 'badc');
  $('#btnRun').textContent = '▶ Run';
}
async function runScenario() {
  resetAll();
  E.running = true; $('#btnRun').textContent = '↺ Restart'; $('#btnPause').disabled = false;
  const my = E.gen;
  log('SYSTEM', 'scenario: ' + SCEN[$('#scenario').value].label);
  try {
    await SCEN[$('#scenario').value].run();
    $('#barStep').textContent = 'Finished – press Restart or choose another scenario';
    $('#stepNo').textContent = 'DONE';
    showFinal();
  } catch (e) { if (!(e instanceof Abort)) { console.error(e); $('#narrWhat').innerHTML = '<span style="color:var(--bad)">Simulation error: ' + e.message + '</span>'; } }
  finally {
    if (my === E.gen) {
      E.running = false; E.paused = false;
      $('#btnPause').disabled = true; $('#btnPause').textContent = '⏸ Pause'; $('#btnPause').classList.remove('paused');
      setNext(false);
    }
  }
}
function showFinal() {
  highlight([]); hideChip();
  $('#narrWhat').innerHTML += '<br><br><b>Simulation finished.</b> Change the scenario, distance or noise and run again – or press Restart.';
}

/* populate scenario dropdown & visual cards */
let idx = 1;
for (const k in SCEN) {
  const s = SCEN[k];
  const o = document.createElement('option');
  o.value = k; o.textContent = s.label;
  $('#scenario').appendChild(o);
  const card = document.createElement('button');
  card.type = 'button'; card.className = 'sc-card'; card.dataset.scen = k;
  card.innerHTML = `<div class="sc-top"><span class="sc-num">#${idx++}</span><span class="sc-tag ${s.tagCls}">${s.tag}</span></div><b>${s.short}</b><small>${s.sub}</small>`;
  card.onclick = () => { syncScenarioSelection(k); resetAll(); };
  $('#scenGrid').appendChild(card);
}

/* env preset buttons */
document.querySelectorAll('#envPresets .ep-btn').forEach(btn => {
  btn.onclick = () => {
    env.distance = +btn.dataset.d;
    env.noise = +btn.dataset.n;
    $('#dist').value = env.distance; $('#distVal').textContent = env.distance.toFixed(1) + ' m';
    $('#noise').value = env.noise; $('#noiseVal').textContent = env.noise + ' %';
    updateEnvInfo();
  };
});

/* log filters & copy */
document.querySelectorAll('#logFilters .lf-btn').forEach(btn => {
  btn.onclick = () => {
    logFilter = btn.dataset.filter;
    document.querySelectorAll('#logFilters .lf-btn').forEach(b => b.classList.toggle('active', b === btn));
    applyLogFilter();
  };
});
$('#btnCopyLog').onclick = async () => {
  const txt = Array.from(document.querySelectorAll('#log > div')).filter(d => d.style.display !== 'none').map(d => d.textContent).join('\n');
  try {
    await navigator.clipboard.writeText(txt || '(empty log)');
    const b = $('#btnCopyLog'); b.textContent = 'Copied ✔'; setTimeout(() => b.textContent = 'Copy', 1200);
  } catch {
    const b = $('#btnCopyLog'); b.textContent = 'Unavailable'; setTimeout(() => b.textContent = 'Copy', 1200);
  }
};

/* controls */
$('#scenario').onchange = () => { syncScenarioSelection($('#scenario').value); resetAll(); };
$('#btnRun').onclick = runScenario;
$('#btnPause').onclick = () => togglePause();
$('#btnReset').onclick = resetAll;
$('#btnNext').onclick = () => { if (E.waiting) { const w = E.waiting; E.waiting = null; w(); } };
$('#btnMode').onclick = () => {
  E.mode = E.mode === 'auto' ? 'step' : 'auto';
  $('#btnMode').textContent = E.mode === 'auto' ? 'Mode: Auto-play' : 'Mode: Step-by-step';
  if (E.mode === 'auto' && E.waiting) { const w = E.waiting; E.waiting = null; w(); }
};
$('#speed').oninput = e => { E.speed = +e.target.value; $('#speedVal').textContent = E.speed + '×'; };
$('#dist').oninput = e => { env.distance = +e.target.value; $('#distVal').textContent = env.distance.toFixed(1) + ' m'; updateEnvInfo(); };
$('#noise').oninput = e => { env.noise = +e.target.value; $('#noiseVal').textContent = env.noise + ' %'; updateEnvInfo(); };
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
  if (e.code === 'Space' || e.code === 'ArrowRight') {
    if (!$('#btnNext').disabled) { e.preventDefault(); $('#btnNext').click(); }
  } else if (e.code === 'KeyP') {
    if (E.running) { e.preventDefault(); togglePause(); }
  }
});

if (typeof GFX !== 'undefined') {
  GFX.initAirCanvas();
  GFX.renderHmacPipeline($('#hmacPipe'));
}
syncScenarioSelection('valid');
updateEnvInfo();
resetAll();
