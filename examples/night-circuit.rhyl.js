/*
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
