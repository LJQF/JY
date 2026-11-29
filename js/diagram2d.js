/* 2D 电路图：绘制、拖拽、端口接线、删除与实时状态 */

import {
  BOARD,
  TYPES,
  componentBounds,
  getTerminals,
  terminalPoint,
  terminalNormal,
  terminalLocal,
} from './components.js';

const NS = 'http://www.w3.org/2000/svg';
const INK = '#24313c';
const PAPER = '#f8f3e7';
const MUTED = '#6f7a80';
const ACCENT = '#129a91';
const WIRE_RADIUS = 30;

let uidCounter = 0;
const uid = (prefix = 'id') => `${prefix}${Date.now().toString(36)}${(uidCounter++).toString(36)}`;

function selectedComponentIds(selection) {
  if (!selection) return [];
  if (selection.kind === 'component' && selection.id) return [selection.id];
  if (selection.kind === 'multi' && Array.isArray(selection.ids)) return selection.ids;
  return [];
}

function selectionHasComponent(selection, id) {
  return selectedComponentIds(selection).includes(id);
}

export class Diagram2D {
  constructor(svg, options) {
    this.svg = svg;
    this.state = null;
    this.sim = null;
    this.options = options;
    this.mode = 'select';
    this.pending = null;
    this.drag = null;
    this.panDrag = null;
    this.marquee = null;
    this.hoverPoint = { x: 0, y: 0 };
    this.spaceDown = false;
    this.renderQueued = false;
    this.view = { x: 0, y: 0, w: BOARD.w, h: BOARD.h };
    this.minZoom = 1;
    this.maxZoom = 4.5;
    this.bindEvents();
    this.applyView();
  }

  setState(state) {
    this.state = state;
    this.render();
  }

  setSimulation(sim) {
    this.sim = sim;
    this.updateDynamic();
  }

  setMode(mode, render = true) {
    this.mode = mode;
    this.pending = null;
    this.svg.dataset.mode = mode;
    if (render) this.render();
  }

  setSelection(selection) {
    if (!this.state) return;
    this.state.selected = selection;
    const selectedIds = new Set(selectedComponentIds(selection));
    for (const el of this.svg.querySelectorAll('.component')) {
      el.classList.toggle('is-selected', selectedIds.has(el.dataset.comp));
    }
    for (const el of this.svg.querySelectorAll('.wire')) {
      el.classList.toggle(
        'is-selected',
        selection?.kind === 'wire' && el.dataset.wire === selection.id,
      );
    }
    const overlay = this.svg.querySelector('.overlay-layer');
    if (!overlay) return;
    overlay.querySelector('.selection')?.remove();
    if (selectedIds.size === 1) {
      const comp = this.state.components.find((c) => c.id === [...selectedIds][0]);
      if (comp) overlay.insertAdjacentHTML('afterbegin', this.selectionMarkup(comp));
    } else if (selectedIds.size > 1) {
      const comps = this.state.components.filter((c) => selectedIds.has(c.id));
      if (comps.length > 1) overlay.insertAdjacentHTML('afterbegin', this.groupSelectionMarkup(comps));
    }
  }

  render() {
    if (!this.state) return;
    const s = this.state;
    const selected = s.selected;
    const parts = [];
    parts.push(this.defs());
    parts.push(this.background());
    parts.push('<g class="wire-layer">');
    for (const w of s.wires) parts.push(this.wireMarkup(w, selected));
    parts.push('</g>');
    parts.push('<g class="component-layer">');
    for (const c of s.components) parts.push(this.componentMarkup(c, selected));
    parts.push('</g>');
    parts.push(`<g class="label-layer">${this.labelsMarkup()}</g>`);
    parts.push(`<g class="relay-bank-layer" pointer-events="none">${this.relayBankFramesMarkup()}</g>`);
    parts.push('<g class="overlay-layer">');
    const selectedIds = selectedComponentIds(selected);
    if (selectedIds.length === 1) {
      const comp = s.components.find((c) => c.id === selectedIds[0]);
      if (comp) parts.push(this.selectionMarkup(comp));
    } else if (selectedIds.length > 1) {
      const comps = s.components.filter((c) => selectedIds.includes(c.id));
      if (comps.length > 1) parts.push(this.groupSelectionMarkup(comps));
    }
    parts.push(this.previewMarkup());
    parts.push(this.boardFurniture());
    parts.push('</g>');
    this.svg.innerHTML = parts.join('');
    this.updateDynamic();
    this.bindDynamic();
  }

  defs() {
    return `
    <defs>
      <pattern id="gridMinor" width="20" height="20" patternUnits="userSpaceOnUse">
        <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#dcd5c4" stroke-width="0.8" opacity="0.72"/>
      </pattern>
      <pattern id="gridMajor" width="100" height="100" patternUnits="userSpaceOnUse">
        <rect width="100" height="100" fill="url(#gridMinor)"/>
        <path d="M 100 0 L 0 0 0 100" fill="none" stroke="#cec6b2" stroke-width="1.15" opacity="0.65"/>
      </pattern>
      <radialGradient id="paperLight" cx="45%" cy="38%" r="75%">
        <stop offset="0%" stop-color="#fdf9ef"/>
        <stop offset="68%" stop-color="#f7f1e3"/>
        <stop offset="100%" stop-color="#eee5d2"/>
      </radialGradient>
      <radialGradient id="bulbGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#ffdf7b" stop-opacity="0.9"/>
        <stop offset="38%" stop-color="#ffc94f" stop-opacity="0.42"/>
        <stop offset="100%" stop-color="#ffc94f" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="relayField" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#63d9ff" stop-opacity="0.16"/>
        <stop offset="100%" stop-color="#63d9ff" stop-opacity="0"/>
      </radialGradient>
      <filter id="glowSoft" x="-80%" y="-80%" width="260%" height="260%">
        <feGaussianBlur stdDeviation="3.2" result="b"/>
        <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>
      <marker id="wireArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 z" fill="#e7a63a"/>
      </marker>
    </defs>`;
  }

  background() {
    return `
      <rect x="0" y="0" width="${BOARD.w}" height="${BOARD.h}" rx="20" fill="url(#paperLight)"/>
      <rect x="0" y="0" width="${BOARD.w}" height="${BOARD.h}" rx="20" fill="url(#gridMajor)"/>
      <rect x="14" y="14" width="${BOARD.w - 28}" height="${BOARD.h - 28}" rx="14" fill="none" stroke="#b9ad94" stroke-width="1" stroke-dasharray="1 7" opacity="0.55"/>
    `;
  }

  relayBankFramesMarkup() {
    if (!this.state) return '';
    const relays = this.state.components.filter((c) => c.type === 'relay');
    const frames = [];
    for (const relay of relays) {
      const auxes = this.state.components.filter(
        (c) => c.type === 'relayAux' && c.props.relayId === relay.id,
      );
      if (!auxes.length) continue;
      const items = [relay, ...auxes];
      const bounds = items.map((c) => componentBounds(c));
      const left = Math.min(...bounds.map((b) => b.x)) - 10;
      const top = Math.min(...bounds.map((b) => b.y)) - 10;
      const right = Math.max(...bounds.map((b) => b.x + b.w)) + 10;
      const bottom = Math.max(...bounds.map((b) => b.y + b.h)) + 10;
      const unlocked = (this.state.unlockedBanks || []).includes(relay.id);
      const ordered = items
        .map((c) => ({ c, b: componentBounds(c) }))
        .sort((a, b) => a.b.y - b.b.y);
      const connectors = [];
      for (let i = 0; i < ordered.length - 1; i++) {
        const a = ordered[i].b;
        const b = ordered[i + 1].b;
        const gapTop = Math.min(a.y + a.h, b.y + b.h);
        const gapBottom = Math.max(a.y, b.y);
        const y = (a.y + a.h + b.y) / 2;
        connectors.push(
          `<rect x="${left + 10}" y="${y - 3}" width="${right - left - 20}" height="6" rx="3" fill="${unlocked ? 'rgba(240,180,92,.18)' : 'rgba(132,184,255,.16)'}" stroke="${unlocked ? '#d9a45b' : '#84b8ff'}" stroke-width="1"/>`,
        );
      }
      frames.push(`<g class="relay-bank-frame ${unlocked ? 'is-unlocked' : ''}">
        <rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" rx="18" fill="rgba(132,184,255,.035)" stroke="${unlocked ? '#d9a45b' : '#84b8ff'}" stroke-width="${unlocked ? 2 : 1.6}" stroke-dasharray="${unlocked ? '7 5' : 'none'}" opacity="0.82"/>
        ${connectors.join('')}
        <text x="${left + 12}" y="${top - 8}" fill="${unlocked ? '#b98543' : '#5c8ec9'}" font-family="var(--mono), monospace" font-size="9" letter-spacing="0.06em">${relay.id.slice(-4).toUpperCase()} · ${auxes.length + 1} 组${unlocked ? ' · 已展开' : ''}</text>
      </g>`);
    }
    return frames.join('');
  }

  boardFurniture() {
    const active = this.sim?.active;
    return `
      <g class="board-meta" pointer-events="none">
        <text x="32" y="43" class="board-kicker">PHYSICS LAB · CIRCUIT SHEET</text>
        <text x="32" y="60" class="board-sub">2D 电路图 / GRID 20</text>
        <g transform="translate(${BOARD.w - 206} 40)">
          <circle cx="7" cy="5" r="3.5" fill="${active ? '#179a8e' : '#a49a86'}"/>
          <text x="18" y="9" class="board-status">${active ? 'LIVE CIRCUIT' : 'AWAITING CLOSURE'}</text>
        </g>
        <text x="${BOARD.w - 32}" y="${BOARD.h - 26}" text-anchor="end" class="board-watermark">ELECTRICITY · 01</text>
        <path d="M 28 ${BOARD.h - 44} L 28 ${BOARD.h - 32} L 40 ${BOARD.h - 32}" fill="none" stroke="#b9ad94" stroke-width="1.2"/>
      </g>`;
  }

  selectionMarkup(comp) {
    const b = componentBounds(comp);
    const m = 10;
    const x = b.x - m;
    const y = b.y - m;
    const w = b.w + m * 2;
    const h = b.h + m * 2;
    return `
      <g class="selection" pointer-events="none">
        <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="rgba(18,154,145,0.025)" stroke="${ACCENT}" stroke-width="1.3" stroke-dasharray="5 5"/>
        <path d="M ${x + 1} ${y + 9} V ${y + 1} H ${x + 9}" fill="none" stroke="${ACCENT}" stroke-width="2"/>
        <path d="M ${x + w - 9} ${y + 1} H ${x + w - 1} V ${y + 9}" fill="none" stroke="${ACCENT}" stroke-width="2"/>
        <path d="M ${x + 1} ${y + h - 9} V ${y + h - 1} H ${x + 9}" fill="none" stroke="${ACCENT}" stroke-width="2"/>
        <path d="M ${x + w - 9} ${y + h - 1} H ${x + w - 1} V ${y + h - 9}" fill="none" stroke="${ACCENT}" stroke-width="2"/>
      </g>`;
  }

  groupSelectionMarkup(comps) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const comp of comps) {
      const b = componentBounds(comp);
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.w);
      maxY = Math.max(maxY, b.y + b.h);
    }
    const m = 12;
    const x = minX - m;
    const y = minY - m;
    const w = maxX - minX + m * 2;
    const h = maxY - minY + m * 2;
    const label = `${comps.length} 个元件 · 拖动整体移动`;
    const labelW = Math.max(132, label.length * 9.2 + 18);
    const labelY = Math.max(18, y - 19);
    return `
      <g class="selection selection-group" pointer-events="none">
        <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="rgba(18,154,145,0.035)" stroke="${ACCENT}" stroke-width="1.4" stroke-dasharray="6 5"/>
        <g transform="translate(${x} ${labelY})">
          <rect x="0" y="-15" width="${labelW}" height="19" rx="5" fill="rgba(18,154,145,0.94)"/>
          <text x="9" y="-2" class="group-selection-label">${label}</text>
        </g>
      </g>`;
  }

  previewGeometry() {
    if (!this.pending) return null;
    const comp = this.state.components.find((c) => c.id === this.pending.c);
    if (!comp) return null;
    const start = terminalPoint(comp, this.pending.t);
    if (!start) return null;
    const via = (this.pending.via || []).map((p) => ({ x: p.x, y: p.y }));
    const end = this.hoverPoint || start;
    const raw = [start, ...via, end];
    const path = roundedPath(orthogonalizePoints(raw), WIRE_RADIUS);
    return { path, start, end, via };
  }

  previewMarkup() {
    const geo = this.previewGeometry();
    if (!geo) return '';
    return `<g class="wire-preview" pointer-events="none">
      <path d="${geo.path}" fill="none" stroke="#129a91" stroke-width="2" stroke-dasharray="5 5" opacity="0.85"/>
      ${geo.via
        .map(
          (p, i) =>
            `<g class="preview-waypoint"><rect x="${p.x - 4}" y="${p.y - 4}" width="8" height="8" rx="2" fill="#f0b45c" stroke="#8a5b16" stroke-width="1.2"/><text x="${p.x + 8}" y="${p.y - 7}">${i + 1}</text></g>`,
        )
        .join('')}
      <circle cx="${geo.end.x}" cy="${geo.end.y}" r="4" fill="#129a91" opacity="0.85"/>
    </g>`;
  }

  wireMarkup(wire, selected) {
    const a = this.state.components.find((c) => c.id === wire.a.c);
    const b = this.state.components.find((c) => c.id === wire.b.c);
    if (!a || !b) return '';
    const path = this.wirePath(wire);
    if (!path) return '';
    const sel = selected?.kind === 'wire' && selected.id === wire.id;
    const active = !!this.sim?.active;
    const flow = this.wireFlow(wire);
    const duration = this.flowDuration(flow.magnitude);
    const direction = flow.sign < 0 ? 'reverse' : 'normal';
    return `<g class="wire ${sel ? 'is-selected' : ''} ${flow.magnitude <= 0.002 ? 'is-zero' : ''}" data-wire="${wire.id}" data-a="${wire.a.c}" data-b="${wire.b.c}">
      <path d="${path}" class="wire-halo" fill="none" stroke="#fffdf7" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="${path}" class="wire-base" fill="none" stroke="${sel ? ACCENT : '#33414d'}" stroke-width="${sel ? 3.8 : 3}" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="${path}" class="wire-flow" fill="none" stroke="#ffb43c" stroke-width="5.4" stroke-linecap="round" stroke-linejoin="round" opacity="${active ? 0.95 : 0}" style="--flow-duration:${duration}s; --flow-direction:${direction}"/>
    </g>`;
  }

  flowSpeed(magnitude = null) {
    const i = Math.abs(magnitude == null ? this.sim?.mainCurrent || 0 : magnitude);
    const factor = i < 0.002 ? 0.35 : Math.min(2.2, 0.35 + i * 2.24);
    return 100 * factor;
  }

  flowDuration(magnitude = null) {
    // The dashed stroke advances one 42-unit spacing per animation cycle.
    return 42 / this.flowSpeed(magnitude);
  }

  wireFlow(wire) {
    if (!this.sim?.active) return { sign: 1, magnitude: 0 };
    const ends = [
      { c: wire.a.c, t: wire.a.t, pathEnd: 'a' },
      { c: wire.b.c, t: wire.b.t, pathEnd: 'b' },
    ];
    let weighted = 0;
    let magnitude = 0;
    let firstSign = 0;
    for (const end of ends) {
      const comp = this.state.components.find((c) => c.id === end.c);
      if (!comp) continue;
      if (['battery', 'acSource', 'relay', 'npn', 'pnp', 'mosfet', 'scr'].includes(comp.type)) continue;
      const d = this.sim.byId?.[comp.id];
      if (!d) continue;
      let current = d.i;
      let roleA = 'a';
      let roleB = 'b';
      if (comp.type === 'transformer') {
        if (end.t === 'p1' || end.t === 'p2') {
          current = d.ip;
          roleA = 'p1';
          roleB = 'p2';
        } else if (end.t === 's1' || end.t === 's2') {
          current = d.is;
          roleA = 's1';
          roleB = 's2';
        } else continue;
      } else {
        const terminalIds = getTerminals(comp).map((t) => t.id);
        if (!terminalIds.includes('a') || !terminalIds.includes('b')) continue;
      }
      if (!Number.isFinite(current)) continue;
      let factor = 0;
      if (end.pathEnd === 'a') factor = end.t === roleA ? -1 : end.t === roleB ? 1 : 0;
      else factor = end.t === roleA ? 1 : end.t === roleB ? -1 : 0;
      if (!factor) continue;
      const contribution = current * factor;
      if (!Number.isFinite(contribution)) continue;
      weighted += contribution;
      if (!firstSign && Math.abs(contribution) > 0.0005) firstSign = Math.sign(contribution);
      magnitude = Math.max(magnitude, Math.abs(current));
    }
    const fallback = Math.abs(this.sim.mainCurrent || 0);
    if (magnitude < 0.0005) magnitude = fallback;
    const sign = Math.sign(weighted) || firstSign || 1;
    return { sign, magnitude };
  }

  wirePath(wire) {
    const a = this.state.components.find((c) => c.id === wire.a.c);
    const b = this.state.components.find((c) => c.id === wire.b.c);
    if (!a || !b) return null;
    const p0 = terminalPoint(a, wire.a.t);
    const p1 = terminalPoint(b, wire.b.t);
    if (!p0 || !p1) return null;
    const n0 = terminalNormal(a, wire.a.t);
    const n1 = terminalNormal(b, wire.b.t);
    const q0 = { x: p0.x + n0.x * 26, y: p0.y + n0.y * 26 };
    const q1 = { x: p1.x + n1.x * 26, y: p1.y + n1.y * 26 };
    let points;
    if (Array.isArray(wire.via) && wire.via.length) {
      points = [p0, q0, ...wire.via.map((v) => ({ x: v.x, y: v.y })), q1, p1];
    } else if (a.id === b.id) {
      // A deliberate short across the same component routes around the body.
      if (Math.abs(n0.x) > 0.5 && Math.abs(n1.x) > 0.5) {
        const yOuter = Math.min(p0.y, p1.y, a.y - (TYPES[a.type].h || 80) / 2) - 56;
        points = [p0, q0, { x: q0.x, y: yOuter }, { x: q1.x, y: yOuter }, q1, p1];
      } else {
        const xOuter = Math.max(p0.x, p1.x, a.x + (TYPES[a.type].w || 100) / 2) + 56;
        points = [p0, q0, { x: xOuter, y: q0.y }, { x: xOuter, y: q1.y }, q1, p1];
      }
    } else {
      points = [p0, q0];
      const dx = q1.x - q0.x;
      const dy = q1.y - q0.y;
      if (Math.abs(dx) > 1.5 && Math.abs(dy) > 1.5) {
        const horizontalFirst = Math.abs(n0.x) > 0.5 && Math.abs(n1.x) > 0.5;
        if (horizontalFirst) {
          const left = Math.sign(n0.x) < 0 && Math.sign(n1.x) < 0;
          const right = Math.sign(n0.x) > 0 && Math.sign(n1.x) > 0;
          const mx = left
            ? Math.min(q0.x, q1.x) - 16
            : right
              ? Math.max(q0.x, q1.x) + 16
              : (q0.x + q1.x) / 2;
          points.push({ x: mx, y: q0.y }, { x: mx, y: q1.y });
        } else {
          const up = Math.sign(n0.y) < 0 && Math.sign(n1.y) < 0;
          const down = Math.sign(n0.y) > 0 && Math.sign(n1.y) > 0;
          const my = up
            ? Math.min(q0.y, q1.y) - 16
            : down
              ? Math.max(q0.y, q1.y) + 16
              : (q0.y + q1.y) / 2;
          points.push({ x: q0.x, y: my }, { x: q1.x, y: my });
        }
      }
      points.push(q1, p1);
    }
    return roundedPath(orthogonalizePoints(points), WIRE_RADIUS);
  }

  componentMarkup(comp, selected) {
    const def = TYPES[comp.type];
    const sel = selectionHasComponent(selected, comp.id);
    const terminalMarkup = getTerminals(comp)
      .map((t) => {
        const pending = this.pending?.c === comp.id && this.pending?.t === t.id;
        return `<g class="terminal ${pending ? 'is-pending' : ''}" data-comp="${comp.id}" data-term="${t.id}" transform="translate(${t.x} ${t.y})" aria-label="接线柱 ${t.id}">
          <circle class="terminal-hit" r="11" fill="transparent"/>
          <circle class="terminal-ring" r="5.4" fill="${PAPER}" stroke="${INK}" stroke-width="1.7"/>
          <circle class="terminal-core" r="2.1" fill="${pending ? ACCENT : INK}"/>
          ${t.sym ? `<text x="0" y="-10" text-anchor="middle" class="terminal-sym">${t.sym}</text>` : ''}
        </g>`;
      })
      .join('');
    return `<g class="component type-${comp.type} ${sel ? 'is-selected' : ''} ${comp.props?.damaged ? 'is-damaged' : ''}" data-comp="${comp.id}" transform="translate(${comp.x} ${comp.y}) rotate(${comp.rot})">
      <rect class="comp-hit" x="${-def.w / 2 - 8}" y="${-def.h / 2 - 8}" width="${def.w + 16}" height="${def.h + 16}" rx="14" fill="transparent"/>
      <g class="comp-symbol">
        ${this.symbolMarkup(comp)}
      </g>
      ${comp.props?.damaged ? this.damageMarkup(comp) : ''}
      ${terminalMarkup}
    </g>`;
  }

  damageMarkup(comp) {
    const def = TYPES[comp.type];
    const top = -def.h / 2 - 6;
    return `<g class="damage-fire" pointer-events="none">
      <ellipse cx="0" cy="${top + 17}" rx="26" ry="12" fill="rgba(255, 92, 38, 0.18)">
        <animate attributeName="rx" values="22;30;22" dur="0.55s" repeatCount="indefinite"/>
        <animate attributeName="opacity" values="0.45;0.9;0.45" dur="0.35s" repeatCount="indefinite"/>
      </ellipse>
      <path class="damage-flame damage-flame-a" d="M -12 ${top + 16} C -18 ${top + 4}, -5 ${top - 3}, -7 ${top - 14} C 2 ${top - 4}, 7 ${top - 2}, 12 ${top + 16} Z" fill="#ff6a3d" stroke="#b43e22" stroke-width="1"/>
      <path class="damage-flame damage-flame-b" d="M -3 ${top + 15} C -8 ${top + 5}, 1 ${top - 2}, 3 ${top - 18} C 11 ${top - 5}, 13 ${top + 3}, 10 ${top + 15} Z" fill="#ffd36b" stroke="#c27620" stroke-width="0.8"/>
      <circle class="damage-smoke" cx="-14" cy="${top - 12}" r="4" fill="rgba(93, 97, 100, 0.55)">
        <animate attributeName="cy" values="${top - 8};${top - 30}" dur="1.4s" repeatCount="indefinite"/>
        <animate attributeName="opacity" values="0.55;0" dur="1.4s" repeatCount="indefinite"/>
      </circle>
      <circle class="damage-smoke" cx="8" cy="${top - 5}" r="3" fill="rgba(93, 97, 100, 0.45)">
        <animate attributeName="cy" values="${top - 4};${top - 26}" dur="1.1s" repeatCount="indefinite"/>
        <animate attributeName="opacity" values="0.5;0" dur="1.1s" repeatCount="indefinite"/>
      </circle>
    </g>`;
  }

  symbolMarkup(comp) {
    switch (comp.type) {
      case 'battery':
        return this.batterySymbol(comp);
      case 'acSource':
        return this.acSourceSymbol(comp);
      case 'switch':
        return this.switchSymbol(comp);
      case 'pushButtonNO':
      case 'pushButtonNC':
        return this.pushButtonSymbol(comp);
      case 'pushButton4':
        return this.pushButton4Symbol(comp);
      case 'bulb':
        return this.bulbSymbol(comp);
      case 'rheostat':
        return this.rheostatSymbol(comp);
      case 'ammeter':
        return this.meterSymbol(comp, 'A');
      case 'voltmeter':
        return this.meterSymbol(comp, 'V');
      case 'relay':
        return this.relaySymbol(comp);
      case 'relayAux':
        return this.relayAuxSymbol(comp);
      case 'transformer':
        return this.transformerSymbol(comp);
      case 'bell':
        return this.bellSymbol(comp);
      case 'resistor':
        return this.resistorSymbol(comp);
      case 'capacitor':
        return this.capacitorSymbol(comp);
      case 'motor':
        return this.motorSymbol(comp);
      case 'diode':
        return this.diodeSymbol(comp);
      case 'led':
        return this.ledSymbol(comp);
      case 'npn':
        return this.transistorSymbol(comp, 'npn');
      case 'pnp':
        return this.transistorSymbol(comp, 'pnp');
      case 'mosfet':
        return this.mosfetSymbol(comp);
      case 'scr':
        return this.scrSymbol(comp);
      default:
        return '';
    }
  }

  batterySymbol(comp) {
    const v = Number(comp.props.voltage) || 6;
    // 电池符号：短粗线为负极，长细线为正极；最右侧朝 + 接线柱的是长线
    return `<g>
      <path d="M -70 0 H -24 M 14 0 H 70" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <g stroke="${INK}" fill="none" stroke-linecap="round">
        <path d="M -24 -10 V 10" stroke-width="4.6"/>
        <path d="M -12 -23 V 23" stroke-width="2.1"/>
        <path d="M 2 -10 V 10" stroke-width="4.6"/>
        <path d="M 14 -23 V 23" stroke-width="2.1"/>
      </g>
      <text x="-4" y="-31" text-anchor="middle" class="symbol-value">${formatNum(v, v % 1 ? 1 : 0)} V</text>
      <text x="50" y="-5" text-anchor="middle" class="polarity">+</text>
      <text x="-50" y="-5" text-anchor="middle" class="polarity">−</text>
    </g>`;
  }

  switchSymbol(comp) {
    if (comp.props.switchType === 'spdt') {
      const toNc = comp.props.position === 'nc';
      return `<g>
        <path d="M -74 0 H -26 M 24 -30 H 74 M 24 30 H 74" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>
        <circle cx="-26" cy="0" r="4.2" fill="${PAPER}" stroke="${INK}" stroke-width="2"/>
        <circle cx="24" cy="-30" r="4.2" fill="${PAPER}" stroke="${INK}" stroke-width="2"/>
        <circle cx="24" cy="30" r="4.2" fill="${PAPER}" stroke="${INK}" stroke-width="2"/>
        <path d="M -22 ${toNc ? 2 : -2} L 20 ${toNc ? 26 : -26}" stroke="${INK}" stroke-width="4.6" stroke-linecap="round"/>
        <circle cx="20" cy="${toNc ? 26 : -26}" r="4" fill="#f0b45c" stroke="${INK}" stroke-width="1.5"/>
        <text x="-7" y="18" text-anchor="middle" class="symbol-note">单刀双掷</text>
      </g>`;
    }
    const closed = !!comp.props.closed;
    return `<g>
      <path d="M -62 0 H -24 M 24 0 H 62" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <circle cx="-24" cy="0" r="4.2" fill="${PAPER}" stroke="${INK}" stroke-width="2"/>
      <circle cx="24" cy="0" r="4.2" fill="${PAPER}" stroke="${INK}" stroke-width="2"/>
      <path d="M -21 -2 L 21 -2" stroke="${INK}" stroke-width="5.2" stroke-linecap="round" opacity="${closed ? 1 : 0}"/>
      <g class="switch-open" opacity="${closed ? 0 : 1}">
        <path d="M -21 -2 L 9 -32" stroke="${INK}" stroke-width="4.6" stroke-linecap="round"/>
        <circle cx="9" cy="-32" r="4" fill="#f0b45c" stroke="${INK}" stroke-width="1.5"/>
      </g>
      <text x="0" y="19" text-anchor="middle" class="symbol-note">单刀单掷</text>
    </g>`;
  }

  bulbSymbol(comp) {
    return `<g>
      <path d="M -48 0 H -31 M 31 0 H 48" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <circle class="bulb-glow" cx="0" cy="0" r="43" fill="url(#bulbGlow)" opacity="0"/>
      <circle class="bulb-body" cx="0" cy="0" r="30" fill="${PAPER}" stroke="${INK}" stroke-width="2.6"/>
      <path d="M -18.5 -18.5 L 18.5 18.5 M 18.5 -18.5 L -18.5 18.5" stroke="${INK}" stroke-width="2.3" stroke-linecap="round"/>
      <circle cx="0" cy="0" r="30" fill="none" stroke="#e6b84e" stroke-width="1" opacity="0.5"/>
    </g>`;
  }

  acSourceSymbol(comp) {
    const frequency = Number(comp.props.frequency) || 2;
    return `<g>
      <path d="M -70 0 H -34 M 34 0 H 70" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>
      <circle cx="0" cy="0" r="34" fill="${PAPER}" stroke="${INK}" stroke-width="2.6"/>
      <path d="M -20 0 C -14 -18, -8 -18, -2 0 S 10 18, 16 0" fill="none" stroke="#1c9bcd" stroke-width="2.8" stroke-linecap="round"/>
      <text x="0" y="-43" text-anchor="middle" class="symbol-note">~ ${formatNum(frequency, 1)} Hz</text>
      <text x="0" y="52" text-anchor="middle" class="symbol-note">AC</text>
    </g>`;
  }

  pushButtonSymbol(comp) {
    const nc = comp.type === 'pushButtonNC';
    return `<g class="push-button-symbol ${comp.props.pressed ? 'is-pressed' : ''}">
      <circle class="pb-press-hit" cx="0" cy="-34" r="30" fill="transparent" pointer-events="all"/>
      <circle class="pb-press-ring" cx="0" cy="-34" r="22" fill="none" stroke="#ffb43c" stroke-width="2" opacity="0"/>
      <path d="M -60 0 H -24 M 24 0 H 60" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>
      <circle cx="-24" cy="0" r="3.2" fill="${INK}"/>
      <circle cx="24" cy="0" r="3.2" fill="${INK}"/>
      <path class="pb-lever pb-moving-lever" d="M -22 0 H 22" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>
      <path class="pb-stem" d="M 0 -16 V -28" stroke="${INK}" stroke-width="2.2"/>
      <rect class="pb-cap" x="-15" y="-40" width="30" height="11" rx="4" fill="${PAPER}" stroke="${INK}" stroke-width="1.7"/>
      <text x="0" y="-48" text-anchor="middle" class="symbol-note">${nc ? 'NC' : 'NO'}</text>
    </g>`;
  }

  pushButton4Symbol(comp) {
    const contact = (y, label, prefix) => `
      <path d="M -82 ${y} H -32 M 32 ${y} H 82" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>
      <circle cx="-32" cy="${y}" r="3.2" fill="${INK}"/>
      <circle cx="32" cy="${y}" r="3.2" fill="${INK}"/>
      <path class="pb-lever pb-moving-lever pb-${prefix}-lever" d="M -30 ${y} H 30" stroke="${INK}" stroke-width="2.8" stroke-linecap="round"/>
      <text x="0" y="${y - 21}" text-anchor="middle" class="symbol-note">${label}</text>`;
    return `<g class="push-button-symbol push-button4-symbol ${comp.props.pressed ? 'is-pressed' : ''}">
      <circle class="pb-press-hit" cx="0" cy="-58" r="32" fill="transparent" pointer-events="all"/>
      <circle class="pb-press-ring" cx="0" cy="-58" r="25" fill="none" stroke="#ffb43c" stroke-width="2" opacity="0"/>
      <rect x="-72" y="-51" width="144" height="102" rx="12" fill="none" stroke="${INK}" stroke-width="1.4" stroke-dasharray="4 5" opacity="0.65"/>
      ${contact(-30, 'NO', 'no')}
      ${contact(30, 'NC', 'nc')}
      <path class="pb-stem" d="M 0 -48 V -58" stroke="${INK}" stroke-width="2.2"/>
      <rect class="pb-cap" x="-17" y="-69" width="34" height="11" rx="4" fill="${PAPER}" stroke="${INK}" stroke-width="1.7"/>
      <text x="0" y="-76" text-anchor="middle" class="symbol-note">PUSH</text>
    </g>`;
  }

  transformerSymbol(comp) {
    const ratio = Math.max(0.1, Math.min(20, Number(comp.props.ratio) || 2));
    return `<g>
      <path d="M -92 -30 H -52 M -92 30 H -52 M 52 -30 H 92 M 52 30 H 92" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M -30 -30 A 11 11 0 0 1 -30 -8 A 11 11 0 0 1 -30 14 A 11 11 0 0 1 -30 30" fill="none" stroke="#b47937" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M 30 -30 A 11 11 0 0 0 30 -8 A 11 11 0 0 0 30 14 A 11 11 0 0 0 30 30" fill="none" stroke="#b47937" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M -52 -30 H -30 M -52 30 H -30 M 52 -30 H 30 M 52 30 H 30" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M -5 -42 V 42 M 5 -42 V 42" stroke="#6e7d84" stroke-width="2.6"/>
      <circle cx="-30" cy="-30" r="3.6" fill="${ACCENT}"/>
      <circle cx="30" cy="-30" r="3.6" fill="${ACCENT}"/>
      <text x="-30" y="-50" text-anchor="middle" class="symbol-note">N₁</text>
      <text x="30" y="-50" text-anchor="middle" class="symbol-note">N₂</text>
      <text x="0" y="61" text-anchor="middle" class="symbol-note">N₂ / N₁ = ${formatNum(ratio, 1)}</text>
    </g>`;
  }

  rheostatSymbol(comp) {
    const max = Math.max(Number(comp.props.maxR) || 20, 1);
    const val = Math.max(0, Math.min(max, Number(comp.props.value) || 0));
    const sx = -32 + (val / max) * 64;
    return `<g>
      <path d="M -76 0 H -44 M 44 0 H 76" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <rect x="-44" y="-16" width="88" height="32" rx="5" fill="${PAPER}" stroke="${INK}" stroke-width="2.4"/>
      <path d="M -34 8 L -26 -8 L -18 8 L -10 -8 L -2 8 L 6 -8 L 14 8 L 22 -8 L 30 8 L 38 -8" fill="none" stroke="#6e7d84" stroke-width="1.35" stroke-linejoin="round"/>
      <path d="M -30 -26 L 30 -4" stroke="#b47937" stroke-width="2.2" marker-end="url(#wireArrow)" opacity="0.9"/>
      <g class="rheostat-slider">
        <path d="M ${sx} -16 V -34" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>
        <rect x="${sx - 8}" y="-40" width="16" height="8" rx="3" fill="#f0b45c" stroke="${INK}" stroke-width="1.4"/>
      </g>
      <text x="0" y="30" text-anchor="middle" class="symbol-note">${formatNum(val, 0)} Ω / ${formatNum(max, 0)} Ω</text>
      <text x="0" y="-48" text-anchor="middle" class="symbol-note">0 — ${formatNum(max, 0)} Ω</text>
    </g>`;
  }

  meterSymbol(comp, letter) {
    const range = Number(comp.props.range) || (letter === 'A' ? 0.6 : 3);
    return `<g>
      <path d="M -53 0 H -31 M 31 0 H 53" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <circle cx="0" cy="0" r="31" fill="${PAPER}" stroke="${INK}" stroke-width="2.6"/>
      <circle cx="0" cy="0" r="26" fill="none" stroke="${letter === 'A' ? '#77c7e8' : '#a596ef'}" stroke-width="1" opacity="0.7"/>
      <text x="0" y="8" text-anchor="middle" class="meter-letter">${letter}</text>
      <text x="0" y="22" text-anchor="middle" class="symbol-note">${range} ${letter === 'A' ? 'A' : 'V'} DC</text>
      <text x="-21" y="-14" text-anchor="middle" class="polarity">+</text>
      <text x="21" y="-14" text-anchor="middle" class="polarity">−</text>
    </g>`;
  }

  relayAuxSymbol(comp) {
    const label = comp.props.relayId ? comp.props.relayId.slice(-4).toUpperCase() : 'AUX';
    return `<g>
      <rect x="-80" y="-62" width="160" height="124" rx="12" fill="none" stroke="${INK}" stroke-width="1.5" stroke-dasharray="4 4" opacity="0.7"/>
      <path d="M -88 0 H -60 M 60 -42 H 88 M 60 42 H 88" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>
      <circle cx="-60" cy="0" r="3" fill="${INK}"/>
      <circle cx="60" cy="-42" r="3" fill="${INK}"/>
      <circle cx="60" cy="42" r="3" fill="${INK}"/>
      <path class="aux-path aux-path-nc" d="M -60 0 L 60 42" fill="none" stroke="${INK}" stroke-width="2.8" stroke-linecap="round"/>
      <path class="aux-path aux-path-no" d="M -60 0 L 60 -42" fill="none" stroke="${INK}" stroke-width="2.8" stroke-linecap="round"/>
      <text x="0" y="-42" text-anchor="middle" class="symbol-note">${label}</text>
      <text x="0" y="70" text-anchor="middle" class="symbol-note">AUX</text>
    </g>`;
  }

  relaySymbol(comp) {
    return `<g>
      <rect x="-90" y="-64" width="180" height="126" rx="12" fill="rgba(100,168,233,0.045)" stroke="#8aa7bc" stroke-width="1.2" stroke-dasharray="5 4"/>
      <path d="M -104 -38 H -58 M 58 -38 H 104 M 58 0 H 104" stroke="${INK}" stroke-width="2.3" fill="none"/>
      <g class="relay-contact">
        <circle cx="-46" cy="-38" r="4" fill="${PAPER}" stroke="${INK}" stroke-width="1.8"/>
        <circle cx="52" cy="-38" r="4" fill="${PAPER}" stroke="${INK}" stroke-width="1.8"/>
        <circle cx="52" cy="0" r="4" fill="${PAPER}" stroke="${INK}" stroke-width="1.8"/>
        <path class="contact-lever to-no" d="M -43 -40 L 49 -40" stroke="${INK}" stroke-width="4.2" stroke-linecap="round"/>
        <path class="contact-lever to-nc" d="M -43 -36 L 49 0" stroke="${INK}" stroke-width="4.2" stroke-linecap="round"/>
      </g>
      <g class="relay-coil">
        <path d="M -104 38 H -52 M 52 38 H 104" stroke="${INK}" stroke-width="2.3" fill="none"/>
        <rect x="-52" y="25" width="104" height="26" rx="3" fill="${PAPER}" stroke="${INK}" stroke-width="2.1"/>
        <path d="M -40 27 V 49 M -28 27 V 49 M -16 27 V 49 M -4 27 V 49 M 8 27 V 49 M 20 27 V 49 M 32 27 V 49 M 44 27 V 49" stroke="#7a8790" stroke-width="1.2"/>
        <path d="M 0 25 V -4" stroke="${INK}" stroke-width="1.6" stroke-dasharray="3 3"/>
        <path d="M -6 -4 H 6" stroke="${INK}" stroke-width="2"/>
        <text x="0" y="19" text-anchor="middle" class="symbol-note">线圈 C · SPDT</text>
      </g>
    </g>`;
  }

  bellSymbol(comp) {
    return `<g>
      <path d="M -58 0 H -29 M 29 0 H 58" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <path d="M -27 18 H 27" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>
      <path d="M -24 16 V 2 Q -23 -25 0 -30 Q 23 -25 24 2 V 16" fill="${PAPER}" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="M -20 4 Q 0 -8 20 4" fill="none" stroke="#b9ad94" stroke-width="1.2"/>
      <circle cx="0" cy="12" r="5.5" fill="#e9b54e" stroke="${INK}" stroke-width="1.8"/>
      <path d="M 0 17 V 24" stroke="${INK}" stroke-width="2"/>
      <g class="bell-wave" fill="none" stroke="#e5a43c" stroke-width="2" stroke-linecap="round">
        <path d="M 34 -10 Q 42 -1 34 8"/>
        <path d="M 43 -20 Q 55 -1 43 18"/>
      </g>
      <text x="0" y="-40" text-anchor="middle" class="symbol-note">电铃</text>
    </g>`;
  }

  capacitorSymbol(comp) {
    return `<g>
      <path d="M -56 0 H -13 M 13 0 H 56" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M -13 -25 V 25 M 13 -25 V 25" stroke="${INK}" stroke-width="4.6" stroke-linecap="round"/>
      <text x="0" y="-35" text-anchor="middle" class="symbol-note">${formatNum(Number(comp.props.capacitance) || 1000, 0)} µF</text>
    </g>`;
  }

  resistorSymbol(comp) {
    const r = Number(comp.props.resistance) || 10;
    return `<g>
      <path d="M -56 0 H -38 M 38 0 H 56" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <rect x="-38" y="-18" width="76" height="36" rx="4" fill="${PAPER}" stroke="${INK}" stroke-width="2.4"/>
      <path d="M -24 0 H -16 L -12 -10 L -4 10 L 4 -10 L 12 10 L 16 0 H 24" fill="none" stroke="#a87336" stroke-width="1.5" stroke-linejoin="round"/>
      <text x="0" y="-25" text-anchor="middle" class="symbol-note">R</text>
      <text x="0" y="32" text-anchor="middle" class="symbol-value">${formatNum(r, r % 1 ? 1 : 0)} Ω</text>
    </g>`;
  }

  motorSymbol(comp) {
    return `<g>
      <path d="M -58 0 H -36 M 36 0 H 58" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <circle cx="0" cy="0" r="35" fill="${PAPER}" stroke="${INK}" stroke-width="2.5"/>
      <circle cx="0" cy="0" r="29" fill="none" stroke="#6fd1ff" stroke-width="1" opacity="0.55"/>
      <g class="motor-rotor">
        <path d="M 0 -24 V 24 M -24 0 H 24 M -17 -17 L 17 17 M 17 -17 L -17 17" stroke="#4d899f" stroke-width="2.2" stroke-linecap="round" opacity="0.72"/>
      </g>
      <circle cx="0" cy="0" r="7" fill="#6fd1ff" stroke="${INK}" stroke-width="1.5"/>
      <text x="0" y="25" text-anchor="middle" class="symbol-note">M</text>
    </g>`;
  }

  diodeSymbol(comp) {
    return `<g>
      <path d="M -50 0 H -18 M 18 0 H 50" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <path d="M -18 -21 L 18 0 L -18 21 Z" fill="rgba(143,168,255,0.16)" stroke="${INK}" stroke-width="2.3" stroke-linejoin="round"/>
      <path d="M 18 -23 V 23" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>
      <text x="0" y="-31" text-anchor="middle" class="symbol-note">二极管</text>
    </g>`;
  }

  ledSymbol(comp) {
    const color = comp.props.color || '#ff5b4d';
    return `<g>
      <circle class="led-glow" cx="0" cy="0" r="39" fill="${color}" opacity="0"/>
      <path d="M -54 0 H -20 M 20 0 H 54" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <path d="M -20 -22 L 20 0 L -20 22 Z" fill="${color}" fill-opacity="0.22" stroke="${INK}" stroke-width="2.3" stroke-linejoin="round"/>
      <path d="M 20 -24 V 24" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>
      <g class="led-arrows" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round">
        <path d="M 3 -31 L 15 -43 M 15 -43 H 7 M 15 -43 V -35"/>
        <path d="M 17 -27 L 29 -39 M 29 -39 H 21 M 29 -39 V -31"/>
      </g>
      <text x="0" y="-50" text-anchor="middle" class="symbol-note">LED</text>
    </g>`;
  }

  transistorSymbol(comp, kind) {
    const isPnp = kind === 'pnp';
    const topLabel = isPnp ? 'E' : 'C';
    const bottomLabel = isPnp ? 'C' : 'E';
    const arrow = isPnp ? 'M 24 -33 L 40 -39 L 32 -50' : 'M 24 33 L 38 43 L 42 29';
    return `<g>
      <circle cx="0" cy="0" r="37" fill="${PAPER}" stroke="${INK}" stroke-width="2.4"/>
      <path d="M -66 0 H -25" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M -25 -22 V 22" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>
      <path d="M -25 -9 L 7 -18 L 42 -32 V -60" stroke="${INK}" stroke-width="2.4" fill="none" stroke-linejoin="round"/>
      <path d="M -25 9 L 7 18 L 42 32 V 60" stroke="${INK}" stroke-width="2.4" fill="none" stroke-linejoin="round"/>
      <path d="${arrow}" fill="${INK}" stroke="none"/>
      <text x="4" y="4" text-anchor="middle" class="symbol-note">${isPnp ? 'PNP' : 'NPN'}</text>
    </g>`;
  }

  mosfetSymbol(comp) {
    return `<g>
      <circle cx="0" cy="0" r="37" fill="${PAPER}" stroke="${INK}" stroke-width="2.4"/>
      <path d="M -66 0 H -34" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M -34 -23 V 23" stroke="${INK}" stroke-width="2.8" stroke-linecap="round"/>
      <path d="M -24 -24 V -3 M -24 3 V 24" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>
      <path d="M -14 -25 V -5 M -14 5 V 25" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>
      <path d="M 42 -60 V -18 H -14 M 42 60 V 18 H -14" stroke="${INK}" stroke-width="2.4" fill="none" stroke-linejoin="round"/>
      <path d="M 5 18 L 20 10 L 20 26 Z" fill="${INK}"/>
      <text x="8" y="4" text-anchor="middle" class="symbol-note">N-MOS</text>
    </g>`;
  }

  scrSymbol(comp) {
    return `<g>
      <circle cx="0" cy="0" r="37" fill="${PAPER}" stroke="${INK}" stroke-width="2.4"/>
      <path d="M 42 -60 V -27 M 42 27 V 60" stroke="${INK}" stroke-width="2.5" fill="none"/>
      <path d="M 19 -24 H 65 L 42 11 Z" fill="rgba(199,156,255,0.15)" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M 19 11 H 65" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>
      <path d="M -66 0 H -18 L 22 11" stroke="${INK}" stroke-width="2.2" fill="none" stroke-linejoin="round"/>
      <text x="39" y="-2" text-anchor="middle" class="symbol-note">SCR</text>
    </g>`;
  }

  labelsMarkup() {
    if (!this.state) return '';
    return this.state.components
      .map((c) => {
        const b = componentBounds(c);
        const d = this.sim?.byId[c.id];
        const value = this.valueLabel(c, d);
        return `<g class="comp-label" data-label="${c.id}" transform="translate(${c.x} ${b.y + b.h + 22})" pointer-events="none">
          <text class="comp-name" text-anchor="middle">${TYPES[c.type].label}</text>
          <text class="comp-value" y="15" text-anchor="middle">${value}</text>
        </g>`;
      })
      .join('');
  }

  valueLabel(comp, d) {
    if (!d) return '待测量';
    if (comp.props?.damaged) return '已烧毁';
    switch (comp.type) {
      case 'battery':
        return `${formatNum(Math.abs(d.u), 2)} V`;
      case 'acSource':
        return `${formatNum(Math.abs(d.u), 2)} V · ${formatNum(comp.props.frequency, 1)} Hz`;
      case 'switch':
        return comp.props.switchType === 'spdt'
          ? `COM → ${comp.props.position === 'nc' ? 'NC' : 'NO'}`
          : comp.props.closed
            ? '闭合'
            : '断开';
      case 'pushButtonNO':
      case 'pushButtonNC':
        return d.pressed ? (d.closed ? '按住 · 导通' : '按住 · 断开') : d.closed ? '常闭 · 导通' : '常开 · 断开';
      case 'pushButton4':
        return d.pressed ? '按住 · NO通/NC断' : '松开 · NO断/NC通';
      case 'bulb':
        return `${formatNum(Math.abs(d.i), 2)} A · ${Math.round((d.brightness || 0) * 100)}%`;
      case 'rheostat':
        return `${formatNum(comp.props.value, 0)} Ω · ${formatNum(Math.abs(d.i), 2)} A`;
      case 'ammeter':
        return `${formatNum(Math.abs(d.reading || 0), 2)} A`;
      case 'voltmeter':
        return `${formatNum(Math.abs(d.reading || 0), 2)} V`;
      case 'relay':
        return d.engaged ? '吸合 · COM→NO' : '释放 · COM→NC';
      case 'transformer':
        return d.ac
          ? `AC · 次级 ${formatNum(Math.abs(d.vs || 0), 1)} V · n=${formatNum(comp.props.ratio, 1)}`
          : `瞬态 · 次级 ${formatNum(Math.abs(d.vs || 0), 1)} V · n=${formatNum(comp.props.ratio, 1)}`;
      case 'bell':
        return d.ringing ? '响铃中' : '待机';
      case 'resistor':
        return `${formatNum(comp.props.resistance, 0)} Ω · ${formatNum(Math.abs(d.i), 2)} A`;
      case 'capacitor':
        return `${formatNum(comp.props.capacitance, 0)} µF · ${formatNum(Math.abs(d.u), 2)} V`;
      case 'relayAux':
        return d.engaged ? '吸合 · COM→NO' : '释放 · COM→NC';
      case 'motor':
        return d.spinning ? `${Math.round(d.rpm || 0)} rpm` : '停转';
      case 'diode':
        return d.on ? `导通 · ${formatNum(Math.abs(d.i), 2)} A` : '截止';
      case 'led':
        return d.on ? `发光 · ${formatNum(Math.abs(d.i), 2)} A` : '截止';
      case 'npn':
      case 'pnp':
        return d.on ? `导通 · Ic ${formatNum(Math.abs(d.ic || 0), 2)} A` : '截止';
      case 'mosfet':
        return d.on ? `导通 · Id ${formatNum(Math.abs(d.id || 0), 2)} A` : '截止';
      case 'scr':
        return d.on ? `导通 · Ia ${formatNum(Math.abs(d.ia || 0), 2)} A` : '关断';
      default:
        return '';
    }
  }

  updateDynamic() {
    if (!this.state) return;
    const live = !!this.sim?.active;
    this.svg.classList.toggle('is-live', live);
    for (const wireEl of this.svg.querySelectorAll('.wire')) {
      const wire = this.state.wires.find((w) => w.id === wireEl.dataset.wire);
      if (!wire) continue;
      const flow = this.wireFlow(wire);
      wireEl.classList.toggle('is-zero', flow.magnitude <= 0.002 || !live);
      const flowEl = wireEl.querySelector('.wire-flow');
      if (!flowEl) continue;
      const duration = this.flowDuration(flow.magnitude);
      const direction = flow.sign < 0 ? 'reverse' : 'normal';
      if (Math.abs((Number(flowEl.dataset.duration) || 0) - duration) > 0.06) {
        flowEl.dataset.duration = String(duration);
        flowEl.style.setProperty('--flow-duration', `${duration}s`);
      }
      if (flowEl.dataset.direction !== direction) {
        flowEl.dataset.direction = direction;
        flowEl.style.setProperty('--flow-direction', direction);
      }
      flowEl.setAttribute('opacity', live && flow.magnitude > 0.002 ? '0.95' : '0');
    }
    for (const c of this.state.components) {
      const g = this.svg.querySelector(`[data-comp="${cssEscape(c.id)}"]`);
      if (!g) continue;
      const d = this.sim?.byId[c.id];
      if (!d) continue;
      if (c.type === 'relay') g.classList.toggle('is-engaged', !!d.engaged);
      if (c.type === 'bell') g.classList.toggle('is-ringing', !!d.ringing);
      if (c.type === 'bulb') {
        const glow = g.querySelector('.bulb-glow');
        if (glow) {
          const bright = Math.max(0, Math.min(1, (d.brightness || 0) / 0.9));
          glow.setAttribute('opacity', (bright * 0.95).toFixed(3));
          const circle = g.querySelector('.bulb-body');
          if (circle) circle.setAttribute('fill', bright > 0.03 ? `rgba(255, 229, 143, ${0.2 + bright * 0.72})` : PAPER);
        }
      }
      if (c.type === 'led') {
        const bright = Math.max(0, Math.min(1.4, (d.brightness || 0) / 1.2));
        const glow = g.querySelector('.led-glow');
        if (glow) glow.setAttribute('opacity', (bright * 0.75).toFixed(3));
        g.classList.toggle('is-on', !!d.on);
      }
      if (c.type === 'motor') g.classList.toggle('is-spinning', !!d.spinning);
      if (['diode', 'npn', 'pnp', 'mosfet', 'scr'].includes(c.type)) {
        g.classList.toggle('is-on', !!d.on);
      }
      if (c.type === 'relayAux') {
        g.classList.toggle('is-engaged', !!d.engaged);
        const no = g.querySelector('.aux-path-no');
        const nc = g.querySelector('.aux-path-nc');
        if (no) no.style.opacity = d.engaged ? '1' : '0';
        if (nc) nc.style.opacity = d.engaged ? '0' : '1';
      }
      if (['pushButtonNO', 'pushButtonNC', 'pushButton4'].includes(c.type)) {
        const pressed = !!c.props.pressed;
        g.classList.toggle('is-pressed', pressed);
        const cap = g.querySelector('.pb-cap');
        const stem = g.querySelector('.pb-stem');
        if (cap) cap.style.transform = pressed ? 'translateY(7px)' : 'translateY(0)';
        if (stem) stem.style.transform = pressed ? 'translateY(7px)' : 'translateY(0)';
        const setLever = (selector, angle) => {
          const lever = g.querySelector(selector);
          if (lever) lever.style.transform = `rotate(${angle}deg)`;
        };
        if (c.type === 'pushButtonNO') {
          setLever('.pb-moving-lever', pressed ? 0 : -18);
        } else if (c.type === 'pushButtonNC') {
          setLever('.pb-moving-lever', pressed ? 18 : 0);
        } else {
          setLever('.pb-no-lever', pressed ? 0 : -18);
          setLever('.pb-nc-lever', pressed ? 18 : 0);
        }
      }
      g.classList.toggle('is-overload', !!d.overload);
      const label = this.svg.querySelector(`[data-label="${cssEscape(c.id)}"] .comp-value`);
      if (label) label.textContent = this.valueLabel(c, d);
    }
    const status = this.svg.querySelector('.board-status');
    if (status) status.textContent = live ? 'LIVE CIRCUIT' : 'AWAITING CLOSURE';
    const dot = this.svg.querySelector('.board-meta circle');
    if (dot) dot.setAttribute('fill', live ? '#179a8e' : '#a49a86');
  }

  bindEvents() {
    this.onSpaceDown = (e) => {
      if (e.code !== 'Space' || e.repeat) return;
      const target = e.target;
      if (target?.closest?.('input, textarea, select, button, a, [contenteditable="true"]')) return;
      this.spaceDown = true;
      e.preventDefault();
    };
    this.onSpaceUp = (e) => {
      if (e.code === 'Space') this.spaceDown = false;
    };
    this.onWindowBlur = () => {
      this.spaceDown = false;
    };
    document.addEventListener('keydown', this.onSpaceDown);
    document.addEventListener('keyup', this.onSpaceUp);
    window.addEventListener('blur', this.onWindowBlur);
    this.svg.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.svg.addEventListener('pointermove', (e) => this.onPointerMove(e));
    this.svg.addEventListener('pointerup', (e) => this.onPointerUp(e));
    this.svg.addEventListener('pointercancel', (e) => this.onPointerUp(e));
    this.svg.addEventListener('pointerleave', () => {
      if (!this.drag) this.hoverPoint = { x: -1000, y: -1000 };
    });
    this.svg.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      this.svg.classList.add('is-dragover');
    });
    this.svg.addEventListener('dragleave', () => this.svg.classList.remove('is-dragover'));
    this.svg.addEventListener('drop', (e) => {
      e.preventDefault();
      this.svg.classList.remove('is-dragover');
      const type = e.dataTransfer.getData('text/x-component');
      if (!TYPES[type]) return;
      const p = this.toBoard(e.clientX, e.clientY);
      this.options.onAddComponent?.(type, this.snap(p.x), this.snap(p.y));
    });
    this.svg.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.pending) {
        this.pending = null;
        this.options.onToast?.('已取消未完成的导线');
        this.options.onHint?.('接线已取消；接线过程中右键可随时丢弃预览');
        this.render();
      }
    });
    this.svg.addEventListener(
      'wheel',
      (e) => {
        if (!this.state || this.drag || this.panDrag) return;
        e.preventDefault();
        if (!e.deltaY) return;
        const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.045 : 0.0015));
        this.zoomBy(clamp(factor, 0.6, 1.7), { clientX: e.clientX, clientY: e.clientY });
      },
      { passive: false },
    );
    this.svg.addEventListener('dblclick', (e) => {
      if (!this.state) return;
      const compEl = e.target.closest?.('.component');
      if (compEl) {
        e.preventDefault();
        this.options.onDoubleClickComponent?.(compEl.dataset.comp);
        return;
      }
      if (e.target.closest?.('.terminal') || e.target.closest?.('[data-wire]')) return;
      this.zoomBy(1.6, { clientX: e.clientX, clientY: e.clientY });
    });
  }

  bindDynamic() {
    // 事件全部委托到 SVG 根节点；这里仅预留动态节点钩子
  }

  onPointerDown(e) {
    if (!this.state) return;
    const target = e.target;
    // 删除模式：直接点击元件或导线删除，不需要先选中；点接线柱也按元件处理
    if (this.mode === 'delete' && e.button === 0) {
      e.preventDefault();
      const compEl = target.closest?.('.component');
      if (compEl) {
        this.options.onDeleteComponent?.(compEl.dataset.comp);
        return;
      }
      const wireEl = target.closest?.('[data-wire]');
      if (wireEl) {
        this.options.onDeleteWire?.(wireEl.dataset.wire);
        return;
      }
      return;
    }
    if (e.button === 2) {
      e.preventDefault();
      if (this.pending) {
        this.pending = null;
        this.options.onToast?.('已取消未完成的导线');
        this.options.onHint?.('接线已取消；接线过程中右键可随时丢弃预览');
        this.render();
      }
      return;
    }
    if (e.button === 1) {
      e.preventDefault();
      this.startPan(e);
      return;
    }
    if (e.button !== 0) return;
    const termEl = target.closest?.('.terminal');
    if (termEl) {
      e.preventDefault();
      e.stopPropagation();
      const c = termEl.dataset.comp;
      const t = termEl.dataset.term;
      this.handleTerminal(c, t);
      return;
    }

    // 正在接线时，点击画布任意位置都是“加一个转角”，而不是取消预览
    if (this.pending) {
      e.preventDefault();
      this.addWaypoint(this.toBoard(e.clientX, e.clientY));
      return;
    }

    const compEl = target.closest?.('[data-comp]');
    if (compEl && compEl.classList.contains('component')) {
      const comp = this.state.components.find((c) => c.id === compEl.dataset.comp);
      if (!comp) return;
      e.preventDefault();
      const selectedIds = selectedComponentIds(this.state.selected);
      const bankIds = this.options.bankIdsFor?.(comp.id) || [];
      const group =
        bankIds.length > 1
          ? bankIds
          : selectedIds.includes(comp.id) && selectedIds.length > 1
            ? selectedIds
            : null;
      if (group) {
        if (bankIds.length > 1) this.options.onSelect?.({ kind: 'multi', ids: bankIds });
        const origins = {};
        for (const id of group) {
          const item = this.state.components.find((c) => c.id === id);
          if (item) origins[id] = { x: item.x, y: item.y };
        }
        const p = this.toBoard(e.clientX, e.clientY);
        this.drag = {
          group,
          origins,
          id: comp.id,
          pointerId: e.pointerId,
          startX: p.x,
          startY: p.y,
          origX: comp.x,
          origY: comp.y,
          moved: false,
        };
      } else {
        this.options.onSelect?.({ kind: 'component', id: comp.id });
        const p = this.toBoard(e.clientX, e.clientY);
        this.drag = {
          id: comp.id,
          pointerId: e.pointerId,
          startX: p.x,
          startY: p.y,
          origX: comp.x,
          origY: comp.y,
          moved: false,
        };
      }
      try {
        this.svg.setPointerCapture(e.pointerId);
      } catch (_) {}
      this.svg.classList.add('is-dragging');
      return;
    }

    const wireEl = target.closest?.('[data-wire]');
    if (wireEl) {
      e.preventDefault();
      this.options.onSelect?.({ kind: 'wire', id: wireEl.dataset.wire });
      return;
    }

    if (this.mode === 'select' && !this.spaceDown && !e.altKey) {
      e.preventDefault();
      this.startMarquee(e);
    } else {
      this.startPan(e);
    }
  }

  startMarquee(e) {
    if (this.marquee) return;
    const p = this.toBoard(e.clientX, e.clientY);
    this.marquee = {
      pointerId: e.pointerId,
      startX: p.x,
      startY: p.y,
      endX: p.x,
      endY: p.y,
      moved: false,
    };
    const overlay = this.svg.querySelector('.overlay-layer');
    if (overlay) {
      const rect = document.createElementNS(NS, 'rect');
      rect.setAttribute('class', 'marquee-rect');
      rect.setAttribute('x', String(p.x));
      rect.setAttribute('y', String(p.y));
      rect.setAttribute('width', '0');
      rect.setAttribute('height', '0');
      rect.setAttribute('rx', '4');
      overlay.appendChild(rect);
    }
    try {
      this.svg.setPointerCapture(e.pointerId);
    } catch (_) {}
    this.svg.classList.add('is-marquee');
    this.options.onHint?.('拖动空白框选多个元件；空格 + 拖动或中键拖动平移画布');
  }

  updateMarquee(e) {
    if (!this.marquee) return;
    const p = this.toBoard(e.clientX, e.clientY);
    this.marquee.endX = p.x;
    this.marquee.endY = p.y;
    if (
      Math.abs(this.marquee.endX - this.marquee.startX) +
        Math.abs(this.marquee.endY - this.marquee.startY) >
      3
    ) {
      this.marquee.moved = true;
    }
    const rect = this.svg.querySelector('.marquee-rect');
    if (!rect) return;
    const x = Math.min(this.marquee.startX, this.marquee.endX);
    const y = Math.min(this.marquee.startY, this.marquee.endY);
    rect.setAttribute('x', String(x));
    rect.setAttribute('y', String(y));
    rect.setAttribute('width', String(Math.abs(this.marquee.endX - this.marquee.startX)));
    rect.setAttribute('height', String(Math.abs(this.marquee.endY - this.marquee.startY)));
  }

  finishMarquee(e) {
    if (!this.marquee) return;
    const marquee = this.marquee;
    this.marquee = null;
    this.svg.classList.remove('is-marquee');
    this.svg.querySelector('.marquee-rect')?.remove();
    try {
      this.svg.releasePointerCapture(e.pointerId);
    } catch (_) {}
    if (!marquee.moved) {
      this.options.onSelect?.(null);
      return;
    }
    const x1 = Math.min(marquee.startX, marquee.endX);
    const x2 = Math.max(marquee.startX, marquee.endX);
    const y1 = Math.min(marquee.startY, marquee.endY);
    const y2 = Math.max(marquee.startY, marquee.endY);
    const ids = this.state.components
      .filter((comp) => {
        const b = componentBounds(comp);
        return b.x < x2 && b.x + b.w > x1 && b.y < y2 && b.y + b.h > y1;
      })
      .map((comp) => comp.id);
    if (ids.length === 0) {
      this.options.onSelect?.(null);
    } else if (ids.length === 1) {
      this.options.onSelect?.({ kind: 'component', id: ids[0] });
    } else {
      this.options.onSelect?.({ kind: 'multi', ids });
      this.options.onHint?.(`已框选 ${ids.length} 个元件 · 拖动任一选中元件可整体移动`);
    }
  }

  onPointerMove(e) {
    const p = this.toBoard(e.clientX, e.clientY);
    this.hoverPoint = p;
    if (this.marquee) {
      this.updateMarquee(e);
      return;
    }
    if (this.panDrag) {
      const dx = e.clientX - this.panDrag.startX;
      const dy = e.clientY - this.panDrag.startY;
      if (Math.abs(dx) + Math.abs(dy) > 2) this.panDrag.moved = true;
      if (this.panDrag.moved) {
        const nextX = this.panDrag.viewX - dx / this.panDrag.scaleX;
        const nextY = this.panDrag.viewY - dy / this.panDrag.scaleY;
        const nx = clamp(nextX, 0, Math.max(0, BOARD.w - this.view.w));
        const ny = clamp(nextY, 0, Math.max(0, BOARD.h - this.view.h));
        if (Math.abs(nx - this.view.x) > 0.01 || Math.abs(ny - this.view.y) > 0.01) {
          this.view.x = nx;
          this.view.y = ny;
          this.applyView();
        }
      }
      return;
    }
    if (this.drag) {
      const comp = this.state.components.find((c) => c.id === this.drag.id);
      if (!comp) return;
      const dx = p.x - this.drag.startX;
      const dy = p.y - this.drag.startY;
      if (Math.abs(dx) + Math.abs(dy) > 2) this.drag.moved = true;
      if (!this.drag.moved) return;
      if (this.drag.group) {
        for (const id of this.drag.group) {
          const item = this.state.components.find((c) => c.id === id);
          const origin = this.drag.origins[id];
          if (!item || !origin) continue;
          item.x = clamp(this.snap(origin.x + dx), 70, BOARD.w - 70);
          item.y = clamp(this.snap(origin.y + dy), 70, BOARD.h - 70);
          this.moveComponentVisual(item);
        }
        this.setSelection(this.state.selected);
        return;
      }
      comp.x = clamp(this.snap(this.drag.origX + dx), 70, BOARD.w - 70);
      comp.y = clamp(this.snap(this.drag.origY + dy), 70, BOARD.h - 70);
      this.moveComponentVisual(comp);
      return;
    }
    if (this.pending) {
      const preview = this.svg.querySelector('.wire-preview');
      if (preview) {
        const geo = this.previewGeometry();
        if (geo) {
          preview.querySelector('path').setAttribute('d', geo.path);
          const dot = preview.querySelector(':scope > circle');
          if (dot) {
            dot.setAttribute('cx', geo.end.x);
            dot.setAttribute('cy', geo.end.y);
          }
        }
      }
    }
  }

  moveComponentVisual(comp) {
    const compEl = this.svg.querySelector(`[data-comp="${cssEscape(comp.id)}"]`);
    if (compEl) {
      compEl.setAttribute('transform', `translate(${comp.x} ${comp.y}) rotate(${comp.rot})`);
    }
    const bounds = componentBounds(comp);
    const label = this.svg.querySelector(`[data-label="${cssEscape(comp.id)}"]`);
    if (label) {
      label.setAttribute('transform', `translate(${comp.x} ${bounds.y + bounds.h + 22})`);
    }
    for (const wireEl of this.svg.querySelectorAll('.wire')) {
      if (wireEl.dataset.a !== comp.id && wireEl.dataset.b !== comp.id) continue;
      const wire = this.state.wires.find((w) => w.id === wireEl.dataset.wire);
      if (!wire) continue;
      const d = this.wirePath(wire);
      if (!d) continue;
      for (const path of wireEl.querySelectorAll('path')) path.setAttribute('d', d);
    }
  }

  onPointerUp(e) {
    if (this.marquee) {
      this.finishMarquee(e);
      return;
    }
    if (this.panDrag) {
      const pan = this.panDrag;
      this.panDrag = null;
      this.svg.classList.remove('is-panning');
      try {
        this.svg.releasePointerCapture(e.pointerId);
      } catch (_) {}
      if (!pan.moved) {
        if (this.pending) {
          this.pending = null;
          this.render();
        }
        this.options.onSelect?.(null);
      }
      return;
    }
    if (!this.drag) return;
    const drag = this.drag;
    const comp = this.state.components.find((c) => c.id === drag.id);
    this.drag = null;
    this.svg.classList.remove('is-dragging');
    try {
      this.svg.releasePointerCapture(e.pointerId);
    } catch (_) {}
    if (!comp) return;
    if (!drag.moved) {
      if (drag.group) {
        this.options.onActivateComponent?.(comp.id);
        return;
      }
      if (comp.type === 'switch') {
        if (comp.props.switchType === 'spdt') {
          comp.props.position = comp.props.position === 'nc' ? 'no' : 'nc';
        } else {
          comp.props.closed = !comp.props.closed;
        }
        this.options.onCommit?.('toggle-switch');
      }
      this.options.onActivateComponent?.(comp.id);
      return;
    }
    if (drag.group) {
      for (const id of drag.group) {
        const item = this.state.components.find((c) => c.id === id);
        if (!item) continue;
        item.x = clamp(this.snap(item.x), 70, BOARD.w - 70);
        item.y = clamp(this.snap(item.y), 70, BOARD.h - 70);
        this.moveComponentVisual(item);
      }
      this.setSelection(this.state.selected);
    } else {
      comp.x = this.snap(comp.x);
      comp.y = this.snap(comp.y);
    }
    this.options.onCommit?.('move');
  }

  handleTerminal(compId, termId) {
    if (this.mode === 'delete') return;
    if (!this.pending) {
      const comp = this.state.components.find((c) => c.id === compId);
      this.pending = { c: compId, t: termId, via: [] };
      if (comp) {
        const start = terminalPoint(comp, termId);
        if (start) this.hoverPoint = start;
      }
      this.options.onHint?.('点击空白处添加转角；点击另一个接线柱完成');
      this.render();
      return;
    }
    if (this.pending.c === compId && this.pending.t === termId) {
      this.pending = null;
      this.render();
      return;
    }
    const a = this.pending;
    const b = { c: compId, t: termId };
    if (a.c === b.c && a.t === b.t) return;
    const exists = this.state.wires.some(
      (w) =>
        (w.a.c === a.c && w.a.t === a.t && w.b.c === b.c && w.b.t === b.t) ||
        (w.b.c === a.c && w.b.t === a.t && w.a.c === b.c && w.a.t === b.t),
    );
    if (exists) {
      this.options.onToast?.('这两个接线柱已经连接');
      return;
    }
    this.pending = null;
    const via = Array.isArray(a.via) && a.via.length ? a.via.map((p) => ({ x: p.x, y: p.y })) : null;
    this.state.wires.push({ id: uid('w'), a: { c: a.c, t: a.t }, b, via });
    this.options.onCommit?.('wire');
  }

  addWaypoint(point) {
    if (!this.pending) return;
    const x = this.snap(point.x);
    const y = this.snap(point.y);
    const comp = this.state.components.find((c) => c.id === this.pending.c);
    const start = comp ? terminalPoint(comp, this.pending.t) : null;
    const last = this.pending.via[this.pending.via.length - 1] || start;
    if (last && Math.hypot(x - last.x, y - last.y) < 8) return;
    this.pending.via.push({ x, y });
    this.hoverPoint = { x, y };
    this.options.onHint?.(
      `已添加第 ${this.pending.via.length} 个转角 · 点击接线柱完成，Backspace 撤销`,
    );
    this.render();
  }

  popWaypoint() {
    if (!this.pending) return;
    if (this.pending.via.length) {
      this.pending.via.pop();
      const last = this.pending.via[this.pending.via.length - 1];
      if (last) this.hoverPoint = { ...last };
      this.options.onHint?.(
        this.pending.via.length
          ? `已撤销一步 · 还剩 ${this.pending.via.length} 个转角，点击接线柱完成`
          : '已清除全部转角 · 点击空白处添加转角，点击接线柱完成',
      );
    } else {
      this.pending = null;
      this.options.onHint?.('已取消接线');
    }
    this.render();
  }

  getZoom() {
    return BOARD.w / this.view.w;
  }

  applyView() {
    const v = this.view;
    this.svg.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.h}`);
    this.svg.classList.toggle('is-zoomed', this.getZoom() > 1.001);
    this.options.onZoomChange?.(this.getZoom());
  }

  clampView() {
    const z = clamp(this.getZoom(), this.minZoom, this.maxZoom);
    this.view.w = BOARD.w / z;
    this.view.h = BOARD.h / z;
    this.view.x = clamp(this.view.x, 0, Math.max(0, BOARD.w - this.view.w));
    this.view.y = clamp(this.view.y, 0, Math.max(0, BOARD.h - this.view.h));
  }

  zoomBy(factor, anchorClient = null) {
    if (!this.state) return;
    const oldZoom = this.getZoom();
    const newZoom = clamp(oldZoom * factor, this.minZoom, this.maxZoom);
    if (Math.abs(newZoom - oldZoom) < 0.0005) return;
    const oldW = this.view.w;
    const oldH = this.view.h;
    const newW = BOARD.w / newZoom;
    const newH = BOARD.h / newZoom;
    const anchor = anchorClient
      ? this.toBoard(anchorClient.clientX, anchorClient.clientY)
      : { x: this.view.x + oldW / 2, y: this.view.y + oldH / 2 };
    const rx = clamp((anchor.x - this.view.x) / oldW, 0, 1);
    const ry = clamp((anchor.y - this.view.y) / oldH, 0, 1);
    this.view.w = newW;
    this.view.h = newH;
    this.view.x = anchor.x - rx * newW;
    this.view.y = anchor.y - ry * newH;
    this.clampView();
    this.applyView();
  }

  resetView() {
    this.view = { x: 0, y: 0, w: BOARD.w, h: BOARD.h };
    this.panDrag = null;
    this.applyView();
  }

  startPan(e) {
    if (this.panDrag) return;
    const ctm = this.svg.getScreenCTM();
    const hadPending = !!this.pending;
    this.pending = null;
    this.panDrag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      viewX: this.view.x,
      viewY: this.view.y,
      scaleX: ctm?.a || 1,
      scaleY: ctm?.d || 1,
      moved: false,
    };
    try {
      this.svg.setPointerCapture(e.pointerId);
    } catch (_) {}
    this.svg.classList.add('is-panning');
    if (hadPending) this.render();
  }

  snap(v) {
    return Math.round(v / BOARD.grid) * BOARD.grid;
  }

  toBoard(clientX, clientY) {
    const pt = this.svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const m = this.svg.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const p = pt.matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  }

  findFreeSpot(type) {
    const def = TYPES[type];
    const cxStart = 500;
    const cyStart = 310;
    for (let ring = 0; ring < 8; ring++) {
      for (let i = 0; i < 16; i++) {
        const angle = (i / 16) * Math.PI * 2;
        const x = clamp(this.snap(cxStart + Math.cos(angle) * ring * 90), 120, BOARD.w - 120);
        const y = clamp(this.snap(cyStart + Math.sin(angle) * ring * 80), 110, BOARD.h - 110);
        const box = { x: x - def.w / 2 - 16, y: y - def.h / 2 - 16, w: def.w + 32, h: def.h + 32 };
        const collision = this.state.components.some((c) => {
          const b = componentBounds(c);
          return !(box.x + box.w < b.x || box.x > b.x + b.w || box.y + box.h < b.y || box.y > b.y + b.h);
        });
        if (!collision) return { x, y };
      }
    }
    return { x: 500, y: 310 };
  }

  focusComponent(id) {
    const el = this.svg.querySelector(`[data-comp="${cssEscape(id)}"]`);
    if (!el) return;
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 650);
  }
}

/**
 * 把任意折点整理成水平/垂直的正交走线。
 * 电路图里只允许 90° 转角，避免出现锐角或斜线。
 */
function orthogonalizePoints(points) {
  const clean = [];
  for (const p of points) {
    if (!p) continue;
    const last = clean[clean.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 0.3) clean.push({ x: p.x, y: p.y });
  }
  if (clean.length < 2) return clean;

  const out = [clean[0]];
  for (let i = 1; i < clean.length; i++) {
    const p = clean[i];
    const prev = out[out.length - 1];
    if (Math.hypot(p.x - prev.x, p.y - prev.y) < 0.3) continue;
    const sameX = Math.abs(p.x - prev.x) < 0.3;
    const sameY = Math.abs(p.y - prev.y) < 0.3;
    if (!sameX && !sameY) {
      let elbow;
      if (out.length >= 2) {
        const before = out[out.length - 2];
        const horizontalBefore = Math.abs(prev.y - before.y) < 0.3 && Math.abs(prev.x - before.x) > 0.3;
        const verticalBefore = Math.abs(prev.x - before.x) < 0.3 && Math.abs(prev.y - before.y) > 0.3;
        if (horizontalBefore) {
          const dir = Math.sign(prev.x - before.x);
          elbow =
            Math.sign(p.x - prev.x) === dir
              ? { x: p.x, y: prev.y }
              : { x: prev.x, y: p.y };
        } else if (verticalBefore) {
          const dir = Math.sign(prev.y - before.y);
          elbow =
            Math.sign(p.y - prev.y) === dir
              ? { x: prev.x, y: p.y }
              : { x: p.x, y: prev.y };
        }
      }
      if (!elbow) {
        elbow =
          Math.abs(p.x - prev.x) >= Math.abs(p.y - prev.y)
            ? { x: p.x, y: prev.y }
            : { x: prev.x, y: p.y };
      }
      if (Math.hypot(elbow.x - prev.x, elbow.y - prev.y) > 0.3) out.push(elbow);
    }
    out.push(p);
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 1; i < out.length - 1; i++) {
      const a = out[i - 1];
      const b = out[i];
      const c = out[i + 1];
      const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      if (Math.abs(cross) < 0.01) {
        out.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return out;
}

function roundedPath(points, radius = WIRE_RADIUS) {
  const pts = [];
  for (const p of points) {
    if (!p) continue;
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 0.4) pts.push({ x: p.x, y: p.y });
  }
  if (pts.length < 2) return '';
  let d = `M ${round(pts[0].x)} ${round(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const cur = pts[i];
    const next = pts[i + 1];
    const d1 = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const d2 = Math.hypot(next.x - cur.x, next.y - cur.y);
    if (d1 < 0.1 || d2 < 0.1) continue;
    const r = Math.min(radius, d1 / 2, d2 / 2);
    const ax = cur.x + ((prev.x - cur.x) / d1) * r;
    const ay = cur.y + ((prev.y - cur.y) / d1) * r;
    const bx = cur.x + ((next.x - cur.x) / d2) * r;
    const by = cur.y + ((next.y - cur.y) / d2) * r;
    d += ` L ${round(ax)} ${round(ay)} Q ${round(cur.x)} ${round(cur.y)} ${round(bx)} ${round(by)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${round(last.x)} ${round(last.y)}`;
  return d;
}

function formatNum(v, digits = 2) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0.00';
  if (Math.abs(n) >= 100) return n.toFixed(0);
  return n.toFixed(digits);
}

function round(v) {
  return Math.round(v * 10) / 10;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function cssEscape(value) {
  if (window.CSS && CSS.escape) return CSS.escape(value);
  return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
}
