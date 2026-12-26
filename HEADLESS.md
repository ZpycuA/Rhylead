# Rhylead Headless

Rhylead Headless is a dependency-free, deterministic software DSP renderer for
Rhylead scores. It compiles and renders the same player code used by the
browser studio, in plain Node.js (or in any UMD environment with the Rhylead
globals loaded), without a browser, Web Audio, native modules, or the network.

It is **not** the browser playback engine. `rhyl-synth.js` + `rhyl-engine.js`
remain the reference Web Audio playback path. The headless renderer consumes the
same compiled score and the same instrument presets (`ENGINE_DEFAULTS`) and
mirrors the mixer, sends, automation and master chain as closely as practical.
See [Fidelity notes and limitations](#fidelity-notes-and-limitations).

Headless files:

| File | Purpose |
| --- | --- |
| `rhyl-headless.js` | UMD/CommonJS library: DSP renderer, WAV encoder, file helpers |
| `bin/rhylead.js` | Executable command line interface (Node built-ins only) |
| `tests/headless.test.js` | Node test suite (`node:test`) |
| `rhyl-headless-browser.js` | Separate exact Web Audio browser facade |
| `headless.html` | UI-free page exposing `window.RhyleadHeadless` |
| `tests/headless-browser.test.js` | Browser facade test using a fake `OfflineAudioContext` |
| `HEADLESS.md` | This document |

The headless subsystem is additive: it consumes the existing compiler, instrument presets, MIDI writer and mix semantics. The browser studio's Web Audio engine is the reference playback path and is not replaced by the software renderer.

---

## Quick start

```bash
# Render a score with its default sample rate (44.1 kHz, 16-bit stereo WAV)
node bin/rhylead.js render song.js -o song.wav

# Fast, smaller preview for development and tests
node bin/rhylead.js render song.js -o preview.wav --sr 22050 --to 16 --tail 1

# Inspect the compiled arrangement before rendering
node bin/rhylead.js inspect song.js
node bin/rhylead.js inspect song.js --json
```

Programmatic:

```js
const fs = require('node:fs');
const Headless = require('./rhyl-headless.js');

const result = Headless.renderSource(fs.readFileSync('song.js', 'utf8'), {
  sampleRate: 44100,
  tailSeconds: 3,       // default
  leadSeconds: 0.05,    // default
  onProgress: (info) => console.log(Math.round(info.progress * 100) + '%')
});

console.log(result.seconds, 'seconds; peak', result.peak);
fs.writeFileSync('song.wav', Headless.encodeWav(result.pcm, result.sampleRate, { bits: 16 }));
```

`renderScore` and `renderSource` are synchronous. For long browser renders run
them in a Web Worker; the CLI runs one render synchronously in its own process.

---

## Programmatic API (`rhyl-headless.js`)

Loading:

- **Node:** `const Headless = require('./rhyl-headless.js')`. At load it requires
  `rhyl-core.js`, `rhyl-synth.js`, `rhyl-compiler.js` and `rhyl-midi.js` from the
  same directory. `fs`/`path` are required lazily, only when a file helper is
  called.
- **Browser (UMD):** load `rhyl-core.js`, `rhyl-compiler.js`, `rhyl-synth.js`,
  `rhyl-midi.js` (optional), then `rhyl-headless.js` with ordinary `<script>`
  tags. They install `window.RhylCore`, `window.RhylCompiler`,
  `window.RhylSynth`, `window.RhylMidi` and `window.RhylHeadless`. When `require`
  is unavailable the library uses those globals.
- `VERSION` is `"1.0.0"`.
- Also exported for diagnostics: `DEFAULTS`, `DEFAULT_SAMPLE_RATE`,
  `MIN_SAMPLE_RATE`, `MAX_SAMPLE_RATE`, `BLOCK_SIZE`, `SUPPORTED_ENGINES`,
  `AMBIENT_TYPES`, and `_internal` (DSP building blocks used by tests). Treat
  `_internal` as unstable.

### `renderScore(score, options) -> result`

Renders a compiled score object.

`result` shape:

```js
{
  sampleRate: 44100,
  seconds: 2.966,            // actual rendered length in seconds
  channels: 2,
  pcm: [Float32ArrayLeft, Float32ArrayRight],
  peak: 0.812,               // float peak after normalization/fades
  stats: {
    samples, channels, sampleRate, seconds,
    peak, rms, peakDb, rmsDb,
    clippedSamples,          // float samples with |x| > 1 at stats time
    nonFiniteSamples,        // replaced by 0 during final safety pass
    fromBeat, toBeat, totalBeats,
    leadSeconds, tailSeconds, requestedSeconds,
    normalized,              // false or the target peak
    soloActive,              // true when any mixState channel has solo:true
    tracks,                  // tracks in the score
    audibleTracks,           // tracks audible under mute/solo rules
    eventsActivated,         // events that started inside the render range
    voicesCreated,           // voices actually instantiated
    tracksRendered,
    reverbSeconds
  }
}
```

Plain float PCM is returned. `bits` is validated by `renderScore` when supplied
but only matters to the WAV helpers (`encodeWav`, `renderWavBuffer`, `writeWav`).
`seconds` is `samples / sampleRate` for the actual buffer, which may be up to one
sample longer than `leadSeconds + (toBeat - fromBeat) * (60 / bpm) + tailSeconds`
because the length is rounded up.

Options:

| Option | Default | Meaning |
| --- | --- | --- |
| `sampleRate` | `44100` | Integer 8000–192000. Finite values are rounded/clamped into range. |
| `leadSeconds` | `0.05` | Pre-roll before the first rendered beat, clamped 0–10. |
| `tailSeconds` | `3` | Audio after the last rendered beat, clamped 0–60. |
| `fromBeat` | `0` | First beat to render. Clamped to `[0, totalBeats]`. |
| `toBeat` | `score.totalBeats` | Exclusive end beat. Clamped to `[fromBeat, totalBeats]`. An empty range throws. |
| `normalize` | `false` | `true` scales the whole mix to peak `0.95`; a number between 0 and 1 scales to that peak (clamped to `0.01`–`1`). |
| `mixState` | none | Mixer overrides; see below. `options.mix` is accepted as an alias. |
| `onProgress` | none | `info => void`, called at 0%, about every 1%, and at completion. |
| `bits` | `16` (validated) | `16` or `24`; validated for early errors, not used by the float renderer. |
| `reverbSeconds` | `2.7` | RT60 of the algorithmic reverb, clamped 0.3–12. |
| `edgeFadeSeconds` | `0.004` | Linear fade-in/out applied to the final PCM, clamped 0–0.5. `0` disables it. |
| `maxSeconds` | `1200` | Safety limit for a single render, clamped 1–3600. Exceeding it throws. |
| `mixState` alias `mix` | none | `{ masterGain?, channels? }`. |

`onProgress` info:

```js
{ phase: 'render', progress, seconds, totalSeconds, block, blocks, sampleRate, title }
```

Progress is monotonic and reaches exactly `1`. It does not affect the audio.

#### Mixer (`mixState`)

```js
mixState = {
  masterGain: 0.85,               // optional, 0..1.5, overrides score.master.gain
  channels: {
    'track-id': {
      gain: 0.8, pan: 0, reverb: 0.2, delay: 0.1, drive: 0,
      mute: false, solo: false
    }
  }
}
```

Semantics mirror `rhyl-engine.js`:

- A channel entry replaces the track defaults for gain/pan/reverb/delay/drive.
  `mute` and `solo` are booleans (`entry.mute === true`,
  `entry.solo === true`). If there is no entry, defaults come from
  `track.opts` (including `track.opts.muted`).
- `gain` is clamped 0–2; `pan` −1–1; `reverb`/`delay` 0–1; `drive` 0–1.
- If **any** channel has `solo: true`, only channels with `solo: true` **and**
  `mute: false` are audible. Otherwise all channels with `mute: false` are
  audible. Inaudible tracks are not synthesized.
- `masterGain` is the master fader after the master drive/compressor/limiter.
- The default master values if the score has no `master` object are
  `{ gain: 0.85, reverb: 0.9, delay: 0.85, drive: 0.08 }`.

#### Track filter, drive and automation

Each track's signal chain mirrors the browser graph:

```
voices → track filter (opts.filter: type, cutoff, q)
       → drive waveshaper (mixState drive)
       → automation volume × channel gain
       → base pan + automation pan (Web Audio stereo-input panner law)
       → mute/solo gate
       → dry to master input
       → automation reverb × channel reverb × 0.9 → reverb bus
       → automation delay   × channel delay   × 0.85 → delay bus
```

Automation parameters and semantics match the browser engine:

- `volume`, `reverb`, `delay` are **multipliers** on the channel values.
- `pan` is an **offset** added to the channel pan.
- `filter` is an **absolute cutoff in Hz** and replaces the static cutoff.
- Curves are `linear` or `step`; values before the first point and after the
  last point hold the first/last value.
- Automation is evaluated at 128-sample block boundaries. Linear parameters are
  interpolated across the block; `step` changes take effect at the next block
  boundary (≤ 2.9 ms at 44.1 kHz); filter cutoff is updated per block. A curve
  corner that falls inside a single block is reduced to its endpoint values.

Supported track filter types: `lowpass` (default), `highpass`, `bandpass`,
`notch`, `allpass`, `peaking`, `lowshelf`, `highshelf`. The score API has no
filter gain field, so peaking/shelf gain is 0 dB when used through the compiler.

### `renderSource(code, options) -> result`

Compiles score source with `rhyl-compiler.js` and calls `renderScore`. Compile
errors propagate as thrown `Error`s (the compiler attaches `.line` when it can).

### `renderStems(score, options) -> stemSet`

Renders per-track stereo stems. Extra options on top of `renderScore`:

| Option | Default | Meaning |
| --- | --- | --- |
| `mode` | `'dry'` | `'dry'`: post-fader track signal including the track filter, drive, gain, pan, automation and mute/solo, but **no** shared reverb/delay and **no** master chain. `'full'` (alias `'wet'`): each stem is rendered through its own copy of the full send effects and master chain. |
| `onlyAudible` | `false` | If `true`, omit stems for tracks that are inaudible under mute/solo. Alias: `omitInaudible`. |
| `wav` | `false` | If `true` (or `format: 'wav'`), add a `wav` `Uint8Array` to each stem. |
| `bits` | `16` | Bit depth used for `stem.wav` when `wav`/`format` asks for it. |

Return shape:

```js
{
  sampleRate, seconds, channels: 2,
  mode: 'dry',                         // or 'full'
  peak,                                // maximum absolute sample across all stems
  stats: {
    samples, sampleRate, seconds, stems, audibleStems, mode,
    normalized,                        // false or target peak
    peak, stemRmsAverage,              // sqrt(mean(stem.rms²))
    voicesCreated, eventsActivated, soloActive, fromBeat, toBeat, totalBeats
  },
  stems: [{
    id, name, index, order,
    engine, instrument,                // e.g. 'epiano', 'drumkit', 'ambient'
    label, audible, muted, solo,
    channel: { gain, pan, reverb, delay, drive },
    sampleRate, seconds, channels: 2,
    peak, rms,
    pcm: [Float32ArrayLeft, Float32ArrayRight],
    voicesCreated, eventsActivated,
    wav                                // only when requested
  }]
}
```

Important details:

- By default **all** score tracks produce a stem. A track that is inaudible
  under mute/solo gets a zero-filled buffer, `audible: false`, and no voices.
  Use `onlyAudible: true` to skip those entirely.
- `renderStems` applies `options.normalize` to **each stem independently**, not
  to the sum. Unnormalized dry stems add up to the full pre-master, pre-send
  track sum (before the shared effects and master fader). Unnormalized **full**
  stems do not sum back to the master mix exactly because the master compressor
  and limiter are nonlinear.
- `seconds`, boundary lengths, `fromBeat`/`toBeat`, `lead`/`tail`, edge fades
  and sample rate follow `renderScore`.
- `renderStems` holds every returned stem's PCM (and optionally WAV) in memory
  at once. See [Memory expectations](#performance-and-memory-expectations).

### `encodeWav(pcm, sampleRate, options) -> Uint8Array`

Encodes PCM as a RIFF/WAVE file: PCM format tag 1, 44-byte canonical header,
16-bit or 24-bit little-endian signed samples, 1 or 2 channels.

- `pcm` may be `[left, right]` (stereo), a single channel array/typed array
  (mono), or a `renderScore`/`renderSource` result object. When a result object
  is passed, `sampleRate` may be omitted.
- `options.bits`: `16` (default) or `24`; anything else throws.
- `options.normalize`: `false` (default) / `true` → peak 0.95 / a number target.
  Normalization occurs before quantization.
- Samples outside [-1, 1] are hard-clipped. `NaN`/`±Infinity` become 0. 16-bit
  uses a 32767 scale; 24-bit uses 8388607.
- `encodeWav` does **not** apply edge fades; `renderScore` already does. It does
  not auto-trim hot mixes. Use `normalize`/`renderScore({ normalize: true })` for
  headroom. Pass `bits` to the render helpers or to `encodeWav`.
- Throws on mismatched channel lengths, unsupported bit depth, invalid PCM
  shapes, or audio too large for RIFF's 32-bit sizes.

### `renderWavBuffer(scoreOrSource, options) -> Uint8Array`

Renders the score (or source string) with `options` and encodes it with
`options.bits` (default 16). `options.normalize` is applied during rendering.

### `writeWav(scoreOrResult, filePath, options) -> info` (Node only)

Accepts a compiled score, a source string, or a result object. Renders if
needed, encodes, creates missing parent directories, and writes the file.
Returns:

```js
{ path, bytes, sampleRate, seconds, bitDepth, peak }
```

When a result object is passed, `options.normalize` (if provided) is applied at
encoding time; when a score/source is passed, normalization happens in the
render. Requires `fs` and `path` lazily, so loading the library never touches
the file system.

### `renderToFile(scoreOrSource, filePath, options) -> info` (Node only)

Alias of `writeWav` that accepts a compiled score or source code. Returns the
same info object.

### `describeScore(score) -> summary`

Validates and describes a compiled score without rendering. Used by
`rhylead inspect`. Throws for malformed scores (missing tracks, invalid engine,
non-positive bpm, etc.).

Summary fields: `ok`, `title`, `artist`, `bpm`, `meter`, `key`, `swing`, `seed`,
`barBeats`, `totalBeats`, `bars`, `durationSeconds`, `loop`, `master`,
`sections`, `warnings`, `logs`, `trackCount`, `eventCount`
(`{ melodic, drum, ambient, total, automationLanes }`), `automationLaneCount`,
and `tracks[]` with:

```js
{
  index, id, name, instrument, engine, label, family, program, color,
  opts,                                   // copy of track.opts
  events: { melodic, drum, ambient, total },
  firstEventBeat, lastEventEndBeat,       // notes, ambience and automation points
  automationLanes: [{ param, curve, points: [[beat, value], ...] }],
  automationLaneCount
}
```

`durationSeconds` uses `totalBeats` and the score tempo. MIDI events or notes
outside the score's length are counted as stored.

### `encodeMidi(score, mixState) -> Uint8Array`

Convenience wrapper around `rhyl-midi.js`'s `encodeMidi(score, mixState)`.
`options.mixState.channels` may carry gain/pan (the MIDI encoder uses channel
volume and pan). No headless rendering is involved.

### Supported instruments and ambience

Instrument engine IDs (all 15):

`epiano`, `piano`, `organ`, `pad`, `strings`, `choir`, `bass`, `lead`, `brass`,
`pluck`, `bell`, `marimba`, `kalimba`, `drumkit`, `ambient`.

Drum sounds (all 10): `kick`, `snare`, `hat`, `openhat`, `clap`, `tom`, `rim`,
`shaker`, `cowbell`, `crash`.

Ambient types (all 8): `rain`, `wind`, `ocean`, `vinyl`, `stream`, `fire`,
`room`, `riser`.

The instrument preset object is built like the browser synth:
`Object.assign({}, ENGINE_DEFAULTS[engine], track.opts.synth)`. For `drumkit`,
`track.opts.synth` is used alone. Ambient layers use the fixed layer recipes
from `rhyl-synth.js`; risers honor `conf.startFreq` / `conf.endFreq`.

### Events, timing and loop handling

- Times in the score are beats. Seconds per beat = `60 / score.bpm`.
- Events are scheduled in the score's full timeline order. `score.loop` and the
  loop fields are **ignored by the renderer** (no transport repetition); the
  exported arrangement is the full timeline, matching the browser's offline
  render semantics.
- Notes/drum hits/ambient events with `start < fromBeat` or
  `start >= toBeat` are skipped. Durations that would cross `toBeat` are cut at
  `toBeat`. This mirrors `scheduleScoreRange(..., clipToRange)`. Notes that
  began before `fromBeat` and are still sounding are not partially rendered.
- A note's amplitude gate is at least 5 ms; durations shorter than 5 ms are
  clamped like the browser synth's scheduling helpers.
- Humanization and swing are already baked into event start times by the
  compiler; the renderer uses those times as-is.
- Drum events use the sound name, not MIDI pitch. The voice lifetime comes from
  each drum's decay, not from the event duration.

---

## CLI (`bin/rhylead.js`)

The file starts with `#!/usr/bin/env node` and uses only Node built-ins (`fs`,
`path`) plus the local Rhylead modules. If the executable bit is not preserved
by a host filesystem, invoke it as `node bin/rhylead.js ...`. The authoring host
is a host filesystem that rejects `chmod` (`EPERM`), so the file was delivered
with mode `0660`; set `0755` when packaging or use the `node` invocation.

```text
rhylead <command> [options]
rhylead --help
rhylead --version
```

Commands: `render`, `inspect`, `midi`, `stems`, `batch`, `help [command]`.
All commands accept `-h`/`--help`. `--version` prints `rhylead 1.0.0`.

### `rhylead render <score.js|-> -o <out.wav> [options]`

| Flag | Meaning |
| --- | --- |
| `-o, --out <file>` | Required. WAV path. `-` writes WAV bytes to stdout. |
| `--sr <hz>` (alias `--sample-rate`) | Integer 8000–192000, default 44100. |
| `--bits <16\|24>` | PCM bit depth, default 16. |
| `--tail <seconds>` | 0–60, default 3. |
| `--lead <seconds>` | 0–10, default 0.05. |
| `--normalize` | Normalize the mix peak to 0.95. |
| `--from <beat>` | First beat (default 0). |
| `--to <beat>` | Exclusive end beat (default score length). Must be > `--from`. |
| `--stems <dir>` | Also write dry stems + `manifest.json` (audible tracks only). |
| `--midi <file>` | Also export a MIDI file. |
| `--silent` | No progress bars, summaries or warnings. Errors still go to stderr. |

`--stems` during `render` always uses dry stems. Use the `stems` command for
full-chain stems.

### `rhylead inspect <score.js|-> [--json]`

Compiles/validates the score and prints tempo, timing, master settings, loop,
sections, tracks, event counts, per-track automation lanes, warnings and
compile logs. `--json` prints the `describeScore` summary as JSON (including
`ok: true`). Compile errors are printed to stderr with a source line when
available.

### `rhylead midi <score.js|-> [-o <out.mid>] [--silent]`

Exports a format-1 MIDI file. With a file input and no `-o`, writes
`<input-basename-without-extension>.mid` beside the input. With stdin (`-`) and
no `-o`, MIDI bytes go to stdout and the summary goes to stderr.

### `rhylead stems <score.js|-> -o <dir> [options]`

| Flag | Meaning |
| --- | --- |
| `-o, --out <dir>` | Required output directory. |
| `--sr`, `--bits`, `--tail`, `--lead`, `--normalize`, `--from`, `--to`, `--silent` | Same meanings as `render`. |
| `--mode <dry\|full>` | Stem mode, default `dry`. `full` renders each stem through its own copy of shared effects + master chain. |

Only tracks audible under mute/solo are written. Files are
`NNN-<track-id>.wav` (two-digit one-based order prefix, sanitized track id) plus
`manifest.json`:

```json
{
  "title": "...", "generator": "rhylead 1.0.0",
  "sampleRate": 44100, "seconds": 12.34, "channels": 2,
  "mode": "dry", "bitDepth": 16, "normalized": false,
  "tracks": [
    { "file": "01-keys.wav", "id": "keys", "name": "Keys", "instrument": "epiano",
      "audible": true, "peakDb": -6.2, "rms": 0.083, "bytes": 1234567 }
  ]
}
```

The `render --stems` convenience writes the same kind of directory.

### `rhylead batch <files...> -o <dir> [options]`

Renders several score files into one directory. WAVs are named from input
basenames (extension removed); duplicate basenames get `-2`, `-3`, ... suffixes.
A failing file is reported to stderr and the batch continues; exit code is 1 if
any file failed. At most one input may be `-` (stdin), whose output is named
`stdin.wav`.

Flags: `-o/--out <dir>` (required), `--sr`, `--bits`, `--tail`, `--lead`,
`--normalize`, `--midi` (flag: also write a `.mid` next to each WAV, named from
the same base), `--silent`, `-h/--help`. Batch has no `--from`/`--to`/`--stems`.

### Input, output and errors

- `<score.js|->`: `-` reads player code from stdin. An empty input is an error.
- A WAV-target of `-` on `render` sends binary only to stdout; summaries and
  progress go to stderr. Likewise, `midi -` without `-o` sends MIDI to stdout.
- Long options accept `--opt value` and `--opt=value`. `--` ends options.
- Warnings from compilation are printed to stderr unless `--silent`.
- If the float mix exceeds full scale, `render`/`batch` print a warning when
  not silent; the WAV is clipped. Use `--normalize`.
- Progress: TTY progress redraws on stderr at each whole percent; non-TTY
  progress is written at 20% steps. `--silent` disables it.
- Exit codes: `0` success, `1` file/compile/render error, `2` usage error.
- Unknown commands/options, bad numeric values and missing required arguments
  produce a usage error (exit 2) and a hint to use `--help`. Errors never go to
  stdout.
- `RHYLEAD_DEBUG=1` adds a stack trace for unexpected (non-CLI) exceptions.

Examples:

```bash
rhylead render song.js -o song.wav --sr 44100 --bits 24 --normalize
rhylead render - -o out.wav --to 16 < song.rhyl.js
rhylead render song.js -o song.wav --stems stems --midi song.mid
rhylead inspect song.js --json
rhylead midi song.js -o song.mid
rhylead stems song.js -o stems --mode full
rhylead batch scores/*.js -o out --midi --sr 22050
```

---

## Fidelity notes and limitations

The headless renderer is designed to sound like the studio, not to be a
sample-for-sample clone of Web Audio. The following are the deliberate
approximations and known differences.

### Signal path and shared effects

- **Reverb:** the browser convolves a generated stereo, unit-energy, 2.7 s
  exponentially decaying noise impulse (T60 = `reverbSeconds`) and then applies
  an 110 Hz high-pass and 9 kHz low-pass. Headless uses an **8-line feedback
  delay network**: prime-ish delays 37.5–83.3 ms, an orthogonal Hadamard
  feedback matrix, per-loop one-pole damping (6 kHz), two Schroeder allpass
  diffusers per input, and the same 110 Hz/9 kHz output filters. The decay time
  and brightness are in the same range, but the impulse response, density and
  stereo image are not identical. The send gain 0.9 and master reverb return
  (`master.reverb`) are applied around it. Output level was tuned by ear/level
  against the dry bus, not by matching the convolution energy exactly.
- **Delay:** dotted-8th ping-pong-style delay implemented directly from the
  browser graph: delay = `clamp(0.75 * 60 / bpm, 0.06, 1.15)` seconds, bus gain
  0.85, feedback 0.34, feedback-path low-pass 4.3 kHz, 0.72 gain with pan −0.42
  on the left tap and 0.62 gain with pan +0.42 on the right tap, master delay
  return (`master.delay`). This is a close mirror; it does not emulate Web Audio
  node startup details.
- **Master drive:** the same `tanh` waveshaper formula and 2048-point lookup
  curve as `Synth.createDriveCurve`, with linear interpolation and input
  clamping to [-1, 1]. The browser's 2x oversampling is not modeled.
- **Compressor:** feed-forward stereo RMS detector, soft knee, mirrored
  parameters (threshold −13 dB, knee 16 dB, ratio 2.6, attack 12 ms, release
  240 ms), with detection at 128-sample block rate and gain interpolation across
  the block. Web Audio's built-in compressor has implementation-specific
  detector and makeup behavior, so this is an approximation. No extra makeup
  gain is added; the master fader follows.
- **Limiter:** a per-sample peak detector with attack 1.5 ms and release
  100 ms that aims for a hard ceiling at −1.2 dBFS. It approximates the browser's
  ratio-20 limiter and avoids a per-sample `pow()`. This can be slightly more
  aggressive on peaks that exceed the ceiling.
- **Master fader:** `mixState.masterGain` if provided, else
  `score.master.gain`, clamped 0–1.5, applied after drive/compressor/limiter.
- **Reverb/delay controls:** `master.reverb` and `master.delay` are return gains
  clamped 0–2; `master.drive` is 0–1; defaults match the compiler.
- **Track panning:** uses the Web Audio `StereoPannerNode` law for stereo
  inputs (including the extra energy at hard pan that Web Audio permits), with
  the channel pan plus automation offset clamped to [-1, 1].
- **Automation:** mirror of the browser parameter semantics listed above, but
  evaluated at 128-sample control rate. Channel sends are post-pan and
  post-mute, exactly like the browser graph. Analyzer nodes and UI live meters
  have no audio effect and are omitted.

### Instruments

- **FM (`epiano`, `bell`, `marimba`, `kalimba`):** true sinusoidal phase
  modulation with carrier:modulator ratio, velocity-scaled index, exponential
  index decay toward `fmSustain`, per-layer detune cents and stereo spread, and
  exponential ADSR. The index decay is evaluated as a closed-form envelope
  rather than by exact phase integration, and a 4096-point interpolated sine
  table replaces `Math.sin`. Layers are capped at 8 (the browser presets use 1–2).
- **Piano:** additive sine partials with per-partial inharmonicity, velocity- and
  brightness-dependent weights, per-partial exponential decay, exponential
  attack, velocity gain, a release gate and a bandpassed noise hammer burst.
  Partials are capped at 16; partials above 0.46 × sampleRate are skipped like
  the browser's Nyquist limit. The release gate is an exponential approximation
  of the scheduled `setTargetAtTime`.
- **Pluck:** Karplus-Strong delay line excited by a high-passed noise burst. The
  loop contains a one-pole low-pass whose coefficient follows the browser's
  initial/target brightness trajectory. Its group delay is compensated in the
  read position so the fundamental stays close to pitch; very high notes can
  drift because minimum loop delay and compensation limits apply. The output is
  the low-passed loop signal, gated by the release envelope. The character is
  resonant plucked-string noise, not the browser's exact feedback-delay graph.
- **Subtractive (`pad`, `strings`, `choir`, `brass`, `bass`, `lead`):**
  band-limited saw/square via PolyBLEP, naive triangle/sine, mono compatible
  center behavior when no panner is used, unison detune and stereo spread,
  optional sine sub oscillator and pink-noise layer, shared vibrato in cents,
  resonant RBJ biquad low/high/band-pass with filter-attack/decay envelopes,
  optional choir formant band-pass banks and dry/formant mix. Unison is capped
  at 8 (browser presets use 1–5). Web Audio low/high-pass Q is interpreted
  somewhat differently from the RBJ linear Q used here; filter resonance moves
  slightly.
- **Organ:** additive drawbar sine bank normalized to its sampled peak (like
  `PeriodicWave` normalization), optional chorus pair detuned ±chorus cents,
  panned ±0.28, level compensation, and a short high-passed filtered-noise key
  click. Drawbar count follows the preset (8 default).
- **Drums:** all ten sounds follow the recipes in `rhyl-synth.js`: kick pitch
  sweep and click, snare noise plus two triangle bodies, hats with noise and
  high inharmonic triangle, clap multi-burst envelope, tom, rim, shaker,
  cowbell, and crash. Component frequencies and decays use the same defaults
  and parameter names (`kickTune`, `kickDecay`, `kickPunch`, `snareDecay`,
  `hatDecay`, `openHatDecay`, `hatTone`, `openHatTone`, `clapDecay`, `tomTune`,
  `tomDecay`, `shakerDecay`, `cowbellDecay`, `crashDecay`). Oscillator tones
  above 0.45 × sampleRate are clamped; noise-based parts remain. Drum velocity
  zero produces no voice. Envelopes use exponential ramps to 0.0001, matching
  the browser's gain scheduling rather than a fixed linear decay.
- **Ambient:** all eight beds implement the layer recipes (noise types, filter
  chains, layer gains, amplitude LFO rates/depths, wind/ocean filter-LFO
  movement, riser filter sweep and gain ramp, fades). Noise uses the same
  white/pink/brown/crackle generation algorithms and seeds as the browser's
  four-second buffers, but each voice/layer starts at a deterministic offset
  derived from the score seed, track index and event index. Filter LFOs are
  updated at block rate; amplitude LFOs are evaluated per sample. Riser uses only
  the documented `startFreq`/`endFreq` configuration. Fades follow the browser's
  linear fade-in/out and 0.0001 floor.
- **Noise:** white/pink/brown/crackle tables are generated lazily per sample
  rate and cached (up to six rates). The generators match `rhyl-synth.js`
  (mulberry32 seeds 11/29/43/101, pink/brown filters and peak normalization).
  Because offsets are deterministic hashes rather than the browser synth's
  global counter, the same score sounds equivalent but is not sample-identical
  to a browser render.
- **Sine:** oscillators, FM carriers/modulators, organ harmonics, vibrato, sub
  oscillators and ambient LFOs use a 4096-entry linearly interpolated sine
  table. This is inaudibly close to `Math.sin` but much faster on small CPUs.

### Envelopes, filters and timing

- ADSR follows `applyAdsr`: exponential attack to peak, exponential decay to
  sustain, capped attack for short gates, then `setTargetAtTime`-style release
  with tau = release/4; voices stop at
  `releaseAt + release*1.25 + 0.06` seconds. Envelopes are generated per sample
  multiplicatively; no transcendental functions run per sample.
- The track filter and voice filters use RBJ cookbook biquads. Frequencies are
  clamped to 20 Hz–min(20 kHz, 0.45 × sampleRate). Coefficients are recomputed at
  block or voice-envelope boundaries, not per sample.
- Sends, channel sends and returns apply the same 0.9 reverb bus and 0.85 delay
  bus gains as `rhyl-engine.js`.
- Output gets a 4 ms linear edge fade by default (`edgeFadeSeconds`) to avoid
  clicks. The browser applies its fade at WAV encoding instead.
- `fromBeat`/`toBeat` and `score.loop` handling differ from a live transport
  session by design: the headless renderer exports an arrangement segment and
  never loops.

### Numerical and model limitations

- `performance` is CPU-heavy on tablet-class hardware. There is no FFT
  convolution, no long IR, no native code, and no per-sample object allocation
  in the hot loop, but this is a pure-JS synthesizer.
- Not modeled: Web Audio waveshaper 2x oversampling, Biquad Q-in-dB semantics for
  low/high-pass, Web Audio compressor makeup/detector details, convolver IR
  coloration, module-level `PeriodicWave` phase conventions, sample-accurate
  automation corners, and any browser-only audio-node quirks.
- `renderScore` validates `bits` but returns float PCM. To get 24-bit output use
  `encodeWav`, `renderWavBuffer`, `writeWav` or the CLI with `--bits 24`.
- Float PCM is not hard-limited to ±1. A hot `masterGain` (up to 1.5) with
  normalization off can leave samples above 0 dBFS; WAV encoding then clips.
  `stats.clippedSamples` reports this, and the CLI warns.
- Any unexpected non-finite samples are zeroed in the final safety pass and
  counted in `stats.nonFiniteSamples`; no `NaN`/`Infinity` is left in PCM.
- Rendering is deterministic for a fixed score, sample rate, options and
  `RhylHeadless.VERSION`. Progress callbacks do not affect the audio.
- Instrument preset keys outside the implemented set are ignored. For example,
  only the documented riser conf fields are used; other ambient `conf` fields
  have no effect.

---

## Performance and memory expectations

- Rendering is roughly linear in duration × active voices × unison layers, plus
  a fixed-cost 8-line reverb network per sample. There is no O(n²) convolution.
- Oscillator and envelope math runs at sample rate; control-rate updates
  (filters, automation, compressor detection, ambient filter LFOs) happen every
  128 samples. Sine lookups, multiplicative envelopes and lazy noise generation
  are used because `Math.sin`, `Math.pow` and `Math.exp` are expensive on the
  small ARM environment this project targets.
- **Memory:**
  - Stereo float PCM: 8 bytes per frame → about 21.2 MB per minute at 44.1 kHz.
  - 16-bit stereo WAV: about 10.6 MB per minute at 44.1 kHz; 24-bit: about
    15.9 MB per minute.
  - Each render allocates the output PCM plus a handful of 128-sample block
    buffers. Reverb/delay buffers are small (tens of kilobytes).
  - Noise tables: up to 4 seconds × sample rate × 4 bytes per noise type; up to
    about 2.8 MB at 44.1 kHz when all four types (white/pink/brown/crackle) are
    used. They are generated lazily per sample rate and cached (up to six
    rates). This cache is shared read-only by renders.
  - `renderStems` keeps every returned stem in memory. Dry stems cost about
    21.2 MB per track-minute at 44.1 kHz; `onlyAudible` and CLI stem output help,
    but stems are still collected before the CLI writes them. For very long
    scores with many tracks, render tracks/ranges separately if memory is
    tight.
  - `writeWav`/`renderToFile` hold the full PCM and the encoded WAV bytes at the
    same time.
- **Time:** the default environment for this workspace is
  `NODE_OPTIONS=--jitless`, which is roughly an order of magnitude or more slower
  for this workload. Run tests and full renders with `NODE_OPTIONS=` to enable
  V8 optimization. The first render in a process also pays JIT warm-up cost;
  repeated renders in the same process are much faster.
- Measured on this tablet-class sandbox (Node 22.23.5, `NODE_OPTIONS=`):
  - A warm 8 kHz render of the test fixture `TINY_CODE` (2 tracks, 2 beats,
    peak mix) took about **0.26 s** for 1.32 s of audio after warm-up; the first
    render in a fresh process took about **3.2 s**.
  - The full suite (`tests/headless.test.js`, 11 tests, 8 kHz test renders,
    one-beat demo excerpts, CLI subprocesses) passed in about **147 s** via
    `node --test` in a cold process, and about **287 s** when the file was run
    directly on the same host. Test durations vary with JIT warm-up and host
    load. The suite does **not** render full-length demos. See
    [Tests and verification](#tests-and-verification).
  - Cold processes are dominated by V8 compilation/warm-up; plan for slower
    timings in CI or under `--jitless`. The algorithm itself is linear in song
    duration; longer scores are not quadratic.
- Recommended workflow: use a lower `--sr` (e.g. 22050) and a shorter
  `--from`/`--to` while arranging; use 44.1 kHz and full length for final
  exports. Rendering the browser studio and headless in parallel is fine; they
  share no runtime state.

---

## Tests and verification

Run:

```bash
NODE_OPTIONS= node --test tests/headless.test.js
# or, equivalently for this file:
NODE_OPTIONS= node tests/headless.test.js
```

The suite has 11 tests and uses 8 kHz renders for speed; no full demo is
rendered. It covers:

1. 16-bit and 24-bit WAV headers, byte sizes, sample scaling, normalization,
   non-finite handling and invalid bit depths.
2. `renderSource` result shape, exact sample count, finite/non-silent audio,
   deterministic bit-identical renders, stats and progress.
3. Lead/tail/from/to timing, skipping events before `fromBeat`, clipping at
   `toBeat`, empty-range errors and normalization.
4. All 15 instrument engines plus all 8 ambient types rendered as audible
   per-track stems (each stem checked for finite, non-silent PCM).
5. All 10 drum sounds as audible stems.
6. Mute, solo (equality with rendering the soloed track alone), master gain
   scaling, and mute/solo behavior in stems (silent inaudible stems; audible-only
   filtering).
7. Volume automation lowering the tail level.
8. All four demos compiling, exporting non-empty parseable MIDI, and rendering
   one-beat audible excerpts at 8 kHz.
9. WAV-buffer, file-writing and result-encoding agreement (`renderWavBuffer`,
   `writeWav`, `renderToFile`, `encodeWav`).
10. UMD load in a `vm` context with no `require`, using browser-style globals,
    followed by a real render.
11. The CLI: help/version, `render` with `--midi` and `--stems`, `inspect`
    text/JSON, stdin/stdout WAV and MIDI, `midi`, `stems`, `batch --midi`,
    usage errors (exit 2), missing input (exit 1) and compile errors (exit 1).

A manual smoke check also rendered a 15-engine + 8-ambient fixture and all ten
drum sound stems at 16 kHz, plus a mixed five-track fixture; all stems were
non-silent and finite. Full 3-minute demo files were intentionally not rendered
in this environment because they are very slow; the demo compile/MIDI checks
and one-beat excerpts cover the integration path.

Measured suite result for this delivery: **11 tests passed, 0 failed** (Node
22.23.5, `NODE_OPTIONS=`, both `node --test` and direct invocation; wall time
was ~147 s and ~287 s respectively on the same host; JIT warm-up and host load
dominate the short test bodies). The exact browser facade is covered by
`tests/headless-browser.test.js` using a fake `OfflineAudioContext`; exercising
the real convolution/master graph needs a real browser or Web Audio runtime.

---

## Browser runtime

There are two headless paths in the finished product:

1. **This library** (`rhyl-headless.js` + `bin/rhylead.js`) is the deterministic,
   dependency-free software renderer. It is Node-first, but its UMD build also
   works in a browser or Web Worker without Web Audio. `writeWav` and
   `renderToFile` are Node-only.
2. **Exact Web Audio headless** lives in `rhyl-headless-browser.js` and
   `headless.html` (opening the studio with `?headless=1` redirects there). It
   exposes `window.RhyleadHeadless` and uses the same compiler, synth, browser
   mix graph, `OfflineAudioContext` renderer and MIDI module as the studio:
   `compile`, `inspect`, `defaultMixState`, `renderScore`, `renderSource`,
   `renderTrack`, `renderStems`, `encodeMidi`, `parseMidi`, `scoreFromMidi`.

Use the software renderer for CI, batch jobs and machines without Web Audio.
Use the browser runtime when maximum fidelity to live studio playback matters.
The browser runtime's renders use convolution reverb and the Web Audio node
graph, so they differ from the Node renderer by the approximations listed
above. The two paths share the compiled score and mixer semantics.

The software calls are synchronous and can block a tab. For long scores, run
`rhyl-headless.js` in a Web Worker and transfer resulting `Float32Array` buffers
or WAV bytes with `postMessage(..., [buffers])`, or use the separate browser
facade, whose render methods return Promises and do not block the UI thread.
Use `Blob` + `URL.createObjectURL` for WAV playback/download in either case.

---

## Version

`RhylHeadless.VERSION` and the CLI `--version` report `1.0.0`.
