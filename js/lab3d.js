/* 3D 实物实验台：程序化建模、实物接线、继电器 / 电铃 / 灯泡联动 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { TYPES, componentBounds, getTerminals, terminalLocal } from './components.js';

const S = 0.012;
const WORLD_W = 12;
const WORLD_H = 7.44;
const BOARD_Y = 0.23;

export class Lab3D {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.options = options;
    this.state = null;
    this.sim = null;
    this.selected = null;
    this.labelsVisible = true;
    this.active = false;
    this.raf = 0;
    this.clock = new THREE.Clock();
    this.componentRoots = new Map();
    this.models = new Map();
    this.wireFlows = [];
    this.lastSignature = '';
    this.pointerDown = null;
    this.hoverId = null;
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.ready = false;
    this.wireGroup = null;
    this.componentGroup = null;
    this.labelGroup = null;
    this.selectionRing = null;
    this.dust = null;
    this.init();
  }

  init() {
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: (window.devicePixelRatio || 1) < 2,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      this.options.onError?.('当前浏览器无法启用 WebGL');
      return;
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x07121c, 0.018);
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
    this.camera.position.set(9.15, 9.55, 11.55);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.target.set(0, 0.18, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.055;
    this.controls.minDistance = 5.4;
    this.controls.maxDistance = 19;
    this.controls.minPolarAngle = 0.32;
    this.controls.maxPolarAngle = 1.38;
    this.controls.autoRotateSpeed = 0.5;
    this.controls.update();

    this.setupLights();
    this.setupEnvironment();
    this.setupWorld();
    this.bindEvents();
    this.resize();
    this.ready = true;
    this.lastSignature = '';
    this.renderLoop();
  }

  setupLights() {
    const hemi = new THREE.HemisphereLight(0xcfe6f2, 0x241a12, 1.45);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff1d4, 3.4);
    key.position.set(6.5, 10.5, 7.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -8;
    key.shadow.camera.right = 8;
    key.shadow.camera.top = 7;
    key.shadow.camera.bottom = -7;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 30;
    key.shadow.bias = -0.0006;
    key.shadow.radius = 3;
    key.shadow.blurSamples = 8;
    this.scene.add(key);

    const cyan = new THREE.PointLight(0x4de4d5, 9, 16, 1.8);
    cyan.position.set(-6.5, 4.2, 3.6);
    this.scene.add(cyan);

    const amber = new THREE.PointLight(0xffa33f, 5.5, 13, 1.8);
    amber.position.set(7.2, 2.8, -4.4);
    this.scene.add(amber);

    const rim = new THREE.DirectionalLight(0x88b8ff, 1.2);
    rim.position.set(-5, 3.5, -7);
    this.scene.add(rim);
  }

  setupEnvironment() {
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
      this.scene.environment = env.texture;
      pmrem.dispose();
    } catch (_) {
      /* 环境贴图失败时保留基础灯光 */
    }
  }

  setupWorld() {
    this.world = new THREE.Group();
    this.scene.add(this.world);

    this.setupFloor();
    this.setupBench();

    this.componentGroup = new THREE.Group();
    this.wireGroup = new THREE.Group();
    this.labelGroup = new THREE.Group();
    this.world.add(this.componentGroup, this.wireGroup, this.labelGroup);

    this.selectionRing = new THREE.Mesh(
      new THREE.RingGeometry(0.48, 0.53, 64),
      new THREE.MeshBasicMaterial({ color: 0x59e5d6, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.selectionRing.rotation.x = -Math.PI / 2;
    this.selectionRing.position.y = BOARD_Y + 0.012;
    this.selectionRing.visible = false;
    this.selectionRingBase = new THREE.Vector3(1, 1, 1);
    this.world.add(this.selectionRing);

    this.setupDust();
  }

  setupFloor() {
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(24, 64),
      new THREE.MeshStandardMaterial({ color: 0x071018, roughness: 0.78, metalness: 0.15 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.55;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(13.6, 9.1),
      new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.42 }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = -0.535;
    shadow.receiveShadow = true;
    this.scene.add(shadow);
  }

  setupBench() {
    const base = new THREE.Mesh(
      new RoundedBoxGeometry(12.55, 0.5, 7.92, 5, 0.14),
      new THREE.MeshStandardMaterial({ color: 0x111b23, roughness: 0.42, metalness: 0.5 }),
    );
    base.position.y = -0.03;
    base.castShadow = true;
    base.receiveShadow = true;
    this.world.add(base);

    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(base.geometry, 30),
      new THREE.LineBasicMaterial({ color: 0x324650, transparent: true, opacity: 0.55 }),
    );
    edge.position.copy(base.position);
    this.world.add(edge);

    const woodTex = this.makeWoodTexture();
    woodTex.wrapS = woodTex.wrapT = THREE.ClampToEdgeWrapping;
    woodTex.colorSpace = THREE.SRGBColorSpace;
    woodTex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const top = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_W + 0.16, WORLD_H + 0.16),
      new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.66, metalness: 0.04 }),
    );
    top.rotation.x = -Math.PI / 2;
    top.position.y = BOARD_Y;
    top.receiveShadow = true;
    this.world.add(top);

    // 内嵌金属边框
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x7f8d92, roughness: 0.28, metalness: 0.92 });
    const frameY = BOARD_Y + 0.005;
    const barTop = new THREE.Mesh(new RoundedBoxGeometry(WORLD_W + 0.2, 0.035, 0.05, 2, 0.015), frameMat);
    barTop.position.set(0, frameY, -WORLD_H / 2 - 0.06);
    this.world.add(barTop);
    const barBottom = barTop.clone();
    barBottom.position.z = WORLD_H / 2 + 0.06;
    this.world.add(barBottom);
    const barLeft = new THREE.Mesh(new RoundedBoxGeometry(0.05, 0.035, WORLD_H + 0.2, 2, 0.015), frameMat);
    barLeft.position.set(-WORLD_W / 2 - 0.06, frameY, 0);
    this.world.add(barLeft);
    const barRight = barLeft.clone();
    barRight.position.x = WORLD_W / 2 + 0.06;
    this.world.add(barRight);

    // 四角螺钉
    const screwGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.03, 20);
    const screwMat = new THREE.MeshStandardMaterial({ color: 0xc7a969, metalness: 0.9, roughness: 0.28 });
    for (const x of [-5.68, 5.68]) {
      for (const z of [-3.48, 3.48]) {
        const screw = new THREE.Mesh(screwGeo, screwMat);
        screw.position.set(x, BOARD_Y + 0.018, z);
        screw.castShadow = true;
        this.world.add(screw);
        const slot = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.012, 0.014), new THREE.MeshBasicMaterial({ color: 0x352a1d }));
        slot.position.set(x, BOARD_Y + 0.034, z);
        slot.rotation.y = x * z > 0 ? 0.7 : -0.7;
        this.world.add(slot);
      }
    }

    // 实验台铭牌
    const plateTex = this.makePlateTexture();
    plateTex.colorSpace = THREE.SRGBColorSpace;
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(3.4, 0.48),
      new THREE.MeshBasicMaterial({ map: plateTex, transparent: true }),
    );
    plate.position.set(0, 0.03, 3.975);
    this.world.add(plate);

    const legGeo = new THREE.CylinderGeometry(0.16, 0.2, 0.38, 20);
    const legMat = new THREE.MeshStandardMaterial({ color: 0x1a242c, metalness: 0.55, roughness: 0.5 });
    for (const x of [-5.6, 5.6]) {
      for (const z of [-3.3, 3.3]) {
        const leg = new THREE.Mesh(legGeo, legMat);
        leg.position.set(x, -0.45, z);
        leg.castShadow = true;
        this.world.add(leg);
      }
    }
  }

  setupDust() {
    const count = 150;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 15;
      positions[i * 3 + 1] = 0.3 + Math.random() * 5;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 10;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0x77d8cd,
      size: 0.018,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.dust = new THREE.Points(geo, mat);
    this.scene.add(this.dust);
  }

  makeWoodTexture() {
    const c = document.createElement('canvas');
    c.width = 1536;
    c.height = 960;
    const ctx = c.getContext('2d');
    const grd = ctx.createLinearGradient(0, 0, c.width, c.height);
    grd.addColorStop(0, '#8b6548');
    grd.addColorStop(0.45, '#79553c');
    grd.addColorStop(1, '#9a7350');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, c.width, c.height);

    // 木纹
    for (let i = 0; i < 180; i++) {
      const y = Math.random() * c.height;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= c.width; x += 32) {
        ctx.lineTo(x, y + Math.sin(x * 0.007 + i) * (2 + Math.random() * 4));
      }
      ctx.strokeStyle = `rgba(${42 + Math.random() * 30}, ${27 + Math.random() * 20}, ${15 + Math.random() * 12}, ${0.04 + Math.random() * 0.08})`;
      ctx.lineWidth = 0.6 + Math.random() * 2.2;
      ctx.stroke();
    }
    // 拼接缝
    for (const y of [0.28, 0.62, 0.86]) {
      ctx.fillStyle = 'rgba(25,15,8,.22)';
      ctx.fillRect(0, c.height * y, c.width, 2);
      ctx.fillStyle = 'rgba(255,225,185,.09)';
      ctx.fillRect(0, c.height * y + 2, c.width, 1);
    }
    // 精密网格
    ctx.strokeStyle = 'rgba(255,245,220,.075)';
    ctx.lineWidth = 1;
    const stepX = c.width / 20;
    const stepY = c.height / 13;
    for (let x = stepX; x < c.width; x += stepX) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, c.height);
      ctx.stroke();
    }
    for (let y = stepY; y < c.height; y += stepY) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(c.width, y);
      ctx.stroke();
    }
    // 边缘暗角
    const vg = ctx.createRadialGradient(c.width / 2, c.height / 2, 100, c.width / 2, c.height / 2, 900);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(18,10,5,.5)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, c.width, c.height);
    const tex = new THREE.CanvasTexture(c);
    return tex;
  }

  makePlateTexture() {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 144;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = 'rgba(7,14,20,.82)';
    roundRect(ctx, 8, 8, c.width - 16, c.height - 16, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(196,214,220,.35)';
    ctx.lineWidth = 2;
    roundRect(ctx, 8, 8, c.width - 16, c.height - 16, 24);
    ctx.stroke();
    ctx.fillStyle = '#f0d9ad';
    ctx.font = '600 46px "Microsoft YaHei", sans-serif';
    ctx.fillText('电 学 实 验 台', 46, 76);
    ctx.fillStyle = '#66d9cd';
    ctx.font = '600 24px "Segoe UI", sans-serif';
    ctx.letterSpacing = '7px';
    ctx.fillText('CIRCUIT LAB / 3D', 50, 113);
    ctx.fillStyle = 'rgba(240,217,173,.6)';
    ctx.font = '20px "Segoe UI", sans-serif';
    ctx.fillText('VOLT · PHYSICS', 760, 75);
    ctx.fillStyle = '#66d9cd';
    ctx.beginPath();
    ctx.arc(948, 68, 7, 0, Math.PI * 2);
    ctx.fill();
    return new THREE.CanvasTexture(c);
  }

  bindEvents() {
    this.canvas.addEventListener('pointerdown', (e) => {
      this.pointerDown = { x: e.clientX, y: e.clientY };
    });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!this.pointerDown) return;
      const dist = Math.hypot(e.clientX - this.pointerDown.x, e.clientY - this.pointerDown.y);
      this.pointerDown = null;
      if (dist > 5) return;
      const hit = this.pick(e.clientX, e.clientY);
      if (hit) {
        this.options.onComponentClick?.(hit);
      } else {
        this.options.onSelect?.(null);
      }
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (e.buttons) return;
      const hit = this.pick(e.clientX, e.clientY);
      this.canvas.style.cursor = hit ? 'pointer' : 'grab';
    });
    this.canvas.addEventListener('pointerleave', () => {
      this.canvas.style.cursor = 'grab';
    });
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.canvas);
  }

  setState(state, force = false) {
    this.state = state;
    const sig = this.signature(state);
    if (force || sig !== this.lastSignature) {
      this.lastSignature = sig;
      this.rebuild();
    }
    this.setSelected(state.selected);
  }

  signature(state) {
    if (!state) return '';
    return [
      ...state.components.map(
        (c) =>
          `${c.id}:${c.type}:${c.x}:${c.y}:${c.rot}:${c.props?.damaged ? 'damaged' : ''}:${c.type === 'battery' ? c.props.voltage : ''}:${c.type === 'acSource' ? `${c.props.voltage}:${c.props.frequency}` : ''}:${c.type === 'ammeter' || c.type === 'voltmeter' ? c.props.range : ''}:${c.type === 'switch' ? c.props.switchType : ''}:${c.type === 'led' ? c.props.color : ''}:${c.type === 'rheostat' ? c.props.maxR : ''}:${c.type === 'transformer' ? c.props.ratio : ''}:${c.type === 'capacitor' ? c.props.capacitance : ''}`,
      ),
      '|',
      ...state.wires.map((w) => `${w.id}:${w.a.c}.${w.a.t}-${w.b.c}.${w.b.t}`),
    ].join(';');
  }

  rebuild() {
    if (!this.ready || !this.state) return;
    this.disposeGroup(this.componentGroup);
    this.disposeGroup(this.wireGroup);
    this.disposeGroup(this.labelGroup);
    this.componentRoots.clear();
    this.models.clear();

    for (const comp of this.state.components) {
      const root = new THREE.Group();
      root.position.set(this.toX(comp.x), BOARD_Y, this.toZ(comp.y));
      root.rotation.y = (-comp.rot * Math.PI) / 180;
      root.userData.compId = comp.id;
      const model = this.createComponent(comp);
      if (comp.props?.damaged) {
        const fire = this.makeDamageFire();
        model.group.add(fire.group);
        const baseUpdate = model.update;
        model.update = (data, time) => {
          baseUpdate?.(data, time);
          fire.update(time || 0);
        };
      }
      root.add(model.group);
      this.componentGroup.add(root);
      this.componentRoots.set(comp.id, root);
      this.models.set(comp.id, model);
      model.snap?.();
      if (comp.type !== 'ammeter' && comp.type !== 'voltmeter') {
        const label = this.makeLabel(comp);
        label.position.copy(root.position);
        label.position.y += 1.05;
        this.labelGroup.add(label);
      }
    }

    this.labelGroup.visible = this.labelsVisible;
    this.buildWires();
    if (this.sim) this.applySimulation(this.sim);
    if (this.selected) this.setSelected(this.selected);
    this.lastSignature = this.signature(this.state);
  }

  buildWires() {
    if (!this.state) return;
    this.disposeGroup(this.wireGroup);
    this.wireFlows = [];
    const palette = [0xc34b3c, 0x1b232b, 0xbe4b3d, 0x1b232b];
    this.state.wires.forEach((wire, index) => {
      const a = this.state.components.find((c) => c.id === wire.a.c);
      const b = this.state.components.find((c) => c.id === wire.b.c);
      if (!a || !b) return;
      const p0 = this.terminalWorld(a, wire.a.t);
      const p1 = this.terminalWorld(b, wire.b.t);
      if (!p0 || !p1) return;
      const color = palette[index % palette.length];
      const via = Array.isArray(wire.via)
        ? wire.via.map((p) => ({ x: this.toX(p.x), z: this.toZ(p.y) }))
        : [];
      const cable = this.makeCable(p0, p1, color, via, wire);
      this.wireGroup.add(cable);
    });
  }

  makeCable(p0, p1, color, via = [], wire = null) {
    const group = new THREE.Group();
    const start = new THREE.Vector3(p0.x, p0.y, p0.z);
    const end = new THREE.Vector3(p1.x, p1.y, p1.z);
    let curve;
    const dist = Math.hypot(p1.x - p0.x, p1.z - p0.z);
    if (via.length) {
      const points = [start];
      via.forEach((v, i) => {
        points.push(new THREE.Vector3(v.x, BOARD_Y + 0.16 + (i % 2) * 0.025, v.z));
      });
      points.push(end);
      curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.12);
    } else {
      const lift = Math.min(1.15, 0.36 + dist * 0.13);
      const mid = start.clone().add(end).multiplyScalar(0.5);
      mid.y += lift;
      const ca = start.clone();
      ca.y += lift * 0.42;
      const cb = end.clone();
      cb.y += lift * 0.42;
      curve = new THREE.CatmullRomCurve3([start, ca, mid, cb, end], false, 'catmullrom', 0.35);
    }
    const geo = new THREE.TubeGeometry(curve, Math.max(30, Math.floor(dist * 16)), 0.026, 7, false);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.44, metalness: 0.08 });
    const tube = new THREE.Mesh(geo, mat);
    tube.castShadow = false;
    tube.receiveShadow = true;
    group.add(tube);

    for (const [p, endColor] of [
      [start, color],
      [end, color],
    ]) {
      const plug = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.052, 0.1, 16),
        new THREE.MeshStandardMaterial({ color: endColor, roughness: 0.32, metalness: 0.2 }),
      );
      plug.position.set(p.x, p.y + 0.02, p.z);
      plug.castShadow = false;
      group.add(plug);
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.055, 0.022, 16),
        new THREE.MeshStandardMaterial({ color: endColor, roughness: 0.3, metalness: 0.3 }),
      );
      cap.position.set(p.x, p.y + 0.078, p.z);
      cap.castShadow = false;
      group.add(cap);
    }
    if (wire) this.addCableDots(group, curve, wire);
    return group;
  }

  addCableDots(group, curve, wire) {
    const length = Math.max(0.1, curve.getLength());
    const count = Math.max(2, Math.min(28, Math.round(length / 0.58)));
    const dots = [];
    for (let i = 0; i < count; i++) {
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.046, 10, 8),
        new THREE.MeshBasicMaterial({ color: 0xffb43c }),
      );
      dot.visible = false;
      dot.renderOrder = 3;
      group.add(dot);
      dots.push(dot);
    }
    this.wireFlows.push({ wire, curve, length, dots });
  }

  wireCurrent(wire) {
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
        const ids = getTerminals(comp).map((t) => t.id);
        if (!ids.includes('a') || !ids.includes('b')) continue;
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
    if (magnitude < 0.0005) magnitude = Math.abs(this.sim.mainCurrent || 0);
    const sign = Math.sign(weighted) || firstSign || 1;
    return { sign, magnitude };
  }

  flowSpeed(magnitude) {
    const value = Math.abs(magnitude || 0);
    const factor = value < 0.002 ? 0.35 : Math.min(2.2, 0.35 + value * 2.24);
    // World speed; on screen this stays just faster than the 2D dot speed.
    return 1.9 * factor;
  }

  flowDuration(magnitude, length = null) {
    const worldSpeed = this.flowSpeed(magnitude);
    if (length && worldSpeed > 0) return Math.max(0.12, length / worldSpeed);
    return 0.36;
  }

  updateCurrentDots(time = 0) {
    const live = !!this.sim?.active;
    for (const flow of this.wireFlows) {
      const info = this.wireCurrent(flow.wire);
      const moving = live && info.magnitude > 0.002;
      const duration = this.flowDuration(info.magnitude, flow.length);
      const phase = ((time / duration) % 1 + 1) % 1;
      const directedPhase = info.sign < 0 ? (1 - phase) % 1 : phase;
      flow.dots.forEach((dot, index) => {
        dot.visible = moving;
        if (!moving) return;
        const t = ((index / flow.dots.length) + directedPhase) % 1;
        const point = flow.curve.getPointAt(t);
        dot.position.set(point.x, point.y + 0.045, point.z);
      });
    }
  }

  terminalWorld(comp, termId) {
    const t = terminalLocal(comp, termId);
    if (!t) return null;
    const lx = t.x * S;
    const lz = t.y * S;
    const rad = (-comp.rot * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return {
      x: this.toX(comp.x) + lx * cos + lz * sin,
      y: BOARD_Y + 0.11,
      z: this.toZ(comp.y) - lx * sin + lz * cos,
    };
  }

  makeDamageFire() {
    const group = new THREE.Group();
    group.position.y = 0.52;
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xff5a2e,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xffd36b,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const flames = [];
    for (let i = 0; i < 3; i++) {
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.10 + i * 0.028, 0.42 - i * 0.06, 8), i === 1 ? innerMat : outerMat);
      flame.position.set((i - 1) * 0.07, 0.12 + i * 0.04, 0);
      flame.rotation.z = (i - 1) * 0.16;
      flames.push(flame);
      group.add(flame);
    }
    const light = new THREE.PointLight(0xff7a32, 1.2, 1.8, 2);
    light.position.y = 0.18;
    group.add(light);
    const smokeMat = new THREE.MeshBasicMaterial({
      color: 0x777777,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const smoke = [];
    for (let i = 0; i < 2; i++) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.07 + i * 0.02, 8, 6), smokeMat.clone());
      puff.position.set((i - 0.5) * 0.12, 0.42, 0);
      smoke.push(puff);
      group.add(puff);
    }
    return {
      group,
      update: (time) => {
        const pulse = 0.86 + Math.sin(time * 12.5) * 0.12;
        flames.forEach((flame, index) => {
          flame.scale.y = pulse + index * 0.04;
          flame.scale.x = 1.02 - index * 0.03;
          flame.rotation.z = (index - 1) * 0.16 + Math.sin(time * 8 + index) * 0.08;
        });
        light.intensity = 0.95 + Math.sin(time * 11) * 0.22;
        smoke.forEach((puff, index) => {
          const t = (time * 0.55 + index * 0.45) % 1;
          puff.position.y = 0.4 + t * 0.42;
          puff.position.x = (index - 0.5) * 0.12 + Math.sin(time * 2 + index) * 0.03;
          puff.material.opacity = 0.28 * (1 - t);
          puff.scale.setScalar(1 + t * 0.8);
        });
      },
    };
  }

  createComponent(comp) {
    switch (comp.type) {
      case 'battery':
        return this.makeBattery(comp);
      case 'acSource':
        return this.makeAcSource(comp);
      case 'switch':
        return this.makeSwitch(comp);
      case 'pushButtonNO':
      case 'pushButtonNC':
      case 'pushButton4':
        return this.makePushButton(comp);
      case 'bulb':
        return this.makeBulb(comp);
      case 'rheostat':
        return this.makeRheostat(comp);
      case 'ammeter':
        return this.makeMeter(comp, 'A');
      case 'voltmeter':
        return this.makeMeter(comp, 'V');
      case 'relay':
        return this.makeRelay(comp);
      case 'relayAux':
        return this.makeRelayAux(comp);
      case 'transformer':
        return this.makeTransformer(comp);
      case 'bell':
        return this.makeBell(comp);
      case 'resistor':
        return this.makeResistor(comp);
      case 'capacitor':
        return this.makeCapacitor(comp);
      case 'motor':
        return this.makeMotor(comp);
      case 'diode':
        return this.makeDiode(comp);
      case 'led':
        return this.makeLed(comp);
      case 'npn':
      case 'pnp':
        return this.makeBjt(comp);
      case 'mosfet':
        return this.makeMosfet(comp);
      case 'scr':
        return this.makeScr(comp);
      default:
        return { group: new THREE.Group(), update: () => {} };
    }
  }

  makeAcSource(comp) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(
      new RoundedBoxGeometry(1.36, 0.38, 0.7, 4, 0.09),
      new THREE.MeshStandardMaterial({ color: 0x102633, roughness: 0.38, metalness: 0.4 }),
    );
    body.position.y = 0.2;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    const accent = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.39, 0.712),
      new THREE.MeshStandardMaterial({ color: 0x3bb7e8, roughness: 0.36, metalness: 0.35 }),
    );
    accent.position.set(-0.38, 0.2, 0);
    accent.castShadow = true;
    g.add(accent);

    const voltage = Number(comp.props.voltage) || 6;
    const frequency = Number(comp.props.frequency) || 2;
    const tex = this.makeTextTexture(`AC ${voltage}V · ${frequency}Hz`, '#bfe9ff', 'rgba(10,18,24,.72)', 512, 96);
    tex.colorSpace = THREE.SRGBColorSpace;
    const top = new THREE.Mesh(
      new THREE.PlaneGeometry(0.98, 0.5),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true }),
    );
    top.rotation.x = -Math.PI / 2;
    top.position.set(0.04, 0.397, 0);
    g.add(top);

    return { group: g, update: () => {} };
  }

  makeBattery(comp) {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x15232e, roughness: 0.42, metalness: 0.38 });
    const body = new THREE.Mesh(new RoundedBoxGeometry(1.36, 0.38, 0.7, 4, 0.09), bodyMat);
    body.position.y = 0.2;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    const band = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.39, 0.712),
      new THREE.MeshStandardMaterial({ color: 0xe1a844, roughness: 0.45, metalness: 0.25 }),
    );
    band.position.set(-0.38, 0.2, 0);
    band.castShadow = true;
    g.add(band);

    const topTex = this.makeBatteryTopTexture();
    topTex.colorSpace = THREE.SRGBColorSpace;
    const top = new THREE.Mesh(
      new THREE.PlaneGeometry(0.94, 0.48),
      new THREE.MeshBasicMaterial({ map: topTex, transparent: true }),
    );
    top.rotation.x = -Math.PI / 2;
    top.position.set(0.05, 0.396, 0);
    g.add(top);

    for (let i = 0; i < 3; i++) {
      const rib = new THREE.Mesh(
        new THREE.BoxGeometry(0.035, 0.01, 0.62),
        new THREE.MeshStandardMaterial({ color: 0x293b48, roughness: 0.4, metalness: 0.4 }),
      );
      rib.position.set(0.1 + i * 0.18, 0.397, 0);
      g.add(rib);
    }

    for (const [side, positive] of [
      [-1, false],
      [1, true],
    ]) {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.065, 0.12, 18),
        this.mat('brass'),
      );
      post.position.set(side * 0.84, 0.1, 0);
      post.castShadow = true;
      g.add(post);
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.075, 0.075, 0.055, 18),
        new THREE.MeshStandardMaterial({ color: positive ? 0xc9473a : 0x20282f, roughness: 0.3, metalness: 0.35 }),
      );
      cap.position.set(side * 0.84, 0.18, 0);
      cap.castShadow = true;
      g.add(cap);
      const sign = this.makeTextSprite(positive ? '+' : '−', positive ? '#ff8a72' : '#9fb2c0', 64);
      sign.scale.set(0.14, 0.14, 1);
      sign.position.set(side * 0.84, 0.33, 0);
      g.add(sign);
    }

    return {
      group: g,
      update: (d) => {
        if (!d) return;
        body.material.emissive = new THREE.Color(0x000000);
      },
    };
  }

  makePushButton(comp) {
    const combined = comp.type === 'pushButton4';
    const g = new THREE.Group();
    const base = new THREE.Mesh(
      new RoundedBoxGeometry(combined ? 1.9 : 1.15, 0.12, combined ? 0.82 : 0.68, 4, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x17242c, roughness: 0.4, metalness: 0.3 }),
    );
    base.position.y = 0.06;
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);
    for (const t of getTerminals(comp)) this.addPost(g, t.x * S, t.y * S);
    const actuatorMat = new THREE.MeshStandardMaterial({
      color: 0x6f8790,
      metalness: 0.55,
      roughness: 0.28,
    });
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.085, 0.18, 18), actuatorMat);
    stem.position.set(0, 0.27, 0);
    g.add(stem);
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.22, 0.09, 24),
      new THREE.MeshStandardMaterial({
        color: 0xffbe58,
        emissive: 0xff8a1e,
        emissiveIntensity: 0,
        metalness: 0.35,
        roughness: 0.3,
      }),
    );
    cap.position.set(0, 0.4, 0);
    cap.castShadow = true;
    g.add(cap);
    const levers = [];
    const rows = combined ? [-0.3, 0.3] : [0];
    rows.forEach((z, index) => {
      const lever = new THREE.Mesh(
        new THREE.BoxGeometry(0.72, 0.035, 0.06),
        new THREE.MeshStandardMaterial({ color: 0xc9a45e, metalness: 0.7, roughness: 0.25 }),
      );
      lever.position.set(0, 0.235, z);
      lever.rotation.z = combined && index === 1 ? -0.18 : 0.18;
      g.add(lever);
      levers.push(lever);
    });
    return {
      group: g,
      update: (d) => {
        const pressed = !!d?.pressed;
        const capTarget = pressed ? 0.335 : 0.4;
        cap.position.y += (capTarget - cap.position.y) * 0.3;
        const stemTarget = pressed ? 0.22 : 0.27;
        stem.position.y += (stemTarget - stem.position.y) * 0.3;
        const glowTarget = pressed ? 1.5 : 0;
        cap.material.emissiveIntensity += (glowTarget - cap.material.emissiveIntensity) * 0.24;
        levers.forEach((lever, index) => {
          const closed = combined ? (index === 0 ? d?.noClosed : d?.ncClosed) : d?.closed;
          const target = closed ? 0 : 0.3;
          lever.rotation.z += (target - lever.rotation.z) * 0.35;
        });
      },
    };
  }

  makeSwitch(comp) {
    const g = new THREE.Group();
    const spdt = comp.props.switchType === 'spdt';
    const terms = getTerminals(comp);
    const a = terms.find((t) => t.id === 'a');
    const base = new THREE.Mesh(
      new RoundedBoxGeometry(spdt ? 1.96 : 1.68, 0.14, spdt ? 0.94 : 0.58, 3, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x16242e, roughness: 0.46, metalness: 0.25 }),
    );
    base.position.y = 0.08;
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);

    for (const t of terms) {
      const x = t.x * S;
      const z = t.y * S;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 0.16, 18), this.mat('brass'));
      post.position.set(x, 0.13, z);
      post.castShadow = true;
      g.add(post);
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.075, 0.075, 0.045, 18),
        new THREE.MeshStandardMaterial({ color: 0x2a3740, metalness: 0.55, roughness: 0.32 }),
      );
      cap.position.set(x, 0.21, z);
      g.add(cap);
      if (spdt) {
        const lead = new THREE.Mesh(
          new THREE.BoxGeometry(Math.abs(x - (a ? a.x * S : 0)) * 0.55, 0.018, 0.024),
          this.mat('steel'),
        );
        lead.position.set((x + (a ? a.x * S : 0)) / 2, 0.205, z);
        g.add(lead);
      }
    }

    const pivot = new THREE.Group();
    const pivotX = a ? a.x * S : -0.744;
    pivot.position.set(pivotX, 0.24, 0);
    g.add(pivot);
    const leverLen = spdt ? 1.72 : 1.28;
    const lever = new THREE.Mesh(
      new THREE.BoxGeometry(leverLen, 0.045, 0.075),
      new THREE.MeshStandardMaterial({ color: 0xd1d8d8, metalness: 0.85, roughness: 0.22 }),
    );
    lever.position.x = leverLen / 2;
    lever.castShadow = true;
    pivot.add(lever);
    const knob = new THREE.Mesh(
      new THREE.SphereGeometry(0.085, 20, 16),
      new THREE.MeshStandardMaterial({ color: 0xd9a441, metalness: 0.62, roughness: 0.28 }),
    );
    knob.position.set(leverLen * 0.9, 0.04, 0);
    knob.castShadow = true;
    pivot.add(knob);
    const pivotCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.085, 0.085, 0.09, 18),
      this.mat('darkMetal'),
    );
    pivotCap.rotation.z = Math.PI / 2;
    pivotCap.position.set(pivotX, 0.24, 0);
    g.add(pivotCap);

    const snap = () => {
      if (spdt) {
        pivot.rotation.z = 0;
        pivot.rotation.y = comp.props.position === 'nc' ? -0.215 : 0.215;
      } else {
        pivot.rotation.y = 0;
        pivot.rotation.z = comp.props.closed ? 0 : 0.55;
      }
    };
    snap();

    return {
      group: g,
      update: () => {
        if (spdt) {
          const target = comp.props.position === 'nc' ? -0.215 : 0.215;
          pivot.rotation.y += (target - pivot.rotation.y) * 0.22;
        } else {
          const target = comp.props.closed ? 0 : 0.55;
          pivot.rotation.z += (target - pivot.rotation.z) * 0.22;
        }
      },
      snap,
    };
  }

  makeBulb(comp) {
    const g = new THREE.Group();
    const holder = new THREE.Mesh(
      new RoundedBoxGeometry(0.86, 0.14, 0.62, 3, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x17252e, roughness: 0.45, metalness: 0.35 }),
    );
    holder.position.y = 0.09;
    holder.castShadow = true;
    holder.receiveShadow = true;
    g.add(holder);

    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.06, 0.16, 16), this.mat('brass'));
      post.position.set(side * 0.576, 0.13, 0);
      post.castShadow = true;
      g.add(post);
    }

    const socket = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.15, 0.22, 24),
      this.mat('brass'),
    );
    socket.position.y = 0.29;
    socket.castShadow = true;
    g.add(socket);

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xfff3cd,
      transparent: true,
      opacity: 0.24,
      roughness: 0.04,
      metalness: 0,
      transmission: 0.35,
      thickness: 0.25,
      ior: 1.45,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const glass = new THREE.Mesh(new THREE.SphereGeometry(0.26, 32, 24), glassMat);
    glass.position.y = 0.58;
    glass.scale.y = 1.12;
    g.add(glass);

    // 灯丝
    const pts = [];
    for (let i = 0; i <= 26; i++) {
      const t = i / 26;
      pts.push(
        new THREE.Vector3(
          Math.sin(t * Math.PI * 9) * 0.055,
          0.44 + t * 0.19,
          Math.cos(t * Math.PI * 9) * 0.04,
        ),
      );
    }
    const filCurve = new THREE.CatmullRomCurve3(pts);
    const filamentMat = new THREE.MeshStandardMaterial({
      color: 0xffc45a,
      emissive: 0xffb02e,
      emissiveIntensity: 2,
      roughness: 0.35,
      metalness: 0.4,
    });
    const filament = new THREE.Mesh(new THREE.TubeGeometry(filCurve, 70, 0.009, 5, false), filamentMat);
    g.add(filament);

    const glowTex = this.makeGlowTexture();
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xffc657,
        transparent: true,
        opacity: 0.1,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    glow.position.y = 0.58;
    glow.scale.set(1.25, 1.25, 1);
    g.add(glow);

    const light = new THREE.PointLight(0xffb84d, 0, 5.5, 1.9);
    light.position.set(0, 0.58, 0);
    g.add(light);

    return {
      group: g,
      update: (d) => {
        const b = THREE.MathUtils.clamp(d?.brightness || 0, 0, 1.5);
        filamentMat.emissiveIntensity = 0.15 + b * 6.5;
        filamentMat.color.setRGB(0.45 + b * 0.55, 0.33 + b * 0.52, 0.16 + b * 0.25);
        glassMat.emissive = new THREE.Color(0xffb23c).multiplyScalar(b * 0.32);
        glow.material.opacity = 0.03 + Math.min(0.88, b * 0.74);
        glow.scale.setScalar(0.8 + b * 0.7);
        light.intensity = b * 13;
      },
    };
  }

  makeRheostat(comp) {
    const g = new THREE.Group();
    const maxR = Number(comp.props.maxR) || 20;
    const base = new THREE.Mesh(
      new RoundedBoxGeometry(1.68, 0.15, 0.66, 3, 0.045),
      new THREE.MeshStandardMaterial({ color: 0x1a2832, roughness: 0.5, metalness: 0.28 }),
    );
    base.position.y = 0.08;
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);

    const ceramic = new THREE.Mesh(
      new THREE.CylinderGeometry(0.17, 0.17, 1.08, 28),
      new THREE.MeshStandardMaterial({ color: 0xb9a58b, roughness: 0.74, metalness: 0.02 }),
    );
    ceramic.rotation.z = Math.PI / 2;
    ceramic.position.y = 0.31;
    ceramic.castShadow = true;
    g.add(ceramic);

    const wireMat = new THREE.MeshStandardMaterial({ color: 0xb87842, metalness: 0.72, roughness: 0.32 });
    for (let i = 0; i < 21; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.174, 0.008, 6, 24), wireMat);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(-0.48 + i * 0.048, 0.31, 0);
      g.add(ring);
    }

    const rail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.022, 1.28, 12),
      this.mat('steel'),
    );
    rail.rotation.z = Math.PI / 2;
    rail.position.set(0, 0.58, 0.17);
    g.add(rail);
    const rail2 = rail.clone();
    rail2.position.z = -0.17;
    g.add(rail2);

    const slider = new THREE.Group();
    slider.position.set(0.1, 0.58, 0);
    const carriage = new THREE.Mesh(
      new RoundedBoxGeometry(0.18, 0.09, 0.44, 2, 0.025),
      new THREE.MeshStandardMaterial({ color: 0xcfd7d8, roughness: 0.25, metalness: 0.8 }),
    );
    carriage.castShadow = true;
    slider.add(carriage);
    const knob = new THREE.Mesh(
      new THREE.CylinderGeometry(0.075, 0.075, 0.12, 20),
      new THREE.MeshStandardMaterial({ color: 0xe0a53f, roughness: 0.32, metalness: 0.45 }),
    );
    knob.position.y = 0.1;
    slider.add(knob);
    const contact = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.018, 0.22, 8),
      this.mat('brass'),
    );
    contact.position.y = -0.12;
    slider.add(contact);
    g.add(slider);

    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 0.17, 18), this.mat('brass'));
      post.position.set(side * 0.9, 0.13, 0);
      post.castShadow = true;
      g.add(post);
    }

    const labelTex = this.makeTextTexture(`${maxR}Ω  2A`, '#e9d4ad', 'rgba(10,18,24,.7)', 512, 96);
    labelTex.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(0.72, 0.13),
      new THREE.MeshBasicMaterial({ map: labelTex, transparent: true }),
    );
    label.position.set(0, 0.1, 0.34);
    g.add(label);

    const initial = THREE.MathUtils.clamp((Number(comp.props.value) || 0) / maxR, 0, 1);
    slider.position.x = -0.42 + initial * 0.84;

    return {
      group: g,
      update: () => {
        const v = THREE.MathUtils.clamp((Number(comp.props.value) || 0) / maxR, 0, 1);
        const target = -0.42 + v * 0.84;
        slider.position.x += (target - slider.position.x) * 0.18;
      },
    };
  }

  makeTransformer(comp) {
    const g = new THREE.Group();
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x172632, roughness: 0.42, metalness: 0.32 });
    const base = new THREE.Mesh(new RoundedBoxGeometry(1.58, 0.34, 0.92, 4, 0.07), baseMat);
    base.position.y = 0.17;
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);

    const core = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.58, 0.7),
      new THREE.MeshStandardMaterial({ color: 0x59616a, roughness: 0.34, metalness: 0.72 }),
    );
    core.position.y = 0.43;
    core.castShadow = true;
    g.add(core);

    const coilMat = new THREE.MeshStandardMaterial({ color: 0xc77a3e, roughness: 0.3, metalness: 0.55 });
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const coil = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.045, 8, 22), coilMat);
        coil.rotation.x = Math.PI / 2;
        coil.position.set(side * 0.35, 0.28 + i * 0.12, 0);
        coil.castShadow = true;
        g.add(coil);
      }
    }

    const ratio = Math.max(0.1, Math.min(20, Number(comp.props.ratio) || 2));
    const labelTex = this.makeTextTexture(`DC · N₂/N₁ = ${ratio}`, '#d8c7ff', 'rgba(10,18,24,.72)', 512, 96);
    labelTex.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(0.92, 0.17),
      new THREE.MeshBasicMaterial({ map: labelTex, transparent: true }),
    );
    label.rotation.x = -Math.PI / 2;
    label.position.set(0, 0.355, 0.34);
    g.add(label);

    return { group: g, update: () => {} };
  }

  makeMeter(comp, letter) {
    const g = new THREE.Group();
    const accent = letter === 'A' ? 0x64bfe6 : 0x9484ea;
    const body = new THREE.Mesh(
      new RoundedBoxGeometry(0.84, 0.34, 0.7, 4, 0.055),
      new THREE.MeshStandardMaterial({ color: 0x1b2933, roughness: 0.4, metalness: 0.35 }),
    );
    body.position.y = 0.19;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    const faceTex = this.makeMeterFace(letter, Number(comp.props.range) || (letter === 'A' ? 0.6 : 3));
    faceTex.colorSpace = THREE.SRGBColorSpace;
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(0.72, 0.58),
      new THREE.MeshBasicMaterial({ map: faceTex }),
    );
    face.rotation.x = -Math.PI / 2;
    face.position.set(0, 0.365, 0);
    g.add(face);

    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(0.74, 0.6),
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.1,
        roughness: 0.02,
        metalness: 0,
        transmission: 0.2,
        depthWrite: false,
      }),
    );
    glass.rotation.x = -Math.PI / 2;
    glass.position.set(0, 0.37, 0);
    g.add(glass);

    const needlePivot = new THREE.Group();
    needlePivot.position.set(0, 0.375, 0.23);
    const needle = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, 0.008, 0.33),
      new THREE.MeshBasicMaterial({ color: accent }),
    );
    needle.position.z = -0.15;
    needlePivot.add(needle);
    g.add(needlePivot);

    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.035, 0.02, 18),
      new THREE.MeshStandardMaterial({ color: 0x222a2f, roughness: 0.4, metalness: 0.5 }),
    );
    hub.position.set(0, 0.373, 0.23);
    g.add(hub);

    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.065, 0.16, 16), this.mat('brass'));
      post.position.set(side * 0.636, 0.12, 0);
      post.castShadow = true;
      g.add(post);
    }

    const range = Number(comp.props.range) || (letter === 'A' ? 0.6 : 3);
    const readout = this.makeMeterReadout(letter, range);
    readout.sprite.position.set(0, 1.02, 0);
    g.add(readout.sprite);
    let lastReadoutKey = '';

    return {
      group: g,
      update: (d) => {
        const reading = Math.abs(d?.reading || 0);
        const ratio = THREE.MathUtils.clamp(reading / range, 0, 1.12);
        const target = 0.68 - ratio * 1.36;
        needlePivot.rotation.y += (target - needlePivot.rotation.y) * 0.16;
        const valueText = d ? reading.toFixed(letter === 'A' ? 3 : 2) : '—';
        const key = `${valueText}:${!!d?.overRange}`;
        if (key !== lastReadoutKey) {
          lastReadoutKey = key;
          readout.draw(valueText, !!d?.overRange);
        }
      },
    };
  }

  makeMeterReadout(letter, range) {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 200;
    const ctx = canvas.getContext('2d');
    const accent = letter === 'A' ? '#70d8ce' : '#b4a5ff';
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      opacity: 0.98,
    });
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(1.7, 0.53, 1);

    const draw = (value, overRange) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(5, 15, 22, 0.93)';
      roundRect(ctx, 4, 4, 632, 192, 26);
      ctx.fill();
      ctx.strokeStyle = overRange ? 'rgba(255, 117, 102, 0.8)' : 'rgba(112, 216, 206, 0.46)';
      ctx.lineWidth = 2.4;
      roundRect(ctx, 4, 4, 632, 192, 26);
      ctx.stroke();

      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(34, 35, 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(202, 222, 220, 0.72)';
      ctx.font = '600 18px "Microsoft YaHei", "Segoe UI", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(letter === 'A' ? '电流表 · AMMETER' : '电压表 · VOLTMETER', 50, 36);

      ctx.fillStyle = overRange ? '#ff9d90' : '#f1faf5';
      ctx.font = '700 88px "Cascadia Mono", "Consolas", "Segoe UI", monospace';
      ctx.fillText(value, 28, 125);
      const valueWidth = ctx.measureText(value).width;
      ctx.fillStyle = accent;
      ctx.font = '700 36px "Segoe UI", sans-serif';
      ctx.fillText(letter, 28 + valueWidth + 12, 128);

      ctx.fillStyle = 'rgba(116, 140, 145, 0.78)';
      ctx.font = '600 16px "Cascadia Mono", "Consolas", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`RANGE ${range} ${letter}`, 612, 168);
      ctx.fillStyle = overRange ? 'rgba(255, 117, 102, 0.8)' : 'rgba(112, 216, 206, 0.35)';
      ctx.fillRect(28, 160, 320, 2);
      texture.needsUpdate = true;
    };

    draw('—', false);
    return { sprite, draw };
  }

  makeRelay(comp) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(
      new RoundedBoxGeometry(2.9, 0.18, 1.28, 3, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x15232d, roughness: 0.45, metalness: 0.4 }),
    );
    base.position.y = 0.1;
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);
    for (const t of getTerminals(comp)) this.addPost(g, t.x * S, t.y * S);

    const coverMat = new THREE.MeshPhysicalMaterial({
      color: 0x7ad7ec,
      transparent: true,
      opacity: 0.1,
      roughness: 0.05,
      metalness: 0.05,
      transmission: 0.25,
      thickness: 0.2,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const cover = new THREE.Mesh(new RoundedBoxGeometry(2.5, 0.82, 1.0, 4, 0.08), coverMat);
    cover.position.y = 0.57;
    g.add(cover);
    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(cover.geometry, 32),
      new THREE.LineBasicMaterial({ color: 0x69b7cc, transparent: true, opacity: 0.38 }),
    );
    edge.position.copy(cover.position);
    g.add(edge);

    const coilMat = new THREE.MeshStandardMaterial({ color: 0x9a5c35, metalness: 0.55, roughness: 0.4 });
    const coil = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.8, 24), coilMat);
    coil.rotation.z = Math.PI / 2;
    coil.position.set(-0.55, 0.4, 0);
    coil.castShadow = true;
    g.add(coil);
    for (let i = 0; i < 15; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.173, 0.009, 5, 20), this.mat('copper'));
      ring.rotation.y = Math.PI / 2;
      ring.position.set(-0.93 + i * 0.055, 0.4, 0);
      g.add(ring);
    }
    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.095, 0.095, 1.02, 20),
      this.mat('darkMetal'),
    );
    core.rotation.z = Math.PI / 2;
    core.position.set(-0.55, 0.4, 0);
    g.add(core);

    const armature = new THREE.Group();
    armature.position.set(-0.92, 0.66, 0);
    const bar = new THREE.Mesh(
      new THREE.BoxGeometry(1.78, 0.05, 0.13),
      new THREE.MeshStandardMaterial({ color: 0xc6ced0, metalness: 0.82, roughness: 0.24 }),
    );
    bar.position.x = 0.88;
    bar.castShadow = true;
    armature.add(bar);
    const spring = new THREE.Mesh(
      new THREE.TorusGeometry(0.1, 0.015, 6, 22, Math.PI * 1.5),
      this.mat('steel'),
    );
    spring.position.set(1.12, -0.04, 0);
    armature.add(spring);
    g.add(armature);

    const contactMat = new THREE.MeshStandardMaterial({ color: 0xd8b364, metalness: 0.85, roughness: 0.25 });
    for (const z of [-0.456, 0]) {
      const contact = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 0.06), contactMat);
      contact.position.set(1.2, 0.61, z);
      g.add(contact);
    }
    const led = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 14, 10),
      new THREE.MeshStandardMaterial({ color: 0x26343c, emissive: 0x000000, emissiveIntensity: 0 }),
    );
    led.position.set(0.57, 0.98, 0.34);
    g.add(led);

    const labelTex = this.makeTextTexture('JQX · SPDT', '#cfe8ee', 'rgba(9,18,25,.72)', 512, 96);
    labelTex.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(0.9, 0.16),
      new THREE.MeshBasicMaterial({ map: labelTex, transparent: true }),
    );
    label.position.set(0.35, 0.19, 0.65);
    g.add(label);

    armature.rotation.y = 0.075;
    return {
      group: g,
      update: (d) => {
        const target = d?.engaged ? 0.075 : -0.02;
        armature.rotation.y += (target - armature.rotation.y) * 0.2;
        coilMat.emissive = new THREE.Color(0x3c1b0c).multiplyScalar(d?.engaged ? 1.1 : 0);
        led.material.emissive.set(d?.engaged ? 0x51f0c9 : 0x000000);
        led.material.emissiveIntensity = d?.engaged ? 3 : 0;
        led.material.color.set(d?.engaged ? 0x9af5d9 : 0x26343c);
      },
    };
  }

  makeCapacitor(comp) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(
      new RoundedBoxGeometry(1.02, 0.1, 0.62, 3, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x182630, roughness: 0.42, metalness: 0.25 }),
    );
    base.position.y = 0.06;
    base.receiveShadow = true;
    g.add(base);
    for (const side of [-1, 1]) this.addPost(g, side * 0.648, 0);
    const plateMat = new THREE.MeshStandardMaterial({
      color: 0xbfaeff,
      emissive: 0x3d2a66,
      emissiveIntensity: 0.25,
      roughness: 0.28,
      metalness: 0.55,
    });
    for (const side of [-1, 1]) {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.42, 0.46), plateMat);
      plate.position.set(side * 0.14, 0.3, 0);
      plate.castShadow = true;
      g.add(plate);
      const lead = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.045, 0.045), this.mat('steel'));
      lead.position.set(side * 0.38, 0.3, 0);
      lead.castShadow = true;
      g.add(lead);
    }
    const tex = this.makeTextTexture(
      `${Number(comp.props.capacitance) || 1000} µF`,
      '#d8c9ff',
      'rgba(8,12,20,.72)',
      512,
      96,
    );
    tex.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(0.62, 0.16),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true }),
    );
    label.rotation.x = -Math.PI / 2;
    label.position.set(0, 0.398, 0);
    g.add(label);
    return { group: g, update: () => {} };
  }

  makeRelayAux(comp) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(
      new RoundedBoxGeometry(1.58, 0.12, 0.88, 4, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x172630, roughness: 0.42, metalness: 0.3 }),
    );
    base.position.y = 0.06;
    base.receiveShadow = true;
    g.add(base);
    for (const t of getTerminals(comp)) this.addPost(g, t.x * S, t.y * S);
    const lever = new THREE.Mesh(
      new THREE.BoxGeometry(0.72, 0.035, 0.055),
      new THREE.MeshStandardMaterial({ color: 0xc9a45e, metalness: 0.72, roughness: 0.24 }),
    );
    lever.position.set(0.18, 0.28, 0);
    lever.rotation.z = 0.25;
    g.add(lever);
    const tex = this.makeTextTexture('AUX', '#cfe2ff', 'rgba(8,16,24,.72)', 512, 96);
    tex.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(0.62, 0.16),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true }),
    );
    label.rotation.x = -Math.PI / 2;
    label.position.set(-0.4, 0.398, 0);
    g.add(label);
    return {
      group: g,
      update: (d) => {
        const target = d?.engaged ? -0.25 : 0.25;
        lever.rotation.z += (target - lever.rotation.z) * 0.24;
      },
    };
  }

  makeResistor(comp) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(
      new RoundedBoxGeometry(1.34, 0.1, 0.52, 3, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x15232d, roughness: 0.48, metalness: 0.28 }),
    );
    base.position.y = 0.06;
    base.receiveShadow = true;
    g.add(base);
    for (const side of [-1, 1]) {
      this.addPost(g, side * 0.672, 0);
      const lead = new THREE.Mesh(
        new THREE.CylinderGeometry(0.022, 0.022, 0.28, 10),
        this.mat('steel'),
      );
      lead.rotation.z = Math.PI / 2;
      lead.position.set(side * 0.54, 0.31, 0);
      g.add(lead);
    }
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xc9a36a, roughness: 0.55, metalness: 0.08 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.78, 24), bodyMat);
    body.rotation.z = Math.PI / 2;
    body.position.set(0, 0.31, 0);
    body.castShadow = true;
    g.add(body);
    const bandColors = [0x3c2a22, 0xd45b45, 0xd9b24b, 0x3b7f71];
    bandColors.forEach((color, i) => {
      const band = new THREE.Mesh(
        new THREE.CylinderGeometry(0.153, 0.153, 0.055, 24),
        new THREE.MeshStandardMaterial({ color, roughness: 0.5 }),
      );
      band.rotation.z = Math.PI / 2;
      band.position.set(-0.24 + i * 0.13, 0.31, 0);
      g.add(band);
    });
    return {
      group: g,
      update: (d) => {
        bodyMat.emissive.set(d?.overload ? 0x5a160c : 0x000000);
        bodyMat.emissiveIntensity = d?.overload ? 0.8 : 0;
      },
    };
  }

  makeMotor(comp) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(
      new RoundedBoxGeometry(1.18, 0.12, 0.78, 3, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x15232d, roughness: 0.48, metalness: 0.28 }),
    );
    base.position.y = 0.07;
    g.add(base);
    for (const side of [-1, 1]) this.addPost(g, side * 0.696, 0);
    const housing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.27, 0.27, 0.52, 28),
      new THREE.MeshStandardMaterial({ color: 0x7f8e96, roughness: 0.3, metalness: 0.75 }),
    );
    housing.rotation.x = Math.PI / 2;
    housing.position.set(0, 0.37, 0);
    housing.castShadow = true;
    g.add(housing);
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.2, 0.06, 24),
      new THREE.MeshStandardMaterial({ color: 0x27343b, roughness: 0.4, metalness: 0.6 }),
    );
    cap.rotation.x = Math.PI / 2;
    cap.position.set(0, 0.37, 0.29);
    g.add(cap);
    const rotor = new THREE.Group();
    rotor.position.set(0, 0.37, 0.34);
    for (let i = 0; i < 5; i++) {
      const blade = new THREE.Mesh(
        new THREE.BoxGeometry(0.07, 0.36, 0.025),
        new THREE.MeshStandardMaterial({ color: 0x5ad1ff, roughness: 0.3, metalness: 0.45 }),
      );
      blade.position.y = 0.16;
      blade.rotation.z = (i / 5) * Math.PI * 2;
      rotor.add(blade);
    }
    g.add(rotor);
    return {
      group: g,
      update: (d) => {
        if (d?.spinning) rotor.rotation.z += 0.14 + Math.min(0.35, (d.rpm || 0) / 9000);
      },
    };
  }

  makeDiode(comp) {
    const g = new THREE.Group();
    for (const side of [-1, 1]) {
      this.addPost(g, side * 0.6, 0);
      const lead = new THREE.Mesh(
        new THREE.CylinderGeometry(0.022, 0.022, 0.22, 10),
        this.mat('steel'),
      );
      lead.rotation.z = Math.PI / 2;
      lead.position.set(side * 0.49, 0.28, 0);
      g.add(lead);
    }
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1b242b, roughness: 0.32, metalness: 0.3 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.48, 24), bodyMat);
    body.rotation.z = Math.PI / 2;
    body.position.set(0, 0.28, 0);
    body.castShadow = true;
    g.add(body);
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(0.135, 0.135, 0.09, 24),
      new THREE.MeshStandardMaterial({ color: 0xc7d1d2, roughness: 0.25, metalness: 0.7 }),
    );
    band.rotation.z = Math.PI / 2;
    band.position.set(0.16, 0.28, 0);
    g.add(band);
    return {
      group: g,
      update: (d) => {
        bodyMat.emissive.set(d?.on ? 0x17364a : 0x000000);
        bodyMat.emissiveIntensity = d?.on ? 0.65 : 0;
      },
    };
  }

  makeLed(comp) {
    const g = new THREE.Group();
    const color = new THREE.Color(comp.props.color || '#ff5b4d');
    const base = new THREE.Mesh(
      new RoundedBoxGeometry(1.16, 0.1, 0.6, 3, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x15232d, roughness: 0.48, metalness: 0.28 }),
    );
    base.position.y = 0.06;
    g.add(base);
    for (const side of [-1, 1]) this.addPost(g, side * 0.648, 0);
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.07, 0.09, 0.22, 18),
      this.mat('steel'),
    );
    stem.position.set(0, 0.2, 0);
    g.add(stem);
    const domeMat = new THREE.MeshPhysicalMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0,
      transparent: true,
      opacity: 0.62,
      roughness: 0.05,
      metalness: 0,
      transmission: 0.3,
      thickness: 0.2,
      depthWrite: false,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.24, 28, 20), domeMat);
    dome.position.set(0, 0.4, 0);
    dome.scale.y = 1.16;
    g.add(dome);
    const light = new THREE.PointLight(color, 0, 1.2);
    light.position.set(0, 0.45, 0);
    g.add(light);
    return {
      group: g,
      update: (d) => {
        const bright = Math.max(0, Math.min(1.6, (d?.brightness || 0) / 1.2));
        domeMat.emissiveIntensity = bright * 2.4;
        domeMat.opacity = 0.5 + bright * 0.3;
        light.intensity = bright * 0.9;
      },
    };
  }

  makeBjt(comp) {
    const g = new THREE.Group();
    const isPnp = comp.type === 'pnp';
    const base = new THREE.Mesh(
      new RoundedBoxGeometry(1.62, 0.1, 1.34, 3, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x15232d, roughness: 0.48, metalness: 0.28 }),
    );
    base.position.y = 0.06;
    g.add(base);
    for (const t of getTerminals(comp)) this.addPost(g, t.x * S, t.y * S);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1c2429, roughness: 0.42, metalness: 0.18 });
    const body = new THREE.Mesh(new RoundedBoxGeometry(0.64, 0.54, 0.46, 5, 0.08), bodyMat);
    body.position.set(0.08, 0.38, 0);
    body.castShadow = true;
    g.add(body);
    const face = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.2, 0.018),
      new THREE.MeshStandardMaterial({ color: 0x3a484d, roughness: 0.6 }),
    );
    face.position.set(0.08, 0.42, 0.24);
    g.add(face);
    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 14, 10),
      new THREE.MeshStandardMaterial({ color: 0x26343c, emissive: 0x000000, emissiveIntensity: 0 }),
    );
    marker.position.set(0.08, 0.66, 0);
    g.add(marker);
    return {
      group: g,
      update: (d) => {
        marker.material.emissive.set(d?.on ? 0x4fd6ff : 0x000000);
        marker.material.emissiveIntensity = d?.on ? 2.4 : 0;
        marker.material.color.set(d?.on ? 0xa9eaff : 0x26343c);
        bodyMat.emissive.set(d?.on ? 0x0d2b38 : 0x000000);
        bodyMat.emissiveIntensity = d?.on ? 0.4 : 0;
        bodyMat.color.set(isPnp ? 0x2a2220 : 0x1c2429);
      },
    };
  }

  makeMosfet(comp) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(
      new RoundedBoxGeometry(1.62, 0.1, 1.34, 3, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x15232d, roughness: 0.48, metalness: 0.28 }),
    );
    base.position.y = 0.06;
    g.add(base);
    for (const t of getTerminals(comp)) this.addPost(g, t.x * S, t.y * S);
    const tab = new THREE.Mesh(
      new THREE.BoxGeometry(0.58, 0.5, 0.06),
      new THREE.MeshStandardMaterial({ color: 0xaebfc4, roughness: 0.3, metalness: 0.8 }),
    );
    tab.position.set(0.08, 0.42, -0.18);
    g.add(tab);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1b2429, roughness: 0.4, metalness: 0.2 });
    const body = new THREE.Mesh(new RoundedBoxGeometry(0.58, 0.46, 0.3, 4, 0.05), bodyMat);
    body.position.set(0.08, 0.36, 0.02);
    body.castShadow = true;
    g.add(body);
    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.04, 14, 10),
      new THREE.MeshStandardMaterial({ color: 0x26343c, emissive: 0x000000, emissiveIntensity: 0 }),
    );
    marker.position.set(0.08, 0.61, 0);
    g.add(marker);
    return {
      group: g,
      update: (d) => {
        marker.material.emissive.set(d?.on ? 0x52e7b2 : 0x000000);
        marker.material.emissiveIntensity = d?.on ? 2.4 : 0;
        marker.material.color.set(d?.on ? 0xa8f5d6 : 0x26343c);
      },
    };
  }

  makeScr(comp) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(
      new RoundedBoxGeometry(1.62, 0.1, 1.34, 3, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x15232d, roughness: 0.48, metalness: 0.28 }),
    );
    base.position.y = 0.06;
    g.add(base);
    for (const t of getTerminals(comp)) this.addPost(g, t.x * S, t.y * S);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x26222f, roughness: 0.4, metalness: 0.25 });
    const body = new THREE.Mesh(new RoundedBoxGeometry(0.58, 0.46, 0.32, 4, 0.05), bodyMat);
    body.position.set(0.08, 0.36, 0);
    body.castShadow = true;
    g.add(body);
    const tab = new THREE.Mesh(
      new THREE.BoxGeometry(0.54, 0.48, 0.06),
      new THREE.MeshStandardMaterial({ color: 0xaebfc4, roughness: 0.3, metalness: 0.8 }),
    );
    tab.position.set(0.08, 0.4, -0.2);
    g.add(tab);
    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.04, 14, 10),
      new THREE.MeshStandardMaterial({ color: 0x26343c, emissive: 0x000000, emissiveIntensity: 0 }),
    );
    marker.position.set(0.08, 0.62, 0);
    g.add(marker);
    return {
      group: g,
      update: (d) => {
        marker.material.emissive.set(d?.on ? 0xc79cff : 0x000000);
        marker.material.emissiveIntensity = d?.on ? 2.4 : 0;
        marker.material.color.set(d?.on ? 0xe6d4ff : 0x26343c);
      },
    };
  }

  makeBell(comp) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(
      new RoundedBoxGeometry(1.06, 0.16, 0.76, 3, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x17242d, roughness: 0.45, metalness: 0.35 }),
    );
    base.position.y = 0.09;
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);

    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.34, 18), this.mat('brass'));
    stem.position.set(-0.05, 0.32, -0.12);
    stem.castShadow = true;
    g.add(stem);

    const profile = [
      [0.36, 0],
      [0.35, 0.055],
      [0.3, 0.12],
      [0.22, 0.2],
      [0.12, 0.28],
      [0.04, 0.34],
      [0, 0.36],
    ];
    const points = profile.map(([x, y]) => new THREE.Vector2(x, y));
    const gongGeo = new THREE.LatheGeometry(points, 40);
    const gong = new THREE.Mesh(
      gongGeo,
      new THREE.MeshStandardMaterial({ color: 0xd8a845, metalness: 0.9, roughness: 0.25, emissive: 0x1b1004 }),
    );
    gong.position.set(0, 0.47, 0);
    gong.castShadow = true;
    g.add(gong);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.355, 0.022, 8, 40), this.mat('brass'));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.47;
    g.add(rim);

    const clapperPivot = new THREE.Group();
    clapperPivot.position.set(0.0, 0.49, 0.16);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 0.38), this.mat('steel'));
    arm.position.z = -0.18;
    clapperPivot.add(arm);
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.07, 18, 14),
      new THREE.MeshStandardMaterial({ color: 0xe0d6b7, metalness: 0.5, roughness: 0.35 }),
    );
    ball.position.z = -0.36;
    clapperPivot.add(ball);
    g.add(clapperPivot);

    const magnet = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.08, 0.22, 18),
      new THREE.MeshStandardMaterial({ color: 0x9a5a32, metalness: 0.4, roughness: 0.5 }),
    );
    magnet.rotation.z = Math.PI / 2;
    magnet.position.set(0, 0.26, 0.05);
    g.add(magnet);

    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.065, 0.16, 16), this.mat('brass'));
      post.position.set(side * 0.696, 0.12, 0);
      post.castShadow = true;
      g.add(post);
    }

    const waves = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.45 + i * 0.16, 0.008, 6, 48),
        new THREE.MeshBasicMaterial({ color: 0xffce72, transparent: true, opacity: 0, depthWrite: false }),
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.72;
      waves.add(ring);
    }
    g.add(waves);

    return {
      group: g,
      update: (d, time = 0) => {
        const ringing = !!d?.ringing;
        if (ringing) {
          clapperPivot.rotation.x = Math.sin(time * 13.5) * 0.3;
          clapperPivot.rotation.z = Math.sin(time * 7.2) * 0.04;
        } else {
          clapperPivot.rotation.x += (0 - clapperPivot.rotation.x) * 0.15;
          clapperPivot.rotation.z *= 0.9;
        }
        waves.children.forEach((ring, i) => {
          const phase = (time * 0.45 + i * 0.33) % 1;
          ring.scale.setScalar(0.65 + phase * 1.4);
          ring.material.opacity = ringing ? Math.max(0, 0.4 * (1 - phase)) : 0;
        });
      },
    };
  }

  makeBatteryTopTexture() {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, 512, 256);
    ctx.fillStyle = 'rgba(10,18,24,.04)';
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = '#e8d6a8';
    ctx.font = '700 74px "Segoe UI", sans-serif';
    ctx.fillText('6V', 38, 118);
    ctx.fillStyle = '#6fd9cd';
    ctx.font = '600 28px "Segoe UI", sans-serif';
    ctx.fillText('DC POWER', 40, 168);
    ctx.fillStyle = 'rgba(232,214,168,.55)';
    ctx.font = '22px "Segoe UI", sans-serif';
    ctx.fillText('VOLT LAB · 01', 40, 215);
    ctx.strokeStyle = 'rgba(111,217,205,.4)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(345, 55);
    ctx.lineTo(462, 55);
    ctx.lineTo(462, 172);
    ctx.stroke();
    return new THREE.CanvasTexture(c);
  }

  makeMeterFace(letter, range) {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d');
    const accent = letter === 'A' ? '#4da8cb' : '#8474dc';
    ctx.fillStyle = '#efe8d7';
    ctx.fillRect(0, 0, 512, 512);
    const grad = ctx.createRadialGradient(256, 240, 20, 256, 256, 300);
    grad.addColorStop(0, '#fffdf5');
    grad.addColorStop(1, '#d9d0bb');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = '#25313a';
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, 498, 498);
    ctx.fillStyle = accent;
    ctx.font = '700 132px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(letter, 256, 208);
    ctx.fillStyle = '#3b4a54';
    ctx.font = '600 26px "Segoe UI", sans-serif';
    ctx.fillText(letter === 'A' ? 'AMMETER  ·  DC' : 'VOLTMETER  ·  DC', 256, 255);
    ctx.font = '600 24px "Segoe UI", sans-serif';
    ctx.fillText('0', 110, 328);
    ctx.fillText(String(range), 402, 328);
    ctx.font = '600 20px "Segoe UI", sans-serif';
    ctx.fillText(String(range / 2), 256, 305);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(256, 420, 155, Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * 1.12 + (i / 10) * Math.PI * 0.76;
      const r1 = 138;
      const r2 = i % 5 === 0 ? 112 : 124;
      ctx.beginPath();
      ctx.moveTo(256 + Math.cos(a) * r1, 420 + Math.sin(a) * r1);
      ctx.lineTo(256 + Math.cos(a) * r2, 420 + Math.sin(a) * r2);
      ctx.strokeStyle = '#3c4c56';
      ctx.lineWidth = i % 5 === 0 ? 5 : 2.5;
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(50,61,70,.55)';
    ctx.font = '18px "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('VOLT LAB', 34, 476);
    ctx.textAlign = 'right';
    ctx.fillText('CLASS 0.5', 478, 476);
    return new THREE.CanvasTexture(c);
  }

  makeGlowTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const ctx = c.getContext('2d');
    const grd = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    grd.addColorStop(0, 'rgba(255,241,185,1)');
    grd.addColorStop(0.18, 'rgba(255,214,105,.72)');
    grd.addColorStop(0.46, 'rgba(255,174,57,.24)');
    grd.addColorStop(1, 'rgba(255,174,57,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, 256, 256);
    return new THREE.CanvasTexture(c);
  }

  makeTextTexture(text, color = '#f4ead3', bg = 'rgba(8,16,22,.8)', w = 512, h = 128) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    if (bg) {
      ctx.fillStyle = bg;
      roundRect(ctx, 2, 2, w - 4, h - 4, 22);
      ctx.fill();
    }
    ctx.fillStyle = color;
    ctx.font = '600 52px "Microsoft YaHei", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 2);
    return new THREE.CanvasTexture(c);
  }

  makeTextSprite(text, color = '#f4ead3', size = 64) {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = color;
    ctx.font = `700 ${size}px "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 64, 66);
    const tex = new THREE.CanvasTexture(c);
    return new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  }

  makeLabel(comp) {
    const def = TYPES[comp.type];
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, 512, 128);
    ctx.fillStyle = 'rgba(7,15,21,.86)';
    roundRect(ctx, 6, 24, 500, 80, 32);
    ctx.fill();
    ctx.strokeStyle = 'rgba(112,216,206,.45)';
    ctx.lineWidth = 2;
    roundRect(ctx, 6, 24, 500, 80, 32);
    ctx.stroke();
    ctx.fillStyle = '#70d8ce';
    ctx.beginPath();
    ctx.arc(50, 64, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f1e9d7';
    ctx.font = '600 38px "Microsoft YaHei", "Segoe UI", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(def.label, 78, 66);
    ctx.fillStyle = 'rgba(112,216,206,.7)';
    ctx.font = '600 19px "Segoe UI", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(def.en, 484, 66);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.96 }),
    );
    sprite.scale.set(1.68, 0.42, 1);
    sprite.userData.isLabel = true;
    return sprite;
  }

  setSimulation(sim) {
    this.sim = sim;
    if (!this.ready) return;
    this.applySimulation(sim);
  }

  applySimulation(sim, time = 0) {
    if (!sim) return;
    for (const [id, model] of this.models) {
      model.update?.(sim.byId[id], time);
    }
    this.updateCurrentDots(time);
  }

  setSelected(selection) {
    this.selected = selection;
    if (!this.ready) return;
    if (!selection || selection.kind !== 'component' || !this.state) {
      this.selectionRing.visible = false;
      return;
    }
    const comp = this.state.components.find((c) => c.id === selection.id);
    if (!comp) {
      this.selectionRing.visible = false;
      return;
    }
    const b = componentBounds(comp);
    const rx = Math.max(0.55, (b.w * S) / 2 + 0.12);
    const rz = Math.max(0.45, (b.h * S) / 2 + 0.12);
    this.selectionRing.position.set(this.toX(comp.x), BOARD_Y + 0.012, this.toZ(comp.y));
    this.selectionRingBase.set(rx / 0.5, rz / 0.5, 1);
    this.selectionRing.scale.copy(this.selectionRingBase);
    this.selectionRing.visible = true;
  }

  setLabelsVisible(visible) {
    this.labelsVisible = visible;
    this.labelGroup.visible = visible;
  }

  resetCamera() {
    this.camera.position.set(9.15, 9.55, 11.55);
    this.controls.target.set(0, 0.18, 0);
    this.controls.update();
  }

  focusSelected() {
    if (!this.selected || this.selected.kind !== 'component' || !this.state) {
      this.resetCamera();
      return;
    }
    const comp = this.state.components.find((c) => c.id === this.selected.id);
    if (!comp) return;
    const p = new THREE.Vector3(this.toX(comp.x), 0.4, this.toZ(comp.y));
    this.controls.target.lerp(p, 0.75);
    this.controls.update();
  }

  pick(clientX, clientY) {
    if (!this.ready) return null;
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.componentGroup.children, true);
    for (const hit of hits) {
      let obj = hit.object;
      while (obj && !obj.userData.compId) obj = obj.parent;
      if (obj?.userData.compId) return obj.userData.compId;
    }
    return null;
  }

  resize() {
    if (!this.renderer) return;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  show() {
    this.active = true;
    this.resize();
    this.renderLoop();
  }

  hide() {
    this.active = false;
    cancelAnimationFrame(this.raf);
  }

  renderLoop() {
    if (!this.active || !this.ready) return;
    cancelAnimationFrame(this.raf);
    const animate = () => {
      this.raf = requestAnimationFrame(animate);
      if (!this.active) return;
      const dt = Math.min(this.clock.getDelta(), 0.05);
      const t = this.clock.elapsedTime;
      this.controls.update();
      if (this.sim) this.applySimulation(this.sim, t);
      if (this.selectionRing.visible) {
        const pulse = 1 + Math.sin(t * 3.2) * 0.025;
        this.selectionRing.scale.set(this.selectionRingBase.x * pulse, this.selectionRingBase.y * pulse, 1);
        this.selectionRing.material.opacity = 0.65 + Math.sin(t * 3.2) * 0.2;
      }
      if (this.dust) {
        this.dust.rotation.y += dt * 0.008;
        this.dust.position.y = Math.sin(t * 0.16) * 0.08;
      }
      this.renderer.render(this.scene, this.camera);
    };
    animate();
  }

  toX(x) {
    return (x / 1000 - 0.5) * WORLD_W;
  }

  toZ(y) {
    return (y / 620 - 0.5) * WORLD_H;
  }

  addPost(g, x, z, material = 'brass') {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.065, 0.16, 16), this.mat(material));
    post.position.set(x, 0.12, z);
    post.castShadow = true;
    g.add(post);
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.068, 0.04, 16),
      new THREE.MeshStandardMaterial({ color: 0x2a3740, metalness: 0.55, roughness: 0.32 }),
    );
    cap.position.set(x, 0.205, z);
    g.add(cap);
    return post;
  }

  mat(name) {
    if (!this._mats) this._mats = {};
    if (this._mats[name]) return this._mats[name];
    const defs = {
      brass: { color: 0xd5a64b, metalness: 0.86, roughness: 0.26 },
      copper: { color: 0xb86b3c, metalness: 0.8, roughness: 0.3 },
      steel: { color: 0xaeb9bd, metalness: 0.9, roughness: 0.22 },
      darkMetal: { color: 0x2c353a, metalness: 0.75, roughness: 0.38 },
    };
    this._mats[name] = new THREE.MeshStandardMaterial(defs[name] || defs.steel);
    this._mats[name].userData.shared = true;
    return this._mats[name];
  }

  disposeGroup(group) {
    if (!group) return;
    const trash = [];
    group.traverse((obj) => {
      if (obj.geometry) trash.push(obj.geometry);
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (!mat.userData?.shared) trash.push(mat);
        }
      }
      if (obj.material?.map) trash.push(obj.material.map);
    });
    group.clear();
    for (const item of new Set(trash)) {
      try {
        if (item?.isTexture) item.dispose();
        else item?.dispose?.();
      } catch (_) {}
    }
  }
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
