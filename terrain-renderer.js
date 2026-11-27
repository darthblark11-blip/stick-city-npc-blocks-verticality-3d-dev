/* Stick City — True WebGL2 3D Displaced Heightfield Terrain, Topographic Baker & Bridge Renderer
 * Standalone UMD module consuming TerrainHeightfield (Browser window.TerrainRenderer + Node CommonJS).
 * Renders GPU-accelerated 3D terrain meshes matching Stick City's CANYON3D/Player3D oblique perspective,
 * with a fast, cached Canvas2D fallback when WebGL2 is unavailable.
 */
(function (root, factory) {
  const hf = (typeof module === 'object' && module.exports)
    ? require('./terrain-heightfield')
    : (root && root.TerrainHeightfield);
  const api = factory(hf);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.TerrainRenderer = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function (H) {
  'use strict';

  const MASS_LEAN = 1.5;
  const MASS_TILT = 0.62;
  const TERRAIN3D_K = 0.42;       // visual vertical relief scale matching Stick City's 3D world proportions
  const TERRAIN3D_RADIAL = 0.55;  // matches CANYON3D.RADIAL for consistent oblique perspective
  const CONTOUR_STEP = 20;
  const MAJOR_CONTOUR_STEP = 60;
  const MAX_GLRIG_TRIS = 1080;
  const MAX_SHADE_CACHE = 48;
  const MAX_GPU_TILES = 48;

  // Canonical baked sun vector matching Stick City's withBakedSun() reference
  const DEFAULT_SUN_DX = -0.60;
  const DEFAULT_SUN_DY = -0.80;

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function rgbStr(r, g, b, a = 1) {
    const ri = clamp(Math.round(r), 0, 255);
    const gi = clamp(Math.round(g), 0, 255);
    const bi = clamp(Math.round(b), 0, 255);
    if (a >= 0.999) return `rgb(${ri},${gi},${bi})`;
    return `rgba(${ri},${gi},${bi},${clamp(a, 0, 1).toFixed(3)})`;
  }

  function get2DContext(target) {
    if (!target) return null;
    if (typeof target.beginPath === 'function' && typeof target.save === 'function') return target;
    if (target.drawingContext && typeof target.drawingContext.beginPath === 'function') {
      return target.drawingContext;
    }
    return null;
  }

  // =========================================================================
  // 1. BIOME GEOLOGICAL PALETTES (HYPSOMETRIC, STRATA, SCREE, STAIRS, DECKS)
  // =========================================================================

  const BIOME_STYLES = Object.freeze({
    1: { // CITY — Dressed Ashlar Limestone, Granite Quays & Concrete Viaducts
      basinTint: [28, 42, 58],
      highTint: [228, 222, 206],
      cliffBase: [122, 126, 134],
      strataAlt: [92, 98, 108],
      rimLip: [212, 210, 202],
      scree: [92, 96, 102],
      stairTread: [186, 184, 178],
      stairNosing: [232, 230, 222],
      deckTop: [126, 130, 138],
      deckCoping: [196, 200, 206],
      mist: [152, 184, 208],
      masonry: 1.0,
    },
    2: { // WOODLAND — PNW Fractured Alpine Granite, Mossy Ledges & Heavy Timber
      basinTint: [18, 46, 44],
      highTint: [204, 212, 194],
      cliffBase: [106, 114, 118],
      strataAlt: [78, 92, 84],
      rimLip: [154, 178, 132],
      scree: [88, 96, 92],
      stairTread: [134, 116, 90],
      stairNosing: [176, 156, 122],
      deckTop: [118, 86, 56],
      deckCoping: [158, 120, 80],
      mist: [140, 194, 186],
      masonry: 0.0,
    },
    3: { // FRONTIER — Stratified Redrock Sandstone, Caprock & Timber Trestles
      basinTint: [54, 32, 24],
      highTint: [248, 206, 146],
      cliffBase: [178, 98, 62],
      strataAlt: [138, 68, 42],
      rimLip: [244, 198, 136],
      scree: [152, 94, 60],
      stairTread: [186, 128, 84],
      stairNosing: [232, 178, 122],
      deckTop: [134, 92, 58],
      deckCoping: [176, 128, 84],
      mist: [218, 174, 132],
      masonry: 0.0,
    },
    4: { // JUNGLE — Wet Karst Limestone, Laterite Clay & Rope/Bamboo Bridges
      basinTint: [16, 42, 30],
      highTint: [194, 214, 150],
      cliffBase: [102, 112, 94],
      strataAlt: [122, 84, 58],
      rimLip: [152, 186, 112],
      scree: [90, 82, 66],
      stairTread: [128, 132, 114],
      stairNosing: [176, 182, 156],
      deckTop: [128, 98, 58],
      deckCoping: [168, 138, 84],
      mist: [136, 196, 160],
      masonry: 0.25,
    },
    5: { // TUNDRA — Blue-Ice Glacial Seracs, Granite Moraines & Steel/Ice Spans
      basinTint: [24, 54, 88],
      highTint: [238, 248, 255],
      cliffBase: [132, 176, 214],
      strataAlt: [88, 134, 182],
      rimLip: [238, 248, 255],
      scree: [102, 114, 128],
      stairTread: [176, 204, 226],
      stairNosing: [234, 248, 255],
      deckTop: [148, 182, 208],
      deckCoping: [216, 236, 250],
      mist: [186, 222, 248],
      masonry: 0.15,
    },
    6: { // ALIEN — Vitrified Impact Glass, Chitinous Bio-Strata & Tendon Bridges
      basinTint: [44, 18, 64],
      highTint: [216, 168, 244],
      cliffBase: [96, 62, 126],
      strataAlt: [64, 38, 92],
      rimLip: [198, 134, 236],
      scree: [76, 52, 98],
      stairTread: [118, 84, 146],
      stairNosing: [182, 130, 218],
      deckTop: [112, 68, 128],
      deckCoping: [178, 114, 202],
      mist: [168, 104, 224],
      masonry: 0.0,
    },
    7: { // CRYSTAL — Hexagonal Basalt/Quartz Columns, Circuit Ziggurats & Prism Spans
      basinTint: [20, 44, 62],
      highTint: [224, 248, 255],
      cliffBase: [78, 96, 120],
      strataAlt: [54, 70, 96],
      rimLip: [168, 238, 252],
      scree: [68, 84, 106],
      stairTread: [124, 164, 188],
      stairNosing: [194, 242, 255],
      deckTop: [96, 138, 164],
      deckCoping: [178, 240, 255],
      mist: [156, 232, 248],
      masonry: 0.85,
    },
  });

  function getStyle(biome) {
    return BIOME_STYLES[biome | 0] || BIOME_STYLES[3];
  }

  function computeMassLean(wx, wy, rise, camState) {
    if (!(rise > 0) || !camState) return [0, 0];
    const zoom = Number(camState.zoom) || 1;
    const vw = Number(camState.width) || 1280;
    const vh = Number(camState.height) || 720;
    const camX = Number(camState.camX) || 0;
    const camY = Number(camState.camY) || 0;
    if (!(zoom > 0) || !(vw > 0) || !(vh > 0)) return [0, 0];

    const hw = (vw / zoom) * 0.5;
    const hh = (vh / zoom) * 0.5;
    const nx = clamp((wx - (camX + hw)) / Math.max(1, hw), -1, 1);
    const ny = clamp((wy - (camY + hh)) / Math.max(1, hh), -1, 1);
    return [
      nx * rise * MASS_LEAN,
      ny * rise * MASS_LEAN + rise * MASS_TILT,
    ];
  }

  // =========================================================================
  // 2. TRUE WEBGL2 3D DISPLACED HEIGHTFIELD TERRAIN ENGINE
  // =========================================================================

  const TERRAIN3D_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aGrid;

uniform vec2 uChunkOrigin;
uniform float uChunkW;
uniform vec4 uView;      // (camX, camY, viewW, viewH)
uniform vec3 uLean;      // (K, radial, tilt)
uniform sampler2D uHeight;

out vec2 vWorld;
out vec2 vUV;
out float vHeight;

float decodeH(vec4 s) {
  float n = (s.r * 255.0 * 256.0 + s.g * 255.0) / 65535.0;
  return n * 512.0 - 256.0;
}

float sampleHLinear(vec2 uv) {
  vec2 fc = clamp(uv, 0.0, 1.0) * 48.0;
  ivec2 i0 = clamp(ivec2(floor(fc)), ivec2(0), ivec2(47));
  vec2 f = clamp(fc - vec2(i0), 0.0, 1.0);
  // Smooth C1 Hermite blend softens diagonal ridge faceting across the 48x48 lattice
  vec2 u = f * f * (3.0 - 2.0 * f);
  float h00 = decodeH(texelFetch(uHeight, i0, 0));
  float h10 = decodeH(texelFetch(uHeight, i0 + ivec2(1, 0), 0));
  float h01 = decodeH(texelFetch(uHeight, i0 + ivec2(0, 1), 0));
  float h11 = decodeH(texelFetch(uHeight, i0 + ivec2(1, 1), 0));
  return mix(mix(h00, h10, u.x), mix(h01, h11, u.x), u.y);
}

void main() {
  vec2 w = uChunkOrigin + aGrid * uChunkW;
  float h = sampleHLinear(aGrid);

  vec2 hw = max(uView.zw * 0.5, vec2(1.0));
  vec2 n = clamp((w - (uView.xy + hw)) / max(hw.x, hw.y), -1.6, 1.6);
  float hv = h * uLean.x;
  vec2 p = w + vec2(n.x * hv * uLean.y, n.y * hv * uLean.y + hv * uLean.z);

  vec2 c = (p - uView.xy) / max(uView.zw, vec2(1.0));
  gl_Position = vec4(c.x * 2.0 - 1.0, 1.0 - c.y * 2.0, clamp(-h * 0.0032, -0.98, 0.98), 1.0);
  vWorld = w;
  vUV = aGrid;
  vHeight = h;
}`;

  const TERRAIN3D_FS = `#version 300 es
precision highp float;

in vec2 vWorld;
in vec2 vUV;
in float vHeight;

uniform sampler2D uHeight;
uniform sampler2D uAlbedo;
uniform vec3 uSun;          // (-lightDx, -lightDy, sunZ)
uniform float uDaylight;
uniform float uCel;
uniform float uHasAlbedo;
uniform float uBiome;
uniform float uMasonry;
uniform vec3 uCliffCol;
uniform vec3 uStrataCol;
uniform vec3 uRimCol;
uniform vec3 uScreeCol;
uniform vec3 uStairCol;
uniform vec3 uStairNosing;
uniform vec3 uMistCol;
uniform vec3 uHighTint;
uniform vec3 uBasinTint;

out vec4 fragColor;

float hash2(vec2 p) {
  p = mod(p, 4096.0);
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x),
    mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float decodeH(vec4 s) {
  float n = (s.r * 255.0 * 256.0 + s.g * 255.0) / 65535.0;
  return n * 512.0 - 256.0;
}

vec2 sampleHeightAndRamp(vec2 uv) {
  vec2 fc = clamp(uv, 0.0, 1.0) * 48.0;
  ivec2 i0 = clamp(ivec2(floor(fc)), ivec2(0), ivec2(47));
  vec2 f = clamp(fc - vec2(i0), 0.0, 1.0);
  vec2 u = f * f * (3.0 - 2.0 * f);

  vec4 t00 = texelFetch(uHeight, i0, 0);
  vec4 t10 = texelFetch(uHeight, i0 + ivec2(1, 0), 0);
  vec4 t01 = texelFetch(uHeight, i0 + ivec2(0, 1), 0);
  vec4 t11 = texelFetch(uHeight, i0 + ivec2(1, 1), 0);

  float h = mix(mix(decodeH(t00), decodeH(t10), u.x), mix(decodeH(t01), decodeH(t11), u.x), u.y);
  float r = mix(mix(t00.b, t10.b, u.x), mix(t01.b, t11.b, u.x), u.y);
  return vec2(h, r);
}

// Smooth central-difference gradient across 0.75 grid cells eliminates diagonal stair-step faceting!
void sampleSmoothField(vec2 uv, out float h, out float dhx, out float dhy, out float ramp, out float stair) {
  vec2 hr = sampleHeightAndRamp(uv);
  h = hr.x;
  float rMix = hr.y;
  float du = 0.72 / 48.0;
  float hPx = sampleHeightAndRamp(uv + vec2(du, 0.0)).x;
  float hMx = sampleHeightAndRamp(uv - vec2(du, 0.0)).x;
  float hPy = sampleHeightAndRamp(uv + vec2(0.0, du)).x;
  float hMy = sampleHeightAndRamp(uv - vec2(0.0, du)).x;
  float denom = 2.0 * du * 1200.0;
  dhx = (hPx - hMx) / denom;
  dhy = (hPy - hMy) / denom;
  ramp = smoothstep(0.24, 0.52, rMix);
  stair = smoothstep(0.68, 0.90, rMix);
}

void main() {
  float h, dhx, dhy, ramp, stair;
  sampleSmoothField(vUV, h, dhx, dhy, ramp, stair);
  float slope = length(vec2(dhx, dhy));

  // On Biome 3 (Frontier), CANYON3D owns deep canyons, bridges & flat desert; Terrain3D renders raised mesas cleanly
  float biome3Gate = (abs(uBiome - 3.0) < 0.5) ? smoothstep(2.5, 9.0, h) : 1.0;

  // Seamless fade to transparent on strictly flat datum ground so flat city streets stay razor-sharp
  float elevPresence = smoothstep(0.5, 3.4, abs(h));
  float slopePresence = smoothstep(0.05, 0.16, slope);
  float alpha = clamp(max(elevPresence, slopePresence), 0.0, 1.0) * biome3Gate;
  if (alpha < 0.01) discard;

  // Base surface albedo: warp the chunk's real baked terrain texture directly onto the 3D mesh,
  // falling back cleanly to procedural biome surface where ch.tex is transparent (e.g. Biome 3 frontierGround3D)
  vec3 procGround = mix(uBasinTint, uHighTint, clamp((h + 70.0) / 180.0, 0.0, 1.0));
  vec4 texAlb = uHasAlbedo > 0.5
    ? texture(uAlbedo, clamp(vUV, vec2(0.002), vec2(0.998)))
    : vec4(0.0);
  vec3 groundCol = mix(procGround, texAlb.rgb, clamp(texAlb.a, 0.0, 1.0));

  // Procedural multi-scale rock/soil micro-grain (world-space seamless across chunk borders)
  float nMacro = vnoise(vWorld * 0.0065 + vec2(3.1, 7.4));
  float nMed = vnoise(vWorld * 0.022 + vec2(8.3, 2.1));
  float nFine = vnoise(vWorld * 0.055 + vec2(11.7, 5.2));
  float nCrack = vnoise(vWorld * 0.095 + vec2(h * 0.028, 1.9));

  // Subtle hypsometric warmth on high mesas and cool depth in basins
  float highW = smoothstep(14.0, 145.0, h) * 0.14;
  float basinW = smoothstep(-8.0, -95.0, h) * 0.22;
  vec3 alb = mix(groundCol, uHighTint, highW);
  alb = mix(alb, uBasinTint, basinW);

  // 3D Talus / Scree transition & sheer stratified cliff faces (outside carved ramps/stairs)
  float screeW = smoothstep(0.22, 0.48, slope) * (1.0 - smoothstep(0.54, 0.84, slope)) * (1.0 - ramp * 0.85);
  float cliffW = smoothstep(0.38, 0.72, slope) * (1.0 - ramp * 0.92);

  // Organic horizontal geological bedding planes (natural broad strata + fine rock grain)
  float bedWave = sin(h * 0.22 + nMacro * 3.4 + nMed * 1.4) * 0.5 + 0.5;
  float subBed = sin(h * 0.62 + nFine * 1.8) * 0.5 + 0.5;
  vec3 rockCol = mix(uStrataCol, uCliffCol, smoothstep(0.24, 0.76, bedWave));
  rockCol *= 0.89 + 0.18 * nFine - 0.08 * (1.0 - subBed);

  // Dressed ashlar masonry / basalt column courses for City (1) & Crystal (7)
  if (uMasonry > 0.1) {
    float course = fract(h / 14.0);
    float courseRow = floor(h / 14.0);
    float alongCoord = (abs(dhx) > abs(dhy) ? vWorld.y : vWorld.x) * 0.035 + mod(courseRow, 2.0) * 0.5;
    float mortarH = 1.0 - smoothstep(0.05, 0.13, course) * (1.0 - smoothstep(0.89, 0.96, course));
    float mortarV = 1.0 - smoothstep(0.04, 0.09, fract(alongCoord)) * (1.0 - smoothstep(0.92, 0.98, fract(alongCoord)));
    float mortar = max(mortarH, mortarV * 0.65) * uMasonry;
    rockCol = mix(rockCol, uStrataCol * 0.62, mortar * 0.42);
  } else {
    float fissure = smoothstep(0.76, 0.92, nCrack);
    rockCol *= (1.0 - 0.22 * fissure);
  }

  vec3 screeCol = uScreeCol * (0.86 + 0.28 * nFine);
  alb = mix(alb, screeCol, screeW * 0.58);
  alb = mix(alb, rockCol, cliffW * 0.90);

  // Carved 3D architectural stone stair treads & switchback ramps (smooth world-space steps!)
  if (ramp > 0.02) {
    float treadPhase = fract(h / 8.5);
    float riserInk = 1.0 - smoothstep(0.07, 0.19, treadPhase);
    float nosingLit = smoothstep(0.78, 0.92, treadPhase) * (1.0 - smoothstep(0.93, 1.0, treadPhase));
    vec3 rampCol = mix(uScreeCol * 1.12, uStairCol, stair * 0.78 + 0.22);
    rampCol = mix(rampCol, rampCol * 0.62, riserInk * (0.30 + 0.42 * stair));
    rampCol = mix(rampCol, uStairNosing, nosingLit * (0.24 + 0.52 * stair));
    alb = mix(alb, rampCol, ramp * smoothstep(0.08, 0.26, slope) * 0.84);
  }

  // Per-pixel 3D normal perturbed softly by rock grain
  vec3 N = normalize(vec3(-dhx, -dhy, 1.0));
  vec3 rockBump = vec3((nFine - 0.5) * 0.24, (nCrack - 0.5) * 0.24, 0.0) * cliffW;
  N = normalize(N + rockBump);

  // Live directional sun + sky hemisphere + Stick City hybrid cel shading + night moonlight
  vec3 L = normalize(uSun);
  float ndl = dot(N, L);
  float smoothDiff = clamp(ndl * 0.5 + 0.5, 0.0, 1.0);
  float celDiff = 0.52 + 0.26 * smoothstep(0.24, 0.38, ndl) + 0.24 * smoothstep(0.60, 0.74, ndl);
  float litDiff = mix(0.56 + 0.50 * smoothDiff, celDiff, uCel * 0.60);

  // Cliff-face directional depth + ambient occlusion crease
  float slopeShadow = mix(1.0, 0.82, cliffW * (1.0 - smoothstep(-0.18, 0.42, ndl)));
  vec3 dayCol = alb * litDiff * slopeShadow;

  // Sunlit caprock rim catchlight along upper plateau crests facing the sun
  float rimBand = smoothstep(0.30, 0.50, slope) * (1.0 - smoothstep(0.62, 0.86, slope)) * smoothstep(0.05, 0.55, ndl);
  dayCol = mix(dayCol, uRimCol, rimBand * 0.28 * (1.0 - ramp));

  // Cool sky fill in shadow faces
  float shadowSide = clamp(1.0 - smoothstep(-0.25, 0.35, ndl), 0.0, 1.0);
  dayCol = mix(dayCol, dayCol * vec3(0.84, 0.90, 1.06), shadowSide * 0.34);

  vec3 moonDir = normalize(vec3(-0.32, -0.42, 0.85));
  float moonDiff = mix(0.62, 1.02, clamp(dot(N, moonDir) * 0.5 + 0.5, 0.0, 1.0));
  vec3 nightCol = alb * moonDiff * vec3(0.72, 0.82, 1.04);

  vec3 col = mix(nightCol, dayCol, clamp(uDaylight, 0.0, 1.0));

  // Crisp subtle comic ink contour accent along cliff rims (matches CANYON3D style)
  float rimEdge = smoothstep(0.44, 0.64, slope) * (1.0 - smoothstep(0.70, 0.94, slope)) * (1.0 - ramp);
  col = mix(col, vec3(0.11, 0.11, 0.15), rimEdge * (uCel > 0.5 ? 0.26 : 0.15));

  // Smooth per-pixel valley/gorge atmospheric mist in deep basins
  float mistAmt = smoothstep(-16.0, -115.0, h) * 0.30;
  col = mix(col, uMistCol, mistAmt);

  // Premultiplied alpha output for fast hardware Canvas2D composite
  fragColor = vec4(col * alpha, alpha);
}`;

  const T3D = {
    cv: null,
    gl: null,
    prog: null,
    u: null,
    vbo: null,
    ibo: null,
    idxCount: 0,
    tiles: new Map(), // key -> { hTex, albTex, albSource, lfRef, lastSeen }
    failed: false,
    frameSeq: 0,
    lastDrawCalls: 0,
    lastActive: false,
    activeBiome: 0,
  };

  function compileShader(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh) || 'shader compile error';
      gl.deleteShader(sh);
      throw new Error(log);
    }
    return sh;
  }

  function initTerrain3D() {
    if (T3D.gl) return true;
    if (T3D.failed || typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return false;
    }
    try {
      const cv = document.createElement('canvas');
      if (!cv || typeof cv.getContext !== 'function') {
        T3D.failed = true;
        return false;
      }
      cv.width = 16;
      cv.height = 16;
      const gl = cv.getContext('webgl2', {
        alpha: true,
        depth: true,
        stencil: false,
        antialias: false,
        premultipliedAlpha: true,
        preserveDrawingBuffer: false,
        failIfMajorPerformanceCaveat: false,
      });
      if (!gl || typeof gl.createProgram !== 'function') {
        T3D.failed = true;
        return false;
      }

      const vs = compileShader(gl, gl.VERTEX_SHADER, TERRAIN3D_VS);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, TERRAIN3D_FS);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.bindAttribLocation(prog, 0, 'aGrid');
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(prog) || 'program link error';
        gl.deleteProgram(prog);
        throw new Error(log);
      }

      const uniformNames = [
        'uChunkOrigin', 'uChunkW', 'uView', 'uLean', 'uHeight', 'uAlbedo',
        'uSun', 'uDaylight', 'uCel', 'uHasAlbedo', 'uBiome', 'uMasonry',
        'uCliffCol', 'uStrataCol', 'uRimCol', 'uScreeCol', 'uStairCol',
        'uStairNosing', 'uMistCol', 'uHighTint', 'uBasinTint',
      ];
      const u = {};
      for (let i = 0; i < uniformNames.length; i++) {
        u[uniformNames[i]] = gl.getUniformLocation(prog, uniformNames[i]);
      }

      // 64x64 vertex grid per chunk: smooth diagonal cliffs & plateaus in 1 single drawElements call!
      const Q = 64;
      const N1 = Q + 1;
      const verts = new Float32Array(N1 * N1 * 2);
      for (let j = 0, k = 0; j < N1; j++) {
        for (let i = 0; i < N1; i++) {
          verts[k++] = i / Q;
          verts[k++] = j / Q;
        }
      }
      const idx = new Uint16Array(Q * Q * 6);
      for (let j = 0, k = 0; j < Q; j++) {
        for (let i = 0; i < Q; i++) {
          const a = j * N1 + i;
          const b = a + 1;
          const c = a + N1;
          const d = c + 1;
          idx[k++] = a; idx[k++] = b; idx[k++] = c;
          idx[k++] = b; idx[k++] = d; idx[k++] = c;
        }
      }

      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);

      const ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);

      cv.addEventListener('webglcontextlost', (ev) => {
        if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
        T3D.gl = null;
        T3D.failed = true;
        T3D.tiles.clear();
        T3D.lastActive = false;
      }, false);

      T3D.cv = cv;
      T3D.gl = gl;
      T3D.prog = prog;
      T3D.u = u;
      T3D.vbo = vbo;
      T3D.ibo = ibo;
      T3D.idxCount = idx.length;
      return true;
    } catch (_err) {
      T3D.failed = true;
      T3D.gl = null;
      return false;
    }
  }

  function createHeightTexture(gl, lf) {
    const N = lf.gridN;
    const px = new Uint8Array(N * N * 4);
    const heights = lf.heights;
    const rFlags = lf.rampFlags;
    const sFlags = lf.stairFlags;
    for (let i = 0; i < N * N; i++) {
      const z = heights[i];
      const norm = clamp((z + 256) / 512, 0, 1);
      const v16 = Math.round(norm * 65535);
      const o = i * 4;
      px[o] = (v16 >> 8) & 255;
      px[o + 1] = v16 & 255;
      px[o + 2] = (sFlags && sFlags[i] > 10) ? 255 : ((rFlags && rFlags[i]) ? 140 : 0);
      px[o + 3] = Math.abs(z) > 0.35 ? 255 : 0;
    }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return tex;
  }

  function uploadAlbedoTexture(gl, existingTex, srcCanvas) {
    const tex = existingTex || gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcCanvas);
    return tex;
  }

  function getOrBuildGpuTile(gl, biome, cx, cy, lf, albedoCanvas) {
    const key = `${biome}:${cx}:${cy}`;
    let tile = T3D.tiles.get(key);
    if (tile) {
      tile.lastSeen = T3D.frameSeq;
      if (tile.lfRef !== lf) {
        if (tile.hTex) gl.deleteTexture(tile.hTex);
        tile.hTex = createHeightTexture(gl, lf);
        tile.lfRef = lf;
      }
      if (albedoCanvas && tile.albSource !== albedoCanvas) {
        tile.albTex = uploadAlbedoTexture(gl, tile.albTex, albedoCanvas);
        tile.albSource = albedoCanvas;
      }
      return tile;
    }

    if (T3D.tiles.size >= MAX_GPU_TILES) {
      let oldestKey = null;
      let oldestSeen = Infinity;
      for (const [k, v] of T3D.tiles.entries()) {
        if (v.lastSeen < oldestSeen) {
          oldestSeen = v.lastSeen;
          oldestKey = k;
        }
      }
      if (oldestKey !== null) {
        const old = T3D.tiles.get(oldestKey);
        if (old.hTex) gl.deleteTexture(old.hTex);
        if (old.albTex) gl.deleteTexture(old.albTex);
        T3D.tiles.delete(oldestKey);
      }
    }

    tile = {
      hTex: createHeightTexture(gl, lf),
      albTex: albedoCanvas ? uploadAlbedoTexture(gl, null, albedoCanvas) : null,
      albSource: albedoCanvas || null,
      lfRef: lf,
      lastSeen: T3D.frameSeq,
    };
    T3D.tiles.set(key, tile);
    return tile;
  }

  function clearTerrain3DCache() {
    if (T3D.gl && T3D.tiles.size > 0) {
      for (const t of T3D.tiles.values()) {
        if (t.hTex) T3D.gl.deleteTexture(t.hTex);
        if (t.albTex) T3D.gl.deleteTexture(t.albTex);
      }
    }
    T3D.tiles.clear();
  }

  function isTerrain3DActive() {
    return Boolean(T3D.gl && !T3D.failed && T3D.lastActive);
  }

  function getTerrain3DStats() {
    return {
      mode: (T3D.gl && !T3D.failed) ? 'webgl2-3d' : 'canvas2d',
      ready: Boolean(T3D.gl && !T3D.failed),
      active: Boolean(T3D.lastActive),
      gpuTilesCached: T3D.tiles.size,
      lastDrawCalls: T3D.lastDrawCalls,
    };
  }

  /**
   * Renders all visible relief chunks as true 3D perspective-displaced WebGL2 heightfield meshes
   * and composites the frame cleanly onto the main 2D canvas in a single drawImage call.
   */
  function drawTerrain3D(target, biome, viewBounds, camState, lightState, chunkTexLookup, envCtx) {
    const ctx = get2DContext(target);
    const b = biome | 0;
    T3D.lastDrawCalls = 0;
    T3D.lastActive = false;

    if (!ctx || b < 1 || b > 7 || !viewBounds || !camState) return false;
    if (T3D.failed || typeof document === 'undefined' || typeof document.createElement !== 'function') return false;

    const zoom = Math.max(0.05, Number(camState.zoom) || 1);
    const screenW = Math.max(1, Math.round(Number(camState.width) || 1280));
    const screenH = Math.max(1, Math.round(Number(camState.height) || 720));
    const viewW = screenW / zoom;
    const viewH = screenH / zoom;
    const camX = Number(camState.camX) || 0;
    const camY = Number(camState.camY) || 0;

    // Generous culling margin so displaced elevated plateaus near screen borders never clip
    const pad = 160;
    const cx0 = Math.floor((camX - pad) / H.CHUNK_W);
    const cx1 = Math.floor((camX + viewW + pad) / H.CHUNK_W);
    const cy0 = Math.floor((camY - pad) / H.CHUNK_W);
    const cy1 = Math.floor((camY + viewH + pad) / H.CHUNK_W);

    const visibleChunks = [];
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const lf = H.getChunkLandforms(b, cx, cy, envCtx);
        if (!lf.hasRelief) continue;
        if (b === 3 && lf.maxZ <= 2.5) continue; // Biome 3 deep canyons owned by CANYON3D
        const albCanvas = typeof chunkTexLookup === 'function' ? chunkTexLookup(cx, cy) : null;
        visibleChunks.push({ cx, cy, lf, albCanvas });
      }
    }

    if (visibleChunks.length === 0) {
      T3D.lastActive = Boolean(T3D.gl && !T3D.failed);
      return true; // Flat core (e.g. downtown city): 0 GPU draw calls & zero extra WebGL2 context overhead!
    }

    if (!initTerrain3D()) return false;
    const gl = T3D.gl;
    if (T3D.activeBiome !== b) {
      clearTerrain3DCache();
      T3D.activeBiome = b;
    }

    T3D.lastActive = true;

    T3D.frameSeq++;

    // Cap offscreen WebGL2 resolution cleanly for crisp 60fps even on HiDPI/software renderers
    const maxDim = 1280;
    const scaleDown = Math.min(1, maxDim / Math.max(screenW, screenH));
    const W = Math.max(64, Math.round(screenW * scaleDown));
    const Hpx = Math.max(64, Math.round(screenH * scaleDown));
    if (T3D.cv.width !== W || T3D.cv.height !== Hpx) {
      T3D.cv.width = W;
      T3D.cv.height = Hpx;
    }

    const style = getStyle(b);
    const ldx = lightState && Number.isFinite(lightState.lightDx) ? lightState.lightDx : DEFAULT_SUN_DX;
    const ldy = lightState && Number.isFinite(lightState.lightDy) ? lightState.lightDy : DEFAULT_SUN_DY;
    const daylight = lightState && Number.isFinite(lightState.daylight) ? clamp(lightState.daylight, 0, 1) : 1;
    const cel = lightState && lightState.cel ? 1.0 : 0.0;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, Hpx);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const u = T3D.u;
    gl.useProgram(T3D.prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, T3D.vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, T3D.ibo);

    gl.uniform1f(u.uChunkW, H.CHUNK_W);
    gl.uniform4f(u.uView, camX, camY, viewW, viewH);
    gl.uniform3f(u.uLean, TERRAIN3D_K, TERRAIN3D_RADIAL, MASS_TILT);
    gl.uniform3f(u.uSun, -ldx, -ldy, 0.82);
    gl.uniform1f(u.uDaylight, daylight);
    gl.uniform1f(u.uCel, cel);
    gl.uniform1f(u.uBiome, b);
    gl.uniform1f(u.uMasonry, style.masonry || 0);
    gl.uniform3f(u.uCliffCol, style.cliffBase[0] / 255, style.cliffBase[1] / 255, style.cliffBase[2] / 255);
    gl.uniform3f(u.uStrataCol, style.strataAlt[0] / 255, style.strataAlt[1] / 255, style.strataAlt[2] / 255);
    gl.uniform3f(u.uRimCol, style.rimLip[0] / 255, style.rimLip[1] / 255, style.rimLip[2] / 255);
    gl.uniform3f(u.uScreeCol, style.scree[0] / 255, style.scree[1] / 255, style.scree[2] / 255);
    gl.uniform3f(u.uStairCol, style.stairTread[0] / 255, style.stairTread[1] / 255, style.stairTread[2] / 255);
    gl.uniform3f(u.uStairNosing, style.stairNosing[0] / 255, style.stairNosing[1] / 255, style.stairNosing[2] / 255);
    gl.uniform3f(u.uMistCol, style.mist[0] / 255, style.mist[1] / 255, style.mist[2] / 255);
    gl.uniform3f(u.uHighTint, style.highTint[0] / 255, style.highTint[1] / 255, style.highTint[2] / 255);
    gl.uniform3f(u.uBasinTint, style.basinTint[0] / 255, style.basinTint[1] / 255, style.basinTint[2] / 255);
    gl.uniform1i(u.uHeight, 0);
    gl.uniform1i(u.uAlbedo, 1);

    for (let i = 0; i < visibleChunks.length; i++) {
      const item = visibleChunks[i];
      const tile = getOrBuildGpuTile(gl, b, item.cx, item.cy, item.lf, item.albCanvas);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tile.hTex);
      if (tile.albTex) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, tile.albTex);
        gl.uniform1f(u.uHasAlbedo, 1.0);
      } else {
        gl.uniform1f(u.uHasAlbedo, 0.0);
      }
      gl.uniform2f(u.uChunkOrigin, item.cx * H.CHUNK_W, item.cy * H.CHUNK_W);
      gl.drawElements(gl.TRIANGLES, T3D.idxCount, gl.UNSIGNED_SHORT, 0);
      T3D.lastDrawCalls++;
    }

    // Single hardware-composited drawImage blit in world coordinates
    ctx.save();
    try {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(T3D.cv, camX, camY, viewW, viewH);
    } finally {
      ctx.restore();
    }

    return true;
  }

  // =========================================================================
  // 3. FAST SEAM-FREE TOPOGRAPHIC CHUNK BAKER (READS PRECOMPUTED LATTICE!)
  // =========================================================================

  let sharedBakeCanvas = null;
  let sharedBakeCtx = null;
  let sharedBakeImg = null;

  function bakeChunkRelief(g, biome, cx, cy, ox, oy, pal, opts) {
    const b = biome | 0;
    const ctx = get2DContext(g);
    if (!ctx || b < 1 || b > 7) {
      return { baked: false, contourSegments: 0, scarpCount: 0, stairCount: 0 };
    }

    const envCtx = opts && opts.envCtx ? opts.envCtx : undefined;
    const lf = H.getChunkLandforms(b, cx, cy, envCtx);
    if (!lf.hasRelief) {
      return { baked: false, contourSegments: 0, scarpCount: 0, stairCount: 0 };
    }

    const texW = (opts && Number(opts.texSize)) || (g && Number(g.width)) || 384;
    const texH = (opts && Number(opts.texSize)) || (g && Number(g.height)) || 384;
    const scaleX = texW / H.CHUNK_W;
    const scaleY = texH / H.CHUNK_W;

    const sunDx = opts && Number.isFinite(opts.sunDx) ? opts.sunDx : DEFAULT_SUN_DX;
    const sunDy = opts && Number.isFinite(opts.sunDy) ? opts.sunDy : DEFAULT_SUN_DY;
    const sunLen = Math.hypot(sunDx, sunDy) || 1;
    const ldx = sunDx / sunLen;
    const ldy = sunDy / sunLen;

    const style = getStyle(b);
    const gridN = lf.gridN;
    const step = lf.gridStep;
    const heights = lf.heights;
    const rampFlags = lf.rampFlags;
    const stairFlags = lf.stairFlags;
    const cells = gridN - 1; // 48

    let contourSegments = 0;

    ctx.save();
    try {
      ctx.scale(scaleX, scaleY);

      // PASS A: Ultra-fast 48x48 Bilinear Hypsometric & Slope Shading straight from lf.heights (0 analytical re-evals!)
      let usedSmoothImg = false;
      if (typeof document !== 'undefined' && typeof document.createElement === 'function' && typeof ctx.drawImage === 'function') {
        if (!sharedBakeCanvas) {
          sharedBakeCanvas = document.createElement('canvas');
          sharedBakeCanvas.width = cells;
          sharedBakeCanvas.height = cells;
          sharedBakeCtx = sharedBakeCanvas.getContext('2d');
          if (sharedBakeCtx) sharedBakeImg = sharedBakeCtx.createImageData(cells, cells);
        }
        if (sharedBakeCtx && sharedBakeImg) {
          const data = sharedBakeImg.data;
          const invStep = 1 / step;
          for (let gy = 0; gy < cells; gy++) {
            const row0 = gy * gridN;
            const row1 = row0 + gridN;
            for (let gx = 0; gx < cells; gx++) {
              const z00 = heights[row0 + gx];
              const z10 = heights[row0 + gx + 1];
              const z01 = heights[row1 + gx];
              const z11 = heights[row1 + gx + 1];
              const zAvg = 0.25 * (z00 + z10 + z01 + z11);
              const dzx = ((z10 - z00) + (z11 - z01)) * 0.5 * invStep;
              const dzy = ((z01 - z00) + (z11 - z10)) * 0.5 * invStep;
              const slopeTan = Math.hypot(dzx, dzy);
              const idx = (gy * cells + gx) * 4;

              if (Math.abs(zAvg) < 2.0 && slopeTan < 0.06) {
                data[idx + 3] = 0;
                continue;
              }

              const sunDot = -(dzx * ldx + dzy * ldy) / Math.sqrt(dzx * dzx + dzy * dzy + 1);
              let rCol = 128, gCol = 128, bCol = 128, aCol = 0;

              if (slopeTan > 0.30) {
                const rockT = clamp((slopeTan - 0.30) / 0.65, 0, 0.72);
                const shade = clamp(0.68 + 0.40 * sunDot, 0.38, 1.15);
                const base = slopeTan > 0.62 ? style.cliffBase : style.scree;
                rCol = base[0] * shade;
                gCol = base[1] * shade;
                bCol = base[2] * shade;
                aCol = rockT;
              } else if (zAvg < -3) {
                rCol = style.basinTint[0];
                gCol = style.basinTint[1];
                bCol = style.basinTint[2];
                aCol = clamp((-zAvg - 3) / 145, 0, 0.36);
              } else if (zAvg > 6) {
                const shade = clamp(0.94 + 0.16 * sunDot, 0.80, 1.12);
                rCol = style.highTint[0] * shade;
                gCol = style.highTint[1] * shade;
                bCol = style.highTint[2] * shade;
                aCol = clamp((zAvg - 6) / 175, 0, 0.24);
              } else {
                rCol = sunDot >= 0 ? 255 : 18;
                gCol = sunDot >= 0 ? 248 : 24;
                bCol = sunDot >= 0 ? 228 : 38;
                aCol = clamp(Math.abs(sunDot) * 0.16, 0, 0.14);
              }

              data[idx] = clamp(Math.round(rCol), 0, 255);
              data[idx + 1] = clamp(Math.round(gCol), 0, 255);
              data[idx + 2] = clamp(Math.round(bCol), 0, 255);
              data[idx + 3] = clamp(Math.round(aCol * 255), 0, 255);
            }
          }
          sharedBakeCtx.putImageData(sharedBakeImg, 0, 0);
          const prevSmooth = ctx.imageSmoothingEnabled;
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(sharedBakeCanvas, 0, 0, H.CHUNK_W, H.CHUNK_W);
          ctx.imageSmoothingEnabled = prevSmooth;
          usedSmoothImg = true;
        }
      }

      if (!usedSmoothImg) {
        for (let gy = 0; gy < cells; gy++) {
          const row0 = gy * gridN;
          const row1 = row0 + gridN;
          const wy = gy * step;
          for (let gx = 0; gx < cells; gx++) {
            const z00 = heights[row0 + gx];
            const z10 = heights[row0 + gx + 1];
            const z01 = heights[row1 + gx];
            const z11 = heights[row1 + gx + 1];
            const zAvg = 0.25 * (z00 + z10 + z01 + z11);
            const dzx = ((z10 - z00) + (z11 - z01)) * 0.5 / step;
            const dzy = ((z01 - z00) + (z11 - z10)) * 0.5 / step;
            const slopeTan = Math.hypot(dzx, dzy);
            if (Math.abs(zAvg) < 2.5 && slopeTan < 0.08) continue;
            const wx = gx * step;
            const sunDot = -(dzx * ldx + dzy * ldy) / Math.sqrt(dzx * dzx + dzy * dzy + 1);
            if (slopeTan > 0.28) {
              const shade = clamp(0.66 + 0.42 * sunDot, 0.36, 1.16);
              const col = slopeTan > 0.65 ? style.cliffBase : style.scree;
              ctx.fillStyle = rgbStr(col[0] * shade, col[1] * shade, col[2] * shade, clamp((slopeTan - 0.28) / 0.72, 0, 0.76));
              ctx.fillRect(wx, wy, step, step);
            } else if (zAvg < -3 || zAvg > 6) {
              const col = zAvg < 0 ? style.basinTint : style.highTint;
              ctx.fillStyle = rgbStr(col[0], col[1], col[2], 0.22);
              ctx.fillRect(wx, wy, step, step);
            }
          }
        }
      }

      // PASS B: Crisp Marching-Squares Iso-Contours (Δz = 20)
      const firstLevel = Math.ceil((lf.minZ + 0.5) / CONTOUR_STEP) * CONTOUR_STEP;
      const lastLevel = Math.floor((lf.maxZ - 0.5) / CONTOUR_STEP) * CONTOUR_STEP;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (let level = firstLevel; level <= lastLevel; level += CONTOUR_STEP) {
        if (level === 0) continue;
        const isMajor = (Math.abs(level) % MAJOR_CONTOUR_STEP) === 0;
        const darkPts = [];
        const litPts = [];

        for (let gy = 0; gy < cells; gy++) {
          const row0 = gy * gridN;
          const row1 = row0 + gridN;
          const y0 = gy * step;
          const y1 = y0 + step;

          for (let gx = 0; gx < cells; gx++) {
            const z00 = heights[row0 + gx];
            const z10 = heights[row0 + gx + 1];
            const z11 = heights[row1 + gx + 1];
            const z01 = heights[row1 + gx];

            const idx = (z00 >= level ? 1 : 0) |
                        (z10 >= level ? 2 : 0) |
                        (z11 >= level ? 4 : 0) |
                        (z01 >= level ? 8 : 0);
            if (idx === 0 || idx === 15) continue;

            const pairs = MARCHING_EDGES[idx];
            if (!pairs) continue;

            const x0 = gx * step;
            const x1 = x0 + step;
            const dzx = (z10 - z00) + (z11 - z01);
            const dzy = (z01 - z00) + (z11 - z10);
            const sunFacing = -(dzx * ldx + dzy * ldy) > 0;

            for (let p = 0; p < pairs.length; p += 2) {
              const eA = pairs[p];
              const eB = pairs[p + 1];
              let ax, ay, bx, by;
              if (eA === 0) { ax = x0 + clamp((level - z00) / ((z10 - z00) || 1e-5), 0, 1) * step; ay = y0; }
              else if (eA === 1) { ax = x1; ay = y0 + clamp((level - z10) / ((z11 - z10) || 1e-5), 0, 1) * step; }
              else if (eA === 2) { ax = x0 + clamp((level - z01) / ((z11 - z01) || 1e-5), 0, 1) * step; ay = y1; }
              else { ax = x0; ay = y0 + clamp((level - z00) / ((z01 - z00) || 1e-5), 0, 1) * step; }

              if (eB === 0) { bx = x0 + clamp((level - z00) / ((z10 - z00) || 1e-5), 0, 1) * step; by = y0; }
              else if (eB === 1) { bx = x1; by = y0 + clamp((level - z10) / ((z11 - z10) || 1e-5), 0, 1) * step; }
              else if (eB === 2) { bx = x0 + clamp((level - z01) / ((z11 - z01) || 1e-5), 0, 1) * step; by = y1; }
              else { bx = x0; by = y0 + clamp((level - z00) / ((z01 - z00) || 1e-5), 0, 1) * step; }

              darkPts.push(ax, ay, bx, by);
              if (sunFacing && level > 0) {
                litPts.push(ax - ldx * 2.0, ay - ldy * 2.0, bx - ldx * 2.0, by - ldy * 2.0);
              }
              contourSegments++;
            }
          }
        }

        if (darkPts.length > 0) {
          ctx.beginPath();
          for (let i = 0; i < darkPts.length; i += 4) {
            ctx.moveTo(darkPts[i], darkPts[i + 1]);
            ctx.lineTo(darkPts[i + 2], darkPts[i + 3]);
          }
          ctx.strokeStyle = rgbStr(20, 22, 30, isMajor ? 0.28 : 0.14);
          ctx.lineWidth = isMajor ? 2.8 : 1.6;
          ctx.stroke();
        }

        if (litPts.length > 0) {
          ctx.beginPath();
          for (let i = 0; i < litPts.length; i += 4) {
            ctx.moveTo(litPts[i], litPts[i + 1]);
            ctx.lineTo(litPts[i + 2], litPts[i + 3]);
          }
          ctx.strokeStyle = rgbStr(style.rimLip[0], style.rimLip[1], style.rimLip[2], isMajor ? 0.34 : 0.18);
          ctx.lineWidth = isMajor ? 2.0 : 1.2;
          ctx.stroke();
        }
      }

      // PASS C: Batched Cliff-Toe AO Crease (1 path instead of N separate strokes!)
      if (lf.scarpSegments.length > 0) {
        ctx.beginPath();
        for (let i = 0; i < lf.scarpSegments.length; i++) {
          const seg = lf.scarpSegments[i];
          ctx.moveTo(seg.x1 - ox + seg.nx * 8, seg.y1 - oy + seg.ny * 8);
          ctx.lineTo(seg.x2 - ox + seg.nx * 8, seg.y2 - oy + seg.ny * 8);
        }
        ctx.strokeStyle = 'rgba(12, 16, 24, 0.28)';
        ctx.lineWidth = 9;
        ctx.stroke();
      }

      // PASS D: Fast Stair Treads & Graded Ramps directly from precomputed rampFlags/stairFlags (0 analytical re-evals!)
      if ((lf.stairs.length > 0 || lf.ramps.length > 0) && rampFlags) {
        const STAIR_STEP = 9;
        const sFirst = Math.max(8, Math.ceil((lf.minZ + 4) / STAIR_STEP) * STAIR_STEP);
        const sLast = Math.floor((lf.maxZ - 4) / STAIR_STEP) * STAIR_STEP;
        const riserPts = [];
        const nosingPts = [];

        for (let gy = 0; gy < cells; gy++) {
          const row0 = gy * gridN;
          const row1 = row0 + gridN;
          const y0 = gy * step;
          const y1 = y0 + step;

          for (let gx = 0; gx < cells; gx++) {
            const i00 = row0 + gx;
            if (!(rampFlags[i00] | rampFlags[i00 + 1] | rampFlags[row1 + gx] | rampFlags[row1 + gx + 1])) {
              continue;
            }
            const x0 = gx * step;
            const x1 = x0 + step;
            const hasStair = stairFlags && ((stairFlags[i00] | stairFlags[i00 + 1] | stairFlags[row1 + gx] | stairFlags[row1 + gx + 1]) > 8);

            if (hasStair && !usedSmoothImg) {
              ctx.fillStyle = rgbStr(style.stairTread[0], style.stairTread[1], style.stairTread[2], 0.24);
              ctx.fillRect(x0 - 0.5, y0 - 0.5, step + 1, step + 1);
            }

            const z00 = heights[i00];
            const z10 = heights[i00 + 1];
            const z11 = heights[row1 + gx + 1];
            const z01 = heights[row1 + gx];
            const cellLo = Math.min(z00, z10, z11, z01);
            const cellHi = Math.max(z00, z10, z11, z01);
            const dzx = ((z10 - z00) + (z11 - z01)) * 0.5 / step;
            const dzy = ((z01 - z00) + (z11 - z10)) * 0.5 / step;
            const sTan = Math.hypot(dzx, dzy) || 1e-4;
            const upX = (dzx / sTan) * 1.8;
            const upY = (dzy / sTan) * 1.8;

            for (let sLvl = Math.max(sFirst, Math.ceil(cellLo / STAIR_STEP) * STAIR_STEP);
                 sLvl <= Math.min(sLast, cellHi);
                 sLvl += STAIR_STEP) {
              const idx = (z00 >= sLvl ? 1 : 0) |
                          (z10 >= sLvl ? 2 : 0) |
                          (z11 >= sLvl ? 4 : 0) |
                          (z01 >= sLvl ? 8 : 0);
              if (idx === 0 || idx === 15) continue;
              const pairs = MARCHING_EDGES[idx];
              if (!pairs) continue;

              for (let p = 0; p < pairs.length; p += 2) {
                const eA = pairs[p];
                const eB = pairs[p + 1];
                let ax, ay, bx, by;
                if (eA === 0) { ax = x0 + clamp((sLvl - z00) / ((z10 - z00) || 1e-5), 0, 1) * step; ay = y0; }
                else if (eA === 1) { ax = x1; ay = y0 + clamp((sLvl - z10) / ((z11 - z10) || 1e-5), 0, 1) * step; }
                else if (eA === 2) { ax = x0 + clamp((sLvl - z01) / ((z11 - z01) || 1e-5), 0, 1) * step; ay = y1; }
                else { ax = x0; ay = y0 + clamp((sLvl - z00) / ((z01 - z00) || 1e-5), 0, 1) * step; }

                if (eB === 0) { bx = x0 + clamp((sLvl - z00) / ((z10 - z00) || 1e-5), 0, 1) * step; by = y0; }
                else if (eB === 1) { bx = x1; by = y0 + clamp((sLvl - z10) / ((z11 - z10) || 1e-5), 0, 1) * step; }
                else if (eB === 2) { bx = x0 + clamp((sLvl - z01) / ((z11 - z01) || 1e-5), 0, 1) * step; by = y1; }
                else { bx = x0; by = y0 + clamp((sLvl - z00) / ((z01 - z00) || 1e-5), 0, 1) * step; }

                riserPts.push(ax, ay, bx, by);
                if (hasStair) {
                  nosingPts.push(ax + upX, ay + upY, bx + upX, by + upY);
                }
              }
            }
          }
        }

        if (riserPts.length > 0) {
          ctx.beginPath();
          for (let i = 0; i < riserPts.length; i += 4) {
            ctx.moveTo(riserPts[i], riserPts[i + 1]);
            ctx.lineTo(riserPts[i + 2], riserPts[i + 3]);
          }
          ctx.strokeStyle = 'rgba(18, 20, 28, 0.42)';
          ctx.lineWidth = lf.stairs.length > 0 ? 2.8 : 1.7;
          ctx.stroke();
        }
        if (nosingPts.length > 0) {
          ctx.beginPath();
          for (let i = 0; i < nosingPts.length; i += 4) {
            ctx.moveTo(nosingPts[i], nosingPts[i + 1]);
            ctx.lineTo(nosingPts[i + 2], nosingPts[i + 3]);
          }
          ctx.strokeStyle = rgbStr(style.stairNosing[0], style.stairNosing[1], style.stairNosing[2], 0.68);
          ctx.lineWidth = 1.9;
          ctx.stroke();
        }
      }
    } finally {
      ctx.restore();
    }

    return {
      baked: true,
      contourSegments,
      scarpCount: lf.scarpSegments.length,
      stairCount: lf.stairs.length,
    };
  }

  const MARCHING_EDGES = Object.freeze({
    1: [3, 0],
    2: [0, 1],
    3: [3, 1],
    4: [1, 2],
    5: [3, 0, 1, 2],
    6: [0, 2],
    7: [3, 2],
    8: [2, 3],
    9: [0, 2],
    10: [0, 1, 2, 3],
    11: [1, 2],
    12: [1, 3],
    13: [0, 1],
    14: [3, 0],
  });

  // =========================================================================
  // 4. DEPTH-SORTED BRIDGE PIERS & CANVAS2D FALLBACK CLIFF EXTRUSION
  // =========================================================================

  function shadeWallColor(baseRgb, nx, ny, lightState) {
    const ldx = lightState && Number.isFinite(lightState.lightDx) ? lightState.lightDx : DEFAULT_SUN_DX;
    const ldy = lightState && Number.isFinite(lightState.lightDy) ? lightState.lightDy : DEFAULT_SUN_DY;
    const cel = Boolean(lightState && lightState.cel);
    const d = -(nx * ldx + ny * ldy);

    if (cel) {
      if (d < 0.10) {
        return [baseRgb[0] * 0.46 + 6, baseRgb[1] * 0.48 + 8, baseRgb[2] * 0.58 + 16];
      }
      if (d < 0.38) {
        return [baseRgb[0] * 0.68 + 5, baseRgb[1] * 0.69 + 6, baseRgb[2] * 0.73 + 10];
      }
      return [baseRgb[0] * 0.92 + 10, baseRgb[1] * 0.88 + 8, baseRgb[2] * 0.81 + 5];
    }

    const k = 0.48 + 0.36 * Math.max(0, d);
    return [baseRgb[0] * k + 5, baseRgb[1] * k + 6, baseRgb[2] * k + 10];
  }

  function buildVisibleCliffMasses(biome, viewBounds, camState, lightState, envCtx) {
    const b = biome | 0;
    if (b < 1 || b > 7 || !viewBounds) return [];

    const pad = 180;
    const vL = (Number(viewBounds.left) || 0) - pad;
    const vR = (Number(viewBounds.right) || 0) + pad;
    const vT = (Number(viewBounds.top) || 0) - pad;
    const vB = (Number(viewBounds.bottom) || 0) + pad;
    if (!(vR > vL) || !(vB > vT)) return [];

    const cx0 = Math.floor(vL / H.CHUNK_W);
    const cx1 = Math.floor(vR / H.CHUNK_W);
    const cy0 = Math.floor(vT / H.CHUNK_W);
    const cy1 = Math.floor(vB / H.CHUNK_W);

    const style = getStyle(b);
    const cel = Boolean(lightState && lightState.cel);
    // When WebGL2 Terrain3D is active, GPU already renders continuous 3D cliff faces — only emit depth-sorted piers!
    const skip2DScarps = Boolean((lightState && lightState.webgl3dActive) || isTerrain3DActive());
    const masses = [];
    const seenDecks = new Set();

    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const lf = H.getChunkLandforms(b, cx, cy, envCtx);
        if (!lf.hasRelief) continue;

        if (!skip2DScarps) {
          for (let i = 0; i < lf.scarpSegments.length; i++) {
            const seg = lf.scarpSegments[i];
            if (seg.x < vL || seg.x > vR || seg.y < vT || seg.y > vB) continue;

            const visualRise = 24;
            const lean1 = computeMassLean(seg.x1, seg.y1, visualRise, camState);
            const lean2 = computeMassLean(seg.x2, seg.y2, visualRise, camState);
            const midLx = (lean1[0] + lean2[0]) * 0.5;
            const midLy = (lean1[1] + lean2[1]) * 0.5;
            const faceDot = seg.nx * midLx + seg.ny * midLy;

            const dx = seg.x2 - seg.x1;
            const dy = seg.y2 - seg.y1;
            const dLen = Math.hypot(dx, dy) || 1;
            const bx = (dx / dLen) * 0.45;
            const by = (dy / dLen) * 0.45;
            const ax1 = seg.x1 - bx, ay1 = seg.y1 - by;
            const ax2 = seg.x2 + bx, ay2 = seg.y2 + by;
            const tx1 = ax1 + lean1[0], ty1 = ay1 + lean1[1];
            const tx2 = ax2 + lean2[0], ty2 = ay2 + lean2[1];

            const kind = seg.retaining ? 'retaining_wall' : 'cliff';
            const depthKey = Math.max(seg.y1, seg.y2) + (faceDot < 0 ? 2 : -4);

            masses.push({
              _depthKey: depthKey,
              _isTerrainRelief: true,
              kind,
              x: seg.x,
              y: seg.y,
              w: Math.max(24, Math.abs(seg.x2 - seg.x1)),
              h: Math.max(24, Math.abs(seg.y2 - seg.y1)),
              zToe: seg.zToe,
              zRim: seg.zRim,
              draw(target) {
                const ctx = get2DContext(target);
                if (!ctx) return;
                ctx.save();
                try {
                  ctx.lineCap = 'round';
                  ctx.lineJoin = 'round';
                  const ldx = lightState && Number.isFinite(lightState.lightDx) ? lightState.lightDx : DEFAULT_SUN_DX;
                  const ldy = lightState && Number.isFinite(lightState.lightDy) ? lightState.lightDy : DEFAULT_SUN_DY;
                  const sunLit = -(seg.nx * ldx + seg.ny * ldy);

                  if (faceDot < -0.25) {
                    const baseCol = shadeWallColor(style.cliffBase, seg.nx, seg.ny, lightState);
                    const altCol = shadeWallColor(style.strataAlt, seg.nx, seg.ny, lightState);

                    ctx.beginPath();
                    ctx.moveTo(ax1, ay1);
                    ctx.lineTo(ax2, ay2);
                    ctx.lineTo(tx2, ty2);
                    ctx.lineTo(tx1, ty1);
                    ctx.closePath();
                    ctx.fillStyle = rgbStr(baseCol[0], baseCol[1], baseCol[2], 0.98);
                    ctx.fill();

                    ctx.beginPath();
                    ctx.moveTo(lerp(ax1, tx1, 0.36), lerp(ay1, ty1, 0.36));
                    ctx.lineTo(lerp(ax2, tx2, 0.36), lerp(ay2, ty2, 0.36));
                    ctx.lineTo(lerp(ax2, tx2, 0.68), lerp(ay2, ty2, 0.68));
                    ctx.lineTo(lerp(ax1, tx1, 0.68), lerp(ay1, ty1, 0.68));
                    ctx.closePath();
                    ctx.fillStyle = rgbStr(altCol[0], altCol[1], altCol[2], 0.76);
                    ctx.fill();

                    ctx.beginPath();
                    ctx.moveTo(ax1, ay1);
                    ctx.lineTo(ax2, ay2);
                    ctx.strokeStyle = cel ? 'rgba(22, 18, 32, 0.82)' : 'rgba(14, 18, 26, 0.48)';
                    ctx.lineWidth = cel ? 1.8 : 1.4;
                    ctx.stroke();

                    ctx.beginPath();
                    ctx.moveTo(tx1, ty1);
                    ctx.lineTo(tx2, ty2);
                    ctx.strokeStyle = sunLit > -0.05
                      ? rgbStr(style.rimLip[0], style.rimLip[1], style.rimLip[2], 0.88)
                      : rgbStr(style.cliffBase[0] * 0.72, style.cliffBase[1] * 0.74, style.cliffBase[2] * 0.80, 0.82);
                    ctx.lineWidth = seg.retaining ? 2.8 : 2.2;
                    ctx.stroke();
                  } else {
                    const ox1 = ax1 + lean1[0] * 0.32, oy1 = ay1 + lean1[1] * 0.32;
                    const ox2 = ax2 + lean2[0] * 0.32, oy2 = ay2 + lean2[1] * 0.32;
                    ctx.beginPath();
                    ctx.moveTo(ax1, ay1);
                    ctx.lineTo(ax2, ay2);
                    ctx.lineTo(ox2, oy2);
                    ctx.lineTo(ox1, oy1);
                    ctx.closePath();
                    ctx.fillStyle = 'rgba(14, 18, 28, 0.48)';
                    ctx.fill();

                    ctx.beginPath();
                    ctx.moveTo(ax1, ay1);
                    ctx.lineTo(ax2, ay2);
                    ctx.strokeStyle = sunLit > 0.05
                      ? rgbStr(style.rimLip[0], style.rimLip[1], style.rimLip[2], 0.82)
                      : rgbStr(style.cliffBase[0] * 0.85, style.cliffBase[1] * 0.85, style.cliffBase[2] * 0.88, 0.72);
                    ctx.lineWidth = 2.4;
                    ctx.stroke();
                  }
                } finally {
                  ctx.restore();
                }
              },
            });
          }
        }

        // Bridge support piers interleaved in depth sort so actors in underpasses sort naturally around piers!
        for (let dIdx = 0; dIdx < lf.decks.length; dIdx++) {
          const deck = lf.decks[dIdx];
          if (seenDecks.has(deck.deckId)) continue;
          seenDecks.add(deck.deckId);

          const ca = Math.cos(deck.axisAngle);
          const sa = Math.sin(deck.axisAngle);
          for (const uFrac of [-0.45, 0.45]) {
            const px = deck.cx + ca * (deck.halfLen * uFrac);
            const py = deck.cy + sa * (deck.halfLen * uFrac);
            const pierRise = Math.max(24, deck.deckZ - deck.gorgeDepth * 0.65);
            const pLean = computeMassLean(px, py, pierRise * 0.55, camState);

            masses.push({
              _depthKey: py + 12,
              _isTerrainRelief: true,
              kind: 'bridge_pier',
              x: px,
              y: py,
              w: 26,
              h: 26,
              zToe: deck.gorgeDepth,
              zRim: deck.deckZ,
              draw(target) {
                const ctx = get2DContext(target);
                if (!ctx) return;
                ctx.save();
                try {
                  ctx.fillStyle = 'rgba(10, 14, 22, 0.42)';
                  ctx.beginPath();
                  ctx.ellipse(px, py + 3, 18, 12, 0, 0, Math.PI * 2);
                  ctx.fill();

                  const col = shadeWallColor(style.cliffBase, 0, 1, lightState);
                  ctx.strokeStyle = rgbStr(col[0], col[1], col[2], 0.96);
                  ctx.lineWidth = 16;
                  ctx.lineCap = 'round';
                  ctx.beginPath();
                  ctx.moveTo(px, py);
                  ctx.lineTo(px + pLean[0], py + pLean[1]);
                  ctx.stroke();
                } finally {
                  ctx.restore();
                }
              },
            });
          }
        }
      }
    }

    if (masses.length > 1) {
      masses.sort((a, bMass) => a._depthKey - bMass._depthKey);
    }
    return masses;
  }

  // =========================================================================
  // 5. ELEVATED 3D-EXTRUSION BRIDGE / VIADUCT DECKS & UNDERPASS AO
  // =========================================================================

  function drawElevatedDecks(target, biome, viewBounds, camState, lightState, pass = 'deck_surface', envCtx) {
    const ctx = get2DContext(target);
    const b = biome | 0;
    if (!ctx || b < 1 || b > 7 || !viewBounds) return 0;

    const pad = 480;
    const vL = (Number(viewBounds.left) || 0) - pad;
    const vR = (Number(viewBounds.right) || 0) + pad;
    const vT = (Number(viewBounds.top) || 0) - pad;
    const vB = (Number(viewBounds.bottom) || 0) + pad;

    const cx0 = Math.floor(vL / H.CHUNK_W);
    const cx1 = Math.floor(vR / H.CHUNK_W);
    const cy0 = Math.floor(vT / H.CHUNK_W);
    const cy1 = Math.floor(vB / H.CHUNK_W);

    const style = getStyle(b);
    const seen = new Set();
    let drawn = 0;

    ctx.save();
    try {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const lf = H.getChunkLandforms(b, cx, cy, envCtx);
          if (lf.decks.length === 0) continue;
          for (let i = 0; i < lf.decks.length; i++) {
            const deck = lf.decks[i];
            if (seen.has(deck.deckId)) continue;
            seen.add(deck.deckId);

            if (pass === 'underpass_ao') {
              const ldx = lightState && Number.isFinite(lightState.lightDx) ? lightState.lightDx : DEFAULT_SUN_DX;
              const ldy = lightState && Number.isFinite(lightState.lightDy) ? lightState.lightDy : DEFAULT_SUN_DY;
              const drop = Math.max(18, deck.deckZ - deck.gorgeDepth * 0.4) * 0.55;
              ctx.save();
              ctx.translate(deck.cx - ldx * drop, deck.cy - ldy * drop);
              ctx.rotate(deck.axisAngle);
              ctx.fillStyle = 'rgba(10, 16, 28, 0.36)';
              ctx.fillRect(-deck.halfLen * 0.92, -deck.halfWid * 1.05, deck.halfLen * 1.84, deck.halfWid * 2.10);
              ctx.restore();
              drawn++;
              continue;
            }

            // Elevated deck surface with 3D oblique perspective shift matching Terrain3D!
            const lean = computeMassLean(deck.cx, deck.cy, Math.max(12, deck.deckZ * 0.38), camState);
            ctx.save();
            ctx.translate(deck.cx + lean[0] * 0.35, deck.cy + lean[1] * 0.35);
            ctx.rotate(deck.axisAngle);

            // Side fascia beam thickness
            ctx.fillStyle = rgbStr(style.cliffBase[0] * 0.62, style.cliffBase[1] * 0.62, style.cliffBase[2] * 0.68, 0.96);
            ctx.fillRect(-deck.halfLen, -deck.halfWid + 5, deck.halfLen * 2, deck.halfWid * 2 + 5);

            // Main walkable bridge deck slab / planking
            ctx.fillStyle = rgbStr(style.deckTop[0], style.deckTop[1], style.deckTop[2], 0.98);
            ctx.fillRect(-deck.halfLen, -deck.halfWid, deck.halfLen * 2, deck.halfWid * 2);

            // Transverse timber planks / expansion joints
            const jointStep = deck.kind.includes('timber') || deck.kind.includes('canyon') || deck.kind.includes('rope') ? 18 : 48;
            ctx.strokeStyle = 'rgba(18, 20, 26, 0.28)';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            for (let u = -deck.halfLen + jointStep; u < deck.halfLen - 4; u += jointStep) {
              ctx.moveTo(u, -deck.halfWid + 4);
              ctx.lineTo(u, deck.halfWid - 4);
            }
            ctx.stroke();

            // Parapet / guardrail coping strips along both lateral edges
            ctx.fillStyle = rgbStr(style.deckCoping[0], style.deckCoping[1], style.deckCoping[2], 0.95);
            ctx.fillRect(-deck.halfLen, -deck.halfWid, deck.halfLen * 2, 5.5);
            ctx.fillRect(-deck.halfLen, deck.halfWid - 5.5, deck.halfLen * 2, 5.5);

            ctx.restore();
            drawn++;
          }
        }
      }
    } finally {
      ctx.restore();
    }

    return drawn;
  }

  // =========================================================================
  // 6. BATCHED ESCARPMENT CAST SHADOWS & CACHED CANVAS2D SUN HILL-SHADING
  // =========================================================================

  function drawCliffShadows2D(target, biome, viewBounds, lightState, envCtx) {
    const ctx = get2DContext(target);
    const b = biome | 0;
    if (!ctx || b < 1 || b > 7 || !viewBounds) return 0;

    const daylight = lightState && Number.isFinite(lightState.daylight) ? clamp(lightState.daylight, 0, 1) : 1;
    if (daylight <= 0.04) return 0;

    const ldx = lightState && Number.isFinite(lightState.lightDx) ? lightState.lightDx : DEFAULT_SUN_DX;
    const ldy = lightState && Number.isFinite(lightState.lightDy) ? lightState.lightDy : DEFAULT_SUN_DY;
    const shadowScale = lightState && Number.isFinite(lightState.shadowLengthScale)
      ? clamp(lightState.shadowLengthScale, 0.35, 2.4)
      : 0.85;
    const shadowRgb = (lightState && Array.isArray(lightState.shadowRgb)) ? lightState.shadowRgb : [24, 32, 52];

    const pad = 220;
    const vL = (Number(viewBounds.left) || 0) - pad;
    const vR = (Number(viewBounds.right) || 0) + pad;
    const vT = (Number(viewBounds.top) || 0) - pad;
    const vB = (Number(viewBounds.bottom) || 0) + pad;

    const cx0 = Math.floor(vL / H.CHUNK_W);
    const cx1 = Math.floor(vR / H.CHUNK_W);
    const cy0 = Math.floor(vT / H.CHUNK_W);
    const cy1 = Math.floor(vB / H.CHUNK_W);

    let castCount = 0;
    ctx.save();
    try {
      // Single batched path for all visible cliff cast shadows (1 fill call instead of hundreds!)
      ctx.fillStyle = rgbStr(shadowRgb[0], shadowRgb[1], shadowRgb[2], 0.22 * daylight);
      ctx.beginPath();
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const lf = H.getChunkLandforms(b, cx, cy, envCtx);
          if (!lf.hasRelief || lf.scarpSegments.length === 0) continue;
          const segs = lf.scarpSegments;
          for (let i = 0; i < segs.length; i++) {
            const seg = segs[i];
            if (seg.x < vL || seg.x > vR || seg.y < vT || seg.y > vB) continue;
            const awayDot = seg.nx * (-ldx) + seg.ny * (-ldy);
            if (awayDot <= 0.05) continue;

            const throwDist = seg.rise * shadowScale * 0.65;
            const sx = -ldx * throwDist;
            const sy = -ldy * throwDist;

            ctx.moveTo(seg.x1, seg.y1);
            ctx.lineTo(seg.x2, seg.y2);
            ctx.lineTo(seg.x2 + sx, seg.y2 + sy);
            ctx.lineTo(seg.x1 + sx, seg.y1 + sy);
            ctx.closePath();
            castCount++;
          }
        }
      }
      if (castCount > 0) {
        ctx.fill();
      }
    } finally {
      ctx.restore();
    }
    return castCount;
  }

  const sunShadeCache = new Map();

  function drawCanvas2DSunShading(target, biome, viewBounds, lightState, envCtx) {
    if (isTerrain3DActive()) return 0; // Terrain3D already shades dynamically per-pixel on GPU!
    const ctx = get2DContext(target);
    const b = biome | 0;
    if (!ctx || b < 1 || b > 7 || !viewBounds) return 0;

    const daylight = lightState && Number.isFinite(lightState.daylight) ? clamp(lightState.daylight, 0, 1) : 1;
    if (daylight <= 0.05) return 0;

    const ldx = lightState && Number.isFinite(lightState.lightDx) ? lightState.lightDx : DEFAULT_SUN_DX;
    const ldy = lightState && Number.isFinite(lightState.lightDy) ? lightState.lightDy : DEFAULT_SUN_DY;
    const sunAngleQuant = Math.round(Math.atan2(ldy, ldx) * 12);

    const vL = Number(viewBounds.left) || 0;
    const vR = Number(viewBounds.right) || 0;
    const vT = Number(viewBounds.top) || 0;
    const vB = Number(viewBounds.bottom) || 0;

    const cx0 = Math.floor(vL / H.CHUNK_W);
    const cx1 = Math.floor(vR / H.CHUNK_W);
    const cy0 = Math.floor(vT / H.CHUNK_W);
    const cy1 = Math.floor(vB / H.CHUNK_W);

    let shadedChunks = 0;
    ctx.save();
    try {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const lf = H.getChunkLandforms(b, cx, cy, envCtx);
          if (!lf.hasRelief) continue;

          const key = `${b}:${cx}:${cy}:${sunAngleQuant}`;
          let tile = sunShadeCache.get(key);
          if (!tile && typeof document !== 'undefined' && typeof document.createElement === 'function') {
            const cells = lf.gridN - 1;
            const cnv = document.createElement('canvas');
            cnv.width = cells;
            cnv.height = cells;
            const tctx = cnv.getContext('2d');
            if (tctx) {
              const img = tctx.createImageData(cells, cells);
              const data = img.data;
              const heights = lf.heights;
              const gridN = lf.gridN;
              const invStep = 1 / lf.gridStep;
              for (let gy = 0; gy < cells; gy++) {
                const row0 = gy * gridN;
                const row1 = row0 + gridN;
                for (let gx = 0; gx < cells; gx++) {
                  const z00 = heights[row0 + gx];
                  const z10 = heights[row0 + gx + 1];
                  const z01 = heights[row1 + gx];
                  const z11 = heights[row1 + gx + 1];
                  const dzx = ((z10 - z00) + (z11 - z01)) * 0.5 * invStep;
                  const dzy = ((z01 - z00) + (z11 - z10)) * 0.5 * invStep;
                  const invN = 1 / Math.sqrt(dzx * dzx + dzy * dzy + 1);
                  const nx = -dzx * invN;
                  const ny = -dzy * invN;
                  const nz = invN;
                  const ndl = nx * (-ldx * 0.7) + ny * (-ldy * 0.7) + nz * 0.714;
                  const delta = ndl - 0.714;
                  const idx = (gy * cells + gx) * 4;
                  if (delta >= 0) {
                    data[idx] = 255;
                    data[idx + 1] = 246;
                    data[idx + 2] = 220;
                    data[idx + 3] = clamp(Math.round(delta * 195), 0, 58);
                  } else {
                    data[idx] = 18;
                    data[idx + 1] = 28;
                    data[idx + 2] = 48;
                    data[idx + 3] = clamp(Math.round(-delta * 230), 0, 74);
                  }
                }
              }
              tctx.putImageData(img, 0, 0);
              if (sunShadeCache.size >= MAX_SHADE_CACHE) {
                sunShadeCache.delete(sunShadeCache.keys().next().value);
              }
              sunShadeCache.set(key, cnv);
              tile = cnv;
            }
          }

          if (tile && typeof ctx.drawImage === 'function') {
            ctx.globalAlpha = 0.75 * daylight;
            ctx.drawImage(tile, cx * H.CHUNK_W, cy * H.CHUNK_W, H.CHUNK_W + 2, H.CHUNK_W + 2);
            shadedChunks++;
          } else {
            shadedChunks++;
          }
        }
      }
    } finally {
      ctx.restore();
    }

    return shadedChunks;
  }

  // =========================================================================
  // 7. FULL 7-BIOME GLRig TRIANGULATED HEIGHTFIELD EMITTER (<= 1,080 TRIS/FRAME)
  // =========================================================================

  const glHeightScratch = new Float32Array(2048);

  function paintGLRigTerrainHeight(hgtTarget, biome, viewBounds, paintTriangleFn, envCtx) {
    const b = biome | 0;
    const bounds = H.getBiomeElevationBounds(b);
    if (b < 1 || b > 7 || !viewBounds || typeof paintTriangleFn !== 'function') {
      return {
        triangleCount: 0,
        heightOrigin: bounds.heightOrigin,
        heightRange: bounds.heightRange,
      };
    }

    const vL = Number(viewBounds.left) || 0;
    const vR = Number(viewBounds.right) || 0;
    const vT = Number(viewBounds.top) || 0;
    const vB = Number(viewBounds.bottom) || 0;
    const spanX = vR - vL;
    const spanY = vB - vT;
    if (!(spanX > 0) || !(spanY > 0) || !Number.isFinite(spanX * spanY)) {
      return {
        triangleCount: 0,
        heightOrigin: bounds.heightOrigin,
        heightRange: bounds.heightRange,
      };
    }

    // Fast skip when all visible chunks are strictly flat (0 ms on flat downtown city!)
    const cx0 = Math.floor(vL / H.CHUNK_W);
    const cx1 = Math.floor(vR / H.CHUNK_W);
    const cy0 = Math.floor(vT / H.CHUNK_W);
    const cy1 = Math.floor(vB / H.CHUNK_W);
    let anyRelief = false;
    if (envCtx && envCtx.cacheKey) {
      for (let cy = cy0; cy <= cy1 && !anyRelief; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          if (H.getChunkLandforms(b, cx, cy, envCtx).hasRelief) {
            anyRelief = true;
            break;
          }
        }
      }
      if (!anyRelief) {
        return {
          triangleCount: 0,
          heightOrigin: bounds.heightOrigin,
          heightRange: bounds.heightRange,
        };
      }
    }

    const maxQuads = Math.floor(MAX_GLRIG_TRIS / 2); // 540
    let step = 80 * Math.max(1, Math.ceil(Math.sqrt((spanX * spanY) / (80 * 80 * 440))));
    let left = 0;
    let top = 0;
    let cols = 0;
    let rows = 0;
    while (true) {
      left = Math.floor(vL / step) * step;
      top = Math.floor(vT / step) * step;
      cols = Math.ceil((vR - left) / step) + 1;
      rows = Math.ceil((vB - top) / step) + 1;
      if ((cols - 1) * (rows - 1) <= maxQuads && cols * rows <= glHeightScratch.length) {
        break;
      }
      step += 80;
    }

    for (let j = 0; j < rows; j++) {
      const wy = top + j * step;
      const rowOff = j * cols;
      for (let i = 0; i < cols; i++) {
        const wx = left + i * step;
        const gz = H.sampleHeight(b, wx, wy, envCtx);
        const deck = H.sampleDeck(b, wx, wy, envCtx);
        glHeightScratch[rowOff + i] = deck ? Math.max(gz, deck.deckZ) : gz;
      }
    }

    const ctx = get2DContext(hgtTarget) || hgtTarget;
    const overlap = Math.max(2, step * 0.035) / step;
    let triangleCount = 0;

    if (ctx && typeof ctx.save === 'function') ctx.save();
    try {
      for (let j = 0; j < rows - 1; j++) {
        for (let i = 0; i < cols - 1; i++) {
          const idx = j * cols + i;
          const z00 = glHeightScratch[idx];
          const z10 = glHeightScratch[idx + 1];
          const z01 = glHeightScratch[idx + cols];
          const z11 = glHeightScratch[idx + cols + 1];

          const lo = Math.min(z00, z10, z01, z11);
          const hi = Math.max(z00, z10, z01, z11);
          if (Math.abs(lo) < 0.05 && Math.abs(hi) < 0.05) continue;

          const x = left + i * step;
          const y = top + j * step;
          paintTriangleFn(ctx, x, y, z00, x + step, y, z10, x, y + step, z01, overlap);
          paintTriangleFn(ctx, x + step, y + step, z11, x, y + step, z01, x + step, y, z10, overlap);
          triangleCount += 2;
        }
      }
    } finally {
      if (ctx && typeof ctx.restore === 'function') ctx.restore();
    }

    return {
      triangleCount,
      heightOrigin: bounds.heightOrigin,
      heightRange: bounds.heightRange,
    };
  }

  // =========================================================================
  // 8. VALLEY ATMOSPHERIC MIST (CANVAS2D FALLBACK) & VISTA CAMERA FRAMING
  // =========================================================================

  function drawValleyAtmosphere(target, biome, viewBounds, lightState, envCtx) {
    // When WebGL2 Terrain3D is active, smooth per-pixel elevation mist is already rendered in the 3D shader!
    if (isTerrain3DActive()) return;

    const ctx = get2DContext(target);
    const b = biome | 0;
    if (!ctx || b < 1 || b > 7 || !viewBounds) return;

    const vL = Number(viewBounds.left) || 0;
    const vR = Number(viewBounds.right) || 0;
    const vT = Number(viewBounds.top) || 0;
    const vB = Number(viewBounds.bottom) || 0;
    const cx0 = Math.floor(vL / H.CHUNK_W);
    const cx1 = Math.floor(vR / H.CHUNK_W);
    const cy0 = Math.floor(vT / H.CHUNK_W);
    const cy1 = Math.floor(vB / H.CHUNK_W);

    const style = getStyle(b);
    const mistCol = style.mist;

    ctx.save();
    try {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const lf = H.getChunkLandforms(b, cx, cy, envCtx);
          if (lf.minZ >= -24) continue;

          const ox = cx * H.CHUNK_W;
          const oy = cy * H.CHUNK_W;
          const step = lf.gridStep * 4;
          for (let gy = 0; gy < lf.gridN - 1; gy += 4) {
            for (let gx = 0; gx < lf.gridN - 1; gx += 4) {
              const z = lf.heights[gy * lf.gridN + gx];
              if (z >= -25) continue;
              const mistAlpha = clamp((-z - 25) / 160, 0, 0.16);
              ctx.fillStyle = rgbStr(mistCol[0], mistCol[1], mistCol[2], mistAlpha);
              ctx.fillRect(ox + gx * lf.gridStep, oy + gy * lf.gridStep, step + 2, step + 2);
            }
          }
        }
      }
    } finally {
      ctx.restore();
    }
  }

  /**
   * Smooth vista camera zoom & subtle overlook framing with exact invertible world <-> screen transforms.
   */
  function computeCameraFraming(playerX, playerY, playerElevZ, baseZoom = 1, prevFramingState = null, dt = 1 / 60, opts = undefined) {
    const bz = Math.max(0.1, Number(baseZoom) || 1);
    const disabled = Boolean(opts && (opts.biomeActive === false || opts.inCutscene || opts.insideInterior || opts.buildMode));
    const z = disabled ? 0 : (Number(playerElevZ) || 0);
    const vw = (opts && Number(opts.viewportWidth)) || 1280;
    const vh = (opts && Number(opts.viewportHeight)) || 720;

    const highFactor = z > 18 ? clamp((z - 18) / 135, 0, 1) : 0;
    const targetZoomMul = 1 - 0.092 * highFactor;
    const targetOffsetY = -highFactor * 14;

    const alpha = 1 - Math.exp(-clamp(Number(dt) || (1 / 60), 0.001, 0.1) * 5.5);
    const prevMul = prevFramingState && Number.isFinite(prevFramingState.zoomMul)
      ? prevFramingState.zoomMul
      : targetZoomMul;
    const prevOffY = prevFramingState && Number.isFinite(prevFramingState.camOffsetY)
      ? prevFramingState.camOffsetY
      : targetOffsetY;

    const zoomMul = disabled ? 1 : lerp(prevMul, targetZoomMul, alpha);
    const camOffsetX = 0;
    const camOffsetY = disabled ? 0 : lerp(prevOffY, targetOffsetY, alpha);
    const effectiveZoom = bz * zoomMul;

    const camX = (Number(playerX) || 0) + camOffsetX - vw / (2 * effectiveZoom);
    const camY = (Number(playerY) || 0) + camOffsetY - vh / (2 * effectiveZoom);

    if (prevFramingState && typeof prevFramingState === 'object') {
      prevFramingState.zoomMul = zoomMul;
      prevFramingState.camOffsetX = camOffsetX;
      prevFramingState.camOffsetY = camOffsetY;
    }

    return {
      camOffsetX,
      camOffsetY,
      zoomMul,
      effectiveZoom,
      camX,
      camY,
      worldToScreen(wx, wy) {
        return {
          sx: (wx - camX) * effectiveZoom,
          sy: (wy - camY) * effectiveZoom,
        };
      },
      screenToWorld(sx, sy) {
        return {
          wx: sx / effectiveZoom + camX,
          wy: sy / effectiveZoom + camY,
        };
      },
    };
  }

  return {
    MASS_LEAN,
    MASS_TILT,
    CONTOUR_STEP,
    MAX_GLRIG_TRIS,
    computeMassLean,
    drawTerrain3D,
    isTerrain3DActive,
    getTerrain3DStats,
    clearTerrain3DCache,
    bakeChunkRelief,
    buildVisibleCliffMasses,
    drawElevatedDecks,
    drawCliffShadows2D,
    drawCanvas2DSunShading,
    paintGLRigTerrainHeight,
    drawValleyAtmosphere,
    computeCameraFraming,
  };
});
