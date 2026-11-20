/* The Last Metro - DOM / SVG rendering and input. */
(function () {
  'use strict';

  const E = window.MetroEngine;
  const LEVELS = window.METRO_LEVELS;
  const S = 100; // SVG units per cell
  const PAD = 40;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const STORE_KEY = 'lastMetro.progress';
  const COLORS = { A: '#ff5a5f', B: '#38a3ff', C: '#ffc83d', D: '#3ddc84', E: '#b57cff', F: '#ff8f3d' };
  const SIDE_PT = { N: [50, 0], E: [100, 50], S: [50, 100], W: [0, 50] };

  const $ = (id) => document.getElementById(id);
  const board = $('board');

  /** @type {{ game: object, index: number, layers: Record<string, SVGGElement>, trainEls: Map<string, SVGGElement>, switchEls: Map<string, {routes: SVGGElement, cell: object, r: number, c: number}> }} */
  const view = { game: null, index: 0, layers: {}, trainEls: new Map(), switchEls: new Map() };

  const colorOf = (letter) => COLORS[letter] || `hsl(${(letter.charCodeAt(0) * 47) % 360} 80% 62%)`;

  function svg(tag, attrs, parent) {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs || {}).forEach(([k, v]) => node.setAttribute(k, v));
    if (parent) parent.appendChild(node);
    return node;
  }

  const center = (r, c) => [c * S + 50, r * S + 50];

  function pairPath(pair, r, c) {
    const x = c * S;
    const y = r * S;
    const [ax, ay] = SIDE_PT[pair[0]];
    const [bx, by] = SIDE_PT[pair[1]];
    const straight = E.OPP[pair[0]] === pair[1];
    return straight
      ? `M${x + ax} ${y + ay} L${x + bx} ${y + by}`
      : `M${x + ax} ${y + ay} Q${x + 50} ${y + 50} ${x + bx} ${y + by}`;
  }

  // ---------- progress (best effort; game works without storage) ----------
  function loadProgress() {
    try {
      const data = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      return { cleared: Array.isArray(data.cleared) ? data.cleared : [], last: Number(data.last) || 0 };
    } catch (err) {
      return { cleared: [], last: 0 };
    }
  }

  function saveProgress(patch) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ ...loadProgress(), ...patch }));
    } catch (err) {
      /* storage unavailable: progress is simply not remembered */
    }
  }

  // ---------- level setup ----------
  function buildLevelNav() {
    const nav = $('levelNav');
    nav.innerHTML = '';
    const { cleared } = loadProgress();
    LEVELS.forEach((lv, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'level-btn';
      btn.textContent = String(i + 1);
      btn.title = lv.name;
      btn.setAttribute('aria-label', lv.name);
      btn.setAttribute('aria-current', String(i === view.index));
      if (cleared.includes(lv.id)) btn.classList.add('cleared');
      btn.addEventListener('click', () => loadLevel(i));
      nav.appendChild(btn);
    });
  }

  function loadLevel(index) {
    let game;
    try {
      game = E.createGame(LEVELS[index]);
    } catch (err) {
      view.game = null;
      view.index = index;
      buildLevelNav();
      $('levelName').textContent = '關卡資料錯誤';
      $('hint').textContent = err.message;
      $('turnInfo').textContent = '';
      $('status').textContent = '';
      $('banner').hidden = true;
      ['undoBtn', 'restartBtn', 'stepBtn'].forEach((id) => { $(id).disabled = true; });
      board.innerHTML = '';
      return;
    }
    view.game = game;
    view.index = index;
    saveProgress({ last: index });
    buildLevelNav();
    $('levelName').textContent = LEVELS[index].name;
    $('hint').textContent = LEVELS[index].hint || '';
    drawStatic();
    update(false);
  }

  function drawStatic() {
    const { layout } = view.game;
    board.innerHTML = '';
    board.setAttribute('viewBox', `${-PAD} ${-PAD} ${layout.cols * S + PAD * 2} ${layout.rows * S + PAD * 2}`);
    const L = {};
    ['grid', 'tracks', 'platforms', 'switches', 'arrows', 'trains', 'crashes'].forEach((name) => {
      L[name] = svg('g', { class: name }, board);
    });
    view.layers = L;
    view.trainEls.clear();
    view.switchEls.clear();

    for (let r = 0; r <= layout.rows; r++) {
      for (let c = 0; c <= layout.cols; c++) svg('circle', { class: 'grid-dot', cx: c * S, cy: r * S, r: 3 }, L.grid);
    }

    layout.cells.forEach((row, r) => row.forEach((cell, c) => {
      const x = c * S;
      const y = r * S;
      if (cell.type === 'track') {
        cell.pairs.forEach((p) => svg('path', { class: 'track', d: pairPath(p, r, c) }, L.tracks));
      } else if (cell.type === 'platform') {
        const color = colorOf(cell.letter);
        const [sx, sy] = SIDE_PT[cell.side];
        svg('path', { class: 'track', d: `M${x + 50} ${y + 50} L${x + sx} ${y + sy}` }, L.tracks);
        svg('rect', {
          class: 'platform-box', x: x + 14, y: y + 14, width: 72, height: 72, rx: 14,
          fill: color, 'fill-opacity': 0.16, stroke: color,
        }, L.platforms);
        const label = svg('text', { class: 'platform-letter', x: x + 50, y: y + 52, fill: color }, L.platforms);
        label.textContent = cell.letter;
      } else if (cell.type === 'switch') {
        drawSwitch(cell, r, c);
      }
    }));

    view.game.state.trains.forEach((t) => {
      const g = svg('g', { class: 'train' }, L.trains);
      svg('circle', { class: 'train-body', r: 30, fill: colorOf(t.id) }, g);
      const text = svg('text', { class: 'train-letter', y: 2 }, g);
      text.textContent = t.id;
      view.trainEls.set(t.id, g);
    });
  }

  function drawSwitch(cell, r, c) {
    const x = c * S;
    const y = r * S;
    const g = svg('g', { class: 'switch', tabindex: 0, role: 'button', 'aria-label': `轉轍器 ${cell.id}：點擊切換路線並前進一回合` }, view.layers.switches);
    svg('rect', { class: 'switch-hit', x, y, width: S, height: S, rx: 12 }, g);
    const routes = svg('g', {}, g);
    svg('circle', { class: 'switch-badge', cx: x + 84, cy: y + 16, r: 15 }, g);
    const label = svg('text', { class: 'switch-label', x: x + 84, y: y + 17 }, g);
    label.textContent = cell.id;
    const fire = () => act(() => view.game.toggle(cell.id));
    g.addEventListener('click', fire);
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        fire();
      }
    });
    view.switchEls.set(cell.id, { routes, cell, r, c });
  }

  // ---------- per-turn rendering ----------
  function update(animate = true) {
    const { game } = view;
    const { state } = game;

    view.switchEls.forEach(({ routes, cell, r, c }) => {
      routes.innerHTML = '';
      const active = state.switches[cell.id];
      cell.states.forEach((pairs, i) => {
        if (i !== active) pairs.forEach((p) => svg('path', { class: 'track-dim', d: pairPath(p, r, c) }, routes));
      });
      cell.states[active].forEach((p) => svg('path', { class: 'track-live', d: pairPath(p, r, c) }, routes));
    });

    drawTrains(state, animate);
    drawArrows(state, game.predictAll());
    drawCrashes(state);

    board.classList.toggle('locked', state.status !== 'playing');
    const arrived = state.trains.filter((t) => t.arrived).length;
    $('turnInfo').textContent = `第 ${state.turn} 回合`;
    $('status').textContent = state.status === 'playing'
      ? `已抵達 ${arrived} / ${state.trains.length} 輛・點轉轍器或按「前進一回合」`
      : '';
    $('undoBtn').disabled = !game.canUndo;
    $('restartBtn').disabled = !game.canUndo;
    $('stepBtn').disabled = state.status !== 'playing';
    drawBanner(state);
  }

  function drawTrains(state, animate) {
    const byCell = new Map();
    state.trains.forEach((t) => {
      const key = `${t.r},${t.c}`;
      byCell.set(key, (byCell.get(key) || 0) + 1);
    });
    const seen = new Map();
    state.trains.forEach((t) => {
      const g = view.trainEls.get(t.id);
      const key = `${t.r},${t.c}`;
      const n = byCell.get(key);
      const k = seen.get(key) || 0;
      seen.set(key, k + 1);
      const offset = n > 1 ? (k - (n - 1) / 2) * 22 : 0;
      const [cx, cy] = center(t.r, t.c);
      if (!animate) g.style.transition = 'none';
      g.style.transform = `translate(${cx + offset}px, ${cy + offset}px)`;
      g.classList.toggle('arrived', t.arrived);
      if (!animate) {
        g.getBoundingClientRect(); // flush so the next move animates again
        g.style.transition = '';
      }
    });
  }

  function drawArrows(state, predictions) {
    const L = view.layers.arrows;
    L.innerHTML = '';
    // Restart the fade-in so arrows appear after the trains finish moving.
    const fresh = L.cloneNode(false);
    L.replaceWith(fresh);
    view.layers.arrows = fresh;
    if (state.status !== 'playing') return;

    state.trains.forEach((t, i) => {
      const p = predictions[i];
      if (!p) return;
      const color = colorOf(t.id);
      const [cx, cy] = center(t.r, t.c);
      if (!p.dir) {
        drawX(fresh, cx + 26, cy - 26);
        return;
      }
      const [dy, dx] = E.DIRS[p.dir];
      const x1 = cx + dx * 36;
      const y1 = cy + dy * 36;
      const x2 = cx + dx * 74;
      const y2 = cy + dy * 74;
      svg('line', { class: `arrow${p.ok ? '' : ' bad'}`, x1, y1, x2, y2, stroke: p.ok ? color : 'var(--danger)' }, fresh);
      const tipX = cx + dx * 90;
      const tipY = cy + dy * 90;
      const px = -dy;
      const py = dx;
      svg('polygon', {
        class: 'arrow-head',
        fill: p.ok ? color : 'var(--danger)',
        points: `${tipX},${tipY} ${x2 + px * 13},${y2 + py * 13} ${x2 - px * 13},${y2 - py * 13}`,
      }, fresh);
      if (!p.ok) drawX(fresh, cx + dx * 100 + px * 24, cy + dy * 100 + py * 24);
    });
  }

  function drawX(parent, x, y) {
    svg('path', { class: 'warn-x', d: `M${x - 9} ${y - 9} L${x + 9} ${y + 9} M${x + 9} ${y - 9} L${x - 9} ${y + 9}` }, parent);
  }

  function drawCrashes(state) {
    const L = view.layers.crashes;
    L.innerHTML = '';
    state.failures.forEach((f) => {
      let [x, y] = center(f.r, f.c);
      if (f.type === 'swap') {
        const [x2, y2] = center(f.r2, f.c2);
        x = (x + x2) / 2;
        y = (y + y2) / 2;
      } else if (f.type === 'offtrack' || f.type === 'derail') {
        const [x0, y0] = center(f.fromR, f.fromC);
        x = (x + x0) / 2;
        y = (y + y0) / 2;
      }
      const pts = [];
      for (let i = 0; i < 16; i++) {
        const rad = i % 2 ? 15 : 34;
        const a = (Math.PI / 8) * i - Math.PI / 2;
        pts.push(`${x + Math.cos(a) * rad},${y + Math.sin(a) * rad}`);
      }
      const g = svg('g', { class: 'crash' }, L);
      svg('polygon', { class: 'crash-star', points: pts.join(' ') }, g);
    });
  }

  function describeFailure(f) {
    const who = f.trains.map((id) => `${id} 車`).join('與');
    switch (f.type) {
      case 'collision': return `撞車！${who}駛進同一格。`;
      case 'swap': return `對撞！${who}對向交會。`;
      case 'offtrack': return `${who}駛出軌道。`;
      case 'derail': return `${who}在轉轍器出軌：路線沒有接通。`;
      case 'wrongPlatform': return `${who}駛入了 ${f.platform} 月台。`;
      default: return '發生事故。';
    }
  }

  function drawBanner(state) {
    const banner = $('banner');
    const actions = $('bannerActions');
    actions.innerHTML = '';
    if (state.status === 'playing') {
      banner.hidden = true;
      return;
    }
    const addBtn = (text, fn, primary) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn${primary ? ' btn-primary' : ''}`;
      b.textContent = text;
      b.addEventListener('click', fn);
      actions.appendChild(b);
      return b;
    };
    banner.hidden = false;
    banner.className = `banner ${state.status === 'won' ? 'win' : 'lose'}`;
    if (state.status === 'won') {
      $('bannerTitle').textContent = '全線準點抵達！';
      $('bannerText').textContent = `所有列車到站，共用了 ${state.turn} 回合。`;
      addBtn('再玩一次', restart);
      if (view.index < LEVELS.length - 1) addBtn('下一關 ▸', () => loadLevel(view.index + 1), true).focus();
      else $('bannerText').textContent += ' 你已完成全部關卡。';
    } else {
      $('bannerTitle').textContent = '事故發生';
      $('bannerText').textContent = state.failures.map(describeFailure).join(' ');
      addBtn('↶ 上一步', undo, true).focus();
      addBtn('⟲ 重開', restart);
    }
  }

  // ---------- actions ----------
  function act(fn) {
    if (!view.game || view.game.state.status !== 'playing') return;
    const before = view.game.state;
    fn();
    if (view.game.state === before) return;
    if (view.game.state.status === 'won') {
      const { cleared } = loadProgress();
      const id = LEVELS[view.index].id;
      if (!cleared.includes(id)) saveProgress({ cleared: [...cleared, id] });
      buildLevelNav();
    }
    update(true);
  }

  function undo() {
    if (!view.game) return;
    view.game.undo();
    update(true);
  }

  function restart() {
    if (!view.game) return;
    view.game.restart();
    update(false);
  }

  $('stepBtn').addEventListener('click', () => act(() => view.game.step()));
  $('undoBtn').addEventListener('click', undo);
  $('restartBtn').addEventListener('click', restart);

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const onControl = e.target.closest && e.target.closest('button, summary, .switch, input, select, textarea');
    if (onControl && (e.key === ' ' || e.key === 'Enter')) return;
    if (e.key === ' ') {
      e.preventDefault();
      act(() => view.game.step());
    } else if (e.key === 'z' || e.key === 'Z' || e.key === 'Backspace') {
      e.preventDefault();
      undo();
    } else if (e.key === 'r' || e.key === 'R') {
      restart();
    }
  });

  const startAt = Math.min(loadProgress().last, LEVELS.length - 1);
  loadLevel(startAt);
})();
