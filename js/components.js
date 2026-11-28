/* 元件定义与预设实验 —— 2D / 3D 共用 */

export const BOARD = { w: 1000, h: 620, grid: 20 };

export const TYPES = {
  battery: {
    label: '电池电源',
    short: '电源',
    en: 'DC SOURCE',
    w: 128,
    h: 72,
    terminals: [
      { id: 'a', x: -70, y: 0, sym: '−' },
      { id: 'b', x: 70, y: 0, sym: '+' },
    ],
    defaults: { voltage: 6, internal: 0.3 },
    accent: '#efb35d',
  },
  switch: {
    label: '开关',
    short: '开关',
    en: 'SWITCH',
    w: 150,
    h: 100,
    terminals: [
      { id: 'a', x: -62, y: 0 },
      { id: 'b', x: 62, y: 0 },
      { id: 'nc', x: 62, y: 0 },
    ],
    defaults: { switchType: 'spst', closed: true, position: 'no' },
    accent: '#6ee7d8',
  },
  resistor: {
    label: '定值电阻',
    short: '电阻',
    en: 'RESISTOR',
    w: 104,
    h: 62,
    terminals: [
      { id: 'a', x: -56, y: 0 },
      { id: 'b', x: 56, y: 0 },
    ],
    defaults: { resistance: 10 },
    accent: '#d8a45c',
  },
  motor: {
    label: '直流电机',
    short: '电机',
    en: 'DC MOTOR',
    w: 96,
    h: 88,
    terminals: [
      { id: 'a', x: -58, y: 0 },
      { id: 'b', x: 58, y: 0 },
    ],
    defaults: { resistance: 22, ratedV: 6 },
    accent: '#6fd1ff',
  },
  bulb: {
    label: '小灯泡',
    short: '灯泡',
    en: 'LAMP',
    w: 80,
    h: 80,
    terminals: [
      { id: 'a', x: -48, y: 0 },
      { id: 'b', x: 48, y: 0 },
    ],
    defaults: { ratedV: 2.5, ratedA: 0.3, resistance: 8.33 },
    accent: '#ffc85c',
  },
  rheostat: {
    label: '滑动变阻器',
    short: '变阻器',
    en: 'RHESOSTAT',
    w: 142,
    h: 74,
    terminals: [
      { id: 'a', x: -76, y: 0 },
      { id: 'b', x: 76, y: 0 },
    ],
    defaults: { maxR: 20, value: 12, maxA: 2 },
    accent: '#ff9f68',
  },
  ammeter: {
    label: '电流表',
    short: '电流表',
    en: 'AMMETER',
    w: 82,
    h: 82,
    terminals: [
      { id: 'a', x: -53, y: 0 },
      { id: 'b', x: 53, y: 0 },
    ],
    defaults: { range: 0.6 },
    accent: '#7fd4ff',
  },
  voltmeter: {
    label: '电压表',
    short: '电压表',
    en: 'VOLTMETER',
    w: 82,
    h: 82,
    terminals: [
      { id: 'a', x: -53, y: 0 },
      { id: 'b', x: 53, y: 0 },
    ],
    defaults: { range: 3 },
    accent: '#9d8dff',
  },
  relay: {
    label: '电磁继电器',
    short: '继电器',
    en: 'SPDT RELAY',
    w: 196,
    h: 140,
    terminals: [
      { id: 'c0', x: -104, y: 38, sym: 'C' },
      { id: 'c1', x: 104, y: 38, sym: 'C' },
      { id: 'k0', x: -104, y: -38, sym: 'COM' },
      { id: 'k1', x: 104, y: -38, sym: 'NO' },
      { id: 'nc', x: 104, y: 0, sym: 'NC' },
    ],
    defaults: { coilR: 90, pullIn: 0.03, release: 0.014 },
    accent: '#84b8ff',
  },
  bell: {
    label: '电铃',
    short: '电铃',
    en: 'ELECTRIC BELL',
    w: 92,
    h: 78,
    terminals: [
      { id: 'a', x: -58, y: 0 },
      { id: 'b', x: 58, y: 0 },
    ],
    defaults: { resistance: 18, ratedV: 3 },
    accent: '#ffd36b',
  },
  diode: {
    label: '二极管',
    short: '二极管',
    en: 'DIODE',
    w: 86,
    h: 66,
    terminals: [
      { id: 'a', x: -50, y: 0, sym: 'A' },
      { id: 'b', x: 50, y: 0, sym: 'K' },
    ],
    defaults: { vf: 0.65, ron: 2, roff: 50000000 },
    accent: '#8fa8ff',
  },
  led: {
    label: '发光二极管',
    short: 'LED',
    en: 'LIGHT EMITTING DIODE',
    w: 96,
    h: 80,
    terminals: [
      { id: 'a', x: -54, y: 0, sym: 'A' },
      { id: 'b', x: 54, y: 0, sym: 'K' },
    ],
    defaults: { vf: 1.8, ron: 15, roff: 50000000, color: '#ff5b4d' },
    accent: '#ff7a68',
  },
  npn: {
    label: 'NPN 三极管',
    short: 'NPN',
    en: 'NPN TRANSISTOR',
    w: 132,
    h: 128,
    terminals: [
      { id: 'b', x: -66, y: 0, sym: 'B' },
      { id: 'c', x: 42, y: -60, sym: 'C' },
      { id: 'e', x: 42, y: 60, sym: 'E' },
    ],
    defaults: { rbe: 10000, ron: 1.2, roff: 2000000, vth: 0.68, vhold: 0.55 },
    accent: '#7ed6ff',
  },
  pnp: {
    label: 'PNP 三极管',
    short: 'PNP',
    en: 'PNP TRANSISTOR',
    w: 132,
    h: 128,
    terminals: [
      { id: 'b', x: -66, y: 0, sym: 'B' },
      { id: 'c', x: 42, y: 60, sym: 'C' },
      { id: 'e', x: 42, y: -60, sym: 'E' },
    ],
    defaults: { rbe: 10000, ron: 1.2, roff: 2000000, vth: 0.68, vhold: 0.55 },
    accent: '#ffad7a',
  },
  mosfet: {
    label: 'N 沟道场效应管',
    short: 'MOSFET',
    en: 'N-CHANNEL MOSFET',
    w: 132,
    h: 128,
    terminals: [
      { id: 'g', x: -66, y: 0, sym: 'G' },
      { id: 'd', x: 42, y: -60, sym: 'D' },
      { id: 's', x: 42, y: 60, sym: 'S' },
    ],
    defaults: { rgs: 1000000, ron: 0.8, roff: 2000000, vth: 2.1, vhold: 1.5 },
    accent: '#78e4b0',
  },
  scr: {
    label: '可控硅',
    short: '可控硅',
    en: 'THYRISTOR',
    w: 132,
    h: 128,
    terminals: [
      { id: 'a', x: 42, y: -60, sym: 'A' },
      { id: 'k', x: 42, y: 60, sym: 'K' },
      { id: 'g', x: -66, y: 0, sym: 'G' },
    ],
    defaults: { ron: 1.2, roff: 2000000, rgk: 10000, vth: 0.6, holdI: 0.001 },
    accent: '#c79cff',
  },
};

export const TYPE_GROUPS = [
  { id: 'source', label: '电源与负载', types: ['battery', 'bulb', 'motor', 'resistor', 'rheostat', 'bell'] },
  { id: 'meter', label: '测量仪表', types: ['ammeter', 'voltmeter'] },
  { id: 'control', label: '开关与控制', types: ['switch', 'relay'] },
  { id: 'semi', label: '半导体器件', types: ['diode', 'led', 'npn', 'pnp', 'mosfet', 'scr'] },
];

export const TYPE_ORDER = [
  'battery',
  'switch',
  'bulb',
  'rheostat',
  'resistor',
  'motor',
  'ammeter',
  'voltmeter',
  'relay',
  'bell',
  'diode',
  'led',
  'npn',
  'pnp',
  'mosfet',
  'scr',
];

export function getTerminals(comp) {
  if (comp.type === 'switch' && comp.props?.switchType === 'spdt') {
    return [
      { id: 'a', x: -74, y: 0, sym: 'COM' },
      { id: 'b', x: 74, y: -30, sym: 'NO' },
      { id: 'nc', x: 74, y: 30, sym: 'NC' },
    ];
  }
  if (comp.type === 'switch') {
    return [
      { id: 'a', x: -62, y: 0 },
      { id: 'b', x: 62, y: 0 },
    ];
  }
  return TYPES[comp.type].terminals;
}

export function makeComponent(type, id, x, y, props = {}, rot = 0) {
  const def = TYPES[type];
  if (!def) throw new Error('Unknown component type: ' + type);
  return {
    id,
    type,
    x,
    y,
    rot,
    props: { ...def.defaults, ...props },
  };
}

function wire(a, at, b, bt, via = null, id = null) {
  return { id, a: { c: a, t: at }, b: { c: b, t: bt }, via };
}

/* 默认实验：串联调光 */
const SERIES = {
  id: 'series',
  title: '串联调光',
  en: 'SERIES DIMMER',
  note: '移动滑片，观察电流与灯泡亮度的变化。',
  components: [
    makeComponent('battery', 'bat1', 170, 480, { voltage: 6 }, 0),
    makeComponent('switch', 'sw1', 390, 480, { closed: true }, 0),
    makeComponent('rheostat', 'rh1', 640, 480, { value: 12 }, 0),
    makeComponent('ammeter', 'am1', 640, 160, { range: 0.6 }, 0),
    makeComponent('bulb', 'lamp1', 850, 160, {}, 0),
  ],
  wires: [
    wire('bat1', 'b', 'sw1', 'a'),
    wire('sw1', 'b', 'rh1', 'a'),
    wire('rh1', 'b', 'am1', 'b'),
    wire('am1', 'a', 'lamp1', 'a'),
    wire('lamp1', 'b', 'bat1', 'a', [
      { x: 960, y: 160 },
      { x: 960, y: 574 },
      { x: 85, y: 574 },
    ]),
  ],
};

/* 伏安法测灯泡 */
const MEASURE = {
  id: 'measure',
  title: '伏安法测灯泡',
  en: 'V–A CHARACTERISTIC',
  note: '电压表并联在小灯泡两端，电流表串联在干路中。',
  components: [
    makeComponent('battery', 'bat1', 170, 480, { voltage: 6 }, 0),
    makeComponent('switch', 'sw1', 390, 480, { closed: true }, 0),
    makeComponent('rheostat', 'rh1', 640, 480, { value: 12 }, 0),
    makeComponent('ammeter', 'am1', 640, 160, { range: 0.6 }, 0),
    makeComponent('bulb', 'lamp1', 850, 160, {}, 0),
    makeComponent('voltmeter', 'vm1', 850, 350, { range: 3 }, 0),
  ],
  wires: [
    wire('bat1', 'b', 'sw1', 'a'),
    wire('sw1', 'b', 'rh1', 'a'),
    wire('rh1', 'b', 'am1', 'b'),
    wire('am1', 'a', 'lamp1', 'a'),
    wire('lamp1', 'b', 'bat1', 'a', [
      { x: 960, y: 160 },
      { x: 960, y: 574 },
      { x: 85, y: 574 },
    ]),
    wire('lamp1', 'a', 'vm1', 'a', [
      { x: 786, y: 160 },
      { x: 786, y: 350 },
    ]),
    wire('lamp1', 'b', 'vm1', 'b', [
      { x: 930, y: 160 },
      { x: 930, y: 350 },
    ]),
  ],
};

/* 电磁继电器控制电铃：控制回路 + 工作回路 */
const RELAY = {
  id: 'relay',
  title: '继电器控制电铃',
  en: 'RELAY & BELL',
  note: '低压控制回路吸合继电器，触点闭合后电铃工作。',
  components: [
    makeComponent('battery', 'batC', 180, 520, { voltage: 6 }, 0),
    makeComponent('switch', 'swC', 380, 520, { closed: false }, 0),
    makeComponent('relay', 'relay1', 500, 310, {}, 0),
    makeComponent('battery', 'batL', 180, 110, { voltage: 3 }, 0),
    makeComponent('bell', 'bell1', 380, 110, {}, 0),
  ],
  wires: [
    // 控制回路：电池 → 开关 → 线圈
    wire('batC', 'b', 'swC', 'a'),
    wire('swC', 'b', 'relay1', 'c0', [
      { x: 442, y: 520 },
      { x: 442, y: 420 },
      { x: 404, y: 420 },
    ]),
    wire('relay1', 'c1', 'batC', 'a', [
      { x: 596, y: 400 },
      { x: 940, y: 400 },
      { x: 940, y: 590 },
      { x: 104, y: 590 },
      { x: 104, y: 520 },
    ]),
    // 工作回路：电池 → 电铃 → 继电器常开触点
    wire('batL', 'b', 'bell1', 'a', [
      { x: 260, y: 110 },
      { x: 322, y: 110 },
    ]),
    wire('bell1', 'b', 'relay1', 'k0', [
      { x: 448, y: 110 },
      { x: 448, y: 220 },
      { x: 404, y: 220 },
      { x: 404, y: 280 },
    ]),
    wire('relay1', 'k1', 'batL', 'a', [
      { x: 600, y: 220 },
      { x: 940, y: 220 },
      { x: 940, y: 44 },
      { x: 104, y: 44 },
      { x: 104, y: 110 },
    ]),
  ],
};

export const EXAMPLES = [SERIES, MEASURE, RELAY];

export function cloneExample(id = 'series') {
  const src = EXAMPLES.find((e) => e.id === id) || SERIES;
  return {
    id: src.id,
    title: src.title,
    en: src.en,
    note: src.note,
    components: structuredCloneSafe(src.components),
    wires: structuredCloneSafe(src.wires),
    selected: null,
    mode: 'select',
  };
}

function structuredCloneSafe(value) {
  return JSON.parse(JSON.stringify(value));
}

export function componentBounds(comp) {
  const def = TYPES[comp.type];
  const rad = (comp.rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = def.w / 2;
  const hh = def.h / 2;
  const pts = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([x, y]) => ({
    x: comp.x + x * cos - y * sin,
    y: comp.y + x * sin + y * cos,
  }));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
  };
}

export function terminalLocal(comp, terminalId) {
  return getTerminals(comp).find((t) => t.id === terminalId) || null;
}

export function terminalPoint(comp, terminalId) {
  const t = terminalLocal(comp, terminalId);
  if (!t) return null;
  const rad = (comp.rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: comp.x + t.x * cos - t.y * sin,
    y: comp.y + t.x * sin + t.y * cos,
  };
}

export function terminalNormal(comp, terminalId) {
  const t = terminalLocal(comp, terminalId);
  if (!t) return { x: 0, y: -1 };
  const lx = Math.abs(t.x) >= Math.abs(t.y) ? Math.sign(t.x) || 1 : 0;
  const ly = lx === 0 ? Math.sign(t.y) || -1 : 0;
  const rad = (comp.rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { x: lx * cos - ly * sin, y: lx * sin + ly * cos };
}
