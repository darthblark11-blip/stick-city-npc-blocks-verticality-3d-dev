'use strict';
// TERRAIN IK: figures' boots stand on the ground under each of them. On a
// slope the higher boot steps up, its knee folding, and every sole lies along
// the ground; on flat ground nothing about a pose changes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./tools/headless/load.js');

function level2() {
  const h = load({ seed: 6 });
  const r = (c) => h.run(c);
  r(`Player3DRefinement.registerMeshes(PLAYER3D_ASSET); consumePauseControlInputs = () => {}; millis = () => 0;
     player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(2);
     if (typeof rightStick === 'undefined' || !rightStick) rightStick = { active: false, dx: 0, dy: 0, dist: 0 };
     if (typeof leftStick === 'undefined' || !leftStick) leftStick = { active: false, dx: 0, dy: 0, dist: 0 };
     doTick = true; isPaused = false; started = true; 'ok'`);
  return r;
}
const r = level2();
// A walkable slope of about 0.5 on the ridge north-east of the start.
const spot = JSON.parse(r(`(() => { const ec = _elevTerrainEnvCtx(); let best = null;
  for (let y = 300; y <= 1800; y += 20) for (let x = 3400; x <= 4900; x += 20) {
    const d = ElevatedTerrain.sampleDifferential(2, x, y, ec);
    if (d.isScarp || d.slopeTan < 0.42 || d.slopeTan > 0.58) continue;
    const k = Math.abs(d.slopeTan - 0.5); if (!best || k < best.k) best = { k, x, y, gx: d.gx, gy: d.gy, s: d.slopeTan };
  } return JSON.stringify(best); })()`));
const up = Math.atan2(spot.gy, spot.gx);
// An NPC's leg joints (figure units, relative to the actor) at a walk phase.
function npcLegs(x, y, heading, phase, moving = true) {
  return JSON.parse(r(`(() => { const n = new Character(${x}, ${y}, false, 'NORMAL');
    n.aimAngle = ${heading}; n.moveAngle = ${heading}; n.isMoving = ${moving}; n.gait = ${moving ? 0.35 : 0};
    n.walkCycle = ${phase} * 2 * Math.PI; frameCount++;
    return JSON.stringify(player3DPose(n).pose.legs.map((l) => ({ ax: l.ankle.x, ay: l.ankle.y, az: l.ankle.z, kz: l.knee.z, pitch: l.pitch || 0,
      reach: Math.hypot(l.ankle.x - l.hip.x, l.ankle.y - l.hip.y, l.ankle.z - l.hip.z) }))); })()`));
}

test('on flat ground a pose is unchanged: both boots at the flat height, soles level', () => {
  // The start compound is protected flat ground.
  assert.equal(r(`groundElev(600, 2800)`), 0);
  for (const ph of [0, 0.25, 0.5]) {
    const legs = npcLegs(600, 2800, 0.7, ph);
    const planted = legs.filter((l) => l.az < 1.6);
    assert.ok(planted.length >= 1);
    for (const l of planted) assert.ok(Math.abs(l.az - 1.5) < 1e-9 && Math.abs(l.pitch) < 0.1, JSON.stringify(l));
  }
});

test('walking up a slope: the leading boot stands higher by the slope, its toe lifted', () => {
  assert.ok(spot && spot.s > 0.42, 'a slope to stand on');
  const legs = npcLegs(spot.x, spot.y, up, 0);
  // Which boot is further uphill (along the gradient).
  const along = (l) => l.ax * Math.cos(up) + l.ay * Math.sin(up);
  const [lo, hi] = along(legs[0]) < along(legs[1]) ? legs : [legs[1], legs[0]];
  const sep = along(hi) - along(lo);
  assert.ok(sep > 4, `a stride (${sep})`);
  assert.ok(Math.abs(lo.az - 1.5) < 0.05, `the lower boot stands as on flat ground (${lo.az})`);
  // Higher by about slope x separation (the render scale is near 1 here).
  assert.ok(Math.abs((hi.az - lo.az) - spot.s * sep) < 1.2, `step ${hi.az - lo.az} vs ${spot.s * sep}`);
  assert.ok(hi.reach < lo.reach - 2, `the higher leg folds: hip to ankle ${hi.reach.toFixed(1)} vs ${lo.reach.toFixed(1)}`);
  for (const l of legs) assert.ok(l.pitch < -0.3, `toe up the slope (${l.pitch})`);
  // Downhill: the soles tip the other way.
  for (const l of npcLegs(spot.x, spot.y, up + Math.PI, 0)) assert.ok(l.pitch > 0.3, `toe down the slope (${l.pitch})`);
});

test('standing across a slope: the uphill boot stands higher', () => {
  const legs = npcLegs(spot.x, spot.y, up + Math.PI / 2, 0, false);
  const along = (l) => l.ax * Math.cos(up) + l.ay * Math.sin(up);
  const [lo, hi] = along(legs[0]) < along(legs[1]) ? legs : [legs[1], legs[0]];
  const sep = along(hi) - along(lo);
  assert.ok(sep > 6, `the stance's width across the slope (${sep})`);
  assert.ok(Math.abs((hi.az - lo.az) - spot.s * sep) < 1.2, `step ${hi.az - lo.az} vs ${spot.s * sep}`);
});

test('the step between the boots is capped on the steepest ground', () => {
  // Find the steepest walkable ground near the bluff north of the start.
  const steep = JSON.parse(r(`(() => { const ec = _elevTerrainEnvCtx(); let best = null;
    for (let y = -6700; y <= -5800; y += 25) for (let x = 900; x <= 1900; x += 25) {
      const d = ElevatedTerrain.sampleDifferential(2, x, y, ec);
      if (!best || d.slopeTan > best.s) best = { x, y, gx: d.gx, gy: d.gy, s: d.slopeTan };
    } return JSON.stringify(best); })()`));
  const u = Math.atan2(steep.gy, steep.gx);
  for (const ph of [0, 0.5]) {
    const legs = npcLegs(steep.x, steep.y, u, ph);
    assert.ok(Math.abs(legs[0].az - legs[1].az) <= 8 * 1.18 + 2.5 + 1e-6, JSON.stringify(legs));   // spread cap + swing lift
    for (const l of legs) assert.ok(Math.abs(l.pitch) <= 0.45 + 0.6 + 1e-9);
  }
});

test('the player\'s own foot IK stands on the slope too', () => {
  r(`player.x = ${spot.x}; player.y = ${spot.y - 30}; player.aimAngle = ${up}; player.moveAngle = ${up};
     player.isMoving = true; player.gait = 0.4; player._playerFootIK = null; player._playerTurnCascade = null; player._standingMotion = null; 'ok'`);
  for (let f = 0; f < 50; f++)
    r(`frameCount++; player.x += ${Math.cos(up) * 1.2}; player.y += ${Math.sin(up) * 1.2}; player.walkCycle = (player.walkCycle || 0) + 0.16; updateStandingFacing(player, 16.67); 'ok'`);
  const legs = JSON.parse(r(`JSON.stringify(player3DPose(player).pose.legs.map((l) => ({ az: l.ankle.z, pitch: l.pitch || 0 })))`));
  assert.ok(r(`!!player._playerFootIK`), 'the player\'s foot IK is running');
  assert.ok(Math.abs(legs[0].az - legs[1].az) > 2.5, `one boot higher (${JSON.stringify(legs)})`);
  assert.ok(Math.min(legs[0].az, legs[1].az) > 1.2, 'the lower boot is not sunk below the ground');
  assert.ok(legs.every((l) => l.pitch < -0.1), 'soles up the slope');
});
