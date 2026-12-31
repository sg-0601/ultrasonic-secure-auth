'use strict';
/* =====================================================================
   layers.js – Interactive 5-Layer Protocol Architecture Deep Dive
   Explains every layer in detail: purpose, TX/RX paths, framing/math,
   security coverage (defends against vs delegated), and linked hardware.
   ===================================================================== */
const LAYERS_UI = (function () {
  const LAYER_DATA = {
    5: {
      num: 5,
      color: 'var(--l5)',
      name: 'Application & Access-Control',
      short: 'Access Decision & FSM',
      artifact: '8-state FSM · Solenoid Drive',
      tagline: 'Final policy authority — translates verified identity into physical door control with fail-secure defaults.',
      rationale: 'Lower layers move bits, check integrity, and prove cryptographic identity. Layer 5 keeps all physical actuation and safety policy strictly separated so a bug or transient glitch in radio/acoustic reception can never directly energise the door bolt. Only an explicit transition through AUTHENTICATING → ACCESS-GRANTED can drive the lock MOSFET.',
      tx: [
        'User presses the debounced wake-up button on the Access Token.',
        'ESP32 wakes from deep sleep (~10 µA) via ext0/ext1 GPIO interrupt.',
        'Application logic initiates an access request and passes intent down to Layer 4.',
        'Token enters WAITING state until a CHALLENGE returns or timeout occurs.'
      ],
      rx: [
        'Receives explicit verdict from Layer 4: authenticated (key match + fresh nonce) or rejected.',
        'Valid verdict transitions FSM: AUTHENTICATING → ACCESS-GRANTED → UNLOCKING.',
        'GPIO drives logic-level N-MOSFET ON to energise the 12 V solenoid for 5 s.',
        'Hold timer expires: UNLOCKING → LOCKING → LOCKED (spring returns bolt, fail-secure).'
      ],
      specTitle: '8-State Controller FSM & Timing Rules',
      specs: [
        { k: 'Idle State', v: 'LOCKED (MOSFET OFF, listening for valid HELLO)' },
        { k: 'Active Session States', v: 'WAITING-FOR-TOKEN → AUTHENTICATING' },
        { k: 'Success Path', v: 'ACCESS-GRANTED → UNLOCKING (5 s) → LOCKING → LOCKED' },
        { k: 'Rejection / Fault Paths', v: 'ACCESS-DENIED → LOCKED · ERROR → LOCKED' },
        { k: 'Session Timeout', v: '5.0 s max wait before challenge is discarded' },
        { k: 'Door Hold Window', v: '5.0 s energised solenoid (prevents coil overheating)' },
        { k: 'Electrical Safety', v: '10 kΩ gate pull-down keeps lock closed on reset/crash' },
        { k: 'Inductive Protection', v: 'Flyback diode clamps −L·di/dt spike on turn-off' }
      ],
      extraHtml: `
        <div class="ld-callout">
          <b>Fail-Secure Principle:</b> If power fails, the ESP32 reboots, firmware hangs, or a CRC error occurs, the pull-down resistor holds the MOSFET gate at 0 V and the mechanical return spring keeps the bolt extended.
        </div>`,
      defends: [
        'Unintended actuation during boot, crash, brownout, or power loss (fail-secure)',
        'Stale or hanging authentication sessions (5 s deterministic timeout)',
        'Solenoid overheating / indefinite unlock (bounded 5 s hold timer + watchdog)',
        'Accidental button chatter (20 ms software / RC debounce)'
      ],
      cannot: [
        'Cannot tell if a packet was corrupted in air → delegated to Layer 3 (CRC-16)',
        'Cannot verify key ownership or block replays → delegated to Layer 4 (HMAC + nonce)',
        'Cannot prevent someone from listening to ultrasound → mitigated by Layer 4 design'
      ],
      hw: [
        { side: 'tok', id: 'btn', label: 'Token: Push-button' },
        { side: 'tok', id: 'esp32', label: 'Token: ESP32 App Task' },
        { side: 'lock', id: 'esp32', label: 'Lock: ESP32 FSM Task' },
        { side: 'lock', id: 'lockdrv', label: 'Lock: MOSFET Driver' },
        { side: 'lock', id: 'solenoid', label: 'Lock: Solenoid Bolt' }
      ]
    },
    4: {
      num: 4,
      color: 'var(--l4)',
      name: 'Authentication & Session',
      short: 'HMAC-SHA256 & Nonce',
      artifact: '32 B HMAC · 16 B Nonce',
      tagline: 'Zero-secret-exposure challenge–response proving both devices hold K while binding every answer to a fresh random nonce.',
      rationale: 'Because 40 kHz ultrasound travels through open air, any nearby microphone can record every transmitted bit. Layer 4 therefore never sends the shared secret key K over the air. Instead, it turns authentication into a one-time cryptographic puzzle: only a holder of K can compute the matching 256-bit HMAC over a brand-new 128-bit random challenge.',
      tx: [
        'Lock receives HELLO, looks up Device ID → shared key K in protected flash.',
        'Lock draws a fresh 128-bit random nonce from ESP32 hardware RNG and starts 5 s TTL.',
        'Token receives CHALLENGE, forms input = Challenge (16 B) ‖ DeviceID (4 B).',
        'Token computes Response = HMAC-SHA256(K, input) → 32 bytes handed down to Layer 3.'
      ],
      rx: [
        'Lock independently computes expected = HMAC-SHA256(K_lock, own_nonce ‖ DeviceID).',
        'Verifies session freshness (age < 5 s) and confirms nonce has NOT been used yet.',
        'Compares expected vs received using constant-time byte compare (prevents timing leaks).',
        'Immediately marks nonce used = true and discards it before passing verdict to Layer 5.'
      ],
      specTitle: 'Cryptographic Primitives & Session Parameters',
      specs: [
        { k: 'Algorithm', v: 'HMAC-SHA256 (RFC 2104 / FIPS 180-4)' },
        { k: 'Formula', v: 'SHA256((K ⊕ 0x5c) ‖ SHA256((K ⊕ 0x36) ‖ m))' },
        { k: 'Signed Message (m)', v: 'Challenge (16 B) ‖ DeviceID (4 B) = 20 B' },
        { k: 'Shared Secret Key K', v: '256-bit (32 B) in NVS flash — NEVER transmitted' },
        { k: 'Challenge Nonce', v: '128-bit (16 B) hardware RNG (2¹²⁸ unique values)' },
        { k: 'Auth Tag Output', v: '256-bit (32 B) — ~50% bit avalanche per 1-bit change' },
        { k: 'Comparison', v: 'Constant-time XOR accumulator (equalBytes)' },
        { k: 'Replay Policy', v: 'Single-use nonce, 5 s strict expiry, zero reuse' }
      ],
      extraHtml: `
        <div class="ld-callout warn">
          <b>Why DeviceID is inside the HMAC input:</b> Binding the 32-bit DeviceID to the challenge stops cross-device reflection and guarantees a response computed for Token A can never be spliced onto a session claiming to be Token B.
        </div>`,
      defends: [
        'Eavesdropping / key theft (K never crosses the acoustic channel)',
        'Replay attacks (old recorded response fails against a fresh 128-bit nonce)',
        'Cloned tokens with copied public DeviceID (wrong K → ~94% hex chars differ)',
        'Active MitM payload forgery even when attacker recomputes a valid CRC-16',
        'Timing side-channel attacks during tag comparison (constant-time loop)'
      ],
      cannot: [
        'Cannot prevent acoustic recording (broadcast medium is physically observable)',
        'Cannot protect against physical key extraction unless flash encryption + eFuses are enabled',
        'Cannot fix noisy bits in flight → Layer 3 drops corrupted frames before L4 sees them'
      ],
      hw: [
        { side: 'tok', id: 'flash', label: 'Token: Flash (Key K)' },
        { side: 'tok', id: 'sha', label: 'Token: SHA-256 / HMAC' },
        { side: 'lock', id: 'rng', label: 'Lock: Hardware RNG' },
        { side: 'lock', id: 'flash', label: 'Lock: Authorized Keys' },
        { side: 'lock', id: 'sha', label: 'Lock: SHA-256 / Verify' }
      ]
    },
    3: {
      num: 3,
      color: 'var(--l3)',
      name: 'Packet Communication',
      short: 'Custom Frame & CRC-16',
      artifact: '14 B Overhead + Payload + CRC',
      tagline: 'Structures raw bit streams into typed, self-delimited protocol frames and rejects accidentally corrupted transmissions.',
      rationale: 'Layer 2 delivers an undifferentiated stream of 1s and 0s. Layer 3 defines where a message starts, who sent it, what kind of message it is, how many payload bytes follow, and whether noise flipped any bits on the way.',
      tx: [
        'Accepts message type (HELLO=1, CHALLENGE=2, RESPONSE=3), DeviceID, and payload.',
        'Builds header: Version (1 B) + Type (1 B) + DeviceID (4 B) + PayloadLen (2 B).',
        'Computes CRC-16-CCITT (poly 0x1021, init 0xFFFF) over Version…Payload.',
        'Prepends Preamble (0xAAAA) + Sync word (0x2DD4), appends CRC-16, sends bits to Layer 2.'
      ],
      rx: [
        'Scans incoming bit stream for the exact 16-bit Sync word 0x2DD4.',
        'Parses 64-bit header and validates PayloadLen ≤ 64 B (catches header corruption).',
        'Recomputes CRC-16-CCITT across Version…Payload and checks against received CRC.',
        'Checks protocol Version === 0x01; drops damaged frames immediately, never passing up.'
      ],
      specTitle: 'Custom Frame Sizes & Protocol Overhead',
      specs: [
        { k: 'Fixed Overhead', v: '14 bytes = 112 bits (Preamble + Sync + Header + CRC)' },
        { k: 'HELLO Frame', v: '0 B payload → 14 B (112 bits) · 0.45 s on air' },
        { k: 'CHALLENGE Frame', v: '16 B nonce → 30 B (240 bits) · 0.96 s on air' },
        { k: 'RESPONSE Frame', v: '32 B HMAC → 46 B (368 bits) · 1.47 s on air' },
        { k: 'CRC Polynomial', v: 'CRC-16-CCITT-FALSE · 0x1021 · init 0xFFFF' },
        { k: 'Max Payload Guard', v: '64 B (prevents absurd length fields from stalling RX)' },
        { k: 'Version Field', v: '0x01 (enables backward-compatible future upgrades)' },
        { k: 'Message Types', v: '0x01 HELLO · 0x02 CHALLENGE · 0x03 RESPONSE' }
      ],
      extraHtml: `
        <div class="ld-frame-bar" aria-label="Layer 3 frame format">
          <div class="lfb" style="--fc:#64748b;flex:1.1"><b>Preamble</b><span>16 b · 0xAAAA</span></div>
          <div class="lfb" style="--fc:#8b5cf6;flex:1.1"><b>Sync</b><span>16 b · 0x2DD4</span></div>
          <div class="lfb" style="--fc:#06b6d4;flex:.7"><b>Ver</b><span>8 b</span></div>
          <div class="lfb" style="--fc:#10b981;flex:.75"><b>Type</b><span>8 b</span></div>
          <div class="lfb" style="--fc:#f59e0b;flex:1.3"><b>Device ID</b><span>32 b</span></div>
          <div class="lfb" style="--fc:#ef4444;flex:.85"><b>Len</b><span>16 b</span></div>
          <div class="lfb" style="--fc:#3b82f6;flex:2.1"><b>Payload (var)</b><span>0–64 B</span></div>
          <div class="lfb" style="--fc:#ec4899;flex:1.05"><b>CRC-16</b><span>16 b</span></div>
        </div>
        <div class="ld-callout info">
          <b>CRC-16 ≠ Security!</b> CRC-16 catches <i>accidental</i> noise flips, but an active attacker can easily recompute a valid CRC-16 for a forged packet (try Scenario 6: <i>Active MitM Forgery</i>). Only Layer 4's HMAC-SHA256 stops malicious tampering.
        </div>`,
      defends: [
        'Accidental bit flips from ambient noise or interference (CRC-16 detects errors)',
        'Random acoustic false triggers (Sync word 0x2DD4 prevents framing on noise)',
        'Truncated or corrupted headers (length bound ≤ 64 B and completeness checks)',
        'Protocol version mismatches (Version byte check)'
      ],
      cannot: [
        'Cannot detect deliberate forgery by an attacker who recomputes CRC-16 → delegated to Layer 4',
        'Cannot prevent eavesdropping or replay of an intact valid frame → delegated to Layer 4',
        'Does not retransmit automatically (application asks user to retry cleanly)'
      ],
      hw: [
        { side: 'tok', id: 'esp32', label: 'Token: Packet Builder & CRC' },
        { side: 'lock', id: 'esp32', label: 'Lock: Packet Parser & CRC' }
      ]
    },
    2: {
      num: 2,
      color: 'var(--l2)',
      name: 'Signal Encoding & Decoding',
      short: '250 bit/s OOK Modulation',
      artifact: 'OOK · 4 ms/bit · 160 cyc/bit',
      tagline: 'Maps binary 1s and 0s to timed bursts and silence using On-Off Keying, with adaptive preamble threshold calibration.',
      rationale: 'Piezoelectric 40 kHz transducers are high-Q mechanical resonators with a narrow bandwidth (~1–2 kHz): they take several milliseconds to ring up and ring down. OOK at a conservative 250 bit/s (4 ms per bit) keeps modulation ultra-simple while guaranteeing every burst settles cleanly between bits.',
      tx: [
        'Receives ordered bit array [b₀, b₁, …, bₙ₋₁] from Layer 3.',
        'ESP32 hardware timer fires precisely every 4 ms (250 Hz bit clock).',
        'Bit 1 → gate the 40 kHz carrier ON for 4 ms (160 acoustic cycles).',
        'Bit 0 → gate the 40 kHz carrier OFF (silence) for 4 ms.'
      ],
      rx: [
        'Samples comparator digital output once per 4 ms bit slot.',
        'Uses the 16-bit alternating preamble (0xAAAA = 1010…) to measure average "1" and "0" levels.',
        'Computes adaptive comparator threshold: thr = (v̄₁ + v̄₀) / 2 so distance changes self-compensate.',
        'Shifts recovered bits into a sliding buffer and hunts for the 16-bit sync word 0x2DD4.'
      ],
      specTitle: 'OOK Modulation & Bit-Timing Parameters',
      specs: [
        { k: 'Modulation Scheme', v: 'On-Off Keying (OOK / unipolar ASK)' },
        { k: 'Symbol Mapping', v: '1 = 40 kHz burst · 0 = silence' },
        { k: 'Bit Rate', v: '250 bit/s' },
        { k: 'Bit Period (T_b)', v: '4.0 ms (1000 ms ÷ 250)' },
        { k: 'Carrier Cycles / Bit', v: '160 cycles of 40 kHz (4 ms × 40 kHz)' },
        { k: 'Adaptive Threshold', v: 'thr = (mean(preamble 1s) + mean(preamble 0s)) / 2' },
        { k: 'Clock Recovery', v: 'Alternating 0xAAAA (1010101010101010) preamble' },
        { k: 'Hardware Timing', v: 'ESP32 hardware timer interrupt (no busy-wait)' }
      ],
      extraHtml: `
        <div class="ld-callout">
          <b>Why the Oscilloscope draws 5 cycles/bit:</b> Drawing all 160 real carrier cycles inside a narrow bit column would turn into a solid pink block. The oscilloscope renders 5 clean cycles per bit for readability, while timing math uses the true 160 cycles/bit (250 bit/s).
        </div>`,
      defends: [
        'Signal attenuation drift across different distances (adaptive preamble threshold)',
        'Timing drift between transmitter and receiver clocks (preamble edge alignment)',
        'False frame starts from stray background clicks (16-bit sync-word correlation)'
      ],
      cannot: [
        'Cannot fix severe SNR collapse when noise σ exceeds half the signal swing',
        'Cannot distinguish genuine sender from a spoofer playing valid OOK tones → delegated to Layer 4',
        'Provides no error correction (relies on Layer 3 CRC-16 to drop bad frames)'
      ],
      hw: [
        { side: 'tok', id: 'esp32', label: 'Token: Timer OOK Encoder' },
        { side: 'lock', id: 'cmp', label: 'Lock: Comparator Boundary' },
        { side: 'lock', id: 'esp32', label: 'Lock: Bit Sampler & Sync' }
      ]
    },
    1: {
      num: 1,
      color: 'var(--l1)',
      name: 'Ultrasonic Physical',
      short: '40 kHz Acoustic Hardware',
      artifact: '40 kHz Ultrasound · λ ≈ 8.6 mm',
      tagline: 'Bridges digital 3.3 V GPIO logic and physical acoustic pressure waves propagating through air at 343 m/s.',
      rationale: '40 kHz sits far above human hearing (~20 Hz–20 kHz), making authentication silent and unobtrusive. Because ultrasound is strongly attenuated by walls, doors, and distance, it also provides natural physical proximity confinement compared to RF protocols like Wi-Fi or Bluetooth.',
      tx: [
        'ESP32 LEDC divides 80 MHz APB clock by 2000 → exact 40 kHz, 50% duty square wave.',
        'PWM is gated ON/OFF by Layer 2 bits and fed into a fast MOSFET gate driver.',
        'MOSFET boosts weak 3.3 V logic to higher voltage drive (9–12 V) for range.',
        '40 kHz piezo transducer vibrates via inverse piezoelectric effect → pressure wave.'
      ],
      rx: [
        'RX piezo converts arriving 40 kHz pressure wave to a tiny (mV) AC signal + noise.',
        'Band-pass filter (centred at 40 kHz, Q ≈ 10–20) rejects speech, keys, and motors.',
        'Op-amp (gain ≈ 100–1000×) lifts millivolts to diode-usable volt levels.',
        'Envelope detector (diode + RC, τ ≈ 0.5 ms) smooths bursts; LM393 comparator outputs 1/0.'
      ],
      specTitle: 'Acoustic Channel & Analog Front-End',
      specs: [
        { k: 'Carrier Frequency', v: '40 kHz (inaudible ultrasound, > 20 kHz)' },
        { k: 'Speed of Sound (c)', v: '343 m/s (≈ 20 °C dry air)' },
        { k: 'Wavelength (λ)', v: '343 / 40,000 ≈ 8.58 mm' },
        { k: 'Time of Flight', v: 'd / 343 s (e.g. 1.46 ms @ 0.5 m · 8.75 ms @ 3.0 m)' },
        { k: 'Path Attenuation Model', v: 'A(d) = 1 / (1 + 0.35 · d²)' },
        { k: 'Additive Noise Model', v: 'Gaussian envelope noise, σ = (noise% / 100) × 0.5' },
        { k: 'Envelope Time Constant', v: 'τ = RC ≈ 0.5 ms (25 µs ≪ τ ≪ 4 ms)' },
        { k: 'Comparator Stage', v: 'LM393 with hysteresis (Schmitt trigger) → 3.3 V GPIO' }
      ],
      extraHtml: `
        <div class="ld-callout">
          <b>Why Envelope τ = 0.5 ms is critical:</b> It must be much longer than one 40 kHz carrier period (25 µs) to smooth away the carrier ripples, yet much shorter than one bit period (4 ms) so bit 1→0 transitions decay before the next sample.
        </div>`,
      defends: [
        'Ambient audible noise (speech, traffic, motors) rejected by piezo resonance + 40 kHz BPF',
        'Comparator chatter from small noise fluctuations (Schmitt-trigger hysteresis)',
        'Out-of-room remote RF attacks (ultrasound attenuates sharply through walls and distance)'
      ],
      cannot: [
        'Cannot prevent a nearby attacker with an ultrasonic mic from recording the signal',
        'Cannot stop an ultrasonic jammer or loud 40 kHz interference source',
        'Cannot validate packet boundaries or authenticity → handled by Layers 3 and 4'
      ],
      hw: [
        { side: 'tok', id: 'pwm', label: 'TX: LEDC PWM (40 kHz)' },
        { side: 'tok', id: 'mosfetdrv', label: 'TX: MOSFET Driver' },
        { side: 'tok', id: 'txd', label: 'TX: 40 kHz Piezo' },
        { side: 'lock', id: 'rxd', label: 'RX: 40 kHz Piezo' },
        { side: 'lock', id: 'bpf', label: 'RX: Band-Pass Filter' },
        { side: 'lock', id: 'amp', label: 'RX: Op-Amp Gain' },
        { side: 'lock', id: 'env', label: 'RX: Envelope Detector' },
        { side: 'lock', id: 'cmp', label: 'RX: LM393 Comparator' }
      ]
    }
  };

  let current = 4;
  let liveLayers = new Set();

  function render() {
    const root = document.getElementById('layersDeepDive');
    if (!root) return;
    const d = LAYER_DATA[current];
    const stackItems = [5, 4, 3, 2, 1].map(num => {
      const ld = LAYER_DATA[num];
      const sel = num === current ? ' sel' : '';
      const live = liveLayers.has(num) ? ' live' : '';
      return `
        <button type="button" class="ld-item${sel}${live}" data-layer="${num}" style="--lc:${ld.color}">
          <span class="ld-num">L${num}</span>
          <span class="ld-item-body">
            <b>${ld.name}</b>
            <small>${ld.artifact}</small>
          </span>
          <span class="ld-live-pill">ACTIVE</span>
        </button>`;
    }).join('');

    const specsHtml = d.specs.map(s => `<div class="ld-spec"><span class="ld-sk">${s.k}</span><span class="ld-sv">${s.v}</span></div>`).join('');
    const hwHtml = d.hw.map(h => `<button type="button" class="ld-hw-btn" data-side="${h.side}" data-part="${h.id}">🔬 ${h.label}</button>`).join('');

    root.innerHTML = `
      <div class="ld-top-head">
        <div>
          <h2>📚 5-Layer Protocol Architecture — Deep Dive</h2>
          <p class="muted small0">Click any layer card below (or any layer on the Token / Lock above) to inspect its exact role, TX/RX pipeline, math, framing, security boundary, and linked hardware.</p>
        </div>
        <div class="ld-quick-nav">
          ${[5, 4, 3, 2, 1].map(n => `<button type="button" class="ld-pill${n === current ? ' sel' : ''}" data-layer="${n}" style="--lc:${LAYER_DATA[n].color}">L${n}</button>`).join('')}
        </div>
      </div>

      <div class="ld-grid">
        <div class="ld-left">
          <div class="ld-stack-label">Protocol Stack (click a layer)</div>
          <div class="ld-stack">${stackItems}</div>

          <div class="ld-encap">
            <div class="ld-encap-title">Encapsulation &amp; Size Growth (<code>RESPONSE</code> example)</div>
            <div class="ld-encap-rows">
              <div class="le-row" style="--lc:var(--l5)"><span>L5</span><span>Access intent</span><b>—</b></div>
              <div class="le-row" style="--lc:var(--l4)"><span>L4</span><span>HMAC-SHA256 tag</span><b>32 B</b></div>
              <div class="le-row" style="--lc:var(--l3)"><span>L3</span><span>+ 14 B frame &amp; CRC</span><b>46 B (368 b)</b></div>
              <div class="le-row" style="--lc:var(--l2)"><span>L2</span><span>OOK @ 250 bit/s</span><b>1.472 s</b></div>
              <div class="le-row" style="--lc:var(--l1)"><span>L1</span><span>40 kHz carrier</span><b>58,880 cyc</b></div>
            </div>
          </div>
        </div>

        <article class="ld-detail" style="--lc:${d.color}">
          <div class="ld-det-head">
            <span class="ld-det-badge">LAYER ${d.num}</span>
            <div class="ld-det-titles">
              <h3>${d.name}</h3>
              <p>${d.tagline}</p>
            </div>
            <div class="ld-det-arrows">
              <button type="button" id="ldPrev" title="Layer above" ${current >= 5 ? 'disabled' : ''}>▲ L${Math.min(5, current + 1)}</button>
              <button type="button" id="ldNext" title="Layer below" ${current <= 1 ? 'disabled' : ''}>▼ L${Math.max(1, current - 1)}</button>
            </div>
          </div>

          <div class="ld-diagram-box">${typeof GFX !== 'undefined' ? GFX.layerDiagram(d.num) : ''}</div>

          <div class="ld-section">
            <h4>Overview &amp; Design Rationale</h4>
            <p class="ld-rationale">${d.rationale}</p>
          </div>

          <div class="ld-txrx">
            <div class="ld-path tx">
              <h4>⬇ TX Path (Down the stack)</h4>
              <ol>${d.tx.map(t => `<li>${t}</li>`).join('')}</ol>
            </div>
            <div class="ld-path rx">
              <h4>⬆ RX Path (Up the stack)</h4>
              <ol>${d.rx.map(r => `<li>${r}</li>`).join('')}</ol>
            </div>
          </div>

          <div class="ld-section">
            <h4>${d.specTitle}</h4>
            <div class="ld-spec-grid">${specsHtml}</div>
            ${d.extraHtml || ''}
          </div>

          <div class="ld-sec-grid">
            <div class="ld-sec-box ok">
              <h4>✔ Defends Against</h4>
              <ul>${d.defends.map(x => `<li>${x}</li>`).join('')}</ul>
            </div>
            <div class="ld-sec-box no">
              <h4>⚠ Cannot Stop Alone (Delegated)</h4>
              <ul>${d.cannot.map(x => `<li>${x}</li>`).join('')}</ul>
            </div>
          </div>

          <div class="ld-section ld-hw-sec">
            <h4>Linked Physical Hardware &amp; Firmware</h4>
            <div class="ld-hw-row">${hwHtml}</div>
          </div>
        </article>
      </div>
    `;

    root.querySelectorAll('[data-layer]').forEach(btn => {
      btn.onclick = () => select(+btn.dataset.layer, false);
    });
    const prev = document.getElementById('ldPrev');
    const next = document.getElementById('ldNext');
    if (prev) prev.onclick = () => { if (current < 5) select(current + 1, false); };
    if (next) next.onclick = () => { if (current > 1) select(current - 1, false); };
    root.querySelectorAll('.ld-hw-btn').forEach(btn => {
      btn.onclick = () => {
        if (typeof EX !== 'undefined' && typeof EX.focus === 'function') {
          EX.focus(btn.dataset.side, btn.dataset.part);
        }
      };
    });
  }

  function select(layerNum, shouldScroll) {
    if (!LAYER_DATA[layerNum]) return;
    current = layerNum;
    render();
    if (shouldScroll) {
      const el = document.getElementById('layersDeepDive');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function syncLive(layerNums) {
    liveLayers = new Set(layerNums || []);
    const root = document.getElementById('layersDeepDive');
    if (!root) return;
    root.querySelectorAll('.ld-item').forEach(el => {
      el.classList.toggle('live', liveLayers.has(+el.dataset.layer));
    });
  }

  render();
  return { select, syncLive };
})();
