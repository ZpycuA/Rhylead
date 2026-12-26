/* Minimal Web Audio mock used only by the Node test suite. */
'use strict';
const Core = require('../rhyl-core.js');

class FakeParam {
  constructor(value) { this.value = value === undefined ? 0 : value; this.events = []; }
  setValueAtTime(v, t) { this.value = v; this.events.push({ type: 'set', v, t }); return this; }
  linearRampToValueAtTime(v, t) { this.value = v; this.events.push({ type: 'lin', v, t }); return this; }
  exponentialRampToValueAtTime(v, t) {
    if (!(v > 0)) throw new Error('exponential ramp target must be > 0, got ' + v);
    this.value = v; this.events.push({ type: 'exp', v, t }); return this;
  }
  setTargetAtTime(v, t) { this.value = v; this.events.push({ type: 'target', v, t }); return this; }
  cancelScheduledValues(t) { this.events = this.events.filter(e => e.t < t); return this; }
}

let nodeId = 0;
class FakeNode {
  constructor(ctx, kind) {
    this.context = ctx; this.kind = kind; this.id = ++nodeId;
    this._listeners = {}; this.onended = null; this._connections = [];
  }
  connect(dest) { this._connections.push(dest); return dest; }
  disconnect() { this._connections = []; }
  addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn); }
  dispatchEnded() {
    (this._listeners.ended || []).slice().forEach(fn => fn({ target: this }));
    if (this.onended) this.onended({ target: this });
  }
}
class FakeGain extends FakeNode { constructor(ctx) { super(ctx, 'gain'); this.gain = new FakeParam(1); } }
class FakeOscillator extends FakeNode {
  constructor(ctx) {
    super(ctx, 'osc'); this.type = 'sine'; this.frequency = new FakeParam(440); this.detune = new FakeParam(0);
    this._started = false; this._stopped = false; this.startTime = null; this.stopTime = null;
  }
  start(t) { this._started = true; this.startTime = t; this.context._sources.push(this); }
  stop(t) { this._stopped = true; this.stopTime = t; this.context._stopped.push(this); }
  setPeriodicWave(w) { this.wave = w; }
}
class FakeBufferSource extends FakeNode {
  constructor(ctx) {
    super(ctx, 'buffer'); this.buffer = null; this.loop = false; this.loopStart = 0; this.loopEnd = 0;
    this.playbackRate = new FakeParam(1); this._started = false; this._stopped = false; this.startTime = null; this.stopTime = null;
  }
  start(t, offset) { this._started = true; this.startTime = t; this.offset = offset; this.context._sources.push(this); }
  stop(t) { this._stopped = true; this.stopTime = t; this.context._stopped.push(this); }
}
class FakeBiquad extends FakeNode {
  constructor(ctx) { super(ctx, 'biquad'); this.type = 'lowpass'; this.frequency = new FakeParam(350); this.Q = new FakeParam(1); this.gain = new FakeParam(0); }
}
class FakeShaper extends FakeNode { constructor(ctx) { super(ctx, 'shaper'); this.curve = null; this.oversample = 'none'; } }
class FakeCompressor extends FakeNode {
  constructor(ctx) { super(ctx, 'compressor'); this.threshold = new FakeParam(-24); this.knee = new FakeParam(30); this.ratio = new FakeParam(12); this.attack = new FakeParam(0.003); this.release = new FakeParam(0.25); }
}
class FakeAnalyser extends FakeNode {
  constructor(ctx) { super(ctx, 'analyser'); this.fftSize = 2048; this.smoothingTimeConstant = 0.8; this._data = new Float32Array(2048); }
  getFloatTimeDomainData(arr) { arr.set(this._data.subarray(0, arr.length)); }
}
class FakeDelay extends FakeNode { constructor(ctx, max) { super(ctx, 'delay'); this.delayTime = new FakeParam(0); this.maxDelayTime = max; } }
class FakePanner extends FakeNode { constructor(ctx) { super(ctx, 'panner'); this.pan = new FakeParam(0); } }
class FakeConvolver extends FakeNode { constructor(ctx) { super(ctx, 'convolver'); this.buffer = null; this.normalize = true; } }

class FakeBuffer {
  constructor(channels, length, sampleRate) {
    this.numberOfChannels = channels; this.length = length; this.sampleRate = sampleRate;
    this.duration = length / sampleRate; this._ch = [];
    for (let i = 0; i < channels; i++) this._ch.push(new Float32Array(length));
  }
  getChannelData(i) { return this._ch[i]; }
}

class FakeContext {
  constructor(options) {
    this.currentTime = 0; this.sampleRate = (options && options.sampleRate) || 48000;
    this.destination = new FakeNode(this, 'destination');
    this._sources = []; this._stopped = [];
  }
  createGain() { return new FakeGain(this); }
  createOscillator() { return new FakeOscillator(this); }
  createBufferSource() { return new FakeBufferSource(this); }
  createBiquadFilter() { return new FakeBiquad(this); }
  createWaveShaper() { return new FakeShaper(this); }
  createDynamicsCompressor() { return new FakeCompressor(this); }
  createAnalyser() { return new FakeAnalyser(this); }
  createDelay(max) { return new FakeDelay(this, max); }
  createStereoPanner() { return new FakePanner(this); }
  createConvolver() { return new FakeConvolver(this); }
  createPeriodicWave(real, imag) { return { real, imag }; }
  createBuffer(channels, length, sampleRate) { return new FakeBuffer(channels, length, sampleRate); }
  advance(seconds) { this.currentTime += seconds; }
  fireEnded() { this._sources.forEach(s => { try { s.dispatchEnded(); } catch (e) {} }); }
}

class FakeOfflineContext extends FakeContext {
  constructor(channels, length, sampleRate) {
    super({ sampleRate });
    this.numberOfChannels = channels; this.length = length; this.rendered = false;
  }
  startRendering() {
    this.rendered = true;
    const buffer = new FakeBuffer(this.numberOfChannels, this.length, this.sampleRate);
    // A tiny deterministic signal makes WAV encoding testable.
    if (buffer.length > 1000) {
      const ch = buffer.getChannelData(0);
      for (let i = 0; i < Math.min(2000, ch.length); i++) ch[i] = Math.sin(i * 0.05) * 0.2;
    }
    return Promise.resolve(buffer);
  }
}

module.exports = { FakeContext, FakeOfflineContext, FakeBuffer, FakeParam, FakeNode };
