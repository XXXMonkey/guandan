const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../src/logic.js');

const DECK = G.makeDeck();
function pick(rank, n = 1, suit = null) {
  return DECK.filter((c) => c.rank === rank && (suit == null || c.suit === suit)).slice(0, n);
}
function move(type, cards, level) {
  const m = G.identifyMove(cards, level);
  assert.ok(m, `expected legal move, got none for ${cards.map(G.cardText).join(' ')}`);
  assert.equal(m.type, type);
  return m;
}
function rng(seed) {
  return function mulberry32() {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('deck contains 108 unique cards, 27 per player, two wild hearts at a non-A level', () => {
  const deck = G.makeDeck();
  assert.equal(deck.length, 108);
  assert.equal(new Set(deck.map((c) => c.id)).size, 108);
  const hands = G.dealHands(7, rng(7));
  assert.deepEqual(hands.map((h) => h.length), [27, 27, 27, 27]);
  const all = hands.flat();
  assert.equal(all.filter((c) => G.isWild(c, 7)).length, 2);
  assert.equal(G.makeDeck().filter((c) => c.rank === 16).length, 2);
});

test('single order: level card above A, jokers above level', () => {
  assert.equal(G.cardPower(pick(5, 1)[0], 5), 15);
  assert.ok(G.cardPower(pick(5, 1)[0], 5) > G.cardPower(pick(14, 1)[0], 5));
  assert.ok(G.cardPower(pick(15, 1)[0], 5) > G.cardPower(pick(5, 1)[0], 5));
  assert.ok(G.cardPower(pick(16, 1)[0], 5) > G.cardPower(pick(15, 1)[0], 5));
  // 级牌在顺子中按自然点数：打 5 时 5 仍可放在 34567
  const straight = move('straight', [
    pick(3, 1, 0)[0], pick(4, 1, 1)[0], pick(5, 1, 2)[0], pick(6, 1, 3)[0], pick(7, 1, 0)[0],
  ], 5);
  assert.equal(straight.rank, 7);
});

test('pairs, triples, full house and wild substitution', () => {
  const level = 5;
  move('pair', pick(6, 2), level);
  move('pair', [pick(6, 1)[0], pick(5, 1, 1)[0]], level); // 百搭补对子
  move('pair', pick(5, 2, 1), level); // 两张百搭可当对子
  move('triple', [...pick(7, 2), ...pick(5, 1, 1)], level);
  move('fullhouse', [...pick(7, 3), ...pick(4, 2)], level);
  move('fullhouse', [...pick(7, 3), ...pick(16, 2)], level);
  move('fullhouse', [...pick(7, 3), ...pick(4, 1), ...pick(5, 1, 1)], level);
  // 百搭不能当王
  assert.equal(G.identifyMove([pick(16, 1)[0], pick(5, 1, 1)[0]], level), null);
  assert.equal(G.identifyMove([pick(3, 1)[0], pick(4, 1)[0], pick(5, 1)[0], pick(6, 1)[0], pick(15, 1)[0]], level), null);
});

test('sequences, A low/high, level card natural position, pairseq and steel', () => {
  const L = 5;
  move('straight', [pick(14, 1, 0)[0], pick(2, 1, 1)[0], pick(3, 1, 2)[0], pick(4, 1, 3)[0], pick(5, 1, 0)[0]], L);
  move('straight', [pick(10, 1, 0)[0], pick(11, 1, 1)[0], pick(12, 1, 2)[0], pick(13, 1, 3)[0], pick(14, 1, 0)[0]], L);
  // JQKA2 不合法
  assert.equal(G.identifyMove([pick(11, 1)[0], pick(12, 1)[0], pick(13, 1)[0], pick(14, 1)[0], pick(2, 1)[0]], L), null);
  move('pairseq', [...pick(14, 2), ...pick(2, 2), ...pick(3, 2)], L);
  move('pairseq', [...pick(12, 2), ...pick(13, 2), ...pick(14, 2)], L);
  move('steel', [...pick(13, 3), ...pick(14, 3)], L);
  move('steel', [...pick(14, 3), ...pick(2, 3)], L);
  // 百搭补顺子
  move('straight', [pick(3, 1, 0)[0], pick(4, 1, 1)[0], pick(6, 1, 2)[0], pick(7, 1, 3)[0], pick(5, 1, 1)[0]], L);
  // 百搭补同花顺
  move('straightflush', [pick(3, 1, 0)[0], pick(4, 1, 0)[0], pick(6, 1, 0)[0], pick(7, 1, 0)[0], pick(5, 1, 1)[0]], L);
});

test('bomb hierarchy and comparisons', () => {
  const L = 5;
  const b4 = move('bomb', pick(3, 4), L);
  const b5 = move('bomb', pick(3, 5), L);
  const b6 = move('bomb', pick(3, 6), L);
  const sf = move('straightflush', [pick(3, 1, 0)[0], pick(4, 1, 0)[0], pick(5, 1, 0)[0], pick(6, 1, 0)[0], pick(7, 1, 0)[0]], L);
  const jb = move('jokerbomb', [...pick(15, 2), ...pick(16, 2)], L);
  const pair = move('pair', pick(6, 2), L);
  assert.ok(G.beats(sf, b5));
  assert.ok(G.beats(b6, sf));
  assert.ok(G.beats(jb, b6));
  assert.ok(G.beats(b4, pair));
  assert.ok(!G.beats(b5, b6));
  assert.ok(!G.beats(pair, b4));
  assert.ok(!G.beats(move('pair', pick(7, 2), L), move('triple', pick(7, 3), L)));
  // 级牌炸弹大于 A 炸弹
  assert.ok(G.beats(move('bomb', pick(5, 4), L), move('bomb', pick(14, 4), L)));
});

test('move generator covers every legal pattern outcome and is fast', () => {
  for (let trial = 0; trial < 12; trial++) {
    const deck = G.shuffle(G.makeDeck(), rng(100 + trial));
    const level = 2 + (trial % 13);
    const hand = G.sortHand(deck.slice(0, 13), level);
    const generated = G.allMoves(hand, level);
    const seen = new Set(generated.map((m) => `${m.type}|${m.rank}|${m.rankKey}|${m.cards.length}`));
    // subsets up to 6 cards; includes straights, triples, bombs of 4-6
    const ids = hand.map((c) => c.id);
    const n = ids.length;
    for (let mask = 1; mask < (1 << n); mask++) {
      let bits = 0;
      for (let i = 0; i < n; i++) if (mask & (1 << i)) bits++;
      if (bits > 6) continue;
      const cards = hand.filter((_, i) => mask & (1 << i));
      const m = G.identifyMove(cards, level);
      if (m) {
        const key = `${m.type}|${m.rank}|${m.rankKey}|${m.cards.length}`;
        const flushAlternate = m.type === 'straight' && seen.has(`straightflush|${m.rank}|${m.rankKey}|${m.cards.length}`);
        assert.ok(seen.has(key) || flushAlternate, `missing ${m.type}/${m.rank}`);
      }
    }
    for (const m of generated) assert.ok(G.identifyMove(m.cards, level), 'generated move must validate');
  }
});

function emptyHands(engine) {
  engine.hands = [[], [], [], []];
  engine.active = [false, false, false, false];
}
function setHand(engine, seat, cards) {
  engine.hands[seat] = G.sortHand(cards, engine.currentLevel);
  engine.active[seat] = cards.length > 0;
}

test('trick: passing does not permanently remove a player, and trick resets after all pass', () => {
  const e = new G.Engine({ rng: rng(1) });
  e.phase = 'play';
  e.currentLevel = 7;
  e.teamLevels = [2, 2];
  emptyHands(e);
  const c3 = pick(3, 1)[0], c4 = pick(4, 1)[0], c5 = pick(5, 1)[0], c6 = pick(6, 1)[0];
  const c7 = pick(7, 1)[0], c8 = pick(8, 1)[0], c9 = pick(9, 1)[0];
  setHand(e, 0, [c3, c8]);
  setHand(e, 1, [c9]);
  setHand(e, 2, [c5]);
  setHand(e, 3, [c6, c7]);
  e.turn = 0;
  e.topPlay = null; e.topPlayer = null; e.passers = new Set();
  e.play(0, [c3.id]); // turn 1
  assert.equal(e.turn, 1);
  e.pass(1); // turn 2
  e.play(2, [c5.id]); // 2 goes out; turn 3
  assert.deepEqual(e.finishOrder, [2]);
  assert.equal(e.turn, 3);
  e.pass(3); // turn 0
  e.pass(0); // turn 1; passes reset at 2's play, so 1 can re-enter
  assert.equal(e.turn, 1);
  e.play(1, [c9.id]); // 1 goes out, top now 9; turn 3
  assert.equal(e.turn, 3);
  e.pass(3);
  e.pass(0);
  // 0 and 3 have passed since 1's play; next active is 1 but out => trick ends, 0 leads? topPlayer=1 out, partner=3 active => 3 leads via 接风
  assert.equal(e.topPlay, null);
  assert.equal(e.turn, 3);
});

test('trick: 接风 gives the partner the lead after an out player\'s last play is passed', () => {
  const e = new G.Engine({ rng: rng(2) });
  e.phase = 'play'; e.currentLevel = 5; e.teamLevels = [2, 2];
  emptyHands(e);
  const c3 = pick(3, 1)[0], c4 = pick(4, 1)[0], c5 = pick(5, 1)[0], c6 = pick(6, 1)[0], c8 = pick(8, 1)[0];
  setHand(e, 0, [c3]); // 0 out with last card
  setHand(e, 1, [c4]);
  setHand(e, 2, [c5, c8]);
  setHand(e, 3, [c6]);
  e.turn = 0; e.topPlay = null; e.topPlayer = null; e.passers = new Set();
  e.play(0, [c3.id]);
  assert.equal(e.turn, 1);
  e.pass(1);
  e.pass(2);
  e.pass(3);
  assert.equal(e.turn, 2, 'partner of seat 0 should lead');
  assert.equal(e.topPlay, null);
});

test('trick: when top player is active and everyone else passes, top player leads again', () => {
  const e = new G.Engine({ rng: rng(3) });
  e.phase = 'play'; e.currentLevel = 5; e.teamLevels = [2, 2];
  emptyHands(e);
  const c3 = pick(3, 1)[0], c4 = pick(4, 1)[0], c5 = pick(5, 1)[0], c6 = pick(6, 1)[0], c8 = pick(8, 1)[0];
  setHand(e, 0, [c3, c8]);
  setHand(e, 1, [c4]);
  setHand(e, 2, [c5]);
  setHand(e, 3, [c6]);
  e.turn = 0; e.topPlay = null; e.topPlayer = null; e.passers = new Set();
  e.play(0, [c3.id]); // 1
  e.pass(1); // 2
  e.pass(2); // 3
  e.pass(3); // ends; 0 leads
  assert.equal(e.turn, 0);
  assert.equal(e.topPlay, null);
});

test('settleRound: upgrades +3/+2/+1, A cap, A must be played, passing A ends the match', () => {
  function setup(levels, currentLevel, order) {
    const e = new G.Engine({ rng: rng(9) });
    e.teamLevels = levels.slice();
    e.currentLevel = currentLevel;
    e.finishOrder = order.slice();
    return e;
  }
  let r = setup([2, 2], 2, [0, 2, 1, 3]).settleRound();
  assert.equal(r.increment, 3);
  assert.deepEqual([0, 2, 1, 3].map((s) => s), [0, 2, 1, 3]);
  assert.deepEqual(r.teamLevels, [5, 2]);
  assert.equal(r.overA, false);
  r = setup([2, 2], 2, [0, 1, 2, 3]).settleRound();
  assert.equal(r.increment, 2);
  assert.deepEqual(r.teamLevels, [4, 2]);
  r = setup([2, 2], 2, [0, 1, 3, 2]).settleRound();
  assert.equal(r.increment, 1);
  assert.deepEqual(r.teamLevels, [3, 2]);
  // K + 3 封顶 A，但不算过 A
  r = setup([13, 2], 13, [0, 2, 1, 3]).settleRound();
  assert.equal(r.overA, false);
  assert.deepEqual(r.teamLevels, [14, 2]);
  // 打 A，搭档二游 → 过 A
  r = setup([14, 2], 14, [0, 2, 1, 3]).settleRound();
  assert.equal(r.overA, true);
  // 打 A，搭档三游 → 过 A
  r = setup([14, 2], 14, [0, 1, 2, 3]).settleRound();
  assert.equal(r.overA, true);
  // 打 A，搭档末游 → 不过 A，继续打 A
  r = setup([14, 2], 14, [0, 1, 3, 2]).settleRound();
  assert.equal(r.overA, false);
  assert.deepEqual(r.teamLevels, [14, 2]);
  // 本队等级 A，但这副牌打的是对方级数；即使头游也不能过 A
  r = setup([14, 2], 2, [0, 2, 1, 3]).settleRound();
  assert.equal(r.overA, false);
  assert.deepEqual(r.teamLevels, [14, 2]);
});

test('tribute: single down pays from last to first; last leads; winner returns <=10', () => {
  const e = new G.Engine({ rng: rng(11) });
  e.currentLevel = 7; e.teamLevels = [2, 2];
  emptyHands(e);
  setHand(e, 0, [pick(14, 1)[0], pick(4, 1)[0], pick(9, 1)[0]]);
  setHand(e, 1, [pick(3, 1)[0]]);
  setHand(e, 2, [pick(6, 1)[0]]);
  setHand(e, 3, [pick(15, 1)[0], pick(8, 1)[0], pick(6, 2)[0]]);
  const plan = e.computeTributePlan([0, 1, 2, 3], 7);
  assert.equal(plan.doubleDown, false);
  assert.equal(plan.resist, false);
  assert.equal(plan.payments[0].giver, 3);
  assert.equal(plan.payments[0].receiver, 0);
  assert.equal(plan.payments[0].card.rank, 15); // 小王
  assert.equal(plan.leader, 3);
  assert.ok(plan.returns[0].eligible.every((c) => G.cardPower(c, 7) <= 10));
  e.turn = null; e.phase = 'tribute'; e.tributePlan = plan;
  const retId = plan.returns[0].eligible[0].id;
  const summary = e.completeTribute({ 0: retId });
  assert.equal(e.turn, 3);
  assert.equal(e.phase, 'play');
  assert.ok(summary.returns[0].card);
  assert.ok(e.hands[0].some((c) => c.rank === 15));
  assert.ok(e.hands[3].some((c) => c.id === retId));
});

test('tribute: double down, resistance with both big jokers, and 抗贡 leader', () => {
  const e = new G.Engine({ rng: rng(12) });
  e.currentLevel = 5; e.teamLevels = [2, 2];
  emptyHands(e);
  const big = pick(16, 2);
  setHand(e, 0, [pick(14, 1)[0], pick(4, 1)[0]]);
  setHand(e, 1, [big[0], pick(9, 1)[0]]);
  setHand(e, 2, [pick(6, 1)[0]]);
  setHand(e, 3, [big[1], pick(8, 1)[0]]);
  const plan = e.computeTributePlan([0, 2, 1, 3], 5);
  // 双下（0、2 同队），输方 1、3 共有两张大王 → 抗贡
  assert.equal(plan.doubleDown, true);
  assert.equal(plan.resist, true);
  assert.equal(plan.leader, 0);
  assert.equal(plan.payments.length, 0);
  assert.equal(plan.returns.length, 0);

  const e2 = new G.Engine({ rng: rng(13) });
  e2.currentLevel = 5; e2.teamLevels = [2, 2];
  emptyHands(e2);
  setHand(e2, 0, [pick(14, 1)[0], pick(10, 1)[0], pick(4, 1)[0]]);
  setHand(e2, 1, [pick(15, 1)[0], pick(9, 1)[0], pick(8, 1)[0]]);
  setHand(e2, 2, [pick(6, 1)[0], pick(7, 1)[0]]);
  setHand(e2, 3, [pick(13, 1)[0], pick(8, 2)[0]]);
  const p2 = e2.computeTributePlan([0, 2, 1, 3], 5);
  assert.equal(p2.resist, false);
  assert.equal(p2.payments.length, 2);
  assert.equal(p2.returns.length, 2);
  assert.deepEqual(p2.payments.map((p) => p.receiver).sort(), [0, 2]);
  // 进贡大者给头游；leader 是给头游的人
  const headPay = p2.payments.find((p) => p.receiver === 0);
  assert.equal(p2.leader, headPay.giver);
});

test('tribute: equal double-down cards are assigned clockwise and the giver to head leads', () => {
  const e = new G.Engine({ rng: rng(14) });
  e.currentLevel = 5; e.teamLevels = [2, 2];
  emptyHands(e);
  // 2、0 双下获胜；1、3 各贡一张小王（点数相同）→ 按顺时针分配
  // 3 的顺时针下一位是 2（头游），1 的顺时针下一位是 0（二游）。
  const small = pick(15, 2);
  setHand(e, 2, [pick(14, 1)[0], pick(5, 1)[0]]);
  setHand(e, 0, [pick(13, 1)[0], pick(4, 1)[0]]);
  setHand(e, 3, [small[0], pick(7, 1)[0]]);
  setHand(e, 1, [small[1], pick(6, 1)[0]]);
  const plan = e.computeTributePlan([2, 0, 3, 1], 5);
  assert.equal(plan.doubleDown, true);
  assert.equal(plan.resist, false);
  assert.equal(plan.payments.find((p) => p.receiver === 2).giver, 3);
  assert.equal(plan.payments.find((p) => p.receiver === 0).giver, 1);
  assert.equal(plan.leader, 3);
});

test('tribute: single-down giver holding both big jokers can resist; head leads', () => {
  const e = new G.Engine({ rng: rng(15) });
  e.currentLevel = 5; e.teamLevels = [2, 2];
  emptyHands(e);
  setHand(e, 0, [pick(14, 1)[0], pick(4, 1)[0]]);
  setHand(e, 1, [pick(3, 1)[0]]);
  setHand(e, 2, [pick(6, 1)[0]]);
  setHand(e, 3, [pick(16, 2), pick(8, 1)[0]].flat());
  const plan = e.computeTributePlan([0, 1, 2, 3], 5);
  assert.equal(plan.resist, true);
  assert.equal(plan.payments.length, 0);
  assert.equal(plan.leader, 0);
});

test('tribute: a player with no eligible low card returns their lowest card', () => {
  const e = new G.Engine({ rng: rng(16) });
  e.currentLevel = 5; e.teamLevels = [2, 2];
  emptyHands(e);
  // 头游手里全是 A/K/级牌/王，没有 <=10 的非级牌可还 → 还最小牌
  setHand(e, 0, [pick(14, 1)[0], pick(13, 1)[0], pick(5, 1, 2)[0], pick(16, 1)[0]]);
  setHand(e, 1, [pick(3, 1)[0]]);
  setHand(e, 2, [pick(6, 1)[0]]);
  setHand(e, 3, [pick(4, 1)[0]]);
  const plan = e.computeTributePlan([0, 1, 2, 3], 5);
  assert.equal(plan.returns[0].eligible.length, 0);
  assert.ok(plan.returns[0].fallback);
  e.phase = 'tribute'; e.tributePlan = plan;
  const fallbackId = plan.returns[0].fallback.id;
  e.completeTribute({});
  assert.ok(e.hands[3].some((c) => c.id === fallbackId));
});

test('full match auto-play terminates with a legal winner', () => {
  for (let s = 1; s <= 6; s++) {
    const e = new G.Engine({ rng: rng(s) });
    e.newMatch();
    let guard = 0;
    while (!e.gameOver) {
      assert.ok(++guard < 20000, 'match guard');
      while (e.phase === 'tribute') e.completeTribute({});
      while (e.phase === 'play') {
        const seat = e.turn;
        const m = e.chooseAI(seat);
        if (m) e.play(seat, m.cards.map((c) => c.id));
        else {
          assert.ok(e.topPlay, 'leader must not pass');
          e.pass(seat);
        }
      }
      if (e.phase === 'handEnded') e.beginNextHand();
    }
    assert.ok(e.winnerTeam === 0 || e.winnerTeam === 1);
    assert.ok(e.teamLevels.includes(14));
  }
});

test('出牌提示：领出时优先组合、按牌面去重', () => {
  const e = new G.Engine({ rng: rng(77) });
  e.currentLevel = 2;
  e.topPlay = null;
  e.phase = 'play';
  e.hands[0] = [
    ...pick(6, 2, 0),
    ...pick(7, 2, 0),
    ...pick(9, 1, 1),
  ];
  const hints = e.hintMoves(0);
  assert.ok(hints.length > 0);
  assert.notEqual(hints[0].type, 'single', '领出提示应先给组合，不应只给单张');
  const singleFaces = hints.filter((m) => m.type === 'single').map((m) => m.cards.map(G.cardText).sort().join('|'));
  assert.equal(new Set(singleFaces).size, singleFaces.length, '两副牌同面单张只留一个提示');
});
