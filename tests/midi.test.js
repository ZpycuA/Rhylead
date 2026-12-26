'use strict';
const assert = require('assert');
const Compiler = require('../rhyl-compiler.js');
const Midi = require('../rhyl-midi.js');

const source = `
project({ title: 'Midi Test', bpm: 110, meter: [4, 4], key: 'C minor', length: 2 });
const keys = track('Keys', 'epiano', { gain: 0.5, pan: -0.2, reverb: 0.2 });
keys.note('C4', 0, 1, 0.8);
keys.chord('Fmaj7', 1, 1, { octave: 3 });
const drums = track('Drums', 'drumkit', { gain: 0.8 });
drums.steps('k.s.h...', { repeat: 1, step: 0.25 });
const air = track('Air', 'ambient');
air.ambient('rain', 0, 8);
`;
const score = Compiler.compileSource(source);
const bytes = Midi.encodeMidi(score, { masterGain: 0.8, channels: {} });
assert.ok(bytes instanceof Uint8Array);
assert.ok(bytes.length > 60);
// Standard MIDI header: "MThd", length 6, format 1 with 2 tracks + tempo track.
assert.strictEqual(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]), 'MThd');
assert.strictEqual((bytes[4] << 24) | (bytes[5] << 16) | (bytes[6] << 8) | bytes[7], 6);
assert.ok((bytes[10] << 8) | bytes[11] >= 2);

const parsed = Midi.parseMidi(bytes);
assert.strictEqual(parsed.title, 'Midi Test');
assert.strictEqual(parsed.bpm, 110);
assert.ok(parsed.tracks.length >= 2);
assert.strictEqual(parsed.noteCount, 8, 'five keys notes + three drum hits');
const keyTrack = parsed.tracks.find(t => t.name === 'Keys' || !t.isDrums);
assert.ok(keyTrack);
assert.strictEqual(keyTrack.program, 4, 'epiano maps to GM Electric Piano 1');
assert.ok(keyTrack.notes.filter(n => n.kind === 'note').length === 5);
const drumTrack = parsed.tracks.find(t => t.isDrums);
assert.ok(drumTrack);
assert.strictEqual(drumTrack.channel, 9);
assert.strictEqual(drumTrack.notes.length, 3);

// MIDI -> code -> compile, preserving the musical content.
const generated = Midi.midiToCode(parsed, 'test.mid');
assert.ok(generated.code.indexOf('project({') !== -1);
assert.strictEqual(generated.title, 'Midi Test');
assert.ok(generated.code.indexOf('title: "Midi Test"') !== -1);
assert.ok(generated.code.indexOf('track("Keys"') !== -1);
assert.ok(generated.code.indexOf('track("Drums", "drumkit"') !== -1);
const roundTrip = Compiler.compileSource(generated.code);
assert.strictEqual(roundTrip.tracks.length, 2);
let roundTripNotes = 0;
roundTrip.tracks.forEach(t => { roundTripNotes += t.notes.length; });
assert.strictEqual(roundTripNotes, 8);
assert.ok(roundTrip.tracks.some(t => t.engine === 'drumkit'));

// MIDI numbers and the encoding are deterministic.
const bytes2 = Midi.encodeMidi(score, { masterGain: 0.8, channels: {} });
assert.deepStrictEqual(Array.from(bytes), Array.from(bytes2));

console.log('MIDI tests OK — encode, parse, codegen, round-trip');
