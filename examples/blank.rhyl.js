/*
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
