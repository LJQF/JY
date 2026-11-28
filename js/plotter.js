/* 实时曲线绘制：记录每个元件的 U / I / P，并提供多量纲分轨折线图 */

import { TYPES } from './components.js';

const METRICS = {
  U: { label: '电压', unit: 'V', title: '电压 / V' },
  I: { label: '电流', unit: 'A', title: '电流 / A' },
  P: { label: '功率', unit: 'W', title: '功率 / W' },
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
const MAX_AGE = 68;

export class Plotter {
  constructor(options) {
    this.options = options;
    this.panel = options.panel;
    this.canvas = options.canvas;
    this.ctx = this.canvas.getContext('2d');
    this.picker = options.picker;
    this.legend = options.legend;
    this.empty = options.empty;
    this.countEl = options.countEl;
    this.pauseBtn = options.pauseBtn;
    this.clearBtn = options.clearBtn;
    this.windowSelect = options.windowSelect;
    this.expandBtn = options.expandBtn;
    this.closeBtn = options.closeBtn;
    this.liveLabel = options.liveLabel;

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
    this.ro = null;

    this.bindControls();
    this.ro = new ResizeObserver(() => {
      if (this.openState) this.render();
    });
    this.ro.observe(this.canvas);
    this.timer = setInterval(() => this.tick(), SAMPLE_INTERVAL);
  }

  setComponents(components, { reset = false } = {}) {
    this.components = components;
    if (reset) {
      this.series = [];
      this.clearData(false);
    }
    const ids = new Set(components.map((c) => c.id));
    this.series = this.series.filter((key) => ids.has(key.split('|')[0]));
    this.buildPicker();
    this.buildLegend();
    this.updateCount();
    if (this.openState && this.series.length === 0) this.ensureDefaults();
    if (this.openState) requestAnimationFrame(() => this.render());
  }

  open() {
    if (this.openState) return;
    this.openState = true;
    this.panel.classList.add('is-open');
    this.panel.setAttribute('aria-hidden', 'false');
    if (this.series.length === 0) this.ensureDefaults();
    this.lastTick = performance.now();
    requestAnimationFrame(() => this.render());
    this.options.onOpenChange?.(true);
  }

  close() {
    if (!this.openState) return;
    this.openState = false;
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
      const battery = this.components.find((c) => c.type === 'battery');
      const relay = this.components.find((c) => c.type === 'relay');
      let picks = [];
      if (bulb) picks = [`${bulb.id}|U`, `${bulb.id}|I`];
      else if (relay) picks = [`${relay.id}|U`, `${relay.id}|I`];
      else if (battery) picks = [`${battery.id}|U`, `${battery.id}|I`];
      else picks = [`${this.components[0].id}|U`];
      this.series = picks.slice(0, MAX_SERIES);
    }
    this.buildPicker();
    this.buildLegend();
    this.updateCount();
  }

  tick() {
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
    const data = {};
    for (const comp of this.components) {
      const d = sim.byId[comp.id];
      if (!d) continue;
      data[comp.id] = {
        U: Math.abs(Number(d.u) || 0),
        I: Math.abs(Number(d.i) || 0),
        P: Math.abs(Number(d.p) || 0),
      };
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
    const [id, metric] = key.split('|');
    const comp = this.components.find((c) => c.id === id);
    if (!comp || !METRICS[metric]) return null;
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
          const color = this.colorFor(key);
          return `<button type="button" class="plot-metric ${active ? 'is-active' : ''}" data-series-key="${key}" style="--series-color:${color}" title="${METRICS[metric].label} ${METRICS[metric].unit}" aria-pressed="${active}">${metric}</button>`;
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
    } else if (preset === 'bulb') {
      const bulb = this.components.find((c) => c.type === 'bulb');
      if (!bulb) {
        this.options.onToast?.('当前电路中没有小灯泡');
        return;
      }
      this.addKeys([`${bulb.id}|U`, `${bulb.id}|I`]);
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
      this.empty.hidden = false;
      return;
    }
    this.empty.hidden = true;

    const groups = METRIC_ORDER.map((metric) => ({
      metric,
      ...METRICS[metric],
      series: infos.filter((s) => s.metric === metric),
    })).filter((g) => g.series.length);

    const pad = { left: 48, right: 16, top: 10, bottom: 23 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;
    if (plotW < 30 || plotH < 40 || !groups.length) return;

    const visibleSpan = Math.min(this.windowSec, Math.max(5, this.time));
    const xMax = Math.max(1, this.time);
    const xMin = Math.max(0, xMax - visibleSpan);
    const span = xMax - xMin;
    const x = (t) => pad.left + ((t - xMin) / (span || 1)) * plotW;

    // 背景
    ctx.fillStyle = 'rgba(4, 13, 19, 0.35)';
    roundRectPath(ctx, 0, 0, W, H, 8);
    ctx.fill();

    // 时间网格
    ctx.strokeStyle = 'rgba(151, 188, 190, 0.1)';
    ctx.lineWidth = 1;
    ctx.font = '9px "Cascadia Mono", "Consolas", monospace';
    ctx.fillStyle = '#5f747a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    for (let i = 0; i <= 4; i++) {
      const gx = pad.left + (i / 4) * plotW;
      ctx.beginPath();
      ctx.moveTo(gx, pad.top);
      ctx.lineTo(gx, pad.top + plotH);
      ctx.stroke();
      const t = xMin + (i / 4) * span;
      ctx.fillText(formatTimeLabel(t, span), gx, H - 6);
    }

    const gap = 7;
    const laneH = (plotH - gap * (groups.length - 1)) / groups.length;
    const latest = this.samples[this.samples.length - 1];
    let laneTop = pad.top;

    groups.forEach((group, gi) => {
      const top = laneTop;
      const bottom = top + laneH;
      laneTop += laneH + gap;
      const visible = this.samples.filter((s) => s.t >= xMin - 0.08);

      let maxValue = 0;
      for (const s of visible) {
        for (const info of group.series) {
          const v = s.data?.[info.id]?.[info.metric];
          if (Number.isFinite(v)) maxValue = Math.max(maxValue, v);
        }
      }
      let max = maxValue * 1.16;
      if (!Number.isFinite(max) || max <= 0.00001) {
        max = group.unit === 'A' ? 0.1 : group.unit === 'W' ? 1 : 1;
      }
      max = niceCeil(max);

      // 轨道背景
      ctx.fillStyle = 'rgba(255, 255, 255, 0.012)';
      ctx.fillRect(pad.left, top, plotW, laneH);

      // 横向刻度
      ctx.textAlign = 'right';
      for (let i = 0; i <= 2; i++) {
        const ratio = i / 2;
        const gy = bottom - ratio * laneH;
        ctx.strokeStyle = i === 0 ? 'rgba(151, 188, 190, 0.18)' : 'rgba(151, 188, 190, 0.075)';
        ctx.beginPath();
        ctx.moveTo(pad.left, gy);
        ctx.lineTo(pad.left + plotW, gy);
        ctx.stroke();
        ctx.fillStyle = '#5c7178';
        ctx.font = '8px "Cascadia Mono", "Consolas", monospace';
        ctx.fillText(formatAxis(max * ratio, group.unit), pad.left - 7, gy + 3);
      }

      // 轨道标题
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
          ctx.fillText(`${formatValue(v, info.unit)} ${info.unit}`, pad.left + plotW - 6, top + 10);
        }
      }

      // 曲线
      ctx.save();
      ctx.beginPath();
      ctx.rect(pad.left, top, plotW, laneH);
      ctx.clip();
      for (const info of group.series) {
        const points = [];
        for (const s of visible) {
          const v = s.data?.[info.id]?.[info.metric];
          if (!Number.isFinite(v)) continue;
          points.push([x(s.t), bottom - (v / max) * laneH]);
        }
        if (points.length < 2) continue;
        ctx.beginPath();
        points.forEach(([px, py], i) => {
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = info.color;
        ctx.lineWidth = 1.9;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.shadowColor = info.color;
        ctx.shadowBlur = 5;
        ctx.stroke();
        ctx.shadowBlur = 0;
        const last = points[points.length - 1];
        ctx.beginPath();
        ctx.arc(last[0], last[1], 2.2, 0, Math.PI * 2);
        ctx.fillStyle = info.color;
        ctx.fill();
      }
      ctx.restore();
    });

    // 当前时刻标线
    if (this.time >= xMin && this.time <= xMax) {
      const nowX = x(this.time);
      ctx.strokeStyle = 'rgba(89, 229, 214, 0.35)';
      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      ctx.moveTo(nowX, pad.top);
      ctx.lineTo(nowX, pad.top + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
    }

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

function cssEscape(value) {
  if (window.CSS && CSS.escape) return CSS.escape(value);
  return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
}
