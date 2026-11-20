/*
 * The Last Metro - pure game engine (no DOM).
 * Works in the browser (window.MetroEngine) and in Node (module.exports).
 */
(function (root) {
  'use strict';

  const DIRS = { N: [-1, 0], E: [0, 1], S: [1, 0], W: [0, -1] };
  const OPP = { N: 'S', S: 'N', E: 'W', W: 'E' };
  const SIDES = ['N', 'E', 'S', 'W'];

  const FIXED_TILES = {
    '-': 'WE',
    '|': 'NS',
    '+': 'WE NS',
    r: 'SE', // ┌
    '7': 'SW', // ┐
    L: 'NE', // └
    J: 'NW', // ┘
  };

  function parsePairs(str, where) {
    return str.trim().split(/\s+/).map((p) => {
      if (p.length !== 2 || !DIRS[p[0]] || !DIRS[p[1]] || p[0] === p[1]) {
        throw new Error(`${where}: invalid connection "${p}" (use two of N/E/S/W, e.g. "WE")`);
      }
      return [p[0], p[1]];
    });
  }

  /**
   * Turn a level definition into an immutable layout + initial state.
   * @returns {{ layout: object, initial: object }}
   */
  function parseLevel(def) {
    const name = `Level "${def.name || def.id}"`;
    const rows = def.map.length;
    const cols = Math.max(...def.map.map((line) => line.length));
    const cells = [];
    const switches = {};
    const trains = [];
    const switchDefs = def.switches || {};
    const junctionDefs = def.junctions || {};
    const platformDefs = def.platforms || {};
    const trainDefs = def.trains || {};

    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < cols; c++) {
        const ch = def.map[r][c] || '.';
        const where = `${name} cell (${r},${c}) "${ch}"`;
        let cell;
        if (ch === '.' || ch === ' ') {
          cell = { type: 'empty' };
        } else if (FIXED_TILES[ch]) {
          cell = { type: 'track', pairs: parsePairs(FIXED_TILES[ch], where) };
        } else if (switchDefs[ch]) {
          if (switches[ch]) throw new Error(`${where}: switch "${ch}" appears twice`);
          const sd = switchDefs[ch];
          const states = sd.states.map((s) => parsePairs(s, where));
          if (states.length < 2) throw new Error(`${where}: a switch needs at least 2 states`);
          cell = { type: 'switch', id: ch, states };
          switches[ch] = { r, c, init: sd.init || 0 };
        } else if (junctionDefs[ch]) {
          cell = { type: 'track', pairs: parsePairs(junctionDefs[ch], where) };
        } else if (/[A-Z]/.test(ch) && platformDefs[ch]) {
          const side = platformDefs[ch];
          if (!DIRS[side]) throw new Error(`${where}: platform open side must be N/E/S/W`);
          cell = { type: 'platform', letter: ch, side };
        } else if (/[a-z]/.test(ch) && trainDefs[ch]) {
          if (trains.some((t) => t.id === ch.toUpperCase())) throw new Error(`${where}: train "${ch}" appears twice`);
          const dir = trainDefs[ch];
          if (!DIRS[dir]) throw new Error(`${where}: train direction must be N/E/S/W`);
          const straight = dir === 'E' || dir === 'W' ? 'WE' : 'NS';
          cell = { type: 'track', pairs: parsePairs(straight, where) };
          trains.push({ id: ch.toUpperCase(), r, c, from: OPP[dir], arrived: false });
        } else {
          throw new Error(`${where}: unknown symbol (define it in switches/junctions/platforms/trains)`);
        }
        row.push(cell);
      }
      cells.push(row);
    }

    trains.sort((a, b) => a.id.localeCompare(b.id));
    trains.forEach((t) => {
      const hasPlatform = cells.some((row) => row.some((cell) => cell.type === 'platform' && cell.letter === t.id));
      if (!hasPlatform) throw new Error(`${name}: train ${t.id} has no platform ${t.id}`);
    });

    const switchIds = Object.keys(switches).sort();
    const initial = {
      switches: Object.fromEntries(switchIds.map((id) => [id, switches[id].init])),
      trains,
      status: 'playing', // 'playing' | 'won' | 'lost'
      turn: 0,
      failures: [],
    };
    return { layout: { rows, cols, cells, switches, switchIds }, initial };
  }

  function cloneState(s) {
    return {
      switches: { ...s.switches },
      trains: s.trains.map((t) => ({ ...t })),
      status: s.status,
      turn: s.turn,
      failures: s.failures.map((f) => ({ ...f, trains: [...f.trains] })),
    };
  }

  function cellAt(layout, r, c) {
    if (r < 0 || c < 0 || r >= layout.rows || c >= layout.cols) return null;
    return layout.cells[r][c];
  }

  /** Connection pairs of a cell under the current switch states. */
  function pairsAt(layout, state, r, c) {
    const cell = cellAt(layout, r, c);
    if (!cell) return [];
    if (cell.type === 'track') return cell.pairs;
    if (cell.type === 'switch') return cell.states[state.switches[cell.id]];
    return [];
  }

  function exitSide(pairs, entry) {
    const pair = pairs.find((p) => p[0] === entry || p[1] === entry);
    if (!pair) return null;
    return pair[0] === entry ? pair[1] : pair[0];
  }

  /**
   * Where a single train goes next, ignoring other trains.
   * @returns {{ok:boolean, r:number, c:number, from?:string, dir?:string, reason?:string, arrive?:boolean}}
   */
  function predict(layout, state, train) {
    const { r, c } = train;
    const dir = exitSide(pairsAt(layout, state, r, c), train.from);
    if (!dir) return { ok: false, r, c, reason: 'derail' };
    const nr = r + DIRS[dir][0];
    const nc = c + DIRS[dir][1];
    const target = cellAt(layout, nr, nc);
    const entry = OPP[dir];
    if (!target || target.type === 'empty') return { ok: false, r: nr, c: nc, dir, reason: 'offtrack' };
    if (target.type === 'platform') {
      if (target.side !== entry) return { ok: false, r: nr, c: nc, dir, reason: 'offtrack' };
      if (target.letter !== train.id) return { ok: false, r: nr, c: nc, dir, reason: 'wrongPlatform', platform: target.letter };
      return { ok: true, r: nr, c: nc, dir, from: entry, arrive: true };
    }
    if (!exitSide(pairsAt(layout, state, nr, nc), entry)) {
      return { ok: false, r: nr, c: nc, dir, reason: 'derail' };
    }
    return { ok: true, r: nr, c: nc, dir, from: entry };
  }

  /** Advance every non-arrived train one cell simultaneously. Returns a new state. */
  function advance(layout, state) {
    if (state.status !== 'playing') return state;
    const next = cloneState(state);
    next.turn += 1;
    const failures = [];
    const moves = new Map();

    next.trains.forEach((t, i) => {
      if (t.arrived) return;
      const p = predict(layout, state, t);
      moves.set(i, p);
      if (!p.ok) failures.push({ type: p.reason, trains: [t.id], r: p.r, c: p.c, platform: p.platform, fromR: t.r, fromC: t.c });
    });

    // Head-on swap: A goes to B's cell while B goes to A's cell.
    const ids = [...moves.keys()];
    for (let x = 0; x < ids.length; x++) {
      for (let y = x + 1; y < ids.length; y++) {
        const a = next.trains[ids[x]];
        const b = next.trains[ids[y]];
        const ma = moves.get(ids[x]);
        const mb = moves.get(ids[y]);
        if (ma.r === b.r && ma.c === b.c && mb.r === a.r && mb.c === a.c) {
          failures.push({ type: 'swap', trains: [a.id, b.id], r: a.r, c: a.c, r2: b.r, c2: b.c });
        }
      }
    }

    // Trains that swapped, left the track or derailed stay where they were.
    const stays = (id) => failures.some((f) => (f.type === 'swap' || f.type === 'offtrack' || f.type === 'derail') && f.trains.includes(id));

    // Two trains ending in the same cell (parked trains included).
    const occupancy = new Map();
    next.trains.forEach((t, i) => {
      const m = moves.get(i);
      const pos = m && !stays(t.id) ? `${m.r},${m.c}` : `${t.r},${t.c}`;
      if (!occupancy.has(pos)) occupancy.set(pos, []);
      occupancy.get(pos).push(t.id);
    });
    occupancy.forEach((list, pos) => {
      if (list.length > 1) {
        const [r, c] = pos.split(',').map(Number);
        if (cellAt(layout, r, c)) failures.push({ type: 'collision', trains: list, r, c });
      }
    });

    next.trains.forEach((t, i) => {
      const m = moves.get(i);
      if (!m || stays(t.id)) return;
      t.r = m.r;
      t.c = m.c;
      if (m.ok) {
        t.from = m.from;
        t.arrived = !!m.arrive;
      }
    });

    if (failures.length) {
      next.status = 'lost';
      next.failures = failures;
    } else if (next.trains.every((t) => t.arrived)) {
      next.status = 'won';
    }
    return next;
  }

  /** Flip a switch to its next state, then advance one turn. */
  function toggle(layout, state, switchId) {
    if (state.status !== 'playing' || !(switchId in state.switches)) return state;
    const cell = layout.cells[layout.switches[switchId].r][layout.switches[switchId].c];
    const flipped = cloneState(state);
    flipped.switches[switchId] = (flipped.switches[switchId] + 1) % cell.states.length;
    return advance(layout, flipped);
  }

  /** Stateful wrapper with undo history; used by the UI and the tests. */
  function createGame(def) {
    const { layout, initial } = parseLevel(def);
    let history = [cloneState(initial)];
    const current = () => history[history.length - 1];
    const push = (s) => {
      if (s !== current()) history.push(s);
      return s;
    };
    return {
      layout,
      get state() { return current(); },
      get canUndo() { return history.length > 1; },
      step: () => push(advance(layout, current())),
      toggle: (id) => push(toggle(layout, current(), id)),
      undo: () => {
        if (history.length > 1) history.pop();
        return current();
      },
      restart: () => {
        history = [cloneState(initial)];
        return current();
      },
      predictAll: () => current().trains.map((t) => (t.arrived ? null : predict(layout, current(), t))),
    };
  }

  const api = { DIRS, OPP, SIDES, parseLevel, predict, advance, toggle, createGame, pairsAt, cloneState };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MetroEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
