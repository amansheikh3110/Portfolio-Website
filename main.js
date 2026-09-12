import * as THREE from 'three';
import { inject } from '@vercel/analytics';
import {
  smokeVertexShader,
  smokeFragmentShader,
  sparklesVertexShader,
  sparklesFragmentShader,
  foregroundVertexShader,
  foregroundFragmentShader
} from './shaders.js';

// Vercel Analytics -- a no-op everywhere except when actually served from a
// Vercel deployment (it detects this itself), so it's safe to leave enabled
// in local dev too. Needs the Analytics tab turned on in the Vercel project
// dashboard after the first deploy before it starts showing data.
inject();

// --- Avatar images for the glitch cycle ------------------------------------
// Add or remove paths here to change how many portraits the hero glitches
// through. They cycle in this order (0 -> 1 -> 2 -> ... -> back to 0), one
// swap per cycle -- see updateGlitchTiming() below for cycle/burst length.
// Minimum 2. Maximum MAX_AVATAR_TEXTURES (shaders.js) -- to raise that cap,
// add one more branch to sampleAvatar() in shaders.js's foregroundFragmentShader
// AND bump the MAX_AVATAR_TEXTURES constant there.
// All images should share the same crop/framing/lighting as the existing
// two, or the glitch cut will visibly "jump" between mismatched portraits.
// Absolute (leading-slash) paths, not relative -- these live in public/assets
// so Vite copies them verbatim into the build as-is (a plain runtime string
// like this isn't something Vite's bundler can see inside main.js to know it
// needs copying/hashing, unlike an actual `import`). Relative paths would
// also technically work for a site hosted at domain root, but absolute is
// correct regardless of what path the page is ever served from.
const AVATAR_IMAGES = [
  '/assets/without-helmet-portrait.png',
  '/assets/manga-style.png',
  '/assets/spider-verse-style.png',
  '/assets/black-white-style.png',
  '/assets/with-helmet-portrait.png',
  '/assets/black-mask-portrait.png',
  // '/assets/your_fourth_avatar.png',
];

// --- Glitch timing -----------------------------------------------------
// GLITCH_CYCLE_SECONDS: time from the start of one glitch to the start of
//   the next -- i.e. how often a swap happens.
// GLITCH_BURST_SECONDS: how long the glitch itself lasts each time it fires.
//   The "clean hold" in between is just cycle minus burst, so changing burst
//   length does NOT change how often glitches happen, only how long each one
//   takes to play out. Keep burst well under cycle (it's a brief event, not
//   half the loop).
const GLITCH_CYCLE_SECONDS = 6.0;
const GLITCH_BURST_SECONDS = 0.35;

// A valid 1x1 transparent texture to pre-fill unused/not-yet-loaded sampler
// array slots with -- WebGL errors if a sampler uniform is bound to nothing.
function placeholderTexture() {
  const tex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  tex.needsUpdate = true;
  return tex;
}

// --- Scene Setup ---
const canvas = document.getElementById('webgl-canvas');
const renderer = new THREE.WebGLRenderer({
  canvas,
  // The background plane paints every pixel opaque every frame, so the
  // canvas never needs to alpha-composite against the page -- alpha:false
  // lets the browser use a cheaper opaque backbuffer.
  alpha: false,
  antialias: false,
  powerPreference: 'high-performance'
});
// DPR 2.0 means 4x the fragment-shader work of DPR 1.0 on two full-screen
// noise passes; 1.5 is still crisp and cuts that cost close to in half on
// high-DPI displays, which is where the reported stutter is most likely.
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);

const scene = new THREE.Scene();

// Orthographic camera pulled back on +Z so near/far comfortably contain
// every layer (background, sparkles, foreground) without frustum-clipping
// them -- the previous near:0/far:1 setup silently clipped most sparkles.
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 30);
camera.position.z = 5;

// --- Uniforms ---
// --- Uniforms ---
const uniforms = {
  uTime: { value: 0 },
  uResolution: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
  uMouse: { value: new THREE.Vector2(-2, -2) }, // start offscreen
  uVelocity: { value: 0 },
  uHasImages: { value: 0 },
  uSubjectOffset: { value: new THREE.Vector2(0.17, -0.04) },
  uSubjectScale: { value: 1.12 },
  
  // Explicit texture slots controlled purely by JavaScript
  uCurrentAvatar: { value: placeholderTexture() },
  uNextAvatar: { value: placeholderTexture() },
  uCurrentResolution: { value: new THREE.Vector2(1, 1) },
  uNextResolution: { value: new THREE.Vector2(1, 1) },
  
  // Animation state driven by JavaScript
  uTransitionProgress: { value: 0.0 },
  uSelfTransition: { value: 0.0 },
  uBurstLength: { value: GLITCH_BURST_SECONDS }, // kept so shader knows how long intro burst is
  
  // 1 in the hero, fades to 0 as you scroll past it
  uHeroFade: { value: 1 },
  // Set once when the primary avatar arrives
  uRevealTime: { value: -1 }
};

// --- Layers ---

// 1. Background smoke layer
const smokeGeometry = new THREE.PlaneGeometry(2, 2);
const smokeMaterial = new THREE.ShaderMaterial({
  vertexShader: smokeVertexShader,
  fragmentShader: smokeFragmentShader,
  uniforms,
  depthWrite: false,
  depthTest: false,
  // Noise math doesn't need highp; mediump is noticeably cheaper on
  // integrated/mobile GPUs and the visual difference is imperceptible here.
  precision: 'mediump'
});
const smokePlane = new THREE.Mesh(smokeGeometry, smokeMaterial);
smokePlane.position.z = -5;
smokePlane.renderOrder = 0;
scene.add(smokePlane);

// 2. Sparkles layer (rising embers)
const particleCount = 900;
const sparklesGeometry = new THREE.BufferGeometry();
const positions = new Float32Array(particleCount * 3);
const sizes = new Float32Array(particleCount);
const velocities = new Float32Array(particleCount * 3);

for (let i = 0; i < particleCount; i++) {
  positions[i * 3] = (Math.random() - 0.5) * 12;
  positions[i * 3 + 1] = (Math.random() - 0.5) * 8;
  positions[i * 3 + 2] = Math.random() * 6 - 4; // stays safely between camera and background

  sizes[i] = Math.random() * 1.1 + 0.3;

  velocities[i * 3] = (Math.random() - 0.5) * 1.5;
  velocities[i * 3 + 1] = Math.random() * 1.5 + 0.6; // gentle upward drift
  velocities[i * 3 + 2] = 0;
}

sparklesGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
sparklesGeometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
sparklesGeometry.setAttribute('aVelocity', new THREE.BufferAttribute(velocities, 3));

const sparklesMaterial = new THREE.ShaderMaterial({
  vertexShader: sparklesVertexShader,
  fragmentShader: sparklesFragmentShader,
  uniforms,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  depthTest: false
});
const sparkles = new THREE.Points(sparklesGeometry, sparklesMaterial);
sparkles.renderOrder = 1;
scene.add(sparkles);

// 3. Foreground image layer
const foregroundGeometry = new THREE.PlaneGeometry(2, 2);
const foregroundMaterial = new THREE.ShaderMaterial({
  vertexShader: foregroundVertexShader,
  fragmentShader: foregroundFragmentShader,
  uniforms,
  transparent: true,
  depthWrite: false,
  depthTest: false
});
const foregroundPlane = new THREE.Mesh(foregroundGeometry, foregroundMaterial);
foregroundPlane.position.z = 2;
foregroundPlane.renderOrder = 2;
scene.add(foregroundPlane);

// --- Asset Loading & State Machine ---
const textureLoader = new THREE.TextureLoader();

const avatarState = {
  pool: [], // Sorted by sourceIndex
  currentSlot: null,
  nextSlot: null,
  phase: 'INIT', // 'INIT', 'HOLD', 'TRANSITION'
  transitionStart: 0,
  priorityFailed: false
};

function revealForeground() {
  if (uniforms.uHasImages.value === 1) return;
  uniforms.uHasImages.value = 1;
  uniforms.uRevealTime.value = clock.getElapsedTime();

  const loadingEl = document.getElementById('loading');
  if (loadingEl) {
    loadingEl.style.opacity = '0';
    setTimeout(() => loadingEl.remove(), 500);
  }
  canvas.classList.add('is-ready');
}

function loadAvatar(path, sourceIndex, isRetry = false) {
  textureLoader.load(
    path,
    (tex) => {
      // (Removed SRGBColorSpace override so images retain original brightness)
      
      // Attempt to initialize texture on GPU to avoid stutter on first use
      if (renderer.initTexture) renderer.initTexture(tex);
      
      const entry = {
        sourceIndex,
        texture: tex,
        resolution: new THREE.Vector2(tex.image.width, tex.image.height)
      };
      
      avatarState.pool.push(entry);
      // Ensure pool always remains sorted by logical order, not network order
      avatarState.pool.sort((a, b) => a.sourceIndex - b.sourceIndex);
      
      // If this is the first image to load (or primary finishes), initialize the display
      if (avatarState.phase === 'INIT') {
        avatarState.currentSlot = entry;
        avatarState.nextSlot = entry;
        avatarState.phase = 'HOLD';
        avatarState.transitionStart = clock.getElapsedTime();
        
        uniforms.uCurrentAvatar.value = entry.texture;
        uniforms.uNextAvatar.value = entry.texture;
        uniforms.uCurrentResolution.value = entry.resolution;
        uniforms.uNextResolution.value = entry.resolution;
        
        revealForeground();
      }
      
      // Successfully loaded, queue the next one
      if (sourceIndex + 1 < AVATAR_IMAGES.length) {
        loadAvatar(AVATAR_IMAGES[sourceIndex + 1], sourceIndex + 1);
      }
    },
    undefined,
    (err) => {
      if (sourceIndex === 0 && isRetry) {
        avatarState.priorityFailed = true;
        console.error('Priority avatar failed to load.');
      }
      if (!isRetry) {
        loadAvatar(path, sourceIndex, true);
      } else {
        console.error('Avatar failed to load after retry, skipped from the rotation:', path, err);
        // Load next even if this one totally failed
        if (sourceIndex + 1 < AVATAR_IMAGES.length) {
          loadAvatar(AVATAR_IMAGES[sourceIndex + 1], sourceIndex + 1);
        }
      }
    }
  );
}

// Kick off sequential loading starting with the priority image
if (AVATAR_IMAGES.length > 0) {
  loadAvatar(AVATAR_IMAGES[0], 0);
}

// --- Transition Logic ---
function updateGlitchTiming() {
  if (avatarState.phase === 'INIT') return;
  
  const dt = clock.getDelta();
  const now = clock.getElapsedTime();
  const timeInPhase = now - avatarState.transitionStart;
  
  const holdDuration = GLITCH_CYCLE_SECONDS - GLITCH_BURST_SECONDS;
  const transitionDuration = GLITCH_BURST_SECONDS;
  
  if (avatarState.phase === 'HOLD') {
    if (timeInPhase >= holdDuration) {
      avatarState.phase = 'TRANSITION';
      avatarState.transitionStart = now;
      
      if (avatarState.pool.length <= 1) {
        avatarState.nextSlot = avatarState.currentSlot;
        uniforms.uSelfTransition.value = 1.0;
      } else {
        const currentIdx = avatarState.pool.findIndex(e => e.sourceIndex === avatarState.currentSlot.sourceIndex);
        const nextIdx = (currentIdx >= 0) ? (currentIdx + 1) % avatarState.pool.length : 0;
        avatarState.nextSlot = avatarState.pool[nextIdx];
        uniforms.uSelfTransition.value = 0.0;
      }
      
      uniforms.uNextAvatar.value = avatarState.nextSlot.texture;
      uniforms.uNextResolution.value = avatarState.nextSlot.resolution;
      uniforms.uTransitionProgress.value = 0.0;
    }
  } else if (avatarState.phase === 'TRANSITION') {
    if (timeInPhase >= transitionDuration) {
      avatarState.phase = 'HOLD';
      avatarState.transitionStart = now;
      
      avatarState.currentSlot = avatarState.nextSlot;
      uniforms.uCurrentAvatar.value = avatarState.currentSlot.texture;
      uniforms.uCurrentResolution.value = avatarState.currentSlot.resolution;
      uniforms.uTransitionProgress.value = 0.0;
    } else {
      uniforms.uTransitionProgress.value = timeInPhase / transitionDuration;
    }
  }
}

// --- Mouse & Velocity Physics ---
const mouse = new THREE.Vector2(-2, -2); // Target mouse
const currentMouse = new THREE.Vector2(-2, -2); // Lerped mouse
let lastMousePos = new THREE.Vector2(-2, -2);

window.addEventListener('mousemove', (e) => {
  // NDC coordinates (-1 to 1)
  mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
  mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
});

window.addEventListener('touchmove', (e) => {
  if (e.touches.length > 0) {
    mouse.x = (e.touches[0].clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(e.touches[0].clientY / window.innerHeight) * 2 + 1;
  }
});

// --- Subject framing ---
// Nudged slightly right of center on desktop (was dead-center; a small
// offset reads more intentional against the centered nav/hero copy above).
function updateSubjectFraming() {
  const aspect = window.innerWidth / window.innerHeight;
  if (aspect < 0.9) {
    uniforms.uSubjectOffset.value.set(0.0, -0.001);
    uniforms.uSubjectScale.value = 0.82;
  } else {
    uniforms.uSubjectOffset.value.set(0.08, -0.04);
    uniforms.uSubjectScale.value = 1.0;
  }
}
updateSubjectFraming();

// --- Resize Handler ---
// Mobile browsers hide/show their address bar as you scroll, which changes
// window.innerHeight (and fires a real 'resize' event) without the window
// actually being resized by the user. Reacting to that mid-scroll snapped
// the portrait's cover-fit to the new height, reading as a sudden
// enlargement right as the hero was fading out. Width is what actually
// changes on a real resize or orientation change; height-only changes are
// almost always just the browser chrome, so those are ignored.
let lastResizeWidth = window.innerWidth;
window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (w === lastResizeWidth) return;
  lastResizeWidth = w;
  renderer.setSize(w, h);
  uniforms.uResolution.value.set(w, h);
  updateSubjectFraming();
});

// --- Hero fade on scroll ---
// The canvas is now pinned full-viewport (position:fixed in CSS) so the
// background smoke shows through every section, but the portrait itself
// should still only live in the hero -- fade it out over a fraction of the
// hero's own height so it's fully gone with room to spare before #app's
// boundary (and whatever section follows) scrolls into view. Shortened from
// 0.85 -- at that distance the portrait was often still partly visible by
// the time the boundary came into view, and since .scrim's own darkening is
// confined to #app, that read as the portrait "surviving" into the next
// section instead of cleanly fading away first.
function updateHeroFade() {
  // Stay fully opaque for a short initial scroll so the very first bit of
  // scrolling doesn't already let the smoke show through the portrait --
  // the fade only starts once you've scrolled a deliberate amount, not on
  // the very first pixel of movement.
  const holdDistance = 120;
  const fadeDistance = window.innerHeight * 0.55;
  const progress = Math.max(0, window.scrollY - holdDistance);
  const heroFade = THREE.MathUtils.clamp(1 - progress / fadeDistance, 0, 1);
  uniforms.uHeroFade.value = heroFade;

  // The mobile hero-text backdrop (.hero::before, see style.css) fades in as
  // a direct mirror of the portrait fading out -- one source of truth
  // instead of two independently-tuned scroll formulas that can drift out
  // of sync with each other.
  document.documentElement.style.setProperty('--hero-bg-opacity', 1 - heroFade);
}
window.addEventListener('scroll', updateHeroFade, { passive: true });
updateHeroFade();

// --- Render Loop ---
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);

  const time = clock.getElapsedTime();
  uniforms.uTime.value = time;

  // Lerp mouse for smooth, lag-free dampening
  currentMouse.lerp(mouse, 0.1);
  uniforms.uMouse.value.copy(currentMouse);

  // Velocity: fast moves widen the reveal radius briefly, then it decays.
  // Tuned much lower than before so normal cursor motion doesn't max it out.
  const dist = currentMouse.distanceTo(lastMousePos);
  const targetVelocity = Math.min(dist * 20.0, 1.0);
  uniforms.uVelocity.value = THREE.MathUtils.lerp(uniforms.uVelocity.value, targetVelocity, 0.08);

  lastMousePos.copy(currentMouse);

  updateGlitchTiming();

  renderer.render(scene, camera);
}

animate();
