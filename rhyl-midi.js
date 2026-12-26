/*!
 * Rhylead MIDI — Standard MIDI File import, export and import-to-score code.
 * No dependencies beyond Rhylead Core.
 */
(function (root, factory) {
  const Core = root.RhylCore || (typeof require === 'function' ? require('./rhyl-core.js') : null);
  const api = factory(Core);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.RhylMidi = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Core) {
  'use strict';

  const PPQ = 480;
  const MAX_IMPORT_TRACKS = 24;
  const MAX_IMPORT_NOTES = 30000;

  const GM_NAMES = [
    'Acoustic Grand Piano', 'Bright Acoustic Piano', 'Electric Grand Piano', 'Honky-tonk Piano',
    'Electric Piano 1', 'Electric Piano 2', 'Harpsichord', 'Clavinet', 'Celesta', 'Glockenspiel',
    'Music Box', 'Vibraphone', 'Marimba', 'Xylophone', 'Tubular Bells', 'Dulcimer',
    'Drawbar Organ', 'Percussive Organ', 'Rock Organ', 'Church Organ', 'Reed Organ', 'Accordion',
    'Harmonica', 'Tango Accordion', 'Acoustic Guitar (nylon)', 'Acoustic Guitar (steel)',
    'Electric Guitar (jazz)', 'Electric Guitar (clean)', 'Electric Guitar (muted)', 'Overdriven Guitar',
    'Distortion Guitar', 'Guitar Harmonics', 'Acoustic Bass', 'Electric Bass (finger)', 'Electric Bass (pick)',
    'Fretless Bass', 'Slap Bass 1', 'Slap Bass 2', 'Synth Bass 1', 'Synth Bass 2', 'Violin', 'Viola',
    'Cello', 'Contrabass', 'Tremolo Strings', 'Pizzicato Strings', 'Orchestral Harp', 'Timpani',
    'String Ensemble 1', 'String Ensemble 2', 'Synth Strings 1', 'Synth Strings 2', 'Choir Aahs',
    'Voice Oohs', 'Synth Voice', 'Orchestra Hit', 'Trumpet', 'Trombone', 'Tuba', 'Muted Trumpet',
    'French Horn', 'Brass Section', 'Synth Brass 1', 'Synth Brass 2', 'Soprano Sax', 'Alto Sax',
    'Tenor Sax', 'Baritone Sax', 'Oboe', 'English Horn', 'Bassoon', 'Clarinet', 'Piccolo', 'Flute',
    'Recorder', 'Pan Flute', 'Blown Bottle', 'Shakuhachi', 'Whistle', 'Ocarina', 'Lead 1 (square)',
    'Lead 2 (sawtooth)', 'Lead 3 (calliope)', 'Lead 4 (chiff)', 'Lead 5 (charang)', 'Lead 6 (voice)',
    'Lead 7 (fifths)', 'Lead 8 (bass + lead)', 'Pad 1 (new age)', 'Pad 2 (warm)', 'Pad 3 (polysynth)',
    'Pad 4 (choir)', 'Pad 5 (bowed)', 'Pad 6 (metallic)', 'Pad 7 (halo)', 'Pad 8 (sweep)',
    'FX 1 (rain)', 'FX 2 (soundtrack)', 'FX 3 (crystal)', 'FX 4 (atmosphere)', 'FX 5 (brightness)',
    'FX 6 (goblins)', 'FX 7 (echoes)', 'FX 8 (sci-fi)', 'Sitar', 'Banjo', 'Shamisen', 'Koto', 'Kalimba',
    'Bag pipe', 'Fiddle', 'Shanai', 'Tinkle Bell', 'Agogo', 'Steel Drums', 'Woodblock', 'Taiko Drum',
    'Melodic Tom', 'Synth Drum', 'Reverse Cymbal', 'Guitar Fret Noise', 'Breath Noise', 'Seashore',
    'Bird Tweet', 'Telephone Ring', 'Helicopter', 'Applause', 'Gunshot'
  ];

  const TRACK_GAINS = {
    piano: 0.6, epiano: 0.48, organ: 0.42, pad: 0.38, strings: 0.42, choir: 0.44,
    bass: 0.62, lead: 0.46, brass: 0.44, pluck: 0.5, bell: 0.4, marimba: 0.48,
    kalimba: 0.44, drumkit: 0.74
  };

  function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
  function round(value, digits) {
    const p = Math.pow(10, digits || 4);
    return Math.round(value * p) / p;
  }
  function fmt(value) { return String(round(value, 4)); }

  class ByteWriter {
    constructor() { this.bytes = []; }
    u8(v) { this.bytes.push((v | 0) & 0xFF); }
    u16(v) { this.u8(v >> 8); this.u8(v); }
    u32(v) { this.u8(v >>> 24); this.u8(v >>> 16); this.u8(v >>> 8); this.u8(v); }
    ascii(text) { for (let i = 0; i < text.length; i++) this.u8(text.charCodeAt(i)); }
    raw(arr) { for (let i = 0; i < arr.length; i++) this.u8(arr[i]); }
    vlq(value) {
      let v = Math.max(0, Math.floor(value));
      const out = [v & 0x7F];
      v >>= 7;
      while (v > 0) {
        out.unshift((v & 0x7F) | 0x80);
        v >>= 7;
      }
      out.forEach((b) => this.u8(b));
    }
    toUint8Array() { return new Uint8Array(this.bytes); }
  }

  function encodeText(text) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(text));
    const s = String(text);
    const out = [];
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 128) out.push(c);
      else if (c < 2048) { out.push(192 | (c >> 6), 128 | (c & 63)); }
      else { out.push(224 | (c >> 12), 128 | ((c >> 6) & 63), 128 | (c & 63)); }
    }
    return Uint8Array.from(out);
  }

  function decodeText(bytes) {
    if (typeof TextDecoder !== 'undefined') {
      try { return new TextDecoder('utf-8', { fatal: false }).decode(bytes); } catch (e) { /* fall through */ }
    }
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    return out;
  }

  function metaEvent(type, data) {
    return [0xFF, type & 0x7F].concat(vlqArray(data.length), Array.from(data));
  }

  function vlqArray(value) {
    let v = Math.max(0, Math.floor(value));
    const out = [v & 0x7F];
    v >>= 7;
    while (v > 0) { out.unshift((v & 0x7F) | 0x80); v >>= 7; }
    return out;
  }

  function metaText(type, text) {
    const bytes = encodeText(text);
    return metaEvent(type, bytes);
  }

  function midiChannelForProgram(program) {
    return clamp(Math.round(Number(program) || 0), 0, 127);
  }

  /**
   * Encode a compiled Rhylead score as a format-1 Standard MIDI File.
   */
  function encodeMidi(score, mixState) {
    if (!score) throw new Error('encodeMidi: score is required');
    const bars = score.totalBeats || 0;
    const barBeats = Core.barLength(score.meter || [4, 4]);
    const conductor = [];
    conductor.push({ tick: 0, priority: 0, data: metaText(0x03, String(score.title || 'Rhylead').slice(0, 120)) });
    const tempoMicros = Math.round(60000000 / clamp(Number(score.bpm) || 120, 20, 320));
    conductor.push({ tick: 0, priority: 0, data: [0xFF, 0x51, 0x03, (tempoMicros >> 16) & 0xFF, (tempoMicros >> 8) & 0xFF, tempoMicros & 0xFF] });
    const meter = Core.parseMeter(score.meter || [4, 4]);
    const denomPow = clamp(Math.round(Math.log2(meter[1])), 0, 7);
    conductor.push({ tick: 0, priority: 0, data: [0xFF, 0x58, 0x04, meter[0] & 0xFF, denomPow, 24, 8] });

    const melodicChannels = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
    let channelCursor = 0;
    const tracks = [];
    const channels = (mixState && mixState.channels) || {};

    (score.tracks || []).forEach((track) => {
      const notes = (track.notes || []).filter((n) => n.kind === 'note' || n.kind === 'drum');
      if (!notes.length) return;
      const isDrum = track.engine === 'drumkit';
      let channel;
      if (isDrum) channel = 9;
      else {
        channel = melodicChannels[channelCursor % melodicChannels.length];
        channelCursor++;
      }
      const events = [];
      events.push({ tick: 0, priority: 0, data: metaText(0x03, track.name || 'Track') });
      if (!isDrum) {
        events.push({ tick: 0, priority: 0, data: [0xC0 | channel, midiChannelForProgram(track.program)] });
      }
      const channelState = channels[track.id] || {};
      const gain = clamp(Number(channelState.gain === undefined ? (track.opts && track.opts.gain) : channelState.gain) || 0.8, 0, 2);
      const pan = clamp(Number(channelState.pan === undefined ? (track.opts && track.opts.pan) : channelState.pan) || 0, -1, 1);
      events.push({ tick: 0, priority: 0, data: [0xB0 | channel, 7, clamp(Math.round(gain * 100), 0, 127)] });
      events.push({ tick: 0, priority: 0, data: [0xB0 | channel, 10, clamp(Math.round((pan + 1) * 63.5), 0, 127)] });

      notes.forEach((note) => {
        let pitch;
        if (isDrum) {
          const info = Core.DRUM_INFO[note.sound];
          if (!info) return;
          pitch = info.midi;
        } else {
          pitch = clamp(Math.round(note.midi), 0, 127);
        }
        const startTick = Math.max(0, Math.round(note.start * PPQ));
        const durationTicks = Math.max(1, Math.round((isDrum ? Math.min(note.dur || 0.25, 0.5) : note.dur) * PPQ));
        const velocity = clamp(Math.round((note.vel === undefined ? 0.8 : note.vel) * 127), 1, 127);
        events.push({ tick: startTick, priority: 2, data: [0x90 | channel, pitch, velocity] });
        events.push({ tick: startTick + durationTicks, priority: 1, data: [0x80 | channel, pitch, 64] });
      });

      events.sort(function (a, b) {
        if (a.tick !== b.tick) return a.tick - b.tick;
        if (a.priority !== b.priority) return a.priority - b.priority;
        return 0;
      });
      tracks.push(events);
    });

    const header = new ByteWriter();
    header.ascii('MThd');
    header.u32(6);
    header.u16(1);
    header.u16(1 + tracks.length);
    header.u16(PPQ);

    function writeTrack(events) {
      const body = new ByteWriter();
      let last = 0;
      events.forEach((ev) => {
        body.vlq(ev.tick - last);
        body.raw(ev.data);
        last = ev.tick;
      });
      body.vlq(0);
      body.u8(0xFF); body.u8(0x2F); body.u8(0x00);
      const data = body.toUint8Array();
      const chunk = new ByteWriter();
      chunk.ascii('MTrk');
      chunk.u32(data.length);
      chunk.raw(data);
      return chunk.toUint8Array();
    }

    const parts = [header.toUint8Array(), writeTrack(conductor)];
    tracks.forEach((events) => parts.push(writeTrack(events)));
    let total = 0;
    parts.forEach((p) => { total += p.length; });
    const result = new Uint8Array(total);
    let offset = 0;
    parts.forEach((p) => { result.set(p, offset); offset += p.length; });
    void bars;
    void barBeats;
    return result;
  }

  // ---------------------------------------------------------------------------
  // MIDI file parsing
  // ---------------------------------------------------------------------------

  class Reader {
    constructor(bytes) { this.bytes = bytes; this.pos = 0; }
    u8() { if (this.pos >= this.bytes.length) throw new Error('Unexpected end of MIDI data'); return this.bytes[this.pos++]; }
    u16() { return (this.u8() << 8) | this.u8(); }
    u32() { return ((this.u8() << 24) | (this.u8() << 16) | (this.u8() << 8) | this.u8()) >>> 0; }
    ascii(n) { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(this.u8()); return s; }
    slice(n) { const out = this.bytes.slice(this.pos, this.pos + n); this.pos += n; return out; }
    vlq() {
      let value = 0;
      for (let i = 0; i < 4; i++) {
        const b = this.u8();
        value = (value << 7) | (b & 0x7F);
        if (!(b & 0x80)) return value;
      }
      throw new Error('Invalid MIDI variable-length quantity');
    }
  }

  function groupKey(trackIndex, channel, program) {
    return channel === 9 ? 'd:' + trackIndex : 'm:' + trackIndex + ':' + channel + ':' + program;
  }

  /**
   * Parse a Standard MIDI File into grouped melodic/drum tracks.
   */
  function parseMidi(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const reader = new Reader(bytes);
    if (reader.ascii(4) !== 'MThd') throw new Error('Not a Standard MIDI File (missing MThd)');
    const headerLength = reader.u32();
    const headerEnd = 8 + headerLength;
    if (headerLength < 6) throw new Error('Invalid MIDI header');
    const format = reader.u16();
    const declaredTracks = reader.u16();
    const division = reader.u16();
    if (division & 0x8000) throw new Error('SMPTE time division is not supported');
    const ppq = division;
    if (!ppq) throw new Error('Invalid MIDI time division');
    reader.pos = headerEnd;

    let bpm = 120;
    let meter = [4, 4];
    let tempoSet = false;
    let meterSet = false;
    const rawTracks = [];
    const warnings = [];

    while (reader.pos + 8 <= bytes.length) {
      const id = reader.ascii(4);
      const length = reader.u32();
      const end = reader.pos + length;
      if (end > bytes.length) throw new Error('Truncated MIDI track');
      if (id !== 'MTrk') { reader.pos = end; continue; }
      const trackIndex = rawTracks.length;
      const rawNotes = [];
      const pending = new Map();
      const programByChannel = new Map();
      let name = '';
      let tick = 0;
      let running = 0;
      let lastTick = 0;
      let ended = false;

      while (reader.pos < end) {
        tick += reader.vlq();
        lastTick = tick;
        if (reader.pos >= end) break;
        let status = reader.u8();
        if (status < 0x80) {
          if (!running) throw new Error('MIDI running status without a status byte');
          reader.pos--;
          status = running;
        } else if (status < 0xF0) {
          running = status;
        } else {
          running = 0;
        }

        if (status === 0xFF) {
          const type = reader.u8();
          const len = reader.vlq();
          const payload = reader.slice(len);
          if (type === 0x2F) { ended = true; break; }
          if (type === 0x03 && !name) name = decodeText(payload).replace(/\0/g, '').trim();
          else if (type === 0x51 && len === 3 && !tempoSet) {
            const micros = (payload[0] << 16) | (payload[1] << 8) | payload[2];
            if (micros > 0) { bpm = 60000000 / micros; tempoSet = true; }
          } else if (type === 0x58 && len >= 2 && !meterSet) {
            const numerator = payload[0] || 4;
            const denominator = Math.pow(2, payload[1] || 2);
            meter = [numerator, denominator];
            meterSet = true;
          }
        } else if (status === 0xF0 || status === 0xF7) {
          const len = reader.vlq();
          reader.pos += len;
        } else {
          const kind = status & 0xF0;
          const channel = status & 0x0F;
          if (kind === 0x80 || kind === 0x90) {
            const note = reader.u8() & 0x7F;
            const velocity = reader.u8() & 0x7F;
            const key = channel + ':' + note;
            if (kind === 0x90 && velocity > 0) {
              if (!pending.has(key)) pending.set(key, []);
              pending.get(key).push({
                tick: tick,
                velocity: velocity,
                channel: channel,
                note: note,
                program: programByChannel.has(channel) ? programByChannel.get(channel) : 0
              });
            } else {
              const queue = pending.get(key);
              if (queue && queue.length) {
                const open = queue.shift();
                rawNotes.push({
                  channel: open.channel,
                  note: open.note,
                  velocity: open.velocity,
                  program: open.program,
                  startTick: open.tick,
                  endTick: tick
                });
              }
            }
          } else if (kind === 0xC0) {
            programByChannel.set(channel, reader.u8() & 0x7F);
          } else if (kind === 0xD0) {
            reader.u8();
          } else if (kind === 0xB0 || kind === 0xE0 || kind === 0xA0) {
            reader.u8(); reader.u8();
          } else {
            throw new Error('Unsupported MIDI status 0x' + status.toString(16));
          }
        }
      }
      // Any note that never received an explicit note-off ends at the last tick.
      pending.forEach((queue) => {
        queue.forEach((open) => {
          rawNotes.push({
            channel: open.channel, note: open.note, velocity: open.velocity, program: open.program,
            startTick: open.tick, endTick: Math.max(open.tick + 1, lastTick)
          });
        });
      });
      rawTracks.push({ index: trackIndex, name: name, notes: rawNotes, ended: ended });
      reader.pos = end;
    }

    if (!rawTracks.length) throw new Error('The MIDI file has no tracks');
    if (declaredTracks && rawTracks.length < declaredTracks) {
      warnings.push('The file declares ' + declaredTracks + ' tracks but only ' + rawTracks.length + ' could be read.');
    }

    // Group by track/channel/program so a format-0 file becomes separate voices.
    const groupMap = new Map();
    rawTracks.forEach((rawTrack) => {
      rawTrack.notes.forEach((n) => {
        const key = groupKey(rawTrack.index, n.channel, n.program);
        if (!groupMap.has(key)) {
          groupMap.set(key, {
            trackIndex: rawTrack.index,
            trackName: rawTrack.name,
            channel: n.channel,
            program: n.program,
            notes: []
          });
        }
        groupMap.get(key).notes.push(n);
      });
    });

    const perTrackGroups = new Map();
    groupMap.forEach((group) => {
      perTrackGroups.set(group.trackIndex, (perTrackGroups.get(group.trackIndex) || 0) + 1);
    });

    const groups = Array.from(groupMap.values()).sort(function (a, b) {
      if (a.trackIndex !== b.trackIndex) return a.trackIndex - b.trackIndex;
      return a.channel - b.channel || a.program - b.program;
    });

    if (groups.length > MAX_IMPORT_TRACKS) {
      throw new Error('The MIDI file has ' + groups.length + ' separate parts; Rhylead can import up to ' + MAX_IMPORT_TRACKS + '.');
    }

    let totalNotes = 0;
    const tracks = groups.map(function (group) {
      const isDrums = group.channel === 9;
      const instrument = isDrums ? 'drumkit' : instrumentForProgram(group.program);
      const groupCount = perTrackGroups.get(group.trackIndex) || 1;
      const gmName = GM_NAMES[group.program] || ('Program ' + (group.program + 1));
      let name = group.trackName;
      if (!name) name = 'MIDI ' + (group.trackIndex + 1) + ' · ' + (isDrums ? 'Drums' : gmName);
      else if (groupCount > 1) name = name + ' · ' + (isDrums ? 'Drums' : gmName);
      const notes = [];
      group.notes.forEach(function (n) {
        const startBeat = n.startTick / ppq;
        const durBeat = Math.max(0.01, (n.endTick - n.startTick) / ppq);
        const velocity = clamp(n.velocity / 127, 0.01, 1);
        if (isDrums) {
          const sound = Core.drumMidiToSound(n.note);
          if (sound) notes.push({ kind: 'drum', sound: sound, start: startBeat, dur: Math.min(0.25, durBeat), vel: velocity, midi: n.note });
          else warnings.push('Drum note ' + n.note + ' has no matching Rhylead drum and was skipped.');
        } else {
          notes.push({ kind: 'note', midi: clamp(Math.round(n.note), 0, 127), start: startBeat, dur: durBeat, vel: velocity });
        }
      });
      notes.sort(function (a, b) { return a.start - b.start || a.midi - b.midi; });
      totalNotes += notes.length;
      return {
        name: name,
        channel: group.channel,
        program: group.program,
        instrument: instrument,
        isDrums: isDrums,
        notes: notes
      };
    }).filter(function (t) { return t.notes.length > 0; });

    if (!tracks.length) throw new Error('No playable notes were found in this MIDI file');
    if (totalNotes > MAX_IMPORT_NOTES) {
      throw new Error('The MIDI file contains ' + totalNotes + ' notes; Rhylead can import up to ' + MAX_IMPORT_NOTES + '.');
    }

    // A format-1 conductor track conventionally carries the sequence name and
    // no notes. Rhylead writes its project title there so a round trip keeps it.
    const titleTrack = rawTracks.find(function (t) { return t.notes.length === 0 && t.name; });
    const title = titleTrack ? String(titleTrack.name).trim() : '';

    return {
      format: format,
      ppq: ppq,
      bpm: round(bpm, 3),
      meter: meter,
      title: title,
      tracks: tracks,
      warnings: warnings,
      noteCount: totalNotes
    };
  }

  function instrumentForProgram(program) {
    const p = clamp(Number(program) || 0, 0, 127);
    if (p <= 7) return 'piano';
    if (p <= 15) {
      const map = ['bell', 'bell', 'kalimba', 'bell', 'marimba', 'marimba', 'bell', 'pluck'];
      return map[p - 8];
    }
    if (p <= 23) return 'organ';
    if (p <= 31) return 'pluck';
    if (p <= 39) return 'bass';
    if (p <= 47) {
      if (p === 45 || p === 46) return 'pluck';
      if (p === 47) return 'marimba';
      return 'strings';
    }
    if (p <= 55) return (p === 52 || p === 53 || p === 54) ? 'choir' : 'strings';
    if (p <= 63) return 'brass';
    if (p <= 71) return 'brass';
    if (p <= 79) return 'lead';
    if (p <= 87) return 'lead';
    if (p <= 95) return 'pad';
    if (p <= 103) return 'bell';
    if (p <= 111) return 'pluck';
    if (p <= 119) return 'marimba';
    return 'bell';
  }

  function quote(text) {
    return JSON.stringify(String(text));
  }

  function safeComment(text) {
    return String(text).replace(/[\r\n]+/g, ' ');
  }

  /**
   * Convert a parsed MIDI file into readable Rhylead score code.
   */
  function midiToCode(parsed, fileName) {
    if (!parsed || !parsed.tracks || !parsed.tracks.length) throw new Error('midiToCode: no MIDI tracks');
    const embedded = parsed.title ? String(parsed.title).trim() : '';
    const name = embedded || String(fileName || 'Imported MIDI').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, ' ').trim() || 'Imported MIDI';
    let maxEnd = 0;
    parsed.tracks.forEach((track) => {
      track.notes.forEach((n) => { if (n.start + n.dur > maxEnd) maxEnd = n.start + n.dur; });
    });
    const barBeats = Core.barLength(parsed.meter || [4, 4]);
    const bars = Math.max(1, Math.ceil((maxEnd - 1e-9) / barBeats));
    const lines = [];
    lines.push('/*');
    lines.push(' * Imported from ' + safeComment(fileName || 'MIDI file') + ' · ' + parsed.tracks.length + ' tracks · ' + parsed.noteCount + ' notes');
    lines.push(' * Splits were grouped by MIDI channel and program. Edit freely.');
    lines.push(' */');
    lines.push('project({');
    lines.push('  title: ' + quote(name) + ',');
    lines.push('  artist: "Imported MIDI",');
    lines.push('  bpm: ' + fmt(parsed.bpm) + ',');
    lines.push('  meter: [' + parsed.meter[0] + ', ' + parsed.meter[1] + '],');
    lines.push('  key: "Unknown",');
    lines.push('  swing: 0,');
    lines.push('  humanize: 0,');
    lines.push('  length: ' + bars + ',');
    lines.push('  loop: false');
    lines.push('});');
    lines.push('');

    parsed.tracks.forEach(function (track, index) {
      const varName = 'midi' + (index + 1);
      const gain = TRACK_GAINS[track.instrument] === undefined ? 0.5 : TRACK_GAINS[track.instrument];
      lines.push('// ' + (index + 1) + '. ' + safeComment(track.name) + ' · ' + track.instrument + (track.isDrums ? ' (GM channel 10)' : ' (program ' + (track.program + 1) + ')'));
      lines.push('const ' + varName + ' = track(' + quote(track.name) + ', ' + quote(track.instrument) + ', {');
      lines.push('  gain: ' + fmt(gain) + ', reverb: 0.28, delay: 0.1');
      lines.push('});');
      lines.push(varName + '.add([');
      track.notes.slice().sort(function (a, b) { return a.start - b.start; }).forEach(function (n, noteIndex) {
        const comma = noteIndex === track.notes.length - 1 ? '' : ',';
        if (track.isDrums) {
          lines.push('  [' + quote(n.sound) + ', ' + fmt(n.start) + ', ' + fmt(n.dur) + ', ' + fmt(n.vel) + ']' + comma);
        } else {
          lines.push('  [' + quote(Core.midiToNote(n.midi)) + ', ' + fmt(n.start) + ', ' + fmt(n.dur) + ', ' + fmt(n.vel) + ']' + comma);
        }
      });
      lines.push(']);');
      lines.push('');
    });
    lines.push('// Try changing the tempo, a chord, or adding a weather layer with .ambient().');
    lines.push('');
    return {
      title: name,
      code: lines.join('\n'),
      bars: bars,
      tracks: parsed.tracks.length,
      notes: parsed.noteCount,
      bpm: parsed.bpm,
      meter: parsed.meter
    };
  }

  return {
    PPQ: PPQ,
    GM_NAMES: GM_NAMES,
    instrumentForProgram: instrumentForProgram,
    encodeMidi: encodeMidi,
    parseMidi: parseMidi,
    midiToCode: midiToCode
  };
});
