const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./terrain-heightfield');
const P = require('./terrain-physics');
const Player3DRefinement = require('./player3d-refinement');

test('computeRenderScale scales elevated plateaus up and deep canyons down smoothly', () => {
  assert.equal(P.computeRenderScale(0), 1);
  assert.equal(P.computeRenderScale(NaN), 1);
  assert.ok(P.computeRenderScale(100) > 1.20 && P.computeRenderScale(100) <= 1.38);
  assert.ok(P.computeRenderScale(-120) < 0.85 && P.computeRenderScale(-120) >= 0.82);
});

test('computeSlopeSpeedFactor slows uphill climbs monotonically and boosts moderate downhill stride', () => {
  // Synthetic linear slope via legacyElevFn: z(x, y) = 0.35 * x
  const slopeCtx = {
    isProtectedFlat: () => 0,
    legacyElevFn: (_b, x) => clampZ(x * 0.35),
  };
  function clampZ(v) { return Math.max(-180, Math.min(180, v)); }

  const flat = P.computeSlopeSpeedFactor(3, 0, 0, 0, 5, slopeCtx);
  const uphillGentle = P.computeSlopeSpeedFactor(3, 0, 0, 5, 10, slopeCtx);
  const uphillDirect = P.computeSlopeSpeedFactor(3, 0, 0, 10, 0, slopeCtx);
  const downhill = P.computeSlopeSpeedFactor(3, 0, 0, -10, 0, slopeCtx);

  assert.ok(Math.abs(flat - 1.0) < 0.02, `contour walk stays ~1.0 (${flat})`);
  assert.ok(uphillDirect < uphillGentle && uphillGentle < 1.0, `uphill slows monotonically (${uphillDirect} < ${uphillGentle} < 1)`);
  assert.ok(uphillDirect >= 0.42, 'uphill speed bounded >= 0.42');
  assert.ok(downhill > 1.03 && downhill <= 1.18, `downhill boosts speed (${downhill})`);
  assert.equal(P.computeSlopeSpeedFactor(3, 0, 0, 10, 0, { ...slopeCtx, shovelDepth: 1.2 }), 1.0);
});

test('computeSteepSlideVelocity triggers downhill drift on slick Tundra ice and steep scree', () => {
  const iceCtx = {
    isProtectedFlat: () => 0,
    legacyElevFn: (_b, x) => x * 0.52,
  };
  const slide = P.computeSteepSlideVelocity(5, 10, 0, 5.2, 'TU_ICEFIELD', 1 / 60, iceCtx);
  assert.equal(slide.sliding, true);
  assert.ok(slide.slideVx < -0.1, `slides downhill along -x (${slide.slideVx})`);
  assert.ok(Math.abs(slide.slideVy) < 1e-4);

  const flatSlide = P.computeSteepSlideVelocity(5, 0, 0, 0, 'TU_ICEFIELD', 1 / 60, {
    isProtectedFlat: () => 0,
    legacyElevFn: () => 0,
  });
  assert.equal(flatSlide.sliding, false);
});

test('resolveTerrainMovement blocks sheer cliff scarps, slides smoothly along iso-contours, and guards AI ledges', () => {
  // Sheer wall rising +90 units along +x between x=0 and x=30 (slope = 3.0 >> tan 38 deg)
  const cliffCtx = {
    isProtectedFlat: () => 0,
    legacyElevFn: (_b, x) => (x <= 0 ? 0 : x >= 30 ? 90 : x * 3.0),
  };

  // Direct head-on climb into sheer cliff is blocked
  const headOn = P.resolveTerrainMovement(3, -4, 0, 8, 0, 15, 0, cliffCtx);
  assert.equal(headOn.blockedByCliff, true);
  assert.equal(headOn.allowed, false);

  // Diagonal approach into sheer cliff slides cleanly along the Y iso-contour!
  const diag = P.resolveTerrainMovement(3, -4, 0, 6, 9, 15, 0, cliffCtx);
  assert.equal(diag.blockedByCliff, true);
  assert.equal(diag.slidAlongContour, true);
  assert.equal(diag.allowed, true);
  assert.ok(Math.abs(diag.resolvedY - 9) < 0.5, `slides freely along contour Y (${diag.resolvedY})`);

  // AI at top of cliff (x=34, z=90) refuses to walk off sheer 90-unit drop toward x=0
  const aiDrop = P.resolveTerrainMovement(3, 34, 0, 10, 0, 15, 90, { ...cliffCtx, isAI: true });
  assert.equal(aiDrop.blockedByLedge, true);
  assert.equal(aiDrop.allowed, false);

  // Player at top of cliff CAN dash off the ledge into a 3D launch!
  const playerDrop = P.resolveTerrainMovement(3, 34, 0, 10, 0, 15, 90, { ...cliffCtx, isAI: false });
  assert.equal(playerDrop.allowed, true);
  assert.equal(playerDrop.launchedOffLedge, true);
});

test('stepActorVerticalPhysics integrates ramp takeoff, 3D gravity arc, and >= 200-unit fatal falls', () => {
  const flatCtx = { isProtectedFlat: () => 0, legacyElevFn: () => 0 };

  // Non-fatal 120-unit drop
  const safeActor = { elevZ: 120, vz: 0, airborne: false };
  let safeRes = null;
  for (let i = 0; i < 120; i++) {
    safeRes = P.stepActorVerticalPhysics(safeActor, 3, 100, 100, 0, 0, 1 / 60, flatCtx);
    if (safeRes.landed) break;
  }
  assert.ok(safeRes && safeRes.landed, '120-unit drop lands');
  assert.equal(safeRes.fatalFall, false, '120-unit drop (< 200) is non-fatal');
  assert.ok(Math.abs(safeRes.fallDropDistance - 120) < 1);

  // Fatal 215-unit uninterrupted drop
  const highActor = { elevZ: 215, vz: 0, airborne: false };
  let fatalRes = null;
  for (let i = 0; i < 180; i++) {
    fatalRes = P.stepActorVerticalPhysics(highActor, 3, 100, 100, 0, 0, 1 / 60, flatCtx);
    if (fatalRes.landed) break;
  }
  assert.ok(fatalRes && fatalRes.landed, '215-unit drop lands');
  assert.equal(fatalRes.fatalFall, true, '>= 200-unit drop triggers fatalFall');
  assert.ok(fatalRes.landingImpactSpeed > 250);

  // Cushioned (jetpack) 240-unit descent is never fatal
  const jetActor = { elevZ: 240, vz: 0, airborne: false };
  let jetRes = null;
  for (let i = 0; i < 180; i++) {
    jetRes = P.stepActorVerticalPhysics(jetActor, 3, 100, 100, 0, 0, 1 / 60, { ...flatCtx, cushioned: true });
    if (jetRes.landed) break;
  }
  assert.equal(jetRes.fatalFall, false, 'cushioned landing suppresses fatalFall');
});

test('raycastTerrain3D blocks sight/bullets through intervening ridges while allowing high-ground overlook', () => {
  // Ridge wall at x in [80, 120] rising to z = +80
  const ridgeCtx = {
    isProtectedFlat: () => 0,
    legacyElevFn: (_b, x) => (x >= 80 && x <= 120 ? 80 : 0),
  };

  // Low shot from (0,0,18) to (200,0,18) hits the ridge near x=80
  const lowHit = P.raycastTerrain3D(3, 0, 0, 18, 200, 0, 18, ridgeCtx);
  assert.equal(lowHit.blocked, true);
  assert.ok(lowHit.hitX >= 76 && lowHit.hitX <= 85, `ray hits ridge front face (hitX=${lowHit.hitX.toFixed(1)})`);

  // High-ground overlook shot from atop ridge (100,0,98) down to target (220,0,18) is clear!
  const highClear = P.raycastTerrain3D(3, 100, 0, 98, 220, 0, 18, ridgeCtx);
  assert.equal(highClear.blocked, false);
});

test('createActorSlopeHooks integrates seamlessly with Player3DRefinement blood pools and corpse slope physics', () => {
  const slopeCtx = {
    isProtectedFlat: () => 0,
    legacyElevFn: (_b, x, y) => -0.32 * x - 0.06 * y,
  };
  const hooks = P.createActorSlopeHooks(3, 200, 100, undefined, slopeCtx);
  assert.ok(hooks.slopeX > 0.25, 'downhill gravity points toward +x');

  const pool = Player3DRefinement.buildVolumetricBloodPool(77, {
    baseRadius: 22,
    slopeX: hooks.slopeX,
    slopeY: hooks.slopeY,
  });
  assert.ok(pool.rivulets.length >= 1, 'Player3DRefinement generates downhill blood rivulets from terrain slope');

  const corpse = { id: { isPlayer: true }, x: 200, y: 100, bW: 21, bH: 27, bA: 0, aA: 0, bornAt: 55, dT: 0, fP: 1, backFacing: false };
  const pose = Player3DRefinement.solvePlayerCorpsePose(corpse, { yaw: 0 }, {
    progress: 1,
    floorHeightFn: hooks.floorHeightFn,
  });
  assert.ok(Number.isFinite(pose.head.z) && Number.isFinite(pose.pelvis.z));
});
