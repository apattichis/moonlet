/**
 * Wrapped's music, made in the browser like Moonlet's chimes (src/sound.ts): no audio files to ship or license. A slow
 * pad over four chords, a soft bass and a glassy arpeggio that drifts in and out, in a room of generated reverb; each
 * new slide adds a small rise. It starts on the click that starts the story, so the browser lets it play.
 */
import { audioContext } from "../../sound";

const BPM = 84;
const BEAT = 60 / BPM;
/** Two bars a chord. */
const CHORD_S = BEAT * 8;
/** Four chords, as MIDI notes: the root (bass) first. D major 9, B minor 9, G major 9 (#11), A add 9. */
const CHORDS = [
  [38, 57, 61, 64, 66],
  [35, 54, 57, 61, 62],
  [31, 50, 54, 57, 61],
  [33, 52, 59, 61, 64],
];
const VOLUME = 0.2;
const AHEAD = 0.5;

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

export interface Soundtrack {
  /** A small rise for a new slide. */
  reveal: () => void;
  mute: (muted: boolean) => void;
  stop: () => void;
}

/** A room for the music: two seconds and a half of decaying noise, in stereo. */
function room(ctx: AudioContext) {
  const len = Math.floor(ctx.sampleRate * 2.6);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.6;
  }
  const conv = ctx.createConvolver();
  conv.buffer = buf;
  return conv;
}

/** The soundtrack, or none where the system has no Web Audio. */
export function startSoundtrack(): Soundtrack | null {
  const ctx = audioContext();
  if (!ctx) return null;
  const master = ctx.createGain();
  master.gain.value = 0;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18;
  comp.ratio.value = 3;
  master.connect(comp).connect(ctx.destination);
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  wet.gain.value = 0.42;
  const verb = room(ctx);
  dry.connect(master);
  wet.connect(verb).connect(master);
  const out = (node: AudioNode) => {
    node.connect(dry);
    node.connect(wet);
  };
  let muted = false;
  master.gain.setTargetAtTime(VOLUME, ctx.currentTime, 0.9);

  /** A glassy pluck: the note and a soft overtone, fading out. */
  const pluck = (midi: number, at: number, level: number, pan: number, decay = 1.3) => {
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    out(p);
    for (const [mul, lv, dec] of [
      [1, 1, decay],
      [2.76, 0.16, decay * 0.35],
    ] as const) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = hz(midi) * mul;
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(level * lv, at + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dec);
      o.connect(g).connect(p);
      o.start(at);
      o.stop(at + dec + 0.05);
    }
  };

  /** One chord: a pad over its upper notes, the root below. */
  const chord = (notes: number[], at: number) => {
    const end = at + CHORD_S;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(700, at);
    filter.frequency.linearRampToValueAtTime(1300, at + CHORD_S * 0.6);
    filter.frequency.linearRampToValueAtTime(800, end + 1.5);
    out(filter);
    for (const m of notes.slice(1)) {
      for (const cents of [-7, 6]) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "sawtooth";
        o.frequency.value = hz(m);
        o.detune.value = cents;
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(0.012, at + 1.8);
        g.gain.setValueAtTime(0.012, end - 0.2);
        g.gain.linearRampToValueAtTime(0, end + 2.2);
        o.connect(g).connect(filter);
        o.start(at);
        o.stop(end + 2.4);
      }
    }
    const b = ctx.createOscillator();
    const bg = ctx.createGain();
    b.type = "sine";
    b.frequency.value = hz(notes[0]);
    bg.gain.setValueAtTime(0, at);
    bg.gain.linearRampToValueAtTime(0.09, at + 0.4);
    bg.gain.setValueAtTime(0.09, end - 0.3);
    bg.gain.linearRampToValueAtTime(0, end + 0.8);
    b.connect(bg).connect(dry);
    b.start(at);
    b.stop(end + 1);
  };

  let k = 0;
  let nextChord = ctx.currentTime + 0.05;
  let nextNote = nextChord + BEAT * 2;
  let step = 0;
  const tick = () => {
    const until = ctx.currentTime + AHEAD;
    while (nextChord < until) {
      chord(CHORDS[k % CHORDS.length], nextChord);
      nextChord += CHORD_S;
      k++;
    }
    while (nextNote < until) {
      // The arpeggio follows the chord sounding then, an octave up, and leaves gaps.
      const playing = CHORDS[(Math.floor((nextNote - 0.05) / CHORD_S) + CHORDS.length * 1000) % CHORDS.length];
      const tones = playing.slice(1);
      if (Math.random() < 0.72) pluck(tones[(step * 3) % tones.length] + 12, nextNote, 0.05, Math.sin(step) * 0.45);
      step++;
      nextNote += BEAT / 2;
    }
  };
  tick();
  const timer = window.setInterval(tick, 120);

  return {
    reveal() {
      if (muted) return;
      const at = ctx.currentTime + 0.02;
      const playing = CHORDS[(k + CHORDS.length - 1) % CHORDS.length].slice(1);
      [0, 2, 4].forEach((i, n) => pluck(playing[i % playing.length] + 24, at + n * 0.085, 0.045, -0.3 + n * 0.3, 1.6));
      // A breath of air rising underneath.
      const len = Math.floor(ctx.sampleRate * 0.8);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.Q.value = 1.2;
      bp.frequency.setValueAtTime(500, at);
      bp.frequency.exponentialRampToValueAtTime(3200, at + 0.7);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(0.025, at + 0.25);
      g.gain.linearRampToValueAtTime(0, at + 0.8);
      src.connect(bp).connect(g);
      out(g);
      src.start(at);
    },
    mute(m) {
      muted = m;
      master.gain.setTargetAtTime(m ? 0 : VOLUME, ctx.currentTime, 0.25);
    },
    stop() {
      clearInterval(timer);
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.25);
      setTimeout(() => void ctx.close().catch(() => {}), 1200);
    },
  };
}
