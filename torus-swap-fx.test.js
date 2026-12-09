'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const TorusSwapFX = require('./torus-swap-fx.js');

function makeMockCtx() {
  const ops = [];
  const scales = [];
  const strokeColors = [];
  const fillColors = [];
  return {
    ops,
    scales,
    strokeColors,
    fillColors,
    globalCompositeOperation: 'source-over',
    globalAlpha: 1,
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    save() { ops.push('save'); },
    restore() { ops.push('restore'); },
    translate(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); ops.push('translate'); },
    rotate(a) { assert.ok(Number.isFinite(a)); ops.push('rotate'); },
    scale(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); scales.push(x); ops.push('scale'); },
    beginPath() { ops.push('beginPath'); },
    closePath() { ops.push('closePath'); },
    moveTo(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); ops.push('moveTo'); },
    lineTo(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); ops.push('lineTo'); },
    quadraticCurveTo(cx, cy, x, y) {
      assert.ok(Number.isFinite(cx) && Number.isFinite(cy) && Number.isFinite(x) && Number.isFinite(y));
      ops.push('quadraticCurveTo');
    },
    arc(x, y, r) { assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(r)); ops.push('arc'); },
    ellipse(x, y, rx, ry) {
      assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(rx) && Number.isFinite(ry));
      ops.push('ellipse');
    },
    rect(x, y, w, h) { ops.push('rect'); },
    roundRect(x, y, w, h) { ops.push('roundRect'); },
    stroke() { strokeColors.push(this.strokeStyle); ops.push('stroke'); },
    fill() { fillColors.push(this.fillStyle); ops.push('fill'); },
    createRadialGradient() {
      return { addColorStop() {} };
    }
  };
}

function makeSnapshot() {
  return {
    pose: { chest: { x: 0, y: 0, z: 17 }, chestHeading: -Math.PI },
    sockets: {
      chest: { x: 0, y: 0, z: 17 },
      jetpackLeftCylTop: { x: 10, y: 5.8, z: 19.7 },
      jetpackLeftCylBottom: { x: 10, y: 5.8, z: 12.9 },
      jetpackRightCylTop: { x: 10, y: -5.8, z: 19.7 },
      jetpackRightCylBottom: { x: 10, y: -5.8, z: 12.9 },
      rightHand: { x: -14, y: -8, z: 22 },
      leftHand: { x: -8, y: 14, z: 29 }
    }
  };
}

const project = (_snap, pt) => ({ x: pt.x, y: pt.y - pt.z * 0.85 });
const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
const rotatePoint = (x, y, z, a) => ({
  x: x * Math.cos(a) - y * Math.sin(a),
  y: x * Math.sin(a) + y * Math.cos(a),
  z
});
const mockM = {
  elbow: (a, b, _u, _f, pole) => mix(mix(a, b, 0.5), pole, 0.35)
};
const mockR = { upper: 11.4, fore: 10.1, thigh: 15.5, shin: 15.5 };

function stepMs(actor, totalMs) {
  let rem = totalMs;
  while (rem > 0) {
    const dt = Math.min(50, rem);
    TorusSwapFX.update(actor, dt);
    rem -= dt;
  }
}

test('phase machine defaults to 920ms (0.25x feel) and sequences purple left receiver glow before red right projector glow', () => {
  assert.equal(TorusSwapFX.config.durationMs, 920);
  const actor = { aimAngle: -Math.PI * 0.5, isMoving: false };
  const st = TorusSwapFX.trigger(actor, 'weapon', { name: 'SHOTGUN' });
  assert.equal(st.active, true);
  assert.equal(st.phase, 1);

  // Early Phase 1 (~120ms): no cylinder glow yet (vortex heading into left hand relay first)
  stepMs(actor, 120);
  assert.equal(st.phase, 1);
  assert.equal(st.leftRecvGlow, 0);
  assert.equal(st.rightProjGlow, 0);

  // Phase 2 (~420ms total, ~46%): PURPLE left receiver glow peaks; RED right glow has not started yet
  stepMs(actor, 300);
  assert.equal(st.phase, 2);
  assert.ok(st.leftRecvGlow > 0.85, `expected purple left receiver glow peak, got ${st.leftRecvGlow}`);
  assert.equal(st.rightProjGlow, 0, 'red right projector glow must wait until after purple receiver glow');

  // Draw at purple peak and confirm purple (#a855f7) renders without red (#ef4444)
  const ctxPurple = makeMockCtx();
  TorusSwapFX.draw(ctxPurple, makeSnapshot(), actor, project, { sunX: 0.6, sunY: -0.5, sunZ: 0.5, night: 0, dayTime: 1.2 });
  assert.ok(ctxPurple.strokeColors.includes('#a855f7'), 'purple left receiver glow drawn');
  assert.ok(!ctxPurple.strokeColors.includes('#ef4444'), 'red glow not drawn during purple receiver peak');

  // Early-mid Phase 3 (~600ms total, ~65%): purple glow is gone; RED right projector glow peaks
  stepMs(actor, 180);
  assert.equal(st.phase, 3);
  assert.equal(st.leftRecvGlow, 0, 'purple receiver glow finished before red peak');
  assert.ok(st.rightProjGlow > 0.85, `expected red right projector glow peak, got ${st.rightProjGlow}`);

  const ctxRed = makeMockCtx();
  TorusSwapFX.draw(ctxRed, makeSnapshot(), actor, project, { sunX: 0.6, sunY: -0.5, sunZ: 0.5, night: 0, dayTime: 1.2 });
  assert.ok(ctxRed.strokeColors.includes('#ef4444'), 'red right projector glow drawn');

  // Complete (>920ms): cleanly resets to idle
  stepMs(actor, 380);
  assert.equal(st.active, false);
  assert.equal(st.phase, 0);
  assert.equal(st.leftRecvGlow, 0);
  assert.equal(st.rightProjGlow, 0);
});

test('initiating tornado relays through raised left hand first, then enters left cylinder', () => {
  const snap = makeSnapshot();
  const actor = { aimAngle: -Math.PI * 0.5, isMoving: false };
  TorusSwapFX.trigger(actor, 'weapon', { name: 'PISTOL' });

  // Early Phase 1 (~120ms, phaseT ~0.30 < 0.42): Stage 1A aims at leftHand (-8, 14, 29), NOT left cylinder yet
  stepMs(actor, 120);
  const ptsA = [];
  TorusSwapFX.draw(makeMockCtx(), snap, actor, (s, pt) => {
    ptsA.push({ x: pt.x, y: pt.y, z: pt.z });
    return project(s, pt);
  }, { sunX: 0.6, sunY: -0.5, sunZ: 0.5, night: 0, dayTime: 1.2 });
  const nearHand = ptsA.some((pt) => Math.hypot(pt.x - (-8), pt.y - 14) < 18 && Math.abs(pt.z - 29) < 25);
  assert.ok(nearHand, 'Stage 1A funnels toward left hand relay node');

  // Late Phase 1 (~340ms, phaseT ~0.84 > 0.62): Stage 1B relays from left hand into left cylinder top (10, 5.8, 19.7)
  stepMs(actor, 220);
  const ptsB = [];
  TorusSwapFX.draw(makeMockCtx(), snap, actor, (s, pt) => {
    ptsB.push({ x: pt.x, y: pt.y, z: pt.z });
    return project(s, pt);
  }, { sunX: 0.6, sunY: -0.5, sunZ: 0.5, night: 0, dayTime: 1.2 });
  const nearLeftCyl = ptsB.some((pt) => Math.hypot(pt.x - 10, pt.y - 5.8) < 6 && Math.abs(pt.z - 19.7) < 6);
  assert.ok(nearLeftCyl, 'Stage 1B relays from left hand into left cylinder top');
});

test('left hand sits south of head (day palm-up & night palm-down) and scales 25% smaller', () => {
  const actor = { aimAngle: -Math.PI * 0.5, isMoving: false };
  TorusSwapFX.trigger(actor, 'weapon', { name: 'PISTOL' });
  stepMs(actor, 240);

  const pDay = {
    head: { x: 0, y: 0, z: 30 },
    chest: { x: 0, y: 0, z: 17 },
    arms: [{ shoulder: { x: -6, y: 0, z: 24 }, elbow: { x: -10, y: -6, z: 21 }, fist: { x: -8, y: -12, z: 24 } }]
  };
  const pNight = {
    head: { x: 0, y: 0, z: 30 },
    chest: { x: 0, y: 0, z: 17 },
    arms: [{ shoulder: { x: -6, y: 0, z: 24 }, elbow: { x: -10, y: -6, z: 21 }, fist: { x: -8, y: -12, z: 24 } }]
  };

  assert.equal(TorusSwapFX.applyLeftHandPose(actor, pDay, mockM, mockR, rotatePoint, add, mix, actor.aimAngle, false), true);
  assert.equal(TorusSwapFX.applyLeftHandPose(actor, pNight, mockM, mockR, rotatePoint, add, mix, actor.aimAngle, true), true);
  assert.ok(pDay.arms[0].fist.y > pDay.head.y + 8, 'day palm south of head');
  assert.ok(pNight.arms[0].fist.y > pNight.head.y + 8, 'night palm-down south of head');
  assert.ok(pNight.arms[0].fist.z < pDay.arms[0].fist.z, 'night palm-down presses lower toward ground plane');

  const ctx = makeMockCtx();
  TorusSwapFX.draw(ctx, makeSnapshot(), actor, project, { sunX: 0.6, sunY: -0.5, sunZ: 0.5, night: 0, dayTime: 1.2 });
  assert.ok(ctx.scales.length > 0 && ctx.scales[0] <= 0.96, `expected 25% smaller hand scale, got ${ctx.scales[0]}`);
});

test('nighttime tracks other-hemisphere sun below flat plane and mirrors cylinder poles', () => {
  const outA = { x: 0, y: 0, z: 0, night: 0, isNight: false };
  const outB = { x: 0, y: 0, z: 0, night: 0, isNight: false };
  TorusSwapFX.resolveSolarVector({ night: 0.95, dayTime: Math.PI + 0.4 }, outA);
  TorusSwapFX.resolveSolarVector({ night: 0.95, dayTime: Math.PI * 2 - 0.4 }, outB);
  assert.equal(outA.isNight, true);
  assert.equal(outB.isNight, true);
  assert.ok(outA.z < 0 && outB.z < 0);
  assert.ok(outA.x < 0 && outB.x > 0);

  const snap = makeSnapshot();
  const actor = { aimAngle: -Math.PI * 0.5, isMoving: false };
  TorusSwapFX.trigger(actor, 'weapon', { name: 'SHOTGUN' });
  const recorded = [];
  const spyProject = (s, pt) => {
    recorded.push({ x: pt.x, y: pt.y, z: pt.z });
    return project(s, pt);
  };
  // Late Phase 1 (~360ms): Stage 1B relays into LEFT cylinder BOTTOM (z = 12.9) at night
  stepMs(actor, 360);
  TorusSwapFX.draw(makeMockCtx(), snap, actor, spyProject, { night: 0.95, dayTime: Math.PI + 1.1 });
  assert.ok(
    recorded.some((pt) => Math.abs(pt.x - 10) < 0.2 && Math.abs(pt.y - 5.8) < 0.2 && Math.abs(pt.z - 12.9) < 0.2),
    'night Phase 1B relay locks onto LEFT cylinder BOTTOM'
  );

  recorded.length = 0;
  stepMs(actor, 280); // Phase 3 at night -> RIGHT cylinder TOP (z = 19.7)
  TorusSwapFX.draw(makeMockCtx(), snap, actor, spyProject, { night: 0.95, dayTime: Math.PI + 1.1 });
  assert.ok(
    recorded.some((pt) => Math.abs(pt.x - 10) < 0.2 && Math.abs(pt.y - (-5.8)) < 0.2 && Math.abs(pt.z - 19.7) < 0.2),
    'night Phase 3 output & red glow lock onto RIGHT cylinder TOP'
  );
});

test('standing still blades hips and spreads feet into a triangle; moving keeps hips untouched', () => {
  const actor = { aimAngle: -Math.PI * 0.5, isMoving: false };
  TorusSwapFX.trigger(actor, 'weapon', { name: 'SMG' });
  stepMs(actor, 460);

  assert.ok(Math.abs(TorusSwapFX.hipYawOffset(actor, 0) + Math.PI * 0.5) < 1e-6);

  const p = {
    pelvis: { x: 0, y: 0, z: 10 },
    legs: [
      { hip: { x: 0, y: -4, z: 10 }, knee: { x: 0, y: -4, z: 5 }, ankle: { x: 0, y: -4, z: 1 }, heading: -Math.PI },
      { hip: { x: 0, y: 4, z: 10 }, knee: { x: 0, y: 4, z: 5 }, ankle: { x: 0, y: 4, z: 1 }, heading: -Math.PI }
    ]
  };
  assert.equal(TorusSwapFX.applyStandingStancePose(actor, p, mockM, mockR, rotatePoint, add, mix, -Math.PI, 0), true);
  const footSpan = Math.hypot(p.legs[0].ankle.x - p.legs[1].ankle.x, p.legs[0].ankle.y - p.legs[1].ankle.y);
  assert.ok(footSpan > 16);

  actor.isMoving = true;
  assert.equal(TorusSwapFX.hipYawOffset(actor, 0.8), 0);
  assert.equal(TorusSwapFX.applyStandingStancePose(actor, p, mockM, mockR, rotatePoint, add, mix, -Math.PI, 0.8), false);
});

test('weapon mode and suit mode render finite geometry across all 3 phases (day & night)', () => {
  const snap = makeSnapshot();
  for (const isNight of [false, true]) {
    const solar = isNight
      ? { night: 0.95, dayTime: Math.PI + 1.2 }
      : { sunX: 0.6, sunY: -0.5, sunZ: 0.5, night: 0, dayTime: 1.2 };
    for (const mode of ['weapon', 'suit']) {
      const actor = { aimAngle: -Math.PI * 0.5, isMoving: false };
      TorusSwapFX.trigger(actor, mode, mode === 'suit' ? 'NINJA' : { name: 'PARTICLE_BEAM' });
      const ctx = makeMockCtx();
      stepMs(actor, 160);
      assert.equal(TorusSwapFX.draw(ctx, snap, actor, project, solar), true);
      stepMs(actor, 300);
      assert.equal(TorusSwapFX.draw(ctx, snap, actor, project, solar), true);
      stepMs(actor, 260);
      assert.equal(TorusSwapFX.draw(ctx, snap, actor, project, solar), true);

      assert.ok(ctx.ops.includes('stroke'));
      if (mode === 'suit') assert.ok(ctx.ops.includes('ellipse'));
    }
  }
});

test('tornado negative space is filled with yellow-green body and matching-direction spiral bands', () => {
  const snap = makeSnapshot();
  const actor = { aimAngle: -Math.PI * 0.5, isMoving: false };
  TorusSwapFX.trigger(actor, 'weapon', { name: 'PISTOL' });
  stepMs(actor, 160);
  const ctx = makeMockCtx();
  TorusSwapFX.draw(ctx, snap, actor, project, { sunX: 0.6, sunY: -0.5, sunZ: 0.5, night: 0, dayTime: 1.2 });
  assert.ok(ctx.fillColors.includes('#a3e635'), 'yellow-green negative-space funnel body filled');
  assert.ok(ctx.strokeColors.includes('#bef264'), 'yellow-green interleaved spiral bands drawn');
});

test('game.js removeCurrentWeapon auto-swap ends on PISTOL (never TASER) and triggers torus swap FX', () => {
  const fs = require('node:fs');
  const gameSrc = fs.readFileSync(require.resolve('./game.js'), 'utf8');
  const m = gameSrc.match(/removeCurrentWeapon\(\)\s*\{[\s\S]*?\n\s*\}/);
  assert.ok(m, 'removeCurrentWeapon() found in game.js');
  const body = m[0];
  assert.ok(body.includes('let aW = [WEAPONS.PISTOL];'), 'fallback base is PISTOL');
  assert.ok(!body.includes('WEAPONS.TASER'), 'auto-swap when empty never falls back to TASER');
  assert.ok(body.includes("triggerPlayerTorusSwap('weapon', this.currentWeapon)"), 'auto-swap triggers torus swap FX');
});

test('weaponDrawProgress hides weapon during intake/manifold and draws 0 -> 1 from hand to muzzle in Phase 3', () => {
  const actor = { aimAngle: -Math.PI * 0.5, isMoving: false };
  // Idle -> full weapon drawn
  assert.equal(TorusSwapFX.weaponDrawProgress(actor), 1);

  // Suit swap -> weapon stays drawn (1)
  TorusSwapFX.trigger(actor, 'suit', 'NINJA');
  stepMs(actor, 200);
  assert.equal(TorusSwapFX.weaponDrawProgress(actor), 1);

  // Weapon swap -> 0 during Phase 1 & Phase 2, then monotonically grows 0 -> 1 during Phase 3
  TorusSwapFX.trigger(actor, 'weapon', { name: 'ASSAULT RIFLE' });
  stepMs(actor, 200); // Phase 1
  assert.equal(TorusSwapFX.weaponDrawProgress(actor), 0);
  stepMs(actor, 260); // Phase 2
  assert.equal(TorusSwapFX.weaponDrawProgress(actor), 0);

  let prev = 0;
  for (let i = 0; i < 9; i++) {
    stepMs(actor, 50);
    const p = TorusSwapFX.weaponDrawProgress(actor);
    assert.ok(p >= prev && p <= 1, `monotonic draw progress: ${prev} -> ${p}`);
    prev = p;
  }
  assert.equal(prev, 1, 'weapon finishes fully drawn by end of Phase 3');
});

test('quick suit swap maps R3 + 4 cardinal directions + neutral to 5 slots and toggles same suit back to normal', () => {
  assert.equal(TorusSwapFX.resolveRightStickSlot(0, 0), 'NEUTRAL');
  assert.equal(TorusSwapFX.resolveRightStickSlot(0.2, -0.2), 'NEUTRAL');
  assert.equal(TorusSwapFX.resolveRightStickSlot(0, -0.9), 'UP');
  assert.equal(TorusSwapFX.resolveRightStickSlot(0.9, 0.1), 'RIGHT');
  assert.equal(TorusSwapFX.resolveRightStickSlot(0.1, 0.9), 'DOWN');
  assert.equal(TorusSwapFX.resolveRightStickSlot(-0.9, -0.1), 'LEFT');

  const slots = TorusSwapFX.createSuitSlots();
  assert.equal(slots.UP, 'NINJA');
  assert.equal(TorusSwapFX.cycleSuitSlotValue(slots, 'UP'), 'CHEMIST');
  assert.equal(TorusSwapFX.cycleSuitSlotValue(slots, 'UP'), 'ARMOR');
  assert.equal(TorusSwapFX.cycleSuitSlotValue(slots, 'UP'), 'COWBOY');
  assert.equal(TorusSwapFX.cycleSuitSlotValue(slots, 'UP'), 'NONE');
  assert.equal(TorusSwapFX.cycleSuitSlotValue(slots, 'UP'), 'NINJA');

  const owned = (s) => s === 'NINJA' || s === 'COWBOY';
  assert.equal(TorusSwapFX.resolveQuickSuitTarget('NINJA', 'NONE', owned), 'NINJA');
  assert.equal(TorusSwapFX.resolveQuickSuitTarget('NINJA', 'NINJA', owned), 'NONE');
  assert.equal(TorusSwapFX.resolveQuickSuitTarget('CHEMIST', 'NONE', owned), null);
  assert.equal(TorusSwapFX.resolveQuickSuitTarget('NONE', 'COWBOY', owned), 'NONE');
  assert.equal(TorusSwapFX.resolveQuickSuitTarget('NONE', 'NONE', owned), null);
});

test('outdoors draws connecting Sun -> Plane of Inertia sky vortex; indoors keeps single vortex', () => {
  const snap = makeSnapshot();
  const actor = { aimAngle: -Math.PI * 0.5, isMoving: false };
  TorusSwapFX.trigger(actor, 'weapon', { name: 'PISTOL' });
  stepMs(actor, 80); // Early Phase 1

  const ptsOut = [];
  TorusSwapFX.draw(makeMockCtx(), snap, actor, (s, pt) => {
    ptsOut.push({ x: pt.x, y: pt.y, z: pt.z });
    return project(s, pt);
  }, { sunX: 0.6, sunY: -0.5, sunZ: 0.5, night: 0, dayTime: 1.2, isIndoors: false });

  const ptsIn = [];
  TorusSwapFX.draw(makeMockCtx(), snap, actor, (s, pt) => {
    ptsIn.push({ x: pt.x, y: pt.y, z: pt.z });
    return project(s, pt);
  }, { sunX: 0.6, sunY: -0.5, sunZ: 0.5, night: 0, dayTime: 1.2, isIndoors: true });

  const maxZOut = Math.max(...ptsOut.map((p) => p.z));
  const maxZIn = Math.max(...ptsIn.map((p) => p.z));
  assert.ok(maxZOut > maxZIn + 30, `outdoors connecting sky vortex reaches sun apex (maxZOut=${maxZOut.toFixed(1)} > maxZIn=${maxZIn.toFixed(1)})`);
});

test('solar vector aligns strictly opposite world-space shadow direction (NW shadow -> SE sun)', () => {
  const out = { x: 0, y: 0, z: 0, night: 0, isNight: false };
  // 11:00 AM at 38°N: shadows point North-West (shadowDx < 0, shadowDy < 0)
  TorusSwapFX.resolveSolarVector({ shadowDx: -0.42, shadowDy: -0.91, sunElev: 0.9, night: 0 }, out);
  assert.equal(out.isNight, false);
  assert.ok(out.x > 0.35, 'sun is East when shadow points West');
  assert.ok(out.y > 0.85, 'sun is South when shadow points North');
  assert.ok(out.z > 0, 'sun is above plane during day');

  // Verify projected Plane of Inertia stays South-East of player (never dragged North by oblique +Z)
  const snap = makeSnapshot();
  const actor = { aimAngle: -Math.PI * 0.5, isMoving: false };
  TorusSwapFX.trigger(actor, 'weapon', { name: 'PISTOL' });
  stepMs(actor, 60);
  const pts2D = [];
  TorusSwapFX.draw(makeMockCtx(), snap, actor, (s, pt) => {
    const p2 = project(s, pt);
    pts2D.push(p2);
    return p2;
  }, { shadowDx: -0.42, shadowDy: -0.91, sunElev: 0.9, night: 0, isIndoors: false });
  assert.ok(pts2D.some((p2) => p2.x > 80 && p2.y > 60), 'sky vortex projects from South-East opposite the NW shadow');
});

test('Phase 3 weapon draw manifests via micro double-torus chain (primaryGrip -> midpoint -> muzzle)', () => {
  const snap = makeSnapshot();
  snap.sockets.primaryGrip = { x: -14, y: -8, z: 22 };
  snap.sockets.muzzle = { x: -14, y: -54, z: 22 };
  const actor = { aimAngle: -Math.PI * 0.5, isMoving: false };
  TorusSwapFX.trigger(actor, 'weapon', { name: 'ASSAULT RIFLE' });

  // Mid Phase 3 (~660ms): both micro cones active around midpoint (-14, -31, 22)
  stepMs(actor, 660);
  const pts = [];
  const ctx = makeMockCtx();
  TorusSwapFX.draw(ctx, snap, actor, (s, pt) => {
    pts.push({ x: pt.x, y: pt.y, z: pt.z });
    return project(s, pt);
  }, { shadowDx: -0.42, shadowDy: -0.91, sunElev: 0.9, night: 0, isIndoors: false });

  const nearMidPlane = pts.some((pt) => Math.hypot(pt.x - (-14), pt.y - (-31)) < 12);
  const nearMuzzle = pts.some((pt) => Math.hypot(pt.x - (-14), pt.y - (-54)) < 8);
  assert.ok(nearMidPlane, 'micro double-torus flares at weapon midpoint plane of inertia');
  assert.ok(nearMuzzle, 'micro double-torus funnels into muzzle tip');
  assert.ok(ctx.fillColors.includes('#a3e635'), 'micro torus uses matching yellow-green negative-space fill');
});
