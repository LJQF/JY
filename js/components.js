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
    defaults: { voltage: 6, internal: 0.3, hasInternal: true },
    accent: '#efb35d',
  },
  acSource: {
    label: '交流电源',
    short: '交流',
    en: 'AC SOURCE',
    w: 128,
    h: 72,
    terminals: [
      { id: 'a', x: -70, y: 0, sym: '−' },
      { id: 'b', x: 70, y: 0, sym: '+' },
    ],
    defaults: { voltage: 6, frequency: 2, phase: 0, internal: 0.2, hasInternal: true },
    accent: '#6ed0ff',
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
  capacitor: {
    label: '电容',
    short: '电容',
    en: 'CAPACITOR',
    w: 104,
    h: 62,
    terminals: [
      { id: 'a', x: -56, y: 0, sym: '−' },
      { id: 'b', x: 56, y: 0, sym: '+' },
    ],
    defaults: { capacitance: 1000, voltageRating: 25, damaged: false },
    accent: '#a78bfa',
  },
  pushButtonNO: {
    label: '点动常开',
    short: '点动NO',
    en: 'MOMENTARY NO',
    w: 112,
    h: 78,
    terminals: [
      { id: 'a', x: -60, y: 0 },
      { id: 'b', x: 60, y: 0 },
    ],
    defaults: { pressed: false },
    accent: '#72e3b0',
  },
  pushButtonNC: {
    label: '点动常闭',
    short: '点动NC',
    en: 'MOMENTARY NC',
    w: 112,
    h: 78,
    terminals: [
      { id: 'a', x: -60, y: 0 },
      { id: 'b', x: 60, y: 0 },
    ],
    defaults: { pressed: false },
    accent: '#ffbd72',
  },
  pushButton4: {
    label: '复合点动',
    short: '复合点动',
    en: 'MOMENTARY NO+NC',
    w: 160,
    h: 116,
    terminals: [
      { id: 'no1', x: -82, y: -30, sym: 'NO' },
      { id: 'no2', x: 82, y: -30 },
      { id: 'nc1', x: -82, y: 30, sym: 'NC' },
      { id: 'nc2', x: 82, y: 30 },
    ],
    defaults: { pressed: false },
    accent: '#8cd9ff',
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
    defaults: { resistance: 10, damaged: false },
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
    defaults: { resistance: 22, ratedV: 6, damaged: false },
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
    defaults: { ratedV: 2.5, ratedA: 0.3, resistance: 8.33, damaged: false },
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
    defaults: { maxR: 20, value: 12, maxA: 2, damaged: false },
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
    defaults: { range: 0.6, internal: 0.01, hasInternal: true },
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
  relayAux: {
    label: '继电器辅助触点',
    short: '辅助触点',
    en: 'RELAY AUX',
    w: 132,
    h: 122,
    terminals: [
      { id: 'com', x: -72, y: 0, sym: 'COM' },
      { id: 'no', x: 72, y: -38, sym: 'NO' },
      { id: 'nc', x: 72, y: 38, sym: 'NC' },
    ],
    defaults: { relayId: null },
    accent: '#8fb7ff',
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
    defaults: { vf: 0.65, ron: 2, roff: 50000000, maxA: 0.05, damaged: false },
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
    defaults: { vf: 1.8, ron: 15, roff: 50000000, color: '#ff5b4d', maxA: 0.02, damaged: false },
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
  transformer: {
    label: '变压器',
    short: '变压器',
    en: 'TRANSFORMER',
    w: 184,
    h: 126,
    terminals: [
      { id: 'p1', x: -92, y: -30, sym: 'P1' },
      { id: 'p2', x: -92, y: 30, sym: 'P2' },
      { id: 's1', x: 92, y: -30, sym: 'S1' },
      { id: 's2', x: 92, y: 30, sym: 'S2' },
    ],
    defaults: { ratio: 2, windingR: 1, inductance: 2 },
    accent: '#c6a7ff',
  },
};

export const TYPE_GROUPS = [
  { id: 'source', label: '电源与负载', types: ['battery', 'acSource', 'bulb', 'motor', 'resistor', 'rheostat', 'capacitor', 'bell'] },
  { id: 'meter', label: '测量仪表', types: ['ammeter', 'voltmeter'] },
  { id: 'control', label: '开关与控制', types: ['switch', 'pushButtonNO', 'pushButtonNC', 'pushButton4', 'relay', 'relayAux'] },
  { id: 'transform', label: '电磁变换', types: ['transformer'] },
  { id: 'semi', label: '半导体器件', types: ['diode', 'led', 'npn', 'pnp', 'mosfet', 'scr'] },
];

export const TYPE_ORDER = [
  'battery',
  'acSource',
  'switch',
  'pushButtonNO',
  'pushButtonNC',
  'pushButton4',
  'bulb',
  'rheostat',
  'resistor',
  'capacitor',
  'motor',
  'ammeter',
  'voltmeter',
  'relay',
  'relayAux',
  'transformer',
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
    makeComponent('rheostat', 'rh1', 220, 160, { value: 12 }, 0),
    makeComponent('ammeter', 'am1', 540, 160, { range: 0.6 }, 0),
    makeComponent('bulb', 'lamp1', 820, 160, {}, 0),
    makeComponent('switch', 'sw1', 220, 480, { closed: true }, 0),
    makeComponent('battery', 'bat1', 650, 480, { voltage: 6 }, 0),
  ],
  wires: [
    wire('sw1', 'a', 'rh1', 'a', [
      { x: 80, y: 480 },
      { x: 80, y: 160 },
    ]),
    wire('rh1', 'b', 'am1', 'a'),
    wire('am1', 'b', 'lamp1', 'a'),
    wire('lamp1', 'b', 'bat1', 'b', [
      { x: 883, y: 160 },
      { x: 883, y: 480 },
    ]),
    wire('sw1', 'b', 'bat1', 'a'),
  ],
};

/* 伏安法测灯泡 */
const MEASURE = {
  id: 'measure',
  title: '伏安法测灯泡',
  en: 'V–A CHARACTERISTIC',
  note: '电压表并联在小灯泡两端，电流表串联在干路中。',
  components: [
    makeComponent('switch', 'sw1', 200, 160, { closed: true }, 0),
    makeComponent('rheostat', 'rh1', 430, 160, { value: 12 }, 0),
    makeComponent('ammeter', 'am1', 650, 160, { range: 0.6 }, 0),
    makeComponent('bulb', 'lamp1', 850, 160, {}, 0),
    makeComponent('battery', 'bat1', 380, 480, { voltage: 6 }, 0),
    makeComponent('voltmeter', 'vm1', 850, 380, { range: 3 }, 0),
  ],
  wires: [
    wire('sw1', 'a', 'bat1', 'a', [
      { x: 80, y: 160 },
      { x: 80, y: 480 },
    ]),
    wire('sw1', 'b', 'rh1', 'a'),
    wire('rh1', 'b', 'am1', 'a'),
    wire('am1', 'b', 'lamp1', 'a'),
    wire('lamp1', 'b', 'bat1', 'b', [
      { x: 960, y: 160 },
      { x: 960, y: 480 },
    ]),
    wire('lamp1', 'a', 'vm1', 'a', [
      { x: 782, y: 160 },
      { x: 782, y: 380 },
    ]),
    wire('lamp1', 'b', 'vm1', 'b', [
      { x: 918, y: 160 },
      { x: 918, y: 380 },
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
    makeComponent('battery', 'batC', 180, 480, { voltage: 6 }, 0),
    makeComponent('switch', 'swC', 380, 480, { closed: false }, 0),
    makeComponent('relay', 'relay1', 650, 400, {}, 0),
    makeComponent('battery', 'batL', 180, 110, { voltage: 3 }, 0),
    makeComponent('bell', 'bell1', 380, 110, {}, 0),
  ],
  wires: [
    // 控制回路：电池 → 开关 → 线圈，再沿底部回到电池
    wire('batC', 'b', 'swC', 'a'),
    wire('swC', 'b', 'relay1', 'c0', [
      { x: 494, y: 480 },
      { x: 494, y: 438 },
    ]),
    wire('relay1', 'c1', 'batC', 'a', [
      { x: 940, y: 438 },
      { x: 940, y: 600 },
      { x: 85, y: 600 },
      { x: 85, y: 480 },
    ]),
    // 工作回路：电池 → 电铃 → COM / NO，再沿顶部回到电池
    wire('batL', 'b', 'bell1', 'a'),
    wire('bell1', 'b', 'relay1', 'k0', [{ x: 453, y: 362 }]),
    wire('relay1', 'k1', 'batL', 'a', [
      { x: 769, y: 70 },
      { x: 85, y: 70 },
      { x: 85, y: 110 },
    ]),
  ],
};

/* 变压器变压：初级 6 V，次级接 10 Ω 负载 */
const TRANSFORMER = {
  id: 'transformer',
  title: '变压器与直流',
  en: 'TRANSFORMER · DC',
  note: '直流稳态不能通过变压器变压，次级保持 0 V；实际变压器需要交流电。',
  components: [
    makeComponent('battery', 'bat1', 240, 480, { voltage: 6 }, 0),
    makeComponent('switch', 'sw1', 450, 480, { closed: true }, 0),
    makeComponent('transformer', 'tr1', 650, 300, { ratio: 2 }, 0),
    makeComponent('resistor', 'rl1', 860, 300, { resistance: 10 }, 0),
  ],
  wires: [
    wire('bat1', 'b', 'sw1', 'a'),
    wire('sw1', 'b', 'tr1', 'p1', [{ x: 512, y: 270 }]),
    wire('tr1', 'p2', 'bat1', 'a', [{ x: 558, y: 480 }]),
    wire('tr1', 's1', 'rl1', 'a'),
    wire('rl1', 'b', 'tr1', 's2', [{ x: 938, y: 330 }]),
  ],
};

/* 低频交流变压：观察次级交流电压 */
const AC_TRANSFORMER = {
  id: 'ac',
  title: '交流变压',
  en: 'AC TRANSFORMER',
  note: '低频交流演示：变压器次级随匝数比感应出交流电压。',
  components: [
    makeComponent('acSource', 'ac1', 240, 480, { voltage: 6, frequency: 2 }, 0),
    makeComponent('switch', 'sw1', 450, 480, { closed: true }, 0),
    makeComponent('transformer', 'tr1', 650, 300, { ratio: 2 }, 0),
    makeComponent('resistor', 'rl1', 860, 300, { resistance: 10 }, 0),
  ],
  wires: [
    wire('ac1', 'b', 'sw1', 'a'),
    wire('sw1', 'b', 'tr1', 'p1', [{ x: 512, y: 270 }]),
    wire('tr1', 'p2', 'ac1', 'a', [{ x: 558, y: 480 }]),
    wire('tr1', 's1', 'rl1', 'a'),
    wire('rl1', 'b', 'tr1', 's2', [{ x: 938, y: 330 }]),
  ],
};

/* LED 过流烧毁演示：6 V 直接接 LED，不串限流电阻 */
const LED_OVERLOAD = {
  id: 'ledOverload',
  title: 'LED 过流烧毁',
  en: 'LED OVERLOAD',
  note: '6 V 电源直接接 LED，没有限流电阻，观察过流烧毁与火焰。',
  components: [
    makeComponent('battery', 'bat1', 300, 480, { voltage: 6 }, 0),
    makeComponent('switch', 'sw1', 500, 480, { closed: true }, 0),
    makeComponent('led', 'led1', 700, 480, {}, 0),
  ],
  wires: [
    wire('bat1', 'b', 'sw1', 'a'),
    wire('sw1', 'b', 'led1', 'a'),
    wire('led1', 'b', 'bat1', 'a', [
      { x: 754, y: 560 },
      { x: 230, y: 560 },
    ]),
  ],
};

/* 交流点亮 LED：串联限流电阻，观察正半周发光 */
const AC_LED = {
  id: 'acLed',
  title: '交流点亮 LED',
  en: 'AC LED BLINK',
  note: '交流电源串联 330 Ω 限流电阻，LED 在正半周发光、负半周截止。',
  components: [
    makeComponent('acSource', 'ac1', 240, 480, { voltage: 6, frequency: 2 }, 0),
    makeComponent('switch', 'sw1', 450, 480, { closed: true }, 0),
    makeComponent('resistor', 'r1', 650, 480, { resistance: 330 }, 0),
    makeComponent('led', 'led1', 850, 480, {}, 0),
  ],
  wires: [
    wire('ac1', 'b', 'sw1', 'a'),
    wire('sw1', 'b', 'r1', 'a'),
    wire('r1', 'b', 'led1', 'a'),
    wire('led1', 'b', 'ac1', 'a', [
      { x: 904, y: 560 },
      { x: 170, y: 560 },
    ]),
  ],
};

/* RC 充电：观察电容端电压逐步上升 */
const RC_CHARGE = {
  id: 'rc',
  title: 'RC 充电',
  en: 'RC CHARGE',
  note: '闭合开关，观察电容电压上升和充电电流衰减。',
  components: [
    makeComponent('battery', 'bat1', 300, 480, { voltage: 6 }, 0),
    makeComponent('switch', 'sw1', 500, 480, { closed: false }, 0),
    makeComponent('resistor', 'r1', 700, 480, { resistance: 47 }, 0),
    makeComponent('capacitor', 'c1', 900, 480, { capacitance: 4700 }, 0),
  ],
  wires: [
    wire('bat1', 'b', 'sw1', 'a'),
    wire('sw1', 'b', 'r1', 'a'),
    wire('r1', 'b', 'c1', 'a'),
    wire('c1', 'b', 'bat1', 'a', [
      { x: 956, y: 560 },
      { x: 230, y: 560 },
    ]),
  ],
};

export const EXAMPLES = [SERIES, MEASURE, RELAY, TRANSFORMER, AC_TRANSFORMER, AC_LED, LED_OVERLOAD, RC_CHARGE];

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
