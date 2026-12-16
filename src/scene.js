// The Post Fiat mark, built from one gold block per ledger in the last hour.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, InstancedMesh, InstancedBufferAttribute, MeshStandardMaterial,
  MeshBasicMaterial, Mesh, PlaneGeometry, Color, Vector2, Vector3, Quaternion, Matrix4, Raycaster, Plane,
  PMREMGenerator, ACESFilmicToneMapping, DynamicDrawUsage, WebGLRenderTarget, HalfFloatType, DirectionalLight,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const MAX = 2400, HALF = 0.1, ROWS = 5, CELL = (2 * HALF) / ROWS, DEPTH = 0.105;
const Z = new Vector3(0, 0, 1);

// The official mark: "M40 40 160 160 m0-120 L40 160" plus a bar from 40,160 to 160,160, stroke 20, round caps.
const STROKES = [[-0.6, 0.6, 0.6, -0.6], [0.6, 0.6, -0.6, -0.6], [-0.6, -0.6, 0.6, -0.6]].map(([ax, ay, bx, by]) => {
  const len = Math.hypot(bx - ax, by - ay);
  return { ax, ay, len, dx: (bx - ax) / len, dy: (by - ay) / len, angle: Math.atan2(by - ay, bx - ax) };
});
function distTo(s, x, y) {
  const t = Math.max(0, Math.min(s.len, (x - s.ax) * s.dx + (y - s.ay) * s.dy));
  return Math.hypot(x - s.ax - t * s.dx, y - s.ay - t * s.dy);
}
function slotsAt(step) {
  const out = [];
  STROKES.forEach((s, si) => {
    const half = Math.ceil((s.len / 2 + HALF) / step);
    for (let r = 0; r < ROWS; r++) {
      const o = (r - (ROWS - 1) / 2) * CELL, reach = s.len / 2 + Math.sqrt(HALF * HALF - o * o) - step * 0.35;
      for (let k = -half; k <= half; k++) {
        // The second diagonal is laid outward from the crossing, so it butts up against the first.
        const c = si === 1 ? (k + 0.5) * step + (k < 0 ? -HALF : HALF) : k * step;
        if (Math.abs(c) > reach) continue;
        const t = s.len / 2 + c, x = s.ax + s.dx * t - s.dy * o, y = s.ay + s.dy * t + s.dx * o;
        if (si === 2 && STROKES.slice(0, 2).some((q) => distTo(q, x, y) < HALF + step * 0.3)) continue;
        for (const z of [-DEPTH / 2, DEPTH / 2]) out.push({ x, y, z, angle: s.angle });
      }
    }
  });
  return out;
}
function slotsFor(n) {
  let step = 0.06, s = slotsAt(step);
  while (s.length < n && step > 0.012) s = slotsAt((step -= 0.0002));
  // Any spare places come out of the back, behind the crossing, where they can't be seen.
  const hidden = (a) => (a.z > 0 ? 9 : 0) + Math.hypot(a.x, a.y);
  return s.sort((a, b) => hidden(b) - hidden(a));
}

function studio(renderer) {
  const env = new Scene();
  const light = (w, h, x, y, z, color, power) => {
    const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ color: new Color(color).multiplyScalar(power), side: 2 }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); env.add(m);
  };
  light(7, 1.1, 0, 6, 3, '#fff1d6', 16);
  light(1.1, 8, -6, 1, 3, '#ffd28a', 9);
  light(0.6, 8, 6, 0, 2, '#ffffff', 12);
  light(9, 0.5, 0, -5, 4, '#ff9a2e', 5);
  light(16, 7, 3, 4, 9, '#ffdfa6', 1.15);
  light(16, 5, -2, -4, 9, '#ffb65c', 0.5);
  light(10, 10, 0, 0, -9, '#2a1a08', 1);
  const gen = new PMREMGenerator(renderer), map = gen.fromScene(env, 0.015).texture;
  gen.dispose();
  return map;
}

export function start(canvas, { total = 1190, missed = 0, still = false } = {}) {
  const renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new Scene(), bg = new Color('#08090b');
  scene.background = bg;
  scene.environment = studio(renderer);
  const key = new DirectionalLight('#ffe2b0', 1.6); key.position.set(2, 3, 5); scene.add(key);
  const camera = new PerspectiveCamera(30, 1, 0.1, 60);
  const group = new Group(); scene.add(group);

  const mat = new MeshStandardMaterial({ color: '#ffffff', metalness: 1, roughness: 0.24 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float glow;\nvarying float vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.5, 0.1) * vGlow;');
  };
  const geo = new RoundedBoxGeometry(CELL * 0.88, CELL * 0.88, DEPTH * 0.95, 2, 0.0045);
  const glow = new InstancedBufferAttribute(new Float32Array(MAX), 1); glow.setUsage(DynamicDrawUsage);
  geo.setAttribute('glow', glow);
  const mesh = new InstancedMesh(geo, mat, MAX);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage); mesh.frustumCulled = false;
  group.add(mesh);

  const rand = (a, b) => a + Math.random() * (b - a);
  const blocks = Array.from({ length: MAX }, (_, i) => {
    const a = rand(0, Math.PI * 2), r = rand(1.6, 5.5);
    return {
      p: new Vector3(Math.cos(a) * r, rand(-0.9, 0.9) * (r * 0.35), Math.sin(a) * r - 1), v: new Vector3(), h: new Vector3(), q: new Quaternion(),
      out: new Vector3(rand(-1, 1), rand(-1.2, 0.8), rand(-1.2, 0.6)), axis: new Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize(),
      spin: rand(0.5, 2.2), wait: 0, heat: 0, flying: false, phase: rand(0, 6.28),
    };
  });
  let count = 0;
  const gold = new Color(), red = new Color('#8f1710');
  function setRecord(n, miss) {
    count = Math.min(n, MAX);
    const slots = slotsFor(Math.max(count, 1000)).slice(0, Math.max(count, 1000));
    for (let i = slots.length - 1; i > 0; i--) { const j = (i * 7919 + 13) % (i + 1); [slots[i], slots[j]] = [slots[j], slots[i]]; }
    for (let i = 0; i < count; i++) {
      const s = slots[i % slots.length], b = blocks[i];
      b.h.set(s.x, s.y, s.z); b.q.setFromAxisAngle(Z, s.angle);
      b.wait = b.wait || 0.35 + (s.x + 0.7) * 0.75 + (0.7 - s.y) * 0.45 + ((i * 37) % 100) / 160;
      gold.setHSL(0.102 + (((i * 53) % 100) / 100 - 0.5) * 0.016, 0.95, 0.53 + (((i * 31) % 100) / 100 - 0.5) * 0.1);
      mesh.setColorAt(i, i >= count - miss ? red : gold);
    }
    mesh.count = count; mesh.instanceColor.needsUpdate = true;
    if (still) draw(0);
  }

  const target = new WebGLRenderTarget(2, 2, { type: HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new Vector2(2, 2), 0.26, 0.5, 1.05);
  composer.addPass(bloom); composer.addPass(new OutputPass());

  let wide = true, w = 0, h = 0;
  function resize() {
    w = canvas.clientWidth; h = canvas.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
    composer.setPixelRatio(dpr); composer.setSize(w, h);
    camera.aspect = w / h; wide = w / h > 1.05;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    camera.position.z = wide ? Math.max(1.04 / tan, 1.65 / (tan * camera.aspect)) : Math.max(1.3 / tan, 0.88 / (tan * camera.aspect));
    const halfH = tan * camera.position.z, halfW = halfH * camera.aspect;
    group.position.set(wide ? halfW * 0.43 : 0, wide ? halfH * 0.06 : halfH * 0.36, 0);
    camera.updateProjectionMatrix();
    if (still) draw(0);
  }

  // The pointer pushes blocks apart; dragging turns the mark.
  const ray = new Raycaster(), ndc = new Vector2(9, 9), hit = new Vector3(), plane = new Plane(), inv = new Matrix4();
  let over = false, drag = null, yaw = 0, yawV = 0, tiltX = 0, tiltY = 0;
  if (!still) {
    addEventListener('pointermove', (e) => {
      ndc.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2); over = true;
      if (drag !== null) { yawV = (e.clientX - drag) * 0.009; yaw += yawV; drag = e.clientX; }
    }, { passive: true });
    addEventListener('pointerdown', (e) => { if (!e.target.closest('a,button,code,p')) { drag = e.clientX; yawV = 0; } });
    for (const n of ['pointerup', 'pointercancel']) addEventListener(n, (e) => { drag = null; if (e.pointerType === 'touch') over = false; });
    document.documentElement.addEventListener('pointerleave', () => { over = false; });
  }

  const waves = [], m4 = new Matrix4(), qt = new Quaternion(), one = new Vector3(1, 1, 1), goal = new Vector3(), tmp = new Vector3();
  let time = 0, nextLedger = 5.5;
  function draw(dt) {
    time += dt;
    const scroll = Math.min(1.4, scrollY / innerHeight), loose = still ? 0 : scroll * scroll * 2.6;
    if (drag === null) { yaw += yawV; yawV *= 0.95; yaw -= Math.sin(yaw) * 0.012; }
    const k = 1 - Math.exp(-dt * 4);
    tiltX += ((over ? -ndc.y * 0.16 : 0) - tiltX) * k; tiltY += ((over ? ndc.x * 0.28 : 0) - tiltY) * k;
    group.rotation.set(0.06 + tiltX, still ? -0.42 : -0.12 + Math.sin(time * 0.38) * 0.4 + tiltY + yaw, 0);
    group.updateMatrixWorld();

    let px = 99, py = 99;
    if (over && drag === null) {
      ray.setFromCamera(ndc, camera);
      plane.setFromNormalAndCoplanarPoint(tmp.copy(Z).transformDirection(group.matrixWorld), group.position);
      if (ray.ray.intersectPlane(plane, hit)) { hit.applyMatrix4(inv.copy(group.matrixWorld).invert()); px = hit.x; py = hit.y; }
    }
    // Blocks arrive at the network's average pace: one hour divided by the ledgers in it.
    if (!still && time > nextLedger && count) {
      nextLedger = time + 3600 / count;
      const b = blocks[Math.floor(Math.random() * count)], a = rand(0, 6.28);
      b.p.set(Math.cos(a) * 2.6, Math.sin(a) * 1.8, rand(1, 2.4)); b.v.set(0, 0, 0); b.heat = 5; b.flying = true;
    }
    while (waves.length && time - waves[0].t > 2) waves.shift();

    for (let i = 0; i < count; i++) {
      const b = blocks[i];
      if (still) { b.p.copy(b.h); m4.compose(b.p, b.q, one); mesh.setMatrixAt(i, m4); glow.array[i] = 0; continue; }
      if (time < b.wait) {
        const c = Math.cos(dt * 0.5), s = Math.sin(dt * 0.5), x = b.p.x, z = b.p.z;
        b.p.x = x * c - z * s; b.p.z = x * s + z * c;
      } else {
        goal.copy(b.h).addScaledVector(b.out, loose);
        const dx = b.h.x - px, dy = b.h.y - py, d = Math.hypot(dx, dy);
        if (d < 0.34) {
          const f = (1 - d / 0.34) ** 2;
          goal.x += (dx / (d + 0.02)) * f * 0.24 + b.out.x * f * 0.1; goal.y += (dy / (d + 0.02)) * f * 0.24 + b.out.y * f * 0.1; goal.z += f * (0.2 + b.out.z * 0.25);
        }
        const stiff = b.flying ? 16 : 34, damp = b.flying ? 7.2 : 9.5;
        b.v.addScaledVector(tmp.subVectors(goal, b.p), stiff * dt).multiplyScalar(Math.exp(-damp * dt));
        b.p.addScaledVector(b.v, dt);
      }
      const away = b.p.distanceTo(b.h);
      if (b.flying && away < 0.03) { b.flying = false; waves.push({ x: b.h.x, y: b.h.y, t: time }); }
      if (!b.flying) b.heat *= Math.exp(-dt * 1.6);
      let g = b.heat;
      for (const wv of waves) {
        const age = time - wv.t, edge = Math.hypot(b.h.x - wv.x, b.h.y - wv.y) - age * 1.15;
        g += Math.exp(-edge * edge * 260) * 0.75 * Math.max(0, 1 - age / 1.8);
      }
      glow.array[i] = g;
      qt.setFromAxisAngle(b.axis, time * b.spin + b.phase);
      qt.slerp(b.q, 1 - Math.min(1, away * 1.8));
      m4.compose(b.p, qt, one); mesh.setMatrixAt(i, m4);
    }
    mesh.instanceMatrix.needsUpdate = true; glow.needsUpdate = true;
    composer.render();
  }

  setRecord(total, missed); resize(); addEventListener('resize', resize);
  if (!still) {
    let last = performance.now();
    const tick = (now) => { const dt = Math.min(0.033, (now - last) / 1000); last = now; if (!document.hidden) draw(dt); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }
  return { setRecord };
}
