/*!
 * Rhylead Score Compiler — turns a player's code into a scored arrangement.
 *
 * The source is ordinary JavaScript. The compiler exposes a small orchestral
 * API (project / track / note / chord / steps / ambient / automate) and returns
 * a plain-object "score" that both the visualiser and the audio engine consume.
 */
(function (root, factory) {
  const Core = root.RhylCore || (typeof require === 'function' ? require('./rhyl-core.js') : null);
  const api = factory(Core);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.RhylCompiler = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Core) {
  'use strict';

  if (!Core) throw new Error('Rhylead compiler requires rhyl-core.js');

  const COLORS = [
    '#ff8a6b', '#ffd166', '#7de3c6', '#7cc4ff', '#c7a4ff',
    '#ff9fc8', '#a4e06f', '#f6b26b', '#69d3ea', '#e8dcc5',
    '#ff6f91', '#8fd3ff'
  ];
  const MAX_TRACKS = 24;
  const MAX_EVENTS = 40000;

  const INSTRUMENT_DEFS = [
    { id: 'epiano', label: 'Electric Piano', family: 'Keys', program: 4, defaults: { gain: 0.8, pan: 0, reverb: 0.26, delay: 0.1, drive: 0.08 } },
    { id: 'piano', label: 'Piano', family: 'Keys', program: 0, defaults: { gain: 0.82, pan: 0, reverb: 0.28, delay: 0.05, drive: 0 } },
    { id: 'organ', label: 'Organ', family: 'Keys', program: 19, defaults: { gain: 0.7, pan: 0, reverb: 0.25, delay: 0.05, drive: 0.04 } },
    { id: 'pad', label: 'Warm Pad', family: 'Synth', program: 89, defaults: { gain: 0.55, pan: 0, reverb: 0.5, delay: 0.12, drive: 0.04 } },
    { id: 'strings', label: 'Strings', family: 'Ensemble', program: 48, defaults: { gain: 0.58, pan: 0, reverb: 0.48, delay: 0.06, drive: 0.03 } },
    { id: 'choir', label: 'Choir', family: 'Ensemble', program: 52, defaults: { gain: 0.55, pan: 0, reverb: 0.54, delay: 0.08, drive: 0.02 } },
    { id: 'bass', label: 'Bass', family: 'Synth', program: 38, defaults: { gain: 0.82, pan: 0, reverb: 0.07, delay: 0.02, drive: 0.12 } },
    { id: 'lead', label: 'Synth Lead', family: 'Synth', program: 81, defaults: { gain: 0.55, pan: 0, reverb: 0.26, delay: 0.22, drive: 0.1 } },
    { id: 'brass', label: 'Brass', family: 'Wind', program: 61, defaults: { gain: 0.55, pan: 0, reverb: 0.34, delay: 0.06, drive: 0.06 } },
    { id: 'pluck', label: 'Pluck / Guitar', family: 'Strings', program: 24, defaults: { gain: 0.72, pan: 0, reverb: 0.3, delay: 0.16, drive: 0.03 } },
    { id: 'bell', label: 'Bell', family: 'Metal', program: 14, defaults: { gain: 0.5, pan: 0, reverb: 0.55, delay: 0.28, drive: 0 } },
    { id: 'marimba', label: 'Marimba', family: 'Mallet', program: 12, defaults: { gain: 0.66, pan: 0, reverb: 0.28, delay: 0.12, drive: 0.02 } },
    { id: 'kalimba', label: 'Kalimba', family: 'Mallet', program: 108, defaults: { gain: 0.64, pan: 0, reverb: 0.34, delay: 0.15, drive: 0.01 } },
    { id: 'drumkit', label: 'Drum Kit', family: 'Drums', program: 0, defaults: { gain: 0.9, pan: 0, reverb: 0.14, delay: 0.04, drive: 0.1 } },
    { id: 'ambient', label: 'Ambient Bed', family: 'Atmosphere', program: 89, defaults: { gain: 0.72, pan: 0, reverb: 0.34, delay: 0.08, drive: 0 } }
  ];

  const INSTRUMENT_ALIASES = {
    electricpiano: 'epiano', electric: 'epiano', rhodes: 'epiano', ep: 'epiano', keyepiano: 'epiano',
    grand: 'piano', acousticpiano: 'piano', keys: 'piano', keyboard: 'piano',
    warmpad: 'pad', synthpad: 'pad', atmospheric: 'pad', padSynth: 'pad',
    string: 'strings', stringensemble: 'strings', orchestra: 'strings',
    voice: 'choir', vox: 'choir', vocals: 'choir',
    basssynth: 'bass', sub: 'bass', subbass: 'bass', synthbass: 'bass', '808bass': 'bass',
    synthlead: 'lead', saw: 'lead', sawlead: 'lead', squarelead: 'lead',
    horn: 'brass', brasssection: 'brass', trumpet: 'brass',
    guitar: 'pluck', harp: 'pluck', guitarish: 'pluck', koto: 'pluck', pizzicato: 'pluck',
    bells: 'bell', glockenspiel: 'bell', celesta: 'bell',
    mallet: 'marimba', marimbas: 'marimba', xylophone: 'marimba',
    kalimbas: 'kalimba', thumbpiano: 'kalimba',
    drums: 'drumkit', drum: 'drumkit', kit: 'drumkit', drummachine: 'drumkit', percussion: 'drumkit', beat: 'drumkit',
    ambience: 'ambient', atmosphere: 'ambient', field: 'ambient', fieldrecording: 'ambient', foley: 'ambient',
    organ: 'organ',
    '钢琴': 'piano', '电钢琴': 'epiano', '风琴': 'organ', '管风琴': 'organ', '氛围': 'pad', '弦乐': 'strings',
    '合唱': 'choir', '贝斯': 'bass', '低音': 'bass', '主音': 'lead', '合成器主音': 'lead', '铜管': 'brass',
    '吉他': 'pluck', '拨弦': 'pluck', '铃': 'bell', '铃铛': 'bell', '马林巴': 'marimba', '卡林巴': 'kalimba',
    '鼓': 'drumkit', '鼓组': 'drumkit', '打击乐': 'drumkit', '环境音': 'ambient', '环境': 'ambient'
  };

  const AMBIENT_TYPES = ['rain', 'wind', 'ocean', 'vinyl', 'stream', 'fire', 'room', 'riser'];
  const AMBIENT_ALIASES = {
    '雨': 'rain', '雨声': 'rain', '下雨': 'rain', '风': 'wind', '风声': 'wind', '海浪': 'ocean', '海': 'ocean',
    '黑胶': 'vinyl', '黑胶噪声': 'vinyl', 'crackle': 'vinyl', '溪流': 'stream', '小溪': 'stream',
    '篝火': 'fire', '火': 'fire', '房间': 'room', '房间底噪': 'room', 'roomtone': 'room',
    '上升': 'riser', 'rager': 'riser', 'sweep': 'riser'
  };

  const BLOCKED_GLOBALS = [
    'window', 'document', 'globalThis', 'self', 'top', 'parent', 'frames', 'navigator', 'location', 'history',
    'localStorage', 'sessionStorage', 'indexedDB', 'fetch', 'XMLHttpRequest', 'WebSocket', 'Worker',
    'SharedWorker', 'importScripts', 'postMessage', 'alert', 'confirm', 'prompt', 'open', 'close', 'print',
    'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame',
    'Function', 'WebAssembly', 'caches', 'performance', 'process', 'require', 'module', 'exports',
    '__dirname', '__filename'
  ];

  const INSTRUMENT_MAP = {};
  INSTRUMENT_DEFS.forEach(function (def) { INSTRUMENT_MAP[def.id] = def; });

  function normalizeInstrumentKey(value) {
    return String(value == null ? '' : value).trim().toLowerCase().replace(/[\s_-]+/g, '');
  }

  function resolveInstrument(value) {
    const key = normalizeInstrumentKey(value);
    if (!key) return INSTRUMENT_MAP.epiano;
    if (INSTRUMENT_MAP[key]) return INSTRUMENT_MAP[key];
    if (INSTRUMENT_ALIASES[key]) return INSTRUMENT_MAP[INSTRUMENT_ALIASES[key]];
    // Also accept the raw alias map with exact case (for entries like padSynth).
    if (INSTRUMENT_ALIASES[value]) return INSTRUMENT_MAP[INSTRUMENT_ALIASES[value]];
    return null;
  }

  function resolveAmbient(value) {
    const lower = String(value == null ? '' : value).trim().toLowerCase();
    if (AMBIENT_TYPES.indexOf(lower) !== -1) return lower;
    if (AMBIENT_ALIASES[lower]) return AMBIENT_ALIASES[lower];
    if (AMBIENT_ALIASES[value]) return AMBIENT_ALIASES[value];
    return null;
  }

  function normalizeAmbient01(value, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    if (n > 1 && n <= 100) return Core.clamp(n / 100, 0, 1);
    return Core.clamp(n, 0, 1);
  }

  function normalizePercentMultiplier(value, fallback, max) {
    let n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    if (n > 2) n = n / 100;
    return Core.clamp(n, 0, max === undefined ? 2 : max);
  }

  function normalizeGain(value, fallback) {
    let n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    if (n > 2) n = n / 100;
    return Core.clamp(n, 0, 2);
  }

  function normalizePan(value, fallback) {
    if (typeof value === 'string') {
      const t = value.trim().toLowerCase();
      if (t === 'center' || t === 'centre' || t === 'c' || t === 'mid') return 0;
      const m = t.match(/^([lr])\s*(\d+(?:\.\d+)?)$/);
      if (m) {
        const amount = Number(m[2]) / 100;
        return Core.clamp(m[1] === 'l' ? -amount : amount, -1, 1);
      }
      const n = Number(value);
      if (!Number.isFinite(n)) return fallback;
      return Core.clamp(n > 1 ? n / 100 : n, -1, 1);
    }
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Core.clamp(Math.abs(n) > 1 ? n / 100 : n, -1, 1);
  }

  function normalizeVelocity(value, fallback) {
    let n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    if (n > 1 && n <= 127) n = n / 127;
    return Core.clamp(n, 0, 1);
  }

  function normalizeSwing(value) {
    let n = Number(value);
    if (!Number.isFinite(n)) return 0;
    if (n > 1) n = (n - 50) / 100;
    return Core.clamp(n, 0, 0.25);
  }

  function normalizeHumanize(value) {
    if (value == null || value === false) return { time: 0, velocity: 0, specified: false };
    if (typeof value === 'number') {
      const t = Core.clamp(Number(value) || 0, 0, 0.25);
      return { time: t, velocity: Core.clamp(t * 4, 0, 0.2), specified: true };
    }
    if (typeof value === 'object') {
      const t = Core.clamp(Number(value.time) || 0, 0, 0.25);
      const v = Core.clamp(Number(value.velocity) || 0, 0, 0.3);
      return { time: t, velocity: v, specified: true };
    }
    return { time: 0, velocity: 0, specified: true };
  }

  function normalizeFilter(value) {
    if (value == null) return { type: 'lowpass', cutoff: 20000, q: 0.6 };
    if (typeof value === 'number') {
      return { type: 'lowpass', cutoff: Core.clamp(value, 20, 20000), q: 0.6 };
    }
    if (typeof value === 'object') {
      return {
        type: value.type || 'lowpass',
        cutoff: Core.clamp(Number(value.cutoff === undefined ? (value.frequency === undefined ? 20000 : value.frequency) : value.cutoff), 20, 20000),
        q: Core.clamp(Number(value.q === undefined ? (value.resonance === undefined ? 0.6 : value.resonance) : value.q), 0.0001, 30)
      };
    }
    return { type: 'lowpass', cutoff: 20000, q: 0.6 };
  }

  function slugify(name, fallback) {
    let text;
    try {
      text = String(name).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
    } catch (e) {
      text = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    }
    return text || fallback;
  }

  function safeStringify(value) {
    const seen = new WeakSet();
    try {
      return JSON.stringify(value, function (_key, v) {
        if (typeof v === 'object' && v !== null) {
          if (seen.has(v)) return '[Circular]';
          seen.add(v);
        }
        return v;
      });
    } catch (e) {
      try { return String(value); } catch (err) { return '[value]'; }
    }
  }

  function formatLogArg(value) {
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean' || value == null) return String(value);
    if (typeof value === 'function') return '[Function ' + (value.name || 'anonymous') + ']';
    return safeStringify(value);
  }

  function extractSourceLine(err) {
    if (!err || !err.stack) return null;
    const match = String(err.stack).match(/rhylead-score\.js:(\d+):\d+/);
    if (!match) return null;
    const bodyLine = Number(match[1]);
    if (!Number.isFinite(bodyLine)) return null;
    // V8's Function wrapper adds two lines above the body.  The body itself
    // starts with our "use strict" line, so the player's line is n - 2.
    return Math.max(1, bodyLine - 3);
  }

  const DEFAULT_MASTER = { gain: 0.85, reverb: 0.9, delay: 0.85, drive: 0.08 };

  /**
   * Compile player code into a score.
   * @param {string} source
   * @returns {object} score
   */
  function compileSource(source) {
    if (typeof source !== 'string') throw new Error('Score source must be a string');
    const ctx = {
      title: 'Untitled Score',
      artist: '',
      bpm: 100,
      meter: [4, 4],
      key: 'C major',
      swing: 0,
      humanize: { time: 0, velocity: 0, specified: false },
      seed: 1,
      lengthBars: null,
      loopSpec: 'off',
      master: Object.assign({}, DEFAULT_MASTER),
      tracks: [],
      sections: [],
      logs: [],
      warnings: [],
      eventCount: 0,
      trackNames: new Set(),
      idCounter: 0
    };
    let rng = Core.mulberry32(ctx.seed);

    function catchLog(level, args) {
      if (ctx.logs.length >= 300) return;
      ctx.logs.push({
        level: level,
        text: Array.prototype.map.call(args, formatLogArg).join(' ')
      });
    }

    const consoleStub = {
      log: function () { catchLog('log', arguments); },
      info: function () { catchLog('info', arguments); },
      debug: function () { catchLog('debug', arguments); },
      warn: function () { catchLog('warn', arguments); },
      error: function () { catchLog('error', arguments); }
    };

    function log() {
      catchLog('log', arguments);
    }

    function project(config) {
      const cfg = config || {};
      if (cfg.title !== undefined) ctx.title = String(cfg.title);
      if (cfg.artist !== undefined) ctx.artist = String(cfg.artist);
      if (cfg.bpm !== undefined) {
        const bpm = Number(cfg.bpm);
        if (!Number.isFinite(bpm) || bpm < 20 || bpm > 320) {
          throw new Error('project.bpm must be between 20 and 320');
        }
        ctx.bpm = bpm;
      }
      if (cfg.meter !== undefined) {
        const meter = Core.parseMeter(cfg.meter);
        if (!(meter[0] > 0 && meter[1] > 0)) throw new Error('project.meter must be like [4, 4]');
        ctx.meter = meter;
      }
      if (cfg.key !== undefined) ctx.key = String(cfg.key);
      if (cfg.swing !== undefined) ctx.swing = normalizeSwing(cfg.swing);
      if (cfg.humanize !== undefined) {
        const h = normalizeHumanize(cfg.humanize);
        ctx.humanize = h;
      }
      if (cfg.seed !== undefined) {
        const seed = Number(cfg.seed);
        if (!Number.isFinite(seed)) throw new Error('project.seed must be a number');
        ctx.seed = Math.floor(seed) >>> 0;
        rng = Core.mulberry32(ctx.seed);
      }
      if (cfg.length !== undefined) {
        const length = Number(cfg.length);
        if (!Number.isFinite(length) || length <= 0) throw new Error('project.length is a number of bars');
        ctx.lengthBars = length;
      }
      if (cfg.loop !== undefined) {
        if (cfg.loop === true) ctx.loopSpec = 'full';
        else if (cfg.loop === false || cfg.loop == null) ctx.loopSpec = 'off';
        else if (Array.isArray(cfg.loop) && cfg.loop.length === 2) {
          const start = Number(cfg.loop[0]);
          const end = Number(cfg.loop[1]);
          if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
            throw new Error('project.loop must be false, true, or [startBeat, endBeat]');
          }
          ctx.loopSpec = [Math.max(0, start), end];
        } else {
          throw new Error('project.loop must be false, true, or [startBeat, endBeat]');
        }
      }
      if (cfg.master && typeof cfg.master === 'object') {
        if (cfg.master.gain !== undefined) ctx.master.gain = normalizeGain(cfg.master.gain, ctx.master.gain);
        if (cfg.master.reverb !== undefined) ctx.master.reverb = normalizePercentMultiplier(cfg.master.reverb, ctx.master.reverb, 2);
        if (cfg.master.delay !== undefined) ctx.master.delay = normalizePercentMultiplier(cfg.master.delay, ctx.master.delay, 2);
        if (cfg.master.drive !== undefined) ctx.master.drive = normalizeAmbient01(cfg.master.drive, ctx.master.drive);
      }
    }

    function barLen() {
      return Core.barLength(ctx.meter);
    }

    function bb(bar, beat, sub) {
      const len = barLen();
      const unit = 4 / ctx.meter[1];
      const barNumber = Number(bar === undefined ? 1 : bar);
      const beatNumber = Number(beat === undefined ? 1 : beat);
      const subNumber = Number(sub || 0);
      if (!Number.isFinite(barNumber) || !Number.isFinite(beatNumber) || !Number.isFinite(subNumber)) {
        throw new Error('bb(bar, beat, sub) expects numbers');
      }
      return (barNumber - 1) * len + (beatNumber - 1) * unit + subNumber * (unit / 4);
    }

    function bars(count) {
      const n = Number(count);
      if (!Number.isFinite(n)) throw new Error('bars(count) expects a number');
      return n * barLen();
    }

    function sec(seconds) {
      const n = Number(seconds);
      if (!Number.isFinite(n)) throw new Error('sec(seconds) expects a number');
      return n * ctx.bpm / 60;
    }

    function rand(min, max) {
      const r = rng();
      if (min === undefined) return r;
      if (max === undefined) return r * Number(min);
      return Number(min) + r * (Number(max) - Number(min));
    }

    function randInt(min, max) {
      const lo = Math.ceil(Number(min));
      const hi = Math.floor(Number(max));
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) throw new Error('randInt(min, max) expects min <= max');
      return lo + Math.floor(rng() * (hi - lo + 1));
    }

    function chance(probability) {
      const p = Number(probability);
      if (!Number.isFinite(p)) throw new Error('chance(probability) expects a number');
      return rng() < Core.clamp(p, 0, 1);
    }

    function pick(list) {
      if (!Array.isArray(list)) throw new Error('pick(list) expects an array');
      if (!list.length) throw new Error('pick(list) received an empty array');
      return list[Math.floor(rng() * list.length)];
    }

    function shuffle(list) {
      if (!Array.isArray(list)) throw new Error('shuffle(list) expects an array');
      const copy = list.slice();
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = copy[i]; copy[i] = copy[j]; copy[j] = tmp;
      }
      return copy;
    }

    function voicingApi(symbol, options) {
      return Core.voicing(symbol, options || {});
    }

    function scaleApi(name, octave, octaves) {
      return Core.scale(name, octave, octaves);
    }

    function section(name, start, end, color) {
      let config = null;
      if (name && typeof name === 'object') {
        config = name;
        name = config.name;
        start = config.start;
        end = config.end === undefined ? config.endBeat : config.end;
        color = config.color;
      }
      if (name === undefined || name === null) throw new Error('section(name, start, end) needs a name');
      const startBeat = Number(start === undefined ? 0 : start);
      if (!Number.isFinite(startBeat) || startBeat < 0) throw new Error('section start must be a beat >= 0');
      let endBeat = end === undefined || end === null ? null : Number(end);
      if (endBeat !== null && (!Number.isFinite(endBeat) || endBeat <= startBeat)) {
        throw new Error('section end must be after its start');
      }
      ctx.sections.push({
        name: String(name),
        start: startBeat,
        end: endBeat,
        color: color || COLORS[ctx.sections.length % COLORS.length]
      });
    }

    function track(name, instrument, options) {
      if (name === undefined || name === null || String(name).trim() === '') {
        throw new Error('track(name, instrument, options) needs a name');
      }
      const opts = options || {};
      const resolvedInstrument = resolveInstrument(instrument === undefined ? 'epiano' : instrument);
      if (!resolvedInstrument) {
        throw new Error(
          'Unknown instrument "' + instrument + '". Available: ' +
          INSTRUMENT_DEFS.map(function (d) { return d.id; }).join(', ')
        );
      }
      if (ctx.tracks.length >= MAX_TRACKS) throw new Error('Too many tracks (max ' + MAX_TRACKS + ')');
      const trackNumber = ctx.tracks.length + 1;
      let id = opts.id ? String(opts.id) : slugify(name, 'track-' + trackNumber);
      if (ctx.trackNames.has(id)) {
        let suffix = 2;
        while (ctx.trackNames.has(id + '-' + suffix)) suffix++;
        id = id + '-' + suffix;
      }
      ctx.trackNames.add(id);

      const defaults = resolvedInstrument.defaults;
      const gain = normalizeGain(opts.gain === undefined ? defaults.gain : opts.gain, defaults.gain);
      const pan = normalizePan(opts.pan === undefined ? defaults.pan : opts.pan, defaults.pan);
      const reverbInput = opts.reverb !== undefined ? opts.reverb : (opts.sends && opts.sends.reverb !== undefined ? opts.sends.reverb : defaults.reverb);
      const delayInput = opts.delay !== undefined ? opts.delay : (opts.sends && opts.sends.delay !== undefined ? opts.sends.delay : defaults.delay);
      const driveInput = opts.drive === undefined ? defaults.drive : opts.drive;
      const reverb = normalizeAmbient01(reverbInput, defaults.reverb);
      const delay = normalizeAmbient01(delayInput, defaults.delay);
      const drive = normalizeAmbient01(driveInput, defaults.drive);
      const humanize = normalizeHumanize(opts.humanize);
      const swing = opts.swing === undefined ? null : normalizeSwing(opts.swing);

      const trackState = {
        id: id,
        name: String(name),
        instrument: resolvedInstrument.id,
        engine: resolvedInstrument.id,
        label: resolvedInstrument.label,
        family: resolvedInstrument.family,
        program: resolvedInstrument.program,
        order: ctx.tracks.length,
        color: opts.color || COLORS[ctx.tracks.length % COLORS.length],
        opts: {
          gain: gain,
          pan: pan,
          reverb: reverb,
          delay: delay,
          drive: drive,
          color: opts.color || COLORS[ctx.tracks.length % COLORS.length],
          synth: (opts.synth && typeof opts.synth === 'object') ? Object.assign({}, opts.synth) : {},
          filter: normalizeFilter(opts.filter),
          humanize: humanize,
          swing: swing,
          muted: opts.mute === true || opts.muted === true
        },
        notes: [],
        ambient: [],
        automations: []
      };
      ctx.tracks.push(trackState);

      function ensureCapacity() {
        if (ctx.eventCount >= MAX_EVENTS) throw new Error('Score is too large (max ' + MAX_EVENTS + ' events)');
      }

      function readStart(value, label) {
        const n = value === undefined ? 0 : Number(value);
        if (!Number.isFinite(n)) throw new Error(trackState.name + ': ' + label + ' must be a beat position');
        if (n < 0) throw new Error(trackState.name + ': ' + label + ' cannot be negative');
        return n;
      }

      function readDuration(value, fallback, label) {
        const n = value === undefined ? fallback : Number(value);
        if (!Number.isFinite(n) || n <= 0) throw new Error(trackState.name + ': ' + label + ' must be > 0');
        return n;
      }

      function addMelodic(pitch, start, dur, velocity) {
        if (trackState.engine === 'ambient') {
          throw new Error(trackState.name + ': ambient tracks are for .ambient() layers; use a synth for notes');
        }
        ensureCapacity();
        const midi = Core.noteToMidi(pitch);
        if (midi === null) throw new Error(trackState.name + ': invalid pitch "' + pitch + '"');
        if (midi < 0 || midi > 127) throw new Error(trackState.name + ': pitch "' + pitch + '" is outside MIDI range');
        const roundedMidi = Math.round(midi);
        trackState.notes.push({
          kind: 'note',
          midi: roundedMidi,
          pitch: Core.midiToNote(roundedMidi),
          start: start,
          dur: dur,
          vel: velocity
        });
        ctx.eventCount++;
      }

      function addDrumEvent(soundInput, start, dur, velocity) {
        const sound = Core.resolveDrum(soundInput);
        if (!sound) {
          throw new Error(trackState.name + ': unknown drum "' + soundInput + '". Use k/s/h/o/c/t/r/x/m/b or names like kick, snare, hat');
        }
        ensureCapacity();
        trackState.notes.push({
          kind: 'drum',
          sound: sound,
          start: start,
          dur: dur,
          vel: velocity
        });
        ctx.eventCount++;
      }

      function addNoteEvent(pitch, startInput, durInput, velocityInput) {
        const start = readStart(startInput, 'start');
        const dur = readDuration(durInput, 1, 'duration');
        const vel = normalizeVelocity(velocityInput, 0.8);
        if (trackState.engine === 'drumkit') {
          addDrumEvent(pitch, start, dur, vel);
        } else {
          addMelodic(pitch, start, dur, vel);
        }
      }

      function note(pitch, start, dur, velocity) {
        if (Array.isArray(pitch)) {
          if (!pitch.length) throw new Error(trackState.name + ': .note() received an empty pitch list');
          pitch.forEach(function (p) { addNoteEvent(p, start, dur, velocity); });
        } else {
          addNoteEvent(pitch, start, dur, velocity);
        }
        return builder;
      }

      function add(events) {
        if (!Array.isArray(events)) throw new Error(trackState.name + ': .add() expects an array of events');
        events.forEach(function (item) {
          if (Array.isArray(item)) {
            if (item.length < 1) throw new Error(trackState.name + ': empty event in .add()');
            addNoteEvent(item[0], item[1], item[2], item[3]);
          } else if (item && typeof item === 'object') {
            const pitch = item.pitch !== undefined ? item.pitch : (item.note !== undefined ? item.note : item.sound);
            const startAt = item.start !== undefined ? item.start : item.time;
            const durAt = item.dur !== undefined ? item.dur : item.duration;
            const velAt = item.vel !== undefined ? item.vel : item.velocity;
            addNoteEvent(pitch, startAt, durAt, velAt);
          } else {
            throw new Error(trackState.name + ': invalid event in .add()');
          }
        });
        return builder;
      }

      function hit(sound, start, velocity) {
        if (trackState.engine !== 'drumkit') {
          throw new Error(trackState.name + ': .hit() is only for drumkit tracks (use .note() for melodic instruments)');
        }
        const s = readStart(start, 'start');
        const vel = normalizeVelocity(velocity, 0.85);
        addDrumEvent(sound, s, 0.25, vel);
        return builder;
      }

      function chord(symbol, start, duration, chooser) {
        if (trackState.engine === 'drumkit') throw new Error(trackState.name + ': .chord() is not available on drum tracks');
        if (trackState.engine === 'ambient') throw new Error(trackState.name + ': .chord() is not available on ambient tracks');
        const opts = chooser || {};
        const startBeat = readStart(start, 'start');
        const durBeats = readDuration(duration, 4, 'chord duration');
        let mids = Core.voicingMidi(symbol, {
          octave: opts.octave === undefined ? 3 : opts.octave,
          inversion: opts.inversion,
          drop: opts.drop,
          spread: opts.spread,
          bassOctave: opts.bassOctave
        });
        mids = mids.filter(function (m) { return m >= 0 && m <= 127; });
        if (!mids.length) throw new Error(trackState.name + ': chord "' + symbol + '" falls outside MIDI range');

        const baseVelocity = normalizeVelocity(opts.velocity, 0.78);
        const velocityList = Array.isArray(opts.velocity) ? opts.velocity.map(function (v) { return normalizeVelocity(v, 0.78); }) : null;

        if (opts.arp) {
          const rate = opts.rate === undefined ? 0.25 : Number(opts.rate);
          if (!Number.isFinite(rate) || rate <= 0) throw new Error(trackState.name + ': chord arpeggio rate must be > 0');
          const gate = opts.gate === undefined ? 0.9 : Core.clamp(Number(opts.gate) || 0.9, 0.05, 4);
          const order = makeArpOrder(mids.slice().sort(function (a, b) { return a - b; }), opts.arp);
          let stepIndex = 0;
          let beat = 0;
          while (beat < durBeats - 1e-7) {
            const midi = order[stepIndex % order.length];
            const noteDur = Math.min(rate * gate, durBeats - beat);
            const vel = velocityList
              ? velocityList[stepIndex % velocityList.length]
              : baseVelocity;
            const midiValue = Number(midi);
            if (Number.isFinite(midiValue)) {
              ensureCapacity();
              trackState.notes.push({
                kind: 'note',
                midi: Math.round(midiValue),
                pitch: Core.midiToNote(Math.round(midiValue)),
                start: startBeat + beat,
                dur: Math.max(0.02, noteDur),
                vel: vel
              });
              ctx.eventCount++;
            }
            beat += rate;
            stepIndex++;
          }
        } else {
          const strum = opts.strum === undefined ? 0 : Math.max(0, Number(opts.strum) || 0);
          const gate = opts.gate === undefined ? 1 : Core.clamp(Number(opts.gate) || 1, 0.01, 4);
          mids.forEach(function (midi, index) {
            const at = startBeat + index * strum;
            const remain = durBeats - index * strum;
            if (remain <= 0.001) return;
            const vel = velocityList ? velocityList[index % velocityList.length] : baseVelocity;
            ensureCapacity();
            trackState.notes.push({
              kind: 'note',
              midi: midi,
              pitch: Core.midiToNote(midi),
              start: at,
              dur: Math.max(0.02, remain * gate),
              vel: vel
            });
            ctx.eventCount++;
          });
        }
        return builder;
      }

      function makeArpOrder(sortedMids, mode) {
        let mids = sortedMids.slice();
        if (Array.isArray(mode)) {
          if (!mode.length) throw new Error('Arpeggio index array cannot be empty');
          return mode.map(function (idx) {
            return sortedMids[((Number(idx) % sortedMids.length) + sortedMids.length) % sortedMids.length];
          });
        }
        const name = String(mode === true ? 'up' : mode).toLowerCase();
        if (name === 'down') mids.reverse();
        else if (name === 'asplayed' || name === 'as-played' || name === 'as_played') {
          // Core voicings are already compact and sorted. This mode keeps that order.
        } else if (name === 'updown' || name === 'up-down' || name === 'up_down') {
          const up = sortedMids.slice();
          const back = sortedMids.slice(1, -1).reverse();
          mids = up.concat(back);
          if (!mids.length) mids = up;
        } else if (name === 'downup' || name === 'down-up' || name === 'down_up') {
          const down = sortedMids.slice().reverse();
          const back = sortedMids.slice(1, -1);
          mids = down.concat(back);
          if (!mids.length) mids = down;
        } else if (name === 'random') {
          mids = sortedMids.slice();
          // Deterministic shuffle at compile time keeps the arrangement stable.
          for (let i = mids.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            const tmp = mids[i]; mids[i] = mids[j]; mids[j] = tmp;
          }
        } else if (name !== 'up') {
          throw new Error('Unknown arpeggio mode "' + mode + '" (use up, down, updown, downup, random or an index array)');
        }
        return mids;
      }

      function steps(pattern, patternOpts) {
        if (trackState.engine !== 'drumkit') {
          throw new Error(trackState.name + ': .steps() is only for drumkit tracks');
        }
        const opts = patternOpts || {};
        if (typeof pattern !== 'string') throw new Error(trackState.name + ': .steps() expects a pattern string');
        const startBeat = readStart(opts.start, 'start');
        const step = opts.step === undefined ? 0.25 : Number(opts.step);
        if (!Number.isFinite(step) || step <= 0) throw new Error(trackState.name + ': .steps() step must be > 0');
        const repeat = opts.repeat === undefined ? 1 : Math.max(1, Math.floor(Number(opts.repeat) || 1));
        const baseVelocity = normalizeVelocity(opts.velocity, 0.78);
        const accentVelocity = normalizeVelocity(opts.accent, Math.min(1, baseVelocity + 0.18));
        const velocityMap = opts.velocities && typeof opts.velocities === 'object' ? opts.velocities : {};
        // "|" is a visual bar separator only; it must not consume a step.
        const cleanedPattern = pattern.replace(/\|/g, '');
        const hasSpaces = /\s/.test(cleanedPattern);
        const tokens = hasSpaces ? cleanedPattern.trim().split(/\s+/) : Array.from(cleanedPattern.trim());
        const letterToSound = {};
        Core.DRUM_ORDER.forEach(function (sound) {
          letterToSound[Core.DRUM_INFO[sound].letter] = sound;
        });
        if (!tokens.length) throw new Error(trackState.name + ': empty .steps() pattern');
        for (let rep = 0; rep < repeat; rep++) {
          tokens.forEach(function (token, idx) {
            if (!token) return;
            const chars = Array.from(token);
            let playedAny = false;
            chars.forEach(function (ch) {
              if (ch === '.' || ch === '-' || ch === '_' || ch === '|') return;
              const accent = ch >= 'A' && ch <= 'Z';
              const lower = ch.toLowerCase();
              const sound = letterToSound[lower];
              if (!sound) throw new Error(trackState.name + ': unknown step "' + ch + '" in .steps()');
              let vel = accent ? accentVelocity : baseVelocity;
              if (velocityMap[lower] !== undefined) vel = normalizeVelocity(velocityMap[lower], vel);
              const at = startBeat + (rep * tokens.length + idx) * step;
              ensureCapacity();
              trackState.notes.push({
                kind: 'drum',
                sound: sound,
                start: at,
                dur: step,
                vel: vel
              });
              ctx.eventCount++;
              playedAny = true;
            });
            if (!playedAny) return;
          });
        }
        return builder;
      }

      function ambient(typeInput, start, duration, ambientOpts) {
        let opts = ambientOpts || {};
        let startValue = start;
        let durValue = duration;
        if (start && typeof start === 'object' && !Array.isArray(start)) {
          opts = start;
          startValue = opts.start;
          durValue = opts.duration !== undefined ? opts.duration : opts.dur;
        } else if (duration && typeof duration === 'object' && !Array.isArray(duration)) {
          opts = duration;
          durValue = opts.duration !== undefined ? opts.duration : opts.dur;
        }
        const kind = resolveAmbient(typeInput);
        if (!kind) {
          throw new Error(trackState.name + ': unknown ambient type "' + typeInput + '". Available: ' + AMBIENT_TYPES.join(', '));
        }
        const startBeat = readStart(startValue, 'ambient start');
        let durationBeats = null;
        if (durValue !== undefined && durValue !== null) {
          const d = Number(durValue);
          if (!Number.isFinite(d) || d <= 0) throw new Error(trackState.name + ': ambient duration must be > 0 beats');
          durationBeats = d;
        }
        ensureCapacity();
        const conf = Object.assign({}, opts);
        delete conf.start;
        delete conf.duration;
        delete conf.dur;
        trackState.ambient.push({
          kind: 'ambient',
          type: kind,
          start: startBeat,
          dur: durationBeats,
          gain: normalizeAmbient01(opts.gain === undefined ? 0.72 : opts.gain, 0.72),
          fade: opts.fade === undefined ? 0.9 : opts.fade,
          conf: conf
        });
        ctx.eventCount++;
        return builder;
      }

      function automate(param, points, autoOpts) {
        const opts = autoOpts || {};
        let p = String(param || '').trim().toLowerCase();
        if (p === 'vol') p = 'volume';
        if (p === 'cutoff' || p === 'freq' || p === 'frequency') p = 'filter';
        if (p === 'panorama') p = 'pan';
        if (['volume', 'pan', 'reverb', 'delay', 'filter'].indexOf(p) === -1) {
          throw new Error(trackState.name + ': unknown automation param "' + param + '". Use volume, pan, reverb, delay or filter');
        }
        if (!Array.isArray(points) || !points.length) {
          throw new Error(trackState.name + ': .automate() expects [[beat, value], ...]');
        }
        let curve = String(opts.curve || 'linear').toLowerCase();
        if (curve === 'hold') curve = 'step';
        if (curve !== 'linear' && curve !== 'step') {
          throw new Error(trackState.name + ': automation curve must be "linear" or "step"');
        }
        const clean = points.map(function (point) {
          let beat, value;
          if (Array.isArray(point)) { beat = point[0]; value = point[1]; }
          else if (point && typeof point === 'object') {
            beat = point.beat !== undefined ? point.beat : point.time;
            value = point.value !== undefined ? point.value : point.amount;
          }
          const b = Number(beat);
          let v = Number(value);
          if (!Number.isFinite(b) || !Number.isFinite(v)) {
            throw new Error(trackState.name + ': automation points need numeric beat and value');
          }
          if (b < 0) throw new Error(trackState.name + ': automation beat cannot be negative');
          if (p === 'volume') v = normalizePercentMultiplier(v, v, 2);
          else if (p === 'pan') v = normalizePan(v, v);
          else if (p === 'reverb' || p === 'delay') v = normalizePercentMultiplier(v, v, 2);
          else if (p === 'filter') v = Core.clamp(v, 20, 20000);
          return [b, v];
        }).sort(function (a, b) { return a[0] - b[0]; });
        // Deduplicate identical beat positions; the later point wins.
        const deduped = [];
        clean.forEach(function (pt) {
          if (deduped.length && Math.abs(deduped[deduped.length - 1][0] - pt[0]) < 1e-9) deduped[deduped.length - 1] = pt;
          else deduped.push(pt);
        });
        trackState.automations = trackState.automations.filter(function (a) { return a.param !== p; });
        trackState.automations.push({ param: p, points: deduped, curve: curve });
        return builder;
      }

      const builder = {
        id: id,
        name: trackState.name,
        instrument: trackState.instrument,
        color: trackState.color,
        note: note,
        add: add,
        hit: hit,
        chord: chord,
        chordNotes: function (symbol, options) {
          return Core.voicing(symbol, Object.assign({ octave: 3 }, options || {}));
        },
        steps: steps,
        ambient: ambient,
        automate: automate
      };
      return builder;
    }

    // -------------------------------------------------------------------------
    // Execute player code
    // -------------------------------------------------------------------------
    const apiHelpers = {
      project: project,
      track: track,
      section: section,
      bb: bb,
      bars: bars,
      sec: sec,
      rand: rand,
      randInt: randInt,
      chance: chance,
      pick: pick,
      shuffle: shuffle,
      voicing: voicingApi,
      scale: scaleApi,
      log: log,
      console: consoleStub
    };
    const names = Object.keys(apiHelpers).concat(BLOCKED_GLOBALS);
    const values = Object.keys(apiHelpers).map(function (k) { return apiHelpers[k]; }).concat(BLOCKED_GLOBALS.map(function () { return undefined; }));

    let runtimeError = null;
    try {
      const body = '"use strict";\n' + source + '\n//# sourceURL=rhylead-score.js';
      const fn = new Function(names.join(','), body);
      fn.apply(Object.create(null), values);
    } catch (err) {
      runtimeError = err;
    }
    if (runtimeError) {
      const compiledError = new Error(runtimeError && runtimeError.message ? runtimeError.message : String(runtimeError));
      compiledError.name = runtimeError && runtimeError.name ? runtimeError.name : 'Error';
      const line = extractSourceLine(runtimeError);
      if (line) compiledError.line = line;
      compiledError.original = runtimeError;
      throw compiledError;
    }

    // -------------------------------------------------------------------------
    // Finalise: total length, ambient defaults, swing/humanize, sorting
    // -------------------------------------------------------------------------
    try {
      const barBeats = barLen();
      const minBeats = 4 * barBeats;
      let contentEnd = 0;
      ctx.tracks.forEach(function (t) {
        t.notes.forEach(function (ev) {
          const end = ev.start + (ev.kind === 'drum' ? Math.min(ev.dur, 0.25) : ev.dur);
          if (end > contentEnd) contentEnd = end;
        });
        t.ambient.forEach(function (ev) {
          if (ev.start > contentEnd) contentEnd = ev.start;
          if (ev.dur !== null) {
            const end = ev.start + ev.dur;
            if (end > contentEnd) contentEnd = end;
          }
        });
        t.automations.forEach(function (a) {
          const last = a.points[a.points.length - 1][0];
          if (last > contentEnd) contentEnd = last;
        });
      });

      let totalBeats = Math.max(contentEnd, minBeats);
      if (ctx.lengthBars !== null) {
        const requested = ctx.lengthBars * barBeats;
        if (contentEnd > requested + 1e-6) {
          ctx.warnings.push('Content extends past project.length; the timeline was extended to fit.');
        }
        totalBeats = Math.max(totalBeats, requested);
      }
      if (Array.isArray(ctx.loopSpec)) {
        totalBeats = Math.max(totalBeats, ctx.loopSpec[1]);
      }
      totalBeats = Math.ceil(totalBeats / barBeats - 1e-9) * barBeats;

      // Ambient layers with no explicit duration run to the end of the piece.
      ctx.tracks.forEach(function (t) {
        t.ambient.forEach(function (ev) {
          if (ev.dur === null) {
            ev.dur = Math.max(0.25, totalBeats - ev.start);
          }
        });
      });

      // Swing and humanisation are deterministic per track/event.
      ctx.tracks.forEach(function (t, ti) {
        const swing = t.opts.swing === null ? ctx.swing : t.opts.swing;
        const human = t.opts.humanize.specified ? t.opts.humanize : ctx.humanize;
        t.notes.forEach(function (ev, ei) {
          let start = ev.start;
          if (swing > 0) {
            const frac = start - Math.floor(start);
            if (Math.abs(frac - 0.5) < 1e-6) start += swing;
          }
          if (human.time > 0) {
            const jitter = (Core.hash01(ctx.seed + ti * 1009, ei * 37 + 11) - 0.5) * 2 * human.time;
            start = Math.max(0, start + jitter);
          }
          if (human.velocity > 0) {
            const vj = (Core.hash01(ctx.seed + ti * 1009, ei * 37 + 29) - 0.5) * 2 * human.velocity;
            ev.vel = Core.clamp(ev.vel + vj, 0, 1);
          }
          ev.start = Math.round(start * 1000000) / 1000000;
          ev.dur = Math.round(ev.dur * 1000000) / 1000000;
        });
        t.ambient.sort(function (a, b) { return a.start - b.start; });
        t.notes.sort(function (a, b) {
          if (a.start !== b.start) return a.start - b.start;
          if (a.kind !== b.kind) return a.kind === 'drum' ? -1 : 1;
          if (a.kind === 'drum') {
            return Core.DRUM_ORDER.indexOf(a.sound) - Core.DRUM_ORDER.indexOf(b.sound);
          }
          return a.midi - b.midi;
        });
        t.events = t.notes.length + t.ambient.length;
      });

      // Recompute once more after swing/humanise; notes can drift a hair.
      let finalEnd = totalBeats;
      ctx.tracks.forEach(function (t) {
        t.notes.forEach(function (ev) {
          const end = ev.start + (ev.kind === 'drum' ? Math.min(ev.dur, 0.25) : ev.dur);
          if (end > finalEnd) finalEnd = end;
        });
        t.ambient.forEach(function (ev) {
          const end = ev.start + ev.dur;
          if (end > finalEnd) finalEnd = end;
        });
      });
      // Humanisation can push the last note a few thousandths of a beat past
      // the final bar. Do not add a whole empty bar for that.
      if (finalEnd > totalBeats + 0.05) {
        totalBeats = Math.ceil(finalEnd / barBeats - 1e-9) * barBeats;
      }

      let loop = null;
      if (ctx.loopSpec === 'full') {
        loop = { start: 0, end: totalBeats };
      } else if (Array.isArray(ctx.loopSpec)) {
        const start = Core.clamp(ctx.loopSpec[0], 0, totalBeats);
        const end = Core.clamp(ctx.loopSpec[1], start, totalBeats);
        if (end - start > 0.01) loop = { start: start, end: end };
        else ctx.warnings.push('Loop region is empty and was ignored.');
      }

      // Resolve section ends.
      ctx.sections.sort(function (a, b) { return a.start - b.start; });
      ctx.sections.forEach(function (s, i) {
        if (s.end === null) s.end = i < ctx.sections.length - 1 ? ctx.sections[i + 1].start : totalBeats;
        s.start = Core.clamp(s.start, 0, totalBeats);
        s.end = Core.clamp(s.end, s.start, totalBeats);
      });

      const tracks = ctx.tracks.map(function (t) {
        return {
          id: t.id,
          name: t.name,
          instrument: t.instrument,
          engine: t.engine,
          label: t.label,
          family: t.family,
          program: t.program,
          order: t.order,
          color: t.color,
          opts: t.opts,
          notes: t.notes,
          ambient: t.ambient,
          automations: t.automations,
          events: t.notes.length + t.ambient.length
        };
      });

      return {
        version: 1,
        title: ctx.title,
        artist: ctx.artist,
        bpm: ctx.bpm,
        meter: ctx.meter,
        key: ctx.key,
        swing: ctx.swing,
        humanize: ctx.humanize,
        seed: ctx.seed,
        barBeats: barBeats,
        totalBeats: totalBeats,
        bars: Math.max(1, Math.round(totalBeats / barBeats)),
        loop: loop,
        master: Object.assign({}, ctx.master),
        tracks: tracks,
        sections: ctx.sections,
        warnings: ctx.warnings,
        logs: ctx.logs,
        source: source
      };
    } catch (err) {
      const compiledError = new Error(err && err.message ? err.message : String(err));
      compiledError.name = err && err.name ? err.name : 'Error';
      compiledError.original = err;
      throw compiledError;
    }
  }

  return {
    compileSource: compileSource,
    COLORS: COLORS,
    INSTRUMENTS: INSTRUMENT_DEFS,
    INSTRUMENT_MAP: INSTRUMENT_MAP,
    INSTRUMENT_ALIASES: INSTRUMENT_ALIASES,
    AMBIENT_TYPES: AMBIENT_TYPES,
    AMBIENT_ALIASES: AMBIENT_ALIASES,
    resolveInstrument: resolveInstrument,
    resolveAmbient: resolveAmbient,
    MAX_TRACKS: MAX_TRACKS,
    MAX_EVENTS: MAX_EVENTS
  };
});
