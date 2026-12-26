/*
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
