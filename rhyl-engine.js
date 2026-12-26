/*!
 * Rhylead Engine — mix graph, transport session, auditioning, offline rendering.
 */
(function (root, factory) {
  const Core = root.RhylCore || (typeof require === 'function' ? require('./rhyl-core.js') : null);
  const Synth = root.RhylSynth || (typeof require === 'function' ? require('./rhyl-synth.js') : null);
  const api = factory(Core, Synth, root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.RhylAudio = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Core, Synth, root) {
  'use strict';

  if (!Core) throw new Error('Rhylead engine requires rhyl-core.js');
  if (!Synth) throw new Error('Rhylead engine requires rhyl-synth.js');

  const EPS = 1e-7;
  const MAX_RENDER_SECONDS = 20 * 60;

  function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
  function finite(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  function defaultChannel(track) {
    return {
      gain: clamp(finite(track.opts && track.opts.gain, 0.8), 0, 2),
      pan: clamp(finite(track.opts && track.opts.pan, 0), -1, 1),
      reverb: clamp(finite(track.opts && track.opts.reverb, 0.2), 0, 1),
      delay: clamp(finite(track.opts && track.opts.delay, 0.1), 0, 1),
      drive: clamp(finite(track.opts && track.opts.drive, 0), 0, 1),
      mute: !!(track.opts && track.opts.muted),
      solo: false
    };
  }

  function normalizeChannel(track, entry) {
    const base = defaultChannel(track);
    if (!entry || typeof entry !== 'object') return base;
    return {
      gain: clamp(finite(entry.gain, base.gain), 0, 2),
      pan: clamp(finite(entry.pan, base.pan), -1, 1),
      reverb: clamp(finite(entry.reverb, base.reverb), 0, 1),
      delay: clamp(finite(entry.delay, base.delay), 0, 1),
      drive: clamp(finite(entry.drive, base.drive), 0, 1),
      mute: entry.mute === true,
      solo: entry.solo === true
    };
  }

  function smoothParam(param, value, now, timeConstant) {
    if (!param) return;
    try {
      if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
      if (typeof param.setTargetAtTime === 'function') {
        param.setTargetAtTime(value, now, timeConstant === undefined ? 0.012 : timeConstant);
      } else {
        param.value = value;
      }
    } catch (e) {
      try { param.value = value; } catch (err) { /* ignore */ }
    }
  }

  /**
   * A complete, mixing-ready audio graph for one score. It owns the master
   * chain and one channel strip per score track.
   */
  class MixGraph {
    constructor(ctx, score, mixState, options) {
      this.ctx = ctx;
      this.score = score;
      this.mixState = mixState || { channels: {} };
      this.options = options || {};
      this.res = Synth.getResources(ctx);
      this._sources = new Set();
      this.destination = ctx.destination;
      this._trackAnalyserBuffers = new Map();
      this._buildMaster();
      this._buildEffects();
      this._buildTracks();
      this.updateMix(this.mixState);
    }

    _buildMaster() {
      const ctx = this.ctx;
      const score = this.score;
      const master = score.master || {};
      this.masterIn = ctx.createGain();
      this.masterIn.gain.value = 1;

      this.masterShaper = ctx.createWaveShaper();
      this.masterShaper.curve = Synth.createDriveCurve(clamp(finite(master.drive, 0.08), 0, 1));
      this.masterShaper.oversample = '2x';

      this.masterComp = ctx.createDynamicsCompressor();
      this.masterComp.threshold.setValueAtTime(-13, 0);
      this.masterComp.knee.setValueAtTime(16, 0);
      this.masterComp.ratio.setValueAtTime(2.6, 0);
      this.masterComp.attack.setValueAtTime(0.012, 0);
      this.masterComp.release.setValueAtTime(0.24, 0);

      this.masterLimiter = ctx.createDynamicsCompressor();
      this.masterLimiter.threshold.setValueAtTime(-1.2, 0);
      this.masterLimiter.knee.setValueAtTime(0, 0);
      this.masterLimiter.ratio.setValueAtTime(20, 0);
      this.masterLimiter.attack.setValueAtTime(0.0015, 0);
      this.masterLimiter.release.setValueAtTime(0.1, 0);

      this.masterFader = ctx.createGain();
      this.masterFader.gain.value = clamp(finite(master.gain, 0.85), 0, 1.5);

      this.masterAnalyser = ctx.createAnalyser();
      this.masterAnalyser.fftSize = 1024;
      this.masterAnalyser.smoothingTimeConstant = 0.7;
      this._masterBuffer = new Float32Array(1024);

      this.masterIn.connect(this.masterShaper);
      this.masterShaper.connect(this.masterComp);
      this.masterComp.connect(this.masterLimiter);
      this.masterLimiter.connect(this.masterFader);
      this.masterFader.connect(this.masterAnalyser);
      this.masterAnalyser.connect(ctx.destination);
    }

    _buildEffects() {
      const ctx = this.ctx;
      const master = this.score.master || {};
      const beatSec = 60 / (this.score.bpm || 100);

      // Reverb bus with a generated stereo impulse response.
      this.reverbBus = ctx.createGain();
      this.reverbBus.gain.value = 0.9;
      const convolver = ctx.createConvolver();
      const irSeconds = clamp(finite(this.options.reverbSeconds, 2.7), 0.5, 6);
      const ir = Synth.ensureImpulse(this.res, irSeconds);
      convolver.buffer = ir;
      convolver.normalize = false;
      const reverbHP = ctx.createBiquadFilter();
      reverbHP.type = 'highpass';
      reverbHP.frequency.value = 110;
      reverbHP.Q.value = 0.4;
      const reverbLP = ctx.createBiquadFilter();
      reverbLP.type = 'lowpass';
      reverbLP.frequency.value = 9000;
      reverbLP.Q.value = 0.4;
      this.reverbReturn = ctx.createGain();
      this.reverbReturn.gain.value = clamp(finite(master.reverb, 0.9), 0, 2);
      this.reverbBus.connect(convolver);
      convolver.connect(reverbHP);
      reverbHP.connect(reverbLP);
      reverbLP.connect(this.reverbReturn);
      this.reverbReturn.connect(this.masterIn);

      // Ping-pong-ish dotted delay.
      this.delayBus = ctx.createGain();
      this.delayBus.gain.value = 0.85;
      const delaySec = clamp(beatSec * 0.75, 0.06, 1.15);
      this.delayL = ctx.createDelay(2);
      this.delayR = ctx.createDelay(2);
      this.delayL.delayTime.value = delaySec;
      this.delayR.delayTime.value = delaySec;
      const leftPan = ctx.createStereoPanner();
      leftPan.pan.value = -0.42;
      const rightPan = ctx.createStereoPanner();
      rightPan.pan.value = 0.42;
      const leftGain = ctx.createGain();
      leftGain.gain.value = 0.72;
      const rightGain = ctx.createGain();
      rightGain.gain.value = 0.62;
      const feedback = ctx.createGain();
      feedback.gain.value = 0.34;
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = 4300;
      tone.Q.value = 0.4;
      this.delayReturn = ctx.createGain();
      this.delayReturn.gain.value = clamp(finite(master.delay, 0.85), 0, 2);

      this.delayBus.connect(this.delayL);
      this.delayL.connect(this.delayR);
      this.delayR.connect(feedback);
      feedback.connect(tone);
      tone.connect(this.delayL);
      this.delayL.connect(leftGain).connect(leftPan).connect(this.delayReturn);
      this.delayR.connect(rightGain).connect(rightPan).connect(this.delayReturn);
      this.delayReturn.connect(this.masterIn);
    }

    _buildTracks() {
      const ctx = this.ctx;
      this.tracks = new Map();
      const channels = (this.mixState && this.mixState.channels) || {};
      (this.score.tracks || []).forEach((track) => {
        const channel = normalizeChannel(track, channels[track.id]);

        const input = ctx.createGain();
        input.gain.value = 1;

        const filter = ctx.createBiquadFilter();
        const fOpts = (track.opts && track.opts.filter) || {};
        filter.type = fOpts.type || 'lowpass';
        filter.frequency.value = clamp(finite(fOpts.cutoff, 20000), 20, 20000);
        filter.Q.value = clamp(finite(fOpts.q, 0.6), 0.0001, 30);

        const shaper = ctx.createWaveShaper();
        shaper.curve = Synth.createDriveCurve(channel.drive);
        shaper.oversample = '2x';

        const autoVol = ctx.createGain();
        autoVol.gain.value = 1;
        const vol = ctx.createGain();
        vol.gain.value = channel.gain;
        const basePan = ctx.createStereoPanner();
        basePan.pan.value = channel.pan;
        const autoPan = ctx.createStereoPanner();
        autoPan.pan.value = 0;
        const mute = ctx.createGain();
        mute.gain.value = 1;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.68;
        this._trackAnalyserBuffers.set(track.id, new Float32Array(512));

        const reverbAuto = ctx.createGain();
        reverbAuto.gain.value = 1;
        const reverbSend = ctx.createGain();
        reverbSend.gain.value = channel.reverb;
        const delayAuto = ctx.createGain();
        delayAuto.gain.value = 1;
        const delaySend = ctx.createGain();
        delaySend.gain.value = channel.delay;

        input.connect(filter);
        filter.connect(shaper);
        shaper.connect(autoVol);
        autoVol.connect(vol);
        vol.connect(basePan);
        basePan.connect(autoPan);
        autoPan.connect(mute);
        mute.connect(analyser);
        analyser.connect(this.masterIn);
        mute.connect(reverbAuto);
        reverbAuto.connect(reverbSend);
        reverbSend.connect(this.reverbBus);
        mute.connect(delayAuto);
        delayAuto.connect(delaySend);
        delaySend.connect(this.delayBus);

        this.tracks.set(track.id, {
          track: track,
          input: input,
          filter: filter,
          shaper: shaper,
          autoVol: autoVol,
          vol: vol,
          basePan: basePan,
          autoPan: autoPan,
          mute: mute,
          analyser: analyser,
          reverbAuto: reverbAuto,
          reverbSend: reverbSend,
          delayAuto: delayAuto,
          delaySend: delaySend,
          drive: channel.drive,
          gain: channel.gain,
          pan: channel.pan,
          reverb: channel.reverb,
          delay: channel.delay,
          muteState: false
        });
      });
    }

    addSource(node) {
      if (!node) return node;
      this._sources.add(node);
      try {
        if (typeof node.addEventListener === 'function') {
          node.addEventListener('ended', () => { this._sources.delete(node); }, { once: true });
        } else {
          const previous = node.onended;
          node.onended = (event) => {
            this._sources.delete(node);
            if (typeof previous === 'function') {
              try { previous.call(node, event); } catch (e) { /* ignore */ }
            }
          };
        }
      } catch (e) { /* ignore */ }
      return node;
    }

    getTrackInput(trackId) {
      const node = this.tracks.get(trackId);
      return node ? node.input : null;
    }

    getTrackNode(trackId) {
      return this.tracks.get(trackId) || null;
    }

    getTrackIds() {
      return Array.from(this.tracks.keys());
    }

    updateMix(mixState) {
      if (mixState) this.mixState = mixState;
      const state = this.mixState || {};
      const channels = state.channels || {};
      const now = this.ctx.currentTime || 0;

      if (state.masterGain !== undefined) {
        smoothParam(this.masterFader.gain, clamp(finite(state.masterGain, this.score.master.gain), 0, 1.5), now, 0.015);
      }

      let anySolo = false;
      this.tracks.forEach((node) => {
        const ch = normalizeChannel(node.track, channels[node.track.id]);
        if (ch.solo) anySolo = true;
      });

      this.tracks.forEach((node) => {
        const ch = normalizeChannel(node.track, channels[node.track.id]);
        smoothParam(node.vol.gain, ch.gain, now, 0.015);
        smoothParam(node.basePan.pan, ch.pan, now, 0.02);
        smoothParam(node.reverbSend.gain, ch.reverb, now, 0.02);
        smoothParam(node.delaySend.gain, ch.delay, now, 0.02);
        if (Math.abs(ch.drive - node.drive) > 0.001) {
          try { node.shaper.curve = Synth.createDriveCurve(ch.drive); } catch (e) { /* ignore */ }
          node.drive = ch.drive;
        }
        const audible = anySolo ? (ch.solo && !ch.mute) : !ch.mute;
        smoothParam(node.mute.gain, audible ? 1 : 0, now, 0.008);
        node.gain = ch.gain;
        node.pan = ch.pan;
        node.reverb = ch.reverb;
        node.delay = ch.delay;
        node.muteState = !audible;
      });
    }

    _rms(analyser, buffer) {
      if (!analyser) return 0;
      try {
        if (typeof analyser.getFloatTimeDomainData === 'function') {
          analyser.getFloatTimeDomainData(buffer);
          let sum = 0;
          for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
          return Math.sqrt(sum / buffer.length);
        }
        if (typeof analyser.getByteTimeDomainData === 'function') {
          const bytes = new Uint8Array(buffer.length);
          analyser.getByteTimeDomainData(bytes);
          let sum = 0;
          for (let i = 0; i < bytes.length; i++) {
            const v = (bytes[i] - 128) / 128;
            sum += v * v;
          }
          return Math.sqrt(sum / bytes.length);
        }
      } catch (e) { /* ignore */ }
      return 0;
    }

    getTrackLevel(trackId) {
      const node = this.tracks.get(trackId);
      if (!node) return 0;
      let buffer = this._trackAnalyserBuffers.get(trackId);
      if (!buffer || buffer.length !== (node.analyser.fftSize || 512)) {
        buffer = new Float32Array(node.analyser.fftSize || 512);
        this._trackAnalyserBuffers.set(trackId, buffer);
      }
      return this._rms(node.analyser, buffer);
    }

    getMasterLevel() {
      let buffer = this._masterBuffer;
      if (!buffer || buffer.length !== (this.masterAnalyser.fftSize || 1024)) {
        buffer = new Float32Array(this.masterAnalyser.fftSize || 1024);
        this._masterBuffer = buffer;
      }
      return this._rms(this.masterAnalyser, buffer);
    }

    stopSources() {
      this._sources.forEach((node) => {
        try {
          if (typeof node.stop === 'function') node.stop(0);
        } catch (e) { /* ignore */ }
      });
      this._sources.clear();
    }

    dispose() {
      this.stopSources();
      try { this.masterIn.disconnect(); } catch (e) { /* ignore */ }
      try { this.masterAnalyser.disconnect(); } catch (e) { /* ignore */ }
      try { this.masterFader.disconnect(); } catch (e) { /* ignore */ }
      try { this.reverbBus.disconnect(); } catch (e) { /* ignore */ }
      try { this.delayBus.disconnect(); } catch (e) { /* ignore */ }
      this.tracks.clear();
    }
  }

  // ---------------------------------------------------------------------------
  // Arrangement scheduling
  // ---------------------------------------------------------------------------

  function valueAt(points, beat, curve) {
    if (!points || !points.length) return 0;
    if (beat <= points[0][0]) return points[0][1];
    const last = points[points.length - 1];
    if (beat >= last[0]) return last[1];
    let i = 0;
    while (i < points.length - 1 && points[i + 1][0] <= beat) i++;
    if (curve === 'step') return points[i][1];
    const a = points[i];
    const b = points[i + 1] || a;
    if (b[0] === a[0]) return b[1];
    const t = (beat - a[0]) / (b[0] - a[0]);
    return a[1] + (b[1] - a[1]) * t;
  }

  function automationTarget(nodes, param) {
    switch (param) {
      case 'volume': return nodes.autoVol.gain;
      case 'pan': return nodes.autoPan.pan;
      case 'reverb': return nodes.reverbAuto.gain;
      case 'delay': return nodes.delayAuto.gain;
      case 'filter': return nodes.filter.frequency;
      default: return null;
    }
  }

  function scheduleAutomation(graph, track, rangeStart, rangeEnd, when, beatSec) {
    if (!track.automations || !track.automations.length) return;
    const nodes = graph.getTrackNode(track.id);
    if (!nodes) return;
    track.automations.forEach((auto) => {
      const target = automationTarget(nodes, auto.param);
      if (!target) return;
      const initial = valueAt(auto.points, rangeStart, auto.curve);
      // Segments are always scheduled in chronological order, so we must not
      // cancel previously scheduled curves (their segment-end ramp is part of
      // the same continuous automation line).
      target.setValueAtTime(initial, when);
      for (let i = 0; i < auto.points.length; i++) {
        const pt = auto.points[i];
        if (pt[0] <= rangeStart + EPS || pt[0] >= rangeEnd - EPS) continue;
        const t = when + (pt[0] - rangeStart) * beatSec;
        if (auto.curve === 'step') target.setValueAtTime(pt[1], t);
        else if (typeof target.linearRampToValueAtTime === 'function') target.linearRampToValueAtTime(pt[1], t);
        else target.setValueAtTime(pt[1], t);
      }
      if (auto.curve === 'linear' && typeof target.linearRampToValueAtTime === 'function') {
        const endValue = valueAt(auto.points, rangeEnd, 'linear');
        target.linearRampToValueAtTime(endValue, when + Math.max(0.0005, (rangeEnd - rangeStart) * beatSec));
      }
    });
  }

  /**
   * Schedule every event and automation point whose start falls in
   * [rangeStart, rangeEnd). `when` is the audio-clock time for rangeStart.
   */
  function scheduleScoreRange(graph, score, rangeStart, rangeEnd, when, beatSec, options) {
    const opts = options || {};
    if (rangeEnd <= rangeStart + 1e-9) return;
    const clip = opts.clipToRange === true;
    (score.tracks || []).forEach((track) => {
      scheduleAutomation(graph, track, rangeStart, rangeEnd, when, beatSec);
      const notes = track.notes || [];
      for (let i = 0; i < notes.length; i++) {
        const ev = notes[i];
        if (ev.start < rangeStart - EPS) continue;
        if (ev.start >= rangeEnd - EPS) break;
        let durBeats = ev.dur;
        if (clip) durBeats = Math.min(durBeats, rangeEnd - ev.start);
        if (durBeats <= 0) continue;
        const time = when + (ev.start - rangeStart) * beatSec;
        Synth.scheduleVoice(graph, track, ev, time, durBeats * beatSec);
      }
      const ambient = track.ambient || [];
      for (let i = 0; i < ambient.length; i++) {
        const ev = ambient[i];
        if (ev.start < rangeStart - EPS) continue;
        if (ev.start >= rangeEnd - EPS) break;
        let durBeats = ev.dur;
        if (clip) durBeats = Math.min(durBeats, rangeEnd - ev.start);
        if (durBeats <= 0) continue;
        const time = when + (ev.start - rangeStart) * beatSec;
        Synth.scheduleAmbient(graph, track, ev, time, durBeats * beatSec);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Live playback session
  // ---------------------------------------------------------------------------

  class Session {
    constructor(ctx, score, mixState, options) {
      this.ctx = ctx;
      this.score = score;
      this.mixState = mixState || { channels: {} };
      this.options = options || {};
      this.beatSec = 60 / (score.bpm || 100);
      this.totalBeats = score.totalBeats || 0;
      this.started = false;
      this.stopped = false;
      this._timer = null;
      this._nextSegment = 0;

      let loop = null;
      if (this.options.loopEnabled) {
        const region = this.options.loopRegion || score.loop || { start: 0, end: this.totalBeats };
        let start = finite(region.start, 0);
        let end = finite(region.end, this.totalBeats);
        start = clamp(start, 0, this.totalBeats);
        end = clamp(end, 0, this.totalBeats);
        if (end - start > 0.05) loop = { start: start, end: end };
      }
      this.loop = loop;
      const fallbackRegion = loop || { start: 0, end: this.totalBeats };
      let startBeat = finite(this.options.startBeat, 0);
      if (loop) {
        if (startBeat < fallbackRegion.start - EPS || startBeat >= fallbackRegion.end - EPS) startBeat = fallbackRegion.start;
      } else {
        startBeat = clamp(startBeat, 0, this.totalBeats);
        if (startBeat >= this.totalBeats - EPS) startBeat = 0;
      }
      this.originBeat = startBeat;
      this.graph = new MixGraph(ctx, score, this.mixState, {
        reverbSeconds: this.options.reverbSeconds,
        offline: false
      });
      this._lookahead = Math.max(0.15, finite(this.options.lookahead, 2.8));
      this._pumpInterval = Math.max(25, finite(this.options.pumpInterval, 90));
      this._chunkBeats = Math.max(0.5, finite(this.options.chunkBeats, 8));
      this._loopDurSec = loop ? (loop.end - loop.start) * this.beatSec : 0;
      this._firstDur = loop
        ? (loop.end - this.originBeat) * this.beatSec
        : (this.totalBeats - this.originBeat) * this.beatSec;
      this.originCtx = null;
    }

    start() {
      if (this.started) return this;
      this.started = true;
      this.originCtx = this.ctx.currentTime + (this.options.preRoll === undefined ? 0.05 : this.options.preRoll);
      this._pump();
      this._timer = setInterval(() => this._pump(), this._pumpInterval);
      return this;
    }

    _segmentInfo(index) {
      if (this.loop) {
        if (index === 0) {
          return { startBeat: this.originBeat, endBeat: this.loop.end, when: this.originCtx };
        }
        return {
          startBeat: this.loop.start,
          endBeat: this.loop.end,
          when: this.originCtx + this._firstDur + (index - 1) * this._loopDurSec
        };
      }
      const startBeat = this.originBeat + index * this._chunkBeats;
      if (startBeat >= this.totalBeats - EPS) return null;
      const endBeat = Math.min(this.totalBeats, startBeat + this._chunkBeats);
      return {
        startBeat: startBeat,
        endBeat: endBeat,
        when: this.originCtx + (startBeat - this.originBeat) * this.beatSec
      };
    }

    _pump() {
      if (!this.started || this.stopped) return;
      const now = this.ctx.currentTime;
      let guard = 0;
      while (guard++ < 96) {
        const info = this._segmentInfo(this._nextSegment);
        if (!info) break;
        const canSchedule = this._nextSegment === 0 || info.when <= now + this._lookahead;
        if (!canSchedule) break;
        scheduleScoreRange(this.graph, this.score, info.startBeat, info.endBeat, info.when, this.beatSec, {
          clipToRange: !!this.loop
        });
        this._nextSegment++;
      }
      if (!this.loop) {
        const next = this._segmentInfo(this._nextSegment);
        if (!next && this._timer) {
          clearInterval(this._timer);
          this._timer = null;
        }
      }
    }

    getPosition() {
      if (!this.started) return this.originBeat;
      const elapsed = this.ctx.currentTime - this.originCtx;
      if (elapsed <= 0) return this.originBeat;
      if (!this.loop) return Math.min(this.totalBeats, this.originBeat + elapsed / this.beatSec);
      if (elapsed < this._firstDur) return this.originBeat + elapsed / this.beatSec;
      return this.loop.start + ((elapsed - this._firstDur) % this._loopDurSec) / this.beatSec;
    }

    getEndCtxTime() {
      return this.originCtx + (this.totalBeats - this.originBeat) * this.beatSec;
    }

    isEnded() {
      if (this.loop || !this.started) return false;
      return this.ctx.currentTime >= this.getEndCtxTime();
    }

    applyMix(mixState) {
      if (mixState) this.mixState = mixState;
      this.graph.updateMix(this.mixState);
    }

    getTrackLevel(trackId) {
      return this.graph.getTrackLevel(trackId);
    }

    getMasterLevel() {
      return this.graph.getMasterLevel();
    }

    dispose() {
      if (this.stopped) return;
      this.stopped = true;
      if (this._timer) {
        clearInterval(this._timer);
        this._timer = null;
      }
      this.graph.dispose();
    }
  }

  // ---------------------------------------------------------------------------
  // Audition / live-playing graph (one channel, no transport)
  // ---------------------------------------------------------------------------

  class Audition {
    constructor(ctx, score, trackId, mixState) {
      this.ctx = ctx;
      this.score = score;
      this.mixState = mixState || { channels: {} };
      this.track = null;
      if (score && Array.isArray(score.tracks)) {
        this.track = score.tracks.find((t) => t.id === trackId) || null;
      }
      if (!this.track) throw new Error('Audition: track not found: ' + trackId);
      this.trackId = this.track.id;
      const miniScore = Object.assign({}, score, {
        tracks: [this.track],
        sections: [],
        loop: null,
        totalBeats: Math.min(score.totalBeats || 4, 64)
      });
      this.graph = new MixGraph(ctx, miniScore, this.mixState, {
        reverbSeconds: 1.7,
        offline: false
      });
    }

    _when() {
      return this.ctx.currentTime + 0.022;
    }

    playNote(midi, velocity, durationSeconds) {
      const vel = clamp(finite(velocity, 0.82), 0, 1);
      const dur = durationSeconds === undefined ? Synth.auditionDuration(this.track) : Math.max(0.02, finite(durationSeconds, 0.6));
      const when = this._when();
      if (this.track.engine === 'drumkit') {
        const sound = Core.resolveDrum(midi);
        if (sound) Synth.playDrum(this.graph, this.track, sound, when, vel);
        return when;
      }
      Synth.scheduleVoice(this.graph, this.track, { kind: 'note', midi: midi, vel: vel }, when, dur);
      return when;
    }

    playDrum(sound, velocity) {
      const s = Core.resolveDrum(sound);
      if (!s) return 0;
      const when = this._when();
      Synth.playDrum(this.graph, this.track, s, when, clamp(finite(velocity, 0.85), 0, 1));
      return when;
    }

    playAmbient(type, seconds) {
      const dur = Math.max(0.3, finite(seconds, 2.6));
      const when = this._when();
      Synth.scheduleAmbient(this.graph, this.track, {
        kind: 'ambient', type: Core.resolveDrum ? type : type, start: 0, dur: 0, gain: 0.72, fade: 0.22, conf: {}
      }, when, dur);
      return when;
    }

    applyMix(mixState) {
      if (mixState) this.mixState = mixState;
      this.graph.updateMix(this.mixState);
    }

    getTrackLevel() {
      return this.graph.getTrackLevel(this.trackId);
    }

    dispose() {
      this.graph.dispose();
    }
  }

  // ---------------------------------------------------------------------------
  // Offline rendering + WAV encoding
  // ---------------------------------------------------------------------------

  function renderToBuffer(score, mixState, options) {
    const opts = options || {};
    const OfflineCtor = opts.OfflineAudioContext || root.OfflineAudioContext || root.webkitOfflineAudioContext;
    if (!OfflineCtor) return Promise.reject(new Error('OfflineAudioContext is not available in this browser'));
    const sampleRate = clamp(Math.round(finite(opts.sampleRate, 44100)), 22050, 96000);
    const beatSec = 60 / (score.bpm || 100);
    const lead = clamp(finite(opts.leadSeconds, 0.05), 0.01, 1);
    const tail = clamp(finite(opts.tailSeconds, 3.0), 0.2, 12);
    const totalSec = lead + (score.totalBeats || 0) * beatSec + tail;
    if (totalSec > MAX_RENDER_SECONDS) {
      return Promise.reject(new Error('Arrangement is longer than the ' + Math.round(MAX_RENDER_SECONDS / 60) + '-minute render limit'));
    }
    const length = Math.max(1, Math.ceil(totalSec * sampleRate));
    const ctx = new OfflineCtor(2, length, sampleRate);
    const graph = new MixGraph(ctx, score, mixState, {
      offline: true,
      reverbSeconds: clamp(finite(opts.reverbSeconds, 2.7), 0.5, 6)
    });
    scheduleScoreRange(graph, score, 0, score.totalBeats || 0, lead, beatSec, { clipToRange: false });
    return Promise.resolve(ctx.startRendering()).then((buffer) => {
      try { graph.dispose(); } catch (e) { /* ignore */ }
      return buffer;
    });
  }

  function encodeWav(audioBuffer, options) {
    const opts = options || {};
    const sampleRate = audioBuffer.sampleRate;
    const length = audioBuffer.length;
    const channels = Math.min(2, audioBuffer.numberOfChannels || 1);
    const left = audioBuffer.getChannelData(0);
    const right = channels > 1 ? audioBuffer.getChannelData(1) : left;

    // Never clip on export. If the master chain peaks above 0.99, trim it.
    let peak = 0;
    for (let i = 0; i < length; i++) {
      const a = Math.abs(left[i]);
      const b = Math.abs(right[i]);
      if (a > peak) peak = a;
      if (b > peak) peak = b;
    }
    const scale = peak > 0.995 ? 0.995 / peak : 1;
    const bytesPerSample = 2;
    const dataSize = length * channels * bytesPerSample;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);
    function writeString(offset, text) {
      for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
    }
    writeString(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeString(8, 'WAVE');
    writeString(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * channels * bytesPerSample, true);
    view.setUint16(32, channels * bytesPerSample, true);
    view.setUint16(34, 16, true);
    writeString(36, 'data');
    view.setUint32(40, dataSize, true);

    const fadeSamples = Math.min(Math.floor(sampleRate * 0.004), Math.floor(length / 2));
    let offset = 44;
    for (let i = 0; i < length; i++) {
      let envelope = 1;
      if (fadeSamples > 0) {
        if (i < fadeSamples) envelope = i / fadeSamples;
        else if (i >= length - fadeSamples) envelope = (length - 1 - i) / fadeSamples;
      }
      let l = left[i] * scale * envelope;
      let r = right[i] * scale * envelope;
      if (!Number.isFinite(l)) l = 0;
      if (!Number.isFinite(r)) r = 0;
      view.setInt16(offset, Math.max(-32768, Math.min(32767, Math.round(l * 32767))), true);
      offset += 2;
      if (channels > 1) {
        view.setInt16(offset, Math.max(-32768, Math.min(32767, Math.round(r * 32767))), true);
        offset += 2;
      }
    }
    return new Uint8Array(buffer);
  }

  function renderWav(score, mixState, options) {
    return renderToBuffer(score, mixState, options).then((buffer) => {
      const bytes = encodeWav(buffer);
      return {
        bytes: bytes,
        buffer: buffer,
        sampleRate: buffer.sampleRate,
        seconds: buffer.duration,
        blob: (typeof Blob !== 'undefined') ? new Blob([bytes], { type: 'audio/wav' }) : null
      };
    });
  }

  return {
    VERSION: '1.0.0',
    MixGraph: MixGraph,
    Session: Session,
    Audition: Audition,
    scheduleScoreRange: scheduleScoreRange,
    scheduleAutomation: scheduleAutomation,
    renderToBuffer: renderToBuffer,
    encodeWav: encodeWav,
    renderWav: renderWav,
    defaultChannel: defaultChannel,
    normalizeChannel: normalizeChannel,
    MAX_RENDER_SECONDS: MAX_RENDER_SECONDS
  };
});
