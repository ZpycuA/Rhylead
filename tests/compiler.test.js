'use strict';
const assert = require('assert');
const Compiler = require('../rhyl-compiler.js');
const Demos = require('../rhyl-demos.js');

// All official instruments are present, with aliases and Chinese names.
const expectedInstruments = ['epiano', 'piano', 'organ', 'pad', 'strings', 'choir', 'bass', 'lead', 'brass', 'pluck', 'bell', 'marimba', 'kalimba', 'drumkit', 'ambient'];
const instrumentIds = Array.from(Compiler.INSTRUMENTS).map(def => def.id);
assert.deepStrictEqual(instrumentIds, expectedInstruments);
for (const alias of ['钢琴', '电钢琴', '弦乐', '合唱', '贝斯', '铜管', '吉他', '铃', '马林巴', '卡林巴', '鼓组']) {
  assert.ok(Compiler.resolveInstrument(alias), 'alias ' + alias);
}
assert.strictEqual(Compiler.resolveInstrument('rhodes').id, 'epiano');
assert.strictEqual(Compiler.resolveInstrument('acoustic piano').id, 'piano');
assert.strictEqual(Compiler.AMBIENT_TYPES.length, 8);
assert.ok(Compiler.resolveAmbient('雨声'));
assert.strictEqual(Compiler.resolveAmbient('crackle'), 'vinyl');

const source = `
project({
  title: 'Compiler Suite', artist: 'Rhylead Tests', bpm: 120, meter: [4, 4], key: 'C minor',
  length: 4, loop: [4, 8], master: { gain: 0.8, reverb: 0.7, drive: 0.1 }
});
section('Intro', 0, 8);
const keys = track('Keys', 'epiano', { gain: 0.5, pan: -0.2, reverb: 0.2, delay: 0.1 });
keys.note('C4', 0, 1, 0.7);
keys.note(['E4', 'G4'], 2, 1, 0.6);
keys.chord('Fmaj7', 4, 2, { octave: 3, strum: 0.02 });
keys.add([
  { note: 'C4', start: 8, dur: 1, velocity: 0.5 },
  { pitch: 'D4', start: 9, dur: 0.5, velocity: 0.4 }
]);
keys.ambient('rain', 0, 16, { gain: 0.4 });
keys.automate('volume', [[0, 1], [8, 0.4]]);
keys.automate('cutoff', [[0, 400], [8, 2400]], { curve: 'step' });

const drums = track('Drums', 'drumkit');
drums.hit('kick', 0, 0.9);
drums.steps('k..s..h.k..s..h.', { repeat: 1, step: 0.25 });

const weather = track('Weather', 'ambient');
weather.ambient('雨声', 2, 8, { gain: 0.3 });

log('compiled via log');
`;
const score = Compiler.compileSource(source);
assert.strictEqual(score.title, 'Compiler Suite');
assert.strictEqual(score.artist, 'Rhylead Tests');
assert.strictEqual(score.bpm, 120);
assert.deepStrictEqual(score.meter, [4, 4]);
assert.strictEqual(score.key, 'C minor');
assert.strictEqual(score.bars, 4);
assert.strictEqual(score.totalBeats, 16);
assert.deepStrictEqual(score.loop, { start: 4, end: 8 });
assert.strictEqual(score.sections.length, 1);
assert.strictEqual(score.master.gain, 0.8);
assert.strictEqual(score.tracks.length, 3);
assert.strictEqual(score.tracks[0].instrument, 'epiano');
assert.strictEqual(score.tracks[1].instrument, 'drumkit');
assert.strictEqual(score.tracks[2].instrument, 'ambient');

const keys = score.tracks[0];
const drumTrack = score.tracks[1];
const melodic = keys.notes.filter(ev => ev.kind === 'note');
assert.ok(melodic.length >= 8, 'notes and chords should expand');
assert.ok(drumTrack.notes.length >= 2, 'hit and drum steps in .steps() are preserved');
assert.ok(drumTrack.notes.filter(ev => ev.kind === 'drum').length === drumTrack.notes.length);
assert.ok(drumTrack.notes.some(ev => ev.sound === 'kick'));
assert.strictEqual(keys.ambient.length, 1);
assert.strictEqual(keys.ambient[0].type, 'rain');
assert.strictEqual(keys.automations.length, 2);
assert.strictEqual(keys.automations[1].param, 'filter');
assert.strictEqual(keys.automations[1].curve, 'step');
assert.ok(score.tracks[1].notes.some(ev => ev.kind === 'drum' && ev.sound === 'snare'));
assert.ok(score.tracks[2].ambient[0].type === 'rain');
assert.ok(score.logs.some(l => l.text === 'compiled via log'));

// Events are sorted by start time and clipped into the requested length.
for (const track of score.tracks) {
  for (let i = 1; i < track.notes.length; i++) assert.ok(track.notes[i].start >= track.notes[i - 1].start);
  for (const ev of track.notes) assert.ok(ev.start < score.totalBeats + 0.001);
}

// All demos compile, with the advertised bar counts.
const expectedBars = { afterglow: 24, monsoon: 16, 'night-circuit': 24, blank: 8 };
for (const demo of Demos) {
  const demoScore = Compiler.compileSource(demo.code);
  assert.strictEqual(demoScore.bars, expectedBars[demo.id], demo.id + ' bars');
  assert.ok(demoScore.tracks.length >= 1, demo.id + ' tracks');
  assert.strictEqual(demo.code, demoScore.source, demo.id + ' source round-trip');
}

// Instrument restrictions and readable API errors.
assert.throws(() => Compiler.compileSource("project({length: 4}); const x=track('X','ambient'); x.note('C4',0,1);"), /ambient tracks/);
assert.throws(() => Compiler.compileSource("project({length: 4}); const x=track('X','piano'); x.hit('kick',0);"), /only for drumkit/);
assert.throws(() => Compiler.compileSource("project({length: 4}); const x=track('X','piano'); x.chord('C',0,1); x.hit('kick',0);"), /only for drumkit/);
assert.throws(() => Compiler.compileSource("project({length: 4}); const x=track('X','drumkit'); x.chord('C',0,1);"), /drum tracks/);
assert.throws(() => Compiler.compileSource("project({length: 4}); const x=track('X','piano'); x.ambient('unknown',0,4);"), /unknown ambient/);
assert.throws(() => Compiler.compileSource("project({length: 4}); const x=track('X','not-an-instrument');"), /Unknown instrument/);
assert.throws(() => Compiler.compileSource("project({length: 4}); const x=track('X','piano'); x.automate('bogus',[[0,1]]);"), /unknown automation/);

// Runtime errors report the player's line (not the Function wrapper offset).
const runtimeSource = "project({ title: 'X' });\nconst x = track('X', 'piano');\nx.notARealMethod();\n";
let runtimeError = null;
try { Compiler.compileSource(runtimeSource); } catch (err) { runtimeError = err; }
assert.ok(runtimeError);
assert.strictEqual(runtimeError.name, 'TypeError');
assert.strictEqual(runtimeError.line, 3);
assert.ok(/notARealMethod/.test(runtimeError.message));

// Syntax errors still surface as SyntaxError.
assert.throws(() => Compiler.compileSource("project({ title: 'X' });\nconst = ;\n"), err => err instanceof Error && err.name === 'SyntaxError');

// Limits and project validation.
assert.throws(() => Compiler.compileSource("project({length: 4}); for (let i=0;i<25;i++) track('T'+i,'piano');"), /Too many tracks/);
assert.throws(() => Compiler.compileSource("project({ bpm: 9999 });"), /bpm must be between/);
assert.throws(() => Compiler.compileSource("project({ meter: ['x', 4] });"), /meter/i);
assert.throws(() => Compiler.compileSource("project({ length: -5 });"), /length/i);
const loopOff = Compiler.compileSource("project({ length: 4, loop: false });");
assert.strictEqual(loopOff.loop, null);

console.log('compiler tests OK — API, instruments, demos, validation, line mapping');
