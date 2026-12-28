/**
 * catch.js
 * Ultra-minimalist 3D Egg Catch minigame sharing Egg Stack's ceramic eggs,
 * studio lighting, and Three.js renderer setup.
 *
 * Fixed side camera, left/right basket, falling Easter eggs / gold / carrots / rotten eggs.
 */

import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.169.0/build/three.module.js';
import { AudioManager } from './audioManager.js';

const canvas = document.getElementById('game');
const bgEl = document.getElementById('bg');
const scoreEl = document.getElementById('score');
const livesEl = document.getElementById('lives');
const comboEl = document.getElementById('combo');
const popupsEl = document.getElementById('popups');
const overlayEl = document.getElementById('overlay');
const titleEl = document.getElementById('title');
const bestEl = document.getElementById('best');
const hintEl = document.getElementById('hint');
const backLinkEl = document.getElementById('back-link');

if (backLinkEl && document.referrer) {
  try {
    const refPath = new URL(document.referrer).pathname;
    if (refPath.endsWith('/index.html') || refPath.endsWith('/')) {
      backLinkEl.setAttribute('href', './index.html');
    }
  } catch {
    // Keep default ./tracker.html
  }
}

const BEST_KEY = 'et_egg_catch_best';
const EGG_R = 0.78;
const EGG_H = 1.86;
const MAX_LIVES = 3;
const BASKET_Y = 0.92;
const CATCH_Y = 1.18;
const SPAWN_Y = 7.15;
const GROUND_Y = 0;
const GROUND_HIT_Y = 0.52;
const BASKET_RIM = 1.34;
const CATCH_R_BASE = 0.9;

const audio = new AudioManager();
audio.autoResume();

backLinkEl?.addEventListener('click', () => {
  audio.saveMusicPosition();
  audio.playSfx('click');
});

const sfxCatch = Array.from({ length: 3 }, () => {
  const a = new Audio('./assets/audio/sfx/click.wav');
  a.volume = 0.36;
  return a;
});
const sfxGold = Array.from({ length: 2 }, () => {
  const a = new Audio('./assets/audio/sfx/arrive.wav');
  a.volume = 0.42;
  return a;
});
let sfxIdx = 0;
let audioCtx = null;

function ensureAudioCtx() {
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}

function playWav(pool, rate) {
  if (audio.sfxMuted) return;
  const a = pool[sfxIdx % pool.length];
  sfxIdx += 1;
  try {
    a.currentTime = 0;
    a.playbackRate = rate;
    const p = a.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {
    // Ignore autoplay restrictions
  }
}

function playTone({ freq, dur = 0.12, type = 'sine', gain = 0.07, slide = 0, delay = 0 }) {
  if (audio.sfxMuted) return;
  const ctx = ensureAudioCtx();
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t0 + dur);
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(amp);
  amp.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function playCatchSfx(kind, comboCount) {
  if (kind === 'gold') {
    playWav(sfxGold, 1.08);
    playTone({ freq: 660, dur: 0.16, type: 'triangle', gain: 0.06, slide: 220 });
    playTone({ freq: 990, dur: 0.18, type: 'sine', gain: 0.045, delay: 0.05 });
  } else if (kind === 'carrot') {
    playWav(sfxCatch, 1.18);
    playTone({ freq: 420, dur: 0.14, type: 'triangle', gain: 0.055, slide: 80 });
  } else if (kind === 'bad') {
    playWav(sfxCatch, 0.62);
    playTone({ freq: 180, dur: 0.22, type: 'sawtooth', gain: 0.04, slide: -70 });
  } else {
    playWav(sfxCatch, Math.min(1.7, 0.92 + comboCount * 0.06));
    playTone({ freq: 520 + comboCount * 18, dur: 0.1, type: 'sine', gain: 0.05, slide: 90 });
  }
}

function damp(current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function rand(a, b) {
  return a + Math.random() * (b - a);
}

// ---------- Three.js Scene Setup (matches Egg Stack studio look) ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 80);
const CAM_POS = new THREE.Vector3(13.7, 4.25, 1.85);
const CAM_LOOK = new THREE.Vector3(0, 1.92, 0);
const camRight = new THREE.Vector3(1, 0, 0);
const camDepth = new THREE.Vector3(0, 0, 1);
let basketBaseScale = 0.82;

function isPortraitView() {
  return window.innerWidth / Math.max(1, window.innerHeight) < 0.78;
}

function refreshCameraBasis() {
  camera.position.copy(CAM_POS);
  camera.lookAt(CAM_LOOK);
  camera.updateMatrixWorld();
  camRight.setFromMatrixColumn(camera.matrixWorld, 0);
  camRight.y = 0;
  if (camRight.lengthSq() < 1e-6) camRight.set(1, 0, 0);
  camRight.normalize();
  camDepth.crossVectors(new THREE.Vector3(0, 1, 0), camRight).normalize();
}

function updateCameraProjection() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const aspect = w / Math.max(1, h);
  renderer.setSize(w, h, false);
  camera.aspect = aspect;
  if (aspect < 0.78) {
    // Wider FOV and a modest pull-back keep the basket readable while
    // opening a full-width left/right track on portrait phones.
    camera.fov = 64;
    CAM_POS.set(17.6, 4.9, 2.15);
    CAM_LOOK.set(0, 2.05, 0);
    basketBaseScale = 0.74;
  } else {
    camera.fov = 36;
    CAM_POS.set(13.7, 4.25, 1.85);
    CAM_LOOK.set(0, 1.92, 0);
    basketBaseScale = 0.82;
  }
  camera.updateProjectionMatrix();
  refreshCameraBasis();
}

window.addEventListener('resize', () => {
  updateCameraProjection();
  refreshPlayfieldMetrics();
});
updateCameraProjection();

scene.add(new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 1.08));

const keyLight = new THREE.DirectionalLight(0xfffaf2, 1.32);
keyLight.position.set(-7, 16, 10);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
keyLight.shadow.camera.near = 1;
keyLight.shadow.camera.far = 65;
keyLight.shadow.camera.left = -12;
keyLight.shadow.camera.right = 12;
keyLight.shadow.camera.top = 14;
keyLight.shadow.camera.bottom = -8;
keyLight.shadow.bias = -0.0005;
keyLight.shadow.radius = 4;
scene.add(keyLight);
scene.add(keyLight.target);
keyLight.target.position.set(0, 1.2, 0);

const rimLight = new THREE.DirectionalLight(0xe0f2fe, 0.45);
rimLight.position.set(10, 6, -8);
scene.add(rimLight);

const ground = new THREE.Mesh(
  new THREE.CircleGeometry(18, 64),
  new THREE.MeshStandardMaterial({ color: 0xf4efe6, roughness: 0.86, metalness: 0 })
);
ground.rotation.x = -Math.PI * 0.5;
ground.position.y = GROUND_Y;
ground.receiveShadow = true;
scene.add(ground);

const groundRing = new THREE.Mesh(
  new THREE.RingGeometry(6.4, 6.55, 64),
  new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.28, depthWrite: false })
);
groundRing.rotation.x = -Math.PI * 0.5;
groundRing.position.y = 0.012;
scene.add(groundRing);

// ---------- Visual Egg Geometry (same ceramic lathe as Egg Stack) ----------
function createEggGeometry() {
  const halfH = EGG_H * 0.5;
  const pts = [
    new THREE.Vector2(0.001, -halfH),
    new THREE.Vector2(0.42, -halfH),
    new THREE.Vector2(0.50, -halfH + 0.05),
    new THREE.Vector2(0.66, -halfH + 0.34),
    new THREE.Vector2(0.76, -halfH + 0.62),
    new THREE.Vector2(EGG_R, -halfH + 0.84),
    new THREE.Vector2(0.75, -halfH + 1.08),
    new THREE.Vector2(0.64, -halfH + 1.40),
    new THREE.Vector2(0.51, -halfH + 1.66),
    new THREE.Vector2(0.36, halfH - 0.06),
    new THREE.Vector2(0.18, halfH - 0.01),
    new THREE.Vector2(0.001, halfH)
  ];

  const curve = new THREE.SplineCurve(pts.slice(1, -1));
  const smooth = [pts[0]];
  for (const p of curve.getPoints(44)) {
    smooth.push(new THREE.Vector2(Math.max(0.001, p.x), Math.max(-halfH, Math.min(halfH, p.y))));
  }
  smooth.push(pts[pts.length - 1]);

  const geo = new THREE.LatheGeometry(smooth, 56);
  geo.computeVertexNormals();
  return geo;
}

const eggGeometry = createEggGeometry();
eggGeometry.scale(0.62, 0.62, 0.62);

function createEggTexture(hue, pattern) {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');

  g.fillStyle = `hsl(${hue}, 60%, 79%)`;
  g.fillRect(0, 0, w, h);

  const shade = g.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(255, 255, 255, 0.25)');
  shade.addColorStop(0.55, 'rgba(255, 255, 255, 0)');
  shade.addColorStop(1, 'rgba(0, 0, 0, 0.08)');
  g.fillStyle = shade;
  g.fillRect(0, 0, w, h);

  g.strokeStyle = 'rgba(255, 255, 255, 0.62)';
  g.fillStyle = 'rgba(255, 255, 255, 0.58)';
  g.lineCap = 'round';
  g.lineJoin = 'round';

  if (pattern === 0) {
    g.fillRect(0, h * 0.49, w, h * 0.065);
  } else if (pattern === 1) {
    const count = 8;
    for (let i = 0; i < count; i += 1) {
      const cx = (i + 0.5) * (w / count);
      const cy = i % 2 === 0 ? h * 0.46 : h * 0.59;
      g.beginPath();
      g.arc(cx, cy, 13, 0, Math.PI * 2);
      g.fill();
    }
  } else if (pattern === 2) {
    g.lineWidth = 10;
    const steps = 16;
    g.beginPath();
    for (let i = 0; i <= steps; i += 1) {
      const x = (i / steps) * w;
      const y = i % 2 === 0 ? h * 0.46 : h * 0.59;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  } else if (pattern === 3) {
    g.fillRect(0, h * 0.44, w, h * 0.032);
    g.fillRect(0, h * 0.55, w, h * 0.032);
  } else if (pattern === 4) {
    g.lineWidth = 9;
    g.beginPath();
    for (let x = 0; x <= w; x += 6) {
      const y = h * 0.52 + Math.sin((x / w) * Math.PI * 8) * 14;
      if (x === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

function createGoldTexture() {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#fff4c2');
  grad.addColorStop(0.45, '#ffd24a');
  grad.addColorStop(1, '#f0b429');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(255, 255, 255, 0.38)';
  g.fillRect(0, h * 0.48, w, h * 0.05);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

function createBadTexture() {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#6d5a3c';
  g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(74, 92, 42, 0.5)';
  for (let i = 0; i < 18; i += 1) {
    g.beginPath();
    g.ellipse(rand(0, w), rand(0, h), rand(10, 28), rand(8, 18), rand(0, 3), 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = 'rgba(28, 24, 20, 0.78)';
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(40, 70);
  g.lineTo(120, 118);
  g.lineTo(96, 168);
  g.lineTo(188, 150);
  g.stroke();
  g.beginPath();
  g.moveTo(300, 50);
  g.lineTo(348, 110);
  g.lineTo(410, 92);
  g.lineTo(455, 160);
  g.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

const goldTexture = createGoldTexture();
const badTexture = createBadTexture();

function makeEggVisual(kind, hue, pattern) {
  let material;
  let texture = null;
  if (kind === 'gold') {
    material = new THREE.MeshPhysicalMaterial({
      map: goldTexture,
      color: 0xffe082,
      roughness: 0.26,
      metalness: 0.18,
      clearcoat: 0.92,
      clearcoatRoughness: 0.1,
      emissive: 0xffc107,
      emissiveIntensity: 0.26
    });
  } else if (kind === 'bad') {
    material = new THREE.MeshPhysicalMaterial({
      map: badTexture,
      roughness: 0.78,
      metalness: 0,
      clearcoat: 0.04,
      clearcoatRoughness: 0.7
    });
  } else {
    texture = createEggTexture(hue, pattern);
    material = new THREE.MeshPhysicalMaterial({
      map: texture,
      roughness: 0.44,
      metalness: 0,
      clearcoat: 0.16,
      clearcoatRoughness: 0.35
    });
  }
  const mesh = new THREE.Mesh(eggGeometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, material, texture };
}

function makeCarrotVisual() {
  const group = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.ConeGeometry(0.28, 1.18, 18),
    new THREE.MeshPhysicalMaterial({
      color: 0xf08a2a,
      roughness: 0.48,
      metalness: 0,
      clearcoat: 0.12,
      clearcoatRoughness: 0.4
    })
  );
  body.rotation.x = Math.PI;
  body.position.y = -0.08;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const leafMat = new THREE.MeshStandardMaterial({ color: 0x6fbf4a, roughness: 0.62, metalness: 0 });
  for (let i = 0; i < 3; i += 1) {
    const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.42, 8), leafMat);
    leaf.position.set(Math.sin(i * 2.1) * 0.08, 0.62, Math.cos(i * 2.1) * 0.08);
    leaf.rotation.z = (i - 1) * 0.38;
    leaf.castShadow = true;
    group.add(leaf);
  }
  return { mesh: group, material: body.material, texture: null, extras: [leafMat] };
}

function makeBasket() {
  const group = new THREE.Group();
  const weave = new THREE.MeshStandardMaterial({ color: 0xe8c48a, roughness: 0.7, metalness: 0 });
  const weaveDark = new THREE.MeshStandardMaterial({ color: 0xd4a86a, roughness: 0.74, metalness: 0 });
  const cream = new THREE.MeshStandardMaterial({ color: 0xf7f3ec, roughness: 0.72, metalness: 0 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0 });

  const body = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 0.92, 1.05, 28, 1, true), weave);
  body.position.y = 0.52;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const inner = new THREE.Mesh(
    new THREE.CylinderGeometry(1.08, 0.84, 0.92, 28, 1, true),
    new THREE.MeshStandardMaterial({ color: 0xc99558, roughness: 0.8, metalness: 0, side: THREE.BackSide })
  );
  inner.position.y = 0.5;
  group.add(inner);

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.92, 0.08, 28), weaveDark);
  base.position.y = 0.04;
  base.castShadow = true;
  base.receiveShadow = true;
  group.add(base);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.07, 12, 36), rimMat);
  rim.rotation.x = Math.PI * 0.5;
  rim.position.y = 1.04;
  rim.castShadow = true;
  group.add(rim);

  const band = new THREE.Mesh(new THREE.TorusGeometry(1.08, 0.035, 10, 36), cream);
  band.rotation.x = Math.PI * 0.5;
  band.position.y = 0.52;
  group.add(band);

  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.055, 10, 28, Math.PI), weaveDark);
  handle.rotation.y = Math.PI * 0.5;
  handle.position.y = 1.04;
  handle.castShadow = true;
  group.add(handle);

  group.position.y = 0;
  return group;
}

const basket = makeBasket();
basket.scale.setScalar(basketBaseScale);
scene.add(basket);

const previewEggs = [];

function updateBackground(hue) {
  const h1 = (hue + 190) % 360;
  const h2 = (hue + 218) % 360;
  bgEl.style.background = `linear-gradient(180deg, hsl(${h1}, 36%, 82%) 0%, hsl(${h2}, 32%, 90%) 100%)`;
}

// ---------- Game State ----------
let state = 'ready';
let hueSeed = Math.floor(Math.random() * 360);
let items = [];
let particles = [];
let score = 0;
let best = Number(localStorage.getItem(BEST_KEY) || 0);
let lives = MAX_LIVES;
let combo = 0;
let elapsed = 0;
let spawnTimer = 0;
let timeScale = 1;
let slowTimer = 0;
let shake = 0;
let basketOffset = 0;
let basketTarget = 0;
let basketVel = 0;
let basketBounce = 0;
let playHalfWidth = 4.4;
let lastMs = performance.now();
let hueTick = 0;
let spawnSide = Math.random() < 0.5 ? -1 : 1;
let patternLeft = 0;
let patternKind = 'mix';

const keys = { left: false, right: false };
let pointerFollow = false;
let pointerId = null;

let spawnY = SPAWN_Y;

function projectToScreen(world) {
  const ndc = world.clone().project(camera);
  return {
    x: (ndc.x * 0.5 + 0.5) * window.innerWidth,
    y: (-ndc.y * 0.5 + 0.5) * window.innerHeight
  };
}

function offsetFitsOnScreen(offset, marginPx) {
  const rim = BASKET_RIM * basketBaseScale;
  for (const side of [-rim, rim]) {
    const screen = projectToScreen(axisPoint(offset + side, 0, 0.9, new THREE.Vector3()));
    if (screen.x < marginPx || screen.x > window.innerWidth - marginPx) return false;
  }
  return true;
}

function playHalfWidthForView() {
  const marginPx = isPortraitView() ? 10 : window.innerWidth < 720 ? 18 : 28;
  let lo = 0.55;
  let hi = isPortraitView() ? 12 : 8;
  for (let i = 0; i < 18; i += 1) {
    const mid = (lo + hi) * 0.5;
    if (offsetFitsOnScreen(mid, marginPx) && offsetFitsOnScreen(-mid, marginPx)) lo = mid;
    else hi = mid;
  }
  return Math.max(isPortraitView() ? 2.4 : 1.35, lo);
}

function computeSpawnY() {
  const hudBottom = Math.max(118, window.innerHeight * 0.2);
  let lo = 3.5;
  let hi = 9.2;
  for (let i = 0; i < 16; i += 1) {
    const mid = (lo + hi) * 0.5;
    const screen = projectToScreen(axisPoint(0, 0, mid, new THREE.Vector3()));
    if (screen.y < hudBottom) hi = mid;
    else lo = mid;
  }
  return lo;
}

function refreshPlayfieldMetrics() {
  playHalfWidth = playHalfWidthForView();
  spawnY = computeSpawnY();
  basket.scale.setScalar(basketBaseScale);
}

refreshPlayfieldMetrics();

function axisPoint(offset, depth, y, out = new THREE.Vector3()) {
  return out.set(
    camRight.x * offset + camDepth.x * depth,
    y,
    camRight.z * offset + camDepth.z * depth
  );
}

function setBasketOnAxis(offset) {
  basket.position.x = camRight.x * offset;
  basket.position.z = camRight.z * offset;
  basket.position.y = 0;
}

function pointerToOffset(clientX) {
  // Map the full screen width onto the playable track so a finger swipe
  // travels the whole left/right range with 1:1 tracking.
  const pad = isPortraitView() ? 8 : 16;
  const t = clamp((clientX - pad) / Math.max(1, window.innerWidth - pad * 2), 0, 1);
  return lerp(-playHalfWidth, playHalfWidth, t);
}

function renderLives() {
  const pips = livesEl.querySelectorAll('.life');
  pips.forEach((pip, i) => {
    const on = i < lives;
    pip.classList.toggle('is-on', on);
    pip.classList.toggle('is-lost', !on);
  });
}

function popScore() {
  scoreEl.textContent = String(score);
  scoreEl.classList.remove('is-pop');
  void scoreEl.offsetWidth;
  scoreEl.classList.add('is-pop');
  setTimeout(() => scoreEl.classList.remove('is-pop'), 180);
}

function updateComboHud() {
  if (combo >= 2 && state === 'playing') {
    comboEl.textContent = `COMBO x${combo}`;
    comboEl.classList.remove('is-hidden');
  } else {
    comboEl.classList.add('is-hidden');
  }
}

function spawnPopup(worldPos, text, kind) {
  const v = worldPos.clone().project(camera);
  const el = document.createElement('div');
  el.className = `popup${kind ? ` is-${kind}` : ''}`;
  el.textContent = text;
  el.style.left = `${(v.x * 0.5 + 0.5) * window.innerWidth}px`;
  el.style.top = `${(-v.y * 0.5 + 0.5) * window.innerHeight}px`;
  popupsEl.appendChild(el);
  setTimeout(() => el.remove(), 860);
}

function spawnParticles(origin, color, count, power = 1) {
  for (let i = 0; i < count; i += 1) {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(rand(0.05, 0.11), 8, 8),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 })
    );
    mesh.position.copy(origin);
    scene.add(mesh);
    particles.push({
      mesh,
      vel: new THREE.Vector3(rand(-1.8, 1.8) * power, rand(1.4, 3.4) * power, rand(-1.8, 1.8) * power),
      age: 0,
      life: rand(0.38, 0.62)
    });
  }
}

function disposeItem(item) {
  scene.remove(item.mesh);
  if (item.texture) item.texture.dispose();
  if (item.material) item.material.dispose();
  if (item.extras) {
    for (const extra of item.extras) extra.dispose?.();
  }
}

function clearItems() {
  for (const item of items) disposeItem(item);
  items = [];
  for (const p of particles) {
    scene.remove(p.mesh);
    p.mesh.material.dispose();
    p.mesh.geometry.dispose();
  }
  particles = [];
  popupsEl.innerHTML = '';
}

function clearPreview() {
  for (const egg of previewEggs) {
    scene.remove(egg.mesh);
    egg.texture?.dispose();
    egg.material.dispose();
  }
  previewEggs.length = 0;
}

function spawnPreviewEggs() {
  clearPreview();
  const spots = [
    { o: -1.7, d: 0.35, hue: hueSeed },
    { o: 1.55, d: -0.25, hue: (hueSeed + 48) % 360 },
    { o: 0.15, d: 1.15, hue: (hueSeed + 110) % 360 }
  ];
  spots.forEach((spot, i) => {
    const vis = makeEggVisual('egg', spot.hue, i % 5);
    const p = axisPoint(spot.o, spot.d, EGG_H * 0.31);
    vis.mesh.position.copy(p);
    vis.mesh.rotation.y = i * 0.7;
    scene.add(vis.mesh);
    previewEggs.push(vis);
  });
}

function difficulty() {
  const timeRamp = 1 - Math.exp(-elapsed / 11);
  const scoreRamp = 1 - Math.exp(-score / 16);
  return clamp(0.16 + timeRamp * 0.52 + scoreRamp * 0.42, 0, 1);
}

function pickKind() {
  const ramp = difficulty();
  const roll = Math.random();
  const badChance = lerp(0.12, 0.36, ramp);
  const goldChance = 0.06;
  const carrotChance = 0.07;
  if (roll < goldChance) return 'gold';
  if (roll < goldChance + carrotChance) return 'carrot';
  if (roll < goldChance + carrotChance + badChance) return 'bad';
  return 'egg';
}

function nextSpawnOffset(forceSide) {
  const ramp = difficulty();
  if (forceSide) {
    spawnSide = forceSide;
  } else if (patternLeft <= 0) {
    const roll = Math.random();
    if (roll < 0.34 + ramp * 0.22) {
      patternKind = 'alternate';
      patternLeft = 3 + Math.floor(ramp * 4);
    } else if (roll < 0.5 + ramp * 0.16) {
      patternKind = 'edges';
      patternLeft = 2 + Math.floor(ramp * 2);
    } else {
      patternKind = 'mix';
      patternLeft = 1 + Math.floor(Math.random() * 2);
    }
  }

  if (!forceSide) patternLeft -= 1;

  if (forceSide || patternKind === 'alternate' || patternKind === 'edges') {
    if (!forceSide) spawnSide *= -1;
    const reach = patternKind === 'edges' || forceSide ? 0.9 : 0.76;
    const far = playHalfWidth * reach;
    return clamp(spawnSide * far + rand(-0.16, 0.16), -playHalfWidth + 0.28, playHalfWidth - 0.28);
  }

  return rand(-playHalfWidth + 0.32, playHalfWidth - 0.32);
}

function spawnItem(opts = {}) {
  const kind = opts.kind || pickKind();
  const vis = kind === 'carrot' ? makeCarrotVisual() : makeEggVisual(kind, (hueSeed + score * 22 + items.length * 17) % 360, (score + items.length) % 5);
  const offset = opts.offset ?? nextSpawnOffset(opts.side);
  const depth = rand(-0.42, 0.42);
  const p = axisPoint(offset, depth, spawnY + rand(0, 0.35));
  vis.mesh.position.copy(p);
  vis.mesh.rotation.y = rand(0, Math.PI * 2);
  scene.add(vis.mesh);

  const ramp = difficulty();
  items.push({
    ...vis,
    kind,
    offset,
    depth,
    vy: lerp(4.85, 11.4, ramp) * rand(0.94, 1.08),
    spin: rand(-1.6, 1.6),
    caught: false
  });
  return offset;
}

function initPreview() {
  clearItems();
  hueSeed = Math.floor(Math.random() * 360);
  updateBackground(hueSeed);
  refreshPlayfieldMetrics();
  basketOffset = 0;
  basketTarget = 0;
  basketVel = 0;
  setBasketOnAxis(0);
  basket.rotation.set(0, 0, 0);
  spawnPreviewEggs();

  scoreEl.textContent = '0';
  scoreEl.classList.add('is-dim');
  livesEl.classList.add('is-dim');
  comboEl.classList.add('is-hidden');
  titleEl.textContent = 'EGG CATCH';
  if (best > 0) {
    bestEl.textContent = `BEST ${best}`;
    bestEl.classList.remove('is-hidden');
  } else {
    bestEl.classList.add('is-hidden');
  }
  hintEl.textContent = 'Tap or press Space';
  overlayEl.classList.remove('has-score');
  overlayEl.classList.remove('is-hidden');
  document.body.classList.remove('is-slow');
}

function startGame() {
  clearItems();
  clearPreview();
  hueSeed = Math.floor(Math.random() * 360);
  updateBackground(hueSeed);
  score = 0;
  lives = MAX_LIVES;
  combo = 0;
  elapsed = 0;
  spawnTimer = 0.18;
  timeScale = 1;
  slowTimer = 0;
  shake = 0;
  spawnSide = Math.random() < 0.5 ? -1 : 1;
  patternLeft = 0;
  patternKind = 'mix';
  refreshPlayfieldMetrics();
  basketOffset = 0;
  basketTarget = 0;
  basketVel = 0;
  state = 'playing';

  scoreEl.textContent = '0';
  scoreEl.classList.remove('is-dim');
  livesEl.classList.remove('is-dim');
  renderLives();
  updateComboHud();
  overlayEl.classList.remove('has-score');
  overlayEl.classList.add('is-hidden');
  document.body.classList.remove('is-slow');
  const firstSide = spawnSide;
  spawnItem({ side: firstSide });
  spawnItem({ side: -firstSide });
}

function triggerGameOver() {
  if (state === 'gameover') return;
  state = 'gameover';
  pointerFollow = false;
  pointerId = null;
  timeScale = 1;
  slowTimer = 0;
  document.body.classList.remove('is-slow');
  clearItems();

  if (score > best) {
    best = score;
    localStorage.setItem(BEST_KEY, String(best));
  }

  titleEl.textContent = 'EGG CATCH';
  bestEl.textContent = `BEST ${best}`;
  bestEl.classList.remove('is-hidden');
  hintEl.textContent = 'Tap to play again';
  overlayEl.classList.add('has-score');
  overlayEl.classList.remove('is-hidden');
  comboEl.classList.add('is-hidden');
}

function loseLife() {
  lives = Math.max(0, lives - 1);
  combo = 0;
  shake = 0.28;
  renderLives();
  updateComboHud();
  playCatchSfx('bad', 0);
  if (lives <= 0) triggerGameOver();
}

function catchItem(item) {
  item.caught = true;
  basketBounce = 1;
  const world = item.mesh.position.clone();

  if (item.kind === 'bad') {
    spawnPopup(world, '−1', 'bad');
    spawnParticles(world, 0x6b5a48, 10, 0.8);
    loseLife();
    return;
  }

  if (item.kind === 'gold') {
    score += 3;
    combo += 1;
    spawnPopup(world, '+3', 'gold');
    spawnParticles(world, 0xffd56a, 22, 1.35);
    spawnParticles(world, 0xfff4c2, 10, 1.1);
    playCatchSfx('gold', combo);
  } else if (item.kind === 'carrot') {
    if (lives < MAX_LIVES) {
      lives += 1;
      renderLives();
      spawnPopup(world, '+1 LIFE', 'life');
    } else {
      slowTimer = 2.6;
      timeScale = 0.46;
      document.body.classList.add('is-slow');
      spawnPopup(world, 'SLOW', 'life');
    }
    spawnParticles(world, 0xf08a2a, 12, 1);
    playCatchSfx('carrot', combo);
  } else {
    score += 1;
    combo += 1;
    spawnPopup(world, combo >= 2 ? `+1  x${combo}` : '+1');
    spawnParticles(world, new THREE.Color(`hsl(${(hueSeed + score * 22) % 360}, 62%, 72%)`).getHex(), 12, 1);
    playCatchSfx('egg', combo);
    if (score % 4 === 0) updateBackground((hueSeed + score * 22) % 360);
  }

  popScore();
  updateComboHud();
}

function handleAction(e) {
  if (e && e.target instanceof Element && e.target.closest('a.back-link')) return;
  if (e && e.type === 'keydown' && e.code !== 'Space' && e.code !== 'Enter') return;
  if (e) e.preventDefault();
  ensureAudioCtx();
  if (state === 'ready' || state === 'gameover') startGame();
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
    keys.left = true;
    if (state === 'playing') e.preventDefault();
  } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
    keys.right = true;
    if (state === 'playing') e.preventDefault();
  } else {
    handleAction(e);
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') keys.left = false;
  if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.right = false;
});

window.addEventListener('pointerdown', (e) => {
  if (e.target instanceof Element && e.target.closest('a.back-link')) return;
  ensureAudioCtx();
  if (state === 'ready' || state === 'gameover') {
    handleAction(e);
    return;
  }
  if (state !== 'playing') return;
  pointerId = e.pointerId;
  pointerFollow = true;
  basketTarget = clamp(pointerToOffset(e.clientX), -playHalfWidth, playHalfWidth);
  basketOffset = basketTarget;
  setBasketOnAxis(basketOffset);
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch {
    // Capture is optional; tracking still works from window listeners.
  }
});

window.addEventListener('pointermove', (e) => {
  if (state !== 'playing') return;
  if (e.pointerType === 'mouse' || pointerFollow) {
    pointerFollow = true;
    basketTarget = clamp(pointerToOffset(e.clientX), -playHalfWidth, playHalfWidth);
    if (e.pointerType !== 'mouse' || pointerId !== null) {
      basketOffset = basketTarget;
      setBasketOnAxis(basketOffset);
    }
  }
});

window.addEventListener('pointerup', (e) => {
  if (pointerId !== null && e.pointerId !== pointerId) return;
  pointerFollow = false;
  pointerId = null;
});

window.addEventListener('pointercancel', () => {
  pointerFollow = false;
  pointerId = null;
});

function updateBasket(dt) {
  refreshPlayfieldMetrics();
  let dir = 0;
  if (keys.left) dir -= 1;
  if (keys.right) dir += 1;

  if (dir !== 0 && !pointerFollow) {
    basketTarget = clamp(basketTarget + dir * 11.2 * dt, -playHalfWidth, playHalfWidth);
  }

  const prev = basketOffset;
  if (pointerFollow) {
    basketOffset = basketTarget;
  } else {
    basketOffset = damp(basketOffset, basketTarget, 22, dt);
  }
  basketVel = (basketOffset - prev) / Math.max(dt, 0.001);
  setBasketOnAxis(basketOffset);

  const tilt = clamp(-basketVel * 0.045, -0.28, 0.28);
  basket.rotation.z = damp(basket.rotation.z, camRight.x * tilt, 12, dt);
  basket.rotation.x = damp(basket.rotation.x, camRight.z * tilt, 12, dt);

  basketBounce = Math.max(0, basketBounce - dt * 4.2);
  const squash = 1 + Math.sin(basketBounce * Math.PI) * 0.08;
  basket.scale.set(
    basketBaseScale * (1 + (1 - squash) * 0.4),
    basketBaseScale * squash,
    basketBaseScale * (1 + (1 - squash) * 0.4)
  );
}

function updateItems(dt) {
  const catchR = CATCH_R_BASE * basketBaseScale;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    item.mesh.position.y -= item.vy * dt;
    item.mesh.rotation.y += item.spin * dt;
    item.mesh.rotation.z = Math.sin(elapsed * 2 + i) * 0.12;

    const ix = item.mesh.position.x;
    const iz = item.mesh.position.z;
    const dx = ix - basket.position.x;
    const dz = iz - basket.position.z;
    const dist = Math.hypot(dx, dz);

    if (
      state === 'playing' &&
      !item.caught &&
      item.mesh.position.y <= CATCH_Y + 0.28 &&
      item.mesh.position.y >= 0.42 &&
      dist < catchR
    ) {
      catchItem(item);
      if (state !== 'playing') break;
      disposeItem(item);
      items.splice(i, 1);
      continue;
    }

    if (item.mesh.position.y < GROUND_HIT_Y) {
      if (state === 'playing' && (item.kind === 'egg' || item.kind === 'gold')) {
        spawnPopup(item.mesh.position.clone(), 'MISS', 'bad');
        spawnParticles(item.mesh.position.clone(), 0xc9b8a4, 8, 0.7);
        loseLife();
        if (state !== 'playing') break;
      } else if (state === 'playing' && item.kind === 'carrot') {
        combo = 0;
        updateComboHud();
      }
      disposeItem(item);
      items.splice(i, 1);
    }
  }
}

function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i -= 1) {
    const p = particles[i];
    p.age += dt;
    p.vel.y -= 7.5 * dt;
    p.mesh.position.addScaledVector(p.vel, dt);
    const t = p.age / p.life;
    p.mesh.material.opacity = Math.max(0, 1 - t);
    p.mesh.scale.setScalar(1 - t * 0.4);
    if (t >= 1) {
      scene.remove(p.mesh);
      p.mesh.material.dispose();
      p.mesh.geometry.dispose();
      particles.splice(i, 1);
    }
  }
}

function tick(now) {
  const frameDt = Math.min(0.05, Math.max(0.001, (now - lastMs) / 1000));
  lastMs = now;
  const dt = frameDt * timeScale;

  if (slowTimer > 0) {
    slowTimer -= frameDt;
    if (slowTimer <= 0) {
      timeScale = 1;
      document.body.classList.remove('is-slow');
    }
  }

  if (state === 'ready') {
    basket.rotation.y += frameDt * 0.35;
    for (let i = 0; i < previewEggs.length; i += 1) {
      previewEggs[i].mesh.rotation.y += frameDt * (0.4 + i * 0.08);
    }
  }

  if (state === 'playing') {
    elapsed += dt;
    spawnTimer -= dt;
    const ramp = difficulty();
    const interval = lerp(0.7, 0.24, ramp);
    if (spawnTimer <= 0) {
      const firstOffset = spawnItem();
      if (ramp > 0.2 && Math.random() < 0.22 + ramp * 0.34) {
        const pairSide = firstOffset >= 0 ? -1 : 1;
        spawnItem({
          side: pairSide,
          kind: Math.random() < lerp(0.18, 0.42, ramp) ? 'bad' : undefined
        });
      }
      spawnTimer = interval * rand(0.78, 1.08);
    }
    updateBasket(dt);
    updateItems(dt);
    hueTick += dt;
  } else if (state === 'gameover') {
    updateItems(dt * 0.85);
    basket.rotation.z = damp(basket.rotation.z, 0, 6, frameDt);
    basket.rotation.x = damp(basket.rotation.x, 0, 6, frameDt);
  }

  updateParticles(frameDt);

  shake = Math.max(0, shake - frameDt);
  const shakeAmt = shake > 0 ? shake * 0.55 : 0;
  camera.position.set(
    CAM_POS.x + rand(-shakeAmt, shakeAmt),
    CAM_POS.y + rand(-shakeAmt, shakeAmt) * 0.4,
    CAM_POS.z + rand(-shakeAmt, shakeAmt)
  );
  camera.lookAt(CAM_LOOK);

  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}

initPreview();
requestAnimationFrame(tick);
