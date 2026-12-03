import {
  ActiveBloodPool,
  BallisticDroplet,
  BloodPoolGeometry,
  BloodSimState,
  BloodTuningConfig,
  GroundSpatterDecal,
  ImpactWeaponId,
  LightingPresetId,
  LitBloodPalette,
  PoolLobe,
  PoolRivulet,
  PoolSatellite,
  StickCityLighting,
  WallDrip,
} from '../types/blood';

export const DEFAULT_BLOOD_CONFIG: BloodTuningConfig = {
  sizeVariance: 1.15,
  density: 1.1,
  gravity: 540,
  dripRate: 1.0,
  wetReflectivity: 0.72,
  surfaceAdherence: 0.82,
  poolViscosity: 0.56,
  dryingRate: 0.35,
  slopeAngleDeg: 132,
  slopeStrength: 0.44,
  lightAzimuthDeg: 320,
};

export const LIGHTING_PRESETS: Record<LightingPresetId, StickCityLighting> = {
  daylight: {
    id: 'daylight',
    label: 'Noon Sun',
    lightDirection: [0.42, 0.52, 0.74],
    sunWeight: 1.0,
    localWeight: 0.0,
    contrast: 0.92,
    ambientRgb: [228, 232, 240],
    specularTint: [255, 248, 242],
    groundTint: '#3b414c',
    wallTint: '#596170',
    curbTint: '#6c7484',
    skyGlow: 'rgba(210, 224, 245, 0.14)',
  },
  dusk: {
    id: 'dusk',
    label: 'Golden Dusk',
    lightDirection: [-0.68, 0.42, 0.59],
    sunWeight: 0.72,
    localWeight: 0.18,
    contrast: 0.68,
    ambientRgb: [214, 152, 128],
    specularTint: [255, 210, 174],
    groundTint: '#2b2a33',
    wallTint: '#413a46',
    curbTint: '#524956',
    skyGlow: 'rgba(232, 146, 98, 0.16)',
  },
  streetlamp: {
    id: 'streetlamp',
    label: 'Streetlamp',
    lightDirection: [0.54, -0.36, 0.76],
    sunWeight: 0.0,
    localWeight: 0.88,
    contrast: 0.62,
    ambientRgb: [236, 186, 124],
    specularTint: [255, 226, 176],
    groundTint: '#1f2229',
    wallTint: '#2c303a',
    curbTint: '#393e4a',
    skyGlow: 'rgba(246, 192, 112, 0.22)',
  },
  moonlight: {
    id: 'moonlight',
    label: 'Moonlit Night',
    lightDirection: [-0.32, -0.42, 0.85], // Exact Pass 01 fallback vector
    sunWeight: 0.0,
    localWeight: 0.0,
    contrast: 0.08,
    ambientRgb: [122, 148, 198],
    specularTint: [184, 212, 255],
    groundTint: '#141923',
    wallTint: '#1c2433',
    curbTint: '#253044',
    skyGlow: 'rgba(130, 166, 232, 0.16)',
  },
};

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function makePrng(seed: number): () => number {
  let s = (seed | 0) >>> 0;
  if (s === 0) s = 0x6d2b79f5;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rgbaStr(r: number, g: number, b: number, a: number): string {
  const rr = Math.round(clamp(r, 0, 255));
  const gg = Math.round(clamp(g, 0, 255));
  const bb = Math.round(clamp(b, 0, 255));
  const aa = Number(clamp(a, 0, 1).toFixed(3));
  return `rgba(${rr},${gg},${bb},${aa})`;
}

/**
 * Computes light vector from preset + optional azimuth override, always guarded
 * against zero-length vectors (matching Stick City Pass 01 moonlight safety).
 */
export function resolveLightVector(
  preset: StickCityLighting,
  azimuthDeg?: number
): [number, number, number] {
  if (typeof azimuthDeg === 'number' && Number.isFinite(azimuthDeg)) {
    const rad = (azimuthDeg * Math.PI) / 180;
    const z = clamp(preset.lightDirection[2], 0.35, 0.92);
    const xyMag = Math.sqrt(Math.max(0.01, 1 - z * z));
    return [Math.cos(rad) * xyMag, Math.sin(rad) * xyMag, z];
  }
  const [x, y, z] = preset.lightDirection;
  const len = Math.hypot(x, y, z);
  if (len < 1e-6) return [-0.32, -0.42, 0.85];
  return [x / len, y / len, z / len];
}

/**
 * Pass 03 physically-inspired blood palette that responds to Stick City's
 * daylight, dusk, streetlamp, and moonlit night lighting plus drying/oxidation.
 */
export function deriveLitBloodPalette(
  baseRgb: [number, number, number],
  lighting: StickCityLighting,
  wetReflectivity: number,
  oxidation: number,
  alpha = 1
): LitBloodPalette {
  const ox = clamp(oxidation, 0, 1);
  const wet = clamp(wetReflectivity * (1 - ox * 0.72), 0, 1);

  // Nighttime darkening & subtle cool-slate shift so blood never glows bright red at night
  const nightAmt = 1 - smoothstep(0.08, 0.52, lighting.contrast);
  const warmLamp = clamp(lighting.localWeight * (1 - lighting.sunWeight), 0, 1);

  const lumaScale = clamp(1.0 - nightAmt * 0.44 - ox * 0.34, 0.28, 1.08);
  const ambR = lighting.ambientRgb[0] / 255;
  const ambG = lighting.ambientRgb[1] / 255;
  const ambB = lighting.ambientRgb[2] / 255;

  // Oxidation shifts arterial crimson toward deep brownish-maroon venous tone
  const br = baseRgb[0] * lumaScale * (0.72 + ambR * 0.28) * (1 - ox * 0.24);
  const bg = baseRgb[1] * lumaScale * (0.64 + ambG * 0.36) * (1 - ox * 0.32);
  const bb = baseRgb[2] * lumaScale * (0.68 + ambB * 0.42 + nightAmt * 0.14) * (1 - ox * 0.22);

  // Specular highlight takes on sky / lamp / moonlight color (dielectric Fresnel reflection)
  const specBoost = (0.14 + 0.30 * wet) * (1 - nightAmt * 0.22 + warmLamp * 0.18);
  const glintBoost = (0.20 + 0.44 * wet) * (1 - nightAmt * 0.18 + warmLamp * 0.22);

  const sr = lighting.specularTint[0];
  const sg = lighting.specularTint[1];
  const sb = lighting.specularTint[2];

  return {
    soak: rgbaStr(br * 0.32, bg * 0.22, bb * 0.30, (0.26 + ox * 0.16) * alpha),
    edge: rgbaStr(br * 0.86, bg * 0.68, bb * 0.76, 0.86 * alpha),
    body: rgbaStr(br * 0.68, bg * 0.48, bb * 0.56, 0.94 * alpha),
    deepCore: rgbaStr(br * 0.34, bg * 0.18, bb * 0.26, 0.97 * alpha),
    clot: rgbaStr(br * 0.20, bg * 0.10, bb * 0.16, (0.36 + ox * 0.28) * alpha),
    specular: rgbaStr(sr, sg, sb, clamp(specBoost * alpha, 0.03, 0.52)),
    glint: rgbaStr(sr, sg, sb, clamp(glintBoost * alpha, 0.05, 0.72)),
    rimHighlight: rgbaStr(
      sr * 0.78 + br * 0.22,
      sg * 0.72 + bg * 0.28,
      sb * 0.84 + bb * 0.16,
      clamp(specBoost * 0.85 * alpha, 0.03, 0.44)
    ),
    wetnessFactor: wet,
    lumaScale,
  };
}

/**
 * Pass 02 legacy palette (exact formula from stick-city-ai-studio-handoff-01-02.md)
 * used strictly for side-by-side comparison mode.
 */
export function derivePass02Palette(baseRgb: [number, number, number], alpha = 1): LitBloodPalette {
  const [br, bg, bb] = baseRgb;
  return {
    soak: rgbaStr(br * 0.36, bg * 0.26, bb * 0.34, 0.28 * alpha),
    edge: rgbaStr(br * 0.88, bg * 0.80, bb * 0.86, 0.84 * alpha),
    body: rgbaStr(br * 0.72, bg * 0.62, bb * 0.70, 0.93 * alpha),
    deepCore: rgbaStr(br * 0.38, bg * 0.24, bb * 0.36, 0.95 * alpha),
    clot: rgbaStr(br * 0.24, bg * 0.14, bb * 0.22, 0.42 * alpha),
    specular: rgbaStr(218, 174, 178, 0.14 * alpha),
    glint: rgbaStr(242, 214, 214, 0.22 * alpha),
    rimHighlight: rgbaStr(218, 174, 178, 0.14 * alpha),
    wetnessFactor: 0.4,
    lumaScale: 1,
  };
}

/**
 * Pass 03 unified volumetric blood pool geometry.
 * Eliminates semi-transparent lobe overlap seams by folding lobe bulges into a
 * single continuous 44-point organic meniscus contour, with oblique 0.80 3D
 * foreshortening, downhill slope rivulets, asphalt pore soak points, and
 * up-light Fresnel specular arcs.
 */
export function buildRefinedBloodPool(
  baseRadius: number,
  seed: number,
  config: BloodTuningConfig,
  lightDir: [number, number, number]
): BloodPoolGeometry {
  const rnd = makePrng((seed ^ 0x9e3779b9) >>> 0);
  const br = clamp(baseRadius, 8, 72);
  const angle = rnd() * Math.PI * 2;
  const aspect = 0.74 + rnd() * 0.42;
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);

  const slopeRad = (config.slopeAngleDeg * Math.PI) / 180;
  const slopeDx = Math.cos(slopeRad);
  const slopeDy = Math.sin(slopeRad);
  const slopeMag = clamp(config.slopeStrength, 0, 1);

  const lLen = Math.hypot(lightDir[0], lightDir[1]) || 1;
  const ldx = lightDir[0] / lLen;
  const ldy = lightDir[1] / lLen;

  // Multi-harmonic organic fingers + unified perimeter bulges (no overlapping lobe seams!)
  const fingerCount = 5 + Math.floor(rnd() * 5);
  const fingers: Array<{ ang: number; amp: number; sharp: number }> = [];
  for (let i = 0; i < fingerCount; i++) {
    fingers.push({
      ang: (i / fingerCount) * Math.PI * 2 + (rnd() - 0.5) * 0.58,
      amp: 0.14 + rnd() * 0.34,
      sharp: 2.2 + rnd() * 4.6,
    });
  }

  const phase1 = rnd() * Math.PI * 2;
  const phase2 = rnd() * Math.PI * 2;
  const phase3 = rnd() * Math.PI * 2;
  const pts = 44;
  const contour: Array<[number, number]> = [];
  let maxDist = br;

  for (let i = 0; i < pts; i++) {
    const th = (i / pts) * Math.PI * 2;
    let mod =
      0.92 +
      0.11 * Math.sin(th * 2 + phase1) +
      0.07 * Math.cos(th * 3 + phase2) +
      0.045 * Math.sin(th * 5 + phase3);

    for (let f = 0; f < fingers.length; f++) {
      const d = Math.cos(th - fingers[f].ang);
      if (d > 0) {
        mod += fingers[f].amp * Math.pow(d, fingers[f].sharp);
      }
    }

    const lx = Math.cos(th) * br * mod;
    const ly = Math.sin(th) * br * aspect * mod;
    let wx = ca * lx - sa * ly;
    let wy = (sa * lx + ca * ly) * 0.80; // 3D oblique ground-plane foreshortening

    // Downhill gravity stretch along terrain slope
    if (slopeMag > 0.04) {
      const proj = wx * slopeDx + wy * slopeDy;
      if (proj > 0) {
        const pull = (0.34 + 0.52 * config.dripRate) * slopeMag;
        wx += slopeDx * proj * pull;
        wy += slopeDy * proj * pull * 0.82;
      }
    }

    contour.push([wx, wy]);
    const dist = Math.hypot(wx, wy);
    if (dist > maxDist) maxDist = dist;
  }

  // Legacy Pass 02 separate lobes (kept only for Pass 02 comparison rendering)
  const lobes: PoolLobe[] = [];
  const lobeCount = 3 + Math.floor(rnd() * 3);
  for (let i = 0; i < lobeCount; i++) {
    const idx = Math.floor(rnd() * contour.length);
    const anchor = contour[idx];
    const lobeR = br * (0.28 + rnd() * 0.24);
    const lpts: Array<[number, number]> = [];
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const r = lobeR * (0.85 + rnd() * 0.3);
      lpts.push([anchor[0] * 0.86 + Math.cos(a) * r, anchor[1] * 0.86 + Math.sin(a) * r * 0.8]);
    }
    lobes.push({
      cx: anchor[0] * 0.86,
      cy: anchor[1] * 0.86,
      delay: 0.14 + rnd() * 0.32,
      contour: lpts,
    });
  }

  // Downhill gravity rivulets creeping out of the downslope rim
  const rivulets: PoolRivulet[] = [];
  if (slopeMag > 0.08 && config.dripRate > 0.05) {
    const rivCount = 1 + Math.floor(rnd() * 3 * clamp(slopeMag * 1.3, 0.5, 1.4));
    for (let r = 0; r < rivCount; r++) {
      const jitter = (rnd() - 0.5) * 0.65;
      const rAng = slopeRad + jitter;
      const rDx = Math.cos(rAng);
      const rDy = Math.sin(rAng) * 0.82;
      const startDist = br * (0.76 + rnd() * 0.22);
      const runLen = br * (0.55 + rnd() * 0.95) * slopeMag * clamp(config.dripRate, 0.2, 1.8);
      const p0: [number, number] = [rDx * startDist, rDy * startDist];
      const perpX = -rDy;
      const perpY = rDx;
      const bend1 = (rnd() - 0.5) * runLen * 0.28;
      const bend2 = (rnd() - 0.5) * runLen * 0.22;
      const p1: [number, number] = [
        p0[0] + rDx * runLen * 0.36 + perpX * bend1,
        p0[1] + rDy * runLen * 0.36 + perpY * bend1,
      ];
      const p2: [number, number] = [
        p0[0] + rDx * runLen * 0.72 + perpX * bend2,
        p0[1] + rDy * runLen * 0.72 + perpY * bend2,
      ];
      const tip: [number, number] = [p0[0] + rDx * runLen, p0[1] + rDy * runLen];
      rivulets.push({
        p0,
        p1,
        p2,
        tip,
        width: clamp(1.3 + rnd() * 2.1, 1.1, 3.6),
        delay: 0.22 + rnd() * 0.34,
      });
      const tipDist = Math.hypot(tip[0], tip[1]);
      if (tipDist + 6 > maxDist) maxDist = tipDist + 6;
    }
  }

  // Natural non-uniform perimeter micro-droplets with neck pinch
  const droplets: PoolSatellite[] = [];
  const satCount = Math.round((5 + rnd() * 8) * clamp(config.density, 0.4, 2.0));
  for (let i = 0; i < satCount; i++) {
    const idx = Math.floor(rnd() * contour.length);
    const pt = contour[idx];
    const dir = Math.atan2(pt[1], pt[0]) + (rnd() - 0.5) * 0.35;
    const extra = 3 + Math.pow(rnd(), 1.35) * (br * 0.65 * config.sizeVariance);
    const x = pt[0] + Math.cos(dir) * extra;
    const y = pt[1] + Math.sin(dir) * extra * 0.82;
    const sz = (1.1 + Math.pow(rnd(), 1.6) * 3.1) * clamp(config.sizeVariance, 0.4, 1.7);
    droplets.push({
      x,
      y,
      ang: dir,
      len: sz * (1.15 + rnd() * 0.95),
      wid: sz * (0.34 + rnd() * 0.24),
      delay: 0.08 + rnd() * 0.45,
      neckRatio: 0.32 + rnd() * 0.28,
    });
  }

  // Up-light meniscus specular arcs (computed against actual light direction)
  const specArcs: Array<Array<[number, number]>> = [];
  let currentArc: Array<[number, number]> = [];
  for (let i = 0; i <= contour.length; i++) {
    const pPrev = contour[(i - 1 + contour.length) % contour.length];
    const pCurr = contour[i % contour.length];
    const pNext = contour[(i + 1) % contour.length];
    const tx = pNext[0] - pPrev[0];
    const ty = pNext[1] - pPrev[1];
    const tLen = Math.hypot(tx, ty) || 1;
    // Outward 2D contour normal
    const nx = ty / tLen;
    const ny = -tx / tLen;
    const facing = nx * (-ldx) + ny * (-ldy);
    if (facing > 0.38) {
      // Inset slightly inside meniscus edge
      currentArc.push([pCurr[0] * 0.92, pCurr[1] * 0.92]);
    } else if (currentArc.length >= 3) {
      specArcs.push(currentArc);
      currentArc = [];
    } else {
      currentArc = [];
    }
  }
  if (currentArc.length >= 3) specArcs.push(currentArc);

  // Subtle asphalt grain adherence pores around the capillary margin
  const asphaltPores: Array<{ x: number; y: number; r: number; a: number }> = [];
  const poreCount = Math.round(12 + br * 0.35);
  for (let i = 0; i < poreCount; i++) {
    const idx = Math.floor(rnd() * contour.length);
    const pt = contour[idx];
    const inset = 0.88 + rnd() * 0.16;
    asphaltPores.push({
      x: pt[0] * inset + (rnd() - 0.5) * 2.5,
      y: pt[1] * inset + (rnd() - 0.5) * 2.0,
      r: 0.7 + rnd() * 1.4,
      a: 0.16 + rnd() * 0.22,
    });
  }

  return {
    seed,
    baseRadius: br,
    spread: maxDist + 14,
    aspect,
    angle,
    coreOffset: [
      slopeDx * br * 0.12 * slopeMag + (rnd() - 0.5) * br * 0.14,
      slopeDy * br * 0.10 * slopeMag + (rnd() - 0.5) * br * 0.10,
    ],
    contour,
    lobes,
    rivulets,
    droplets,
    specArcs,
    asphaltPores,
    lightDx: ldx,
    lightDy: ldy,
  };
}

export function createInitialSimState(): BloodSimState {
  return {
    nextId: 1,
    particles: [],
    decals: [],
    pools: [],
    wallDrips: [],
    totalImpacts: 0,
  };
}

/**
 * Emits a 3D ballistic blood impact at (x, y, z) directed along aimAngle with
 * organic angular clustering and power-law droplet size dispersion.
 */
export function emitBloodImpact(
  state: BloodSimState,
  x: number,
  y: number,
  z: number,
  aimAngle: number,
  weapon: ImpactWeaponId,
  config: BloodTuningConfig,
  lightDir: [number, number, number],
  seedOverride?: number
): void {
  const seed = seedOverride ?? ((state.nextId * 2654435761) ^ Math.round(x * 13 + y * 31)) >>> 0;
  const rnd = makePrng(seed);
  state.totalImpacts += 1;

  const baseCount =
    weapon === 'single'
      ? 18
      : weapon === 'shotgun'
      ? 42
      : weapon === 'arterial'
      ? 28
      : weapon === 'melee'
      ? 32
      : 58;

  const count = Math.max(6, Math.round(baseCount * clamp(config.density, 0.35, 2.2)));
  const coneSpread =
    weapon === 'single'
      ? 0.42
      : weapon === 'shotgun'
      ? 0.78
      : weapon === 'arterial'
      ? 0.26
      : weapon === 'melee'
      ? 1.15
      : Math.PI * 2;

  // Create 2-4 sub-clusters so splatters look organic instead of uniformly radial
  const clusterCount = weapon === 'blast' ? 5 : 3;
  const clusterOffsets: number[] = [];
  for (let c = 0; c < clusterCount; c++) {
    clusterOffsets.push((rnd() - 0.5) * coneSpread * 0.8);
  }

  for (let i = 0; i < count; i++) {
    const cluster = clusterOffsets[i % clusterCount];
    const jitter = (rnd() + rnd() - 1) * coneSpread * 0.38;
    const ang = aimAngle + cluster + jitter;

    // Power-law droplet size variance: lots of fine mist + select heavy arterial drops
    const u = rnd();
    const sizeRaw = 0.9 + Math.pow(u, 2.35) * 4.8;
    const radius = clamp(sizeRaw * config.sizeVariance, 0.65, 8.2);
    const mass = Math.pow(radius, 1.4);

    const speedBase =
      weapon === 'single'
        ? 170
        : weapon === 'shotgun'
        ? 240
        : weapon === 'arterial'
        ? 210
        : weapon === 'melee'
        ? 155
        : 270;

    // Smaller droplets have higher initial velocity but decelerate faster from air drag
    const speed = speedBase * (0.38 + Math.pow(rnd(), 0.7) * 1.18) * (1.15 - radius * 0.06);
    const loft =
      weapon === 'arterial'
        ? 125 + rnd() * 140
        : weapon === 'blast'
        ? 150 + rnd() * 220
        : 55 + rnd() * 145;

    const particle: BallisticDroplet = {
      id: state.nextId++,
      x: x + (rnd() - 0.5) * 6,
      y: y + (rnd() - 0.5) * 4,
      z: Math.max(4, z + (rnd() - 0.5) * 8),
      vx: Math.cos(ang) * speed,
      vy: Math.sin(ang) * speed * 0.82,
      vz: loft,
      radius,
      mass,
      life: 0,
      maxLife: 1.8 + rnd() * 0.8,
      spawnPoolOnLand: radius > 4.6 && rnd() < 0.14,
    };

    state.particles.push(particle);
  }

  // Spawn a primary volumetric pool for heavy ground impacts
  if (weapon === 'shotgun' || weapon === 'blast' || weapon === 'arterial' || rnd() < 0.55) {
    const poolRadius =
      (weapon === 'blast'
        ? 36
        : weapon === 'shotgun'
        ? 26
        : weapon === 'arterial'
        ? 21
        : 16) *
      (0.75 + rnd() * 0.45) *
      clamp(0.65 + config.sizeVariance * 0.35, 0.5, 1.5);

    const offsetDist = 8 + rnd() * 18;
    const px = x + Math.cos(aimAngle) * offsetDist;
    const py = y + Math.sin(aimAngle) * offsetDist * 0.8;

    const geometry = buildRefinedBloodPool(poolRadius, seed ^ 0x51a7, config, lightDir);
    const duration = 2.1 + config.poolViscosity * 2.8;
    const pool: ActiveBloodPool = {
      id: state.nextId++,
      x: px,
      y: py,
      age: 0,
      duration,
      hold: 0.08,
      oxidation: 0,
      geometry,
      baseRgb: [152, 18, 26],
    };
    state.pools.push(pool);
    if (state.pools.length > 26) state.pools.shift();
  }
}

/**
 * Steps 3D ballistic blood physics, converts ground strikes into elongated
 * directional spatter decals, converts wall strikes into gravity-driven vertical
 * drips, and ages/oxidizes active blood pools.
 */
export function stepBloodSimulation(
  state: BloodSimState,
  dt: number,
  config: BloodTuningConfig,
  lightDir: [number, number, number],
  wallPlaneY: number,
  curbY: number
): void {
  const safeDt = clamp(dt, 0.001, 0.05);
  const g = clamp(config.gravity, 120, 1200);

  // 1. Step airborne 3D droplets
  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i];
    p.life += safeDt;

    // Smaller mist droplets suffer stronger quadratic/linear air drag
    const drag = clamp(1.35 / Math.max(0.7, p.mass * 0.35), 0.35, 3.2);
    const dragFactor = Math.exp(-drag * safeDt);

    p.vx *= dragFactor;
    p.vy *= dragFactor;
    p.vz = p.vz * Math.exp(-drag * 0.45 * safeDt) - g * safeDt;

    p.x += p.vx * safeDt;
    p.y += p.vy * safeDt;
    p.z += p.vz * safeDt;

    // Check vertical building wall collision (y <= wallPlaneY while airborne z > 2)
    if (p.y <= wallPlaneY && p.z > 2) {
      const rnd = makePrng((p.id * 7919) >>> 0);
      // Spread vertical strike heights organically across wall height
      const wallHitY = wallPlaneY - clamp(p.z * (0.72 + rnd() * 0.55) + (rnd() - 0.5) * 24, 6, 132);
      // Only heavier droplets break surface tension and run downward; light droplets stay as wall spatters
      const canDrip = p.radius >= 1.85 && rnd() < 0.46;
      const lengthVariance = Math.pow(rnd(), 1.35);
      const dripLen = canDrip
        ? (10 + p.radius * 10 + lengthVariance * 68) *
          clamp(config.dripRate, 0.05, 2.0) *
          (1.18 - config.poolViscosity * 0.45)
        : 0;

      const drip: WallDrip = {
        id: state.nextId++,
        x: p.x + (rnd() - 0.5) * 10,
        startY: wallHitY,
        currentY: wallHitY,
        maxY: Math.min(wallPlaneY - 1, wallHitY + dripLen),
        wallBottomY: wallPlaneY,
        impactRadius: clamp(p.radius * (0.85 + rnd() * 0.75), 1.0, 6.8),
        beadRadius: clamp(p.radius * (0.48 + rnd() * 0.22), 0.85, 3.1),
        trailWidth: clamp(p.radius * (0.34 + rnd() * 0.16), 0.65, 2.2),
        velocity: (12 + p.radius * 8 + rnd() * 20) * clamp(config.dripRate, 0.1, 2.0),
        viscosityDrag: 0.78 + config.poolViscosity * 1.45,
        age: 0,
        oxidation: 0,
        wobbleSeed: p.id * 17,
      };
      state.wallDrips.push(drip);
      if (state.wallDrips.length > 90) state.wallDrips.shift();
      state.particles.splice(i, 1);
      continue;
    }

    // Check ground plane strike (z <= 0)
    if (p.z <= 0 || p.life >= p.maxLife) {
      const horizSpeed = Math.hypot(p.vx, p.vy);
      const vertSpeed = Math.max(25, Math.abs(p.vz));
      const impactRatio = clamp(horizSpeed / vertSpeed, 0, 2.6);
      const ang = Math.atan2(p.vy, p.vx);
      const rnd = makePrng((p.id * 1597334677) >>> 0);

      // Elongate decal realistically according to grazing impact angle
      const baseW = clamp(p.radius * (0.62 + rnd() * 0.42), 0.75, 5.2);
      const baseL = clamp(
        baseW * (1.05 + impactRatio * (1.15 + rnd() * 0.75)),
        baseW * 1.05,
        24 * clamp(config.sizeVariance, 0.5, 1.8)
      );

      // High-energy strikes throw 1-3 tiny detached satellite micro-droplets ahead
      const satCount = impactRatio > 0.65 && p.radius > 1.7 ? 1 + Math.floor(rnd() * 3) : 0;
      const satellites: GroundSpatterDecal['satellites'] = [];
      for (let s = 0; s < satCount; s++) {
        const dist = baseL * (0.9 + rnd() * 1.1);
        const sa = ang + (rnd() - 0.5) * 0.44;
        satellites.push({
          ox: Math.cos(sa) * dist,
          oy: Math.sin(sa) * dist * 0.82,
          r: clamp(baseW * (0.24 + rnd() * 0.24), 0.45, 1.8),
          elongated: 1.15 + rnd() * 0.9,
          ang: sa,
        });
      }

      const decal: GroundSpatterDecal = {
        id: state.nextId++,
        x: p.x,
        y: Math.max(wallPlaneY + 2, p.y),
        ang,
        len: baseL,
        wid: baseW,
        neckPinch: clamp(0.28 + impactRatio * 0.22, 0.25, 0.65),
        opacity: clamp(0.74 + rnd() * 0.24, 0.68, 0.98),
        age: 0,
        oxidation: 0,
        satellites,
        variant: p.radius < 1.35 ? 'fleck' : impactRatio > 0.85 ? 'streak' : 'burst',
      };
      state.decals.push(decal);
      if (state.decals.length > 420) state.decals.shift();

      // Curb edge drip if a heavy droplet lands right near the curb drop-off
      if (Math.abs(decal.y - curbY) < 7 && p.radius > 2.4 && config.dripRate > 0.15) {
        state.wallDrips.push({
          id: state.nextId++,
          x: decal.x,
          startY: curbY - 1,
          currentY: curbY - 1,
          maxY: curbY + 12 + rnd() * 8 * clamp(config.dripRate, 0.3, 1.6),
          wallBottomY: curbY + 20,
          impactRadius: clamp(p.radius * 0.8, 1.2, 3.8),
          beadRadius: clamp(p.radius * 0.55, 0.9, 2.5),
          trailWidth: clamp(p.radius * 0.45, 0.7, 2.0),
          velocity: 14 * clamp(config.dripRate, 0.2, 1.8),
          viscosityDrag: 1.2 + config.poolViscosity,
          age: 0,
          oxidation: 0,
          wobbleSeed: p.id * 29,
        });
      }

      if (p.spawnPoolOnLand && state.pools.length < 24) {
        const geometry = buildRefinedBloodPool(
          clamp(p.radius * 3.1, 9, 22),
          p.id ^ 0x3f2a,
          config,
          lightDir
        );
        state.pools.push({
          id: state.nextId++,
          x: decal.x,
          y: decal.y,
          age: 0,
          duration: 1.8 + config.poolViscosity * 2.2,
          hold: 0.05,
          oxidation: 0,
          geometry,
          baseRgb: [148, 17, 24],
        });
      }

      state.particles.splice(i, 1);
    }
  }

  // 2. Step gravity wall & curb drips
  const dryStep = safeDt * 0.045 * clamp(config.dryingRate, 0, 1.5);
  for (let i = 0; i < state.wallDrips.length; i++) {
    const d = state.wallDrips[i];
    d.age += safeDt;
    d.oxidation = clamp(d.oxidation + dryStep, 0, 0.92);
    if (d.currentY < d.maxY) {
      // Gravity pulls bead downward while surface tension + viscosity decelerate it
      const remain = clamp((d.maxY - d.currentY) / Math.max(1, d.maxY - d.startY), 0, 1);
      d.velocity = Math.max(
        2.2,
        d.velocity * Math.exp(-d.viscosityDrag * 0.55 * safeDt) + 12 * remain * safeDt
      );
      d.currentY = Math.min(d.maxY, d.currentY + d.velocity * safeDt);
    }
  }

  // 3. Step active pools (continuous 60 FPS oozing + gradual oxidation)
  for (let i = 0; i < state.pools.length; i++) {
    const pool = state.pools[i];
    pool.age += safeDt;
    pool.oxidation = clamp(pool.oxidation + dryStep * 0.75, 0, 0.88);
  }

  // 4. Gently oxidize settled ground decals
  for (let i = 0; i < state.decals.length; i++) {
    const dec = state.decals[i];
    dec.age += safeDt;
    dec.oxidation = clamp(dec.oxidation + dryStep * 0.9, 0, 0.92);
  }
}

/**
 * Seeds a realistic, rich initial demonstration scene so first paint immediately
 * showcases unified ground pools, ballistic spatter spread, curb runoff, and
 * gravity wall drips.
 */
export function seedDemoScene(
  config: BloodTuningConfig,
  lightDir: [number, number, number],
  width: number,
  height: number,
  wallPlaneY: number,
  curbY: number
): BloodSimState {
  const state = createInitialSimState();

  // Impact 1: Shotgun burst near wall so several droplets hit the wall & drip down
  emitBloodImpact(state, width * 0.34, wallPlaneY + 34, 48, -Math.PI * 0.62, 'shotgun', config, lightDir, 104729);
  // Impact 2: Arterial spray across the sidewalk and curb edge
  emitBloodImpact(state, width * 0.52, curbY - 14, 32, 0.38, 'arterial', config, lightDir, 224737);
  // Impact 3: Heavy ground pool + directional spatter on asphalt road
  emitBloodImpact(state, width * 0.66, curbY + 86, 22, 0.72, 'shotgun', config, lightDir, 350377);

  // Advance simulation ~1.35s so pools have partially spread and wall drips are visibly trickling
  for (let step = 0; step < 54; step++) {
    stepBloodSimulation(state, 0.025, config, lightDir, wallPlaneY, curbY);
  }

  return state;
}
