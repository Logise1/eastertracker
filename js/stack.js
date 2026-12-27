/**
 * stack.js
 * Ultra-minimalist 3D vertical isometric Egg Stack game powered by real
 * rigid-body physics (cannon-es) + Three.js rendering.
 *
 * - Real 3D ceramic Easter eggs (never sliced).
 * - Real gravity, impulses, friction, angular momentum, tipping & collisions.
 * - Fixed-timestep physics solver (120 Hz) with zero fake snapping or scripted tilts.
 * - Surface-conforming aim shadow ShaderMaterial wrapping the tilted egg below.
 */

import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.169.0/build/three.module.js';
import * as CANNON from 'https://cdn.jsdelivr.net/npm/cannon-es@0.20.0/dist/cannon-es.js';
import { AudioManager } from './audioManager.js';

const canvas = document.getElementById('game');
const bgEl = document.getElementById('bg');
const scoreEl = document.getElementById('score');
const overlayEl = document.getElementById('overlay');
const titleEl = document.getElementById('title');
const bestEl = document.getElementById('best');
const hintEl = document.getElementById('hint');
const backLinkEl = document.getElementById('back-link');

// Respect referring page (index.html vs tracker.html)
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

const BEST_KEY = 'et_egg_stack_best';

// Shared visual & physical dimensions (1 unit = 1 physics unit)
const EGG_R = 0.78;
const EGG_H = 1.86;
const PEDESTAL_R = 1.38;
const PEDESTAL_H = 16;
const MOVE_RANGE = 2.45;
const HOVER_CLEARANCE = 2.1;
const PERFECT_DIST = 0.14;
const PHYSICS_DT = 1 / 120;
const MAX_SUBSTEPS = 8;
const FALL_OUT_Y = -1.6;

// Site music continuity across pages (HTMLAudioElement, no Web Audio API)
const audio = new AudioManager();
audio.autoResume();

backLinkEl?.addEventListener('click', () => {
  audio.saveMusicPosition();
  audio.playSfx('click');
});

// Lightweight rising-pitch SFX pool
const sfxDrop = Array.from({ length: 3 }, () => {
  const a = new Audio('./assets/audio/sfx/click.wav');
  a.volume = 0.36;
  return a;
});
const sfxPerfect = Array.from({ length: 3 }, () => {
  const a = new Audio('./assets/audio/sfx/arrive.wav');
  a.volume = 0.4;
  return a;
});
let sfxIdx = 0;

function playSfx(perfect, comboCount) {
  if (audio.sfxMuted) return;
  const pool = perfect ? sfxPerfect : sfxDrop;
  const a = pool[sfxIdx % pool.length];
  sfxIdx += 1;
  try {
    a.currentTime = 0;
    a.playbackRate = perfect ? Math.min(1.85, 0.96 + comboCount * 0.08) : 0.88 + Math.random() * 0.12;
    const p = a.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {
    // Ignore autoplay restrictions
  }
}

// ---------- Physics World (cannon-es) ----------
const world = new CANNON.World();
world.gravity.set(0, -19, 0);
world.broadphase = new CANNON.SAPBroadphase(world);
world.allowSleep = true;

const solver = new CANNON.GSSolver();
solver.iterations = 20;
solver.tolerance = 0.0008;
world.solver = solver;

const eggPhysMat = new CANNON.Material('egg');
const pedestalPhysMat = new CANNON.Material('pedestal');

world.addContactMaterial(
  new CANNON.ContactMaterial(eggPhysMat, eggPhysMat, {
    friction: 0.78,
    restitution: 0.03,
    contactEquationStiffness: 1e7,
    contactEquationRelaxation: 3,
    frictionEquationStiffness: 1e7,
    frictionEquationRelaxation: 3
  })
);

world.addContactMaterial(
  new CANNON.ContactMaterial(eggPhysMat, pedestalPhysMat, {
    friction: 0.82,
    restitution: 0.02,
    contactEquationStiffness: 1e7,
    contactEquationRelaxation: 3,
    frictionEquationStiffness: 1e7,
    frictionEquationRelaxation: 3
  })
);

// Static pedestal body (top surface sits cleanly at y = 0)
const pedestalBody = new CANNON.Body({
  mass: 0,
  material: pedestalPhysMat
});
pedestalBody.addShape(new CANNON.Cylinder(PEDESTAL_R, PEDESTAL_R * 1.06, PEDESTAL_H, 24));
pedestalBody.position.set(0, -PEDESTAL_H * 0.5, 0);
world.addBody(pedestalBody);

// Compound egg collider matching the ceramic egg silhouette centered at local y = 0
// Local y spans [-EGG_H/2, +EGG_H/2] so COM sits realistically slightly below midpoint
const EGG_COLLIDER_SLICES = [
  { rTop: 0.62, rBot: 0.49, h: 0.34, y: -0.76 }, // Flat ceramic resting base (-0.93 .. -0.59)
  { rTop: 0.78, rBot: 0.62, h: 0.48, y: -0.35 }, // Full lower belly (-0.59 .. -0.11)
  { rTop: 0.66, rBot: 0.78, h: 0.56, y: 0.17 },  // Gentle taper upward (-0.11 .. +0.45)
  { rTop: 0.46, rBot: 0.66, h: 0.48, y: 0.69 }   // Rounded crown flat top (+0.45 .. +0.93)
];

const sharedEggShapes = EGG_COLLIDER_SLICES.map((s) => ({
  shape: new CANNON.Cylinder(s.rTop, s.rBot, s.h, 16),
  offset: new CANNON.Vec3(0, s.y, 0)
}));

function createEggBody(x, y, z, mass = 1.0) {
  const body = new CANNON.Body({
    mass,
    material: eggPhysMat,
    linearDamping: 0.06,
    angularDamping: 0.28,
    sleepSpeedLimit: 0.09,
    sleepTimeLimit: 0.45
  });
  for (const part of sharedEggShapes) {
    body.addShape(part.shape, part.offset);
  }
  body.position.set(x, y, z);
  return body;
}

// ---------- Three.js Scene Setup ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

const scene = new THREE.Scene();

const camera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 140);
const CAM_DIR = new THREE.Vector3(11.5, 8.2, 11.5);

let frustumSize = 10.6;
let targetFrustum = frustumSize;
let camY = 1.6;
let targetCamY = 1.6;

function updateCameraProjection() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const aspect = w / Math.max(1, h);
  renderer.setSize(w, h, false);
  const halfH = frustumSize * 0.5;
  camera.left = -halfH * aspect;
  camera.right = halfH * aspect;
  camera.top = halfH;
  camera.bottom = -halfH;
  camera.updateProjectionMatrix();
}

function updateCameraPose() {
  camera.position.set(CAM_DIR.x, camY + CAM_DIR.y, CAM_DIR.z);
  camera.lookAt(0, camY, 0);
}

window.addEventListener('resize', updateCameraProjection);
updateCameraProjection();

// Soft studio daylight
scene.add(new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 1.08));

const keyLight = new THREE.DirectionalLight(0xfffaf2, 1.32);
keyLight.position.set(-7, 16, 10);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
keyLight.shadow.camera.near = 1;
keyLight.shadow.camera.far = 65;
keyLight.shadow.camera.left = -8;
keyLight.shadow.camera.right = 8;
keyLight.shadow.camera.top = 15;
keyLight.shadow.camera.bottom = -10;
keyLight.shadow.bias = -0.0005;
keyLight.shadow.radius = 4;
scene.add(keyLight);
scene.add(keyLight.target);

const rimLight = new THREE.DirectionalLight(0xe0f2fe, 0.45);
rimLight.position.set(10, 6, -8);
scene.add(rimLight);

// Pedestal mesh matching pedestalBody
const pedestalMesh = new THREE.Mesh(
  new THREE.CylinderGeometry(PEDESTAL_R, PEDESTAL_R * 1.06, PEDESTAL_H, 48),
  new THREE.MeshStandardMaterial({ color: 0xf7f3ec, roughness: 0.72, metalness: 0 })
);
pedestalMesh.position.y = -PEDESTAL_H * 0.5;
pedestalMesh.receiveShadow = true;
scene.add(pedestalMesh);

const pedestalRim = new THREE.Mesh(
  new THREE.TorusGeometry(PEDESTAL_R - 0.04, 0.055, 16, 48),
  new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0 })
);
pedestalRim.rotation.x = Math.PI * 0.5;
pedestalRim.position.y = -0.02;
pedestalRim.receiveShadow = true;
scene.add(pedestalRim);

// Subtle white center guide ring on the pedestal
const centerDot = new THREE.Mesh(
  new THREE.RingGeometry(0.11, 0.16, 32),
  new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.65,
    depthWrite: false
  })
);
centerDot.rotation.x = -Math.PI * 0.5;
centerDot.position.y = 0.015;
scene.add(centerDot);

// ---------- Visual Egg Geometry (centered at local y = 0, matching collider) ----------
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

// ---------- Surface-Conforming Aim Shadow ----------
function createAimShadowMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: {
      uEggXZ: { value: new THREE.Vector2(0, 0) },
      uRadius: { value: 0.72 },
      uOpacity: { value: 0.28 }
    },
    vertexShader: `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec2 uEggXZ;
      uniform float uRadius;
      uniform float uOpacity;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        float dist = length(vWorldPos.xz - uEggXZ) / uRadius;
        float spot = 1.0 - smoothstep(0.15, 1.0, dist);
        float upMask = smoothstep(0.08, 0.5, vWorldNormal.y);
        float alpha = spot * upMask * uOpacity;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(0.09, 0.14, 0.22, alpha);
      }
    `
  });
}

const aimShadowMat = createAimShadowMaterial();

const eggAimShadow = new THREE.Mesh(eggGeometry, aimShadowMat);
eggAimShadow.scale.setScalar(1.008);
eggAimShadow.renderOrder = 2;
eggAimShadow.visible = false;
scene.add(eggAimShadow);

const pedestalAimShadow = new THREE.Mesh(
  new THREE.CircleGeometry(PEDESTAL_R - 0.03, 48),
  aimShadowMat
);
pedestalAimShadow.rotation.x = -Math.PI * 0.5;
pedestalAimShadow.position.y = 0.016;
pedestalAimShadow.renderOrder = 2;
pedestalAimShadow.visible = false;
scene.add(pedestalAimShadow);

function hideAimShadows() {
  eggAimShadow.visible = false;
  pedestalAimShadow.visible = false;
}

// Perfect-placement ripple ring
const rippleGeo = new THREE.RingGeometry(0.62, 0.72, 48);
const ripples = [];

function spawnRipple(x, y, z) {
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.88,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(rippleGeo, mat);
  mesh.rotation.x = -Math.PI * 0.5;
  mesh.position.set(x, y, z);
  scene.add(mesh);
  ripples.push({ mesh, mat, age: 0 });
}

// ---------- Procedural Minimalist Easter Egg Textures ----------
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

function makeEggVisual(level) {
  const hue = (hueSeed + level * 22) % 360;
  const texture = createEggTexture(hue, level % 6);
  const material = new THREE.MeshPhysicalMaterial({
    map: texture,
    roughness: 0.44,
    metalness: 0,
    clearcoat: 0.16,
    clearcoatRoughness: 0.35
  });
  const mesh = new THREE.Mesh(eggGeometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, material, texture };
}

function updateBackground(hue) {
  const h1 = (hue + 190) % 360;
  const h2 = (hue + 218) % 360;
  bgEl.style.background = `linear-gradient(180deg, hsl(${h1}, 36%, 82%) 0%, hsl(${h2}, 32%, 90%) 100%)`;
}

// Smooth frame-rate independent damping helper
function damp(current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

// ---------- Game State ----------
let state = 'ready'; // 'ready' | 'aiming' | 'settling' | 'gameover'
let hueSeed = Math.floor(Math.random() * 360);
let eggs = [];       // All dynamic eggs currently in the physics world
let hovered = null;  // Hovering egg waiting to be released (not in physics yet)
let activeDrop = null; // Egg just dropped, awaiting settle/score check
let settleTimer = 0;
let score = 0;
let best = Number(localStorage.getItem(BEST_KEY) || 0);
let combo = 0;
let physicsAccum = 0;
let lastMs = performance.now();

function computeBaseFrustum() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  return w / Math.max(1, h) < 0.72 ? 11.4 : 10.6;
}

function clearEggs() {
  for (const e of eggs) {
    world.removeBody(e.body);
    scene.remove(e.mesh);
    e.texture.dispose();
    e.material.dispose();
  }
  eggs = [];

  if (hovered) {
    scene.remove(hovered.mesh);
    hovered.texture.dispose();
    hovered.material.dispose();
    hovered = null;
  }
  activeDrop = null;

  for (const r of ripples) {
    scene.remove(r.mesh);
    r.mat.dispose();
  }
  ripples.length = 0;

  hideAimShadows();
}

function getHighestEgg() {
  let top = null;
  for (const e of eggs) {
    if (e.body.position.y < -0.5) continue;
    if (!top || e.body.position.y > top.body.position.y) top = e;
  }
  return top;
}

function wakeAllEggs() {
  for (const e of eggs) e.body.wakeUp();
}

function spawnHoverEgg() {
  const level = eggs.length;
  const topEgg = getHighestEgg();
  const anchorX = topEgg ? topEgg.body.position.x : 0;
  const anchorZ = topEgg ? topEgg.body.position.z : 0;
  const surfaceY = topEgg ? topEgg.body.position.y + EGG_H * 0.5 : 0;
  const hoverY = surfaceY + EGG_H * 0.5 + HOVER_CLEARANCE;

  const axis = level % 2 === 0 ? 'x' : 'z';
  const startSign = Math.random() < 0.5 ? 1 : -1;
  const phase = startSign > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
  const freq = Math.min(2.35, 1.32 + score * 0.045);
  const vis = makeEggVisual(level);
  vis.mesh.castShadow = false; // Curved aim shadow handles projection while hovering
  vis.mesh.scale.setScalar(0.01); // Smooth pop-in scale animation

  const offset = Math.sin(phase) * MOVE_RANGE;
  const x = axis === 'x' ? anchorX + offset : anchorX;
  const z = axis === 'z' ? anchorZ + offset : anchorZ;
  vis.mesh.position.set(x, hoverY, z);
  scene.add(vis.mesh);

  hovered = {
    ...vis,
    level,
    x,
    y: hoverY,
    z,
    anchorX,
    anchorZ,
    axis,
    phase,
    freq,
    appear: 0
  };

  targetCamY = Math.max(1.8, surfaceY + 0.85);
}

function initPreview() {
  clearEggs();
  hueSeed = Math.floor(Math.random() * 360);
  updateBackground(hueSeed);

  // One calm ceramic egg resting physically on the pedestal
  const vis = makeEggVisual(0);
  const body = createEggBody(0, EGG_H * 0.5, 0);
  body.sleep();
  world.addBody(body);
  scene.add(vis.mesh);
  vis.mesh.position.copy(body.position);
  eggs.push({ ...vis, body, scored: true, contactHeard: true });

  frustumSize = computeBaseFrustum();
  targetFrustum = frustumSize;
  camY = 1.6;
  targetCamY = 1.6;
  updateCameraProjection();

  scoreEl.textContent = '0';
  scoreEl.classList.add('is-dim');
  titleEl.textContent = 'EGG STACK';
  if (best > 0) {
    bestEl.textContent = `BEST ${best}`;
    bestEl.classList.remove('is-hidden');
  } else {
    bestEl.classList.add('is-hidden');
  }
  hintEl.textContent = 'Tap or press Space';
  overlayEl.classList.remove('has-score');
  overlayEl.classList.remove('is-hidden');
}

function startGame() {
  clearEggs();
  hueSeed = Math.floor(Math.random() * 360);
  updateBackground(hueSeed);
  score = 0;
  combo = 0;
  state = 'aiming';

  frustumSize = computeBaseFrustum();
  targetFrustum = frustumSize;
  camY = 1.8;
  targetCamY = 1.8;
  updateCameraProjection();

  scoreEl.textContent = '0';
  scoreEl.classList.remove('is-dim');
  overlayEl.classList.remove('has-score');
  overlayEl.classList.add('is-hidden');
  spawnHoverEgg();
}

function popScore() {
  scoreEl.textContent = String(score);
  scoreEl.classList.remove('is-pop');
  void scoreEl.offsetWidth;
  scoreEl.classList.add('is-pop');
  setTimeout(() => scoreEl.classList.remove('is-pop'), 180);
}

function triggerGameOver() {
  if (state === 'gameover') return;
  state = 'gameover';
  hideAimShadows();

  if (hovered) {
    scene.remove(hovered.mesh);
    hovered.texture.dispose();
    hovered.material.dispose();
    hovered = null;
  }

  if (score > best) {
    best = score;
    localStorage.setItem(BEST_KEY, String(best));
  }

  // Wake whole stack so collapsing eggs fall naturally
  wakeAllEggs();

  // Zoom out slightly higher so the tower sits cleanly below the Game Over heading
  const towerH = Math.max(4.5, eggs.length * EGG_H * 0.92);
  targetFrustum = Math.max(computeBaseFrustum() + 2.2, Math.min(30, towerH * 1.48 + 5.8));
  targetCamY = Math.max(2.6, towerH * 0.62);

  titleEl.textContent = 'EGG STACK';
  bestEl.textContent = `BEST ${best}`;
  bestEl.classList.remove('is-hidden');
  hintEl.textContent = 'Tap to play again';
  overlayEl.classList.add('has-score');
  overlayEl.classList.remove('is-hidden');
}

function releaseHoveredEgg() {
  if (!hovered || state !== 'aiming') return;

  const h = hovered;
  hovered = null;

  // Hand egg directly over to the real physics world (no fake snap, no cutting!)
  const body = createEggBody(h.x, h.y, h.z, 1.0);
  body.velocity.set(0, -1.2, 0);
  body.wakeUp();
  world.addBody(body);

  h.mesh.scale.setScalar(1);
  h.mesh.castShadow = true;

  const entry = {
    mesh: h.mesh,
    material: h.material,
    texture: h.texture,
    body,
    scored: false,
    contactHeard: false,
    supportEgg: getHighestEgg()
  };

  body.addEventListener('collide', (ev) => {
    if (entry.contactHeard) return;
    entry.contactHeard = true;
    const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
    if (impact < 0.8) return;

    const ref = entry.supportEgg;
    const rx = ref ? ref.body.position.x : 0;
    const rz = ref ? ref.body.position.z : 0;
    const dx = body.position.x - rx;
    const dz = body.position.z - rz;
    const dist = Math.hypot(dx, dz);

    if (dist <= PERFECT_DIST) {
      combo += 1;
      spawnRipple(body.position.x, body.position.y - EGG_H * 0.46, body.position.z);
      playSfx(true, combo);
    } else {
      combo = 0;
      playSfx(false, 0);
    }
  });

  // Wake lower eggs subtly so momentum transmits cleanly
  wakeAllEggs();
  eggs.push(entry);
  activeDrop = entry;
  settleTimer = 0;
  state = 'settling';
}

function handleAction(e) {
  if (e && e.target instanceof Element && e.target.closest('a.back-link')) return;
  if (e && e.type === 'keydown' && e.code !== 'Space' && e.code !== 'Enter') return;
  if (e) e.preventDefault();

  if (state === 'ready' || state === 'gameover') {
    startGame();
  } else if (state === 'aiming') {
    releaseHoveredEgg();
  }
}

window.addEventListener('pointerdown', handleAction);
window.addEventListener('keydown', handleAction);

function syncAimShadow() {
  if (!hovered && !activeDrop) {
    hideAimShadows();
    return;
  }

  const target = hovered || activeDrop;
  const tx = hovered ? hovered.x : activeDrop.body.position.x;
  const tz = hovered ? hovered.z : activeDrop.body.position.z;
  const support = hovered ? getHighestEgg() : activeDrop.supportEgg;

  aimShadowMat.uniforms.uEggXZ.value.set(tx, tz);

  if (!support) {
    eggAimShadow.visible = false;
    pedestalAimShadow.visible = true;
    aimShadowMat.uniforms.uRadius.value = 0.72;
    aimShadowMat.uniforms.uOpacity.value = hovered ? 0.24 : 0.32;
  } else {
    pedestalAimShadow.visible = false;
    eggAimShadow.visible = true;
    eggAimShadow.position.copy(support.mesh.position);
    eggAimShadow.quaternion.copy(support.mesh.quaternion);
    aimShadowMat.uniforms.uRadius.value = 0.68;
    aimShadowMat.uniforms.uOpacity.value = hovered ? 0.28 : 0.36;
  }
}

function checkSettleAndLoss(dt) {
  // Real loss check: any egg falling below the pedestal triggers Game Over
  if (state === 'aiming' || state === 'settling') {
    for (const e of eggs) {
      if (e.body.position.y < FALL_OUT_Y) {
        triggerGameOver();
        return;
      }
    }
  }

  if (state !== 'settling' || !activeDrop) return;

  settleTimer += dt;
  const b = activeDrop.body;
  const linSpeed = b.velocity.length();
  const angSpeed = b.angularVelocity.length();

  // Check if the egg has tipped off sideways past recovery (angle > ~62°)
  const upVec = new CANNON.Vec3(0, 1, 0);
  const eggUp = b.quaternion.vmult(upVec);
  const tipped = eggUp.y < 0.45;

  const settled =
    !tipped &&
    linSpeed < 0.24 &&
    angSpeed < 0.32 &&
    (activeDrop.contactHeard || settleTimer >= 0.65);
  if (settled && settleTimer >= 0.28) {
    if (!activeDrop.scored) {
      activeDrop.scored = true;
      score += 1;
      popScore();
      updateBackground((hueSeed + score * 22) % 360);
    }
    activeDrop = null;
    state = 'aiming';
    spawnHoverEgg();
  } else if (settleTimer > 2.4 && tipped) {
    triggerGameOver();
  }
}

function tick(now) {
  const frameDt = Math.min(0.05, Math.max(0.001, (now - lastMs) / 1000));
  lastMs = now;

  // Fixed-timestep physics simulation
  physicsAccum += frameDt;
  let steps = 0;
  while (physicsAccum >= PHYSICS_DT && steps < MAX_SUBSTEPS) {
    world.step(PHYSICS_DT);
    physicsAccum -= PHYSICS_DT;
    steps += 1;
  }

  // Sync every Three.js egg mesh strictly from cannon-es rigid body state
  for (let i = eggs.length - 1; i >= 0; i -= 1) {
    const e = eggs[i];
    e.mesh.position.copy(e.body.position);
    e.mesh.quaternion.copy(e.body.quaternion);

    // Clean up eggs that fell far into the void
    if (e.body.position.y < -34) {
      world.removeBody(e.body);
      scene.remove(e.mesh);
      e.texture.dispose();
      e.material.dispose();
      eggs.splice(i, 1);
    }
  }

  // Silky sinusoidal glide with subtle pendulum lean and pop-in easing
  if (hovered && state === 'aiming') {
    hovered.appear = Math.min(1, hovered.appear + frameDt * 4.5);
    const pop = 1 - Math.pow(1 - hovered.appear, 3);
    hovered.mesh.scale.setScalar(0.01 + pop * 0.99);

    hovered.phase += frameDt * hovered.freq;
    const offset = Math.sin(hovered.phase) * MOVE_RANGE;
    const velNorm = Math.cos(hovered.phase);

    if (hovered.axis === 'x') {
      hovered.x = hovered.anchorX + offset;
      hovered.z = hovered.anchorZ;
      hovered.mesh.rotation.z = damp(hovered.mesh.rotation.z, -velNorm * 0.12, 12, frameDt);
      hovered.mesh.rotation.x = damp(hovered.mesh.rotation.x, 0, 12, frameDt);
    } else {
      hovered.x = hovered.anchorX;
      hovered.z = hovered.anchorZ + offset;
      hovered.mesh.rotation.x = damp(hovered.mesh.rotation.x, velNorm * 0.12, 12, frameDt);
      hovered.mesh.rotation.z = damp(hovered.mesh.rotation.z, 0, 12, frameDt);
    }
    const bob = Math.sin(now * 0.004) * 0.045;
    hovered.mesh.position.set(hovered.x, hovered.y + bob, hovered.z);
  }

  // Gentle serene breathing rotation for the lone preview egg on landing screen
  if (state === 'ready' && eggs[0]) {
    eggs[0].mesh.rotation.y += frameDt * 0.45;
  }

  syncAimShadow();
  checkSettleAndLoss(frameDt);

  // Frame-rate independent damped camera glide
  camY = damp(camY, targetCamY, 4.6, frameDt);
  const prevFrustum = frustumSize;
  frustumSize = damp(frustumSize, targetFrustum, 3.8, frameDt);
  if (Math.abs(frustumSize - prevFrustum) > 0.001) {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const halfH = frustumSize * 0.5;
    camera.left = -halfH * aspect;
    camera.right = halfH * aspect;
    camera.top = halfH;
    camera.bottom = -halfH;
    camera.updateProjectionMatrix();
  }
  updateCameraPose();

  // Keep directional light centered smoothly near active tower height
  keyLight.position.y = camY + 14;
  keyLight.target.position.set(0, camY, 0);
  keyLight.target.updateMatrixWorld();

  // Silky ease-out perfect-placement ripples
  for (let i = ripples.length - 1; i >= 0; i -= 1) {
    const r = ripples[i];
    r.age += frameDt;
    const raw = r.age / 0.65;
    if (raw >= 1) {
      scene.remove(r.mesh);
      r.mat.dispose();
      ripples.splice(i, 1);
    } else {
      const eased = 1 - Math.pow(1 - raw, 3);
      const s = 1 + eased * 1.25;
      r.mesh.scale.set(s, s, 1);
      r.mat.opacity = 0.85 * (1 - eased);
    }
  }

  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}

initPreview();
requestAnimationFrame(tick);
