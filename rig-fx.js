// ===========================================================================
// RIG FX -- reflections, atmosphere and liquids for the deferred light rig.
//
// The GL rig (game.js, GLRig) already owns a G-buffer -- height, gloss and
// facing for every pixel of the frame -- and a coarse light-accumulation
// target. Everything here is built on top of those two, so it costs a pair of
// passes rather than a renderer:
//
//   1. A LIQUID MASK. A small screen-aligned canvas painted each frame from the
//      same data the game already keeps: water solids (the exact list collision
//      and the G-buffer use), the floor blood surfaces, the pools still growing
//      under fresh corpses, and thrown-flask puddles.
//          R = open water   G = blood   B = puddle
//      It is uploaded at a fraction of the screen and mipmapped, so the shader
//      can read soft edges (foam, a pool's meniscus) for free.
//
//   2. A REFLECTION PASS at the light buffer's resolution, run only where the
//      mask (or rain) says a surface is wet. The world is drawn with massLean():
//      a point at height z above ground point B is drawn at B + D*z, where D
//      depends on where B sits on screen. Its mirror image under a water plane
//      is drawn at B - D*z, so the water pixel P sees whatever stands at
//      B = P + D*z for the first z at which the height buffer reaches z. That
//      is a height-field march -- the same shape as the sun's shadow march --
//      and the colour at the hit is the frame itself at P + 2*D*z, lit.
//
//   3. A COMPOSITE that replaces the rig's final pass when FX are on: rippling
//      and rain-ringed water with refraction, caustics, sun glints and shoreline
//      foam; thick glossy blood with a meniscus; wet, darkened, reflective
//      ground in rain; and an atmosphere whose in-scatter is the light buffer
//      sampled along the sun's shadow direction, which is what turns tree and
//      building shadows into shafts and lamps into halos in haze.
//
// FRAME RATE FIRST. A governor watches the rig's smoothed frame time and sheds
// FX tier by tier -- fewer march steps, fewer atmosphere taps, no reflection
// pass, then no atmosphere -- long before the rig's own watchdog would
// start dropping lights or resolution. Liquids are never shed; ?fx=0 turns
// everything off and gives back the old picture byte for byte.
// ===========================================================================
(function (root) {
  'use strict';

  // Quality tiers, cheapest last. The last tier is the floor: water and blood
  // stay on, everything with a per-pixel loop goes. Liquids cost one composite
  // pass that replaces the rig's own, so shedding them buys nothing -- and the
  // governor reads the WHOLE game frame, so on a busy phone it used to walk
  // past them to "off" and take the liquids with it.
  const TIERS = [
    { steps: 14, step0: 2.0, grow: 1.30, taps: 6, refl: true,  mist: true  },
    { steps: 8,  step0: 3.0, grow: 1.50, taps: 3, refl: true,  mist: true  },
    { steps: 0,  step0: 0,   grow: 1,    taps: 2, refl: false, mist: false },
    { steps: 0,  step0: 0,   grow: 1,    taps: 0, refl: false, mist: false },
  ];
  const TIER_MIN = TIERS.length - 1;

  // Long side of the liquid mask, in pixels. Liquids are low frequency apart
  // from their edges, and the composite takes edges from the frame itself.
  const MASK_MAX = 640;

  // Frame-time governor. The target is a 60 Hz frame (16.7 ms); the shed line
  // sits just above it so a display that is genuinely holding 60 never sheds,
  // and one that has started dropping frames sheds within about half a second.
  const GOV_SHED_MS = 18.2;
  const GOV_RECOVER_MS = 16.95;
  const GOV_SHED_WEIGHT = 40;      // ~0.6 s of 60 Hz frames over budget
  const GOV_RECOVER_FRAMES = 420;  // 7 s comfortably inside it
  const GOV_RECOVER_MAX = 7200;

  // --- GLSL ----------------------------------------------------------------
  // GLSL ES 3.00 has no implicit int->float conversion: every literal that
  // meets a float is written as one.

  const GLSL_COMMON = `
float fxHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float fxNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = fxHash(i);
  float b = fxHash(i + vec2(1.0, 0.0));
  float c = fxHash(i + vec2(0.0, 1.0));
  float d = fxHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
// Where rain stands in puddles rather than just darkening the ground. World
// space, so the puddles stay put while the camera moves.
float fxPuddles(vec2 wp) {
  float n = fxNoise(wp * 0.0055) * 0.68 + fxNoise(wp * 0.019 + 17.3) * 0.32;
  return smoothstep(0.52, 0.70, n);
}
// Gradient (world, y down) of one layer of expanding raindrop rings. One drop
// per cell, kept inside its cell, so no neighbour lookups are needed.
vec2 fxRainRings(vec2 wp, float t, float cellSize, float rate, float seed) {
  vec2 g = wp / cellSize;
  vec2 cell = floor(g);
  vec2 f = fract(g) - 0.5;
  float r = fxHash(cell + seed);
  float ph = fract(t * rate + r);
  vec2 c = (vec2(fxHash(cell + seed + 7.1), fxHash(cell + seed + 3.7)) - 0.5) * 0.45;
  vec2 d = f - c;
  float dist = length(d);
  float x = dist - ph * 0.48;
  float env = (1.0 - ph) * (1.0 - smoothstep(0.0, 0.09, abs(x)));
  float wave = sin(x * 52.0) * env;
  return dist > 0.0001 ? d / dist * wave : vec2(0.0);
}
// Moving water, as a normal in the shading frame (y up, z toward the camera).
// Three directional swells with analytic slopes, plus rain rings.
vec3 fxWaterNormal(vec2 wp, float t, float swell, float rain) {
  vec2 g = vec2(0.0);
  vec2 d1 = vec2(0.80, 0.60);
  vec2 d2 = vec2(-0.45, 0.89);
  vec2 d3 = vec2(0.97, -0.24);
  g += d1 * (0.050 * cos(dot(d1, wp) * 0.085 + t * 1.30));
  g += d2 * (0.045 * cos(dot(d2, wp) * 0.130 + t * 1.90));
  g += d3 * (0.040 * cos(dot(d3, wp) * 0.210 + t * 2.70));
  g *= swell;
  if (rain > 0.001) {
    g += (fxRainRings(wp, t, 23.0, 0.85, 0.0) +
          fxRainRings(wp + 11.0, t + 0.37, 31.0, 0.70, 19.0)) * (0.55 * rain);
  }
  // World y runs down the screen and the shading frame's y runs up.
  return normalize(vec3(-g.x * 3.0, g.y * 3.0, 1.0));
}
// Thin bright lines where two warped sine sheets cancel: a caustic network.
float fxCaustic(vec2 wp, float t) {
  vec2 p = wp * 0.045;
  float a = sin(p.x * 1.7 + sin(p.y * 1.3 + t * 0.9) * 1.6 + t * 0.7);
  float b = sin(p.y * 1.9 + sin(p.x * 1.1 - t * 0.8) * 1.7 - t * 0.6);
  float c = 1.0 - min(abs(a + b), 1.0);
  c *= c; c *= c; c *= c;
  return c;
}
float fxLuma(vec3 c) { return dot(c, vec3(0.30, 0.59, 0.11)); }
`;

  // Reflection pass. Runs at the light buffer's resolution and writes the
  // radiance a mirror lying on this pixel would show: the lit frame where the
  // march finds something standing, the sky (with drifting cloud) where not.
  const FS_REFLECT = `#version 300 es
precision highp float;
in vec2 vUV;
uniform sampler2D uDiffuse;
uniform sampler2D uLight;
uniform sampler2D uHgt;
uniform sampler2D uLiq;
uniform vec4  uHgtXf;
uniform float uHeightMax;
uniform vec3  uLean;
uniform vec3  uSky;
uniform vec3  uCloud;
uniform float uCloudCover;
uniform float uRain;
uniform vec2  uCam;
uniform vec2  uView;
uniform float uTime;
uniform float uSteps;
uniform float uStep0;
uniform float uGrow;
out vec4 oCol;
${GLSL_COMMON}
float hAt(vec2 uv) { return texture(uHgt, uv * uHgtXf.xy + uHgtXf.zw).r * uHeightMax; }
vec3 skyAt(vec2 wp) {
  float n = fxNoise(wp * 0.0021 + vec2(uTime * 0.012, uTime * 0.004)) * 0.65 +
            fxNoise(wp * 0.0057 + 3.1) * 0.35;
  float lo = 1.0 - uCloudCover;
  float cl = smoothstep(lo, lo + 0.35, n) * step(0.001, uCloudCover);
  return mix(uSky, uCloud, cl);
}
void main() {
  vec4 liq = texture(uLiq, vUV);
  vec2 wp = uCam + vec2(vUV.x, 1.0 - vUV.y) * uView;
  float wet = uRain > 0.001 ? uRain * (0.22 + 0.78 * fxPuddles(wp)) : 0.0;
  float w = max(max(liq.r, liq.b), max(liq.g * 0.6, wet));
  if (w < 0.02) { oCol = vec4(0.0); return; }

  vec3 sky = skyAt(wp);
  float h0 = hAt(vUV);
  // massLean(): the top of a mass is displaced by (nx*LEAN, ny*LEAN + TILT)
  // world units per unit of height, nx/ny being its place on screen in [-1, 1].
  vec2 n = clamp(vec2(vUV.x - 0.5, 0.5 - vUV.y) * 2.0, -1.0, 1.0);
  vec2 dUV = vec2(n.x * uLean.x, -(n.y * uLean.y + uLean.z));

  float t = 0.0;
  float lo = 0.0;
  float hit = -1.0;
  float s = uStep0;
  for (int i = 0; i < 18; i++) {
    if (float(i) >= uSteps) break;
    t += s;
    s *= uGrow;
    if (t > uHeightMax) break;
    vec2 q = vUV + dUV * t;
    if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) break;
    if (hAt(q) - h0 >= t) { hit = t; break; }
    lo = t;
  }

  vec3 col = sky;
  if (hit > 0.0) {
    float hi = hit;
    for (int k = 0; k < 3; k++) {
      float m = 0.5 * (lo + hi);
      if (hAt(vUV + dUV * m) - h0 >= m) hi = m; else lo = m;
    }
    vec2 sUV = vUV + dUV * (2.0 * hi);
    vec2 e = min(sUV, 1.0 - sUV);
    float fade = smoothstep(0.0, 0.04, min(e.x, e.y));
    vec3 obj = texture(uDiffuse, clamp(sUV, 0.0, 1.0)).rgb * texture(uLight, clamp(sUV, 0.0, 1.0)).rgb;
    col = mix(sky, obj, fade);
  }
  oCol = vec4(col, 1.0);
}`;

  // The composite. Same contract as the rig's own: albedo times light, the
  // vignette, the biome haze -- then everything above on top.
  const FS_COMPOSITE = `#version 300 es
precision highp float;
in vec2 vUV;
uniform sampler2D uDiffuse;
uniform sampler2D uLight;
uniform sampler2D uHgt;
uniform sampler2D uLiq;
uniform sampler2D uRefl;
uniform vec4  uHgtXf;
uniform float uHeightMax;
uniform vec3  uHaze;
uniform float uHazeA;
uniform float uVignette;
uniform float uLiqOn;
uniform float uReflOn;
uniform vec2  uLiqTexel;
uniform vec2  uCam;
uniform vec2  uView;
uniform float uTime;
uniform float uRain;
uniform vec3  uSunDir;
uniform vec3  uSunCol;
uniform float uSunFlat;
uniform float uAmbS;
uniform vec3  uSky;
uniform vec2  uShadowUV;
uniform float uShaftLen;
uniform float uAtmosTaps;
uniform vec3  uAirTint;
uniform float uAir;
uniform float uMist;
uniform float uMistTop;
uniform float uMistDepth;
uniform float uNight;
uniform float uAirVeil;
out vec4 oCol;
${GLSL_COMMON}
void main() {
  vec2 uv = vUV;
  vec3 lit = texture(uLight, uv).rgb;
  vec3 base = texture(uDiffuse, uv).rgb;
  vec2 wp = uCam + vec2(uv.x, 1.0 - uv.y) * uView;

  // Light on flat, open ground -- the rig's no-op level -- and how much of the
  // sun actually reaches this pixel, recovered from the light buffer.
  float flatL = max(uAmbS + uSunFlat, 0.04);
  float sunVis = uSunFlat > 0.002 ? clamp((fxLuma(lit) - uAmbS) / uSunFlat, 0.0, 1.0) : 0.0;
  vec3 lampX = max(lit - vec3(flatL), vec3(0.0));
  vec3 Hs = normalize(uSunDir + vec3(0.0, 0.0, 1.0));

  vec4 liq = uLiqOn > 0.5 ? texture(uLiq, uv) : vec4(0.0);
  float wet = uRain > 0.001 ? uRain * (0.22 + 0.78 * fxPuddles(wp)) : 0.0;
  float water = liq.r;
  float pud = liq.b * (1.0 - water);
  float sheet = clamp(water + pud, 0.0, 1.0);
  // The blood layer also holds scorch, and the body layer holds clothing, so
  // the mask says where blood MAY be and the frame says where it is: dark,
  // strongly red-dominant paint.
  float redness = base.r - max(base.g, base.b);
  float blood = liq.g * smoothstep(0.03, 0.10, redness) * (1.0 - smoothstep(0.46, 0.66, base.r)) * (1.0 - water);
  float anyLiq = max(max(sheet, blood), wet);

  vec3 N = vec3(0.0, 0.0, 1.0);
  if (anyLiq > 0.003) {
    N = fxWaterNormal(wp, uTime, sheet, uRain);
    if (sheet > 0.01) base = mix(base, texture(uDiffuse, uv + N.xy * 0.0045).rgb, sheet);
    base *= 1.0 - 0.20 * wet * (1.0 - sheet);
  }
  vec3 c = base * lit;

  if (anyLiq > 0.003) {
    if (water > 0.01 && sunVis > 0.0)
      c += base * fxCaustic(wp, uTime) * (0.55 * water * sunVis * uSunFlat);

    if (blood > 0.003) {
      vec2 tx = uLiqTexel * 1.5;
      float b0 = textureLod(uLiq, uv, 1.0).g;
      float bx = textureLod(uLiq, uv + vec2(tx.x, 0.0), 1.0).g - textureLod(uLiq, uv - vec2(tx.x, 0.0), 1.0).g;
      float by = textureLod(uLiq, uv + vec2(0.0, tx.y), 1.0).g - textureLod(uLiq, uv - vec2(0.0, tx.y), 1.0).g;
      vec2 micro = vec2(fxNoise(wp * 0.35), fxNoise(wp * 0.35 + 9.1)) - 0.5;
      vec3 Nb = normalize(vec3(-bx * 2.4 + micro.x * 0.18, -by * 2.4 + micro.y * 0.18, 1.0));
      // Thick at the middle of a pool, thin at its lip.
      c *= mix(vec3(1.0), vec3(0.78, 0.58, 0.60), b0 * 0.5 * blood);
      float spB = pow(max(dot(Nb, Hs), 0.0), 70.0);
      float rimB = clamp(dot(Nb.xy, uSunDir.xy) * 3.0, 0.0, 1.0);
      c += blood * uSunCol * ((spB * 1.6 + rimB * 0.10) * sunVis * uSunFlat);
      c += blood * lampX * (0.20 + 0.45 * fxNoise(wp * 0.6));
    }

    float edgeV = length(uv - 0.5) * 2.0;
    float rw = clamp(sheet * (0.30 + 0.18 * edgeV) + wet * 0.30 + blood * 0.10, 0.0, 0.80);
    if (rw > 0.003) {
      vec3 R = uReflOn > 0.5 ? texture(uRefl, clamp(uv + N.xy * 0.010, 0.0, 1.0)).rgb : uSky * flatL;
      c = mix(c, R, rw);
      float glint = pow(max(dot(N, Hs), 0.0), 240.0) * sunVis * uSunFlat * 7.0;
      c += uSunCol * glint * (sheet + wet * 0.6);
    }

    if (water > 0.02) {
      float wb = textureLod(uLiq, uv, 2.5).r;
      float edge = (1.0 - smoothstep(0.55, 0.97, wb)) * smoothstep(0.2, 0.6, water);
      float fn = fxNoise(wp * 0.11 + vec2(uTime * 0.5, -uTime * 0.35)) * 0.6 +
                 fxNoise(wp * 0.27 - vec2(uTime * 0.4)) * 0.4;
      float foam = edge * smoothstep(0.50, 0.78, fn + edge * 0.25);
      c = mix(c, vec3(0.90, 0.95, 0.96) * (0.25 + 0.75 * lit), foam * 0.5);
    }
  }

  vec2 v = (uv - 0.5) * 2.0;
  c *= 1.0 - uVignette * clamp(dot(v, v) * 0.5, 0.0, 1.0);

  // Light in the air above this pixel. A point z up the column is lit when the
  // ground its sun ray lands on is, which is the light buffer stepped along
  // the shadow direction; after dark the lamps dominate, and their glow in the
  // air is the blurred buffer itself.
  vec3 air = vec3(0.0);
  float nt = 0.0;
  for (int i = 0; i < 6; i++) {
    if (float(i) >= uAtmosTaps) break;
    float z = (float(i) + 0.5) / uAtmosTaps * uShaftLen;
    air += textureLod(uLight, clamp(uv + uShadowUV * z, 0.0, 1.0), 2.0).rgb;
    nt += 1.0;
  }
  air = nt > 0.0 ? air / nt : lit;
  air = mix(air, textureLod(uLight, uv, 4.0).rgb, uNight * 0.7);

  // The biome's own haze, as before -- exactly as before on flat open ground.
  c = mix(c, uHaze * clamp(fxLuma(air) / flatL, 0.5, 1.8), uHazeA);

  float mist = 0.0;
  if (uMist > 0.0) {
    float hpx = texture(uHgt, uv * uHgtXf.xy + uHgtXf.zw).r * uHeightMax;
    mist = uMist * clamp((uMistTop - hpx) / uMistDepth, 0.0, 1.0) *
           (0.55 + 0.45 * fxNoise(wp * 0.0032 + uTime * vec2(0.020, 0.008)));
  }
  // Two ways for the air to show. A veil: the scene seen through air that
  // holds the light (a mix toward it) -- haze by day, but after dark the open
  // ground's light level (flatL) is only the night's ambient, and mixing toward
  // it lifts every shadow into a pale film. A glow: the air shows only light
  // above that level -- lamps in the air and the mist -- and the dark stays dark.
  // uAirVeil says how much veil (1 - night where the haze is wanted, 0 where
  // it is not at any hour).
  float airK = clamp(uAir + mist, 0.0, 0.6);
  vec3 veilAir = mix(c, uAirTint * air, airK);
  vec3 glowAir = c + uAirTint * max(air - vec3(flatL), vec3(0.0)) * (airK * 1.5);
  c = mix(glowAir, veilAir, clamp(uAirVeil, 0.0, 1.0));
  oCol = vec4(c, 1.0);
}`;

  // --- frame-time governor -------------------------------------------------

  function createGovernor(startTier) {
    return { tier: startTier | 0, slow: 0, fast: 0, wait: GOV_RECOVER_FRAMES,
             sinceRecover: Infinity, sheds: 0 };
  }

  // ms: the rig's smoothed frame time. dt: this frame's own. Returns the tier.
  // Lopsided on purpose: shed fast, recover slowly, and back off further each
  // time a recovery does not hold, so FX never oscillate in and out.
  function govern(g, ms, dt) {
    if (!(dt > 0) || dt > 250) dt = 16.7;
    g.sinceRecover++;
    if (ms > GOV_SHED_MS) { g.slow += dt / 16.7; g.fast = 0; }
    else {
      g.slow = Math.max(0, g.slow - 0.5);
      if (ms < GOV_RECOVER_MS) g.fast++; else g.fast = 0;
    }
    if (g.slow > GOV_SHED_WEIGHT && g.tier < TIER_MIN) {
      g.tier++; g.sheds++; g.slow = 0; g.fast = 0;
      if (g.sinceRecover < 600) g.wait = Math.min(GOV_RECOVER_MAX, g.wait * 2);
    } else if (g.fast > g.wait && g.tier > 0) {
      g.tier--; g.fast = 0; g.sinceRecover = 0;
    }
    return g.tier;
  }

  // --- scene terms ---------------------------------------------------------

  const RAIN_KINDS = { ACID_RAIN: 1, RAIN: 1, STORM: 1 };
  function rainTarget(kind, raining) {
    return raining && RAIN_KINDS[kind] ? 1 : 0;
  }
  // Surfaces wet over ~4 s and dry over ~25 s: rain is quick, drying is not.
  function easeRain(cur, target, dt) {
    const k = target > cur ? dt / 4000 : dt / 25000;
    const next = cur + (target - cur) * Math.min(1, k * 3);
    return Math.abs(next - target) < 0.002 ? target : next;
  }

  const clamp01 = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
  const lumaOf = (c) => c[0] * 0.30 + c[1] * 0.59 + c[2] * 0.11;

  // What a mirror on the ground shows when nothing stands over it: the biome's
  // sky by day, navy by night, warmer toward the golden hour. 0..1 RGB.
  function skyReflection(sky, day, golden) {
    const s = sky || [96, 112, 130];
    const g = clamp01(golden || 0), d = clamp01(day);
    const dayC = [s[0] / 255 * (1 + 0.30 * g) + 0.10, s[1] / 255 * (1 + 0.08 * g) + 0.12, s[2] / 255 * (1 - 0.18 * g) + 0.16];
    const nightC = [0.035, 0.05, 0.10];
    return dayC.map((v, i) => clamp01(nightC[i] + (v - nightC[i]) * d));
  }
  function cloudReflection(skyC, day) {
    const d = clamp01(day);
    const l = 0.18 + 0.72 * d;
    return [clamp01(l * 0.97 + skyC[0] * 0.15), clamp01(l + skyC[1] * 0.12), clamp01(l * 1.02 + skyC[2] * 0.10)];
  }
  // The colour the air scatters: the biome's fog and sky, lifted to a pale
  // tint, so in-scatter takes the colour of whatever light is passing through.
  function airTint(fog, sky) {
    const f = fog || [128, 128, 128], s = sky || [128, 128, 128];
    const mix = [0, 1, 2].map((i) => (f[i] * 0.5 + s[i] * 0.5) / 255);
    const l = lumaOf(mix) || 1;
    return mix.map((v) => clamp01(0.30 + 0.70 * v / l * 0.82));
  }
  // How much air stands between the camera and the ground. Thin at noon on a
  // clear day, thick at dawn, in fog and in rain, and a little after dark so
  // the lamps have something to glow in.
  function airDensity(o) {
    const golden = clamp01(o.golden || 0), night = clamp01(o.night || 0);
    let a = 0.018 + 0.09 * golden + 0.05 * night;
    if (o.weather === 'FOG') a += 0.12;
    else if (o.weather === 'DUST') a += 0.07;
    else if (o.weather === 'SPORES') a += 0.04;
    a += 0.07 * clamp01(o.rain || 0);
    if (o.biome === 2 || o.biome === 4) a += 0.025;   // canopy country holds its damp
    return Math.min(0.32, a);
  }
  function mistStrength(o) {
    const golden = clamp01(o.golden || 0), night = clamp01(o.night || 0);
    let m = 0.05 + 0.20 * golden + 0.12 * night;
    if (o.weather === 'FOG') m += 0.22;
    m += 0.08 * clamp01(o.rain || 0);
    if (o.biome === 3 || o.biome === 7) m *= 0.4;     // desert air
    return Math.min(0.45, m);
  }

  // Mask resolution for a w x h (css px) screen: at most half the screen, and
  // never more than MASK_MAX on the long side. k is mask px per css px.
  function maskSize(w, h) {
    const k = Math.min(0.5, MASK_MAX / Math.max(1, w, h));
    return { w: Math.max(16, Math.round(w * k)), h: Math.max(16, Math.round(h * k)), k };
  }

  // --- water geometry ------------------------------------------------------

  // Rivers and canals exist as a string of collision segments along the
  // channel. Joined in order along their row, they give back the channel as a
  // ribbon -- the same water the bake painted, without a stair-step at every
  // segment. A long gap (a bridge's clear span) is bridged too: the deck that
  // stands there is painted out of the mask afterwards.
  const RIBBON_GAP = 700;
  function riverHalf(b) {
    return b.propType === 'CANAL' ? b.h * 0.5 : b.h / 1.52;
  }
  function riverRibbons(buildings, view, rowSize, out) {
    out = out || [];
    out.length = 0;
    const rows = new Map();
    const pad = 400;
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (!b || !b.isRiver) continue;
      if (b.x < view.l - pad || b.x > view.r + pad || b.y < view.t - pad || b.y > view.b + pad) continue;
      const key = (b.propType || 'R') + Math.floor(b.y / rowSize);
      let list = rows.get(key);
      if (!list) { list = []; rows.set(key, list); }
      list.push(b);
    }
    for (const list of rows.values()) {
      list.sort((a, b) => a.x - b.x);
      let run = [];
      const flush = () => {
        if (!run.length) return;
        const top = [], bot = [];
        const first = run[0], last = run[run.length - 1];
        top.push([first.x - first.w / 2, first.y - riverHalf(first)]);
        bot.push([first.x - first.w / 2, first.y + riverHalf(first)]);
        for (const s of run) { top.push([s.x, s.y - riverHalf(s)]); bot.push([s.x, s.y + riverHalf(s)]); }
        top.push([last.x + last.w / 2, last.y - riverHalf(last)]);
        bot.push([last.x + last.w / 2, last.y + riverHalf(last)]);
        out.push(top.concat(bot.reverse()));
        run = [];
      };
      for (let i = 0; i < list.length; i++) {
        if (run.length && list[i].x - run[run.length - 1].x > RIBBON_GAP) flush();
        run.push(list[i]);
      }
      flush();
    }
    return out;
  }

  // A marsh pool's shoreline, matching bakeWoodlandPool()'s water ring.
  function pondPath(ctx, b) {
    const rx = b.w / 2, ry = b.h / 2;
    if (typeof b.k !== 'number') {
      // moveTo first, or ellipse() joins this pond onto the previous subpath.
      ctx.moveTo(b.x + rx * 0.94, b.y);
      ctx.ellipse(b.x, b.y, rx * 0.94, ry * 0.94, 0, 0, Math.PI * 2);
      return;
    }
    for (let i = 0; i <= 24; i++) {
      const a = i / 24 * Math.PI * 2;
      const e = 1 + 0.17 * Math.sin(a * 3 + b.k * 21) + 0.09 * Math.sin(a * 5 - b.k * 13);
      const x = b.x + Math.cos(a) * rx * e, y = b.y + Math.sin(a) * ry * e;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
  }

  // --- the liquid mask -----------------------------------------------------
  //
  // env: {
  //   camX, camY, zoom, k (mask px per css px), view:{l,r,t,b}, rowSize,
  //   buildings,                     water solids and decks
  //   bloodLayers: [{img,x,y,w,h}],  floor/body blood surfaces, world rects
  //   pools: [{x,y,r,a}],            blood still spreading under corpses
  //   puddles: [{x,y,blobs,a}]       thrown-flask puddles
  // }
  // Returns how many liquid features were painted; 0 means the mask is empty
  // and need not be uploaded.
  const _ribbons = [];
  function paintLiquidMask(ctx, scratch, mw, mh, env) {
    const s = env.zoom * env.k;
    const tx = -env.camX * s, ty = -env.camY * s;
    let n = 0;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, mw, mh);
    ctx.setTransform(s, 0, 0, s, tx, ty);

    // Water: open water red, additively so overlapping pieces do not seam.
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = 'rgb(255,0,0)';
    const v = env.view, bs = env.buildings || [];
    ctx.beginPath();
    let water = 0;
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (!b || !b.isPond) continue;
      if (b.x + b.w < v.l || b.x - b.w > v.r || b.y + b.h < v.t || b.y - b.h > v.b) continue;
      pondPath(ctx, b); ctx.closePath(); water++;
    }
    const rib = riverRibbons(bs, v, env.rowSize || 1200, _ribbons);
    for (const poly of rib) {
      for (let i = 0; i < poly.length; i++) {
        if (i === 0) ctx.moveTo(poly[i][0], poly[i][1]); else ctx.lineTo(poly[i][0], poly[i][1]);
      }
      ctx.closePath(); water++;
    }
    // Generic water solids that are neither pond nor river (authored pools).
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (!b || !b.isWater || b.isPond || b.isRiver) continue;
      if (b.x + b.w < v.l || b.x - b.w > v.r || b.y + b.h < v.t || b.y - b.h > v.b) continue;
      ctx.rect(b.x - b.w / 2, b.y - b.h / 2, b.w, b.h); water++;
    }
    if (water) ctx.fill('nonzero');
    n += water;

    // Decks stand over the water: nothing under one may shine.
    if (water) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#000';
      for (let i = 0; i < bs.length; i++) {
        const b = bs[i];
        if (!b || !b.isDeck) continue;
        if (b.x + b.w < v.l || b.x - b.w > v.r || b.y + b.h < v.t || b.y - b.h > v.b) continue;
        ctx.fillRect(b.x - b.w / 2, b.y - b.h / 2, b.w, b.h);
      }
    }

    // Blood: the surfaces are full-colour art, so they are drawn into the
    // scratch canvas first, recoloured to pure green through their own alpha,
    // and only then added to the mask.
    const layers = env.bloodLayers || [], pools = env.pools || [];
    if ((layers.length || pools.length) && scratch) {
      scratch.setTransform(1, 0, 0, 1, 0, 0);
      scratch.globalCompositeOperation = 'source-over';
      scratch.globalAlpha = 1;
      scratch.clearRect(0, 0, mw, mh);
      scratch.setTransform(s, 0, 0, s, tx, ty);
      for (const L of layers) { scratch.drawImage(L.img, L.x, L.y, L.w, L.h); n++; }
      for (const p of pools) {
        scratch.globalAlpha = Math.max(0, Math.min(1, p.a));
        scratch.fillStyle = '#fff';
        scratch.beginPath(); scratch.ellipse(p.x, p.y, p.r, p.r * 0.78, 0, 0, Math.PI * 2); scratch.fill();
        n++;
      }
      scratch.globalAlpha = 1;
      scratch.setTransform(1, 0, 0, 1, 0, 0);
      scratch.globalCompositeOperation = 'source-in';
      scratch.fillStyle = 'rgb(0,255,0)';
      scratch.fillRect(0, 0, mw, mh);
      scratch.globalCompositeOperation = 'source-over';
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(scratch.canvas, 0, 0, mw, mh);
      ctx.setTransform(s, 0, 0, s, tx, ty);
    }

    // Puddles: blue, at whatever strength they have left.
    const pud = env.puddles || [];
    if (pud.length) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = 'rgb(0,0,255)';
      for (const p of pud) {
        if (!p.blobs || !(p.a > 0)) continue;
        ctx.globalAlpha = Math.min(1, p.a);
        ctx.beginPath();
        for (const b of p.blobs) {
          const r = b.sz * 0.5;
          ctx.moveTo(p.x + b.ox + r, p.y + b.oy);
          ctx.arc(p.x + b.ox, p.y + b.oy, r, 0, Math.PI * 2);
        }
        ctx.fill();
        n++;
      }
      ctx.globalAlpha = 1;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    return n;
  }

  const api = {
    TIERS, TIER_MIN, MASK_MAX,
    GOV_SHED_MS, GOV_RECOVER_MS,
    GLSL_COMMON, FS_REFLECT, FS_COMPOSITE,
    createGovernor, govern,
    rainTarget, easeRain,
    skyReflection, cloudReflection, airTint, airDensity, mistStrength,
    maskSize, riverHalf, riverRibbons, pondPath, paintLiquidMask,
    // Runtime switch for A/B comparison: RigFX.enabled = false, or ?fx=0.
    enabled: true
  };
  try {
    if (root && root.location && /[?&]fx=0\b/.test(root.location.search || '')) api.enabled = false;
  } catch (_) { /* no location in tests */ }

  root.RigFX = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
