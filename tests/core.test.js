'use strict';
const assert = require('assert');
const Core = require('../rhyl-core.js');

// Pitch parsing and spelling.
assert.strictEqual(Core.noteToMidi('C4'), 60);
assert.strictEqual(Core.noteToMidi('A4'), 69);
assert.strictEqual(Core.noteToMidi('F#3'), 54);
assert.strictEqual(Core.noteToMidi('Bb2'), 46);
assert.strictEqual(Core.noteToMidi('C-1'), 0);
assert.strictEqual(Core.midiToNote(60), 'C4');
assert.strictEqual(Core.midiToNote(61), 'C#4');
assert.strictEqual(Core.midiToNote(127), 'G9');
assert.strictEqual(Core.midiToFreq(69).toFixed(2), '440.00');

// Chord recognition (major, minor, dominant, extensions and alterations).
const chords = {
  'C': { rootPc: 0, intervals: [0, 4, 7] },
  'Fmaj7': { rootPc: 5, intervals: [0, 4, 7, 11] },
  'Dm7': { rootPc: 2, intervals: [0, 3, 7, 10] },
  'G7sus4': { rootPc: 7, intervals: [0, 5, 7, 10] },
  'Bbmaj9': { rootPc: 10, intervals: [0, 4, 7, 11, 14] },
  'E7#9': { rootPc: 4, intervals: [0, 4, 7, 10, 15] },
  'Am11': { rootPc: 9, intervals: [0, 3, 7, 10, 14, 17] }
};
for (const [symbol, expected] of Object.entries(chords)) {
  const parsed = Core.parseChord(symbol);
  assert.strictEqual(parsed.rootPc, expected.rootPc, symbol + ' root');
  assert.deepStrictEqual(parsed.intervals, expected.intervals, symbol + ' intervals');
}
// Every advertised chord quality must parse when attached to a root.
for (const quality of Object.keys(Core.CHORD_QUALITIES)) {
  const chord = Core.parseChord('C' + quality);
  assert.ok(Array.isArray(chord.intervals) && chord.intervals.length >= 1, 'quality ' + quality);
}
// Fallback slash bass.
const slash = Core.parseChord('Dm7/G');
assert.strictEqual(slash.bassPc, 7);
// Voicing returns playable, sorted MIDI notes.
const voice = Core.voicingMidi('Fmaj7', 3);
assert.ok(voice.length === 4);
assert.ok(voice.every((n, i) => i === 0 || n > voice[i - 1]));
assert.strictEqual(voice[0], 53);

// Scales.
assert.deepStrictEqual(Core.scale('C major', 4, 1), ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4']);
assert.deepStrictEqual(Core.scale('F# minor', 3, 1), ['F#3', 'G#3', 'A3', 'B3', 'C#4', 'D4', 'E4']);
assert.deepStrictEqual(Core.scale('A minor pentatonic', 3, 1), ['A3', 'C4', 'D4', 'E4', 'G4']);
assert.strictEqual(Core.parseScaleName('D dorian').quality, 'dorian');
assert.strictEqual(Core.parseScaleName('F# minor').rootPc, 6);

// Drum vocabulary: all ten kit pieces resolve by short letter or name.
assert.strictEqual(Core.DRUM_ORDER.length, 10);
for (const sound of Core.DRUM_ORDER) {
  assert.strictEqual(Core.resolveDrum(sound), sound);
  assert.strictEqual(Core.resolveDrum(Core.DRUM_INFO[sound].letter), sound);
  assert.ok(Number.isFinite(Core.DRUM_INFO[sound].midi));
}
assert.strictEqual(Core.resolveDrum('kick'), 'kick');
assert.strictEqual(Core.resolveDrum('bd'), 'kick');
assert.strictEqual(Core.resolveDrum('snare'), 'snare');

// Deterministic random generator.
const rngA = Core.mulberry32(12345);
const rngB = Core.mulberry32(12345);
const seqA = [rngA(), rngA(), rngA(), rngA()];
const seqB = [rngB(), rngB(), rngB(), rngB()];
assert.deepStrictEqual(seqA, seqB);
assert.ok(seqA.every(v => v >= 0 && v < 1));

// Time formatting / meters.
assert.strictEqual(Core.formatSeconds(65.43, 1), '01:05.4');
assert.strictEqual(Core.formatBarsBeats(9.5, [4, 4], 4), '003.02.02');
assert.strictEqual(Core.barLength([6, 8]), 3);
assert.strictEqual(Core.parseMeter('7/8')[0], 7);
assert.deepStrictEqual(Core.parseMeter([6, 8]), [6, 8]);

// Decibel helpers.
assert.ok(Math.abs(Core.gainToDb(1)) < 1e-9);
assert.ok(Math.abs(Core.dbToGain(0) - 1) < 1e-9);

console.log('core tests OK — theory, chords, scales, drums, rng, formatting');
