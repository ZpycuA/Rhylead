#!/usr/bin/env node
/*!
 * rhylead — headless command line renderer for Rhylead scores.
 *
 * Dependency-free: only Node built-ins (fs, path) and the Rhylead libraries in
 * the parent directory. Score source files are normal Rhylead player code.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const Headless = require('../rhyl-headless.js');
const Compiler = require('../rhyl-compiler.js');

const VERSION = Headless.VERSION;
const PROGRAM = 'rhylead';

class CliError extends Error {
  constructor(message, exitCode, usage, compileError, line, source) {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode === undefined ? 1 : exitCode;
    this.usage = usage === true;
    this.compileError = compileError === true;
    this.line = line;
    this.source = source;
  }
}

function usageError(message) {
  return new CliError(message, 2, true);
}

// ---------------------------------------------------------------------------
// Option parsing
// ---------------------------------------------------------------------------

function parseOptions(args, defs) {
  const values = {};
  const positionals = [];
  const byName = new Map();
  for (const def of defs) {
    for (const name of def.names) byName.set(name, def);
  }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      for (let j = i + 1; j < args.length; j++) positionals.push(args[j]);
      break;
    }
    if (arg === '-' || !arg.startsWith('-')) {
      positionals.push(arg);
      continue;
    }
    let name = arg;
    let inline = null;
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        name = arg.slice(0, eq);
        inline = arg.slice(eq + 1);
      }
    }
    const def = byName.get(name);
    if (!def) throw usageError('Unknown option "' + name + '"' + (currentCommand ? ' for ' + currentCommand : ''));
    if (def.type === 'flag') {
      if (inline !== null) throw usageError('Option ' + name + ' does not take a value');
      values[def.key] = true;
      continue;
    }
    let raw = inline;
    if (raw === null) {
      if (i + 1 >= args.length) throw usageError('Option ' + name + ' needs a value');
      raw = args[++i];
    }
    values[def.key] = coerceOption(def, raw, name);
  }
  return { values, positionals };
}

let currentCommand = null;

function coerceOption(def, raw, name) {
  const type = def.type;
  if (type === 'string') {
    if (raw === '') throw usageError('Option ' + name + ' needs a non-empty value');
    return raw;
  }
  if (type === 'bits') {
    const n = Number(raw);
    if (n !== 16 && n !== 24) throw usageError('Option ' + name + ' expects 16 or 24');
    return n;
  }
  if (type === 'mode') {
    if (raw !== 'dry' && raw !== 'full') throw usageError('Option ' + name + ' expects "dry" or "full"');
    return raw;
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) throw usageError('Option ' + name + ' expects a number, got "' + raw + '"');
  if (type === 'sr') {
    if (!Number.isInteger(n) || n < 8000 || n > 192000) {
      throw usageError('Option ' + name + ' expects an integer sample rate between 8000 and 192000');
    }
    return n;
  }
  if (type === 'tail') {
    if (n < 0 || n > 60) throw usageError('Option ' + name + ' expects seconds between 0 and 60');
    return n;
  }
  if (type === 'lead') {
    if (n < 0 || n > 10) throw usageError('Option ' + name + ' expects seconds between 0 and 10');
    return n;
  }
  if (type === 'beat') {
    if (n < 0) throw usageError('Option ' + name + ' expects a beat position >= 0');
    return n;
  }
  return n;
}

const HELP_OPTION = { names: ['-h', '--help'], key: 'help', type: 'flag' };

function renderOptionDefs() {
  return [
    { names: ['-o', '--out'], key: 'out', type: 'string' },
    { names: ['--sr', '--sample-rate'], key: 'sr', type: 'sr' },
    { names: ['--bits'], key: 'bits', type: 'bits' },
    { names: ['--tail'], key: 'tail', type: 'tail' },
    { names: ['--lead'], key: 'lead', type: 'lead' },
    { names: ['--normalize'], key: 'normalize', type: 'flag' },
    { names: ['--from'], key: 'from', type: 'beat' },
    { names: ['--to'], key: 'to', type: 'beat' },
    { names: ['--stems'], key: 'stems', type: 'string' },
    { names: ['--midi'], key: 'midi', type: 'string' },
    { names: ['--silent'], key: 'silent', type: 'flag' },
    HELP_OPTION
  ];
}

function stemsOptionDefs() {
  return [
    { names: ['-o', '--out'], key: 'out', type: 'string' },
    { names: ['--sr', '--sample-rate'], key: 'sr', type: 'sr' },
    { names: ['--bits'], key: 'bits', type: 'bits' },
    { names: ['--tail'], key: 'tail', type: 'tail' },
    { names: ['--lead'], key: 'lead', type: 'lead' },
    { names: ['--normalize'], key: 'normalize', type: 'flag' },
    { names: ['--mode'], key: 'mode', type: 'mode' },
    { names: ['--from'], key: 'from', type: 'beat' },
    { names: ['--to'], key: 'to', type: 'beat' },
    { names: ['--silent'], key: 'silent', type: 'flag' },
    HELP_OPTION
  ];
}

function simpleOptionDefs(extra) {
  return (extra || []).concat([HELP_OPTION]);
}

// ---------------------------------------------------------------------------
// Help text
// ---------------------------------------------------------------------------

const HELP = `Rhylead headless renderer ${VERSION} — compose in code, render WAV without a browser.

Usage:
  ${PROGRAM} <command> [options]
  ${PROGRAM} --help
  ${PROGRAM} --version

Commands:
  render <score.js|->   Render a score to a WAV file
  inspect <score.js|->  Validate the compiled score and print a summary
  midi <score.js|->     Export a Standard MIDI File
  stems <score.js|->    Render one WAV per audible track
  batch <files...>      Render several score files into one directory
  help [command]        Show help for a command

Use "-" as the score file to read player code from standard input.

Render options:
  -o, --out <file>      Output WAV (required; "-" writes the WAV to stdout)
  --sr <hz>             Sample rate, 8000-192000 (default 44100)
  --bits <16|24>        PCM bit depth (default 16)
  --tail <seconds>      Tail after the last beat (default 3)
  --lead <seconds>      Pre-roll before the first beat (default 0.05)
  --normalize           Normalize the mix peak to 0.95
  --from <beat>         First beat to render (default 0)
  --to <beat>           End beat, exclusive (default score length)
  --stems <dir>         Also write per-track WAVs and manifest.json to <dir>
  --midi <file>         Also write a MIDI file
  --silent              Suppress progress and summaries
  -h, --help            Show this help

Inspect options:
  --json                Print the validated compile summary as JSON

Midi options:
  -o, --out <file>      Output .mid (with a file input the default is the same
                        basename with .mid; with stdin "-" the default is stdout)
  --silent              Suppress the summary

Stems options:
  -o, --out <dir>       Output directory (required)
  --sr, --bits, --tail, --lead, --normalize, --from, --to, --silent
  --mode <dry|full>     dry: post-fader track + track FX only (default)
                        full: each stem rendered through its own copy of the
                              shared reverb/delay and master chain (slower)
  Stems are only rendered for tracks that are audible under mute/solo rules.
  Files are named NNN-<track-id>.wav; a manifest.json describes them.

Batch options:
  -o, --out <dir>       Output directory (required)
  --sr, --bits, --tail, --lead, --normalize, --silent
  --midi                Also write a .mid next to each WAV

Examples:
  ${PROGRAM} render song.js -o song.wav
  ${PROGRAM} render song.rhyl.js -o song.wav --sr 44100 --bits 24 --normalize
  ${PROGRAM} render - -o out.wav --to 16 < song.rhyl.js
  ${PROGRAM} render song.js -o song.wav --stems stems --midi song.mid
  ${PROGRAM} inspect song.js --json
  ${PROGRAM} stems song.js -o stems --mode full
  ${PROGRAM} batch scores/*.js -o out --midi

Exit codes: 0 success, 1 file/compile/render error, 2 usage error.
The renderer is deterministic for a given score, sample rate and options.
`;

const COMMAND_HELP = {
  render: `Usage: ${PROGRAM} render <score.js|-> -o <out.wav> [options]

Render a compiled Rhylead score to stereo PCM. The score file is ordinary
player code (project / track / note / chord / steps / ambient / automate).

Options:
  -o, --out <file>      Output WAV (required; "-" writes to stdout)
  --sr <hz>             Sample rate, 8000-192000 (default 44100)
  --bits <16|24>        PCM bit depth (default 16)
  --tail <seconds>      Tail after the last beat (default 3, max 60)
  --lead <seconds>      Pre-roll before the first beat (default 0.05, max 10)
  --normalize           Normalize the mix peak to 0.95
  --from <beat>         First beat to render (default 0)
  --to <beat>           End beat, exclusive (default score length)
  --stems <dir>         Also write NN-<track>.wav stems and manifest.json
                        (dry stems, audible tracks only)
  --midi <file>         Also write a Standard MIDI File
  --silent              Suppress progress and summaries
  -h, --help            Show this help

Notes:
  * Events that start before --from are skipped; durations are clipped at --to.
  * The arrangement is rendered once, in full timeline order; score loop regions
    are not repeated.
  * Without --normalize the float mix is written as-is (clipped at full scale
    when quantised). Peaks above 0 dBFS are reported as a warning.
  * Compile errors are reported with a line number when available.`,
  inspect: `Usage: ${PROGRAM} inspect <score.js|-> [--json]

Compile and validate a score, then print its title, tempo, timing, master
settings, sections, tracks, events, automation lanes, warnings and logs.

Options:
  --json                Print the summary as JSON (for scripts)
  -h, --help            Show this help`,
  midi: `Usage: ${PROGRAM} midi <score.js|-> [-o <out.mid>]

Export the score as a format-1 Standard MIDI File using rhyl-midi.js.
With a file input and no -o, writes <same-basename>.mid next to the input.
With stdin "-" and no -o, writes the MIDI bytes to stdout.

Options:
  -o, --out <file>      Output .mid file
  --silent              Suppress the summary
  -h, --help            Show this help`,
  stems: `Usage: ${PROGRAM} stems <score.js|-> -o <dir> [options]

Render one WAV per audible track plus manifest.json.

Options:
  -o, --out <dir>       Output directory (required)
  --sr <hz>             Sample rate (default 44100)
  --bits <16|24>        PCM bit depth (default 16)
  --tail <seconds>      Tail after the last beat (default 3)
  --lead <seconds>      Pre-roll (default 0.05)
  --normalize           Normalize each stem individually to peak 0.95
  --from <beat>         First beat (default 0)
  --to <beat>           End beat, exclusive (default score length)
  --mode <dry|full>     dry (default): post-fader track signal and track FX
                        (filter, drive, automation, pan, mute/solo), no shared
                        reverb/delay and no master chain. full: each stem is
                        rendered through its own copy of the shared effects and
                        master chain; nonlinear master dynamics mean full stems
                        do not sum exactly to the master mix.
  --silent              Suppress progress and summaries
  -h, --help            Show this help

Mute/solo follow the mixer rules from the score (muted tracks are omitted here).
Files are NNN-<track-id>.wav with a two-digit order prefix.`,
  batch: `Usage: ${PROGRAM} batch <file...> -o <dir> [options]

Render several score files into one directory. Each WAV is named after its
input file. A failing score is reported and the batch continues; the exit code
is 1 if any file failed.

Options:
  -o, --out <dir>       Output directory (required)
  --sr <hz>             Sample rate (default 44100)
  --bits <16|24>        PCM bit depth (default 16)
  --tail <seconds>      Tail after the last beat (default 3)
  --lead <seconds>      Pre-roll (default 0.05)
  --normalize           Normalize each mix peak to 0.95
  --midi                Also write a .mid next to each WAV
  --silent              Suppress per-file progress and summaries
  -h, --help            Show this help

Only one input may be "-" (stdin); its output is named stdin.wav.`
};

function commandHelp(command) {
  return COMMAND_HELP[command] || HELP;
}

// ---------------------------------------------------------------------------
// Output helpers
// ---------------------------------------------------------------------------

function printWarnings(score, silent) {
  if (silent || !score || !Array.isArray(score.warnings)) return;
  for (const warning of score.warnings) process.stderr.write(PROGRAM + ': warning: ' + warning + '\n');
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KiB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MiB';
}

function sanitizeFileName(value) {
  let name = String(value === undefined || value === null || value === '' ? 'track' : value);
  name = name.replace(/[\/\\:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, '-').replace(/^\.+/, '').replace(/-+$/g, '');
  if (!name) name = 'track';
  if (name.length > 80) name = name.slice(0, 80);
  return name;
}

function outputNameForInput(input) {
  if (input === '-') return 'stdin';
  const base = path.basename(input);
  const stripped = base.replace(/\.[^.]+$/, '');
  return stripped || base;
}

function readStdin() {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', function (chunk) { chunks.push(chunk); });
    process.stdin.on('end', function () { resolve(chunks.join('')); });
    process.stdin.on('error', function (err) { reject(err); });
  });
}

async function loadScore(input) {
  let code;
  let label;
  if (input === '-') {
    label = '<stdin>';
    try {
      code = await readStdin();
    } catch (err) {
      throw new CliError('cannot read score code from stdin: ' + err.message, 1);
    }
  } else {
    label = input;
    try {
      code = fs.readFileSync(input, 'utf8');
    } catch (err) {
      throw new CliError('cannot read score file "' + input + '": ' + err.message, 1);
    }
  }
  if (!code.trim()) throw new CliError('score input is empty' + (input === '-' ? ' (stdin)' : ' ("' + input + '")'), 1);
  try {
    const score = Compiler.compileSource(code);
    return { score: score, code: code, label: label };
  } catch (err) {
    let message = 'compile error: ' + (err && err.message ? err.message : String(err));
    if (err && err.line) message += ' (line ' + err.line + ')';
    throw new CliError(message, 1, false, true, err && err.line, code);
  }
}

function writeBinary(filePath, bytes) {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return resolved;
}

function writeBinaryOrStdout(filePath, bytes) {
  if (filePath === '-') {
    process.stdout.write(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    return '-';
  }
  return writeBinary(filePath, bytes);
}

function makeProgress(silent, label) {
  if (silent) return undefined;
  const prefix = label ? label + ': ' : '';
  let lastPct = -1;
  return function (info) {
    const raw = info.overallProgress !== undefined ? info.overallProgress : info.progress;
    const pct = Math.max(0, Math.min(100, Math.floor(raw * 100)));
    const tty = !!process.stderr.isTTY;
    if (tty) {
      if (pct === lastPct) return;
      lastPct = pct;
      process.stderr.write('\r' + prefix + 'rendering ' + pct + '% (' + info.seconds.toFixed(1) + 's / ' + info.totalSeconds.toFixed(1) + 's)');
      if (pct >= 100) process.stderr.write('\n');
    } else if (pct >= lastPct + 20 || pct === 100) {
      lastPct = pct;
      process.stderr.write(prefix + 'rendering ' + pct + '%\n');
    }
  };
}

function summaryStream(out) {
  return out === '-' ? process.stderr : process.stdout;
}

// ---------------------------------------------------------------------------
// Shared command pieces
// ---------------------------------------------------------------------------

function buildRenderOptions(values, onProgress) {
  const options = {};
  if (values.sr !== undefined) options.sampleRate = values.sr;
  if (values.bits !== undefined) options.bits = values.bits;
  if (values.tail !== undefined) options.tailSeconds = values.tail;
  if (values.lead !== undefined) options.leadSeconds = values.lead;
  if (values.normalize) options.normalize = true;
  if (values.from !== undefined) options.fromBeat = values.from;
  if (values.to !== undefined) options.toBeat = values.to;
  if (onProgress) options.onProgress = onProgress;
  return options;
}

function writeStemFiles(dir, stemResult, bits, meta) {
  const outDir = path.resolve(dir);
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = {
    title: meta.title || '',
    generator: PROGRAM + ' ' + VERSION,
    sampleRate: stemResult.sampleRate,
    seconds: stemResult.seconds,
    channels: stemResult.channels,
    mode: stemResult.mode,
    bitDepth: bits,
    normalized: !!meta.normalize,
    tracks: []
  };
  const written = [];
  for (const stem of stemResult.stems) {
    const base = String(stem.order + 1).padStart(2, '0') + '-' + sanitizeFileName(stem.id);
    const file = base + '.wav';
    const bytes = Headless.encodeWav(stem.pcm, stemResult.sampleRate, { bits: bits });
    writeBinary(path.join(outDir, file), bytes);
    manifest.tracks.push({
      file: file,
      id: stem.id,
      name: stem.name,
      instrument: stem.engine,
      audible: stem.audible,
      peakDb: stem.peak > 0 ? 20 * Math.log10(stem.peak) : -120,
      rms: stem.rms,
      bytes: bytes.length
    });
    written.push({ file: file, bytes: bytes.length, stem: stem });
  }
  const manifestText = JSON.stringify(manifest, null, 2) + '\n';
  fs.writeFileSync(path.join(outDir, 'manifest.json'), manifestText, 'utf8');
  return { dir: outDir, files: written, manifest: manifest };
}

function renderStemsToDirectory(score, values, dir, mode, label, silent) {
  const progress = makeProgress(silent, label);
  const options = buildRenderOptions(values, progress);
  options.onlyAudible = true;
  options.mode = mode;
  const result = Headless.renderStems(score, options);
  const bits = values.bits === undefined ? 16 : values.bits;
  const written = writeStemFiles(dir, result, bits, {
    title: Headless.describeScore(score).title,
    normalize: !!values.normalize
  });
  return written;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

async function cmdRender(args) {
  currentCommand = 'render';
  const { values, positionals } = parseOptions(args, renderOptionDefs());
  if (values.help) { process.stdout.write(commandHelp('render') + '\n'); return 0; }
  if (positionals.length !== 1) throw usageError('render expects exactly one score file (use - for stdin)');
  if (!values.out) throw usageError('render needs -o <out.wav>');
  if (values.from !== undefined && values.to !== undefined && values.to <= values.from) {
    throw usageError('--to must be greater than --from');
  }
  const loaded = await loadScore(positionals[0]);
  const score = loaded.score;
  printWarnings(score, values.silent);
  const bits = values.bits === undefined ? 16 : values.bits;
  const started = Date.now();
  const progress = makeProgress(values.silent, 'render');
  const options = buildRenderOptions(values, progress);
  const result = Headless.renderScore(score, options);
  const bytes = Headless.encodeWav(result.pcm, result.sampleRate, { bits: bits });
  const writtenPath = writeBinaryOrStdout(values.out, bytes);
  const elapsed = (Date.now() - started) / 1000;
  const out = summaryStream(values.out);
  if (!values.silent) {
    out.write('Wrote ' + (writtenPath === '-' ? 'WAV to stdout' : writtenPath) + ' — ' +
      result.seconds.toFixed(2) + 's @ ' + result.sampleRate + ' Hz, ' + bits + '-bit stereo, peak ' +
      result.stats.peakDb.toFixed(1) + ' dBFS, ' + formatBytes(bytes.length) + ' in ' + elapsed.toFixed(2) + 's\n');
    if (result.stats.clippedSamples > 0) {
      process.stderr.write(PROGRAM + ': warning: ' + result.stats.clippedSamples + ' samples exceeded full scale and were clipped in the WAV (use --normalize)\n');
    }
  }
  if (values.midi) {
    const midiBytes = Headless.encodeMidi(score);
    const midiPath = writeBinary(values.midi, midiBytes);
    if (!values.silent) out.write('Wrote ' + midiPath + ' (' + formatBytes(midiBytes.length) + ')\n');
  }
  if (values.stems) {
    const stems = renderStemsToDirectory(score, values, values.stems, 'dry', 'stems', values.silent);
    if (!values.silent) {
      out.write('Wrote ' + stems.files.length + ' stem(s) + manifest.json to ' + stems.dir + '\n');
    }
  }
  return 0;
}

async function cmdInspect(args) {
  currentCommand = 'inspect';
  const { values, positionals } = parseOptions(args, simpleOptionDefs([{ names: ['--json'], key: 'json', type: 'flag' }]));
  if (values.help) { process.stdout.write(commandHelp('inspect') + '\n'); return 0; }
  if (positionals.length !== 1) throw usageError('inspect expects exactly one score file (use - for stdin)');
  const loaded = await loadScore(positionals[0]);
  const summary = Headless.describeScore(loaded.score);
  if (values.json) {
    process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
  } else {
    process.stdout.write(formatInspect(summary));
  }
  return 0;
}

function formatNumber(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  if (Math.abs(n - Math.round(n)) < 1e-9) return String(Math.round(n));
  return String(Math.round(n * 1000) / 1000);
}

function formatInspect(summary) {
  const lines = [];
  lines.push(summary.title + (summary.artist ? ' — ' + summary.artist : ''));
  lines.push('Tempo: ' + summary.bpm + ' BPM · ' + summary.meter.join('/') + ' · ' + summary.bars + ' bars · ' +
    formatNumber(summary.totalBeats) + ' beats · ' + summary.durationSeconds.toFixed(2) + 's' + (summary.key ? ' · ' + summary.key : ''));
  lines.push('Master: gain ' + formatNumber(summary.master.gain) + ', reverb ' + formatNumber(summary.master.reverb) +
    ', delay ' + formatNumber(summary.master.delay) + ', drive ' + formatNumber(summary.master.drive));
  lines.push('Loop: ' + (summary.loop ? '[' + formatNumber(summary.loop.start) + ', ' + formatNumber(summary.loop.end) + '] (not repeated by the renderer)' : 'none'));
  lines.push('Sections: ' + (summary.sections.length
    ? summary.sections.map(function (s) { return s.name + ' [' + formatNumber(s.start) + ', ' + formatNumber(s.end) + ']'; }).join(', ')
    : 'none'));
  lines.push('Tracks (' + summary.trackCount + '):');
  for (const t of summary.tracks) {
    const opts = t.opts || {};
    lines.push('  ' + String(t.index + 1).padStart(2, ' ') + '. ' + t.name + ' [' + t.engine + '] gain ' + formatNumber(opts.gain === undefined ? 0.8 : opts.gain) +
      ', pan ' + formatNumber(opts.pan === undefined ? 0 : opts.pan) +
      ', reverb ' + formatNumber(opts.reverb === undefined ? 0.2 : opts.reverb) +
      ', delay ' + formatNumber(opts.delay === undefined ? 0.1 : opts.delay) +
      ', drive ' + formatNumber(opts.drive === undefined ? 0 : opts.drive) +
      ' — ' + t.events.melodic + ' notes, ' + t.events.drum + ' drum hits, ' + t.events.ambient + ' ambient, ' +
      t.automationLaneCount + ' automation lane(s)' +
      (t.firstEventBeat !== null ? ', content beats ' + formatNumber(t.firstEventBeat) + '–' + formatNumber(t.lastEventEndBeat) : ''));
    for (const lane of t.automationLanes) {
      lines.push('       automate ' + lane.param + ' (' + lane.curve + '): ' + lane.points.map(function (p) {
        return formatNumber(p[0]) + '→' + formatNumber(p[1]);
      }).join(', '));
    }
  }
  lines.push('Events: ' + summary.eventCount.total + ' total (' + summary.eventCount.melodic + ' melodic, ' +
    summary.eventCount.drum + ' drum, ' + summary.eventCount.ambient + ' ambient) · ' +
    summary.automationLaneCount + ' automation lane(s)');
  if (summary.warnings.length) {
    lines.push('Warnings (' + summary.warnings.length + '):');
    for (const warning of summary.warnings) lines.push('  ! ' + warning);
  } else {
    lines.push('Warnings: none');
  }
  if (summary.logs.length) {
    lines.push('Compile logs (' + summary.logs.length + '):');
    for (const log of summary.logs) lines.push('  [' + log.level + '] ' + log.text);
  }
  lines.push('Validation: OK');
  return lines.join('\n') + '\n';
}

async function cmdMidi(args) {
  currentCommand = 'midi';
  const { values, positionals } = parseOptions(args, simpleOptionDefs([
    { names: ['-o', '--out'], key: 'out', type: 'string' },
    { names: ['--silent'], key: 'silent', type: 'flag' }
  ]));
  if (values.help) { process.stdout.write(commandHelp('midi') + '\n'); return 0; }
  if (positionals.length !== 1) throw usageError('midi expects exactly one score file (use - for stdin)');
  const loaded = await loadScore(positionals[0]);
  printWarnings(loaded.score, values.silent);
  const bytes = Headless.encodeMidi(loaded.score);
  let output = values.out;
  if (!output) {
    if (positionals[0] === '-') {
      output = '-';
    } else {
      const parsed = path.parse(positionals[0]);
      output = path.join(parsed.dir, parsed.name + '.mid');
    }
  }
  let written;
  if (output === '-') {
    process.stdout.write(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    written = '-';
  } else {
    written = writeBinary(output, bytes);
  }
  if (!values.silent) {
    const out = output === '-' ? process.stderr : process.stdout;
    out.write('Wrote ' + (output === '-' ? 'MIDI to stdout' : written) + ' (' + formatBytes(bytes.length) + ')\n');
  }
  return 0;
}

async function cmdStems(args) {
  currentCommand = 'stems';
  const { values, positionals } = parseOptions(args, stemsOptionDefs());
  if (values.help) { process.stdout.write(commandHelp('stems') + '\n'); return 0; }
  if (positionals.length !== 1) throw usageError('stems expects exactly one score file (use - for stdin)');
  if (!values.out) throw usageError('stems needs -o <dir>');
  if (values.from !== undefined && values.to !== undefined && values.to <= values.from) {
    throw usageError('--to must be greater than --from');
  }
  const loaded = await loadScore(positionals[0]);
  printWarnings(loaded.score, values.silent);
  const mode = values.mode || 'dry';
  const started = Date.now();
  const written = renderStemsToDirectory(loaded.score, values, values.out, mode, 'stems', values.silent);
  if (!values.silent) {
    process.stdout.write('Wrote ' + written.files.length + ' stem(s) + manifest.json to ' + written.dir + ' (' + mode + ' mode) in ' +
      ((Date.now() - started) / 1000).toFixed(2) + 's\n');
    for (const file of written.files) {
      process.stdout.write('  ' + file.file + ' — ' + formatBytes(file.bytes) + ', peak ' +
        (file.stem.peak > 0 ? (20 * Math.log10(file.stem.peak)).toFixed(1) : '-120') + ' dBFS\n');
    }
  }
  return 0;
}

async function cmdBatch(args) {
  currentCommand = 'batch';
  const { values, positionals } = parseOptions(args, simpleOptionDefs([
    { names: ['-o', '--out'], key: 'out', type: 'string' },
    { names: ['--sr', '--sample-rate'], key: 'sr', type: 'sr' },
    { names: ['--bits'], key: 'bits', type: 'bits' },
    { names: ['--tail'], key: 'tail', type: 'tail' },
    { names: ['--lead'], key: 'lead', type: 'lead' },
    { names: ['--normalize'], key: 'normalize', type: 'flag' },
    { names: ['--midi'], key: 'midi', type: 'flag' },
    { names: ['--silent'], key: 'silent', type: 'flag' }
  ]));
  if (values.help) { process.stdout.write(commandHelp('batch') + '\n'); return 0; }
  if (!values.out) throw usageError('batch needs -o <dir>');
  if (!positionals.length) throw usageError('batch needs at least one score file');
  const stdinCount = positionals.filter(function (p) { return p === '-'; }).length;
  if (stdinCount > 1) throw usageError('batch accepts "-" (stdin) at most once');
  if (!fs.existsSync(values.out)) fs.mkdirSync(values.out, { recursive: true });
  const bits = values.bits === undefined ? 16 : values.bits;
  const usedNames = new Set();
  let failures = 0;
  let success = 0;
  const started = Date.now();
  for (const input of positionals) {
    let label = input === '-' ? 'stdin' : input;
    try {
      const loaded = await loadScore(input);
      printWarnings(loaded.score, values.silent);
      let base = outputNameForInput(input);
      let unique = base;
      let suffix = 2;
      while (usedNames.has(unique)) unique = base + '-' + (suffix++);
      usedNames.add(unique);
      const progress = makeProgress(values.silent, input === '-' ? 'stdin' : unique);
      const options = buildRenderOptions(values, progress);
      const result = Headless.renderScore(loaded.score, options);
      const bytes = Headless.encodeWav(result.pcm, result.sampleRate, { bits: bits });
      const wavPath = writeBinary(path.join(values.out, unique + '.wav'), bytes);
      let midiPath = null;
      if (values.midi) {
        const midiBytes = Headless.encodeMidi(loaded.score);
        midiPath = writeBinary(path.join(values.out, unique + '.mid'), midiBytes);
      }
      success++;
      if (!values.silent) {
        process.stdout.write(unique + ': ' + result.seconds.toFixed(2) + 's, peak ' + result.stats.peakDb.toFixed(1) +
          ' dBFS → ' + wavPath + (midiPath ? ' + ' + midiPath : '') + '\n');
        if (result.stats.clippedSamples > 0) {
          process.stderr.write(PROGRAM + ': warning: ' + unique + ': ' + result.stats.clippedSamples + ' samples clipped in the WAV (use --normalize)\n');
        }
      }
    } catch (err) {
      failures++;
      process.stderr.write(PROGRAM + ': error: ' + label + ': ' + (err && err.message ? err.message : String(err)) + '\n');
      if (err && err.compileError && err.line && err.source) {
        const line = err.source.split(/\r?\n/)[err.line - 1];
        if (line !== undefined) process.stderr.write('  ' + err.line + ' | ' + line + '\n');
      }
    }
  }
  if (!values.silent) {
    process.stdout.write('Batch finished: ' + success + ' rendered, ' + failures + ' failed — ' +
      ((Date.now() - started) / 1000).toFixed(2) + 's\n');
  }
  return failures > 0 ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function main(argv) {
  if (!argv.length) {
    process.stdout.write(HELP);
    return 0;
  }
  const first = argv[0];
  if (first === '--help' || first === '-h') {
    process.stdout.write(HELP);
    return 0;
  }
  if (first === '--version' || first === '-v') {
    process.stdout.write(PROGRAM + ' ' + VERSION + '\n');
    return 0;
  }
  if (first === 'help') {
    const command = argv[1];
    if (command && COMMAND_HELP[command]) {
      process.stdout.write(COMMAND_HELP[command] + '\n');
      return 0;
    }
    if (command && !COMMAND_HELP[command]) throw usageError('Unknown command "' + command + '"');
    process.stdout.write(HELP);
    return 0;
  }
  currentCommand = first;
  switch (first) {
    case 'render': return await cmdRender(argv.slice(1));
    case 'inspect': return await cmdInspect(argv.slice(1));
    case 'midi': return await cmdMidi(argv.slice(1));
    case 'stems': return await cmdStems(argv.slice(1));
    case 'batch': return await cmdBatch(argv.slice(1));
    default:
      throw usageError('Unknown command "' + first + '"');
  }
}

function reportError(err) {
  if (err instanceof CliError) {
    process.stderr.write(PROGRAM + ': error: ' + err.message + '\n');
    if (err.compileError && err.line && err.source) {
      const line = err.source.split(/\r?\n/)[err.line - 1];
      if (line !== undefined) process.stderr.write('  ' + err.line + ' | ' + line + '\n');
    }
    if (err.usage) {
      process.stderr.write("Try '" + PROGRAM + " " + (currentCommand || '') + " --help'." + '\n');
    }
    return err.exitCode;
  }
  process.stderr.write(PROGRAM + ': error: ' + (err && err.message ? err.message : String(err)) + '\n');
  if (process.env.RHYLEAD_DEBUG) process.stderr.write(String(err && err.stack ? err.stack : '') + '\n');
  return 1;
}

process.stdout.on('error', function (err) {
  if (err && err.code === 'EPIPE') process.exit(0);
});

main(process.argv.slice(2)).then(function (code) {
  process.exitCode = code;
}).catch(function (err) {
  process.exitCode = reportError(err);
});
