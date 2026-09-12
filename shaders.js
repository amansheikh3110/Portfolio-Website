// --- Shaders for the WebGL Cinematic Scene ---

// Shared noise utilities (kept inline per-shader since GLSL has no module system).
const noiseGLSL = `
vec3 permute(vec3 x) { return mod(((x*34.0)+1.0)*x, 289.0); }
float snoise(vec2 v){
  const vec4 C = vec4(0.211324865405187, 0.366025403784439,
           -0.577350269189626, 0.024390243902439);
  vec2 i  = floor(v + dot(v, C.yy) );
  vec2 x0 = v -   i + dot(i, C.xx);
  vec2 i1;
  i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute( permute( i.y + vec3(0.0, i1.y, 1.0 ))
  + i.x + vec3(0.0, i1.x, 1.0 ));
  vec3 m = max(0.5 - vec3(dot(x0,x0), dot(x12.xy,x12.xy),
    dot(x12.zw,x12.zw)), 0.0);
  m = m*m;
  m = m*m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * ( a0*a0 + h*h );
  vec3 g;
  g.x  = a0.x  * x0.x  + h.x  * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

// 3 octaves is enough texture for full-screen smoke/edge noise and is
// meaningfully cheaper per-pixel than 4 -- this runs on two full-screen
// passes every frame, so octave count matters for frame time.
float fbm(vec2 st) {
    float value = 0.0;
    float amplitude = 0.5;
    for (int i = 0; i < 3; i++) {
        value += amplitude * snoise(st);
        st *= 2.08;
        amplitude *= 0.5;
    }
    return value;
}
`;

// 1. Background: restrained cinematic smoke + rare ember glints
export const smokeVertexShader = `
varying vec2 vUv;
void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// Ported from the user's stitch_cinematic_obsidian_ai_engineer_experience
// reference (code.html, ANIMATION_4 "Atmospheric Background WebGL Shader" --
// a volcanic smoke / subterranean magma shader). Their version drove u_mouse
// as raw pixel coordinates and sampled via gl_FragCoord/u_resolution; adapted
// here to this project's NDC uMouse (-1..1) and vUv convention, everything
// else kept faithful to their algorithm and palette.
export const smokeFragmentShader = `
uniform float uTime;
uniform vec2 uResolution;
uniform vec2 uMouse;
varying vec2 vUv;

${noiseGLSL}

void main() {
    vec2 st = vUv;
    vec2 aspect = vec2(uResolution.x / uResolution.y, 1.0);
    vec2 mouseNorm = uMouse * 0.5 + 0.5;
    float distToMouse = length((st - mouseNorm) * aspect);

    // Faithful port of the reference's exact drift coefficients -- no extra
    // speed multiplier and no UV-warping swirl (an earlier pass added one,
    // but the reference has none: its only mouse reactivity is the ember
    // fissures brightening near the cursor via mouseGlow below).
    vec2 q = vec2(fbm(st + 0.04 * uTime), fbm(st + vec2(1.0) - 0.03 * uTime));
    vec2 r = vec2(
        fbm(st + 1.0 * q + vec2(1.7, 9.2) + 0.06 * uTime),
        fbm(st + 1.0 * q + vec2(8.3, 2.8) + 0.05 * uTime)
    );

    float f = fbm(st + r);

    // Mouse proximity heat bias
    float mouseGlow = smoothstep(0.4, 0.0, distToMouse) * 0.25;

    // Obsidian base palette with rare deep ember fissures -- exact reference
    // values. An earlier pass brightened these to fix footer visibility, but
    // that just made the whole shader read as greyish/washed out everywhere
    // else; the footer fix belongs in the footer's own overlay opacity, not
    // in the shader's true colors.
    vec3 obsidian = vec3(0.02, 0.02, 0.025);
    vec3 basalt = vec3(0.05, 0.05, 0.06);
    vec3 ashSmoke = vec3(0.09, 0.09, 0.11);
    vec3 emberRed = vec3(0.85, 0.22, 0.04);
    vec3 moltenGold = vec3(1.0, 0.52, 0.1);

    vec3 col = mix(obsidian, basalt, clamp((f * f) * 3.0, 0.0, 1.0));
    col = mix(col, ashSmoke, clamp(length(q), 0.0, 0.6) * 0.4);

    // Controlled molten veins in deepest crevices
    float fissure = smoothstep(0.68, 0.82, f + mouseGlow);
    vec3 lava = mix(emberRed, moltenGold, smoothstep(0.72, 0.9, f));
    col = mix(col, lava, fissure * 0.45);

    // Vignette for cinematic dark boundaries
    float vignette = smoothstep(1.3, 0.3, length((st - 0.5) * vec2(uResolution.x / uResolution.y, 1.0)));
    col *= vignette;

    gl_FragColor = vec4(col, 1.0);
}
`;

// 2. Sparkles: sparse, slow, subtle embers
export const sparklesVertexShader = `
uniform float uTime;
attribute float aSize;
attribute vec3 aVelocity;
varying float vAlpha;

void main() {
    vec3 pos = position;
    pos.xy += aVelocity.xy * uTime * 0.05;

    pos.x = mod(pos.x + 6.0, 12.0) - 6.0;
    pos.y = mod(pos.y + 4.0, 8.0) - 4.0;

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    gl_PointSize = aSize * (24.0 / max(1.0, -mvPosition.z));

    vAlpha = 0.35 + 0.35 * sin(uTime * 1.3 + pos.x * 60.0 + pos.z * 20.0);
}
`;

export const sparklesFragmentShader = `
varying float vAlpha;

void main() {
    float d = distance(gl_PointCoord, vec2(0.5));
    float strength = 0.045 / max(d, 0.02) - 0.08;
    if (strength < 0.01) discard;

    vec3 color = vec3(0.98, 0.68, 0.4);
    gl_FragColor = vec4(color, strength * vAlpha * 0.7);
}
`;

// 3. Foreground: time-based Spider-Verse-style glitch switch between the two
// portraits (hover-reveal retired -- see the commented block below main()).
export const foregroundVertexShader = `
varying vec2 vUv;
void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// Cap on how many avatar images the glitch cycle can hold. GLSL ES 1.0
// (WebGL1) can't dynamically index a sampler array, so texture selection
// below uses a constant-index branch chain (sampleAvatar()) instead --
// raising this number means adding one more branch there AND bumping this
// constant; see main.js's AVATAR_IMAGES list for the actual image paths.
export const MAX_AVATAR_TEXTURES = 6;

export const foregroundFragmentShader = `
uniform sampler2D uCurrentAvatar;
uniform sampler2D uNextAvatar;
uniform vec2 uCurrentResolution;
uniform vec2 uNextResolution;
uniform float uTransitionProgress;
uniform float uSelfTransition;

uniform vec2 uMouse;
uniform vec2 uResolution;
uniform float uTime;
uniform float uVelocity;
uniform float uHasImages;
uniform vec2 uSubjectOffset;
uniform float uSubjectScale;
uniform float uBurstLength;
// 1 in the hero, fading to 0 as the page scrolls past it
uniform float uHeroFade;
// Elapsed uTime at the moment all avatar textures finished loading
uniform float uRevealTime;

varying vec2 vUv;

${noiseGLSL}



// "Cover" fit: fill the frame, cropping the image's longer axis, using the
// image's *actual* pixel resolution (was previously hardcoded and wrong).
vec2 getCoverUv(vec2 uv, vec2 screenRes, vec2 texRes) {
    float screenAspect = screenRes.x / screenRes.y;
    float texAspect = texRes.x / texRes.y;
    vec2 scale = screenAspect > texAspect
        ? vec2(1.0, texAspect / screenAspect)
        : vec2(screenAspect / texAspect, 1.0);
    return (uv - 0.5) * scale + 0.5;
}

float hash11(float p) {
    return fract(sin(p * 127.1) * 43758.5453123);
}
float hash21(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

void main() {
    if (uHasImages < 0.5) {
        discard;
    }

    vec2 framedUv = (vUv - 0.5 - uSubjectOffset) / uSubjectScale + 0.5;

    // --- Spider-Verse-style time-based glitch switch -----------------------
    // Every cycle: hold clean on the current portrait, then a short burst of
    // misregistered RGB channels + torn horizontal slices flickers between
    // "both realities" before settling on the next portrait in the sequence.
    // With N avatars loaded, this walks 0 -> 1 -> 2 -> ... -> N-1 -> 0.
    // Timing itself is controlled from main.js (GLITCH_CYCLE_SECONDS /
    // GLITCH_BURST_SECONDS), not here -- these are just the uniforms it feeds.
    float burstLen = uBurstLength;
    float safeTime = mod(uTime, 1000.0);

    // Intro glitch
    float sinceReveal = uTime - uRevealTime;
    float introBurst = (uRevealTime >= 0.0 && sinceReveal < burstLen) ? 1.0 : 0.0;
    float introProgress = clamp(sinceReveal / burstLen, 0.0, 1.0);

    // JS-driven transition
    float endOfCycleBurst = uTransitionProgress > 0.0 ? 1.0 : 0.0;
    float endOfCycleProgress = uTransitionProgress;

    float inBurst = max(endOfCycleBurst, introBurst);
    float burstProgress = introBurst > 0.5 ? introProgress : endOfCycleProgress;

    // Quantized "frame" so the glitch stutters
    float glitchFrame = floor(safeTime * 18.0);
    
    // Stable seed for the current burst based on time bucket
    float burstSeed = floor((uTime - (burstProgress * burstLen)) / 2.0);
    float tearAngle = hash11(burstSeed * 3.1 + 1.0) * 6.2831853;
    vec2 tearDir = vec2(cos(tearAngle), sin(tearAngle));
    vec2 tearPerp = vec2(-tearDir.y, tearDir.x);

    float numSlices = mix(14.0, 42.0, hash11(burstSeed * 7.7 + 2.0));
    float zigzagAmp = mix(0.0, 0.05, hash11(burstSeed * 5.3 + 3.0));
    float zigzagFreq = mix(6.0, 34.0, hash11(burstSeed * 9.1 + 4.0));

    vec2 centered = vUv - 0.5;
    float alongDir = dot(centered, tearDir);
    float alongPerp = dot(centered, tearPerp);

    float jag = sin(alongDir * zigzagFreq + burstSeed * 12.9) * zigzagAmp
              + (hash11(floor(alongDir * zigzagFreq * 1.7) + burstSeed * 4.1) - 0.5) * zigzagAmp;
    float bandCoord = alongPerp + jag;

    float sliceId = floor(bandCoord * numSlices);
    vec2 sliceSeed = vec2(sliceId, glitchFrame);

    float tearRoll = hash21(sliceSeed + 3.7);
    float tearAmount = (hash21(sliceSeed) - 0.5) * 0.14 * inBurst * step(0.5, tearRoll);

    // 0 = show the current avatar, 1 = show the next one
    float texPick = step(1.0 - burstProgress, hash21(sliceSeed + 9.1));
    float revealWeight = inBurst > 0.5 ? texPick : 0.0;

    vec2 uvImgA = getCoverUv(framedUv, uResolution, uCurrentResolution);
    vec2 uvImgB = getCoverUv(framedUv, uResolution, uNextResolution);
    if (introBurst > 0.5 || uSelfTransition > 0.5) {
        uvImgB = getCoverUv(framedUv, uResolution, uCurrentResolution);
    }
    
    vec2 uvA = uvImgA + tearDir * tearAmount;
    vec2 uvB = uvImgB + tearDir * tearAmount;

    // Misregistered RGB channels (comic-print chromatic split), amplitude
    // rising through the burst and wobbling at high frequency.
    float chroma = inBurst * (0.006 + 0.01 * sin(safeTime * 40.0 + sliceId)) * (0.35 + 0.65 * burstProgress);

    vec4 centerA = texture2D(uCurrentAvatar, uvA);
    vec4 texA;
    texA.r = texture2D(uCurrentAvatar, uvA + vec2(chroma, 0.0)).r;
    texA.g = centerA.g;
    texA.b = texture2D(uCurrentAvatar, uvA - vec2(chroma, 0.0)).b;
    texA.a = centerA.a;

    vec4 centerB, texB;
    if (introBurst > 0.5 || uSelfTransition > 0.5) {
        centerB = texture2D(uCurrentAvatar, uvB);
        texB.r = texture2D(uCurrentAvatar, uvB + vec2(chroma, 0.0)).r;
        texB.g = centerB.g;
        texB.b = texture2D(uCurrentAvatar, uvB - vec2(chroma, 0.0)).b;
        texB.a = centerB.a;
    } else {
        centerB = texture2D(uNextAvatar, uvB);
        texB.r = texture2D(uNextAvatar, uvB + vec2(chroma, 0.0)).r;
        texB.g = centerB.g;
        texB.b = texture2D(uNextAvatar, uvB - vec2(chroma, 0.0)).b;
        texB.a = centerB.a;
    }

    vec4 finalColor = mix(texA, texB, revealWeight);

    // Faint Ben-Day halftone dots, luminance-modulated, active only during
    // the burst -- a print-comic flourish that never touches the clean hold.
    float lum = dot(finalColor.rgb, vec3(0.299, 0.587, 0.114));
    vec2 dotGrid = fract(gl_FragCoord.xy / 5.0) - 0.5;
    float dotMask = smoothstep(lum * 0.6, lum * 0.6 + 0.05, length(dotGrid));
    finalColor.rgb = mix(finalColor.rgb, finalColor.rgb * 0.55, (1.0 - dotMask) * inBurst * 0.5);

    // Feather the crop edge so the cover-fit image blends into the
    // background layer instead of showing a hard rectangle. Based on the
    // current (A) avatar's bounds; B's own edge is close enough during the
    // brief burst that it isn't worth a second feather term.
    float edgeAlpha = smoothstep(0.0, 0.01, uvImgA.x) * smoothstep(1.0, 0.99, uvImgA.x) *
                      smoothstep(0.0, 0.01, uvImgA.y) * smoothstep(1.0, 0.99, uvImgA.y);

    finalColor.a *= edgeAlpha * uHeroFade;

    gl_FragColor = finalColor;
}

/* -------------------------------------------------------------------------
 * Retired: cursor-following reveal (hover-to-swap). Dropped in favor of the
 * time-based glitch switch above; kept here in case we bring hover back
 * later (e.g. combined with the glitch, or as an alternate trigger).
 *
 * vec2 aspect = vec2(uResolution.x / uResolution.y, 1.0);
 * vec2 mouseUv = uMouse * 0.5 + 0.5;
 * float dist = length((vUv - mouseUv) * aspect);
 * float radius = clamp(0.24 + uVelocity * 0.16, 0.0, 0.46);
 * float edgeNoise = fbm(vUv * 4.5 + uTime * 0.1) * 0.6
 *                  + fbm(vUv * 13.0 - uTime * 0.09) * 0.3;
 * float warpedDist = dist + edgeNoise * 0.075;
 * float mask = 1.0 - smoothstep(radius * 0.55, radius, warpedDist);
 * float ring = smoothstep(radius * 0.35, radius, warpedDist)
 *            * (1.0 - smoothstep(radius, radius * 1.7, warpedDist));
 * vec2 warpDir = vec2(
 *     snoise(vUv * 9.0 + uTime * 0.3),
 *     snoise(vUv * 9.0 + uTime * 0.3 + 50.0)
 * );
 * vec2 uvWarp = uvImg + warpDir * ring * 0.022;
 * vec4 texHelmet = texture2D(uTexture1, uvWarp);
 * vec4 texBare = texture2D(uTexture2, uvWarp);
 * vec4 finalColor = mix(texHelmet, texBare, mask);
 * vec3 rimColor = vec3(1.0, 0.58, 0.24);
 * finalColor.rgb += rimColor * ring * 0.45;
 * ------------------------------------------------------------------------- */
`;
