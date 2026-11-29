/* 实时曲线绘制：记录每个元件的 U / I / P，并提供多量纲分轨折线图 */

import { TYPES } from './components.js';
import { simulate } from './solver.js';

const METRICS = {
  U: { label: '电压', unit: 'V', title: '电压 / V' },
  I: { label: '电流', unit: 'A', title: '电流 / A' },
  P: { label: '功率', unit: 'W', title: '功率 / W' },
  R: { label: '接入电阻', unit: 'Ω', title: '接入电阻 / Ω' },
};
const METRIC_ORDER = ['U', 'I', 'P'];
const COLORS = [
  '#59e5d6',
  '#f0b45c',
  '#ff8f7a',
  '#8fa7ff',
  '#b48cff',
  '#71d18a',
  '#ffd36b',
  '#6fc3ff',
  '#e98fcf',
  '#a7e35f',
  '#ffad6b',
  '#7ee0bb',
];
const MAX_SERIES = 12;
const SAMPLE_INTERVAL = 50;
const MAX_AGE = 180;
const SWEEP_POINTS = 61;
const SWEEP_INFINITY = 1e9;

export class Plotter {
  constructor(options) {
    this.options = options;
    this.panel = options.panel;
    this.canvas = options.canvas;
    this.ctx = this.canvas.getContext('2d');
    this.picker = options.picker;
    this.legend = options.legend;
    this.analysisEl = options.analysis;
    this.empty = options.empty;
    this.countEl = options.countEl;
    this.pauseBtn = options.pauseBtn;
    this.clearBtn = options.clearBtn;
    this.windowSelect = options.windowSelect;
    this.expandBtn = options.expandBtn;
    this.closeBtn = options.closeBtn;
    this.liveLabel = options.liveLabel;
    this.xAxisSelect = options.xAxisSelect;
    this.xHint = options.xHint;

    this.components = [];
    this.series = [];
    this.samples = [];
    this.time = 0;
    this.lastTick = performance.now();
    this.windowSec = 20;
    this.paused = false;
    this.openState = false;
    this.expanded = false;
    this.lastLegendKey = '';
    this.xKey = 'time';
    this.merged = false;
    this.ro = null;
    this.sweepCache = null;
    this.lastAnalysisHtml = '';

    this.bindControls();
    this.ro = new ResizeObserver(() => {
      if (this.openState) this.render();
    });
    this.ro.observe(this.canvas);
    this.timer = null;
  }

  setComponents(components, { reset = false } = {}) {
    this.components = components;
    if (reset) {
      this.series = [];
      this.xKey = 'time';
      this.merged = false;
      this.clearData(false);
    }
    const ids = new Set(components.map((c) => c.id));
    this.series = this.series.filter((key) => ids.has(key.split('|')[0]));
    this.buildXOptions();
    this.buildPicker();
    this.buildLegend();
    this.updateCount();
    this.updateCoordButtons();
    if (this.openState && this.series.length === 0) this.ensureDefaults();
    if (this.openState) requestAnimationFrame(() => this.render());
  }

  open() {
    if (this.openState) return;
    this.openState = true;
    this.panel.classList.add('is-open');
    this.panel.setAttribute('aria-hidden', 'false');
    this.buildXOptions();
    this.updateCoordButtons();
    if (this.series.length === 0) this.ensureDefaults();
    this.lastTick = performance.now();
    if (!this.timer) this.timer = setInterval(() => this.tick(), SAMPLE_INTERVAL);
    requestAnimationFrame(() => this.render());
    this.options.onOpenChange?.(true);
  }

  close() {
    if (!this.openState) return;
    this.openState = false;
    clearInterval(this.timer);
    this.timer = null;
    this.panel.classList.remove('is-open');
    this.panel.setAttribute('aria-hidden', 'true');
    this.options.onOpenChange?.(false);
  }

  toggle() {
    if (this.openState) this.close();
    else this.open();
  }

  ensureDefaults() {
    if (!this.components.length) {
      this.series = [];
    } else {
      const bulb = this.components.find((c) => c.type === 'bulb');
      const source =
        this.components.find((c) => c.type === 'battery') ||
        this.components.find((c) => c.type === 'acSource');
      const relay = this.components.find((c) => c.type === 'relay');
      let picks = [];
      if (bulb) picks = [`${bulb.id}|U`, `${bulb.id}|I`];
      else if (relay) picks = [`${relay.id}|U`, `${relay.id}|I`];
      else if (source) picks = [`${source.id}|U`, `${source.id}|I`];
      else picks = [`${this.components[0].id}|U`];
      this.series = picks.slice(0, MAX_SERIES);
    }
    this.buildPicker();
    this.buildLegend();
    this.updateCount();
  }

  tick() {
    // 面板关闭时不采样，避免后台持续分配样本和占用主线程
    if (!this.openState) {
      this.lastTick = performance.now();
      return;
    }
    const nowMs = performance.now();
    if (this.paused) {
      this.lastTick = nowMs;
      return;
    }
    const dt = Math.max(0, Math.min(0.5, (nowMs - this.lastTick) / 1000));
    this.lastTick = nowMs;
    if (!this.components.length) {
      this.time += dt;
      return;
    }
    this.time += dt;
    const sim = this.options.getSim();
    if (!sim) return;
    const ac = !!sim.hasAc;
    const data = {};
    for (const comp of this.components) {
      const d = sim.byId[comp.id];
      if (!d) continue;
      const datum = {
        U: ac ? Number(d.u) || 0 : Math.abs(Number(d.u) || 0),
        I: ac ? Number(d.i) || 0 : Math.abs(Number(d.i) || 0),
        P: ac ? Number(d.p) || 0 : Math.abs(Number(d.p) || 0),
      };
      if (comp.type === 'rheostat') datum.R = Math.max(0, Number(comp.props.value) || 0);
      data[comp.id] = datum;
    }
    this.samples.push({ t: this.time, data });
    const cutoff = this.time - MAX_AGE;
    while (this.samples.length && this.samples[0].t < cutoff) this.samples.shift();
    if (this.openState) this.render();
  }

  clearData(notify = true) {
    this.samples = [];
    this.time = 0;
    this.lastTick = performance.now();
    if (this.openState) this.render();
    if (notify) this.options.onToast?.('曲线数据已清空');
  }

  togglePause() {
    this.paused = !this.paused;
    this.panel.classList.toggle('is-paused', this.paused);
    if (this.pauseBtn) {
      this.pauseBtn.textContent = this.paused ? '继续' : '暂停';
      this.pauseBtn.setAttribute('aria-pressed', String(this.paused));
    }
    if (this.liveLabel) this.liveLabel.textContent = this.paused ? 'PAUSED' : 'LIVE';
    this.lastTick = performance.now();
    if (this.openState) this.render();
  }

  setWindow(seconds) {
    this.windowSec = Math.max(5, Math.min(60, Number(seconds) || 20));
    if (this.openState) this.render();
  }

  toggleExpanded() {
    this.expanded = !this.expanded;
    this.panel.classList.toggle('is-expanded', this.expanded);
    if (this.expandBtn) {
      this.expandBtn.classList.toggle('is-active', this.expanded);
      this.expandBtn.title = this.expanded ? '还原绘图器高度' : '放大绘图器';
    }
    requestAnimationFrame(() => this.render());
  }

  colorFor(key) {
    const [id, metric] = key.split('|');
    const ci = Math.max(0, this.components.findIndex((c) => c.id === id));
    const mi = Math.max(0, METRIC_ORDER.indexOf(metric));
    return COLORS[(ci * 3 + mi) % COLORS.length];
  }

  displayName(comp) {
    const def = TYPES[comp.type];
    const same = this.components.filter((c) => c.type === comp.type);
    if (same.length <= 1) return def.short;
    return `${def.short} ${same.findIndex((c) => c.id === comp.id) + 1}`;
  }

  seriesInfo(key) {
    if (!key || key === 'time') return null;
    const [id, metric] = key.split('|');
    const comp = this.components.find((c) => c.id === id);
    if (!comp || !METRICS[metric]) return null;
    if (metric === 'R' && comp.type !== 'rheostat') return null;
    return {
      key,
      id,
      metric,
      comp,
      label: this.displayName(comp),
      unit: METRICS[metric].unit,
      metricLabel: METRICS[metric].label,
      color: this.colorFor(key),
    };
  }

  circuitSignature(xInfo, infos) {
    const circuit = this.options.getCircuit?.();
    if (!circuit) return '';
    const components = circuit.components.map((comp) => {
      const props = { ...comp.props };
      if (comp.id === xInfo.id) delete props.value;
      return [comp.id, comp.type, props, comp._relayState, comp._switchState];
    });
    const wires = circuit.wires.map((wire) => [
      wire.a?.c,
      wire.a?.t,
      wire.b?.c,
      wire.b?.t,
      wire.via || null,
    ]);
    return JSON.stringify({
      x: xInfo.id,
      series: infos.map((info) => info.key),
      components,
      wires,
    });
  }

  computeRheostatSweep(xInfo, infos) {
    const circuit = this.options.getCircuit?.();
    if (!circuit) return null;
    const target = circuit.components.find((comp) => comp.id === xInfo.id);
    if (!target) return null;

    const maxR = Math.max(1, Number(target.props.maxR) || 20);
    const key = `${this.circuitSignature(xInfo, infos)}|${maxR}`;
    if (this.sweepCache?.key === key) return this.sweepCache;

    const pointMap = new Map(infos.map((info) => [info.key, []]));
    const stats = new Map(
      infos.map((info) => [
        info.key,
        { min: Infinity, max: -Infinity, minX: null, maxX: null, posInf: false, negInf: false, count: 0 },
      ]),
    );

    for (let i = 0; i < SWEEP_POINTS; i++) {
      const r = (maxR * i) / (SWEEP_POINTS - 1);
      const components = circuit.components.map((comp) => {
        const props = { ...comp.props };
        if (comp.id === xInfo.id) props.value = r;
        return { ...comp, props };
      });
      let result;
      try {
        result = simulate(components, circuit.wires);
      } catch (_) {
        continue;
      }
      for (const info of infos) {
        const datum = result.byId?.[info.id];
        if (!datum) continue;
        const raw = Number(datum[info.metric.toLowerCase()]);
        const stat = stats.get(info.key);
        if (!Number.isFinite(raw)) {
          if (raw === Infinity) stat.posInf = true;
          else if (raw === -Infinity) stat.negInf = true;
          continue;
        }
        if (Math.abs(raw) > SWEEP_INFINITY) {
          if (raw > 0) stat.posInf = true;
          else stat.negInf = true;
          continue;
        }
        let y = Math.abs(raw);
        if (r === 0 && info.id === xInfo.id && info.metric === 'P') y = 0;
        pointMap.get(info.key).push({ x: r, y });
        if (y < stat.min) {
          stat.min = y;
          stat.minX = r;
        }
        if (y > stat.max) {
          stat.max = y;
          stat.maxX = r;
        }
        stat.count++;
      }
    }

    const analysis = infos.map((info) => {
      const stat = stats.get(info.key);
      return {
        key: info.key,
        label: info.label,
        metricLabel: info.metricLabel,
        unit: info.unit,
        color: info.color,
        min: stat.negInf ? -Infinity : stat.count ? stat.min : stat.posInf ? Infinity : null,
        max: stat.posInf ? Infinity : stat.count ? stat.max : stat.negInf ? -Infinity : null,
        minX: stat.minX,
        maxX: stat.maxX,
      };
    });

    this.sweepCache = { key, maxR, pointMap, analysis, points: SWEEP_POINTS };
    return this.sweepCache;
  }

  updateAnalysis(sweep) {
    if (!this.analysisEl) return;
    let layoutChanged = false;
    if (!sweep) {
      if (!this.analysisEl.hidden) {
        this.analysisEl.hidden = true;
        this.analysisEl.innerHTML = '';
        this.lastAnalysisHtml = '';
        layoutChanged = true;
      }
      if (layoutChanged) requestAnimationFrame(() => this.openState && this.render());
      return;
    }
    const valueText = (value, unit) => {
      if (value === Infinity) return '+∞';
      if (value === -Infinity) return '-∞';
      if (value == null) return '—';
      return `${formatValue(value, unit)} ${unit}`;
    };
    const atText = (value, point) =>
      Number.isFinite(value) && Number.isFinite(point) ? ` @ ${formatAxis(point, 'Ω')} Ω` : '';
    const items = sweep.analysis
      .map(
        (item) =>
          `<span class="plot-analysis-item"><i style="background:${item.color}"></i>${escapeHtml(item.label)} ${escapeHtml(item.metricLabel)} <b>最大 ${valueText(item.max, item.unit)}${atText(item.max, item.maxX)}</b> · 最小 ${valueText(item.min, item.unit)}${atText(item.min, item.minX)}</span>`,
      )
      .join('');
    const html = `<span class="plot-analysis-head">自动扫描 R 0–${Math.round(sweep.maxR)} Ω · ${sweep.points} 点</span>${items}`;
    if (html !== this.lastAnalysisHtml) {
      this.analysisEl.innerHTML = html;
      this.lastAnalysisHtml = html;
      layoutChanged = true;
    }
    if (this.analysisEl.hidden) {
      this.analysisEl.hidden = false;
      layoutChanged = true;
    }
    if (layoutChanged) requestAnimationFrame(() => this.openState && this.render());
  }

  buildXOptions() {
    const select = this.xAxisSelect;
    if (!select) return;
    const ids = new Set(this.components.map((c) => c.id));
    if (this.xKey !== 'time' && !ids.has(this.xKey.split('|')[0])) this.xKey = 'time';
    const blocks = ['<option value="time">时间 t / s</option>'];
    for (const comp of this.components) {
      const name = this.displayName(comp);
      blocks.push(`<optgroup label="${escapeHtml(name)}">`);
      const metrics = comp.type === 'rheostat' ? [...METRIC_ORDER, 'R'] : METRIC_ORDER;
      for (const metric of metrics) {
        const key = `${comp.id}|${metric}`;
        blocks.push(
          `<option value="${key}">${METRICS[metric].label} ${metric} / ${METRICS[metric].unit}</option>`,
        );
      }
      blocks.push('</optgroup>');
    }
    select.innerHTML = blocks.join('');
    select.value = this.xKey;
    this.updateXHint();
  }

  updateXHint() {
    if (this.windowSelect) this.windowSelect.disabled = this.xKey !== 'time';
    if (!this.xHint) return;
    if (this.xKey === 'time') {
      this.xHint.textContent = '时间 / s';
      this.panel.classList.remove('is-xy');
      return;
    }
    const info = this.seriesInfo(this.xKey);
    if (!info) {
      this.xKey = 'time';
      if (this.xAxisSelect) this.xAxisSelect.value = 'time';
      this.updateXHint();
      return;
    }
    this.xHint.textContent = `${info.label} · ${info.metricLabel} / ${info.unit}${info.metric === 'R' ? ' · 自动扫描' : ''}`;
    this.panel.classList.add('is-xy');
  }

  updateCoordButtons() {
    if (!this.panel) return;
    for (const btn of this.panel.querySelectorAll('[data-coord]')) {
      btn.classList.toggle('is-active', btn.dataset.coord === (this.merged ? 'merged' : 'lanes'));
    }
  }

  setXAxis(key, { autoMerge = true } = {}) {
    this.xKey = key && (key === 'time' || this.seriesInfo(key)) ? key : 'time';
    if (autoMerge && this.xKey !== 'time') this.merged = true;
    if (this.xAxisSelect) this.xAxisSelect.value = this.xKey;
    this.updateXHint();
    this.updateCoordButtons();
    for (const btn of this.picker.querySelectorAll('[data-series-key]')) {
      btn.classList.toggle('is-x-axis', btn.dataset.seriesKey === this.xKey);
    }
    if (this.openState) this.render();
  }

  setCoordMode(mode) {
    this.merged = mode === 'merged';
    this.updateCoordButtons();
    if (this.openState) this.render();
  }

  buildPicker() {
    if (!this.components.length) {
      this.picker.innerHTML = '<div class="plot-picker-empty">先添加元件，再选择要绘制的物理量。</div>';
      return;
    }
    this.picker.innerHTML = this.components
      .map((comp) => {
        const def = TYPES[comp.type];
        const name = this.displayName(comp);
        const metrics = METRIC_ORDER.map((metric) => {
          const key = `${comp.id}|${metric}`;
          const active = this.series.includes(key);
          const isX = key === this.xKey;
          const color = this.colorFor(key);
          const title = `${METRICS[metric].label} ${METRICS[metric].unit}${isX ? ' · 当前 X 轴' : ''}`;
          return `<button type="button" class="plot-metric ${active ? 'is-active' : ''} ${isX ? 'is-x-axis' : ''}" data-series-key="${key}" style="--series-color:${color}" title="${title}" aria-pressed="${active}">${metric}</button>`;
        }).join('');
        return `<div class="plot-comp-row">
          <span class="plot-comp-dot" style="background:${def.accent}"></span>
          <span class="plot-comp-name" title="${def.label}">${name}</span>
          <span class="plot-metric-group">${metrics}</span>
        </div>`;
      })
      .join('');
  }

  buildLegend() {
    const infos = this.series.map((key) => this.seriesInfo(key)).filter(Boolean);
    const key = infos.map((s) => s.key).join('|');
    if (!this.legend) return;
    if (!infos.length) {
      this.legend.innerHTML = '';
      this.lastLegendKey = '';
      this.updateEmpty();
      return;
    }
    if (key !== this.lastLegendKey) {
      this.lastLegendKey = key;
      this.legend.innerHTML = infos
        .map(
          (s) =>
            `<button type="button" class="plot-legend-chip" data-remove-series="${s.key}" title="点击移除这条曲线">
              <i style="background:${s.color}"></i>
              <span>${s.label} · ${s.metricLabel}</span>
              <b data-legend-value="${s.key}">—</b>
            </button>`,
        )
        .join('');
    }
    this.updateLegendValues();
    this.updateEmpty();
  }

  updateLegendValues() {
    if (!this.legend) return;
    const latest = this.samples[this.samples.length - 1];
    for (const key of this.series) {
      const info = this.seriesInfo(key);
      if (!info) continue;
      const el = this.legend.querySelector(`[data-legend-value="${cssEscape(key)}"]`);
      if (!el) continue;
      const value = latest?.data?.[info.id]?.[info.metric];
      el.textContent = value === undefined ? '—' : `${formatValue(value, info.unit)} ${info.unit}`;
    }
  }

  updateCount() {
    if (this.countEl) this.countEl.textContent = `${this.series.length} / ${MAX_SERIES}`;
    this.updateEmpty();
  }

  updateEmpty() {
    if (!this.empty) return;
    const hasSeries = this.series.length > 0;
    this.empty.hidden = hasSeries;
    if (!hasSeries) {
      this.empty.innerHTML = '<strong>选择要绘制的物理量</strong><span>在左侧点击 U / I / P，即可实时绘制曲线。</span>';
    }
  }

  toggleSeries(key) {
    if (!key || !METRICS[key.split('|')[1]]) return;
    if (this.series.includes(key)) {
      this.series = this.series.filter((k) => k !== key);
    } else {
      if (this.series.length >= MAX_SERIES) {
        this.options.onToast?.(`最多同时绘制 ${MAX_SERIES} 条曲线`);
        return;
      }
      this.series.push(key);
    }
    this.lastLegendKey = '';
    this.buildPicker();
    this.buildLegend();
    this.updateCount();
    if (this.openState) this.render();
  }

  applyPreset(preset) {
    if (preset === 'clear') {
      this.series = [];
    } else if (preset === 'bulb' || preset === 'bulb-ui' || preset === 'bulb-up') {
      const bulb = this.components.find((c) => c.type === 'bulb');
      if (!bulb) {
        this.options.onToast?.('当前电路中没有小灯泡');
        return;
      }
      if (preset === 'bulb') {
        this.addKeys([`${bulb.id}|U`, `${bulb.id}|I`]);
      } else {
        this.series = [`${bulb.id}|${preset === 'bulb-ui' ? 'I' : 'P'}`];
        this.xKey = `${bulb.id}|U`;
        this.merged = true;
        this.buildXOptions();
        this.updateCoordButtons();
      }
    } else if (preset === 'power') {
      const keys = this.components.map((c) => `${c.id}|P`);
      this.addKeys(keys);
    }
    this.lastLegendKey = '';
    this.buildPicker();
    this.buildLegend();
    this.updateCount();
    if (this.openState) this.render();
  }

  addKeys(keys) {
    for (const key of keys) {
      if (!this.series.includes(key) && this.series.length < MAX_SERIES) this.series.push(key);
    }
  }

  bindControls() {
    this.picker.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-series-key]');
      if (btn) this.toggleSeries(btn.dataset.seriesKey);
    });
    this.legend.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-remove-series]');
      if (chip) this.toggleSeries(chip.dataset.removeSeries);
    });
    this.xAxisSelect?.addEventListener('change', () => this.setXAxis(this.xAxisSelect.value));
    for (const btn of this.panel.querySelectorAll('[data-coord]')) {
      btn.addEventListener('click', () => this.setCoordMode(btn.dataset.coord));
    }
    this.pauseBtn?.addEventListener('click', () => this.togglePause());
    this.clearBtn?.addEventListener('click', () => this.clearData(true));
    this.windowSelect?.addEventListener('change', () => this.setWindow(this.windowSelect.value));
    this.expandBtn?.addEventListener('click', () => this.toggleExpanded());
    this.closeBtn?.addEventListener('click', () => this.close());
    for (const btn of this.panel.querySelectorAll('[data-plot-preset]')) {
      btn.addEventListener('click', () => this.applyPreset(btn.dataset.plotPreset));
    }
  }

  render() {
    if (!this.openState) return;
    const canvas = this.canvas;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 24 || rect.height < 24) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    const W = rect.width;
    const H = rect.height;

    const infos = this.series.map((key) => this.seriesInfo(key)).filter(Boolean);
    this.updateLegendValues();
    if (!infos.length) {
      this.updateAnalysis(null);
      this.empty.hidden = false;
      return;
    }
    this.empty.hidden = true;

    const xInfo = this.xKey === 'time' ? null : this.seriesInfo(this.xKey);
    if (this.xKey !== 'time' && !xInfo) {
      this.xKey = 'time';
      if (this.xAxisSelect) this.xAxisSelect.value = 'time';
      this.updateXHint();
    }

    const groups = METRIC_ORDER.map((metric) => ({
      metric,
      ...METRICS[metric],
      series: infos.filter((s) => s.metric === metric),
    })).filter((g) => g.series.length);
    if (!groups.length) {
      this.updateAnalysis(null);
      this.empty.hidden = false;
      return;
    }

    const autoSweep = xInfo && xInfo.metric === 'R' ? this.computeRheostatSweep(xInfo, infos) : null;
    this.updateAnalysis(autoSweep);

    const pointMap = new Map();
    for (const info of infos) pointMap.set(info.key, []);
    if (autoSweep) {
      for (const info of infos) pointMap.set(info.key, autoSweep.pointMap.get(info.key) || []);
    } else {
      for (const sample of this.samples) {
        let xv = sample.t;
        if (xInfo) {
          xv = sample.data?.[xInfo.id]?.[xInfo.metric];
        }
        if (!Number.isFinite(xv)) continue;
        for (const info of infos) {
          const yv = sample.data?.[info.id]?.[info.metric];
          if (!Number.isFinite(yv)) continue;
          pointMap.get(info.key).push({ x: xv, y: yv });
        }
      }
    }

    let xMin;
    let xMax;
    let span;
    if (xInfo) {
      const xs = [];
      for (const info of infos) {
        for (const p of pointMap.get(info.key)) xs.push(p.x);
      }
      if (!xs.length) {
        xMin = 0;
        xMax = 1;
      } else {
        let lo = Math.min(...xs);
        let hi = Math.max(...xs);
        if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
          xMin = 0;
          xMax = 1;
        } else if (hi - lo < 1e-9) {
          const p = Math.max(0.05, Math.abs(hi) * 0.12);
          xMin = Math.max(0, lo - p);
          xMax = hi + p;
        } else {
          const p = (hi - lo) * 0.07;
          xMin = lo - p;
          xMax = hi + p;
          if (lo >= 0) xMin = Math.max(0, xMin);
        }
      }
    } else {
      span = Math.min(this.windowSec, Math.max(5, this.time));
      xMax = Math.max(1, this.time);
      xMin = Math.max(0, xMax - span);
      for (const info of infos) {
        pointMap.set(
          info.key,
          pointMap.get(info.key).filter((p) => p.x >= xMin - 0.08 && p.x <= xMax + 0.08),
        );
      }
    }
    span = xMax - xMin || 1;

    const unitCount = groups.length;
    const pad = {
      left: 48,
      right: this.merged ? 16 + Math.max(0, unitCount - 1) * 38 : 16,
      top: 6,
      bottom: 28,
    };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;
    if (plotW < 30 || plotH < 24) return;
    const plotRight = pad.left + plotW;
    const plotBottom = pad.top + plotH;
    const xTickCount = plotW > 760 ? 6 : 4;
    const yTickCount = plotH > 260 ? 4 : 2;
    const mapX = (value) => pad.left + ((value - xMin) / span) * plotW;

    for (const group of groups) {
      let minValue = 0;
      let maxValue = 0;
      for (const info of group.series) {
        for (const p of pointMap.get(info.key)) {
          minValue = Math.min(minValue, p.y);
          maxValue = Math.max(maxValue, p.y);
        }
      }
      let bound = Math.max(Math.abs(minValue), Math.abs(maxValue)) * 1.16;
      if (!Number.isFinite(bound) || bound <= 0.00001) {
        bound = group.unit === 'A' ? 0.1 : group.unit === 'W' ? 1 : 1;
      }
      group.min = minValue < 0 ? -niceCeil(bound) : 0;
      group.max = niceCeil(bound);
    }

    const latest = this.samples[this.samples.length - 1];

    ctx.fillStyle = 'rgba(4, 13, 19, 0.35)';
    roundRectPath(ctx, 0, 0, W, H, 8);
    ctx.fill();

    const drawSeries = (info, top, bottom, min, max, smooth = false) => {
      const points = pointMap.get(info.key);
      if (!points.length) return;
      const ySpan = max - min || 1;
      const mapped = points.map((p) => [
        mapX(p.x),
        bottom - ((p.y - min) / ySpan) * (bottom - top),
      ]);
      ctx.save();
      ctx.beginPath();
      ctx.rect(pad.left, top, plotW, bottom - top);
      ctx.clip();
      if (mapped.length > 1) {
        ctx.beginPath();
        if (smooth && mapped.length > 2) {
          ctx.moveTo(mapped[0][0], mapped[0][1]);
          for (let i = 1; i < mapped.length - 1; i++) {
            const [px, py] = mapped[i];
            const [nx, ny] = mapped[i + 1];
            ctx.quadraticCurveTo(px, py, (px + nx) / 2, (py + ny) / 2);
          }
          const last = mapped[mapped.length - 1];
          ctx.lineTo(last[0], last[1]);
        } else {
          mapped.forEach(([px, py], i) => {
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
        }
        ctx.strokeStyle = info.color;
        ctx.lineWidth = 1.9;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.shadowColor = info.color;
        ctx.shadowBlur = 5;
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
      const last = mapped[mapped.length - 1];
      ctx.beginPath();
      ctx.arc(last[0], last[1], 2.2, 0, Math.PI * 2);
      ctx.fillStyle = info.color;
      ctx.fill();
      ctx.restore();
    };

    const drawXGrid = () => {
      ctx.strokeStyle = 'rgba(151, 188, 190, 0.1)';
      ctx.lineWidth = 1;
      ctx.font = '9px "Cascadia Mono", "Consolas", monospace';
      ctx.fillStyle = '#5f747a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      for (let i = 0; i <= xTickCount; i++) {
        const gx = pad.left + (i / xTickCount) * plotW;
        ctx.beginPath();
        ctx.moveTo(gx, pad.top);
        ctx.lineTo(gx, plotBottom);
        ctx.stroke();
        const value = xMin + (i / xTickCount) * span;
        const label = xInfo
          ? formatAxis(value, xInfo.unit)
          : formatTimeLabel(value, span);
        ctx.fillText(label, gx, H - 15);
      }
      ctx.textAlign = 'center';
      ctx.fillStyle = '#788d91';
      ctx.font = '7.5px "Microsoft YaHei", "Segoe UI", sans-serif';
      ctx.fillText(
        xInfo ? `${xInfo.metricLabel} / ${xInfo.unit}` : '时间 / s',
        pad.left + plotW / 2,
        H - 3,
      );
    };

    if (this.merged) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.01)';
      ctx.fillRect(pad.left, pad.top, plotW, plotH);

      const primary = groups[0];
      ctx.textAlign = 'right';
      for (let i = 0; i <= yTickCount; i++) {
        const ratio = i / yTickCount;
        const gy = plotBottom - ratio * plotH;
        ctx.strokeStyle = i === 0 ? 'rgba(151, 188, 190, 0.18)' : 'rgba(151, 188, 190, 0.07)';
        ctx.beginPath();
        ctx.moveTo(pad.left, gy);
        ctx.lineTo(plotRight, gy);
        ctx.stroke();
        ctx.fillStyle = '#5c7178';
        ctx.font = '8px "Cascadia Mono", "Consolas", monospace';
        ctx.fillText(formatAxis(primary.min + (primary.max - primary.min) * ratio, primary.unit), pad.left - 7, gy + 3);
      }

      ctx.save();
      ctx.beginPath();
      ctx.rect(pad.left, pad.top, plotW, plotH);
      ctx.clip();
      for (const group of groups) {
        for (const info of group.series) drawSeries(info, pad.top, plotBottom, group.min, group.max, !!autoSweep);
      }
      ctx.restore();

      ctx.textAlign = 'left';
      ctx.font = '600 8.5px "Microsoft YaHei", "Segoe UI", sans-serif';
      ctx.fillStyle = primary.series[0].color;
      ctx.fillText(primary.title, pad.left + 6, pad.top + 10);

      for (let i = 1; i < groups.length; i++) {
        const group = groups[i];
        const axisX = plotRight + 8 + (i - 1) * 38;
        ctx.strokeStyle = 'rgba(151, 188, 190, 0.12)';
        ctx.beginPath();
        ctx.moveTo(plotRight + (i - 1) * 38, pad.top);
        ctx.lineTo(plotRight + (i - 1) * 38, plotBottom);
        ctx.stroke();
        ctx.textAlign = 'left';
        ctx.fillStyle = group.series[0].color;
        ctx.font = '600 8px "Microsoft YaHei", "Segoe UI", sans-serif';
        ctx.fillText(group.title, axisX, pad.top + 10);
        ctx.textAlign = 'left';
        ctx.font = '7.5px "Cascadia Mono", "Consolas", monospace';
        for (let j = 0; j <= yTickCount; j++) {
          const ratio = j / yTickCount;
          const gy = plotBottom - ratio * plotH;
          ctx.fillStyle = 'rgba(125, 145, 150, 0.8)';
          ctx.fillText(formatAxis(group.min + (group.max - group.min) * ratio, group.unit), axisX, gy + 3);
        }
      }

      if (!xInfo) {
        const nowX = mapX(this.time);
        ctx.strokeStyle = 'rgba(89, 229, 214, 0.35)';
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(nowX, pad.top);
        ctx.lineTo(nowX, plotBottom);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    } else {
      const gap = 7;
      const laneH = (plotH - gap * (groups.length - 1)) / groups.length;
      let laneTop = pad.top;
      groups.forEach((group) => {
        const top = laneTop;
        const bottom = top + laneH;
        laneTop += laneH + gap;

        ctx.fillStyle = 'rgba(255, 255, 255, 0.012)';
        ctx.fillRect(pad.left, top, plotW, laneH);

        const laneTicks = laneH > 145 ? 4 : 2;
        ctx.textAlign = 'right';
        for (let i = 0; i <= laneTicks; i++) {
          const ratio = i / laneTicks;
          const gy = bottom - ratio * laneH;
          ctx.strokeStyle = i === 0 ? 'rgba(151, 188, 190, 0.18)' : 'rgba(151, 188, 190, 0.075)';
          ctx.beginPath();
          ctx.moveTo(pad.left, gy);
          ctx.lineTo(plotRight, gy);
          ctx.stroke();
          ctx.fillStyle = '#5c7178';
          ctx.font = '8px "Cascadia Mono", "Consolas", monospace';
          ctx.fillText(formatAxis(group.min + (group.max - group.min) * ratio, group.unit), pad.left - 7, gy + 3);
        }

        ctx.textAlign = 'left';
        ctx.fillStyle = '#8ba1a5';
        ctx.font = '600 8.5px "Microsoft YaHei", "Segoe UI", sans-serif';
        ctx.fillText(group.title, pad.left + 6, top + 10);
        if (group.series.length === 1) {
          const info = group.series[0];
          const v = latest?.data?.[info.id]?.[info.metric];
          if (v !== undefined) {
            ctx.fillStyle = info.color;
            ctx.textAlign = 'right';
            ctx.fillText(
              `${formatValue(v, info.unit)} ${info.unit}`,
              plotRight - 6,
              top + 10,
            );
          }
        }

        for (const info of group.series) drawSeries(info, top, bottom, group.min, group.max, !!autoSweep);
      });

      if (!xInfo) {
        const nowX = mapX(this.time);
        ctx.strokeStyle = 'rgba(89, 229, 214, 0.35)';
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(nowX, pad.top);
        ctx.lineTo(nowX, plotBottom);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    drawXGrid();

    if (autoSweep && xInfo) {
      const target = this.components.find((comp) => comp.id === xInfo.id);
      const currentR = Math.max(
        0,
        Math.min(autoSweep.maxR, Number(target?.props.value) || 0),
      );
      this.drawOperatingPoint(ctx, {
        currentR,
        pointMap,
        infos,
        groups,
        mapX,
        plotBottom,
        plotH,
        pad,
        plotRight,
      });
    }
  }

  drawOperatingPoint(ctx, context) {
    const {
      currentR,
      pointMap,
      infos,
      groups,
      mapX,
      plotBottom,
      plotH,
      pad,
      plotRight,
    } = context;
    const xPixel = mapX(currentR);
    if (!Number.isFinite(xPixel)) return;

    ctx.save();
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = 'rgba(214, 225, 217, 0.38)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(xPixel, pad.top);
    ctx.lineTo(xPixel, plotBottom);
    ctx.stroke();
    ctx.setLineDash([]);

    const rText = Number(currentR.toFixed(1)).toString();
    let lastLabelY = -Infinity;
    for (const info of infos) {
      const points = pointMap.get(info.key);
      const y = interpolateCurve(points, currentR);
      if (!Number.isFinite(y)) continue;
      const group = groups.find((item) => item.series.includes(info));
      if (!group) continue;
      const yPixel = plotBottom - ((y - group.min) / (group.max - group.min || 1)) * plotH;
      if (!Number.isFinite(yPixel)) continue;

      ctx.beginPath();
      ctx.arc(xPixel, yPixel, 5.2, 0, Math.PI * 2);
      ctx.fillStyle = '#fffdf7';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(xPixel, yPixel, 3.3, 0, Math.PI * 2);
      ctx.fillStyle = info.color;
      ctx.fill();

      const text = `R ${rText} Ω · ${formatValue(y, info.unit)} ${info.unit}`;
      ctx.font = '8px "Cascadia Mono", "Consolas", monospace';
      const textW = ctx.measureText(text).width;
      const boxW = textW + 12;
      let boxX = xPixel + 9;
      if (boxX + boxW > plotRight - 4) boxX = xPixel - boxW - 9;
      boxX = Math.max(pad.left + 4, boxX);
      let boxY = yPixel - 22;
      if (boxY < pad.top + 4) boxY = yPixel + 9;
      if (boxY < lastLabelY + 17) boxY = lastLabelY + 17;
      boxY = Math.min(plotBottom - 18, boxY);
      lastLabelY = boxY;

      ctx.fillStyle = 'rgba(4, 13, 19, 0.88)';
      ctx.strokeStyle = info.color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      roundRectPath(ctx, boxX, boxY, boxW, 16, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#e7eee9';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, boxX + 6, boxY + 8.5);
    }
    ctx.restore();
  }

  destroy() {
    clearInterval(this.timer);
    this.ro?.disconnect();
  }
}

function niceCeil(value) {
  if (value <= 0) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(value)));
  const norm = value / pow;
  let nice;
  if (norm <= 1) nice = 1;
  else if (norm <= 2) nice = 2;
  else if (norm <= 2.5) nice = 2.5;
  else if (norm <= 5) nice = 5;
  else nice = 10;
  return nice * pow;
}

function interpolateCurve(points, x) {
  if (!points || !points.length) return null;
  if (x <= points[0].x) return points[0].y;
  const last = points[points.length - 1];
  if (x >= last.x) return last.y;
  for (let i = 1; i < points.length; i++) {
    const b = points[i];
    if (b.x < x) continue;
    const a = points[i - 1];
    const span = b.x - a.x;
    if (span <= 1e-9) return b.y;
    const t = (x - a.x) / span;
    return a.y + (b.y - a.y) * t;
  }
  return last.y;
}

function formatAxis(value, unit) {
  if (unit === 'A') {
    if (value !== 0 && Math.abs(value) < 0.01) return value.toFixed(4);
    return Number(value.toFixed(3)).toString();
  }
  if (Math.abs(value) >= 100) return value.toFixed(0);
  if (Math.abs(value) >= 10) return value.toFixed(1);
  return Number(value.toFixed(2)).toString();
}

function formatValue(value, unit) {
  if (!Number.isFinite(value)) return '—';
  if (unit === 'A') return value.toFixed(3);
  if (unit === 'V') return value.toFixed(2);
  return value.toFixed(2);
}

function formatTimeLabel(t, span) {
  if (span < 12) return `${t.toFixed(1)}s`;
  return `${Math.round(t)}s`;
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function cssEscape(value) {
  if (window.CSS && CSS.escape) return CSS.escape(value);
  return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
}
