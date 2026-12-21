(function () {
  'use strict';

  const G = window.GuandanLogic;
  const AudioCtor = window.GuandanAudio;
  const sound = AudioCtor ? new AudioCtor.AudioManager() : null;
  // 座位位置固定；AI 的称呼从下面的牌友名册里每局重抽。
  const PLAYERS = [
    { role: '' },
    { role: '右家' },
    { role: '对家' },
    { role: '左家' },
  ];
  // 每个名字的取字（头像字）都不相同：老陈→陈、阿玫→玫、小马→马、王姐→王。
  const AI_NAME_POOL = [
    '老陈', '老周', '老李', '老吴', '老孙', '老唐', '老胡', '老冯', '老郑', '老赵',
    '老徐', '老何', '老郭', '老罗', '老梁', '老宋', '老韩', '老袁', '老谢', '老彭',
    '阿玫', '阿强', '阿芳', '阿杰', '阿珍', '阿凯', '阿琴', '阿伟', '阿丽', '阿勇',
    '阿欣', '阿宁', '阿康', '阿琪', '阿峰', '阿宝',
    '小马', '小许', '小苏', '小丁', '小秦', '小夏', '小顾', '小沈', '小陆', '小江',
    '王姐', '刘叔', '玲姐', '大鹏', '梅姨',
  ];
  const POSITION_NAMES = ['头游', '二游', '三游', '末游'];
  const TEAM_NAMES = ['我方', '对方'];

  const ui = {
    startScreen: document.getElementById('startScreen'),
    gameScreen: document.getElementById('gameScreen'),
    startBtn: document.getElementById('startBtn'),
    startRulesBtn: document.getElementById('startRulesBtn'),
    rulesBtn: document.getElementById('rulesBtn'),
    newGameBtn: document.getElementById('newGameBtn'),
    historyBtn: document.getElementById('historyBtn'),
    currentLevel: document.getElementById('currentLevel'),
    teamLevel0: document.getElementById('teamLevel0'),
    teamLevel1: document.getElementById('teamLevel1'),
    seat1: document.getElementById('seat1'),
    seat2: document.getElementById('seat2'),
    seat3: document.getElementById('seat3'),
    trickLabel: document.getElementById('trickLabel'),
    trickCards: document.getElementById('trickCards'),
    tableFelt: document.getElementById('tableFelt'),
    selfShelf: document.getElementById('selfShelf'),
    turnStatus: document.getElementById('turnStatus'),
    hand: document.getElementById('hand'),
    playerCount: document.getElementById('playerCount'),
    playerDock: document.getElementById('playerDock'),
    playerPrompt: document.getElementById('playerPrompt'),
    actionBar: document.getElementById('actionBar'),
    modalLayer: document.getElementById('modalLayer'),
    toast: document.getElementById('toast'),
    soundBtn: document.getElementById('soundBtn'),
    soundPanel: document.getElementById('soundPanel'),
    musicToggle: document.getElementById('musicToggle'),
    sfxToggle: document.getElementById('sfxToggle'),
    teamTag: document.getElementById('teamTag'),
  };

  const state = {
    engine: new G.Engine(),
    screen: 'start',
    selected: new Set(),
    hintList: [],
    hintIndex: -1,
    hintSig: null,
    awaitingTribute: null,
    pendingPlan: null,
    modalKind: null,
    modalClosable: false,
    modalFocus: null,
    epoch: 0,
    timer: null,
    toastTimer: null,
    resultOpen: false,
    names: ['你', '阿玫', '老陈', '老周'],
    lastAINames: null,
    tricks: [],
    currentTrick: null,
    trickActions: [null, null, null, null],
    historyTab: 'all',
    historyPausedAI: false,
  };

  function avatarInitial(name) {
    if (!name) return '';
    if (name.length > 1 && '老小阿大'.includes(name[0])) return name[1];
    return name[0];
  }
  function pickAINames() {
    const previous = new Set(state.lastAINames || []);
    let pool = AI_NAME_POOL.filter((name) => !previous.has(name));
    if (pool.length < 3) pool = AI_NAME_POOL.slice();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, 3);
  }
  function assignPlayerNames() {
    const picked = pickAINames();
    state.names = ['你', ...picked];
    state.lastAINames = picked.slice();
  }
  function playerName(seat) {
    if (seat === 0) return '你';
    const p = PLAYERS[seat];
    return (p.role ? p.role + ' · ' : '') + state.names[seat];
  }
  function shortName(seat) {
    return seat === 0 ? '你' : state.names[seat];
  }

  // ── 本圈出牌与整局历史 ────────────────────────────────────────────────
  function resetTrickHistory() {
    state.tricks = [];
    state.currentTrick = null;
    state.trickActions = [null, null, null, null];
    state.historyTab = 'all';
  }

  function ensureTrick() {
    if (!state.currentTrick) {
      const trick = { number: state.tricks.length + 1, actions: [], ended: false };
      state.tricks.push(trick);
      state.currentTrick = trick;
    }
    return state.currentTrick;
  }

  // 每次引擎动作后调用：既留下本圈每个座位的最新动作，也留下整手牌的完整记录。
  function recordAction(event) {
    if (!event || (event.type !== 'play' && event.type !== 'pass')) return;
    const trick = ensureTrick();
    const seat = event.player;
    if (event.type === 'play') {
      trick.actions.push({ type: 'play', seat, move: event.move });
      state.trickActions[seat] = { type: 'play', move: event.move };
      if (event.roundEnded) {
        trick.ended = true;
        state.currentTrick = null;
        state.trickActions = [null, null, null, null];
      }
    } else {
      trick.actions.push({ type: 'pass', seat });
      state.trickActions[seat] = { type: 'pass' };
      if (event.trickEnded) {
        trick.ended = true;
        state.currentTrick = null;
        state.trickActions = [null, null, null, null];
      }
    }
  }
  function rankLabel(level) {
    return G.rankText(level);
  }
  function showScreen(name) {
    state.screen = name;
    ui.startScreen.hidden = name !== 'start';
    ui.gameScreen.hidden = name !== 'game';
  }
  function clearTimer() {
    if (state.timer != null) {
      clearTimeout(state.timer);
      state.timer = null;
    }
  }
  function toast(message, ms) {
    if (state.toastTimer != null) clearTimeout(state.toastTimer);
    ui.toast.textContent = message;
    ui.toast.classList.add('show');
    state.toastTimer = setTimeout(() => {
      ui.toast.classList.remove('show');
      state.toastTimer = null;
    }, ms || 3400);
  }
  function sfx(name) {
    if (!sound) return;
    try { sound.playSfx(name); } catch (err) { /* 没有音频能力时保持安静 */ }
  }
  const MOVE_SFX = {
    single: 'single', pair: 'pair', triple: 'triple', fullhouse: 'fullhouse',
    straight: 'straight', pairseq: 'pairseq', steel: 'steel',
    bomb: 'bomb', straightflush: 'straightflush', jokerbomb: 'jokerbomb',
  };
  function playMoveSfx(move) {
    if (!move) return;
    sfx(MOVE_SFX[move.type] || 'single');
  }
  function updateSoundUI() {
    if (!ui.musicToggle) return;
    const hasAudio = !!sound;
    const musicOn = !!(sound && sound.musicEnabled);
    const sfxOn = !!(sound && sound.sfxEnabled);
    ui.musicToggle.textContent = musicOn ? '开' : '关';
    ui.musicToggle.setAttribute('aria-checked', musicOn ? 'true' : 'false');
    ui.musicToggle.classList.toggle('on', musicOn);
    ui.musicToggle.disabled = !hasAudio;
    ui.sfxToggle.textContent = sfxOn ? '开' : '关';
    ui.sfxToggle.setAttribute('aria-checked', sfxOn ? 'true' : 'false');
    ui.sfxToggle.classList.toggle('on', sfxOn);
    ui.sfxToggle.disabled = !hasAudio;
  }
  function openSoundPanel() {
    ui.soundPanel.hidden = false;
    ui.soundBtn.setAttribute('aria-expanded', 'true');
    updateSoundUI();
  }
  function closeSoundPanel() {
    if (!ui.soundPanel || ui.soundPanel.hidden) return;
    ui.soundPanel.hidden = true;
    ui.soundBtn.setAttribute('aria-expanded', 'false');
  }
  function toggleSoundPanel() {
    if (ui.soundPanel.hidden) openSoundPanel();
    else closeSoundPanel();
  }
  function hideToast() {
    if (state.toastTimer != null) {
      clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
    ui.toast.classList.remove('show');
    ui.toast.textContent = '';
  }
  function clearHints() {
    state.hintList = [];
    state.hintIndex = -1;
    state.hintSig = null;
  }
  function humanTurn() {
    return state.screen === 'game' && !state.awaitingTribute && state.engine.phase === 'play' && state.engine.turn === 0 && state.engine.active[0];
  }

  // ── 牌面 DOM ────────────────────────────────────────────────────────────
  function cardAria(card) {
    if (card.rank >= 15) return G.rankText(card.rank);
    const suit = G.SUIT_NAMES[card.suit];
    const lvl = card.rank === state.engine.currentLevel ? '，级牌' : '';
    const wild = G.isWild(card, state.engine.currentLevel) ? '，百搭' : '';
    return `${suit}${G.rankText(card.rank)}${lvl}${wild}`;
  }
  const JOKER_FIGURE = `
    <g stroke="#3b2418" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
      <path d="M18 63 L9 75 L21 70 L27 77 L32 70 L37 77 L43 70 L55 75 L46 63 Z" fill="#2d7c69"/>
      <circle cx="9" cy="75" r="2.4" fill="#e3aa4b"/>
      <circle cx="55" cy="75" r="2.4" fill="#e3aa4b"/>
      <ellipse cx="32" cy="50" rx="18.5" ry="16.5" fill="#f8e6cb"/>
      <circle cx="13.5" cy="50" r="4.6" fill="#f8e6cb"/>
      <circle cx="50.5" cy="50" r="4.6" fill="#f8e6cb"/>
      <ellipse cx="25" cy="47" rx="2.2" ry="3.1" fill="#271810" stroke="none"/>
      <ellipse cx="39" cy="47" rx="2.2" ry="3.1" fill="#271810" stroke="none"/>
      <path d="M20.2 41.4 Q24.8 38.4 29.4 41.2" fill="none" stroke-width="1.7"/>
      <path d="M34.6 41.2 Q39.2 38.4 43.8 41.4" fill="none" stroke-width="1.7"/>
      <circle cx="20.5" cy="55" r="3.1" fill="#e57d6a" stroke="none" opacity=".7"/>
      <circle cx="43.5" cy="55" r="3.1" fill="#e57d6a" stroke="none" opacity=".7"/>
      <circle cx="32" cy="51.5" r="2.6" fill="#c94838" stroke-width="1.2"/>
      <path d="M23 56 Q32 59 41 56 Q37 64 32 64 Q27 64 23 56 Z" fill="#631d18" stroke-width="1.5"/>
      <path d="M27.5 60.2 Q32 63.3 36.5 60.2" fill="none" stroke="#e8897b" stroke-width="1.8"/>
      <path d="M10 32 C9 23 7 17 4 11 C13 11 20 17 24 27 Z" fill="#c0392b"/>
      <path d="M21 29 C24 18 28 11 32 5 C36 11 40 18 43 29 Z" fill="#e0aa50"/>
      <path d="M40 27 C44 17 51 11 60 11 C57 17 55 23 54 32 Z" fill="#2d7c69"/>
      <path d="M11 30 Q32 23 53 30 L51.5 38 Q32 31 12.5 38 Z" fill="#c0392b"/>
      <circle cx="4" cy="10" r="3.2" fill="#e9b85e"/>
      <circle cx="32" cy="5" r="3.6" fill="#e9b85e"/>
      <circle cx="60" cy="10" r="3.2" fill="#e9b85e"/>
    </g>`;
  function jokerFace(where) {
    return `<svg class="joker-svg ${where}" viewBox="0 0 64 80" width="64" height="80" aria-hidden="true" focusable="false">${JOKER_FIGURE}</svg>`;
  }

  function cardHtml(card, opts) {
    const o = opts || {};
    const level = state.engine.currentLevel;
    const red = card.suit === 1 || card.suit === 3 || card.rank === 16;
    const joker = card.rank >= 15;
    const wild = G.isWild(card, level);
    const classes = ['card'];
    if (red) classes.push('red');
    if (joker) classes.push('joker', card.rank === 16 ? 'big' : 'small');
    if (wild) classes.push('wild');
    if (o.selected) classes.push('selected');
    if (o.eligible) classes.push('eligible');
    if (o.ineligible) classes.push('ineligible');
    if (o.locked) classes.push('locked');
    let inner = '';
    if (joker) {
      inner = jokerFace('corner') + jokerFace('center');
    } else {
      const suit = G.SUITS[card.suit];
      inner = `<span class="card-ranks"><span class="card-rank">${G.rankText(card.rank)}</span><span class="card-suit">${suit}</span></span><span class="card-center">${suit}</span>`;
      if (card.rank === level) inner += `<span class="card-badge${wild ? '' : ' level'}">${wild ? '配' : '级'}</span>`;
    }
    if (o.tag === 'div') {
      return `<div class="${classes.join(' ')}" aria-hidden="true">${inner}</div>`;
    }
    return `<button type="button" class="${classes.join(' ')}" data-card-id="${card.id}" aria-pressed="${o.selected ? 'true' : 'false'}" aria-label="${cardAria(card)}">${inner}</button>`;
  }

  // ── 顶部 / 牌桌 ─────────────────────────────────────────────────────────
  function renderHeader() {
    const e = state.engine;
    ui.currentLevel.textContent = rankLabel(e.currentLevel);
    ui.teamLevel0.textContent = rankLabel(e.teamLevels[0]);
    ui.teamLevel1.textContent = rankLabel(e.teamLevels[1]);
    const humanCount = e.hands[0].length;
    ui.playerCount.textContent = humanCount > 0 ? `${humanCount} 张` : '已出完';
    ui.playerCount.classList.toggle('low', humanCount > 0 && humanCount <= 10);
    ui.teamTag.textContent = `与 ${state.names[2]} 同队`;
    const allowed = e.phase === 'play' && e.turn === 0 && !state.awaitingTribute && !state.modalKind;
    ui.rulesBtn.disabled = !allowed;
    ui.newGameBtn.disabled = !allowed;
    // 记录可以在电脑思考时查看；打开后电脑会暂停，关闭再继续。
    if (ui.historyBtn) ui.historyBtn.disabled = !(e.phase === 'play' || e.phase === 'tribute');
  }

  function actionShelfHtml(action) {
    if (!action) return '';
    if (action.type === 'pass') return '<span class="trick-pass">不要</span>';
    if (action.type === 'play' && action.move) {
      const cards = G.sortHand(action.move.cards, state.engine.currentLevel);
      return `<div class="shelf-cards">${cards.map((c) => cardHtml(c, { tag: 'div', locked: true })).join('')}</div>`;
    }
    return '';
  }

  function renderSelfShelf() {
    if (!ui.selfShelf) return;
    const html = actionShelfHtml(state.trickActions[0]);
    ui.selfShelf.innerHTML = html ? `<span class="self-shelf-caption" aria-hidden="true">你本圈</span>${html}` : '';
    ui.selfShelf.hidden = !html;
    const cards = ui.selfShelf.querySelector('.shelf-cards');
    if (cards) layoutCardStrip(cards);
  }

  function renderSeat(seat) {
    const e = state.engine;
    const p = PLAYERS[seat];
    const name = state.names[seat];
    const el = seat === 1 ? ui.seat1 : seat === 2 ? ui.seat2 : ui.seat3;
    const positionClass = seat === 1 ? 'seat-right' : seat === 2 ? 'seat-top' : 'seat-left';
    const classes = ['seat', positionClass];
    if (seat === 2) classes.push('partner');
    if (e.phase === 'play' && e.turn === seat) classes.push('turn');
    if (!e.active[seat]) classes.push('out');
    el.className = classes.join(' ');
    let mark = '';
    if (!e.active[seat]) mark = '<span class="seat-mark pass">已出完</span>';
    else if (e.phase === 'play' && e.turn === seat) mark = '<span class="seat-mark">思考中</span>';
    const count = e.hands[seat].length;
    const low = count > 0 && count <= 10 ? ' low' : '';
    const countText = count > 0 ? `剩 ${count} 张` : '已出完';
    const shelf = actionShelfHtml(state.trickActions[seat]);
    el.dataset.historySeat = String(seat);
    el.title = '查看本局出牌记录';
    el.innerHTML = `<div class="avatar">${avatarInitial(name)}</div><div class="seat-text"><span class="seat-name"><span class="seat-role">${p.role} · </span>${name}</span><span class="seat-meta${low}">${countText}</span></div>${mark}${shelf ? `<div class="seat-shelf">${shelf}</div>` : ''}`;
    const shelfCards = el.querySelector('.seat-shelf .shelf-cards');
    if (shelfCards) layoutCardStrip(shelfCards);
  }

  function renderSeats() {
    renderSeat(1);
    renderSeat(2);
    renderSeat(3);
  }

  function renderTrick() {
    const e = state.engine;
    if (e.topPlay) {
      ui.trickLabel.textContent = `${playerName(e.topPlayer)} 出 · ${G.moveDescription(e.topPlay)}`;
      const cards = G.sortHand(e.topPlay.cards, e.currentLevel);
      ui.trickCards.innerHTML = cards.map((c) => cardHtml(c, { tag: 'div', locked: true })).join('');
      layoutTrickCards();
    } else if (e.phase === 'play') {
      ui.trickLabel.textContent = '新的一圈';
      ui.trickCards.innerHTML = '<div class="trick-empty">起</div>';
    } else if (e.phase === 'tribute') {
      ui.trickLabel.textContent = '进贡还贡';
      ui.trickCards.innerHTML = '<div class="trick-empty">贡</div>';
    } else {
      ui.trickLabel.textContent = '本局收桌';
      ui.trickCards.innerHTML = '';
    }
    if (e.phase === 'play') {
      if (!e.active[0]) ui.turnStatus.textContent = '你已出完，等待本局结束';
      else if (e.turn === 0) ui.turnStatus.textContent = e.topPlay ? '轮到你接牌' : '你先领出';
      else ui.turnStatus.innerHTML = `<span class="thinking-dots">${playerName(e.turn)} 思考中</span>`;
    } else if (e.phase === 'tribute') {
      ui.turnStatus.textContent = '等还贡完成';
    } else {
      ui.turnStatus.textContent = '这一局到这里';
    }
  }

  function selectionInfo() {
    const e = state.engine;
    if (!e || e.phase !== 'play' || state.screen !== 'game' || state.awaitingTribute) return null;
    if (state.selected.size === 0) return { cards: [], move: null, valid: false, beats: false };
    const cards = e.hands[0].filter((c) => state.selected.has(c.id));
    if (cards.length !== state.selected.size) return { cards, move: null, valid: false, beats: false };
    const move = G.identifyMove(cards, e.currentLevel);
    if (!move) return { cards, move: null, valid: false, beats: false };
    return { cards, move, valid: true, beats: !e.topPlay || G.beats(move, e.topPlay) };
  }

  function canConfirmTribute() {
    if (!state.awaitingTribute) return false;
    if (state.selected.size !== 1) return false;
    const id = Array.from(state.selected)[0];
    return state.awaitingTribute.eligible.some((c) => c.id === id);
  }

  function renderPlayerPrompt() {
    const e = state.engine;
    let html = '';
    if (state.awaitingTribute) {
      const entry = state.awaitingTribute;
      const plan = state.pendingPlan;
      const payment = plan && plan.payments.find((p) => p.receiver === entry.receiver);
      const incoming = payment ? `${shortName(payment.giver)} 进贡 ${G.cardText(payment.card)}，` : '';
      const chosen = e.hands[0].find((c) => state.selected.has(c.id));
      if (chosen && entry.eligible.some((c) => c.id === chosen.id)) {
        html = `${incoming}还贡给 ${shortName(entry.giver)}：已选 <span class="good">${G.cardText(chosen)}</span>，点「确认还贡」`;
      } else {
        html = `${incoming}还贡给 ${shortName(entry.giver)}：选一张牌点不超过 10 的牌`;
      }
    } else if (e.phase === 'play') {
      if (e.turn !== 0) {
        html = !e.active[0] ? '你已出完，等待本局结束' : `${playerName(e.turn)} 正在出牌`;
      } else if (!e.active[0]) {
        html = '你已出完，等待本局结束';
      } else {
        const info = selectionInfo();
        if (!info || info.cards.length === 0) html = e.topPlay ? '选牌，压过上家的牌' : '你先领出：选牌出牌';
        else if (!info.valid) html = '<span class="bad">这手牌不是合法牌型</span>';
        else if (!info.beats) html = '<span class="bad">这手牌压不过上家</span>';
        else html = `<span class="good">将出：${G.moveDescription(info.move)}</span>`;
      }
    } else if (e.phase === 'tribute') {
      html = '进贡还贡中';
    } else {
      html = '这一局结束';
    }
    ui.playerPrompt.innerHTML = html;
  }

  function renderActionBar() {
    const e = state.engine;
    let html = '';
    if (state.awaitingTribute) {
      const ok = canConfirmTribute();
      html += `<button type="button" class="btn btn-ghost" data-action="tribute-auto">自动还贡</button>`;
      html += `<button type="button" class="btn btn-primary" data-action="tribute-confirm" ${ok ? '' : 'disabled'}>确认还贡</button>`;
    } else if (e.phase === 'play') {
      const mine = humanTurn();
      const info = selectionInfo();
      const canPlay = mine && info && info.valid && info.beats;
      html += `<button type="button" class="btn btn-ghost" data-action="pass" ${mine && e.topPlay ? '' : 'disabled'}>不要</button>`;
      html += `<button type="button" class="btn btn-ghost" data-action="hint" ${mine ? '' : 'disabled'}>提示</button>`;
      html += `<button type="button" class="btn btn-primary" data-action="play" ${canPlay ? '' : 'disabled'}>出牌</button>`;
    } else {
      html += `<button type="button" class="btn btn-ghost" data-action="pass" disabled>不要</button>`;
      html += `<button type="button" class="btn btn-ghost" data-action="hint" disabled>提示</button>`;
      html += `<button type="button" class="btn btn-primary" data-action="play" disabled>出牌</button>`;
    }
    ui.actionBar.innerHTML = html;
  }

  function renderHand() {
    const e = state.engine;
    const cards = e.hands[0];
    if (!cards.length) {
      ui.hand.innerHTML = '<div class="hand-empty">已出完</div>';
      return;
    }
    const width = ui.hand.clientWidth || window.innerWidth;
    const n = cards.length;
    let rows = 1;
    const shortNarrowDesktop = window.innerWidth > 760 && window.innerWidth <= 820 && window.innerHeight < 680;
    if (shortNarrowDesktop) rows = 1;
    else if (width < 430 && n > 18) rows = 3;
    else if (width < 820 && n > 10) rows = 2;
    const perRow = Math.ceil(n / rows);
    const eligibleIds = state.awaitingTribute ? new Set(state.awaitingTribute.eligible.map((c) => c.id)) : null;
    const chunks = [];
    for (let i = 0; i < n; i += perRow) chunks.push(cards.slice(i, i + perRow));
    ui.hand.innerHTML = chunks.map((chunk) => {
      const inner = chunk.map((card) => {
        const selected = state.selected.has(card.id);
        const eligible = eligibleIds ? eligibleIds.has(card.id) : false;
        const ineligible = eligibleIds ? !eligible : false;
        return cardHtml(card, { selected, eligible, ineligible });
      }).join('');
      return `<div class="hand-row">${inner}</div>`;
    }).join('');
    layoutHand();
  }

  function layoutTrickCards() {
    const cards = Array.from(ui.trickCards.querySelectorAll('.card'));
    cards.forEach((el) => { el.style.marginLeft = ''; });
    if (cards.length < 2) return;
    const width = ui.trickCards.clientWidth;
    if (!width) return;
    const cw = cards[0].getBoundingClientRect().width;
    if (!cw) return;
    const gap = 4;
    const full = cards.length * cw + (cards.length - 1) * gap;
    if (full <= width) {
      cards.forEach((el, i) => { if (i > 0) el.style.marginLeft = `${gap}px`; });
    } else {
      const step = Math.max(cw * 0.5, (width - cw) / (cards.length - 1));
      const overlap = cw - step;
      cards.forEach((el, i) => { if (i > 0) el.style.marginLeft = `${-overlap}px`; });
    }
  }

  function layoutCardStrip(container) {
    const cards = Array.from(container.querySelectorAll('.card'));
    cards.forEach((el) => { el.style.marginLeft = ''; });
    if (cards.length < 2) return;
    const width = container.clientWidth;
    if (!width) return;
    const cw = cards[0].getBoundingClientRect().width;
    if (!cw) return;
    const gap = 2;
    const full = cards.length * cw + (cards.length - 1) * gap;
    if (full <= width) {
      cards.forEach((el, i) => { if (i > 0) el.style.marginLeft = `${gap}px`; });
    } else {
      const step = Math.max(cw * 0.45, (width - cw) / (cards.length - 1));
      const overlap = cw - step;
      cards.forEach((el, i) => { if (i > 0) el.style.marginLeft = `${-overlap}px`; });
    }
  }

  function layoutHand() {
    const rows = ui.hand.querySelectorAll('.hand-row');
    rows.forEach((row) => {
      const cards = Array.from(row.children);
      if (!cards.length) return;
      cards.forEach((el) => { el.style.marginLeft = ''; });
      if (cards.length === 1) return;
      const rowWidth = row.clientWidth;
      const cw = cards[0].getBoundingClientRect().width;
      if (!rowWidth || !cw) return;
      const step = Math.min(cw - 4, Math.max(8, (rowWidth - cw) / (cards.length - 1)));
      const overlap = cw - step;
      cards.forEach((el, i) => {
        if (i > 0) el.style.marginLeft = `${-overlap}px`;
      });
    });
  }

  function refreshSelection() {
    ui.hand.querySelectorAll('.card[data-card-id]').forEach((el) => {
      const on = state.selected.has(el.dataset.cardId);
      el.classList.toggle('selected', on);
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    renderPlayerPrompt();
    renderActionBar();
  }

  function renderAll() {
    if (state.screen !== 'game') return;
    renderHeader();
    renderSeats();
    renderSelfShelf();
    renderTrick();
    renderHand();
    renderPlayerPrompt();
    renderActionBar();
    ui.playerDock.classList.toggle('my-turn', humanTurn());
  }

  function layoutAndRefresh() {
    if (state.screen === 'game') {
      layoutTrickCards();
      renderHand();
      renderPlayerPrompt();
      renderActionBar();
    }
  }

  // ── 本局出牌记录 ────────────────────────────────────────────────────────
  function historyActionHtml(action) {
    const e = state.engine;
    const live = action.type === 'play';
    const what = live ? `出 · ${G.moveDescription(action.move)}` : '不要';
    const cards = live
      ? `<div class="history-cards">${G.sortHand(action.move.cards, e.currentLevel).map((c) => cardHtml(c, { tag: 'div', locked: true })).join('')}</div>`
      : '';
    return `<div class="history-action${live ? '' : ' pass'}"><div class="history-meta"><span class="history-who">${playerName(action.seat)}</span><span class="history-what">${what}</span></div>${cards}</div>`;
  }

  function historyListHtml() {
    const filter = state.historyTab;
    const tricks = state.tricks.filter((trick) => filter === 'all' || trick.actions.some((action) => String(action.seat) === filter));
    if (!tricks.length) return '<p class="history-empty">这一局还没有人出牌。</p>';
    return tricks.map((trick) => {
      const actions = filter === 'all' ? trick.actions : trick.actions.filter((action) => String(action.seat) === filter);
      return `<section class="history-trick">
        <div class="history-trick-head"><span>第 ${trick.number} 圈</span>${trick.ended ? '<span class="history-ended">本圈结束</span>' : '<span class="history-live">进行中</span>'}</div>
        ${actions.map(historyActionHtml).join('')}
      </section>`;
    }).join('');
  }

  function historyModalHtml() {
    const e = state.engine;
    const tabs = [['all', '全部'], ['0', '你'], ['1', PLAYERS[1].role], ['2', PLAYERS[2].role], ['3', PLAYERS[3].role]];
    const tabHtml = tabs.map(([value, label]) => {
      const on = state.historyTab === value;
      return `<button type="button" class="history-tab${on ? ' on' : ''}" role="tab" aria-selected="${on ? 'true' : 'false'}" data-history-tab="${value}">${label}</button>`;
    }).join('');
    const paused = state.historyPausedAI ? '<span class="history-paused">已暂停电脑思考</span>' : '';
    return `<div class="modal history-modal" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="historyTitle">
      <button type="button" class="modal-close" data-modal-action="close" aria-label="关闭出牌记录">×</button>
      <div class="modal-kicker">第 ${e.handNumber} 局 · 本局打 ${rankLabel(e.currentLevel)} ${paused}</div>
      <h2 id="historyTitle">本局出牌记录</h2>
      <div class="history-tabs" role="tablist" aria-label="按座位筛选">${tabHtml}</div>
      <div class="history-list" id="historyList">${historyListHtml()}</div>
      <div class="modal-actions"><button type="button" class="btn btn-primary" data-modal-action="close">关闭</button></div>
    </div>`;
  }

  function updateHistoryModal() {
    const modal = ui.modalLayer.querySelector('.history-modal');
    if (!modal) return;
    modal.querySelectorAll('[data-history-tab]').forEach((btn) => {
      const on = btn.dataset.historyTab === state.historyTab;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const list = modal.querySelector('#historyList');
    if (list) {
      list.innerHTML = historyListHtml();
      list.scrollTop = 0;
    }
  }

  function openHistory(tab) {
    if (state.modalKind || state.screen !== 'game') return;
    const e = state.engine;
    if (e.phase !== 'play' && e.phase !== 'tribute') return;
    const pauseAI = e.phase === 'play' && e.turn !== 0;
    if (pauseAI) {
      clearTimer();
      state.historyPausedAI = true;
    } else {
      state.historyPausedAI = false;
    }
    const filter = tab == null ? 'all' : String(tab);
    state.historyTab = ['all', '0', '1', '2', '3'].includes(filter) ? filter : 'all';
    showModal(historyModalHtml(), 'history', true);
  }

  // ── 弹层 ────────────────────────────────────────────────────────────────
  function showModal(html, kind, closable) {
    closeSoundPanel();
    hideToast();
    state.modalKind = kind;
    state.modalClosable = !!closable;
    ui.modalLayer.innerHTML = html;
    ui.modalLayer.hidden = false;
    ui.startScreen.inert = true;
    ui.gameScreen.inert = true;
    const modal = ui.modalLayer.querySelector('.modal');
    if (modal) {
      state.modalFocus = modal;
      modal.focus();
    }
  }
  function closeModal() {
    if (ui.modalLayer.hidden) return;
    const wasHistory = state.modalKind === 'history';
    const resumeAI = state.historyPausedAI;
    ui.modalLayer.hidden = true;
    ui.modalLayer.innerHTML = '';
    state.modalKind = null;
    state.modalClosable = false;
    state.historyPausedAI = false;
    ui.startScreen.inert = false;
    ui.gameScreen.inert = false;
    state.modalFocus = null;
    if (wasHistory && resumeAI) scheduleNext();
  }

  const RULES_HTML = `
    <div class="modal rules-modal" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="rulesTitle">
      <button type="button" class="modal-close" data-modal-action="close" aria-label="关闭牌桌规矩">×</button>
      <h2 id="rulesTitle">牌桌规矩</h2>
      <div class="modal-kicker">常见竞技规则 · 本作微调</div>
      <div class="rules-columns">
        <div>
          <h3>牌点与百搭</h3>
          <ul>
            <li>两副牌共 108 张，四人两两结对；你与对家一队。每人 27 张，按逆时针出牌，先出完为头游。</li>
            <li>牌点从大到小：大王、小王、级牌、A、K、Q、J、10…2。本局“打几”，该点数的四张牌都是级牌。</li>
            <li>大小王的牌面用同一个小丑头像：彩色是大王，黑白是小王。</li>
            <li>红桃级牌是“逢人配”，可以当作除大小王外的任意牌组成牌型；单独出时按级牌算。</li>
            <li>级牌在顺子、三连对、钢板中按原来的点数使用；A 可以作 1 或 14，但不能组成 JQKA2 这样的顺子。</li>
          </ul>
          <h3>牌型与大小</h3>
          <ul>
            <li>普通牌型：单张、对子（含对王）、三同张、三带对、顺子（5 张）、三连对（6 张）、钢板（两个连续三同张，6 张）。</li>
            <li>炸弹：四张及以上同点数；同花顺：五张同花色顺子；四大天王：大小王各两张。</li>
            <li>炸弹/同花顺大于普通牌型；四大天王 &gt; 6 张及以上炸弹 &gt; 同花顺 &gt; 5 张炸弹 &gt; 4 张炸弹。只有同类型、同张数才比牌点。</li>
            <li>三带对只比较三同张；对子可以是对王；三带对中的对子同样按对子处理。</li>
          </ul>
        </div>
        <div>
          <h3>出牌与接风</h3>
          <ul>
            <li>领出者任选合法牌型；其余人按逆时针选择压过或“不要”。不要之后，如果本圈又有人出牌，下次轮到你仍可再出。</li>
            <li>其余人全部不要，最后出牌者领出下一圈；如果最后出牌者已经出完，则由其搭档“接风”领出。</li>
            <li>头游一方升级：头游的搭档若是二游，升 3 级；若是三游，升 2 级；若是末游，升 1 级。只有头游一方涨级。</li>
          </ul>
          <h3>进贡与还贡</h3>
          <ul>
            <li>从第二局开始，末游向头游进贡一张手中最大牌（红桃级牌除外）；头游还一张非级牌、非王且牌点不超过 10 的牌。没有符合条件的牌时还最小牌。</li>
            <li>双下时，输方两家各进贡一张最大牌：牌大的给头游、小的给二游，并各自对应还牌；同点时按顺时针方向分配。单下时由末游先出，双下时由给头游进贡的人先出。</li>
            <li>末游持有两张大王，或双下输方两家合计持有两张大王时抗贡：本局不进贡，改由头游先出。</li>
          </ul>
          <h3>升级与过 A</h3>
          <ul>
            <li>升级封顶在 A，不能跳过 A。打 A 时，头游的搭档不是末游才算过 A，牌局结束；否则继续打 A。</li>
            <li>本作首局随机决定先手；不采用三次不过 A 降级的变体；还贡按当前级牌大小判断“不超过 10”。</li>
          </ul>
          <h3>操作</h3>
          <ul>
            <li>点牌选中/取消；“提示”会挑一手合法牌，重复点击可换一个；“出牌”前会显示牌型。</li>
            <li>电脑由规则启发式 AI 出牌。刷新页面会重新开局，本版本不保存进度。</li>
            <li>右上角“声音”可分别开关背景音乐和操作音效。背景音乐在第一次“入座开牌”后开始；每次新开一整场会换新的一首，继续下一小局不换；当前版本没有人声报牌。</li>
            <li>各座位下方的迷你牌显示这一圈各家最近的出牌，过圈才清空；点座位或右上角“记录”可查看本局完整记录，电脑思考时打开会暂停，关闭后继续。</li>
            <li>三家 AI 的称呼每局随机，座位仍为右家、对家、左家；头像字与“同队”提示会同步更换。</li>
          </ul>
        </div>
      </div>
      <div class="modal-actions"><button type="button" class="btn btn-primary" data-modal-action="close">知道了</button></div>
    </div>`;

  function openRules() {
    if (state.modalKind) return;
    showModal(RULES_HTML, 'rules', true);
  }

  function openNewGameConfirm() {
    if (state.modalKind) return;
    // 确认框一出现就在后台准备下一首；确认后新局立即开始，旧曲继续，新曲好了淡入。
    if (sound) sound.prefetchNextMusic();
    const html = `<div class="modal" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="confirmTitle">
      <button type="button" class="modal-close" data-modal-action="close" aria-label="关闭">×</button>
      <h2 id="confirmTitle">新开一局？</h2>
      <p>当前这局的级数、手牌和进行中的牌局不会保留。</p>
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" data-modal-action="close">继续这局</button>
        <button type="button" class="btn btn-primary" data-modal-action="restart">重新开局</button>
      </div>
    </div>`;
    showModal(html, 'confirm', true);
  }

  function resultDetail(r, teamName) {
    // 把头和搭档两家的实际座位、实际名次都写出来，避免“搭档末游”在
    // “对家头游、我末游”这种局面下被读成“对家末游”。
    const order = r.finishOrder;
    const firstSeat = order[0];
    const partnerSeat = order[r.partnerPos];
    const who = `${playerName(firstSeat)} ${POSITION_NAMES[0]}，${playerName(partnerSeat)} ${POSITION_NAMES[r.partnerPos]}。`;
    const oldLvl = r.prevLevels[r.winnerTeam];
    const newLvl = r.teamLevels[r.winnerTeam];
    if (r.overA) return `${who}${teamName}过 A，牌局结束。`;
    if (oldLvl === G.ACE) {
      if (r.playedLevel === G.ACE) return `${who}本局打 A 未过 A；下一局继续打 A。`;
      // 本队已经在 A、但这副牌打的是对方的级数：没有“过 A”的机会。
      return `${who}${teamName}已在 A；下一局打 A。`;
    }
    if (newLvl === G.ACE) {
      const capped = oldLvl + r.increment > G.ACE;
      return `${who}${teamName}升 ${r.increment} 级${capped ? '，封顶 A' : '，升到 A'}；下一局打 A。`;
    }
    return `${who}${teamName}升 ${r.increment} 级；下一局打 ${rankLabel(newLvl)}。`;
  }

  function openResultModal() {
    if (state.resultOpen) return;
    const r = state.engine.roundResult;
    if (!r) return;
    state.resultOpen = true;
    sfx(r.overA ? (r.winnerTeam === 0 ? 'gameWin' : 'gameLose') : (r.winnerTeam === 0 ? 'roundWin' : 'roundLose'));
    const winnerTeam = r.winnerTeam;
    const teamName = TEAM_NAMES[winnerTeam];
    const orderRows = r.finishOrder.map((seat, i) => {
      const team = state.engine.teamOf(seat);
      return `<div class="result-row ${team === 0 ? 'our' : ''}"><span class="pos">${POSITION_NAMES[i]}</span><span class="who">${playerName(seat)}</span><span class="team-mark">${TEAM_NAMES[team]}</span></div>`;
    }).join('');
    const title = r.overA ? `${teamName}过 A，牌局结束` : '本局收桌';
    const action = r.overA
      ? '<button type="button" class="btn btn-primary" data-modal-action="restart">再开一局</button>'
      : '<button type="button" class="btn btn-primary" data-modal-action="continue-next">继续下一局</button>';
    const html = `<div class="modal result-modal" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="resultTitle">
      <div class="modal-kicker">第 ${state.engine.handNumber} 局 · 本局打 ${rankLabel(r.playedLevel)}</div>
      <h2 id="resultTitle">${title}</h2>
      <div class="result-order">${orderRows}</div>
      <div class="result-summary">
        <div class="big">${teamName}拿下本局</div>
        <div class="sub">${resultDetail(r, teamName)}</div>
        <div class="sub">我方打 ${rankLabel(r.teamLevels[0])} · 对方打 ${rankLabel(r.teamLevels[1])}</div>
      </div>
      <div class="modal-actions">${action}</div>
    </div>`;
    showModal(html, 'result', false);
  }

  function handleModalAction(action) {
    sfx('click');
    if (action === 'close') {
      closeModal();
      return;
    }
    if (action === 'restart') {
      closeModal();
      startMatch();
      return;
    }
    if (action === 'continue-next') {
      closeModal();
      nextHand();
    }
  }

  // ── 牌局流程 ────────────────────────────────────────────────────────────
  function scheduleResultModal() {
    if (state.resultOpen) return;
    const ep = state.epoch;
    clearTimer();
    state.timer = setTimeout(() => {
      state.timer = null;
      if (ep !== state.epoch) return;
      if (state.engine.phase !== 'handEnded' && state.engine.phase !== 'gameOver') return;
      renderAll();
      openResultModal();
    }, 420);
  }

  function finishEngineAction() {
    state.selected.clear();
    clearHints();
    const e = state.engine;
    if (e.phase === 'handEnded' || e.phase === 'gameOver') {
      renderAll();
      scheduleResultModal();
      return;
    }
    renderAll();
    scheduleNext();
  }

  function scheduleNext() {
    clearTimer();
    const e = state.engine;
    if (state.screen !== 'game' || state.modalKind) return;
    if (e.phase !== 'play' || state.awaitingTribute) {
      renderAll();
      return;
    }
    renderAll();
    if (e.turn === 0) return; // 等玩家操作
    const seat = e.turn;
    const ep = state.epoch;
    state.timer = setTimeout(() => {
      state.timer = null;
      if (ep !== state.epoch || state.screen !== 'game') return;
      if (state.engine.phase !== 'play' || state.awaitingTribute || state.engine.turn !== seat) return;
      let event;
      try {
        const move = state.engine.chooseAI(seat);
        if (move) {
          event = state.engine.play(seat, move.cards.map((c) => c.id));
        } else if (state.engine.topPlay) {
          event = state.engine.pass(seat);
        } else {
          // 理论上不会发生：AI 领出时必有单张可出。保底防止牌局卡住。
          const fallback = state.engine.legalFor(seat);
          if (!fallback.length) return;
          event = state.engine.play(seat, fallback[0].cards.map((c) => c.id));
        }
      } catch (err) {
        console.error(err);
        toast('电脑出牌出错：' + (err && err.message ? err.message : String(err)), 5000);
        return;
      }
      if (event && event.type === 'play') playMoveSfx(event.move);
      else if (event && event.type === 'pass') sfx('pass');
      if (event) recordAction(event);
      state.selected.clear();
      clearHints();
      finishEngineAction();
    }, 480);
  }

  function getHumanTributeEntry(plan) {
    return plan.returns.find((r) => r.receiver === 0 && r.eligible.length > 1) || null;
  }

  function bannerForTribute(summary) {
    const lines = [];
    if (summary.resist) {
      lines.push('抗贡：两张大王在手，本局不进贡，由头游先出。');
      return lines.join('\n');
    }
    for (const p of summary.payments) {
      lines.push(`进贡：${shortName(p.giver)} ${G.cardText(p.card)} → ${shortName(p.receiver)}`);
    }
    for (const r of summary.returns) {
      lines.push(`还贡：${shortName(r.receiver)} ${G.cardText(r.card)} → ${shortName(r.giver)}`);
    }
    return lines.join('\n');
  }

  function completeTributeAuto(humanChoiceId) {
    const plan = state.pendingPlan || state.engine.tributePlan;
    if (!plan) return;
    const choices = {};
    for (const entry of plan.returns) {
      if (entry.receiver === 0) {
        if (humanChoiceId) choices[0] = humanChoiceId;
        continue; // 其余由引擎取合法默认
      }
      const pick = entry.eligible[0] || entry.fallback;
      if (pick) choices[entry.receiver] = pick.id;
    }
    try {
      const summary = state.engine.completeTribute(choices);
      state.awaitingTribute = null;
      state.pendingPlan = null;
      state.selected.clear();
      clearHints();
      sfx('return');
      toast(bannerForTribute(summary), 5200);
      renderAll();
      scheduleNext();
    } catch (err) {
      console.error(err);
      toast('还贡失败：' + (err && err.message ? err.message : String(err)), 5000);
    }
  }

  function handleHandStart(info) {
    const e = state.engine;
    if (info && info.type === 'tribute') {
      state.pendingPlan = info.plan;
      state.awaitingTribute = getHumanTributeEntry(info.plan);
      state.selected.clear();
      clearHints();
      if (state.awaitingTribute) {
        sfx('tribute');
        renderAll();
      } else {
        completeTributeAuto();
      }
      return;
    }
    if (info && info.plan && info.plan.resist) {
      sfx('resist');
      toast(bannerForTribute({ resist: true }), 4600);
    }
    renderAll();
    scheduleNext();
  }

  function startMatch() {
    clearTimer();
    closeSoundPanel();
    hideToast();
    state.epoch += 1;
    closeModal();
    state.awaitingTribute = null;
    state.pendingPlan = null;
    state.selected.clear();
    clearHints();
    state.resultOpen = false;
    showScreen('game');
    state.engine.newMatch();
    assignPlayerNames();
    resetTrickHistory();
    if (sound) {
      sound.startMatchMusic();
      sfx('deal');
    }
    renderAll();
    scheduleNext();
  }

  function nextHand() {
    const e = state.engine;
    if (e.phase !== 'handEnded' || e.gameOver) return;
    clearTimer();
    hideToast();
    state.epoch += 1;
    state.resultOpen = false;
    state.selected.clear();
    clearHints();
    state.awaitingTribute = null;
    state.pendingPlan = null;
    const info = e.beginNextHand();
    assignPlayerNames();
    resetTrickHistory();
    renderAll();
    handleHandStart(info);
  }

  // ── 玩家操作 ────────────────────────────────────────────────────────────
  function onCardClick(ev) {
    const btn = ev.target.closest('.card[data-card-id]');
    if (!btn) return;
    const id = btn.dataset.cardId;
    const e = state.engine;
    if (state.screen !== 'game' || state.modalKind) return;
    if (state.awaitingTribute) {
      if (!state.awaitingTribute.eligible.some((c) => c.id === id)) {
        sfx('invalid');
        toast('这张牌不能还贡：需要牌点不超过 10，且不是级牌或王。');
        return;
      }
      if (state.selected.has(id)) state.selected.delete(id);
      else {
        state.selected.clear();
        state.selected.add(id);
      }
      sfx(state.selected.has(id) ? 'select' : 'deselect');
      refreshSelection();
      return;
    }
    if (e.phase !== 'play' || e.turn !== 0 || !e.active[0]) return;
    if (state.selected.has(id)) state.selected.delete(id);
    else state.selected.add(id);
    sfx(state.selected.has(id) ? 'select' : 'deselect');
    clearHints();
    refreshSelection();
  }

  function humanPlay() {
    if (!humanTurn()) return;
    const info = selectionInfo();
    if (!info || !info.valid) {
      sfx('invalid');
      toast('先选出一手合法的牌型。');
      return;
    }
    if (!info.beats) {
      sfx('invalid');
      toast('这手牌压不过上家。');
      return;
    }
    try {
      const event = state.engine.play(0, Array.from(state.selected));
      if (event && event.roundEnded) {
        // roundResult 已由引擎生成
      }
      playMoveSfx(event && event.move);
      if (event) recordAction(event);
      finishEngineAction();
    } catch (err) {
      console.error(err);
      sfx('invalid');
      toast('这手牌不能出：' + (err && err.message ? err.message : String(err)), 4200);
    }
  }

  function humanPass() {
    if (!humanTurn()) return;
    if (!state.engine.topPlay) {
      sfx('invalid');
      toast('领出时不能不要。');
      return;
    }
    try {
      const event = state.engine.pass(0);
      sfx('pass');
      if (event) recordAction(event);
      finishEngineAction();
    } catch (err) {
      console.error(err);
      sfx('invalid');
      toast('现在不能不要：' + (err && err.message ? err.message : String(err)), 4200);
    }
  }

  function humanHint() {
    if (!humanTurn()) return;
    const e = state.engine;
    const legal = e.legalFor(0);
    if (!legal.length) {
      sfx('invalid');
      toast(e.topPlay ? '没有能压过上家的牌，可以点“不要”。' : '现在没有能出的牌。');
      return;
    }
    const topKey = e.topPlay ? `${e.topPlayer}:${e.topPlay.type}:${e.topPlay.rank}:${e.topPlay.cards.length}` : 'lead';
    const sig = `${e.handNumber}|${e.hands[0].map((c) => c.id).join(',')}|${topKey}`;
    if (state.hintSig !== sig) {
      state.hintSig = sig;
      state.hintList = legal.slice().sort((a, b) => G.moveCost(a, e.hands[0], e.currentLevel) - G.moveCost(b, e.hands[0], e.currentLevel));
      state.hintIndex = -1;
    }
    state.hintIndex = (state.hintIndex + 1) % state.hintList.length;
    const m = state.hintList[state.hintIndex];
    state.selected = new Set(m.cards.map((c) => c.id));
    sfx('hint');
    refreshSelection();
  }

  function confirmTribute() {
    if (!state.awaitingTribute) return;
    if (!canConfirmTribute()) {
      sfx('invalid');
      toast('先选一张可以还贡的牌。');
      return;
    }
    const id = Array.from(state.selected)[0];
    completeTributeAuto(id);
  }

  function autoTribute() {
    if (!state.awaitingTribute) return;
    const entry = state.awaitingTribute;
    const card = entry.eligible[0] || entry.fallback;
    if (!card) return;
    completeTributeAuto(card.id);
  }

  function onActionClick(ev) {
    const btn = ev.target.closest('[data-action]');
    if (!btn || btn.disabled) return;
    const action = btn.dataset.action;
    if (action === 'play') humanPlay();
    else if (action === 'pass') humanPass();
    else if (action === 'hint') humanHint();
    else if (action === 'tribute-confirm') confirmTribute();
    else if (action === 'tribute-auto') autoTribute();
  }

  // ── 事件绑定 ────────────────────────────────────────────────────────────
  ui.startBtn.addEventListener('click', startMatch);
  ui.startRulesBtn.addEventListener('click', () => { sfx('click'); openRules(); });
  ui.rulesBtn.addEventListener('click', () => { sfx('click'); openRules(); });
  ui.newGameBtn.addEventListener('click', () => { sfx('click'); openNewGameConfirm(); });
  if (ui.historyBtn) ui.historyBtn.addEventListener('click', () => { sfx('click'); openHistory('all'); });
  ui.soundBtn.addEventListener('click', () => { toggleSoundPanel(); sfx('click'); });
  ui.musicToggle.addEventListener('click', () => {
    if (!sound) return;
    sound.setMusicEnabled(!sound.musicEnabled);
    updateSoundUI();
    sfx('click');
  });
  ui.sfxToggle.addEventListener('click', () => {
    if (!sound) return;
    sound.setSfxEnabled(!sound.sfxEnabled);
    updateSoundUI();
    sfx('click');
  });
  document.addEventListener('pointerdown', (ev) => {
    if (!ui.soundPanel || ui.soundPanel.hidden) return;
    if (ev.target.closest('#soundPanel') || ev.target.closest('#soundBtn')) return;
    closeSoundPanel();
  });
  ui.hand.addEventListener('click', onCardClick);
  ui.actionBar.addEventListener('click', onActionClick);
  if (ui.tableFelt) {
    ui.tableFelt.addEventListener('click', (ev) => {
      const target = ev.target.closest('[data-history-seat]');
      if (!target || state.modalKind) return;
      sfx('click');
      openHistory(target.dataset.historySeat);
    });
  }

  ui.modalLayer.addEventListener('click', (ev) => {
    const tabEl = ev.target.closest('[data-history-tab]');
    if (tabEl) {
      state.historyTab = tabEl.dataset.historyTab;
      sfx('click');
      updateHistoryModal();
      return;
    }
    const actionEl = ev.target.closest('[data-modal-action]');
    if (actionEl) {
      handleModalAction(actionEl.dataset.modalAction);
      return;
    }
    if (ev.target === ui.modalLayer && state.modalClosable) closeModal();
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    if (state.modalKind && state.modalClosable) closeModal();
    else if (ui.soundPanel && !ui.soundPanel.hidden) closeSoundPanel();
  });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (state.screen !== 'game') return;
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      resizeTimer = null;
      if (state.screen === 'game' && !state.modalKind) layoutAndRefresh();
    }, 120);
  });

  // 启动时显示入座页；牌局在点击“入座开牌”后建立。
  updateSoundUI();
  showScreen('start');
})();
