/*!
 * Rhylead Headless — a deterministic, dependency-free software DSP renderer.
 *
 * The browser Web Audio engine (rhyl-synth.js + rhyl-engine.js) is still the
 * reference playback engine. This module consumes the same compiled score and
 * the same instrument presets, and synthesises a stereo mix with pure
 * JavaScript for Node (or any UMD environment). It does not use Web Audio,
 * native modules, the network, or the file system at load time.
 *
 * Public API: renderScore, renderSource, renderStems, renderWavBuffer,
 * encodeWav, writeWav (Node only), renderToFile (Node only), describeScore,
 * encodeMidi. See HEADLESS.md for details and limitations.
 */
(function (root, factory) {
  const isNode = typeof module === 'object' && module.exports && typeof require === 'function';
  const Core = root.RhylCore || (isNode ? require('./rhyl-core.js') : null);
  const Synth = root.RhylSynth || (isNode ? require('./rhyl-synth.js') : null);
  const Compiler = root.RhylCompiler || (isNode ? require('./rhyl-compiler.js') : null);
  const Midi = root.RhylMidi || (isNode ? require('./rhyl-midi.js') : null);
  const api = factory(Core, Synth, Compiler, Midi);
  if (isNode) module.exports = api;
  root.RhylHeadless = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Core, Synth, Compiler, Midi) {
  'use strict';

  const VERSION = '1.0.0';

  // ---------------------------------------------------------------------------
  // Constants / small helpers
  // ---------------------------------------------------------------------------

  const DEFAULT_SAMPLE_RATE = 44100;
  const MIN_SAMPLE_RATE = 8000;
  const MAX_SAMPLE_RATE = 192000;
  const DEFAULT_TAIL_SECONDS = 3;
  const DEFAULT_LEAD_SECONDS = 0.05;
  const MAX_TAIL_SECONDS = 60;
  const MAX_LEAD_SECONDS = 10;
  const DEFAULT_MAX_RENDER_SECONDS = 20 * 60;
  const BLOCK_SIZE = 128;
  const DEFAULT_NORMALIZE_PEAK = 0.95;
  const DEFAULT_REVERB_SECONDS = 2.7;
  const DEFAULT_EDGE_FADE_SECONDS = 0.004;
  const REVERB_BUS_GAIN = 0.9;
  const DELAY_BUS_GAIN = 0.85;
  const TWO_PI = Math.PI * 2;
  const INSTRUMENT_ENGINES = [
    'epiano', 'piano', 'organ', 'pad', 'strings', 'choir', 'bass', 'lead', 'brass',
    'pluck', 'bell', 'marimba', 'kalimba', 'drumkit', 'ambient'
  ];
  const AMBIENT_TYPES = ['rain', 'wind', 'ocean', 'vinyl', 'stream', 'fire', 'room', 'riser'];
  const SUBTRACTIVE_ENGINES = { pad: true, strings: true, choir: true, brass: true, bass: true, lead: true };
  const FM_ENGINES = { epiano: true, bell: true, marimba: true, kalimba: true };

  const DEFAULTS = {
    sampleRate: DEFAULT_SAMPLE_RATE,
    tailSeconds: DEFAULT_TAIL_SECONDS,
    leadSeconds: DEFAULT_LEAD_SECONDS,
    normalize: false,
    bits: 16,
    reverbSeconds: DEFAULT_REVERB_SECONDS,
    edgeFadeSeconds: DEFAULT_EDGE_FADE_SECONDS,
    maxSeconds: DEFAULT_MAX_RENDER_SECONDS
  };

  function clamp(value, min, max) {
    return value < min ? min : (value > max ? max : value);
  }

  function finiteOr(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  function numOr(value, fallback) {
    return finiteOr(value, fallback);
  }

  function ensureCore() {
    if (!Core) throw new Error('Rhylead Headless requires rhyl-core.js to be loaded first');
    return Core;
  }

  function ensureSynth() {
    if (!Synth || !Synth.ENGINE_DEFAULTS) throw new Error('Rhylead Headless requires rhyl-synth.js to be loaded first');
    return Synth;
  }

  function ensureCompiler() {
    if (!Compiler) throw new Error('Rhylead Headless requires rhyl-compiler.js to compile score source');
    return Compiler;
  }

  function isRenderResult(value) {
    return !!(value && value.pcm && value.sampleRate && Array.isArray(value.pcm) && value.pcm.length >= 1);
  }

  // ---------------------------------------------------------------------------
  // Deterministic noise tables (mirrors the browser synth's 4 second buffers)
  // ---------------------------------------------------------------------------

  const noiseCache = new Map();

  function normalizePeakData(data, peak) {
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
      normalizePeakData(data, 0.9);
      return;
    }
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = rnd() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.5;
    }
    normalizePeakData(data, 0.9);
  }

  function fillCrackle(data, sampleRate) {
    const rnd = Core.mulberry32(101);
    for (let i = 0; i < data.length; i++) data[i] = (rnd() * 2 - 1) * 0.006;
    const seconds = data.length / sampleRate;
    const clicks = Math.floor(seconds * 11);
    for (let c = 0; c < clicks; c++) {
      const at = Math.floor(rnd() * data.length);
      const length = Math.floor(sampleRate * (0.0008 + rnd() * 0.004));
      const amp = 0.15 + Math.pow(rnd(), 2.2) * 0.85;
      const sign = rnd() < 0.5 ? -1 : 1;
      for (let j = 0; j < length && at + j < data.length; j++) {
        data[at + j] += sign * amp * Math.exp(-j / (length * 0.22)) * (rnd() * 0.7 + 0.3);
      }
    }
    normalizePeakData(data, 0.85);
  }

  function getNoiseTables(sampleRate) {
    ensureCore();
    const key = sampleRate;
    if (noiseCache.has(key)) return noiseCache.get(key);
    const length = Math.floor(sampleRate * 4);
    const tables = { length: length, sampleRate: sampleRate };
    // Noise is generated lazily: a score that only uses FM or organ voices
    // should not pay for pink, brown and crackle buffers it never reads.
    let white = null, pink = null, brown = null, crackle = null;
    Object.defineProperty(tables, 'white', {
      enumerable: true,
      get: function () {
        if (!white) { white = new Float32Array(length); fillNoiseChannel(white, 'white', 11); }
        return white;
      }
    });
    Object.defineProperty(tables, 'pink', {
      enumerable: true,
      get: function () {
        if (!pink) { pink = new Float32Array(length); fillNoiseChannel(pink, 'pink', 29); }
        return pink;
      }
    });
    Object.defineProperty(tables, 'brown', {
      enumerable: true,
      get: function () {
        if (!brown) { brown = new Float32Array(length); fillNoiseChannel(brown, 'brown', 43); }
        return brown;
      }
    });
    Object.defineProperty(tables, 'crackle', {
      enumerable: true,
      get: function () {
        if (!crackle) { crackle = new Float32Array(length); fillCrackle(crackle, sampleRate); }
        return crackle;
      }
    });
    if (noiseCache.size >= 6) {
      // Keep memory bounded if callers sweep many sample rates.
      const oldest = noiseCache.keys().next().value;
      noiseCache.delete(oldest);
    }
    noiseCache.set(key, tables);
    return tables;
  }

  // ---------------------------------------------------------------------------
  // Biquad filters (RBJ cookbook, transposed direct form II)
  // ---------------------------------------------------------------------------

  function biquadFreq(freq, sampleRate) {
    return clamp(freq, 20, Math.min(20000, sampleRate * 0.45));
  }

  function Biquad() {
    this.b0 = 1;
    this.b1 = 0;
    this.b2 = 0;
    this.a1 = 0;
    this.a2 = 0;
    this.z1 = 0;
    this.z2 = 0;
    this.type = 'lowpass';
  }

  Biquad.prototype.set = function (type, freq, q, sampleRate, gainDb) {
    const kind = String(type || 'lowpass').toLowerCase();
    const f = biquadFreq(freq, sampleRate);
    const qq = clamp(finiteOr(q, 0.7071), 0.0001, 30);
    const w0 = TWO_PI * f / sampleRate;
    const cosW = Math.cos(w0);
    const sinW = Math.sin(w0);
    const alpha = sinW / (2 * qq);
    let b0, b1, b2, a0, a1, a2;
    this.type = kind;
    if (kind === 'highpass') {
      b0 = (1 + cosW) / 2; b1 = -(1 + cosW); b2 = b0;
      a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha;
    } else if (kind === 'bandpass') {
      b0 = alpha; b1 = 0; b2 = -alpha;
      a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha;
    } else if (kind === 'notch') {
      b0 = 1; b1 = -2 * cosW; b2 = 1;
      a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha;
    } else if (kind === 'allpass') {
      b0 = 1 - alpha; b1 = -2 * cosW; b2 = 1 + alpha;
      a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha;
    } else if (kind === 'peaking') {
      const A = Math.pow(10, finiteOr(gainDb, 0) / 40);
      b0 = 1 + alpha * A; b1 = -2 * cosW; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * cosW; a2 = 1 - alpha / A;
    } else if (kind === 'lowshelf' || kind === 'highshelf') {
      const A = Math.pow(10, finiteOr(gainDb, 0) / 40);
      // Fixed shelf slope S = 1 (Web Audio has no slope parameter).
      const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
      if (kind === 'lowshelf') {
        b0 = A * ((A + 1) - (A - 1) * cosW + twoSqrtAAlpha);
        b1 = 2 * A * ((A - 1) - (A + 1) * cosW);
        b2 = A * ((A + 1) - (A - 1) * cosW - twoSqrtAAlpha);
        a0 = (A + 1) + (A - 1) * cosW + twoSqrtAAlpha;
        a1 = -2 * ((A - 1) + (A + 1) * cosW);
        a2 = (A + 1) + (A - 1) * cosW - twoSqrtAAlpha;
      } else {
        b0 = A * ((A + 1) + (A - 1) * cosW + twoSqrtAAlpha);
        b1 = -2 * A * ((A - 1) + (A + 1) * cosW);
        b2 = A * ((A + 1) + (A - 1) * cosW - twoSqrtAAlpha);
        a0 = (A + 1) - (A - 1) * cosW + twoSqrtAAlpha;
        a1 = 2 * ((A - 1) - (A + 1) * cosW);
        a2 = (A + 1) - (A - 1) * cosW - twoSqrtAAlpha;
      }
    } else {
      // lowpass (also the fallback for unknown types)
      this.type = 'lowpass';
      b0 = (1 - cosW) / 2; b1 = 1 - cosW; b2 = b0;
      a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha;
    }
    const inv = 1 / a0;
    this.b0 = b0 * inv;
    this.b1 = b1 * inv;
    this.b2 = b2 * inv;
    this.a1 = a1 * inv;
    this.a2 = a2 * inv;
    return this;
  };

  Biquad.prototype.process = function (x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  };

  Biquad.prototype.reset = function () {
    this.z1 = 0;
    this.z2 = 0;
  };

  // ---------------------------------------------------------------------------
  // Drive waveshaper (lookup table that mirrors createDriveCurve in rhyl-synth)
  // ---------------------------------------------------------------------------

  const driveCurveCache = new Map();

  function driveCurve(amount) {
    const drive = clamp(finiteOr(amount, 0), 0, 1);
    const key = String(drive);
    const cached = driveCurveCache.get(key);
    if (cached) return cached;
    const n = 2048;
    const curve = new Float32Array(n);
    if (drive < 0.0005) {
      for (let i = 0; i < n; i++) curve[i] = (i / (n - 1)) * 2 - 1;
    } else {
      const k = 1 + drive * 8;
      const norm = Math.tanh(k);
      const compensation = 1 / (1 + drive * 0.85);
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 2 - 1;
        curve[i] = Math.tanh(k * x) / norm * compensation;
      }
    }
    if (driveCurveCache.size >= 96) driveCurveCache.clear();
    driveCurveCache.set(key, curve);
    return curve;
  }

  function DriveShaper(amount) {
    this.amount = clamp(finiteOr(amount, 0), 0, 1);
    this.identity = this.amount < 0.0005;
    this.curve = this.identity ? null : driveCurve(this.amount);
    this.lastIndex = 0;
  }

  DriveShaper.prototype.process = function (x) {
    if (!Number.isFinite(x)) return 0;
    if (this.identity) return x < -1 ? -1 : (x > 1 ? 1 : x);
    // Web Audio clamps the input to the curve's [-1, 1] domain.
    const c = x < -1 ? -1 : (x > 1 ? 1 : x);
    const pos = (c + 1) * 1023.5;
    const i0 = pos | 0;
    const frac = pos - i0;
    const curve = this.curve;
    if (i0 >= 2047) return curve[2047];
    return curve[i0] + (curve[i0 + 1] - curve[i0]) * frac;
  };

  // ---------------------------------------------------------------------------
  // Envelopes / oscillators / panners
  // ---------------------------------------------------------------------------

  function velocityGain(vel) {
    const v = clamp(finiteOr(vel, 0), 0, 1);
    return 0.22 + 0.78 * Math.pow(v, 1.25);
  }

  function polyBlep(t, dt) {
    if (t < dt) {
      const x = t / dt;
      return x + x - x * x - 1;
    }
    if (t > 1 - dt) {
      const x = (t - 1) / dt;
      return x * x + x + x + 1;
    }
    return 0;
  }

  // Oscillators use a linearly interpolated sine table. Math.sin is extremely
  // slow on the small ARM devices this renderer targets, while a 4096-entry
  // table with interpolation is inaudibly different at audio rates.
  const SIN_TABLE_SIZE = 4096;
  const SIN_TABLE = new Float32Array(SIN_TABLE_SIZE + 1);
  for (let s = 0; s <= SIN_TABLE_SIZE; s++) SIN_TABLE[s] = Math.sin(TWO_PI * s / SIN_TABLE_SIZE);

  /** Sine of a phase in [0, 1). */
  function sin01(phase) {
    const p = phase * SIN_TABLE_SIZE;
    const i = p | 0;
    const f = p - i;
    return SIN_TABLE[i] + (SIN_TABLE[i + 1] - SIN_TABLE[i]) * f;
  }

  /** Sine of a phase given in cycles (any finite real number). */
  function sinCycles(cycles) {
    return sin01(cycles - Math.floor(cycles));
  }

  /**
   * ADSR with the same schedule as Synth._internal.applyAdsr: attack/decay are
   * exponential ramps, release is setTargetAtTime(0.0001, tau=release/4), and
   * the voice stops at release + release*1.25 + 0.06 seconds.
   */
  function makeEnvelope(peakInput, attackInput, decayInput, sustainInput, releaseInput, gateSec, sampleRate) {
    const gate = Math.max(0.005, finiteOr(gateSec, 0.25));
    const attackT = clamp(finiteOr(attackInput, 0.01), 0.0005, gate * 0.9);
    const decayT = Math.max(0.001, finiteOr(decayInput, 0.2));
    const sustain = clamp(finiteOr(sustainInput, 0.7), 0, 1);
    const releaseT = Math.max(0.01, finiteOr(releaseInput, 0.2));
    const peak = Math.max(0.0002, finiteOr(peakInput, 0.2));
    const sustainVal = Math.max(0.0002, peak * sustain);
    const attackEndT = attackT;
    const releaseAtT = Math.max(gate, attackEndT + 0.001);
    const decayEndT = Math.min(attackEndT + decayT, releaseAtT);
    const decayRamp = decayEndT > attackEndT + 0.004;
    const attackS = Math.max(1, Math.round(attackEndT * sampleRate));
    const releaseAtS = Math.max(attackS + 1, Math.round(releaseAtT * sampleRate));
    const decayFullS = Math.max(1, Math.round(decayT * sampleRate));
    let decayEndS = decayRamp ? Math.min(attackS + decayFullS, releaseAtS) : attackS;
    const stopS = Math.max(releaseAtS + 1, Math.ceil((releaseAtT + releaseT * 1.25 + 0.06) * sampleRate));
    const attackMul = Math.pow(peak / 0.0001, 1 / attackS);
    const decayMul = decayRamp ? Math.pow(sustainVal / peak, 1 / decayFullS) : 1;
    const releaseMul = Math.exp(-1 / ((releaseT / 4) * sampleRate));
    let i = 0;
    let value = 0.0001;
    let releaseBase = peak;
    let releaseEnv = 1;
    let decayed = decayRamp ? false : true;
    function next() {
      if (i < attackS) {
        value *= attackMul;
        const out = value;
        i++;
        if (i === attackS) {
          value = peak;
          if (releaseAtS <= attackS) { releaseBase = value; releaseEnv = 1; }
        }
        return out;
      }
      if (i < releaseAtS) {
        if (!decayed) {
          value *= decayMul;
          if (i + 1 >= decayEndS) {
            if (decayEndS >= attackS + decayFullS) value = sustainVal;
            decayed = true;
          }
        }
        const out = value;
        i++;
        if (i === releaseAtS) { releaseBase = value; releaseEnv = 1; }
        return out;
      }
      releaseEnv *= releaseMul;
      value = 0.0001 + (releaseBase - 0.0001) * releaseEnv;
      i++;
      return value;
    }
    return { next: next, stopSamples: stopS };
  }

  /** Linear attack then exponential ramp to 0.0001, used by drums. */
  function makeRampExpEnvelope(peakInput, attackSec, endSec, sampleRate) {
    const peak = Math.max(0.0002, finiteOr(peakInput, 0.0002));
    const attackS = Math.max(1, Math.round(Math.max(0.0002, finiteOr(attackSec, 0.001)) * sampleRate));
    const endS = Math.max(attackS + 1, Math.round(Math.max(0.001, finiteOr(endSec, 0.01)) * sampleRate));
    const inc = (peak - 0.0001) / attackS;
    const afterMul = Math.pow(0.0001 / peak, 1 / (endS - attackS));
    let i = 0;
    let value = 0.0001;
    function next() {
      if (i < attackS) {
        value += inc;
        i++;
        if (i === attackS) value = peak;
      } else {
        value *= afterMul;
        i++;
      }
      return value;
    }
    return { next: next, samples: endS };
  }

  function panGains(pan) {
    const p = clamp(finiteOr(pan, 0), -1, 1);
    const angle = (p + 1) * Math.PI / 4;
    return { l: Math.cos(angle), r: Math.sin(angle) };
  }

  function stereoPanBranch(pan) {
    // StereoPannerNode's stereo-input curve.
    const p = clamp(finiteOr(pan, 0), -1, 1);
    if (p <= 0) {
      const angle = (p + 1) * Math.PI / 2;
      return { branch: 0, c: Math.cos(angle), s: Math.sin(angle) };
    }
    const angle = p * Math.PI / 2;
    return { branch: 1, c: Math.cos(angle), s: Math.sin(angle) };
  }

  /** MIDI note → oscillator frequency, with engine parity. */
  function midiFrequency(midi) {
    return Core.midiToFreq(Number(midi));
  }

  function synthPlugin(track) {
    if (track.engine === 'drumkit') {
      return Object.assign({}, track.raw && track.raw.opts && track.raw.opts.synth ? track.raw.opts.synth : {});
    }
    const defaults = (Synth.ENGINE_DEFAULTS && Synth.ENGINE_DEFAULTS[track.engine]) || {};
    const custom = track.raw && track.raw.opts && track.raw.opts.synth ? track.raw.opts.synth : {};
    return Object.assign({}, defaults, custom);
  }

  function noiseOffset(seed, index, tableLength) {
    const random = Core.hash01(seed >>> 0, index | 0);
    return Math.floor(random * tableLength) % tableLength;
  }

  // ---------------------------------------------------------------------------
  // FM voices: epiano, bell, marimba, kalimba
  // ---------------------------------------------------------------------------

  function createFMVoice(track, item, sampleRate, noise) {
    const p = track.plugin;
    const ev = item.ev;
    const f0 = midiFrequency(ev.midi);
    const vel = clamp(finiteOr(ev.vel, 0.8), 0, 1);
    const vGain = velocityGain(vel);
    const layers = clamp(Math.floor(numOr(p.layers, 1)), 1, 8);
    const spread = clamp(numOr(p.spread, 0), 0, 1);
    const detuneCents = numOr(p.detune, 0);
    const env = makeEnvelope(Math.max(0.0002, numOr(p.level, 0.25) * vGain), p.attack, p.decay, p.sustain, p.release, item.durSec, sampleRate);
    const fmRatio = Math.max(0, numOr(p.fmRatio, 1));
    const fmIndex = Math.max(0, numOr(p.fmIndex, 1));
    const fmDecay = Math.max(0.01, numOr(p.fmDecay, 0.6));
    const fmSustain = clamp(numOr(p.fmSustain, 0.1), 0.001, 1);
    const fmTau = fmDecay / 3;
    const fmMul = Math.exp(-1 / (fmTau * sampleRate));
    const indexScale = 0.35 + 0.65 * Math.pow(vel, 0.65);
    const startRatio = fmIndex * indexScale;
    const sustainRatio = startRatio * fmSustain;

    const phaseC = new Float64Array(layers);
    const phaseM = new Float64Array(layers);
    const incC = new Float64Array(layers);
    const incM = new Float64Array(layers);
    const gains = new Float64Array(layers);
    const leftGains = new Float64Array(layers);
    const rightGains = new Float64Array(layers);
    const panned = layers > 1 && spread > 0;
    for (let l = 0; l < layers; l++) {
      const norm = layers > 1 ? (l / (layers - 1)) * 2 - 1 : 0;
      const fCar = f0 * Math.pow(2, norm * detuneCents / 1200);
      const fMod = fCar * fmRatio;
      incC[l] = fCar / sampleRate;
      incM[l] = fMod / sampleRate;
      gains[l] = 1 / Math.sqrt(layers);
      if (panned) {
        const g = panGains(norm * spread);
        leftGains[l] = g.l;
        rightGains[l] = g.r;
      } else {
        leftGains[l] = 1;
        rightGains[l] = 1;
      }
    }
    let indexEnv = 1;
    const stopSamples = env.stopSamples;
    function render(outIndex, count, outL, outR) {
      const startRatioMinusSustain = startRatio - sustainRatio;
      for (let k = 0; k < count; k++) {
        const amp = env.next();
        const ratio = sustainRatio + startRatioMinusSustain * indexEnv;
        indexEnv *= fmMul;
        let sumL = 0;
        let sumR = 0;
        for (let l = 0; l < layers; l++) {
          const mod = sin01(phaseM[l]);
          const carrier = sinCycles(phaseC[l] + ratio * mod);
          const layerValue = carrier * gains[l];
          sumL += layerValue * leftGains[l];
          sumR += layerValue * rightGains[l];
          let nextC = phaseC[l] + incC[l];
          if (nextC >= 1) nextC -= Math.floor(nextC);
          phaseC[l] = nextC;
          let nextM = phaseM[l] + incM[l];
          if (nextM >= 1) nextM -= Math.floor(nextM);
          phaseM[l] = nextM;
        }
        const o = outIndex + k;
        outL[o] += sumL * amp;
        outR[o] += sumR * amp;
      }
    }
    return { render: render, lengthSamples: stopSamples };
  }

  // ---------------------------------------------------------------------------
  // Additive felt piano
  // ---------------------------------------------------------------------------

  function createPianoVoice(track, item, sampleRate, noise) {
    const p = track.plugin;
    const ev = item.ev;
    const f0 = midiFrequency(ev.midi);
    const vel = clamp(finiteOr(ev.vel, 0.8), 0, 1);
    const vGain = velocityGain(vel);
    const nyquist = sampleRate * 0.46;
    const maxPartials = clamp(Math.floor(numOr(p.partials, 6)), 1, 16);
    const inharmonicity = clamp(numOr(p.inharmonicity, 0.00045), 0, 0.005);
    const brightness = clamp(numOr(p.brightness, 0.6), 0.05, 1);
    const level = numOr(p.level, 0.3);
    const release = Math.max(0.03, numOr(p.release, 0.36));
    const attack = 0.0025 + (1 - brightness) * 0.002;
    const attackS = Math.max(1, Math.round(attack * sampleRate));
    const gateSec = Math.max(0.01, item.durSec);
    const gateS = Math.round(gateSec * sampleRate);
    const stopSamples = Math.max(gateS + 1, Math.ceil((gateSec + release * 1.25 + 0.08) * sampleRate));
    const gateMul = Math.exp(-1 / ((release / 4) * sampleRate));
    const baseTau = Math.max(0.25, numOr(p.decay, 2.2)) * Math.pow(110 / Math.max(f0, 27.5), 0.24);

    const partials = [];
    let weightSum = 0;
    for (let n = 1; n <= maxPartials; n++) {
      const freq = n * f0 * Math.sqrt(1 + inharmonicity * n * n);
      if (freq >= nyquist) break;
      const weight = Math.pow(1 / n, 1.15 + (1 - brightness) * 0.9) * Math.pow(1 - 0.25 * (1 - vel), n - 1);
      if (weight < 0.0008) continue;
      partials.push({ freq: freq, weight: weight, n: n });
      weightSum += weight;
    }
    if (!partials.length) {
      partials.push({ freq: Math.min(f0, nyquist), weight: 1, n: 1 });
      weightSum = 1;
    }
    const partialCount = partials.length;
    const pPhase = new Float64Array(partialCount);
    const pInc = new Float64Array(partialCount);
    const pAmp = new Float64Array(partialCount);
    const pValue = new Float64Array(partialCount);
    const pEnv = new Float64Array(partialCount);
    const pDecayMul = new Float64Array(partialCount);
    const pHasAttack = new Uint8Array(partialCount);
    for (let i = 0; i < partialCount; i++) {
      const part = partials[i];
      pInc[i] = part.freq / sampleRate;
      pAmp[i] = level * vGain * part.weight / weightSum;
      pValue[i] = 0.00001;
      pEnv[i] = 1;
      const tau = baseTau / (1 + 0.2 * (part.n - 1));
      pDecayMul[i] = Math.exp(-1 / (tau * sampleRate));
    }
    // Hammer burst (filtered noise) bypasses the voice gate in the browser synth.
    let hammerSamples = 0;
    let hammerActive = false;
    let hammerFilter = null;
    let hammerInc = 0;
    let hammerPeak = 0;
    let hammerMul = 1;
    const hammer = numOr(p.hammer, 0.28);
    if (hammer > 0) {
      const nAmp = hammer * level * vGain * 0.16;
      if (nAmp > 0.00001) {
        hammerActive = true;
        hammerFilter = new Biquad();
        hammerFilter.set('bandpass', clamp(1500 + 2200 * brightness + (ev.midi - 48) * 18, 500, 7000), 0.8, sampleRate);
        hammerPeak = nAmp;
        hammerSamples = Math.max(1, Math.ceil(0.08 * sampleRate));
        hammerInc = (nAmp - 0.0001) / Math.max(1, Math.round(0.002 * sampleRate));
        hammerMul = Math.pow(0.0001 / nAmp, 1 / Math.max(1, Math.round(0.043 * sampleRate)));
      }
    }
    let hammerValue = 0.0001;
    let hammerIndex = -1;
    const hammerOffset = noiseOffset(item.seed, 5, noise.length);
    let gate = 1;
    let gateEnv = 1;
    let pos = 0;

    function render(outIndex, count, outL, outR) {
      for (let k = 0; k < count; k++) {
        const gi = pos + k;
        let sum = 0;
        for (let i = 0; i < partialCount; i++) {
          let v = pValue[i];
          if (gi < attackS) {
            if (!pHasAttack[i]) {
              v += (pAmp[i] - 0.00001) / attackS;
              if (gi + 1 >= attackS) { v = pAmp[i]; pHasAttack[i] = 1; }
            }
          } else if (pHasAttack[i]) {
            pEnv[i] *= pDecayMul[i];
            v = 0.00001 + (pAmp[i] - 0.00001) * pEnv[i];
          } else {
            v = pAmp[i];
          }
          pValue[i] = v;
          sum += sin01(pPhase[i]) * v;
          let nextPhase = pPhase[i] + pInc[i];
          if (nextPhase >= 1) nextPhase -= Math.floor(nextPhase);
          pPhase[i] = nextPhase;
        }
        if (gi >= gateS) {
          gateEnv *= gateMul;
          gate = 0.0001 + (1 - 0.0001) * gateEnv;
        }
        let value = sum * gate;
        if (hammerActive && gi < hammerSamples) {
          const idx = (hammerOffset + gi) % noise.length;
          const nSample = noise.white[idx];
          const filtered = hammerFilter.process(nSample);
          if (gi < 1) {
            hammerValue = 0.0001;
          }
          if (hammerIndex < 0) hammerIndex = 0;
          if (hammerIndex < Math.round(0.002 * sampleRate)) {
            hammerValue += hammerInc;
            if (hammerIndex + 1 >= Math.round(0.002 * sampleRate)) hammerValue = hammerPeak;
          } else {
            hammerValue *= hammerMul;
          }
          hammerIndex++;
          value += filtered * Math.max(0.0001, hammerValue);
        }
        const o = outIndex + k;
        outL[o] += value;
        outR[o] += value;
      }
      pos += count;
    }
    return { render: render, lengthSamples: stopSamples };
  }

  // ---------------------------------------------------------------------------
  // Pluck: modal string (decaying sine partials + short filtered pick noise)
  //
  // A modal voice is deterministic and pitched; it has no feedback-delay loop
  // whose high modes could turn browser cycle latency into a squeal. Decays are
  // per-partial, so high harmonics die faster than the fundamental.
  // ---------------------------------------------------------------------------

  function createPluckVoice(track, item, sampleRate, noise) {
    const p = track.plugin;
    const ev = item.ev;
    const f0 = Math.max(25, midiFrequency(ev.midi));
    const vel = clamp(finiteOr(ev.vel, 0.8), 0, 1);
    const vGain = velocityGain(vel);
    const level = Math.max(0.00001, numOr(p.level, 0.45) * vGain);
    const brightness = clamp(numOr(p.brightness, 0.65), 0.05, 1);
    const decaySeconds = Math.max(0.2, numOr(p.decay, 1.6));
    const release = Math.max(0.03, numOr(p.release, 0.35));
    const inharmonicity = clamp(numOr(p.inharmonicity, 0.00018), 0, 0.005);
    const maxPartials = clamp(Math.floor(numOr(p.partials, 8)), 1, 16);
    const damp = clamp(numOr(p.damp, 0.35), 0, 2);
    const attack = Math.max(0.001, numOr(p.attack, 0.003));
    const nyquist = sampleRate * 0.45;
    const bright = clamp(brightness * (0.82 + 0.28 * vel), 0.05, 1);
    const gateSec = Math.max(0.01, item.durSec);
    const gateS = Math.round(gateSec * sampleRate);
    const stopSamples = Math.max(gateS + 1, Math.ceil((gateSec + release * 1.25 + 0.1) * sampleRate));
    const gateMul = Math.exp(-1 / ((release / 4) * sampleRate));
    const attackS = Math.max(1, Math.round(attack * sampleRate));
    const baseTau = Math.max(0.01, decaySeconds / 6.9);

    const partials = [];
    let weightSum = 0;
    for (let n = 1; n <= maxPartials; n++) {
      const freq = f0 * n * Math.sqrt(1 + inharmonicity * n * n);
      if (freq >= nyquist) break;
      const weight = Math.pow(1 / n, 1.0 + (1 - bright) * 0.6) * Math.pow(bright, (n - 1) * 0.65);
      if (weight < 0.0008) continue;
      partials.push({ freq: freq, n: n, weight: weight });
      weightSum += weight;
    }
    if (!partials.length) {
      partials.push({ freq: Math.min(f0, nyquist), n: 1, weight: 1 });
      weightSum = 1;
    }

    const partCount = partials.length;
    const phases = new Float64Array(partCount);
    const incs = new Float64Array(partCount);
    const amps = new Float64Array(partCount);
    const decayMuls = new Float64Array(partCount);
    const envs = new Float64Array(partCount);
    const envStarted = new Uint8Array(partCount);
    for (let i = 0; i < partCount; i++) {
      const part = partials[i];
      incs[i] = part.freq / sampleRate;
      amps[i] = level * (part.weight / weightSum);
      envs[i] = 1;
      const tau = Math.max(0.01, baseTau / (1 + damp * (part.n - 1)));
      decayMuls[i] = Math.exp(-1 / (tau * sampleRate));
    }

    // A short pick transient (filtered white noise) that bypasses the note gate.
    let pickActive = false;
    let pickSamples = 0;
    let pickFilter = null;
    let pickInc = 0;
    let pickPeak = 0;
    let pickMul = 1;
    let pickValue = 0.00001;
    let pickIndex = 0;
    let pickOffset = 0;
    const pickAmount = clamp(numOr(p.excitation, 0.22), 0, 1);
    if (pickAmount > 0.001) {
      const pickAmp = level * pickAmount * 0.28;
      if (pickAmp > 0.00001) {
        pickActive = true;
        pickFilter = new Biquad();
        pickFilter.set('highpass', clamp(700 + bright * 2400 + (ev.midi - 48) * 18, 400, 7000), 0.7, sampleRate);
        pickPeak = pickAmp;
        pickSamples = Math.max(1, Math.ceil(0.06 * sampleRate));
        pickInc = (pickPeak - 0.00001) / Math.max(1, Math.round(0.0015 * sampleRate));
        pickMul = Math.pow(0.00001 / pickPeak, 1 / Math.max(1, Math.round(0.035 * sampleRate)));
        pickOffset = noiseOffset(item.seed, 7, noise.length);
      }
    }

    let gateEnv = 1;
    let gate = 1;
    let pos = 0;

    function render(outIndex, blockCount, outL, outR) {
      for (let k = 0; k < blockCount; k++) {
        const gi = pos + k;
        let sum = 0;
        for (let i = 0; i < partCount; i++) {
          let amp;
          if (gi < attackS) {
            amp = amps[i] * (gi + 1) / attackS;
          } else {
            if (!envStarted[i]) envStarted[i] = 1;
            envs[i] *= decayMuls[i];
            amp = 0.00001 + (amps[i] - 0.00001) * envs[i];
          }
          sum += sin01(phases[i]) * amp;
          let next = phases[i] + incs[i];
          if (next >= 1) next -= Math.floor(next);
          phases[i] = next;
        }
        if (gi >= gateS) {
          gateEnv *= gateMul;
          gate = 0.0001 + (1 - 0.0001) * gateEnv;
        }
        let value = sum * gate;
        if (pickActive && gi < pickSamples) {
          const idx = (pickOffset + gi) % noise.length;
          const filtered = pickFilter.process(noise.white[idx]);
          const pickAttackS = Math.max(1, Math.round(0.0015 * sampleRate));
          if (pickIndex < pickAttackS) {
            pickValue += pickInc;
            if (pickIndex + 1 >= pickAttackS) pickValue = pickPeak;
          } else {
            pickValue *= pickMul;
          }
          pickIndex++;
          value += filtered * Math.max(0.00001, pickValue);
        }
        outL[outIndex + k] += value;
        outR[outIndex + k] += value;
      }
      pos += blockCount;
    }
    return { render: render, lengthSamples: stopSamples };
  }

  // ---------------------------------------------------------------------------
  // Subtractive voices: pad, strings, choir, brass, bass, lead
  // ---------------------------------------------------------------------------

  function createSubtractiveVoice(track, item, sampleRate, noise) {
    const p = track.plugin;
    const ev = item.ev;
    const f0 = midiFrequency(ev.midi);
    const vel = clamp(finiteOr(ev.vel, 0.8), 0, 1);
    const vGain = velocityGain(vel);
    const unison = clamp(Math.floor(numOr(p.unison, 1)), 1, 8);
    const detune = Math.max(0, numOr(p.detune, 0));
    const spread = clamp(numOr(p.spread, 0), 0, 1);
    const wave = String(p.wave || 'sawtooth').toLowerCase();
    const level = numOr(p.level, 0.25) * vGain;
    const env = makeEnvelope(Math.max(0.0002, level), p.attack, p.decay, p.sustain, p.release, item.durSec, sampleRate);
    const baseCutoff = biquadFreq(clamp(numOr(p.cutoff, 1000) * (0.65 + 0.5 * vel), 20, 20000), sampleRate);
    const envAmount = numOr(p.envAmount, 500) * (0.35 + 0.65 * vel);
    const filterAttack = clamp(numOr(p.filterAttack, 0.02), 0.0005, 10);
    const filterDecay = Math.max(0.001, numOr(p.filterDecay, 0.3));
    const peakCutoff = biquadFreq(baseCutoff + envAmount, sampleRate);
    const q = clamp(numOr(p.q, 0.8), 0.0001, 24);
    const filterType = String(p.filterType || 'lowpass');
    const filterL = new Biquad();
    const filterR = new Biquad();
    const vibratoDepth = numOr(p.vibratoDepth, 0);
    const vibratoRate = numOr(p.vibratoRate, 5);
    const vibratoInc = vibratoRate / sampleRate;

    const phase = new Float64Array(unison);
    const inc = new Float64Array(unison);
    const panL = new Float64Array(unison);
    const panR = new Float64Array(unison);
    const panned = unison > 1 && spread > 0;
    const oscGain = 1 / Math.sqrt(unison);
    for (let u = 0; u < unison; u++) {
      const norm = unison > 1 ? (u / (unison - 1)) * 2 - 1 : 0;
      inc[u] = f0 * Math.pow(2, norm * detune / 1200) / sampleRate;
      if (panned) {
        const g = panGains(norm * spread);
        panL[u] = g.l;
        panR[u] = g.r;
      } else {
        panL[u] = 1;
        panR[u] = 1;
      }
    }
    const subFreq = f0 * Math.pow(2, numOr(p.subOctave, 0));
    const subGain = numOr(p.sub, 0) * 0.5;
    let subInc = subFreq / sampleRate;
    let subPhase = 0;
    const noiseGain = numOr(p.noise, 0) * 0.55;
    const noiseOffsetIndex = noiseOffset(item.seed, 13, noise.length);
    let noiseIndex = 0;
    const formantSpecs = Array.isArray(p.formants) && p.formants.length ? p.formants : null;
    const formantDry = clamp(numOr(p.formantDry, 0.35), 0, 1);
    let formantBands = null;
    if (formantSpecs) {
      formantBands = [];
      for (let f = 0; f < formantSpecs.length; f++) {
        const spec = formantSpecs[f];
        const isNumber = typeof spec === 'number';
        const freq = isNumber ? spec : numOr(spec.freq, 800);
        const fq = isNumber ? 7 : numOr(spec.q, 7);
        const fg = isNumber ? 1 : numOr(spec.gain, 1);
        const bL = new Biquad();
        const bR = new Biquad();
        bL.set('bandpass', clamp(freq, 80, 8000), clamp(fq, 0.5, 24), sampleRate);
        bR.set('bandpass', clamp(freq, 80, 8000), clamp(fq, 0.5, 24), sampleRate);
        formantBands.push({ l: bL, r: bR, gain: fg });
      }
    }
    let vibPhase = 0;
    let pos = 0;
    let filterTime = -1;

    function cutoffAt(t) {
      if (t < filterAttack) return baseCutoff * Math.pow(peakCutoff / baseCutoff, t / filterAttack);
      if (t < filterAttack + filterDecay) {
        return peakCutoff * Math.pow(baseCutoff / peakCutoff, (t - filterAttack) / filterDecay);
      }
      return baseCutoff;
    }

    function render(outIndex, count, outL, outR) {
      for (let k = 0; k < count; k++) {
        const t = (pos + k) / sampleRate;
        // Filter coefficients are updated at raw block rate (128 samples).
        if (filterTime < 0 || k === 0) {
          const cutoff = cutoffAt(t);
          filterL.set(filterType, cutoff, q, sampleRate);
          filterR.set(filterType, cutoff, q, sampleRate);
          filterTime = t;
        }
        let vibCents = 0;
        if (vibratoDepth > 0) {
          vibCents = vibratoDepth * sin01(vibPhase);
          vibPhase += vibratoInc;
          if (vibPhase >= 1) vibPhase -= Math.floor(vibPhase);
        }
        const freqFactor = 1 + vibCents * 0.0005776226504666211;
        let sL = 0;
        let sR = 0;
        for (let u = 0; u < unison; u++) {
          const dt = inc[u] * freqFactor;
          let ph = phase[u] + dt;
          if (ph >= 1) ph -= Math.floor(ph);
          phase[u] = ph;
          let value;
          if (wave === 'square') {
            value = ph < 0.5 ? 1 : -1;
            value += polyBlep(ph, dt);
            let shift = ph + 0.5;
            if (shift >= 1) shift -= 1;
            value -= polyBlep(shift, dt);
          } else if (wave === 'triangle') {
            value = ph < 0.5 ? (4 * ph - 1) : (3 - 4 * ph);
          } else if (wave === 'sine') {
            value = sin01(ph);
          } else {
            value = 2 * ph - 1 - polyBlep(ph, dt);
          }
          const v = value * oscGain;
          sL += v * panL[u];
          sR += v * panR[u];
        }
        if (subGain > 0) {
          const sub = sin01(subPhase) * subGain;
          sL += sub;
          sR += sub;
          subPhase += subInc;
          if (subPhase >= 1) subPhase -= Math.floor(subPhase);
        }
        if (noiseGain !== 0) {
          const n = noise.pink[(noiseOffsetIndex + noiseIndex) % noise.length] * noiseGain;
          noiseIndex++;
          sL += n;
          sR += n;
        }
        let fL = filterL.process(sL);
        let fR = filterR.process(sR);
        if (formantBands) {
          let fmL = fL * formantDry;
          let fmR = fR * formantDry;
          for (let f = 0; f < formantBands.length; f++) {
            const band = formantBands[f];
            fmL += band.l.process(fL) * band.gain;
            fmR += band.r.process(fR) * band.gain;
          }
          fL = fmL;
          fR = fmR;
        }
        const amp = env.next();
        const o = outIndex + k;
        outL[o] += fL * amp;
        outR[o] += fR * amp;
      }
      pos += count;
    }
    return { render: render, lengthSamples: env.stopSamples };
  }

  // ---------------------------------------------------------------------------
  // Organ: additive drawbar wave, optional chorus pair and key click
  // ---------------------------------------------------------------------------

  const organWaveCache = new Map();

  function organWaveInfo(drawbars, fallback) {
    const list = Array.isArray(drawbars) && drawbars.length ? drawbars : fallback;
    const amps = [];
    for (let i = 0; i < list.length; i++) {
      const v = Number(list[i]);
      amps.push(Number.isFinite(v) ? Math.abs(v) : 0);
    }
    const key = amps.join(',');
    if (organWaveCache.has(key)) return organWaveCache.get(key);
    let max = 0;
    const grid = 2048;
    for (let g = 0; g < grid; g++) {
      const theta = TWO_PI * g / grid;
      let s = 0;
      for (let h = 0; h < amps.length; h++) s += amps[h] * Math.sin((h + 1) * theta);
      const a = Math.abs(s);
      if (a > max) max = a;
    }
    const scale = max > 1e-6 ? 1 / max : 0;
    const normalized = amps.map(function (a) { return a * scale; });
    const info = { amps: normalized };
    if (organWaveCache.size >= 64) organWaveCache.clear();
    organWaveCache.set(key, info);
    return info;
  }

  function createOrganVoice(track, item, sampleRate, noise) {
    const p = track.plugin;
    const defaults = Synth.ENGINE_DEFAULTS && Synth.ENGINE_DEFAULTS.organ ? Synth.ENGINE_DEFAULTS.organ : {};
    const ev = item.ev;
    const f0 = midiFrequency(ev.midi);
    const vel = clamp(finiteOr(ev.vel, 0.8), 0, 1);
    const vGain = velocityGain(vel);
    const drawbars = Array.isArray(p.drawbars) && p.drawbars.length ? p.drawbars : defaults.drawbars;
    const waveInfo = organWaveInfo(drawbars, defaults.drawbars);
    const amps = waveInfo.amps;
    const env = makeEnvelope(Math.max(0.0002, numOr(p.level, 0.3) * vGain), p.attack, p.decay, p.sustain, p.release, item.durSec, sampleRate);
    const chorus = Math.max(0, numOr(p.chorus, 0));
    const chorusVoices = chorus > 0 ? 2 : 1;
    const phase = new Float64Array(chorusVoices);
    const inc = new Float64Array(chorusVoices);
    const panL = new Float64Array(chorusVoices);
    const panR = new Float64Array(chorusVoices);
    for (let v = 0; v < chorusVoices; v++) {
      const cents = chorusVoices > 1 ? (v === 0 ? -chorus : chorus) : 0;
      inc[v] = f0 * Math.pow(2, cents / 1200) / sampleRate;
      if (chorusVoices > 1) {
        const g = panGains(v === 0 ? -0.28 : 0.28);
        panL[v] = g.l;
        panR[v] = g.r;
      } else {
        panL[v] = 1;
        panR[v] = 1;
      }
    }
    const voiceGain = 1 / Math.sqrt(chorusVoices);
    const click = Math.max(0, numOr(p.click, 0));
    let clickSamples = 0;
    let clickFilter = null;
    let clickMul = 1;
    let clickAmp = 0;
    let clickActive = false;
    let clickEnv = 1;
    const clickOffset = noiseOffset(item.seed, 21, noise.length);
    if (click > 0) {
      const amp = click * vGain * 0.2;
      if (amp > 0.00001) {
        clickActive = true;
        clickSamples = Math.max(1, Math.ceil(0.012 * sampleRate));
        clickFilter = new Biquad();
        clickFilter.set('highpass', 1800, 0.6, sampleRate);
        clickAmp = amp;
        clickMul = Math.pow(0.0001 / amp, 1 / clickSamples);
      }
    }
    let pos = 0;

    function render(outIndex, count, outL, outR) {
      for (let k = 0; k < count; k++) {
        const gi = pos + k;
        let sL = 0;
        let sR = 0;
        for (let v = 0; v < chorusVoices; v++) {
          const ph = phase[v];
          let w = 0;
          for (let h = 0; h < amps.length; h++) {
            w += amps[h] * sinCycles((h + 1) * ph);
          }
          w *= voiceGain;
          sL += w * panL[v];
          sR += w * panR[v];
          let nextPh = ph + inc[v];
          if (nextPh >= 1) nextPh -= Math.floor(nextPh);
          phase[v] = nextPh;
        }
        if (clickActive && gi < clickSamples) {
          let nIdx = clickOffset + gi;
          if (nIdx >= noise.length) nIdx %= noise.length;
          const c = clickFilter.process(noise.white[nIdx]) * clickAmp * clickEnv;
          clickEnv *= clickMul;
          sL += c;
          sR += c;
        }
        const amp = env.next();
        const o = outIndex + k;
        outL[o] += sL * amp;
        outR[o] += sR * amp;
      }
      pos += count;
    }
    return { render: render, lengthSamples: env.stopSamples };
  }

  // ---------------------------------------------------------------------------
  // Drums: kick, snare, hat, openhat, clap, tom, rim, shaker, cowbell, crash
  // ---------------------------------------------------------------------------

  function createDrumVoice(track, item, sampleRate, noise) {
    const p = track.plugin;
    const sound = item.ev.sound;
    const vel = clamp(finiteOr(item.ev.vel, 0.85), 0, 1);
    const vGain = Math.pow(vel, 1.1);
    if (!(vGain > 0)) return null;
    const sr = sampleRate;

    if (sound === 'kick') {
      const tune = clamp(numOr(p.kickTune, 48), 30, 120);
      const decay = clamp(numOr(p.kickDecay, 0.4), 0.08, 2.5);
      const punch = clamp(numOr(p.kickPunch, 0.65), 0, 1.5);
      const ampEnv = makeRampExpEnvelope(0.95 * vGain, 0.002, decay * 1.25, sr);
      const clickPeak = 0.2 * punch * vGain;
      let click = null;
      if (clickPeak > 0.00001) {
        const filter = new Biquad();
        filter.set('highpass', 1600, 0.7, sr);
        click = {
          env: makeRampExpEnvelope(clickPeak, 0.0005, 0.014, sr),
          filter: filter,
          offset: noiseOffset(item.seed, 31, noise.length)
        };
      }
      const lengthSamples = Math.max(ampEnv.samples, Math.ceil(decay * 1.35 * sr));
      let pos = 0;
      let phase = 0;
      function render(outIndex, count, outL, outR) {
        for (let k = 0; k < count; k++) {
          const gi = pos + k;
          const t = gi / sr;
          let value = 0;
          if (gi < ampEnv.samples) {
            let f;
            if (t < 0.055) f = tune * 3.5 * Math.exp(Math.log(1 / 3.5) * t / 0.055);
            else if (t < decay * 0.9) {
              const span = Math.max(1e-4, decay * 0.9 - 0.055);
              f = tune * Math.exp(Math.log(0.86) * (t - 0.055) / span);
            } else f = tune * 0.86;
            phase += f / sr;
            if (phase >= 1) phase -= Math.floor(phase);
            value += sin01(phase) * ampEnv.next();
          }
          if (click && gi < click.env.samples) {
            const n = noise.white[(click.offset + gi) % noise.length];
            value += click.filter.process(n) * click.env.next();
          }
          const o = outIndex + k;
          outL[o] += value;
          outR[o] += value;
        }
        pos += count;
      }
      return { render: render, lengthSamples: lengthSamples };
    }

    if (sound === 'snare') {
      const decay = clamp(numOr(p.snareDecay, 0.17), 0.05, 1.2);
      const noiseEnv = makeRampExpEnvelope(0.52 * vGain, 0.0015, decay, sr);
      const noiseFilter = new Biquad();
      noiseFilter.set('highpass', 1400, 0.55, sr);
      const noiseOffsetIndex = noiseOffset(item.seed, 33, noise.length);
      const bodyFreqs = [185, 330];
      const bodyPeaks = [0.26, 0.14];
      const bodyDecay = [decay * 0.62, decay * 0.4];
      const bodyEnvs = [
        makeRampExpEnvelope(bodyPeaks[0] * vGain, 0.002, bodyDecay[0], sr),
        makeRampExpEnvelope(bodyPeaks[1] * vGain, 0.002, bodyDecay[1], sr)
      ];
      const bodyPhase = [0, 0];
      const lengthSamples = Math.max(noiseEnv.samples, bodyEnvs[0].samples, bodyEnvs[1].samples);
      let pos = 0;
      function render(outIndex, count, outL, outR) {
        for (let k = 0; k < count; k++) {
          const gi = pos + k;
          if (gi < noiseEnv.samples) {
            const n = noise.white[(noiseOffsetIndex + gi) % noise.length];
            const v = noiseFilter.process(n) * noiseEnv.next();
            const o = outIndex + k;
            outL[o] += v;
            outR[o] += v;
          }
        }
        for (let b = 0; b < 2; b++) {
          const env = bodyEnvs[b];
          const base = bodyFreqs[b];
          for (let k = 0; k < count; k++) {
            const gi = pos + k;
            if (gi >= env.samples) break;
            const t = gi / sr;
            const f = t < 0.04 ? base * 1.08 * Math.pow(1 / 1.08, t / 0.04) : base;
            bodyPhase[b] += f / sr;
            if (bodyPhase[b] >= 1) bodyPhase[b] -= Math.floor(bodyPhase[b]);
            const ph = bodyPhase[b];
            const tri = ph < 0.5 ? (4 * ph - 1) : (3 - 4 * ph);
            const v = tri * env.next();
            const o = outIndex + k;
            outL[o] += v;
            outR[o] += v;
          }
        }
        pos += count;
      }
      return { render: render, lengthSamples: lengthSamples };
    }

    if (sound === 'hat' || sound === 'openhat') {
      const open = sound === 'openhat';
      const decay = open
        ? clamp(numOr(p.openHatDecay, 0.3), 0.08, 2.5)
        : clamp(numOr(p.hatDecay, 0.045), 0.012, 0.6);
      const hp = new Biquad();
      hp.set('highpass', 6800, 0.7, sr);
      const bp = new Biquad();
      const bpFreq = clamp(numOr(open ? p.openHatTone : p.hatTone, open ? 7600 : 8200), 1500, 14000);
      bp.set('bandpass', bpFreq, 1.1, sr);
      const noiseEnv = makeRampExpEnvelope((open ? 0.26 : 0.24) * vGain, 0.0012, decay, sr);
      const noiseOffsetIndex = noiseOffset(item.seed, 35, noise.length);
      // A high inharmonic tone gives the hat a metallic edge.
      const metalEnv = makeRampExpEnvelope(0.014 * vGain, 0.001, decay * 0.7, sr);
      const metalHp = new Biquad();
      metalHp.set('highpass', 4500, 0.6, sr);
      const metalFreq = Math.min(open ? 7050 : 7600, sr * 0.45);
      let metalPhase = 0;
      const lengthSamples = Math.max(noiseEnv.samples, metalEnv.samples);
      let pos = 0;
      function render(outIndex, count, outL, outR) {
        for (let k = 0; k < count; k++) {
          const gi = pos + k;
          let value = 0;
          if (gi < noiseEnv.samples) {
            const n = noise.white[(noiseOffsetIndex + gi) % noise.length];
            value += bp.process(hp.process(n)) * noiseEnv.next();
          }
          if (gi < metalEnv.samples) {
            metalPhase += metalFreq / sr;
            if (metalPhase >= 1) metalPhase -= Math.floor(metalPhase);
            const ph = metalPhase;
            const tri = ph < 0.5 ? (4 * ph - 1) : (3 - 4 * ph);
            value += metalHp.process(tri) * metalEnv.next();
          }
          const o = outIndex + k;
          outL[o] += value;
          outR[o] += value;
        }
        pos += count;
      }
      return { render: render, lengthSamples: lengthSamples };
    }

    if (sound === 'clap') {
      const decay = clamp(numOr(p.clapDecay, 0.2), 0.06, 1.2);
      const peak = 0.46 * vGain;
      const filter = new Biquad();
      filter.set('bandpass', 1350, 0.85, sr);
      const offset = noiseOffset(item.seed, 37, noise.length);
      const lengthSamples = Math.max(1, Math.ceil((0.05 + decay) * sr));
      const endT = 0.05 + decay;
      let pos = 0;
      function envAt(t) {
        if (t < 0.0085) return peak * 0.85 * Math.pow(0.23 / 0.85, t / 0.0085);
        if (t < 0.011) return peak * 0.23;
        if (t < 0.0195) return peak * Math.pow(0.23, (t - 0.011) / 0.0085);
        if (t < 0.022) return peak * 0.23;
        if (t < 0.0305) return peak * Math.pow(0.23, (t - 0.022) / 0.0085);
        if (t < 0.036) return peak * 0.23;
        if (t < 0.0445) return peak * Math.pow(0.23, (t - 0.036) / 0.0085);
        if (t < 0.05) return peak * 0.23;
        if (t < endT) return peak * 0.62 * Math.pow(0.0001 / (peak * 0.62), (t - 0.05) / decay);
        return 0;
      }
      function render(outIndex, count, outL, outR) {
        for (let k = 0; k < count; k++) {
          const gi = pos + k;
          const t = gi / sr;
          const n = noise.white[(offset + gi) % noise.length];
          const value = filter.process(n) * envAt(t);
          const o = outIndex + k;
          outL[o] += value;
          outR[o] += value;
        }
        pos += count;
      }
      return { render: render, lengthSamples: lengthSamples };
    }

    if (sound === 'tom') {
      const tune = clamp(numOr(p.tomTune, 85), 40, 220);
      const decay = clamp(numOr(p.tomDecay, 0.33), 0.08, 2);
      const env = makeRampExpEnvelope(0.62 * vGain, 0.002, decay, sr);
      const lengthSamples = env.samples;
      let pos = 0;
      let phase = 0;
      function render(outIndex, count, outL, outR) {
        for (let k = 0; k < count; k++) {
          const gi = pos + k;
          const t = gi / sr;
          if (gi >= env.samples) break;
          const f = t < 0.14 ? tune * 1.9 * Math.pow(1 / 1.9, t / 0.14) : tune;
          phase += f / sr;
          if (phase >= 1) phase -= Math.floor(phase);
          const value = sin01(phase) * env.next();
          const o = outIndex + k;
          outL[o] += value;
          outR[o] += value;
        }
        pos += count;
      }
      return { render: render, lengthSamples: lengthSamples };
    }

    if (sound === 'rim') {
      const specs = [
        { freq: 480, wave: 'triangle', peak: 0.36, end: 0.06 },
        { freq: 830, wave: 'square', peak: 0.16, end: 0.035 }
      ];
      const parts = specs.map(function (spec, index) {
        const env = makeRampExpEnvelope(spec.peak * vGain, 0.001, spec.end, sr);
        const bp = new Biquad();
        bp.set('bandpass', spec.freq * 1.15, 4, sr);
        return { env: env, bp: bp, freq: spec.freq, wave: spec.wave, phase: index * 0.25 };
      });
      const lengthSamples = Math.max(parts[0].env.samples, parts[1].env.samples);
      let pos = 0;
      function render(outIndex, count, outL, outR) {
        for (let partIndex = 0; partIndex < parts.length; partIndex++) {
          const part = parts[partIndex];
          for (let k = 0; k < count; k++) {
            const gi = pos + k;
            if (gi >= part.env.samples) break;
            part.phase += part.freq / sr;
            if (part.phase >= 1) part.phase -= Math.floor(part.phase);
            const ph = part.phase;
            let value;
            if (part.wave === 'square') value = ph < 0.5 ? 1 : -1;
            else value = ph < 0.5 ? (4 * ph - 1) : (3 - 4 * ph);
            const v = part.bp.process(value) * part.env.next();
            const o = outIndex + k;
            outL[o] += v;
            outR[o] += v;
          }
        }
        pos += count;
      }
      return { render: render, lengthSamples: lengthSamples };
    }

    if (sound === 'shaker') {
      const decay = clamp(numOr(p.shakerDecay, 0.075), 0.02, 0.6);
      const env = makeRampExpEnvelope(0.16 * vGain, Math.min(0.018, decay * 0.6), decay, sr);
      const bp = new Biquad();
      bp.set('bandpass', 6200, 1.2, sr);
      const offset = noiseOffset(item.seed, 41, noise.length);
      const lengthSamples = env.samples;
      let pos = 0;
      function render(outIndex, count, outL, outR) {
        for (let k = 0; k < count; k++) {
          const gi = pos + k;
          if (gi >= env.samples) break;
          const n = noise.white[(offset + gi) % noise.length];
          const value = bp.process(n) * env.next();
          const o = outIndex + k;
          outL[o] += value;
          outR[o] += value;
        }
        pos += count;
      }
      return { render: render, lengthSamples: lengthSamples };
    }

    if (sound === 'cowbell') {
      const decay = clamp(numOr(p.cowbellDecay, 0.26), 0.05, 1.5);
      const env = makeRampExpEnvelope(0.2 * vGain, 0.002, decay, sr);
      const bp = new Biquad();
      bp.set('bandpass', 900, 1.4, sr);
      const phase = [0.17, 0.43];
      const freqs = [540, 800];
      const lengthSamples = env.samples;
      let pos = 0;
      function render(outIndex, count, outL, outR) {
        for (let k = 0; k < count; k++) {
          const gi = pos + k;
          if (gi >= env.samples) break;
          let sum = 0;
          for (let i = 0; i < 2; i++) {
            phase[i] += freqs[i] / sr;
            if (phase[i] >= 1) phase[i] -= Math.floor(phase[i]);
            sum += phase[i] < 0.5 ? 1 : -1;
          }
          const value = bp.process(sum) * env.next();
          const o = outIndex + k;
          outL[o] += value;
          outR[o] += value;
        }
        pos += count;
      }
      return { render: render, lengthSamples: lengthSamples };
    }

    if (sound === 'crash') {
      const decay = clamp(numOr(p.crashDecay, 1.25), 0.2, 4);
      const noiseEnv = makeRampExpEnvelope(0.22 * vGain, 0.005, decay, sr);
      const hp = new Biquad();
      hp.set('highpass', 3600, 0.5, sr);
      const offset = noiseOffset(item.seed, 43, noise.length);
      const toneEnv = makeRampExpEnvelope(0.018 * vGain, 0.004, decay * 0.8, sr);
      const toneFreq = Math.min(6800, sr * 0.45);
      let tonePhase = 0;
      const lengthSamples = Math.max(noiseEnv.samples, toneEnv.samples);
      let pos = 0;
      function render(outIndex, count, outL, outR) {
        for (let k = 0; k < count; k++) {
          const gi = pos + k;
          let value = 0;
          if (gi < noiseEnv.samples) {
            const n = noise.white[(offset + gi) % noise.length];
            value += hp.process(n) * noiseEnv.next();
          }
          if (gi < toneEnv.samples) {
            tonePhase += toneFreq / sr;
            if (tonePhase >= 1) tonePhase -= Math.floor(tonePhase);
            value += (tonePhase < 0.5 ? 1 : -1) * toneEnv.next();
          }
          const o = outIndex + k;
          outL[o] += value;
          outR[o] += value;
        }
        pos += count;
      }
      return { render: render, lengthSamples: lengthSamples };
    }

    return null;
  }

  // ---------------------------------------------------------------------------
  // Ambient beds: rain, wind, ocean, vinyl, stream, fire, room, riser
  // ---------------------------------------------------------------------------

  function parseAmbientFade(fade, durSec) {
    let inSec, outSec;
    if (Array.isArray(fade)) {
      inSec = numOr(fade[0], 0.5);
      outSec = numOr(fade[1], numOr(fade[0], 0.5));
    } else if (fade && typeof fade === 'object') {
      inSec = numOr(fade.in, 0.5);
      outSec = numOr(fade.out, inSec);
    } else {
      inSec = numOr(fade, 0.9);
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

  function createAmbientVoice(track, item, sampleRate, noise) {
    const ev = item.ev;
    const conf = ev.conf || {};
    const sr = sampleRate;
    const dur = Math.max(0.08, item.durSec);
    const evGain = clamp(numOr(ev.gain, 0.72), 0, 1);
    const fade = parseAmbientFade(ev.fade, dur);
    const layers = [];

    function addLayer(kind, filterSpecs, gain, ampLfo, freqLfo) {
      const table = (kind === 'white' || kind === 'pink' || kind === 'brown' || kind === 'crackle') ? noise[kind] : noise.pink;
      const filters = filterSpecs.map(function (spec) {
        const bq = new Biquad();
        const q = spec.q === undefined ? 1 : spec.q;
        bq.set(spec.type, spec.freq, q, sr);
        return { bq: bq, type: spec.type, freq: spec.freq, q: q };
      });
      const layer = {
        kind: kind,
        table: table,
        offset: noiseOffset(item.seed, layers.length * 11 + 3, table.length),
        index: 0,
        filters: filters,
        gain: gain,
        ampLfo: ampLfo || null,
        freqLfo: freqLfo || null,
        riser: null,
        gainEnd: gain
      };
      layers.push(layer);
      return layer;
    }

    const type = ev.type;
    if (type === 'rain') {
      addLayer('white', [{ type: 'highpass', freq: 950, q: 0.4 }, { type: 'lowpass', freq: 7200, q: 0.5 }], 0.17, { rate: 0.21, depth: 0.12 });
      addLayer('white', [{ type: 'bandpass', freq: 3600, q: 0.8 }], 0.055, { rate: 0.37, depth: 0.35 });
      addLayer('pink', [{ type: 'highpass', freq: 500, q: 0.4 }, { type: 'lowpass', freq: 2800, q: 0.6 }], 0.06, { rate: 0.13, depth: 0.18 });
    } else if (type === 'wind') {
      addLayer('pink', [{ type: 'bandpass', freq: 480, q: 0.9 }], 0.3, { rate: 0.09, depth: 0.3 }, { rate: 0.065, depth: 280, base: 480 });
      addLayer('pink', [{ type: 'bandpass', freq: 1100, q: 1.2 }], 0.1, { rate: 0.17, depth: 0.35 });
      addLayer('white', [{ type: 'bandpass', freq: 2800, q: 2.2 }], 0.025, { rate: 0.23, depth: 0.5 });
    } else if (type === 'ocean') {
      addLayer('pink', [{ type: 'lowpass', freq: 720, q: 0.6 }, { type: 'highpass', freq: 70, q: 0.4 }], 0.34, { rate: 0.085, depth: 0.46 }, { rate: 0.07, depth: 250, base: 720 });
      addLayer('white', [{ type: 'highpass', freq: 2500, q: 0.4 }, { type: 'lowpass', freq: 6500, q: 0.5 }], 0.07, { rate: 0.085, depth: 0.6 });
      addLayer('brown', [{ type: 'lowpass', freq: 220, q: 0.5 }], 0.18, { rate: 0.06, depth: 0.35 });
    } else if (type === 'stream') {
      addLayer('white', [{ type: 'bandpass', freq: 950, q: 0.7 }], 0.17, { rate: 0.9, depth: 0.1 });
      addLayer('white', [{ type: 'bandpass', freq: 2600, q: 0.9 }], 0.085, { rate: 1.3, depth: 0.15 });
      addLayer('pink', [{ type: 'bandpass', freq: 430, q: 0.7 }], 0.08, { rate: 0.6, depth: 0.12 });
    } else if (type === 'vinyl') {
      addLayer('white', [{ type: 'highpass', freq: 2600, q: 0.4 }, { type: 'lowpass', freq: 9000, q: 0.4 }], 0.018, null);
      addLayer('crackle', [{ type: 'highpass', freq: 900, q: 0.4 }], 0.11, null);
      addLayer('pink', [{ type: 'lowpass', freq: 1200, q: 0.5 }], 0.015, null);
    } else if (type === 'fire') {
      addLayer('brown', [{ type: 'lowpass', freq: 1000, q: 0.5 }], 0.38, { rate: 0.18, depth: 0.2 });
      addLayer('crackle', [{ type: 'bandpass', freq: 1900, q: 0.6 }], 0.2, null);
      addLayer('pink', [{ type: 'bandpass', freq: 2600, q: 0.8 }], 0.028, { rate: 0.4, depth: 0.5 });
    } else if (type === 'room') {
      addLayer('brown', [{ type: 'lowpass', freq: 260, q: 0.5 }], 0.28, null);
      addLayer('pink', [{ type: 'lowpass', freq: 900, q: 0.5 }], 0.035, null);
    } else if (type === 'riser') {
      const startFreq = clamp(numOr(conf.startFreq, 260), 50, 6000);
      const endFreq = clamp(numOr(conf.endFreq, 7200), 100, 16000);
      const main = addLayer('white', [{ type: 'bandpass', freq: startFreq, q: 1.25 }], 0.04, null);
      main.gainEnd = 0.38;
      main.riser = { startFreq: startFreq, endFreq: endFreq };
      addLayer('white', [{ type: 'highpass', freq: 5200, q: 0.5 }], 0.09, { rate: 0.9, depth: 0.3 });
    } else {
      addLayer('pink', [{ type: 'bandpass', freq: 500, q: 0.7 }], 0.24, null);
    }

    const lengthSamples = Math.max(1, Math.ceil((dur + 0.08) * sr));
    let pos = 0;

    function fadeValue(t) {
      if (t < fade.inSec) return 0.0001 + (evGain - 0.0001) * (t / fade.inSec);
      const outStart = dur - fade.outSec;
      if (t > outStart) {
        if (t >= dur) return 0;
        const remain = (dur - t) / fade.outSec;
        return 0.0001 + (evGain - 0.0001) * remain;
      }
      return evGain;
    }

    function updateFilters(t) {
      for (let l = 0; l < layers.length; l++) {
        const layer = layers[l];
        if (layer.riser) {
          const progression = Math.min(1, t / dur);
          const freq = layer.riser.startFreq * Math.pow(layer.riser.endFreq / layer.riser.startFreq, progression);
          const f = layer.filters[0];
          f.bq.set(f.type, freq, f.q, sr);
        }
        if (layer.freqLfo) {
          const f = layer.filters[layer.filters.length - 1];
          const lfo = layer.freqLfo;
          f.bq.set(f.type, lfo.base + lfo.depth * sinCycles(lfo.rate * t), f.q, sr);
        }
      }
    }

    function render(outIndex, count, outL, outR) {
      updateFilters(pos / sr);
      for (let k = 0; k < count; k++) {
        const gi = pos + k;
        const t = gi / sr;
        if (t >= dur) continue;
        let sum = 0;
        for (let l = 0; l < layers.length; l++) {
          const layer = layers[l];
          let sample = layer.table[(layer.offset + layer.index) % layer.table.length];
          layer.index++;
          for (let f = 0; f < layer.filters.length; f++) sample = layer.filters[f].bq.process(sample);
          let gain;
          if (layer.riser) {
            const progression = Math.min(1, t / dur);
            gain = layer.gain + (layer.gainEnd - layer.gain) * progression;
          } else if (layer.ampLfo) {
            gain = layer.gain + layer.gain * layer.ampLfo.depth * sinCycles(layer.ampLfo.rate * t);
          } else {
            gain = layer.gain;
          }
          sum += sample * gain;
        }
        const value = sum * fadeValue(t);
        const o = outIndex + k;
        outL[o] += value;
        outR[o] += value;
      }
      pos += count;
    }
    return { render: render, lengthSamples: lengthSamples };
  }

  // ---------------------------------------------------------------------------
  // Voice factory dispatch
  // ---------------------------------------------------------------------------

  function createVoice(track, item, sampleRate, noise) {
    if (track.engine === 'ambient') {
      if (item.isAmbient) return createAmbientVoice(track, item, sampleRate, noise);
      return null;
    }
    if (track.engine === 'drumkit') {
      if (item.kind !== 'drum') return null;
      return createDrumVoice(track, item, sampleRate, noise);
    }
    if (item.kind !== 'note') return null;
    if (FM_ENGINES[track.engine]) return createFMVoice(track, item, sampleRate, noise);
    if (track.engine === 'piano') return createPianoVoice(track, item, sampleRate, noise);
    if (track.engine === 'pluck') return createPluckVoice(track, item, sampleRate, noise);
    if (track.engine === 'organ') return createOrganVoice(track, item, sampleRate, noise);
    if (SUBTRACTIVE_ENGINES[track.engine]) return createSubtractiveVoice(track, item, sampleRate, noise);
    return null;
  }

  // ---------------------------------------------------------------------------
  // Shared effects: algorithmic stereo reverb, ping-pong dotted-8th delay
  // ---------------------------------------------------------------------------

  function Allpass(sampleRate, delaySeconds, gain) {
    this.length = Math.max(1, Math.round(delaySeconds * sampleRate));
    this.buffer = new Float64Array(this.length);
    this.index = 0;
    this.gain = gain;
  }

  Allpass.prototype.process = function (x) {
    const delayed = this.buffer[this.index];
    const out = -x + delayed;
    this.buffer[this.index] = x + delayed * this.gain;
    this.index++;
    if (this.index >= this.length) this.index = 0;
    return out;
  };

  /**
   * 8-line feedback delay network reverb. It approximates the browser engine's
   * 2.7 s unit-energy noise impulse convolved with stereo decorrelation, without
   * any long convolution. Input goes through Schroeder allpasses, a unitary
   * Hadamard feedback matrix, per-loop damping and output HP/LP filters.
   */
  function Reverb(sampleRate, rt60Seconds, dampingHz) {
    this.sr = sampleRate;
    this.rt60 = clamp(finiteOr(rt60Seconds, DEFAULT_REVERB_SECONDS), 0.3, 12);
    const seconds = [0.0375, 0.0431, 0.0479, 0.0533, 0.0597, 0.0671, 0.0739, 0.0833];
    this.buffers = [];
    this.indices = new Int32Array(seconds.length);
    this.feedback = new Float64Array(seconds.length);
    this.dampState = new Float64Array(seconds.length);
    let feedbackSum = 0;
    for (let i = 0; i < seconds.length; i++) {
      const len = Math.max(8, Math.round(seconds[i] * sampleRate));
      this.buffers.push(new Float64Array(len));
      const g = Math.pow(10, -3 * seconds[i] / this.rt60);
      this.feedback[i] = g;
      feedbackSum += g;
    }
    const avgG = feedbackSum / seconds.length;
    this.injection = Math.sqrt(Math.max(0.05, 1 - avgG * avgG));
    const dampCut = clamp(finiteOr(dampingHz, 6000), 1000, 16000);
    this.dampCoef = 1 - Math.exp(-TWO_PI * dampCut / sampleRate);
    this.apL = [new Allpass(sampleRate, 0.0077, 0.5), new Allpass(sampleRate, 0.0126, 0.5)];
    this.apR = [new Allpass(sampleRate, 0.0081, 0.5), new Allpass(sampleRate, 0.0133, 0.5)];
    this.hpL = new Biquad(); this.hpL.set('highpass', 110, 0.4, sampleRate);
    this.hpR = new Biquad(); this.hpR.set('highpass', 110, 0.4, sampleRate);
    this.lpL = new Biquad(); this.lpL.set('lowpass', 9000, 0.4, sampleRate);
    this.lpR = new Biquad(); this.lpR.set('lowpass', 9000, 0.4, sampleRate);
  }

  Reverb.prototype.process = function (inL, inR, count, outL, outR) {
    const bufs = this.buffers;
    const idx = this.indices;
    const g = this.feedback;
    const damp = this.dampState;
    const dampCoef = this.dampCoef;
    const inj = this.injection;
    const k = 0.35355339059327373;
    const apL = this.apL, apR = this.apR;
    for (let i = 0; i < count; i++) {
      let xL = inL[i];
      let xR = inR[i];
      for (let a = 0; a < apL.length; a++) xL = apL[a].process(xL);
      for (let a = 0; a < apR.length; a++) xR = apR[a].process(xR);
      const y0 = bufs[0][idx[0]], y1 = bufs[1][idx[1]], y2 = bufs[2][idx[2]], y3 = bufs[3][idx[3]];
      const y4 = bufs[4][idx[4]], y5 = bufs[5][idx[5]], y6 = bufs[6][idx[6]], y7 = bufs[7][idx[7]];
      damp[0] += dampCoef * (y0 - damp[0]); const v0 = damp[0] * g[0];
      damp[1] += dampCoef * (y1 - damp[1]); const v1 = damp[1] * g[1];
      damp[2] += dampCoef * (y2 - damp[2]); const v2 = damp[2] * g[2];
      damp[3] += dampCoef * (y3 - damp[3]); const v3 = damp[3] * g[3];
      damp[4] += dampCoef * (y4 - damp[4]); const v4 = damp[4] * g[4];
      damp[5] += dampCoef * (y5 - damp[5]); const v5 = damp[5] * g[5];
      damp[6] += dampCoef * (y6 - damp[6]); const v6 = damp[6] * g[6];
      damp[7] += dampCoef * (y7 - damp[7]); const v7 = damp[7] * g[7];
      // Fast Walsh-Hadamard transform of the feedback vector.
      const a0 = v0 + v1, a1 = v0 - v1, a2 = v2 + v3, a3 = v2 - v3;
      const a4 = v4 + v5, a5 = v4 - v5, a6 = v6 + v7, a7 = v6 - v7;
      const b0 = a0 + a2, b1 = a1 + a3, b2 = a0 - a2, b3 = a1 - a3;
      const b4 = a4 + a6, b5 = a5 + a7, b6 = a4 - a6, b7 = a5 - a7;
      const inL2 = xL * inj;
      const inR2 = xR * inj;
      bufs[0][idx[0]] = inL2 + (b0 + b4) * k; idx[0]++; if (idx[0] >= bufs[0].length) idx[0] = 0;
      bufs[1][idx[1]] = inR2 + (b1 + b5) * k; idx[1]++; if (idx[1] >= bufs[1].length) idx[1] = 0;
      bufs[2][idx[2]] = inL2 + (b2 + b6) * k; idx[2]++; if (idx[2] >= bufs[2].length) idx[2] = 0;
      bufs[3][idx[3]] = inR2 + (b3 + b7) * k; idx[3]++; if (idx[3] >= bufs[3].length) idx[3] = 0;
      bufs[4][idx[4]] = inL2 + (b0 - b4) * k; idx[4]++; if (idx[4] >= bufs[4].length) idx[4] = 0;
      bufs[5][idx[5]] = inR2 + (b1 - b5) * k; idx[5]++; if (idx[5] >= bufs[5].length) idx[5] = 0;
      bufs[6][idx[6]] = inL2 + (b2 - b6) * k; idx[6]++; if (idx[6] >= bufs[6].length) idx[6] = 0;
      bufs[7][idx[7]] = inR2 + (b3 - b7) * k; idx[7]++; if (idx[7] >= bufs[7].length) idx[7] = 0;
      const wetL = (v0 - v1 + v2 - v3 + v4 - v5 + v6 - v7) * k;
      const wetR = (v0 + v1 - v2 - v3 + v4 + v5 - v6 - v7) * k;
      outL[i] = this.lpL.process(this.hpL.process(wetL));
      outR[i] = this.lpR.process(this.hpR.process(wetR));
    }
  };

  function Delay(sampleRate, delaySeconds) {
    this.length = Math.max(1, Math.round(delaySeconds * sampleRate));
    this.bufL = new Float64Array(this.length);
    this.bufR = new Float64Array(this.length);
    this.index = 0;
    this.tone = new Biquad();
    this.tone.set('lowpass', 4300, 0.4, sampleRate);
    const leftPan = panGains(-0.42);
    const rightPan = panGains(0.42);
    this.leftOutL = 0.72 * leftPan.l;
    this.leftOutR = 0.72 * leftPan.r;
    this.rightOutL = 0.62 * rightPan.l;
    this.rightOutR = 0.62 * rightPan.r;
  }

  Delay.prototype.process = function (busL, busR, count, outL, outR) {
    for (let i = 0; i < count; i++) {
      const lOut = this.bufL[this.index];
      const rOut = this.bufR[this.index];
      const feedback = this.tone.process(rOut) * 0.34;
      this.bufL[this.index] = busL[i] + feedback;
      this.bufR[this.index] = lOut;
      outL[i] = lOut * this.leftOutL + rOut * this.rightOutL;
      outR[i] = lOut * this.leftOutR + rOut * this.rightOutR;
      this.index++;
      if (this.index >= this.length) this.index = 0;
    }
  };

  function Compressor(sampleRate) {
    this.sr = sampleRate;
    this.thresholdDb = -13;
    this.kneeDb = 16;
    this.ratio = 2.6;
    this.attack = 0.012;
    this.release = 0.24;
    this.gain = 1;
    this.prevGain = 1;
  }

  Compressor.prototype.processBlock = function (left, right, count) {
    let sum = 0;
    for (let i = 0; i < count; i++) sum += left[i] * left[i] + right[i] * right[i];
    const level = Math.sqrt(sum / (2 * count));
    const levelDb = 20 * Math.log10(Math.max(level, 1e-12));
    const over = levelDb - this.thresholdDb;
    let reduction = 0;
    if (over > -this.kneeDb / 2) {
      if (over < this.kneeDb / 2) reduction = (1 - 1 / this.ratio) * (over + this.kneeDb / 2) * (over + this.kneeDb / 2) / (2 * this.kneeDb);
      else reduction = (1 - 1 / this.ratio) * over;
    }
    const target = Math.pow(10, -reduction / 20);
    const dt = count / this.sr;
    const coeff = target < this.gain ? 1 - Math.exp(-dt / this.attack) : 1 - Math.exp(-dt / this.release);
    this.gain += (target - this.gain) * coeff;
    const g0 = this.prevGain;
    const g1 = this.gain;
    for (let i = 0; i < count; i++) {
      const g = g0 + (g1 - g0) * ((i + 1) / count);
      left[i] *= g;
      right[i] *= g;
    }
    this.prevGain = this.gain;
  };

  function Limiter(sampleRate) {
    this.sr = sampleRate;
    this.threshold = Math.pow(10, -1.2 / 20);
    this.slope = 1 - 1 / 20;
    this.gain = 1;
    this.attackCoeff = 1 - Math.exp(-1 / (0.0015 * sampleRate));
    this.releaseCoeff = 1 - Math.exp(-1 / (0.1 * sampleRate));
  }

  Limiter.prototype.processBlock = function (left, right, count) {
    let gain = this.gain;
    const threshold = this.threshold;
    const slope = this.slope;
    const attack = this.attackCoeff;
    const release = this.releaseCoeff;
    for (let i = 0; i < count; i++) {
      const a = Math.abs(left[i]);
      const b = Math.abs(right[i]);
      const peak = a > b ? a : b;
      // A hard-knee ceiling is within a fraction of a dB of the browser's
      // ratio-20 limiter and avoids an expensive per-sample pow().
      let target = 1;
      if (peak > threshold) target = threshold / peak;
      gain += (target - gain) * (target < gain ? attack : release);
      left[i] *= gain;
      right[i] *= gain;
    }
    this.gain = gain;
  };

  // ---------------------------------------------------------------------------
  // Score / option validation and mix-state normalization
  // ---------------------------------------------------------------------------

  function parseBits(value) {
    const bits = Number(value);
    if (bits !== 16 && bits !== 24) throw new Error('WAV bit depth must be 16 or 24');
    return bits;
  }

  function parseNormalizeOption(value) {
    if (value === undefined || value === null || value === false) return 0;
    if (value === true) return DEFAULT_NORMALIZE_PEAK;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) throw new Error('normalize must be false, true, or a target peak between 0 and 1');
    return clamp(n, 0.01, 1);
  }

  function validateScore(score) {
    if (!score || typeof score !== 'object') throw new Error('A compiled Rhylead score object is required');
    if (!Array.isArray(score.tracks)) throw new Error('Score is missing a tracks array');
    const bpm = Number(score.bpm);
    if (!Number.isFinite(bpm) || bpm <= 0) throw new Error('Score bpm must be a positive number');
    for (let i = 0; i < score.tracks.length; i++) {
      const track = score.tracks[i];
      if (!track || typeof track !== 'object') throw new Error('Score track ' + i + ' is not an object');
      const engine = track.engine || track.instrument;
      if (INSTRUMENT_ENGINES.indexOf(engine) === -1) {
        throw new Error('Unsupported instrument engine "' + engine + '" on track "' + (track.name || track.id || i) + '"');
      }
      if (track.notes !== undefined && !Array.isArray(track.notes)) throw new Error('Track "' + (track.name || track.id) + '" has an invalid notes list');
      if (track.ambient !== undefined && !Array.isArray(track.ambient)) throw new Error('Track "' + (track.name || track.id) + '" has an invalid ambient list');
    }
    return score;
  }

  function deriveTotalBeats(score) {
    let end = 0;
    const tracks = score.tracks || [];
    for (let ti = 0; ti < tracks.length; ti++) {
      const track = tracks[ti];
      const notes = track.notes || [];
      for (let i = 0; i < notes.length; i++) {
        const ev = notes[i];
        if (!ev || !Number.isFinite(Number(ev.start))) continue;
        const dur = Number(ev.dur);
        const e = Number(ev.start) + (Number.isFinite(dur) ? dur : 0);
        if (e > end) end = e;
      }
      const ambient = track.ambient || [];
      for (let i = 0; i < ambient.length; i++) {
        const ev = ambient[i];
        if (!ev || !Number.isFinite(Number(ev.start))) continue;
        const dur = ev.dur === null || ev.dur === undefined ? 0 : Number(ev.dur);
        const e = Number(ev.start) + (Number.isFinite(dur) ? dur : 0);
        if (e > end) end = e;
      }
      const automations = track.automations || [];
      for (let a = 0; a < automations.length; a++) {
        const points = automations[a] && automations[a].points;
        if (Array.isArray(points) && points.length) {
          const last = Number(points[points.length - 1][0]);
          if (Number.isFinite(last) && last > end) end = last;
        }
      }
    }
    return end > 0 ? end : 1;
  }

  function normalizeChannelState(track, entry) {
    const o = track.opts || {};
    const base = {
      gain: clamp(finiteOr(o.gain, 0.8), 0, 2),
      pan: clamp(finiteOr(o.pan, 0), -1, 1),
      reverb: clamp(finiteOr(o.reverb, 0.2), 0, 1),
      delay: clamp(finiteOr(o.delay, 0.1), 0, 1),
      drive: clamp(finiteOr(o.drive, 0), 0, 1),
      mute: !!o.muted,
      solo: false
    };
    if (!entry || typeof entry !== 'object') return base;
    return {
      gain: clamp(finiteOr(entry.gain, base.gain), 0, 2),
      pan: clamp(finiteOr(entry.pan, base.pan), -1, 1),
      reverb: clamp(finiteOr(entry.reverb, base.reverb), 0, 1),
      delay: clamp(finiteOr(entry.delay, base.delay), 0, 1),
      drive: clamp(finiteOr(entry.drive, base.drive), 0, 1),
      mute: entry.mute === true,
      solo: entry.solo === true
    };
  }

  function normalizeAutomation(track) {
    const out = {};
    const list = Array.isArray(track.automations) ? track.automations : [];
    for (let i = 0; i < list.length; i++) {
      const auto = list[i];
      if (!auto) continue;
      const param = String(auto.param || '').trim().toLowerCase();
      if (param !== 'volume' && param !== 'pan' && param !== 'reverb' && param !== 'delay' && param !== 'filter') continue;
      const points = [];
      const source = Array.isArray(auto.points) ? auto.points : [];
      for (let p = 0; p < source.length; p++) {
        const point = source[p];
        if (!point) continue;
        const beat = Number(Array.isArray(point) ? point[0] : point.beat);
        const value = Number(Array.isArray(point) ? point[1] : point.value);
        if (!Number.isFinite(beat) || !Number.isFinite(value)) continue;
        points.push([Math.max(0, beat), value]);
      }
      if (!points.length) continue;
      points.sort(function (a, b) { return a[0] - b[0]; });
      const curve = auto.curve === 'step' ? 'step' : 'linear';
      out[param] = { points: points, curve: curve };
    }
    return out;
  }

  function automationValueAt(points, beat, curve) {
    if (!points || !points.length) return 0;
    if (beat <= points[0][0]) return points[0][1];
    const last = points[points.length - 1];
    if (beat >= last[0]) return last[1];
    let i = 0;
    while (i < points.length - 1 && points[i + 1][0] <= beat) i++;
    if (curve === 'step') return points[i][1];
    const a = points[i];
    const b = points[i + 1] || a;
    if (b[0] === a[0]) return b[1];
    const t = (beat - a[0]) / (b[0] - a[0]);
    return a[1] + (b[1] - a[1]) * t;
  }

  function eventSeed(baseSeed, trackIndex, eventIndex) {
    return ((Math.imul((baseSeed >>> 0) + 1, 83492791) ^ Math.imul(trackIndex + 1, 73856093) ^ Math.imul(eventIndex + 1, 19349663)) >>> 0);
  }

  function createTrackEvents(track, trackIndex, plan) {
    const out = [];
    const baseSeed = Math.floor(finiteOr(plan.score.seed, 1)) >>> 0;
    const notes = Array.isArray(track.notes) ? track.notes : [];
    for (let i = 0; i < notes.length; i++) {
      const ev = notes[i];
      if (!ev) continue;
      const kind = ev.kind;
      if (kind !== 'note' && kind !== 'drum') continue;
      const start = Number(ev.start);
      if (!Number.isFinite(start)) continue;
      if (start < plan.fromBeat - 1e-9 || start >= plan.toBeat - 1e-9) continue;
      let dur = Number(ev.dur);
      if (!Number.isFinite(dur) || dur <= 0) dur = kind === 'drum' ? 0.25 : 1;
      const endBeat = Math.min(start + dur, plan.toBeat);
      if (!(endBeat > start)) continue;
      const startTime = plan.leadSeconds + (start - plan.fromBeat) * plan.beatSec;
      const startSample = Math.round(startTime * plan.sampleRate);
      if (startSample < 0 || startSample >= plan.lengthSamples) continue;
      out.push({
        kind: kind,
        isAmbient: false,
        ev: ev,
        eventIndex: i,
        startSample: startSample,
        durSec: Math.max(0.005, (endBeat - start) * plan.beatSec),
        seed: eventSeed(baseSeed, trackIndex, i)
      });
    }
    const ambient = Array.isArray(track.ambient) ? track.ambient : [];
    for (let i = 0; i < ambient.length; i++) {
      const ev = ambient[i];
      if (!ev) continue;
      const start = Number(ev.start);
      if (!Number.isFinite(start)) continue;
      if (start < plan.fromBeat - 1e-9 || start >= plan.toBeat - 1e-9) continue;
      let dur = ev.dur === null || ev.dur === undefined ? NaN : Number(ev.dur);
      if (!Number.isFinite(dur) || dur <= 0) dur = plan.toBeat - start;
      const endBeat = Math.min(start + dur, plan.toBeat);
      if (!(endBeat > start)) continue;
      const startTime = plan.leadSeconds + (start - plan.fromBeat) * plan.beatSec;
      const startSample = Math.round(startTime * plan.sampleRate);
      if (startSample < 0 || startSample >= plan.lengthSamples) continue;
      out.push({
        kind: 'ambient',
        isAmbient: true,
        ev: ev,
        eventIndex: i,
        startSample: startSample,
        durSec: Math.max(0.005, (endBeat - start) * plan.beatSec),
        seed: eventSeed(baseSeed, trackIndex, i + 1000003)
      });
    }
    out.sort(function (a, b) {
      if (a.startSample !== b.startSample) return a.startSample - b.startSample;
      if (a.isAmbient !== b.isAmbient) return a.isAmbient ? 1 : -1;
      return a.eventIndex - b.eventIndex;
    });
    return out;
  }

  function createPlan(score, options) {
    const core = ensureCore();
    ensureSynth();
    validateScore(score);
    const opts = options || {};

    // Options shared by renderScore, renderStems and renderWavBuffer.
    if (opts.bits !== undefined) parseBits(opts.bits);
    const sampleRateInput = Number(opts.sampleRate === undefined ? DEFAULT_SAMPLE_RATE : opts.sampleRate);
    const sampleRate = sampleRateInput === sampleRateInput && Number.isFinite(sampleRateInput)
      ? clamp(Math.round(sampleRateInput), MIN_SAMPLE_RATE, MAX_SAMPLE_RATE)
      : DEFAULT_SAMPLE_RATE;
    const bpm = Number(score.bpm);
    const beatSec = 60 / bpm;
    const totalBeats = Number(score.totalBeats) > 0 && Number.isFinite(Number(score.totalBeats))
      ? Number(score.totalBeats)
      : deriveTotalBeats(score);
    let fromBeat = opts.fromBeat === undefined ? 0 : Number(opts.fromBeat);
    let toBeat = opts.toBeat === undefined ? totalBeats : Number(opts.toBeat);
    if (!Number.isFinite(fromBeat)) throw new Error('fromBeat must be a finite beat position');
    if (!Number.isFinite(toBeat)) throw new Error('toBeat must be a finite beat position');
    fromBeat = clamp(fromBeat, 0, totalBeats);
    toBeat = clamp(toBeat, fromBeat, totalBeats);
    if (!(toBeat > fromBeat + 1e-9)) {
      throw new Error('The render range is empty (fromBeat ' + fromBeat + ', toBeat ' + toBeat + ', score length ' + totalBeats + ' beats)');
    }
    const leadSeconds = clamp(finiteOr(opts.leadSeconds, DEFAULT_LEAD_SECONDS), 0, MAX_LEAD_SECONDS);
    const tailSeconds = clamp(finiteOr(opts.tailSeconds, DEFAULT_TAIL_SECONDS), 0, MAX_TAIL_SECONDS);
    const requestedSeconds = leadSeconds + (toBeat - fromBeat) * beatSec + tailSeconds;
    const maxSeconds = clamp(finiteOr(opts.maxSeconds, DEFAULT_MAX_RENDER_SECONDS), 1, 3600);
    if (requestedSeconds > maxSeconds) {
      throw new Error('Render would be ' + requestedSeconds.toFixed(1) + ' seconds long, over the ' + maxSeconds.toFixed(0) +
        ' second limit; raise maxSeconds or use fromBeat/toBeat');
    }
    const lengthSamples = Math.max(1, Math.ceil(requestedSeconds * sampleRate));
    const seconds = lengthSamples / sampleRate;

    const mixState = opts.mixState || opts.mix || null;
    const mixChannels = mixState && mixState.channels && typeof mixState.channels === 'object' ? mixState.channels : {};
    const entries = [];
    let anySolo = false;
    for (let i = 0; i < score.tracks.length; i++) {
      const track = score.tracks[i];
      const channel = normalizeChannelState(track, mixChannels[track.id]);
      if (channel.solo) anySolo = true;
      entries.push({ track: track, index: i, channel: channel });
    }
    const master = score.master || {};
    let masterGain = clamp(finiteOr(master.gain, 0.85), 0, 1.5);
    if (mixState && mixState.masterGain !== undefined) masterGain = clamp(finiteOr(mixState.masterGain, masterGain), 0, 1.5);
    const masterReverb = clamp(finiteOr(master.reverb, 0.9), 0, 2);
    const masterDelay = clamp(finiteOr(master.delay, 0.85), 0, 2);
    const masterDrive = clamp(finiteOr(master.drive, 0.08), 0, 1);
    const reverbSeconds = clamp(finiteOr(opts.reverbSeconds, DEFAULT_REVERB_SECONDS), 0.3, 12);
    const delaySeconds = clamp(beatSec * 0.75, 0.06, 1.15);
    const edgeFadeSeconds = clamp(finiteOr(opts.edgeFadeSeconds, DEFAULT_EDGE_FADE_SECONDS), 0, 0.5);
    const normalizeTarget = parseNormalizeOption(opts.normalize);

    const plan = {
      score: score,
      title: String(score.title || ''),
      bpm: bpm,
      beatSec: beatSec,
      totalBeats: totalBeats,
      fromBeat: fromBeat,
      toBeat: toBeat,
      leadSeconds: leadSeconds,
      tailSeconds: tailSeconds,
      requestedSeconds: requestedSeconds,
      lengthSamples: lengthSamples,
      seconds: seconds,
      sampleRate: sampleRate,
      anySolo: anySolo,
      masterGain: masterGain,
      masterReverb: masterReverb,
      masterDelay: masterDelay,
      masterDrive: masterDrive,
      reverbSeconds: reverbSeconds,
      delaySeconds: delaySeconds,
      edgeFadeSeconds: edgeFadeSeconds,
      normalizeTarget: normalizeTarget,
      noise: getNoiseTables(sampleRate),
      tracks: []
    };

    for (let e = 0; e < entries.length; e++) {
      const entry = entries[e];
      const track = entry.track;
      const index = entry.index;
      const engine = track.engine || track.instrument;
      const auto = normalizeAutomation(track);
      const fOpts = (track.opts && track.opts.filter) || {};
      const filterType = String(fOpts.type || 'lowpass').toLowerCase();
      const filterCutoff = clamp(finiteOr(fOpts.cutoff, 20000), 20, 20000);
      const filterQ = clamp(finiteOr(fOpts.q, 0.6), 0.0001, 30);
      const filterDynamic = !!auto.filter;
      const bypassFilter = !filterDynamic && filterType === 'lowpass' && filterCutoff >= 19999.5;
      const plugin = engine === 'ambient' ? {} : synthPlugin({ engine: engine, raw: track });
      const audible = anySolo ? (entry.channel.solo && !entry.channel.mute) : !entry.channel.mute;
      const pt = {
        index: index,
        id: track.id === undefined ? 'track-' + (index + 1) : String(track.id),
        name: track.name === undefined ? 'Track ' + (index + 1) : String(track.name),
        engine: engine,
        label: track.label || engine,
        color: track.color || null,
        raw: track,
        plugin: plugin,
        channel: entry.channel,
        audible: audible,
        automation: auto,
        filter: { type: filterType, cutoff: filterCutoff, q: filterQ, dynamic: filterDynamic, bypass: bypassFilter },
        drive: new DriveShaper(entry.channel.drive),
        events: []
      };
      pt.events = createTrackEvents(track, index, plan);
      plan.tracks.push(pt);
    }
    return plan;
  }

  // ---------------------------------------------------------------------------
  // Offline render loop
  // ---------------------------------------------------------------------------

  function applyEdgeFade(pcm, sampleRate, fadeSeconds) {
    const length = pcm[0].length;
    const fadeSamples = Math.min(Math.floor(fadeSeconds * sampleRate), Math.floor(length / 2));
    if (fadeSamples <= 0) return;
    const left = pcm[0];
    const right = pcm[1];
    for (let i = 0; i < fadeSamples; i++) {
      const env = i / fadeSamples;
      left[i] *= env;
      right[i] *= env;
    }
    for (let i = 0; i < fadeSamples; i++) {
      const env = i / fadeSamples;
      const idx = length - 1 - i;
      left[idx] *= env;
      right[idx] *= env;
    }
  }

  function scalePcm(pcm, targetPeak) {
    let peak = 0;
    const left = pcm[0];
    const right = pcm[1];
    for (let i = 0; i < left.length; i++) {
      const a = Math.abs(left[i]);
      const b = Math.abs(right[i]);
      if (a > peak) peak = a;
      if (b > peak) peak = b;
    }
    if (!(peak > 0) || !(targetPeak > 0)) return peak;
    const scale = targetPeak / peak;
    for (let i = 0; i < left.length; i++) {
      left[i] *= scale;
      right[i] *= scale;
    }
    return peak * scale;
  }

  function computeAudioStats(pcm, sampleRate, extra) {
    const left = pcm[0];
    const right = pcm[1];
    const length = left.length;
    let peak = 0;
    let sum = 0;
    let clipped = 0;
    let nonFinite = 0;
    for (let i = 0; i < length; i++) {
      let l = left[i];
      let r = right[i];
      if (!Number.isFinite(l)) { l = 0; left[i] = 0; nonFinite++; }
      if (!Number.isFinite(r)) { r = 0; right[i] = 0; nonFinite++; }
      const al = Math.abs(l);
      const ar = Math.abs(r);
      if (al > 1) clipped++;
      if (ar > 1) clipped++;
      if (al > peak) peak = al;
      if (ar > peak) peak = ar;
      sum += l * l + r * r;
    }
    const rms = length > 0 ? Math.sqrt(sum / (2 * length)) : 0;
    const stats = {
      samples: length,
      channels: 2,
      sampleRate: sampleRate,
      seconds: length / sampleRate,
      peak: peak,
      rms: rms,
      peakDb: peak > 1e-12 ? 20 * Math.log10(peak) : -120,
      rmsDb: rms > 1e-12 ? 20 * Math.log10(rms) : -120,
      clippedSamples: clipped,
      nonFiniteSamples: nonFinite
    };
    if (extra) {
      for (const key in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, key)) stats[key] = extra[key];
      }
    }
    return stats;
  }

  function processTrackRuntime(rt, dryL, dryR, blockStart, count, plan, includeSends, mixL, mixR, revL, revR, delL, delR) {
    const pt = rt.plan;
    const channel = pt.channel;
    const auto = pt.automation;
    const beatStart = plan.fromBeat + (blockStart / plan.sampleRate - plan.leadSeconds) / plan.beatSec;
    const beatEnd = plan.fromBeat + ((blockStart + count) / plan.sampleRate - plan.leadSeconds) / plan.beatSec;
    const invCount = count > 1 ? 1 / (count - 1) : 0;

    let vol0 = 1, vol1 = 1;
    if (auto.volume) {
      vol0 = automationValueAt(auto.volume.points, beatStart, auto.volume.curve);
      vol1 = auto.volume.curve === 'step' ? vol0 : automationValueAt(auto.volume.points, beatEnd, auto.volume.curve);
    }
    let panAuto0 = 0, panAuto1 = 0;
    if (auto.pan) {
      panAuto0 = automationValueAt(auto.pan.points, beatStart, auto.pan.curve);
      panAuto1 = auto.pan.curve === 'step' ? panAuto0 : automationValueAt(auto.pan.points, beatEnd, auto.pan.curve);
    }
    let reverb0 = 1, reverb1 = 1;
    if (auto.reverb) {
      reverb0 = automationValueAt(auto.reverb.points, beatStart, auto.reverb.curve);
      reverb1 = auto.reverb.curve === 'step' ? reverb0 : automationValueAt(auto.reverb.points, beatEnd, auto.reverb.curve);
    }
    let delay0 = 1, delay1 = 1;
    if (auto.delay) {
      delay0 = automationValueAt(auto.delay.points, beatStart, auto.delay.curve);
      delay1 = auto.delay.curve === 'step' ? delay0 : automationValueAt(auto.delay.points, beatEnd, auto.delay.curve);
    }

    const filterOn = !!rt.filterL;
    if (filterOn && pt.filter.dynamic) {
      const cutoff = clamp(automationValueAt(auto.filter.points, beatStart, auto.filter.curve), 20, 20000);
      rt.filterL.set(pt.filter.type, cutoff, pt.filter.q, plan.sampleRate);
      rt.filterR.set(pt.filter.type, cutoff, pt.filter.q, plan.sampleRate);
    }
    const useSends = includeSends === true;
    const revSend0 = channel.reverb * reverb0 * REVERB_BUS_GAIN;
    const revSend1 = channel.reverb * reverb1 * REVERB_BUS_GAIN;
    const delSend0 = channel.delay * delay0 * DELAY_BUS_GAIN;
    const delSend1 = channel.delay * delay1 * DELAY_BUS_GAIN;
    const gain = channel.gain;
    const pan0 = clamp(channel.pan + panAuto0, -1, 1);
    const pan1 = clamp(channel.pan + panAuto1, -1, 1);
    const branch0 = stereoPanBranch(pan0);
    const branch1 = stereoPanBranch(pan1);
    const crossing = branch0.branch !== branch1.branch;
    const branch = branch0.branch;
    const c0 = branch0.c;
    const s0 = branch0.s;
    const c1 = branch1.c;
    const s1 = branch1.s;
    const drive = pt.drive;
    const filterL = rt.filterL;
    const filterR = rt.filterR;

    for (let i = 0; i < count; i++) {
      const f = i * invCount;
      let l = dryL[i];
      let r = dryR[i];
      if (filterOn) {
        l = filterL.process(l);
        r = filterR.process(r);
      }
      l = drive.process(l);
      r = drive.process(r);
      const volume = gain * (vol0 + (vol1 - vol0) * f);
      l *= volume;
      r *= volume;
      let branchNow, c, s;
      if (crossing) {
        const p = clamp(pan0 + (pan1 - pan0) * f, -1, 1);
        const g = stereoPanBranch(p);
        branchNow = g.branch;
        c = g.c;
        s = g.s;
      } else {
        branchNow = branch;
        c = c0 + (c1 - c0) * f;
        s = s0 + (s1 - s0) * f;
      }
      let outL, outR;
      if (branchNow === 0) {
        outL = l + r * c;
        outR = r * s;
      } else {
        outL = l * c;
        outR = r + l * s;
      }
      mixL[i] += outL;
      mixR[i] += outR;
      if (useSends) {
        const rs = revSend0 + (revSend1 - revSend0) * f;
        if (rs !== 0) {
          revL[i] += outL * rs;
          revR[i] += outR * rs;
        }
        const ds = delSend0 + (delSend1 - delSend0) * f;
        if (ds !== 0) {
          delL[i] += outL * ds;
          delR[i] += outR * ds;
        }
      }
    }
  }

  function renderWithPlan(plan, config, onProgress) {
    ensureCore();
    const cfg = config || {};
    const sr = plan.sampleRate;
    const totalSamples = plan.lengthSamples;
    const blockSize = BLOCK_SIZE;
    const includeSends = cfg.includeSends === true;
    const includeMaster = cfg.includeMaster === true;
    const trackFilter = cfg.trackFilter || null;
    const noise = plan.noise;
    const counters = { voicesCreated: 0, eventsActivated: 0, tracksRendered: 0 };

    const pcmL = new Float32Array(totalSamples);
    const pcmR = new Float32Array(totalSamples);
    const mixL = new Float64Array(blockSize);
    const mixR = new Float64Array(blockSize);
    const dryL = new Float64Array(blockSize);
    const dryR = new Float64Array(blockSize);
    const revL = includeSends ? new Float64Array(blockSize) : null;
    const revR = includeSends ? new Float64Array(blockSize) : null;
    const delL = includeSends ? new Float64Array(blockSize) : null;
    const delR = includeSends ? new Float64Array(blockSize) : null;
    const wetL = includeSends ? new Float64Array(blockSize) : null;
    const wetR = includeSends ? new Float64Array(blockSize) : null;
    const reverb = includeSends ? new Reverb(sr, plan.reverbSeconds) : null;
    const delay = includeSends ? new Delay(sr, plan.delaySeconds) : null;
    const compressor = includeMaster ? new Compressor(sr) : null;
    const limiter = includeMaster ? new Limiter(sr) : null;
    const masterShaper = includeMaster ? new DriveShaper(plan.masterDrive) : null;

    const runtimeTracks = [];
    for (let t = 0; t < plan.tracks.length; t++) {
      const pt = plan.tracks[t];
      if (trackFilter && !trackFilter.has(pt.id)) continue;
      if (!pt.audible) continue;
      let filterL = null;
      let filterR = null;
      if (!pt.filter.bypass) {
        filterL = new Biquad();
        filterR = new Biquad();
        if (!pt.filter.dynamic) {
          filterL.set(pt.filter.type, pt.filter.cutoff, pt.filter.q, sr);
          filterR.set(pt.filter.type, pt.filter.cutoff, pt.filter.q, sr);
        }
      }
      runtimeTracks.push({
        plan: pt,
        events: pt.events,
        cursor: 0,
        voices: [],
        filterL: filterL,
        filterR: filterR
      });
      counters.tracksRendered++;
    }

    const totalBlocks = Math.ceil(totalSamples / blockSize);
    let nextProgress = 0.01;
    if (typeof onProgress === 'function') {
      onProgress({
        phase: 'render', progress: 0, seconds: 0, totalSeconds: plan.seconds,
        block: 0, blocks: totalBlocks, sampleRate: sr, title: plan.title
      });
    }

    for (let blockStart = 0, blockIndex = 0; blockStart < totalSamples; blockStart += blockSize, blockIndex++) {
      const count = Math.min(blockSize, totalSamples - blockStart);
      const blockEnd = blockStart + count;
      mixL.fill(0, 0, count);
      mixR.fill(0, 0, count);
      if (includeSends) {
        revL.fill(0, 0, count);
        revR.fill(0, 0, count);
        delL.fill(0, 0, count);
        delR.fill(0, 0, count);
      }

      for (let t = 0; t < runtimeTracks.length; t++) {
        const rt = runtimeTracks[t];
        const pt = rt.plan;
        // Activate events whose start lies in this block.
        while (rt.cursor < rt.events.length && rt.events[rt.cursor].startSample < blockEnd) {
          const item = rt.events[rt.cursor++];
          const voice = createVoice(pt, item, sr, noise);
          counters.eventsActivated++;
          if (voice) {
            rt.voices.push({
              voice: voice,
              startSample: item.startSample,
              endSample: item.startSample + voice.lengthSamples
            });
            counters.voicesCreated++;
          }
        }
        if (rt.voices.length === 0) continue;
        dryL.fill(0, 0, count);
        dryR.fill(0, 0, count);
        for (let v = 0; v < rt.voices.length; v++) {
          const active = rt.voices[v];
          const a = Math.max(blockStart, active.startSample);
          const b = Math.min(blockEnd, active.endSample);
          if (b > a) active.voice.render(a - blockStart, b - a, dryL, dryR);
        }
        processTrackRuntime(rt, dryL, dryR, blockStart, count, plan, includeSends, mixL, mixR, revL, revR, delL, delR);
        // Drop finished voices.
        let write = 0;
        for (let v = 0; v < rt.voices.length; v++) {
          if (rt.voices[v].endSample > blockEnd) rt.voices[write++] = rt.voices[v];
        }
        rt.voices.length = write;
      }

      if (includeSends) {
        reverb.process(revL, revR, count, wetL, wetR);
        if (plan.masterReverb !== 0) {
          for (let i = 0; i < count; i++) {
            mixL[i] += wetL[i] * plan.masterReverb;
            mixR[i] += wetR[i] * plan.masterReverb;
          }
        }
        delay.process(delL, delR, count, wetL, wetR);
        if (plan.masterDelay !== 0) {
          for (let i = 0; i < count; i++) {
            mixL[i] += wetL[i] * plan.masterDelay;
            mixR[i] += wetR[i] * plan.masterDelay;
          }
        }
      }

      if (includeMaster) {
        for (let i = 0; i < count; i++) {
          mixL[i] = masterShaper.process(mixL[i]);
          mixR[i] = masterShaper.process(mixR[i]);
        }
        compressor.processBlock(mixL, mixR, count);
        limiter.processBlock(mixL, mixR, count);
        const fader = plan.masterGain;
        for (let i = 0; i < count; i++) {
          pcmL[blockStart + i] = mixL[i] * fader;
          pcmR[blockStart + i] = mixR[i] * fader;
        }
      } else {
        for (let i = 0; i < count; i++) {
          pcmL[blockStart + i] = mixL[i];
          pcmR[blockStart + i] = mixR[i];
        }
      }

      if (typeof onProgress === 'function') {
        const progress = blockEnd / totalSamples;
        if (progress >= nextProgress || blockEnd >= totalSamples) {
          nextProgress = Math.floor(progress * 100) / 100 + 0.01;
          onProgress({
            phase: 'render', progress: progress, seconds: blockEnd / sr, totalSeconds: plan.seconds,
            block: blockIndex + 1, blocks: totalBlocks, sampleRate: sr, title: plan.title
          });
        }
      }
    }

    const pcm = [pcmL, pcmR];
    applyEdgeFade(pcm, sr, plan.edgeFadeSeconds);
    return { pcm: pcm, counters: counters };
  }

  function finishResult(plan, raw, extra) {
    const pcm = raw.pcm;
    if (plan.normalizeTarget > 0) scalePcm(pcm, plan.normalizeTarget);
    const stats = computeAudioStats(pcm, plan.sampleRate, Object.assign({
      fromBeat: plan.fromBeat,
      toBeat: plan.toBeat,
      totalBeats: plan.totalBeats,
      leadSeconds: plan.leadSeconds,
      tailSeconds: plan.tailSeconds,
      requestedSeconds: plan.requestedSeconds,
      normalized: plan.normalizeTarget > 0 ? plan.normalizeTarget : false,
      soloActive: plan.anySolo,
      tracks: plan.tracks.length,
      audibleTracks: plan.tracks.filter(function (t) { return t.audible; }).length,
      eventsActivated: raw.counters.eventsActivated,
      voicesCreated: raw.counters.voicesCreated,
      tracksRendered: raw.counters.tracksRendered,
      reverbSeconds: plan.reverbSeconds
    }, extra || {}));
    return {
      sampleRate: plan.sampleRate,
      seconds: stats.seconds,
      channels: 2,
      pcm: pcm,
      peak: stats.peak,
      stats: stats
    };
  }

  // ---------------------------------------------------------------------------
  // Public render API
  // ---------------------------------------------------------------------------

  /**
   * Render a compiled score to stereo floating-point PCM.
   * @param {object} score compiled Rhylead score
   * @param {object} [options]
   * @returns {{sampleRate:number, seconds:number, channels:number, pcm:Float32Array[],
   *            peak:number, stats:object}}
   */
  function renderScore(score, options) {
    ensureCore();
    ensureSynth();
    const opts = options || {};
    const plan = createPlan(score, opts);
    const progress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    const raw = renderWithPlan(plan, { includeSends: true, includeMaster: true }, progress);
    return finishResult(plan, raw);
  }

  /**
   * Compile score source code and render it in one step.
   */
  function renderSource(code, options) {
    if (typeof code !== 'string') throw new Error('renderSource expects score source code as a string');
    const compiler = ensureCompiler();
    const score = compiler.compileSource(code);
    return renderScore(score, options);
  }

  /**
   * Render per-track stems. By default stems are post-fader track signals
   * (track filter, drive, gain, pan, automation, mute/solo) without the shared
   * reverb/delay sends or the master chain. With { mode: 'full' } every stem is
   * rendered through its own copy of the full chain so it includes the shared
   * effects and master dynamics.
   *
   * @returns {{sampleRate:number, seconds:number, channels:number, mode:string,
   *            stems:object[], peak:number, stats:object}}
   */
  function renderStems(score, options) {
    ensureCore();
    ensureSynth();
    const opts = options || {};
    const plan = createPlan(score, opts);
    const mode = opts.mode === 'full' || opts.mode === 'wet' ? 'full' : 'dry';
    const onlyAudible = opts.onlyAudible === true || opts.omitInaudible === true;
    const wantWav = opts.wav === true || opts.format === 'wav';
    const bits = opts.bits === undefined ? 16 : parseBits(opts.bits);
    const userProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    const included = plan.tracks.filter(function (pt) { return !onlyAudible || pt.audible; });
    const total = included.length;
    const stems = [];
    let aggregatePeak = 0;
    let aggregateEnergy = 0;
    let totalVoices = 0;
    let totalEvents = 0;
    let audibleCount = 0;

    for (let s = 0; s < included.length; s++) {
      const pt = included[s];
      let pcm;
      let counters;
      if (!pt.audible) {
        pcm = [new Float32Array(plan.lengthSamples), new Float32Array(plan.lengthSamples)];
        counters = { voicesCreated: 0, eventsActivated: 0, tracksRendered: 0 };
        applyEdgeFade(pcm, plan.sampleRate, plan.edgeFadeSeconds);
        if (userProgress) {
          userProgress({
            phase: 'stems', progress: (s + 1) / total, overallProgress: (s + 1) / total,
            stemProgress: 1, stemIndex: s, stemCount: total, trackId: pt.id, trackName: pt.name,
            audible: false, sampleRate: plan.sampleRate, title: plan.title
          });
        }
      } else {
        audibleCount++;
        const wrapped = userProgress ? function (info) {
          const n = s + (total > 0 ? info.progress : 0);
          userProgress(Object.assign({}, info, {
            phase: 'stems',
            progress: total > 0 ? n / total : 0,
            overallProgress: total > 0 ? n / total : 0,
            stemProgress: info.progress,
            stemIndex: s,
            stemCount: total,
            trackId: pt.id,
            trackName: pt.name,
            audible: true,
            title: plan.title
          }));
        } : null;
        const raw = renderWithPlan(plan, {
          trackFilter: new Set([pt.id]),
          includeSends: mode === 'full',
          includeMaster: mode === 'full'
        }, wrapped);
        pcm = raw.pcm;
        counters = raw.counters;
      }
      if (plan.normalizeTarget > 0) scalePcm(pcm, plan.normalizeTarget);
      const stats = computeAudioStats(pcm, plan.sampleRate);
      const stem = {
        id: pt.id,
        name: pt.name,
        index: pt.index,
        order: pt.index,
        engine: pt.engine,
        instrument: pt.engine,
        label: pt.label,
        audible: pt.audible,
        muted: pt.channel.mute,
        solo: pt.channel.solo,
        channel: {
          gain: pt.channel.gain,
          pan: pt.channel.pan,
          reverb: pt.channel.reverb,
          delay: pt.channel.delay,
          drive: pt.channel.drive
        },
        sampleRate: plan.sampleRate,
        seconds: stats.seconds,
        channels: 2,
        peak: stats.peak,
        rms: stats.rms,
        pcm: pcm,
        voicesCreated: counters.voicesCreated,
        eventsActivated: counters.eventsActivated
      };
      if (wantWav) stem.wav = encodeWav(pcm, plan.sampleRate, { bits: bits });
      stems.push(stem);
      if (stats.peak > aggregatePeak) aggregatePeak = stats.peak;
      aggregateEnergy += stats.rms * stats.rms;
      totalVoices += counters.voicesCreated;
      totalEvents += counters.eventsActivated;
    }

    return {
      sampleRate: plan.sampleRate,
      seconds: plan.seconds,
      channels: 2,
      mode: mode,
      stems: stems,
      peak: aggregatePeak,
      stats: {
        samples: plan.lengthSamples,
        sampleRate: plan.sampleRate,
        seconds: plan.seconds,
        stems: stems.length,
        audibleStems: audibleCount,
        mode: mode,
        normalized: plan.normalizeTarget > 0 ? plan.normalizeTarget : false,
        peak: aggregatePeak,
        stemRmsAverage: stems.length ? Math.sqrt(aggregateEnergy / stems.length) : 0,
        voicesCreated: totalVoices,
        eventsActivated: totalEvents,
        soloActive: plan.anySolo,
        fromBeat: plan.fromBeat,
        toBeat: plan.toBeat,
        totalBeats: plan.totalBeats
      }
    };
  }

  /**
   * Render directly to a WAV byte array. Accepts a compiled score or raw score
   * source code. options.bits chooses 16 or 24 bit PCM.
   */
  function renderWavBuffer(scoreOrSource, options) {
    const opts = options || {};
    const result = typeof scoreOrSource === 'string'
      ? renderSource(scoreOrSource, opts)
      : renderScore(scoreOrSource, opts);
    const bits = opts.bits === undefined ? 16 : parseBits(opts.bits);
    return encodeWav(result.pcm, result.sampleRate, { bits: bits });
  }

  /**
   * Encode PCM as a RIFF/WAVE file (PCM format 1, 16 or 24 bit, 1 or 2 channels).
   * pcm may be [left, right], a mono Float32Array, or a result from renderScore.
   * options: { bits: 16|24, normalize: false|true|targetPeak }.
   * Samples outside [-1, 1] are clipped; pass normalize for headroom.
   */
  function encodeWav(pcm, sampleRate, options) {
    const opts = options || {};
    const bits = opts.bits === undefined ? 16 : parseBits(opts.bits);
    if (pcm && !Array.isArray(pcm) && typeof pcm === 'object' && pcm.pcm) {
      if (sampleRate === undefined) sampleRate = pcm.sampleRate;
      pcm = pcm.pcm;
    }
    const sr = Math.round(Number(sampleRate));
    if (!Number.isFinite(sr) || sr <= 0) throw new Error('encodeWav: sampleRate must be a positive number');

    let left;
    let right;
    let channels;
    if (Array.isArray(pcm)) {
      if (!pcm.length) throw new Error('encodeWav: pcm must contain at least one channel');
      if (typeof pcm[0] === 'number') {
        left = pcm;
        right = pcm;
        channels = 1;
      } else if (pcm.length >= 2 && pcm[0] && typeof pcm[0].length === 'number') {
        left = pcm[0];
        right = pcm[1];
        channels = 2;
      } else if (pcm[0] && typeof pcm[0].length === 'number') {
        left = pcm[0];
        right = pcm[0];
        channels = 1;
      } else {
        throw new Error('encodeWav: pcm must be [left, right] or a single channel array');
      }
    } else if (pcm && typeof pcm === 'object' && typeof pcm.length === 'number') {
      left = pcm;
      right = pcm;
      channels = 1;
    } else {
      throw new Error('encodeWav: pcm must be [left, right] or a single channel array');
    }
    const length = left.length;
    if (!Number.isFinite(length) || length < 0) throw new Error('encodeWav: invalid pcm length');
    if (right.length !== length) throw new Error('encodeWav: left and right channels must have the same length');

    const normalizeTarget = parseNormalizeOption(opts.normalize);
    const bytesPerSample = bits === 24 ? 3 : 2;
    const dataSize = length * channels * bytesPerSample;
    if (dataSize + 44 > 0xFFFFFFFF) throw new Error('encodeWav: audio is too large for a RIFF file');
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    function writeString(offset, text) {
      for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
    }
    writeString(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeString(8, 'WAVE');
    writeString(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, sr, true);
    view.setUint32(28, sr * channels * bytesPerSample, true);
    view.setUint16(32, channels * bytesPerSample, true);
    view.setUint16(34, bits, true);
    writeString(36, 'data');
    view.setUint32(40, dataSize, true);

    let scale = 1;
    if (normalizeTarget > 0) {
      let peak = 0;
      for (let i = 0; i < length; i++) {
        const l = left[i];
        const r = channels === 2 ? right[i] : 0;
        if (Number.isFinite(l) && Math.abs(l) > peak) peak = Math.abs(l);
        if (Number.isFinite(r) && Math.abs(r) > peak) peak = Math.abs(r);
      }
      if (peak > 0) scale = normalizeTarget / peak;
    }
    let offset = 44;
    const max16 = 32767;
    const max24 = 8388607;
    for (let i = 0; i < length; i++) {
      let l = Number(left[i]);
      let r = channels === 2 ? Number(right[i]) : l;
      if (!Number.isFinite(l)) l = 0;
      if (!Number.isFinite(r)) r = 0;
      l *= scale;
      r *= scale;
      if (bits === 16) {
        let v = Math.round((l < -1 ? -1 : (l > 1 ? 1 : l)) * max16);
        if (v < -32768) v = -32768; else if (v > 32767) v = 32767;
        view.setInt16(offset, v, true);
        offset += 2;
        if (channels === 2) {
          v = Math.round((r < -1 ? -1 : (r > 1 ? 1 : r)) * max16);
          if (v < -32768) v = -32768; else if (v > 32767) v = 32767;
          view.setInt16(offset, v, true);
          offset += 2;
        }
      } else {
        let v = Math.round((l < -1 ? -1 : (l > 1 ? 1 : l)) * max24);
        if (v < -8388608) v = -8388608; else if (v > 8388607) v = 8388607;
        bytes[offset] = v & 255;
        bytes[offset + 1] = (v >> 8) & 255;
        bytes[offset + 2] = (v >> 16) & 255;
        offset += 3;
        if (channels === 2) {
          v = Math.round((r < -1 ? -1 : (r > 1 ? 1 : r)) * max24);
          if (v < -8388608) v = -8388608; else if (v > 8388607) v = 8388607;
          bytes[offset] = v & 255;
          bytes[offset + 1] = (v >> 8) & 255;
          bytes[offset + 2] = (v >> 16) & 255;
          offset += 3;
        }
      }
    }
    return bytes;
  }

  function nodeRequire(name) {
    if (typeof require !== 'function') {
      throw new Error('Rhylead Headless: ' + name + ' access is only available under Node.js');
    }
    try {
      return require(name);
    } catch (err) {
      throw new Error('Rhylead Headless: unable to load the built-in Node.js module "' + name + '"');
    }
  }

  /**
   * Node only. Render (if given a score or source code) and write a WAV file.
   * Returns { path, bytes, sampleRate, seconds, bitDepth, peak }.
   */
  function writeWav(scoreOrResult, filePath, options) {
    if (typeof filePath !== 'string' || !filePath) throw new Error('writeWav requires a file path');
    const fs = nodeRequire('fs');
    const path = nodeRequire('path');
    const opts = options || {};
    const bits = opts.bits === undefined ? 16 : parseBits(opts.bits);
    let result;
    let alreadyRendered = false;
    if (isRenderResult(scoreOrResult)) {
      result = scoreOrResult;
      alreadyRendered = true;
    } else if (typeof scoreOrResult === 'string') {
      result = renderSource(scoreOrResult, opts);
    } else {
      result = renderScore(scoreOrResult, opts);
    }
    const encodeOptions = { bits: bits };
    // renderScore/renderSource already applied options.normalize; only an
    // externally supplied result needs normalization at encode time.
    if (alreadyRendered && opts.normalize !== undefined) encodeOptions.normalize = opts.normalize;
    const bytes = encodeWav(result.pcm, result.sampleRate, encodeOptions);
    const resolved = path.resolve(filePath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    return {
      path: resolved,
      bytes: bytes.length,
      sampleRate: result.sampleRate,
      seconds: result.seconds,
      bitDepth: bits,
      peak: result.stats ? result.stats.peak : result.peak
    };
  }

  /**
   * Node only. Alias of writeWav that accepts a compiled score, rendered
   * result or score source code. Writes a WAV file and returns file info.
   */
  function renderToFile(scoreOrSource, filePath, options) {
    return writeWav(scoreOrSource, filePath, options);
  }

  function describeScore(score) {
    ensureCore();
    validateScore(score);
    const bpm = Number(score.bpm);
    const beatSec = 60 / bpm;
    const meter = Core.parseMeter(score.meter || [4, 4]);
    const barBeats = Core.barLength(meter);
    const totalBeats = Number(score.totalBeats) > 0 && Number.isFinite(Number(score.totalBeats))
      ? Number(score.totalBeats)
      : deriveTotalBeats(score);
    const tracks = [];
    const totals = { melodic: 0, drum: 0, ambient: 0, total: 0, automationLanes: 0 };
    const scoreTracks = score.tracks || [];
    for (let ti = 0; ti < scoreTracks.length; ti++) {
      const track = scoreTracks[ti];
      const notes = Array.isArray(track.notes) ? track.notes : [];
      const ambient = Array.isArray(track.ambient) ? track.ambient : [];
      let melodic = 0;
      let drums = 0;
      let firstBeat = Infinity;
      let lastBeat = 0;
      for (let i = 0; i < notes.length; i++) {
        const ev = notes[i];
        if (!ev) continue;
        if (ev.kind === 'drum') drums++; else melodic++;
        const start = Number(ev.start);
        if (Number.isFinite(start)) {
          if (start < firstBeat) firstBeat = start;
          const dur = Number(ev.dur);
          const end = start + (Number.isFinite(dur) ? dur : 0);
          if (end > lastBeat) lastBeat = end;
        }
      }
      for (let i = 0; i < ambient.length; i++) {
        const ev = ambient[i];
        if (!ev) continue;
        const start = Number(ev.start);
        if (Number.isFinite(start)) {
          if (start < firstBeat) firstBeat = start;
          const dur = ev.dur === null || ev.dur === undefined ? 0 : Number(ev.dur);
          const end = start + (Number.isFinite(dur) ? dur : 0);
          if (end > lastBeat) lastBeat = end;
        }
      }
      const lanes = [];
      const automations = Array.isArray(track.automations) ? track.automations : [];
      for (let a = 0; a < automations.length; a++) {
        const auto = automations[a];
        if (!auto) continue;
        const points = [];
        const src = Array.isArray(auto.points) ? auto.points : [];
        for (let p = 0; p < src.length; p++) {
          const point = src[p];
          if (Array.isArray(point)) points.push([Number(point[0]), Number(point[1])]);
          else if (point && typeof point === 'object') points.push([Number(point.beat), Number(point.value)]);
        }
        lanes.push({ param: String(auto.param), curve: auto.curve === 'step' ? 'step' : 'linear', points: points });
        const lastPoint = points.length ? points[points.length - 1][0] : 0;
        if (Number.isFinite(lastPoint) && lastPoint > lastBeat) lastBeat = lastPoint;
      }
      tracks.push({
        index: ti,
        id: track.id,
        name: track.name,
        instrument: track.engine || track.instrument,
        engine: track.engine || track.instrument,
        label: track.label || null,
        family: track.family || null,
        program: track.program === undefined ? null : track.program,
        color: track.color || null,
        opts: Object.assign({}, track.opts || {}),
        events: { melodic: melodic, drum: drums, ambient: ambient.length, total: melodic + drums + ambient.length },
        firstEventBeat: Number.isFinite(firstBeat) ? firstBeat : null,
        lastEventEndBeat: lastBeat,
        automationLanes: lanes,
        automationLaneCount: lanes.length
      });
      totals.melodic += melodic;
      totals.drum += drums;
      totals.ambient += ambient.length;
      totals.total += melodic + drums + ambient.length;
      totals.automationLanes += lanes.length;
    }
    const sections = (score.sections || []).map(function (section) {
      return { name: section.name, start: section.start, end: section.end, color: section.color };
    });
    return {
      ok: true,
      title: score.title || '',
      artist: score.artist || '',
      bpm: bpm,
      meter: meter,
      key: score.key || null,
      swing: score.swing === undefined ? 0 : score.swing,
      seed: score.seed === undefined ? null : score.seed,
      barBeats: barBeats,
      totalBeats: totalBeats,
      bars: Number.isFinite(Number(score.bars)) ? Number(score.bars) : Math.max(1, Math.round(totalBeats / barBeats)),
      durationSeconds: totalBeats * beatSec,
      loop: score.loop || null,
      master: Object.assign({ gain: 0.85, reverb: 0.9, delay: 0.85, drive: 0.08 }, score.master || {}),
      sections: sections,
      warnings: Array.isArray(score.warnings) ? score.warnings.slice() : [],
      logs: Array.isArray(score.logs) ? score.logs.slice() : [],
      trackCount: tracks.length,
      eventCount: totals,
      automationLaneCount: totals.automationLanes,
      tracks: tracks
    };
  }

  function encodeMidi(score, mixState) {
    if (!Midi || typeof Midi.encodeMidi !== 'function') {
      throw new Error('Rhylead Headless requires rhyl-midi.js to encode MIDI');
    }
    return Midi.encodeMidi(score, mixState);
  }

  // ---------------------------------------------------------------------------
  // Module exports
  // ---------------------------------------------------------------------------

  return {
    VERSION: VERSION,
    renderScore: renderScore,
    renderSource: renderSource,
    renderStems: renderStems,
    renderWavBuffer: renderWavBuffer,
    encodeWav: encodeWav,
    writeWav: writeWav,
    renderToFile: renderToFile,
    describeScore: describeScore,
    encodeMidi: encodeMidi,
    DEFAULTS: DEFAULTS,
    DEFAULT_SAMPLE_RATE: DEFAULT_SAMPLE_RATE,
    MIN_SAMPLE_RATE: MIN_SAMPLE_RATE,
    MAX_SAMPLE_RATE: MAX_SAMPLE_RATE,
    BLOCK_SIZE: BLOCK_SIZE,
    SUPPORTED_ENGINES: INSTRUMENT_ENGINES.slice(),
    AMBIENT_TYPES: AMBIENT_TYPES.slice(),
    _internal: {
      Biquad: Biquad,
      DriveShaper: DriveShaper,
      Reverb: Reverb,
      Delay: Delay,
      Compressor: Compressor,
      Limiter: Limiter,
      makeEnvelope: makeEnvelope,
      getNoiseTables: getNoiseTables,
      createPlan: createPlan,
      renderWithPlan: renderWithPlan,
      automationValueAt: automationValueAt,
      computeAudioStats: computeAudioStats
    }
  };
});
