/* 掼蛋单机规则引擎 —— 纯逻辑，无 DOM 依赖。
 * 规则以常见竞技掼蛋为基础：
 * - 双副牌 108 张，四人结对，逆时针出牌；
 * - 级牌：大小王 > 红桃/其他级牌 > A > K ... > 2；级牌在顺子、三连对、钢板中按自然点数；
 * - 红桃级牌为百搭（逢人配），不能当大小王；
 * - 炸弹：四大天王 > 6 张及以上炸弹 > 同花顺 > 5 张炸弹 > 4 张炸弹 > 一般牌型；
 * - 升级：头游一方的搭档为二游 +3、三游 +2、末游 +1；
 * - A 必打：打 A 的一方头游且搭档不是末游才算过 A，否则继续打 A；封顶 A，不跳过。
 * 牌值：2..14=A，15=小王，16=大王。花色：0 黑桃、1 红桃、2 梅花、3 方块。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GuandanLogic = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SUITS = ['♠', '♥', '♣', '♦'];
  const SUIT_NAMES = ['黑桃', '红桃', '梅花', '方块'];
  const RANK_LABEL = {
    2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9',
    10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '小王', 16: '大王',
  };
  const MOVE_NAMES = {
    single: '单张', pair: '对子', triple: '三同张', fullhouse: '三带对',
    straight: '顺子', pairseq: '三连对', steel: '钢板', bomb: '炸弹',
    straightflush: '同花顺', jokerbomb: '四大天王',
  };
  const NORMAL_TYPES = ['single', 'pair', 'triple', 'fullhouse', 'straight', 'pairseq', 'steel'];
  const JOKER_SMALL = 15;
  const JOKER_BIG = 16;
  const ACE = 14;

  function range(start, n) {
    return Array.from({ length: n }, (_, i) => start + i);
  }
  // A 可作 1 或 14；低顺 A2345 与高顺 10JQKA 都合法，其它窗口按自然点数。
  const STRAIGHT_WINDOWS = range(1, 10).map((s) => range(s, 5));
  const PAIRSEQ_WINDOWS = range(1, 12).map((s) => range(s, 3));
  const STEEL_WINDOWS = range(1, 13).map((s) => range(s, 2));

  function isJoker(card) {
    return card.rank >= JOKER_SMALL;
  }
  function isWild(card, level) {
    return card.suit === 1 && card.rank === level;
  }
  function cardPower(card, level) {
    if (card.rank === JOKER_SMALL) return 16;
    if (card.rank === JOKER_BIG) return 17;
    if (card.rank === level) return 15;
    return card.rank;
  }
  function rankPower(rank, level) {
    if (rank === JOKER_SMALL) return 16;
    if (rank === JOKER_BIG) return 17;
    if (rank === level) return 15;
    return rank;
  }
  function cardText(card) {
    if (card.rank >= JOKER_SMALL) return RANK_LABEL[card.rank];
    return SUITS[card.suit] + RANK_LABEL[card.rank];
  }
  function rankText(rank) {
    if (rank === 1) return 'A';
    return RANK_LABEL[rank] || String(rank);
  }

  function makeDeck() {
    const cards = [];
    let n = 0;
    for (let deck = 0; deck < 2; deck++) {
      for (let suit = 0; suit < 4; suit++) {
        for (let rank = 2; rank <= ACE; rank++) {
          cards.push({ id: 'c' + (n++), deck, rank, suit });
        }
      }
      cards.push({ id: 'c' + (n++), deck, rank: JOKER_SMALL, suit: -1 });
      cards.push({ id: 'c' + (n++), deck, rank: JOKER_BIG, suit: -1 });
    }
    return cards;
  }

  function shuffle(cards, rng) {
    const arr = cards.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  function sortHand(cards, level) {
    return cards.slice().sort((a, b) => {
      const pa = cardPower(a, level);
      const pb = cardPower(b, level);
      if (pa !== pb) return pb - pa;
      if (a.rank !== b.rank) return b.rank - a.rank;
      return a.suit - b.suit;
    });
  }
  function dealHands(level, rng) {
    const deck = shuffle(makeDeck(), rng || Math.random);
    const hands = [[], [], [], []];
    for (let i = 0; i < deck.length; i++) hands[i % 4].push(deck[i]);
    for (let s = 0; s < 4; s++) hands[s] = sortHand(hands[s], level);
    return hands;
  }

  function sortByPower(cards, level) {
    return cards.slice().sort((a, b) => cardPower(a, level) - cardPower(b, level));
  }

  // ── 牌型识别 ──────────────────────────────────────────────────────────────
  function bombCategory(move) {
    if (!move) return 0;
    if (move.type === 'jokerbomb') return 1000;
    if (move.type === 'straightflush') return 3;
    if (move.type === 'bomb') {
      if (move.cards.length === 4) return 1;
      if (move.cards.length === 5) return 2;
      return move.cards.length - 2; // 6 张 → 4，7 张 → 5...
    }
    return 0;
  }
  function isBombLike(move) {
    return bombCategory(move) > 0;
  }
  function normalTypeOrder(type) {
    return NORMAL_TYPES.indexOf(type);
  }

  function makeMove(type, cards, rank, rankKey, extra) {
    const move = {
      type,
      cards: cards.slice(),
      size: cards.length,
      rank,
      rankKey,
      name: MOVE_NAMES[type],
      wildCount: (extra && extra.level != null)
        ? cards.filter((c) => isWild(c, extra.level)).length
        : (extra && extra.wildCount) || 0,
    };
    if (extra) {
      for (const k of Object.keys(extra)) {
        if (k !== 'level') move[k] = extra[k];
      }
    }
    return move;
  }

  function pickBestMove(candidates) {
    if (!candidates.length) return null;
    return candidates.slice().sort((a, b) => {
      const ca = bombCategory(a);
      const cb = bombCategory(b);
      if (ca !== cb) return cb - ca;
      if (ca === 0) {
        const ta = normalTypeOrder(a.type);
        const tb = normalTypeOrder(b.type);
        if (ta !== tb) return ta - tb;
      }
      if (a.rank !== b.rank) return b.rank - a.rank;
      // 同一牌型的同点解释，优先少用百搭的（自然组合）
      if (a.wildCount !== b.wildCount) return a.wildCount - b.wildCount;
      return 0;
    })[0];
  }

  function mapRankToWindow(rank, window) {
    if (rank >= JOKER_SMALL) return null;
    if (rank === ACE) {
      if (window.includes(1)) return 1;
      if (window.includes(ACE)) return ACE;
      return null;
    }
    return window.includes(rank) ? rank : null;
  }

  function sequenceFits(naturals, wildCount, window, perRank) {
    const counts = new Map();
    for (const c of naturals) {
      const mapped = mapRankToWindow(c.rank, window);
      if (mapped == null) return false;
      const n = (counts.get(mapped) || 0) + 1;
      if (n > perRank) return false;
      counts.set(mapped, n);
    }
    return naturals.length + wildCount === window.length * perRank;
  }

  /**
   * 识别一组牌的最佳合法牌型。有歧义时选更强的解释（炸弹/同花顺优先，其次同类型更大点数）。
   * 返回 null 表示不合法。
   */
  function identifyMove(cards, level) {
    if (!Array.isArray(cards) || cards.length === 0) return null;
    const ids = new Set(cards.map((c) => c.id));
    if (ids.size !== cards.length) return null;
    const n = cards.length;
    const wilds = cards.filter((c) => isWild(c, level));
    const naturals = cards.filter((c) => !isWild(c, level));
    const W = wilds.length;
    const natCount = new Map();
    for (const c of naturals) natCount.set(c.rank, (natCount.get(c.rank) || 0) + 1);
    const candidates = [];
    const add = (type, rank, rankKey, extra) => {
      candidates.push(makeMove(type, cards, rank, rankKey, { level, ...(extra || {}) }));
    };

    if (n === 1) {
      const c = cards[0];
      add('single', cardPower(c, level), c.rank);
    }

    if (n === 2) {
      if (naturals.length === 0) {
        // 两张百搭可组任意对子；取最大（级牌对）解释
        add('pair', 15, level);
      } else if (naturals.length === 1) {
        if (W === 1 && naturals[0].rank < JOKER_SMALL) add('pair', rankPower(naturals[0].rank, level), naturals[0].rank);
      } else if (naturals.length === 2 && W === 0) {
        if (naturals[0].rank === naturals[1].rank) {
          add('pair', rankPower(naturals[0].rank, level), naturals[0].rank);
        }
      }
    }

    if (n === 3) {
      if (naturals.length > 0 && naturals.every((c) => c.rank === naturals[0].rank)) {
        const r = naturals[0].rank;
        if (r < JOKER_SMALL && naturals.length + W === 3) {
          add('triple', rankPower(r, level), r);
        }
      }
    }

    if (n === 5) {
      // 三带对：三同张（2..A）+ 对子（2..A 或对王）；百搭只能补非王牌
      for (let t = 2; t <= ACE; t++) {
        const ct = natCount.get(t) || 0;
        if (ct > 3) continue;
        for (let p = 2; p <= JOKER_BIG; p++) {
          if (p === t) continue;
          const cp = natCount.get(p) || 0;
          if (p >= JOKER_SMALL) {
            if (cp !== 2) continue;
            if (ct + cp + W !== 5) continue;
            if (ct > 3) continue;
          } else {
            if (cp > 2) continue;
            if (ct + cp + W !== 5) continue;
            if (cp < 2 && W < 2 - cp) continue;
          }
          if (ct < 3 && W < 3 - ct) continue;
          // 所有自然牌都只能在这两个点数里
          let other = false;
          for (const r of natCount.keys()) if (r !== t && r !== p) other = true;
          if (other) continue;
          const needT = Math.max(0, 3 - ct);
          const needP = p >= JOKER_SMALL ? 0 : Math.max(0, 2 - cp);
          if (needT + needP !== W) continue;
          add('fullhouse', rankPower(t, level), t, { tripleRank: t, pairRank: p });
        }
      }
    }

    if (n === 5) {
      for (const window of STRAIGHT_WINDOWS) {
        if (sequenceFits(naturals, W, window, 1)) {
          const top = window[window.length - 1];
          add('straight', top, top, { window: window.slice() });
        }
      }
    }

    if (n === 6) {
      for (const window of PAIRSEQ_WINDOWS) {
        if (sequenceFits(naturals, W, window, 2)) {
          const top = window[window.length - 1];
          add('pairseq', top, top, { window: window.slice() });
        }
      }
      for (const window of STEEL_WINDOWS) {
        if (sequenceFits(naturals, W, window, 3)) {
          const top = window[window.length - 1];
          add('steel', top, top, { window: window.slice() });
        }
      }
    }

    if (n >= 4) {
      if (n === 4 && W === 0 && naturals.length === 4 && naturals.every((c) => c.rank >= JOKER_SMALL)) {
        const sm = naturals.filter((c) => c.rank === JOKER_SMALL).length;
        const bg = naturals.filter((c) => c.rank === JOKER_BIG).length;
        if (sm === 2 && bg === 2) add('jokerbomb', 1000, JOKER_BIG);
      }
      // 普通炸弹：全是同一非王点数的自然牌，百搭补足；不允许把王当普通牌
      let ok = true;
      let rank = null;
      for (const c of cards) {
        if (isWild(c, level)) continue;
        if (c.rank >= JOKER_SMALL) { ok = false; break; }
        if (rank == null) rank = c.rank;
        else if (c.rank !== rank) { ok = false; break; }
      }
      if (ok && rank != null && n <= 10) {
        add('bomb', rankPower(rank, level), rank, { bombSize: n });
      }
    }

    if (n === 5 && naturals.length > 0) {
      const suit = naturals[0].suit;
      if (naturals.every((c) => !isJoker(c) && c.suit === suit)) {
        for (const window of STRAIGHT_WINDOWS) {
          if (sequenceFits(naturals, W, window, 1)) {
            const top = window[window.length - 1];
            add('straightflush', top, top, { window: window.slice(), suit });
          }
        }
      }
    }

    return pickBestMove(candidates);
  }

  function beats(a, b) {
    if (!a) return false;
    if (!b) return true;
    const ca = bombCategory(a);
    const cb = bombCategory(b);
    if (ca > 0 || cb > 0) {
      if (ca === 0) return false;
      if (cb === 0) return true;
      if (ca !== cb) return ca > cb;
      return a.rank > b.rank;
    }
    if (a.type !== b.type) return false;
    return a.rank > b.rank;
  }

  function moveDescription(move) {
    if (!move) return '';
    if (move.type === 'jokerbomb') return move.name;
    if (move.type === 'bomb') return `${move.name} · ${rankText(move.rankKey)}`;
    if (move.type === 'straightflush') return `${move.name} · ${rankText(move.rankKey)}高`;
    if (move.type === 'straight' || move.type === 'pairseq' || move.type === 'steel') {
      return `${move.name} · ${rankText(move.rankKey)}高`;
    }
    return `${move.name} · ${rankText(move.rankKey)}`;
  }

  // ── 从手牌生成候选牌型（AI/提示用） ──────────────────────────────────────
  function allMoves(hand, level) {
    const wilds = hand.filter((c) => isWild(c, level));
    const naturals = hand.filter((c) => !isWild(c, level));
    const byRank = new Map();
    for (const c of naturals) {
      if (!byRank.has(c.rank)) byRank.set(c.rank, []);
      byRank.get(c.rank).push(c);
    }
    const W = wilds.length;
    const seen = new Set();
    const moves = [];
    const add = (cards) => {
      if (!cards || cards.length === 0) return;
      const ids = cards.map((c) => c.id).sort().join(',');
      if (seen.has(ids)) return;
      seen.add(ids);
      const move = identifyMove(cards, level);
      if (move) moves.push(move);
    };
    const takeNatural = (rank, k) => (byRank.get(rank) || []).slice(0, k);

    // 单张：保留每一张不同牌（方便策略上选择自然牌/百搭）
    for (const c of hand) add([c]);

    // 对子
    for (let r = 2; r <= JOKER_BIG; r++) {
      const g = byRank.get(r) || [];
      if (g.length >= 2) add(g.slice(0, 2));
      if (r < JOKER_SMALL && g.length >= 1 && W >= 1) add([g[0], wilds[0]]);
    }
    if (W >= 2) add([wilds[0], wilds[1]]);

    // 三同张
    for (let r = 2; r <= ACE; r++) {
      const g = byRank.get(r) || [];
      if (g.length >= 3) add(g.slice(0, 3));
      else if (g.length === 2 && W >= 1) add([g[0], g[1], wilds[0]]);
      else if (g.length === 1 && W >= 2) add([g[0], wilds[0], wilds[1]]);
    }

    // 三带对
    for (let t = 2; t <= ACE; t++) {
      const gt = byRank.get(t) || [];
      const ct = gt.length;
      if (ct === 0 || ct > 3) {
        if (ct === 0) continue;
      }
      const ctUse = Math.min(3, ct);
      const needT = 3 - ctUse;
      if (needT > W) continue;
      for (let p = 2; p <= JOKER_BIG; p++) {
        if (p === t) continue;
        const gp = byRank.get(p) || [];
        const cp = gp.length;
        let cpUse;
        let needP;
        if (p >= JOKER_SMALL) {
          if (cp < 2) continue;
          cpUse = 2;
          needP = 0;
        } else {
          cpUse = Math.min(2, cp);
          needP = 2 - cpUse;
        }
        if (needT + needP > W) continue;
        const cards = [
          ...gt.slice(0, ctUse),
          ...gp.slice(0, cpUse),
          ...wilds.slice(0, needT + needP),
        ];
        if (cards.length === 5) add(cards);
      }
    }

    // 顺子 / 同花顺 / 三连对 / 钢板
    function addSequence(window, perRank, suit) {
      const picked = [];
      let needWild = 0;
      for (const slot of window) {
        const requiredCards = perRank;
        let have = 0;
        for (const c of naturals) {
          if (c.rank >= JOKER_SMALL) continue;
          if (suit != null && c.suit !== suit) continue;
          if (mapRankToWindow(c.rank, window) === slot) {
            picked.push(c);
            have++;
            if (have === requiredCards) break;
          }
        }
        if (have < requiredCards) needWild += requiredCards - have;
      }
      if (needWild > W) return;
      add([...picked, ...wilds.slice(0, needWild)]);
    }
    for (const window of STRAIGHT_WINDOWS) addSequence(window, 1, null);
    for (const window of STRAIGHT_WINDOWS) {
      for (let suit = 0; suit < 4; suit++) addSequence(window, 1, suit);
    }
    for (const window of PAIRSEQ_WINDOWS) addSequence(window, 2, null);
    for (const window of STEEL_WINDOWS) addSequence(window, 3, null);

    // 炸弹（4 张及以上），以及四大天王
    for (let r = 2; r <= ACE; r++) {
      const g = byRank.get(r) || [];
      const max = Math.min(10, g.length + W);
      for (let n = 4; n <= max; n++) {
        const usedNatural = Math.min(n, g.length);
        const usedWild = n - usedNatural;
        if (usedWild > W) continue;
        add([...g.slice(0, usedNatural), ...wilds.slice(0, usedWild)]);
      }
    }
    if (naturals.length >= 4 && W === 0) {
      const jokers = naturals.filter((c) => c.rank >= JOKER_SMALL);
      if (jokers.length === 4) add(jokers);
    }
    return moves;
  }

  function legalMoves(hand, level, topPlay) {
    const all = allMoves(hand, level);
    return topPlay ? all.filter((m) => beats(m, topPlay)) : all;
  }

  // ── AI ───────────────────────────────────────────────────────────────────
  function moveCost(move, handBefore, level) {
    const cards = move.cards;
    if (cards.length === handBefore.length) return -5000;
    let sum = 0;
    let max = 0;
    for (const c of cards) {
      const p = cardPower(c, level);
      sum += p;
      if (p > max) max = p;
    }
    let cost = max * 0.45 + (sum / cards.length) * 0.15 - cards.length * 0.9;
    cost += move.wildCount * 18;
    const cat = bombCategory(move);
    if (cat > 0) {
      if (move.type === 'jokerbomb') cost += 220;
      else if (move.type === 'straightflush') cost += 28;
      else cost += 18 + (cards.length - 4) * 3;
    } else {
      cost += ({ single: 0, pair: 1.4, triple: 2.2, fullhouse: 3.5, straight: 2.8, pairseq: 3.6, steel: 3.6 }[move.type] || 0);
    }
    const beforeCounts = new Map();
    for (const c of handBefore) {
      if (isWild(c, level)) continue;
      beforeCounts.set(c.rank, (beforeCounts.get(c.rank) || 0) + 1);
    }
    const useCounts = new Map();
    for (const c of cards) {
      if (isWild(c, level)) continue;
      useCounts.set(c.rank, (useCounts.get(c.rank) || 0) + 1);
    }
    for (const [rank, used] of useCounts) {
      const total = beforeCounts.get(rank) || 0;
      if (total >= 4 && used < total) cost += 16 + (total >= 5 ? 6 : 0);
      else if (total === 3 && used < 3) cost += 3.5;
      else if (total === 2 && used < 2) cost += 2.0;
    }
    return cost;
  }

  function chooseAIMove(engine, seat, options) {
    const opts = options || {};
    const hand = engine.hands[seat];
    if (!hand || hand.length === 0) return null;
    const top = engine.topPlay;
    const moves = legalMoves(hand, engine.currentLevel, top);
    if (!moves.length) return null;
    const level = engine.currentLevel;
    const cheapest = (list) => list.slice().sort((a, b) => moveCost(a, hand, level) - moveCost(b, hand, level))[0];
    if (!top) return cheapest(moves);

    const forcePlay = !!opts.forcePlay;
    const partner = (seat + 2) % 4;
    const topPlayer = engine.topPlayer;
    const emptying = moves.filter((m) => m.cards.length === hand.length);
    if (topPlayer === partner && !forcePlay) {
      return emptying.length ? cheapest(emptying) : null;
    }
    if (emptying.length) return cheapest(emptying);
    const normal = moves.filter((m) => !isBombLike(m));
    if (normal.length) return cheapest(normal);
    if (forcePlay) return cheapest(moves);

    const opponents = [0, 1, 2, 3].filter((s) => s !== seat && s % 2 !== seat % 2);
    const oppMin = Math.min(...opponents.map((s) => (engine.hands[s] ? engine.hands[s].length : 99)));
    const topOut = topPlayer != null && !engine.active[topPlayer];
    const urgent = oppMin <= 5 || hand.length <= 6 || topOut || isBombLike(top);
    return urgent ? cheapest(moves) : null;
  }

  function eligibleReturnCards(hand, level) {
    return hand.filter((c) => cardPower(c, level) <= 10);
  }
  function fallbackReturnCard(hand, level) {
    const sorted = sortByPower(hand, level);
    return sorted.length ? sorted[0] : null;
  }
  function chooseTributeCard(hand, level) {
    const pool = hand.filter((c) => !isWild(c, level));
    const sorted = (pool.length ? pool : hand).slice().sort((a, b) => {
      const d = cardPower(b, level) - cardPower(a, level);
      if (d !== 0) return d;
      return b.rank - a.rank;
    });
    return sorted[0] || null;
  }

  // ── 对局引擎 ─────────────────────────────────────────────────────────────
  class Engine {
    constructor(options) {
      const opts = options || {};
      this.rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
      this.phase = 'idle';
      this.teamLevels = [2, 2];
      this.currentLevel = 2;
      this.handNumber = 0;
      this.hands = [[], [], [], []];
      this.active = [true, true, true, true];
      this.finishOrder = [];
      this.turn = null;
      this.topPlay = null;
      this.topPlayer = null;
      this.passers = new Set();
      this.roundResult = null;
      this.tributePlan = null;
      this.lastTribute = null;
      this.gameOver = false;
      this.winnerTeam = null;
    }

    teamOf(seat) { return seat % 2; }
    partnerOf(seat) { return (seat + 2) % 4; }

    nextActive(fromSeat) {
      for (let i = 1; i <= 4; i++) {
        const s = (fromSeat + i) % 4;
        if (this.active[s]) return s;
      }
      return null;
    }

    newMatch() {
      this.teamLevels = [2, 2];
      this.currentLevel = 2;
      this.handNumber = 0;
      this.finishOrder = [];
      this.roundResult = null;
      this.tributePlan = null;
      this.lastTribute = null;
      this.gameOver = false;
      this.winnerTeam = null;
      return this.beginHand(true, null);
    }

    beginHand(first, prevOrder) {
      this.handNumber += 1;
      this.hands = dealHands(this.currentLevel, this.rng);
      this.active = [true, true, true, true];
      this.finishOrder = [];
      this.topPlay = null;
      this.topPlayer = null;
      this.passers = new Set();
      this.roundResult = null;
      this.tributePlan = null;
      this.lastTribute = null;
      this.turn = null;
      if (first) {
        this.turn = Math.floor(this.rng() * 4) % 4;
        this.phase = 'play';
        return { type: 'play', leader: this.turn };
      }
      const plan = this.computeTributePlan(prevOrder, this.currentLevel);
      this.tributePlan = plan;
      if (plan.resist || plan.payments.length === 0) {
        this.turn = plan.leader;
        this.phase = 'play';
        return { type: 'play', leader: this.turn, plan };
      }
      this.phase = 'tribute';
      return { type: 'tribute', plan };
    }

    beginNextHand() {
      if (this.phase !== 'handEnded' || this.gameOver) throw new Error('cannot begin next hand');
      this.currentLevel = this.teamLevels[this.roundResult.winnerTeam];
      const prevOrder = this.finishOrder.slice();
      return this.beginHand(false, prevOrder);
    }

    computeTributePlan(prevOrder, level) {
      const [first, second, third, fourth] = prevOrder;
      const doubleDown = this.teamOf(first) === this.teamOf(second);
      const payers = doubleDown ? [third, fourth] : [fourth];
      const bigJokerCount = (seat) => this.hands[seat].filter((c) => c.rank === JOKER_BIG).length;
      let resist;
      if (doubleDown) {
        resist = payers.reduce((n, seat) => n + bigJokerCount(seat), 0) >= 2;
      } else {
        resist = bigJokerCount(fourth) >= 2;
      }
      if (resist) {
        return {
          doubleDown, resist: true, head: first, second, prevOrder: prevOrder.slice(),
          payments: [], returns: [], leader: first,
        };
      }
      let payments = [];
      let leader = first;
      if (doubleDown) {
        const entries = payers.map((seat) => ({
          giver: seat,
          card: chooseTributeCard(this.hands[seat], level),
        }));
        if (!entries[0].card || !entries[1].card) throw new Error('missing tribute card');
        const p0 = cardPower(entries[0].card, level);
        const p1 = cardPower(entries[1].card, level);
        let headEntry;
        let secondEntry;
        if (p0 !== p1) {
          [headEntry, secondEntry] = p0 > p1 ? entries : [entries[1], entries[0]];
        } else {
          const winners = [first, second];
          const mapped = entries.map((e) => {
            let receiver = null;
            for (let k = 1; k < 4; k++) {
              const s = (e.giver - k + 4) % 4; // 顺时针方向
              if (winners.includes(s)) { receiver = s; break; }
            }
            return { ...e, receiver };
          });
          headEntry = mapped.find((e) => e.receiver === first);
          secondEntry = mapped.find((e) => e.receiver === second);
        }
        if (!headEntry || !secondEntry) throw new Error('tribute assignment failed');
        payments = [
          { giver: headEntry.giver, receiver: first, card: headEntry.card },
          { giver: secondEntry.giver, receiver: second, card: secondEntry.card },
        ];
        leader = headEntry.giver;
      } else {
        const card = chooseTributeCard(this.hands[fourth], level);
        if (!card) throw new Error('missing tribute card');
        payments = [{ giver: fourth, receiver: first, card }];
        leader = fourth;
      }
      const returns = payments.map((p) => {
        const hand = this.hands[p.receiver];
        const eligible = sortByPower(eligibleReturnCards(hand, level), level);
        return {
          receiver: p.receiver,
          giver: p.giver,
          eligible,
          fallback: fallbackReturnCard(hand, level),
        };
      });
      return {
        doubleDown, resist: false, head: first, second, prevOrder: prevOrder.slice(),
        payments, returns, leader,
      };
    }

    completeTribute(choices) {
      if (this.phase !== 'tribute' || !this.tributePlan) throw new Error('not in tribute phase');
      const plan = this.tributePlan;
      const picked = choices || {};
      const chosenReturns = plan.returns.map((entry) => {
        let card = null;
        if (entry.eligible.length > 0) {
          const wanted = picked[entry.receiver];
          card = wanted == null ? entry.eligible[0] : entry.eligible.find((c) => c.id === wanted);
          if (!card) throw new Error('invalid return card');
        } else {
          card = entry.fallback || entry.eligible[0] || null;
          const wanted = picked[entry.receiver];
          if (wanted != null && (!card || wanted !== card.id)) throw new Error('invalid return card');
        }
        if (!card) throw new Error('missing return card');
        return { receiver: entry.receiver, giver: entry.giver, card };
      });
      // 先移出进贡牌，再把还贡牌移回进贡者；还贡牌来自收贡者原有手牌。
      for (const p of plan.payments) {
        const hand = this.hands[p.giver];
        const idx = hand.findIndex((c) => c.id === p.card.id);
        if (idx < 0) throw new Error('missing tribute card');
        hand.splice(idx, 1);
        this.hands[p.receiver].push(p.card);
      }
      for (const ret of chosenReturns) {
        const hand = this.hands[ret.receiver];
        const idx = hand.findIndex((c) => c.id === ret.card.id);
        if (idx < 0) throw new Error('missing return card');
        hand.splice(idx, 1);
        this.hands[ret.giver].push(ret.card);
      }
      for (let s = 0; s < 4; s++) this.hands[s] = sortHand(this.hands[s], this.currentLevel);
      this.lastTribute = { ...plan, returns: chosenReturns };
      this.turn = plan.leader;
      this.topPlay = null;
      this.topPlayer = null;
      this.passers = new Set();
      this.phase = 'play';
      return this.lastTribute;
    }

    settleRound() {
      if (this.finishOrder.length !== 4) throw new Error('round is not finished');
      const order = this.finishOrder.slice();
      const first = order[0];
      const winnerTeam = this.teamOf(first);
      const partnerPos = order.indexOf(this.partnerOf(first));
      const increment = partnerPos === 1 ? 3 : partnerPos === 2 ? 2 : 1;
      const prevLevels = this.teamLevels.slice();
      const playedLevel = this.currentLevel;
      const winnerLevel = this.teamLevels[winnerTeam];
      const overA = playedLevel === ACE && winnerLevel === ACE && partnerPos !== 3;
      if (overA) {
        this.gameOver = true;
        this.winnerTeam = winnerTeam;
        this.phase = 'gameOver';
        this.turn = null;
        this.roundResult = {
          finishOrder: order, winnerTeam, partnerPos, increment, overA: true,
          prevLevels, teamLevels: this.teamLevels.slice(), playedLevel, nextLevel: null,
        };
        return this.roundResult;
      }
      if (winnerLevel < ACE) {
        this.teamLevels[winnerTeam] = Math.min(ACE, winnerLevel + increment);
      } else {
        this.teamLevels[winnerTeam] = ACE;
      }
      this.phase = 'handEnded';
      this.turn = null;
      this.roundResult = {
        finishOrder: order, winnerTeam, partnerPos, increment, overA: false,
        prevLevels, teamLevels: this.teamLevels.slice(), playedLevel,
        nextLevel: this.teamLevels[winnerTeam],
      };
      return this.roundResult;
    }

    play(seat, cardIds) {
      if (this.phase !== 'play') throw new Error('not in play phase');
      if (this.turn !== seat) throw new Error('not this player\'s turn');
      const ids = Array.from(new Set(cardIds || []));
      if (ids.length !== (cardIds || []).length || ids.length === 0) throw new Error('invalid card selection');
      const hand = this.hands[seat];
      const set = new Set(ids);
      const cards = hand.filter((c) => set.has(c.id));
      if (cards.length !== ids.length) throw new Error('card not in hand');
      const move = identifyMove(cards, this.currentLevel);
      if (!move) throw new Error('invalid combination');
      if (this.topPlay && !beats(move, this.topPlay)) throw new Error('does not beat current play');
      this.hands[seat] = hand.filter((c) => !set.has(c.id));
      this.topPlay = move;
      this.topPlayer = seat;
      this.passers = new Set();
      const event = { type: 'play', player: seat, move, cards: cards.slice() };
      if (this.hands[seat].length === 0) {
        this.active[seat] = false;
        this.finishOrder.push(seat);
        event.finished = seat;
        if (this.finishOrder.length === 3) {
          const remaining = this.active.findIndex((a) => a);
          if (remaining >= 0) {
            this.finishOrder.push(remaining);
            this.active[remaining] = false;
          }
          event.roundEnded = true;
          this.turn = null;
          event.roundResult = this.settleRound();
          return event;
        }
      }
      const next = this.nextActive(seat);
      if (next == null) throw new Error('no next active player');
      this.turn = next;
      event.nextTurn = next;
      return event;
    }

    pass(seat) {
      if (this.phase !== 'play') throw new Error('not in play phase');
      if (this.turn !== seat) throw new Error('not this player\'s turn');
      if (!this.topPlay) throw new Error('leader cannot pass');
      if (!this.active[seat]) throw new Error('player is out');
      this.passers.add(seat);
      const activeSeats = [0, 1, 2, 3].filter((s) => this.active[s]);
      const trickEnded = activeSeats.every((s) => s === this.topPlayer || this.passers.has(s));
      if (!trickEnded) {
        const next = this.nextActive(seat);
        this.turn = next;
        return { type: 'pass', player: seat, trickEnded: false, nextTurn: next };
      }
      let leader = null;
      if (this.topPlayer != null && this.active[this.topPlayer]) {
        leader = this.topPlayer;
      } else {
        const partner = this.partnerOf(this.topPlayer);
        if (this.active[partner]) leader = partner;
        else leader = this.nextActive(this.topPlayer);
      }
      this.turn = leader;
      this.topPlay = null;
      this.topPlayer = null;
      this.passers = new Set();
      return { type: 'pass', player: seat, trickEnded: true, leader, nextTurn: leader };
    }

    legalFor(seat) {
      return legalMoves(this.hands[seat], this.currentLevel, this.topPlay);
    }
    // 提示列表：领出时先给普通组合（对子/三张/顺子等），再给单张，炸弹放最后；
    // 同一牌面在两副牌里有副本时按牌面去重，避免点两次提示看起来没变化。
    hintMoves(seat) {
      const hand = this.hands[seat];
      if (!hand || !hand.length) return [];
      const legal = legalMoves(hand, this.currentLevel, this.topPlay);
      if (!legal.length) return [];
      const lead = !this.topPlay;
      const category = (m) => {
        if (!lead) return 0;
        if (isBombLike(m)) return 2;
        if (m.type === 'single') return 1;
        return 0;
      };
      const sorted = legal.slice().sort((a, b) => {
        const d = category(a) - category(b);
        if (d) return d;
        return moveCost(a, hand, this.currentLevel) - moveCost(b, hand, this.currentLevel);
      });
      const seen = new Set();
      return sorted.filter((m) => {
        const key = m.cards.map((c) => c.rank + '-' + c.suit).sort().join('|');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    chooseAI(seat, forcePlay) {
      return chooseAIMove(this, seat, { forcePlay: !!forcePlay });
    }
  }

  return {
    SUITS, SUIT_NAMES, RANK_LABEL, MOVE_NAMES, NORMAL_TYPES,
    JOKER_SMALL, JOKER_BIG, ACE,
    isJoker, isWild, cardPower, rankPower, cardText, rankText,
    makeDeck, shuffle, sortHand, dealHands,
    identifyMove, allMoves, legalMoves, beats, bombCategory, isBombLike,
    moveDescription, moveCost, chooseAIMove, eligibleReturnCards, chooseTributeCard,
    Engine,
  };
});
