/*!
 * Rhylead Synth — the sound of the studio.
 *
 * Every instrument is synthesized from native Web Audio primitives. No samples
 * are downloaded: piano strings are additive, FM instruments use real phase
 * modulation, plucks use decaying modal sine partials with a short pick
 * transient, and every drum and atmosphere is generated from oscillators,
 * filters and noise.
 */
(function (root, factory) {
  const Core = root.RhylCore || (typeof require === 'function' ? require('./rhyl-core.js') : null);
  const api = factory(Core);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.RhylSynth = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Core) {
  'use strict';

  if (!Core) throw new Error('Rhylead synth requires rhyl-core.js');

  const ENGINE_DEFAULTS = {
    piano: {
      partials: 6, brightness: 0.62, decay: 2.2, release: 0.36, inharmonicity: 0.00045,
      hammer: 0.28, level: 0.32
    },
    epiano: {
      fmRatio: 1, fmIndex: 1.35, fmDecay: 0.75, fmSustain: 0.1, attack: 0.004, decay: 1.4,
      sustain: 0.18, release: 0.62, detune: 4, layers: 2, spread: 0.16, level: 0.26
    },
    bell: {
      fmRatio: 3.5, fmIndex: 2.1, fmDecay: 1.5, fmSustain: 0.07, attack: 0.002, decay: 2.4,
      sustain: 0.22, release: 2.1, detune: 0, layers: 1, spread: 0, level: 0.5
    },
    marimba: {
      fmRatio: 4, fmIndex: 1.05, fmDecay: 0.18, fmSustain: 0.02, attack: 0.002, decay: 0.52,
      sustain: 0.001, release: 0.28, detune: 0, layers: 1, spread: 0, level: 0.48
    },
    kalimba: {
      fmRatio: 3, fmIndex: 1.15, fmDecay: 0.3, fmSustain: 0.02, attack: 0.002, decay: 0.85,
      sustain: 0.01, release: 0.55, detune: 0, layers: 1, spread: 0, level: 0.46
    },
    pluck: {
      level: 0.45, brightness: 0.65, decay: 1.6, release: 0.35, excitation: 0.22,
      partials: 8, inharmonicity: 0.00018, damp: 0.35, attack: 0.003
    },
    pad: {
      wave: 'sawtooth', attack: 1.6, decay: 1.6, sustain: 0.78, release: 2.4, cutoff: 850,
      envAmount: 1250, filterAttack: 0.7, filterDecay: 0.9, q: 0.8, unison: 5, detune: 18,
      spread: 0.7, level: 0.12, sub: 0.16, subOctave: 0, noise: 0.025, vibratoRate: 4.8,
      vibratoDepth: 2.5, filterType: 'lowpass'
    },
    strings: {
      wave: 'sawtooth', attack: 0.55, decay: 0.7, sustain: 0.82, release: 1.3, cutoff: 1900,
      envAmount: 600, filterAttack: 0.3, filterDecay: 0.5, q: 0.65, unison: 3, detune: 10,
      spread: 0.52, level: 0.17, sub: 0.08, subOctave: 0, noise: 0.018, vibratoRate: 5.1,
      vibratoDepth: 4, filterType: 'lowpass'
    },
    choir: {
      wave: 'sawtooth', attack: 0.48, decay: 0.85, sustain: 0.82, release: 1.45, cutoff: 2300,
      envAmount: 350, filterAttack: 0.3, filterDecay: 0.6, q: 0.65, unison: 4, detune: 13,
      spread: 0.65, level: 0.13, sub: 0.05, subOctave: 0, noise: 0.05, vibratoRate: 5.4,
      vibratoDepth: 7, filterType: 'lowpass', formantDry: 0.28,
      formants: [
        { freq: 640, q: 5.5, gain: 1.0 },
        { freq: 1110, q: 7.0, gain: 0.55 },
        { freq: 2500, q: 8.5, gain: 0.24 }
      ]
    },
    brass: {
      wave: 'sawtooth', attack: 0.055, decay: 0.32, sustain: 0.72, release: 0.35, cutoff: 520,
      envAmount: 2200, filterAttack: 0.05, filterDecay: 0.34, q: 1.15, unison: 2, detune: 6,
      spread: 0.18, level: 0.28, sub: 0.6, subOctave: 0, noise: 0.02, vibratoRate: 5.2,
      vibratoDepth: 3.5, filterType: 'lowpass'
    },
    bass: {
      wave: 'sawtooth', attack: 0.004, decay: 0.28, sustain: 0.58, release: 0.16, cutoff: 200,
      envAmount: 1500, filterAttack: 0.003, filterDecay: 0.24, q: 1.35, unison: 1, detune: 0,
      spread: 0, level: 0.48, sub: 1.4, subOctave: 0, noise: 0, vibratoRate: 5, vibratoDepth: 0,
      filterType: 'lowpass'
    },
    lead: {
      wave: 'sawtooth', attack: 0.008, decay: 0.3, sustain: 0.64, release: 0.25, cutoff: 1700,
      envAmount: 2800, filterAttack: 0.008, filterDecay: 0.28, q: 1.05, unison: 3, detune: 12,
      spread: 0.35, level: 0.42, sub: 0.8, subOctave: 0, noise: 0.01, vibratoRate: 5.7,
      vibratoDepth: 5, filterType: 'lowpass'
    },
    organ: {
      drawbars: [1, 0.58, 0.34, 0.2, 0.13, 0.09, 0.05, 0.03], attack: 0.006, decay: 0.08,
      sustain: 0.95, release: 0.2, level: 0.24, chorus: 3.5, click: 0.16
    },
    drumkit: {},
    ambient: {}
  };

  const resourcesCache = new WeakMap();

  function getResources(ctx) {
    let res = resourcesCache.get(ctx);
    if (res) return res;
    res = {
      ctx: ctx,
      sampleRate: ctx.sampleRate || 44100,
      noise: {},
      crackle: null,
      ir: {},
      periodicWaves: {}
    };
    resourcesCache.set(ctx, res);
    return res;
  }

  function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
  function num(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  // ---------------------------------------------------------------------------
  // Buffers (noise, crackle and reverb impulse responses)
  // ---------------------------------------------------------------------------

  function fillNoiseChannel(data, kind, seed) {
    const rnd = Core.mulberry32(seed);
    if (kind === 'white') {
      for (let i = 0; i < data.length; i++) data[i] = rnd() * 2 - 1;
      return;
    }
    if (kind === 'pink') {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < data.length; i++) {
        const white = rnd() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }
      normalizePeak(data, 0.9);
      return;
    }
    // brown
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = rnd() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.5;
    }
    normalizePeak(data, 0.9);
  }

  function normalizePeak(data, peak) {
    let max = 0;
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > max) max = a;
    }
    if (max > 1e-9) {
      const scale = peak / max;
      for (let i = 0; i < data.length; i++) data[i] *= scale;
    }
  }

  function ensureNoise(res, kind) {
    if (res.noise[kind]) return res.noise[kind];
    const ctx = res.ctx;
    const sr = res.sampleRate;
    const seconds = 4;
    const buffer = ctx.createBuffer(1, Math.floor(sr * seconds), sr);
    fillNoiseChannel(buffer.getChannelData(0), kind, kind === 'white' ? 11 : kind === 'pink' ? 29 : 43);
    res.noise[kind] = buffer;
    return buffer;
  }

  function ensureCrackle(res) {
    if (res.crackle) return res.crackle;
    const ctx = res.ctx;
    const sr = res.sampleRate;
    const seconds = 4;
    const buffer = ctx.createBuffer(1, Math.floor(sr * seconds), sr);
    const data = buffer.getChannelData(0);
    const rnd = Core.mulberry32(101);
    // Vinyl / fire crackle: sparse decaying impulses over a very quiet hiss.
    let clickTime = 0;
    for (let i = 0; i < data.length; i++) data[i] = (rnd() * 2 - 1) * 0.006;
    const clicks = Math.floor(seconds * 11);
    for (let c = 0; c < clicks; c++) {
      const at = Math.floor(rnd() * data.length);
      const length = Math.floor(sr * (0.0008 + rnd() * 0.004));
      const amp = 0.15 + Math.pow(rnd(), 2.2) * 0.85;
      const sign = rnd() < 0.5 ? -1 : 1;
      for (let j = 0; j < length && at + j < data.length; j++) {
        data[at + j] += sign * amp * Math.exp(-j / (length * 0.22)) * (rnd() * 0.7 + 0.3);
      }
    }
    normalizePeak(data, 0.85);
    res.crackle = buffer;
    return buffer;
  }

  function ensureImpulse(res, seconds) {
    const key = String(seconds);
    if (res.ir[key]) return res.ir[key];
    const ctx = res.ctx;
    const sr = res.sampleRate;
    const length = Math.max(1, Math.floor(sr * seconds));
    const buffer = ctx.createBuffer(2, length, sr);
    const decay = seconds / 6.9; // T60 equals the requested length
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const rnd = Core.mulberry32(ch === 0 ? 211 : 227);
      let low = 0;
      let energy = 0;
      for (let i = 0; i < length; i++) {
        const t = i / sr;
        const n = rnd() * 2 - 1;
        low += (n - low) * 0.28;
        const v = low * Math.exp(-t / decay) * (0.55 + 0.45 * Math.exp(-t * 8));
        data[i] = v;
        energy += v * v;
      }
      const norm = energy > 1e-12 ? 1 / Math.sqrt(energy) : 1;
      for (let i = 0; i < length; i++) data[i] *= norm;
    }
    res.ir[key] = buffer;
    return buffer;
  }

  function makeNoiseSource(res, kind, when, loop) {
    const ctx = res.ctx;
    const random = maybeRandom();
    const buffer = kind === 'crackle' ? ensureCrackle(res) : ensureNoise(res, kind);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = loop === true;
    if (loop) {
      source.loopStart = 0;
      source.loopEnd = buffer.duration;
    }
    return { source: source, offset: random * Math.max(0, buffer.duration - 0.05) };
  }

  function maybeRandom() {
    // A small deterministic-ish offset is enough; human listeners never hear
    // the difference between two noise offsets. Keeping a local counter also
    // makes offline renders reproducible.
    maybeRandom.counter = (maybeRandom.counter || 0) + 1;
    return Core.hash01(9173, maybeRandom.counter * 17);
  }

  function createDriveCurve(amount) {
    const drive = clamp(Number(amount) || 0, 0, 1);
    const n = 2048;
    const curve = new Float32Array(n);
    if (drive < 0.0005) {
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 2 - 1;
        curve[i] = x;
      }
      return curve;
    }
    const k = 1 + drive * 8;
    const norm = Math.tanh(k);
    const compensation = 1 / (1 + drive * 0.85);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(k * x) / norm * compensation;
    }
    return curve;
  }

  // ---------------------------------------------------------------------------
  // Voice helpers
  // ---------------------------------------------------------------------------

  function addSource(graph, source, startTime, stopTime) {
    if (startTime !== undefined) source.start(startTime);
    if (stopTime !== undefined) {
      try { source.stop(stopTime); } catch (e) { /* older nodes may not allow */ }
    }
    if (graph && graph.addSource) graph.addSource(source);
    return source;
  }

  function addOscillator(graph, ctx, type, frequency, when, stopAt) {
    const osc = ctx.createOscillator();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(clamp(frequency, 0.01, 20000), when);
    addSource(graph, osc, when, stopAt);
    return osc;
  }

  /**
   * Schedule an ADSR envelope. Returns the release time and a safe stop time.
   * The attack is shortened gracefully for very short notes.
   */
  function applyAdsr(param, when, peak, attackInput, decayInput, sustainInput, releaseInput, gateSec) {
    const gateDuration = Math.max(0.005, gateSec);
    const gate = when + gateDuration;
    const attack = clamp(num(attackInput, 0.01), 0.0005, gateDuration * 0.9);
    const decay = Math.max(0.001, num(decayInput, 0.2));
    const sustain = clamp(num(sustainInput, 0.7), 0, 1);
    const release = Math.max(0.01, num(releaseInput, 0.2));
    const peakSafe = Math.max(0.0002, peak);
    const attackEnd = when + attack;
    const releaseAt = Math.max(gate, attackEnd + 0.001);
    const decayEnd = Math.min(attackEnd + decay, releaseAt);
    param.setValueAtTime(0.0001, when);
    param.exponentialRampToValueAtTime(peakSafe, attackEnd);
    if (decayEnd > attackEnd + 0.004) {
      param.exponentialRampToValueAtTime(Math.max(0.0002, peakSafe * sustain), decayEnd);
    }
    const tau = release / 4;
    param.setTargetAtTime(0.0001, releaseAt, tau);
    return {
      releaseAt: releaseAt,
      stopAt: releaseAt + release * 1.25 + 0.06
    };
  }

  function cutoffClamp(freq, sr) {
    return clamp(freq, 20, Math.min(20000, sr * 0.45));
  }

  function velocityGain(vel) {
    const v = clamp(Number(vel) || 0, 0, 1);
    return 0.22 + 0.78 * Math.pow(v, 1.25);
  }

  function makeSynthPlugin(track) {
    return Object.assign({}, ENGINE_DEFAULTS[track.engine] || {}, track.opts && track.opts.synth ? track.opts.synth : {});
  }

  // ---------------------------------------------------------------------------
  // FM voices: epiano, bell, marimba, kalimba
  // ---------------------------------------------------------------------------

  function playFM(graph, track, ev, when, durSec) {
    const ctx = graph.ctx;
    const p = makeSynthPlugin(track);
    const f0 = Core.midiToFreq(ev.midi);
    const vel = clamp(Number(ev.vel) || 0, 0, 1);
    const vGain = velocityGain(vel);
    const layers = Math.max(1, Math.floor(num(p.layers, 1)));
    const spread = clamp(num(p.spread, 0), 0, 1);
    const detuneCents = num(p.detune, 0);
    const amp = ctx.createGain();
    const ampEnv = applyAdsr(amp.gain, when, Math.max(0.0002, p.level * vGain), p.attack, p.decay, p.sustain, p.release, durSec);
    amp.connect(destinationFor(graph, track));
    const stopAt = ampEnv.stopAt;

    for (let i = 0; i < layers; i++) {
      const norm = layers > 1 ? (i / (layers - 1)) * 2 - 1 : 0;
      const detune = norm * detuneCents;
      const ratio = Math.pow(2, detune / 1200);
      const fCar = f0 * ratio;
      const fMod = fCar * num(p.fmRatio, 1);

      const carrier = ctx.createOscillator();
      carrier.type = 'sine';
      carrier.frequency.setValueAtTime(fCar, when);

      const modulator = ctx.createOscillator();
      modulator.type = 'sine';
      modulator.frequency.setValueAtTime(fMod, when);

      const modGain = ctx.createGain();
      const indexScale = 0.35 + 0.65 * Math.pow(vel, 0.65);
      const indexHz = fMod * Math.max(0, num(p.fmIndex, 1)) * indexScale;
      const sustainIndex = Math.max(0.0001, indexHz * clamp(num(p.fmSustain, 0.1), 0.001, 1));
      modGain.gain.setValueAtTime(Math.max(0.0001, indexHz), when);
      const fmTau = Math.max(0.01, num(p.fmDecay, 0.6)) / 3;
      modGain.gain.setTargetAtTime(sustainIndex, when, fmTau);
      modulator.connect(modGain).connect(carrier.frequency);

      let tailNode = carrier;
      if (layers > 1 && spread > 0) {
        const pan = ctx.createStereoPanner();
        pan.pan.setValueAtTime(clamp(norm * spread, -1, 1), when);
        carrier.connect(pan);
        tailNode = pan;
      }
      const layerGain = ctx.createGain();
      layerGain.gain.setValueAtTime(1 / Math.sqrt(layers), when);
      tailNode.connect(layerGain).connect(amp);

      addSource(graph, carrier, when, stopAt);
      addSource(graph, modulator, when, stopAt);
    }
  }

  // ---------------------------------------------------------------------------
  // Additive felt-piano voice
  // ---------------------------------------------------------------------------

  function playPiano(graph, track, ev, when, durSec) {
    const ctx = graph.ctx;
    const res = getResources(ctx);
    const p = makeSynthPlugin(track);
    const f0 = Core.midiToFreq(ev.midi);
    const vel = clamp(Number(ev.vel) || 0, 0, 1);
    const vGain = velocityGain(vel);
    const nyquist = res.sampleRate * 0.46;
    const maxPartials = clamp(Math.floor(num(p.partials, 6)), 1, 16);
    const inharmonicity = clamp(num(p.inharmonicity, 0.00045), 0, 0.005);
    const brightness = clamp(num(p.brightness, 0.6), 0.05, 1);

    const voiceGate = ctx.createGain();
    voiceGate.connect(destinationFor(graph, track));
    const release = Math.max(0.03, num(p.release, 0.36));
    const gateTime = when + Math.max(0.01, durSec);
    voiceGate.gain.setValueAtTime(1, when);
    voiceGate.gain.setTargetAtTime(0.0001, gateTime, release / 4);
    const stopAt = gateTime + release * 1.25 + 0.08;

    const partials = [];
    let weightSum = 0;
    const baseTau = Math.max(0.25, num(p.decay, 2.2)) * Math.pow(110 / Math.max(f0, 27.5), 0.24);
    for (let n = 1; n <= maxPartials; n++) {
      const freq = n * f0 * Math.sqrt(1 + inharmonicity * n * n);
      if (freq >= nyquist) break;
      const weight = Math.pow(1 / n, 1.15 + (1 - brightness) * 0.9) * Math.pow(1 - 0.25 * (1 - vel), n - 1);
      if (weight < 0.0008) continue;
      partials.push({ n: n, freq: freq, weight: weight });
      weightSum += weight;
    }
    if (!partials.length) {
      partials.push({ n: 1, freq: f0, weight: 1 });
      weightSum = 1;
    }

    const attack = 0.0025 + (1 - brightness) * 0.002;
    partials.forEach(function (partial) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(partial.freq, when);
      const pg = ctx.createGain();
      const amp = (p.level * vGain * partial.weight) / weightSum;
      const tau = baseTau / (1 + 0.2 * (partial.n - 1));
      pg.gain.setValueAtTime(0.00001, when);
      pg.gain.linearRampToValueAtTime(Math.max(0.00002, amp), when + attack);
      pg.gain.setTargetAtTime(0.00001, when + attack, tau);
      osc.connect(pg).connect(voiceGate);
      addSource(graph, osc, when, stopAt);
    });

    // A short filtered noise burst is the hammer.
    if (num(p.hammer, 0) > 0) {
      const noise = makeNoiseSource(res, 'white', when, false);
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(clamp(1500 + 2200 * brightness + (ev.midi - 48) * 18, 500, 7000), when);
      filter.Q.setValueAtTime(0.8, when);
      const ng = ctx.createGain();
      const nAmp = num(p.hammer, 0.28) * p.level * vGain * 0.16;
      ng.gain.setValueAtTime(0.00001, when);
      ng.gain.linearRampToValueAtTime(Math.max(0.00002, nAmp), when + 0.002);
      ng.gain.exponentialRampToValueAtTime(0.00001, when + 0.045);
      noise.source.connect(filter).connect(ng).connect(destinationFor(graph, track));
      addSource(graph, noise.source, when, when + 0.08);
    }
  }

  // ---------------------------------------------------------------------------
  // Pluck: a clean modal string (decaying sine partials + a short pick noise)
  //
  // The previous version put white noise into a Web Audio feedback-delay cycle.
  // That was unstable/piercing on a number of devices: browser feedback cycles
  // have implementation-specific latency and the noise excitation could excite
  // a dense set of high modes. A modal pluck is deterministic, pitched and has
  // no feedback path at all; the pick remains as a short filtered noise burst.
  // ---------------------------------------------------------------------------

  function playPluck(graph, track, ev, when, durSec) {
    const ctx = graph.ctx;
    const res = getResources(ctx);
    const p = makeSynthPlugin(track);
    const f0 = Math.max(25, Core.midiToFreq(ev.midi));
    const vel = clamp(Number(ev.vel) || 0, 0, 1);
    const vGain = velocityGain(vel);
    const level = Math.max(0.00001, num(p.level, 0.45) * vGain);
    const brightness = clamp(num(p.brightness, 0.65), 0.05, 1);
    const decaySeconds = Math.max(0.2, num(p.decay, 1.6));
    const release = Math.max(0.03, num(p.release, 0.35));
    const inharmonicity = clamp(num(p.inharmonicity, 0.00018), 0, 0.005);
    const maxPartials = clamp(Math.floor(num(p.partials, 8)), 1, 16);
    const damp = clamp(num(p.damp, 0.35), 0, 2);
    const attack = Math.max(0.001, num(p.attack, 0.003));
    const gateTime = when + Math.max(0.01, durSec);
    const stopAt = gateTime + release * 1.25 + 0.1;
    const nyquist = res.sampleRate * 0.45;
    const bright = clamp(brightness * (0.82 + 0.28 * vel), 0.05, 1);

    const partials = [];
    let weightSum = 0;
    for (let n = 1; n <= maxPartials; n++) {
      const freq = f0 * n * Math.sqrt(1 + inharmonicity * n * n);
      if (freq >= nyquist) break;
      const weight = Math.pow(1 / n, 1.0 + (1 - bright) * 0.6) * Math.pow(bright, (n - 1) * 0.65);
      if (weight < 0.0008) continue;
      partials.push({ freq: freq, weight: weight, n: n });
      weightSum += weight;
    }
    if (!partials.length) {
      partials.push({ freq: Math.min(f0, nyquist), weight: 1, n: 1 });
      weightSum = 1;
    }

    const out = ctx.createGain();
    out.gain.setValueAtTime(1, when);
    out.gain.setTargetAtTime(0.0001, gateTime, release / 4);
    out.connect(destinationFor(graph, track));

    partials.forEach(function (part) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(part.freq, when);
      const g = ctx.createGain();
      const amp = level * (part.weight / weightSum);
      const tau = Math.max(0.01, decaySeconds / 6.9 / (1 + damp * (part.n - 1)));
      g.gain.setValueAtTime(0, when);
      g.gain.linearRampToValueAtTime(Math.max(0.00001, amp), when + attack);
      g.gain.setTargetAtTime(0.00001, when + attack, tau);
      osc.connect(g).connect(out);
      addSource(graph, osc, when, stopAt);
    });

    // Pick/plectrum transient, kept deliberately short and low in level.
    const pickAmount = clamp(num(p.excitation, 0.22), 0, 1);
    if (pickAmount > 0.001) {
      const noise = makeNoiseSource(res, 'white', when, false);
      const pickFilter = ctx.createBiquadFilter();
      pickFilter.type = 'highpass';
      pickFilter.frequency.setValueAtTime(clamp(700 + bright * 2400 + (ev.midi - 48) * 18, 400, 7000), when);
      pickFilter.Q.setValueAtTime(0.7, when);
      const pickGain = ctx.createGain();
      const pickAmp = Math.max(0.00001, level * pickAmount * 0.28);
      pickGain.gain.setValueAtTime(0.00001, when);
      pickGain.gain.linearRampToValueAtTime(pickAmp, when + 0.0015);
      pickGain.gain.exponentialRampToValueAtTime(0.00001, when + 0.035);
      noise.source.connect(pickFilter).connect(pickGain).connect(destinationFor(graph, track));
      addSource(graph, noise.source, when, when + 0.06);
    }
  }

  // ---------------------------------------------------------------------------
  // Subtractive voices: pad, strings, choir, brass, bass, lead
  // ---------------------------------------------------------------------------

  function playSubtractive(graph, track, ev, when, durSec) {
    const ctx = graph.ctx;
    const res = getResources(ctx);
    const p = makeSynthPlugin(track);
    const f0 = Core.midiToFreq(ev.midi);
    const vel = clamp(Number(ev.vel) || 0, 0, 1);
    const vGain = velocityGain(vel);
    const unison = clamp(Math.floor(num(p.unison, 1)), 1, 8);
    const detune = Math.max(0, num(p.detune, 0));
    const spread = clamp(num(p.spread, 0), 0, 1);
    const wave = p.wave || 'sawtooth';
    const level = num(p.level, 0.25) * vGain;

    const filter = ctx.createBiquadFilter();
    filter.type = p.filterType || 'lowpass';
    filter.Q.setValueAtTime(clamp(num(p.q, 0.8), 0.0001, 24), when);
    const baseCutoff = cutoffClamp(num(p.cutoff, 1000) * (0.65 + 0.5 * vel), res.sampleRate);
    const envAmount = num(p.envAmount, 500) * (0.35 + 0.65 * vel);
    const filterAttack = clamp(num(p.filterAttack, 0.02), 0.0005, 10);
    const filterDecay = Math.max(0.001, num(p.filterDecay, 0.3));
    const peakCutoff = cutoffClamp(baseCutoff + envAmount, res.sampleRate);
    filter.frequency.setValueAtTime(baseCutoff, when);
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, peakCutoff), when + filterAttack);
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, baseCutoff), when + filterAttack + filterDecay);

    const amp = ctx.createGain();
    const ampEnv = applyAdsr(amp.gain, when, Math.max(0.0002, level), p.attack, p.decay, p.sustain, p.release, durSec);
    const stopAt = ampEnv.stopAt;

    // Vibrato LFO (shared by the stack).
    let lfoGain = null;
    if (num(p.vibratoDepth, 0) > 0) {
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(num(p.vibratoRate, 5), when);
      lfoGain = ctx.createGain();
      lfoGain.gain.setValueAtTime(num(p.vibratoDepth, 0), when);
      lfo.connect(lfoGain);
      addSource(graph, lfo, when, stopAt);
    }

    for (let i = 0; i < unison; i++) {
      const norm = unison > 1 ? (i / (unison - 1)) * 2 - 1 : 0;
      const osc = ctx.createOscillator();
      osc.type = wave;
      osc.frequency.setValueAtTime(f0, when);
      osc.detune.setValueAtTime(norm * detune, when);
      if (lfoGain) {
        try { lfoGain.connect(osc.detune); } catch (e) { /* ignore */ }
      }
      const g = ctx.createGain();
      g.gain.setValueAtTime(1 / Math.sqrt(unison), when);
      let outNode = osc;
      if (unison > 1 && spread > 0) {
        const pan = ctx.createStereoPanner();
        pan.pan.setValueAtTime(norm * spread, when);
        osc.connect(pan);
        outNode = pan;
      }
      outNode.connect(g).connect(filter);
      addSource(graph, osc, when, stopAt);
    }

    if (num(p.sub, 0) > 0) {
      const subFreq = f0 * Math.pow(2, num(p.subOctave, 0));
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(Math.max(10, subFreq), when);
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(num(p.sub, 0) * 0.5, when);
      sub.connect(sg).connect(filter);
      addSource(graph, sub, when, stopAt);
    }

    if (num(p.noise, 0) > 0) {
      const noise = makeNoiseSource(res, 'pink', when, true);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(num(p.noise, 0.02) * 0.55, when);
      noise.source.connect(ng).connect(filter);
      addSource(graph, noise.source, when, stopAt);
    }

    let preAmp = filter;
    if (Array.isArray(p.formants) && p.formants.length) {
      const formantMix = ctx.createGain();
      const dry = ctx.createGain();
      dry.gain.setValueAtTime(clamp(num(p.formantDry, 0.35), 0, 1), when);
      filter.connect(dry).connect(formantMix);
      p.formants.forEach(function (f) {
        const freq = typeof f === 'number' ? f : num(f.freq, 800);
        const q = typeof f === 'number' ? 7 : num(f.q, 7);
        const fg = typeof f === 'number' ? 1 : num(f.gain, 1);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(clamp(freq, 80, 8000), when);
        bp.Q.setValueAtTime(clamp(q, 0.5, 24), when);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(fg, when);
        filter.connect(bp).connect(gain).connect(formantMix);
      });
      preAmp = formantMix;
    }
    preAmp.connect(amp).connect(destinationFor(graph, track));
  }

  // ---------------------------------------------------------------------------
  // Organ (periodic wave / additive drawbars)
  // ---------------------------------------------------------------------------

  function getOrganWave(res, drawbars) {
    const key = JSON.stringify(drawbars);
    if (res.periodicWaves[key]) return res.periodicWaves[key];
    const ctx = res.ctx;
    const n = Math.max(2, drawbars.length + 1);
    const real = new Float32Array(n);
    const imag = new Float32Array(n);
    for (let i = 1; i < n; i++) imag[i] = Math.abs(Number(drawbars[i - 1]) || 0);
    const wave = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
    res.periodicWaves[key] = wave;
    return wave;
  }

  function playOrgan(graph, track, ev, when, durSec) {
    const ctx = graph.ctx;
    const res = getResources(ctx);
    const p = makeSynthPlugin(track);
    const f0 = Core.midiToFreq(ev.midi);
    const vel = clamp(Number(ev.vel) || 0, 0, 1);
    const vGain = velocityGain(vel);
    const drawbars = Array.isArray(p.drawbars) && p.drawbars.length ? p.drawbars : ENGINE_DEFAULTS.organ.drawbars;
    const wave = getOrganWave(res, drawbars);
    const amp = ctx.createGain();
    const ampEnv = applyAdsr(amp.gain, when, Math.max(0.0002, num(p.level, 0.3) * vGain), p.attack, p.decay, p.sustain, p.release, durSec);
    const stopAt = ampEnv.stopAt;
    amp.connect(destinationFor(graph, track));
    const chorus = Math.max(0, num(p.chorus, 0));
    const voices = chorus > 0 ? 2 : 1;
    for (let i = 0; i < voices; i++) {
      const osc = ctx.createOscillator();
      osc.setPeriodicWave(wave);
      osc.frequency.setValueAtTime(f0, when);
      osc.detune.setValueAtTime(voices > 1 ? (i === 0 ? -chorus : chorus) : 0, when);
      const g = ctx.createGain();
      g.gain.setValueAtTime(1 / Math.sqrt(voices), when);
      let outNode = osc;
      if (voices > 1) {
        const pan = ctx.createStereoPanner();
        pan.pan.setValueAtTime(i === 0 ? -0.28 : 0.28, when);
        osc.connect(pan);
        outNode = pan;
      }
      outNode.connect(g).connect(amp);
      addSource(graph, osc, when, stopAt);
    }
    if (num(p.click, 0) > 0) {
      const noise = makeNoiseSource(res, 'white', when, false);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(1800, when);
      hp.Q.setValueAtTime(0.6, when);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(num(p.click, 0.1) * vGain * 0.2, when);
      ng.gain.exponentialRampToValueAtTime(0.0001, when + 0.012);
      noise.source.connect(hp).connect(ng).connect(destinationFor(graph, track));
      addSource(graph, noise.source, when, when + 0.03);
    }
  }

  // ---------------------------------------------------------------------------
  // Drums
  // ---------------------------------------------------------------------------

  function drumPlugin(track) {
    return Object.assign({}, track.opts && track.opts.synth ? track.opts.synth : {});
  }

  function playKick(graph, track, when, vel) {
    const ctx = graph.ctx;
    const p = drumPlugin(track);
    const vGain = Math.pow(clamp(vel || 0, 0, 1), 1.1);
    const tune = clamp(num(p.kickTune, 48), 30, 120);
    const decay = clamp(num(p.kickDecay, 0.4), 0.08, 2.5);
    const punch = clamp(num(p.kickPunch, 0.65), 0, 1.5);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(tune * 3.5, when);
    osc.frequency.exponentialRampToValueAtTime(tune, when + 0.055);
    osc.frequency.exponentialRampToValueAtTime(tune * 0.86, when + decay * 0.9);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, when);
    amp.gain.linearRampToValueAtTime(0.95 * vGain, when + 0.002);
    amp.gain.exponentialRampToValueAtTime(0.0001, when + decay * 1.25);
    osc.connect(amp).connect(destinationFor(graph, track));
    addSource(graph, osc, when, when + decay * 1.35);
    if (punch > 0) {
      const click = makeNoiseSource(getResources(ctx), 'white', when, false);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(1600, when);
      hp.Q.setValueAtTime(0.7, when);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.2 * punch * vGain, when);
      cg.gain.exponentialRampToValueAtTime(0.0001, when + 0.014);
      click.source.connect(hp).connect(cg).connect(destinationFor(graph, track));
      addSource(graph, click.source, when, when + 0.04);
    }
  }

  function playSnare(graph, track, when, vel) {
    const ctx = graph.ctx;
    const res = getResources(ctx);
    const p = drumPlugin(track);
    const vGain = Math.pow(clamp(vel || 0, 0, 1), 1.1);
    const decay = clamp(num(p.snareDecay, 0.17), 0.05, 1.2);
    const noise = makeNoiseSource(res, 'white', when, false);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(1400, when);
    hp.Q.setValueAtTime(0.55, when);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, when);
    ng.gain.linearRampToValueAtTime(0.52 * vGain, when + 0.0015);
    ng.gain.exponentialRampToValueAtTime(0.0001, when + decay);
    noise.source.connect(hp).connect(ng).connect(destinationFor(graph, track));
    addSource(graph, noise.source, when, when + decay + 0.05);

    [185, 330].forEach(function (freq, i) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq * 1.08, when);
      osc.frequency.exponentialRampToValueAtTime(freq, when + 0.04);
      const g = ctx.createGain();
      const bodyDecay = decay * (i === 0 ? 0.62 : 0.4);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime((i === 0 ? 0.26 : 0.14) * vGain, when + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, when + bodyDecay);
      osc.connect(g).connect(destinationFor(graph, track));
      addSource(graph, osc, when, when + bodyDecay + 0.05);
    });
  }

  function playHat(graph, track, when, vel, open) {
    const ctx = graph.ctx;
    const res = getResources(ctx);
    const p = drumPlugin(track);
    const vGain = Math.pow(clamp(vel || 0, 0, 1), 1.1);
    const decay = open
      ? clamp(num(p.openHatDecay, 0.3), 0.08, 2.5)
      : clamp(num(p.hatDecay, 0.045), 0.012, 0.6);
    const noise = makeNoiseSource(res, 'white', when, false);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(6800, when);
    hp.Q.setValueAtTime(0.7, when);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(breakHatFrequency(open, p), when);
    bp.Q.setValueAtTime(1.1, when);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime((open ? 0.26 : 0.24) * vGain, when + 0.0012);
    g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
    noise.source.connect(hp).connect(bp).connect(g).connect(destinationFor(graph, track));
    addSource(graph, noise.source, when, when + decay + 0.04);
    // A high inharmonic tone gives the hat a little metallic edge.
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(open ? 7050 : 7600, when);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, when);
    og.gain.linearRampToValueAtTime(0.014 * vGain, when + 0.001);
    og.gain.exponentialRampToValueAtTime(0.0001, when + decay * 0.7);
    const hp2 = ctx.createBiquadFilter();
    hp2.type = 'highpass';
    hp2.frequency.setValueAtTime(4500, when);
    osc.connect(hp2).connect(og).connect(destinationFor(graph, track));
    addSource(graph, osc, when, when + decay + 0.02);
  }

  function breakHatFrequency(open, p) {
    return clamp(num(open ? p.openHatTone : p.hatTone, open ? 7600 : 8200), 1500, 14000);
  }

  function playClap(graph, track, when, vel) {
    const ctx = graph.ctx;
    const res = getResources(ctx);
    const p = drumPlugin(track);
    const vGain = Math.pow(clamp(vel || 0, 0, 1), 1.1);
    const decay = clamp(num(p.clapDecay, 0.2), 0.06, 1.2);
    const noise = makeNoiseSource(res, 'white', when, false);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1350, when);
    bp.Q.setValueAtTime(0.85, when);
    const g = ctx.createGain();
    const peak = 0.46 * vGain;
    g.gain.setValueAtTime(0.0001, when);
    [0, 0.011, 0.022, 0.036].forEach(function (offset, i) {
      const t = when + offset;
      g.gain.setValueAtTime(peak * (i === 0 ? 0.85 : 1), t);
      g.gain.exponentialRampToValueAtTime(peak * 0.23, t + 0.0085);
    });
    g.gain.setValueAtTime(peak * 0.62, when + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05 + decay);
    noise.source.connect(bp).connect(g).connect(destinationFor(graph, track));
    addSource(graph, noise.source, when, when + decay + 0.12);
  }

  function playTom(graph, track, when, vel) {
    const ctx = graph.ctx;
    const p = drumPlugin(track);
    const vGain = Math.pow(clamp(vel || 0, 0, 1), 1.1);
    const tune = clamp(num(p.tomTune, 85), 40, 220);
    const decay = clamp(num(p.tomDecay, 0.33), 0.08, 2);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(tune * 1.9, when);
    osc.frequency.exponentialRampToValueAtTime(tune, when + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(0.62 * vGain, when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
    osc.connect(g).connect(destinationFor(graph, track));
    addSource(graph, osc, when, when + decay + 0.05);
  }

  function playRim(graph, track, when, vel) {
    const ctx = graph.ctx;
    const vGain = Math.pow(clamp(vel || 0, 0, 1), 1.1);
    [480, 830].forEach(function (freq, i) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'square';
      osc.frequency.setValueAtTime(freq, when);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(freq * 1.15, when);
      bp.Q.setValueAtTime(4, when);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime((i === 0 ? 0.36 : 0.16) * vGain, when + 0.001);
      g.gain.exponentialRampToValueAtTime(0.0001, when + (i === 0 ? 0.06 : 0.035));
      osc.connect(bp).connect(g).connect(destinationFor(graph, track));
      addSource(graph, osc, when, when + 0.1);
    });
  }

  function playShaker(graph, track, when, vel) {
    const ctx = graph.ctx;
    const res = getResources(ctx);
    const p = drumPlugin(track);
    const vGain = Math.pow(clamp(vel || 0, 0, 1), 1.1);
    const decay = clamp(num(p.shakerDecay, 0.075), 0.02, 0.6);
    const noise = makeNoiseSource(res, 'white', when, false);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(6200, when);
    bp.Q.setValueAtTime(1.2, when);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(0.16 * vGain, when + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
    noise.source.connect(bp).connect(g).connect(destinationFor(graph, track));
    addSource(graph, noise.source, when, when + decay + 0.05);
  }

  function playCowbell(graph, track, when, vel) {
    const ctx = graph.ctx;
    const p = drumPlugin(track);
    const vGain = Math.pow(clamp(vel || 0, 0, 1), 1.1);
    const decay = clamp(num(p.cowbellDecay, 0.26), 0.05, 1.5);
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(900, when);
    hp.Q.setValueAtTime(1.4, when);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(0.2 * vGain, when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
    hp.connect(g).connect(destinationFor(graph, track));
    [540, 800].forEach(function (freq) {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, when);
      osc.connect(hp);
      addSource(graph, osc, when, when + decay + 0.05);
    });
  }

  function playCrash(graph, track, when, vel) {
    const ctx = graph.ctx;
    const res = getResources(ctx);
    const p = drumPlugin(track);
    const vGain = Math.pow(clamp(vel || 0, 0, 1), 1.1);
    const decay = clamp(num(p.crashDecay, 1.25), 0.2, 4);
    const noise = makeNoiseSource(res, 'white', when, false);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(3600, when);
    hp.Q.setValueAtTime(0.5, when);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(0.22 * vGain, when + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
    noise.source.connect(hp).connect(g).connect(destinationFor(graph, track));
    addSource(graph, noise.source, when, when + decay + 0.1);
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(6800, when);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, when);
    og.gain.linearRampToValueAtTime(0.018 * vGain, when + 0.004);
    og.gain.exponentialRampToValueAtTime(0.0001, when + decay * 0.8);
    osc.connect(og).connect(destinationFor(graph, track));
    addSource(graph, osc, when, when + decay + 0.05);
  }

  function playDrum(graph, track, sound, when, vel) {
    switch (sound) {
      case 'kick': return playKick(graph, track, when, vel);
      case 'snare': return playSnare(graph, track, when, vel);
      case 'hat': return playHat(graph, track, when, vel, false);
      case 'openhat': return playHat(graph, track, when, vel, true);
      case 'clap': return playClap(graph, track, when, vel);
      case 'tom': return playTom(graph, track, when, vel);
      case 'rim': return playRim(graph, track, when, vel);
      case 'shaker': return playShaker(graph, track, when, vel);
      case 'cowbell': return playCowbell(graph, track, when, vel);
      case 'crash': return playCrash(graph, track, when, vel);
      default: return undefined;
    }
  }

  // ---------------------------------------------------------------------------
  // Ambient / field layers
  // ---------------------------------------------------------------------------

  function destinationFor(graph, track) {
    if (graph && typeof graph.getTrackInput === 'function') return graph.getTrackInput(track.id);
    return graph && graph.destination ? graph.destination : null;
  }

  function addLfoToParam(graph, ctx, target, base, rate, depth, when, stopAt) {
    try {
      target.value = base;
    } catch (e) { /* some params may be read-only in mocks */ }
    if (!(depth > 0)) return null;
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(clamp(rate, 0.005, 30), when);
    const depthGain = ctx.createGain();
    depthGain.gain.setValueAtTime(depth, when);
    lfo.connect(depthGain).connect(target);
    addSource(graph, lfo, when, stopAt);
    return lfo;
  }

  function parseFade(fade, durSec) {
    let inSec, outSec;
    if (Array.isArray(fade)) {
      inSec = num(fade[0], 0.5);
      outSec = num(fade[1], num(fade[0], 0.5));
    } else if (fade && typeof fade === 'object') {
      inSec = num(fade.in, 0.5);
      outSec = num(fade.out, inSec);
    } else {
      inSec = num(fade, 0.9);
      outSec = inSec;
    }
    inSec = clamp(inSec, 0, durSec);
    outSec = clamp(outSec, 0, durSec);
    if (inSec + outSec > durSec) {
      const ratio = durSec / (inSec + outSec);
      inSec *= ratio;
      outSec *= ratio;
    }
    return { inSec: Math.max(0.008, inSec), outSec: Math.max(0.008, outSec) };
  }

  function scheduleAmbient(graph, track, ev, when, durSec) {
    const ctx = graph.ctx;
    const res = getResources(ctx);
    const dur = Math.max(0.08, durSec);
    const end = when + dur;
    const stopAt = end + 0.08;
    const conf = ev.conf || {};
    const evGain = clamp(num(ev.gain, 0.72), 0, 1);
    const destination = destinationFor(graph, track);
    const out = ctx.createGain();
    out.connect(destination);
    const fade = parseFade(ev.fade, end - when);
    out.gain.setValueAtTime(0.0001, when);
    out.gain.linearRampToValueAtTime(evGain, when + fade.inSec);
    out.gain.setValueAtTime(evGain, end - fade.outSec);
    out.gain.linearRampToValueAtTime(0.0001, end);

    function layer(kind, filters, gain, lfoOpts) {
      const made = makeNoiseSource(res, kind, when, true);
      let node = made.source;
      let lastFilter = null;
      filters.forEach(function (f) {
        const filter = ctx.createBiquadFilter();
        filter.type = f.type;
        filter.frequency.setValueAtTime(clamp(f.freq, 20, 20000), when);
        if (f.q !== undefined) filter.Q.setValueAtTime(clamp(f.q, 0.0001, 24), when);
        node.connect(filter);
        node = filter;
        lastFilter = filter;
      });
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, when);
      node.connect(g).connect(out);
      if (lfoOpts && lfoOpts.ampLfo) {
        const amp = lfoOpts.ampLfo;
        addLfoToParam(graph, ctx, g.gain, gain, amp.rate, gain * amp.depth, when, stopAt);
      }
      if (lfoOpts && lfoOpts.freqLfo && lastFilter) {
        const fl = lfoOpts.freqLfo;
        addLfoToParam(graph, ctx, lastFilter.frequency, lastFilter.frequency.value, fl.rate, fl.depth, when, stopAt);
      }
      addSource(graph, made.source, when, stopAt);
      return { source: made.source, gain: g, filter: lastFilter };
    }

    const type = ev.type;
    if (type === 'rain') {
      layer('white', [{ type: 'highpass', freq: 950, q: 0.4 }, { type: 'lowpass', freq: 7200, q: 0.5 }], 0.17, { ampLfo: { rate: 0.21, depth: 0.12 } });
      layer('white', [{ type: 'bandpass', freq: 3600, q: 0.8 }], 0.055, { ampLfo: { rate: 0.37, depth: 0.35 } });
      layer('pink', [{ type: 'highpass', freq: 500, q: 0.4 }, { type: 'lowpass', freq: 2800, q: 0.6 }], 0.06, { ampLfo: { rate: 0.13, depth: 0.18 } });
    } else if (type === 'wind') {
      const l1 = layer('pink', [{ type: 'bandpass', freq: 480, q: 0.9 }], 0.3, { ampLfo: { rate: 0.09, depth: 0.3 } });
      layer('pink', [{ type: 'bandpass', freq: 1100, q: 1.2 }], 0.1, { ampLfo: { rate: 0.17, depth: 0.35 } });
      if (l1.filter) addLfoToParam(graph, ctx, l1.filter.frequency, 480, 0.065, 280, when, stopAt);
      layer('white', [{ type: 'bandpass', freq: 2800, q: 2.2 }], 0.025, { ampLfo: { rate: 0.23, depth: 0.5 } });
    } else if (type === 'ocean') {
      const l1 = layer('pink', [{ type: 'lowpass', freq: 720, q: 0.6 }, { type: 'highpass', freq: 70, q: 0.4 }], 0.34, { ampLfo: { rate: 0.085, depth: 0.46 } });
      layer('white', [{ type: 'highpass', freq: 2500, q: 0.4 }, { type: 'lowpass', freq: 6500, q: 0.5 }], 0.07, { ampLfo: { rate: 0.085, depth: 0.6 } });
      if (l1.filter) addLfoToParam(graph, ctx, l1.filter.frequency, 720, 0.07, 250, when, stopAt);
      layer('brown', [{ type: 'lowpass', freq: 220, q: 0.5 }], 0.18, { ampLfo: { rate: 0.06, depth: 0.35 } });
    } else if (type === 'stream') {
      layer('white', [{ type: 'bandpass', freq: 950, q: 0.7 }], 0.17, { ampLfo: { rate: 0.9, depth: 0.1 } });
      layer('white', [{ type: 'bandpass', freq: 2600, q: 0.9 }], 0.085, { ampLfo: { rate: 1.3, depth: 0.15 } });
      layer('pink', [{ type: 'bandpass', freq: 430, q: 0.7 }], 0.08, { ampLfo: { rate: 0.6, depth: 0.12 } });
    } else if (type === 'vinyl') {
      layer('white', [{ type: 'highpass', freq: 2600, q: 0.4 }, { type: 'lowpass', freq: 9000, q: 0.4 }], 0.018, null);
      layer('crackle', [{ type: 'highpass', freq: 900, q: 0.4 }], 0.11, null);
      layer('pink', [{ type: 'lowpass', freq: 1200, q: 0.5 }], 0.015, null);
    } else if (type === 'fire') {
      layer('brown', [{ type: 'lowpass', freq: 1000, q: 0.5 }], 0.38, { ampLfo: { rate: 0.18, depth: 0.2 } });
      layer('crackle', [{ type: 'bandpass', freq: 1900, q: 0.6 }], 0.2, null);
      layer('pink', [{ type: 'bandpass', freq: 2600, q: 0.8 }], 0.028, { ampLfo: { rate: 0.4, depth: 0.5 } });
    } else if (type === 'room') {
      layer('brown', [{ type: 'lowpass', freq: 260, q: 0.5 }], 0.28, null);
      layer('pink', [{ type: 'lowpass', freq: 900, q: 0.5 }], 0.035, null);
    } else if (type === 'riser') {
      const startFreq = clamp(num(conf.startFreq, 260), 50, 6000);
      const endFreq = clamp(num(conf.endFreq, 7200), 100, 16000);
      const layerObj = layer('white', [{ type: 'bandpass', freq: startFreq, q: 1.25 }], 0.34, null);
      if (layerObj.filter) {
        layerObj.filter.frequency.setValueAtTime(startFreq, when);
        layerObj.filter.frequency.exponentialRampToValueAtTime(endFreq, end);
      }
      layerObj.gain.gain.setValueAtTime(0.04, when);
      layerObj.gain.gain.linearRampToValueAtTime(0.38, end);
      layer('white', [{ type: 'highpass', freq: 5200, q: 0.5 }], 0.09, { ampLfo: { rate: 0.9, depth: 0.3 } });
    } else {
      layer('pink', [{ type: 'bandpass', freq: 500, q: 0.7 }], 0.24, null);
    }

    // Make sure the output envelope stays adjacent to the end.
    try {
      out.gain.setValueAtTime(0.0001, end + 0.001);
    } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------------------
  // Public scheduling entry points
  // ---------------------------------------------------------------------------

  function scheduleVoice(graph, track, ev, when, durSec) {
    const dur = Math.max(0.005, durSec);
    switch (track.engine) {
      case 'epiano':
      case 'bell':
      case 'marimba':
      case 'kalimba':
        playFM(graph, track, ev, when, dur);
        break;
      case 'piano':
        playPiano(graph, track, ev, when, dur);
        break;
      case 'pluck':
        playPluck(graph, track, ev, when, dur);
        break;
      case 'organ':
        playOrgan(graph, track, ev, when, dur);
        break;
      case 'pad':
      case 'strings':
      case 'choir':
      case 'brass':
      case 'bass':
      case 'lead':
        playSubtractive(graph, track, ev, when, dur);
        break;
      case 'drumkit':
        playDrum(graph, track, ev.sound, when, ev.vel);
        break;
      default:
        break;
    }
  }

  function auditionDuration(track) {
    switch (track.engine) {
      case 'piano': return 1.1;
      case 'epiano': return 1.25;
      case 'bell': return 1.6;
      case 'marimba': return 0.55;
      case 'kalimba': return 0.9;
      case 'pluck': return 1.0;
      case 'organ': return 0.8;
      case 'pad': return 1.4;
      case 'strings': return 1.2;
      case 'choir': return 1.3;
      case 'brass': return 0.85;
      case 'bass': return 0.6;
      case 'lead': return 0.55;
      case 'drumkit': return 0.3;
      case 'ambient': return 2.0;
      default: return 0.8;
    }
  }

  return {
    VERSION: '1.0.0',
    ENGINE_DEFAULTS: ENGINE_DEFAULTS,
    getResources: getResources,
    ensureNoise: ensureNoise,
    ensureCrackle: ensureCrackle,
    ensureImpulse: ensureImpulse,
    createDriveCurve: createDriveCurve,
    scheduleVoice: scheduleVoice,
    scheduleAmbient: scheduleAmbient,
    playDrum: playDrum,
    auditionDuration: auditionDuration,
    // Exposed for tests / future extension.
    _internal: {
      applyAdsr: applyAdsr,
      makeSynthPlugin: makeSynthPlugin,
      playFM: playFM,
      playPiano: playPiano,
      playPluck: playPluck,
      playSubtractive: playSubtractive,
      playOrgan: playOrgan,
      destinationFor: destinationFor,
      addSource: addSource
    }
  };
});
