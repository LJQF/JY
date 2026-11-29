/* 直流电路求解器：改进节点法（MNA）
   支持线性负载、二极管/LED、BJT、MOSFET、SCR、SPDT 开关与继电器。
   半导体采用面向教学的简化开关模型，并通过状态迭代收敛。 */

import { getTerminals, terminalLocal } from './components.js';

const OPEN_SWITCH_R = 0.0015;
const CONTACT_R = 0.002;
const AMMETER_R = 0.01;
const VOLTMETER_R = 1e6;
const WIRE_LEAK = 1e-10;

const STATEFUL = new Set(['relay', 'diode', 'led', 'npn', 'pnp', 'mosfet', 'scr']);

export function simulate(components, wires) {
  if (!components.length) return emptyResult();

  const states = {};
  for (const c of components) {
    if (STATEFUL.has(c.type)) {
      states[c.id] = c.type === 'relay' ? !!c._relayState : !!c._switchState;
    }
  }

  let solved = solveOnce(components, wires, states);
  for (let iter = 0; iter < 20; iter++) {
    let changed = false;
    const next = { ...states };
    for (const c of components) {
      if (!STATEFUL.has(c.type)) continue;
      const d = solved.byId[c.id];
      if (!d) continue;
      const prev = !!states[c.id];
      let on = prev;
      if (c.type === 'relay') {
        const coilI = Math.abs(d.i || 0);
        const pullIn = Number(c.props.pullIn) || 0.03;
        const release = Number(c.props.release) || 0.014;
        on = prev ? coilI > release : coilI > pullIn;
      } else if (c.type === 'diode' || c.type === 'led') {
        const vf = Math.max(0, Number(c.props.vf) || (c.type === 'led' ? 1.8 : 0.65));
        on = prev ? d.u > -0.06 : d.u > vf;
      } else if (c.type === 'npn') {
        const vth = Number(c.props.vth) || 0.68;
        const vhold = Number(c.props.vhold) || 0.55;
        on = prev
          ? d.ube > vhold && d.uce > -0.06
          : d.ube > vth && d.uce > 0.15;
      } else if (c.type === 'pnp') {
        const vth = Number(c.props.vth) || 0.68;
        const vhold = Number(c.props.vhold) || 0.55;
        on = prev
          ? d.ueb > vhold && d.uec > -0.06
          : d.ueb > vth && d.uec > 0.15;
      } else if (c.type === 'mosfet') {
        const vth = Number(c.props.vth) || 2.1;
        const vhold = Number(c.props.vhold) || 1.5;
        on = prev
          ? d.ugs > vhold && d.uds > -0.06
          : d.ugs > vth && d.uds > 0.15;
      } else if (c.type === 'scr') {
        const vth = Number(c.props.vth) || 0.6;
        const holdI = Number(c.props.holdI) || 0.001;
        on = prev ? Math.abs(d.i || 0) > holdI : d.ugk > vth && d.uak > 0.4;
      }
      if (on !== prev) changed = true;
      next[c.id] = on;
    }
    if (!changed) {
      attachDerived(components, solved, states);
      return finalize(components, solved, states);
    }
    for (const key of Object.keys(states)) states[key] = next[key];
    solved = solveOnce(components, wires, states);
  }

  attachDerived(components, solved, states);
  return finalize(components, solved, states);
}

function emptyResult() {
  return {
    byId: {},
    voltages: [],
    ground: 0,
    relayStates: {},
    states: {},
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

function solveOnce(components, wires, states) {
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

  for (let i = 0; i < totalNodes; i++) {
    const r = getMi(i);
    if (r >= 0) A[r][r] += WIRE_LEAK;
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

  let branchOffset = 0;
  for (const bat of batteryList) {
    const nodeA = nodeOfKey.get(`${bat.id}:a`);
    const nodeB = nodeOfKey.get(`${bat.id}:b`);
    if (nodeA === undefined || nodeB === undefined) {
      branchOffset++;
      continue;
    }
    const hidden = hiddenNodes[batteryList.indexOf(bat)];
    const rawBatteryInternal = Number(bat.props.internal);
    const internal =
      bat.props.hasInternal === false
        ? 0.0001
        : Math.max(Number.isFinite(rawBatteryInternal) ? rawBatteryInternal : 0.3, 0.0001);
    addResistor(nodeB, hidden, internal);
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
    const nodes = {};
    for (const t of getTerminals(c)) nodes[t.id] = nodeOfKey.get(`${c.id}:${t.id}`);
    const info = { type: c.type, nodes, resistance: null, elementKind: 'none', damaged: !!c.props?.damaged };
    const state = !!states[c.id];
    const node = (id) => nodes[id];

    switch (c.type) {
      case 'battery':
        info.elementKind = 'battery';
        info.hidden = hiddenNodes[batteryList.indexOf(c)];
        const rawSourceInternal = Number(c.props.internal);
        info.internal =
          c.props.hasInternal === false
            ? 0.0001
            : Math.max(Number.isFinite(rawSourceInternal) ? rawSourceInternal : 0.3, 0.0001);
        break;
      case 'switch': {
        const spdt = c.props.switchType === 'spdt';
        const position = c.props.position === 'nc' ? 'nc' : 'no';
        info.spdt = spdt;
        info.position = position;
        info.closed = spdt ? true : !!c.props.closed;
        if (spdt) {
          info.selected = position;
          info.resistance = OPEN_SWITCH_R;
          addResistor(node('a'), node(position === 'no' ? 'b' : 'nc'), OPEN_SWITCH_R);
        } else if (c.props.closed) {
          info.resistance = OPEN_SWITCH_R;
          addResistor(node('a'), node('b'), OPEN_SWITCH_R);
        }
        info.elementKind = 'switch';
        break;
      }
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
      case 'capacitor':
        info.capacitance = Math.max(1, Number(c.props.capacitance) || 1000) * 1e-6;
        info.resistance = 1e12;
        info.elementKind = 'capacitor';
        addResistor(node('a'), node('b'), info.resistance);
        break;
      case 'pushButtonNO':
      case 'pushButtonNC': {
        info.pressed = !!c.props.pressed;
        info.closed = c.type === 'pushButtonNO' ? info.pressed : !info.pressed;
        info.elementKind = 'switch';
        if (info.closed) addResistor(node('a'), node('b'), OPEN_SWITCH_R);
        break;
      }
      case 'pushButton4': {
        info.pressed = !!c.props.pressed;
        info.noClosed = info.pressed;
        info.ncClosed = !info.pressed;
        if (node('no1') !== undefined && node('no2') !== undefined && info.noClosed) {
          addResistor(node('no1'), node('no2'), OPEN_SWITCH_R);
        }
        if (node('nc1') !== undefined && node('nc2') !== undefined && info.ncClosed) {
          addResistor(node('nc1'), node('nc2'), OPEN_SWITCH_R);
        }
        break;
      }
      case 'resistor':
        info.resistance = Math.max(Number(c.props.resistance) || 10, 0.05);
        info.elementKind = 'load';
        break;
      case 'motor':
        info.resistance = Math.max(Number(c.props.resistance) || 22, 0.1);
        info.elementKind = 'motor';
        break;
      case 'ammeter':
        const rawAmmeterInternal = Number(c.props.internal);
        info.resistance =
          c.props.hasInternal === false
            ? 0.000001
            : Math.max(Number.isFinite(rawAmmeterInternal) ? rawAmmeterInternal : 0.01, 0.000001);
        info.elementKind = 'meter';
        break;
      case 'voltmeter':
        info.resistance = VOLTMETER_R;
        info.elementKind = 'meter';
        break;
      case 'diode':
      case 'led': {
        info.on = info.damaged ? false : state;
        info.vf = Math.max(0, Number(c.props.vf) || (c.type === 'led' ? 1.8 : 0.65));
        info.ron = Math.max(Number(c.props.ron) || 2, 0.05);
        info.roff = Math.max(Number(c.props.roff) || 5e7, 1e4);
        info.resistance = info.on ? info.ron : info.roff;
        if (!info.damaged) addResistor(node('a'), node('b'), info.resistance);
        info.elementKind = c.type;
        break;
      }
      case 'npn':
      case 'pnp': {
        info.on = state;
        info.rbe = Math.max(Number(c.props.rbe) || 10000, 1);
        info.ron = Math.max(Number(c.props.ron) || 1.2, 0.05);
        info.roff = Math.max(Number(c.props.roff) || 2e6, 1e4);
        addResistor(node('b'), node('e'), info.rbe);
        addResistor(node('c'), node('e'), state ? info.ron : info.roff);
        info.elementKind = c.type;
        break;
      }
      case 'mosfet': {
        info.on = state;
        info.rgs = Math.max(Number(c.props.rgs) || 1e6, 1000);
        info.ron = Math.max(Number(c.props.ron) || 0.8, 0.05);
        info.roff = Math.max(Number(c.props.roff) || 2e6, 1e4);
        addResistor(node('g'), node('s'), info.rgs);
        addResistor(node('d'), node('s'), state ? info.ron : info.roff);
        info.elementKind = 'mosfet';
        break;
      }
      case 'scr': {
        info.on = state;
        info.rgk = Math.max(Number(c.props.rgk) || 10000, 10);
        info.ron = Math.max(Number(c.props.ron) || 1.2, 0.05);
        info.roff = Math.max(Number(c.props.roff) || 2e6, 1e4);
        addResistor(node('g'), node('k'), info.rgk);
        addResistor(node('a'), node('k'), state ? info.ron : info.roff);
        info.elementKind = 'scr';
        break;
      }
      case 'relay': {
        info.engaged = state;
        info.coilR = Math.max(Number(c.props.coilR) || 90, 0.1);
        info.contactPath = state ? 'no' : 'nc';
        addResistor(node('c0'), node('c1'), info.coilR);
        addResistor(node('k0'), node(state ? 'k1' : 'nc'), CONTACT_R);
        info.resistance = CONTACT_R;
        info.elementKind = 'relay';
        break;
      }
      case 'relayAux': {
        const relay =
          components.find((x) => x.type === 'relay' && x.id === c.props.relayId) ||
          (components.filter((x) => x.type === 'relay').length === 1
            ? components.find((x) => x.type === 'relay')
            : null);
        info.relayId = relay?.id || null;
        info.engaged = relay ? !!states[relay.id] : false;
        info.contactPath = info.engaged ? 'no' : 'nc';
        if (relay) addResistor(node('com'), node(info.contactPath), CONTACT_R);
        info.elementKind = 'relayAux';
        break;
      }
      case 'bell':
        info.resistance = Math.max(Number(c.props.resistance) || 18, 0.1);
        info.elementKind = 'load';
        break;
      case 'transformer': {
        const ratio = Math.max(0.1, Math.min(20, Number(c.props.ratio) || 2));
        const windingR = Math.max(Number(c.props.windingR) || 2, 0.1);
        info.elementKind = 'transformer';
        info.ratio = ratio;
        info.windingR = windingR;
        info.resistance = windingR;
        // 直流稳态：初级只是一段铜线电阻，次级不会产生感应电动势。
        if (node('p1') !== undefined && node('p2') !== undefined) {
          addResistor(node('p1'), node('p2'), windingR);
        }
        // 次级按开路处理，仅保留极弱漏电以便悬浮节点数值稳定。
        if (node('s1') !== undefined && node('s2') !== undefined) {
          addResistor(node('s1'), node('s2'), 1e9);
        }
        break;
      }
      default:
        break;
    }
    if (
      c.props?.damaged &&
      ['bulb', 'rheostat', 'resistor', 'motor', 'bell'].includes(c.type)
    ) {
      info.damaged = true;
      info.resistance = 0;
    }
    if (
      ['bulb', 'rheostat', 'resistor', 'motor', 'ammeter', 'voltmeter', 'bell'].includes(c.type) &&
      info.resistance &&
      node('a') !== undefined &&
      node('b') !== undefined
    ) {
      addResistor(node('a'), node('b'), info.resistance);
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
    const v = (id) => (info.nodes[id] === undefined ? 0 : voltages[info.nodes[id]] || 0);
    const item = {
      id: c.id,
      type: c.type,
      u: 0,
      i: 0,
      p: 0,
      va: 0,
      vb: 0,
      damaged: !!info.damaged,
      extra: {},
    };

    if (c.type === 'battery') {
      const vp = v('b');
      const vn = v('a');
      item.u = vp - vn;
      item.i = ((voltages[info.hidden] || 0) - vp) / info.internal;
      item.p = item.u * item.i;
      item.va = vn;
      item.vb = vp;
      item.extra.emf = Number(c.props.voltage) || 0;
    } else if (c.type === 'transformer') {
      const vp = v('p1') - v('p2');
      const vs = v('s1') - v('s2');
      const ip = vp / info.windingR;
      item.u = vp;
      item.i = ip;
      item.p = vp * ip;
      item.vp = vp;
      item.vs = vs;
      item.ip = ip;
      item.is = 0;
      item.secondaryU = vs;
      item.secondaryI = 0;
      item.secondaryP = 0;
      item.ratio = info.ratio;
      item.windingR = info.windingR;
      item.dcBlocked = true;
      item.va = v('p1');
      item.vb = v('p2');
    } else if (c.type === 'relayAux') {
      const target = info.contactPath === 'no' ? 'no' : 'nc';
      const u = v('com') - v(target);
      item.u = u;
      item.i = info.relayId ? u / CONTACT_R : 0;
      item.p = u * item.i;
      item.engaged = !!info.engaged;
      item.contactPath = info.contactPath;
      item.relayId = info.relayId;
      item.va = v('com');
      item.vb = v(target);
    } else if (c.type === 'relay') {
      const coilU = v('c0') - v('c1');
      const coilI = coilU / info.coilR;
      const contactA = info.engaged ? 'k1' : 'nc';
      const contactU = v('k0') - v(contactA);
      const contactI = contactU / CONTACT_R;
      item.u = coilU;
      item.i = coilI;
      item.p = coilU * coilI;
      item.engaged = !!info.engaged;
      item.contactU = contactU;
      item.contactI = contactI;
      item.contactPath = info.contactPath;
      item.va = v('k0');
      item.vb = v(contactA);
    } else if (c.type === 'pushButtonNO' || c.type === 'pushButtonNC') {
      const u = v('a') - v('b');
      item.u = u;
      item.i = info.closed ? u / OPEN_SWITCH_R : 0;
      item.p = u * item.i;
      item.closed = !!info.closed;
      item.pressed = !!info.pressed;
      item.va = v('a');
      item.vb = v('b');
    } else if (c.type === 'pushButton4') {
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
    } else if (c.type === 'switch') {
      const target = info.spdt ? (info.position === 'no' ? 'b' : 'nc') : 'b';
      item.u = v('a') - v(target);
      item.i = info.closed ? item.u / OPEN_SWITCH_R : 0;
      item.p = item.u * item.i;
      item.closed = info.closed;
      item.position = info.position;
      item.spdt = info.spdt;
      item.va = v('a');
      item.vb = v(target);
    } else if (c.type === 'diode' || c.type === 'led') {
      item.u = v('a') - v('b');
      item.i = info.on ? item.u / info.ron : 0;
      item.p = item.u * item.i;
      item.on = !!info.on;
      item.vf = info.vf;
      item.va = v('a');
      item.vb = v('b');
      if (c.type === 'led') item.color = c.props.color || '#ff5b4d';
    } else if (c.type === 'npn' || c.type === 'pnp') {
      const baseU = c.type === 'npn' ? v('b') - v('e') : v('e') - v('b');
      const ceU = c.type === 'npn' ? v('c') - v('e') : v('e') - v('c');
      const ib = baseU / info.rbe;
      const ic = ceU / (info.on ? info.ron : info.roff);
      item.ube = c.type === 'npn' ? baseU : -baseU;
      item.ueb = c.type === 'pnp' ? baseU : -baseU;
      item.uce = c.type === 'npn' ? ceU : -ceU;
      item.uec = c.type === 'pnp' ? ceU : -ceU;
      item.ib = ib;
      item.ic = ic;
      item.i = ic;
      item.u = ceU;
      item.p = Math.abs(baseU * ib) + Math.abs(ceU * ic);
      item.on = !!info.on;
      item.va = v('b');
      item.vb = v('e');
    } else if (c.type === 'mosfet') {
      const ugs = v('g') - v('s');
      const uds = v('d') - v('s');
      item.ugs = ugs;
      item.uds = uds;
      item.ig = ugs / info.rgs;
      item.id = uds / (info.on ? info.ron : info.roff);
      item.u = uds;
      item.i = item.id;
      item.p = Math.abs(ugs * item.ig) + Math.abs(uds * item.id);
      item.on = !!info.on;
      item.va = v('g');
      item.vb = v('s');
    } else if (c.type === 'scr') {
      const uak = v('a') - v('k');
      const ugk = v('g') - v('k');
      item.uak = uak;
      item.ugk = ugk;
      item.ig = ugk / info.rgk;
      item.ia = uak / (info.on ? info.ron : info.roff);
      item.u = uak;
      item.i = item.ia;
      item.p = Math.abs(uak * item.ia) + Math.abs(ugk * item.ig);
      item.on = !!info.on;
      item.va = v('a');
      item.vb = v('k');
    } else {
      item.va = v('a');
      item.vb = v('b');
      item.u = item.va - item.vb;
      const resistance = info.resistance;
      item.i = resistance ? item.u / resistance : 0;
      item.p = item.u * item.i;
    }
    if (info.damaged) {
      item.u = 0;
      item.i = 0;
      item.p = 0;
      item.va = 0;
      item.vb = 0;
    }
    byId[c.id] = item;
  }

  return { byId, voltages, ground, states };
}

function attachDerived(components, solved, states) {
  const byId = solved.byId;
  for (const c of components) {
    const d = byId[c.id];
    if (!d) continue;
    if (STATEFUL.has(c.type)) {
      c._switchState = !!states[c.id];
      if (c.type === 'relay') c._relayState = !!states[c.id];
    }
    if (c.type === 'bulb') {
      const ratedP = Math.max((Number(c.props.ratedV) || 2.5) * (Number(c.props.ratedA) || 0.3), 0.05);
      d.brightness = Math.max(0, Math.min(2.2, Math.abs(d.p) / ratedP));
      d.overload = Math.abs(d.u) > (Number(c.props.ratedV) || 2.5) * 1.18;
    } else if (c.type === 'led') {
      d.brightness = Math.max(0, Math.min(2.2, Math.abs(d.i) / 0.02));
      d.overload = Math.abs(d.i) > 0.04;
      d.color = c.props.color || '#ff5b4d';
    } else if (c.type === 'diode') {
      d.overload = Math.abs(d.i) > 0.8;
    } else if (c.type === 'capacitor') {
      d.capacitance = Math.max(1, Number(c.props.capacitance) || 1000) * 1e-6;
      d.charge = d.capacitance * d.u;
      d.energy = 0.5 * d.capacitance * d.u * d.u;
    } else if (c.type === 'rheostat') {
      d.overload = Math.abs(d.i) > (Number(c.props.maxA) || 2);
      d.resistance = Math.abs(d.i) > 1e-7 ? Math.abs(d.u / d.i) : Number(c.props.value) || 0;
    } else if (c.type === 'resistor') {
      d.overload = Math.abs(d.p) > 2;
    } else if (c.type === 'motor') {
      d.spinning = Math.abs(d.i) > 0.02;
      d.overload = Math.abs(d.u) > (Number(c.props.ratedV) || 6) * 1.25;
      d.rpm = d.spinning ? Math.min(3000, Math.abs(d.i) * 9000) : 0;
    } else if (c.type === 'ammeter' || c.type === 'voltmeter') {
      const reading = c.type === 'ammeter' ? Math.abs(d.i) : Math.abs(d.u);
      d.reading = reading;
      d.range = Number(c.props.range) || (c.type === 'ammeter' ? 0.6 : 3);
      d.inRange = reading <= d.range * 1.001;
      d.overRange = reading > d.range;
    } else if (c.type === 'relayAux') {
      d.engaged = !!d.engaged;
      d.contactPath = d.contactPath || 'nc';
    } else if (c.type === 'relay') {
      d.engaged = !!states[c.id];
      d.coilI = Math.abs(d.i);
      d.overload = d.coilI > 0.12;
    } else if (c.type === 'bell') {
      d.ringing = Math.abs(d.i) > 0.018;
      d.overload = Math.abs(d.u) > (Number(c.props.ratedV) || 3) * 1.4;
    } else if (c.type === 'switch') {
      d.closed = !!c.props.closed;
      d.switchType = c.props.switchType || 'spst';
      d.position = c.props.position || 'no';
    } else if (c.type === 'battery') {
      d.overload = Math.abs(d.i) > 3.2;
    }
  }
}

function finalize(components, solved, states) {
  const batteries = components.filter((c) => c.type === 'battery');
  const loads = components.filter((c) =>
    ['bulb', 'rheostat', 'resistor', 'motor', 'bell', 'relay', 'diode', 'led', 'npn', 'pnp', 'mosfet', 'scr'].includes(c.type),
  );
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
    const emf = Math.abs(Number(b.props.voltage) || 0);
    if (Math.abs(d.i) > 4.2 && Math.abs(d.u) < emf * 0.35) shortCircuit = true;
  }
  const active = Math.abs(mainCurrent) > 0.0007;
  const loadPower = loads.reduce((sum, c) => sum + Math.abs((solved.byId[c.id] || {}).p || 0), 0);
  return {
    ...solved,
    relayStates: Object.fromEntries(
      components.filter((c) => c.type === 'relay').map((c) => [c.id, !!states[c.id]]),
    ),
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
