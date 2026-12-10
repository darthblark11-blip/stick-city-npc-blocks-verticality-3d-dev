'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const LeonEV = require('./leon-ev.js');

function makeMockCtx() {
  let fills = 0, strokes = 0, paths = 0, rects = 0;
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'round',
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    beginPath() { paths++; },
    moveTo(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); },
    lineTo(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); },
    closePath() {},
    fill() { fills++; },
    stroke() { strokes++; },
    rect() { rects++; },
    fillRect() { rects++; fills++; },
    get counts() { return { fills, strokes, paths, rects }; },
  };
  return ctx;
}

test('LeonEV shared 3D template has 42u verticality, valid outward normals, 8 paint finishes, and LOD', () => {
  assert.equal(LeonEV.MODEL_ID, 'LEON_EV_1');
  assert.equal(LeonEV.ROOF_Z, 42);
  assert.equal(LeonEV.PALETTES.length, 8);
  assert.ok(LeonEV.FULL_FACES.length >= 45 && LeonEV.FULL_FACES.length <= 96);
  assert.equal(LeonEV.LOD_FACES.length, 6);

  for (const f of [...LeonEV.FULL_FACES, ...LeonEV.LOD_FACES]) {
    const len = Math.hypot(f.nx, f.ny, f.nz);
    assert.ok(Math.abs(len - 1) < 1e-6, 'face normal must be unit length');
    assert.equal(f.pts.length, f.n * 3);
    for (let i = 0; i < f.pts.length; i++) {
      assert.ok(Number.isFinite(f.pts[i]));
    }
  }
});

test('LeonEV draws full 3D fastback EVs across 360° rotations, headlight cones, deck cars, and heightfield', () => {
  const cars = LeonEV.PALETTES.map((_, idx) => LeonEV.createVehicle({
    x: idx * 140, y: 200, angle: (idx * Math.PI) / 4, colorIndex: idx, parked: idx > 0,
  }));

  // By day every car throws its sun shadow and its contact shadow (2 fills
  // each): headlights are the flashlight's beam, off while the sun is up.
  const dayCtx = makeMockCtx();
  LeonEV.drawShadows(cars, { drawingContext: dayCtx });
  assert.equal(dayCtx.counts.fills, cars.length * 2);
  // At night with no light rig, car 0 (on the move) paints its beam on the road.
  const ctx = makeMockCtx();
  const g = { drawingContext: ctx };
  globalThis.sceneLightDaylight = () => 0.2;
  try { LeonEV.drawShadows(cars, g); } finally { delete globalThis.sceneLightDaylight; }
  assert.equal(ctx.counts.fills, cars.length * 2 + 1);

  const before = ctx.counts.fills;
  LeonEV.drawBatch(cars, 0, cars.length, g);
  assert.ok(ctx.counts.fills - before >= cars.length * 14, 'each 3D EV renders sculpted front faces');

  const deckCtx = makeMockCtx();
  LeonEV.drawDeckCar(deckCtx, 100, 100, 0.5, 3, 28, 12);
  assert.ok(deckCtx.counts.fills >= 4);

  let heightRects = 0;
  const hg = {
    push() {}, pop() {}, translate() {}, rotate() {},
    rect() { heightRects++; },
  };
  globalThis.glRigMat = () => {};
  try {
    LeonEV.paintHeightBatch(hg, cars, 0.3);
    assert.equal(heightRects, cars.length * 2, 'each car paints lower body + raised cabin height');
  } finally {
    delete globalThis.glRigMat;
  }
});

test('LeonEV driving kinematics handles directional steering, reverse, braking, and wall sliding', () => {
  const parked = LeonEV.createVehicle({ x: 10, y: 20, angle: 0, parked: true });
  LeonEV.stepVehicle(parked, 0.016);
  assert.equal(parked.x, 10);
  assert.equal(parked.y, 20);
  assert.equal(parked.speed, 0);

  const ev = LeonEV.createVehicle({ x: 0, y: 0, angle: 0, parked: false });
  // Drive northeast (ix=0.7, iy=-0.7) for 0.5s
  for (let i = 0; i < 30; i++) LeonEV.driveVehicleFromInput(ev, 0.7, -0.7, false, 1 / 60);
  assert.ok(ev.speed > 150, 'EV should accelerate rapidly');
  assert.ok(ev.x > 5 && ev.y < -10, 'EV should steer smoothly northeast');

  // Hard brake
  LeonEV.driveVehicleFromInput(ev, 0, 0, true, 1 / 60);
  assert.equal(ev.braking, true);

  // Wall slide test: block X > 50, allow Y
  const blockedX = (nx) => nx <= 50;
  const wallEv = LeonEV.createVehicle({ x: 49, y: 0, angle: Math.PI * 0.25, parked: false });
  wallEv.speed = 200;
  LeonEV.stepVehicle(wallEv, 0.05, blockedX);
  assert.ok(wallEv.x <= 50, 'collision check prevents crossing blocked wall');
  assert.ok(wallEv.y < 0, 'wall slide preserves free axis movement');
});

test('CityDistrict spawns at 1001 Nicholson St, scrubs Joliet parking cars by >65%, and spawns Leon EVs', () => {
  const asset = JSON.parse(fs.readFileSync(path.join(__dirname, 'assets/city/joliet-downtown.json'), 'utf8'));
  const rawCarKind = asset.propKinds.indexOf('car');
  const rawCarCount = asset.props.filter((p) => p.k === rawCarKind).length;
  assert.ok(rawCarCount > 2500);

  const sandbox = {
    Math, Number, Array, Object, Set, Map, Float64Array, Float32Array, Int32Array, Uint8Array,
    LeonEV,
    location: { search: '?city=joliet' },
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'city-district.js'), 'utf8'), sandbox);

  const CD = sandbox.CityDistrict;
  CD.load(asset);
  CD.setEnabled(true);

  const sp = CD.spawn();
  assert.equal(sp.name, '1001 Nicholson St');
  assert.equal(sp.x, -36251);
  assert.equal(sp.y, 22435);

  let keptCars = 0;
  const colorSet = new Set();
  const minSq = (LeonEV.PARKING_MIN_SPACING - 0.5) ** 2;
  const g = asset.grid;
  for (let gy = 0; gy < g.rows; gy++) {
    for (let gx = 0; gx < g.cols; gx++) {
      const content = CD.chunkContent(g.cx0 + gx, g.cy0 + gy);
      const cars = content.cars;
      keptCars += cars.length;
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        assert.equal(c.isLeonEV, true);
        assert.equal(c.model, 'LEON_EV_1');
        colorSet.add(c.colorIndex);
        for (let j = i + 1; j < cars.length; j++) {
          const dx = c.x - cars[j].x, dy = c.y - cars[j].y;
          assert.ok(dx * dx + dy * dy >= minSq, 'cars in same chunk must respect min spacing');
        }
      }
    }
  }

  assert.ok(keptCars > 150);
  assert.ok(keptCars < rawCarCount * 0.35);
  assert.ok(colorSet.size >= 6);
});

test('game.js wires LeonEV driving, debug car spawn at 1001 Nicholson St, depth-sorting, and heightfield', () => {
  const gameSrc = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');
  assert.ok(gameSrc.includes('if (b.isParkingCar || b.isLeonEV) return 6;'));
  assert.ok(gameSrc.includes('function enterLeonEV(car)'));
  assert.ok(gameSrc.includes('function exitLeonEV()'));
  assert.ok(gameSrc.includes('function updatePlayerDrivingEV()'));
  assert.ok(gameSrc.includes('dbgEv.isDebugEV = true;'));
  assert.ok(gameSrc.includes('drawPromptBtn("DRIVE EV"'));
  assert.ok(gameSrc.includes('drawPromptBtn("EXIT EV"'));
});

test('v13 floaty EV driving: smooth angular momentum, lateral drift slip, and suspension roll/pitch/bob', () => {
  const car = LeonEV.createVehicle({ x: 0, y: 0, angle: 0, parked: false, colorIndex: 2 });
  // Accelerate north smoothly
  for (let i = 0; i < 30; i++) LeonEV.driveVehicleFromInput(car, 0, -1, false, 1 / 60);
  const cruiseSpeed = car.speed;
  assert.ok(cruiseSpeed > 120, 'car accelerates smoothly');
  assert.ok(Number.isFinite(car.visAngle) && Number.isFinite(car.suspZ) && car.suspZ > 0, 'suspension bob active');

  // Whip right at speed -> smooth steering, body roll, and non-zero lateral drift without snapping 90 deg in 1 frame
  const angleBefore = car.angle;
  LeonEV.driveVehicleFromInput(car, 1, 0, false, 1 / 60);
  const delta1 = Math.abs(car.angle - angleBefore);
  assert.ok(delta1 < 0.08, `steering must not snap in a single frame (got ${delta1})`);
  for (let i = 0; i < 15; i++) LeonEV.driveVehicleFromInput(car, 1, 0, false, 1 / 60);
  assert.ok(Math.abs(car.bodyRoll) > 0.005, 'cornering produces smooth body roll');

  // Release stick -> floaty coasting glide (does not slam to 0 instantly)
  const spdBeforeCoast = Math.abs(car.speed);
  for (let i = 0; i < 15; i++) LeonEV.driveVehicleFromInput(car, 0, 0, false, 1 / 60);
  assert.ok(Math.abs(car.speed) > spdBeforeCoast * 0.55, 'car glides smoothly when coasting');
});

test('v14 tank driving controls: pressure-sensitive gas ceiling, strict horizontal steering, and game.js v14 wiring', () => {
  // Partial R-trigger (0.3) vs Full R-trigger (1.0)
  const carHalf = LeonEV.createVehicle({ x: 0, y: 0, angle: 0, parked: false, colorIndex: 0 });
  const carFull = LeonEV.createVehicle({ x: 0, y: 0, angle: 0, parked: false, colorIndex: 0 });
  for (let i = 0; i < 90; i++) {
    LeonEV.driveVehicleTank(carHalf, 0.3, 0, 0, 1 / 60);
    LeonEV.driveVehicleTank(carFull, 1.0, 0, 0, 1 / 60);
  }
  assert.ok(carHalf.speed > 100 && carFull.speed > carHalf.speed + 120,
    `partial gas (${carHalf.speed.toFixed(1)}) should cruise noticeably slower than full gas (${carFull.speed.toFixed(1)})`);

  // Strict horizontal steering: +1 turns CW, -1 turns CCW
  const a0 = carFull.angle;
  for (let i = 0; i < 20; i++) LeonEV.driveVehicleTank(carFull, 0.6, 0, 1, 1 / 60);
  assert.ok(carFull.angle > a0 + 0.15, 'steerX = +1 turns clockwise');
  const aRight = carFull.angle;
  for (let i = 0; i < 30; i++) LeonEV.driveVehicleTank(carFull, 0.6, 0, -1, 1 / 60);
  assert.ok(carFull.angle < aRight - 0.1, 'steerX = -1 turns counter-clockwise');

  // Verify game.js v14 debug 100k score, analog R-trigger, touch ramp, nodal prompt, and 1s EXIT EV fade
  const fs = require('fs');
  const g = fs.readFileSync(require('path').join(__dirname, 'game.js'), 'utf8');
  assert.ok(g.includes('score = Math.max(score || 0, 100000);'));
  assert.ok(g.includes('function leonEVExitPromptAlpha()'));
  assert.ok(g.includes('function promptBtnRect(txt, target)'));
  assert.ok(g.includes('car._touchGasRamp'));
  assert.ok(g.includes('LeonEV.driveVehicleTank('));
});

test('v15 smooth dome roof, breakable windows with decals/shatter, driver hand relay, and 8-dir passenger drive-by', () => {
  const car = LeonEV.createVehicle({ x: 100, y: 100, angle: 0, parked: false, colorIndex: 5 });

  // 1. Breakable windows: takes 3 bullets with decals before shattering
  const h1 = LeonEV.damageWindow(car, 'front', 0.4, 0.5);
  assert.equal(h1.broken, false);
  assert.equal(car.windows.front.decals.length, 1);
  const h2 = LeonEV.damageWindow(car, 'front', 0.55, 0.45);
  assert.equal(h2.broken, false);
  assert.equal(car.windows.front.decals.length, 2);
  const h3 = LeonEV.damageWindow(car, 'front', 0.6, 0.5);
  assert.equal(h3.broken, true);
  assert.equal(h3.shatteredNow, true);
  assert.ok(car._glassShards && car._glassShards.length >= 10, 'shattering spawns glass shards');

  // 2. Driver drive-by hand relay:
  // Facing North (car.angle = 0 -> carFwdWorld = -PI/2).
  // Aiming West (-PI) => relAim = -PI/2 (< 0) => LEFT hand shoots with elbow outside driver window, RIGHT hand on wheel!
  const poseLeft = LeonEV.resolveDriverDriveByPose(car, -Math.PI);
  assert.equal(poseLeft.shootHand, 'LEFT');
  assert.equal(poseLeft.wheelHand, 'RIGHT');
  assert.ok(poseLeft.elbow.x < -22, 'left elbow extends slightly past outside of driver-side window');

  // Aiming NE (-PI/4) => relAim = +PI/4 (>= 0) => LEFT hand on wheel, RIGHT hand shoots & breaks own front windshield!
  const poseRight = LeonEV.resolveDriverDriveByPose(car, -Math.PI * 0.25);
  assert.equal(poseRight.shootHand, 'RIGHT');
  assert.equal(poseRight.wheelHand, 'LEFT');
  assert.equal(poseRight.selfWindowZone, 'front');

  // 3. One-handed weapon filter
  assert.equal(LeonEV.isOneHandedWeapon({ name: 'Pistol' }), true);
  assert.equal(LeonEV.isOneHandedWeapon({ name: 'Micro Draco' }), true);
  assert.equal(LeonEV.isOneHandedWeapon({ name: 'Rocket Launcher' }), false);

  // 4. 8-directional passenger drive-by animations (perched on window frame over hood/roof vs leaning out side)
  const seenDirs = new Set();
  for (let i = 0; i < 8; i++) {
    const rel = i * (Math.PI / 4);
    const p = LeonEV.resolvePassengerDriveByPose('FRONT_RIGHT', rel, i % 2 === 0);
    seenDirs.add(p.dirName);
    assert.equal(p.clearsOwnCar, true);
    if (p.dirName === 'N' || p.dirName === 'NW' || p.dirName === 'W' || p.dirName === 'SW' || p.dirName === 'S') {
      assert.equal(p.perchedOnFrame, true, `FRONT_RIGHT aiming ${p.dirName} must perch on window frame over hood/roof`);
      assert.ok(p.head.z > 42, 'perched passenger rises above roof rail');
    } else {
      assert.equal(p.perchedOnFrame, false, `FRONT_RIGHT aiming ${p.dirName} leans out side window`);
    }
  }
  assert.equal(seenDirs.size, 8, 'all 8 passenger drive-by directions covered');
});

test('v18 roadkill vector OBB hitbox, lethal vs non-lethal nudge severity, and game.js ragdoll wiring', () => {
  // Car facing North (angle = 0 -> front bumper at ly = -45, moving north vy = -380)
  const fastCar = LeonEV.createVehicle({ x: 100, y: 100, angle: 0, parked: false, colorIndex: 3 });
  fastCar.vx = 0; fastCar.vy = -380; fastCar.speed = 380;

  // Actor right in front-right of front bumper -> FRONT_BUMPER, LETHAL, spinSign = +1
  const frontHit = LeonEV.resolveVehicleActorHit(fastCar, { x: 112, y: 52, hp: 100, bodyW: 20 });
  assert.ok(frontHit);
  assert.equal(frontHit.zone, 'FRONT_BUMPER');
  assert.equal(frontHit.severity, 'LETHAL');
  assert.equal(frontHit.spinSign, 1);
  assert.ok(frontHit.damage >= 65);

  // Slow car bumping actor -> NUDGE (non-lethal simulated nudged fall)
  const slowCar = LeonEV.createVehicle({ x: 100, y: 100, angle: 0, parked: false, colorIndex: 1 });
  slowCar.vx = 0; slowCar.vy = -95; slowCar.speed = 95;
  const nudgeHit = LeonEV.resolveVehicleActorHit(slowCar, { x: 92, y: 52, hp: 100, bodyW: 20 });
  assert.ok(nudgeHit);
  assert.equal(nudgeHit.severity, 'NUDGE');
  assert.equal(nudgeHit.spinSign, -1);
  assert.ok(nudgeHit.damage > 0 && nudgeHit.damage < 30);

  // Actor outside OBB -> null
  assert.equal(LeonEV.resolveVehicleActorHit(fastCar, { x: 200, y: 100, hp: 100, bodyW: 20 }), null);

  // Verify game.js wiring for roadkill ragdoll + nudge fall
  const fs = require('fs');
  const g = fs.readFileSync(require('path').join(__dirname, 'game.js'), 'utf8');
  assert.ok(g.includes('function spawnRoadkillCorpse(e, hit, car)'));
  assert.ok(g.includes('function stepRoadkillRagdoll(c)'));
  assert.ok(g.includes('function startVehicleNudgeFall(e, hit, car)'));
  assert.ok(g.includes('function updateVehicleNudgeFalls()'));
});
