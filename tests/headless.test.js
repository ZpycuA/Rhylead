/*
 * Rhylead headless renderer tests.
 *
 * Run with:
 *   NODE_OPTIONS= node --test tests/headless.test.js
 *
 * Scores are deliberately tiny and most renders use an 8 kHz sample rate so
 * this suite stays usable on slow machines. No full-length demo is rendered.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const vm = require('node:vm');

const Headless = require('../rhyl-headless.js');
const Compiler = require('../rhyl-compiler.js');
const Core = require('../rhyl-core.js');
const Midi = require('../rhyl-midi.js');
const Demos = require('../rhyl-demos.js');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'rhylead.js');
const TEST_SR = 8000;

// ---------------------------------------------------------------------------
// Tiny scores
// ---------------------------------------------------------------------------

const TINY_CODE = `
project({ title: 'Tiny', artist: 'Test', bpm: 120, length: 1 });
const keys = track('Keys', 'epiano', { gain: 0.6, reverb: 0.2, delay: 0.1 });
keys.chord('Cm9', 0, 1, { octave: 4 });
const drums = track('Drums', 'drumkit', { gain: 0.6, reverb: 0.1 });
drums.steps('k.s.h.k.s.h.', { start: 0, step: 0.25 });
`;
const TINY_OPTIONS = { sampleRate: TEST_SR, toBeat: 2, tailSeconds: 0.3, leadSeconds: 0.02 };

const SIMPLE_CODE = `
project({ title: 'Simple', bpm: 120, length: 1 });
track('Solo', 'epiano', { gain: 0.5, reverb: 0.1, delay: 0.05 }).note('C4', 0, 1, 0.8);
`;

const TIMING_CODE = `
project({ title: 'Timing', bpm: 120, length: 1 });
track('A', 'epiano', { gain: 0.5, reverb: 0.1, delay: 0.05 }).note('C4', 0, 1, 0.8);
track('B', 'epiano', { gain: 0.5, reverb: 0.1, delay: 0.05 }).note('C5', 2, 1, 0.8);
`;

const MIX_CODE = `
project({ title: 'Mix Test', bpm: 120, length: 1, master: { gain: 0.85, reverb: 0.1, delay: 0.05, drive: 0.02 } });
const keys = track('Keys', 'epiano', { gain: 0.5, reverb: 0.1, delay: 0.05 }).note('C4', 0, 2, 0.8);
const lead = track('Lead', 'lead', { gain: 0.5, reverb: 0.1, delay: 0.05 }).note('C5', 0, 2, 0.8);
`;
const MIX_OPTIONS = { sampleRate: TEST_SR, toBeat: 2, tailSeconds: 0.1, leadSeconds: 0.02 };

const SHORT_CODE = `
project({ title: 'Short', bpm: 240, meter: [1, 4], length: 1 });
track('A', 'epiano', { gain: 0.5, reverb: 0.1, delay: 0.05 }).note('C4', 0, 1, 0.8);
`;

function automationCode(withAutomation) {
  const automation = withAutomation ? ".automate('volume', [[0, 1], [2, 0.05]])" : '';
  return `
project({ title: 'Automation', bpm: 120, length: 1, master: { gain: 0.85, reverb: 0.05, delay: 0.02, drive: 0 } });
const pad = track('Pad', 'pad', { gain: 0.4, reverb: 0.05, delay: 0.02, synth: {
  attack: 0.01, decay: 0.1, sustain: 0.8, release: 0.05, unison: 1, envAmount: 0, vibratoDepth: 0
} });
pad.note('C3', 0, 2, 0.8)${automation};
`;
}

function allEnginesCode() {
  const lines = [];
  lines.push("project({ title: 'All Engines', bpm: 120, length: 1 });");
  const engines = Headless.SUPPORTED_ENGINES.filter(function (e) { return e !== 'ambient' && e !== 'drumkit'; });
  for (const engine of engines) {
    const long = engine === 'pad' || engine === 'strings' || engine === 'choir' || engine === 'brass';
    const synth = long ? ', synth: { attack: 0.05, release: 0.2, unison: 2 }' : '';
    const pitch = engine === 'bass' ? 'C2' : (engine === 'lead' || engine === 'bell' || engine === 'kalimba' ? 'C5' : 'C4');
    lines.push("track('" + engine + "', '" + engine + "', { gain: 0.8, reverb: 0.1, delay: 0.05" + synth + " }).note('" + pitch + "', 0, 1, 0.8);");
  }
  lines.push("track('drumkit', 'drumkit', { gain: 0.8, reverb: 0.1 }).hit('kick', 0, 0.9).hit('snare', 0.1, 0.9).hit('hat', 0.2, 0.9);");
  for (const type of Headless.AMBIENT_TYPES) {
    const extra = type === 'riser' ? ', startFreq: 300, endFreq: 5000' : '';
    lines.push("track('" + type + "', 'ambient', { gain: 0.9, reverb: 0.05, delay: 0 }).ambient('" + type + "', 0, 2, { gain: 0.8, fade: 0.03" + extra + " });");
  }
  return lines.join('\n') + '\n';
}

function drumSoundsCode() {
  const lines = ["project({ title: 'Drum Sounds', bpm: 120, length: 1 });"];
  for (const sound of Core.DRUM_ORDER) {
    lines.push("track('d-" + sound + "', 'drumkit', { gain: 0.9, reverb: 0.05, delay: 0 }).hit('" + sound + "', 0, 0.9);");
  }
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

let tinyCache = null;

function tinyResult() {
  if (!tinyCache) tinyCache = Headless.renderSource(TINY_CODE, TINY_OPTIONS);
  return tinyCache;
}

function renderCode(code, options) {
  return Headless.renderSource(code, Object.assign({ sampleRate: TEST_SR, tailSeconds: 0.1, leadSeconds: 0.02 }, options || {}));
}

function expectedSamples(sampleRate, fromBeat, toBeat, bpm, leadSeconds, tailSeconds) {
  return Math.ceil((leadSeconds + (toBeat - fromBeat) * 60 / bpm + tailSeconds) * sampleRate);
}

function pcmFacts(pcm) {
  let peak = 0;
  let sum = 0;
  let nonFinite = 0;
  const length = pcm[0].length;
  for (const channel of pcm) {
    for (let i = 0; i < channel.length; i++) {
      const v = channel[i];
      if (!Number.isFinite(v)) { nonFinite++; continue; }
      const a = Math.abs(v);
      if (a > peak) peak = a;
      sum += v * v;
    }
  }
  return { peak: peak, rms: Math.sqrt(sum / Math.max(1, length * 2)), nonFinite: nonFinite, length: length };
}

function rmsBetween(pcm, sampleRate, startSeconds, endSeconds) {
  const from = Math.max(0, Math.round(startSeconds * sampleRate));
  const to = Math.min(pcm[0].length, Math.round(endSeconds * sampleRate));
  let sum = 0;
  let count = 0;
  for (let i = from; i < to; i++) {
    sum += pcm[0][i] * pcm[0][i] + pcm[1][i] * pcm[1][i];
    count += 2;
  }
  return count ? Math.sqrt(sum / count) : 0;
}

function channelBytes(channel) {
  return Buffer.from(channel.buffer, channel.byteOffset, channel.byteLength);
}

function parseWav(bytesOrBuffer) {
  const bytes = Buffer.isBuffer(bytesOrBuffer)
    ? bytesOrBuffer
    : Buffer.from(bytesOrBuffer.buffer, bytesOrBuffer.byteOffset, bytesOrBuffer.byteLength);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = function (offset, length) { return bytes.subarray(offset, offset + length).toString('latin1'); };
  assert.equal(text(0, 4), 'RIFF');
  assert.equal(text(8, 4), 'WAVE');
  assert.equal(text(12, 4), 'fmt ');
  assert.equal(text(36, 4), 'data');
  assert.equal(view.getUint32(4, true), bytes.length - 8);
  assert.equal(view.getUint32(16, true), 16);
  const format = view.getUint16(20, true);
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const byteRate = view.getUint32(28, true);
  const blockAlign = view.getUint16(32, true);
  const bits = view.getUint16(34, true);
  const dataSize = view.getUint32(40, true);
  assert.equal(format, 1, 'PCM format');
  assert.ok(channels === 1 || channels === 2, 'mono or stereo');
  assert.ok(bits === 16 || bits === 24, '16 or 24 bit');
  assert.equal(blockAlign, channels * bits / 8);
  assert.equal(byteRate, sampleRate * blockAlign);
  assert.equal(dataSize, bytes.length - 44);
  assert.equal(dataSize % blockAlign, 0);
  return {
    bytes: bytes,
    view: view,
    channels: channels,
    sampleRate: sampleRate,
    byteRate: byteRate,
    blockAlign: blockAlign,
    bits: bits,
    dataSize: dataSize,
    frames: dataSize / blockAlign
  };
}

function wavSample(info, frame, channel) {
  const bytesPerSample = info.bits / 8;
  const offset = 44 + (frame * info.channels + channel) * bytesPerSample;
  if (info.bits === 16) return info.view.getInt16(offset, true) / 32767;
  const b = info.bytes;
  let value = b[offset] | (b[offset + 1] << 8) | (b[offset + 2] << 16);
  if (value & 0x800000) value |= ~0xffffff;
  return value / 8388607;
}

function clampExpect(value) {
  return Math.max(-1, Math.min(1, value));
}

// ---------------------------------------------------------------------------
// WAV encoder
// ---------------------------------------------------------------------------

test('encodeWav writes valid 16-bit and 24-bit PCM headers', function () {
  const left = new Float32Array([0, 0.5, -0.5, 1, -1, NaN, Infinity, 0.25]);
  const right = new Float32Array([0.25, -0.25, 0.125, -0.125, 0.75, -0.75, 0, 1]);

  const wav16 = Headless.encodeWav([left, right], 44100, { bits: 16 });
  assert.ok(wav16 instanceof Uint8Array);
  assert.equal(wav16.length, 44 + left.length * 2 * 2);
  const info16 = parseWav(wav16);
  assert.equal(info16.channels, 2);
  assert.equal(info16.bits, 16);
  assert.equal(info16.sampleRate, 44100);
  assert.equal(info16.frames, left.length);
  assert.ok(Math.abs(wavSample(info16, 1, 0) - 0.5) < 2 / 32767);
  assert.ok(Math.abs(wavSample(info16, 2, 0) + 0.5) < 2 / 32767);
  assert.equal(wavSample(info16, 5, 0), 0, 'NaN becomes silence');
  assert.equal(wavSample(info16, 6, 0), 0, 'Infinity becomes silence');
  assert.ok(Math.abs(wavSample(info16, 3, 0) - 1) < 1e-6);
  assert.ok(Math.abs(wavSample(info16, 4, 0) + 1) < 1e-6);
  assert.ok(Math.abs(wavSample(info16, 7, 1) - 1) < 1e-6);

  const wav24 = Headless.encodeWav([left], 48000, { bits: 24 });
  assert.equal(wav24.length, 44 + left.length * 3);
  const info24 = parseWav(wav24);
  assert.equal(info24.channels, 1);
  assert.equal(info24.bits, 24);
  assert.equal(info24.sampleRate, 48000);
  assert.equal(info24.frames, left.length);
  assert.ok(Math.abs(wavSample(info24, 1, 0) - 0.5) < 2 / 8388607);
  assert.ok(Math.abs(wavSample(info24, 3, 0) - 1) < 1e-6);
  assert.ok(Math.abs(wavSample(info24, 4, 0) + 1) < 1e-6);

  const normalized = Headless.encodeWav([new Float32Array([0.1, -0.2, 0.05])], 22050, { normalize: true });
  const infoNorm = parseWav(normalized);
  let peak = 0;
  for (let i = 0; i < infoNorm.frames; i++) peak = Math.max(peak, Math.abs(wavSample(infoNorm, i, 0)));
  assert.ok(Math.abs(peak - 0.95) < 0.002, 'normalize target peak');

  assert.throws(function () { Headless.encodeWav([left], 44100, { bits: 32 }); }, /bit depth/i);
  assert.throws(function () { Headless.encodeWav([left, new Float32Array(3)], 44100); }, /same length/i);
});

// ---------------------------------------------------------------------------
// Core render behavior
// ---------------------------------------------------------------------------

test('renderSource returns finite, non-silent, deterministic stereo PCM and reports progress', function () {
  const progress = [];
  const first = renderCode(TINY_CODE, Object.assign({}, TINY_OPTIONS, {
    onProgress: function (info) { progress.push(info); }
  }));
  const second = renderCode(TINY_CODE, TINY_OPTIONS);

  const expected = expectedSamples(TEST_SR, 0, 2, 120, 0.02, 0.3);
  assert.equal(first.sampleRate, TEST_SR);
  assert.equal(first.channels, 2);
  assert.equal(first.seconds, expected / TEST_SR);
  assert.ok(Array.isArray(first.pcm));
  assert.equal(first.pcm.length, 2);
  assert.ok(first.pcm[0] instanceof Float32Array);
  assert.ok(first.pcm[1] instanceof Float32Array);
  assert.equal(first.pcm[0].length, expected);
  assert.equal(first.pcm[1].length, expected);

  const facts = pcmFacts(first.pcm);
  assert.equal(facts.nonFinite, 0, 'no NaN/Infinity in PCM');
  assert.ok(facts.peak > 0.005, 'render is not silent (peak ' + facts.peak + ')');
  assert.ok(facts.rms > 0.001, 'render is not silent (rms ' + facts.rms + ')');
  assert.ok(Math.abs(first.peak - facts.peak) < 1e-9);
  assert.equal(first.stats.channels, 2);
  assert.equal(first.stats.samples, expected);
  assert.equal(first.stats.sampleRate, TEST_SR);
  assert.ok(first.stats.peakDb < 0);
  assert.equal(first.stats.normalized, false);
  assert.equal(first.stats.soloActive, false);
  assert.equal(first.stats.tracks, 2);
  assert.equal(first.stats.audibleTracks, 2);
  assert.ok(first.stats.voicesCreated > 0);
  assert.ok(first.stats.eventsActivated > 0);
  assert.equal(first.stats.fromBeat, 0);
  assert.equal(first.stats.toBeat, 2);

  // Same score, same options → bit-identical PCM.
  assert.ok(channelBytes(first.pcm[0]).equals(channelBytes(second.pcm[0])), 'left channel deterministic');
  assert.ok(channelBytes(first.pcm[1]).equals(channelBytes(second.pcm[1])), 'right channel deterministic');
  assert.deepEqual(first.stats, second.stats);

  // Progress: starts at 0, monotonic, ends at 1.
  assert.ok(progress.length >= 3, 'progress called at least three times');
  assert.equal(progress[0].phase, 'render');
  assert.equal(progress[0].progress, 0);
  assert.equal(progress[progress.length - 1].progress, 1);
  for (let i = 1; i < progress.length; i++) {
    assert.ok(progress[i].progress >= progress[i - 1].progress, 'progress is monotonic');
    assert.ok(progress[i].seconds >= 0);
    assert.equal(progress[i].sampleRate, TEST_SR);
    assert.equal(progress[i].totalSeconds, first.seconds);
  }
});

test('lead/tail/from/to and normalize affect timing and level', function () {
  // Length formula with the default lead (0.05) and tail (3) but a short range.
  const defaults = Headless.renderSource(TIMING_CODE, { sampleRate: TEST_SR, toBeat: 1, normalize: true });
  const expectedDefault = expectedSamples(TEST_SR, 0, 1, 120, 0.05, 3);
  assert.equal(defaults.pcm[0].length, expectedDefault);
  assert.equal(defaults.seconds, expectedDefault / TEST_SR);
  assert.ok(Math.abs(defaults.peak - 0.95) < 1e-3, 'normalize peaks at 0.95');
  assert.equal(defaults.stats.normalized, 0.95);
  assert.equal(defaults.stats.leadSeconds, 0.05);
  assert.equal(defaults.stats.tailSeconds, 3);

  // Empty beat range between events: no event starts in [1, 2), so silence.
  const empty = renderCode(TIMING_CODE, { fromBeat: 1, toBeat: 2, tailSeconds: 0.05, leadSeconds: 0.01 });
  assert.equal(empty.pcm[0].length, expectedSamples(TEST_SR, 1, 2, 120, 0.01, 0.05));
  assert.equal(pcmFacts(empty.pcm).peak, 0, 'range with no events is silent');

  // Rendering [2, 3) picks up only the note starting at beat 2.
  const second = renderCode(TIMING_CODE, { fromBeat: 2, toBeat: 3, tailSeconds: 0.05, leadSeconds: 0.01 });
  assert.equal(second.pcm[0].length, expectedSamples(TEST_SR, 2, 3, 120, 0.01, 0.05));
  assert.ok(pcmFacts(second.pcm).peak > 0.001, 'range starting on the second note is audible');
  assert.equal(pcmFacts(second.pcm).nonFinite, 0);
  assert.throws(function () {
    renderCode(TIMING_CODE, { fromBeat: 2, toBeat: 2 });
  }, /render range is empty/i);
});

// ---------------------------------------------------------------------------
// Instruments and ambience
// ---------------------------------------------------------------------------

test('all 15 instrument engines and all 8 ambient types render audible stems', function () {
  const score = Compiler.compileSource(allEnginesCode());
  const options = {
    sampleRate: TEST_SR, toBeat: 1, tailSeconds: 0.2, leadSeconds: 0.01,
    onlyAudible: true
  };
  const result = Headless.renderStems(score, options);
  assert.equal(result.mode, 'dry');
  assert.equal(result.channels, 2);
  assert.equal(result.sampleRate, TEST_SR);
  const expectedIds = Headless.SUPPORTED_ENGINES.filter(function (e) { return e !== 'ambient'; })
    .concat(Headless.AMBIENT_TYPES);
  assert.equal(result.stems.length, expectedIds.length);
  assert.deepEqual(result.stems.map(function (stem) { return stem.id; }), expectedIds);
  assert.ok(result.stats.audibleStems === expectedIds.length);

  for (const stem of result.stems) {
    const facts = pcmFacts(stem.pcm);
    assert.equal(facts.nonFinite, 0, stem.id + ' has finite PCM');
    assert.equal(stem.pcm[0].length, expectedSamples(TEST_SR, 0, 1, 120, 0.01, 0.2));
    const expectedEngine = Headless.AMBIENT_TYPES.indexOf(stem.id) !== -1 ? 'ambient' : stem.id;
    assert.equal(stem.engine, expectedEngine, 'engine id ' + stem.id);
    assert.ok(stem.audible === true);
    assert.ok(stem.voicesCreated > 0, stem.id + ' created a voice');
    assert.ok(stem.peak > 1e-4, stem.id + ' is audible (peak ' + stem.peak + ')');
    assert.ok(stem.rms > 1e-5, stem.id + ' is audible (rms ' + stem.rms + ')');
  }
  assert.equal(result.stems.length, 22);
});

test('all 10 drum sounds render audible stems', function () {
  const score = Compiler.compileSource(drumSoundsCode());
  const result = Headless.renderStems(score, {
    sampleRate: TEST_SR, toBeat: 1, tailSeconds: 0.2, leadSeconds: 0.01, onlyAudible: true
  });
  assert.equal(result.stems.length, Core.DRUM_ORDER.length);
  for (let i = 0; i < Core.DRUM_ORDER.length; i++) {
    const stem = result.stems[i];
    const sound = Core.DRUM_ORDER[i];
    assert.equal(stem.id, 'd-' + sound);
    assert.equal(stem.engine, 'drumkit');
    const facts = pcmFacts(stem.pcm);
    assert.equal(facts.nonFinite, 0, sound + ' finite');
    assert.ok(facts.peak > 1e-4, sound + ' audible (peak ' + facts.peak + ')');
    assert.ok(stem.voicesCreated === 1, sound + ' created one voice');
  }
});

// ---------------------------------------------------------------------------
// Mixer and automation semantics
// ---------------------------------------------------------------------------

test('mute, solo and master gain change the mix as expected', function () {
  const score = Compiler.compileSource(MIX_CODE);
  const baseline = Headless.renderScore(score, MIX_OPTIONS);
  const baseRms = pcmFacts(baseline.pcm).rms;
  assert.ok(baseRms > 0.001);

  // Mute the keys. Lead remains, audible track count drops to one.
  const mutedKeys = Headless.renderScore(score, Object.assign({}, MIX_OPTIONS, {
    mixState: { channels: { keys: { mute: true } } }
  }));
  const mutedRms = pcmFacts(mutedKeys.pcm).rms;
  assert.ok(mutedRms < baseRms, 'muting keys lowers the mix RMS');
  assert.equal(mutedKeys.stats.audibleTracks, 1);
  assert.equal(mutedKeys.stats.soloActive, false);
  assert.ok(!channelBytes(mutedKeys.pcm[0]).equals(channelBytes(baseline.pcm[0])), 'muted mix differs');

  // Solo the keys. This must equal rendering the keys track alone.
  const soloState = { channels: { keys: { solo: true }, lead: { solo: false } } };
  const soloKeys = Headless.renderScore(score, Object.assign({}, MIX_OPTIONS, { mixState: soloState }));
  const keysOnlyScore = Object.assign({}, score, { tracks: [score.tracks[0]] });
  const keysOnly = Headless.renderScore(keysOnlyScore, Object.assign({}, MIX_OPTIONS, {
    mixState: { channels: { keys: { solo: true } } }
  }));
  assert.equal(soloKeys.stats.soloActive, true);
  assert.equal(soloKeys.stats.audibleTracks, 1);
  assert.ok(pcmFacts(soloKeys.pcm).rms > 0.001);
  assert.ok(Math.abs(pcmFacts(soloKeys.pcm).rms - pcmFacts(keysOnly.pcm).rms) < 1e-5, 'solo == track alone');
  assert.ok(!channelBytes(soloKeys.pcm[0]).equals(channelBytes(baseline.pcm[0])), 'solo output differs');

  // Stems follow the same solo rules. Inaudible tracks get zero buffers by
  // default; callers can drop them with onlyAudible.
  const stems = Headless.renderStems(score, Object.assign({}, MIX_OPTIONS, { mixState: soloState }));
  assert.equal(stems.stems.length, 2);
  const keysStem = stems.stems.find(function (s) { return s.id === 'keys'; });
  const leadStem = stems.stems.find(function (s) { return s.id === 'lead'; });
  assert.equal(keysStem.audible, true);
  assert.equal(leadStem.audible, false);
  assert.ok(keysStem.peak > 0.001);
  assert.equal(pcmFacts(leadStem.pcm).peak, 0, 'inaudible stem is silent');
  assert.equal(leadStem.voicesCreated, 0);
  const audibleStemsOnly = Headless.renderStems(score, Object.assign({}, MIX_OPTIONS, {
    mixState: soloState, onlyAudible: true
  }));
  assert.equal(audibleStemsOnly.stems.length, 1);
  assert.equal(audibleStemsOnly.stems[0].id, 'keys');

  // Master fader is after the nonlinear master chain: it scales linearly.
  const gainOne = Headless.renderScore(score, Object.assign({}, MIX_OPTIONS, {
    mixState: { masterGain: 1, channels: {} }
  }));
  const gainHalf = Headless.renderScore(score, Object.assign({}, MIX_OPTIONS, {
    mixState: { masterGain: 0.5, channels: {} }
  }));
  const ratio = pcmFacts(gainHalf.pcm).rms / pcmFacts(gainOne.pcm).rms;
  assert.ok(Math.abs(ratio - 0.5) < 1e-4, 'master gain 0.5 halves RMS, got ' + ratio);
});

test('volume automation lowers the mix over time', function () {
  const baseline = renderCode(automationCode(false), { toBeat: 2, tailSeconds: 0.05 });
  const automated = renderCode(automationCode(true), { toBeat: 2, tailSeconds: 0.05 });
  assert.equal(automated.stats.voicesCreated > 0, true);

  const baselineLate = rmsBetween(baseline.pcm, TEST_SR, 0.5, 0.95);
  const automatedLate = rmsBetween(automated.pcm, TEST_SR, 0.5, 0.95);
  assert.ok(baselineLate > 0.001, 'baseline is audible');
  assert.ok(automatedLate < baselineLate * 0.6,
    'automated tail should be quieter (' + automatedLate + ' vs ' + baselineLate + ')');
  // The automated lane is reported by describeScore.
  const summary = Headless.describeScore(Compiler.compileSource(automationCode(true)));
  assert.equal(summary.tracks[0].automationLaneCount, 1);
  assert.equal(summary.tracks[0].automationLanes[0].param, 'volume');
  assert.equal(summary.tracks[0].automationLanes[0].curve, 'linear');
});

// ---------------------------------------------------------------------------
// Demos, MIDI and file output
// ---------------------------------------------------------------------------

test('demos compile, export non-empty MIDI and render tiny audible excerpts', function () {
  assert.ok(Array.isArray(Demos) && Demos.length >= 4);
  for (const demo of Demos) {
    const score = Compiler.compileSource(demo.code);
    assert.ok(score.tracks.length > 0, demo.id + ' has tracks');
    assert.ok(score.totalBeats > 0, demo.id + ' has length');
    assert.ok(Headless.describeScore(score).ok === true, demo.id + ' validates');

    const midi = Headless.encodeMidi(score);
    assert.ok(midi instanceof Uint8Array, demo.id + ' MIDI is bytes');
    assert.ok(midi.length > 20, demo.id + ' MIDI is non-empty');
    assert.equal(String.fromCharCode.apply(null, Array.from(midi.subarray(0, 4))), 'MThd', demo.id + ' MIDI header');
    assert.ok(Buffer.from(midi).includes(Buffer.from('MTrk')), demo.id + ' MIDI has a track chunk');
    const parsed = Midi.parseMidi(midi.buffer.slice(midi.byteOffset, midi.byteOffset + midi.byteLength));
    assert.ok(parsed && parsed.noteCount > 0, demo.id + ' MIDI parses with notes');

    // Only the first beat: never render a full demo in tests.
    const excerpt = renderCode(demo.code, { toBeat: 1, tailSeconds: 0.05, leadSeconds: 0 });
    const facts = pcmFacts(excerpt.pcm);
    assert.equal(facts.nonFinite, 0, demo.id + ' excerpt finite');
    assert.ok(facts.peak > 1e-4, demo.id + ' excerpt audible');
    assert.equal(excerpt.pcm[0].length, expectedSamples(TEST_SR, 0, 1, score.bpm, 0, 0.05));
  }
});

test('renderWavBuffer, writeWav, renderToFile and encodeWav agree', function () {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rhylead-headless-'));
  try {
    const expected = Headless.renderSource(TINY_CODE, { sampleRate: TEST_SR, toBeat: 1, tailSeconds: 0.05, leadSeconds: 0.02 });
    const buffer16 = Headless.renderWavBuffer(TINY_CODE, { sampleRate: TEST_SR, toBeat: 1, tailSeconds: 0.05, leadSeconds: 0.02, bits: 16 });
    const info16 = parseWav(buffer16);
    assert.equal(info16.sampleRate, TEST_SR);
    assert.equal(info16.bits, 16);
    assert.equal(info16.channels, 2);
    assert.equal(info16.frames, expected.pcm[0].length);
    const buffer24 = Headless.renderWavBuffer(Compiler.compileSource(TINY_CODE), {
      sampleRate: TEST_SR, toBeat: 1, tailSeconds: 0.05, leadSeconds: 0.02, bits: 24
    });
    const info24 = parseWav(buffer24);
    assert.equal(info24.bits, 24);
    assert.equal(info24.frames, expected.pcm[0].length);

    const cached = tinyResult();
    const fileResult = path.join(tmp, 'from-result.wav');
    const written = Headless.writeWav(cached, fileResult, { bits: 24 });
    assert.equal(written.path, fileResult);
    assert.equal(written.bitDepth, 24);
    assert.equal(written.bytes, fs.statSync(fileResult).size);
    const infoFile = parseWav(fs.readFileSync(fileResult));
    assert.equal(infoFile.bits, 24);
    assert.equal(infoFile.sampleRate, TEST_SR);
    assert.equal(infoFile.frames, cached.pcm[0].length);

    const fileFromSource = path.join(tmp, 'from-source.wav');
    const viaSource = Headless.renderToFile(SIMPLE_CODE, fileFromSource, {
      sampleRate: TEST_SR, toBeat: 0.5, tailSeconds: 0.05, leadSeconds: 0, bits: 16
    });
    assert.equal(viaSource.bytes, fs.statSync(fileFromSource).size);
    const infoSource = parseWav(fs.readFileSync(fileFromSource));
    assert.equal(infoSource.bits, 16);
    assert.equal(infoSource.frames, expectedSamples(TEST_SR, 0, 0.5, 120, 0, 0.05));

    // encodeWav accepts a render result and preserves the same header conventions.
    const encoded = Headless.encodeWav(cached, undefined, { bits: 16 });
    const infoEncoded = parseWav(encoded);
    assert.equal(infoEncoded.frames, cached.pcm[0].length);
    assert.equal(infoEncoded.sampleRate, TEST_SR);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Browser-style UMD loading
// ---------------------------------------------------------------------------

test('UMD library loads without require() and renders through browser globals', function () {
  const context = vm.createContext({ console: { log: function () {}, warn: function () {}, error: function () {} } });
  for (const file of ['rhyl-core.js', 'rhyl-compiler.js', 'rhyl-synth.js', 'rhyl-midi.js', 'rhyl-headless.js']) {
    const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
    new vm.Script(code, { filename: file }).runInContext(context);
  }
  assert.equal(typeof context.RhylHeadless, 'object');
  assert.equal(typeof context.RhylHeadless.renderSource, 'function');
  assert.equal(typeof context.RhylHeadless.encodeWav, 'function');
  assert.equal(typeof context.RhylHeadless.renderScore, 'function');

  const result = context.RhylHeadless.renderSource(SIMPLE_CODE, {
    sampleRate: TEST_SR, toBeat: 0.5, tailSeconds: 0.05, leadSeconds: 0
  });
  assert.equal(result.channels, 2);
  assert.equal(result.pcm[0].length, expectedSamples(TEST_SR, 0, 0.5, 120, 0, 0.05));
  const facts = pcmFacts(result.pcm);
  assert.equal(facts.nonFinite, 0);
  assert.ok(facts.peak > 1e-4);
  const wav = context.RhylHeadless.encodeWav(result.pcm, result.sampleRate, { bits: 16 });
  assert.equal(String.fromCharCode.apply(null, Array.from(wav.subarray(0, 4))), 'RIFF');
});

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function runCli(args, options) {
  const env = Object.assign({}, process.env);
  // Rendering tests should not inherit --jitless from a slow default
  // environment; the CLI is exercised for behavior, not benchmarked here.
  env.NODE_OPTIONS = '';
  return spawnSync(process.execPath, [CLI].concat(args), Object.assign({
    encoding: 'utf8',
    env: env,
    timeout: 180000,
    maxBuffer: 16 * 1024 * 1024
  }, options || {}));
}

test('CLI --help/--version, render, inspect --json, MIDI, stems and stdin/stdout', function () {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rhylead-cli-'));
  try {
    const tinyFile = path.join(tmp, 'tiny.js');
    fs.writeFileSync(tinyFile, TINY_CODE);
    const shortFile = path.join(tmp, 'short.js');
    fs.writeFileSync(shortFile, SHORT_CODE);

    const help = runCli(['--help']);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Usage:/);
    assert.match(help.stdout, /render/);
    const version = runCli(['--version']);
    assert.equal(version.status, 0);
    assert.match(version.stdout, new RegExp('^rhylead \\d+\\.\\d+\\.\\d+'));
    const cmdHelp = runCli(['render', '--help']);
    assert.equal(cmdHelp.status, 0);
    assert.match(cmdHelp.stdout, /--stems/);

    // render with MIDI and stems in one invocation
    const wavFile = path.join(tmp, 'tiny.wav');
    const midiFile = path.join(tmp, 'tiny.mid');
    const stemsDir = path.join(tmp, 'stems');
    const render = runCli(['render', tinyFile, '-o', wavFile, '--sr', String(TEST_SR), '--to', '1', '--tail', '0.05',
      '--midi', midiFile, '--stems', stemsDir, '--silent']);
    assert.equal(render.status, 0, render.stderr);
    assert.equal(render.stdout, '', '--silent produces no stdout');
    const info = parseWav(fs.readFileSync(wavFile));
    assert.equal(info.sampleRate, TEST_SR);
    assert.equal(info.channels, 2);
    assert.equal(info.bits, 16);
    assert.equal(info.frames, expectedSamples(TEST_SR, 0, 1, 120, 0.05, 0.05));
    const midiBytes = fs.readFileSync(midiFile);
    assert.equal(midiBytes.subarray(0, 4).toString('latin1'), 'MThd');
    assert.ok(midiBytes.includes(Buffer.from('MTrk')));
    const manifest = JSON.parse(fs.readFileSync(path.join(stemsDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.tracks.length, 2);
    assert.equal(manifest.sampleRate, TEST_SR);
    for (const track of manifest.tracks) {
      assert.ok(track.file.endsWith('.wav'));
      assert.ok(fs.existsSync(path.join(stemsDir, track.file)));
      parseWav(fs.readFileSync(path.join(stemsDir, track.file)));
    }

    // inspect --json
    const inspect = runCli(['inspect', tinyFile, '--json']);
    assert.equal(inspect.status, 0, inspect.stderr);
    const summary = JSON.parse(inspect.stdout);
    assert.equal(summary.ok, true);
    assert.equal(summary.title, 'Tiny');
    assert.equal(summary.tracks.length, 2);
    assert.deepEqual(summary.tracks.map(function (t) { return t.engine; }), ['epiano', 'drumkit']);
    assert.ok(summary.eventCount.total > 0);

    // inspect text
    const inspectText = runCli(['inspect', tinyFile]);
    assert.equal(inspectText.status, 0);
    assert.match(inspectText.stdout, /Validation: OK/);
    assert.match(inspectText.stdout, /Tiny/);

    // stdin → stdout WAV
    const stdinRender = runCli(['render', '-', '-o', '-', '--sr', String(TEST_SR), '--to', '1', '--tail', '0.05', '--silent'], {
      encoding: 'buffer',
      input: Buffer.from(TINY_CODE, 'utf8')
    });
    assert.equal(stdinRender.status, 0, stdinRender.stderr.toString());
    assert.equal(stdinRender.stdout.subarray(0, 4).toString('latin1'), 'RIFF');
    const stdinInfo = parseWav(stdinRender.stdout);
    assert.equal(stdinInfo.frames, expectedSamples(TEST_SR, 0, 1, 120, 0.05, 0.05));

    // stdin → stdout MIDI
    const stdinMidi = runCli(['midi', '-', '--silent'], { encoding: 'buffer', input: Buffer.from(TINY_CODE, 'utf8') });
    assert.equal(stdinMidi.status, 0, stdinMidi.stderr.toString());
    assert.equal(stdinMidi.stdout.subarray(0, 4).toString('latin1'), 'MThd');

    // midi command with -o
    const midiOut = path.join(tmp, 'explicit.mid');
    const midiCmd = runCli(['midi', tinyFile, '-o', midiOut, '--silent']);
    assert.equal(midiCmd.status, 0, midiCmd.stderr);
    assert.equal(fs.readFileSync(midiOut).subarray(0, 4).toString('latin1'), 'MThd');

    // stems command
    const stemsOut = path.join(tmp, 'short-stems');
    const stemsCmd = runCli(['stems', shortFile, '-o', stemsOut, '--sr', String(TEST_SR), '--tail', '0.05', '--silent']);
    assert.equal(stemsCmd.status, 0, stemsCmd.stderr);
    const stemsManifest = JSON.parse(fs.readFileSync(path.join(stemsOut, 'manifest.json'), 'utf8'));
    assert.equal(stemsManifest.tracks.length, 1);
    parseWav(fs.readFileSync(path.join(stemsOut, stemsManifest.tracks[0].file)));

    // batch command with --midi
    const batchDir = path.join(tmp, 'batch');
    const shortCopy = path.join(tmp, 'short-copy.js');
    fs.writeFileSync(shortCopy, SHORT_CODE);
    const batch = runCli(['batch', shortFile, shortCopy, '-o', batchDir, '--sr', String(TEST_SR), '--tail', '0.05',
      '--midi', '--silent']);
    assert.equal(batch.status, 0, batch.stderr);
    assert.ok(fs.existsSync(path.join(batchDir, 'short.wav')));
    assert.ok(fs.existsSync(path.join(batchDir, 'short.mid')));
    assert.ok(fs.existsSync(path.join(batchDir, 'short-copy.wav')));
    assert.ok(fs.existsSync(path.join(batchDir, 'short-copy.mid')));
    parseWav(fs.readFileSync(path.join(batchDir, 'short.wav')));

    // Usage errors → exit 2, stderr only.
    const unknown = runCli(['frobnicate']);
    assert.equal(unknown.status, 2);
    assert.equal(unknown.stdout, '');
    assert.match(unknown.stderr, /Unknown command/);
    const badOption = runCli(['render', tinyFile, '-o', wavFile, '--bits', '32']);
    assert.equal(badOption.status, 2);
    assert.match(badOption.stderr, /16 or 24/);
    const missingOut = runCli(['render', tinyFile]);
    assert.equal(missingOut.status, 2);
    assert.match(missingOut.stderr, /needs -o/);

    // Missing file and compile errors → exit 1, errors on stderr.
    const missing = runCli(['render', path.join(tmp, 'missing.js'), '-o', path.join(tmp, 'x.wav')]);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /cannot read score file/);
    const badFile = path.join(tmp, 'bad.js');
    fs.writeFileSync(badFile, "project({ bpm: 120 });\ntrack('Bad', 'not-an-instrument', {});\n");
    const bad = runCli(['inspect', badFile]);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /compile error/);
    assert.equal(bad.stdout, '');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
