/* Stick City — Spatial Differential Geometry & 7-Biome Multi-Tier Heightfield Engine
 * Standalone zero-dependency UMD module (Browser global window.TerrainHeightfield + Node CommonJS).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.TerrainHeightfield = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const CHUNK_W = 1200;
  const VERTICALITY_SALT = 0x56455254; // 'VERT'
  const MACRO_PITCH = 2400; // 2x2 chunks; compact landforms inside radius <= 820 stay C2-zero at borders
  const MAX_CHUNK_CACHE = 256;   // a forest chunk's placement samples ~13 chunks; 128 thrashed
  const GRID_STEP = 25; // 1200 / 25 = 48 cells -> 49x49 shared-edge sample grid
  const GRID_N = (CHUNK_W / GRID_STEP) + 1; // 49
  const TAU = Math.PI * 2;
  const SQRT3_HALF = 0.8660254037844386;

  // =========================================================================
  // 1. MATHEMATICAL PRIMITIVES & DETERMINISTIC SALTED HASHING
  // =========================================================================

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  // Quintic C2 smoothstep: f(0)=0, f(1)=1, f'(0)=f'(1)=0, f''(0)=f''(1)=0
  function quintic(t) {
    const u = t <= 0 ? 0 : t >= 1 ? 1 : t;
    return u * u * u * (u * (u * 6 - 15) + 10);
  }

  function quinticStep(edge0, edge1, x) {
    if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
    return quintic((x - edge0) / (edge1 - edge0));
  }

  // Smooth C2 minimum / maximum for blending geological forms without gradient kinks
  function smoothMax(a, b, k) {
    const h = clamp(0.5 + 0.5 * (b - a) / Math.max(1e-4, k), 0, 1);
    const q = quintic(h);
    return lerp(a, b, q) + k * q * (1 - q) * 0.35;
  }

  function wrapAngle(a) {
    return Math.atan2(Math.sin(a), Math.cos(a));
  }

  function hash3(b, ix, iy) {
    let h = (VERTICALITY_SALT ^ Math.imul(b | 0, 0x9e3779b1)) >>> 0;
    h = Math.imul(h ^ (ix | 0), 0x85ebca6b) >>> 0;
    h = Math.imul(h ^ (iy | 0), 0xc2b2ae35) >>> 0;
    h ^= h >>> 16;
    h = Math.imul(h, 0x7feb352d) >>> 0;
    h ^= h >>> 15;
    h = Math.imul(h, 0x846ca68b) >>> 0;
    h ^= h >>> 16;
    return h >>> 0;
  }

  function hashUnit(b, ix, iy, channel = 0) {
    return hash3((b * 31 + channel) | 0, ix, iy) / 4294967296;
  }

  // 2D C2-continuous quintic gradient noise in world coordinates
  function gradDot(b, ix, iy, dx, dy) {
    const h = hash3(b, ix, iy) & 15;
    // 16 evenly spaced unit vectors on S^1
    const ang = h * (TAU / 16);
    return Math.cos(ang) * dx + Math.sin(ang) * dy;
  }

  function noise2D(b, x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = quintic(fx);
    const uy = quintic(fy);

    const n00 = gradDot(b, ix, iy, fx, fy);
    const n10 = gradDot(b, ix + 1, iy, fx - 1, fy);
    const n01 = gradDot(b, ix, iy + 1, fx, fy - 1);
    const n11 = gradDot(b, ix + 1, iy + 1, fx - 1, fy - 1);

    const nx0 = n00 + (n10 - n00) * ux;
    const nx1 = n01 + (n11 - n01) * ux;
    return (nx0 + (nx1 - nx0) * uy) * 1.41421356;
  }

  function fbm2D(b, x, y, octaves = 3, lacunarity = 2.03, gain = 0.48) {
    let sum = 0;
    let amp = 1;
    let normSum = 0;
    let fx = x;
    let fy = y;
    for (let i = 0; i < octaves; i++) {
      sum += amp * noise2D(b + i * 17, fx, fy);
      normSum += amp;
      amp *= gain;
      fx *= lacunarity;
      fy *= lacunarity;
    }
    return sum / Math.max(1e-6, normSum);
  }

  // Smooth C2 terraced quantization: flat benches separated by crisp escarpment risers
  function smoothTerrace(u, stepSize, sharpness) {
    if (stepSize <= 0 || sharpness <= 0.001) return u;
    const q = u / stepSize;
    const n = Math.floor(q);
    const f = q - n;
    const s = Math.max(0.10, 1 - 0.84 * clamp(sharpness, 0, 1));
    const w = clamp((f - 0.5 * (1 - s)) / s, 0, 1);
    const stepped = n + quintic(w);
    return stepSize * lerp(q, stepped, clamp(sharpness, 0, 1));
  }

  // Exact 2D signed distance to regular hexagon of circumradius R
  function hexRadius(dx, dy, rot) {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const rx = Math.abs(c * dx + s * dy);
    const ry = Math.abs(-s * dx + c * dy);
    return Math.max(rx * SQRT3_HALF + ry * 0.5, ry);
  }

  // Oriented box local coordinates
  function toOrientedLocal(px, py, cx, cy, angle) {
    const dx = px - cx;
    const dy = py - cy;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return {
      u: c * dx + s * dy,
      v: -s * dx + c * dy,
    };
  }

  // =========================================================================
  // 2. BIOME ELEVATION BOUNDS & DEFAULT PROTECTED CORE MASKS
  // =========================================================================

  const BIOME_BOUNDS = Object.freeze({
    1: Object.freeze({ minZ: -64, maxZ: 145, heightOrigin: -64, heightRange: 420 }),
    2: Object.freeze({ minZ: -96, maxZ: 175, heightOrigin: -96, heightRange: 520 }),
    3: Object.freeze({ minZ: -192, maxZ: 180, heightOrigin: -192, heightRange: 512 }),
    4: Object.freeze({ minZ: -80, maxZ: 150, heightOrigin: -80, heightRange: 420 }),
    5: Object.freeze({ minZ: -120, maxZ: 180, heightOrigin: -120, heightRange: 460 }),
    6: Object.freeze({ minZ: -128, maxZ: 165, heightOrigin: -128, heightRange: 450 }),
    7: Object.freeze({ minZ: -72, maxZ: 185, heightOrigin: -72, heightRange: 440 }),
  });

  function getBiomeElevationBounds(biome) {
    const b = BIOME_BOUNDS[biome | 0];
    if (b) {
      return {
        minZ: b.minZ,
        maxZ: b.maxZ,
        heightOrigin: b.heightOrigin,
        heightRange: b.heightRange,
      };
    }
    return { minZ: 0, maxZ: 0, heightOrigin: 0, heightRange: 255 };
  }

  /**
   * Computes smooth quintic clearance mask in [0, 1]:
   * 0 = strictly flat protected zone (authored core, fort yard, spawn pad, water),
   * 1 = unrestricted procedural relief.
   */
  function computeClearanceMask(biome, x, y, envCtx) {
    let mask = 1.0;

    // Default origin core protection matching Stick City's sector layouts:
    const ax = Math.abs(x);
    const ay = Math.abs(y);
    const rOrigin = Math.hypot(x, y);

    if (biome === 1) {
      // Sector 1: 7x7 authored city core around (0,0) stays completely flat
      const boxDist = Math.max(ax, ay);
      mask *= quinticStep(4200, 4850, boxDist);
    } else if (biome === 2) {
      // Sector 2: Undercity curtain-wall core stays flat; PNW forest outside rises dramatically.
      // A caller that protects its own sites (envCtx.noOriginCore) keeps relief here too.
      if (!(envCtx && envCtx.noOriginCore)) {
        const boxDist = Math.max(ax, ay);
        mask *= quinticStep(3600, 4250, boxDist);
      }
    } else if (biome === 3) {
      // Sector 3: Dry Gulch permanent town core uses its own authored benches (ELEV_ZONES)
      mask *= quinticStep(2100, 2750, rOrigin);
    } else if (biome === 4) {
      // Sector 4: Green Line military cordon HQ core
      mask *= quinticStep(1800, 2400, rOrigin);
    } else {
      // Sectors 5, 6, 7: smooth flat arrival/anchor clearing around origin (0,0)
      mask *= quinticStep(520, 960, rOrigin);
    }

    if (mask <= 1e-5) return 0;

    if (envCtx) {
      if (typeof envCtx.isProtectedFlat === 'function') {
        const pf = Number(envCtx.isProtectedFlat(biome, x, y));
        if (Number.isFinite(pf)) {
          mask *= quintic(clamp(pf, 0, 1));
        }
      }
      if (mask > 1e-5 && typeof envCtx.isWaterAt === 'function' && envCtx.isWaterAt(biome, x, y)) {
        mask *= 0.08;
      }
      if (mask > 1e-5 && typeof envCtx.isRoadAt === 'function' && envCtx.isRoadAt(biome, x, y)) {
        // Roads smoothly grade / cut through steep scarps so vehicles and patrols stay passable
        mask *= 0.32;
      }
    }

    return clamp(mask, 0, 1);
  }

  // =========================================================================
  // 3. MACRO-CELL HERO LANDFORM & BRIDGE DECK DESCRIPTORS (O(1) WORLD LOOKUP)
  // =========================================================================

  const macroCache = new Map();
  const MAX_MACRO_CACHE = 256;

  function getMacroCellFeature(biome, mx, my) {
    const key = `${biome}:${mx}:${my}`;
    const hit = macroCache.get(key);
    if (hit !== undefined) return hit;

    if (macroCache.size >= MAX_MACRO_CACHE) {
      const oldest = macroCache.keys().next().value;
      macroCache.delete(oldest);
    }

    const r0 = hashUnit(biome, mx, my, 1);
    const r1 = hashUnit(biome, mx, my, 2);
    const r2 = hashUnit(biome, mx, my, 3);
    const r3 = hashUnit(biome, mx, my, 4);
    const r4 = hashUnit(biome, mx, my, 5);
    const r5 = hashUnit(biome, mx, my, 6);

    // Center strictly within [mx*2400 + 880, (mx+1)*2400 - 880] -> jitter in [-310, +310]
    // Guarantees distance to macro-cell boundary >= 890 > outerRadius (<= 820), so C2 zero at boundary!
    const cx = (mx + 0.5) * MACRO_PITCH + (r0 - 0.5) * 620;
    const cy = (my + 0.5) * MACRO_PITCH + (r1 - 0.5) * 620;
    const rot = r2 * TAU;
    const rampAngle1 = wrapAngle(rot + (r3 - 0.5) * 0.7);
    const rampAngle2 = wrapAngle(rampAngle1 + Math.PI + (r4 - 0.5) * 0.55);

    let kind = 'mesa';
    let peakZ = 84;
    let tiers = 2;
    let outerRadius = 740;
    let plateauRadius = 340;
    let hasStairs = false;
    let hasDeck = false;
    let deckKind = 'viaduct';
    let deckZ = 56;
    let deckHalfLen = 420;
    let deckHalfWid = 58;
    let gorgeDepth = -56;

    if (biome === 1) {
      // CITY: Alternating Uptown Ashlar Acropolis Terraces vs Sunken Canal Viaduct Crossings
      if (r5 < 0.56) {
        kind = 'city_terrace';
        tiers = r3 > 0.45 ? 3 : 2;
        peakZ = tiers * 28; // +56 or +84 dressed masonry tiers
        outerRadius = 760;
        plateauRadius = 370;
        hasStairs = true;
      } else {
        kind = 'gorge_bridge';
        gorgeDepth = -44;
        deckZ = 52;
        deckKind = 'concrete_viaduct';
        deckHalfLen = 430;
        deckHalfWid = 66;
        outerRadius = 780;
        hasDeck = true;
        hasStairs = true;
      }
    } else if (biome === 2) {
      // WOODLAND: Fractured Granite Bluff Escarpments vs Incised Creek Gorge + Timber Trestle
      if (r5 < 0.60) {
        kind = 'granite_bluff';
        tiers = 3;
        peakZ = 88 + r3 * 48; // +88..+136
        outerRadius = 800;
        plateauRadius = 330;
      } else {
        kind = 'gorge_bridge';
        gorgeDepth = -68;
        deckZ = 18;
        deckKind = 'timber_trestle';
        deckHalfLen = 410;
        deckHalfWid = 48;
        outerRadius = 780;
        hasDeck = true;
      }
    } else if (biome === 3) {
      // FRONTIER: Towering Flat-Topped Redrock Mesas/Buttes + Canyon Timber Bridges
      if (r5 < 0.68) {
        kind = 'redrock_mesa';
        tiers = r3 > 0.4 ? 3 : 2;
        peakZ = 86 + r3 * 58; // +86..+144
        outerRadius = 810;
        plateauRadius = 360;
      } else {
        kind = 'gorge_bridge';
        gorgeDepth = -82;
        deckZ = 22;
        deckKind = 'canyon_trestle';
        deckHalfLen = 430;
        deckHalfWid = 52;
        outerRadius = 790;
        hasDeck = true;
      }
    } else if (biome === 4) {
      // JUNGLE: Karst Limestone Terraces / Bunker Hills vs Monsoon Ravine Rope Bridges
      if (r5 < 0.60) {
        kind = 'karst_terrace';
        tiers = 3;
        peakZ = 78 + r3 * 36; // +78..+114
        outerRadius = 770;
        plateauRadius = 340;
        hasStairs = true;
      } else {
        kind = 'gorge_bridge';
        gorgeDepth = -54;
        deckZ = 20;
        deckKind = 'rope_suspension';
        deckHalfLen = 400;
        deckHalfWid = 44;
        outerRadius = 760;
        hasDeck = true;
      }
    } else if (biome === 5) {
      // TUNDRA: Blue-Ice Glacial Serac Shelves vs Deep Crevasse Ice-Arch Bridges
      if (r5 < 0.62) {
        kind = 'glacial_serac';
        tiers = 2;
        peakZ = 84 + r3 * 56; // +84..+140
        outerRadius = 800;
        plateauRadius = 350;
      } else {
        kind = 'gorge_bridge';
        gorgeDepth = -88;
        deckZ = 18;
        deckKind = 'ice_span';
        deckHalfLen = 420;
        deckHalfWid = 50;
        outerRadius = 780;
        hasDeck = true;
      }
    } else if (biome === 6) {
      // ALIEN: Concentric Impact Craters (sunken vitrified floor + raised ejecta rim) & Chitin Plateaus
      if (r5 < 0.52) {
        kind = 'impact_crater';
        peakZ = 66 + r3 * 22; // rim height +66..+88
        gorgeDepth = -84 - r4 * 24; // crater basin -84..-108
        outerRadius = 810;
        plateauRadius = 430; // rim radius
      } else if (r5 < 0.80) {
        kind = 'chitin_plateau';
        tiers = 3;
        peakZ = 82 + r3 * 42;
        outerRadius = 770;
        plateauRadius = 340;
      } else {
        kind = 'gorge_bridge';
        gorgeDepth = -66;
        deckZ = 22;
        deckKind = 'chitin_tendon';
        deckHalfLen = 410;
        deckHalfWid = 48;
        outerRadius = 770;
        hasDeck = true;
      }
    } else if (biome === 7) {
      // CRYSTAL: Hexagonal Basalt/Quartz Mesas & Stepped Circuit Ziggurats + Crystal Spans
      if (r5 < 0.55) {
        kind = 'hex_mesa';
        tiers = r3 > 0.5 ? 3 : 2;
        peakZ = 92 + r3 * 56; // +92..+148
        outerRadius = 790;
        plateauRadius = 360;
        hasStairs = true;
      } else if (r5 < 0.82) {
        kind = 'circuit_ziggurat';
        tiers = 4;
        peakZ = 112 + r3 * 24; // 4 crisp geometric steps
        outerRadius = 760;
        plateauRadius = 290;
        hasStairs = true;
      } else {
        kind = 'gorge_bridge';
        gorgeDepth = -48;
        deckZ = 34;
        deckKind = 'crystal_causeway';
        deckHalfLen = 420;
        deckHalfWid = 56;
        outerRadius = 770;
        hasDeck = true;
        hasStairs = true;
      }
    }

    const feat = Object.freeze({
      id: `macro_${biome}_${mx}_${my}`,
      biome,
      mx,
      my,
      kind,
      cx,
      cy,
      rot,
      rampAngle1,
      rampAngle2,
      peakZ,
      gorgeDepth,
      tiers,
      outerRadius,
      plateauRadius,
      hasStairs,
      hasDeck,
      deckKind,
      deckZ,
      deckHalfLen,
      deckHalfWid,
      deckThickness: 10,
    });

    macroCache.set(key, feat);
    return feat;
  }

  /**
   * Evaluates the macro-cell Hero Landform contribution at (x, y), plus ramp/stair metadata.
   * Compact support strictly inside r < outerRadius <= 810 guarantees exact C2=0 at macro borders!
   */
  // A caller can lower a whole landform (envCtx.landformScale, 0..1) -- a
  // bluff beside a gate stands lower, or not at all, instead of being clipped
  // by the flat ground the gate keeps. A scaled gorge carries no bridge.
  const ZERO_LANDFORM = Object.freeze({ z: 0, isRamp: false, stairTread: 0 });
  function landformScaleOf(biome, f, envCtx) {
    if (!envCtx || typeof envCtx.landformScale !== 'function') return 1;
    const k = Number(envCtx.landformScale(biome, f));
    return Number.isFinite(k) ? clamp(k, 0, 1) : 1;
  }
  function evaluateMacroLandform(biome, x, y, envCtx) {
    const f = getMacroCellFeature(biome, Math.floor(x / MACRO_PITCH), Math.floor(y / MACRO_PITCH));
    const k = landformScaleOf(biome, f, envCtx);
    if (k <= 0) return ZERO_LANDFORM;
    const m = evaluateMacroLandformOf(biome, x, y, f);
    return k >= 1 ? m : { z: m.z * k, isRamp: m.isRamp, stairTread: m.stairTread * k };
  }
  function evaluateMacroLandformOf(biome, x, y, f) {
    const dx = x - f.cx;
    const dy = y - f.cy;
    const rawR = Math.hypot(dx, dy);
    if (rawR >= f.outerRadius) {
      return { z: 0, isRamp: false, stairTread: 0 };
    }

    // Angular ramp wedges (2 opposite access routes into/up every landform)
    const ang = Math.atan2(dy, dx);
    const dAng1 = Math.abs(wrapAngle(ang - f.rampAngle1));
    const dAng2 = Math.abs(wrapAngle(ang - f.rampAngle2));
    const minDAng = Math.min(dAng1, dAng2);
    // Smooth angular corridor mask: 1 inside +/- 0.24 rad (~13.7 deg), tapering to 0 by 0.40 rad
    const rampMask = 1 - quinticStep(0.18, 0.38, minDAng);

    // Shape distance metric (organic perturbed, rectilinear city/ziggurat, or exact hexagonal!)
    let effR = rawR;
    if (f.kind === 'city_terrace' || f.kind === 'circuit_ziggurat') {
      const loc = toOrientedLocal(x, y, f.cx, f.cy, f.rot);
      // Rounded superellipse / chamfered square distance
      const ax = Math.abs(loc.u);
      const ay = Math.abs(loc.v);
      const sq = Math.max(ax, ay) * 0.86 + Math.hypot(ax, ay) * 0.14;
      effR = lerp(sq, rawR, quinticStep(f.outerRadius * 0.72, f.outerRadius, rawR));
    } else if (f.kind === 'hex_mesa') {
      const hr = hexRadius(dx, dy, f.rot);
      effR = lerp(hr, rawR, quinticStep(f.outerRadius * 0.74, f.outerRadius, rawR));
    } else if (f.kind !== 'gorge_bridge') {
      // Organic rim undulation that fades cleanly before outerRadius
      const fade = 1 - quinticStep(f.outerRadius * 0.62, f.outerRadius * 0.96, rawR);
      const rimWarp = noise2D(biome + 101, x * 0.0032, y * 0.0032) * 52 * fade;
      effR = Math.max(0, rawR + rimWarp);
    }

    if (effR >= f.outerRadius) {
      return { z: 0, isRamp: false, stairTread: 0 };
    }

    // Case A: Gorge / Canal / Ravine / Crevasse with Elevated Bridge Abutments
    if (f.kind === 'gorge_bridge') {
      const loc = toOrientedLocal(x, y, f.cx, f.cy, f.rot);
      // Bridge runs along local u in [-deckHalfLen, +deckHalfLen]; gorge cuts along local v!
      const envOuter = 1 - quinticStep(f.outerRadius * 0.58, f.outerRadius, rawR);
      // Gorge channel centered at u = 0, width ~ 190, running along v
      const channelProfile = 1 - quinticStep(85, 225, Math.abs(loc.u));
      let z = f.gorgeDepth * channelProfile * envOuter;

      // Raised bridge approach embankments at |u| in [deckHalfLen - 40, deckHalfLen + 190] when |v| <= deckHalfWid + 70
      if (f.deckZ > 4) {
        const approachV = 1 - quinticStep(f.deckHalfWid + 4, f.deckHalfWid + 76, Math.abs(loc.v));
        const absU = Math.abs(loc.u);
        if (approachV > 0 && absU >= f.deckHalfLen - 36 && absU <= f.deckHalfLen + 230) {
          const rampUp = 1 - quinticStep(f.deckHalfLen - 10, f.deckHalfLen + 220, absU);
          const abutZ = f.deckZ * rampUp * approachV * (1 - quinticStep(f.outerRadius * 0.78, f.outerRadius, rawR));
          z = smoothMax(z, abutZ, 4.0);
          if (abutZ > 1.5 && approachV > 0.45) {
            return { z, isRamp: true, stairTread: f.hasStairs ? 1 : 0 };
          }
        }
      }

      // Carved bank trail into the gorge floor along v-ends so players can walk down under the bridge!
      const underTrail = (1 - quinticStep(40, 110, Math.abs(loc.v - 210))) * (1 - quinticStep(90, 250, Math.abs(loc.u)));
      return {
        z,
        isRamp: underTrail > 0.35,
        stairTread: 0,
      };
    }

    // Case B: Concentric Impact Crater (Alien Sector 6)
    if (f.kind === 'impact_crater') {
      const rRim = f.plateauRadius;
      // Raised ejecta rim peaking near r = rRim, deep vitrified floor inside r < rRim * 0.65, central rebound peak at r = 0
      const rimRing = Math.exp(-Math.pow((effR - rRim) / 96, 2));
      const outerTail = 1 - quinticStep(rRim + 60, f.outerRadius, effR);
      const bowl = 1 - quinticStep(rRim * 0.42, rRim * 0.88, effR);
      const centralPeak = (1 - quinticStep(0, rRim * 0.28, effR)) * 34;

      // Radial breach ramp cuts cleanly through the crater rim along rampMask!
      const rimScale = 1 - 0.72 * rampMask;
      const z = (f.peakZ * rimRing * rimScale + f.gorgeDepth * bowl * (1 - 0.35 * rampMask) + centralPeak) * outerTail;
      const onRimRamp = rampMask > 0.38 && effR > rRim * 0.40 && effR < f.outerRadius * 0.92;
      return { z, isRamp: onRimRamp, stairTread: 0 };
    }

    // Case C: Multi-Tier Plateau / Mesa / Bluff / Terrace / Serac / Ziggurat
    // Steep scarp envelope on normal sides vs wide gentle ramp envelope inside rampMask!
    const innerR = f.plateauRadius * (1 - 0.22 * rampMask);
    const outerR = lerp(Math.min(f.outerRadius, f.plateauRadius + 155), f.outerRadius * 0.98, rampMask);
    const baseProfile = 1 - quinticStep(innerR, outerR, effR);

    // Apply crisp geological/architectural tiering outside the carved ramp corridor
    const tierStep = f.peakZ / Math.max(1, f.tiers);
    const sharpness = (1 - rampMask) * (f.hasStairs ? 0.90 : 0.82);
    const rawZ = f.peakZ * baseProfile;
    const z = smoothTerrace(rawZ, tierStep, sharpness);

    const inRampZone = rampMask > 0.42 && effR >= innerR * 0.85 && effR <= outerR * 1.02;
    let stairTread = 0;
    if (inRampZone && f.hasStairs) {
      // Stair tread phase for visual & traction cues (8-unit architectural tread spacing)
      stairTread = 0.5 + 0.5 * Math.sin((effR / 10.0) * TAU);
    }

    return { z, isRamp: inRampZone, stairTread };
  }

  /**
   * Continuous background rolling relief across chunks (100% world-space C2 continuous).
   */
  function evaluateContinuousRelief(biome, x, y) {
    const sx = x * 0.00058;
    const sy = y * 0.00058;
    const macroWave = fbm2D(biome * 13 + 3, sx, sy, 3, 2.05, 0.50);
    const detailWave = noise2D(biome * 29 + 7, x * 0.0021, y * 0.0021);

    if (biome === 1) {
      // Gentle urban rolling topography + terraced civic contour
      return smoothTerrace(macroWave * 28 + detailWave * 5, 16, 0.35);
    }
    if (biome === 2) {
      // Deep PNW timbered ridges and creek valleys
      return macroWave * 46 + detailWave * 11;
    }
    if (biome === 3) {
      // Arid rolling badlands swells + sandstone benches
      return smoothTerrace(macroWave * 36 + detailWave * 8, 22, 0.48);
    }
    if (biome === 4) {
      // Humid karst hills & stepped jungle benches
      return smoothTerrace(macroWave * 42 + detailWave * 9, 18, 0.55);
    }
    if (biome === 5) {
      // Sweeping glacial moraines, snowdrifts, and kettle hollows
      return macroWave * 50 + detailWave * 12;
    }
    if (biome === 6) {
      // Undulating alien bio-ridges & sunken spore hollows
      return macroWave * 44 + detailWave * 13;
    }
    if (biome === 7) {
      // Flat mirror salt pans punctuated by crisp geometric quartz shelves
      return smoothTerrace(macroWave * 40 + detailWave * 6, 20, 0.72);
    }
    return 0;
  }

  // =========================================================================
  // 4. CORE PUBLIC QUERIES: sampleHeight, sampleDeck, sampleDifferential
  // =========================================================================

  function evaluateHeightAndMeta(biome, x, y, envCtx) {
    const b = biome | 0;
    if (b < 1 || b > 7 || !Number.isFinite(x) || !Number.isFinite(y)) {
      return { z: 0, procZ: 0, isRamp: false, stairTread: 0, clearanceMask: 0 };
    }
    if (envCtx && (envCtx.biomeActive === false || envCtx.insideInterior === true)) {
      return { z: 0, procZ: 0, isRamp: false, stairTread: 0, clearanceMask: 0 };
    }

    let legacyZ = 0;
    if (envCtx && typeof envCtx.legacyElevFn === 'function') {
      const lz = Number(envCtx.legacyElevFn(b, x, y));
      if (Number.isFinite(lz)) legacyZ = lz;
    }

    const clearanceMask = computeClearanceMask(b, x, y, envCtx);
    if (clearanceMask <= 1e-5) {
      const bounds = BIOME_BOUNDS[b];
      return {
        z: clamp(legacyZ, bounds.minZ, bounds.maxZ),
        procZ: 0,
        isRamp: false,
        stairTread: 0,
        clearanceMask: 0,
      };
    }

    const contZ = evaluateContinuousRelief(b, x, y);
    const macro = evaluateMacroLandform(b, x, y, envCtx);
    let procZ = (contZ + macro.z) * clearanceMask;

    // Combine smoothly with legacy authored/canyon elevation (preserving deep Frontier canyons!)
    let totalZ = legacyZ + procZ;
    if (b === 3 && legacyZ < -12) {
      // Inside an incised legacy Frontier canyon, suppress positive mesa overlap so canyon floors & bridges stay crisp
      const canyonWeight = quinticStep(-8, -42, legacyZ);
      procZ *= (1 - canyonWeight);
      totalZ = legacyZ + procZ;
    }

    // Grading: a road or a river laid over the ground. envCtx.gradeAt answers
    // how strongly this point belongs to one (w, 0..1) and the level that line
    // runs at here (z), which it may work out from the ungraded ground along
    // the line (probe). The ground is eased toward that level -- the road
    // climbs a hill on a gentle grade with shoulders back up to the slopes --
    // instead of a flat trench being cut through every hill a road meets.
    // Grading fades in with the clearance mask, as the relief does: ground a
    // caller keeps level is not graded, and the edge of it is not a step.
    if (envCtx && typeof envCtx.gradeAt === 'function') {
      const g = envCtx.gradeAt(b, x, y, ungradedProbe(b, envCtx));
      if (g && g.w > 0) {
        const d = (g.z - totalZ) * Math.min(1, g.w) * clearanceMask;
        totalZ += d;
        procZ += d;
      }
    }

    const bounds = BIOME_BOUNDS[b];
    return {
      z: clamp(totalZ, bounds.minZ, bounds.maxZ),
      procZ: clamp(procZ, bounds.minZ, bounds.maxZ),
      isRamp: macro.isRamp && clearanceMask > 0.25,
      stairTread: macro.stairTread * clearanceMask,
      clearanceMask,
    };
  }

  // The ground before any grading, for a grader working out the level of a
  // line from the ground the line runs over. One probe per biome and context.
  let probeB = 0, probeCtx = null, probeFn = null;
  function ungradedProbe(b, envCtx) {
    if (probeFn && probeB === b && probeCtx === envCtx) return probeFn;
    probeB = b; probeCtx = envCtx;
    probeFn = (px, py) => ungradedHeight(b, px, py, envCtx);
    return probeFn;
  }
  function ungradedHeight(b, x, y, envCtx) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
    let legacyZ = 0;
    if (envCtx && typeof envCtx.legacyElevFn === 'function') {
      const lz = Number(envCtx.legacyElevFn(b, x, y));
      if (Number.isFinite(lz)) legacyZ = lz;
    }
    const clearanceMask = computeClearanceMask(b, x, y, envCtx);
    let procZ = clearanceMask <= 1e-5 ? 0 :
      (evaluateContinuousRelief(b, x, y) + evaluateMacroLandform(b, x, y, envCtx).z) * clearanceMask;
    if (b === 3 && legacyZ < -12) procZ *= (1 - quinticStep(-8, -42, legacyZ));
    const bounds = BIOME_BOUNDS[b];
    return clamp(legacyZ + procZ, bounds.minZ, bounds.maxZ);
  }

  function getChunkCacheKey(b, icx, icy, envCtx) {
    if (envCtx && typeof envCtx.cacheKey === 'string' && envCtx.cacheKey.length > 0) {
      return `${envCtx.cacheKey}:${b}:${icx}:${icy}`;
    }
    return `${b}:${icx}:${icy}`;
  }

  // The last chunk a sample landed in. Samples come in long runs on one
  // chunk (a forest chunk's placement makes ~2000 reserved-ground checks), and
  // building the string key for each was the biggest cost of the lookup. Only
  // for contexts with a cacheKey, whose descriptors are keyed (and so the same).
  let lastLf = null, lastB = 0, lastIcx = 0, lastIcy = 0, lastTag = null;
  function lookupCachedChunkForSample(b, x, y, envCtx) {
    if (!envCtx || !envCtx.useCachedGrid) return null;
    if (envCtx.biomeActive === false || envCtx.insideInterior === true) return null;
    const icx = Math.floor(x / CHUNK_W);
    const icy = Math.floor(y / CHUNK_W);
    const tag = envCtx.cacheKey;
    if (lastLf !== null && icx === lastIcx && icy === lastIcy && b === lastB && tag === lastTag) return lastLf;
    const key = getChunkCacheKey(b, icx, icy, envCtx);
    let lf = chunkCache.get(key);
    if (!lf && envCtx.autoCacheChunks !== false) {
      lf = getChunkLandforms(b, icx, icy, envCtx);
    }
    if (lf && typeof tag === 'string' && tag.length > 0) { lastLf = lf; lastB = b; lastIcx = icx; lastIcy = icy; lastTag = tag; }
    return lf || null;
  }

  function sampleCachedHeight(lf, x, y) {
    if (!lf.hasRelief) return 0;
    const fx = (x - lf.cx * CHUNK_W) / GRID_STEP;
    const fy = (y - lf.cy * CHUNK_W) / GRID_STEP;
    const gx0 = clamp(Math.floor(fx), 0, GRID_N - 2);
    const gy0 = clamp(Math.floor(fy), 0, GRID_N - 2);
    const tx = clamp(fx - gx0, 0, 1);
    const ty = clamp(fy - gy0, 0, 1);
    const row0 = gy0 * GRID_N + gx0;
    const row1 = row0 + GRID_N;
    const h = lf.heights;
    const z0 = h[row0] + (h[row0 + 1] - h[row0]) * tx;
    const z1 = h[row1] + (h[row1 + 1] - h[row1]) * tx;
    return z0 + (z1 - z0) * ty;
  }

  function sampleCachedDifferential(lf, x, y) {
    if (!lf.hasRelief) {
      return {
        z: 0, gx: 0, gy: 0, nx: 0, ny: 0, nz: 1,
        slopeTan: 0, slopeSin: 0, slopeAngle: 0, aspect: 0, curvature: 0,
        flatWeight: 1, screeWeight: 0, cliffWeight: 0,
        isRamp: false, stairTread: 0, isScarp: false, clearanceMask: 0,
      };
    }
    const fx = (x - lf.cx * CHUNK_W) / GRID_STEP;
    const fy = (y - lf.cy * CHUNK_W) / GRID_STEP;
    const gx0 = clamp(Math.floor(fx), 0, GRID_N - 2);
    const gy0 = clamp(Math.floor(fy), 0, GRID_N - 2);
    const tx = clamp(fx - gx0, 0, 1);
    const ty = clamp(fy - gy0, 0, 1);
    const row0 = gy0 * GRID_N + gx0;
    const row1 = row0 + GRID_N;
    const h = lf.heights;
    const z00 = h[row0];
    const z10 = h[row0 + 1];
    const z01 = h[row1];
    const z11 = h[row1 + 1];

    const z0 = z00 + (z10 - z00) * tx;
    const z1 = z01 + (z11 - z01) * tx;
    const z = z0 + (z1 - z0) * ty;

    const invStep = 1 / GRID_STEP;
    const gx = ((z10 - z00) * (1 - ty) + (z11 - z01) * ty) * invStep;
    const gy = ((z01 - z00) * (1 - tx) + (z11 - z10) * tx) * invStep;
    const slopeTan = Math.hypot(gx, gy);
    const invNorm = 1 / Math.sqrt(gx * gx + gy * gy + 1);
    const nx = -gx * invNorm;
    const ny = -gy * invNorm;
    const nz = invNorm;
    const slopeAngle = Math.atan(slopeTan);
    const slopeSin = slopeTan * invNorm;
    const aspect = slopeTan > 1e-6 ? Math.atan2(gy, gx) : 0;

    const cliffWeight = quinticStep(0.58, 0.92, slopeTan);
    const flatWeight = 1 - quinticStep(0.18, 0.52, slopeTan);
    const screeWeight = Math.max(0, 1 - flatWeight - cliffWeight);
    const sumW = flatWeight + screeWeight + cliffWeight || 1;

    const rf = lf.rampFlags;
    const sf = lf.stairFlags;
    const cf = lf.clearanceFlags;
    const isRamp = rf ? ((rf[row0] | rf[row0 + 1] | rf[row1] | rf[row1 + 1]) !== 0) : false;
    const stairTread = sf
      ? (Math.max(sf[row0], sf[row0 + 1], sf[row1], sf[row1 + 1]) / 255)
      : 0;
    const clearanceMask = cf
      ? ((cf[row0] * (1 - tx) + cf[row0 + 1] * tx) * (1 - ty) +
         (cf[row1] * (1 - tx) + cf[row1 + 1] * tx) * ty) / 255
      : 1;
    // Only procedural terrain cliffs act as unwalkable scarps; legacy civic terraces/downtown relief stay walkable
    const isScarp = clearanceMask > 0.15 && !isRamp && slopeTan > 0.7812856;

    return {
      z, gx, gy, nx, ny, nz,
      slopeTan, slopeSin, slopeAngle, aspect, curvature: 0,
      flatWeight: flatWeight / sumW,
      screeWeight: screeWeight / sumW,
      cliffWeight: cliffWeight / sumW,
      isRamp, stairTread, isScarp,
      clearanceMask,
    };
  }

  function sampleHeight(biome, x, y, envCtx) {
    const b = biome | 0;
    if (b < 1 || b > 7 || !Number.isFinite(x) || !Number.isFinite(y)) return 0;
    if (envCtx && (envCtx.biomeActive === false || envCtx.insideInterior === true)) return 0;
    if (envCtx && envCtx.useCachedGrid) {
      const lf = lookupCachedChunkForSample(b, x, y, envCtx);
      if (lf) return sampleCachedHeight(lf, x, y);
    }
    return evaluateHeightAndMeta(b, x, y, envCtx).z;
  }

  function sampleDeck(biome, x, y, envCtx) {
    const b = biome | 0;
    if (b < 1 || b > 7 || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (envCtx && (envCtx.biomeActive === false || envCtx.insideInterior === true)) return null;

    const mx = Math.floor(x / MACRO_PITCH);
    const my = Math.floor(y / MACRO_PITCH);
    const f = getMacroCellFeature(b, mx, my);
    if (!f.hasDeck) return null;
    if (landformScaleOf(b, f, envCtx) < 0.999) return null;

    const loc = toOrientedLocal(x, y, f.cx, f.cy, f.rot);
    if (Math.abs(loc.u) > f.deckHalfLen || Math.abs(loc.v) > f.deckHalfWid) {
      return null;
    }

    const mask = computeClearanceMask(b, x, y, envCtx);
    if (mask < 0.65) return null;

    const groundZ = sampleHeight(b, x, y, envCtx);
    // Subtle parabolic bridge arch camber (+3.5 units at mid-span, 0 at abutments)
    const spanT = clamp(loc.u / Math.max(1, f.deckHalfLen), -1, 1);
    const archCamber = (1 - spanT * spanT) * 3.5;
    const deckZ = f.deckZ + archCamber;
    const clearance = deckZ - f.deckThickness - groundZ;
    if (clearance < 8 && Math.abs(spanT) < 0.75) {
      return null;
    }

    // Surface normal of the gently arched deck
    const dArchDu = (-2 * spanT * 3.5) / Math.max(1, f.deckHalfLen);
    const ca = Math.cos(f.rot);
    const sa = Math.sin(f.rot);
    const gx = dArchDu * ca;
    const gy = dArchDu * sa;
    const invLen = 1 / Math.hypot(gx, gy, 1);

    return {
      deckId: `${f.id}_deck`,
      kind: f.deckKind,
      deckZ,
      thickness: f.deckThickness,
      clearance: Math.max(0, clearance),
      guardRail: true,
      nx: -gx * invLen,
      ny: -gy * invLen,
      nz: invLen,
      rampEntry: Math.abs(spanT) > 0.82,
      cx: f.cx,
      cy: f.cy,
      axisAngle: f.rot,
      halfLen: f.deckHalfLen,
      halfWid: f.deckHalfWid,
      localU: loc.u,
      localV: loc.v,
    };
  }

  function sampleDifferential(biome, x, y, envCtx, step = 2.0) {
    const b = biome | 0;
    if (b < 1 || b > 7 || !Number.isFinite(x) || !Number.isFinite(y) ||
        (envCtx && (envCtx.biomeActive === false || envCtx.insideInterior === true))) {
      return {
        z: 0,
        gx: 0,
        gy: 0,
        nx: 0,
        ny: 0,
        nz: 1,
        slopeTan: 0,
        slopeSin: 0,
        slopeAngle: 0,
        aspect: 0,
        curvature: 0,
        flatWeight: 1,
        screeWeight: 0,
        cliffWeight: 0,
        isRamp: false,
        stairTread: 0,
        isScarp: false,
        clearanceMask: 0,
      };
    }

    if (envCtx && envCtx.useCachedGrid) {
      const lf = lookupCachedChunkForSample(b, x, y, envCtx);
      if (lf) return sampleCachedDifferential(lf, x, y);
    }

    const hStep = Math.max(0.25, Number(step) || 2.0);
    const center = evaluateHeightAndMeta(b, x, y, envCtx);
    const zpX = evaluateHeightAndMeta(b, x + hStep, y, envCtx).z;
    const zmX = evaluateHeightAndMeta(b, x - hStep, y, envCtx).z;
    const zpY = evaluateHeightAndMeta(b, x, y + hStep, envCtx).z;
    const zmY = evaluateHeightAndMeta(b, x, y - hStep, envCtx).z;

    const inv2s = 0.5 / hStep;
    const gx = (zpX - zmX) * inv2s;
    const gy = (zpY - zmY) * inv2s;
    const slopeTan = Math.hypot(gx, gy);
    const invNorm = 1 / Math.sqrt(gx * gx + gy * gy + 1);
    const nx = -gx * invNorm;
    const ny = -gy * invNorm;
    const nz = invNorm; // strictly > 0 and nx^2 + ny^2 + nz^2 === 1

    const slopeAngle = Math.atan(slopeTan);
    const slopeSin = slopeTan * invNorm;
    const aspect = slopeTan > 1e-6 ? Math.atan2(gy, gx) : 0;
    const curvature = (zpX + zmX + zpY + zmY - 4 * center.z) / (hStep * hStep);

    // Smooth material blend weights summing to 1: flat -> scree/talus -> sheer cliff
    const cliffWeight = quinticStep(0.58, 0.92, slopeTan);
    const flatWeight = 1 - quinticStep(0.18, 0.52, slopeTan);
    const screeWeight = Math.max(0, 1 - flatWeight - cliffWeight);
    const sumW = flatWeight + screeWeight + cliffWeight || 1;

    // Walkability threshold: tan(38 deg) ≈ 0.7813; carved ramps & legacy downtown terraces remain navigable
    const isScarp = center.clearanceMask > 0.15 && !center.isRamp && slopeTan > 0.7812856;

    return {
      z: center.z,
      gx,
      gy,
      nx,
      ny,
      nz,
      slopeTan,
      slopeSin,
      slopeAngle,
      aspect,
      curvature,
      flatWeight: flatWeight / sumW,
      screeWeight: screeWeight / sumW,
      cliffWeight: cliffWeight / sumW,
      isRamp: center.isRamp,
      stairTread: center.stairTread,
      isScarp,
      clearanceMask: center.clearanceMask,
    };
  }

  function resolveSupportingSurface(biome, x, y, actorElevZ = 0, envCtx) {
    const diff = sampleDifferential(biome, x, y, envCtx);
    const deck = sampleDeck(biome, x, y, envCtx);
    const az = Number.isFinite(actorElevZ) ? actorElevZ : diff.z;

    if (deck && az >= deck.deckZ - 18) {
      const gx = -deck.nx / Math.max(1e-4, deck.nz);
      const gy = -deck.ny / Math.max(1e-4, deck.nz);
      return {
        z: deck.deckZ,
        groundZ: diff.z,
        deckZ: deck.deckZ,
        onDeck: true,
        underDeck: false,
        underpassClearance: deck.clearance,
        deckId: deck.deckId,
        gx,
        gy,
        nx: deck.nx,
        ny: deck.ny,
        nz: deck.nz,
        slopeTan: Math.hypot(gx, gy),
        isRamp: true,
        stairTread: 0,
        isScarp: false,
      };
    }

    return {
      z: diff.z,
      groundZ: diff.z,
      deckZ: deck ? deck.deckZ : null,
      onDeck: false,
      underDeck: Boolean(deck),
      underpassClearance: deck ? deck.clearance : Infinity,
      deckId: deck ? deck.deckId : null,
      gx: diff.gx,
      gy: diff.gy,
      nx: diff.nx,
      ny: diff.ny,
      nz: diff.nz,
      slopeTan: diff.slopeTan,
      isRamp: diff.isRamp,
      stairTread: diff.stairTread,
      isScarp: diff.isScarp,
    };
  }

  // =========================================================================
  // 5. BOUNDED 128-CHUNK FLOAT32 LATTICE & LANDFORM DESCRIPTOR CACHE
  // =========================================================================

  const chunkCache = new Map();
  const FLAT_EMPTY_HEIGHTS = new Float32Array(GRID_N * GRID_N);
  const FLAT_EMPTY_FLAGS = new Uint8Array(GRID_N * GRID_N);

  function clearCache() {
    chunkCache.clear();
    macroCache.clear();
    lastLf = null;
  }

  function getCacheStats() {
    return {
      cachedChunks: chunkCache.size,
      maxChunks: MAX_CHUNK_CACHE,
    };
  }

  function getChunkLandforms(biome, cx, cy, envCtx) {
    const b = biome | 0;
    const icx = cx | 0;
    const icy = cy | 0;
    if (b < 1 || b > 7 || (envCtx && (envCtx.biomeActive === false || envCtx.insideInterior === true))) {
      return {
        biome: b,
        cx: icx,
        cy: icy,
        minZ: 0,
        maxZ: 0,
        procMinZ: 0,
        procMaxZ: 0,
        maxSlopeTan: 0,
        hasRelief: false,
        hasProcRelief: false,
        gridStep: GRID_STEP,
        gridN: GRID_N,
        heights: FLAT_EMPTY_HEIGHTS,
        procHeights: FLAT_EMPTY_HEIGHTS,
        rampFlags: FLAT_EMPTY_FLAGS,
        stairFlags: FLAT_EMPTY_FLAGS,
        clearanceFlags: FLAT_EMPTY_FLAGS,
        scarpSegments: [],
        ramps: [],
        stairs: [],
        decks: [],
      };
    }

    const envCacheTag = envCtx && typeof envCtx.cacheKey === 'string' && envCtx.cacheKey.length > 0
      ? envCtx.cacheKey
      : null;
    const useCache = Boolean(envCacheTag) || !envCtx || (
      envCtx.biomeActive !== false &&
      !envCtx.insideInterior &&
      !envCtx.isProtectedFlat &&
      !envCtx.isWaterAt &&
      !envCtx.isRoadAt &&
      !envCtx.legacyElevFn
    );
    const cacheKey = envCacheTag ? `${envCacheTag}:${b}:${icx}:${icy}` : `${b}:${icx}:${icy}`;

    if (useCache && chunkCache.has(cacheKey)) {
      const entry = chunkCache.get(cacheKey);
      // Refresh LRU order
      chunkCache.delete(cacheKey);
      chunkCache.set(cacheKey, entry);
      return entry;
    }

    const ox = icx * CHUNK_W;
    const oy = icy * CHUNK_W;
    const heights = new Float32Array(GRID_N * GRID_N);
    const procHeights = new Float32Array(GRID_N * GRID_N);
    const rampFlags = new Uint8Array(GRID_N * GRID_N);
    const stairFlags = new Uint8Array(GRID_N * GRID_N);
    const clearanceFlags = new Uint8Array(GRID_N * GRID_N);
    let minZ = Infinity;
    let maxZ = -Infinity;
    let procMinZ = Infinity;
    let procMaxZ = -Infinity;
    let maxSlopeTan = 0;

    // Single pass: compute combined heights, procedural-only heights, ramp/stair/clearance masks
    for (let gy = 0; gy < GRID_N; gy++) {
      const wy = oy + gy * GRID_STEP;
      const rowOff = gy * GRID_N;
      for (let gx = 0; gx < GRID_N; gx++) {
        const wx = ox + gx * GRID_STEP;
        const meta = evaluateHeightAndMeta(b, wx, wy, envCtx);
        const z = meta.z;
        const pz = meta.procZ;
        const idx = rowOff + gx;
        heights[idx] = z;
        procHeights[idx] = pz;
        if (meta.isRamp) rampFlags[idx] = 1;
        if (meta.stairTread > 0.02) stairFlags[idx] = Math.min(255, Math.round(meta.stairTread * 255));
        if (meta.clearanceMask > 0.002) clearanceFlags[idx] = Math.min(255, Math.round(meta.clearanceMask * 255));
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
        if (pz < procMinZ) procMinZ = pz;
        if (pz > procMaxZ) procMaxZ = pz;
      }
    }

    if (!Number.isFinite(minZ)) {
      minZ = 0;
      maxZ = 0;
    }
    if (!Number.isFinite(procMinZ)) {
      procMinZ = 0;
      procMaxZ = 0;
    }

    const scarpSegments = [];
    const ramps = [];
    const stairs = [];
    const decks = [];

    const MARCH_SCARP_EDGES = {
      1: [3, 0], 2: [0, 1], 3: [3, 1], 4: [1, 2],
      5: [3, 0, 1, 2], 6: [0, 2], 7: [3, 2], 8: [2, 3],
      9: [0, 2], 10: [0, 1, 2, 3], 11: [1, 2], 12: [1, 3],
      13: [0, 1], 14: [3, 0],
    };
    const SCARP_LEVELS = [-110, -82, -54, -26, 20, 44, 68, 92, 116, 140];

    if (procMaxZ - procMinZ > 1.5) {
      // 1. Compute maxSlopeTan & ramp/stair transition descriptors strictly from procedural heights
      const CELL_STEP = 50;
      const CELLS = CHUNK_W / CELL_STEP;
      for (let cyIdx = 0; cyIdx < CELLS; cyIdx++) {
        const g0y = cyIdx * 2;
        const g1y = g0y + 2;
        const gMidY = g0y + 1;
        for (let cxIdx = 0; cxIdx < CELLS; cxIdx++) {
          const g0x = cxIdx * 2;
          const g1x = g0x + 2;
          const gMidX = g0x + 1;
          const z00 = procHeights[g0y * GRID_N + g0x];
          const z10 = procHeights[g0y * GRID_N + g1x];
          const z01 = procHeights[g1y * GRID_N + g0x];
          const z11 = procHeights[g1y * GRID_N + g1x];
          const dzX = ((z10 - z00) + (z11 - z01)) * 0.5 / CELL_STEP;
          const dzY = ((z01 - z00) + (z11 - z10)) * 0.5 / CELL_STEP;
          const sTan = Math.hypot(dzX, dzY);
          if (sTan > maxSlopeTan) maxSlopeTan = sTan;

          const cellMin = Math.min(z00, z10, z01, z11);
          const cellMax = Math.max(z00, z10, z01, z11);
          if (cellMax - cellMin >= 8 && sTan >= 0.24) {
            const midIdx = gMidY * GRID_N + gMidX;
            if (rampFlags[midIdx]) {
              const wxMid = ox + (cxIdx + 0.5) * CELL_STEP;
              const wyMid = oy + (cyIdx + 0.5) * CELL_STEP;
              const desc = {
                x: wxMid,
                y: wyMid,
                w: CELL_STEP,
                h: CELL_STEP,
                zLow: cellMin,
                zHigh: cellMax,
                gx: dzX,
                gy: dzY,
                angle: Math.atan2(dzY, dzX),
              };
              if (stairFlags[midIdx] > 12) stairs.push(desc);
              else ramps.push(desc);
            }
          }
        }
      }

      // 2. Extract exact vertex-welded Marching-Squares cliff contour ribbons only when steep procedural terrain exists
      if (maxSlopeTan >= 0.40) {
        for (let li = 0; li < SCARP_LEVELS.length; li++) {
          const level = SCARP_LEVELS[li];
          if (level <= procMinZ + 3 || level >= procMaxZ - 3) continue;

          for (let gy = 0; gy < GRID_N - 1; gy++) {
            const row0 = gy * GRID_N;
            const row1 = (gy + 1) * GRID_N;
            const wy0 = oy + gy * GRID_STEP;
            const wy1 = wy0 + GRID_STEP;

            for (let gx = 0; gx < GRID_N - 1; gx++) {
              const i00 = row0 + gx;
              const i10 = i00 + 1;
              const i01 = row1 + gx;
              const i11 = i01 + 1;
              const z00 = procHeights[i00];
              const z10 = procHeights[i10];
              const z11 = procHeights[i11];
              const z01 = procHeights[i01];

              const idx = (z00 >= level ? 1 : 0) |
                          (z10 >= level ? 2 : 0) |
                          (z11 >= level ? 4 : 0) |
                          (z01 >= level ? 8 : 0);
              if (idx === 0 || idx === 15) continue;

              const dzX = ((z10 - z00) + (z11 - z01)) * 0.5 / GRID_STEP;
              const dzY = ((z01 - z00) + (z11 - z10)) * 0.5 / GRID_STEP;
              const sTan = Math.hypot(dzX, dzY);
              if (sTan < 0.44) continue;

              if (rampFlags[i00] && rampFlags[i10] && rampFlags[i01] && rampFlags[i11]) continue;

              const pairs = MARCH_SCARP_EDGES[idx];
              if (!pairs) continue;

              const wx0 = ox + gx * GRID_STEP;
              const wx1 = wx0 + GRID_STEP;

              const invG = 1 / Math.max(1e-5, sTan);
              const nx = -dzX * invG;
              const ny = -dzY * invG;
              const segRise = clamp(sTan * 26, 14, 30);

              for (let p = 0; p < pairs.length; p += 2) {
                const eA = pairs[p];
                const eB = pairs[p + 1];
                let ax, ay, bx, by;
                if (eA === 0) { ax = wx0 + clamp((level - z00) / ((z10 - z00) || 1e-5), 0, 1) * GRID_STEP; ay = wy0; }
                else if (eA === 1) { ax = wx1; ay = wy0 + clamp((level - z10) / ((z11 - z10) || 1e-5), 0, 1) * GRID_STEP; }
                else if (eA === 2) { ax = wx0 + clamp((level - z01) / ((z11 - z01) || 1e-5), 0, 1) * GRID_STEP; ay = wy1; }
                else { ax = wx0; ay = wy0 + clamp((level - z00) / ((z01 - z00) || 1e-5), 0, 1) * GRID_STEP; }

                if (eB === 0) { bx = wx0 + clamp((level - z00) / ((z10 - z00) || 1e-5), 0, 1) * GRID_STEP; by = wy0; }
                else if (eB === 1) { bx = wx1; by = wy0 + clamp((level - z10) / ((z11 - z10) || 1e-5), 0, 1) * GRID_STEP; }
                else if (eB === 2) { bx = wx0 + clamp((level - z01) / ((z11 - z01) || 1e-5), 0, 1) * GRID_STEP; by = wy1; }
                else { bx = wx0; by = wy0 + clamp((level - z00) / ((z01 - z00) || 1e-5), 0, 1) * GRID_STEP; }

                const segLen = Math.hypot(bx - ax, by - ay);
                if (segLen < 1.5) continue;

                scarpSegments.push({
                  x1: ax,
                  y1: ay,
                  x2: bx,
                  y2: by,
                  x: (ax + bx) * 0.5,
                  y: (ay + by) * 0.5,
                  nx,
                  ny,
                  zToe: level - segRise * 0.5,
                  zRim: level + segRise * 0.5,
                  rise: segRise,
                  slopeTan: sTan,
                  retaining: b === 1 || b === 7 || (b === 4 && level > 40),
                  guardRail: b === 1 && level >= 44 && ((gx + gy) % 3 === 0),
                });
              }
            }
          }
        }
      }
    }

    // Collect any macro-cell bridge deck intersecting this chunk (with 120-unit cull margin)
    const mx0 = Math.floor((ox - 120) / MACRO_PITCH);
    const mx1 = Math.floor((ox + CHUNK_W + 120) / MACRO_PITCH);
    const my0 = Math.floor((oy - 120) / MACRO_PITCH);
    const my1 = Math.floor((oy + CHUNK_W + 120) / MACRO_PITCH);
    for (let my = my0; my <= my1; my++) {
      for (let mx = mx0; mx <= mx1; mx++) {
        const mf = getMacroCellFeature(b, mx, my);
        if (!mf.hasDeck) continue;
        if (landformScaleOf(b, mf, envCtx) < 0.999) continue;
        if (computeClearanceMask(b, mf.cx, mf.cy, envCtx) < 0.65) continue;
        const reach = mf.deckHalfLen + mf.deckHalfWid + 40;
        if (mf.cx + reach >= ox && mf.cx - reach <= ox + CHUNK_W &&
            mf.cy + reach >= oy && mf.cy - reach <= oy + CHUNK_W) {
          decks.push({
            deckId: `${mf.id}_deck`,
            kind: mf.deckKind,
            cx: mf.cx,
            cy: mf.cy,
            axisAngle: mf.rot,
            halfLen: mf.deckHalfLen,
            halfWid: mf.deckHalfWid,
            deckZ: mf.deckZ,
            thickness: mf.deckThickness,
            gorgeDepth: mf.gorgeDepth,
          });
        }
      }
    }

    const hasRelief = (maxZ - minZ) > 0.5 || Math.abs(maxZ) > 0.5 || Math.abs(minZ) > 0.5 || decks.length > 0;
    const hasProcRelief = (procMaxZ - procMinZ) > 0.5 || Math.abs(procMaxZ) > 0.5 || Math.abs(procMinZ) > 0.5 || decks.length > 0;
    const descriptor = {
      biome: b,
      cx: icx,
      cy: icy,
      minZ,
      maxZ,
      procMinZ,
      procMaxZ,
      maxSlopeTan,
      hasRelief,
      hasProcRelief,
      gridStep: GRID_STEP,
      gridN: GRID_N,
      heights,
      procHeights,
      rampFlags,
      stairFlags,
      clearanceFlags,
      scarpSegments,
      ramps,
      stairs,
      decks,
    };

    if (useCache) {
      if (chunkCache.size >= MAX_CHUNK_CACHE) {
        const oldest = chunkCache.keys().next().value;
        chunkCache.delete(oldest);
      }
      chunkCache.set(cacheKey, descriptor);
    }

    return descriptor;
  }

  // A chunk's lattice if it is already cached, without computing it (or
  // touching its place in the LRU order). For callers that must not pay for a
  // chunk the streamer has not made yet.
  function peekChunkLandforms(biome, cx, cy, envCtx) {
    const tag = envCtx && typeof envCtx.cacheKey === 'string' && envCtx.cacheKey.length > 0 ? envCtx.cacheKey : null;
    const key = tag ? `${tag}:${biome | 0}:${cx | 0}:${cy | 0}` : `${biome | 0}:${cx | 0}:${cy | 0}`;
    return chunkCache.get(key) || null;
  }

  function isScarpReserved(biome, x, y, w, h, pad = 16, envCtx) {
    const b = biome | 0;
    if (b < 1 || b > 7 || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (envCtx && (envCtx.biomeActive === false || envCtx.insideInterior === true)) return false;

    const p = Math.max(0, Number(pad) || 0);
    const x0 = x - p;
    const y0 = y - p;
    const x1 = x + (Number(w) || 0) + p;
    const y1 = y + (Number(h) || 0) + p;
    const xm = (x0 + x1) * 0.5;
    const ym = (y0 + y1) * 0.5;

    // Fast early exit on completely flat cached chunks (no relief and no decks!)
    if (envCtx && envCtx.useCachedGrid) {
      const lf = lookupCachedChunkForSample(b, xm, ym, envCtx);
      if (lf && !lf.hasRelief && lf.decks.length === 0) {
        const icx0 = Math.floor(x0 / CHUNK_W), icx1 = Math.floor(x1 / CHUNK_W);
        const icy0 = Math.floor(y0 / CHUNK_W), icy1 = Math.floor(y1 / CHUNK_W);
        if (icx0 === lf.cx && icx1 === lf.cx && icy0 === lf.cy && icy1 === lf.cy) {
          return false;
        }
      }
    }

    // Also keep generated buildings off elevated bridge deck footprints & abutments
    if (sampleDeck(b, xm, ym, envCtx) || sampleDeck(b, x0, y0, envCtx) || sampleDeck(b, x1, y1, envCtx)) {
      return true;
    }

    const s0 = sampleHeight(b, x0, y0, envCtx);
    const s1 = sampleHeight(b, x1, y0, envCtx);
    const s2 = sampleHeight(b, x0, y1, envCtx);
    const s3 = sampleHeight(b, x1, y1, envCtx);
    const s4 = sampleHeight(b, xm, ym, envCtx);
    let lo = s0, hi = s0;
    if (s1 < lo) lo = s1; else if (s1 > hi) hi = s1;
    if (s2 < lo) lo = s2; else if (s2 > hi) hi = s2;
    if (s3 < lo) lo = s3; else if (s3 > hi) hi = s3;
    if (s4 < lo) lo = s4; else if (s4 > hi) hi = s4;
    if (hi - lo > 16) return true;

    const diff = sampleDifferential(b, xm, ym, envCtx);
    return diff.slopeTan > 0.62;
  }

  return {
    CHUNK_W,
    VERTICALITY_SALT,
    MACRO_PITCH,
    GRID_STEP,
    GRID_N,
    quintic,
    quinticStep,
    smoothTerrace,
    sampleHeight,
    sampleDifferential,
    sampleDeck,
    resolveSupportingSurface,
    getChunkLandforms,
    peekChunkLandforms,
    isScarpReserved,
    getBiomeElevationBounds,
    getMacroCellFeature,
    clearCache,
    getCacheStats,
  };
});
