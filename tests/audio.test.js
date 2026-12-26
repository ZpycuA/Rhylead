/*
 * Browser-engine graph coverage using a Web Audio mock in Node.
 * Verifies every melodic instrument, all ten kit pieces, all eight ambient
 * layers, automation and WAV encoding can be scheduled and rendered.
 */
'use strict';
const assert = require('assert');
const { FakeOfflineContext, FakeContext } = require('./audio-mock.js');
global.OfflineAudioContext = FakeOfflineContext;
global.AudioContext = FakeContext;

const Compiler = require('../rhyl-compiler.js');
const AudioEngine = require('../rhyl-engine.js');

const engines = ['epiano', 'piano', 'organ', 'pad', 'strings', 'choir', 'bass', 'lead', 'brass', 'pluck', 'bell', 'marimba', 'kalimba'];
const ambientTypes = ['rain', 'wind', 'ocean', 'vinyl', 'stream', 'fire', 'room', 'riser'];

let source = "project({ title: 'Engine Coverage', bpm: 240, length: 1 });\n";
engines.forEach((engine, i) => {
  source += "const m" + i + " = track('M" + i + "', '" + engine + "', { gain: 0.3, reverb: 0, delay: 0 });\n";
  source += "m" + i + ".note('C4', " + (i * 0.2).toFixed(2) + ", 0.25, 0.7);\n";
});
source += "const drums = track('Drums', 'drumkit', { gain: 0.45, reverb: 0, delay: 0 });\n";
source += "drums.steps('kshoctrxmb', { repeat: 2, step: 0.125 });\n";
source += "const weather = track('Weather', 'ambient', { gain: 0.2, reverb: 0, delay: 0 });\n";
ambientTypes.forEach((type, i) => {
  source += "weather.ambient('" + type + "', " + (i * 0.25).toFixed(2) + ", 0.25, { gain: 0.45 });\n";
});
source += "const auto = track('Automation', 'epiano', { gain: 0.3, reverb: 0, delay: 0 });\n";
source += "auto.note('E4', 0, 1, 0.5);\n";
source += "auto.automate('volume', [[0, 1], [6, 0.2]]);\n";
source += "auto.automate('pan', [[0, -1], [6, 1]]);\n";
source += "auto.automate('filter', [[0, 500], [6, 4000]]);\n";

const score = Compiler.compileSource(source);
assert.strictEqual(score.tracks.length, 16);
const mix = { masterGain: score.master.gain, channels: {} };
score.tracks.forEach(track => { mix.channels[track.id] = AudioEngine.defaultChannel(track); });

AudioEngine.renderToBuffer(score, mix, {
  sampleRate: 22050,
  reverbSeconds: 0.5,
  tailSeconds: 0.3,
  leadSeconds: 0.05
}).then(buffer => {
  assert.strictEqual(buffer.sampleRate, 22050);
  assert.strictEqual(buffer.numberOfChannels, 2);
  assert.ok(buffer.length > 40000);
  const bytes = AudioEngine.encodeWav(buffer);
  const view = new DataView(bytes.buffer);
  assert.strictEqual(String.fromCharCode.apply(null, bytes.slice(0, 4)), 'RIFF');
  assert.strictEqual(String.fromCharCode.apply(null, bytes.slice(8, 12)), 'WAVE');
  assert.strictEqual(view.getUint32(24, true), 22050);
  assert.strictEqual(view.getUint16(22, true), 2, 'stereo');
  assert.strictEqual(view.getUint16(34, true), 16, '16-bit PCM');
  assert.ok(bytes.length > 44);
  console.log('audio engine tests OK — 13 melodic engines, 10 kit pieces, 8 ambient layers, automation, WAV');
}).catch(err => {
  console.error(err);
  process.exitCode = 1;
});
