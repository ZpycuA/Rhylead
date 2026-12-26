/*!
 * Rhylead Sessions — three playable scores that show the language.
 */
(function (root) {
  'use strict';

  const demos = [
    {
      id: 'afterglow',
      title: 'Afterglow',
      subtitle: 'Lo-fi soul, warm tape, slow air',
      genre: 'Lofi Soul',
      bpm: 88,
      bars: 24,
      key: 'F# minor',
      colors: ['#ff9b6a', '#ffd166', '#6d3b2d', '#1a1410'],
      description: 'Electric piano, dusty boom-bap, a half-remembered melody and the sound of rain on the window.',
      code: String.raw`/*
 * AFTERGLOW — lo-fi soul at 88 BPM, in F# minor.
 * Six tracks, every sound synthesised from scratch.
 * Try changing a chord, the swing, or a mixer fader while it plays.
 */
project({
  title: "Afterglow",
  artist: "Rhylead",
  bpm: 88,
  meter: [4, 4],
  key: "F# minor",
  swing: 0.14,
  humanize: 0.004,
  length: 24,
  loop: false,
  master: { gain: 0.84, reverb: 0.95, delay: 0.82, drive: 0.12 }
});

const end = bars(24);

section("intro",   bb(1),  bb(5),  "#ffb86b");
section("groove",  bb(5),  bb(13), "#ff8a6b");
section("bloom",   bb(13), bb(21), "#7de3c6");
section("outro",   bb(21), bb(25), "#8fb7ff");

// Four chords, one bar each. The whole song lives inside these four names.
const prog = [
  { name: "F#m9",  root: "F#2", fifth: "C#3" },
  { name: "Dmaj9", root: "D2",  fifth: "A2"  },
  { name: "E6/9",  root: "E2",  fifth: "B2"  },
  { name: "C#m7",  root: "C#2", fifth: "G#2" }
];

// KEYS — two soft electric-piano hits per bar; the last bar of each
// cycle leaves space for the delay to speak.
const keys = track("Keys", "epiano", {
  gain: 0.42, pan: -18, reverb: 0.34, delay: 0.16, drive: 0.12,
  synth: { attack: 0.004, decay: 2.0, sustain: 0.13, release: 0.75, fmIndex: 1.15, level: 0.26 }
});
for (let bar = 0; bar < 24; bar++) {
  const chord = prog[bar % 4];
  const b = bar * 4;
  keys.chord(chord.name, b, 2.05, {
    octave: 3, strum: 0.028, velocity: bar % 2 ? 0.5 : 0.57
  });
  if (bar % 4 !== 3) {
    keys.chord(chord.name, b + 2.5, 1.18, {
      octave: 3, strum: 0.018, velocity: bar % 2 ? 0.32 : 0.37
    });
  }
}
keys.automate("volume", [[0, 1], [80, 1], [end - 0.2, 0.03]]);

// AIR — a slow pad opens the record and closes it at the very end.
const pad = track("Air", "pad", {
  gain: 0.26, pan: 0, reverb: 0.55, delay: 0.1,
  synth: { attack: 1.2, release: 2.8, cutoff: 620, envAmount: 900, unison: 3, detune: 12, spread: 0.7, level: 0.12, sub: 0.1, noise: 0.02, vibratoDepth: 2 }
});
for (let bar = 0; bar < 4; bar++) {
  pad.chord(prog[bar].name, bar * 4, 4, { octave: 3, velocity: 0.45 });
}
for (let bar = 20; bar < 24; bar++) {
  pad.chord(prog[bar % 4].name, bar * 4, 4, { octave: 3, velocity: 0.4 });
}
pad.automate("volume", [[0, 0.35], [6, 1], [76, 1], [end - 0.5, 0.12]]);

// BASS — loose, round and slightly lazy. Two alternating bar shapes.
const bass = track("Bass", "bass", {
  gain: 0.65, pan: 0, reverb: 0.05, delay: 0.015, drive: 0.18,
  synth: { cutoff: 230, envAmount: 1000, decay: 0.32, sustain: 0.52, release: 0.12, q: 1.25, sub: 1.15, level: 0.42 }
});
for (let bar = 2; bar < 20; bar++) {
  const chord = prog[bar % 4];
  const b = bar * 4;
  if (bar % 2 === 0) {
    bass.note(chord.root, b, 1.05, 0.86);
    bass.note(chord.root, b + 1.5, 0.42, 0.56);
    bass.note(chord.fifth, b + 2.5, 0.62, 0.68);
    bass.note(chord.root, b + 3.5, 0.4, 0.52);
  } else {
    bass.note(chord.root, b, 2.15, 0.78);
    bass.note(chord.fifth, b + 2.5, 0.66, 0.62);
    bass.note(chord.root, b + 3.5, 0.4, 0.5);
  }
}
// One long, satisfied note carries the final chord into the fade.
bass.note("F#2", 80, 2.4, 0.62);

// DRUMS — dusty boom-bap with 16th-note ghost hats. Section: bars 5–20.
const drums = track("Drums", "drumkit", {
  gain: 0.78, pan: 0, reverb: 0.16, delay: 0.03, drive: 0.15,
  humanize: { time: 0.003, velocity: 0.035 }
});
const kickA = "k...s...k.k.s...";
const kickB = "k...s...k...s.k.";
for (let bar = 4; bar < 20; bar++) {
  const b = bar * 4;
  drums.steps(bar % 2 === 0 ? kickA : kickB, { start: b, step: 0.25, velocity: 0.8 });
  drums.steps("h.h.h.h.h.h.h.h.", { start: b, step: 0.25, velocity: bar % 4 === 3 ? 0.4 : 0.5 });
  drums.steps("..h...h...h...h.", { start: b, step: 0.25, velocity: 0.22 });
  if (bar % 4 === 3) drums.steps("..............o.", { start: b, step: 0.25, velocity: 0.36 });
  if (bar === 19) {
    for (let i = 0; i < 4; i++) drums.hit("snare", b + 3 + i * 0.25, 0.24 + i * 0.12);
  }
}

// LINES — a small plucked motif that keeps returning like a memory.
const lines = track("Lines", "pluck", {
  gain: 0.52, pan: 14, reverb: 0.4, delay: 0.3, drive: 0.04,
  synth: { brightness: 0.68, decay: 1.7, release: 0.4, level: 0.45 }
});
const motif = [
  [["F#4", 0, 1.5, 0.62], ["C#5", 1.5, 0.5, 0.52], ["B4", 2, 0.75, 0.56], ["A4", 2.75, 0.5, 0.5], ["G#4", 3.25, 0.75, 0.48]],
  [["A4", 0, 1, 0.56], ["F#4", 1, 1, 0.5], ["E4", 2, 0.75, 0.46], ["F#4", 2.75, 0.5, 0.5], ["D4", 3.25, 0.75, 0.42]],
  [["G#4", 0, 1.5, 0.56], ["B4", 1.5, 0.5, 0.5], ["C#5", 2, 0.75, 0.54], ["B4", 2.75, 0.5, 0.46], ["G#4", 3.25, 0.75, 0.44]],
  [["C#5", 0, 1, 0.58], ["E5", 1, 0.75, 0.52], ["B4", 1.75, 0.5, 0.46], ["G#4", 2.25, 1, 0.48], ["E4", 3.25, 0.75, 0.42]]
];
for (let bar = 0; bar < 20; bar++) {
  const b = bar * 4;
  const notes = motif[bar % 4];
  lines.add(notes.map(function (n) {
    return [n[0], b + n[1], n[2], bar < 4 ? n[3] * 0.8 : n[3]];
  }));
}

// WEATHER — crackle, rain and room tone, all generated noise.
const weather = track("Weather", "ambient", { gain: 0.36, pan: 0, reverb: 0.3, delay: 0.05 });
weather.ambient("vinyl", 0, end, { gain: 0.6, fade: [2.5, 4] });
weather.ambient("rain", 0, end, { gain: 0.22, fade: [4, 4] });
weather.ambient("room", 0, end, { gain: 0.2, fade: [2, 3] });
`
    },
    {
      id: 'monsoon',
      title: 'Monsoon',
      subtitle: 'Slow piano, distant bells, weather',
      genre: 'Cinematic Ambient',
      bpm: 76,
      bars: 16,
      key: 'D dorian',
      colors: ['#7cc4ff', '#7de3c6', '#274064', '#10161d'],
      description: 'A patient modal arpeggio, growing strings, vowel-like choir and rain that never quite stops.',
      code: String.raw`/*
 * MONSOON — an ambient piece in D dorian at 76 BPM.
 * The arrangement grows in four sections; the weather is a track too.
 */
project({
  title: "Monsoon",
  artist: "Rhylead",
  bpm: 76,
  meter: [4, 4],
  key: "D dorian",
  swing: 0,
  humanize: 0.006,
  length: 16,
  loop: false,
  master: { gain: 0.82, reverb: 1.0, delay: 0.75, drive: 0.06 }
});

const end = bars(16);

section("first rain",    bb(1),  bb(5),  "#7cc4ff");
section("rising",        bb(5),  bb(9),  "#7de3c6");
section("monsoon",       bb(9),  bb(13), "#c7a4ff");
section("after the rain", bb(13), bb(17), "#ffd166");

const prog = [
  { name: "Dm9",   root: "D2" },
  { name: "Cmaj9", root: "C2" },
  { name: "G13",   root: "G2" },
  { name: "Am11",  root: "A2" }
];

// PIANO — an arpeggio whose notes are allowed to overlap and ring.
const piano = track("Piano", "piano", {
  gain: 0.58, pan: -8, reverb: 0.5, delay: 0.18,
  synth: { brightness: 0.55, decay: 2.8, release: 0.9, partials: 6, hammer: 0.22, level: 0.3 }
});
for (let bar = 0; bar < 16; bar++) {
  const chord = prog[bar % 4];
  piano.chord(chord.name, bar * 4, 4, {
    arp: "updown", gate: 2.2, rate: 1, octave: 3,
    velocity: bar < 4 ? 0.42 : 0.52
  });
}
piano.automate("volume", [[0, 0.55], [8, 1], [end - 8, 1], [end, 0.25]]);

// GLASS — high chimes in the first and third sections.
const glass = track("Glass", "bell", {
  gain: 0.38, pan: 22, reverb: 0.62, delay: 0.35,
  synth: { fmRatio: 3.5, fmIndex: 1.8, decay: 2.6, release: 2.2, level: 0.46 }
});
const chimes = [
  [["A5", 1, 2, 0.32], ["F5", 2.5, 2, 0.28]],
  [["E6", 0.5, 2, 0.3], ["G5", 2, 2, 0.26]],
  [["B5", 1, 2, 0.32], ["D6", 2.5, 2, 0.26]],
  [["A5", 0.25, 2, 0.3], ["E6", 2.25, 2, 0.28]]
];
for (let bar = 0; bar < 16; bar++) {
  if (bar < 4 || (bar >= 8 && bar < 12)) {
    const b = bar * 4;
    const notes = chimes[bar % 4];
    glass.add(notes.map(function (n) {
      return [n[0], b + n[1], n[2], bar < 4 ? n[3] * 0.8 : n[3]];
    }));
  }
}

// STRINGS — enter at bar 5, open their filter through the storm, fade away.
const strings = track("Strings", "strings", {
  gain: 0.45, pan: 0, reverb: 0.6, delay: 0.1,
  synth: {
    attack: 1.2, release: 2.8, cutoff: 1100, envAmount: 1200, filterAttack: 1.2,
    filterDecay: 2, q: 0.6, unison: 3, detune: 8, spread: 0.5, level: 0.17,
    sub: 0.05, noise: 0.015, vibratoDepth: 3, vibratoRate: 4.2
  }
});
for (let bar = 4; bar < 14; bar++) {
  strings.chord(prog[bar % 4].name, bar * 4, 4, { octave: 3, velocity: 0.45 });
}
strings.automate("filter", [[0, 500], [bars(8), 1600], [bars(12), 2600], [end, 500]]);
strings.automate("volume", [[0, 0.05], [bars(4), 1], [bars(12), 1], [end, 0.1]]);

// CHOIR — appears only in the monsoon section, with a slow swell.
const choir = track("Choir", "choir", {
  gain: 0.46, pan: 0, reverb: 0.68, delay: 0.12,
  synth: { attack: 1.3, release: 2.7, cutoff: 2300, envAmount: 350, unison: 4, level: 0.13, vibratoDepth: 6 }
});
for (let bar = 8; bar < 12; bar++) {
  choir.chord(prog[bar % 4].name, bar * 4, 4, { octave: 4, velocity: 0.4 });
}
choir.automate("volume", [[bars(8), 0], [bars(9), 1], [bars(12), 1], [bars(13), 0]]);

// BASS — a soft low drone that behaves like a room heater.
const bass = track("Bass", "bass", {
  gain: 0.38, pan: 0, reverb: 0.2, delay: 0.04, drive: 0.04,
  synth: {
    attack: 0.6, decay: 1.2, sustain: 0.85, release: 1.8, cutoff: 130, envAmount: 350,
    filterAttack: 0.7, filterDecay: 1.4, q: 0.9, unison: 1, detune: 0, level: 0.4,
    sub: 1.5, noise: 0, vibratoDepth: 0
  }
});
for (let bar = 0; bar < 16; bar++) {
  bass.note(prog[bar % 4].root, bar * 4, 4, 0.46);
}

// WEATHER — rain the whole way, wind rising, an ocean swell in the storm.
const weather = track("Weather", "ambient", { gain: 0.42, pan: 0, reverb: 0.4, delay: 0.05 });
weather.ambient("rain", 0, end, { gain: 0.5, fade: [4, 6] });
weather.ambient("wind", bars(4), bars(10), { gain: 0.35, fade: [5, 6] });
weather.ambient("ocean", bars(8), bars(6), { gain: 0.4, fade: [4, 6] });
`
    },
    {
      id: 'night-circuit',
      title: 'Night Circuit',
      subtitle: 'Synthwave, pulse, neon',
      genre: 'Synthwave',
      bpm: 122,
      bars: 24,
      key: 'A minor',
      colors: ['#ff6f91', '#c7a4ff', '#4d2c6b', '#12101a'],
      description: 'A four-on-the-floor drive, sixteenth-note arpeggio, a sidechained pad and a lead that arrives in the peak.',
      code: String.raw`/*
 * NIGHT CIRCUIT — neon synthwave at 122 BPM, in A minor.
 * The arrangement: signal → drive → peak → fade.
 */
project({
  title: "Night Circuit",
  artist: "Rhylead",
  bpm: 122,
  meter: [4, 4],
  key: "A minor",
  swing: 0,
  humanize: 0.002,
  length: 24,
  loop: false,
  master: { gain: 0.82, reverb: 0.9, delay: 0.82, drive: 0.18 }
});

const end = bars(24);

section("signal", 0, 16, "#7de3c6");
section("drive", 16, 48, "#ffd166");
section("peak", 48, 80, "#ff6f91");
section("fade", 80, 96, "#c7a4ff");

const prog = [
  { name: "Am9",   root: "A2", oct: "A3" },
  { name: "Fmaj9", root: "F2", oct: "F3" },
  { name: "C6/9",  root: "C2", oct: "C3" },
  { name: "G6/9",  root: "G2", oct: "G3" }
];

// ARP — sixteenth notes, opening quietly and closing at the fade.
const arp = track("Arp", "lead", {
  gain: 0.55, pan: -10, reverb: 0.3, delay: 0.34, drive: 0.1,
  synth: {
    attack: 0.004, decay: 0.18, sustain: 0.18, release: 0.14, cutoff: 1100,
    envAmount: 1500, filterAttack: 0.003, filterDecay: 0.13, q: 1.2, unison: 2,
    detune: 9, spread: 0.35, level: 0.3, sub: 0, noise: 0, vibratoDepth: 0
  }
});
for (let bar = 0; bar < 24; bar++) {
  arp.chord(prog[bar % 4].name, bar * 4, 4, {
    arp: "updown", rate: 0.25, gate: 0.55, octave: 4,
    velocity: bar >= 20 ? 0.28 : 0.4
  });
}
arp.automate("volume", [[0, 0.65], [bars(4), 1], [bars(20), 1], [end, 0.16]]);

// PAD — sustains the harmony. The volume curve below is a classic
// four-on-the-floor sidechain, written as an automation we can read.
const pad = track("Pad", "pad", {
  gain: 0.4, pan: 0, reverb: 0.42, delay: 0.05, drive: 0.05,
  synth: {
    attack: 0.4, decay: 0.8, sustain: 0.8, release: 1.4, cutoff: 800, envAmount: 1200,
    filterAttack: 0.3, filterDecay: 0.5, q: 0.8, unison: 2, detune: 12, spread: 0.6,
    level: 0.12, sub: 0.12, noise: 0, vibratoDepth: 0
  }
});
for (let bar = 0; bar < 24; bar++) {
  pad.chord(prog[bar % 4].name, bar * 4, 4, { octave: 3, velocity: 0.42 });
}
const pump = [];
for (let beat = 0; beat < end; beat++) {
  const fade = beat > 80 ? Math.max(0.15, 1 - (beat - 80) / 16 * 0.85) : 1;
  pump.push([beat, 0.4 * fade], [beat + 0.5, fade]);
}
pad.automate("volume", pump);
pad.automate("filter", [[0, 380], [bars(8), 900], [bars(12), 1500], [bars(16), 2300], [bars(20), 2700], [end, 600]]);

// BASS — an octave-jumping eighth-note engine.
const bass = track("Bass", "bass", {
  gain: 0.64, pan: 0, reverb: 0.04, delay: 0.01, drive: 0.16,
  synth: {
    attack: 0.004, decay: 0.24, sustain: 0.42, release: 0.13, cutoff: 180,
    envAmount: 1300, filterAttack: 0.003, filterDecay: 0.2, q: 1.1, unison: 1,
    detune: 0, level: 0.42, sub: 1.2
  }
});
for (let bar = 4; bar < 20; bar++) {
  const chord = prog[bar % 4];
  const b = bar * 4;
  for (let i = 0; i < 8; i++) {
    const pitch = (i === 2 || i === 6) ? chord.oct : chord.root;
    bass.note(pitch, b + i * 0.5, 0.34, i % 2 ? 0.62 : 0.8);
  }
}
bass.note("A2", bars(20), 3.2, 0.55);

// LEAD — enters in "drive", sings through "peak".
const lead = track("Lead", "lead", {
  gain: 0.46, pan: 12, reverb: 0.34, delay: 0.28, drive: 0.08,
  synth: {
    attack: 0.012, decay: 0.26, sustain: 0.64, release: 0.22, cutoff: 2100,
    envAmount: 1000, filterAttack: 0.02, filterDecay: 0.3, q: 1.0, unison: 3,
    detune: 8, spread: 0.3, level: 0.36, sub: 0.5, noise: 0, vibratoRate: 5.2,
    vibratoDepth: 4
  }
});
const melody = [
  [["E5", 0, 1, 0.6], ["D5", 1, 0.5, 0.52], ["C5", 1.5, 0.5, 0.52], ["B4", 2, 1, 0.56], ["A4", 3, 0.5, 0.5], ["B4", 3.5, 0.5, 0.5]],
  [["C5", 0, 1.25, 0.6], ["A4", 1.25, 0.5, 0.5], ["C5", 2, 1, 0.56], ["D5", 3, 1, 0.58]],
  [["E5", 0, 1, 0.6], ["G5", 1, 1, 0.62], ["E5", 2, 0.5, 0.52], ["D5", 2.5, 0.5, 0.52], ["C5", 3, 1, 0.58]],
  [["D5", 0, 1.25, 0.6], ["B4", 1.25, 0.5, 0.5], ["G4", 2, 1, 0.52], ["A4", 3, 1, 0.56]]
];
for (let bar = 8; bar < 20; bar++) {
  const b = bar * 4;
  const notes = melody[bar % 4];
  lead.add(notes.map(function (n) {
    return [n[0], b + n[1], n[2], n[3] * (bar < 12 ? 0.9 : 1)];
  }));
}

// DRUMS — four-on-the-floor, open off-beats, claps and a little 16th ghost.
const drums = track("Drums", "drumkit", {
  gain: 0.76, pan: 0, reverb: 0.12, delay: 0.03, drive: 0.18,
  humanize: { time: 0.002, velocity: 0.02 }
});
for (let bar = 4; bar < 20; bar++) {
  const b = bar * 4;
  drums.steps(bar % 2 === 0 ? "k...k...k...k..." : "k...k...k...k.k.", { start: b, step: 0.25, velocity: 0.82 });
  drums.steps("....s.......s...", { start: b, step: 0.25, velocity: 0.46 });
  drums.steps("....c.......c...", { start: b, step: 0.25, velocity: 0.56 });
  drums.steps("..o...o...o...o.", { start: b, step: 0.25, velocity: 0.38 });
  drums.steps("h...h...h...h...", { start: b, step: 0.25, velocity: 0.3 });
  drums.steps("...h...h...h...h.", { start: b, step: 0.25, velocity: 0.2 });
  if (bar === 11 || bar === 19) {
    for (let i = 0; i < 4; i++) drums.hit(i % 2 ? "tom" : "snare", b + 3 + i * 0.25, 0.26 + i * 0.1);
  }
}
drums.hit("crash", 16, 0.5);
drums.hit("crash", 48, 0.55);
drums.hit("crash", 80, 0.5);

// FX — risers pull the arrangement from one section into the next.
const fx = track("FX", "ambient", { gain: 0.5, pan: 0, reverb: 0.35, delay: 0.1 });
fx.ambient("riser", 12, 4, { gain: 0.6, fade: [0.35, 0.12], startFreq: 300, endFreq: 7600 });
fx.ambient("riser", 44, 4, { gain: 0.6, fade: [0.35, 0.12], startFreq: 320, endFreq: 9200 });
`
    }
  ];

  const blank = {
    id: 'blank',
    title: 'Blank Circuit',
    subtitle: 'A quiet room and an empty grid',
    genre: 'Sketch',
    bpm: 100,
    bars: 8,
    key: 'C minor',
    colors: ['#ffd166', '#7de3c6', '#24262e', '#0c0e12'],
    description: 'Start from a clean sheet. Press Run, then listen to your code become a song.',
    code: String.raw`/*
 * BLANK CIRCUIT — a clean sheet for your own score.
 * Press Run (⌘/Ctrl + Enter) to hear it. Open Guide for the full API.
 */
project({
  title: "Blank Circuit",
  artist: "You",
  bpm: 100,
  meter: [4, 4],
  key: "C minor",
  swing: 0,
  humanize: 0.003,
  length: 8,
  loop: false,
  master: { gain: 0.85, reverb: 0.85, delay: 0.75, drive: 0.08 }
});

// A small chord bed.
const keys = track("Keys", "epiano", { gain: 0.45, pan: -15, reverb: 0.3 });
["Cm9", "Abmaj7", "Eb6/9", "Bb6/9"].forEach(function (chord, i) {
  keys.chord(chord, i * 4, 4, { octave: 3, strum: 0.02, velocity: 0.6 });
});

// A pulse under it.
const kick = track("Kick", "drumkit", { gain: 0.75, reverb: 0.08 });
kick.steps("k...k...k...k...", { start: 0, repeat: 2, step: 0.25, velocity: 0.8 });

// A melody to finish the phrase. Change these notes first.
const line = track("Line", "pluck", { gain: 0.45, pan: 15, reverb: 0.35, delay: 0.25 });
line.add([
  ["C5", 0, 1, 0.6], ["Eb5", 1, 1, 0.55], ["G5", 2, 2, 0.6],
  ["F5", 4, 1, 0.55], ["Eb5", 5, 1, 0.5], ["C5", 6, 2, 0.55]
]);

// Try a weather layer when you want the room to breathe:
// const air = track("Air", "ambient", { gain: 0.35 });
// air.ambient("rain", 0, bars(8), { gain: 0.4, fade: [2, 3] });
`
  };

  // The blank sketch is useful, but the three completed pieces are the stars.
  const publicDemos = demos.concat([blank]);

  if (typeof module === 'object' && module.exports) module.exports = publicDemos;
  root.RhyleadDemos = publicDemos;
})(typeof globalThis !== 'undefined' ? globalThis : this);
