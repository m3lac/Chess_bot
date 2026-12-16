// ==UserScript==
// @name         ChessBot iOS — minimal
// @namespace    https://github.com/m3lac/Chess_bot
// @version      1.3.0
// @description  Stockfish arrow + auto-move for chess.com. Runs in iOS Safari via Userscripts app.
// @match        https://www.chess.com/*
// @match        https://chess.com/*
// @grant        none
// @inject-into  page
// @run-at       document-idle
// ==/UserScript==
(() => {
  'use strict';

  const SF_JS = 'https://cdn.jsdelivr.net/npm/stockfish.js@10.0.2/stockfish.wasm.js';
  const SF_WASM = 'https://cdn.jsdelivr.net/npm/stockfish.js@10.0.2/stockfish.wasm';
  const KEY = 'ratchess_cfg';

  const cfg = Object.assign(
    { arrow: true, auto: false, delay: 1.0, depth: 14, skill: 20, min: false },
    JSON.parse(localStorage.getItem(KEY) || '{}')
  );
  const save = () => localStorage.setItem(KEY, JSON.stringify(cfg));

  const boardEl = () => document.querySelector('wc-chess-board, chess-board');
  const game = () => boardEl()?.game || null;
  const fen = () => { try { return game()?.getFEN?.() || null; } catch { return null; } };
  const mySide = () => {
    try {
      const g = game();
      const o = g?.getOptions?.();
      if (o && typeof o.flipped === 'boolean') return o.flipped ? 'b' : 'w';
      const p = g?.getPlayingAs?.();
      if (p === 1) return 'w';
      if (p === 2) return 'b';
    } catch {}
    const b = boardEl();
    if (b && (b.classList.contains('flipped') || b.getAttribute('orientation') === 'black')) return 'b';
    return 'w';
  };

  // ── engine ────────────────────────────────────────────────────────────────
  let worker = null, engineReady = null, pending = null, pendingTimer = null, curScore = null;

  async function initEngine() {
    if (engineReady) return engineReady;
    engineReady = (async () => {
      const js = await (await fetch(SF_JS)).text();
      const src = js.replace('wasmBinaryFile="stockfish.wasm"', `wasmBinaryFile="${SF_WASM}"`);
      if (!src.includes(SF_WASM)) throw new Error('stockfish patch failed');
      worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      worker.onmessage = (e) => {
        const s = String(e.data || '');
        if (s.startsWith('info') && s.includes('score')) {
          const m = /score (cp|mate) (-?\d+)/.exec(s);
          if (m) curScore = { type: m[1], v: +m[2] };
        }
        if (s.startsWith('bestmove') && pending) {
          clearTimeout(pendingTimer);
          const p = pending; pending = null;
          const m = s.split(' ')[1];
          p.resolve({ uci: m && m !== '(none)' ? m : null, score: curScore });
        }
      };
      worker.onerror = (e) => { console.warn('[ratchess] worker', e.message); };
      worker.postMessage('uci');
    })().catch((err) => { engineReady = null; throw err; });
    return engineReady;
  }

  async function bestMove(f, depth) {
    await initEngine();
    curScore = null;
    return new Promise((resolve) => {
      if (pending) pending.resolve({ uci: null, score: null });
      pending = { resolve };
      worker.postMessage(`setoption name Skill Level value ${cfg.skill | 0}`);
      worker.postMessage(`position fen ${f}`);
      worker.postMessage(`go depth ${depth | 0}`);
      pendingTimer = setTimeout(() => {
        if (!pending) return;
        worker.postMessage('stop');
        setTimeout(() => { if (pending) { pending.resolve({ uci: null, score: curScore }); pending = null; } }, 400);
      }, 8000);
    });
  }

  // win probability for side to move, from engine score
  function winChance(score) {
    if (!score) return null;
    if (score.type === 'mate') return score.v > 0 ? 100 : 0;
    return Math.round(100 / (1 + Math.exp(-0.00368208 * score.v)));
  }

  // ── arrow overlay ─────────────────────────────────────────────────────────
  function drawArrow(uci, label) {
    const b = boardEl();
    if (!b) return;
    if (getComputedStyle(b).position === 'static') b.style.position = 'relative';
    let svg = b.querySelector('svg.ratchess-arrow');
    if (!svg) {
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'ratchess-arrow');
      svg.setAttribute('viewBox', '0 0 8 8');
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:99;';
      svg.innerHTML =
        '<defs><marker id="ratchess-head" markerWidth="4" markerHeight="4" refX="2.4" refY="2" orient="auto">' +
        '<path d="M0,0 L4,2 L0,4 Z" fill="#1a1a1a" opacity="0.85"/></marker></defs>' +
        '<line stroke="#1a1a1a" stroke-opacity="0.55" stroke-width="0.14" stroke-linecap="round" marker-end="url(#ratchess-head)"/>' +
        '<text font-family="-apple-system,sans-serif" font-weight="600" font-size="0.26" fill="#fff" ' +
        'text-anchor="middle" dominant-baseline="middle" style="paint-order:stroke;stroke:#000;stroke-width:0.05;opacity:0.75"/>';
      b.appendChild(svg);
    }
    const flipped = mySide() === 'b';
    const sq = (s) => {
      let x = s.charCodeAt(0) - 97, y = 8 - Number(s[1]);
      if (flipped) { x = 7 - x; y = 7 - y; }
      return [x + 0.5, y + 0.5];
    };
    const [x1, y1] = sq(uci.slice(0, 2)), [x2, y2] = sq(uci.slice(2, 4));
    // trim so arrow tip lands inside the target square, not on the piece edge
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
    const sx = x1 + dx / len * 0.18, sy = y1 + dy / len * 0.18;
    const ex = x2 - dx / len * 0.30, ey = y2 - dy / len * 0.30;
    const line = svg.querySelector('line');
    line.setAttribute('x1', sx.toFixed(3)); line.setAttribute('y1', sy.toFixed(3));
    line.setAttribute('x2', ex.toFixed(3)); line.setAttribute('y2', ey.toFixed(3));
    const text = svg.querySelector('text');
    text.setAttribute('x', ((sx + ex) / 2).toFixed(3));
    text.setAttribute('y', ((sy + ey) / 2 - 0.34).toFixed(3));
    text.textContent = label || '';
  }

  function clearArrow() {
    boardEl()?.querySelector('svg.ratchess-arrow')?.remove();
  }

  // ── move execution ────────────────────────────────────────────────────────
  function playMove(uci) {
    const g = game();
    if (!g) return false;
    const from = uci.slice(0, 2), to = uci.slice(2, 4);
    const promo = uci.length > 4 ? uci[4] : 'q';
    try {
      if (typeof g.move === 'function') {
        const r = g.move({ from, to, promotion: promo, userGenerated: true });
        if (r) return true;
      }
    } catch (e) { console.warn('[ratchess] move', e); }

    // fallback: pointer events on board squares
    const b = boardEl();
    const rect = b.getBoundingClientRect();
    const flipped = mySide() === 'b';
    const center = (s) => {
      let x = s.charCodeAt(0) - 97, y = 8 - Number(s[1]);
      if (flipped) { x = 7 - x; y = 7 - y; }
      return [rect.left + (x + 0.5) * rect.width / 8, rect.top + (y + 0.5) * rect.height / 8];
    };
    const fire = (sel, pt) => {
      const el = b.querySelector(sel) || b;
      const o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: pt[0], clientY: pt[1], pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 };
      el.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1 }));
      el.dispatchEvent(new MouseEvent('mousedown', { ...o, buttons: 1 }));
      el.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 }));
      el.dispatchEvent(new MouseEvent('mouseup', { ...o, buttons: 0 }));
      el.dispatchEvent(new MouseEvent('click', { ...o, buttons: 0 }));
    };
    const c = (s) => `.square-${s.charCodeAt(0) - 96}${s[1]}`;
    fire(c(from), center(from));
    setTimeout(() => fire(c(to), center(to)), 150);
    return true;
  }

  // ── loop ──────────────────────────────────────────────────────────────────
  let busy = false, lastFen = '';

  async function tick() {
    if (busy) return;
    const f = fen();
    if (!f || f === lastFen) return;
    if (f.split(' ')[1] !== mySide()) { clearArrow(); lastFen = f; return; }
    if (game()?.isGameOver?.()) { clearArrow(); lastFen = f; return; }

    busy = true;
    try {
      status('thinking…');
      const res = await bestMove(f, cfg.depth);
      const uci = res?.uci;
      if (!uci || fen() !== f) return;
      const pct = winChance(res.score);
      if (cfg.arrow) drawArrow(uci, pct == null ? '' : pct + '%');
      chance(pct == null ? '—' : pct + '%');
      status(cfg.auto ? `auto ${uci}` : `arrow ${uci}`);
      if (cfg.auto) {
        await new Promise((r) => setTimeout(r, cfg.delay * 1000));
        if (fen() === f) playMove(uci);
      }
      lastFen = f;
    } catch (e) {
      status('engine error');
      console.warn('[ratchess]', e);
    } finally {
      busy = false;
    }
  }

  // ── ui ────────────────────────────────────────────────────────────────────
  const ui = document.createElement('div');
  ui.id = 'ratchess-ui';
  ui.style.cssText =
    'position:fixed;right:6px;bottom:10px;z-index:2147483647;background:rgba(24,24,27,.62);color:#d4d4d8;' +
    'font:10px/1.25 -apple-system,sans-serif;padding:5px 7px;border-radius:8px;border:1px solid rgba(63,63,70,.6);' +
    'display:flex;flex-direction:column;gap:4px;min-width:118px;box-shadow:0 2px 8px rgba(0,0,0,.35);' +
    'backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);opacity:.82;';
  ui.innerHTML =
    '<div id="rc-head" style="display:flex;justify-content:space-between;align-items:center;gap:6px">' +
      '<span style="font-weight:600;color:#34d399;letter-spacing:.2px">♟ ratchess</span>' +
      '<span id="rc-chance" style="color:#fbbf24;font-weight:500;font-size:10px">—</span>' +
      '<button id="rc-min" style="all:unset;cursor:pointer;padding:0 2px;color:#8a8a93;font-size:11px;line-height:1">–</button>' +
    '</div>' +
    '<div id="rc-body" style="display:flex;flex-direction:column;gap:3px">' +
      '<label style="display:flex;justify-content:space-between;align-items:center;gap:6px">Arrow <input id="rc-arrow" type="checkbox" style="width:12px;height:12px;margin:0"></label>' +
      '<label style="display:flex;justify-content:space-between;align-items:center;gap:6px">Auto <input id="rc-auto" type="checkbox" style="width:12px;height:12px;margin:0"></label>' +
      '<label style="display:flex;justify-content:space-between;align-items:center;gap:6px">Delay <input id="rc-delay" type="number" step="0.2" min="0" max="10" style="width:38px;font:10px inherit;background:rgba(0,0,0,.35);border:1px solid rgba(82,82,91,.7);border-radius:4px;color:#d4d4d8;padding:1px 3px"></label>' +
      '<label style="display:flex;justify-content:space-between;align-items:center;gap:6px">Depth <input id="rc-depth" type="number" step="1" min="1" max="30" style="width:38px;font:10px inherit;background:rgba(0,0,0,.35);border:1px solid rgba(82,82,91,.7);border-radius:4px;color:#d4d4d8;padding:1px 3px"></label>' +
      '<label style="display:flex;justify-content:space-between;align-items:center;gap:6px">Skill <input id="rc-skill" type="number" step="1" min="0" max="20" style="width:38px;font:10px inherit;background:rgba(0,0,0,.35);border:1px solid rgba(82,82,91,.7);border-radius:4px;color:#d4d4d8;padding:1px 3px"></label>' +
      '<div id="rc-status" style="color:#8a8a93;font-size:9px">idle</div>' +
    '</div>';

  const $ = (id) => ui.querySelector('#' + id);
  const status = (t) => { $('rc-status').textContent = t; };
  const chance = (t) => { $('rc-chance').textContent = t; };

  function setMin(on) {
    cfg.min = on; save();
    $('rc-body').style.display = on ? 'none' : 'flex';
    $('rc-min').textContent = on ? '+' : '–';
  }

  function bind() {
    $('rc-arrow').checked = cfg.arrow;
    $('rc-auto').checked = cfg.auto;
    $('rc-delay').value = cfg.delay;
    $('rc-depth').value = cfg.depth;
    $('rc-skill').value = cfg.skill;
    $('rc-min').onclick = () => setMin(!cfg.min);
    setMin(!!cfg.min);
    $('rc-arrow').onchange = (e) => { cfg.arrow = e.target.checked; save(); if (!cfg.arrow) clearArrow(); };
    $('rc-auto').onchange = (e) => { cfg.auto = e.target.checked; save(); lastFen = ''; };
    $('rc-delay').onchange = (e) => { cfg.delay = Math.max(0, +e.target.value || 0); save(); };
    $('rc-depth').onchange = (e) => { cfg.depth = Math.min(30, Math.max(1, +e.target.value || 14)); save(); lastFen = ''; };
    $('rc-skill').onchange = (e) => { cfg.skill = Math.min(20, Math.max(0, +e.target.value || 20)); save(); lastFen = ''; };
  }

  function mount() {
    if (!document.body.contains(ui)) document.body.appendChild(ui);
    bind();
  }

  // SPA nav: board element gets replaced, re-append UI if needed
  new MutationObserver(() => { if (!document.body.contains(ui)) document.body.appendChild(ui); })
    .observe(document.documentElement, { childList: true, subtree: false });

  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
  setInterval(tick, 600);
  status('ready — waiting for game');
})();
