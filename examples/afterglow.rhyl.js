/*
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
