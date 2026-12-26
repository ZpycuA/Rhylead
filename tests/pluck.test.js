/*
 * Pluck regression tests.
 *
 * The original pluck engine put white noise into a Web Audio feedback-delay
 * cycle. Browser cycle latency and dense high modes made it read as noisy
 * squealing on some devices. The replacement is a modal string with decayed
 * sine partials and a short pick burst. These tests guard the Node DSP and make
 * sure the browser graph no longer adds a per-note delay node.
 */
'use strict';
const assert = require('assert');
const Headless = require('../rhyl-headless.js');

function renderPluck(note) {
  const code = "project({ title: 'Pluck regression', bpm: 120, length: 1, master: { gain: 0.85, reverb: 0, delay: 0, drive: 0 } });\n" +
    "track('Pluck', 'pluck', { gain: 0.5, reverb: 0, delay: 0, drive: 0 }).note('" + note + "', 0, 1, 0.8);\n";
  return Headless.renderSource(code, { sampleRate: 16000, toBeat: 1, tailSeconds: 0.3, leadSeconds: 0.02 });
}

function correlation(samples, lag, start, end) {
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let i = start; i < end; i++) {
    const a = samples[i]; const b = samples[i + lag];
    n++; sx += a; sy += b; sxx += a * a; syy += b * b; sxy += a * b;
  }
  const cov = sxy - sx * sy / n;
  const va = sxx - sx * sx / n;
  const vb = syy - sy * sy / n;
  return cov / Math.sqrt(Math.max(1e-30, va * vb));
}

function assertTonal(note, hz) {
  const sampleRate = 16000;
  const result = renderPluck(note);
  const x = result.pcm[0];
  assert.ok(result.peak > 0.03, note + ' should be audible, peak ' + result.peak);
  assert.ok(result.seconds < 1.2, 'toBeat should shorten the render');
  const period = sampleRate / hz;
  const start = Math.round(0.06 * sampleRate);
  const end = Math.round(0.32 * sampleRate);
  const whole = correlation(x, Math.round(period), start, end);
  const half = correlation(x, Math.round(period / 2), start, end);
  assert.ok(whole > 0.9, note + ' should be strongly periodic, correlation ' + whole);
  assert.ok(half < 0.2, note + ' half-period correlation should be low, got ' + half);
}

assertTonal('C4', 261.6256);
assertTonal('C5', 523.2511);

// The Web Audio graph should not create a per-note DelayNode for pluck notes.
const { FakeOfflineContext, FakeContext } = require('./audio-mock.js');
const contexts = [];
class CountingOfflineContext extends FakeOfflineContext {
  constructor() {
    super(...arguments);
    this.delayCount = 0;
    contexts.push(this);
  }
  createDelay(max) {
    this.delayCount++;
    return super.createDelay(max);
  }
}
global.OfflineAudioContext = CountingOfflineContext;
global.AudioContext = FakeContext;

const Compiler = require('../rhyl-compiler.js');
const AudioEngine = require('../rhyl-engine.js');

function scoreWithNotes(count) {
  let source = "project({ title: 'Pluck graph', bpm: 120, length: 1, master: { gain: 0.85, reverb: 0, delay: 0, drive: 0 } });\n";
  source += "const p = track('Pluck', 'pluck', { gain: 0.5, reverb: 0, delay: 0, drive: 0 });\n";
  for (let i = 0; i < count; i++) source += "p.note('C4', " + i + ", 1, 0.8);\n";
  return Compiler.compileSource(source);
}
function mixFor(score) {
  const mix = { masterGain: 0.85, channels: {} };
  score.tracks.forEach(function (track) { mix.channels[track.id] = AudioEngine.defaultChannel(track); });
  return mix;
}

Promise.all([
  AudioEngine.renderToBuffer(scoreWithNotes(1), mixFor(scoreWithNotes(1)), { sampleRate: 16000, tailSeconds: 0.1, leadSeconds: 0.02, reverbSeconds: 0.5 }),
  AudioEngine.renderToBuffer(scoreWithNotes(5), mixFor(scoreWithNotes(5)), { sampleRate: 16000, tailSeconds: 0.1, leadSeconds: 0.02, reverbSeconds: 0.5 })
]).then(function () {
  assert.strictEqual(contexts.length, 2);
  assert.strictEqual(contexts[0].delayCount, contexts[1].delayCount,
    'adding pluck notes must not add DelayNodes (old feedback pluck failed this)');
  console.log('pluck tests OK — pitched modal voice; no per-note feedback delay nodes');
}).catch(function (err) {
  console.error(err);
  process.exitCode = 1;
});
