// Procedural WebAudio: 4 original chiptunes (square lead + triangle bass)
// and tiny synthesized sound effects. Audio unlocks on first user gesture.

let ctx: AudioContext | null = null;
let musicGain: GainNode | null = null;
let sfxGain: GainNode | null = null;
let musicVolume = 0.5;
let sfxVolume = 0.5;

function ensureCtx(): AudioContext | null {
  if (!ctx) {
    try {
      ctx = new AudioContext();
      musicGain = ctx.createGain();
      musicGain.gain.value = musicVolume * 0.5;
      musicGain.connect(ctx.destination);
      sfxGain = ctx.createGain();
      sfxGain.gain.value = sfxVolume;
      sfxGain.connect(ctx.destination);
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** Must be called from a user-gesture handler at least once. */
export function unlockAudio(): void {
  ensureCtx();
}

export function setMusicVolume(v: number): void {
  musicVolume = v;
  if (musicGain && ctx) musicGain.gain.value = v * 0.5;
}

export function setSfxVolume(v: number): void {
  sfxVolume = v;
  if (sfxGain && ctx) sfxGain.gain.value = v;
}

// ---------------- chiptunes ----------------
// Notes are [midi, beats]; midi 0 = rest.
type Note = [number, number];
interface Track { bpm: number; lead: Note[]; bass: Note[] }

export const TRACK_NAMES = ['Village Green', 'River Run', 'Deep Delve', 'Battle Drums'] as const;

const TRACKS: Record<string, Track> = {
  'Village Green': {
    bpm: 112,
    lead: [
      [72, 0.5], [76, 0.5], [79, 0.5], [76, 0.5], [81, 0.5], [79, 0.5], [76, 0.5], [72, 0.5],
      [74, 0.5], [76, 0.5], [77, 0.5], [74, 0.5], [79, 0.5], [77, 0.5], [76, 0.5], [74, 0.5],
      [72, 0.5], [76, 0.5], [79, 0.5], [76, 0.5], [84, 1], [81, 0.5], [79, 0.5],
      [77, 0.5], [76, 0.5], [74, 0.5], [76, 0.5], [72, 1.5], [0, 0.5],
    ],
    bass: [[48, 1], [55, 1], [52, 1], [55, 1], [53, 1], [55, 1], [48, 1], [55, 1]],
  },
  'River Run': {
    bpm: 96,
    lead: [
      [69, 0.5], [72, 0.5], [76, 0.5], [81, 0.5], [76, 0.5], [72, 0.5], [69, 0.5], [64, 0.5],
      [67, 0.5], [71, 0.5], [74, 0.5], [79, 0.5], [74, 0.5], [71, 0.5], [67, 0.5], [64, 0.5],
      [69, 0.5], [72, 0.5], [76, 0.5], [81, 0.5], [83, 0.5], [81, 0.5], [76, 0.5], [72, 0.5],
      [74, 0.5], [76, 0.5], [79, 0.5], [76, 0.5], [76, 1.5], [0, 0.5],
    ],
    bass: [[45, 1], [52, 1], [45, 1], [52, 1], [43, 1], [50, 1], [45, 1], [52, 1]],
  },
  'Deep Delve': {
    bpm: 80,
    lead: [
      [62, 1], [65, 1], [69, 1.5], [67, 0.5], [65, 1], [62, 1], [60, 1], [62, 1.5], [0, 0.5],
      [62, 1], [65, 1], [69, 1.5], [72, 0.5], [70, 1], [69, 1], [65, 2], [0, 1],
    ],
    bass: [[38, 2], [38, 2], [34, 2], [38, 2], [38, 2], [41, 2], [36, 2], [38, 2]],
  },
  'Battle Drums': {
    bpm: 140,
    lead: [
      [64, 0.5], [64, 0.5], [0, 0.5], [64, 0.5], [0, 0.5], [67, 0.5], [64, 0.5], [62, 0.5],
      [64, 0.5], [64, 0.5], [0, 0.5], [71, 0.5], [0, 0.5], [67, 0.5], [69, 0.5], [71, 0.5],
      [64, 0.5], [64, 0.5], [0, 0.5], [64, 0.5], [0, 0.5], [67, 0.5], [64, 0.5], [62, 0.5],
      [62, 0.5], [64, 0.5], [67, 0.5], [69, 0.5], [71, 1.5], [0, 0.5],
    ],
    bass: [[40, 0.5], [40, 0.5], [40, 0.5], [45, 0.5], [40, 0.5], [40, 0.5], [45, 0.5], [43, 0.5]],
  },
};

function midiFreq(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

let playingTrack: string | null = null;
let schedTimer: number | null = null;
let leadIdx = 0;
let bassIdx = 0;
let leadNext = 0;
let bassNext = 0;

function scheduleNote(t: Track, voice: 'lead' | 'bass', noteTime: number, dur: number, midi: number): void {
  if (!ctx || !musicGain || midi === 0) return;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = voice === 'lead' ? 'square' : 'triangle';
  osc.frequency.value = midiFreq(midi);
  const v = voice === 'lead' ? 0.16 : 0.22;
  g.gain.setValueAtTime(v, noteTime);
  g.gain.setValueAtTime(v, noteTime + Math.max(0.02, dur - 0.04));
  g.gain.linearRampToValueAtTime(0.0001, noteTime + dur);
  osc.connect(g);
  g.connect(musicGain);
  osc.start(noteTime);
  osc.stop(noteTime + dur + 0.02);
}

function pump(): void {
  if (!ctx || !playingTrack) return;
  const track = TRACKS[playingTrack];
  if (!track) return;
  const beat = 60 / track.bpm;
  const ahead = ctx.currentTime + 0.25;
  while (leadNext < ahead) {
    const [m, b] = track.lead[leadIdx];
    scheduleNote(track, 'lead', leadNext, b * beat * 0.95, m);
    leadNext += b * beat;
    leadIdx = (leadIdx + 1) % track.lead.length;
  }
  while (bassNext < ahead) {
    const [m, b] = track.bass[bassIdx];
    scheduleNote(track, 'bass', bassNext, b * beat * 0.95, m);
    bassNext += b * beat;
    bassIdx = (bassIdx + 1) % track.bass.length;
  }
}

export function playTrack(name: string): void {
  if (!ensureCtx()) return;
  stopMusic();
  if (!TRACKS[name]) return;
  playingTrack = name;
  leadIdx = 0;
  bassIdx = 0;
  leadNext = ctx!.currentTime + 0.1;
  bassNext = leadNext;
  schedTimer = window.setInterval(pump, 60);
}

export function stopMusic(): void {
  playingTrack = null;
  if (schedTimer !== null) {
    clearInterval(schedTimer);
    schedTimer = null;
  }
}

// ---------------- sound effects ----------------
function blip(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, when = 0): void {
  if (!ensureCtx() || !ctx || !sfxGain) return;
  const t = ctx.currentTime + when;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(f0, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g);
  g.connect(sfxGain);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function noiseBurst(dur: number, vol: number, lowpass = 1200): void {
  if (!ensureCtx() || !ctx || !sfxGain) return;
  const t = ctx.currentTime;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.frequency.value = lowpass;
  const g = ctx.createGain();
  g.gain.value = vol;
  src.connect(filt);
  filt.connect(g);
  g.connect(sfxGain);
  src.start(t);
}

export type SfxName = 'thock' | 'miss' | 'levelup' | 'chop' | 'pick' | 'death' | 'eat' | 'coin' | 'click';

export function sfx(name: SfxName): void {
  switch (name) {
    case 'thock':
      blip('square', 190, 90, 0.09, 0.35);
      noiseBurst(0.05, 0.2, 900);
      break;
    case 'miss':
      noiseBurst(0.09, 0.12, 2500);
      break;
    case 'levelup':
      blip('triangle', 523, 523, 0.12, 0.3, 0);
      blip('triangle', 659, 659, 0.12, 0.3, 0.1);
      blip('triangle', 784, 784, 0.12, 0.3, 0.2);
      blip('triangle', 1047, 1047, 0.35, 0.35, 0.3);
      break;
    case 'chop':
      noiseBurst(0.07, 0.35, 700);
      blip('square', 120, 60, 0.06, 0.2);
      break;
    case 'pick':
      blip('square', 900, 500, 0.05, 0.22);
      noiseBurst(0.04, 0.25, 3500);
      break;
    case 'death':
      blip('sawtooth', 300, 55, 0.9, 0.35);
      break;
    case 'eat':
      blip('square', 350, 500, 0.07, 0.2);
      break;
    case 'coin':
      blip('square', 1200, 1600, 0.06, 0.18);
      break;
    case 'click':
      blip('square', 700, 700, 0.03, 0.12);
      break;
  }
}
