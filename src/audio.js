/* 淮上牌局的声音 —— Web Audio，全部在页面里合成，不依赖音频文件。
 * 音乐：D 大调、112 BPM、16 小节可循环的拨弦小合奏（36 秒左右）。
 * 音效：点击、选牌、出牌（按牌型）、不要、提示、进贡、结算与过 A 等。
 * 浏览器要求先有一次用户点击才能出声，声音在“入座开牌”时启动。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GuandanAudio = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TAU = Math.PI * 2;
  const MIDI_OFFSET = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

  function midiFromName(name) {
    const m = /^([A-G])(#|b)?(-?\d)$/.exec(String(name));
    if (!m) throw new Error('bad note ' + name);
    const base = MIDI_OFFSET[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
    return 12 * (Number(m[3]) + 1) + base;
  }
  function midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }
  function nameToFreq(name) {
    return midiToFreq(midiFromName(name));
  }
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a += 0x6D2B79F5;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createMix(seconds, sampleRate) {
    const sr = Math.max(8000, Math.min(96000, sampleRate || 44100));
    const length = Math.max(1, Math.ceil(seconds * sr));
    return { sampleRate: sr, length, seconds, L: new Float32Array(length), R: new Float32Array(length) };
  }
  function panGains(pan) {
    const p = Math.max(-1, Math.min(1, pan || 0));
    const angle = (p + 1) * Math.PI * 0.25;
    return [Math.cos(angle), Math.sin(angle)];
  }

  // 一段带起音、衰减、收音的波形；partials 为 [倍频, 振幅]。
  function addTone(mix, o) {
    const sr = mix.sampleRate;
    const duration = Math.max(0, o.dur || 0);
    const start = Math.floor(Math.max(0, o.t || 0) * sr);
    const n = Math.min(mix.length - start, Math.floor(duration * sr));
    if (n <= 0) return;
    const freq = o.freq;
    const partials = o.partials || [[1, 1]];
    const attack = o.attack == null ? 0.004 : o.attack;
    const decay = o.decay == null ? 0.3 : o.decay;
    const release = o.release == null ? 0.06 : o.release;
    const gain = o.gain == null ? 0.1 : o.gain;
    const [gl, gr] = panGains(o.pan);
    for (let i = 0; i < n; i++) {
      const tt = i / sr;
      let env = 1;
      if (attack > 0 && tt < attack) env *= tt / attack;
      if (decay > 0) env *= Math.exp(-tt / decay);
      if (release > 0 && tt > duration - release) env *= Math.max(0, (duration - tt) / release);
      if (env <= 0) continue;
      let s = 0;
      for (const [mult, amp] of partials) {
        const f = freq * mult;
        if (f >= sr * 0.48) continue;
        s += amp * Math.sin(TAU * f * tt);
      }
      const v = s * env * gain;
      mix.L[start + i] += v * gl;
      mix.R[start + i] += v * gr;
    }
  }

  // 低频扫频，用于轻鼓点 / 炸弹的“落地”。
  function addSweep(mix, o) {
    const sr = mix.sampleRate;
    const duration = Math.max(0, o.dur || 0.2);
    const start = Math.floor(Math.max(0, o.t || 0) * sr);
    const n = Math.min(mix.length - start, Math.floor(duration * sr));
    if (n <= 0) return;
    const from = o.from || 100;
    const to = o.to || 45;
    const attack = o.attack == null ? 0.004 : o.attack;
    const decay = o.decay == null ? 0.06 : o.decay;
    const release = o.release == null ? 0.04 : o.release;
    const gain = o.gain == null ? 0.1 : o.gain;
    const [gl, gr] = panGains(o.pan);
    let phase = 0;
    for (let i = 0; i < n; i++) {
      const tt = i / sr;
      const ratio = duration > 0 ? tt / duration : 1;
      const f = from * Math.pow(to / from, Math.min(1, ratio));
      phase += TAU * f / sr;
      let env = 1;
      if (attack > 0 && tt < attack) env *= tt / attack;
      if (decay > 0) env *= Math.exp(-tt / decay);
      if (release > 0 && tt > duration - release) env *= Math.max(0, (duration - tt) / release);
      const v = Math.sin(phase) * env * gain;
      mix.L[start + i] += v * gl;
      mix.R[start + i] += v * gr;
    }
  }

  // 噪声短音：highpass 偏“沙锤/纸牌”，lowpass 偏“闷响”。
  function addNoise(mix, o) {
    const sr = mix.sampleRate;
    const duration = Math.max(0, o.dur || 0.08);
    const start = Math.floor(Math.max(0, o.t || 0) * sr);
    const n = Math.min(mix.length - start, Math.floor(duration * sr));
    if (n <= 0) return;
    const mode = o.mode || 'highpass';
    const attack = o.attack == null ? 0.001 : o.attack;
    const decay = o.decay == null ? 0.035 : o.decay;
    const release = o.release == null ? 0.025 : o.release;
    const gain = o.gain == null ? 0.05 : o.gain;
    const [gl, gr] = panGains(o.pan);
    const rand = mulberry32((o.seed || 1) >>> 0);
    let prev = 0;
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const tt = i / sr;
      const white = rand() * 2 - 1;
      let s;
      if (mode === 'highpass') {
        s = (white - prev) * 0.6;
        prev = white;
      } else if (mode === 'lowpass') {
        lp += (white - lp) * 0.13;
        s = lp;
      } else {
        s = white;
      }
      let env = 1;
      if (attack > 0 && tt < attack) env *= tt / attack;
      if (decay > 0) env *= Math.exp(-tt / decay);
      if (release > 0 && tt > duration - release) env *= Math.max(0, (duration - tt) / release);
      const v = s * env * gain;
      mix.L[start + i] += v * gl;
      mix.R[start + i] += v * gr;
    }
  }

  function normalizeMix(mix, options) {
    const opts = options || {};
    let peak = 0;
    let sumSq = 0;
    for (let i = 0; i < mix.length; i++) {
      const l = mix.L[i];
      const r = mix.R[i];
      if (Math.abs(l) > peak) peak = Math.abs(l);
      if (Math.abs(r) > peak) peak = Math.abs(r);
      sumSq += l * l + r * r;
    }
    if (peak === 0) return;
    let gain = (opts.peak == null ? 0.8 : opts.peak) / peak;
    if (opts.rms != null) {
      const rms = Math.sqrt(sumSq / (mix.length * 2));
      if (rms > 0) gain = Math.min(gain, opts.rms / rms);
    }
    for (let i = 0; i < mix.length; i++) {
      mix.L[i] *= gain;
      mix.R[i] *= gain;
    }
  }

  // ── 背景音乐 ────────────────────────────────────────────────────────────
  const MUSIC_BARS = 16;
  const MUSIC_BPM_CHOICES = [108, 112, 116, 120];
  const MUSIC_KEY_OFFSETS = [-2, 0, 2, 3, 5]; // 以 D 为基准：C、D、E、F、G 大调
  const KEY_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const ACCOMPANIMENT_MODES = ['strum', 'bounce', 'arp'];
  const PERCUSSION_PATTERNS = [
    { name: 'A', shaker: [0, 1, 2, 3, 4, 5, 6, 7], wood: [1.5, 3.5], kick: [0, 2] },
    { name: 'B', shaker: [0, 1, 2, 3, 4, 5, 6, 7], wood: [1, 3], kick: [0, 2] },
    { name: 'C', shaker: [1, 3, 5, 7], wood: [1.5, 3.5], kick: [0, 2] },
  ];
  const CHORD_DEFS = {
    D: { root: 50, tones: [62, 66, 69] },
    Bm: { root: 47, tones: [59, 62, 66] },
    G: { root: 43, tones: [55, 59, 62] },
    A: { root: 45, tones: [57, 61, 64] },
    'F#m': { root: 42, tones: [54, 57, 61] },
  };
  const PROGRESSION = ['D', 'Bm', 'G', 'A', 'D', 'Bm', 'G', 'A', 'G', 'A', 'F#m', 'Bm', 'G', 'A', 'D', 'A'];
  const A_MELODY_BANKS = [
    [
      ['D5', 'F#5', 'A5', 'F#5', 'E5', 'D5', 'A4', 'D5'],
      ['B4', 'D5', 'F#5', 'D5', 'E5', 'F#5', 'D5', 'B4'],
      ['G4', 'B4', 'D5', 'B4', 'C#5', 'D5', 'B4', 'G4'],
      ['A4', 'C#5', 'E5', 'C#5', 'D5', 'C#5', 'B4', 'A4'],
      ['D5', 'F#5', 'A5', 'D6', 'A5', 'F#5', 'E5', 'D5'],
      ['B4', 'D5', 'F#5', 'B5', 'A5', 'F#5', 'D5', 'B4'],
      ['G4', 'B4', 'D5', 'G5', 'F#5', 'D5', 'B4', 'G4'],
      ['A4', 'C#5', 'E5', 'A5', 'G5', 'E5', 'C#5', 'A4'],
    ],
    [
      ['F#5', 'A5', 'D6', 'A5', 'F#5', 'E5', 'D5', 'A4'],
      ['D5', 'F#5', 'B5', 'A5', 'F#5', 'D5', 'B4', 'D5'],
      ['B4', 'D5', 'G5', 'F#5', 'E5', 'D5', 'B4', 'G4'],
      ['C#5', 'E5', 'A5', 'E5', 'D5', 'C#5', 'B4', 'A4'],
      ['A4', 'D5', 'F#5', 'A5', 'F#5', 'E5', 'D5', 'A4'],
      ['B4', 'D5', 'F#5', 'B5', 'A5', 'F#5', 'D5', 'B4'],
      ['G4', 'B4', 'D5', 'G5', 'B5', 'G5', 'D5', 'B4'],
      ['A4', 'C#5', 'E5', 'A5', 'E5', 'C#5', 'B4', 'A4'],
    ],
    [
      ['F#5', 'D5', 'A4', 'D5', 'E5', 'F#5', 'A5', 'F#5'],
      ['D5', 'B4', 'F#4', 'B4', 'E5', 'F#5', 'D5', 'B4'],
      ['B4', 'G4', 'D5', 'G5', 'F#5', 'D5', 'B4', 'G4'],
      ['C#5', 'A4', 'E5', 'A5', 'G5', 'E5', 'C#5', 'A4'],
      ['A4', 'D5', 'F#5', 'A5', 'F#5', 'E5', 'D5', 'A4'],
      ['B4', 'D5', 'F#5', 'A5', 'F#5', 'D5', 'B4', 'D5'],
      ['G4', 'B4', 'D5', 'G5', 'B5', 'G5', 'D5', 'B4'],
      ['A4', 'C#5', 'E5', 'A5', 'E5', 'D5', 'C#5', 'A4'],
    ],
  ];
  const B_MELODY_BANKS = [
    [
      [['B4', 1], ['D5', 1], ['G5', 1], ['F#5', 0.5], ['E5', 0.5]],
      [['A4', 1], ['C#5', 1], ['E5', 1], ['D5', 1]],
      [['F#4', 1], ['A4', 1], ['C#5', 1], ['D5', 1]],
      [['B4', 1], ['D5', 1], ['F#5', 1], ['E5', 1]],
      [['G4', 1], ['B4', 1], ['D5', 1], ['G5', 1]],
      [['A4', 1], ['C#5', 1], ['E5', 1], ['A5', 1]],
      [['D5', 1], ['F#5', 1], ['A5', 1], ['F#5', 1]],
      [['A4', 1], ['C#5', 1], ['E5', 1], ['D5', 0.5], ['C#5', 0.5]],
    ],
    [
      [['D5', 1], ['B4', 1], ['G5', 1], ['F#5', 0.5], ['E5', 0.5]],
      [['C#5', 1], ['E5', 1], ['A5', 1], ['G5', 0.5], ['E5', 0.5]],
      [['A4', 1], ['C#5', 1], ['F#5', 1], ['E5', 1]],
      [['B4', 1], ['D5', 1], ['F#5', 1], ['B5', 1]],
      [['G4', 1], ['B4', 1], ['D5', 1], ['G5', 1]],
      [['A4', 1], ['C#5', 1], ['E5', 1], ['A5', 1]],
      [['D5', 1], ['F#5', 1], ['A5', 1], ['F#5', 1]],
      [['A4', 1], ['C#5', 1], ['E5', 1], ['D5', 0.5], ['C#5', 0.5]],
    ],
    [
      [['D5', 1], ['G5', 1], ['B4', 1], ['D5', 1]],
      [['E5', 1], ['A4', 1], ['C#5', 1], ['E5', 1]],
      [['F#4', 1], ['A4', 1], ['C#5', 1], ['A4', 1]],
      [['F#5', 1], ['D5', 1], ['B4', 1], ['D5', 1]],
      [['G4', 1], ['B4', 1], ['D5', 1], ['G5', 1]],
      [['A4', 1], ['C#5', 1], ['E5', 1], ['A5', 1]],
      [['F#5', 1], ['D5', 1], ['A4', 1], ['D5', 1]],
      [['A4', 1], ['B4', 1], ['C#5', 1], ['E5', 1]],
    ],
  ];

  function validateMusicBanks() {
    if (PROGRESSION.length !== MUSIC_BARS) throw new Error('music progression length mismatch');
    for (const [label, banks] of [['A', A_MELODY_BANKS], ['B', B_MELODY_BANKS]]) {
      for (const bank of banks) {
        if (bank.length !== 8) throw new Error(`music ${label} bank length mismatch`);
        for (const bar of bank) {
          let beats = 0;
          for (const entry of bar) beats += Array.isArray(entry) ? entry[1] : 0.5;
          if (Math.abs(beats - 4) > 1e-9) throw new Error(`music ${label} bar is ${beats} beats`);
        }
      }
    }
  }
  validateMusicBanks();

  function makeMusicPlan(seed) {
    const actualSeed = seed == null || !Number.isFinite(Number(seed)) ? 1 : Number(seed) >>> 0;
    const rng = mulberry32(actualSeed);
    const keyOffset = MUSIC_KEY_OFFSETS[Math.floor(rng() * MUSIC_KEY_OFFSETS.length)];
    const bpm = MUSIC_BPM_CHOICES[Math.floor(rng() * MUSIC_BPM_CHOICES.length)];
    const aIndex = Math.floor(rng() * A_MELODY_BANKS.length);
    const bIndex = Math.floor(rng() * B_MELODY_BANKS.length);
    const accompaniment = ACCOMPANIMENT_MODES[Math.floor(rng() * ACCOMPANIMENT_MODES.length)];
    const percussion = Math.floor(rng() * PERCUSSION_PATTERNS.length);
    const keyName = KEY_NAMES[((2 + keyOffset) % 12 + 12) % 12];
    return { seed: actualSeed, keyOffset, keyName, bpm, aIndex, bIndex, accompaniment, percussion, bars: MUSIC_BARS };
  }

  function synthesizeMusic(sampleRate, seed) {
    const sr = sampleRate || 44100;
    const plan = makeMusicPlan(seed);
    const beat = 60 / plan.bpm;
    const bar = beat * 4;
    const total = bar * MUSIC_BARS;
    const mix = createMix(total, sr);
    const leadPartials = [[1, 1], [2, 0.34], [3, 0.14], [4, 0.05]];
    const bassPartials = [[1, 1], [2, 0.18], [3, 0.05]];
    const chordPartials = [[1, 1], [2, 0.28], [3, 0.08]];
    const aBars = A_MELODY_BANKS[plan.aIndex];
    const bBars = B_MELODY_BANKS[plan.bIndex];
    const perc = PERCUSSION_PATTERNS[plan.percussion];
    const key = plan.keyOffset;

    for (let b = 0; b < MUSIC_BARS; b++) {
      const chord = CHORD_DEFS[PROGRESSION[b]];
      const t0 = b * bar;
      const tones = chord.tones.map((m) => m + key);
      // 低音：根音 + 五度
      addTone(mix, {
        freq: midiToFreq(chord.root + key), t: t0, dur: 1.4 * beat, gain: 0.145,
        partials: bassPartials, attack: 0.009, decay: 0.5, release: 0.11, pan: 0,
      });
      addTone(mix, {
        freq: midiToFreq(chord.root + key + 7), t: t0 + 2 * beat, dur: 1.3 * beat, gain: 0.105,
        partials: bassPartials, attack: 0.009, decay: 0.45, release: 0.1, pan: 0,
      });
      // 和弦伴奏：三种轻巧奏法之一
      if (plan.accompaniment === 'strum') {
        for (let strum = 0; strum < 2; strum++) {
          const up = strum === 0;
          const order = up ? tones : tones.slice().reverse();
          order.forEach((m, i) => {
            addTone(mix, {
              freq: midiToFreq(m), t: t0 + strum * 2 * beat + i * 0.019,
              dur: 1.18 * beat, gain: 0.052,
              partials: chordPartials, attack: 0.006, decay: 0.3, release: 0.085,
              pan: (i - 1) * 0.22,
            });
          });
        }
      } else if (plan.accompaniment === 'bounce') {
        for (const beatPos of [0.5, 1.5, 2.5, 3.5]) {
          tones.forEach((m, i) => {
            addTone(mix, {
              freq: midiToFreq(m), t: t0 + beatPos * beat + i * 0.012,
              dur: 0.38 * beat, gain: 0.034,
              partials: chordPartials, attack: 0.005, decay: 0.13, release: 0.06,
              pan: (i - 1) * 0.22,
            });
          });
        }
      } else {
        const arp = [0, 1, 2, 1];
        arp.forEach((toneIndex, i) => {
          addTone(mix, {
            freq: midiToFreq(tones[toneIndex % tones.length]), t: t0 + i * beat,
            dur: 0.55 * beat, gain: 0.04,
            partials: chordPartials, attack: 0.005, decay: 0.16, release: 0.06,
            pan: (toneIndex - 1) * 0.2,
          });
        });
      }
      // 主旋律：拨弦；每首曲子从旋律库中选 A、B 段
      const bars = b < 8 ? aBars : bBars;
      const barIndex = b < 8 ? b : b - 8;
      let pos = 0;
      for (const entry of bars[barIndex]) {
        const name = Array.isArray(entry) ? entry[0] : entry;
        const beats = Array.isArray(entry) ? entry[1] : 0.5;
        const midi = midiFromName(name) + key;
        const dur = beats * beat;
        const accent = pos === 0 ? 1.1 : (pos % 1 === 0.5 ? 0.9 : 0.97);
        addTone(mix, {
          freq: midiToFreq(midi), t: t0 + pos * beat, dur,
          gain: 0.15 * accent * (midi >= 83 ? 0.86 : 1),
          partials: leadPartials, attack: 0.004,
          decay: Math.min(0.38, Math.max(0.12, dur * 0.9)),
          release: Math.min(0.06, dur * 0.26), pan: 0.08,
        });
        pos += beats;
      }
      // 前景轻打击：软底鼓、沙锤、木鱼
      perc.kick.forEach((beatPos, idx) => {
        addSweep(mix, {
          from: idx === 0 ? 96 : 88, to: idx === 0 ? 48 : 46,
          t: t0 + beatPos * beat, dur: idx === 0 ? 0.22 : 0.2,
          gain: idx === 0 ? 0.085 : 0.06, decay: idx === 0 ? 0.06 : 0.055,
          attack: 0.002, release: 0.05, pan: 0,
        });
      });
      for (const step of perc.shaker) {
        const off = step % 2 === 1;
        addNoise(mix, {
          t: t0 + step * 0.5 * beat, dur: 0.055, gain: off ? 0.017 : 0.009,
          mode: 'highpass', attack: 0.002, decay: 0.013, release: 0.02,
          pan: off ? 0.3 : -0.3, seed: 1000 + b * 31 + step,
        });
      }
      perc.wood.forEach((beatPos, idx) => {
        const freq = idx === 0 ? 1450 : 1720;
        const pan = idx === 0 ? -0.24 : 0.24;
        addTone(mix, {
          freq, t: t0 + beatPos * beat, dur: 0.085, gain: 0.041,
          partials: [[1, 1], [2.35, 0.2]], attack: 0.001, decay: 0.023, release: 0.02, pan,
        });
        addNoise(mix, {
          t: t0 + beatPos * beat, dur: 0.035, gain: 0.022, mode: 'highpass',
          attack: 0.001, decay: 0.01, release: 0.015, pan, seed: 500 + b * 5 + idx,
        });
      });
    }
    normalizeMix(mix, { peak: 0.86, rms: 0.11 });
    // 极短的淡入淡出，保证循环接缝处是零电平，避免播放器在 32 kHz 下舍入出一点点尾音。
    const fadeIn = Math.max(1, Math.floor(sr * 0.002));
    const fadeOut = Math.max(1, Math.floor(sr * 0.006));
    for (let i = 0; i < mix.length; i++) {
      let g = 1;
      if (i < fadeIn) g *= i / fadeIn;
      if (i >= mix.length - fadeOut) g *= (mix.length - 1 - i) / fadeOut;
      mix.L[i] *= g;
      mix.R[i] *= g;
    }
    return { ...mix, seed: plan.seed, bpm: plan.bpm, bars: MUSIC_BARS, duration: total, plan };
  }

  // ── 音效 ────────────────────────────────────────────────────────────────
  const SFX_DURATION = {
    click: 0.13, select: 0.17, deselect: 0.15, invalid: 0.46, hint: 0.62, pass: 0.28,
    deal: 0.62, resist: 0.62, tribute: 0.66, return: 0.66,
    single: 0.46, pair: 0.5, triple: 0.54, fullhouse: 0.62, straight: 0.74, pairseq: 0.78, steel: 0.8,
    bomb: 1.12, straightflush: 1.02, jokerbomb: 1.48,
    roundWin: 1.22, roundLose: 1.12, gameWin: 1.95, gameLose: 1.65,
  };
  const SFX_PEAK = {
    click: 0.34, select: 0.4, deselect: 0.35, invalid: 0.45, hint: 0.56, pass: 0.45,
    deal: 0.36, resist: 0.52, tribute: 0.55, return: 0.55,
    single: 0.5, pair: 0.52, triple: 0.55, fullhouse: 0.58, straight: 0.62, pairseq: 0.62, steel: 0.64,
    bomb: 0.9, straightflush: 0.85, jokerbomb: 1.0,
    roundWin: 0.72, roundLose: 0.58, gameWin: 0.92, gameLose: 0.7,
  };

  function synthesizeSfx(name, sampleRate) {
    const duration = SFX_DURATION[name];
    if (!duration) return null;
    const sr = sampleRate || 44100;
    const mix = createMix(duration, sr);
    const P = (freq, t, dur, gain, opts) => addTone(mix, {
      freq, t, dur, gain,
      partials: (opts && opts.partials) || [[1, 1], [2, 0.32], [3, 0.12], [4, 0.04]],
      attack: 0.004, decay: (opts && opts.decay) || 0.14, release: (opts && opts.release) || 0.055,
      pan: (opts && opts.pan) || 0, ...(opts || {}),
    });
    const Pn = (note, t, dur, gain, opts) => P(nameToFreq(note), t, dur, gain, opts);
    const N = (t, dur, gain, mode, opts) => addNoise(mix, {
      t, dur, gain, mode: mode || 'highpass',
      attack: 0.002, decay: 0.02, release: 0.02, ...(opts || {}),
    });
    const S = (t, dur, from, to, gain, opts) => addSweep(mix, {
      t, dur, from, to, gain, attack: 0.004, decay: 0.08, release: 0.05, ...(opts || {}),
    });

    switch (name) {
      case 'click':
        P(1320, 0, 0.085, 0.22, { decay: 0.025, pan: 0.08 });
        N(0, 0.035, 0.035, 'highpass');
        break;
      case 'select':
        P(880, 0, 0.12, 0.2, { decay: 0.05 });
        P(1320, 0.02, 0.1, 0.075, { decay: 0.04 });
        N(0, 0.035, 0.035, 'highpass');
        break;
      case 'deselect':
        P(659, 0, 0.11, 0.16, { decay: 0.045 });
        P(494, 0.015, 0.09, 0.055, { decay: 0.04 });
        break;
      case 'invalid':
        P(233, 0, 0.22, 0.15, { decay: 0.11, attack: 0.015 });
        P(185, 0.13, 0.22, 0.11, { decay: 0.11, attack: 0.015 });
        break;
      case 'hint':
        P(988, 0, 0.34, 0.14, { decay: 0.17 });
        P(1319, 0.11, 0.3, 0.11, { decay: 0.16 });
        P(1568, 0.22, 0.26, 0.055, { decay: 0.14 });
        break;
      case 'pass':
        S(0, 0.16, 240, 150, 0.15, { decay: 0.06 });
        N(0, 0.09, 0.03, 'lowpass');
        break;
      case 'deal':
        for (let i = 0; i < 6; i++) {
          N(0.02 + i * 0.055, 0.075, 0.045 + i * 0.003, 'highpass', { pan: i % 2 ? 0.22 : -0.22, seed: 50 + i });
        }
        break;
      case 'resist':
        P(220, 0, 0.26, 0.12, { decay: 0.11, attack: 0.01 });
        P(277, 0.08, 0.26, 0.085, { decay: 0.11, attack: 0.01 });
        N(0, 0.08, 0.025, 'lowpass');
        break;
      case 'tribute':
        Pn('D5', 0, 0.34, 0.12, { decay: 0.16 });
        Pn('A4', 0.12, 0.38, 0.1, { decay: 0.17 });
        N(0.01, 0.08, 0.022, 'highpass');
        break;
      case 'return':
        Pn('A4', 0, 0.32, 0.11, { decay: 0.15 });
        Pn('D5', 0.1, 0.36, 0.12, { decay: 0.16 });
        Pn('F#5', 0.2, 0.3, 0.075, { decay: 0.14 });
        break;
      case 'single':
        N(0.015, 0.1, 0.085, 'lowpass');
        Pn('D5', 0.01, 0.28, 0.17, { decay: 0.13 });
        Pn('A5', 0.02, 0.22, 0.06, { decay: 0.11 });
        break;
      case 'pair':
        N(0.015, 0.1, 0.075, 'lowpass');
        Pn('D5', 0, 0.3, 0.16, { decay: 0.13 });
        Pn('F#5', 0.055, 0.28, 0.15, { decay: 0.13 });
        break;
      case 'triple':
        N(0.015, 0.1, 0.075, 'lowpass');
        Pn('D5', 0, 0.3, 0.15, { decay: 0.13 });
        Pn('F#5', 0.045, 0.3, 0.14, { decay: 0.13 });
        Pn('A5', 0.09, 0.28, 0.13, { decay: 0.13 });
        break;
      case 'fullhouse':
        N(0.015, 0.11, 0.075, 'lowpass');
        Pn('D4', 0, 0.3, 0.1, { decay: 0.14 });
        Pn('A4', 0, 0.3, 0.1, { decay: 0.14 });
        Pn('D5', 0.04, 0.3, 0.14, { decay: 0.14 });
        Pn('F#5', 0.085, 0.28, 0.12, { decay: 0.13 });
        Pn('A5', 0.13, 0.26, 0.1, { decay: 0.12 });
        break;
      case 'straight': {
        N(0.01, 0.09, 0.06, 'lowpass');
        const run = ['D5', 'F#5', 'A5', 'B5', 'D6'];
        run.forEach((note, i) => Pn(note, 0.015 + i * 0.048, 0.3, 0.13, { decay: 0.14 }));
        break;
      }
      case 'pairseq': {
        N(0.01, 0.09, 0.06, 'lowpass');
        const run = ['B4', 'D5', 'E5', 'G5', 'F#5', 'A5'];
        run.forEach((note, i) => Pn(note, 0.015 + i * 0.045, 0.28, 0.115, { decay: 0.14 }));
        break;
      }
      case 'steel': {
        N(0.01, 0.1, 0.06, 'lowpass');
        const run = ['D4', 'A4', 'D5', 'E5', 'B5', 'E6'];
        run.forEach((note, i) => Pn(note, 0.015 + i * 0.055, 0.32, 0.115, { decay: 0.15 }));
        break;
      }
      case 'bomb':
        S(0, 0.55, 120, 42, 0.34, { decay: 0.24, release: 0.15 });
        N(0, 0.38, 0.15, 'lowpass', { decay: 0.12 });
        N(0.02, 0.3, 0.055, 'highpass', { decay: 0.08 });
        Pn('D4', 0.02, 0.4, 0.13, { decay: 0.17 });
        Pn('A4', 0.08, 0.38, 0.12, { decay: 0.16 });
        Pn('D5', 0.14, 0.34, 0.1, { decay: 0.15 });
        break;
      case 'straightflush': {
        N(0.01, 0.12, 0.05, 'highpass');
        const run = ['D5', 'F#5', 'A5', 'D6', 'F#6'];
        run.forEach((note, i) => Pn(note, 0.015 + i * 0.062, 0.38, 0.125, { decay: 0.18 }));
        Pn('A6', 0.33, 0.3, 0.075, { decay: 0.16 });
        break;
      }
      case 'jokerbomb':
        S(0, 0.7, 130, 38, 0.36, { decay: 0.3, release: 0.18 });
        N(0, 0.55, 0.16, 'lowpass', { decay: 0.17 });
        N(0.02, 0.45, 0.07, 'highpass', { decay: 0.12 });
        ['D4', 'A4', 'D5', 'F#5', 'A5', 'D6', 'F#6'].forEach((note, i) => {
          Pn(note, 0.05 + i * 0.095, 0.5, i < 2 ? 0.12 : 0.11, { decay: 0.2 });
        });
        N(0.55, 0.32, 0.05, 'highpass', { decay: 0.1 });
        break;
      case 'roundWin': {
        const run = ['D5', 'F#5', 'A5', 'D6'];
        run.forEach((note, i) => Pn(note, i * 0.12, 0.42, 0.14, { decay: 0.18 }));
        Pn('F#6', 0.48, 0.36, 0.075, { decay: 0.16 });
        break;
      }
      case 'roundLose': {
        const run = ['A4', 'F#4', 'E4', 'D4'];
        run.forEach((note, i) => Pn(note, i * 0.15, 0.42, 0.12, { decay: 0.19 }));
        break;
      }
      case 'gameWin': {
        const run = ['D5', 'F#5', 'A5', 'D6', 'F#6', 'A6'];
        run.forEach((note, i) => Pn(note, i * 0.105, 0.5, 0.13, { decay: 0.22 }));
        Pn('D4', 0.66, 0.85, 0.1, { decay: 0.4 });
        Pn('A4', 0.68, 0.85, 0.09, { decay: 0.4 });
        Pn('D5', 0.7, 0.85, 0.09, { decay: 0.4 });
        N(0.66, 0.3, 0.045, 'highpass');
        break;
      }
      case 'gameLose': {
        const run = ['F#5', 'E5', 'D5', 'A4', 'F#4'];
        run.forEach((note, i) => Pn(note, i * 0.18, 0.55, 0.11, { decay: 0.25 }));
        break;
      }
      default:
        return null;
    }
    normalizeMix(mix, { peak: SFX_PEAK[name] == null ? 0.6 : SFX_PEAK[name] });
    return mix;
  }

  // ── 浏览器里的音频管理器 ────────────────────────────────────────────────
  const MUSIC_GAIN = 0.6;
  const SFX_GAIN = 0.7;
  const MASTER_GAIN = 0.9;
  const MUSIC_SAMPLE_RATE = 32000;

  function readPref(key, fallback) {
    try {
      if (typeof localStorage === 'undefined') return fallback;
      const v = localStorage.getItem(key);
      return v == null ? fallback : v === '1';
    } catch (err) {
      return fallback;
    }
  }
  function writePref(key, value) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(key, value ? '1' : '0');
    } catch (err) { /* file:// 或隐私模式可能禁掉 storage */ }
  }

  const MUSIC_WORKER_GLUE = "self.onmessage = function (ev) { try { var d = ev.data || {}; if (d.type === 'music') { var m = self.GuandanAudio.synthesizeMusic(d.sampleRate || 32000, d.seed); self.postMessage({ type: 'music', sampleRate: m.sampleRate, seed: m.seed, plan: m.plan, duration: m.duration, bars: m.bars, bpm: m.bpm, L: m.L, R: m.R }, [m.L.buffer, m.R.buffer]); } } catch (err) { self.postMessage({ type: 'error', message: String((err && err.stack) || err) }); } };";

  class AudioManager {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.musicGain = null;       // 音乐总线：开关和总声量
      this.sfxGain = null;
      this.musicSource = null;     // 当前曲目的循环源
      this.musicBuffer = null;
      this.musicTrack = null;      // { source, gain, buffer }
      this.musicData = null;
      this.musicSeed = this._randomSeed();
      this.musicWorker = null;
      this.musicRenderPending = false;
      this.musicPrefetchTimer = null;
      this.sessionStarted = false;
      this.matchStarted = false;
      this.pendingSeed = null;
      this.pendingData = null;
      this.pendingWorker = null;
      this.pendingRenderPending = false;
      this.pendingActivate = false;
      this.sfxBuffers = new Map();
      this.musicEnabled = readPref('guandan.audio.music', true);
      this.sfxEnabled = readPref('guandan.audio.sfx', true);
      this._visibilityBound = false;
      if (this.musicEnabled && typeof window !== 'undefined') {
        // 第一场的音乐在标题页就开始合成。
        this.musicPrefetchTimer = setTimeout(() => {
          this.musicPrefetchTimer = null;
          this._prefetchMusic();
        }, 300);
      }
    }

    _randomSeed() {
      return Math.floor(Math.random() * 0xFFFFFFFF) >>> 0;
    }

    _newSongSeed() {
      const samePlan = (a, b) => a && b
        && a.keyOffset === b.keyOffset && a.bpm === b.bpm
        && a.aIndex === b.aIndex && a.bIndex === b.bIndex
        && a.accompaniment === b.accompaniment && a.percussion === b.percussion;
      const current = this.musicData && this.musicData.plan;
      const pending = this.pendingData && this.pendingData.plan;
      let seed = this._randomSeed();
      for (let i = 0; i < 12; i++) {
        const plan = makeMusicPlan(seed);
        if (!samePlan(plan, current) && !samePlan(plan, pending)) break;
        seed = this._randomSeed();
      }
      return seed;
    }

    _makeBuffer(data, sampleRate) {
      const sr = sampleRate || this.ctx.sampleRate;
      const buffer = this.ctx.createBuffer(2, data.L.length, sr);
      buffer.copyToChannel(data.L, 0);
      buffer.copyToChannel(data.R, 1);
      return buffer;
    }

    _spawnMusicWorker(seed, onData, onError) {
      if (typeof window === 'undefined' || typeof Worker === 'undefined' || typeof Blob === 'undefined') return null;
      const srcEl = typeof document !== 'undefined' ? document.getElementById('guandanAudioLib') : null;
      if (!srcEl) return null;
      let url = null;
      try {
        const blob = new Blob([srcEl.textContent, '\n', MUSIC_WORKER_GLUE], { type: 'application/javascript' });
        url = URL.createObjectURL(blob);
        let worker;
        try {
          worker = new Worker(url);
        } catch (err) {
          URL.revokeObjectURL(url);
          return null;
        }
        const cleanup = () => {
          try { URL.revokeObjectURL(url); } catch (err) { /* 忽略 */ }
          try { worker.terminate(); } catch (err) { /* 忽略 */ }
        };
        worker.onmessage = (ev) => {
          cleanup();
          if (ev.data && ev.data.type === 'music') onData(ev.data);
          else onError();
        };
        worker.onerror = () => {
          cleanup();
          onError();
        };
        try {
          worker.postMessage({ type: 'music', sampleRate: MUSIC_SAMPLE_RATE, seed });
        } catch (err) {
          cleanup();
          return null;
        }
        return worker;
      } catch (err) {
        if (url) {
          try { URL.revokeObjectURL(url); } catch (e2) { /* 忽略 */ }
        }
        return null;
      }
    }

    _newTrack(data, gainValue) {
      const buffer = this._makeBuffer(data, data.sampleRate || MUSIC_SAMPLE_RATE);
      const gain = this.ctx.createGain();
      gain.gain.value = gainValue;
      gain.connect(this.musicGain);
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(gain);
      source.start(0);
      return { source, gain, buffer };
    }

    _rampTrackGain(gainNode, target, now, seconds) {
      gainNode.gain.cancelScheduledValues(now);
      gainNode.gain.setValueAtTime(gainNode.gain.value, now);
      gainNode.gain.linearRampToValueAtTime(target, now + seconds);
    }

    unlock() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
        return true;
      }
      const Ctor = (typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext));
      if (!Ctor) return false;
      try {
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = MASTER_GAIN;
        this.master.connect(this.ctx.destination);
        this.musicGain = this.ctx.createGain();
        this.musicGain.gain.value = 0;
        this.musicGain.connect(this.master);
        this.sfxGain = this.ctx.createGain();
        this.sfxGain.gain.value = SFX_GAIN;
        this.sfxGain.connect(this.master);
        if (typeof document !== 'undefined' && !this._visibilityBound) {
          this._visibilityBound = true;
          document.addEventListener('visibilitychange', () => {
            if (!this.ctx) return;
            if (document.hidden) {
              this.master.gain.cancelScheduledValues(this.ctx.currentTime);
              this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
            } else {
              this.master.gain.cancelScheduledValues(this.ctx.currentTime);
              this.master.gain.setTargetAtTime(MASTER_GAIN, this.ctx.currentTime, 0.16);
              if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
            }
          });
        }
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
        return true;
      } catch (err) {
        this.ctx = null;
        this.master = null;
        this.musicGain = null;
        this.sfxGain = null;
        return false;
      }
    }

    _fadeMusic(target, seconds) {
      if (!this.musicGain || !this.ctx) return;
      const now = this.ctx.currentTime;
      this.musicGain.gain.cancelScheduledValues(now);
      this.musicGain.gain.setValueAtTime(this.musicGain.gain.value, now);
      this.musicGain.gain.linearRampToValueAtTime(target, now + (seconds == null ? 0.6 : seconds));
    }

    _ensureMusicSource() {
      if (this.musicSource || !this.ctx || !this.musicData) return;
      const track = this._newTrack(this.musicData, 1);
      this.musicTrack = track;
      this.musicSource = track.source;
      this.musicBuffer = track.buffer;
    }

    _switchMusic(data, seed) {
      this.musicData = data;
      this.musicSeed = seed;
      if (!this.ctx) {
        this.musicSource = null;
        this.musicBuffer = null;
        this.musicTrack = null;
        return;
      }
      const old = this.musicTrack;
      const track = this._newTrack(data, old ? 0 : 1);
      this.musicTrack = track;
      this.musicSource = track.source;
      this.musicBuffer = track.buffer;
      if (old) {
        const now = this.ctx.currentTime;
        const fade = 0.55;
        this._rampTrackGain(old.gain, 0, now, fade);
        this._rampTrackGain(track.gain, 1, now, fade);
        setTimeout(() => {
          try { old.source.stop(); } catch (err) { /* 已停止 */ }
          try { old.source.disconnect(); old.gain.disconnect(); } catch (err) { /* 忽略 */ }
        }, (fade + 0.2) * 1000);
      } else if (this.musicEnabled) {
        const now = this.ctx.currentTime;
        this.musicGain.gain.cancelScheduledValues(now);
        this.musicGain.gain.value = MUSIC_GAIN;
      }
    }

    _startMusicIfPossible() {
      if (!this.ctx || !this.musicData || !this.musicEnabled) return;
      const fresh = !this.musicSource;
      this._ensureMusicSource();
      if (!this.musicSource) return;
      if (fresh) {
        const now = this.ctx.currentTime;
        this.musicGain.gain.cancelScheduledValues(now);
        this.musicGain.gain.value = MUSIC_GAIN;
      } else {
        this._fadeMusic(MUSIC_GAIN, 0.5);
      }
    }

    _prefetchMusic() {
      if (this.musicData) return true;
      if (this.musicRenderPending) return true;
      this.musicRenderPending = true;
      const worker = this._spawnMusicWorker(this.musicSeed, (data) => {
        this.musicRenderPending = false;
        this.musicWorker = null;
        if (!this.musicData) this.musicData = data;
        this._onMusicDataReady();
      }, () => {
        this.musicRenderPending = false;
        this.musicWorker = null;
        this._onMusicDataReady();
      });
      if (!worker) {
        this.musicRenderPending = false;
        return false;
      }
      this.musicWorker = worker;
      return true;
    }

    _onMusicDataReady() {
      if (!this.sessionStarted || !this.musicEnabled) return;
      if (this.musicSource) return;
      if (!this.musicData) {
        // Worker 不可用或失败时的退路：在主线程合成（少见）。
        this.musicData = synthesizeMusic(MUSIC_SAMPLE_RATE, this.musicSeed);
      }
      this._startMusicIfPossible();
    }

    _startPendingRender(seed) {
      if (this.pendingRenderPending) return true;
      this.pendingSeed = seed;
      this.pendingRenderPending = true;
      const worker = this._spawnMusicWorker(seed, (data) => {
        this.pendingRenderPending = false;
        this.pendingWorker = null;
        this.pendingData = data;
        this._onPendingMusicReady();
      }, () => {
        this.pendingRenderPending = false;
        this.pendingWorker = null;
        this.pendingData = null;
        this._onPendingMusicFailed();
      });
      if (!worker) {
        this.pendingRenderPending = false;
        return false;
      }
      this.pendingWorker = worker;
      return true;
    }

    _onPendingMusicReady() {
      if (this.pendingActivate) this._activatePendingMusic();
    }

    _onPendingMusicFailed() {
      if (this.pendingActivate) this._fallbackPendingMusic();
    }

    _fallbackPendingMusic() {
      if (this.pendingSeed == null) this.pendingSeed = this._newSongSeed();
      this.pendingData = synthesizeMusic(MUSIC_SAMPLE_RATE, this.pendingSeed);
      this.pendingRenderPending = false;
      this.pendingActivate = false;
      this._activatePendingMusic();
    }

    _activatePendingMusic() {
      if (this.pendingData) {
        const data = this.pendingData;
        const seed = this.pendingSeed;
        this.pendingData = null;
        this.pendingSeed = null;
        this.pendingRenderPending = false;
        this.pendingActivate = false;
        this.pendingWorker = null;
        this._switchMusic(data, seed);
        return;
      }
      this.pendingActivate = true;
      if (this.pendingRenderPending) return;
      if (this.pendingSeed == null) this.pendingSeed = this._newSongSeed();
      if (!this._startPendingRender(this.pendingSeed)) this._fallbackPendingMusic();
    }

    prefetchNextMusic() {
      if (this.pendingData || this.pendingRenderPending) return true;
      this.pendingSeed = this._newSongSeed();
      return this._startPendingRender(this.pendingSeed);
    }

    startMatchMusic() {
      this.sessionStarted = true;
      if (!this.unlock()) return;
      if (!this.matchStarted) {
        this.matchStarted = true;
        if (this.musicEnabled) this.startMusicIfEnabled();
        return;
      }
      // 后续的每一整场：如果已经预合成下一首就换；否则边放旧曲边合成，好了淡入。
      this._activatePendingMusic();
    }

    startSession() {
      this.startMatchMusic();
    }

    startMusicIfEnabled() {
      if (!this.musicEnabled || !this.sessionStarted) return;
      if (!this.unlock()) return;
      if (!this.musicData) {
        if (this._prefetchMusic()) return; // 合成完成后会自动接上
        this.musicData = synthesizeMusic(MUSIC_SAMPLE_RATE, this.musicSeed);
      }
      this._startMusicIfPossible();
    }

    setMusicEnabled(enabled) {
      const value = !!enabled;
      if (this.musicEnabled === value) return;
      this.musicEnabled = value;
      writePref('guandan.audio.music', value);
      if (value) this.startMusicIfEnabled();
      else this._fadeMusic(0, 0.25);
    }

    setSfxEnabled(enabled) {
      const value = !!enabled;
      if (this.sfxEnabled === value) return;
      this.sfxEnabled = value;
      writePref('guandan.audio.sfx', value);
    }

    playSfx(name) {
      if (!this.sfxEnabled) return;
      if (!this.unlock()) return;
      let buffer = this.sfxBuffers.get(name);
      if (buffer === undefined) {
        const data = synthesizeSfx(name, this.ctx.sampleRate);
        if (!data) return;
        buffer = this._makeBuffer(data, this.ctx.sampleRate);
        this.sfxBuffers.set(name, buffer);
      }
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(this.sfxGain);
      source.start(0);
    }
  }

  return {
    AudioManager,
    synthesizeMusic,
    makeMusicPlan,
    synthesizeSfx,
    SFX_NAMES: Object.keys(SFX_DURATION),
    SFX_PEAK,
    SFX_DURATION,
    midiFromName,
    midiToFreq,
  };
});
