/* 鏃跺煙鐬€佹眰瑙ｏ細鐢ㄤ簬浜ゆ祦鐢垫簮鍜屽彉鍘嬪櫒銆?   鍙樺帇鍣ㄩ噰鐢ㄨ€﹀悎鐢垫劅锛堣嚜鎰?浜掓劅锛夌殑 backward Euler 妯″瀷锛?   鐩存祦绋虫€佹椂娆＄骇鏃犳劅搴旂數鍘嬶紱寮€鍏抽€氭柇鐬棿鍜屼氦娴佷緵鐢垫椂鎵嶄細浜х敓鎰熷簲鐢靛帇銆?*/

import { getTerminals, terminalLocal } from './components.js';

const WIRE_LEAK = 1e-9;
const OPEN_SWITCH_R = 0.0015;
const AMMETER_R = 0.01;
const VOLTMETER_R = 1e6;
const DEFAULT_DT = 0.005;
const TRANSFORMER_DAMPING_R = 100;
const COUPLING = 0.98;

export class TransientSolver {
  constructor() {
    this.time = 0;
    this.prevCurrents = new Map();
    this.ledStates = new Map();
    this.capVoltages = new Map();
    this.key = '';
  }

  reset() {
    this.time = 0;
    this.prevCurrents = new Map();
    this.ledStates = new Map();
    this.capVoltages = new Map();
    this.key = '';
  }

  circuitKey(components, wires) {
    const parts = components.map((c) => {
      const type = c.type;
      const ratio = type === 'transformer' ? Number(c.props?.ratio) || 2 : '';
      const switchType = type === 'switch' ? c.props?.switchType || 'spst' : '';
      return `${c.id}:${type}:${ratio}:${switchType}`;
    });
    const wireParts = wires.map((w) => `${w.a.c}.${w.a.t}-${w.b.c}.${w.b.t}`);
    return `${parts.join('|')}#${wireParts.join('|')}`;
  }

  step(components, wires, dt = DEFAULT_DT) {
    const key = this.circuitKey(components, wires);
    if (key !== this.key) {
      this.key = key;
      this.time = 0;
      this.prevCurrents.clear();
      this.ledStates.clear();
      this.capVoltages.clear();
    }
    const result = solveStep(
      components,
      wires,
      this.prevCurrents,
      this.ledStates,
      this.capVoltages,
      this.time,
      dt,
    );
    this.time += dt;
    for (const [id, currents] of Object.entries(result.transformerCurrents || {})) {
      this.prevCurrents.set(id, currents);
    }
    return result.simulation;
  }
}

function solveStep(components, wires, prevCurrents, ledStates, capVoltages, time, dt) {
  const uf = new UnionFind();
  const compMap = new Map(components.map((c) => [c.id, c]));
  for (const c of components) {
    for (const t of getTerminals(c)) uf.add(`${c.id}:${t.id}`);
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

  const sources = components.filter((c) => c.type === 'battery' || c.type === 'acSource');
  const transformers = components.filter((c) => c.type === 'transformer');
  const nodeCount = rootToNode.size;
  const totalNodes = nodeCount;
  const branchCount = sources.length + transformers.length * 2;
  const size = totalNodes - 1 + branchCount;
  const A = Array.from({ length: size }, () => new Array(size).fill(0));
  const rhs = new Array(size).fill(0);

  let ground = 0;
  if (sources.length) {
    const groundKey = `${sources[0].id}:a`;
    if (nodeOfKey.has(groundKey)) ground = nodeOfKey.get(groundKey);
  }
  const mi = new Array(totalNodes).fill(-1);
  let p = 0;
  for (let i = 0; i < totalNodes; i++) {
    if (i === ground) continue;
    mi[i] = p++;
  }
  const getMi = (node) => (node === ground ? -1 : mi[node]);

  for (let i = 0; i < totalNodes; i++) {
    const row = getMi(i);
    if (row >= 0) A[row][row] += WIRE_LEAK;
  }

  const addResistor = (a, b, resistance) => {
    if (a === undefined || b === undefined) return;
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

  const amp = (source) => Math.abs(Number(source.props.voltage) || 0);
  const sourceValue = (source) => {
    if (source.type !== 'acSource') return Number(source.props.voltage) || 0;
    const frequency = Math.max(0.05, Number(source.props.frequency) || 2);
    const phase = Number(source.props.phase) || 0;
    return (Number(source.props.voltage) || 0) * Math.sin(2 * Math.PI * frequency * time + phase);
  };

  for (let i = 0; i < sources.length; i++) {
    const source = sources[i];
    const a = nodeOfKey.get(`${source.id}:a`);
    const b = nodeOfKey.get(`${source.id}:b`);
    const row = nodeCount - 1 + i;
    const aRow = getMi(a);
    const bRow = getMi(b);
    // Ideal source branch; positive terminal b is at +V relative to a.
    if (bRow >= 0) {
      A[bRow][row] += 1;
      A[row][bRow] += 1;
    }
    if (aRow >= 0) {
      A[aRow][row] -= 1;
      A[row][aRow] -= 1;
    }
    const rawSourceInternal = Number(source.props.internal);
    const sourceDefaultInternal = source.type === 'acSource' ? 0.2 : 0.3;
    const internal =
      source.props.hasInternal === false
        ? 0
        : Math.max(Number.isFinite(rawSourceInternal) ? rawSourceInternal : sourceDefaultInternal, 0);
    if (internal > 0) A[row][row] += internal;
    rhs[row] = sourceValue(source);
  }

  const elementInfo = new Map();
  for (const comp of components) {
    const nodes = {};
    for (const t of getTerminals(comp)) nodes[t.id] = nodeOfKey.get(`${comp.id}:${t.id}`);
    const info = { type: comp.type, nodes, resistance: null, elementKind: 'none', damaged: !!comp.props?.damaged };
    const node = (id) => nodes[id];

    switch (comp.type) {
      case 'battery':
      case 'acSource':
        info.elementKind = comp.type;
        info.sourceIndex = sources.indexOf(comp);
        info.sourceRow = nodeCount - 1 + info.sourceIndex;
        info.voltage = sourceValue(comp);
        info.frequency = Number(comp.props.frequency) || 2;
        const rawSourceInternal = Number(comp.props.internal);
        const sourceDefaultInternal = comp.type === 'acSource' ? 0.2 : 0.3;
        info.internal =
          comp.props.hasInternal === false
            ? 0
            : Math.max(Number.isFinite(rawSourceInternal) ? rawSourceInternal : sourceDefaultInternal, 0);
        break;
      case 'switch': {
        const spdt = comp.props.switchType === 'spdt';
        const position = comp.props.position === 'nc' ? 'nc' : 'no';
        info.spdt = spdt;
        info.position = position;
        info.closed = spdt ? true : !!comp.props.closed;
        if (spdt) {
          info.resistance = OPEN_SWITCH_R;
          addResistor(node('a'), node(position === 'no' ? 'b' : 'nc'), OPEN_SWITCH_R);
        } else if (comp.props.closed) {
          info.resistance = OPEN_SWITCH_R;
          addResistor(node('a'), node('b'), OPEN_SWITCH_R);
        }
        info.elementKind = 'switch';
        break;
      }
      case 'pushButtonNO':
      case 'pushButtonNC': {
        info.pressed = !!comp.props.pressed;
        info.closed = comp.type === 'pushButtonNO' ? info.pressed : !info.pressed;
        info.elementKind = 'switch';
        if (info.closed) {
          info.resistance = OPEN_SWITCH_R;
          addResistor(node('a'), node('b'), OPEN_SWITCH_R);
        }
        break;
      }
      case 'pushButton4': {
        info.pressed = !!comp.props.pressed;
        info.noClosed = info.pressed;
        info.ncClosed = !info.pressed;
        if (info.noClosed && node('no1') !== undefined && node('no2') !== undefined) {
          addResistor(node('no1'), node('no2'), OPEN_SWITCH_R);
        }
        if (info.ncClosed && node('nc1') !== undefined && node('nc2') !== undefined) {
          addResistor(node('nc1'), node('nc2'), OPEN_SWITCH_R);
        }
        break;
      }
      case 'rheostat': {
        const max = Number(comp.props.maxR) || 20;
        info.resistance = Math.max(Math.min(max, Number(comp.props.value) || 0), 0.03);
        info.elementKind = 'load';
        if (!info.damaged) addResistor(node('a'), node('b'), info.resistance);
        break;
      }
      case 'capacitor': {
        const capacitance = Math.max(1, Number(comp.props.capacitance) || 1000) * 1e-6;
        const g = capacitance / Math.max(dt, 1e-9);
        info.capacitance = capacitance;
        info.g = g;
        info.vPrev = Number(capVoltages.get(comp.id)) || 0;
        info.elementKind = 'capacitor';
        addResistor(node('a'), node('b'), 1 / g);
        const aNode = node('a');
        const bNode = node('b');
        if (aNode !== undefined && getMi(aNode) >= 0) rhs[getMi(aNode)] += g * info.vPrev;
        if (bNode !== undefined && getMi(bNode) >= 0) rhs[getMi(bNode)] -= g * info.vPrev;
        break;
      }
      case 'resistor':
      case 'bulb':
      case 'motor':
      case 'bell':
        info.resistance = Math.max(Number(comp.props.resistance) || (comp.type === 'bulb' ? 8.33 : 10), 0.05);
        info.elementKind = 'load';
        if (!info.damaged) addResistor(node('a'), node('b'), info.resistance);
        break;
      case 'diode':
      case 'led': {
        info.vf = Math.max(0, Number(comp.props.vf) || (comp.type === 'led' ? 1.8 : 0.65));
        info.ron = Math.max(Number(comp.props.ron) || 2, 0.05);
        info.roff = Math.max(Number(comp.props.roff) || 5e7, 1e4);
        info.maxA = Math.max(0.001, Number(comp.props.maxA) || (comp.type === 'led' ? 0.02 : 0.05));
        info.on = info.damaged ? false : !!ledStates.get(comp.id);
        info.resistance = info.on ? info.ron : info.roff;
        if (!info.damaged) addResistor(node('a'), node('b'), info.resistance);
        info.elementKind = comp.type;
        break;
      }
      case 'ammeter':
        const rawAmmeterInternal = Number(comp.props.internal);
        info.resistance =
          comp.props.hasInternal === false
            ? 0.000001
            : Math.max(Number.isFinite(rawAmmeterInternal) ? rawAmmeterInternal : 0.01, 0.000001);
        info.elementKind = 'meter';
        addResistor(node('a'), node('b'), info.resistance);
        break;
      case 'voltmeter':
        info.resistance = VOLTMETER_R;
        info.elementKind = 'meter';
        addResistor(node('a'), node('b'), VOLTMETER_R);
        break;
      case 'transformer': {
        const ratio = Math.max(0.1, Math.min(10, Number(comp.props.ratio) || 2));
        const r1 = Math.max(Number(comp.props.windingR) || 1, 0.05);
        const r2 = r1;
        const l1 = Math.max(Number(comp.props.inductance) || 2, 0.001);
        const l2 = l1 * ratio * ratio;
        const mutual = COUPLING * Math.sqrt(l1 * l2);
        const tIndex = transformers.indexOf(comp);
        const bp = totalNodes - 1 + sources.length + tIndex * 2;
        const bs = bp + 1;
        const i1p = prevCurrents.get(comp.id)?.i1 || 0;
        const i2p = prevCurrents.get(comp.id)?.i2 || 0;
        info.elementKind = 'transformer';
        info.ratio = ratio;
        info.windingR = r1;
        info.inductance = l1;
        info.branchP = bp;
        info.branchS = bs;
        const p1 = node('p1');
        const p2 = node('p2');
        const s1 = node('s1');
        const s2 = node('s2');
        // 鍒濈骇闃诲凹/閾佹崯绛夋晥鐢甸樆锛岀粰寮€鍏虫柇寮€鍚庣殑鐢垫祦鎻愪緵缁祦璺緞
        addResistor(p1, p2, TRANSFORMER_DAMPING_R);
        // Weak ground reference for the isolated secondary common mode.
        addResistor(s1, ground, 1e6);
        if (p1 !== undefined) A[p1][bp] -= 1;
        if (p2 !== undefined) A[p2][bp] += 1;
        if (s1 !== undefined) A[s1][bs] -= 1;
        if (s2 !== undefined) A[s2][bs] += 1;
        const a1 = r1 + l1 / dt;
        const a2 = mutual / dt;
        const a3 = r2 + l2 / dt;
        const stampNode = (row, id, coefficient) => {
          const col = getMi(id);
          if (col >= 0) A[row][col] += coefficient;
        };
        stampNode(bp, p1, 1);
        stampNode(bp, p2, -1);
        A[bp][bp] -= a1;
        A[bp][bs] -= a2;
        rhs[bp] = -(l1 / dt) * i1p - a2 * i2p;
        stampNode(bs, s1, 1);
        stampNode(bs, s2, -1);
        A[bs][bp] -= a2;
        A[bs][bs] -= a3;
        rhs[bs] = -a2 * i1p - (l2 / dt) * i2p;
        break;
      }
      default:
        break;
    }
    elementInfo.set(comp.id, info);
  }

  const solution = gaussian(A, rhs);
  const voltages = new Array(totalNodes).fill(0);
  for (let i = 0; i < totalNodes; i++) {
    const row = getMi(i);
    voltages[i] = row >= 0 ? solution[row] || 0 : 0;
  }

  const byId = {};
  const hasAc = components.some((c) => c.type === 'acSource');
  for (const comp of components) {
    const info = elementInfo.get(comp.id);
    const v = (id) => (info.nodes[id] === undefined ? 0 : voltages[info.nodes[id]] || 0);
    const item = {
      id: comp.id,
      type: comp.type,
      u: 0,
      i: 0,
      p: 0,
      va: 0,
      vb: 0,
      damaged: !!info.damaged,
      extra: {},
    };

    if (comp.type === 'battery' || comp.type === 'acSource') {
      const va = v('a');
      const vb = v('b');
      item.u = vb - va;
      item.i = solution[info.sourceRow] || 0;
      item.p = item.u * item.i;
      item.va = va;
      item.vb = vb;
      item.extra.emf = info.voltage;
      item.ac = comp.type === 'acSource';
      item.frequency = info.frequency;
    } else if (comp.type === 'transformer') {
      const vp = v('p1') - v('p2');
      const vs = v('s1') - v('s2');
      const i1 = solution[info.branchP] || 0;
      const i2 = solution[info.branchS] || 0;
      item.u = vp;
      item.i = i1;
      item.p = vp * i1;
      item.vp = vp;
      item.vs = vs;
      item.ip = i1;
      item.is = i2;
      item.secondaryU = vs;
      item.secondaryI = i2;
      item.secondaryP = vs * i2;
      item.ratio = info.ratio;
      item.windingR = info.windingR;
      item.inductance = info.inductance;
      item.ac = hasAc;
      item.va = v('p1');
      item.vb = v('p2');
    } else if (comp.type === 'switch') {
      const target = info.spdt ? (info.position === 'no' ? 'b' : 'nc') : 'b';
      item.u = v('a') - v(target);
      item.i = info.closed ? item.u / OPEN_SWITCH_R : 0;
      item.p = item.u * item.i;
      item.closed = info.closed;
      item.position = info.position;
      item.spdt = info.spdt;
      item.va = v('a');
      item.vb = v(target);
    } else if (comp.type === 'pushButtonNO' || comp.type === 'pushButtonNC') {
      const u = v('a') - v('b');
      item.u = u;
      item.i = info.closed ? u / OPEN_SWITCH_R : 0;
      item.p = u * item.i;
      item.closed = !!info.closed;
      item.pressed = !!info.pressed;
      item.va = v('a');
      item.vb = v('b');
    } else if (comp.type === 'pushButton4') {
      const noU = v('no1') - v('no2');
      const ncU = v('nc1') - v('nc2');
      item.u = noU;
      item.i = info.noClosed ? noU / OPEN_SWITCH_R : 0;
      item.p = item.u * item.i;
      item.noClosed = !!info.noClosed;
      item.ncClosed = !!info.ncClosed;
      item.noU = noU;
      item.ncU = ncU;
      item.ncI = info.ncClosed ? ncU / OPEN_SWITCH_R : 0;
      item.pressed = !!info.pressed;
      item.va = v('no1');
      item.vb = v('no2');
    } else if (comp.type === 'capacitor') {
      const u = v('a') - v('b');
      const i = info.g * (u - info.vPrev);
      item.u = u;
      item.i = i;
      item.p = u * i;
      item.capacitance = info.capacitance;
      item.charge = info.capacitance * u;
      item.energy = 0.5 * info.capacitance * u * u;
      item.va = v('a');
      item.vb = v('b');
    } else if (comp.type === 'diode' || comp.type === 'led') {
      const u = v('a') - v('b');
      const i = u / (info.resistance || 1);
      item.u = u;
      item.i = i;
      item.p = u * i;
      item.on = !!info.on;
      item.brightness = info.on ? Math.min(1.5, Math.abs(i) / info.maxA) : 0;
      item.overload = Math.abs(i) > info.maxA * 1.03;
      item.va = v('a');
      item.vb = v('b');
    } else if (comp.type === 'bulb' || comp.type === 'motor') {
      const u = v('a') - v('b');
      const i = u / (info.resistance || 1);
      item.u = u;
      item.i = i;
      item.p = u * i;
      item.va = v('a');
      item.vb = v('b');
      if (comp.type === 'bulb') {
        const ratedV = Number(comp.props.ratedV) || 2.5;
        item.brightness = Math.min(1.4, Math.abs(u) / ratedV);
        item.overload = Math.abs(u) > ratedV * 1.15;
      } else {
        item.spinning = Math.abs(i) > 0.02;
        item.rpm = item.spinning ? Math.min(3000, Math.abs(i) * 9000) : 0;
        item.overload = Math.abs(u) > (Number(comp.props.ratedV) || 6) * 1.25;
      }
    } else if (comp.type === 'ammeter' || comp.type === 'voltmeter') {
      const u = v('a') - v('b');
      item.u = u;
      item.i = u / (info.resistance || 1);
      item.p = u * item.i;
      item.reading = comp.type === 'ammeter' ? Math.abs(item.i) : Math.abs(u);
      item.overRange = item.reading > (Number(comp.props.range) || (comp.type === 'ammeter' ? 0.6 : 3));
      item.va = v('a');
      item.vb = v('b');
    } else if (comp.type === 'resistor' || comp.type === 'rheostat' || comp.type === 'bell') {
      const u = v('a') - v('b');
      const i = u / (info.resistance || 1);
      item.u = u;
      item.i = i;
      item.p = u * i;
      item.overload = Math.abs(item.p) > (comp.type === 'resistor' ? 2 : 10);
      item.va = v('a');
      item.vb = v('b');
      if (comp.type === 'bell') item.ringing = Math.abs(i) > 0.01;
    } else {
      item.va = v('a');
      item.vb = v('b');
      item.u = item.va - item.vb;
    }
    if (info.damaged) {
      item.u = 0;
      item.i = 0;
      item.p = 0;
      item.va = 0;
      item.vb = 0;
    }
    byId[comp.id] = item;
  }

  for (const comp of components) {
    if (comp.type === 'capacitor') {
      const item = byId[comp.id];
      if (item) capVoltages.set(comp.id, item.u);
      continue;
    }
    if (comp.type !== 'diode' && comp.type !== 'led') continue;
    const info = elementInfo.get(comp.id);
    const item = byId[comp.id];
    if (!info || !item) continue;
    const wasOn = !!ledStates.get(comp.id);
    const nextOn =
      !info.damaged &&
      (item.u > info.vf + 0.015 ||
        (wasOn && item.u > info.vf - 0.28 && item.i > 1e-6));
    ledStates.set(comp.id, nextOn);
  }

  const transformerCurrents = {};
  for (const comp of transformers) {
    const item = byId[comp.id];
    if (item) transformerCurrents[comp.id] = { i1: item.ip || 0, i2: item.is || 0 };
  }

  let mainCurrent = 0;
  let sourceVoltage = 0;
  let sourcePower = 0;
  let sourceEmf = 0;
  let shortCircuit = false;
  for (const source of sources) {
    const d = byId[source.id];
    if (!d) continue;
    if (Math.abs(d.i) > Math.abs(mainCurrent)) {
      mainCurrent = d.i;
      sourceVoltage = d.u;
    }
    sourcePower += Math.abs(d.p);
    sourceEmf = Math.max(sourceEmf, amp(source));
    if (Math.abs(d.i) > 4.2 && Math.abs(d.u) < Math.max(0.5, amp(source) * 0.35)) {
      shortCircuit = true;
    }
  }
  const loads = components.filter((c) =>
    ['bulb', 'rheostat', 'resistor', 'motor', 'bell'].includes(c.type),
  );
  const loadPower = loads.reduce((sum, c) => sum + Math.abs(byId[c.id]?.p || 0), 0);
  const active = sources.length > 0 && (hasAc || Math.abs(mainCurrent) > 0.0007);
  return {
    simulation: {
      byId,
      voltages,
      ground,
      states: {},
      relayStates: {},
      active,
      shortCircuit,
      mainCurrent: Math.abs(mainCurrent),
      mainCurrentSigned: mainCurrent,
      sourceVoltage: Math.abs(sourceVoltage),
      sourceVoltageSigned: sourceVoltage,
      sourcePower,
      loadPower,
      equivalentR: Math.abs(mainCurrent) > 1e-6 ? Math.abs(sourceVoltage / mainCurrent) : 0,
      hasBattery: sources.length > 0,
      hasLoad: loads.length > 0,
      hasAc,
      status: !sources.length
        ? { key: 'no-power', label: '缺少电源', tone: 'idle' }
        : shortCircuit
          ? { key: 'fault', label: '疑似短路', tone: 'danger' }
          : active
            ? { key: 'closed', label: '回路闭合', tone: 'live' }
            : { key: 'open', label: '回路断开', tone: 'idle' },
    },
    transformerCurrents,
  };
}

function gaussian(A, b) {
  const n = A.length;
  if (!n) return [];
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let max = Math.abs(A[col][col]);
    for (let row = col + 1; row < n; row++) {
      const value = Math.abs(A[row][col]);
      if (value > max) {
        max = value;
        pivot = row;
      }
    }
    if (max < 1e-14) continue;
    if (pivot !== col) {
      [A[col], A[pivot]] = [A[pivot], A[col]];
      [b[col], b[pivot]] = [b[pivot], b[col]];
    }
    const pivotValue = A[col][col];
    for (let row = col + 1; row < n; row++) {
      const factor = A[row][col] / pivotValue;
      if (Math.abs(factor) < 1e-20) continue;
      for (let k = col; k < n; k++) A[row][k] -= factor * A[col][k];
      b[row] -= factor * b[col];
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
    if (rankA < rankB) this.parent.set(ra, rb);
    else if (rankA > rankB) this.parent.set(rb, ra);
    else {
      this.parent.set(rb, ra);
      this.rank.set(ra, rankA + 1);
    }
  }
  keys() {
    return this.parent.keys();
  }
}

