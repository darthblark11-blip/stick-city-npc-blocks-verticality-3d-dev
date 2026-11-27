/* Stick City — 3D Slope Kinematics, Cliff Collision, Ballistics & Raycast Physics Engine
 * Standalone UMD module consuming TerrainHeightfield (Browser window.TerrainPhysics + Node CommonJS).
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
    root.TerrainPhysics = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function (H) {
  'use strict';

  const GRAVITY_UNITS_S2 = 520; // crisp, physical 3D arc feel in Stick City world units/s^2
  const FATAL_FALL_DROP = 200; // >= 200 world units uninterrupted drop is fatal
  const MAX_STEP_UP = 14; // walkable curb/step height without ramp
  const MAX_WALK_SLOPE_TAN = 0.7812856; // tan(38 deg)
  const AI_SAFE_LEDGE_DROP = 22;

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  /**
   * Smooth perspective scale for elevated / sunken entities across [-192, +220].
   */
  function computeRenderScale(z) {
    const n = Number(z);
    if (!Number.isFinite(n) || n === 0) return 1;
    return clamp(1 + n * 0.0026, 0.82, 1.38);
  }

  /**
   * 3D directional slope locomotion speed factor:
   * - Uphill climb decelerates monotonically down to 0.42 (stairs give crisp foothold traction bonus).
   * - Gentle/moderate downhill boosts stride momentum up to 1.18, tapering for footing control on steep scree.
   */
  function computeSlopeSpeedFactor(biome, x, y, vx, vy, opts) {
    const b = biome | 0;
    if (b < 1 || b > 7 || !Number.isFinite(x) || !Number.isFinite(y)) return 1.0;
    if (opts) {
      if (opts.biomeActive === false || opts.insideInterior === true || opts.airborne === true) return 1.0;
      if (Number(opts.shovelDepth) > 0.5) return 1.0;
    }

    const speed2D = Math.hypot(Number(vx) || 0, Number(vy) || 0);
    if (speed2D < 1e-4) return 1.0;

    const ux = vx / speed2D;
    const uy = vy / speed2D;
    const envCtx = opts && opts.envCtx ? opts.envCtx : opts;
    const actorZ = opts && Number.isFinite(opts.actorZ) ? opts.actorZ : undefined;
    const sup = actorZ !== undefined
      ? H.resolveSupportingSurface(b, x, y, actorZ, envCtx)
      : H.sampleDifferential(b, x, y, envCtx);

    if (sup.onDeck) {
      // Gently cambered bridge deck runs at crisp full street pace
      const gradeDeck = sup.gx * ux + sup.gy * uy;
      return clamp(1 - gradeDeck * 0.18, 0.92, 1.06);
    }

    // Directional grade s_parallel = grad(h) . u_hat
    const grade = sup.gx * ux + sup.gy * uy;
    if (Math.abs(grade) < 0.015) return 1.0;

    if (grade > 0) {
      // Uphill work deceleration (monotonically decreasing with grade)
      const diff = H.sampleDifferential(b, x, y, envCtx);
      const stairBonus = diff.stairTread > 0.05 ? 0.14 : (sup.isRamp ? 0.06 : 0);
      const rawUp = 1 / (1 + grade * (1.18 - stairBonus * 2.2));
      return clamp(rawUp, 0.42, 1.0);
    }

    // Downhill momentum boost on moderate slopes, tapering back toward cautious footing on ultra-steep scree
    const downGrade = -grade;
    if (downGrade <= 0.55) {
      const t = downGrade / 0.55;
      return clamp(1 + 0.18 * Math.sin(t * Math.PI * 0.5), 1.0, 1.18);
    }
    const over = clamp((downGrade - 0.55) / 0.85, 0, 1);
    return clamp(1.18 - 0.30 * over, 0.88, 1.18);
  }

  /**
   * Computes gravity-driven downhill drift on steep scree/talus or slick tundra icefields.
   */
  function computeSteepSlideVelocity(biome, x, y, actorZ, surfaceHint, dt, envCtx) {
    const b = biome | 0;
    const stepDt = clamp(Number(dt) || (1 / 60), 0, 0.1);
    if (b < 1 || b > 7 || stepDt <= 0 || !Number.isFinite(x) || !Number.isFinite(y)) {
      return { slideVx: 0, slideVy: 0, sliding: false };
    }

    const sup = H.resolveSupportingSurface(b, x, y, actorZ, envCtx);
    if (sup.onDeck || sup.isRamp) {
      return { slideVx: 0, slideVy: 0, sliding: false };
    }

    const diff = H.sampleDifferential(b, x, y, envCtx);
    if (diff.stairTread > 0.05) {
      return { slideVx: 0, slideVy: 0, sliding: false };
    }

    const hint = String(surfaceHint || '').toUpperCase();
    const isIce = b === 5 && (hint.includes('ICE') || hint === '' || diff.z > 25);
    // tan(21 deg) ≈ 0.384 on slick glacier ice; tan(34 deg) ≈ 0.675 on loose scree/talus
    const slideThresholdTan = isIce ? 0.384 : 0.675;

    if (diff.slopeTan <= slideThresholdTan) {
      return { slideVx: 0, slideVy: 0, sliding: false };
    }

    const excess = diff.slopeTan - slideThresholdTan;
    const muFactor = isIce ? 135 : 78;
    const speed = clamp(excess * muFactor * stepDt * 60, 0, isIce ? 4.8 : 3.2);
    const invG = 1 / Math.max(1e-5, diff.slopeTan);
    // Downhill direction is -grad(h)
    return {
      slideVx: (-diff.gx * invG) * speed,
      slideVy: (-diff.gy * invG) * speed,
      sliding: speed > 0.01,
    };
  }

  /**
   * Universal 3D terrain movement & cliff-wall collision resolver with iso-contour tangential glide.
   */
  function resolveTerrainMovement(biome, x, y, nx, ny, radius = 15, actorZ = undefined, opts = undefined) {
    const b = biome | 0;
    const envCtx = opts && opts.envCtx ? opts.envCtx : opts;
    if (b < 1 || b > 7 || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(nx) || !Number.isFinite(ny) ||
        (opts && (opts.biomeActive === false || opts.insideInterior === true))) {
      return {
        allowed: true,
        resolvedX: nx,
        resolvedY: ny,
        blockedByCliff: false,
        blockedByLedge: false,
        slidAlongContour: false,
        launchedOffLedge: false,
        hitNormalX: 0,
        hitNormalY: 0,
        supportZ: 0,
        onDeck: false,
      };
    }

    const r = Math.max(4, Number(radius) || 15);
    const curGround = H.sampleHeight(b, x, y, envCtx);
    const curZ = Number.isFinite(actorZ) ? actorZ : curGround;
    const curSup = H.resolveSupportingSurface(b, x, y, curZ, envCtx);
    const dx = nx - x;
    const dy = ny - y;
    const stepLen = Math.hypot(dx, dy);

    if (stepLen < 1e-5) {
      return {
        allowed: true,
        resolvedX: nx,
        resolvedY: ny,
        blockedByCliff: false,
        blockedByLedge: false,
        slidAlongContour: false,
        launchedOffLedge: false,
        hitNormalX: 0,
        hitNormalY: 0,
        supportZ: curSup.z,
        onDeck: curSup.onDeck,
      };
    }

    const ux = dx / stepLen;
    const uy = dy / stepLen;

    // Probe target and leading-radius rim so actor cylinder never embeds into sheer scarps
    const probeDist = Math.max(stepLen, Math.min(26, r * 1.45));
    const px = x + ux * probeDist;
    const py = y + uy * probeDist;

    const nextSup = H.resolveSupportingSurface(b, nx, ny, curSup.z, envCtx);
    const probeSup = H.resolveSupportingSurface(b, px, py, curSup.z, envCtx);

    // Bridge guardrail protection: when on an elevated bridge deck, lateral edges (not ramp ends!) have guardrails
    if (curSup.onDeck && !nextSup.onDeck) {
      const curDeck = H.sampleDeck(b, x, y, envCtx);
      if (curDeck && !curDeck.rampEntry && !(opts && opts.allowLedgeJump)) {
        const ca = Math.cos(curDeck.axisAngle);
        const sa = Math.sin(curDeck.axisAngle);
        // Project motion along bridge longitudinal axis u = (ca, sa)
        const along = dx * ca + dy * sa;
        const slideX = x + ca * along;
        const slideY = y + sa * along;
        const slideDeck = H.sampleDeck(b, slideX, slideY, envCtx);
        const normalSign = curDeck.localV >= 0 ? -1 : 1;
        return {
          allowed: Boolean(slideDeck) && Math.abs(along) > 0.05,
          resolvedX: slideDeck ? slideX : x,
          resolvedY: slideDeck ? slideY : y,
          blockedByCliff: false,
          blockedByLedge: true,
          slidAlongContour: Boolean(slideDeck) && Math.abs(along) > 0.05,
          launchedOffLedge: false,
          hitNormalX: -sa * normalSign,
          hitNormalY: ca * normalSign,
          supportZ: curSup.z,
          onDeck: true,
        };
      }
    }

    const dzNext = nextSup.z - curSup.z;
    const dzProbe = probeSup.z - curSup.z;
    const maxRise = Math.max(dzNext, dzProbe);
    const minDrop = Math.min(dzNext, dzProbe);

    // Always allow escape outward/downhill if already inside a steep scarp!
    const escapingDownhill = dzNext <= 0.15 && dzProbe <= 0.5;

    // Check uphill scarp blocking: blocked when rise > MAX_STEP_UP AND slope > 38 deg AND not a carved ramp/stair
    const probeDiff = H.sampleDifferential(b, px, py, envCtx);
    const nextDiff = H.sampleDifferential(b, nx, ny, envCtx);
    const onNavigableTransition = nextSup.onDeck || curSup.onDeck || nextSup.isRamp || probeSup.isRamp ||
      nextDiff.stairTread > 0.05 || probeDiff.stairTread > 0.05;

    const steepWall = !onNavigableTransition && !escapingDownhill && (
      (maxRise > MAX_STEP_UP && Math.max(nextSup.slopeTan, probeSup.slopeTan) > MAX_WALK_SLOPE_TAN) ||
      (dzProbe > MAX_STEP_UP * 1.15 && probeSup.slopeTan > 0.66)
    );

    if (steepWall) {
      // Outward cliff normal points downhill: n_cliff = -grad(h) / |grad(h)|
      const gx = Math.abs(probeDiff.slopeTan) >= Math.abs(nextDiff.slopeTan) ? probeDiff.gx : nextDiff.gx;
      const gy = Math.abs(probeDiff.slopeTan) >= Math.abs(nextDiff.slopeTan) ? probeDiff.gy : nextDiff.gy;
      const gLen = Math.hypot(gx, gy) || 1;
      const hitNormalX = -gx / gLen;
      const hitNormalY = -gy / gLen;

      // Iso-contour unit tangent perpendicular to gradient: (-hitNormalY, hitNormalX)
      const tx = -hitNormalY;
      const ty = hitNormalX;
      const tangProj = dx * tx + dy * ty;

      if (Math.abs(tangProj) > 0.04) {
        const sx = x + tx * tangProj;
        const sy = y + ty * tangProj;
        const slideSup = H.resolveSupportingSurface(b, sx, sy, curSup.z, envCtx);
        if (slideSup.z - curSup.z <= MAX_STEP_UP) {
          return {
            allowed: true,
            resolvedX: sx,
            resolvedY: sy,
            blockedByCliff: true,
            blockedByLedge: false,
            slidAlongContour: true,
            launchedOffLedge: false,
            hitNormalX,
            hitNormalY,
            supportZ: slideSup.z,
            onDeck: slideSup.onDeck,
          };
        }
      }

      return {
        allowed: false,
        resolvedX: x,
        resolvedY: y,
        blockedByCliff: true,
        blockedByLedge: false,
        slidAlongContour: false,
        launchedOffLedge: false,
        hitNormalX,
        hitNormalY,
        supportZ: curSup.z,
        onDeck: curSup.onDeck,
      };
    }

    // Check sheer drop-off hazard: AI avoids stepping off cliffs > 22 units; player launches into 3D arc!
    if (!onNavigableTransition && minDrop < -AI_SAFE_LEDGE_DROP) {
      if (opts && opts.isAI) {
        const gLen = Math.hypot(probeDiff.gx, probeDiff.gy) || 1;
        return {
          allowed: false,
          resolvedX: x,
          resolvedY: y,
          blockedByCliff: false,
          blockedByLedge: true,
          slidAlongContour: false,
          launchedOffLedge: false,
          hitNormalX: probeDiff.gx / gLen,
          hitNormalY: probeDiff.gy / gLen,
          supportZ: curSup.z,
          onDeck: curSup.onDeck,
        };
      }

      return {
        allowed: true,
        resolvedX: nx,
        resolvedY: ny,
        blockedByCliff: false,
        blockedByLedge: false,
        slidAlongContour: false,
        launchedOffLedge: dzNext < -MAX_STEP_UP,
        hitNormalX: 0,
        hitNormalY: 0,
        supportZ: nextSup.z,
        onDeck: nextSup.onDeck,
      };
    }

    return {
      allowed: true,
      resolvedX: nx,
      resolvedY: ny,
      blockedByCliff: false,
      blockedByLedge: false,
      slidAlongContour: false,
      launchedOffLedge: false,
      hitNormalX: 0,
      hitNormalY: 0,
      supportZ: nextSup.z,
      onDeck: nextSup.onDeck,
    };
  }

  /**
   * Verifies that a spawn circle sits on walkable, non-scarp terrain clear of sheer cliff drops.
   */
  function isSpawnSafe(biome, x, y, radius = 16, envCtx) {
    const b = biome | 0;
    if (b < 1 || b > 7 || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const r = Math.max(4, Number(radius) || 16);
    const c = H.sampleDifferential(b, x, y, envCtx);
    if (c.isScarp || c.slopeTan > 0.58) return false;

    const offsets = [[r, 0], [-r, 0], [0, r], [0, -r]];
    for (let i = 0; i < offsets.length; i++) {
      const px = x + offsets[i][0];
      const py = y + offsets[i][1];
      const d = H.sampleDifferential(b, px, py, envCtx);
      if (d.isScarp || Math.abs(d.z - c.z) > MAX_STEP_UP) {
        return false;
      }
    }
    return true;
  }

  /**
   * Integrates true 3D vertical actor kinematics (elevZ, vz, ramp launch, ledge drop-off,
   * sloped touchdown impulse, and >= 200-unit uninterrupted fatal fall contract).
   */
  function stepActorVerticalPhysics(actorState, biome, x, y, vx, vy, dt, opts) {
    const state = actorState || {};
    const b = biome | 0;
    const stepDt = clamp(Number(dt) || (1 / 60), 0, 0.1);
    const envCtx = opts && opts.envCtx ? opts.envCtx : opts;

    if (b < 1 || b > 7 || !Number.isFinite(x) || !Number.isFinite(y) ||
        (opts && (opts.biomeActive === false || opts.insideInterior === true))) {
      state.elevZ = 0;
      state.vz = 0;
      state.airborne = false;
      state.onDeck = false;
      state.fallStartZ = 0;
      return {
        elevZ: 0,
        vz: 0,
        airborne: false,
        onDeck: false,
        landed: false,
        landingImpactSpeed: 0,
        fatalFall: false,
        fallDropDistance: 0,
        slopePitch: 0,
        slopeRoll: 0,
      };
    }

    const prevZ = Number.isFinite(state.elevZ)
      ? state.elevZ
      : H.sampleHeight(b, x, y, envCtx);
    const sup = H.resolveSupportingSurface(b, x, y, prevZ, envCtx);

    let elevZ = prevZ;
    let vz = Number.isFinite(state.vz) ? state.vz : 0;
    let airborne = Boolean(state.airborne);
    let fallStartZ = Number.isFinite(state.fallStartZ) ? state.fallStartZ : elevZ;
    let landed = false;
    let landingImpactSpeed = 0;
    let fatalFall = false;
    let fallDropDistance = 0;

    // Optional explicit jump / ramp launch impulse
    const jumpImpulse = opts && Number(opts.jumpImpulse) > 0 ? Number(opts.jumpImpulse) : 0;
    const velX = Number(vx) || 0;
    const velY = Number(vy) || 0;
    const slopeVelZ = velX * sup.gx + velY * sup.gy;

    if (!airborne) {
      if (jumpImpulse > 0) {
        // Ramp takeoff inherits upward slope velocity v . grad(h)!
        vz = jumpImpulse + Math.max(0, slopeVelZ);
        airborne = true;
        fallStartZ = elevZ;
      } else if (elevZ - sup.z > MAX_STEP_UP + 2) {
        // Stepped/dashed off a high cliff, mesa rim, or bridge edge!
        vz = Math.min(0, slopeVelZ * 0.5);
        airborne = true;
        fallStartZ = elevZ;
      } else {
        // Grounded: smoothly track supporting surface
        elevZ = sup.z;
        vz = 0;
        fallStartZ = elevZ;
      }
    }

    if (airborne && stepDt > 0) {
      vz -= GRAVITY_UNITS_S2 * stepDt;
      elevZ += vz * stepDt;
      if (elevZ > fallStartZ) {
        fallStartZ = elevZ; // Track apex of jump/launch for true uninterrupted drop distance!
      }

      // Re-evaluate support at new elevZ (handles landing onto an elevated bridge deck mid-fall)
      const landingSup = H.resolveSupportingSurface(b, x, y, elevZ, envCtx);
      if (elevZ <= landingSup.z && vz <= 0) {
        fallDropDistance = Math.max(0, fallStartZ - landingSup.z);
        // Normal impact speed against sloped surface: -v_3d . n_surface
        landingImpactSpeed = Math.max(0, -(velX * landingSup.nx + velY * landingSup.ny + vz * landingSup.nz));
        elevZ = landingSup.z;
        vz = 0;
        airborne = false;
        landed = true;
        fallStartZ = elevZ;

        const cushioned = Boolean(opts && opts.cushioned);
        if (!cushioned && fallDropDistance >= FATAL_FALL_DROP) {
          fatalFall = true;
        }
      }
    }

    const speed2D = Math.hypot(velX, velY);
    const hx = speed2D > 1e-4 ? velX / speed2D : 1;
    const hy = speed2D > 1e-4 ? velY / speed2D : 0;
    const slopePitch = Math.atan(sup.gx * hx + sup.gy * hy);
    const slopeRoll = Math.atan(-sup.gx * hy + sup.gy * hx);

    state.elevZ = elevZ;
    state.vz = vz;
    state.airborne = airborne;
    state.onDeck = !airborne && sup.onDeck;
    state.fallStartZ = fallStartZ;

    return {
      elevZ,
      vz,
      airborne,
      onDeck: state.onDeck,
      landed,
      landingImpactSpeed,
      fatalFall,
      fallDropDistance,
      slopePitch,
      slopeRoll,
    };
  }

  /**
   * 3D ray-vs-heightfield & bridge-slab intersection test for hasLOS() and updateBullets().
   */
  function raycastTerrain3D(biome, x1, y1, z1, x2, y2, z2, envCtx) {
    const miss = {
      blocked: false,
      t: 1,
      hitX: x2,
      hitY: y2,
      hitZ: z2,
      normalX: 0,
      normalY: 0,
      normalZ: 1,
      hitDeck: false,
    };

    const b = biome | 0;
    if (b < 1 || b > 7 ||
        !Number.isFinite(x1 + y1 + z1 + x2 + y2 + z2) ||
        (envCtx && (envCtx.biomeActive === false || envCtx.insideInterior === true))) {
      return miss;
    }

    const dx = x2 - x1;
    const dy = y2 - y1;
    const dz = z2 - z1;
    const dist2D = Math.hypot(dx, dy);
    if (dist2D < 1e-3 && Math.abs(dz) < 1e-3) return miss;

    // Fast chunk-level bounding-box early-out when all traversed chunks are completely flat!
    if (!envCtx || (!envCtx.legacyElevFn && !envCtx.isProtectedFlat)) {
      const cx0 = Math.floor(Math.min(x1, x2) / H.CHUNK_W);
      const cx1 = Math.floor(Math.max(x1, x2) / H.CHUNK_W);
      const cy0 = Math.floor(Math.min(y1, y2) / H.CHUNK_W);
      const cy1 = Math.floor(Math.max(y1, y2) / H.CHUNK_W);
      if ((cx1 - cx0) * (cy1 - cy0) <= 9) {
        let anyRelief = false;
        let maxPossibleZ = -Infinity;
        for (let cy = cy0; cy <= cy1; cy++) {
          for (let cx = cx0; cx <= cx1; cx++) {
            const lf = H.getChunkLandforms(b, cx, cy);
            if (lf.hasRelief) anyRelief = true;
            const hi = lf.decks.length ? Math.max(lf.maxZ, ...lf.decks.map((d) => d.deckZ + 4)) : lf.maxZ;
            if (hi > maxPossibleZ) maxPossibleZ = hi;
          }
        }
        if (!anyRelief && Math.min(z1, z2) > 0.5) return miss;
        if (Math.min(z1, z2) > maxPossibleZ + 2) return miss;
      }
    }

    const stepSize = 14;
    const steps = Math.max(4, Math.min(240, Math.ceil(dist2D / stepSize)));
    let prevT = 0;

    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      // Ignore tiny self-intersection within first 4 world units of muzzle/eye
      if (t * dist2D < 4) {
        prevT = t;
        continue;
      }
      const rx = x1 + dx * t;
      const ry = y1 + dy * t;
      const rz = z1 + dz * t;

      const gz = H.sampleHeight(b, rx, ry, envCtx);
      if (rz <= gz) {
        // 5-iteration binary search refinement for sub-unit impact precision
        let lo = prevT;
        let hi = t;
        for (let k = 0; k < 5; k++) {
          const mid = (lo + hi) * 0.5;
          const mz = z1 + dz * mid;
          const mg = H.sampleHeight(b, x1 + dx * mid, y1 + dy * mid, envCtx);
          if (mz <= mg) hi = mid;
          else lo = mid;
        }
        const hitT = (lo + hi) * 0.5;
        const hx = x1 + dx * hitT;
        const hy = y1 + dy * hitT;
        const diff = H.sampleDifferential(b, hx, hy, envCtx);
        return {
          blocked: true,
          t: hitT,
          hitX: hx,
          hitY: hy,
          hitZ: diff.z,
          normalX: diff.nx,
          normalY: diff.ny,
          normalZ: diff.nz,
          hitDeck: false,
        };
      }

      // Check elevated bridge slab thickness [deckZ - thickness, deckZ] (underpass below slab stays open!)
      const deck = H.sampleDeck(b, rx, ry, envCtx);
      if (deck && rz <= deck.deckZ && rz >= deck.deckZ - deck.thickness) {
        return {
          blocked: true,
          t,
          hitX: rx,
          hitY: ry,
          hitZ: rz,
          normalX: deck.nx,
          normalY: deck.ny,
          normalZ: rz >= deck.deckZ - deck.thickness * 0.5 ? deck.nz : -deck.nz,
          hitDeck: true,
        };
      }

      prevT = t;
    }

    return miss;
  }

  /**
   * Direct slope hook adapter for Player3DRefinement (Foot IK, 3D corpse physics, volumetric blood)
   * and ForestWildlife3D.
   */
  function createActorSlopeHooks(biome, actorX, actorY, actorZ, envCtx) {
    const b = biome | 0;
    const ax = Number(actorX) || 0;
    const ay = Number(actorY) || 0;
    const sup = H.resolveSupportingSurface(b, ax, ay, actorZ, envCtx);
    const baseZ = sup.z;

    // World-space relative height function for updatePlayerFootIK: returns z(wx, wy) - z(actorX, actorY)
    function groundHeightFn(wx, wy) {
      const s = H.resolveSupportingSurface(b, wx, wy, baseZ, envCtx);
      return s.z - baseZ;
    }

    // Actor-local relative floor height function for solvePlayerCorpsePose / resolveCorpseFloorCollision
    function floorHeightFn(lx, ly) {
      const s = H.resolveSupportingSurface(b, ax + (Number(lx) || 0), ay + (Number(ly) || 0), baseZ, envCtx);
      return s.z - baseZ;
    }

    // Downhill blood gravity vector (-gx, -gy) for buildVolumetricBloodPool({ slopeX, slopeY })
    const slopeX = -sup.gx;
    const slopeY = -sup.gy;

    return {
      supportZ: baseZ,
      onDeck: sup.onDeck,
      underDeck: sup.underDeck,
      groundHeightFn,
      floorHeightFn,
      slopeX,
      slopeY,
      pitchRad: Math.atan(sup.gx),
      rollRad: Math.atan(sup.gy),
    };
  }

  return {
    GRAVITY_UNITS_S2,
    FATAL_FALL_DROP,
    MAX_STEP_UP,
    MAX_WALK_SLOPE_TAN,
    computeRenderScale,
    computeSlopeSpeedFactor,
    computeSteepSlideVelocity,
    resolveTerrainMovement,
    isSpawnSafe,
    stepActorVerticalPhysics,
    raycastTerrain3D,
    createActorSlopeHooks,
  };
});
