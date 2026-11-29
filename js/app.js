/* 应用控制器：状态、面板、仿真结果、示例、历史、声音与 3D 联动 */

import {
  BOARD,
  TYPES,
  TYPE_GROUPS,
  TYPE_ORDER,
  componentBounds,
  cloneExample,
  makeComponent,
} from './components.js';
import { simulate } from './solver.js';
import { TransientSolver } from './transient.js';
import { Diagram2D } from './diagram2d.js';
import { Plotter } from './plotter.js';

const STORE_KEY = 'volt-lab.circuit.v1';
const MAX_HISTORY = 60;
const BLANK_STATE = {
  id: 'blank',
  title: '空白画布',
  en: 'FREE BUILD',
  note: '从元件库添加元件，点击元件后可调节参数。',
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function blankState() {
  return {
    ...BLANK_STATE,
    components: [],
    wires: [],
    selected: null,
    mode: 'select',
    edited: false,
  };
}

const svg = $('#circuitBoard');
const toastEl = $('#toast');
const stageToastEl = $('#stageToast');

let state = loadState();
normalizeRelayAuxiliaries();
let sim = null;
let diagram = null;
let lab3d = null;
let Lab3DClass = null;
let lab3dModulePromise = null;
let plotter = null;
let canvasFocus = false;
let activeFocusDrawer = null;
let undoStack = [];
let redoStack = [];
let lastSnapshot = snapshot();
let toastTimer = 0;
let stageToastTimer = 0;
let simTimer = 0;
let currentView = '2d';
let labelsOn = true;
let soundEnabled = true;
let audioCtx = null;
let lastDing = 0;
let relayWasEngaged = false;
let threeInitFailed = false;
let defaultSwitchType = 'spst';
let transientSolver = null;
let transientTimer = null;
let transientLastApply = 0;
let transientLastStep = 0;
let heldMomentary = null;
let momentaryReleaseTimer = 0;
let pulseSolver = null;
let pulseTimer = null;
let pulseLastApply = 0;
let pulsePeakVs = 0;
let pulseToastShown = false;

function hasTransientComponents() {
  return state.components.some((c) => c.type === 'acSource' || c.type === 'capacitor');
}

function selectedComponentIds(selection = state.selected) {
  if (!selection) return [];
  if (selection.kind === 'component' && selection.id) return [selection.id];
  if (selection.kind === 'multi' && Array.isArray(selection.ids)) {
    return selection.ids.filter((id) => state.components.some((c) => c.id === id));
  }
  return [];
}

function selectionFor3D(selection = state.selected) {
  const ids = selectedComponentIds(selection);
  return ids.length ? { kind: 'component', id: ids[0] } : null;
}

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */

init();

function init() {
  buildPalette();
  $('#soundBtn').setAttribute('aria-pressed', 'true');
  diagram = new Diagram2D(svg, {
    onSelect: (selection) => {
      const normalized = normalizeBankSelection(selection);
      state.selected = normalized;
      diagram.setSelection(normalized);
      renderInspector();
      if (lab3d) lab3d.setSelected(selectionFor3D(normalized));
      if (normalized?.kind === 'multi' && canvasFocus) ensureFocusInspector();
    },
    bankIdsFor: (id) => relayBankIdsForComponent(id),
    onDoubleClickComponent: (id) => toggleRelayBankUnlock(id),
    onCommit: (reason) => commit(reason),
    onLiveChange: () => {
      simulateNow();
      plotter?.render();
    },
    onActivateComponent: () => {
      if (canvasFocus) ensureFocusInspector();
    },
    onAddComponent: (type, x, y) =>
      addComponent(type, x, y, type === 'switch' ? { switchType: defaultSwitchType } : {}),
    onDeleteComponent: (id) => deleteComponent(id),
    onDeleteWire: (id) => deleteWire(id),
    onToast: (message) => showToast(message),
    onHint: (message) => setToolHint(message),
    onZoomChange: (zoom) => {
      const el = $('#zoomValue');
      if (el) el.textContent = `${Math.round(zoom * 100)}%`;
    },
  });
  diagram.setState(state);
  initPlotter();
  bindChrome();
  bindKeyboard();
  updateMeta();
  updateSampleSelect();
  updateHistoryButtons();
  simulateNow(true);
  renderInspector();
  setView('2d', { silent: true });
  syncFullscreenUi();
  setupAudioUnlock();
  setInterval(() => {
    if (!soundEnabled || !sim) return;
    const bell = state.components.find((c) => c.type === 'bell');
    if (bell && sim.byId[bell.id]?.ringing) {
      const now = performance.now();
      if (now - lastDing > 1180) {
        lastDing = now;
        playDing();
      }
    }
  }, 160);
}

/* ------------------------------------------------------------------ */
/* state                                                               */
/* ------------------------------------------------------------------ */

function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (
        Array.isArray(parsed.components) &&
        Array.isArray(parsed.wires) &&
        parsed.components.every((c) => TYPES[c.type])
      ) {
        if (isUnmodifiedExample(parsed)) {
          return normalizeState(blankState());
        }
        return normalizeState(parsed);
      }
    }
  } catch (_) {}
  return normalizeState(blankState());
}

function isUnmodifiedExample(parsed) {
  if (!['series', 'measure', 'relay', 'transformer', 'ac', 'acLed', 'ledOverload', 'rc'].includes(parsed.id)) return false;
  if (parsed.edited) return false;
  if (needsExampleLayoutRefresh(parsed)) return true;

  const saved = normalizeState(parsed);
  const example = normalizeState(cloneExample(parsed.id));
  if (saved.components.length !== example.components.length) return false;
  if (saved.wires.length !== example.wires.length) return false;

  for (const expected of example.components) {
    const actual = saved.components.find((c) => c.id === expected.id);
    if (!actual) return false;
    if (actual.type !== expected.type || actual.x !== expected.x || actual.y !== expected.y || actual.rot !== expected.rot) {
      return false;
    }
    const keys = new Set([...Object.keys(expected.props), ...Object.keys(actual.props)]);
    for (const key of keys) {
      if (String(actual.props[key]) !== String(expected.props[key])) return false;
    }
  }

  const wireKey = (wire) =>
    `${wire.a.c}:${wire.a.t}-${wire.b.c}:${wire.b.t}-${JSON.stringify(wire.via || null)}`;
  const savedWires = saved.wires.map(wireKey).sort();
  const exampleWires = example.wires.map(wireKey).sort();
  return savedWires.every((key, index) => key === exampleWires[index]);
}

function needsExampleLayoutRefresh(parsed) {
  if (parsed.id === 'series' || parsed.id === 'measure') {
    const rh = parsed.components.find((c) => c && c.id === 'rh1');
    const x = rh ? Number(rh.x) : null;
    return x === 640 || x === 617;
  }
  if (parsed.id === 'relay') {
    const relay = parsed.components.find((c) => c && c.id === 'relay1');
    return !!relay && Number(relay.x) === 500 && Number(relay.y) === 310;
  }
  return false;
}

function normalizeState(input) {
  const fallback = blankState();
  const s = {
    id: input.id || fallback.id,
    title: input.title || fallback.title,
    en: input.en || fallback.en,
    note: input.note || fallback.note,
    components: Array.isArray(input.components) ? input.components : [],
    wires: Array.isArray(input.wires) ? input.wires : [],
    selected: null,
    unlockedBanks: [],
    mode: 'select',
    edited: input.edited === true,
  };
  s.components = s.components
    .filter((c) => c && TYPES[c.type])
    .map((c) => ({
      ...c,
      x: Number(c.x) || 500,
      y: Number(c.y) || 310,
      rot: Number(c.rot) || 0,
      props: { ...TYPES[c.type].defaults, ...(c.props || {}) },
    }));
  s.wires = s.wires.filter((w) => w && w.a && w.b && w.a.c && w.b.c);
  const wireIds = new Set();
  s.wires = s.wires.map((w, index) => {
    let id = w.id;
    if (!id || wireIds.has(id)) {
      do {
        id = `w_${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 5)}`;
      } while (wireIds.has(id));
    }
    wireIds.add(id);
    return { ...w, id };
  });
  return s;
}

function snapshot() {
  return JSON.stringify({
    id: state.id,
    title: state.title,
    en: state.en,
    note: state.note,
    edited: state.edited === true,
    components: state.components.map((c) => ({
      id: c.id,
      type: c.type,
      x: c.x,
      y: c.y,
      rot: c.rot,
      props: c.props,
    })),
    wires: state.wires.map((w) => ({ id: w.id, a: w.a, b: w.b, via: w.via || null })),
  });
}

function persist() {
  try {
    localStorage.setItem(STORE_KEY, snapshot());
  } catch (_) {}
}

function applySnapshot(raw, keepSelection = true) {
  const previousSelection = keepSelection ? state.selected : null;
  const parsed = JSON.parse(raw);
  const next = normalizeState(parsed);
  if (
    previousSelection?.kind === 'component' &&
    next.components.some((c) => c.id === previousSelection.id)
  ) {
    next.selected = previousSelection;
  }
  state = next;
  lastSnapshot = snapshot();
  diagram.setState(state);
  if (lab3d && currentView === '3d') lab3d.setState(state, true);
  plotter?.setComponents(state.components);
  renderAll();
  persist();
}

function commit(reason = 'change') {
  const previousSim = sim;
  normalizeRelayAuxiliaries();
  state.edited = true;
  const current = snapshot();
  if (current !== lastSnapshot) {
    undoStack.push(lastSnapshot);
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack = [];
    lastSnapshot = current;
  }
  if (simTimer) {
    clearTimeout(simTimer);
    simTimer = 0;
  }
  persist();
  updateMeta();
  updateHistoryButtons();
  plotter?.setComponents(state.components);
  simulateNow(true);
  diagram.render();
  renderInspector();
  sync3D();
  if (reason === 'toggle-switch') {
    setToolHint('开关状态已切换');
    startDcTransformerPulse(previousSim);
  }
}

function startDcTransformerPulse(previousSim) {
  if (hasTransientComponents()) return;
  const transformers = state.components.filter((c) => c.type === 'transformer');
  if (!transformers.length) return;
  stopDcTransformerPulse();
  pulseSolver = new TransientSolver();
  pulseSolver.key = pulseSolver.circuitKey(state.components, state.wires);
  pulseSolver.time = 0;
  pulseSolver.prevCurrents.clear();
  for (const tr of transformers) {
    const old = previousSim?.byId?.[tr.id];
    pulseSolver.prevCurrents.set(tr.id, { i1: Math.abs(old?.ip || 0), i2: 0 });
  }
  const started = performance.now();
  pulseLastApply = 0;
  pulsePeakVs = 0;
  pulseToastShown = false;
  pulseTimer = setInterval(() => {
    if (!state.components.some((c) => c.type === 'transformer')) {
      stopDcTransformerPulse();
      return;
    }
    try {
      sim = pulseSolver.step(state.components, state.wires, 0.001);
    } catch (err) {
      console.error(err);
      stopDcTransformerPulse();
      return;
    }
    const now = performance.now();
    for (const tr of transformers) {
      pulsePeakVs = Math.max(pulsePeakVs, Math.abs(sim.byId?.[tr.id]?.vs || 0));
    }
    if (!pulseToastShown && now - started > 70) {
      pulseToastShown = true;
      showToast(`直流通断瞬态：变压器次级感应约 ${formatNumber(pulsePeakVs, 2)} V`);
      setToolHint('直流通断瞬间 · 变压器次级出现感应脉冲');
    }
    if (now - pulseLastApply >= 30) {
      pulseLastApply = now;
      applySimulation();
    }
    if (now - started > 360) {
      stopDcTransformerPulse();
      simulateNow(true);
      setToolHint('拖动空白框选多个元件；空格 + 拖动平移画布');
    }
  }, 1);
}

function stopDcTransformerPulse() {
  if (pulseTimer) {
    clearInterval(pulseTimer);
    pulseTimer = null;
  }
  pulseSolver = null;
  pulseLastApply = 0;
  pulsePeakVs = 0;
  pulseToastShown = false;
}

/* ------------------------------------------------------------------ */
/* palette                                                             */
/* ------------------------------------------------------------------ */

function buildPalette() {
  const root = $('#paletteGrid');
  const card = (type) => {
    const def = TYPES[type];
    return `<button class="palette-card" type="button" draggable="true" data-type="${type}" data-color="${def.accent}" title="添加${def.label}" style="--item-color:${def.accent}">
      <span class="palette-icon">${iconSvg(type)}</span>
      <span>${def.label}</span>
      <small>${def.en}</small>
    </button>`;
  };

  const switchCard = () => {
    const def = TYPES.switch;
    return `<div class="palette-card palette-card-switch" data-type="switch" data-color="${def.accent}" title="添加开关" style="--item-color:${def.accent}">
      <button class="palette-switch-add" type="button" draggable="true" data-type="switch" aria-label="添加开关">
        <span class="palette-icon">${iconSvg('switch')}</span>
        <span class="palette-switch-copy"><b>${def.label}</b><small>${def.en}</small></span>
      </button>
      <label class="palette-switch-mini">
        <span>型号</span>
        <select id="paletteSwitchType">
          <option value="spst">单刀单掷</option>
          <option value="spdt">单刀双掷</option>
        </select>
      </label>
    </div>`;
  };

  root.innerHTML = TYPE_GROUPS.map((group) => {
    const cards = group.types
      .filter((type) => TYPES[type])
      .map((type) => (type === 'switch' ? switchCard() : card(type)))
      .join('');
    return `<section class="palette-group" data-group="${group.id}">
      <div class="palette-group-head"><span>${group.label}</span><small>${group.types.length}</small></div>
      <div class="palette-grid">${cards}</div>
    </section>`;
  }).join('');

  const count = $('.count-badge');
  if (count) count.textContent = String(TYPE_ORDER.length).padStart(2, '0');

  for (const el of $$('.palette-card', root)) {
    el.addEventListener('click', (e) => {
      if (e.target.closest('.palette-switch-mini, select')) return;
      const type = el.dataset.type;
      const spot = diagram.findFreeSpot(type);
      addComponent(type, spot.x, spot.y, type === 'switch' ? { switchType: defaultSwitchType } : {});
    });
    const dragEl = el.matches('[draggable="true"]') ? el : el.querySelector('[draggable="true"]');
    dragEl?.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/x-component', el.dataset.type);
      e.dataTransfer.effectAllowed = 'copy';
    });
  }

  const switchSelect = $('#paletteSwitchType');
  if (switchSelect) {
    switchSelect.value = defaultSwitchType;
    switchSelect.addEventListener('change', () => {
      defaultSwitchType = switchSelect.value === 'spdt' ? 'spdt' : 'spst';
      showToast(`新建开关：${defaultSwitchType === 'spdt' ? '单刀双掷' : '单刀单掷'}`);
    });
  }
}

function relayBankIdsForComponent(id) {
  const comp = state.components.find((c) => c.id === id);
  if (!comp) return [];
  let relay = comp.type === 'relay' ? comp : null;
  if (comp.type === 'relayAux') {
    relay = state.components.find(
      (c) => c.type === 'relay' && c.id === comp.props.relayId,
    ) || null;
  }
  if (!relay) return [comp.id];
  const auxes = state.components.filter(
    (c) => c.type === 'relayAux' && c.props.relayId === relay.id,
  );
  if (!auxes.length) return [relay.id];
  if ((state.unlockedBanks || []).includes(relay.id)) return [comp.id];
  return [relay.id, ...auxes.map((a) => a.id)];
}

function normalizeBankSelection(selection) {
  if (!selection || selection.kind !== 'component') return selection;
  const ids = relayBankIdsForComponent(selection.id);
  return ids.length > 1 ? { kind: 'multi', ids } : selection;
}

function toggleRelayBankUnlock(id) {
  const comp = state.components.find((c) => c.id === id);
  if (!comp) return;
  let relay = comp.type === 'relay' ? comp : null;
  if (comp.type === 'relayAux') {
    relay = state.components.find(
      (c) => c.type === 'relay' && c.id === comp.props.relayId,
    ) || null;
  }
  if (!relay) return;
  const auxes = state.components.filter(
    (c) => c.type === 'relayAux' && c.props.relayId === relay.id,
  );
  if (!auxes.length) return;
  state.unlockedBanks = state.unlockedBanks || [];
  const unlocked = state.unlockedBanks.includes(relay.id);
  if (unlocked) {
    state.unlockedBanks = state.unlockedBanks.filter((x) => x !== relay.id);
    state.selected = { kind: 'multi', ids: [relay.id, ...auxes.map((a) => a.id)] };
    showToast('继电器与辅助触点已重新合并');
  } else {
    state.unlockedBanks.push(relay.id);
    state.selected = { kind: 'component', id: comp.id };
    showToast('已展开，可单独选择继电器和辅助触点');
  }
  diagram.render();
  diagram.setSelection(state.selected);
  renderInspector();
}

function normalizeRelayAuxiliaries() {
  const relays = state.components.filter((c) => c.type === 'relay');
  const auxes = state.components.filter((c) => c.type === 'relayAux');
  if (!auxes.length) return;
  const order = new Map(state.components.map((c, index) => [c.id, index]));
  for (const aux of auxes) {
    let relay = relays.find((r) => r.id === aux.props.relayId) || null;
    if (relay) {
      const relayDistance = Math.hypot(aux.x - relay.x, aux.y - relay.y);
      const bankNeighbours = auxes.filter(
        (a) => a !== aux && a.props.relayId === relay.id,
      );
      const nearestNeighbour = bankNeighbours.reduce((best, other) => {
        const distance = Math.hypot(aux.x - other.x, aux.y - other.y);
        return Math.min(best, distance);
      }, Infinity);
      if (relayDistance > 260 && nearestNeighbour > 260) {
        aux.props.relayId = null;
        relay = null;
      }
    }
    if (!relay) {
      let nearest = null;
      let best = 230;
      for (const candidate of relays) {
        const distance = Math.hypot(aux.x - candidate.x, aux.y - candidate.y);
        if (distance < best) {
          best = distance;
          nearest = candidate;
        }
      }
      if (nearest) {
        aux.props.relayId = nearest.id;
        relay = nearest;
      }
    }
    if (!relay) aux.props.relayId = null;
  }
  // Modules dropped around an existing bank attach to the same relay.
  for (let pass = 0; pass < auxes.length; pass++) {
    let attached = false;
    for (const aux of auxes.filter((a) => !a.props.relayId)) {
      let nearest = null;
      let best = 220;
      for (const other of auxes) {
        if (!other.props.relayId) continue;
        const distance = Math.hypot(aux.x - other.x, aux.y - other.y);
        if (distance < best) {
          best = distance;
          nearest = other;
        }
      }
      if (nearest) {
        aux.props.relayId = nearest.props.relayId;
        attached = true;
      }
    }
    if (!attached) break;
  }
  for (const relay of relays) {
    const bank = auxes
      .filter((a) => a.props.relayId === relay.id)
      .sort((a, b) => (order.get(a.id) || 0) - (order.get(b.id) || 0));
    if (!bank.length) continue;
    let cursorY =
      relay.y - TYPES.relay.h / 2 - TYPES.relayAux.h / 2 - 14;
    for (const aux of bank) {
      aux.x = relay.x;
      aux.y = cursorY;
      aux.rot = relay.rot;
      cursorY -= TYPES.relayAux.h + 8;
    }
  }
}

function addComponent(type, x, y, props = {}) {
  if (!TYPES[type]) return;
  const id = `c_${type}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
  const comp = makeComponent(type, id, snap(x), snap(y), props);
  state.components.push(comp);
  state.selected = { kind: 'component', id };
  state.mode = 'select';
  diagram.setMode('select', false);
  setTool('select', true, false);
  commit('add');
  const bank = relayBankIdsForComponent(id);
  if (bank.length > 1) {
    state.selected = { kind: 'multi', ids: bank };
    diagram.setSelection(state.selected);
    renderInspector();
  }
  diagram.focusComponent(id);
  showToast(`已添加 ${TYPES[type].label}`);
}

function duplicateSelected() {
  if (state.selected?.kind !== 'component') return;
  const src = state.components.find((c) => c.id === state.selected.id);
  if (!src) return;
  const id = `c_${src.type}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
  const copy = makeComponent(
    src.type,
    id,
    snap(src.x + 40),
    snap(src.y + 40),
    { ...src.props },
    src.rot,
  );
  state.components.push(copy);
  state.selected = { kind: 'component', id };
  commit('duplicate');
  diagram.focusComponent(id);
  showToast(`已复制 ${TYPES[src.type].label}`);
}

function rotateSelection() {
  const ids = selectedComponentIds();
  if (!ids.length) return;
  for (const id of ids) {
    const comp = state.components.find((c) => c.id === id);
    if (comp) comp.rot = (Number(comp.rot) + 90) % 360;
  }
  commit('rotate');
  showToast(ids.length > 1 ? `已旋转 ${ids.length} 个元件` : '元件已旋转 90°');
}

function deleteSelected() {
  if (!state.selected) return;
  if (state.selected.kind === 'multi') {
    const ids = new Set(selectedComponentIds());
    if (!ids.size) return;
    const beforeWires = state.wires.length;
    state.components = state.components.filter((c) => !ids.has(c.id));
    state.wires = state.wires.filter((w) => !ids.has(w.a.c) && !ids.has(w.b.c));
    const removedWires = beforeWires - state.wires.length;
    state.selected = null;
    commit('delete');
    showToast(
      `已删除 ${ids.size} 个元件${removedWires ? ` 与 ${removedWires} 条导线` : ''}`,
    );
    return;
  }
  if (state.selected.kind === 'component') deleteComponent(state.selected.id);
  else deleteWire(state.selected.id);
}

function deleteComponent(id) {
  const comp = state.components.find((c) => c.id === id);
  if (!comp) return;
  state.components = state.components.filter((c) => c.id !== id);
  const before = state.wires.length;
  state.wires = state.wires.filter((w) => w.a.c !== id && w.b.c !== id);
  const removedWires = before - state.wires.length;
  if (state.selected?.kind === 'component' && state.selected.id === id) state.selected = null;
  if (state.selected?.kind === 'multi') {
    const ids = state.selected.ids.filter((item) => item !== id);
    state.selected = ids.length > 1 ? { kind: 'multi', ids } : ids.length ? { kind: 'component', id: ids[0] } : null;
  }
  commit('delete');
  showToast(`已移除 ${TYPES[comp.type].label}${removedWires ? ` 与 ${removedWires} 条导线` : ''}`);
}

function deleteWire(id) {
  const wire = state.wires.find((w) => w.id === id);
  if (!wire) return;
  state.wires = state.wires.filter((w) => w.id !== id);
  if (state.selected?.kind === 'wire' && state.selected.id === id) state.selected = null;
  commit('delete-wire');
  showToast('已移除导线');
}

/* ------------------------------------------------------------------ */
/* simulation / display                                                */
/* ------------------------------------------------------------------ */

function simulateNow(force = false) {
  if (hasTransientComponents()) {
    if (!transientSolver) transientSolver = new TransientSolver();
    try {
      sim = transientSolver.step(state.components, state.wires, 0.001);
    } catch (err) {
      console.error(err);
      sim = null;
      showToast('时域求解出现异常，请检查接线');
    }
    if (sim) applySimulation();
    ensureTransientLoop();
    if (force) updateTip();
    return;
  }
  stopTransientLoop();
  transientSolver = null;
  try {
    sim = simulate(state.components, state.wires);
  } catch (err) {
    console.error(err);
    sim = null;
    showToast('电路求解出现异常，请检查接线');
  }
  if (sim) applySimulation();
  if (force) updateTip();
}

function applySimulation() {
  if (!sim) return;
  if (detectDamage(sim)) {
    persist();
    diagram.render();
    if (lab3d) lab3d.setState(state, true);
    setTimeout(() => simulateNow(true), 0);
  }
  diagram.setSimulation(sim);
  if (lab3d && currentView === '3d') lab3d.setSimulation(sim);
  updateReadings();
  updateInspectorLive();
}

function detectDamage(sim) {
  if (!sim) return false;
  const damaged = [];
  for (const comp of state.components) {
    if (comp.props?.damaged) continue;
    const d = sim.byId?.[comp.id];
    if (!d) continue;
    let reason = '';
    if (comp.type === 'led' || comp.type === 'diode') {
      const maxA = Math.max(0.001, Number(comp.props.maxA) || (comp.type === 'led' ? 0.02 : 0.05));
      if (Math.abs(d.i) > maxA * 1.03) {
        reason = `电流 ${formatNumber(Math.abs(d.i) * 1000, 1)} mA 超过额定 ${formatNumber(maxA * 1000, 0)} mA`;
      }
    } else if (comp.type === 'bulb') {
      const ratedV = Number(comp.props.ratedV) || 2.5;
      const ratedA = Number(comp.props.ratedA) || 0.3;
      if (Math.abs(d.u) > ratedV * 1.22 || Math.abs(d.i) > ratedA * 1.22) {
        reason = `超过额定 ${formatNumber(ratedV, 1)} V / ${formatNumber(ratedA, 2)} A`;
      }
    } else if (comp.type === 'resistor') {
      if (Math.abs(d.p) > 20) reason = `功率 ${formatNumber(Math.abs(d.p), 2)} W 超过 20 W 额定`;
    } else if (comp.type === 'rheostat') {
      if (Math.abs(d.i) > 2.2) reason = `电流 ${formatNumber(Math.abs(d.i), 2)} A 超过 2 A 额定`;
    } else if (comp.type === 'motor') {
      const ratedV = Number(comp.props.ratedV) || 6;
      if (Math.abs(d.u) > ratedV * 1.25) reason = `电压 ${formatNumber(Math.abs(d.u), 1)} V 超过额定 ${formatNumber(ratedV, 1)} V`;
    } else if (comp.type === 'bell') {
      const ratedV = Number(comp.props.ratedV) || 3;
      if (Math.abs(d.u) > ratedV * 1.5) reason = `电压 ${formatNumber(Math.abs(d.u), 1)} V 超过额定 ${formatNumber(ratedV, 1)} V`;
    }
    if (!reason) continue;
    comp.props.damaged = true;
    comp.props.damageAt = Date.now();
    damaged.push(`${TYPES[comp.type].label}（${reason}）`);
  }
  if (!damaged.length) return false;
  state.edited = true;
  const message = `${damaged.join('；')}，已烧毁`;
  setTimeout(() => showToast(message), 80);
  setToolHint('有元件过载烧毁 · 点击该元件可修复或删除');
  return true;
}

function ensureTransientLoop() {
  if (transientTimer) return;
  transientLastApply = 0;
  transientLastStep = performance.now();
  transientTimer = setInterval(() => {
    if (!hasTransientComponents()) {
      stopTransientLoop();
      return;
    }
    if (!transientSolver) transientSolver = new TransientSolver();
    const now = performance.now();
    const elapsed = Math.max(0.001, Math.min(0.05, (now - transientLastStep) / 1000));
    transientLastStep = now;
    const substeps = Math.max(1, Math.min(50, Math.round(elapsed / 0.001)));
    try {
      for (let i = 0; i < substeps; i++) {
        sim = transientSolver.step(state.components, state.wires, 0.001);
      }
    } catch (err) {
      console.error(err);
      stopTransientLoop();
      return;
    }
    if (now - transientLastApply >= 33) {
      transientLastApply = now;
      applySimulation();
    }
  }, 5);
}

function stopTransientLoop() {
  if (transientTimer) {
    clearInterval(transientTimer);
    transientTimer = null;
  }
  transientLastApply = 0;
  transientLastStep = 0;
}

function queueSimulation() {
  if (simTimer) return;
  // 用短定时器合并滑块的高频 input 事件；比每帧求解更稳定
  simTimer = setTimeout(() => {
    simTimer = 0;
    simulateNow();
  }, 16);
}

function updateReadings() {
  if (!sim) return;
  const displayedCurrent =
    sim.hasAc && Number.isFinite(sim.mainCurrentSigned) ? sim.mainCurrentSigned : sim.mainCurrent;
  $('#mainCurrent').textContent = formatCurrent(displayedCurrent);
  $('#sourceVoltage').textContent = sim.hasBattery
    ? formatNumber(sim.hasAc && Number.isFinite(sim.sourceVoltageSigned) ? sim.sourceVoltageSigned : sim.sourceVoltage, 2)
    : '—';
  $('#loadPower').textContent = formatNumber(sim.loadPower, 2);
  $('#equivalentR').textContent = sim.equivalentR > 0 ? formatNumber(sim.equivalentR, 1) : '—';

  const ratio = Math.min(100, (sim.mainCurrent / 3) * 100);
  $('#currentBar').style.width = `${sim.active ? Math.max(1.5, ratio) : 0}%`;

  const stateBox = $('#circuitState');
  stateBox.classList.toggle('is-open', sim.status.key === 'open' || sim.status.key === 'no-power');
  stateBox.classList.toggle('is-danger', sim.status.key === 'fault');
  $('#stateLabel').textContent = sim.status.label;
  $('#stateBadge').textContent =
    sim.status.key === 'fault' ? 'ALERT' : sim.status.key === 'closed' ? '闭合' : '断开';
  $('#stateDetail').textContent = detailText(sim);

  const pill = $('#enginePill');
  pill.classList.toggle('is-idle', !sim.active);
  pill.classList.toggle('is-danger', sim.shortCircuit);
  $('#engineText').textContent = sim.status.label;

  updateSoundEvents();
  updateTip();
  document.body.classList.toggle('has-current', sim.active);
}

function detailText(s) {
  if (!s.hasBattery) return '请先放入电池电源';
  if (s.shortCircuit) return '电流异常，请检查是否短路';
  if (s.status.key === 'open') {
    const openSwitch = state.components.find(
      (c) => c.type === 'switch' && c.props.switchType !== 'spdt' && !c.props.closed,
    );
    return openSwitch ? '开关处于断开状态' : '导线尚未形成闭合回路';
  }
  const p = s.loadPower > 0.005 ? ` · 负载功率 ${formatNumber(s.loadPower, 2)} W` : '';
  return `I = ${formatNumber(s.mainCurrent, 3)} A${p}`;
}

function updateMeta() {
  $('#componentCount').textContent = state.components.length;
  $('#wireCount').textContent = state.wires.length;
  $('#experimentTitle').textContent = state.title;
  const focusTitle = $('#focusHudTitle');
  if (focusTitle) focusTitle.textContent = state.title;
  const index = ['series', 'measure', 'relay', 'transformer', 'ac', 'acLed', 'ledOverload', 'rc'].indexOf(state.id);
  $('#experimentEn').textContent = `${state.en || 'CIRCUIT'} · ${index < 0 ? '00' : String(index + 1).padStart(2, '0')}`;
  const resetLabel = $('#resetExampleLabel');
  if (resetLabel) resetLabel.textContent = state.id === 'blank' ? '清空画布' : '恢复当前示例';
  updateSampleSelect();
}

function updateSampleSelect() {
  const select = $('#sampleSelect');
  if (!select) return;
  if ([...select.options].some((o) => o.value === state.id)) select.value = state.id;
}

/* ------------------------------------------------------------------ */
/* inspector                                                           */
/* ------------------------------------------------------------------ */

function renderInspector() {
  const body = $('#inspectorBody');
  const kind = $('#inspectorKind');
  if (!body) return;
  const selection = state.selected;
  if (!selection) {
    kind.textContent = 'SELECT';
    body.innerHTML = `<div class="inspector-empty">
      <span class="empty-glyph">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 3 10 7-4.6.9L8 16z" /></svg>
      </span>
      <strong>选择一个元件</strong>
      <p>点击元件查看参数；点击接线柱开始连接导线。也可以从左侧继续添加元件。</p>
    </div>`;
    return;
  }
  if (selection.kind === 'multi') {
    const ids = selectedComponentIds(selection);
    if (!ids.length) {
      state.selected = null;
      return renderInspector();
    }
    kind.textContent = 'MULTI';
    body.innerHTML = `<div class="inspector-hero" style="--item-color:#129a91">
      <span class="inspector-hero-icon">
        <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1"/><rect x="11" y="11" width="6" height="6" rx="1"/><path d="M9 6h2a3 3 0 0 1 3 3v2" stroke-dasharray="2 2"/></svg>
      </span>
      <span class="inspector-hero-copy"><strong>已选择 ${ids.length} 个元件</strong><small>MULTI SELECT</small></span>
    </div>
    <div class="control-block">
      <div class="inline-note">拖动任意一个选中元件，整组会一起移动，导线自动跟随。按 Delete 可删除整组。</div>
    </div>
    <div class="inspector-actions">
      <button class="tiny-btn" data-action="rotate-multi" type="button">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15.5 7.5A6 6 0 1 0 16 12M15.5 7.5V3.8M15.5 7.5h-3.7"/></svg>
        全部旋转 90°
      </button>
      <button class="tiny-btn danger" data-action="delete-multi" type="button">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M7.2 6V4.2h5.6V6M5.7 6l.7 10h7.2l.7-10"/></svg>
        删除所选
      </button>
    </div>`;
    $('[data-action="rotate-multi"]', body)?.addEventListener('click', rotateSelection);
    $('[data-action="delete-multi"]', body)?.addEventListener('click', deleteSelected);
    return;
  }

  if (selection.kind === 'wire') {
    kind.textContent = 'WIRE';
    const wire = state.wires.find((w) => w.id === selection.id);
    if (!wire) {
      state.selected = null;
      return renderInspector();
    }
    const a = state.components.find((c) => c.id === wire.a.c);
    const b = state.components.find((c) => c.id === wire.b.c);
    body.innerHTML = `<div class="inspector-hero" style="--item-color:#e9a534">
      <span class="inspector-hero-icon">
        <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="5" cy="5" r="2"/><circle cx="15" cy="15" r="2"/><path d="M7 7c4 0 2 6 6 6"/></svg>
      </span>
      <span class="inspector-hero-copy"><strong>连接导线</strong><small>COPPER WIRE · 2.5 mm²</small></span>
    </div>
    <div class="readout-grid">
      <div class="readout-cell"><span>起点</span><strong>${a ? TYPES[a.type].short : '—'}</strong></div>
      <div class="readout-cell"><span>终点</span><strong>${b ? TYPES[b.type].short : '—'}</strong></div>
    </div>
    <div class="inline-note">导线在仿真中视为理想导体；电流路径由整条回路共同决定。</div>
    <div class="inspector-actions">
      <button class="tiny-btn danger" data-action="delete-wire" type="button">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M7.2 6V4.2h5.6V6M5.7 6l.7 10h7.2l.7-10"/></svg>
        删除导线
      </button>
    </div>`;
    $('[data-action="delete-wire"]', body).addEventListener('click', () => deleteWire(wire.id));
    return;
  }

  const comp = state.components.find((c) => c.id === selection.id);
  if (!comp) {
    state.selected = null;
    return renderInspector();
  }
  const def = TYPES[comp.type];
  kind.textContent = comp.type.toUpperCase();
  body.innerHTML = `
    <div class="inspector-hero" style="--item-color:${def.accent}">
      <span class="inspector-hero-icon">${iconSvg(comp.type)}</span>
      <span class="inspector-hero-copy"><strong>${def.label}</strong><small>${def.en} · ${comp.id.slice(-4).toUpperCase()}</small></span>
      <button class="tiny-btn" data-action="locate" type="button" title="在 3D 中聚焦">定位</button>
    </div>
    ${comp.props?.damaged ? `<div class="damage-banner"><strong>元件已烧毁</strong><span>请检查额定电压 / 电流后修复。</span><button type="button" class="tiny-btn" data-action="repair">修复</button></div>` : ''}
    ${controlsFor(comp)}
    ${readoutsFor(comp)}
    <div class="inline-note" id="inspectorNote"></div>
    ${badgesFor(comp)}
    <div class="inspector-actions">
      <button class="tiny-btn" data-action="rotate" type="button">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15.5 7.5A6 6 0 1 0 16 12M15.5 7.5V3.8M15.5 7.5h-3.7"/></svg>
        旋转 90°
      </button>
      <button class="tiny-btn" data-action="duplicate" type="button">
        <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="9" height="9" rx="1.5"/><path d="M4 13V4h9"/></svg>
        复制
      </button>
      <button class="tiny-btn danger" data-action="delete" type="button">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M7.2 6V4.2h5.6V6M5.7 6l.7 10h7.2l.7-10"/></svg>
        删除
      </button>
    </div>`;

  bindInspector(comp);
  updateInspectorLive();
}

function propDisplay(prop) {
  if (prop === 'voltage') return { unit: 'V', digits: 1 };
  if (prop === 'frequency') return { unit: 'Hz', digits: 1 };
  if (prop === 'internal') return { unit: 'Ω', digits: 2 };
  if (prop === 'capacitance') return { unit: 'µF', digits: 0 };
  if (prop === 'ratio') return { unit: '', digits: 1 };
  return { unit: 'Ω', digits: prop === 'value' ? 0 : 0 };
}

function internalControls(comp, defaultR, maxR = 5) {
  const on = comp.props.hasInternal !== false;
  const rawInternal = Number(comp.props.internal);
  const r = Math.max(0, Number.isFinite(rawInternal) ? rawInternal : defaultR);
  return `<div class="control-label" style="margin-top:14px"><span>内阻</span><b>${on ? `${formatNumber(r, 2)} Ω` : '理想 · 0 Ω'}</b></div>
    <div class="toggle-row"><span>启用内阻</span><button type="button" class="toggle ${on ? 'is-on' : ''}" data-toggle="hasInternal" aria-label="切换内阻"></button></div>
    ${
      on
        ? `<div class="range-with-input">
            <div class="range-wrap">
              <input type="range" data-prop="internal" min="0" max="${maxR}" step="0.01" value="${r}" aria-label="内阻大小" style="--fill:${pct(r, 0, maxR)}%" />
              <div class="range-scale"><span>0 Ω</span><span>${maxR} Ω</span></div>
            </div>
            <label class="value-editor">
              <input type="number" data-number-prop="internal" min="0" max="${maxR}" step="0.01" value="${r}" aria-label="手动输入内阻" />
              <span>Ω</span>
            </label>
          </div>`
        : '<div class="inline-note">当前按理想电源 / 理想电流表处理，内阻为 0 Ω。</div>'
    }`;
}

function controlsFor(comp) {
  switch (comp.type) {
    case 'acSource': {
      const v = Number(comp.props.voltage) || 6;
      const f = Number(comp.props.frequency) || 2;
      return `<div class="control-block">
        <div class="control-label"><span>交流峰值电压</span><b id="insPropLabel">${formatNumber(v, 1)} V</b></div>
        <div class="range-with-input">
          <div class="range-wrap">
            <input type="range" data-prop="voltage" min="1" max="12" step="0.5" value="${v}" aria-label="交流峰值电压" style="--fill:${pct(v, 1, 12)}%" />
            <div class="range-scale"><span>1 V</span><span>12 V</span></div>
          </div>
          <label class="value-editor">
            <input type="number" data-number-prop="voltage" min="1" max="12" step="0.1" value="${v}" aria-label="手动输入交流电压" />
            <span>V</span>
          </label>
        </div>
        <div class="control-label" style="margin-top:14px"><span>频率</span><b>${formatNumber(f, 1)} Hz</b></div>
        <div class="max-r-field">
          <input type="number" data-number-prop="frequency" min="0.5" max="100" step="0.1" value="${f}" aria-label="交流频率" />
          <span>Hz</span>
        </div>
        <div class="segmented" data-quick="frequency">
          ${[1, 10, 50, 100].map((x) => `<button type="button" class="${x === f ? 'is-active' : ''}" data-value="${x}">${x} Hz</button>`).join('')}
        </div>
        ${internalControls(comp, 0.2, 5)}
        <div class="inline-note">交流演示频率 0.5–100 Hz；频率越高，时域采样越密。变压器次级会随交流电压感应。</div>
      </div>`;
    }
    case 'battery': {
      const v = Number(comp.props.voltage) || 6;
      return `<div class="control-block">
        <div class="control-label"><span>电源电压</span><b id="insPropLabel">${formatNumber(v, 1)} V</b></div>
        <div class="range-with-input">
          <div class="range-wrap">
            <input type="range" data-prop="voltage" min="1.5" max="12" step="0.5" value="${v}" aria-label="电源电压" style="--fill:${pct(v, 1.5, 12)}%" />
            <div class="range-scale"><span>1.5 V</span><span>12 V</span></div>
          </div>
          <label class="value-editor">
            <input type="number" data-number-prop="voltage" min="1.5" max="12" step="0.1" value="${v}" aria-label="手动输入电源电压" />
            <span>V</span>
          </label>
        </div>
        <div class="segmented" data-quick="voltage">
          ${[3, 4.5, 6, 9].map((x) => `<button type="button" class="${x === v ? 'is-active' : ''}" data-value="${x}">${x} V</button>`).join('')}
        </div>
        ${internalControls(comp, 0.3, 5)}
      </div>`;
    }
    case 'pushButtonNO':
    case 'pushButtonNC': {
      const nc = comp.type === 'pushButtonNC';
      return `<div class="control-block">
        <div class="control-label"><span>点动开关</span><b>${nc ? '常闭 NC' : '常开 NO'}</b></div>
        <div class="control-label" style="margin-top:12px"><span>当前状态</span><b id="buttonState">—</b></div>
        <div class="inline-note">在 2D 图上按住按钮帽；拖元件本体可以移动位置。3D 实物台直接按住开关。${nc ? '常闭触点向下顶开，松开后恢复闭合。' : '常开触点向下压合，松开后恢复断开。'} 单击按钮帽也会触发一次约 0.35 秒的点动动画。</div>
      </div>`;
    }
    case 'pushButton4': {
      return `<div class="control-block">
        <div class="control-label"><span>复合点动</span><b>一组 NO + 一组 NC</b></div>
        <div class="control-label" style="margin-top:12px"><span>当前状态</span><b id="buttonState">—</b></div>
        <div class="inline-note">四个接线柱：上排 NO 常开，下排 NC 常闭。按住时 NO 闭合、NC 断开；松开时 NO 断开、NC 闭合。单击也会触发一次约 0.35 秒的点动动画。</div>
      </div>`;
    }
    case 'switch': {
      const spdt = comp.props.switchType === 'spdt';
      return `<div class="control-block">
        <div class="control-label"><span>开关型号</span><b>${spdt ? '单刀双掷' : '单刀单掷'}</b></div>
        <div class="segmented" data-switch-type>
          <button type="button" class="${spdt ? '' : 'is-active'}" data-value="spst">单刀单掷 SPST</button>
          <button type="button" class="${spdt ? 'is-active' : ''}" data-value="spdt">单刀双掷 SPDT</button>
        </div>
        ${
          spdt
            ? `<div class="control-label" style="margin-top:12px"><span>接通触点</span><b>COM → ${comp.props.position === 'nc' ? 'NC' : 'NO'}</b></div>
               <div class="segmented" data-switch-position>
                 <button type="button" class="${comp.props.position === 'nc' ? '' : 'is-active'}" data-value="no">NO 常开</button>
                 <button type="button" class="${comp.props.position === 'nc' ? 'is-active' : ''}" data-value="nc">NC 常闭</button>
               </div>`
            : `<div class="toggle-row" style="margin-top:10px"><span>开关通断</span><button type="button" class="toggle ${comp.props.closed ? 'is-on' : ''}" data-toggle="closed" aria-label="切换开关"></button></div>`
        }
        <div class="inline-note" style="margin-top:9px">${
          spdt
            ? '公共端 COM 在 NO / NC 两个触点之间切换；另一路保持断开。'
            : '闭合时等效电阻约 1.5 mΩ；断开时回路中断。'
        }</div>
      </div>`;
    }
    case 'bulb':
      return `<div class="control-block">
        <div class="control-label"><span>发光强度</span><b id="insBrightLabel">—</b></div>
        <div class="range-wrap">
          <div class="current-bar" style="margin-top:3px"><span id="insBrightBar"></span></div>
        </div>
        <div class="range-scale"><span>0%</span><span>额定 2.5 V / 0.3 A</span></div>
      </div>`;
    case 'rheostat': {
      const max = Math.max(1, Number(comp.props.maxR) || 20);
      const v = Math.max(0, Math.min(max, Number(comp.props.value) || 0));
      const quickValues = [...new Set([0, max * 0.25, max * 0.5, max * 0.75, max].map((x) => Math.round(x)))];
      return `<div class="control-block">
        <div class="control-label"><span>最大阻值</span><b>${formatNumber(max, 0)} Ω</b></div>
        <div class="max-r-field">
          <input type="number" data-max-r min="1" max="200" step="1" value="${max}" aria-label="滑动变阻器最大阻值" />
          <span>Ω</span>
          <button type="button" class="tiny-btn" data-action="apply-max-r">应用</button>
        </div>
        <div class="inline-note">最大阻值可在 1–200 Ω 之间自行设置；调小后接入阻值会自动限制在新范围内。</div>
        <div class="control-label" style="margin-top:14px"><span>接入电阻</span><b id="insPropLabel">${formatNumber(v, 0)} Ω</b></div>
        <div class="range-with-input">
          <div class="range-wrap">
            <input type="range" data-prop="value" min="0" max="${max}" step="0.5" value="${v}" aria-label="接入电阻" style="--fill:${pct(v, 0, max)}%" />
            <div class="range-scale"><span>0 Ω</span><span>${max} Ω</span></div>
          </div>
          <label class="value-editor">
            <input type="number" data-number-prop="value" min="0" max="${max}" step="0.1" value="${v}" aria-label="手动输入接入电阻" />
            <span>Ω</span>
          </label>
        </div>
        <div class="segmented" data-quick="value">
          ${quickValues.map((x) => `<button type="button" class="${x === v ? 'is-active' : ''}" data-value="${x}">${x}Ω</button>`).join('')}
        </div>
      </div>`;
    }
    case 'ammeter': {
      const r = Number(comp.props.range) || 0.6;
      return `<div class="control-block">
        <div class="control-label"><span>量程</span><b>${r} A</b></div>
        <div class="segmented" data-range="range">
          ${[0.6, 3].map((x) => `<button type="button" class="${x === r ? 'is-active' : ''}" data-value="${x}">0–${x} A</button>`).join('')}
        </div>
        ${internalControls(comp, 0.01, 2)}
        <div class="inline-note">电流表应串联接入电路，正接线柱接电源正极一侧。</div>
      </div>`;
    }
    case 'voltmeter': {
      const r = Number(comp.props.range) || 3;
      return `<div class="control-block">
        <div class="control-label"><span>量程</span><b>${r} V</b></div>
        <div class="segmented" data-range="range">
          ${[3, 15].map((x) => `<button type="button" class="${x === r ? 'is-active' : ''}" data-value="${x}">0–${x} V</button>`).join('')}
        </div>
        <div class="inline-note">电压表应并联在被测元件两端，内阻按 1 MΩ 处理。</div>
      </div>`;
    }
    case 'capacitor': {
      const uF = Math.max(1, Number(comp.props.capacitance) || 1000);
      return `<div class="control-block">
        <div class="control-label"><span>电容值</span><b>${formatNumber(uF, 0)} µF</b></div>
        <div class="range-with-input">
          <div class="range-wrap">
            <input type="range" data-prop="capacitance" min="10" max="10000" step="10" value="${uF}" aria-label="电容值" style="--fill:${pct(uF, 10, 10000)}%" />
            <div class="range-scale"><span>10 µF</span><span>10000 µF</span></div>
          </div>
          <label class="value-editor">
            <input type="number" data-number-prop="capacitance" min="1" max="10000" step="1" value="${uF}" aria-label="手动输入电容值" />
            <span>µF</span>
          </label>
        </div>
        <div class="segmented" data-quick="capacitance">
          ${[100, 470, 1000, 4700].map((x) => `<button type="button" class="${x === uF ? 'is-active' : ''}" data-value="${x}">${x} µF</button>`).join('')}
        </div>
        <div class="inline-note">电容在直流稳态相当于开路；接通 / 断开时会充放电。耐压按 ${formatNumber(comp.props.voltageRating, 0)} V 处理。</div>
      </div>`;
    }
    case 'resistor': {
      const r = Number(comp.props.resistance) || 10;
      return `<div class="control-block">
        <div class="control-label"><span>定值电阻</span><b id="insPropLabel">${formatNumber(r, 0)} Ω</b></div>
        <div class="range-with-input">
          <div class="range-wrap">
            <input type="range" data-prop="resistance" min="1" max="100" step="1" value="${r}" aria-label="定值电阻" style="--fill:${pct(r, 1, 100)}%" />
            <div class="range-scale"><span>1 Ω</span><span>100 Ω</span></div>
          </div>
          <label class="value-editor">
            <input type="number" data-number-prop="resistance" min="1" max="100" step="1" value="${r}" aria-label="手动输入定值电阻" />
            <span>Ω</span>
          </label>
        </div>
        <div class="segmented" data-quick="resistance">
          ${[5, 10, 22, 47, 100].map((x) => `<button type="button" class="${x === r ? 'is-active' : ''}" data-value="${x}">${x}Ω</button>`).join('')}
        </div>
      </div>`;
    }
    case 'transformer': {
      const ratio = Math.max(0.1, Math.min(20, Number(comp.props.ratio) || 2));
      return `<div class="control-block">
        <div class="control-label"><span>匝数比 N₂ / N₁</span><b id="insPropLabel">${formatNumber(ratio, 1)}</b></div>
        <div class="range-with-input">
          <div class="range-wrap">
            <input type="range" data-prop="ratio" min="0.1" max="10" step="0.1" value="${ratio}" aria-label="变压器匝数比" style="--fill:${pct(ratio, 0.1, 10)}%" />
            <div class="range-scale"><span>0.1</span><span>10</span></div>
          </div>
          <label class="value-editor">
            <input type="number" data-number-prop="ratio" min="0.1" max="10" step="0.1" value="${ratio}" aria-label="手动输入变压器匝数比" />
          </label>
        </div>
        <div class="segmented" data-quick="ratio">
          ${[0.5, 1, 2, 5].map((x) => `<button type="button" class="${x === ratio ? 'is-active' : ''}" data-value="${x}">${x}:1</button>`).join('')}
        </div>
        <div class="inline-note">N₂/N₁ = ${formatNumber(ratio, 1)} 仅表示绕组比。直流稳态不会产生持续感应电动势，次级保持 0 V；实际变压器需要交流电。</div>
      </div>`;
    }
    case 'motor':
      return `<div class="control-block">
        <div class="control-label"><span>直流电机</span><b id="motorRpm">—</b></div>
        <div class="inline-note">额定电压约 ${formatNumber(comp.props.ratedV, 1)} V，线圈电阻按 ${formatNumber(comp.props.resistance, 0)} Ω 处理。通电后转子旋转。</div>
      </div>`;
    case 'led': {
      const colors = ['#ff5b4d', '#ffd166', '#65e37a', '#57c7ff', '#b78cff', '#f4f1e7'];
      return `<div class="control-block">
        <div class="control-label"><span>LED 颜色</span><b>${comp.props.color || '#ff5b4d'}</b></div>
        <div class="color-swatches">
          ${colors
            .map(
              (color) =>
                `<button type="button" class="color-swatch ${color === comp.props.color ? 'is-active' : ''}" data-led-color="${color}" style="--swatch:${color}" aria-label="LED 颜色 ${color}"></button>`,
            )
            .join('')}
        </div>
        <div class="inline-note">正向导通阈值约 ${formatNumber(comp.props.vf, 1)} V；额定电流 ${formatNumber((Number(comp.props.maxA) || 0.02) * 1000, 0)} mA。交流峰值需超过导通阈值，并建议串联限流电阻。</div>
      </div>`;
    }
    case 'npn':
    case 'pnp':
      return `<div class="control-block">
        <div class="control-label"><span>${comp.type === 'npn' ? 'NPN' : 'PNP'} 简化模型</span><b id="semiState">—</b></div>
        <div class="inline-note">B-E 视为 10 kΩ 基极电阻；当 B-E 电压超过约 0.68 V 时，C-E 近似导通。用于理解开关/放大概念，不作为精确器件模型。</div>
      </div>`;
    case 'mosfet':
      return `<div class="control-block">
        <div class="control-label"><span>N 沟道 MOSFET</span><b id="semiState">—</b></div>
        <div class="inline-note">栅极输入阻抗约 1 MΩ；当 V<sub>GS</sub> 超过约 2.1 V 时，D-S 近似导通。</div>
      </div>`;
    case 'scr':
      return `<div class="control-block">
        <div class="control-label"><span>可控硅</span><b id="semiState">—</b></div>
        <div class="inline-note">门极触发后阳极-阴极保持导通，直到电流低于保持电流。用于了解晶闸管的自锁特性。</div>
      </div>`;
    case 'diode':
      return `<div class="control-block">
        <div class="control-label"><span>二极管</span><b id="semiState">—</b></div>
        <div class="inline-note">阳极 A 电位高于阴极 K 时导通，反向截止；正向阈值按 ${formatNumber(comp.props.vf, 2)} V 处理。</div>
      </div>`;
    case 'relayAux': {
      const relay = state.components.find((c) => c.type === 'relay' && c.id === comp.props.relayId);
      return `<div class="control-block">
        <div class="control-label"><span>辅助触点</span><b>SPDT · COM / NO / NC</b></div>
        <div class="control-label" style="margin-top:10px"><span>联动继电器</span><b>${relay ? relay.id.slice(-4).toUpperCase() : '未连接'}</b></div>
        <div class="control-label" style="margin-top:8px"><span>当前状态</span><b id="auxState">—</b></div>
        <div class="inline-note">把辅助触点拖到继电器附近会自动吸附到继电器上方；继续添加会向上堆叠，可无限增加触点组。</div>
      </div>`;
    }
    case 'relay':
      return `<div class="control-block">
        <div class="control-label"><span>触点组</span><b>SPDT · COM / NO / NC</b></div>
        <div class="readout-grid" style="margin-top:8px">
          <div class="readout-cell"><span>线圈电阻</span><strong>${formatNumber(comp.props.coilR, 0)} <em>Ω</em></strong></div>
          <div class="readout-cell"><span>吸合电流</span><strong>${formatNumber(comp.props.pullIn * 1000, 0)} <em>mA</em></strong></div>
        </div>
        <div class="inline-note">线圈通电吸合时 COM→NO 接通；释放时 COM→NC 接通，可同时控制两条互斥回路。</div>
      </div>`;
    case 'bell':
      return `<div class="control-block">
        <div class="control-label"><span>额定电压</span><b>${formatNumber(comp.props.ratedV, 1)} V</b></div>
        <div class="readout-grid" style="margin-top:8px">
          <div class="readout-cell"><span>线圈电阻</span><strong>${formatNumber(comp.props.resistance, 0)} <em>Ω</em></strong></div>
          <div class="readout-cell"><span>工作方式</span><strong>电磁敲击</strong></div>
        </div>
        <div class="inline-note">电流通过电磁铁周期性吸引衔铁，小锤敲击铃碗发出声音。</div>
      </div>`;
    default:
      return '';
  }
}

function readoutsFor(comp) {
  if (comp.type === 'transformer') {
    return `<div class="readout-grid">
      <div class="readout-cell"><span>初级电压</span><strong><b id="insU">—</b> <em>V</em></strong></div>
      <div class="readout-cell"><span>初级电流</span><strong><b id="insI">—</b> <em>A</em></strong></div>
      <div class="readout-cell"><span>次级电压</span><strong><b id="insSecU">—</b> <em>V</em></strong></div>
      <div class="readout-cell"><span>次级电流</span><strong><b id="insSecI">—</b> <em>A</em></strong></div>
    </div>`;
  }
  return `<div class="readout-grid">
    <div class="readout-cell"><span>端电压 U</span><strong><b id="insU">—</b> <em>V</em></strong></div>
    <div class="readout-cell"><span>电流 I</span><strong><b id="insI">—</b> <em>A</em></strong></div>
    <div class="readout-cell"><span>电阻 R</span><strong><b id="insR">—</b> <em>Ω</em></strong></div>
    <div class="readout-cell"><span>功率 P</span><strong><b id="insP">—</b> <em>W</em></strong></div>
  </div>`;
}

function badgesFor(comp) {
  const def = TYPES[comp.type];
  const base = [
    `<span class="state-pill"><i></i>${def.en}</span>`,
    comp.type === 'battery'
      ? `<span class="state-pill off"><i></i>${comp.props.hasInternal === false ? '理想电源' : `内阻 ${formatNumber(comp.props.internal, 2)} Ω`}</span>`
      : comp.type === 'acSource'
        ? `<span class="state-pill off"><i></i>AC · ${formatNumber(comp.props.frequency, 1)} Hz · ${comp.props.hasInternal === false ? '理想' : `内阻 ${formatNumber(comp.props.internal, 2)} Ω`}</span>`
        : comp.type === 'ammeter'
          ? `<span class="state-pill off"><i></i>${comp.props.hasInternal === false ? '理想电流表' : `内阻 ${formatNumber(comp.props.internal, 2)} Ω`}</span>`
          : comp.type === 'capacitor'
            ? `<span class="state-pill off"><i></i>${formatNumber(comp.props.capacitance, 0)} µF · ${formatNumber(comp.props.voltageRating, 0)} V</span>`
            : isMomentaryType(comp.type)
              ? `<span class="state-pill" data-live="button"><i></i><span>松开</span></span>`
              : comp.type === 'relayAux'
                ? `<span class="state-pill off" data-live="aux"><i></i><span>辅助触点</span></span>`
      : comp.type === 'relay'
        ? '<span class="state-pill" data-live="relay"><i></i><span>COM→NC</span></span>'
        : comp.type === 'bell'
          ? '<span class="state-pill" data-live="bell"><i></i><span>待机</span></span>'
          : comp.type === 'switch'
            ? `<span class="state-pill ${comp.props.switchType === 'spdt' || comp.props.closed ? '' : 'off'}" data-live="switch"><i></i><span>${
                comp.props.switchType === 'spdt'
                  ? `COM→${comp.props.position === 'nc' ? 'NC' : 'NO'}`
                  : comp.props.closed
                    ? '闭合'
                    : '断开'
              }</span></span>`
            : comp.type === 'transformer'
              ? `<span class="state-pill off" data-live="transformer"><i></i><span>变压器</span></span>`
            : ['diode', 'led', 'npn', 'pnp', 'mosfet', 'scr', 'motor'].includes(comp.type)
              ? '<span class="state-pill" data-live="semi"><i></i><span>截止</span></span>'
              : '',
  ];
  return `<div class="badge-row">${base.join('')}</div>`;
}

function bindInspector(comp) {
  const body = $('#inspectorBody');
  const range = $('input[type="range"][data-prop]', body);
  if (range) {
    range.addEventListener('input', () => {
      const prop = range.dataset.prop;
      comp.props[prop] = Number(range.value);
      range.style.setProperty('--fill', `${pct(Number(range.value), Number(range.min), Number(range.max))}%`);
      const label = $('#insPropLabel', body);
      if (label) {
        const display = propDisplay(prop);
        label.textContent = `${formatNumber(Number(range.value), display.digits)}${display.unit ? ` ${display.unit}` : ''}`;
      }
      const numberInput = $(`[data-number-prop="${prop}"]`, body);
      if (numberInput) numberInput.value = String(Number(range.value));
      const quick = $(`[data-quick="${prop}"]`, body);
      if (quick) {
        for (const btn of $$('button', quick)) {
          btn.classList.toggle('is-active', Number(btn.dataset.value) === Number(range.value));
        }
      }
      queueSimulation();
    });
    range.addEventListener('change', () => commit('adjust'));
  }

  for (const input of $$('[data-number-prop]', body)) {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        input.blur();
      }
    });
    input.addEventListener('change', () => {
      const prop = input.dataset.numberProp;
      const min = Number(input.min);
      const max = Number(input.max);
      const step = Number(input.step);
      let value = Number(input.value);
      if (!Number.isFinite(value)) value = Number(comp.props[prop]) || min || 0;
      value = clamp(value, Number.isFinite(min) ? min : -Infinity, Number.isFinite(max) ? max : Infinity);
      if (Number.isFinite(step) && step > 0) value = Math.round(value / step) * step;
      const digits = propDisplay(prop).digits;
      value = Number(value.toFixed(Math.max(digits, 2)));
      if (value === Number(comp.props[prop])) {
        input.value = String(value);
        return;
      }
      comp.props[prop] = value;
      commit('number-input');
    });
  }

  const maxInput = $('[data-max-r]', body);
  if (maxInput) {
    const applyMaxR = () => {
      const next = Math.round(clamp(Number(maxInput.value) || 20, 1, 200));
      if (next === Number(comp.props.maxR)) {
        maxInput.value = next;
        return;
      }
      comp.props.maxR = next;
      comp.props.value = Math.min(Number(comp.props.value) || 0, next);
      commit('rheostat-max');
      showToast(`滑动变阻器最大阻值已设为 ${next} Ω`);
    };
    maxInput.addEventListener('change', applyMaxR);
    $('[data-action="apply-max-r"]', body)?.addEventListener('click', applyMaxR);
  }

  for (const btn of $$('[data-quick] button', body)) {
    btn.addEventListener('click', () => {
      const group = btn.closest('[data-quick]');
      const prop = group.dataset.quick;
      comp.props[prop] = Number(btn.dataset.value);
      commit('quick');
    });
  }

  for (const btn of $$('[data-range] button', body)) {
    btn.addEventListener('click', () => {
      const group = btn.closest('[data-range]');
      const prop = group.dataset.range;
      comp.props[prop] = Number(btn.dataset.value);
      commit('range');
    });
  }

  for (const btn of $$('[data-switch-type] button', body)) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.value === 'spdt' ? 'spdt' : 'spst';
      if (next === comp.props.switchType) return;
      comp.props.switchType = next;
      if (next === 'spdt') {
        comp.props.position = comp.props.position === 'nc' ? 'nc' : 'no';
      } else {
        state.wires = state.wires.filter(
          (w) =>
            !(w.a.c === comp.id && w.a.t === 'nc') &&
            !(w.b.c === comp.id && w.b.t === 'nc'),
        );
      }
      commit('switch-type');
      renderInspector();
      showToast(next === 'spdt' ? '已切换为单刀双掷开关' : '已切换为单刀单掷开关');
    });
  }

  for (const btn of $$('[data-switch-position] button', body)) {
    btn.addEventListener('click', () => {
      comp.props.position = btn.dataset.value === 'nc' ? 'nc' : 'no';
      commit('switch-position');
      renderInspector();
    });
  }

  for (const btn of $$('[data-led-color]', body)) {
    btn.addEventListener('click', () => {
      comp.props.color = btn.dataset.ledColor;
      commit('led-color');
      renderInspector();
    });
  }

  for (const toggle of $$('[data-toggle]', body)) {
    toggle.addEventListener('click', () => {
      const prop = toggle.dataset.toggle;
      comp.props[prop] = !comp.props[prop];
      commit('toggle');
      if (prop === 'hasInternal') renderInspector();
    });
  }

  $('[data-action="rotate"]', body)?.addEventListener('click', () => {
    comp.rot = (Number(comp.rot) + 90) % 360;
    state.selected = { kind: 'component', id: comp.id };
    commit('rotate');
    showToast('元件已旋转 90°');
  });
  $('[data-action="repair"]', body)?.addEventListener('click', () => {
    comp.props.damaged = false;
    delete comp.props.damageAt;
    commit('repair');
    showToast(`${TYPES[comp.type].label} 已修复`);
  });
  $('[data-action="duplicate"]', body)?.addEventListener('click', duplicateSelected);
  $('[data-action="delete"]', body)?.addEventListener('click', () => deleteComponent(comp.id));
  $('[data-action="locate"]', body)?.addEventListener('click', () => {
    setView('3d');
    ensure3D().then((instance) => {
      if (!instance) return;
      instance.setSelected({ kind: 'component', id: comp.id });
      setTimeout(() => instance.focusSelected(), 400);
    });
  });
}

function updateInspectorLive() {
  const body = $('#inspectorBody');
  if (!body) return;
  const selection = state.selected;
  if (!selection || selection.kind !== 'component' || !sim) return;
  const comp = state.components.find((c) => c.id === selection.id);
  const d = comp ? sim.byId[comp.id] : null;
  if (!comp || !d) return;
  const set = (id, value) => {
    const el = $('#' + id, body);
    if (el) el.textContent = value;
  };
  set('insU', formatNumber(Math.abs(d.u || 0), 3));
  set('insI', formatNumber(Math.abs(d.i || 0), 3));
  if (comp.type === 'transformer') {
    set('insSecU', formatNumber(Math.abs(d.secondaryU || 0), 3));
    set('insSecI', formatNumber(Math.abs(d.secondaryI || 0), 3));
  }
  const resistance =
    comp.type === 'battery'
      ? comp.props.internal
      : comp.type === 'rheostat'
        ? comp.props.value
        : comp.type === 'bulb'
          ? comp.props.resistance
          : comp.type === 'resistor' || comp.type === 'motor'
            ? comp.props.resistance
            : comp.type === 'diode' || comp.type === 'led'
              ? d.on
                ? comp.props.ron
                : comp.props.roff
              : comp.type === 'npn' || comp.type === 'pnp' || comp.type === 'mosfet' || comp.type === 'scr'
                ? Math.abs(d.i) > 1e-8
                  ? Math.abs(d.u / d.i)
                  : Infinity
                : comp.type === 'switch'
                  ? comp.props.switchType === 'spdt' || comp.props.closed
                    ? d.i
                      ? Math.abs(d.u / d.i)
                      : 0.0015
                    : Infinity
                  : comp.type === 'ammeter'
                    ? 0.01
                    : comp.type === 'voltmeter'
                      ? 1e6
                      : comp.type === 'relay'
                        ? comp.props.coilR
                        : comp.props.resistance;
  set('insR', formatResistance(resistance));
  set('insP', formatNumber(Math.abs(d.p || 0), 3));

  const brightLabel = $('#insBrightLabel', body);
  if (brightLabel) brightLabel.textContent = `${Math.round((d.brightness || 0) * 100)}%`;
  const brightBar = $('#insBrightBar', body);
  if (brightBar) brightBar.style.width = `${Math.min(100, (d.brightness || 0) * 100)}%`;

  const note = $('#inspectorNote', body);
  if (note) {
    const info = noteFor(comp, d);
    note.textContent = info.text;
    note.classList.toggle('is-danger', !!info.danger);
  }

  if (comp.type === 'relay') {
    const pill = $('[data-live="relay"]', body);
    if (pill) {
      pill.classList.toggle('off', !d.engaged);
      const span = $('span', pill);
      if (span) span.textContent = d.engaged ? 'COM→NO' : 'COM→NC';
    }
  }
  if (comp.type === 'bell') {
    const pill = $('[data-live="bell"]', body);
    if (pill) {
      pill.classList.toggle('off', !d.ringing);
      const span = $('span', pill);
      if (span) span.textContent = d.ringing ? '响铃中' : '待机';
    }
  }
  if (comp.type === 'transformer') {
    const pill = $('[data-live="transformer"]', body);
    if (pill) {
      pill.classList.toggle('off', !d.ac);
      const span = $('span', pill);
      if (span) span.textContent = d.ac ? `AC · 感应 ${formatNumber(Math.abs(d.vs || 0), 1)} V` : 'DC · 瞬态感应';
    }
  }
  if (comp.type === 'switch') {
    const spdt = comp.props.switchType === 'spdt';
    const closed = spdt ? true : !!comp.props.closed;
    const pill = $('[data-live="switch"]', body);
    if (pill) {
      pill.classList.toggle('off', !closed);
      const span = $('span', pill);
      if (span) span.textContent = spdt ? `COM → ${comp.props.position === 'nc' ? 'NC' : 'NO'}` : comp.props.closed ? '闭合' : '断开';
    }
    const toggle = $('[data-toggle="closed"]', body);
    if (toggle) toggle.classList.toggle('is-on', !!comp.props.closed);
  }
  const semiState = $('#semiState', body);
  if (semiState) {
    if (comp.type === 'diode' || comp.type === 'led') semiState.textContent = d.on ? '正向导通' : '截止';
    else if (comp.type === 'scr') semiState.textContent = d.on ? '已触发 · 保持导通' : '关断';
    else semiState.textContent = d.on ? '导通' : '截止';
  }
  if (comp.type === 'relayAux') {
    const state = $('#auxState', body);
    if (state) state.textContent = d.engaged ? '吸合 · COM→NO' : '释放 · COM→NC';
    const pill = $('[data-live="aux"]', body);
    if (pill) {
      pill.classList.toggle('off', !d.engaged);
      const span = $('span', pill);
      if (span) span.textContent = d.relayId ? (d.engaged ? '吸合' : '释放') : '未连接';
    }
  }
  if (isMomentaryType(comp.type)) {
    const state = $('#buttonState', body);
    if (state) {
      state.textContent =
        comp.type === 'pushButton4'
          ? comp.props.pressed
            ? '按住 · NO 通 / NC 断'
            : '松开 · NO 断 / NC 通'
          : comp.props.pressed
            ? comp.type === 'pushButtonNO'
              ? '按住 · 导通'
              : '按住 · 断开'
            : comp.type === 'pushButtonNO'
              ? '松开 · 断开'
              : '松开 · 导通';
    }
    const pill = $('[data-live="button"]', body);
    if (pill) {
      pill.classList.toggle('off', !comp.props.pressed);
      const span = $('span', pill);
      if (span) span.textContent = comp.props.pressed ? '按住' : '松开';
    }
  }
  const motorRpm = $('#motorRpm', body);
  if (motorRpm) motorRpm.textContent = d.spinning ? `${Math.round(d.rpm || 0)} rpm` : '停转';
  const semiPill = $('[data-live="semi"]', body);
  if (semiPill) {
    let label = '截止';
    let on = !!d.on;
    if (comp.type === 'motor') {
      on = !!d.spinning;
      label = d.spinning ? '旋转中' : '停转';
    } else if (comp.type === 'scr') {
      label = d.on ? '保持导通' : '关断';
    } else if (comp.type === 'led' || comp.type === 'diode') {
      label = d.on ? '导通' : '截止';
    }
    semiPill.classList.toggle('off', !on);
    const span = $('span', semiPill);
    if (span) span.textContent = label;
  }
}

function noteFor(comp, d) {
  if (comp.props?.damaged) {
    return { text: '元件因超过额定参数已经烧毁，需要修复或更换。', danger: true };
  }
  if (comp.type === 'battery') {
    return {
      text: `电动势 ${formatNumber(comp.props.voltage, 1)} V，${comp.props.hasInternal === false ? '理想电源（内阻 0 Ω）' : `内阻 ${formatNumber(comp.props.internal, 2)} Ω`}，输出电流 ${formatNumber(Math.abs(d.i), 3)} A。`,
      danger: false,
    };
  }
  if (comp.type === 'acSource') {
    return {
      text: `交流演示：峰值 ${formatNumber(comp.props.voltage, 1)} V，频率 ${formatNumber(comp.props.frequency, 1)} Hz，${comp.props.hasInternal === false ? '理想电源（内阻 0 Ω）' : `内阻 ${formatNumber(comp.props.internal, 2)} Ω`}。`,
      danger: false,
    };
  }
  if (comp.type === 'ammeter') {
    return {
      text: `量程 0–${formatNumber(comp.props.range, 1)} A，${comp.props.hasInternal === false ? '理想电流表（内阻 0 Ω）' : `内阻 ${formatNumber(comp.props.internal, 2)} Ω`}。`,
      danger: false,
    };
  }
  if (comp.type === 'capacitor') {
    return {
      text: `${formatNumber(comp.props.capacitance, 0)} µF 电容，端电压 ${formatNumber(Math.abs(d.u), 2)} V，储能约 ${formatNumber((0.5 * (Number(comp.props.capacitance) || 1000) * 1e-6 * d.u * d.u) * 1000, 2)} mJ。直流稳态相当于开路。`,
      danger: false,
    };
  }
  if (isMomentaryType(comp.type)) {
    return {
      text:
        comp.type === 'pushButton4'
          ? `按住时 NO ${d.noClosed ? '导通' : '断开'}、NC ${d.ncClosed ? '导通' : '断开'}；松开自动复位。`
          : `${comp.type === 'pushButtonNO' ? '常开' : '常闭'}点动开关，当前${comp.props.pressed ? '按住' : '松开'}，触点${d.closed ? '导通' : '断开'}。`,
      danger: false,
    };
  }
  if (comp.type === 'relayAux') {
    return {
      text: d.relayId
        ? `与继电器 ${d.relayId.slice(-4).toUpperCase()} 联动：线圈${d.engaged ? '吸合' : '释放'}，COM→${d.engaged ? 'NO' : 'NC'}。`
        : '尚未连接到继电器，把辅助触点拖到继电器附近会自动吸附。',
      danger: false,
    };
  }
  if (comp.type === 'bulb') {
    if (d.overload) return { text: '灯泡实际电压超过额定值，实验中有烧毁风险，请调大变阻器电阻。', danger: true };
    return { text: `实际功率 ${formatNumber(Math.abs(d.p), 2)} W，亮度约为额定功率的 ${Math.round((d.brightness || 0) * 100)}%。`, danger: false };
  }
  if (comp.type === 'rheostat') {
    if (d.overload) return { text: `通过电流 ${formatNumber(Math.abs(d.i), 2)} A，超过 2 A 额定电流，请增大接入电阻。`, danger: true };
    return { text: `当前接入 ${formatNumber(comp.props.value, 0)} Ω，两端电压 ${formatNumber(Math.abs(d.u), 2)} V。`, danger: false };
  }
  if (comp.type === 'transformer') {
    return {
      text: d.ac
        ? `交流供电：初级 ${formatNumber(Math.abs(d.vp || 0), 2)} V，次级感应 ${formatNumber(Math.abs(d.vs || 0), 2)} V，N₂/N₁ = ${formatNumber(comp.props.ratio, 1)}。`
        : `初级 ${formatNumber(Math.abs(d.vp || d.u || 0), 2)} V / ${formatNumber(Math.abs(d.ip || d.i || 0), 3)} A，次级 ${formatNumber(Math.abs(d.vs || 0), 2)} V。直流稳态不能通过变压器变压；接通/断开瞬间会出现感应脉冲，实际持续变压需要交流电。`,
      danger: false,
    };
  }
  if (comp.type === 'relay') {
    return {
      text: d.engaged
        ? `线圈电流 ${formatNumber(Math.abs(d.i) * 1000, 0)} mA，已吸合：COM→NO 接通，触点电流 ${formatNumber(Math.abs(d.contactI || 0), 3)} A。`
        : `线圈电流 ${formatNumber(Math.abs(d.i) * 1000, 0)} mA，尚未吸合：COM→NC 接通。`,
      danger: !!d.overload,
    };
  }
  if (comp.type === 'bell') {
    return d.ringing
      ? { text: '电铃正在工作：电磁铁吸引衔铁，小锤连续敲击铃碗。', danger: false }
      : { text: '没有足够电流通过，电铃保持待机。', danger: false };
  }
  if (comp.type === 'ammeter') {
    return { text: d.overRange ? `读数 ${formatNumber(d.reading, 2)} A 超过当前量程，请换用更大量程。` : `当前读数 ${formatNumber(d.reading, 3)} A，电流表串联接入。`, danger: !!d.overRange };
  }
  if (comp.type === 'voltmeter') {
    return { text: d.overRange ? `读数 ${formatNumber(d.reading, 2)} V 超过当前量程，请换用更大量程。` : `当前读数 ${formatNumber(d.reading, 3)} V，电压表并联接入。`, danger: !!d.overRange };
  }
  if (comp.type === 'switch') {
    if (comp.props.switchType === 'spdt') {
      return {
        text: `单刀双掷开关：公共端 COM 当前接通 ${comp.props.position === 'nc' ? 'NC 常闭' : 'NO 常开'} 触点。`,
        danger: false,
      };
    }
    return { text: comp.props.closed ? '开关闭合，回路导通。' : '开关断开，回路中没有持续电流。', danger: false };
  }
  if (comp.type === 'resistor') {
    return {
      text: `定值电阻 ${formatNumber(comp.props.resistance, 0)} Ω，实际功率 ${formatNumber(Math.abs(d.p), 2)} W。${d.overload ? '超过 2 W 教学额定值。' : ''}`,
      danger: !!d.overload,
    };
  }
  if (comp.type === 'motor') {
    return {
      text: d.spinning ? `电机旋转，电流 ${formatNumber(Math.abs(d.i), 3)} A，估算转速 ${Math.round(d.rpm || 0)} rpm。` : '电机两端没有足够电压，转子停转。',
      danger: !!d.overload,
    };
  }
  if (comp.type === 'diode') {
    return { text: d.on ? `二极管正向导通，压降约 ${formatNumber(Math.abs(d.u), 2)} V。` : '二极管反向截止，回路中几乎没有电流。', danger: !!d.overload };
  }
  if (comp.type === 'led') {
    if (d.on) {
      return {
        text: `LED 正向发光，电流约 ${formatNumber(Math.abs(d.i) * 1000, 1)} mA。${Math.abs(d.i) > 0.04 ? '电流过大，请串联限流电阻。' : ''}`,
        danger: !!d.overload,
      };
    }
    return {
      text: sim?.hasAc
        ? `LED 当前截止：交流瞬时电压未超过约 ${formatNumber(comp.props.vf, 1)} V 的正向导通阈值，或正处于负半周。需要交流峰值超过阈值，并串联限流电阻。`
        : 'LED 未正向导通，不发光。',
      danger: false,
    };
  }
  if (comp.type === 'npn' || comp.type === 'pnp') {
    return {
      text: d.on
        ? `B-E 导通，C-E 近似闭合；基极电流约 ${formatNumber(Math.abs(d.ib) * 1000, 2)} mA，集电极电流约 ${formatNumber(Math.abs(d.ic) * 1000, 1)} mA。`
        : `B-E 电压不足以开启三极管；当前 V_BE 约 ${formatNumber(Math.abs(d.ube || d.ueb || 0), 2)} V。`,
      danger: false,
    };
  }
  if (comp.type === 'mosfet') {
    return {
      text: d.on ? `V_GS 约 ${formatNumber(d.ugs, 2)} V，D-S 导通。` : `V_GS 约 ${formatNumber(d.ugs || 0, 2)} V，未达到开启阈值。`,
      danger: false,
    };
  }
  if (comp.type === 'scr') {
    return {
      text: d.on ? '可控硅已触发并自锁导通；只有阳极电流降到保持电流以下才会关断。' : `门极电压 ${formatNumber(d.ugk || 0, 2)} V，尚未触发。`,
      danger: false,
    };
  }
  return { text: '', danger: false };
}

/* ------------------------------------------------------------------ */
/* tips                                                               */
/* ------------------------------------------------------------------ */

function updateTip() {
  const tip = $('#tipText');
  const formula = $('#tipFormula');
  if (!tip || !formula) return;
  if (!state.components.length) {
    tip.textContent = '从左侧元件库点击或拖入元件，先放一个电池电源开始。';
    formula.textContent = '添加元件 → 接线 → 点击元件调节参数';
    return;
  }
  if (state.selected?.kind === 'multi') {
    const count = selectedComponentIds().length;
    tip.textContent = `已框选 ${count} 个元件。拖动任意一个选中元件，整个电路会一起移动。`;
    formula.textContent = '框选 → 拖动任一选中元件 → 整体移动';
    return;
  }
  const selected = state.selected?.kind === 'component' ? state.components.find((c) => c.id === state.selected.id) : null;
  if (sim?.shortCircuit) {
    tip.textContent = '电流异常增大，可能发生了电源短路。请立即断开开关并检查接线。';
    formula.textContent = 'I↑↑  →  P = I²R  →  元件过热';
    return;
  }
  if (selected) {
    if (selected.type === 'rheostat') {
      tip.textContent = '移动滑片改变接入电阻，观察电流表与小灯泡亮度如何随之变化。';
      formula.textContent = 'I = U / (R灯 + R滑 + r)';
      return;
    }
    if (selected.type === 'relay') {
      tip.textContent = '继电器用小电流控制大电流：线圈通电后吸合，常开触点闭合，工作回路接通。';
      formula.textContent = 'I线圈 > I吸合  →  触点闭合';
      return;
    }
    if (selected.type === 'bulb') {
      tip.textContent = '灯泡的亮度由实际功率决定。实际电压接近额定值时，发光最稳定。';
      formula.textContent = 'P实 = U实 · I实';
      return;
    }
    if (selected.type === 'ammeter' || selected.type === 'voltmeter') {
      tip.textContent =
        selected.type === 'ammeter'
          ? '电流表串联在电路中，电流从正接线柱流入、负接线柱流出。'
          : '电压表并联在被测元件两端，测量该元件两端的电压。';
      formula.textContent = selected.type === 'ammeter' ? 'I = U / R总' : 'U = U1 = U2（并联）';
      return;
    }
    if (selected.type === 'switch') {
      tip.textContent = '开关控制整个回路的通断。闭合开关后，再观察右侧读数与 3D 实物动画。';
      formula.textContent = '开关闭合 → 回路导通';
      return;
    }
    if (selected.type === 'bell') {
      tip.textContent = '电铃内部由电磁铁和衔铁组成，电流通过时小锤持续敲击铃碗。';
      formula.textContent = '电磁铁通电 → 吸引衔铁 → 敲击';
      return;
    }
    if (selected.type === 'battery') {
      tip.textContent = '电池提供持续电压。实际电源存在内阻，输出电流越大，端电压下降越多。';
      formula.textContent = 'U端 = E − I · r';
      return;
    }
  }
  if (!sim?.hasBattery) {
    tip.textContent = '先添加一个电池电源，再用导线把元件连成闭合回路。';
    formula.textContent = '回路 = 电源 + 用电器 + 导线 + 开关';
    return;
  }
  if (!sim.active) {
    tip.textContent = '回路尚未闭合。检查开关是否闭合、接线柱是否都连上了导线。';
    formula.textContent = '断路：I = 0';
    return;
  }
  tip.textContent = state.note || '观察电流表读数，尝试移动滑片改变电路中的电流。';
  formula.textContent = 'I = U / R总';
}

/* ------------------------------------------------------------------ */
/* 3D                                                                  */
/* ------------------------------------------------------------------ */

async function ensure3D() {
  if (lab3d?.ready) return lab3d;
  if (threeInitFailed) return null;
  const loading = $('#threeLoading');
  if (loading) loading.hidden = false;

  if (!Lab3DClass) {
    try {
      if (!lab3dModulePromise) lab3dModulePromise = import('./lab3d.js');
      const mod = await lab3dModulePromise;
      Lab3DClass = mod.Lab3D;
    } catch (err) {
      console.error(err);
      threeInitFailed = true;
      if (loading) loading.hidden = true;
      $('#webglFallback').hidden = false;
      showToast('3D 引擎加载失败，请刷新页面重试');
      return null;
    }
  }

  if (lab3d) {
    if (loading) loading.hidden = true;
    return lab3d;
  }

  try {
    lab3d = new Lab3DClass($('#lab3d'), {
      onComponentClick: (id) => handle3DComponentClick(id),
      onSelect: (selection) => {
        state.selected = selection;
        diagram.setSelection(selection);
        renderInspector();
        lab3d?.setSelected(selectionFor3D(selection));
      },
      onError: (message) => {
        threeInitFailed = true;
        $('#webglFallback').hidden = false;
        showToast(message);
      },
    });
    if (!lab3d.ready) {
      threeInitFailed = true;
      lab3d = null;
      $('#webglFallback').hidden = false;
      return null;
    }
    lab3d.setState(state, true);
    lab3d.setSimulation(sim);
    lab3d.setLabelsVisible(labelsOn);
    lab3d.setSelected(selectionFor3D());
  } catch (err) {
    console.error(err);
    threeInitFailed = true;
    lab3d = null;
    $('#webglFallback').hidden = false;
    showToast('3D 视图初始化失败');
    return null;
  } finally {
    if (loading) loading.hidden = true;
  }
  return lab3d;
}

function handle3DComponentClick(id) {
  const comp = state.components.find((c) => c.id === id);
  if (!comp) return;
  state.selected = { kind: 'component', id };
  diagram.setSelection(state.selected);
  renderInspector();
  if (comp.type === 'switch') {
    if (comp.props.switchType === 'spdt') {
      comp.props.position = comp.props.position === 'nc' ? 'no' : 'nc';
      commit('toggle-switch');
      showToast(`开关切换到 ${comp.props.position === 'nc' ? 'NC 常闭' : 'NO 常开'} 触点`);
    } else {
      comp.props.closed = !comp.props.closed;
      commit('toggle-switch');
      showToast(comp.props.closed ? '开关已闭合' : '开关已断开');
    }
  } else {
    lab3d?.setSelected(state.selected);
    simulateNow();
  }
  if (canvasFocus) ensureFocusInspector();
}

function sync3D(force = false) {
  if (!lab3d || currentView !== '3d') return;
  lab3d.setState(state, force);
  lab3d.setSimulation(sim);
  lab3d.setSelected(selectionFor3D());
}

/* ------------------------------------------------------------------ */
/* plotter                                                             */
/* ------------------------------------------------------------------ */

function initPlotter() {
  plotter = new Plotter({
    panel: $('#plotterPanel'),
    canvas: $('#plotCanvas'),
    picker: $('#seriesPicker'),
    legend: $('#plotLegend'),
    analysis: $('#plotAnalysis'),
    empty: $('#plotEmpty'),
    countEl: $('#seriesCount'),
    pauseBtn: $('#plotPause'),
    clearBtn: $('#plotClear'),
    windowSelect: $('#plotWindow'),
    expandBtn: $('#plotExpand'),
    closeBtn: $('#plotClose'),
    liveLabel: $('#plotLive'),
    xAxisSelect: $('#plotXAxis'),
    xHint: $('#plotXHint'),
    getComponents: () => state.components,
    getCircuit: () => ({ components: state.components, wires: state.wires }),
    getSim: () => sim,
    onToast: (message) => showToast(message),
    onOpenChange: (open) => {
      for (const btn of [$('#plotterBtn'), $('#hudPlotter')]) {
        if (!btn) continue;
        btn.classList.toggle('is-active', open);
        btn.setAttribute('aria-pressed', String(open));
      }
      setToolHint(open ? '实时采样中 · 在左侧选择 U / I / P 曲线' : '实时曲线已收起');
    },
  });
  plotter.setComponents(state.components);
}

/* ------------------------------------------------------------------ */
/* canvas focus                                                        */
/* ------------------------------------------------------------------ */

function setCanvasFocus(on) {
  canvasFocus = !!on;
  document.body.classList.toggle('canvas-focus', canvasFocus);
  const btn = $('#canvasFocusBtn');
  if (btn) {
    btn.classList.toggle('is-active', canvasFocus);
    btn.setAttribute('aria-pressed', String(canvasFocus));
    const label = btn.querySelector('span');
    if (label) label.textContent = canvasFocus ? '退出' : '大画布';
    btn.title = canvasFocus ? '退出大画布 (F)' : '放大画布 (F)';
  }
  if (!canvasFocus) closeFocusDrawers(false);
  setToolHint(
    canvasFocus
      ? '大画布模式 · 点击元件即可调节参数，按 F 退出'
      : '拖动空白框选多个元件；空格 + 拖动平移画布',
  );
  requestAnimationFrame(() => {
    diagram?.applyView();
    lab3d?.resize();
  });
  if (canvasFocus) showToast('大画布已开启，按 F 退出');
}

function closeFocusDrawers(updateHint = true) {
  $$('.palette-panel, .side-panel').forEach((panel) => panel.classList.remove('is-drawer-open'));
  $$('#hudPalette, #hudInspector').forEach((btn) => btn.classList.remove('is-active'));
  activeFocusDrawer = null;
  if (updateHint && canvasFocus) setToolHint('大画布模式 · 点击元件即可调节参数');
}

function ensureFocusInspector() {
  if (!canvasFocus) return;
  const target = $('.side-panel');
  if (!target) return;
  if (!target.classList.contains('is-drawer-open')) toggleFocusDrawer('inspector');
}

function toggleFocusDrawer(which) {
  if (!canvasFocus) setCanvasFocus(true);
  const target = which === 'palette' ? $('.palette-panel') : $('.side-panel');
  if (!target) return;
  const willOpen = !target.classList.contains('is-drawer-open');
  closeFocusDrawers(false);
  if (willOpen) {
    target.classList.add('is-drawer-open');
    activeFocusDrawer = which;
    const btn = which === 'palette' ? $('#hudPalette') : $('#hudInspector');
    btn?.classList.add('is-active');
    setToolHint(which === 'palette' ? '选择元件添加到大画布' : '调整选中元件的参数');
    if (which === 'inspector' && !state.selected) {
      setToolHint('先在画布中选中一个元件，再查看属性');
    }
  }
}

/* ------------------------------------------------------------------ */
/* view / chrome                                                       */
/* ------------------------------------------------------------------ */

function setView(view, { silent = false } = {}) {
  if (view !== '2d' && view !== '3d') return;
  currentView = view;
  document.body.dataset.view = view;
  $('#view2d').classList.toggle('is-active', view === '2d');
  $('#view3d').classList.toggle('is-active', view === '3d');
  for (const btn of $$('.view-btn')) btn.classList.toggle('is-active', btn.dataset.view === view);
  for (const btn of $$('[data-focus-view]')) {
    btn.classList.toggle('is-active', btn.dataset.focusView === view);
  }
  if (view === '3d') {
    ensure3D().then((instance) => {
      if (!instance || currentView !== '3d') return;
      instance.setState(state);
      instance.setSimulation(sim);
      instance.setSelected(selectionFor3D());
      requestAnimationFrame(() => {
        instance.show();
        instance.resize();
      });
    });
    setToolHint('拖动旋转 · 滚轮缩放 · 点击元件选择');
  } else {
    lab3d?.hide();
    setToolHint('拖动空白框选多个元件；空格 + 拖动平移画布');
    diagram?.render();
  }
  if (!silent) {
    setTimeout(() => {
      updateReadings();
      updateInspectorLive();
    }, 30);
  }
}

function bindChrome() {
  bindMomentaryButtons();
  for (const btn of $$('.view-btn')) {
    btn.addEventListener('click', () => setView(btn.dataset.view));
  }
  for (const btn of $$('[data-focus-view]')) {
    btn.addEventListener('click', () => setView(btn.dataset.focusView));
  }
  for (const btn of $$('[data-tool]')) {
    btn.addEventListener('click', () => {
      setTool(btn.dataset.tool);
    });
  }
  $('#undoBtn').addEventListener('click', undo);
  $('#redoBtn').addEventListener('click', redo);
  $('#hudUndo').addEventListener('click', undo);
  $('#hudRedo').addEventListener('click', redo);
  $('#saveProjectBtn').addEventListener('click', saveProject);
  $('#exportSvgBtn').addEventListener('click', exportSchematic);
  $('#importProjectBtn').addEventListener('click', () => $('#importProjectFile').click());
  $('#importProjectFile').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (file) await importProject(file);
    event.target.value = '';
  });
  $('#zoomIn').addEventListener('click', () => diagram.zoomBy(1.3));
  $('#zoomOut').addEventListener('click', () => diagram.zoomBy(1 / 1.3));
  $('#zoomValue').addEventListener('click', () => {
    diagram.resetView();
    showToast('画布缩放已恢复 100%');
  });
  $('#zoomFit').addEventListener('click', () => {
    diagram.resetView();
    setToolHint('已适应画布 · 拖动空白框选 / 空格 + 拖动平移');
  });
  $('#plotterBtn').addEventListener('click', () => plotter?.toggle());
  $('#hudPlotter').addEventListener('click', () => plotter?.toggle());
  $('#fullscreenBtn').addEventListener('click', toggleFullscreen);
  $('#hudFullscreen').addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', syncFullscreenUi);
  $('#canvasFocusBtn').addEventListener('click', () => setCanvasFocus(!canvasFocus));
  $('#hudExit').addEventListener('click', () => setCanvasFocus(false));
  $('#hudPalette').addEventListener('click', () => toggleFocusDrawer('palette'));
  $('#hudInspector').addEventListener('click', () => toggleFocusDrawer('inspector'));
  $$('[data-close-drawer]').forEach((btn) =>
    btn.addEventListener('click', () => {
      closeFocusDrawers();
    }),
  );
  $('#sampleSelect').addEventListener('change', (e) => loadExample(e.target.value));
  $('#resetExampleBtn').addEventListener('click', () => loadExample(state.id, true));
  $('#helpBtn').addEventListener('click', openHelp);
  $('#soundBtn').addEventListener('click', toggleSound);
  $('#labelsBtn').addEventListener('click', () => {
    labelsOn = !labelsOn;
    $('#labelsBtn').classList.toggle('is-active', labelsOn);
    lab3d?.setLabelsVisible(labelsOn);
    showToast(labelsOn ? '已显示 3D 标签' : '已隐藏 3D 标签');
  });
  $('#cameraBtn').addEventListener('click', () => {
    lab3d?.resetCamera();
    showToast('视角已重置');
  });
  $('#focusBtn').addEventListener('click', () => {
    if (!state.selected) {
      showToast('请先在 3D 中点击要聚焦的元件');
      return;
    }
    lab3d?.focusSelected();
  });
  for (const el of $$('[data-close-modal]')) el.addEventListener('click', closeHelp);

  document.addEventListener('pointerdown', unlockAudio, { once: true });
  $('#lab3d').addEventListener('pointerdown', unlockAudio);
  stageToastEl.addEventListener('transitionend', () => {
    if (!stageToastEl.classList.contains('is-visible')) stageToastEl.textContent = '';
  });
}

function setTool(tool, silent = false, render = true) {
  if (!['select', 'wire', 'delete'].includes(tool)) return;
  state.mode = tool;
  diagram.setMode(tool, render);
  for (const btn of $$('[data-tool]')) btn.classList.toggle('is-active', btn.dataset.tool === tool);
  if (!silent) {
    setToolHint(
      tool === 'wire'
        ? '点击第一个接线柱，再点画布添加转角，最后点目标接线柱'
        : tool === 'delete'
          ? '删除模式：直接点击元件或导线，无需先选中'
          : '拖动空白框选多个元件；空格 + 拖动平移画布',
    );
    if (tool === 'delete') showToast('删除模式：直接点击元件或导线，无需先选中');
  }
}

function setToolHint(message) {
  const el = $('#toolHint');
  if (!el) return;
  el.textContent = message;
}

function loadExample(id, reset = false) {
  const blank = id === 'blank';
  const example = blank ? blankState() : cloneExample(id);
  state = normalizeState(example);
  normalizeRelayAuxiliaries();
  state.selected = null;
  state.edited = false;
  undoStack = [];
  redoStack = [];
  lastSnapshot = snapshot();
  diagram.setState(state);
  diagram.setMode('select', false);
  diagram.resetView();
  setTool('select', true, false);
  if (lab3d && currentView === '3d') lab3d.setState(state, true);
  plotter?.setComponents(state.components, { reset: true });
  updateMeta();
  updateHistoryButtons();
  renderInspector();
  simulateNow(true);
  persist();
  showToast(
    blank
      ? '已切换到空白画布'
      : reset
        ? '已恢复当前示例'
        : `已载入「${state.title}」`,
  );
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function safeFilename(title) {
  return String(title || '电路').replace(/[\\/:*?"<>|]/g, '_');
}

function saveProject() {
  const payload = {
    app: 'electricity-lab',
    version: 1,
    exportedAt: new Date().toISOString(),
    circuit: JSON.parse(snapshot()),
  };
  downloadBlob(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }),
    `${safeFilename(state.title)}.json`,
  );
  showToast('电路已保存为 JSON 文件');
}

async function importProject(file) {
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const circuit = parsed.circuit || parsed;
    if (!Array.isArray(circuit.components) || !Array.isArray(circuit.wires)) {
      throw new Error('文件不是有效的电路工程');
    }
    stopTransientLoop();
    stopDcTransformerPulse();
    transientSolver = null;
    state = normalizeState(circuit);
    normalizeRelayAuxiliaries();
    state.edited = true;
    state.selected = null;
    undoStack = [];
    redoStack = [];
    lastSnapshot = snapshot();
    diagram.setState(state);
    diagram.setMode('select', false);
    diagram.resetView();
    setTool('select', true, false);
    if (lab3d && currentView === '3d') lab3d.setState(state, true);
    plotter?.setComponents(state.components, { reset: true });
    updateMeta();
    updateHistoryButtons();
    renderInspector();
    simulateNow(true);
    persist();
    showToast(`已打开「${state.title}」`);
  } catch (err) {
    console.error(err);
    showToast('打开电路失败：文件格式不正确');
  }
}

async function exportSchematic() {
  try {
    const css = await fetch('css/style.css').then((response) => response.text());
    const clone = diagram.svg.cloneNode(true);
    clone.querySelectorAll('.selection, .marquee-rect, .wire-preview').forEach((el) => el.remove());
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(BOARD.w));
    clone.setAttribute('height', String(BOARD.h));
    clone.setAttribute('viewBox', `0 0 ${BOARD.w} ${BOARD.h}`);
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = css;
    clone.insertBefore(style, clone.firstChild);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(clone)}`;
    downloadBlob(
      new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }),
      `${safeFilename(state.title)}.svg`,
    );
    showToast('原理图已导出为 SVG');
  } catch (err) {
    console.error(err);
    showToast('导出原理图失败');
  }
}

function isMomentaryType(type) {
  return type === 'pushButtonNO' || type === 'pushButtonNC' || type === 'pushButton4';
}

function setMomentaryPressed(id, pressed) {
  const comp = state.components.find((c) => c.id === id);
  if (!comp || !isMomentaryType(comp.type)) return;
  if (pressed) {
    clearTimeout(momentaryReleaseTimer);
    momentaryReleaseTimer = 0;
  }
  if (!!comp.props.pressed === !!pressed) return;
  comp.props.pressed = !!pressed;
  state.selected = { kind: 'component', id };
  diagram.setSelection(state.selected);
  renderInspector();
  simulateNow();
  if (lab3d && currentView === '3d') lab3d.setSimulation(sim);
}

function releaseMomentary() {
  if (!heldMomentary) return;
  const id = heldMomentary.id;
  const heldFor = performance.now() - (heldMomentary.started || 0);
  heldMomentary = null;
  const release = () => {
    momentaryReleaseTimer = 0;
    setMomentaryPressed(id, false);
  };
  if (heldFor < 350) {
    momentaryReleaseTimer = setTimeout(release, 350 - heldFor);
  } else {
    release();
  }
}

function bindMomentaryButtons() {
  const board = $('#circuitBoard');
  if (!board) return;
  board.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0) return;
      const el = event.target.closest?.('.component');
      if (!el) return;
      const comp = state.components.find((c) => c.id === el.dataset.comp);
      if (!comp || !isMomentaryType(comp.type)) return;
      // Only the actuator cap is momentary; dragging the body still moves the component.
      if (!event.target.closest?.('.pb-press-hit, .pb-cap, .pb-stem, .pb-press-ring')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      heldMomentary = { id: comp.id, pointerId: event.pointerId, started: performance.now() };
      setMomentaryPressed(comp.id, true);
      try {
        board.setPointerCapture(event.pointerId);
      } catch (_) {}
    },
    true,
  );
  window.addEventListener('pointerup', releaseMomentary, true);
  window.addEventListener('pointercancel', releaseMomentary, true);

  const three = $('#lab3d');
  if (three) {
    three.addEventListener(
      'pointerdown',
      (event) => {
        if (event.button !== 0 || !lab3d?.ready) return;
        const id = lab3d.pick(event.clientX, event.clientY);
        const comp = id && state.components.find((c) => c.id === id);
        if (!comp || !isMomentaryType(comp.type)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        heldMomentary = { id: comp.id, pointerId: event.pointerId, started: performance.now() };
        setMomentaryPressed(comp.id, true);
        try {
          three.setPointerCapture(event.pointerId);
        } catch (_) {}
      },
      true,
    );
  }
}

function undo() {
  if (!undoStack.length) return;
  redoStack.push(snapshot());
  const raw = undoStack.pop();
  applySnapshot(raw, true);
  updateMeta();
  updateHistoryButtons();
  simulateNow(true);
  renderInspector();
  sync3D(true);
  showToast('已撤销');
}

function redo() {
  if (!redoStack.length) return;
  undoStack.push(snapshot());
  const raw = redoStack.pop();
  applySnapshot(raw, true);
  updateMeta();
  updateHistoryButtons();
  simulateNow(true);
  renderInspector();
  sync3D(true);
  showToast('已重做');
}

function updateHistoryButtons() {
  const undoBtn = $('#undoBtn');
  const redoBtn = $('#redoBtn');
  if (undoBtn) undoBtn.disabled = !undoStack.length;
  if (redoBtn) redoBtn.disabled = !redoStack.length;
  const hudUndo = $('#hudUndo');
  const hudRedo = $('#hudRedo');
  if (hudUndo) hudUndo.disabled = !undoStack.length;
  if (hudRedo) hudRedo.disabled = !redoStack.length;
}

function renderAll() {
  diagram.render();
  renderInspector();
  updateMeta();
  updateHistoryButtons();
  simulateNow(true);
}

/* ------------------------------------------------------------------ */
/* help / sound / toast                                                */
/* ------------------------------------------------------------------ */

function openHelp() {
  const modal = $('#helpModal');
  modal.hidden = false;
  document.body.classList.add('modal-open');
  setTimeout(() => $('.modal-close', modal)?.focus(), 20);
}

function closeHelp() {
  const modal = $('#helpModal');
  modal.hidden = true;
  document.body.classList.remove('modal-open');
}

function toggleSound() {
  soundEnabled = !soundEnabled;
  document.body.classList.toggle('is-muted', !soundEnabled);
  $('#soundBtn').setAttribute('aria-pressed', String(soundEnabled));
  if (soundEnabled) {
    unlockAudio();
    playClick(0.03);
    showToast('声音已开启');
  } else {
    showToast('声音已关闭');
  }
}

function setupAudioUnlock() {
  const unlock = () => unlockAudio();
  window.addEventListener('keydown', unlock, { once: true });
}

function unlockAudio() {
  if (!soundEnabled) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch (_) {}
}

function playDing() {
  if (!soundEnabled) return;
  if (!audioCtx) return;
  const ctx = audioCtx;
  const now = ctx.currentTime;
  const freqs = [1120, 1680, 2240, 2820];
  freqs.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.992, now + 0.55);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.045 / (i + 1.2), now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.62 + i * 0.07);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.8 + i * 0.07);
  });
}

function playClick(volume = 0.02) {
  if (!soundEnabled || !audioCtx) return;
  const ctx = audioCtx;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'square';
  osc.frequency.setValueAtTime(135, now);
  osc.frequency.exponentialRampToValueAtTime(58, now + 0.045);
  gain.gain.setValueAtTime(volume, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.07);
}

function updateSoundEvents() {
  if (!sim) return;
  const relays = state.components.filter((c) => c.type === 'relay');
  const engaged = relays.some((c) => sim.byId[c.id]?.engaged);
  if (engaged !== relayWasEngaged) {
    relayWasEngaged = engaged;
    playClick(engaged ? 0.035 : 0.018);
  }
}

function showToast(message) {
  clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.classList.add('is-visible');
  toastTimer = setTimeout(() => toastEl.classList.remove('is-visible'), 2200);
}

function showStageToast(message) {
  clearTimeout(stageToastTimer);
  stageToastEl.textContent = message;
  stageToastEl.classList.add('is-visible');
  stageToastTimer = setTimeout(() => stageToastEl.classList.remove('is-visible'), 2400);
}

/* ------------------------------------------------------------------ */
/* keyboard                                                            */
/* ------------------------------------------------------------------ */

function bindKeyboard() {
  window.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    if (
      diagram.pending &&
      (e.key === 'Backspace' || e.key === 'Delete')
    ) {
      e.preventDefault();
      diagram.popWaypoint();
      return;
    }
    if (e.key === 'Escape') {
      if (!$('#helpModal').hidden) {
        closeHelp();
        return;
      }
      if (activeFocusDrawer) {
        closeFocusDrawers();
        return;
      }
      if (plotter?.openState) {
        plotter.close();
        return;
      }
      if (canvasFocus) {
        setCanvasFocus(false);
        return;
      }
      diagram.pending = null;
      state.selected = null;
      diagram.render();
      renderInspector();
      lab3d?.setSelected(null);
      return;
    }
    if (mod || e.altKey) return;
    const key = e.key.toLowerCase();
    if (e.shiftKey && key === 'f') {
      e.preventDefault();
      toggleFullscreen();
      return;
    }
    if (key === 'f') {
      setCanvasFocus(!canvasFocus);
      return;
    }
    if (key === 'v' || key === '1') setTool('select');
    else if (key === 'w' || key === '2') setTool('wire');
    else if (key === 'd' || key === '3') setTool('delete');
    else if (key === 'r') {
      if (selectedComponentIds().length) rotateSelection();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (state.selected) {
        e.preventDefault();
        deleteSelected();
      }
    }
  });
}

/* ------------------------------------------------------------------ */
/* icons / utility                                                     */
/* ------------------------------------------------------------------ */

function iconSvg(type) {
  switch (type) {
    case 'battery':
      return `<svg viewBox="0 0 48 32"><path d="M3 16h9M36 16h9"/><path d="M12 10v12M18 5v22M24 10v12M30 5v22"/></svg>`;
    case 'acSource':
      return `<svg viewBox="0 0 48 32"><path d="M3 16h10M35 16h10"/><circle cx="24" cy="16" r="11"/><path d="M15 16c2-7 5-7 7 0s5 7 7 0" fill="none"/></svg>`;
    case 'switch':
      return `<svg viewBox="0 0 48 32"><path d="M3 20h10M35 20h10"/><circle cx="15" cy="20" r="2.2"/><circle cx="33" cy="20" r="2.2"/><path d="M17 18 31 9"/><circle cx="31" cy="8" r="2"/></svg>`;
    case 'bulb':
      return `<svg viewBox="0 0 48 32"><path d="M3 16h8M37 16h8"/><circle cx="24" cy="16" r="10"/><path d="m18 10 12 12M30 10 18 22"/></svg>`;
    case 'rheostat':
      return `<svg viewBox="0 0 48 32"><path d="M3 20h8M37 20h8"/><rect x="11" y="13" width="26" height="14" rx="2"/><path d="m14 24 6-8 5 8 5-8 5 8M18 11 33 5"/><path d="M18 5h15" opacity=".6"/><rect x="23" y="2" width="5" height="5" rx="1"/></svg>`;
    case 'ammeter':
      return `<svg viewBox="0 0 48 32"><path d="M3 16h8M37 16h8"/><circle cx="24" cy="16" r="10"/><path d="M24 8v9l5 3" opacity=".5"/><text x="24" y="21" text-anchor="middle" fill="currentColor" stroke="none" font-family="Segoe UI, sans-serif" font-size="12" font-weight="700">A</text></svg>`;
    case 'voltmeter':
      return `<svg viewBox="0 0 48 32"><path d="M3 16h8M37 16h8"/><circle cx="24" cy="16" r="10"/><path d="M24 8v9l5 3" opacity=".5"/><text x="24" y="21" text-anchor="middle" fill="currentColor" stroke="none" font-family="Segoe UI, sans-serif" font-size="12" font-weight="700">V</text></svg>`;
    case 'relay':
      return `<svg viewBox="0 0 48 32"><rect x="6" y="4" width="36" height="24" rx="4" stroke-dasharray="3 2.4"/><path d="M12 12h18M12 20h18M30 12l-10 8"/><circle cx="12" cy="12" r="1.8"/><circle cx="31" cy="12" r="1.8"/><circle cx="31" cy="20" r="1.8"/><path d="M12 24v3M36 24v3M12 8V4M36 8V4" opacity=".45"/></svg>`;
    case 'relayAux':
      return `<svg viewBox="0 0 48 32"><rect x="7" y="4" width="34" height="24" rx="3" stroke-dasharray="3 2.4"/><path d="M9 16h8M28 10h11M28 22h11"/><path d="M17 16l11-6M17 16l11 6" opacity=".8"/><circle cx="17" cy="16" r="1.6"/><circle cx="28" cy="10" r="1.6"/><circle cx="28" cy="22" r="1.6"/></svg>`;
    case 'transformer':
      return `<svg viewBox="0 0 48 32"><path d="M3 10h8M3 22h8M37 10h8M37 22h8"/><path d="M17 8v16M31 8v16" opacity=".45"/><path d="M13 10a4 4 0 0 1 0 8a4 4 0 0 1 0 4M35 10a4 4 0 0 0 0 8a4 4 0 0 0 0 4"/><path d="M20 8v16M28 8v16" opacity=".85"/></svg>`;
    case 'bell':
      return `<svg viewBox="0 0 48 32"><path d="M3 22h8M37 22h8"/><path d="M13 21h22"/><path d="M16 20V12c0-7 4-10 8-10s8 3 8 10v8"/><path d="M21 21c0 4 6 4 6 0" /><circle cx="27" cy="25" r="2.4"/><path d="M35 8c4 2 5 5 5 8" opacity=".5"/></svg>`;
    case 'resistor':
      return `<svg viewBox="0 0 48 32"><path d="M3 16h8M37 16h8"/><rect x="11" y="9" width="26" height="14" rx="2"/><path d="m15 16 3-5 4 10 4-10 4 10 3-5" opacity=".7"/></svg>`;
    case 'capacitor':
      return `<svg viewBox="0 0 48 32"><path d="M3 16h15M30 16h15"/><path d="M18 5v22M30 5v22"/></svg>`;
    case 'pushButtonNO':
    case 'pushButtonNC':
    case 'pushButton4':
      return `<svg viewBox="0 0 48 32"><path d="M3 22h9M36 22h9"/><path d="M12 22h9M30 22h6"/><path d="M21 22l9-7"/><path d="M24 15V8"/><rect x="17" y="4" width="14" height="4" rx="2"/><text x="24" y="30" text-anchor="middle" fill="currentColor" stroke="none" font-family="Segoe UI, sans-serif" font-size="6" font-weight="700">PUSH</text></svg>`;
    case 'motor':
      return `<svg viewBox="0 0 48 32"><path d="M3 16h8M37 16h8"/><circle cx="24" cy="16" r="10"/><path d="M24 8v16M16 16h16M18.5 10.5l11 11M29.5 10.5l-11 11" opacity=".55"/><circle cx="24" cy="16" r="2.4"/></svg>`;
    case 'diode':
      return `<svg viewBox="0 0 48 32"><path d="M3 16h9M36 16h9"/><path d="M12 8v16l13-8zM25 7v18"/></svg>`;
    case 'led':
      return `<svg viewBox="0 0 48 32"><path d="M3 18h9M33 18h9"/><path d="M12 10v16l12-8zM24 9v18"/><path d="m27 10 6-6m-1 0h1v1M32 14l5-5m-1 0h1v1" opacity=".75"/></svg>`;
    case 'npn':
    case 'pnp':
      return `<svg viewBox="0 0 48 32"><circle cx="24" cy="16" r="11"/><path d="M5 16h8M21 10v12"/><path d="m21 12 9-6v-3M21 20l9 6v3"/><path d="${type === 'npn' ? 'm29 23-3 1 2 2' : 'm29 9 3-1-2-2'}"/></svg>`;
    case 'mosfet':
      return `<svg viewBox="0 0 48 32"><circle cx="24" cy="16" r="11"/><path d="M5 16h8M21 9v14M25 9v5M25 18v5M29 8v16M33 6v20" opacity=".9"/><path d="m25 20 3-2v4z" fill="currentColor" stroke="none"/></svg>`;
    case 'scr':
      return `<svg viewBox="0 0 48 32"><path d="M24 3v9M24 24v5"/><path d="M13 9h22l-11 10zM13 19h22"/><path d="M5 16h10l5 3" opacity=".8"/></svg>`;
    default:
      return '';
  }
}

async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } else {
      await document.exitFullscreen();
    }
    syncFullscreenUi();
  } catch {
    showToast('浏览器未允许全屏，请使用 F11 或浏览器菜单');
  }
}

function syncFullscreenUi() {
  const on = !!document.fullscreenElement;
  document.body.classList.toggle('is-fullscreen', on);
  const btn = $('#fullscreenBtn');
  if (btn) {
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = on ? '退出全屏 (Shift+F)' : '整个实验室全屏 (Shift+F)';
  }
  const hud = $('#hudFullscreen');
  if (hud) hud.textContent = on ? '退出全屏' : '全屏';
}

function snap(v) {
  return Math.round(v / BOARD.grid) * BOARD.grid;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function pct(value, min, max) {
  return Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
}

function formatNumber(v, digits = 2) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 1000) return n.toFixed(0);
  return n.toFixed(digits);
}

function formatCurrent(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0.000';
  return n.toFixed(3);
}

function formatResistance(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '∞';
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)} k`;
  if (n < 0.01) return '0.00';
  return formatNumber(n, 3);
}
