/*
 * Browser headless facade. Rendering uses the fake OfflineAudioContext so this
 * checks the API plumbing; the Node software renderer is tested separately.
 */
'use strict';
const assert = require('assert');
const { FakeOfflineContext, FakeContext } = require('./audio-mock.js');
global.OfflineAudioContext = FakeOfflineContext;
global.AudioContext = FakeContext;

const H = require('../rhyl-headless-browser.js');
const source = "project({ title: 'Headless Browser', bpm: 240, length: 1 });\n" +
  "const a = track('A', 'piano', { reverb: 0, delay: 0 });\n" +
  "a.note('C4', 0, 1, 0.8);\n" +
  "const b = track('B', 'drumkit', { reverb: 0, delay: 0 });\n" +
  "b.hit('kick', 1, 0.9);\n";

const score = H.compile(source);
const info = H.inspect(score);
assert.strictEqual(H.runtime, 'webaudio');
assert.strictEqual(info.title, 'Headless Browser');
assert.strictEqual(info.bpm, 240);
assert.strictEqual(info.tracks, 2);
assert.strictEqual(info.events, 2);
assert.deepStrictEqual(info.engines, { piano: 1, drumkit: 1 });

const mix = H.defaultMixState(score);
assert.strictEqual(Object.keys(mix.channels).length, 2);
assert.strictEqual(mix.channels.a.reverb, 0);
assert.ok(typeof mix.masterGain === 'number');

const midi = H.encodeMidi(score, mix);
assert.ok(midi instanceof Uint8Array && midi.length > 40);
assert.ok(H.parseMidi(midi).tracks.length >= 2);
const fromMidi = H.scoreFromMidi(midi, 'roundtrip.mid');
assert.strictEqual(fromMidi.score.tracks.length, 2);

H.renderSource(source, { sampleRate: 22050, tailSeconds: 0.2, leadSeconds: 0.02 }).then(result => {
  assert.strictEqual(result.sampleRate, 22050);
  assert.ok(result.seconds > 4);
  assert.ok(result.bytes.length > 44000);
  assert.ok(result.peak > 0, 'mock buffer should produce a peak');
  assert.strictEqual(result.stats.tracks, 2);
  console.log('browser headless API tests OK — compile, inspect, mix defaults, MIDI, render facade');
}).catch(err => {
  console.error(err);
  process.exitCode = 1;
});
