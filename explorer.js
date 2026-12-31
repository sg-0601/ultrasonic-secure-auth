'use strict';
/* =====================================================================
   explorer.js – Physical Design Explorer
   Click a device  → see every hardware block inside it.
   Click a block   → Level 1: what it does & why we use it
   Click it again  → Level 2: which layer it belongs to & how it connects
   Click again     → Level 3: inside it (internal blocks)
   Click again     → Level 4: circuit / firmware level
   Click again     → Level 5: deepest level (physics / silicon)
   ===================================================================== */
const EX = (function () {
  const V = (t, l) => ({ tok: t, lock: l });
  const LEVELS = [
    { t: 'What it does & why we use it', i: '🎯', c: '#60a5fa' },
    { t: 'Which layer it belongs to & how it connects', i: '🧱', c: '#a78bfa' },
    { t: 'Inside it – internal blocks', i: '🔍', c: '#38bdf8' },
    { t: 'Inside the blocks – circuit / firmware level', i: '🔬', c: '#34d399' },
    { t: 'Deepest level – physics / silicon', i: '⚛', c: '#f472b6' }
  ];

  /* ------------------------------------------------------------ parts database */
  const PARTS = {
    btn: {
      name: 'Push-button', icon: '🔘', sub: 'user input', layers: [5],
      sim: 'Lights up in step 1 (“User activates the access token”).',
      lv: [
        `A small switch the user presses to <b>start an access request</b>.<br><b>Why:</b> we want an explicit human action. The token then does not transmit all the time (saves battery), cannot unlock by accident, and the press defines the exact moment a session begins.`,
        `<b>Layer 5 – Application &amp; Access-control</b> (input side). The press is read by an ESP32 GPIO pin that can wake the chip from deep sleep. Layer 5 reacts with “request access”, creates the HELLO message, and pushes it <b>down</b> through L4 → L3 → L2 → L1.`,
        `<ul><li>Plastic cap + metal dome (spring contact)</li><li>Two electrical contacts: one goes to an ESP32 GPIO pin, the other to ground</li><li>A pull-up resistor (internal or 10 kΩ) that keeps the pin at 3.3 V (logic 1) while the button is open</li></ul>`,
        `Pressing the button shorts the pin to GND, so the pin goes <b>1 → 0</b>. The metal dome vibrates, causing <b>contact bounce</b> (several fast on/off edges in 1–10 ms), so firmware <b>debounces</b>: it ignores further edges for ~20 ms (or an RC filter of 10 kΩ + 100 nF smooths it in hardware). In deep sleep, the ESP32 “ext0/ext1 wake-up” logic watches this pin.`,
        `Physically two pieces of metal touch, so electrons conduct through the contact (resistance &lt; 0.1 Ω). The bounce is mechanical: the springy dome rebounds microscopically and makes/breaks contact. Inside the ESP32 the pin feeds a <b>Schmitt-trigger CMOS input</b> that switches at roughly 25 % / 75 % of the supply voltage.`
      ]
    },
    esp32: {
      name: 'ESP32 microcontroller', icon: '🧠', sub: 'brain of the device', layers: [1, 2, 3, 4, 5],
      sim: 'Lights up whenever firmware acts: first block of the TX chain, last block of the RX chain, and during crypto steps.',
      lv: [
        V(`The <b>brain of the token</b>. It runs the firmware of <b>all five layers</b>: decides to request access (L5), computes the HMAC (L4), builds packets (L3), produces the bit timing (L2) and controls the PWM output (L1).<br><b>Why ESP32:</b> two CPU cores, hardware SHA, PWM (LEDC), timers, GPIO, flash and very low-power sleep modes – all in one cheap chip, so very few extra parts are needed.`,
          `The <b>brain of the lock</b>. It runs the access-control state machine (L5), generates the random challenge and verifies the HMAC (L4), parses packets and checks CRC (L3), samples bits (L2) and switches the lock driver.<br><b>Why ESP32:</b> hardware RNG, hardware SHA, timers, PWM, GPIO and enough memory – one chip does everything.`),
        `<b>Layers 5, 4, 3, 2 run as software here; Layer 1 is the boundary.</b> Its peripherals form the edge to the analog world: <b>GPIO out → PWM → driver</b> (transmit), <b>comparator → GPIO in</b> (receive)${'' /* */}. Everything above Layer 1 in the 5-layer stack is just firmware inside this chip.`,
        `<ul><li>2 × Xtensa LX6 CPU cores (up to 240 MHz)</li><li>520 KB SRAM + ROM; external SPI flash (e.g. 4 MB)</li><li>Peripherals: GPIO matrix, LEDC PWM, hardware timers, SHA/AES accelerators, hardware RNG</li><li>Wi-Fi / Bluetooth radios – <b>switched off</b> here to save power and reduce attack surface</li></ul>`,
        `Firmware runs as FreeRTOS tasks: a Layer-5 state-machine task, a Layer-4 crypto task and a Layer-3 packet task. Layer 2 is a <b>hardware-timer interrupt every 4 ms</b> (250 bit/s): in TX it outputs the next bit and gates the PWM; in RX it samples the comparator pin and shifts the bit into a buffer, hunting for the preamble and sync word.`,
        `Billions of CMOS transistors on one silicon die. Each logic gate is a pair of transistors (one pulls to 3.3 V, the other to 0 V). A 40 MHz crystal oscillator feeds a PLL that multiplies it to 240 MHz. <b>Every bit we send is ultimately a voltage on a metal pad (0 V or 3.3 V)</b> that a transistor pair holds for 4 ms.`
      ]
    },
    flash: {
      name: 'Flash memory – secret key K', icon: '💾', sub: 'stores K and firmware', layers: [4],
      sim: 'Lights up when the key K is read for the HMAC (token: compute, lock: verify).',
      lv: [
        V(`Non-volatile memory that holds the firmware and the token's <b>secret key K</b> (32 bytes).<br><b>Why:</b> the key must survive power-off, and token and lock must hold the same secret. K is <b>never transmitted</b> – it only lives here.`,
          `Non-volatile memory that holds the firmware and the <b>list of authorised tokens</b>: Device ID → secret key K.<br><b>Why:</b> the lock must remember each token's secret to recompute the expected HMAC; it must survive power cuts.`),
        `<b>Layer 4 – Authentication &amp; Session.</b> Only Layer 4 ever reads K. It has <b>no connection to any communication port</b>: K goes from flash → HMAC engine, and only the HMAC <i>result</i> goes on to Layer 3.`,
        `<ul><li>External SPI NOR-flash chip connected to the ESP32 over 4 SPI lines</li><li>Partitions: bootloader, application firmware, NVS (key-value storage where K lives)</li><li><b>Flash encryption</b> (AES-XTS) so that a thief who reads the chip directly sees only scrambled data</li><li><b>Secure boot</b>: only firmware signed by the owner can run</li></ul>`,
        `The flash-encryption key itself is stored in <b>eFuses</b> – one-time-programmable bits that software can never read back. K is provisioned once (when the token is paired with the lock). A read-protect fuse blocks debug/JTAG access to protect K. Writes go page by page (256 B) after erasing a 4 KB sector.`,
        `Each bit is a <b>floating-gate transistor</b>: electrons are pushed through an oxide barrier by a high voltage and trapped on an insulated gate. Trapped charge shifts the transistor's threshold voltage → read as 0 or 1, and it stays for 10+ years without power. An eFuse bit is a polysilicon link that is physically <b>blown open</b> by a current pulse – permanent.`
      ]
    },
    sha: {
      name: 'SHA-256 / HMAC engine', icon: '🔐', sub: 'crypto hardware + mbedTLS', layers: [4],
      sim: 'Lights up in the HMAC steps (token computes, lock verifies).',
      lv: [
        V(`Calculates <b>HMAC-SHA256(K, Challenge ‖ DeviceID)</b>: the token's proof that it knows K.<br><b>Why:</b> a one-way function – knowing challenge and response does not reveal K, and any tiny change in the input completely changes the output. It is a standard, fast, well-analysed algorithm.`,
          `Recalculates <b>HMAC-SHA256(K, Challenge ‖ DeviceID)</b> using the lock's own copy of K and compares it with the token's answer.<br><b>Why:</b> if both values are identical the sender must know K. One-way, standard and fast.`),
        `<b>Layer 4.</b> Input from the L4 session logic: key K (from flash), the 16-byte challenge and the 4-byte device ID. Output: 32 bytes – on the token they become the RESPONSE payload handed to Layer 3; on the lock they go to the comparison logic.`,
        `<ul><li><b>mbedTLS</b> software library (HMAC construction)</li><li>ESP32 <b>SHA hardware accelerator</b> (does the heavy hashing)</li><li>HMAC = hash twice: inner = SHA256((K⊕ipad) ‖ message), outer = SHA256((K⊕opad) ‖ inner)</li></ul>`,
        `<b>SHA-256 compression:</b> the message is padded and cut into 512-bit blocks. For each block a <i>message schedule</i> expands 16 words into 64 words, then <b>64 rounds</b> update eight 32-bit registers a…h using the functions Ch, Maj, Σ0, Σ1 and 64 constants. Our 20-byte message fits in one block, so a full HMAC needs about 4 compressions – microseconds on the ESP32.`,
        `It all reduces to <b>32-bit additions, rotations, XOR and AND</b> – logic gates in silicon. Security comes from <b>one-wayness</b>: nobody knows a way to reverse it faster than trying all 2²⁵⁶ possibilities. The comparison is done in <b>constant time</b> so timing differences leak nothing. <i>(This simulation runs the very same algorithm in JavaScript – see protocol.js.)</i>`
      ]
    },
    rng: {
      name: 'Hardware random generator', icon: '🎲', sub: 'makes the challenge', layers: [4],
      sim: 'Lights up when the lock creates the random challenge (step “Lock starts a session”).',
      lv: [
        `Produces <b>unpredictable random bytes</b> for the 128-bit challenge (nonce).<br><b>Why:</b> if the challenge were predictable (a counter, a clock), an attacker could record the correct answer to a future challenge and replay it. Randomness is what makes every session different – the heart of <b>replay-attack prevention</b>.`,
        `<b>Layer 4 – session management.</b> When HELLO arrives, Layer 4 asks the RNG for 16 bytes. They go to Layer 3 as the CHALLENGE payload and are stored in the session table with a 5 s expiry and a “used” flag.`,
        `<ul><li>RNG register inside the ESP32 (reads a fresh 32-bit word on every access)</li><li>Entropy source: analog noise from the RF / ADC subsystem</li><li>Driver call <code>esp_fill_random()</code> – four 32-bit reads = 128 bits</li></ul>`,
        `Noise is sampled continuously and mixed into the 32-bit register. For a <b>true</b> random number the entropy source must be enabled (e.g. <code>bootloader_random_enable()</code> when the radio is off). Each nonce is stored with its timestamp; once used or expired it is deleted. 2¹²⁸ possible values → repeating or guessing one is practically impossible.`,
        `The randomness comes from <b>thermal (Johnson) noise</b> and shot noise – the random jiggling of electrons in resistors and transistors – which is unpredictable even in principle. An ADC turns the tiny noise voltage into random least-significant bits.`
      ]
    },
    pwm: {
      name: 'PWM signal generator (LEDC)', icon: '〰', sub: '40 kHz square wave', layers: [1],
      sim: 'Second block lit in the TX chain (“Layer 1 transmit circuit makes the sound”).',
      lv: [
        `Creates the <b>40 kHz square wave</b> – the carrier tone.<br><b>Why:</b> the transducer only responds near its resonant frequency (40 kHz). The ESP32's LEDC peripheral produces a precise frequency without using the CPU, and OOK needs only an on/off gate on that signal.`,
        `<b>Layer 1 – Ultrasonic Physical</b> (TX side), controlled by <b>Layer 2</b>: while the current bit is <b>1</b> the LEDC output is enabled, during a <b>0</b> it is disabled. Input: enable signal from the L2 timer; output: 3.3 V square wave into the MOSFET driver.`,
        `<ul><li>LEDC timer (counter) clocked from the 80 MHz APB clock</li><li>Duty-cycle comparator</li><li>Output stage routed to a GPIO pin</li></ul>`,
        `Divide 80 MHz by 2000 → <b>40 kHz</b>. The counter runs 0…1999; the output is high while count &lt; 1000 and low otherwise → <b>50 % duty</b>, which puts the most energy into the 40 kHz fundamental. Accuracy comes from the crystal (±10 ppm → 40 kHz ± 0.4 Hz), important because the transducer is very narrow-band.`,
        `A digital counter is a chain of flip-flops toggling on every clock edge. A 40 kHz square wave contains the 40 kHz fundamental plus odd harmonics (120 kHz, 200 kHz …). The transducer's <b>resonance acts as a filter</b>, so only a nearly pure 40 kHz sound comes out.`
      ]
    },
    mosfetdrv: {
      name: 'MOSFET driver', icon: '⚡', sub: 'amplifies the drive', layers: [1],
      sim: 'Third block lit in the TX chain.',
      lv: [
        `Turns the weak PWM from the ESP32 (3.3 V, a few mA) into a <b>strong, higher-voltage drive</b> (e.g. 9–12 V, hundreds of mA).<br><b>Why:</b> a louder sound travels further, and an ESP32 pin cannot supply that power. It also protects the ESP32 from the transducer.`,
        `<b>Layer 1</b> (TX). Input: 3.3 V 40 kHz PWM from the LEDC; output: high-voltage 40 kHz signal to the transmitter transducer.`,
        `<ul><li>Gate-driver IC (e.g. TC4427 type) – fast buffer</li><li>N-channel power MOSFET(s) – the actual switch</li><li>Supply rail (9–12 V) and gate resistor</li></ul>`,
        `The driver's totem-pole output charges/discharges the MOSFET gate capacitance (hundreds of pF) in nanoseconds. When the gate is above its threshold (~2–4 V) the MOSFET conducts and pulls its drain to ground. Two MOSFETs in <b>push-pull</b> (opposite phase) give the transducer <b>twice the voltage swing</b>. A small series resistor tames ringing.`,
        `<b>Field effect:</b> the gate voltage creates an electric field through a thin oxide that attracts electrons, forming a conductive channel between source and drain. No DC gate current flows – only the charging of the gate capacitance. At 40 kHz the switching loss (≈ C·V²·f) is tiny.`
      ]
    },
    txd: {
      name: '40 kHz transmitter transducer', icon: '🔊', sub: 'electric → ultrasound', layers: [1],
      sim: 'Fourth block lit in the TX chain; the ultrasound then travels through the AIR step.',
      lv: [
        `Converts the electrical 40 kHz signal into <b>ultrasonic sound</b>.<br><b>Why 40 kHz:</b> it is above human hearing (silent for people), cheap and widely available (parking sensors), resonant → efficient, and the environment has less noise there than in the audible band.`,
        `<b>Layer 1</b> (last TX block). It outputs the physical signal that crosses the air to the other device's receiver transducer. Bursts = bit 1, silence = bit 0 (decided by Layer 2).`,
        `<ul><li><b>Piezoelectric ceramic disc</b> (PZT) with electrodes on both faces</li><li>Metal diaphragm / cone in an aluminium can</li><li>Two wire terminals</li></ul>`,
        `The disc is bonded to the diaphragm. AC voltage across it makes it expand and contract (<b>inverse piezo effect</b>), bending the diaphragm. It is mechanically <b>resonant at 40 kHz</b> with a high Q (bandwidth only ≈ 1–2 kHz) – so it needs a few milliseconds to start and stop ringing, which is why our bit rate is a slow 250 bit/s. Beam angle ≈ ±40–60°, capacitance ≈ 2 nF.`,
        `The PZT crystal lattice contains electric dipoles. An electric field slightly deforms the lattice (nanometres–microns). The diaphragm pushes on air molecules, creating alternating compressions and rarefactions: a <b>pressure wave with wavelength 343 m/s ÷ 40 000 Hz ≈ 8.6 mm</b>.`
      ]
    },
    rxd: {
      name: '40 kHz receiver transducer', icon: '🎙', sub: 'ultrasound → electric', layers: [1],
      sim: 'First block lit in the RX chain (“Layer 1 receive circuit recovers the bits”).',
      lv: [
        `Converts incoming sound back into a tiny <b>electrical 40 kHz signal</b>.<br><b>Why:</b> a piezo disc works in both directions. A receiver tuned to 40 kHz is naturally deaf to most other sounds.`,
        `<b>Layer 1</b> (first RX block). Input: pressure waves from the air; output: millivolt-level AC to the band-pass filter.`,
        `<ul><li>Same construction as the transmitter, optimised for <b>sensitivity</b> (e.g. −65 dB)</li><li>PZT disc + diaphragm in a can</li></ul>`,
        `Sound pressure bends the diaphragm and disc (<b>direct piezo effect</b>), generating a voltage. At 1 m the output is only millivolts or less. The source impedance is high (nF capacitance), so the next stage needs a high-impedance input. Resonance gives a built-in narrow filter around 40 kHz.`,
        `Pressure squeezes the PZT lattice and shifts the dipoles → charge separates → voltage across the electrodes. The ultimate noise floor is the random thermal motion of air molecules and of the electrons in the disc.`
      ]
    },
    bpf: {
      name: 'Band-pass filter', icon: '🎚', sub: 'keeps only ≈ 40 kHz', layers: [1],
      sim: 'Second block lit in the RX chain.',
      lv: [
        `Lets only frequencies around <b>40 kHz</b> through and blocks everything else.<br><b>Why:</b> rooms are full of noise (speech, keys, motors, fans). Removing it <b>before</b> amplification improves the signal-to-noise ratio and stops the amplifier from clipping on loud irrelevant sounds.`,
        `<b>Layer 1</b> (RX). Sits between the receiver transducer and the amplifier. Its cleaner output makes Layer 2's bit decisions more reliable.`,
        `<ul><li>Op-amp</li><li>Resistors and capacitors forming a <b>multiple-feedback</b> or Sallen-Key band-pass</li><li>Centre frequency 40 kHz, Q ≈ 10–20</li></ul>`,
        `Centre frequency is set by the RC values, f₀ ≈ 1 / (2πRC): e.g. R = 4 kΩ, C = 1 nF → ≈ 39.8 kHz. 1 % tolerance parts keep it on target. Each filter stage rolls off at about 20 dB per decade per pole; two stages give a steeper skirt.`,
        `Capacitors store energy in electric fields and the active circuit emulates an inductor (magnetic-field storage). Energy swaps between the two at the resonant frequency. At f₀ the signal flows freely; at other frequencies the impedances <b>block or shunt</b> it. The op-amp's input is a transistor differential pair with negative feedback.`
      ]
    },
    amp: {
      name: 'Amplifier', icon: '📈', sub: 'mV → volts', layers: [1],
      sim: 'Third block lit in the RX chain.',
      lv: [
        `Boosts the tiny (millivolt) signal to <b>volts</b>.<br><b>Why:</b> the envelope detector's diode needs ≳ 0.3–0.7 V to conduct; without gain the signal from a distant transmitter would be lost.`,
        `<b>Layer 1</b> (RX), after the filter and before the envelope detector. Gain trades range against noise sensitivity.`,
        `<ul><li>Op-amp (one or two stages)</li><li>Feedback resistors that set the gain: 1 + R<sub>f</sub>/R<sub>g</sub> ≈ 100–1000</li><li>Coupling capacitors and a mid-supply bias (V<sub>cc</sub>/2) for single-supply operation</li></ul>`,
        `Gain-bandwidth must be large: gain 100 at 40 kHz needs ≥ 4 MHz GBW. Inside: input differential pair → current mirror → gain stage → output stage, with <b>negative feedback</b> fixing the gain by the resistor ratio. Too much gain makes the output clip at the supply rails; an automatic gain control (AGC) can extend the range.`,
        `Transistors work in their <b>linear region</b>: a tiny change of gate/base voltage controls a large current (transconductance g<sub>m</sub>), which becomes a large voltage across a load. The extra power comes from the supply, not from the signal.`
      ]
    },
    env: {
      name: 'Envelope detector', icon: '🔺', sub: 'diode + RC', layers: [1],
      sim: 'Fourth block lit in the RX chain (the green curve on the scope).',
      lv: [
        `Converts the 40 kHz bursts into a <b>smooth high/low level</b> that follows the outline (envelope).<br><b>Why:</b> the data is in <i>whether a burst is present</i>, not in the carrier itself. The ESP32 could not sample 40 kHz directly anyway, and a diode and an RC pair are almost free.`,
        `<b>Layer 1</b> (RX) – prepares the analog “bit level” that the comparator and then <b>Layer 2</b> will decide on.`,
        `<ul><li>Diode (rectifier – keeps only the positive half-waves)</li><li>Capacitor + resistor to ground (smoothing / low-pass)</li></ul>`,
        `The diode charges the capacitor to the signal peak, then it discharges slowly through R. The time constant τ = RC must be <b>≫ 25 µs</b> (one carrier period) but <b>≪ 4 ms</b> (one bit): e.g. R = 50 kΩ, C = 10 nF → τ = 0.5 ms. A Schottky diode drops only ≈ 0.2–0.3 V (a precision rectifier with an op-amp removes the drop).`,
        `A p-n junction's depletion region lets current flow only one way. The capacitor stores charge Q = C·V, and the voltage decays exponentially, V(t) = V₀·e<sup>−t/RC</sup>. The sawtooth-like green curve on the oscilloscope is exactly this charge/discharge.`
      ]
    },
    cmp: {
      name: 'Comparator', icon: '⚖', sub: 'analog → clean 1/0', layers: [1, 2],
      sim: 'Fifth block lit in the RX chain; the dashed red line on the scope is its threshold.',
      lv: [
        `Decides <b>1 or 0</b>: output high if the envelope is above a threshold, otherwise low.<br><b>Why:</b> it turns a noisy analog level into a clean digital voltage that the ESP32 can read, and hysteresis stops it from flickering.`,
        `The <b>boundary between Layer 1 and Layer 2</b>. Its output is the first digital signal in the receive chain; Layer 2 samples it every 4 ms. The threshold corresponds to the dashed line on the scope (the simulation calibrates it from the preamble).`,
        `<ul><li>Comparator IC (e.g. LM393 type)</li><li>Reference voltage from a resistor divider</li><li>Positive-feedback resistor (hysteresis)</li><li>Pull-up resistor so the output swings to 3.3 V</li></ul>`,
        `A differential input pair compares V+ and V−; an output transistor switches on/off. Feedback from the output to the + input creates <b>two thresholds</b> (e.g. ± 50 mV) = a <b>Schmitt trigger</b>, so noise near the threshold doesn't cause chatter. The LM393 has an open-collector output → a 10 kΩ pull-up to 3.3 V gives ESP32-compatible levels.`,
        `Open-loop gain ≈ 10⁵: a few millivolts of difference slam the output to a rail within ~1 µs. Positive feedback makes the switching <b>regenerative</b> (it accelerates itself), which is what gives the sharp digital edge.`
      ]
    },
    lockdrv: {
      name: 'Lock driver (MOSFET switch)', icon: '🔌', sub: 'GPIO → solenoid power', layers: [5],
      sim: 'Lights up when the lock goes ACCESS-GRANTED → UNLOCKING.',
      lv: [
        `A <b>power switch</b> that lets a weak ESP32 pin turn on the solenoid.<br><b>Why:</b> the solenoid needs ≈ 12 V and 0.5–1 A, while an ESP32 pin gives only 3.3 V and a few tens of mA. A logic-level N-MOSFET bridges the gap.`,
        `<b>Layer 5.</b> Used only when the state machine enters <b>ACCESS-GRANTED → UNLOCKING</b>: the L5 GPIO goes high, the MOSFET conducts. In every other state (and DENIED/ERROR) it stays off.`,
        `<ul><li>Logic-level N-channel MOSFET</li><li>Gate resistor (≈ 100 Ω)</li><li>Gate pull-down resistor (≈ 10 kΩ)</li><li><b>Flyback diode</b> across the solenoid coil</li></ul>`,
        `The pull-down holds the gate low during boot or a crash, so the door <b>fails secure</b> (locked). The flyback diode clamps the inductive voltage spike (−L·di/dt can reach 100 V+) when the coil is switched off, protecting the MOSFET. Firmware limits the on-time (5 s hold + watchdog) to avoid overheating the coil.`,
        `In saturation the MOSFET's R<sub>DS(on)</sub> is only tens of milliohms, so loss (I²R) is tiny. A coil's current cannot change instantly; its stored energy ½·L·I² is dissipated through the diode when switching off.`
      ]
    },
    solenoid: {
      name: 'Solenoid / door bolt', icon: '🧲', sub: 'physical unlock', layers: [5],
      sim: 'Lights up during UNLOCKING and LOCKING; door icon on the Lock card changes.',
      lv: [
        `The <b>actuator that physically pulls the bolt back</b> so the door opens.<br><b>Why:</b> electrically controllable, simple, and <b>fail-secure</b> – when power is removed a spring pushes the bolt out again and the door is locked.`,
        `<b>Layer 5's physical output.</b> It is the end result of the whole protocol: all layers below only exist to decide whether this coil may be energised. There is no protocol layer beyond it.`,
        `<ul><li>Copper-wire coil wound around a hollow tube</li><li>Iron plunger (armature) inside the coil</li><li>Return spring</li><li>Bolt attached to the plunger</li></ul>`,
        `Current in the coil creates a magnetic field that pulls the plunger in (force ∝ (N·I)²), retracting the bolt. When the current stops, the spring pushes it back. Typical coil: 12 V, ≈ 12–24 Ω → 0.5–1 A, which heats the coil – hence the limited 5 s open time.`,
        `Moving charges create magnetic fields (Ampère's law). The iron plunger concentrates the field (its magnetic domains align), and the plunger moves to <b>minimise the magnetic reluctance</b> – i.e. toward the centre of the coil.`
      ]
    },
    power: {
      name: 'Power supply', icon: '🔋', sub: 'battery / adapter + regulator', layers: [1, 2, 3, 4, 5],
      sim: 'Always active – supports every layer.',
      lv: [
        V(`Provides stable voltages: a <b>battery</b> and a <b>3.3 V regulator</b>.<br><b>Why:</b> the ESP32 needs a clean 3.3 V and the token must be portable. Deep sleep between button presses (~10 µA) makes a small battery last months.`,
          `Provides stable voltages: a <b>12 V DC adapter</b> with a buck converter to 3.3 V.<br><b>Why:</b> the solenoid and the transducer driver want 12 V, the ESP32 wants 3.3 V, and the lock must run all the time.`),
        `<b>Not a protocol layer – it supports every layer (L1–L5).</b> Noise on the supply can leak into the sensitive receiver, so analog and digital parts get separate decoupling.`,
        V(`<ul><li>3.7 V Li-ion / coin cell + protection</li><li>LDO regulator → 3.3 V</li><li>Decoupling capacitors</li></ul>`,
          `<ul><li>12 V adapter input + reverse-polarity protection</li><li>Buck converter → 3.3 V; the 12 V rail feeds solenoid and MOSFET driver</li><li>Bulk + decoupling capacitors</li></ul>`),
        `An LDO = pass transistor + error amplifier + reference; dropout ≈ 100–200 mV. A buck converter = switch + inductor + diode + feedback. Because the transmitter draws <b>current pulses at 40 kHz</b>, a 100 nF capacitor at each IC pin plus a 10 µF bulk capacitor supplies those spikes locally and keeps noise off the receiver.`,
        `A Li-ion cell moves Li⁺ ions between graphite and a metal-oxide electrode, pushing electrons through the external circuit (3.0–4.2 V). The regulator compares the output with a <b>bandgap reference</b> (≈ 1.2 V, a property of silicon) that is stable against temperature.`
      ]
    }
  };

  const LAYOUT = {
    tok: [
      { label: '🧠 Brain & security', ids: ['esp32', 'flash', 'sha'] },
      { label: '📤 Transmit circuit', ids: ['pwm', 'mosfetdrv', 'txd'], flow: true },
      { label: '📥 Receive circuit', ids: ['rxd', 'bpf', 'amp', 'env', 'cmp'], flow: true },
      { label: '👆 User input', ids: ['btn'] },
      { label: '🔋 Power', ids: ['power'] }
    ],
    lock: [
      { label: '🧠 Brain & security', ids: ['esp32', 'flash', 'sha', 'rng'] },
      { label: '📤 Transmit circuit', ids: ['pwm', 'mosfetdrv', 'txd'], flow: true },
      { label: '📥 Receive circuit', ids: ['rxd', 'bpf', 'amp', 'env', 'cmp'], flow: true },
      { label: '🚪 Door output', ids: ['lockdrv', 'solenoid'], flow: true },
      { label: '🔋 Power', ids: ['power'] }
    ]
  };
  const DEV = { tok: { icon: '🔑', name: 'ACCESS TOKEN', note: 'sender / responder' }, lock: { icon: '🚪', name: 'LOCK CONTROLLER', note: 'challenger / door' } };
  const LCOL = { 1: 'var(--l1)', 2: 'var(--l2)', 3: 'var(--l3)', 4: 'var(--l4)', 5: 'var(--l5)' };

  const depth = { tok: {}, lock: {} };
  let sel = null;   // {side,id}

  const $ = (s, r = document) => r.querySelector(s);
  const lvText = (p, side, n) => { const x = p.lv[n]; return typeof x === 'string' ? x : x[side]; };
  const chips = p => p.layers.length === 5
    ? `<span class="lchip all">L1–L5</span>`
    : p.layers.map(l => `<span class="lchip" style="--c:${LCOL[l]}">L${l}</span>`).join('');

  /* ------------------------------------------------------------ build */
  function buildDevice(side) {
    const el = $('#ex-' + side), d = DEV[side];
    let body = '';
    LAYOUT[side].forEach(g => {
      body += `<div class="ex-group"><div class="ex-glabel">${g.label}</div><div class="ex-row${g.flow ? ' flow' : ''}">` +
        g.ids.map(id => {
          const p = PARTS[id];
          return `<button class="ex-tile" data-side="${side}" data-id="${id}" id="tile-${side}-${id}">
            <span class="ex-ico">${p.icon}</span><b>${p.name}</b><small>${p.sub}</small>
            <span class="ex-chips">${chips(p)}</span><span class="ex-dots">${'<i></i>'.repeat(5)}</span></button>`;
        }).join('') + `</div></div>`;
    });
    el.innerHTML = `<div class="ex-head" data-side="${side}"><span class="ex-big">${d.icon}</span>
      <div><h3>${d.name}</h3><div class="muted small0">${d.note} · <span id="ex-count-${side}">${LAYOUT[side].reduce((n, g) => n + g.ids.length, 0)}</span> hardware blocks</div></div>
      <span class="ex-open" id="ex-open-${side}">▼ Click to open &amp; see inside</span></div>
      <div class="ex-body">${body}</div>`;
  }
  buildDevice('tok'); buildDevice('lock');
  renderDetail();

  /* ------------------------------------------------------------ interaction */
  function toggle(side, force) {
    const el = $('#ex-' + side), open = force === undefined ? !el.classList.contains('open') : force;
    el.classList.toggle('open', open);
    $('#ex-open-' + side).innerHTML = open ? '▲ Click to close' : '▼ Click to open &amp; see inside';
  }
  function pick(side, id) {
    const same = sel && sel.side === side && sel.id === id;
    sel = { side, id };
    if (!same) { if (!depth[side][id]) depth[side][id] = 1; }
    else depth[side][id] = depth[side][id] >= 5 ? 1 : depth[side][id] + 1;
    refresh(true);
  }
  function refresh(scroll) {
    document.querySelectorAll('.ex-tile').forEach(t => {
      const s = t.dataset.side, id = t.dataset.id, d = depth[s][id] || 0;
      t.classList.toggle('sel', !!sel && sel.side === s && sel.id === id);
      t.querySelectorAll('.ex-dots i').forEach((dot, k) => dot.classList.toggle('on', k < d));
    });
    renderDetail();
    if (scroll) { const x = $('#exDetail'); const r = x.getBoundingClientRect(); if (r.bottom > innerHeight - 70 || r.top < 0) x.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
  }
  function renderDetail() {
    const box = $('#exDetail');
    if (!sel) {
      box.innerHTML = `<div class="exd-empty"><b>How to use the explorer</b><ol>
        <li><b>Click a device</b> (Access Token or Lock Controller) – it opens and shows all its hardware.</li>
        <li><b>Click a hardware block</b> → what it does and why we use it.</li>
        <li><b>Click the same block again</b> → which layer it belongs to.</li>
        <li><b>Again</b> → what is inside it … then circuit/firmware level … and finally the physics. 5 levels in total.</li></ol>
        <div class="muted">Blocks also glow while the simulation above is using them.</div></div>`;
      return;
    }
    const { side, id } = sel, p = PARTS[id], d = depth[side][id];
    let cards = '';
    for (let n = 0; n < d; n++) {
      const L = LEVELS[n];
      let extra = '';
      if (n === 1) extra = `<div class="exd-layers">Layer(s): ${chips(p)}</div><div class="exd-sim">▶ In the simulation: ${p.sim}</div>`;
      cards += `<div class="exl${n === d - 1 ? ' new' : ''}" style="--c:${L.c}"><div class="exl-h"><span>${L.i}</span> Level ${n + 1} of 5 · ${L.t}</div><div class="exl-b">${lvText(p, side, n)}${extra}</div></div>`;
    }
    const nextT = d < 5 ? `Go deeper → Level ${d + 1}: ${LEVELS[d].t}` : 'Deepest level reached – start over ↺';
    box.innerHTML = `<div class="exd-head"><span class="exd-ico">${p.icon}</span>
      <div><div class="exd-crumb">${DEV[side].name} › <b>${p.name}</b> › Level ${d}</div><h3>${p.name}</h3></div>
      <div class="exd-prog">${[1, 2, 3, 4, 5].map(k => `<i class="${k <= d ? 'on' : ''}" style="--c:${LEVELS[k - 1].c}"></i>`).join('')}</div></div>
      <div class="exd-cards">${cards}</div>
      <div class="exd-btns">${d > 1 ? '<button id="exBack">⬆ Back one level</button>' : ''}<button class="primary" id="exDeeper">${d < 5 ? '⬇ ' : ''}${nextT}</button></div>`;
    $('#exDeeper').onclick = () => pick(side, id);
    if ($('#exBack')) $('#exBack').onclick = () => { depth[side][id]--; refresh(false); };
  }

  document.addEventListener('click', e => {
    const head = e.target.closest('.ex-head'); if (head) { toggle(head.dataset.side); return; }
    const tile = e.target.closest('.ex-tile'); if (tile) { pick(tile.dataset.side, tile.dataset.id); return; }
    const b = e.target.closest('.inside-btn'); if (b) open(b.dataset.side);
  });

  /* ------------------------------------------------------------ API */
  function open(side) { toggle(side, true); $('#explorer').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  function focus(side, id) {
    toggle(side, true);
    sel = { side, id };
    if (!depth[side][id]) depth[side][id] = 1;
    refresh(false);
    $('#explorer').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function live(side, ids) {
    document.querySelectorAll(`.ex-tile[data-side="${side}"]`).forEach(t => t.classList.toggle('live', ids.includes(t.dataset.id)));
    $('#ex-' + side).classList.toggle('has-live', ids.length > 0);
  }
  return { open, live, focus };
})();
