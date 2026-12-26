/*!
 * Rhylead Core — music theory, note utilities, PRNG and shared vocabulary.
 * Classic script (no modules) so the studio can be opened straight from disk.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.RhylCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = '1.0.0';
  const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const NOTE_PCS = {
    C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5,
    'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11
  };

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function mod(n, m) {
    return ((n % m) + m) % m;
  }

  function normalizeAccidental(str) {
    return String(str || '').replace(/♯/g, '#').replace(/♭/g, 'b').replace(/−/g, '-');
  }

  function midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  function pitchClassFromString(pc) {
    const token = normalizeAccidental(pc).trim();
    const letter = token.charAt(0).toUpperCase();
    const accidental = token.slice(1).replace(/^♯/, '#').replace(/^♭/, 'b');
    const key = letter + accidental;
    if (!(key in NOTE_PCS)) return null;
    return NOTE_PCS[key];
  }

  /**
   * Parse a note name into a MIDI number. C4 = 60. Numbers pass through.
   */
  function noteToMidi(input, defaultOctave) {
    if (typeof input === 'number' && Number.isFinite(input)) return input;
    if (typeof input !== 'string') return null;
    const text = normalizeAccidental(input).trim();
    const match = text.match(/^([A-Ga-g])([#b]?)(-?\d+)?$/);
    if (!match) return null;
    const letter = match[1].toUpperCase();
    const accidental = match[2] || '';
    const octave = match[3] === undefined ? (defaultOctave === undefined ? 4 : defaultOctave) : Number(match[3]);
    const pc = NOTE_PCS[letter + accidental];
    if (pc === undefined) return null;
    return 12 * (octave + 1) + pc;
  }

  function midiToNote(midi, preferFlats) {
    const n = Math.round(midi);
    const names = preferFlats ? FLAT_NAMES : SHARP_NAMES;
    return names[mod(n, 12)] + (Math.floor(n / 12) - 1);
  }

  function noteToPitchClass(input) {
    if (typeof input === 'number') return mod(Math.round(input), 12);
    if (typeof input !== 'string') return null;
    const text = normalizeAccidental(input).trim();
    const match = text.match(/^([A-Ga-g])([#b]?)/);
    if (!match) return null;
    const pc = NOTE_PCS[match[1].toUpperCase() + (match[2] || '')];
    return pc === undefined ? null : pc;
  }

  // ---------------------------------------------------------------------------
  // Chords
  // ---------------------------------------------------------------------------

  const CHORD_QUALITIES = {
    '': [0, 4, 7],
    maj: [0, 4, 7],
    M: [0, 4, 7],
    m: [0, 3, 7],
    min: [0, 3, 7],
    '-': [0, 3, 7],
    dim: [0, 3, 6],
    o: [0, 3, 6],
    aug: [0, 4, 8],
    '+': [0, 4, 8],
    sus2: [0, 2, 7],
    sus4: [0, 5, 7],
    sus: [0, 5, 7],
    '5': [0, 7],
    '6': [0, 4, 7, 9],
    m6: [0, 3, 7, 9],
    min6: [0, 3, 7, 9],
    '7': [0, 4, 7, 10],
    maj7: [0, 4, 7, 11],
    M7: [0, 4, 7, 11],
    Δ7: [0, 4, 7, 11],
    m7: [0, 3, 7, 10],
    min7: [0, 3, 7, 10],
    mM7: [0, 3, 7, 11],
    mMaj7: [0, 3, 7, 11],
    mMin7: [0, 3, 7, 11],
    dim7: [0, 3, 6, 9],
    m7b5: [0, 3, 6, 10],
    'ø': [0, 3, 6, 10],
    'ø7': [0, 3, 6, 10],
    '7sus4': [0, 5, 7, 10],
    '7sus2': [0, 2, 7, 10],
    aug7: [0, 4, 8, 10],
    '7#5': [0, 4, 8, 10],
    '7b5': [0, 4, 6, 10],
    augMaj7: [0, 4, 8, 11],
    '9': [0, 4, 7, 10, 14],
    maj9: [0, 4, 7, 11, 14],
    M9: [0, 4, 7, 11, 14],
    m9: [0, 3, 7, 10, 14],
    min9: [0, 3, 7, 10, 14],
    mMaj9: [0, 3, 7, 11, 14],
    add9: [0, 4, 7, 14],
    add2: [0, 4, 7, 14],
    madd9: [0, 3, 7, 14],
    '69': [0, 4, 7, 9, 14],
    '6/9': [0, 4, 7, 9, 14],
    '7b9': [0, 4, 7, 10, 13],
    '7#9': [0, 4, 7, 10, 15],
    '7#11': [0, 4, 7, 10, 18],
    '7b13': [0, 4, 7, 10, 20],
    m9b5: [0, 3, 6, 10, 14],
    '9sus4': [0, 5, 7, 10, 14],
    '13sus4': [0, 5, 7, 10, 14, 21],
    '11': [0, 4, 7, 10, 14, 17],
    m11: [0, 3, 7, 10, 14, 17],
    maj11: [0, 4, 7, 11, 14, 17],
    '13': [0, 4, 7, 10, 14, 21],
    m13: [0, 3, 7, 10, 14, 21],
    maj13: [0, 4, 7, 11, 14, 21],
    add11: [0, 4, 7, 17],
    madd11: [0, 3, 7, 17],
    add13: [0, 4, 7, 21]
  };

  const CHORD_QUALITY_ALIASES = {
    major: '', min: 'm', minor: 'm', dom7: '7', maj7: 'maj7', min7: 'm7',
    min9: 'm9', maj9: 'maj9', dim5: 'dim', halfdim: 'm7b5', halfdim7: 'm7b5'
  };

  function parseQuality(rawQuality) {
    let q = String(rawQuality == null ? '' : rawQuality)
      .replace(/♭/g, 'b').replace(/♯/g, '#')
      .replace(/\s+/g, '')
      .replace(/[()]/g, '');
    if (Object.prototype.hasOwnProperty.call(CHORD_QUALITIES, q)) return CHORD_QUALITIES[q].slice();
    const lowerAlias = q.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(CHORD_QUALITY_ALIASES, lowerAlias)) {
      return CHORD_QUALITIES[CHORD_QUALITY_ALIASES[lowerAlias]].slice();
    }

    // General fallback for compound qualities such as "m11", "13", "maj7#11"...
    q = q.replace(/Δ/g, 'maj').replace(/∆/g, 'maj').replace(/°/g, 'dim').replace(/ø/g, 'm7b5');
    if (Object.prototype.hasOwnProperty.call(CHORD_QUALITIES, q)) return CHORD_QUALITIES[q].slice();

    let work = q;
    const alterations = [];
    work = work.replace(/([b#])(5|9|11|13)/g, function (_m, acc, num) {
      alterations.push([acc, Number(num)]);
      return '';
    });
    const adds = [];
    work = work.replace(/add(2|4|6|9|11|13)/g, function (_m, num) {
      adds.push(Number(num));
      return '';
    });
    let sus = null;
    if (/sus4/.test(work)) { sus = 4; work = work.replace(/sus4/g, ''); }
    else if (/sus2/.test(work)) { sus = 2; work = work.replace(/sus2/g, ''); }
    else if (/sus/.test(work)) { sus = 4; work = work.replace(/sus/g, ''); }

    let minor = false, diminished = false, augmented = false, majorSeventh = false;
    if (/^dim/.test(work)) { diminished = true; work = work.replace(/^dim/, ''); }
    else if (/^aug/.test(work)) { augmented = true; work = work.replace(/^aug/, ''); }
    else if (/^m(?!aj)/.test(work)) { minor = true; work = work.replace(/^m(?!aj)/, ''); }
    if (/^maj/.test(work)) { work = work.replace(/^maj7?/, ''); majorSeventh = true; }
    else if (/^M(?!aj)/.test(work)) { work = work.replace(/^M7?/, ''); if (!minor) majorSeventh = true; }
    if (work.startsWith('-')) work = work.slice(1);

    const extMatch = work.match(/^(13|11|9|7|6)?$/);
    if (!extMatch) {
      if (!Object.prototype.hasOwnProperty.call(CHORD_QUALITIES, q)) {
        throw new Error('Unknown chord quality "' + rawQuality + '"');
      }
      return CHORD_QUALITIES[q].slice();
    }
    let ext = extMatch[1] ? Number(extMatch[1]) : 0;
    // A bare "maj" descriptor paired with an alteration (e.g. M7#11) still
    // implies the major seventh even though the 7 was stripped above.
    if (majorSeventh && ext === 0) ext = 7;

    // When one says "maj9" or "maj13", maj implies the major seventh.
    if (ext >= 7 && /^maj/.test(q)) majorSeventh = true;

    let intervals;
    if (sus) intervals = [0, sus, 7];
    else if (diminished) intervals = [0, 3, 6];
    else if (augmented) intervals = [0, 4, 8];
    else if (minor) intervals = [0, 3, 7];
    else intervals = [0, 4, 7];

    if (ext === 6) intervals.push(9);
    else if (ext >= 7) {
      intervals.push(majorSeventh ? 11 : 10);
      if (ext >= 9) intervals.push(14);
      if (ext >= 11) intervals.push(17);
      if (ext >= 13) intervals.push(21);
    }

    for (const [acc, num] of alterations) {
      if (num === 5) {
        // Replace the fifth rather than adding a second one.
        const fifth = diminished ? 6 : augmented ? 8 : 7;
        const idx = intervals.indexOf(fifth);
        if (idx >= 0) intervals.splice(idx, 1);
        intervals.push(acc === 'b' ? 6 : 8);
      } else {
        const base = num === 9 ? 14 : num === 11 ? 17 : 21;
        if (acc === 'b') intervals.push(base - 1);
        else intervals.push(base + 1);
      }
    }
    for (const num of adds) {
      intervals.push(num === 2 ? 14 : num === 4 ? 17 : num === 6 ? 21 : num === 9 ? 14 : num === 11 ? 17 : 21);
    }

    return Array.from(new Set(intervals)).sort(function (a, b) { return a - b; });
  }

  /**
   * Parse symbols like "F#m9", "Bb13", "Cmaj7#11", "C6/9", "D/F#".
   */
  function parseChord(symbol) {
    const raw = String(symbol == null ? '' : symbol).trim();
    if (!raw) throw new Error('Empty chord symbol');
    let chordPart = raw;
    let bassPc = null;
    const slash = raw.match(/^(.*)\/([A-Ga-g][#b]?)$/);
    if (slash) {
      chordPart = slash[1];
      bassPc = pitchClassFromString(slash[2]);
    }
    const match = chordPart.match(/^([A-Ga-g])([#b]?)(.*)$/);
    if (!match) throw new Error('Unknown chord symbol "' + raw + '"');
    const rootPc = NOTE_PCS[match[1].toUpperCase() + match[2]];
    if (rootPc === undefined) throw new Error('Unknown chord root in "' + raw + '"');
    let quality = match[3] || '';
    if (Object.prototype.hasOwnProperty.call(CHORD_QUALITIES, quality)) {
      // Fast path preserves case-sensitive aliases such as M7.
      return {
        symbol: raw,
        rootPc: rootPc,
        bassPc: bassPc == null ? rootPc : bassPc,
        quality: quality,
        intervals: CHORD_QUALITIES[quality].slice()
      };
    }
    // "C6/9" has a slash that is not a bass note. Parsing above kept it in quality.
    const normalized = quality.replace(/♭/g, 'b').replace(/♯/g, '#').replace(/\s+/g, '');
    return {
      symbol: raw,
      rootPc: rootPc,
      bassPc: bassPc == null ? rootPc : bassPc,
      quality: normalized,
      intervals: parseQuality(normalized)
    };
  }

  /**
   * Build compact voicing MIDI numbers for a chord symbol.
   * options: octave, inversion, drop, bassOctave, close...
   */
  function voicingMidi(symbol, options) {
    const opts = options || {};
    const info = parseChord(symbol);
    const octave = opts.octave === undefined ? 3 : opts.octave;
    const rootMidi = 12 * (octave + 1) + info.rootPc;
    let notes = info.intervals.map(function (i) { return rootMidi + i; });

    const inversion = Math.max(0, Math.floor(opts.inversion || 0));
    for (let i = 0; i < inversion; i++) {
      notes.sort(function (a, b) { return a - b; });
      const lowest = notes.shift();
      notes.push(lowest + 12);
    }

    if (opts.drop === 2 && notes.length >= 4) {
      notes.sort(function (a, b) { return a - b; });
      notes[notes.length - 2] -= 12;
    } else if (opts.drop === 3 && notes.length >= 4) {
      notes.sort(function (a, b) { return a - b; });
      notes[notes.length - 3] -= 12;
    }

    if (opts.spread) {
      notes = notes.map(function (n, i) { return i % 2 === 1 ? n + 12 : n; });
    }

    if (info.bassPc !== info.rootPc) {
      const bassOctave = opts.bassOctave === undefined ? octave - 1 : opts.bassOctave;
      notes.push(12 * (bassOctave + 1) + info.bassPc);
    }
    notes.sort(function (a, b) { return a - b; });
    return notes;
  }

  function voicing(symbol, options) {
    const opts = options || {};
    const midis = voicingMidi(symbol, opts);
    if (opts.asMidi || opts.midi) return midis;
    return midis.map(function (m) { return midiToNote(m); });
  }

  // ---------------------------------------------------------------------------
  // Scales
  // ---------------------------------------------------------------------------

  const SCALE_PATTERNS = {
    major: [0, 2, 4, 5, 7, 9, 11], ionian: [0, 2, 4, 5, 7, 9, 11],
    minor: [0, 2, 3, 5, 7, 8, 10], aeolian: [0, 2, 3, 5, 7, 8, 10], naturalminor: [0, 2, 3, 5, 7, 8, 10],
    dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10],
    lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10],
    locrian: [0, 1, 3, 5, 6, 8, 10], harmonicminor: [0, 2, 3, 5, 7, 8, 11],
    melodicminor: [0, 2, 3, 5, 7, 9, 11], majorpentatonic: [0, 2, 4, 7, 9],
    pentatonicmajor: [0, 2, 4, 7, 9], minorpentatonic: [0, 3, 5, 7, 10],
    pentatonicminor: [0, 3, 5, 7, 10], blues: [0, 3, 5, 6, 7, 10],
    wholetone: [0, 2, 4, 6, 8, 10], whole: [0, 2, 4, 6, 8, 10],
    chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
  };
  const SCALE_ALIASES = {
    '': 'major', maj: 'major', min: 'minor', harmonic: 'harmonicminor',
    melodic: 'melodicminor', 'major pentatonic': 'majorpentatonic',
    'minor pentatonic': 'minorpentatonic'
  };

  function parseScaleName(name) {
    const raw = String(name || '').trim();
    const match = raw.match(/^([A-Ga-g][#b]?)\s*(.*)$/);
    if (!match) throw new Error('Unknown scale "' + name + '"');
    const rootPc = pitchClassFromString(match[1]);
    if (rootPc == null) throw new Error('Unknown scale root in "' + name + '"');
    let quality = match[2].toLowerCase().replace(/[\s_-]+/g, '');
    quality = quality.replace(/^melodic/, 'melodic').replace(/^harmonic/, 'harmonic');
    if (!SCALE_PATTERNS[quality]) {
      const alias = SCALE_ALIASES[match[2].toLowerCase()] || SCALE_ALIASES[quality];
      if (alias) quality = alias;
    }
    if (!SCALE_PATTERNS[quality]) throw new Error('Unknown scale "' + name + '"');
    return { rootPc: rootPc, quality: quality, intervals: SCALE_PATTERNS[quality] };
  }

  function scale(name, octave, octaves) {
    const info = parseScaleName(name);
    const startOctave = octave === undefined ? 4 : octave;
    const count = octaves === undefined || octaves === null ? 1 : Math.max(1, Math.floor(octaves));
    const startMidi = 12 * (startOctave + 1) + info.rootPc;
    const out = [];
    const top = startMidi + 12 * count;
    for (let m = startMidi; m < top; m++) {
      const rel = mod(m - startMidi, 12);
      if (info.intervals.indexOf(rel) !== -1) out.push(midiToNote(m));
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Deterministic randomness
  // ---------------------------------------------------------------------------

  function mulberry32(seed) {
    let a = (seed >>> 0) || 0x9e3779b9;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashString(str) {
    let h = 2166136261;
    const text = String(str);
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function hash01(seed, index) {
    const rng = mulberry32((seed + (index | 0) * 2654435761) >>> 0);
    return rng();
  }

  // ---------------------------------------------------------------------------
  // Drums vocabulary
  // ---------------------------------------------------------------------------

  const DRUM_ORDER = ['kick', 'snare', 'hat', 'openhat', 'clap', 'tom', 'rim', 'shaker', 'cowbell', 'crash'];
  const DRUM_INFO = {
    kick: { letter: 'k', label: 'Kick', midi: 36, color: '#ff8a6b' },
    snare: { letter: 's', label: 'Snare', midi: 38, color: '#ffd166' },
    hat: { letter: 'h', label: 'Hat', midi: 42, color: '#84e3c8' },
    openhat: { letter: 'o', label: 'Open Hat', midi: 46, color: '#67d6e8' },
    clap: { letter: 'c', label: 'Clap', midi: 39, color: '#f5a3c7' },
    tom: { letter: 't', label: 'Tom', midi: 45, color: '#c7a4ff' },
    rim: { letter: 'r', label: 'Rim', midi: 37, color: '#f0e6d2' },
    shaker: { letter: 'x', label: 'Shaker', midi: 70, color: '#b7e58a' },
    cowbell: { letter: 'm', label: 'Cowbell', midi: 56, color: '#f6b26b' },
    crash: { letter: 'b', label: 'Crash', midi: 49, color: '#8ab4ff' }
  };
  const DRUM_ALIASES = {
    k: 'kick', kick: 'kick', bd: 'kick', bassdrum: 'kick', '35': 'kick', '36': 'kick',
    s: 'snare', sn: 'snare', snare: 'snare', sd: 'snare', '38': 'snare', '40': 'snare',
    h: 'hat', hh: 'hat', hat: 'hat', hihat: 'hat', chh: 'hat', closedhat: 'hat', '42': 'hat', '44': 'hat',
    o: 'openhat', oh: 'openhat', openhat: 'openhat', ohh: 'openhat', '46': 'openhat', '51': 'openhat',
    c: 'clap', clap: 'clap', '39': 'clap',
    t: 'tom', tom: 'tom', '41': 'tom', '43': 'tom', '45': 'tom', '47': 'tom', '48': 'tom', '50': 'tom',
    r: 'rim', rim: 'rim', rimshot: 'rim', '37': 'rim',
    x: 'shaker', shaker: 'shaker', '54': 'shaker', '69': 'shaker', '70': 'shaker', '82': 'shaker',
    m: 'cowbell', cowbell: 'cowbell', '56': 'cowbell',
    b: 'crash', crash: 'crash', cymbal: 'crash', '49': 'crash', '52': 'crash', '55': 'crash', '57': 'crash', '59': 'crash'
  };

  function resolveDrum(input) {
    if (typeof input === 'number') return DRUM_ALIASES[String(Math.round(input))] || null;
    const key = String(input == null ? '' : input).trim().toLowerCase().replace(/[\s_-]+/g, '');
    return DRUM_ALIASES[key] || null;
  }

  function drumMidiToSound(midi) {
    return DRUM_ALIASES[String(Math.round(midi))] || null;
  }

  // ---------------------------------------------------------------------------
  // Small formatting helpers
  // ---------------------------------------------------------------------------

  function parseMeter(input) {
    if (Array.isArray(input)) {
      const num = Math.round(Number(input[0]));
      const den = Math.round(Number(input[1]));
      if (!(num > 0 && den > 0)) throw new Error('Invalid meter');
      return [num, den];
    }
    if (typeof input === 'string') {
      const parts = input.split('/').map(function (s) { return Number(s.trim()); });
      if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) return [Math.round(parts[0]), Math.round(parts[1])];
    }
    if (input && typeof input === 'object' && input.beats) return [Math.round(input.beats), Math.round(input.unit || 4)];
    return [4, 4];
  }

  function barLength(meter) {
    const m = parseMeter(meter || [4, 4]);
    return m[0] * 4 / m[1];
  }

  function formatSeconds(seconds, decimals) {
    const s = Math.max(0, Number(seconds) || 0);
    const min = Math.floor(s / 60);
    const rem = s - min * 60;
    if (decimals === 0) return String(min).padStart(2, '0') + ':' + String(Math.round(rem)).padStart(2, '0');
    return String(min).padStart(2, '0') + ':' + rem.toFixed(1).padStart(4, '0');
  }

  function formatBarsBeats(beats, meter, subdivisions) {
    const m = parseMeter(meter || [4, 4]);
    const len = barLength(m);
    const divisions = subdivisions || 4;
    const safeBeats = Math.max(0, beats || 0);
    const bar = Math.floor(safeBeats / len + 1e-9) + 1;
    const within = mod(safeBeats, len);
    const beatUnit = 4 / m[1];
    const beat = Math.floor(within / beatUnit + 1e-9) + 1;
    const remainder = within - (beat - 1) * beatUnit;
    const sub = Math.min(divisions - 1, Math.floor((remainder / beatUnit) * divisions + 1e-6));
    return String(bar).padStart(3, '0') + '.' + String(beat).padStart(2, '0') + '.' + String(sub).padStart(2, '0');
  }

  function dbToGain(db) {
    return Math.pow(10, db / 20);
  }

  function gainToDb(gain) {
    return 20 * Math.log10(Math.max(1e-8, gain));
  }

  function rmsToDb(rms) {
    return 20 * Math.log10(Math.max(1e-8, rms));
  }

  return {
    VERSION: VERSION,
    SHARP_NAMES: SHARP_NAMES,
    FLAT_NAMES: FLAT_NAMES,
    NOTE_PCS: NOTE_PCS,
    CHORD_QUALITIES: CHORD_QUALITIES,
    DRUM_ORDER: DRUM_ORDER,
    DRUM_INFO: DRUM_INFO,
    clamp: clamp,
    lerp: lerp,
    mod: mod,
    normalizeAccidental: normalizeAccidental,
    midiToFreq: midiToFreq,
    noteToMidi: noteToMidi,
    midiToNote: midiToNote,
    noteToPitchClass: noteToPitchClass,
    parseQuality: parseQuality,
    parseChord: parseChord,
    voicingMidi: voicingMidi,
    voicing: voicing,
    scale: scale,
    parseScaleName: parseScaleName,
    mulberry32: mulberry32,
    hashString: hashString,
    hash01: hash01,
    resolveDrum: resolveDrum,
    drumMidiToSound: drumMidiToSound,
    parseMeter: parseMeter,
    barLength: barLength,
    formatSeconds: formatSeconds,
    formatBarsBeats: formatBarsBeats,
    dbToGain: dbToGain,
    gainToDb: gainToDb,
    rmsToDb: rmsToDb
  };
});
