const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../src/audio.js');

function stats(mix) {
  let peak = 0;
  let sumSq = 0;
  let nonFinite = 0;
  for (let i = 0; i < mix.length; i++) {
    const l = mix.L[i];
    const r = mix.R[i];
    if (!Number.isFinite(l) || !Number.isFinite(r)) nonFinite++;
    if (Math.abs(l) > peak) peak = Math.abs(l);
    if (Math.abs(r) > peak) peak = Math.abs(r);
    sumSq += l * l + r * r;
  }
  return { peak, rms: Math.sqrt(sumSq / (mix.length * 2)), nonFinite };
}

test('背景音乐由种子随机生成 16 小节变体，风格参数固定、可循环且电平受控', () => {
  const plans = [];
  for (let seed = 0; seed < 200; seed++) {
    const p = A.makeMusicPlan(seed);
    assert.ok(['C', 'D', 'E', 'F', 'G'].includes(p.keyName), 'key');
    assert.ok([108, 112, 116, 120].includes(p.bpm), 'bpm');
    assert.ok(p.aIndex >= 0 && p.aIndex < 3, 'A bank');
    assert.ok(p.bIndex >= 0 && p.bIndex < 3, 'B bank');
    assert.ok(['strum', 'bounce', 'arp'].includes(p.accompaniment), 'accompaniment');
    assert.ok(p.percussion >= 0 && p.percussion < 3, 'percussion');
    assert.equal(p.bars, 16);
    plans.push(p);
  }
  assert.deepEqual(A.makeMusicPlan(42), plans[42], 'same seed is deterministic');
  assert.ok(new Set(plans.map((p) => JSON.stringify(p))).size > 20, 'seeds produce many variations');
  for (const field of ['keyName', 'bpm', 'aIndex', 'bIndex', 'accompaniment', 'percussion']) {
    assert.ok(new Set(plans.map((p) => p[field])).size >= (field === 'bpm' ? 4 : 3), `covers ${field}`);
  }

  for (const seed of [1, 42, 2026]) {
    const plan = A.makeMusicPlan(seed);
    const m = A.synthesizeMusic(16000, seed);
    assert.equal(m.sampleRate, 16000);
    assert.equal(m.seed, seed);
    assert.equal(m.bpm, plan.bpm);
    assert.equal(m.bars, 16);
    assert.equal(m.L.length, m.R.length);
    assert.ok(Math.abs(m.duration - (16 * 4 * 60) / plan.bpm) < 1e-9);
    const s = stats(m);
    assert.equal(s.nonFinite, 0);
    assert.ok(s.peak > 0.4 && s.peak <= 0.9, `peak ${s.peak}`);
    assert.ok(s.rms > 0.05 && s.rms < 0.2, `rms ${s.rms}`);
    assert.equal(m.L[0], 0);
    assert.ok(Math.abs(m.L[m.L.length - 1]) < 1e-6);
  }
});

test('所有旋律库、伴奏和打击模式都能合成并首尾可循环', () => {
  const plans = [];
  for (let seed = 0; seed < 500; seed++) plans.push({ seed, ...A.makeMusicPlan(seed) });
  const pick = (pred) => plans.find(pred);
  const seeds = new Set();
  for (const v of ['strum', 'bounce', 'arp']) seeds.add(pick((p) => p.accompaniment === v).seed);
  for (const v of [0, 1, 2]) seeds.add(pick((p) => p.percussion === v).seed);
  for (const v of [0, 1, 2]) seeds.add(pick((p) => p.aIndex === v).seed);
  for (const v of [0, 1, 2]) seeds.add(pick((p) => p.bIndex === v).seed);
  assert.ok(seeds.size >= 6, 'variants found');
  for (const seed of seeds) {
    const m = A.synthesizeMusic(8000, seed);
    const s = stats(m);
    assert.equal(s.nonFinite, 0, `seed ${seed} finite`);
    assert.equal(m.bars, 16);
    assert.ok(s.peak > 0.3 && s.peak <= 0.9, `seed ${seed} peak ${s.peak}`);
    assert.equal(m.L[0], 0);
    assert.ok(Math.abs(m.L[m.L.length - 1]) < 1e-6, `seed ${seed} tail`);
  }
});

test('每个音效都能合成、有限、电平受控并在结尾收音', () => {
  for (const name of A.SFX_NAMES) {
    const s = A.synthesizeSfx(name, 16000);
    assert.ok(s, `${name} should synthesize`);
    const st = stats(s);
    assert.equal(st.nonFinite, 0, `${name} finite`);
    assert.ok(st.peak > 0.15, `${name} audible peak ${st.peak}`);
    assert.ok(st.peak <= A.SFX_PEAK[name] + 1e-4, `${name} peak ${st.peak} > ${A.SFX_PEAK[name]}`);
    assert.equal(s.L.length, Math.ceil(A.SFX_DURATION[name] * 16000));
    const tail = Math.max(Math.abs(s.L[s.L.length - 1]), Math.abs(s.R[s.R.length - 1]));
    assert.ok(tail < 1e-4, `${name} tail ${tail}`);
  }
  assert.equal(A.synthesizeSfx('not-a-sound', 16000), null);
});
