/* 直流电路求解器：改进节点法（MNA）+ 继电器状态迭代
   面向中学电学实验：理想电压源 + 内阻、线性电阻负载、理想化电表。 */

import { TYPES, terminalLocal } from './components.js';

const OPEN_SWITCH_R = 0.0015;
const RELAY_CONTACT_R = 0.002;
const AMMETER_R = 0.01;
const VOLTMETER_R = 1e6;
const WIRE_LEAK = 1e-10;

export function simulate(components, wires) {
  if (!components.length) return emptyResult();
  let relayStates = {};
  for (const c of components) {
    if (c.type === 'relay') relayStates[c.id] = !!c._relayState;
  }

  let solved = solveOnce(components, wires, relayStates);
  for (let iter = 0; iter < 12; iter++) {
    let changed = false;
    const next = { ...relayStates };
    for (const c of components) {
      if (c.type !== 'relay') continue;
      const reading = solved.byId[c.id];
      if (!reading) continue;
      const coilI = Math.abs(reading.i || 0);
      const prev = !!relayStates[c.id];
      const pullIn = Number(c.props.pullIn) || 0.03;
      const release = Number(c.props.release) || 0.014;
      next[c.id] = prev ? coilI > release : coilI > pullIn;
      if (next[c.id] !== prev) changed = true;
    }
    if (!changed) {
      attachDerived(components, solved, relayStates);
      return finalize(components, solved, relayStates);
    }
    relayStates = next;
    solved = solveOnce(components, wires, relayStates);
  }

  attachDerived(components, solved, relayStates);
  return finalize(components, solved, relayStates);
}

function emptyResult() {
  return {
    byId: {},
    voltages: [],
    ground: 0,
    relayStates: {},
    active: false,
    shortCircuit: false,
    mainCurrent: 0,
    sourceVoltage: 0,
    sourcePower: 0,
    loadPower: 0,
    equivalentR: 0,
    hasBattery: false,
    hasLoad: false,
    status: { key: 'no-power', label: '缺少电源', tone: 'idle' },
  };
}

function solveOnce(components, wires, relayStates) {
  const uf = new UnionFind();
  const compMap = new Map(components.map((c) => [c.id, c]));

  for (const c of components) {
    for (const t of TYPES[c.type].terminals) uf.add(`${c.id}:${t.id}`);
  }

  for (const w of wires) {
    const ca = compMap.get(w.a.c);
    const cb = compMap.get(w.b.c);
    if (!ca || !cb) continue;
    if (!terminalLocal(ca, w.a.t) || !terminalLocal(cb, w.b.t)) continue;
    uf.union(`${w.a.c}:${w.a.t}`, `${w.b.c}:${w.b.t}`);
  }

  const rootToNode = new Map();
  const nodeOfKey = new Map();
  for (const key of uf.keys()) {
    const root = uf.find(key);
    if (!rootToNode.has(root)) rootToNode.set(root, rootToNode.size);
    nodeOfKey.set(key, rootToNode.get(root));
  }

  const nodeCount = rootToNode.size;
  const batteryList = components.filter((c) => c.type === 'battery');
  const hiddenNodes = [];
  for (let i = 0; i < batteryList.length; i++) hiddenNodes.push(nodeCount + i);

  let ground = 0;
  if (batteryList.length) {
    const groundKey = `${batteryList[0].id}:a`;
    if (nodeOfKey.has(groundKey)) ground = nodeOfKey.get(groundKey);
  }

  const totalNodes = nodeCount + batteryList.length;
  const branchCount = batteryList.length;
  const size = totalNodes - 1 + branchCount;
  const A = Array.from({ length: size }, () => new Array(size).fill(0));
  const rhs = new Array(size).fill(0);
  const mi = new Array(totalNodes).fill(-1);
  let p = 0;
  for (let i = 0; i < totalNodes; i++) {
    if (i === ground) continue;
    mi[i] = p++;
  }
  const getMi = (node) => (node === ground ? -1 : mi[node]);

  // 每个节点对地加极小的漏电导，避免悬空网络奇异
  for (let i = 0; i < totalNodes; i++) {
    const r = getMi(i);
    if (r >= 0) A[r][r] += WIRE_LEAK;
  }

  const addResistor = (a, b, resistance) => {
    if (!Number.isFinite(resistance) || resistance <= 0) return;
    const ra = getMi(a);
    const rb = getMi(b);
    const g = 1 / Math.max(resistance, 1e-7);
    if (ra >= 0) A[ra][ra] += g;
    if (rb >= 0) A[rb][rb] += g;
    if (ra >= 0 && rb >= 0) {
      A[ra][rb] -= g;
      A[rb][ra] -= g;
    }
  };

  let branchOffset = 0;
  for (const bat of batteryList) {
    const nodeA = nodeOfKey.get(`${bat.id}:a`);
    const nodeB = nodeOfKey.get(`${bat.id}:b`);
    if (nodeA === undefined || nodeB === undefined) {
      branchOffset++;
      continue;
    }
    const hidden = hiddenNodes[batteryList.indexOf(bat)];
    const internal = Math.max(Number(bat.props.internal) || 0, 0.0001);
    addResistor(nodeB, hidden, internal);
    // 电压源：hidden(正) - nodeA(负) = emf
    const rp = getMi(hidden);
    const rn = getMi(nodeA);
    const row = totalNodes - 1 + branchOffset;
    if (rp >= 0) {
      A[rp][row] += 1;
      A[row][rp] += 1;
    }
    if (rn >= 0) {
      A[rn][row] -= 1;
      A[row][rn] -= 1;
    }
    rhs[row] = Number(bat.props.voltage) || 0;
    branchOffset++;
  }

  const elementInfo = new Map();
  for (const c of components) {
    const na = nodeOfKey.get(`${c.id}:a`);
    const nb = nodeOfKey.get(`${c.id}:b`);
    const info = { type: c.type, na, nb, resistance: null, elementKind: 'none' };
    switch (c.type) {
      case 'battery':
        info.elementKind = 'battery';
        info.hidden = hiddenNodes[batteryList.indexOf(c)];
        info.internal = Math.max(Number(c.props.internal) || 0, 0.0001);
        break;
      case 'switch':
        if (c.props.closed) {
          info.resistance = OPEN_SWITCH_R;
          info.elementKind = 'switch-closed';
        }
        break;
      case 'bulb':
        info.resistance = Math.max(Number(c.props.resistance) || 8.33, 0.05);
        info.elementKind = 'load';
        break;
      case 'rheostat': {
        const maxR = Number(c.props.maxR) || 20;
        const v = Math.max(0, Math.min(maxR, Number(c.props.value) || 0));
        info.resistance = Math.max(v, 0.03);
        info.elementKind = 'load';
        break;
      }
      case 'ammeter':
        info.resistance = AMMETER_R;
        info.elementKind = 'meter';
        break;
      case 'voltmeter':
        info.resistance = VOLTMETER_R;
        info.elementKind = 'meter';
        break;
      case 'relay': {
        const c0 = nodeOfKey.get(`${c.id}:c0`);
        const c1 = nodeOfKey.get(`${c.id}:c1`);
        const k0 = nodeOfKey.get(`${c.id}:k0`);
        const k1 = nodeOfKey.get(`${c.id}:k1`);
        info.coilA = c0;
        info.coilB = c1;
        info.contactA = k0;
        info.contactB = k1;
        info.coilR = Math.max(Number(c.props.coilR) || 90, 0.1);
        info.engaged = !!relayStates[c.id];
        if (c0 !== undefined && c1 !== undefined) {
          addResistor(c0, c1, info.coilR);
          info.coilStamped = true;
        }
        if (info.engaged && k0 !== undefined && k1 !== undefined) {
          addResistor(k0, k1, RELAY_CONTACT_R);
          info.contactStamped = true;
        }
        info.elementKind = 'relay';
        break;
      }
      case 'bell':
        info.resistance = Math.max(Number(c.props.resistance) || 18, 0.1);
        info.elementKind = 'load';
        break;
      default:
        break;
    }
    if (info.resistance && info.na !== undefined && info.nb !== undefined) {
      addResistor(info.na, info.nb, info.resistance);
    }
    elementInfo.set(c.id, info);
  }

  const solution = gaussian(A, rhs);
  const voltages = new Array(totalNodes).fill(0);
  for (let i = 0; i < totalNodes; i++) {
    const r = getMi(i);
    voltages[i] = r >= 0 ? solution[r] || 0 : 0;
  }

  const byId = {};
  for (const c of components) {
    const info = elementInfo.get(c.id);
    const v = (idx) => (idx === undefined ? 0 : voltages[idx] || 0);
    const item = {
      id: c.id,
      type: c.type,
      u: 0,
      i: 0,
      p: 0,
      va: 0,
      vb: 0,
      extra: {},
    };
    if (c.type === 'relay') {
      const coilU = v(info.coilA) - v(info.coilB);
      const coilI = info.coilStamped ? coilU / info.coilR : 0;
      const contactU = v(info.contactA) - v(info.contactB);
      const contactI = info.contactStamped ? contactU / RELAY_CONTACT_R : 0;
      item.u = coilU;
      item.i = coilI;
      item.p = coilU * coilI;
      item.engaged = !!info.engaged;
      item.contactU = contactU;
      item.contactI = contactI;
      item.va = v(info.contactA);
      item.vb = v(info.contactB);
    } else if (c.type === 'battery') {
      const vp = v(info.nb);
      const vn = v(info.na);
      item.u = vp - vn;
      item.i = (v(info.hidden) - vp) / info.internal;
      item.p = item.u * item.i;
      item.va = vn;
      item.vb = vp;
      item.extra.emf = Number(c.props.voltage) || 0;
    } else {
      item.va = v(info.na);
      item.vb = v(info.nb);
      item.u = item.va - item.vb;
      item.i = info.resistance ? item.u / info.resistance : 0;
      item.p = item.u * item.i;
    }
    byId[c.id] = item;
  }

  return { byId, voltages, ground };
}

function attachDerived(components, solved, relayStates) {
  const byId = solved.byId;
  for (const c of components) {
    const d = byId[c.id];
    if (!d) continue;
    if (c.type === 'bulb') {
      const ratedP = Math.max((Number(c.props.ratedV) || 2.5) * (Number(c.props.ratedA) || 0.3), 0.05);
      d.brightness = Math.max(0, Math.min(2.2, Math.abs(d.p) / ratedP));
      d.overload = Math.abs(d.u) > (Number(c.props.ratedV) || 2.5) * 1.18;
    } else if (c.type === 'rheostat') {
      d.overload = Math.abs(d.i) > (Number(c.props.maxA) || 2);
      d.resistance = Math.abs(d.i) > 1e-7 ? Math.abs(d.u / d.i) : Number(c.props.value) || 0;
    } else if (c.type === 'ammeter' || c.type === 'voltmeter') {
      const reading = c.type === 'ammeter' ? Math.abs(d.i) : Math.abs(d.u);
      d.reading = reading;
      d.range = Number(c.props.range) || (c.type === 'ammeter' ? 0.6 : 3);
      d.inRange = reading <= d.range * 1.001;
      d.overRange = reading > d.range;
    } else if (c.type === 'relay') {
      d.engaged = !!relayStates[c.id];
      d.coilI = Math.abs(d.i);
      d.overload = d.coilI > 0.12;
    } else if (c.type === 'bell') {
      d.ringing = Math.abs(d.i) > 0.018;
      d.overload = Math.abs(d.u) > (Number(c.props.ratedV) || 3) * 1.4;
    } else if (c.type === 'switch') {
      d.closed = !!c.props.closed;
    } else if (c.type === 'battery') {
      d.overload = Math.abs(d.i) > 3.2;
    }
    c._relayState = c.type === 'relay' ? !!relayStates[c.id] : c._relayState;
  }
}

function finalize(components, solved, relayStates) {
  const batteries = components.filter((c) => c.type === 'battery');
  const loads = components.filter((c) => ['bulb', 'rheostat', 'bell', 'relay'].includes(c.type));
  let mainCurrent = 0;
  let sourceVoltage = 0;
  let sourcePower = 0;
  let shortCircuit = false;
  for (const b of batteries) {
    const d = solved.byId[b.id];
    if (!d) continue;
    if (Math.abs(d.i) > Math.abs(mainCurrent)) {
      mainCurrent = d.i;
      sourceVoltage = d.u;
    }
    sourcePower += Math.abs(d.p);
    if (Math.abs(d.i) > 4.2) shortCircuit = true;
  }
  const active = Math.abs(mainCurrent) > 0.0007;
  const loadPower = loads.reduce((sum, c) => sum + Math.abs((solved.byId[c.id] || {}).p || 0), 0);
  return {
    ...solved,
    relayStates,
    active,
    shortCircuit,
    mainCurrent: Math.abs(mainCurrent),
    sourceVoltage: Math.abs(sourceVoltage),
    sourcePower,
    loadPower,
    equivalentR: Math.abs(mainCurrent) > 1e-6 ? Math.abs(sourceVoltage / mainCurrent) : 0,
    hasBattery: batteries.length > 0,
    hasLoad: loads.length > 0,
    status: !batteries.length
      ? { key: 'no-power', label: '缺少电源', tone: 'idle' }
      : shortCircuit
        ? { key: 'fault', label: '疑似短路', tone: 'danger' }
        : active
          ? { key: 'closed', label: '回路闭合', tone: 'live' }
          : { key: 'open', label: '回路断开', tone: 'idle' },
  };
}

function gaussian(A, b) {
  const n = A.length;
  if (!n) return [];
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let max = Math.abs(A[col][col]);
    for (let row = col + 1; row < n; row++) {
      const v = Math.abs(A[row][col]);
      if (v > max) {
        max = v;
        pivot = row;
      }
    }
    if (max < 1e-14) continue;
    if (pivot !== col) {
      [A[col], A[pivot]] = [A[pivot], A[col]];
      [b[col], b[pivot]] = [b[pivot], b[col]];
    }
    const pv = A[col][col];
    for (let row = col + 1; row < n; row++) {
      const f = A[row][col] / pv;
      if (Math.abs(f) < 1e-20) continue;
      for (let k = col; k < n; k++) A[row][k] -= f * A[col][k];
      b[row] -= f * b[col];
    }
  }
  const x = new Array(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    if (Math.abs(A[row][row]) < 1e-14) continue;
    let sum = b[row];
    for (let k = row + 1; k < n; k++) sum -= A[row][k] * x[k];
    x[row] = sum / A[row][row];
  }
  return x;
}

class UnionFind {
  constructor() {
    this.parent = new Map();
    this.rank = new Map();
  }
  add(key) {
    if (!this.parent.has(key)) {
      this.parent.set(key, key);
      this.rank.set(key, 0);
    }
    return key;
  }
  find(key) {
    if (!this.parent.has(key)) this.add(key);
    let root = key;
    while (this.parent.get(root) !== root) root = this.parent.get(root);
    let cur = key;
    while (this.parent.get(cur) !== root) {
      const next = this.parent.get(cur);
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }
  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    const rankA = this.rank.get(ra) || 0;
    const rankB = this.rank.get(rb) || 0;
    if (rankA < rankB) {
      this.parent.set(ra, rb);
    } else if (rankA > rankB) {
      this.parent.set(rb, ra);
    } else {
      this.parent.set(rb, ra);
      this.rank.set(ra, rankA + 1);
    }
  }
  keys() {
    return this.parent.keys();
  }
}
