'use strict';
/* =====================================================================
   graphics.js – Custom HiDPI Canvas & Inline SVG Technical Graphics
   Zero external dependencies. Provides:
     • Live 2D acoustic propagation & physics scene (airCanvas)
     • Radial SVG SNR / link-budget gauge (renderSnrGauge)
     • 5 bespoke SVG engineering schematics for L1–L5 (layerDiagram)
     • Inline SVG waveform sparklines for L1 TX/RX blocks (hwSparkline)
     • Interactive SVG HMAC-SHA256 pipeline (renderHmacPipeline)
     • Vector mechanical deadbolt & keyfob button icons (doorSvg, tokBtnSvg)
   ===================================================================== */
const GFX = (function () {

  /* ------------------------------------------------ 1. Live 2D Air Canvas */
  const airState = {
    dir: null,       // 'tok' | 'lock' | null
    distance: 0.5,
    noise: 10,
    corrupt: false,
    sniffing: false,
    actor: 'token',
    doorOpen: false,
    msgName: ''
  };
  let airCanvas = null, airRaf = 0, airT = 0;

  function drawRoundedRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  function drawAirFrame(now) {
    airRaf = requestAnimationFrame(drawAirFrame);
    if (!airCanvas) return;
    const w = airCanvas.clientWidth, h = airCanvas.clientHeight;
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    if (airCanvas.width !== Math.round(w * dpr) || airCanvas.height !== Math.round(h * dpr)) {
      airCanvas.width = Math.round(w * dpr);
      airCanvas.height = Math.round(h * dpr);
    }
    const g = airCanvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    airT = now * 0.001;

    // Background with subtle radial glow + blueprint grid
    g.fillStyle = '#060b16';
    g.fillRect(0, 0, w, h);
    const bgGlow = g.createLinearGradient(0, 0, w, 0);
    bgGlow.addColorStop(0, airState.actor === 'token' ? 'rgba(56,189,248,0.12)' : 'rgba(239,68,68,0.14)');
    bgGlow.addColorStop(0.5, 'rgba(244,114,182,0.06)');
    bgGlow.addColorStop(1, airState.doorOpen ? 'rgba(34,197,94,0.14)' : 'rgba(167,139,250,0.11)');
    g.fillStyle = bgGlow;
    g.fillRect(0, 0, w, h);

    g.strokeStyle = 'rgba(148,163,184,0.06)';
    g.lineWidth = 1;
    for (let x = 20; x < w; x += 24) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    for (let y = 20; y < h; y += 24) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }

    const cy = h * 0.45;
    const txX = 56, rxX = w - 56;
    const span = Math.max(80, rxX - txX);
    const A = 1 / (1 + 0.35 * airState.distance * airState.distance);
    const noiseFrac = airState.noise / 100;

    // Ambient acoustic noise particles + jitter waves
    const nParticles = Math.round(6 + noiseFrac * 42);
    for (let i = 0; i < nParticles; i++) {
      const seed = i * 97.31;
      const px = txX + 18 + ((Math.sin(seed + airT * (0.4 + noiseFrac)) * 0.5 + 0.5) * (span - 36));
      const py = 18 + ((Math.cos(seed * 1.7 + airT * (0.7 + noiseFrac * 1.6)) * 0.5 + 0.5) * (h - 52));
      const rad = 0.9 + noiseFrac * 1.8;
      g.fillStyle = `rgba(251,191,36,${0.08 + noiseFrac * 0.42})`;
      g.beginPath();
      g.arc(px, py, rad, 0, Math.PI * 2);
      g.fill();
    }

    // Center baseline
    g.setLineDash([4, 5]);
    g.strokeStyle = 'rgba(148,163,184,0.22)';
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(txX + 14, cy); g.lineTo(rxX - 14, cy); g.stroke();
    g.setLineDash([]);

    // Active wavefront propagation
    const emitting = airState.dir === 'tok' || airState.dir === 'lock';
    if (emitting) {
      const l2r = airState.dir === 'tok';
      const origX = l2r ? txX + 14 : rxX - 14;
      const waveCol = airState.corrupt ? '245,158,11' : (l2r ? (airState.actor === 'token' ? '244,114,182' : '239,68,68') : '56,189,248');

      // Traveling envelope sine ribbon
      g.beginPath();
      const ribbonAmp = 9 + A * 13;
      for (let s = 0; s <= 48; s++) {
        const u = s / 48;
        const x = txX + 16 + u * (span - 32);
        const dirSign = l2r ? -1 : 1;
        const decay = l2r ? (1 - u * (1 - A) * 0.85) : (1 - (1 - u) * (1 - A) * 0.85);
        const envGate = Math.sin((u * 6 + airT * 3.2 * dirSign) * Math.PI) > -0.25 ? 1 : 0.12;
        const jitter = (Math.sin(u * 40 + airT * 19) * noiseFrac * 7);
        const y = cy + Math.sin(u * 38 + airT * 16 * dirSign) * ribbonAmp * decay * envGate + jitter;
        if (s === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.strokeStyle = `rgba(${waveCol},${0.45 + A * 0.35})`;
      g.lineWidth = 1.8;
      g.stroke();

      // Concentric 40 kHz pressure arcs
      const count = 6;
      for (let k = 0; k < count; k++) {
        const p = ((airT * 0.95 + k / count) % 1);
        const r = 14 + p * (span - 24);
        const alpha = (1 - p) * (0.28 + A * 0.65);
        g.strokeStyle = `rgba(${waveCol},${alpha.toFixed(3)})`;
        g.lineWidth = 1.4 + (1 - p) * 2;
        g.beginPath();
        if (l2r) g.arc(origX, cy, r, -0.52, 0.52);
        else g.arc(origX, cy, r, Math.PI - 0.52, Math.PI + 0.52);
        g.stroke();
      }
    }

    // Interference burst hazard arcs
    if (airState.corrupt) {
      const bx = w * 0.5, by = 22;
      g.save();
      for (let k = 0; k < 3; k++) {
        const p = ((airT * 1.8 + k / 3) % 1);
        g.strokeStyle = `rgba(251,191,36,${((1 - p) * 0.78).toFixed(2)})`;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(bx, by, 10 + p * 54, 0.35, Math.PI - 0.35);
        g.stroke();
      }
      g.fillStyle = '#fbbf24';
      g.font = 'bold 10px Consolas, monospace';
      g.textAlign = 'center';
      g.fillText('⚡ INTERFERENCE BURST', bx, 14);
      g.restore();
    }

    // Left: Token / Attacker Keyfob
    const evil = airState.actor !== 'token';
    drawRoundedRect(g, 12, cy - 30, 42, 60, 10);
    g.fillStyle = evil ? '#3a121b' : '#122140';
    g.fill();
    g.strokeStyle = evil ? '#ef4444' : '#38bdf8';
    g.lineWidth = 1.6;
    g.stroke();
    // Status LED on token
    g.beginPath();
    g.arc(33, cy - 16, 4, 0, Math.PI * 2);
    g.fillStyle = airState.dir === 'tok' ? '#f472b6' : (evil ? '#ef4444' : '#34d399');
    g.fill();
    // Piezo speaker cone on right face
    g.fillStyle = '#cbd5e1';
    g.fillRect(50, cy - 10, 6, 20);
    g.fillStyle = evil ? '#fca5a5' : '#93c5fd';
    g.font = 'bold 8.5px Consolas, monospace';
    g.textAlign = 'center';
    g.fillText(evil ? 'SPOOF' : 'TOKEN', 33, cy + 16);
    g.fillText('40kHz', 33, cy + 25);

    // Right: Smart Lock + Wall + Animated Deadbolt
    g.fillStyle = '#1b2745';
    g.fillRect(w - 18, 12, 10, h - 24);
    drawRoundedRect(g, w - 54, cy - 34, 38, 68, 8);
    g.fillStyle = '#141e38';
    g.fill();
    g.strokeStyle = airState.doorOpen ? '#22c55e' : '#a78bfa';
    g.lineWidth = 1.6;
    g.stroke();
    // Piezo RX disc on left face
    g.fillStyle = '#cbd5e1';
    g.fillRect(w - 58, cy - 10, 5, 20);
    // Sliding deadbolt
    const boltLen = airState.doorOpen ? 6 : 16;
    g.fillStyle = airState.doorOpen ? '#22c55e' : '#94a3b8';
    g.fillRect(w - 16, cy - 7, boltLen, 14);
    // Lock status LED
    g.beginPath();
    g.arc(w - 35, cy - 18, 4, 0, Math.PI * 2);
    g.fillStyle = airState.doorOpen ? '#22c55e' : (airState.dir === 'lock' ? '#38bdf8' : '#a78bfa');
    g.fill();
    g.fillStyle = airState.doorOpen ? '#86efac' : '#c4b5fd';
    g.font = 'bold 8.5px Consolas, monospace';
    g.textAlign = 'center';
    g.fillText('LOCK', w - 35, cy + 15);
    g.fillText(airState.doorOpen ? 'OPEN' : 'SHUT', w - 35, cy + 25);

    // Bottom-center: Eavesdropper Microphone + acoustic leakage arcs
    const ex = w * 0.5, ey = h - 28;
    const hotSniff = airState.sniffing || emitting;
    if (hotSniff) {
      g.setLineDash([3, 4]);
      g.strokeStyle = airState.sniffing ? 'rgba(239,68,68,0.8)' : 'rgba(248,113,113,0.38)';
      g.lineWidth = airState.sniffing ? 1.8 : 1.1;
      g.beginPath();
      g.moveTo(w * 0.5, cy + 6);
      g.lineTo(ex, ey - 10);
      g.stroke();
      g.setLineDash([]);
    }
    // Mic capsule
    g.fillStyle = airState.sniffing ? '#ef4444' : '#334155';
    g.strokeStyle = airState.sniffing ? '#fca5a5' : '#64748b';
    g.lineWidth = 1.2;
    drawRoundedRect(g, ex - 6, ey - 9, 12, 16, 6);
    g.fill(); g.stroke();
    g.fillStyle = airState.sniffing ? '#fca5a5' : '#7f8db8';
    g.font = 'bold 9px Consolas, monospace';
    g.textAlign = 'center';
    g.fillText(airState.sniffing ? 'REC ● INTERCEPTING' : 'EAVESDROPPER MIC', ex, ey + 17);

    // Top HUD: Dimension bar + direction label
    const dimY = 18;
    if (!airState.corrupt) {
      g.strokeStyle = 'rgba(148,163,184,0.35)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(txX + 18, dimY);
      g.lineTo(rxX - 18, dimY);
      g.moveTo(txX + 18, dimY - 4); g.lineTo(txX + 18, dimY + 4);
      g.moveTo(rxX - 18, dimY - 4); g.lineTo(rxX - 18, dimY + 4);
      g.stroke();
      const hud = `${airState.distance.toFixed(1)} m  ·  A=${A.toFixed(2)}  ·  σ=${(noiseFrac * 0.5).toFixed(2)}${airState.msgName ? '  ·  ' + (airState.dir === 'tok' ? 'TX→ ' : '←TX ') + airState.msgName : ''}`;
      const tw = g.measureText(hud).width + 16;
      g.fillStyle = '#0a1226';
      drawRoundedRect(g, w / 2 - tw / 2, dimY - 8, tw, 16, 8);
      g.fill();
      g.strokeStyle = 'rgba(96,165,250,0.38)';
      g.stroke();
      g.fillStyle = '#cfe2ff';
      g.font = 'bold 9.5px Consolas, monospace';
      g.textAlign = 'center';
      g.fillText(hud, w / 2, dimY + 3.2);
    }
  }

  function initAirCanvas() {
    airCanvas = document.getElementById('airCanvas');
    if (airCanvas && !airRaf) airRaf = requestAnimationFrame(drawAirFrame);
  }
  function setAirState(patch) {
    Object.assign(airState, patch || {});
  }

  /* ------------------------------------------------ 2. Radial SNR Gauge */
  function renderSnrGauge(el, distance, noise) {
    if (!el) return;
    const A = 1 / (1 + 0.35 * distance * distance);
    const sigma = (noise / 100) * 0.5;
    const ratio = (A / 2) / Math.max(sigma, 1e-6);
    const norm = Math.max(0, Math.min(1, ratio / 6)); // 0..6 mapped across arc
    const angle = -90 + norm * 180;
    const color = ratio > 4 ? '#22c55e' : (ratio > 2.5 ? '#fbbf24' : '#ef4444');
    const label = ratio > 4 ? 'GOOD' : (ratio > 2.5 ? 'MARGINAL' : 'POOR');
    const snrDb = sigma > 1e-5 ? (20 * Math.log10(Math.max(A, 1e-4) / Math.max(sigma, 1e-4))).toFixed(1) : '∞';
    el.innerHTML = `
      <svg viewBox="0 0 130 82" class="snr-svg" aria-label="Link quality gauge">
        <defs>
          <linearGradient id="snrGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#ef4444"/>
            <stop offset="48%" stop-color="#fbbf24"/>
            <stop offset="100%" stop-color="#22c55e"/>
          </linearGradient>
        </defs>
        <path d="M 16 64 A 49 49 0 0 1 114 64" fill="none" stroke="#1e293b" stroke-width="10" stroke-linecap="round"/>
        <path d="M 16 64 A 49 49 0 0 1 114 64" fill="none" stroke="url(#snrGrad)" stroke-width="7" stroke-linecap="round" opacity="0.9"/>
        <g transform="translate(65,64) rotate(${angle.toFixed(1)})" style="transition:transform .3s ease-out">
          <line x1="0" y1="0" x2="0" y2="-40" stroke="#f8fafc" stroke-width="2.5" stroke-linecap="round"/>
        </g>
        <circle cx="65" cy="64" r="5" fill="${color}" stroke="#0a0f1e" stroke-width="1.5"/>
        <text x="65" y="49" text-anchor="middle" fill="${color}" font-family="Consolas,monospace" font-size="10.5" font-weight="800">${snrDb === '∞' ? 'MAX' : snrDb + ' dB'}</text>
        <text x="65" y="78" text-anchor="middle" fill="${color}" font-family="Consolas,monospace" font-size="9.5" font-weight="800">${label}</text>
      </svg>`;
  }

  /* ------------------------------------------------ 3. Layer 1–5 SVG Schematics */
  function layerDiagram(num) {
    if (num === 5) {
      return `<svg viewBox="0 0 760 156" class="ld-svg" aria-label="Layer 5 fail-secure solenoid driver schematic">
        <defs>
          <marker id="ar5" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="#a78bfa"/></marker>
        </defs>
        <text x="14" y="18" fill="#a78bfa" font-size="10.5" font-weight="700" font-family="Consolas,monospace">L5 · FAIL-SECURE ACTUATION &amp; POWER ISOLATION</text>
        <!-- ESP32 -->
        <rect x="18" y="40" width="122" height="78" rx="9" fill="#171f3b" stroke="#a78bfa" stroke-width="1.8"/>
        <text x="79" y="68" fill="#f1f5f9" text-anchor="middle" font-size="12" font-weight="700">ESP32 MCU</text>
        <text x="79" y="85" fill="#c4b5fd" text-anchor="middle" font-size="10" font-family="Consolas,monospace">8-State FSM</text>
        <text x="79" y="101" fill="#94a3b8" text-anchor="middle" font-size="9.5" font-family="Consolas,monospace">GPIO 3.3 V (5 s max)</text>
        <!-- Wire to MOSFET -->
        <line x1="140" y1="79" x2="262" y2="79" stroke="#a78bfa" stroke-width="2" class="svg-flow" marker-end="url(#ar5)"/>
        <rect x="168" y="69" width="46" height="20" rx="4" fill="#0f172a" stroke="#64748b"/>
        <text x="191" y="82" fill="#e2e8f0" text-anchor="middle" font-size="9.5" font-family="Consolas,monospace">100 Ω</text>
        <!-- 10k Pull-down -->
        <line x1="236" y1="79" x2="236" y2="103" stroke="#94a3b8" stroke-width="1.6"/>
        <rect x="217" y="103" width="38" height="22" rx="4" fill="#0f172a" stroke="#f59e0b"/>
        <text x="236" y="117" fill="#fde68a" text-anchor="middle" font-size="9" font-family="Consolas,monospace">10 kΩ</text>
        <line x1="236" y1="125" x2="236" y2="138" stroke="#94a3b8" stroke-width="1.6"/>
        <line x1="224" y1="138" x2="248" y2="138" stroke="#94a3b8" stroke-width="2"/>
        <text x="172" y="138" fill="#fde68a" font-size="8.8" font-family="Consolas,monospace" text-anchor="middle">Pull-down → locked on reset</text>
        <!-- MOSFET -->
        <rect x="266" y="42" width="128" height="74" rx="9" fill="#171f3b" stroke="#38bdf8" stroke-width="1.8"/>
        <text x="330" y="68" fill="#f1f5f9" text-anchor="middle" font-size="11.5" font-weight="700">Logic N-MOSFET</text>
        <text x="330" y="85" fill="#7dd3fc" text-anchor="middle" font-size="9.5" font-family="Consolas,monospace">Low R_DS(on) switch</text>
        <text x="330" y="101" fill="#94a3b8" text-anchor="middle" font-size="9" font-family="Consolas,monospace">Isolates 12 V / 1 A</text>
        <!-- Wire to Solenoid -->
        <line x1="394" y1="79" x2="462" y2="79" stroke="#fbbf24" stroke-width="2.2" class="svg-flow"/>
        <text x="428" y="69" fill="#fde68a" text-anchor="middle" font-size="9" font-family="Consolas,monospace">12 V coil</text>
        <!-- Flyback Diode -->
        <rect x="466" y="28" width="136" height="26" rx="6" fill="#2e1726" stroke="#f472b6" stroke-width="1.3"/>
        <text x="534" y="45" fill="#fbcfe8" text-anchor="middle" font-size="9.5" font-family="Consolas,monospace">Flyback Diode (clamp −L·di/dt)</text>
        <line x1="466" y1="41" x2="452" y2="41" stroke="#f472b6" stroke-width="1.4"/>
        <line x1="452" y1="41" x2="452" y2="79" stroke="#f472b6" stroke-width="1.4"/>
        <line x1="602" y1="41" x2="616" y2="41" stroke="#f472b6" stroke-width="1.4"/>
        <line x1="616" y1="41" x2="616" y2="79" stroke="#f472b6" stroke-width="1.4"/>
        <!-- Solenoid -->
        <rect x="466" y="62" width="136" height="58" rx="9" fill="#171f3b" stroke="#22c55e" stroke-width="1.8"/>
        <path d="M482 91 C488 73,496 73,502 91 C508 73,516 73,522 91 C528 73,536 73,542 91" fill="none" stroke="#86efac" stroke-width="2.2"/>
        <text x="568" y="88" fill="#e2e8f0" text-anchor="middle" font-size="10.5" font-weight="700">Solenoid</text>
        <text x="568" y="103" fill="#86efac" text-anchor="middle" font-size="9" font-family="Consolas,monospace">12 V DC</text>
        <!-- Spring + Bolt -->
        <path d="M602 91 L612 91 L617 81 L624 101 L631 81 L638 101 L645 91 L655 91" fill="none" stroke="#cbd5e1" stroke-width="1.8"/>
        <rect x="655" y="74" width="84" height="34" rx="6" fill="#334155" stroke="#e2e8f0" stroke-width="1.5"/>
        <text x="697" y="95" fill="#fff" text-anchor="middle" font-size="11" font-weight="700">DOOR BOLT</text>
        <text x="697" y="128" fill="#94a3b8" text-anchor="middle" font-size="9" font-family="Consolas,monospace">Spring returns bolt</text>
      </svg>`;
    }
    if (num === 4) {
      return `<svg viewBox="0 0 760 172" class="ld-svg" aria-label="Layer 4 HMAC challenge-response diagram">
        <defs>
          <marker id="ar4y" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="#fbbf24"/></marker>
          <marker id="ar4b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="#38bdf8"/></marker>
        </defs>
        <text x="14" y="18" fill="#fbbf24" font-size="10.5" font-weight="700" font-family="Consolas,monospace">L4 · ZERO-SECRET-EXPOSURE CHALLENGE–RESPONSE (K NEVER LEAVES DEVICES)</text>
        <!-- Token column -->
        <rect x="20" y="34" width="210" height="122" rx="10" fill="#121d38" stroke="#38bdf8" stroke-width="1.6"/>
        <text x="125" y="54" fill="#7dd3fc" text-anchor="middle" font-size="11.5" font-weight="700">ACCESS TOKEN (Flash Key K)</text>
        <rect x="38" y="66" width="174" height="28" rx="6" fill="#0b1224" stroke="#fbbf24"/>
        <text x="125" y="84" fill="#fde68a" text-anchor="middle" font-size="9.5" font-family="Consolas,monospace">Inner: SHA256((K⊕0x36)‖N‖ID)</text>
        <rect x="38" y="102" width="174" height="28" rx="6" fill="#0b1224" stroke="#f59e0b"/>
        <text x="125" y="120" fill="#fcd34d" text-anchor="middle" font-size="9.5" font-family="Consolas,monospace">Outer: SHA256((K⊕0x5c)‖inner)</text>
        <text x="125" y="147" fill="#94a3b8" text-anchor="middle" font-size="9" font-family="Consolas,monospace">Output: 32-byte HMAC tag</text>
        <!-- Air zone -->
        <rect x="278" y="34" width="204" height="122" rx="10" fill="rgba(239,68,68,0.06)" stroke="#ef4444" stroke-dasharray="5 4"/>
        <text x="380" y="52" fill="#fca5a5" text-anchor="middle" font-size="10" font-weight="700" font-family="Consolas,monospace">OPEN AIR (OBSERVABLE)</text>
        <line x1="230" y1="68" x2="526" y2="68" stroke="#38bdf8" stroke-width="2" class="svg-flow" marker-end="url(#ar4b)"/>
        <text x="380" y="63" fill="#bae6fd" text-anchor="middle" font-size="9.5" font-family="Consolas,monospace">1. HELLO (DeviceID)</text>
        <line x1="530" y1="98" x2="234" y2="98" stroke="#fbbf24" stroke-width="2" class="svg-flow" marker-end="url(#ar4y)"/>
        <text x="380" y="93" fill="#fde68a" text-anchor="middle" font-size="9.5" font-family="Consolas,monospace">2. CHALLENGE (128-bit Nonce)</text>
        <line x1="230" y1="128" x2="526" y2="128" stroke="#34d399" stroke-width="2" class="svg-flow" marker-end="url(#ar4b)"/>
        <text x="380" y="123" fill="#86efac" text-anchor="middle" font-size="9.5" font-family="Consolas,monospace">3. RESPONSE (32 B HMAC Tag)</text>
        <text x="380" y="147" fill="#fca5a5" text-anchor="middle" font-size="9" font-family="Consolas,monospace">🔒 Key K is NEVER transmitted</text>
        <!-- Lock column -->
        <rect x="530" y="34" width="210" height="122" rx="10" fill="#121d38" stroke="#a78bfa" stroke-width="1.6"/>
        <text x="635" y="54" fill="#c4b5fd" text-anchor="middle" font-size="11.5" font-weight="700">LOCK (Flash Key K + RNG)</text>
        <rect x="548" y="66" width="174" height="24" rx="6" fill="#0b1224" stroke="#a78bfa"/>
        <text x="635" y="82" fill="#e9d5ff" text-anchor="middle" font-size="9.5" font-family="Consolas,monospace">HW RNG → Nonce (5 s TTL)</text>
        <rect x="548" y="96" width="174" height="24" rx="6" fill="#0b1224" stroke="#fbbf24"/>
        <text x="635" y="112" fill="#fde68a" text-anchor="middle" font-size="9.5" font-family="Consolas,monospace">Const-time == expected</text>
        <rect x="548" y="126" width="174" height="22" rx="6" fill="rgba(34,197,94,0.14)" stroke="#22c55e"/>
        <text x="635" y="141" fill="#86efac" text-anchor="middle" font-size="9.5" font-family="Consolas,monospace">used = true (burn nonce)</text>
      </svg>`;
    }
    if (num === 3) {
      return `<svg viewBox="0 0 760 162" class="ld-svg" aria-label="Layer 3 packet blueprint and airtime bars">
        <text x="14" y="18" fill="#38bdf8" font-size="10.5" font-weight="700" font-family="Consolas,monospace">L3 · CUSTOM FRAME BLUEPRINT (BIT OFFSETS &amp; CRC-16 COVERAGE)</text>
        <!-- Frame boxes -->
        <rect x="18" y="34" width="76" height="44" rx="5" fill="rgba(100,116,139,0.28)" stroke="#94a3b8"/>
        <text x="56" y="52" fill="#fff" text-anchor="middle" font-size="10" font-weight="700">Preamble</text>
        <text x="56" y="66" fill="#cbd5e1" text-anchor="middle" font-size="8.5" font-family="Consolas,monospace">0–15 · 0xAAAA</text>

        <rect x="98" y="34" width="76" height="44" rx="5" fill="rgba(139,92,246,0.28)" stroke="#a78bfa"/>
        <text x="136" y="52" fill="#fff" text-anchor="middle" font-size="10" font-weight="700">Sync Word</text>
        <text x="136" y="66" fill="#ddd6fe" text-anchor="middle" font-size="8.5" font-family="Consolas,monospace">16–31 · 0x2DD4</text>

        <rect x="178" y="34" width="54" height="44" rx="5" fill="rgba(6,182,212,0.28)" stroke="#22d3ee"/>
        <text x="205" y="52" fill="#fff" text-anchor="middle" font-size="10" font-weight="700">Ver</text>
        <text x="205" y="66" fill="#cffafe" text-anchor="middle" font-size="8.5" font-family="Consolas,monospace">8 b</text>

        <rect x="236" y="34" width="58" height="44" rx="5" fill="rgba(16,185,129,0.28)" stroke="#34d399"/>
        <text x="265" y="52" fill="#fff" text-anchor="middle" font-size="10" font-weight="700">Type</text>
        <text x="265" y="66" fill="#bbf7d0" text-anchor="middle" font-size="8.5" font-family="Consolas,monospace">8 b</text>

        <rect x="298" y="34" width="106" height="44" rx="5" fill="rgba(245,158,11,0.28)" stroke="#fbbf24"/>
        <text x="351" y="52" fill="#fff" text-anchor="middle" font-size="10" font-weight="700">Device ID</text>
        <text x="351" y="66" fill="#fef3c7" text-anchor="middle" font-size="8.5" font-family="Consolas,monospace">32 b (4 B)</text>

        <rect x="408" y="34" width="60" height="44" rx="5" fill="rgba(239,68,68,0.28)" stroke="#f87171"/>
        <text x="438" y="52" fill="#fff" text-anchor="middle" font-size="10" font-weight="700">Len</text>
        <text x="438" y="66" fill="#fecaca" text-anchor="middle" font-size="8.5" font-family="Consolas,monospace">16 b</text>

        <rect x="472" y="34" width="180" height="44" rx="5" fill="rgba(59,130,246,0.3)" stroke="#60a5fa"/>
        <text x="562" y="52" fill="#fff" text-anchor="middle" font-size="10.5" font-weight="700">Payload (0 – 64 B)</text>
        <text x="562" y="66" fill="#bfdbfe" text-anchor="middle" font-size="8.5" font-family="Consolas,monospace">Nonce (16 B) or HMAC (32 B)</text>

        <rect x="656" y="34" width="84" height="44" rx="5" fill="rgba(236,72,153,0.3)" stroke="#f472b6"/>
        <text x="698" y="52" fill="#fff" text-anchor="middle" font-size="10" font-weight="700">CRC-16</text>
        <text x="698" y="66" fill="#fbcfe8" text-anchor="middle" font-size="8.5" font-family="Consolas,monospace">16 b · 0x1021</text>

        <!-- CRC Bracket -->
        <path d="M180 84 L180 94 L650 94 L650 84" fill="none" stroke="#f472b6" stroke-width="1.8"/>
        <text x="415" y="106" fill="#f9a8d4" text-anchor="middle" font-size="9.5" font-family="Consolas,monospace">CRC-16-CCITT protects Version … Payload (accidental noise detection)</text>

        <!-- Airtime comparison bars -->
        <text x="18" y="128" fill="#94a3b8" font-size="9.5" font-family="Consolas,monospace">HELLO</text>
        <rect x="102" y="119" width="142" height="11" rx="5" fill="#34d399"/>
        <text x="252" y="128" fill="#86efac" font-size="9.5" font-family="Consolas,monospace">112 bits · 0.45 s</text>

        <text x="18" y="143" fill="#94a3b8" font-size="9.5" font-family="Consolas,monospace">CHALLENGE</text>
        <rect x="102" y="134" width="306" height="11" rx="5" fill="#fbbf24"/>
        <text x="416" y="143" fill="#fde68a" font-size="9.5" font-family="Consolas,monospace">240 bits · 0.96 s</text>

        <text x="18" y="158" fill="#94a3b8" font-size="9.5" font-family="Consolas,monospace">RESPONSE</text>
        <rect x="102" y="149" width="468" height="11" rx="5" fill="#38bdf8"/>
        <text x="578" y="158" fill="#bae6fd" font-size="9.5" font-family="Consolas,monospace">368 bits · 1.47 s</text>
      </svg>`;
    }
    if (num === 2) {
      const bits = [1, 0, 1, 0, 1, 1, 0, 1];
      const bw = 78, x0 = 112;
      let bitPath = '', carrierPath = '', envPath = '', bitLabels = '', ticks = '';
      bits.forEach((b, i) => {
        const x = x0 + i * bw;
        const y = b ? 30 : 52;
        bitPath += (i === 0 ? `M${x} ${y}` : ` L${x} ${y}`) + ` L${x + bw} ${y}`;
        bitLabels += `<text x="${x + bw / 2}" y="44" fill="${b ? '#86efac' : '#94a3b8'}" text-anchor="middle" font-size="10.5" font-weight="800" font-family="Consolas,monospace">${b}</text>`;
        if (b) {
          for (let px = 0; px <= bw; px += 2) {
            const cy = 84 - Math.sin((px / bw) * Math.PI * 2 * 6) * 14;
            carrierPath += (i === 0 && px === 0 ? `M${x + px} ${cy.toFixed(1)}` : ` L${x + px} ${cy.toFixed(1)}`);
          }
        } else {
          carrierPath += (i === 0 ? `M${x} 84` : ` L${x} 84`) + ` L${x + bw} 84`;
        }
        const ey = b ? 116 : 142;
        envPath += (i === 0 ? `M${x} ${ey}` : ` Q${x + 8} ${ey} ${x + 16} ${ey}`) + ` L${x + bw - 2} ${ey}`;
        ticks += `<circle cx="${x + bw / 2}" cy="${ey}" r="3" fill="${b ? '#34d399' : '#38bdf8'}"/>`;
      });
      return `<svg viewBox="0 0 760 162" class="ld-svg" aria-label="Layer 2 OOK modulation waveforms">
        <text x="14" y="17" fill="#34d399" font-size="10.5" font-weight="700" font-family="Consolas,monospace">L2 · ON-OFF KEYING (OOK) · 250 bit/s · 4 ms/bit (160 CYCLES OF 40 kHz PER BIT)</text>
        <text x="14" y="44" fill="#94a3b8" font-size="9.5" font-family="Consolas,monospace">Digital bits</text>
        <text x="14" y="87" fill="#f9a8d4" font-size="9.5" font-family="Consolas,monospace">40 kHz OOK</text>
        <text x="14" y="132" fill="#86efac" font-size="9.5" font-family="Consolas,monospace">RX Envelope</text>
        <path d="${bitPath}" fill="none" stroke="#34d399" stroke-width="2.2"/>
        ${bitLabels}
        <path d="${carrierPath}" fill="none" stroke="#f472b6" stroke-width="1.6"/>
        <path d="${envPath}" fill="none" stroke="#38bdf8" stroke-width="2"/>
        <line x1="${x0}" y1="129" x2="${x0 + bits.length * bw}" y2="129" stroke="#ef4444" stroke-width="1.5" stroke-dasharray="5 4"/>
        <text x="${x0 + bits.length * bw + 6}" y="132" fill="#fca5a5" font-size="8.5" font-family="Consolas,monospace">thr</text>
        ${ticks}
        <text x="${x0 + bw * 4}" y="155" fill="#94a3b8" text-anchor="middle" font-size="9" font-family="Consolas,monospace">Dots mark 4 ms sample instants · thr = (mean(preamble 1s) + mean(preamble 0s)) / 2</text>
      </svg>`;
    }
    // Layer 1 analog chain
    const blocks = [
      ['LEDC', '40 kHz PWM', '#34d399'],
      ['MOSFET', '9–12 V drv', '#f472b6'],
      ['TX Piezo', '→ sound', '#f472b6'],
      ['AIR', 'λ = 8.6 mm', '#fbbf24'],
      ['RX Piezo', 'mV + noise', '#38bdf8'],
      ['BPF', 'f₀ 40 kHz', '#38bdf8'],
      ['Op-Amp', '×100–1000', '#38bdf8'],
      ['Diode+RC', 'τ = 0.5 ms', '#34d399'],
      ['LM393', '1 / 0 out', '#a78bfa']
    ];
    let items = '';
    blocks.forEach((b, i) => {
      const x = 14 + i * 82;
      items += `<rect x="${x}" y="42" width="70" height="62" rx="8" fill="#121d38" stroke="${b[2]}" stroke-width="1.6"/>
        <text x="${x + 35}" y="68" fill="#fff" text-anchor="middle" font-size="10" font-weight="700">${b[0]}</text>
        <text x="${x + 35}" y="86" fill="${b[2]}" text-anchor="middle" font-size="8.7" font-family="Consolas,monospace">${b[1]}</text>`;
      if (i < blocks.length - 1) {
        items += `<line x1="${x + 70}" y1="73" x2="${x + 82}" y2="73" stroke="#94a3b8" stroke-width="1.8" class="svg-flow"/>`;
      }
    });
    return `<svg viewBox="0 0 760 132" class="ld-svg" aria-label="Layer 1 end-to-end ultrasonic hardware chain">
      <text x="14" y="18" fill="#f472b6" font-size="10.5" font-weight="700" font-family="Consolas,monospace">L1 · END-TO-END ANALOG / ACOUSTIC FRONT-END (TX → AIR → RX)</text>
      <text x="135" y="34" fill="#f9a8d4" text-anchor="middle" font-size="9" font-family="Consolas,monospace">TRANSMITTER</text>
      <text x="295" y="34" fill="#fde68a" text-anchor="middle" font-size="9" font-family="Consolas,monospace">CHANNEL</text>
      <text x="550" y="34" fill="#7dd3fc" text-anchor="middle" font-size="9" font-family="Consolas,monospace">RECEIVER</text>
      ${items}
      <text x="380" y="121" fill="#94a3b8" text-anchor="middle" font-size="9" font-family="Consolas,monospace">Attenuation model: A(d) = 1 / (1 + 0.35·d²) · Speed of sound c = 343 m/s · Noise floor σ = (noise% / 100) × 0.5</text>
    </svg>`;
  }

  /* ------------------------------------------------ 4. Hardware Chain Sparklines */
  function hwSparkline(kind, idx) {
    const tx = [
      '<path d="M2 20 H16 V6 H32 V20 H46 V6 H62 V20" fill="none" stroke="#34d399" stroke-width="2"/>',
      '<path d="M2 18 V6 H8 V18 H14 V6 H20 V18 H26 V6 H32 V18 H38 V6 H44 V18 H50 V6 H56 V18 H62" fill="none" stroke="#f472b6" stroke-width="1.5"/>',
      '<path d="M2 22 V3 H10 V22 H18 V3 H26 V22 H34 V3 H42 V22 H50 V3 H58 V22 H62" fill="none" stroke="#fbbf24" stroke-width="1.8"/>',
      '<path d="M2 13 Q7 1 12 13 T22 13 T32 13 T42 13 T52 13 T62 13" fill="none" stroke="#f472b6" stroke-width="1.8"/>',
      '<g fill="none" stroke="#f472b6" stroke-width="1.6"><path d="M12 20 A10 10 0 0 1 12 6"/><path d="M22 22 A14 14 0 0 1 22 4"/><path d="M34 23 A16 16 0 0 1 34 3" opacity=".75"/><path d="M46 23 A16 16 0 0 1 46 3" opacity=".45"/></g>'
    ];
    const rx = [
      '<path d="M2 13 L8 11 L13 15 L19 10 L25 16 L31 9 L37 17 L43 11 L49 15 L56 12 L62 14" fill="none" stroke="#fbbf24" stroke-width="1.4"/>',
      '<path d="M2 20 Q22 20 27 8 Q32 2 37 8 Q42 20 62 20" fill="rgba(56,189,248,0.18)" stroke="#38bdf8" stroke-width="1.8"/>',
      '<path d="M2 13 Q7 2 12 13 T22 13 T32 13 T42 13 T52 13 T62 13" fill="none" stroke="#38bdf8" stroke-width="1.8"/>',
      '<path d="M2 20 Q12 6 24 6 L34 6 Q40 19 48 20 L62 20" fill="none" stroke="#34d399" stroke-width="2"/><line x1="2" y1="13" x2="62" y2="13" stroke="#ef4444" stroke-dasharray="3 2"/>',
      '<path d="M2 20 H14 V5 H38 V20 H50 V5 H62" fill="none" stroke="#a78bfa" stroke-width="2"/>',
      '<path d="M2 20 H14 V6 H38 V20 H50 V6 H62" fill="none" stroke="#38bdf8" stroke-width="1.6"/><circle cx="8" cy="20" r="2" fill="#34d399"/><circle cx="26" cy="6" r="2" fill="#34d399"/><circle cx="44" cy="20" r="2" fill="#34d399"/><circle cx="56" cy="6" r="2" fill="#34d399"/>'
    ];
    const body = (kind === 'tx' ? tx : rx)[idx] || '';
    return `<svg viewBox="0 0 64 25" class="hw-spark" aria-hidden="true">${body}</svg>`;
  }

  /* ------------------------------------------------ 5. Interactive HMAC Pipeline SVG */
  let hmacEl = null;
  function renderHmacPipeline(el) {
    hmacEl = el;
    if (!el) return;
    el.innerHTML = `<svg viewBox="0 0 420 74" class="hp-svg" id="hmacSvg" aria-label="HMAC-SHA256 two-pass pipeline">
      <defs>
        <marker id="hpArr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L8 4L0 8z" fill="#64748b"/></marker>
      </defs>
      <g class="hp-node" id="hp-in"><rect x="4" y="12" width="76" height="48" rx="7"/><text x="42" y="31">Nonce ‖ ID</text><text x="42" y="45" class="sub">20 B + K</text></g>
      <line x1="80" y1="36" x2="98" y2="36" class="hp-edge" marker-end="url(#hpArr)"/>
      <g class="hp-node" id="hp-inner"><rect x="100" y="12" width="84" height="48" rx="7"/><text x="142" y="31">SHA-256</text><text x="142" y="45" class="sub">(K⊕0x36)‖m</text></g>
      <line x1="184" y1="36" x2="202" y2="36" class="hp-edge" marker-end="url(#hpArr)"/>
      <g class="hp-node" id="hp-outer"><rect x="204" y="12" width="84" height="48" rx="7"/><text x="246" y="31">SHA-256</text><text x="246" y="45" class="sub">(K⊕0x5c)‖H₁</text></g>
      <line x1="288" y1="36" x2="306" y2="36" class="hp-edge" marker-end="url(#hpArr)"/>
      <g class="hp-node" id="hp-cmp"><rect x="308" y="12" width="106" height="48" rx="7"/><text x="361" y="31">Const-Time ==</text><text x="361" y="45" class="sub" id="hp-cmp-sub">32 B Tag</text></g>
    </svg>`;
  }
  function setHmacStage(mode) {
    if (!hmacEl) return;
    hmacEl.className = 'hmac-svg-wrap' + (mode && mode !== 'idle' ? ' hp-' + mode : '');
    const sub = document.getElementById('hp-cmp-sub');
    if (sub) {
      sub.textContent = mode === 'ok' ? 'MATCH ✔' : (mode === 'bad' ? 'MISMATCH ✘' : (mode === 'compute' ? 'Computing…' : '32 B Tag'));
    }
  }

  /* ------------------------------------------------ 6. Custom Door & Token Button SVGs */
  function doorSvg(mode) {
    const open = mode === 'open' || mode === 'opening';
    const boltX = open ? 6 : 24;
    const stroke = open ? '#22c55e' : '#a78bfa';
    const fill = open ? 'rgba(34,197,94,0.18)' : 'rgba(167,139,250,0.12)';
    return `<svg viewBox="0 0 56 44" class="door-svg" aria-hidden="true">
      <rect x="4" y="4" width="32" height="36" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>
      <rect x="40" y="6" width="12" height="32" rx="3" fill="#1e293b" stroke="#475569" stroke-width="1.2"/>
      <rect x="${boltX}" y="16" width="22" height="12" rx="3" fill="${open ? '#22c55e' : '#cbd5e1'}" style="transition:x .25s ease"/>
      <circle cx="14" cy="14" r="3" fill="${open ? '#22c55e' : '#64748b'}"/>
      <path d="M12 28 h10" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" opacity="0.6"/>
    </svg>`;
  }

  function tokBtnSvg(pressed) {
    const c = pressed ? '#060a14' : '#34d399';
    return `<svg viewBox="0 0 28 28" class="tokbtn-svg" aria-hidden="true">
      <circle cx="14" cy="14" r="11" fill="none" stroke="${c}" stroke-width="1.5" opacity="${pressed ? 0.9 : 0.45}"/>
      <circle cx="14" cy="14" r="7" fill="${c}" opacity="${pressed ? 0.95 : 0.25}"/>
      <circle cx="14" cy="14" r="3" fill="${c}"/>
    </svg>`;
  }

  return { initAirCanvas, setAirState, renderSnrGauge, layerDiagram, hwSparkline, renderHmacPipeline, setHmacStage, doorSvg, tokBtnSvg };
})();
