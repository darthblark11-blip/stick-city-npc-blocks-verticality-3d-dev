/* Double-Torus Real-Time Gear Swap FX (Zero-Allocation Hot Loop)
 *
 * Implements the dual-cylinder jetpack double-torus swap choreography:
 *   DAY (sun above plane):
 *     - Phase 1A (0..27%): Wide solar inverted tornado from above funnels
 *                          clockwise into the LEFT HAND relay node (open palm
 *                          up, south of head, fingertips South).
 *     - Phase 1B (18..44%): Relay vortex spirals from LEFT HAND -> LEFT
 *                          cylinder TOP.
 *     - Receiver Glow:     Brief PURPLE glow pulses on LEFT cylinder TOP right
 *                          as the vortex arrives.
 *     - Phase 2 (44..56%): Manifold arc jumps LEFT top -> RIGHT bottom.
 *     - Projector Glow:    Brief RED glow pulses on RIGHT cylinder BOTTOM right
 *                          after the purple receiver glow as output fires.
 *     - Phase 3 (56..100%): Shrunk counter-clockwise inverted cone drops from
 *                          RIGHT cylinder BOTTOM into right hand or suit sphere.
 *   NIGHT (sun fully set — non-rotating flat physical plane):
 *     - Continues tracking the sun's other-hemisphere orbit below the plane.
 *     - Vertical cylinder poles MIRROR (LEFT BOTTOM purple receiver -> RIGHT
 *       TOP red projector).
 *     - Left hand flips to PALM DOWN (back of hand facing camera, fingertips
 *       still pointing South).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.TorusSwapFX = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TWO_PI = Math.PI * 2;
  const HALF_PI = Math.PI * 0.5;
  const MAX_STEPS = 18;

  // Query-param tuning for rapid mobile/desktop iteration:
  //   ?torusswapms=920   -> override swap duration in ms (default matches 0.25x feel)
  //   ?torusswapslow=0.5 -> extra slow-motion multiplier
  //   ?torusswap=0       -> disable FX cleanly for A/B checks
  const config = {
    enabled: true,
    durationMs: 920,
    timeScale: 1.0,
    turns: 3.25
  };

  if (typeof location === 'object' && location && typeof location.search === 'string' && location.search.length > 1) {
    try {
      const qs = new URLSearchParams(location.search);
      if (qs.get('torusswap') === '0') config.enabled = false;
      const ms = Number(qs.get('torusswapms'));
      if (Number.isFinite(ms) && ms >= 80 && ms <= 4000) config.durationMs = ms;
      const slow = Number(qs.get('torusswapslow'));
      if (Number.isFinite(slow) && slow > 0.05 && slow <= 4.0) config.timeScale = slow;
    } catch (_) {
      // Ignore malformed query strings
    }
  }

  // Palette lookup (no per-frame allocations)
  const PALETTE_WEAPON = { core: '#38bdf8', glow: '#e0f2fe', spark: '#bae6fd' };
  const PALETTE_ENERGY = { core: '#a855f7', glow: '#f3e8ff', spark: '#e9d5ff' };
  const PALETTE_HEAVY  = { core: '#f59e0b', glow: '#fef3c7', spark: '#fde68a' };
  const PALETTE_SUIT_NINJA   = { core: '#6366f1', glow: '#e0e7ff', spark: '#c7d2fe' };
  const PALETTE_SUIT_ARMOR   = { core: '#22c55e', glow: '#dcfce7', spark: '#bbf7d0' };
  const PALETTE_SUIT_CHEMIST = { core: '#14b8a6', glow: '#ccfbf1', spark: '#99f6e4' };
  const PALETTE_SUIT_COWBOY  = { core: '#f59e0b', glow: '#fef3c7', spark: '#fde68a' };
  const PALETTE_NIGHT_CORE   = '#7dd3fc';
  const PALETTE_NIGHT_GLOW   = '#f0f9ff';

  // Yellow-green negative-space vortex fill colors (matching spinDir)
  const VORTEX_FILL_BODY = '#a3e635';
  const VORTEX_FILL_BAND = '#bef264';

  // Fixed cylinder node glow colors: PURPLE left receiver -> RED right projector
  const GLOW_LEFT_RECV_CORE = '#a855f7';
  const GLOW_LEFT_RECV_HOT  = '#f3e8ff';
  const GLOW_RIGHT_PROJ_CORE = '#ef4444';
  const GLOW_RIGHT_PROJ_HOT  = '#fecaca';

  // Pre-allocated scratch buffers (reused every frame, zero GC pressure)
  const BUF_X = new Float32Array(MAX_STEPS + 1);
  const BUF_Y = new Float32Array(MAX_STEPS + 1);
  const BUF_LX = new Float32Array(MAX_STEPS + 1);
  const BUF_LY = new Float32Array(MAX_STEPS + 1);
  const BUF_RX = new Float32Array(MAX_STEPS + 1);
  const BUF_RY = new Float32Array(MAX_STEPS + 1);
  const S_PT = { x: 0, y: 0, z: 0 };
  const S_SUN = { x: 0.62, y: -0.52, z: 0.58, night: 0, isNight: false };
  const S_ANCHOR = {
    sunX: 0, sunY: 0, sunZ: 0,
    planeX: 0, planeY: 0, planeZ: 0,
    leftX: 0, leftY: 0, leftZ: 0,
    rightX: 0, rightY: 0, rightZ: 0,
    palmX: 0, palmY: 0, palmZ: 0,
    handX: 0, handY: 0, handZ: 0,
    chestX: 0, chestY: 0, chestZ: 0
  };

  function pickPalette(mode, tag) {
    if (mode === 1) {
      if (tag === 'NINJA') return PALETTE_SUIT_NINJA;
      if (tag === 'ARMOR') return PALETTE_SUIT_ARMOR;
      if (tag === 'CHEMIST') return PALETTE_SUIT_CHEMIST;
      if (tag === 'COWBOY') return PALETTE_SUIT_COWBOY;
      return PALETTE_ENERGY;
    }
    if (tag === 'PARTICLE_BEAM' || tag === 'TASER') return PALETTE_ENERGY;
    if (tag === 'ROCKET_LAUNCHER' || tag === 'SHOTGUN' || tag === 'REVOLVER') return PALETTE_HEAVY;
    return PALETTE_WEAPON;
  }

  function createState() {
    return {
      active: false,
      mode: 0,           // 0 = weapon/ability, 1 = suit
      elapsedMs: 0,
      durationMs: config.durationMs,
      progress: 0,       // 0..1 overall normalized progress
      phase: 0,          // 0 = idle, 1 = left intake (via hand relay), 2 = manifold, 3 = right output
      phaseT: 0,
      bladeWeight: 0,    // 0..1 torso 90-deg CCW bladed stance
      palmWeight: 0,     // 0..1 raised/pressed left hand
      leftRecvGlow: 0,   // 0..1 brief purple receiver glow on left cylinder
      rightProjGlow: 0,  // 0..1 brief red projector glow on right cylinder (follows purple)
      swappedAsset: false,
      sparkFrames: 0,
      colorCore: PALETTE_WEAPON.core,
      colorGlow: PALETTE_WEAPON.glow,
      colorSpark: PALETTE_WEAPON.spark,
      tag: ''
    };
  }

  function ensureState(actor) {
    if (!actor) return null;
    if (!actor._torusSwap) actor._torusSwap = createState();
    return actor._torusSwap;
  }

  function trigger(actor, modeOrStr, tag) {
    if (!config.enabled || !actor) return null;
    const st = ensureState(actor);
    const mode = (modeOrStr === 1 || modeOrStr === 'suit') ? 1 : 0;
    const label = typeof tag === 'string' ? tag : (tag && typeof tag.name === 'string' ? tag.name : '');
    const pal = pickPalette(mode, label);

    st.active = true;
    st.mode = mode;
    st.elapsedMs = 0;
    st.durationMs = config.durationMs;
    st.progress = 0;
    st.phase = 1;
    st.phaseT = 0;
    st.bladeWeight = 0;
    st.palmWeight = 0;
    st.leftRecvGlow = 0;
    st.rightProjGlow = 0;
    st.swappedAsset = false;
    st.sparkFrames = 0;
    st.colorCore = pal.core;
    st.colorGlow = pal.glow;
    st.colorSpark = pal.spark;
    st.tag = label;
    return st;
  }

  // Smooth bell pulse over [start, end]
  function pulseWindow(p, start, end) {
    if (p <= start || p >= end) return 0;
    const u = (p - start) / (end - start);
    return Math.sin(u * Math.PI);
  }

  function update(actor, elapsedMs) {
    if (!actor || !actor._torusSwap) return false;
    const st = actor._torusSwap;
    if (!st.active) {
      if (st.sparkFrames > 0) st.sparkFrames--;
      st.leftRecvGlow = 0;
      st.rightProjGlow = 0;
      return false;
    }
    const dtMs = Math.max(0, Math.min(60, Number(elapsedMs) || 16.6667)) * config.timeScale;
    st.elapsedMs += dtMs;
    const dur = st.durationMs > 1 ? st.durationMs : 920;
    const p = st.elapsedMs / dur;
    st.progress = p < 1 ? p : 1;

    // Sequenced cylinder pole glows:
    //   1) Brief PURPLE receiver glow on left cylinder right after relay vortex arrives (0.36..0.56)
    //   2) Brief RED projector glow on right cylinder right after purple glow as output launches (0.55..0.76)
    st.leftRecvGlow = pulseWindow(p, 0.36, 0.56);
    st.rightProjGlow = pulseWindow(p, 0.55, 0.76);

    if (p < 0.44) {
      // Phase 1: Solar Intake -> Left Hand Relay -> Left Cylinder (0..44%)
      st.phase = 1;
      st.phaseT = p / 0.44;
      const inv = 1 - st.phaseT;
      st.bladeWeight = 1 - inv * inv * inv;
      st.palmWeight = st.phaseT < 0.35 ? (st.phaseT / 0.35) : 1.0;
    } else if (p < 0.56) {
      // Phase 2: Manifold Compression Bridge Left -> Right (44..56%)
      st.phase = 2;
      st.phaseT = (p - 0.44) / 0.12;
      st.bladeWeight = 1.0;
      st.palmWeight = 1.0 - st.phaseT * 0.22;
    } else if (p < 1.0) {
      // Phase 3: Right Cylinder Output -> Weapon Hand or Suit Double-Torus Sphere (56..100%)
      st.phase = 3;
      st.phaseT = (p - 0.56) / 0.44;
      st.bladeWeight = 1 - Math.pow(st.phaseT, 1.55);
      st.palmWeight = Math.max(0, 0.78 - st.phaseT * 1.45);
      if (!st.swappedAsset && st.phaseT >= 0.34) {
        st.swappedAsset = true;
        st.sparkFrames = 4;
      }
    } else {
      st.active = false;
      st.progress = 0;
      st.phase = 0;
      st.phaseT = 0;
      st.bladeWeight = 0;
      st.palmWeight = 0;
      st.leftRecvGlow = 0;
      st.rightProjGlow = 0;
    }
    if (st.sparkFrames > 0 && st.swappedAsset && st.phase === 3 && st.phaseT > 0.34) {
      st.sparkFrames = Math.max(0, st.sparkFrames - 1);
    }
    return st.active;
  }

  // Returns torso yaw offset in radians (-HALF_PI at peak bladed stance)
  function torsoYawOffset(actor) {
    const st = actor && actor._torusSwap;
    if (!st || !st.active || st.bladeWeight <= 0) return 0;
    return -HALF_PI * st.bladeWeight;
  }

  // Progressive weapon materialization factor (0..1) during a weapon swap:
  //   - Idle or suit swap: 1 (full weapon drawn)
  //   - Phase 1 & 2 (intake / manifold): 0 (new weapon hasn't materialized yet)
  //   - Phase 3 (right cylinder projection): 0 -> 1 smoothly from hand grip to muzzle tip
  function weaponDrawProgress(actor) {
    const st = actor && actor._torusSwap;
    if (!config.enabled || !st || !st.active || st.mode !== 0) return 1;
    if (st.phase < 3) return 0;
    const raw = (st.phaseT - 0.06) / 0.84;
    if (raw <= 0) return 0;
    if (raw >= 1) return 1;
    const inv = 1 - raw;
    return 1 - inv * inv * inv;
  }

  // Returns hip yaw offset when standing still (0 when moving so running legs stay untouched)
  function hipYawOffset(actor, motionAmount) {
    const st = actor && actor._torusSwap;
    if (!st || !st.active || st.bladeWeight <= 0) return 0;
    if (actor.isMoving) return 0;
    const m = Number.isFinite(motionAmount) ? motionAmount : 0;
    if (m >= 0.15) return 0;
    const stillWeight = 1 - Math.max(0, m) / 0.15;
    return -HALF_PI * st.bladeWeight * stillWeight;
  }

  // Positions the left arm south of the head (never covering the face):
  //   Day:   raised open palm toward sky
  //   Night: slightly lowered palm-down toward the ground plane
  function applyLeftHandPose(actor, p, M, R, rotatePoint, add, mix, aimAngle, isNight) {
    const st = actor && actor._torusSwap;
    if (!st || !st.active || st.palmWeight <= 0.02 || !p || !p.arms || !p.arms[0] || !p.head || !p.chest) return false;
    const arm = p.arms[0];
    const w = st.palmWeight;
    const smooth = w * w * (3 - 2 * w);
    const targetZ = isNight ? (p.chest.z + 2) : (p.head.z - 1);
    // Negative X in aim frame = South (opposite aim) so hand never covers the head
    const target = add(p.chest, rotatePoint(-14 * smooth, -8 * smooth, targetZ - p.chest.z, aimAngle));
    const pole = add(p.chest, rotatePoint(-8, -14, isNight ? 1 : 3, aimAngle));
    arm.fist = mix(arm.fist, target, smooth);
    arm.elbow = mix(arm.elbow, M.elbow(arm.shoulder, arm.fist, R.upper, R.fore, pole), smooth);
    return true;
  }

  // When standing still during a swap, widens the bladed stance into a grounded
  // athletic triangle (two spread feet forming a triangle with the top of the head).
  // Completely skipped when moving so running legs stay 100% untouched.
  function applyStandingStancePose(actor, p, M, R, rotatePoint, add, mix, hipHeading, motionAmount) {
    const st = actor && actor._torusSwap;
    if (!st || !st.active || st.bladeWeight <= 0.02 || actor.isMoving) return false;
    const m = Number.isFinite(motionAmount) ? motionAmount : 0;
    if (m >= 0.15 || !p || !Array.isArray(p.legs) || p.legs.length < 2 || !p.pelvis) return false;

    const stillWeight = 1 - Math.max(0, m) / 0.15;
    const w = st.bladeWeight * stillWeight;
    const smooth = w * w * (3 - 2 * w);
    if (smooth <= 0.01) return false;

    const thigh = R.thigh * 0.56;
    const shin = R.shin * 0.56;
    for (let i = 0; i < 2; i++) {
      const leg = p.legs[i];
      if (!leg || !leg.hip || !leg.ankle) continue;
      // i=0 (left/lead foot) steps forward-left; i=1 (right/rear foot) plants back-right
      const dir = i === 0 ? 1 : -1;
      const spreadX = dir * 7.8;
      const spreadY = (i === 0 ? -5.8 : 5.8);
      const footZ = Number.isFinite(leg.ankle.z) ? leg.ankle.z : 1;
      const hipTarget = add(p.pelvis, rotatePoint(0, (i === 0 ? -4.4 : 4.4), 0, hipHeading));
      const ankleTarget = add(
        { x: p.pelvis.x, y: p.pelvis.y, z: footZ },
        rotatePoint(spreadX, spreadY, 0, hipHeading)
      );
      const kneePole = add(
        mix(hipTarget, ankleTarget, 0.5),
        rotatePoint(5.5, (i === 0 ? -3.0 : 3.0), 2.5, hipHeading)
      );
      leg.hip = mix(leg.hip, hipTarget, smooth);
      leg.ankle = mix(leg.ankle, ankleTarget, smooth);
      leg.knee = mix(leg.knee, M.elbow(leg.hip, leg.ankle, thigh, shin, kneePole), smooth);
      leg.heading = hipHeading + dir * 0.18 * smooth;
    }
    return true;
  }

  // Computes sliding-window top-to-tip undraw bounds [tTail, tHead] in [0, 1]
  function undrawWindow(progress, out) {
    const p = progress < 0 ? 0 : (progress > 1 ? 1 : progress);
    const tHead = Math.min(1.0, p * 1.95);
    const tTailRaw = Math.max(0.0, (p - 0.24) / 0.76);
    const tTail = tTailRaw * tTailRaw;
    out.tHead = tHead;
    out.tTail = tTail;
    return out;
  }

  const S_WIN = { tHead: 0, tTail: 0 };

  // Tracks the sun across BOTH hemispheres on a non-rotating flat physical plane:
  //   Day:   sun above plane (z > 0, isNight = false)
  //   Night: sun fully set, continuing its opposite-hemisphere orbit below the plane
  //          (z < 0, isNight = true, horizontal azimuth tracks live dayTime / sunX,sunY)
  function resolveSolarVector(solarState, out) {
    const t = solarState || null;
    const hasShadow = !!(t && Number.isFinite(t.shadowDx) && Number.isFinite(t.shadowDy));
    const hasElev = !!(t && Number.isFinite(t.sunElev));
    const hasDayTime = !!(t && Number.isFinite(t.dayTime));
    const hasSunVec = !!(t && Number.isFinite(t.sunX) && Number.isFinite(t.sunY) && Number.isFinite(t.sunZ));
    const nightVal = (t && Number.isFinite(t.night))
      ? t.night
      : (hasElev ? (t.sunElev <= 0.01 ? 1 : 0) : (hasDayTime ? (Math.sin(t.dayTime) <= 0.02 ? 1 : 0) : 0));
    const isNight = (hasElev && t.sunElev <= 0.01) || nightVal > 0.65 || (!hasElev && hasDayTime && Math.sin(t.dayTime) <= 0.02);

    // World-space Canvas 2D direction TOWARD the sun is strictly opposite the shadow vector (LIGHT_DX, LIGHT_DY).
    // Note: _glFxTerms.sunY is WebGL Y-up (inverted vs Canvas Y-down), so negate it if falling back to sunX/sunY.
    if (hasShadow) {
      const len = Math.hypot(t.shadowDx, t.shadowDy) || 1;
      out.x = -t.shadowDx / len;
      out.y = -t.shadowDy / len;
      const sinEl = hasElev ? Math.abs(Math.sin(t.sunElev)) : (hasSunVec ? Math.abs(t.sunZ) : 0.55);
      out.z = (isNight ? -1 : 1) * Math.max(0.18, sinEl);
      out.night = isNight ? Math.max(nightVal, 0.75) : nightVal;
      out.isNight = isNight;
      return out;
    }

    if (isNight) {
      if (hasDayTime) {
        out.x = Math.cos(t.dayTime) * 0.9;
        out.y = 0.36;
        out.z = -Math.max(0.22, Math.abs(Math.sin(t.dayTime)));
      } else if (hasSunVec) {
        out.x = t.sunX;
        out.y = -t.sunY;
        out.z = -Math.max(0.22, Math.abs(t.sunZ));
      } else {
        out.x = -0.62;
        out.y = 0.36;
        out.z = -0.58;
      }
      out.night = Math.max(nightVal, 0.75);
      out.isNight = true;
      return out;
    }

    if (hasSunVec) {
      out.x = t.sunX;
      out.y = -t.sunY;
      out.z = Math.max(0.18, t.sunZ);
      out.night = nightVal;
      out.isNight = false;
      return out;
    }

    const dt = hasDayTime ? t.dayTime : 1.1;
    out.x = Math.cos(dt) * 0.85;
    out.y = 0.35;
    out.z = Math.max(0.2, Math.sin(dt));
    out.night = 0;
    out.isNight = false;
    return out;
  }

  function drawTorusCone(ctx, snapshot, overlayPointFn, sx, sy, sz, ex, ey, ez, rStart, rEnd, spinDir, turns, progress, strands, colCore, colGlow) {
    undrawWindow(progress, S_WIN);
    const tHead = S_WIN.tHead;
    const tTail = S_WIN.tTail;
    if (tTail >= tHead - 0.005) return;

    // Cone axis A = End - Start
    let ax = ex - sx, ay = ey - sy, az = ez - sz;
    const len = Math.hypot(ax, ay, az) || 1;
    ax /= len; ay /= len; az /= len;

    // Orthonormal basis (U, V) perpendicular to axis A
    let rx = 0, ry = 1, rz = 0;
    if (Math.abs(ay) > 0.92) { rx = 1; ry = 0; rz = 0; }
    let ux = ay * rz - az * ry;
    let uy = az * rx - ax * rz;
    let uz = ax * ry - ay * rx;
    const uLen = Math.hypot(ux, uy, uz) || 1;
    ux /= uLen; uy /= uLen; uz /= uLen;

    const vx = ay * uz - az * uy;
    const vy = az * ux - ax * uz;
    const vz = ax * uy - ay * ux;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 1. Yellow-green negative-space funnel body fill (exact active window [tTail..tHead])
    S_PT.x = sx + (ex - sx) * tTail; S_PT.y = sy + (ey - sy) * tTail; S_PT.z = sz + (ez - sz) * tTail;
    const pHead2D = overlayPointFn(snapshot, S_PT);
    const a2x0 = pHead2D.x, a2y0 = pHead2D.y;
    S_PT.x = sx + (ex - sx) * tHead; S_PT.y = sy + (ey - sy) * tHead; S_PT.z = sz + (ez - sz) * tHead;
    const pTail2D = overlayPointFn(snapshot, S_PT);
    let d2x = pTail2D.x - a2x0, d2y = pTail2D.y - a2y0;
    const d2Len = Math.hypot(d2x, d2y) || 1;
    // Screen-space normal perpendicular to projected cone axis
    const nx = -d2y / d2Len, ny = d2x / d2Len;

    for (let i = 0; i <= MAX_STEPS; i++) {
      const frac = i / MAX_STEPS;
      const u = tTail + (tHead - tTail) * frac;
      const rad = rStart >= rEnd ? (rEnd + (rStart - rEnd) * Math.pow(1 - u, 1.4)) : (rStart + (rEnd - rStart) * Math.pow(u, 1.4));
      S_PT.x = sx + (ex - sx) * u;
      S_PT.y = sy + (ey - sy) * u;
      S_PT.z = sz + (ez - sz) * u;
      const c2 = overlayPointFn(snapshot, S_PT);
      BUF_LX[i] = c2.x + nx * rad;
      BUF_LY[i] = c2.y + ny * rad;
      BUF_RX[i] = c2.x - nx * rad;
      BUF_RY[i] = c2.y - ny * rad;
    }
    ctx.beginPath();
    ctx.moveTo(BUF_LX[0], BUF_LY[0]);
    for (let i = 1; i <= MAX_STEPS; i++) ctx.lineTo(BUF_LX[i], BUF_LY[i]);
    for (let i = MAX_STEPS; i >= 0; i--) ctx.lineTo(BUF_RX[i], BUF_RY[i]);
    ctx.closePath();
    ctx.fillStyle = VORTEX_FILL_BODY;
    ctx.globalAlpha = 0.16 * (1 - tTail * 0.55);
    ctx.fill();

    // 2. Interleaved yellow-green negative-space vortex bands (matching spinDir)
    const spinPhase = progress * 12.0;
    for (let s = 0; s < strands; s++) {
      // Offset halfway between primary ribbons to fill the spiral negative space
      const bandOffset = ((s + 0.5) / strands) * TWO_PI;
      for (let i = 0; i <= MAX_STEPS; i++) {
        const frac = i / MAX_STEPS;
        const u = tTail + (tHead - tTail) * frac;
        const cx = sx + (ex - sx) * u;
        const cy = sy + (ey - sy) * u;
        const cz = sz + (ez - sz) * u;

        const rad = (rStart >= rEnd ? (rEnd + (rStart - rEnd) * Math.pow(1 - u, 1.4)) : (rStart + (rEnd - rStart) * Math.pow(u, 1.4))) * 0.88;
        const theta = spinDir * (u * turns * TWO_PI + spinPhase) + bandOffset;
        const ca = Math.cos(theta), sa = Math.sin(theta);

        S_PT.x = cx + (ux * ca + vx * sa) * rad;
        S_PT.y = cy + (uy * ca + vy * sa) * rad;
        S_PT.z = cz + (uz * ca + vz * sa) * rad;
        const pt = overlayPointFn(snapshot, S_PT);
        BUF_X[i] = pt.x;
        BUF_Y[i] = pt.y;
      }

      ctx.beginPath();
      ctx.moveTo(BUF_X[0], BUF_Y[0]);
      for (let i = 1; i <= MAX_STEPS; i++) ctx.lineTo(BUF_X[i], BUF_Y[i]);
      ctx.strokeStyle = VORTEX_FILL_BODY;
      ctx.globalAlpha = 0.28 * (1 - tTail * 0.45);
      ctx.lineWidth = (rStart > 20 || rEnd > 20) ? 7.5 : 4.2;
      ctx.stroke();

      ctx.strokeStyle = VORTEX_FILL_BAND;
      ctx.globalAlpha = 0.34 * (1 - tTail * 0.45);
      ctx.lineWidth = (rStart > 20 || rEnd > 20) ? 3.0 : 1.8;
      ctx.stroke();
    }

    // 3. Funnel shell rings for instant depth & taper readability
    const ringCount = 5;
    for (let rIdx = 0; rIdx < ringCount; rIdx++) {
      const frac = rIdx / (ringCount - 1);
      const u = tTail + (tHead - tTail) * frac;
      const rad = rStart >= rEnd ? (rEnd + (rStart - rEnd) * Math.pow(1 - u, 1.4)) : (rStart + (rEnd - rStart) * Math.pow(u, 1.4));
      const cx = sx + (ex - sx) * u;
      const cy = sy + (ey - sy) * u;
      const cz = sz + (ez - sz) * u;
      const alpha = Math.sin(frac * Math.PI) * 0.28 * (1 - tTail * 0.65);
      if (alpha <= 0.01) continue;

      ctx.beginPath();
      for (let k = 0; k <= 14; k++) {
        const ang = (k / 14) * TWO_PI;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        S_PT.x = cx + (ux * ca + vx * sa) * rad;
        S_PT.y = cy + (uy * ca + vy * sa) * rad;
        S_PT.z = cz + (uz * ca + vz * sa) * rad;
        const pt = overlayPointFn(snapshot, S_PT);
        if (k === 0) ctx.moveTo(pt.x, pt.y); else ctx.lineTo(pt.x, pt.y);
      }
      ctx.strokeStyle = colCore;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }

    // 4. Primary counter-rotating spiraling lightning ribbons
    for (let s = 0; s < strands; s++) {
      const strandOffset = (s / strands) * TWO_PI;
      for (let i = 0; i <= MAX_STEPS; i++) {
        const frac = i / MAX_STEPS;
        const u = tTail + (tHead - tTail) * frac;
        const cx = sx + (ex - sx) * u;
        const cy = sy + (ey - sy) * u;
        const cz = sz + (ez - sz) * u;

        const rad = rStart >= rEnd ? (rEnd + (rStart - rEnd) * Math.pow(1 - u, 1.4)) : (rStart + (rEnd - rStart) * Math.pow(u, 1.4));
        const theta = spinDir * (u * turns * TWO_PI + spinPhase) + strandOffset;
        const ca = Math.cos(theta), sa = Math.sin(theta);
        const jitter = Math.sin(u * 29 + s * 4.7 + progress * 35) * (rad * 0.06);
        const rr = rad + jitter;

        S_PT.x = cx + (ux * ca + vx * sa) * rr;
        S_PT.y = cy + (uy * ca + vy * sa) * rr;
        S_PT.z = cz + (uz * ca + vz * sa) * rr;
        const pt = overlayPointFn(snapshot, S_PT);
        BUF_X[i] = pt.x;
        BUF_Y[i] = pt.y;
      }

      ctx.beginPath();
      ctx.moveTo(BUF_X[0], BUF_Y[0]);
      for (let i = 1; i <= MAX_STEPS; i++) ctx.lineTo(BUF_X[i], BUF_Y[i]);
      ctx.strokeStyle = colCore;
      ctx.globalAlpha = 0.56 * (1 - tTail * 0.45);
      ctx.lineWidth = 3.8;
      ctx.stroke();

      ctx.strokeStyle = colGlow;
      ctx.globalAlpha = 0.92 * (1 - tTail * 0.35);
      ctx.lineWidth = 1.45;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawDoubleTorusSphere(ctx, snapshot, overlayPointFn, cx, cy, cz, radius, progress, colCore, colGlow) {
    const tHead = Math.min(1.0, progress * 1.85);
    const tTail = Math.max(0, (progress - 0.32) / 0.68);
    if (tTail >= tHead) return;

    S_PT.x = cx; S_PT.y = cy; S_PT.z = cz;
    const center2D = overlayPointFn(snapshot, S_PT);
    const scX = center2D.x, scY = center2D.y;
    const r = radius * (0.45 + 0.55 * Math.sin(Math.min(1, progress * 1.5) * HALF_PI));

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // Peak-opacity flash shell masking the suit geometry swap (with yellow-green negative-space tint)
    const shellAlpha = Math.sin(progress * Math.PI) * 0.42;
    const grad = ctx.createRadialGradient(scX, scY, r * 0.1, scX, scY, r);
    grad.addColorStop(0, colGlow);
    grad.addColorStop(0.5, VORTEX_FILL_BODY);
    grad.addColorStop(0.8, colCore);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = shellAlpha;
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(scX, scY, r, 0, TWO_PI);
    ctx.fill();

    // 8 counter-rotating toroidal meridian sweeps + interleaved yellow-green negative-space bands
    const meridians = 8;
    for (let m = 0; m < meridians; m++) {
      const phi = (m / meridians) * TWO_PI + progress * 4.6;
      const dir = (m & 1) ? 1 : -1;

      // Yellow-green negative-space fill band matching meridian direction
      const fillPhi = phi + (Math.PI / meridians);
      ctx.beginPath();
      for (let i = 0; i <= 14; i++) {
        const u = tTail + (tHead - tTail) * (i / 14);
        const lat = (u - 0.5) * Math.PI * dir;
        const cosL = Math.cos(lat), sinL = Math.sin(lat);
        const twist = fillPhi + u * 2.2 * dir;
        S_PT.x = cx + Math.cos(twist) * cosL * r * 0.92;
        S_PT.y = cy + Math.sin(twist) * cosL * r * 0.92;
        S_PT.z = cz + sinL * r * 0.92;
        const pt = overlayPointFn(snapshot, S_PT);
        if (i === 0) ctx.moveTo(pt.x, pt.y); else ctx.lineTo(pt.x, pt.y);
      }
      ctx.strokeStyle = VORTEX_FILL_BODY;
      ctx.globalAlpha = 0.28 * (1 - tTail * 0.6);
      ctx.lineWidth = 4.5;
      ctx.stroke();

      // Primary meridian ribbon
      ctx.beginPath();
      for (let i = 0; i <= 14; i++) {
        const u = tTail + (tHead - tTail) * (i / 14);
        const lat = (u - 0.5) * Math.PI * dir;
        const cosL = Math.cos(lat), sinL = Math.sin(lat);
        const twist = phi + u * 2.2 * dir;
        S_PT.x = cx + Math.cos(twist) * cosL * r;
        S_PT.y = cy + Math.sin(twist) * cosL * r;
        S_PT.z = cz + sinL * r;
        const pt = overlayPointFn(snapshot, S_PT);
        if (i === 0) ctx.moveTo(pt.x, pt.y); else ctx.lineTo(pt.x, pt.y);
      }
      ctx.strokeStyle = (m & 1) ? colCore : colGlow;
      ctx.globalAlpha = 0.86 * (1 - tTail * 0.6);
      ctx.lineWidth = (m & 1) ? 2.5 : 1.4;
      ctx.stroke();
    }

    // Equatorial plane-of-inertia ring
    ctx.beginPath();
    ctx.ellipse(scX, scY, r * 1.1, r * 0.42, 0, 0, TWO_PI);
    ctx.strokeStyle = colGlow;
    ctx.globalAlpha = 0.72 * (1 - tTail);
    ctx.lineWidth = 2.0;
    ctx.stroke();

    ctx.restore();
  }

  // Hand model scaled down 25% vs v2.
  //   Day (!isNight):  open palm facing up toward the sky, fingertips South
  //   Night (isNight): palm down (back of hand facing camera), fingertips South
  function drawSwapHand(ctx, palm2D, aimAngle, palmWeight, colCore, colGlow, isNight, relayPulse) {
    if (palmWeight <= 0.04) return;
    const sc = (0.68 + palmWeight * 0.58) * 0.75;
    ctx.save();
    ctx.translate(palm2D.x, palm2D.y);
    // Fingertips always point opposite aim (South when aiming North)
    ctx.rotate(aimAngle + Math.PI);
    ctx.scale(sc, sc);
    ctx.globalAlpha = Math.min(1, palmWeight * 1.4);

    // Plane-of-inertia relay nodal ring (flares when catching/relaying vortex)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = colGlow;
    ctx.lineWidth = 1.7 + relayPulse * 1.4;
    ctx.beginPath();
    ctx.arc(2, 0, 14 + (1 - palmWeight) * 12 + relayPulse * 3, 0, TWO_PI);
    ctx.stroke();
    if (relayPulse > 0.05) {
      ctx.fillStyle = colCore;
      ctx.globalAlpha = 0.35 * relayPulse;
      ctx.beginPath();
      ctx.arc(2, 0, 11 + relayPulse * 4, 0, TWO_PI);
      ctx.fill();
    }
    ctx.restore();

    const handFill = isNight ? '#d9a373' : '#f3d0a8';
    ctx.fillStyle = handFill;
    ctx.strokeStyle = colCore;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(-5, -5, 9, 10, 3);
    else ctx.rect(-5, -5, 9, 10);
    ctx.fill();
    ctx.stroke();

    // 4 fingers pointing South (opposite aim)
    ctx.strokeStyle = handFill;
    ctx.lineWidth = 2.1;
    ctx.lineCap = 'round';
    for (let f = -1.5; f <= 1.5; f += 1) {
      const fy = f * 2.6;
      const flen = 8.0 - Math.abs(f) * 1.0;
      ctx.beginPath();
      ctx.moveTo(3.5, fy);
      ctx.lineTo(3.5 + flen, fy);
      ctx.stroke();
    }

    if (isNight) {
      // Palm-down (back of hand): thumb mirrors to inner side (+Y) + subtle knuckle ridge
      ctx.beginPath();
      ctx.moveTo(0, 5);
      ctx.lineTo(3.8, 8.6);
      ctx.stroke();
      ctx.fillStyle = '#c08758';
      for (let f = -1.5; f <= 1.5; f += 1) {
        ctx.beginPath();
        ctx.arc(2.6, f * 2.5, 0.9, 0, TWO_PI);
        ctx.fill();
      }
    } else {
      // Palm-up (open sky palm): splayed thumb (-Y) + subtle palm crease
      ctx.beginPath();
      ctx.moveTo(0, -5);
      ctx.lineTo(4.2, -9.2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(170, 115, 72, 0.55)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(-1.5, -3.2);
      ctx.quadraticCurveTo(0.8, 0, -1.2, 3.4);
      ctx.stroke();
    }

    ctx.restore();
  }

  // Brief radial glow + flash ring on a jetpack cylinder pole (purple receiver / red projector)
  function drawCylinderNodeGlow(ctx, pt2D, intensity, colCore, colHot) {
    if (intensity <= 0.02) return;
    const r = 10 + intensity * 8;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.translate(pt2D.x, pt2D.y);

    const grad = ctx.createRadialGradient(0, 0, 1, 0, 0, r);
    grad.addColorStop(0, colHot);
    grad.addColorStop(0.45, colCore);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 0.85 * intensity;
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TWO_PI);
    ctx.fill();

    ctx.strokeStyle = colCore;
    ctx.globalAlpha = 0.78 * intensity;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.arc(0, 0, 5.2 + (1 - intensity) * 5.5, 0, TWO_PI);
    ctx.stroke();

    ctx.fillStyle = colHot;
    ctx.globalAlpha = 0.92 * intensity;
    ctx.beginPath();
    ctx.arc(0, 0, 2.8, 0, TWO_PI);
    ctx.fill();
    ctx.restore();
  }

  function drawImpactSpark(ctx, pt2D, framesLeft, colCore, colGlow) {
    if (framesLeft <= 0) return;
    const k = framesLeft / 4;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.translate(pt2D.x, pt2D.y);
    ctx.strokeStyle = colGlow;
    ctx.lineWidth = 2.0 * k;
    ctx.globalAlpha = 0.9 * k;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TWO_PI + k * 0.4;
      const r0 = 4 + (1 - k) * 6;
      const r1 = 14 + (1 - k) * 12;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 0, 6 + (1 - k) * 10, 0, TWO_PI);
    ctx.strokeStyle = colCore;
    ctx.stroke();
    ctx.restore();
  }

  function draw(ctx, snapshot, actor, overlayPointFn, solarState) {
    const st = actor && actor._torusSwap;
    if (!config.enabled || !st || (!st.active && st.sparkFrames <= 0)) return false;
    if (!ctx || !snapshot || typeof overlayPointFn !== 'function') return false;

    // Resolve live sun vector (day above plane vs night other-hemisphere below plane)
    resolveSolarVector(solarState, S_SUN);
    const isNight = S_SUN.isNight;

    const sockets = snapshot.sockets || {};
    const chest = sockets.chest || (snapshot.pose && snapshot.pose.chest) || { x: 0, y: 0, z: 17 };
    const aimAngle = Number(actor.aimAngle) || 0;
    const chestHeading = (snapshot.pose && Number.isFinite(snapshot.pose.chestHeading))
      ? snapshot.pose.chestHeading
      : (aimAngle + torsoYawOffset(actor));

    // Mirror vertical cylinder poles at night:
    //   Day:   LEFT TOP intake -> RIGHT BOTTOM output
    //   Night: LEFT BOTTOM intake -> RIGHT TOP output
    const tc = Math.cos(chestHeading), ts = Math.sin(chestHeading);
    const rx = -ts, ry = tc;
    const lCyl = isNight ? sockets.jetpackLeftCylBottom : sockets.jetpackLeftCylTop;
    const rCyl = isNight ? sockets.jetpackRightCylTop : sockets.jetpackRightCylBottom;

    S_ANCHOR.chestX = chest.x; S_ANCHOR.chestY = chest.y; S_ANCHOR.chestZ = chest.z;
    if (lCyl) {
      S_ANCHOR.leftX = lCyl.x; S_ANCHOR.leftY = lCyl.y; S_ANCHOR.leftZ = lCyl.z;
    } else {
      S_ANCHOR.leftX = chest.x - tc * 10 - rx * 6;
      S_ANCHOR.leftY = chest.y - ts * 10 - ry * 6;
      S_ANCHOR.leftZ = chest.z + (isNight ? -4 : 3);
    }
    if (rCyl) {
      S_ANCHOR.rightX = rCyl.x; S_ANCHOR.rightY = rCyl.y; S_ANCHOR.rightZ = rCyl.z;
    } else {
      S_ANCHOR.rightX = chest.x - tc * 10 + rx * 6;
      S_ANCHOR.rightY = chest.y - ts * 10 + ry * 6;
      S_ANCHOR.rightZ = chest.z + (isNight ? 3 : -4);
    }

    const rHand = sockets.rightHand || sockets.muzzle;
    if (rHand) {
      S_ANCHOR.handX = rHand.x; S_ANCHOR.handY = rHand.y; S_ANCHOR.handZ = rHand.z;
    } else {
      S_ANCHOR.handX = chest.x + tc * 14 + rx * 8;
      S_ANCHOR.handY = chest.y + ts * 14 + ry * 8;
      S_ANCHOR.handZ = chest.z + 5;
    }

    const lHand = sockets.leftHand;
    if (lHand) {
      S_ANCHOR.palmX = lHand.x; S_ANCHOR.palmY = lHand.y; S_ANCHOR.palmZ = lHand.z;
    } else {
      S_ANCHOR.palmX = chest.x - Math.cos(aimAngle) * 14;
      S_ANCHOR.palmY = chest.y - Math.sin(aimAngle) * 14;
      S_ANCHOR.palmZ = chest.z + (isNight ? 2 : 12);
    }

    const colCore = isNight && st.phase === 1 ? PALETTE_NIGHT_CORE : st.colorCore;
    const colGlow = isNight && st.phase === 1 ? PALETTE_NIGHT_GLOW : st.colorGlow;

    const isIndoors = !!(solarState && solarState.isIndoors);
    const skyDist = 260;
    const elevAbs = Math.abs(S_SUN.z);
    S_ANCHOR.planeX = S_ANCHOR.palmX + S_SUN.x * skyDist;
    S_ANCHOR.planeY = S_ANCHOR.palmY + S_SUN.y * skyDist;
    S_ANCHOR.planeZ = isNight
      ? (S_ANCHOR.palmZ - (55 + elevAbs * 95))
      : (S_ANCHOR.palmZ + 55 + elevAbs * 95);
    // Connecting upside-down sky vortex apex starting at the sun (outdoors only)
    const sunApexDist = skyDist * 2.15;
    S_ANCHOR.sunX = S_ANCHOR.palmX + S_SUN.x * sunApexDist;
    S_ANCHOR.sunY = S_ANCHOR.palmY + S_SUN.y * sunApexDist;
    S_ANCHOR.sunZ = isNight
      ? (S_ANCHOR.planeZ - (65 + elevAbs * 110))
      : (S_ANCHOR.planeZ + 65 + elevAbs * 110);

    // Relay flare pulse on the left hand when the initiating tornado hits it
    const relayPulse = st.phase === 1 ? pulseWindow(st.phaseT, 0.30, 0.72) : 0;

    // Left hand model (25% smaller, south of head; palm-up by day, palm-down by night)
    if (st.palmWeight > 0.04) {
      S_PT.x = S_ANCHOR.palmX; S_PT.y = S_ANCHOR.palmY; S_PT.z = S_ANCHOR.palmZ;
      const palm2D = overlayPointFn(snapshot, S_PT);
      drawSwapHand(ctx, palm2D, aimAngle, st.palmWeight, colCore, colGlow, isNight, relayPulse);
    }

    if (st.phase === 1) {
      // Outdoors: Connecting upside-down initiating sky vortex (Sun Apex -> Plane of Inertia wide rim)
      // Indoors: skipped so only the single vortex draws
      if (!isIndoors && st.phaseT < 0.56) {
        const tSky = st.phaseT / 0.56;
        drawTorusCone(
          ctx, snapshot, overlayPointFn,
          S_ANCHOR.sunX, S_ANCHOR.sunY, S_ANCHOR.sunZ,
          S_ANCHOR.planeX, S_ANCHOR.planeY, S_ANCHOR.planeZ,
          4.5, 92,
          +1, config.turns, tSky, 4,
          colCore, colGlow
        );
      }
      // Stage 1A: Plane of Inertia -> LEFT HAND relay node
      const aStart = isIndoors ? 0.0 : 0.14;
      const aEnd = 0.66;
      if (st.phaseT >= aStart && st.phaseT < aEnd) {
        const tA = (st.phaseT - aStart) / (aEnd - aStart);
        drawTorusCone(
          ctx, snapshot, overlayPointFn,
          S_ANCHOR.planeX, S_ANCHOR.planeY, S_ANCHOR.planeZ,
          S_ANCHOR.palmX, S_ANCHOR.palmY, S_ANCHOR.palmZ,
          92, 8.5,
          +1, config.turns, tA, 4,
          colCore, colGlow
        );
      }
      // Stage 1B (0.42..1.00): Relay vortex spirals from LEFT HAND -> LEFT cylinder pole
      if (st.phaseT > 0.42) {
        const tB = (st.phaseT - 0.42) / 0.58;
        drawTorusCone(
          ctx, snapshot, overlayPointFn,
          S_ANCHOR.palmX, S_ANCHOR.palmY, S_ANCHOR.palmZ,
          S_ANCHOR.leftX, S_ANCHOR.leftY, S_ANCHOR.leftZ,
          12, 4.0,
          +1, config.turns * 0.75, tB, 3,
          colCore, colGlow
        );
      }
    } else if (st.phase === 2) {
      // Phase 2: Manifold compression plasma arc Left -> Right (mirrored diagonally at night)
      S_PT.x = S_ANCHOR.leftX; S_PT.y = S_ANCHOR.leftY; S_PT.z = S_ANCHOR.leftZ;
      const l2D = overlayPointFn(snapshot, S_PT);
      const lx = l2D.x, ly = l2D.y;
      S_PT.x = S_ANCHOR.rightX; S_PT.y = S_ANCHOR.rightY; S_PT.z = S_ANCHOR.rightZ;
      const r2D = overlayPointFn(snapshot, S_PT);
      const rrx = r2D.x, rry = r2D.y;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.strokeStyle = st.colorCore;
      ctx.lineWidth = 6;
      ctx.globalAlpha = 0.7;
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.quadraticCurveTo((lx + rrx) * 0.5, (ly + rry) * 0.5 + (isNight ? 9 : -9), rrx, rry);
      ctx.stroke();
      ctx.strokeStyle = st.colorGlow;
      ctx.lineWidth = 2.4;
      ctx.globalAlpha = 0.95;
      ctx.stroke();
      ctx.restore();
    } else if (st.phase === 3) {
      // Phase 3: Shrunk counter-clockwise inverted tornado from RIGHT cylinder
      //          (BOTTOM by day, TOP by night)
      if (st.mode === 0) {
        drawTorusCone(
          ctx, snapshot, overlayPointFn,
          S_ANCHOR.rightX, S_ANCHOR.rightY, S_ANCHOR.rightZ,
          S_ANCHOR.handX, S_ANCHOR.handY, S_ANCHOR.handZ,
          8.5, 2.2,
          -1, config.turns * 0.85, st.phaseT, 3,
          st.colorCore, st.colorGlow
        );
      } else {
        drawTorusCone(
          ctx, snapshot, overlayPointFn,
          S_ANCHOR.rightX, S_ANCHOR.rightY, S_ANCHOR.rightZ,
          S_ANCHOR.chestX, S_ANCHOR.chestY, S_ANCHOR.chestZ,
          8.5, 2.6,
          -1, config.turns * 0.75, Math.min(1, st.phaseT * 1.6), 3,
          st.colorCore, st.colorGlow
        );
        if (st.phaseT > 0.14) {
          const sp = (st.phaseT - 0.14) / 0.86;
          drawDoubleTorusSphere(
            ctx, snapshot, overlayPointFn,
            S_ANCHOR.chestX, S_ANCHOR.chestY, S_ANCHOR.chestZ,
            30, sp, st.colorCore, st.colorGlow
          );
        }
      }
    }

    // Brief PURPLE receiver glow on LEFT cylinder pole (right after vortex is received)
    if (st.leftRecvGlow > 0.02) {
      S_PT.x = S_ANCHOR.leftX; S_PT.y = S_ANCHOR.leftY; S_PT.z = S_ANCHOR.leftZ;
      drawCylinderNodeGlow(ctx, overlayPointFn(snapshot, S_PT), st.leftRecvGlow, GLOW_LEFT_RECV_CORE, GLOW_LEFT_RECV_HOT);
    }

    // Brief RED projector glow on RIGHT cylinder pole (timed right after purple receiver glow)
    if (st.rightProjGlow > 0.02) {
      S_PT.x = S_ANCHOR.rightX; S_PT.y = S_ANCHOR.rightY; S_PT.z = S_ANCHOR.rightZ;
      drawCylinderNodeGlow(ctx, overlayPointFn(snapshot, S_PT), st.rightProjGlow, GLOW_RIGHT_PROJ_CORE, GLOW_RIGHT_PROJ_HOT);
    }

    // Micro Double-Torus Chain manifesting the weapon (Hand Grip -> Micro Plane of Inertia -> Muzzle Tip)
    if (st.mode === 0 && st.phase === 3) {
      const wProg = weaponDrawProgress(actor);
      if (wProg > 0.01 && wProg < 0.995) {
        const gSock = sockets.primaryGrip || sockets.rightHand;
        const mSock = sockets.muzzle;
        if (gSock && mSock) {
          const mx = (gSock.x + mSock.x) * 0.5;
          const my = (gSock.y + mSock.y) * 0.5;
          const mz = (gSock.z + mSock.z) * 0.5;
          const gunLen = Math.hypot(mSock.x - gSock.x, mSock.y - gSock.y, mSock.z - gSock.z);
          const microRim = Math.max(6.5, Math.min(11.5, gunLen * 0.28));

          // Micro Cone 1 (0.00..0.68): Grip node (narrow) -> Micro Plane of Inertia (wide rim), clockwise (+1)
          if (wProg < 0.72) {
            const tM1 = Math.min(1, wProg / 0.68);
            drawTorusCone(
              ctx, snapshot, overlayPointFn,
              gSock.x, gSock.y, gSock.z,
              mx, my, mz,
              2.0, microRim,
              +1, config.turns * 0.65, tM1, 3,
              st.colorCore, st.colorGlow
            );
          }

          // Micro Cone 2 (0.26..1.00): Micro Plane of Inertia (wide rim) -> Muzzle Tip (narrow), counter-clockwise (-1)
          if (wProg > 0.24) {
            const tM2 = Math.min(1, (wProg - 0.24) / 0.76);
            drawTorusCone(
              ctx, snapshot, overlayPointFn,
              mx, my, mz,
              mSock.x, mSock.y, mSock.z,
              microRim, 1.8,
              -1, config.turns * 0.65, tM2, 3,
              st.colorCore, st.colorGlow
            );
          }

          // Micro focal node flare on Grip (entry) and traveling muzzle materialization front
          const gripPulse = pulseWindow(wProg, 0.0, 0.52);
          if (gripPulse > 0.04) {
            S_PT.x = gSock.x; S_PT.y = gSock.y; S_PT.z = gSock.z;
            drawCylinderNodeGlow(ctx, overlayPointFn(snapshot, S_PT), gripPulse * 0.72, st.colorCore, st.colorGlow);
          }
          const muzzlePulse = pulseWindow(wProg, 0.58, 1.0);
          if (muzzlePulse > 0.04) {
            S_PT.x = mSock.x; S_PT.y = mSock.y; S_PT.z = mSock.z;
            drawCylinderNodeGlow(ctx, overlayPointFn(snapshot, S_PT), muzzlePulse * 0.85, VORTEX_FILL_BODY, st.colorGlow);
          }
        }
      }
    }

    if (st.sparkFrames > 0 && st.mode === 0) {
      S_PT.x = S_ANCHOR.handX; S_PT.y = S_ANCHOR.handY; S_PT.z = S_ANCHOR.handZ;
      const h2D = overlayPointFn(snapshot, S_PT);
      drawImpactSpark(ctx, h2D, st.sparkFrames, st.colorCore, st.colorSpark);
    }

    return true;
  }


  // --- Quick Suit Swap (5-slot Gamepad R3 + Direction / PC 1-5) ---
  const SUIT_SLOTS = Object.freeze(['UP', 'RIGHT', 'DOWN', 'LEFT', 'NEUTRAL']);
  const SUIT_CHOICES = Object.freeze(['NONE', 'NINJA', 'CHEMIST', 'ARMOR', 'COWBOY']);
  const SUIT_LABELS = Object.freeze({
    NONE: 'NONE (NORMAL)',
    NINJA: 'NINJA SUIT',
    CHEMIST: 'CHEMIST SUIT',
    ARMOR: 'EXPLOSIVE ARMOR',
    COWBOY: 'COWBOY COSTUME'
  });
  const DEFAULT_SUIT_SLOTS = Object.freeze({
    UP: 'NINJA',
    RIGHT: 'CHEMIST',
    DOWN: 'ARMOR',
    LEFT: 'COWBOY',
    NEUTRAL: 'NONE'
  });

  function createSuitSlots(saved) {
    const out = {
      UP: DEFAULT_SUIT_SLOTS.UP,
      RIGHT: DEFAULT_SUIT_SLOTS.RIGHT,
      DOWN: DEFAULT_SUIT_SLOTS.DOWN,
      LEFT: DEFAULT_SUIT_SLOTS.LEFT,
      NEUTRAL: DEFAULT_SUIT_SLOTS.NEUTRAL
    };
    if (saved && typeof saved === 'object') {
      for (let i = 0; i < SUIT_SLOTS.length; i++) {
        const k = SUIT_SLOTS[i];
        if (typeof saved[k] === 'string' && SUIT_CHOICES.includes(saved[k])) out[k] = saved[k];
      }
    }
    return out;
  }

  function resolveRightStickSlot(rx, ry, deadzone) {
    const dz = Number.isFinite(deadzone) ? deadzone : 0.42;
    const x = Number(rx) || 0;
    const y = Number(ry) || 0;
    if (Math.hypot(x, y) < dz) return 'NEUTRAL';
    if (Math.abs(x) >= Math.abs(y)) return x > 0 ? 'RIGHT' : 'LEFT';
    return y < 0 ? 'UP' : 'DOWN';
  }

  function cycleSuitSlotValue(slots, slotName) {
    if (!slots || !SUIT_SLOTS.includes(slotName)) return 'NONE';
    const cur = slots[slotName] || 'NONE';
    const idx = SUIT_CHOICES.indexOf(cur);
    const next = SUIT_CHOICES[(idx + 1) % SUIT_CHOICES.length];
    slots[slotName] = next;
    return next;
  }

  // Resolves target suit for a quick-swap press:
  //   - Pressing the same suit twice returns 'NONE' (back to Normal / no suit).
  //   - Pressing an empty ('NONE') slot returns 'NONE' if currently wearing a suit.
  //   - Pressing a locked suit returns null (no-op).
  function resolveQuickSuitTarget(slotSuit, currentSuit, isOwnedFn) {
    const cur = currentSuit || 'NONE';
    const target = slotSuit || 'NONE';
    if (target === 'NONE') return cur !== 'NONE' ? 'NONE' : null;
    if (target === cur) return 'NONE';
    if (typeof isOwnedFn === 'function' && !isOwnedFn(target)) return null;
    return target;
  }

  return {
    config,
    SUIT_SLOTS,
    SUIT_CHOICES,
    SUIT_LABELS,
    DEFAULT_SUIT_SLOTS,
    createSuitSlots,
    resolveRightStickSlot,
    cycleSuitSlotValue,
    resolveQuickSuitTarget,
    createState,
    ensureState,
    trigger,
    update,
    torsoYawOffset,
    hipYawOffset,
    weaponDrawProgress,
    applyLeftHandPose,
    applyStandingStancePose,
    undrawWindow,
    resolveSolarVector,
    draw
  };
});
