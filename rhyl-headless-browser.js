/*!
 * Rhylead Headless (browser runtime)
 *
 * A tiny, UI-free facade over the score compiler, the exact Web Audio mix graph,
 * the offline renderer and the MIDI writer. Use it from a Playwright page, a
 * browser console, or headless.html.
 */
(function (root, factory) {
  const Core = root.RhylCore || (typeof require === 'function' ? require('./rhyl-core.js') : null);
  const Compiler = root.RhylCompiler || (typeof require === 'function' ? require('./rhyl-compiler.js') : null);
  const Synth = root.RhylSynth || (typeof require === 'function' ? require('./rhyl-synth.js') : null);
  const Audio = root.RhylAudio || (typeof require === 'function' ? require('./rhyl-engine.js') : null);
  const Midi = root.RhylMidi || (typeof require === 'function' ? require('./rhyl-midi.js') : null);
  const api = factory(Core, Compiler, Synth, Audio, Midi);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.RhyleadHeadless = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Core, Compiler, Synth, Audio, Midi) {
  'use strict';

  if (!Core || !Compiler || !Audio || !Midi) {
    throw new Error('RhyleadHeadless requires core, compiler, synth, audio engine and MIDI modules');
  }

  function compile(source) {
    return Compiler.compileSource(String(source));
  }

  function defaultMixState(score) {
    const channels = {};
    (score.tracks || []).forEach((track) => {
      channels[track.id] = Audio.defaultChannel(track);
    });
    return {
      masterGain: score.master ? clamp(score.master.gain, 0, 1.5) : 0.85,
      channels: channels
    };
  }

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }

  function summary(score) {
    let events = 0;
    let automations = 0;
    (score.tracks || []).forEach((t) => {
      events += (t.notes || []).length + (t.ambient || []).length;
      automations += (t.automations || []).length;
    });
    return {
      title: score.title,
      bpm: score.bpm,
      meter: score.meter.slice(),
      key: score.key,
      bars: score.bars,
      totalBeats: score.totalBeats,
      loop: score.loop,
      tracks: score.tracks.length,
      events: events,
      automations: automations,
      sections: (score.sections || []).map((s) => ({ name: s.name, start: s.start, end: s.end })),
      warnings: (score.warnings || []).slice(),
      logs: (score.logs || []).slice(),
      engines: score.tracks.reduce((map, t) => { map[t.engine] = (map[t.engine] || 0) + 1; return map; }, {})
    };
  }

  function inspect(sourceOrScore) {
    return summary(typeof sourceOrScore === 'string' ? compile(sourceOrScore) : sourceOrScore);
  }

  async function renderScore(score, options) {
    const opts = options || {};
    const mixState = opts.mixState || opts.mix || defaultMixState(score);
    const engineOptions = {
      sampleRate: opts.sampleRate,
      tailSeconds: opts.tailSeconds,
      leadSeconds: opts.leadSeconds
    };
    const result = await Audio.renderWav(score, mixState, engineOptions);
    return {
      bytes: result.bytes,
      blob: result.blob,
      buffer: result.buffer,
      sampleRate: result.sampleRate,
      seconds: result.seconds,
      peak: result.buffer ? peakOf(result.buffer) : undefined,
      stats: summary(score)
    };
  }

  async function renderSource(source, options) {
    const score = compile(source);
    const result = await renderScore(score, options);
    result.score = score;
    return result;
  }

  function peakOf(buffer) {
    let peak = 0;
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < data.length; i++) {
        const a = Math.abs(data[i]);
        if (a > peak) peak = a;
      }
    }
    return peak;
  }

  async function renderTrack(score, trackId, options) {
    const track = score.tracks.find((t) => t.id === trackId);
    if (!track) throw new Error('Headless: track not found: ' + trackId);
    const opts = options || {};
    const mini = Object.assign({}, score, { tracks: [track], loop: null });
    const mixState = {
      masterGain: opts.mixState && Number.isFinite(Number(opts.mixState.masterGain))
        ? Number(opts.mixState.masterGain)
        : (score.master ? score.master.gain : 0.85),
      channels: {}
    };
    mixState.channels[track.id] = opts.mixState && opts.mixState.channels && opts.mixState.channels[track.id]
      ? Audio.normalizeChannel(track, opts.mixState.channels[track.id])
      : Audio.defaultChannel(track);
    const result = await renderScore(mini, Object.assign({}, opts, { mixState: mixState }));
    return Object.assign({ trackId: track.id, name: track.name, instrument: track.engine }, result);
  }

  async function renderStems(score, options) {
    const tracks = score.tracks || [];
    const stems = [];
    for (let i = 0; i < tracks.length; i++) {
      const track = tracks[i];
      const stem = await renderTrack(score, track.id, options);
      stems.push(stem);
      if (options && typeof options.onProgress === 'function') {
        options.onProgress({ phase: 'stem', index: i, total: tracks.length, trackId: track.id, name: track.name });
      }
    }
    return stems;
  }

  function encodeMidi(score, mixState) {
    return Midi.encodeMidi(score, mixState || defaultMixState(score));
  }

  function scoreFromMidi(arrayBuffer, fileName) {
    const parsed = Midi.parseMidi(arrayBuffer);
    const generated = Midi.midiToCode(parsed, fileName || 'Imported MIDI');
    const score = compile(generated.code);
    return { parsed: parsed, generated: generated, score: score };
  }

  function scoreToMidiCode(arrayBuffer, fileName) {
    const parsed = Midi.parseMidi(arrayBuffer);
    return Midi.midiToCode(parsed, fileName || 'Imported MIDI');
  }

  return {
    version: '1.0.0',
    runtime: 'webaudio',
    compile: compile,
    inspect: inspect,
    summary: summary,
    defaultMixState: defaultMixState,
    renderScore: renderScore,
    renderSource: renderSource,
    renderTrack: renderTrack,
    renderStems: renderStems,
    encodeMidi: encodeMidi,
    parseMidi: function (arrayBuffer) { return Midi.parseMidi(arrayBuffer); },
    scoreFromMidi: scoreFromMidi,
    scoreToMidiCode: scoreToMidiCode
  };
});
