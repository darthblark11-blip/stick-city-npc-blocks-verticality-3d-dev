const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('./player3d-refinement.js');

function validateMesh(name, mesh) {
  assert.ok(mesh, `${name} should exist`);
  const { positions: p, normals: n, indices: ix, materialGroups } = mesh;
  assert.ok(Array.isArray(p) && p.length > 0 && p.length % 3 === 0, `${name}: valid positions`);
  assert.ok(Array.isArray(n) && n.length === p.length, `${name}: normals match positions`);
  assert.ok(Array.isArray(ix) && ix.length > 0 && ix.length % 3 === 0, `${name}: valid indices`);

  for (let i = 0; i < p.length; i++) {
    assert.ok(Number.isFinite(p[i]) && Number.isFinite(n[i]), `${name}: finite geometry at ${i}`);
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]);
    assert.ok(l >= 0.99 && l <= 1.01, `${name}: unit normal length ${l}`);
  }
  const verts = p.length / 3;
  for (let i = 0; i < ix.length; i++) {
    assert.ok(Number.isInteger(ix[i]) && ix[i] >= 0 && ix[i] < verts, `${name}: index in range`);
  }
  assert.ok(Array.isArray(materialGroups) && materialGroups.length > 0, `${name}: materialGroups`);
  for (const g of materialGroups) {
    assert.ok(Number.isInteger(g.start) && g.start >= 0 && g.start % 3 === 0);
    assert.ok(Number.isInteger(g.count) && g.count > 0 && g.count % 3 === 0);
    assert.ok(g.start + g.count <= ix.length);
  }
}

test('procedural player meshes pass strict WebGL geometry validation', () => {
  const asset = { schemaVersion: 1, meshes: {} };
  assert.equal(R.registerMeshes(asset), true);
  const expected = [
    'player_head_sphere',
    'player_face_idle',
    'player_face_stealth',
    'player_face_suspicious',
    'player_face_alert',
    'player_face_combat',
    'player_face_hurt',
    'player_face_critical',
    'player_hair_tactical',
    'player_collar',
    'player_belt',
    'player_shoulder_cap',
    'player_elbow_cuff',
    'player_knee_pad',
    'player_glove',
    'player_boot_detailed',
    'player_chest_rig',
    'player_scarf',
  ];
  for (const name of expected) {
    validateMesh(name, asset.meshes[name]);
  }
});

test('axialPostureFrame stays orthonormal, right-handed, and horizontal through full 360 prone roll', () => {
  const pitch = Math.PI * 0.5;
  for (const heading of [0, 0.7, Math.PI, -1.2]) {
    for (let deg = -180; deg <= 180; deg += 30) {
      const roll = (deg * Math.PI) / 180;
      const f = R.axialPostureFrame(heading, pitch, roll, 0);
      const lx = Math.hypot(f.x.x, f.x.y, f.x.z);
      const ly = Math.hypot(f.y.x, f.y.y, f.y.z);
      const lz = Math.hypot(f.z.x, f.z.y, f.z.z);
      assert.ok(Math.abs(lx - 1) < 1e-6);
      assert.ok(Math.abs(ly - 1) < 1e-6);
      assert.ok(Math.abs(lz - 1) < 1e-6);
      // Orthogonality
      const dxy = f.x.x * f.y.x + f.x.y * f.y.y + f.x.z * f.y.z;
      const dyz = f.y.x * f.z.x + f.y.y * f.z.y + f.y.z * f.z.z;
      const dzx = f.z.x * f.x.x + f.z.y * f.x.y + f.z.z * f.x.z;
      assert.ok(Math.abs(dxy) < 1e-6 && Math.abs(dyz) < 1e-6 && Math.abs(dzx) < 1e-6);
      // Right-handed determinant = +1
      const cx = f.x.y * f.y.z - f.x.z * f.y.y;
      const cy = f.x.z * f.y.x - f.x.x * f.y.z;
      const cz = f.x.x * f.y.y - f.x.y * f.y.x;
      const det = cx * f.z.x + cy * f.z.y + cz * f.z.z;
      assert.ok(Math.abs(det - 1) < 1e-6, `det should be +1, got ${det}`);
      // Spine z must remain horizontal (never pop vertically upright at 90 deg roll!)
      assert.ok(Math.abs(f.z.z) < 1e-6, `spine z.z must stay 0 at roll=${deg}deg, got ${f.z.z}`);
    }
  }
  // Verify exact belly/side/supine chest orientations at heading = 0
  const belly = R.axialPostureFrame(0, pitch, 0, 0);
  assert.ok(belly.x.z < -0.99, 'belly-down chest points -Z');
  const sideR = R.axialPostureFrame(0, pitch, Math.PI * 0.5, 0);
  assert.ok(sideR.x.y > 0.99, 'side-roll +90 chest faces +Y');
  const supine = R.axialPostureFrame(0, pitch, Math.PI, 0);
  assert.ok(supine.x.z > 0.99, 'supine chest points +Z');
});

test('solvePronePose: prone idle props chest and head with grounded elbows and splayed legs', () => {
  const pose = R.solvePronePose({
    heading: 0, aimAngle: 0, moveAngle: 0, floor: 1, crouch: 0,
    size: 1, bw: 21, bh: 27, cycle: 0, motion: 0, frame: 0, air: 0,
    rollBlend: 1, dive: null, isArmed: true, weaponHands: 1, pistol: true,
  });
  assert.equal(pose.reworkedProne, true);
  assert.ok(pose.head.z > pose.chest.z + 2, 'head propped above chest');
  assert.ok(pose.chest.z > pose.pelvis.z + 1.2, 'chest propped above pelvis');
  assert.equal(pose.legs.length, 2);
  assert.equal(pose.arms.length, 2);
  assert.ok(pose.legs[0].ankle.y < -6 && pose.legs[1].ankle.y > 6, 'relaxed V-splayed prone legs');
});

test('solvePronePose: 3-phase prone dive lifts entire body in true 3D Z mid-flight', () => {
  const midFlight = R.solvePronePose({
    heading: 0, aimAngle: 0, moveAngle: 0, floor: 1, crouch: 0,
    size: 1, bw: 21, bh: 27, cycle: 0, motion: 1, frame: 10, air: 0,
    rollBlend: 0, dive: { active: true, landed: false, t: 0.44 }, isArmed: true, weaponHands: 1,
  });
  const impact = R.solvePronePose({
    heading: 0, aimAngle: 0, moveAngle: 0, floor: 1, crouch: 0,
    size: 1, bw: 21, bh: 27, cycle: 0, motion: 0, frame: 20, air: 0,
    rollBlend: 0, dive: { active: true, landed: false, t: 0.88 }, isArmed: true, weaponHands: 1,
  });
  assert.ok(midFlight.pelvis.z > 13, `pelvis should be airborne mid-dive, got ${midFlight.pelvis.z}`);
  assert.ok(midFlight.chest.z > 16, `chest should be airborne mid-dive, got ${midFlight.chest.z}`);
  assert.ok(midFlight.legs[0].ankle.z > 7, 'trailing boots lifted off ground mid-dive');
  assert.ok(impact.chest.z < 7, `chest should compress back to ground on impact, got ${impact.chest.z}`);
});

test('solvePronePose: contralateral leopard crawl advances opposite arm and knee with counter-yaw', () => {
  const pA = R.solvePronePose({
    heading: 0, aimAngle: 0, moveAngle: 0, floor: 1, crouch: 0,
    size: 1, bw: 21, bh: 27, cycle: Math.PI * 0.5, motion: 1, frame: 10, air: 0,
    rollBlend: 0, dive: null, isArmed: false,
  });
  const pB = R.solvePronePose({
    heading: 0, aimAngle: 0, moveAngle: 0, floor: 1, crouch: 0,
    size: 1, bw: 21, bh: 27, cycle: Math.PI * 1.5, motion: 1, frame: 20, air: 0,
    rollBlend: 0, dive: null, isArmed: false,
  });
  // At cycle = PI/2, left arm (-1) & right leg (+1) advance forward; opposite at 3*PI/2
  assert.ok(pA.arms[0].fist.x > pA.arms[1].fist.x + 8, 'left arm reaches far ahead of right arm');
  assert.ok(pA.legs[1].knee.x > pA.legs[0].knee.x + 7, 'right knee hikes far ahead of left knee (contralateral)');
  assert.ok(pB.arms[1].fist.x > pB.arms[0].fist.x + 8, 'right arm reaches ahead on opposite half-cycle');
  assert.ok(pB.legs[0].knee.x > pB.legs[1].knee.x + 7, 'left knee hikes ahead on opposite half-cycle');
  // Pelvis and chest counter-rotate in yaw
  assert.ok(pA.hipHeading > 0.1 && pA.chestHeading < -0.1, 'pelvis & shoulders counter-yaw during crawl');
});

test('solvePronePose: 90 deg side-prop and 180 deg supine firing keep spine horizontal and raise supine knees', () => {
  const sideProp = R.solvePronePose({
    heading: 0, aimAngle: Math.PI * 0.5, moveAngle: 0, floor: 1, crouch: 0,
    size: 1, bw: 21, bh: 27, cycle: 0, motion: 0, frame: 0, air: 0,
    rollBlend: 1, dive: null, isArmed: true, weaponHands: 1, pistol: true,
  });
  // Spine stays horizontal while chest turns toward +Y
  assert.ok(Math.abs(sideProp.chestBasis.z.z) < 0.25, 'side-prop spine stays near horizontal');
  assert.ok(sideProp.chestBasis.x.y > 0.75, 'side-prop chest faces +Y aim direction');
  assert.ok(sideProp.arms[0].elbow.z < 3.0, 'support left elbow plants near ground');
  assert.ok(sideProp.legs[1].knee.z > sideProp.legs[0].knee.z + 2.5, 'top leg braces higher than bottom leg');

  const supine = R.solvePronePose({
    heading: 0, aimAngle: Math.PI, moveAngle: 0, floor: 1, crouch: 0,
    size: 1, bw: 21, bh: 27, cycle: 0, motion: 0, frame: 0, air: 0,
    rollBlend: 1, dive: null, isArmed: true, weaponHands: 1, pistol: true,
  });
  assert.ok(supine.chestBasis.x.z > 0.75, 'supine chest faces sky (+Z)');
  assert.ok(supine.head.z > supine.pelvis.z + 4, 'supine head curled up off ground');
  assert.ok(supine.legs[0].knee.z > supine.pelvis.z + 4.5, 'left knee raised high in supine');
  assert.ok(supine.legs[1].knee.z > supine.pelvis.z + 4.5, 'right knee raised high in supine');
  assert.ok(supine.legs[0].ankle.z < 2.5 && supine.legs[1].ankle.z < 2.5, 'both boots planted near ground');
});

test('applyViewDepth applies zoom-invariant oblique tilt while preserving pivotZ = 0 and explicit views', () => {
  const baseView = { enabled: true, offsetX: 0, offsetY: 0, height: 1000, invH: 0.001, pivotZ: 0, scale: 2, actorScale: 1 };
  const identityScaled = { a: 2, b: 0, c: 0, d: 2, e: 720, f: 450 };
  const tilted = R.applyViewDepth(baseView, null, null, identityScaled, 4, 1440, 900, 2, 1, 36);
  assert.equal(tilted.pivotZ, 0);
  const ratio = tilted.offsetY / tilted.height;
  assert.ok(Math.abs(ratio - (-R.OBLIQUE_TILT)) < 1e-6, `expected tilt ratio ${-R.OBLIQUE_TILT}, got ${ratio}`);
  // Explicit camera descriptor must pass through unmodified
  const explicitOut = R.applyViewDepth(baseView, null, { enabled: true }, identityScaled, 4, 1440, 900, 2, 1, 36);
  assert.strictEqual(explicitOut, baseView);
});

test('setObliqueTilt moves the live view tilt; explicit views never see it, and it rests at OBLIQUE_TILT', () => {
  const baseView = { enabled: true, offsetX: 0, offsetY: 0, height: 1000, invH: 0.001, pivotZ: 0, scale: 2, actorScale: 1 };
  const identityScaled = { a: 2, b: 0, c: 0, d: 2, e: 720, f: 450 };
  assert.equal(R.obliqueTilt(), R.OBLIQUE_TILT, 'rests at OBLIQUE_TILT');
  assert.equal(R.obliqueSide(), 0, 'and square');
  try {
    assert.equal(R.setObliqueTilt(0.36), 0.36);
    const tilted = R.applyViewDepth(baseView, null, null, identityScaled, 4, 1440, 900, 2, 1, 36);
    assert.ok(Math.abs(tilted.offsetY / tilted.height + 0.36) < 1e-9, `tilt ratio ${tilted.offsetY / tilted.height}`);
    assert.equal(tilted.offsetX, 0, 'no sideways offset');
    assert.equal(tilted.obliqueTilt, 0.36);
    // Sideways, through a rotated actor frame: tops move toward screen right.
    R.setObliqueTilt(0.2, 0.16);
    const rotated = { a: 0, b: 2, c: -2, d: 0, e: 720, f: 450 };
    const side = R.applyViewDepth(baseView, null, null, rotated, 4, 1440, 900, 2, 1, 36);
    const top = { x: side.offsetX * 0.1, y: side.offsetY * 0.1 };
    const screenX = rotated.a * top.x + rotated.c * top.y, screenY = rotated.b * top.x + rotated.d * top.y;
    assert.ok(Math.abs(screenX / 2 - 0.16 * side.height * 0.1) < 1e-6, `screen x ${screenX}`);
    assert.ok(Math.abs(screenY / 2 + 0.2 * side.height * 0.1) < 1e-6, `screen y ${screenY}`);
    assert.equal(side.obliqueSide, 0.16);
    assert.strictEqual(R.applyViewDepth(baseView, null, { enabled: true }, identityScaled, 4, 1440, 900, 2, 1, 36), baseView);
    assert.equal(R.setObliqueTilt(5, -5), 0.6, 'held to 0.6');
    assert.equal(R.obliqueSide(), -0.6, 'side held to -0.6');
    assert.equal(R.setObliqueTilt(NaN, NaN), R.OBLIQUE_TILT, 'garbage puts it back at rest');
    assert.equal(R.obliqueSide(), 0, 'and square');
  } finally {
    R.setObliqueTilt(R.OBLIQUE_TILT);
  }
});

test('player restores original proportions with slightly skinnier arms, spherical earless head, HUD emoji faces, and no hair by default', () => {
  const asset = { schemaVersion: 1, meshes: {} };
  R.registerMeshes(asset);

  // Verify spherical head mesh has uniform radius ~1.0 (no egg distortion, no ears)
  const sphere = asset.meshes.player_head_sphere;
  for (let i = 0; i < sphere.positions.length; i += 3) {
    const r = Math.hypot(sphere.positions[i], sphere.positions[i + 1], sphere.positions[i + 2]);
    assert.ok(Math.abs(r - 1.0) < 1e-4, `head sphere vertex radius must be 1.0, got ${r}`);
  }

  // Standing proportions: original torso/shoulders preserved, arms slightly skinnier (~0.83x)
  const player = { isPlayer: true, bodyW: 21, bodyH: 27, aimAngle: 0, gait: 0, isArmed: true };
  const standPose = {
    articulatedStanding: true,
    chestHeading: 0,
    hipHeading: 0,
    head: { x: 0, y: 0, z: 30 },
    chest: { x: 0, y: 0, z: 17 },
    pelvis: { x: -4, y: 0, z: 10 },
    arms: [
      { side: -1, shoulder: { x: 0, y: -14, z: 24 }, elbow: { x: 5, y: -13, z: 21 }, fist: { x: 10, y: -11, z: 24 }, widths: [8.4, 7.56, 5.64] },
      { side: 1, shoulder: { x: 0, y: 12, z: 24 }, elbow: { x: 8, y: 11, z: 21 }, fist: { x: 16, y: 8, z: 24 }, widths: [8.4, 7.56, 5.64] },
    ],
    legs: [
      { hip: { x: -4, y: -5, z: 10 }, knee: { x: 0, y: -5, z: 6 }, ankle: { x: 4, y: -5, z: 1 } },
      { hip: { x: -4, y: 5, z: 10 }, knee: { x: 0, y: 5, z: 6 }, ankle: { x: 4, y: 5, z: 1 } },
    ],
  };
  R.refinePlayerVerticalPose(player, standPose, { frame: 0, motion: 0, air: 0, crouch: 0, floor: 0, cycle: 0 });
  const shoulderSpan = Math.hypot(
    standPose.arms[1].shoulder.x - standPose.arms[0].shoulder.x,
    standPose.arms[1].shoulder.y - standPose.arms[0].shoulder.y
  );
  assert.ok(shoulderSpan >= 25.5, `expected original shoulder span preserved (>= 25.5), got ${shoulderSpan}`);
  assert.equal(standPose.torsoWidth, undefined, 'original torsoWidth must not be artificially narrowed');
  assert.ok(standPose.arms[0].widths[0] > 6.5 && standPose.arms[0].widths[0] < 7.4, `expected slightly skinnier upper arm (~6.97), got ${standPose.arms[0].widths[0]}`);
  assert.ok(standPose.arms[0].foreWidth > 5.0 && standPose.arms[0].foreWidth < 6.0, `expected slightly skinnier forearm (~5.51), got ${standPose.arms[0].foreWidth}`);

  // Spherical head swap + HUD emoji face sync + hair omitted by default
  const basis = R.axialPostureFrame(0, 0, 0, 0);
  const makeParts = () => [
    { part: 'head', mesh: 'head', matrix: new Float32Array([5.5,0,0,0, 0,5.5,0,0, 0,0,5.5,0, 0,0,30,1]) },
    { part: 'torso', mesh: 'torso', matrix: new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,21,1]) },
    { part: 'pelvis', mesh: 'pelvis', matrix: new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, -4,0,15,1]) },
  ];

  const partsIdle = makeParts();
  R.appendPlayerDetailParts({
    c: player,
    p: standPose,
    parts: partsIdle,
    sockets: {},
    palette: { shirt: [200, 30, 30], pants: [30, 80, 180], skin: [235, 180, 140], boot: [38, 42, 48] },
    basis, hipBasis: basis, headBasis: basis,
    headRadius: 5.5,
    R: { upperW: 8.4, foreW: 6.72, shinW: 7.36, foot: 8.4, hand: 6.8 },
    widthScale: 1,
    options: {},
    selected: () => true,
    hitFlash: false,
    armored: false, chemist: false, ninja: false, cowboy: false,
    assetMeshes: asset.meshes,
    hudFaceState: 0,
  });
  assert.equal(partsIdle.find((q) => q.part === 'head').mesh, 'player_head_sphere', 'player head uses smooth spherical mesh');
  const idleFace = partsIdle.find((q) => q.part === 'player_face_expr');
  assert.ok(idleFace, 'simple HUD emoji face attached');
  assert.equal(idleFace.mesh, 'player_face_idle');
  assert.equal(partsIdle.some((q) => q.part === 'player_face_detail'), false, 'no ears/nose face_detail part');
  assert.equal(partsIdle.some((q) => q.part === 'player_hair'), false, 'hair must not be attached by default');

  // Verify HUD state transitions (combat = 4, hurt = 5)
  const partsCombat = makeParts();
  R.appendPlayerDetailParts({
    c: player, p: standPose, parts: partsCombat, sockets: {},
    palette: { shirt: [200, 30, 30], pants: [30, 80, 180], skin: [235, 180, 140], boot: [38, 42, 48] },
    basis, hipBasis: basis, headBasis: basis, headRadius: 5.5,
    R: { upperW: 8.4, foreW: 6.72, shinW: 7.36, foot: 8.4, hand: 6.8 },
    widthScale: 1, options: {}, selected: () => true, hitFlash: false,
    armored: false, chemist: false, ninja: false, cowboy: false,
    assetMeshes: asset.meshes, hudFaceState: 4,
  });
  assert.equal(partsCombat.find((q) => q.part === 'player_face_expr').mesh, 'player_face_combat');

  const partsHurt = makeParts();
  R.appendPlayerDetailParts({
    c: player, p: standPose, parts: partsHurt, sockets: {},
    palette: { shirt: [200, 30, 30], pants: [30, 80, 180], skin: [235, 180, 140], boot: [38, 42, 48] },
    basis, hipBasis: basis, headBasis: basis, headRadius: 5.5,
    R: { upperW: 8.4, foreW: 6.72, shinW: 7.36, foot: 8.4, hand: 6.8 },
    widthScale: 1, options: {}, selected: () => true, hitFlash: false,
    armored: false, chemist: false, ninja: false, cowboy: false,
    assetMeshes: asset.meshes, hudFaceState: 5,
  });
  assert.equal(partsHurt.find((q) => q.part === 'player_face_expr').mesh, 'player_face_hurt');

  // Hair activates cleanly when calendar hairGrowthStage > 0
  const partsWithGrowth = makeParts();
  R.appendPlayerDetailParts({
    c: { ...player, hairGrowthStage: 0.5 }, p: standPose, parts: partsWithGrowth, sockets: {},
    palette: { shirt: [200, 30, 30], pants: [30, 80, 180], skin: [235, 180, 140], boot: [38, 42, 48] },
    basis, hipBasis: basis, headBasis: basis, headRadius: 5.5,
    R: { upperW: 8.4, foreW: 6.72, shinW: 7.36, foot: 8.4, hand: 6.8 },
    widthScale: 1, options: {}, selected: () => true, hitFlash: false,
    armored: false, chemist: false, ninja: false, cowboy: false,
    assetMeshes: asset.meshes, hudFaceState: 0,
  });
  assert.equal(partsWithGrowth.some((q) => q.part === 'player_hair'), true, 'hair activates when hairGrowthStage > 0');
});

test('updatePlayerTurningCascade trails torso and hips independently for smooth turning transitions', () => {
  // Start facing 0 rad
  let s = R.updatePlayerTurningCascade(null, {
    aimAngle: 0, targetHipAngle: 0, isMoving: false, isAiming: true, elapsedMs: 16.67, frame: 1,
  });
  assert.equal(s.headAngle, 0);
  assert.equal(s.torsoAngle, 0);
  assert.equal(s.hipAngle, 0);

  // Small stationary aim tweak (+0.30 rad ~17 deg): head leads, torso lags smoothly, hips stay planted!
  s = R.updatePlayerTurningCascade(s, {
    aimAngle: 0.30, targetHipAngle: 0.30, isMoving: false, isAiming: true, elapsedMs: 50, frame: 2,
  });
  assert.ok(s.headAngle > s.torsoAngle && s.torsoAngle > s.hipAngle, 'head leads torso, torso leads hips');
  assert.equal(s.hipAngle, 0, 'hips stay planted inside small stationary deadzone');
  assert.equal(s.hipPivoting, false);

  // Large stationary turn (+1.2 rad ~69 deg): hips begin smooth pivot catch-up (never snapping straight to aim)
  s = R.updatePlayerTurningCascade(s, {
    aimAngle: 1.2, targetHipAngle: 1.2, isMoving: false, isAiming: true, elapsedMs: 50, frame: 3,
  });
  assert.equal(s.hipPivoting, true, 'large turn engages smooth hip pivot');
  assert.ok(s.headAngle > s.torsoAngle && s.torsoAngle > s.hipAngle, 'strict 3-tier lead order during turn');
  assert.ok(s.hipAngle > 0.05 && s.hipAngle < 0.8, `hips pivot smoothly, got ${s.hipAngle}`);

  // After several frames holding aim = 1.2, hips square up and finish pivoting
  for (let f = 4; f <= 60; f++) {
    s = R.updatePlayerTurningCascade(s, {
      aimAngle: 1.2, targetHipAngle: 1.2, isMoving: false, isAiming: true, elapsedMs: 16.67, frame: f,
    });
  }
  assert.ok(Math.abs(s.hipAngle - 1.2) < 0.08, `hips should settle near 1.2, got ${s.hipAngle}`);
  assert.equal(s.hipPivoting, false);

  // While moving at a different travel heading (1.8 rad) than aim (1.2 rad), hips trail toward travel independently
  for (let f = 61; f <= 85; f++) {
    s = R.updatePlayerTurningCascade(s, {
      aimAngle: 1.2, targetHipAngle: 1.8, isMoving: true, isAiming: true, gait: 1, elapsedMs: 16.67, frame: f,
    });
  }
  assert.ok(s.hipAngle > 1.50, `moving hips track travel angle ~1.8, got ${s.hipAngle}`);
  assert.ok(Math.abs(s.torsoAngle - 1.2) < 0.29, 'torso stays closely aligned with aim while hips trail travel');
});

test('updatePlayerTurningCascade stride clock is framerate-invariant across 60Hz and 120Hz', () => {
  // Simulate exactly 1.0 second of full sprint at 60 FPS (60 steps of 16.6667ms)
  let s60 = R.updatePlayerTurningCascade(null, {
    aimAngle: 0, targetHipAngle: 0, isMoving: true, isAiming: false, gait: 1, initialCycle: 0, elapsedMs: 16.6667, frame: 0,
  });
  for (let f = 1; f < 60; f++) {
    s60 = R.updatePlayerTurningCascade(s60, {
      aimAngle: 0, targetHipAngle: 0, isMoving: true, isAiming: false, gait: 1, elapsedMs: 16.6667, frame: f,
    });
  }
  // Simulate exactly 1.0 second of full sprint at 120 FPS (120 steps of 8.3333ms)
  let s120 = R.updatePlayerTurningCascade(null, {
    aimAngle: 0, targetHipAngle: 0, isMoving: true, isAiming: false, gait: 1, initialCycle: 0, elapsedMs: 8.3333, frame: 0,
  });
  for (let f = 1; f < 120; f++) {
    s120 = R.updatePlayerTurningCascade(s120, {
      aimAngle: 0, targetHipAngle: 0, isMoving: true, isAiming: false, gait: 1, elapsedMs: 8.3333, frame: f,
    });
  }
  const cyc60 = s60.stridePhase / (Math.PI * 2);
  const cyc120 = s120.stridePhase / (Math.PI * 2);
  assert.ok(Math.abs(cyc60 - cyc120) < 0.05, `60Hz (${cyc60.toFixed(2)}) and 120Hz (${cyc120.toFixed(2)}) must match`);
  assert.ok(cyc60 >= 1.55 && cyc60 <= 1.80, `calm athletic full-sprint cadence ~1.68 cyc/s, got ${cyc60.toFixed(2)}`);
});

test('solvePlayerStandingLegs produces bold scissoring forward stride, clean backpedal, strafe clearance, and calm idle', () => {
  const player = { isPlayer: true, bodyW: 21, bodyH: 27, aimAngle: 0, moveAngle: 0, gait: 1 };

  // 1. Forward sprint peak (phase = PI/2: left leg forward, right leg back)
  const pRun = { hipHeading: 0, legs: [] };
  R.solvePlayerStandingLegs(player, pRun, {
    motion: 1, cycle: Math.PI * 0.5, gait: 1, air: 0,
    lower: { travelX: 1, travelY: 0, backward: 0 },
    rear: null,
  });
  assert.equal(pRun.articulatedStanding, true);
  assert.equal(pRun.legs.length, 2);
  const leftRun = pRun.legs[0];
  const rightRun = pRun.legs[1];
  assert.ok(leftRun.ankle.x > 17.5, `front ankle should extend boldly past red torso (>17.5), got ${leftRun.ankle.x}`);
  assert.ok(rightRun.ankle.x < -14.5, `rear ankle should extend boldly behind jetpack (<-14.5), got ${rightRun.ankle.x}`);
  assert.ok(leftRun.ankle.y < -4 && rightRun.ankle.y > 4, 'legs stay cleanly separated laterally');
  assert.ok(leftRun.knee.x > leftRun.hip.x, 'front knee bends anatomically forward');
  assert.ok(rightRun.pitch > 0.15, 'rear push-off boot pitches toe down');

  // 2. Mid-swing recovery lift (phase = 0: left leg swinging forward off ground, right leg planted)
  const pLift = { hipHeading: 0, legs: [] };
  R.solvePlayerStandingLegs(player, pLift, {
    motion: 1, cycle: 0, gait: 1, air: 0,
    lower: { travelX: 1, travelY: 0, backward: 0 },
  });
  assert.ok(pLift.legs[0].ankle.z > pLift.legs[1].ankle.z + 4, 'recovering foot lifts smoothly off ground while stance foot stays planted');
  assert.ok(Math.abs(pLift.legs[1].ankle.z - 1.5) < 0.05, 'planted stance foot stays grounded');

  // 3. Backpedal (facing +X, moving -X, rear = 1): legs shift rearward while knees stay forward
  const pBack = { hipHeading: 0, legs: [] };
  R.solvePlayerStandingLegs({ ...player, moveAngle: Math.PI }, pBack, {
    motion: 1, cycle: Math.PI * 0.5, gait: 1, air: 0,
    lower: { travelX: -1, travelY: 0, backward: 1 },
    rear: { blend: 1 },
  });
  assert.ok(pBack.legs[0].ankle.x < -12, `backstep leg reaches cleanly behind pelvis (<-12), got ${pBack.legs[0].ankle.x}`);
  assert.ok(pBack.legs[0].knee.x > pBack.legs[0].ankle.x, 'backpedal knee remains anatomically forward of ankle');

  // 4. Lateral strafe (facing +X, moving +Y): legs never cross midline
  const pStrafe = { hipHeading: 0, legs: [] };
  R.solvePlayerStandingLegs({ ...player, moveAngle: Math.PI * 0.5 }, pStrafe, {
    motion: 1, cycle: Math.PI * 0.5, gait: 1, air: 0,
    lower: { travelX: 0, travelY: 1, backward: 0 },
  });
  assert.ok(pStrafe.legs[0].ankle.y <= -2.1 && pStrafe.legs[1].ankle.y >= 2.1, 'strafing legs maintain minimum midline clearance');

  // 5. Calm stationary idle (motion = 0): both feet grounded near center under hips with upright knees
  const pIdle = { hipHeading: 0, legs: [] };
  R.solvePlayerStandingLegs(player, pIdle, { motion: 0, cycle: 1.23, gait: 0, air: 0 });
  assert.ok(Math.abs(pIdle.legs[0].ankle.z - 1.5) < 0.05 && Math.abs(pIdle.legs[1].ankle.z - 1.5) < 0.05, 'both idle feet grounded');
  assert.ok(Math.abs(pIdle.legs[0].ankle.x) < 4 && Math.abs(pIdle.legs[1].ankle.x) < 4, 'idle feet tucked calmly under hips');
  assert.ok(pIdle.legs[0].knee.x < 5.0 && pIdle.legs[1].knee.x < 5.0, `idle knees stay upright (not squatting), got ${pIdle.legs[0].knee.x}`);
});

test('solvePlayerStandingLegs eliminates outward crab-like knee flare across full 360 deg stride and rear projection', () => {
  const player = { isPlayer: true, bodyW: 21, bodyH: 27, aimAngle: 0, moveAngle: 0, gait: 1 };

  // Sweep full stride cycle at multiple heading angles including pure rear projection and backpedal
  for (const heading of [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5, 0.73]) {
    const ch = Math.cos(heading), sh = Math.sin(heading);
    const rx = -sh, ry = ch; // hip-right lateral unit vector
    for (let step = 0; step < 16; step++) {
      const cycle = (step / 16) * Math.PI * 2;
      for (const rearMode of [0, 1]) {
        const p = { hipHeading: heading, legs: [] };
        R.solvePlayerStandingLegs(player, p, {
          motion: 1, cycle, gait: 1, air: 0,
          lower: { travelX: rearMode ? -ch : ch, travelY: rearMode ? -sh : sh, backward: rearMode },
          rear: rearMode ? { blend: 1 } : null,
        });
        for (const leg of p.legs) {
          const dkx = leg.knee.x - leg.hip.x;
          const dky = leg.knee.y - leg.hip.y;
          const kneeLatFromHip = Math.abs(dkx * rx + dky * ry);
          const fore = (leg.ankle.x - leg.hip.x) * ch + (leg.ankle.y - leg.hip.y) * sh;
          assert.ok(
            kneeLatFromHip < 0.55,
            `knee must track strictly inline in sagittal plane (no crab flare): heading=${heading.toFixed(2)} fore=${fore.toFixed(1)} latDev=${kneeLatFromHip.toFixed(3)}`
          );
          assert.ok(leg.knee.z >= 1.99, `knee stays above ground plane, got z=${leg.knee.z}`);
          if (fore < -4) {
            const kfLat = Math.abs(leg.kneeForward.x * rx + leg.kneeForward.y * ry);
            assert.ok(kfLat < 0.05, `rear projection kneeForward must have zero lateral splay, got ${kfLat.toFixed(4)}`);
          }
        }
      }
    }
  }
});

test('updatePlayerFootIK locks planted feet in world space, conforms to terrain slopes, drops pelvis, and pivot-steps on stationary turns', () => {
  const player = { isPlayer: true, bodyW: 21, bodyH: 27, x: 100, y: 200, aimAngle: 0, moveAngle: 0, gait: 1 };

  // 1. Sloped terrain ground function (+0.20 z per world X unit)
  const slopeFn = (wx) => (wx - 100) * 0.20;

  // Initialize and step through stance phase for foot 0 (swingVel = cos(phase) <= 0 at phase = 0.65 * PI)
  let fk = R.updatePlayerFootIK(null, {
    actorX: 100, actorY: 200, scale: 1, bodyH: 27, hipAngle: 0,
    stridePhase: Math.PI * 0.65, strideMotion: 1, gait: 1, isMoving: true,
    travelX: 1, travelY: 0, elapsedMs: 16.67, frame: 1, groundHeightFn: slopeFn,
  });
  // Foot 0 is planted (cos(0.65*PI) < 0), Foot 1 is swinging (cos(1.65*PI) > 0)
  assert.equal(fk.feet[0].planted, true, 'stance foot locks planted');
  assert.equal(fk.feet[1].planted, false, 'recovery foot enters swing');
  const plantX0 = fk.feet[0].wx;
  const plantY0 = fk.feet[0].wy;

  // Advance actor +6px forward while foot 0 stays in stance: planted foot should stay anchored (minimal slip vs actor movement)
  fk = R.updatePlayerFootIK(fk, {
    actorX: 106, actorY: 200, scale: 1, bodyH: 27, hipAngle: 0,
    stridePhase: Math.PI * 0.72, strideMotion: 1, gait: 1, isMoving: true,
    travelX: 1, travelY: 0, elapsedMs: 16.67, frame: 2, groundHeightFn: slopeFn,
  });
  const slip = Math.hypot(fk.feet[0].wx - plantX0, fk.feet[0].wy - plantY0);
  assert.ok(slip < 1.8, `planted foot stays anchored in world space (slip ${slip.toFixed(2)} << 6px actor move)`);

  // Advance smoothly into mid-swing (phase = 0.88*PI -> PI): foot 0 remains planted while foot 1 peaks in swing arc clearance
  fk = R.updatePlayerFootIK(fk, {
    actorX: 109, actorY: 200, scale: 1, bodyH: 27, hipAngle: 0,
    stridePhase: Math.PI * 0.88, strideMotion: 1, gait: 1, isMoving: true,
    travelX: 1, travelY: 0, elapsedMs: 16.67, frame: 3, groundHeightFn: slopeFn,
  });
  fk = R.updatePlayerFootIK(fk, {
    actorX: 112, actorY: 200, scale: 1, bodyH: 27, hipAngle: 0,
    stridePhase: Math.PI, strideMotion: 1, gait: 1, isMoving: true,
    travelX: 1, travelY: 0, elapsedMs: 16.67, frame: 4, groundHeightFn: slopeFn,
  });
  assert.equal(fk.feet[0].planted, true, 'foot 0 remains planted at mid-stance');
  assert.ok(fk.feet[1].lift > 4.2, `swing foot peaks cleanly off ground at mid-swing, got lift=${fk.feet[1].lift.toFixed(2)}`);

  // Terrain slope conforming: uphill (+X) gives negative boot pitch (toe up)
  assert.ok(fk.feet[0].groundPitch < -0.05, `uphill slope tilts boot toe up (negative pitch), got ${fk.feet[0].groundPitch.toFixed(3)}`);

  // Verify solvePlayerStandingLegs consumes Foot IK & applies pelvis-drop IK cleanly
  const pSlope = { hipHeading: 0, legs: [] };
  R.solvePlayerStandingLegs({ ...player, x: 112, y: 200 }, pSlope, {
    motion: 1, cycle: Math.PI, gait: 1, air: 0,
    lower: { travelX: 1, travelY: 0, backward: 0 },
    footIK: fk,
  });
  assert.equal(pSlope.legs[0].planted, true);
  assert.equal(pSlope.legs[1].planted, false);
  assert.ok(pSlope.legs[1].ankle.z > pSlope.legs[0].ankle.z + 3.5, 'swing ankle higher than planted ankle in 3D IK');

  // 2. Stationary Foot IK: feet stay locked on small turn, then execute alternating pivot-step on large turn
  let fkIdle = R.updatePlayerFootIK(null, {
    actorX: 300, actorY: 300, scale: 1, bodyH: 27, hipAngle: 0,
    stridePhase: 0, strideMotion: 0, gait: 0, isMoving: false, hipPivoting: false,
    elapsedMs: 16.67, frame: 10,
  });
  const initL = { wx: fkIdle.feet[0].wx, wy: fkIdle.feet[0].wy };
  // Small stationary turn (hipPivoting = false): foot stays locked at exact world spot
  fkIdle = R.updatePlayerFootIK(fkIdle, {
    actorX: 300, actorY: 300, scale: 1, bodyH: 27, hipAngle: 0.20,
    stridePhase: 0, strideMotion: 0, gait: 0, isMoving: false, hipPivoting: false,
    elapsedMs: 16.67, frame: 11,
  });
  assert.equal(fkIdle.feet[0].wx, initL.wx);
  assert.equal(fkIdle.feet[0].wy, initL.wy);

  // Large hip pivot (+1.4 rad, hipPivoting = true): triggers alternating grounded pivot step!
  fkIdle = R.updatePlayerFootIK(fkIdle, {
    actorX: 300, actorY: 300, scale: 1, bodyH: 27, hipAngle: 1.4,
    stridePhase: 0, strideMotion: 0, gait: 0, isMoving: false, hipPivoting: true,
    elapsedMs: 16.67, frame: 12,
  });
  const steppingCount = (fkIdle.feet[0].pivotStepping ? 1 : 0) + (fkIdle.feet[1].pivotStepping ? 1 : 0);
  assert.equal(steppingCount, 1, 'exactly one foot lifts for alternating pivot-step while the other stays planted');
});

test('Foot IK remains C2-smooth during fast sprint (zero frame-to-frame ratcheting or pelvisZ stutter) and renders bunched jean cuffs over heels', () => {
  const player = { isPlayer: true, bodyW: 21, bodyH: 27, x: 0, y: 0, aimAngle: 0, moveAngle: 0, gait: 1 };
  let tc = null;
  let fk = null;
  let prevPelvisZ = null;
  let prevAnkles = null;
  let maxPelvisJump = 0;
  let maxAnkleLocalJump = 0;

  // Simulate 75 frames (~1.25s, >2 full sprint cycles) at fast sprint speed (7.0 px/frame)
  for (let f = 1; f <= 75; f++) {
    player.x = f * 7.0;
    tc = R.updatePlayerTurningCascade(tc, {
      aimAngle: 0, targetHipAngle: 0, isMoving: true, isAiming: true, gait: 1,
      initialCycle: 0, elapsedMs: 16.667, frame: f,
    });
    fk = R.updatePlayerFootIK(fk, {
      actorX: player.x, actorY: player.y, scale: 1, bodyH: 27,
      hipAngle: tc.hipAngle, stridePhase: tc.stridePhase, strideMotion: tc.strideMotion,
      gait: 1, isMoving: true, hipPivoting: false, travelX: 1, travelY: 0,
      elapsedMs: 16.667, frame: f,
    });
    const p = { hipHeading: tc.hipAngle, legs: [] };
    R.solvePlayerStandingLegs(player, p, {
      motion: tc.strideMotion, cycle: tc.stridePhase, gait: 1, air: 0,
      lower: { travelX: 1, travelY: 0, backward: 0 },
      footIK: fk,
    });
    // Skip warm-up first 3 frames; verify zero single-frame jumps across all stance/swing transitions
    if (f > 4) {
      maxPelvisJump = Math.max(maxPelvisJump, Math.abs(p.pelvis.z - prevPelvisZ));
      for (let i = 0; i < 2; i++) {
        const d = Math.hypot(
          p.legs[i].ankle.x - prevAnkles[i].x,
          p.legs[i].ankle.y - prevAnkles[i].y,
          p.legs[i].ankle.z - prevAnkles[i].z
        );
        maxAnkleLocalJump = Math.max(maxAnkleLocalJump, d);
      }
    }
    prevPelvisZ = p.pelvis.z;
    prevAnkles = p.legs.map((l) => ({ ...l.ankle }));
  }

  assert.ok(maxPelvisJump < 0.75, `pelvisZ must glide smoothly without shadow-stuttering jumps, got max=${maxPelvisJump.toFixed(3)}`);
  assert.ok(maxAnkleLocalJump < 6.5, `ankle local stride must glide smoothly with zero tether ratcheting, got max=${maxAnkleLocalJump.toFixed(2)}`);

  // Verify bunched denim jean cuffs are built & mounted on both legs over the boot heels
  const meshes = R.buildProceduralMeshes();
  assert.ok(meshes.player_jean_cuff && meshes.player_jean_cuff.positions.length > 0, 'player_jean_cuff mesh exists');
  const pFinal = {
    pelvis: { x: 0, y: 0, z: 14 },
    chest: { x: 0, y: 0, z: 20 },
    head: { x: 0, y: 0, z: 29 },
    hipHeading: 0,
    chestHeading: 0,
    headHeading: 0,
    arms: [],
    legs: [],
    articulatedStanding: true,
  };
  R.solvePlayerStandingLegs(player, pFinal, { motion: 1, cycle: Math.PI * 0.5, gait: 1, air: 0, footIK: fk });
  const parts = [];
  R.appendPlayerDetailParts({
    c: player,
    p: pFinal,
    parts,
    sockets: {},
    palette: { shirt: [180, 40, 40], pants: [50, 80, 145], skin: [235, 180, 140], boot: [30, 32, 38] },
    basis: R.axialPostureFrame(0, 0, 0, 0),
    hipBasis: R.axialPostureFrame(0, 0, 0, 0),
    headBasis: R.axialPostureFrame(0, 0, 0, 0),
    headRadius: 5.5,
    R: { upper: 11.4, fore: 10.1, upperW: 8.4, foreW: 6.72, thighW: 9.6, shinW: 7.36, foot: 8.4 },
    widthScale: 1,
    options: {},
    selected: () => true,
    hitFlash: false,
    armored: false,
    chemist: false,
    ninja: false,
    cowboy: false,
    assetMeshes: meshes,
    hudFaceState: 0,
  });
  const cuffParts = parts.filter((q) => q.mesh === 'player_jean_cuff');
  assert.equal(cuffParts.length, 2, 'both legs mount bunched denim jean cuffs over the boot heels');
});

test('player_face_dead mesh builds valid outer-shell X-eyes geometry for player corpses', () => {
  const meshes = R.buildProceduralMeshes();
  const dead = meshes.player_face_dead;
  assert.ok(dead && dead.positions.length > 0 && dead.indices.length > 0, 'player_face_dead mesh must exist');
  assert.equal(dead.positions.length % 3, 0);
  assert.equal(dead.normals.length, dead.positions.length);
  const mats = (dead.materialGroups || []).map((g) => g.material);
  assert.ok(mats.includes('brow'), 'dead face includes brow/X-eye strokes');
  assert.ok(mats.includes('mouth'), 'dead face includes slack mouth');
  for (let i = 0; i < dead.positions.length; i += 3) {
    const r = Math.hypot(dead.positions[i], dead.positions[i + 1], dead.positions[i + 2]);
    assert.ok(r > 1.005 && r < 1.08, `dead face vertex sits cleanly on spherical head surface (r=${r.toFixed(4)})`);
  }
});

test('solvePlayerCorpsePose delivers diverse, structured asymmetric poses and eliminates twin right-angled arms (face-up & face-down)', () => {
  const seenArmArch = new Set();
  const seenLegModes = new Set();
  const bodyRolls = [];
  const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  const det3 = (B) =>
    B.x.x * (B.y.y * B.z.z - B.y.z * B.z.y) -
    B.x.y * (B.y.x * B.z.z - B.y.z * B.z.x) +
    B.x.z * (B.y.x * B.z.y - B.y.y * B.z.x);

  for (let i = 0; i < 32; i++) {
    const faceDown = (i % 2) === 1;
    const corpse = {
      id: { isPlayer: true },
      x: 100 + i * 37,
      y: 220 - i * 19,
      bW: 21,
      bH: 27,
      bA: (i * 0.73) % (Math.PI * 2),
      aA: (i * 0.41) % (Math.PI * 2),
      mA: (i * 0.29) % (Math.PI * 2),
      bornAt: 100 + i * 13,
      dT: 0,
      fP: 1,
      backFacing: faceDown,
      rag: {
        ang: (i % 5 - 2) * 0.08,
        limbs: [
          { a: 0.4, b: 1.2, rest: 0.4, restB: 1.2 },
          { a: 0.4, b: 1.2, rest: 0.4, restB: 1.2 },
          { a: 0.14, b: 0.18, rest: 0.14, restB: 0.18 },
          { a: 0.14, b: 0.18, rest: 0.14, restB: 0.18 },
        ],
      },
    };
    const pose = R.solvePlayerCorpsePose(corpse, { yaw: corpse.aA }, { progress: 1 });

    // Living-matched proportions (no 0.8x shrink)
    assert.ok(Math.abs(pose.headRadius - 5.5) < 1e-6, 'corpse head matches living spherical radius 1:1');
    assert.equal(pose.isPlayerCorpse, true);
    assert.equal(pose.arms.length, 2);
    assert.equal(pose.legs.length, 2);

    // Anti-twin-right-angled-arm invariant even when input rag had identical 1.2 rad elbows!
    const [abdL, abdR] = pose.armAbductions;
    const [flexL, flexR] = pose.armFlexions;
    const bothRightAngled = (flexL > 0.90 && flexL < 1.65) && (flexR > 0.90 && flexR < 1.65);
    assert.equal(bothRightAngled, false, `seed ${i} (faceDown=${faceDown}) must never end with twin right-angled arms`);
    assert.ok(
      Math.abs(abdL - abdR) >= 0.30 || Math.abs(flexL - flexR) >= 0.38,
      `seed ${i} must maintain clear arm asymmetry (abdDiff=${Math.abs(abdL - abdR).toFixed(2)}, flexDiff=${Math.abs(flexL - flexR).toFixed(2)})`
    );

    seenArmArch.add(pose.armArchetypes[0]);
    seenArmArch.add(pose.armArchetypes[1]);
    seenLegModes.add(pose.legMode);
    bodyRolls.push(pose.bodyRoll);

    // Strictly right-handed orthonormal 3D bases (zero inside-out culling)
    for (const [label, B] of [['chest', pose.chestBasis], ['hip', pose.hipBasis], ['head', pose.headBasis]]) {
      const d = det3(B);
      assert.ok(d > 0.98 && d < 1.02, `${label}Basis det must be +1, got ${d}`);
    }

    // Anatomical bone lengths & ground clearance
    for (const arm of pose.arms) {
      const uLen = dist3(arm.shoulder, arm.elbow);
      const fLen = dist3(arm.elbow, arm.fist);
      assert.ok(uLen > 9.5 && uLen < 11.8, `upper arm length anatomical (${uLen.toFixed(2)})`);
      assert.ok(fLen > 8.6 && fLen < 10.6, `forearm length anatomical (${fLen.toFixed(2)})`);
      assert.ok(arm.shoulder.z >= 3.0 && arm.elbow.z >= 2.5 && arm.fist.z >= 2.4, 'arm stays grounded above floor');
      // Slightly skinnier arm widths matching living player (~0.83x)
      assert.ok(arm.widths[0] > 8.2 && arm.widths[0] < 9.2, `player corpse upper arm width matches living 0.83x (${arm.widths[0].toFixed(2)})`);
    }
    for (const leg of pose.legs) {
      const tLen = dist3(leg.hip, leg.knee);
      const sLen = dist3(leg.knee, leg.ankle);
      assert.ok(tLen > 11.6 && tLen < 13.6, `thigh length anatomical (${tLen.toFixed(2)})`);
      assert.ok(sLen > 11.4 && sLen < 13.4, `shin length anatomical (${sLen.toFixed(2)})`);
      assert.ok(leg.hip.z >= 3.0 && leg.knee.z >= 2.8 && leg.ankle.z >= 1.9, 'leg stays grounded above floor');
      assert.ok(leg.bootAxes && det3(leg.bootAxes) > 0.98, 'bootAxes strictly right-handed orthonormal');
      assert.ok(leg.kneeForward && Number.isFinite(leg.kneeForward.x), 'kneeForward valid');
    }
  }

  assert.ok(seenArmArch.size >= 6, `expected >= 6 arm archetypes across 32 corpses, got ${seenArmArch.size}`);
  assert.ok(seenLegModes.size >= 4, `expected >= 4 leg modes across 32 corpses, got ${seenLegModes.size}`);
  const rollSpan = Math.max(...bodyRolls) - Math.min(...bodyRolls);
  assert.ok(rollSpan > 0.55, `body roll should span rich continuous variety, got span=${rollSpan.toFixed(2)}`);
});

test('player corpse pose stays 100% frozen across stampCorpse coordinate rebasing and blends smoothly from standing fall', () => {
  const corpse = {
    id: { isPlayer: true },
    x: 420,
    y: 315,
    bW: 21,
    bH: 27,
    bA: 1.1,
    aA: 0.2,
    bornAt: 512,
    dT: 0,
    fP: 1,
    backFacing: false,
  };
  const livePose = R.solvePlayerCorpsePose(corpse, { yaw: 0.2 }, { progress: 1 });
  // Simulate stampCorpse rebasing c.x / c.y into chunk-local space
  corpse.x = 14.5;
  corpse.y = 88.2;
  const stampedPose = R.solvePlayerCorpsePose(corpse, { yaw: 0.2 }, { progress: 1 });
  assert.deepEqual(stampedPose.arms[0].fist, livePose.arms[0].fist, 'stamped corpse arms match live corpse identically');
  assert.deepEqual(stampedPose.legs[1].ankle, livePose.legs[1].ankle, 'stamped corpse legs match live corpse identically');

  // Verify fall-to-rest basis blend arrives exactly at end.chestBasis/headBasis/bootAxes at k=1
  const F0 = R.axialPostureFrame(0.2, 0, 0, 0);
  const blended = {
    arms: [{ shoulder: livePose.arms[0].shoulder, elbow: livePose.arms[0].elbow, fist: livePose.arms[0].fist },
           { shoulder: livePose.arms[1].shoulder, elbow: livePose.arms[1].elbow, fist: livePose.arms[1].fist }],
    legs: [{ hip: livePose.legs[0].hip, knee: livePose.legs[0].knee, ankle: livePose.legs[0].ankle, heading: 0.2 },
           { hip: livePose.legs[1].hip, knee: livePose.legs[1].knee, ankle: livePose.legs[1].ankle, heading: 0.2 }],
  };
  R.blendPlayerCorpsePoseExtras(blended, F0, livePose, 1, 1, 1);
  assert.equal(blended.isPlayerCorpse, true);
  assert.ok(Math.abs(blended.chestBasis.x.z - livePose.chestBasis.x.z) < 1e-5);
  assert.ok(Math.abs(blended.headBasis.y.x - livePose.headBasis.y.x) < 1e-5);
  assert.ok(Math.abs(blended.legs[0].bootAxes.x.x - livePose.legs[0].bootAxes.x.x) < 1e-5);
});

test('appendPlayerDetailParts mounts dead/wince face, bunched jean cuffs, combat boots, and full refined details on player corpses', () => {
  const meshes = R.buildProceduralMeshes();
  const corpse = { id: { isPlayer: true }, x: 50, y: 80, bW: 21, bH: 27, bA: 0.5, aA: 0.1, fP: 1, backFacing: false };
  const pose = R.solvePlayerCorpsePose(corpse, { yaw: 0.1 }, { progress: 1 });
  const proxy = { isPlayer: true, isCorpse: true, bodyW: 21, bodyH: 27, hairGrowthStage: 0 };
  const makeParts = () => [
    { part: 'head', mesh: 'head', matrix: new Float32Array(16) },
    { part: 'torso', mesh: 'torso', matrix: new Float32Array(16) },
    { part: 'pelvis', mesh: 'pelvis', matrix: new Float32Array(16) },
    { part: 'foot_left', mesh: 'foot', matrix: new Float32Array(16) },
    { part: 'foot_right', mesh: 'foot', matrix: new Float32Array(16) },
  ];

  // Resting corpse gets player_face_dead, player_head_sphere, no hair by default, bunched jean cuffs & detailed boots
  const restParts = makeParts();
  R.appendPlayerDetailParts({
    c: proxy, p: pose, parts: restParts, sockets: {},
    palette: { shirt: [190, 35, 35], pants: [45, 78, 150], skin: [235, 180, 140], boot: [34, 38, 44] },
    basis: pose.chestBasis, hipBasis: pose.hipBasis, headBasis: pose.headBasis,
    headRadius: 5.5, R: { upper: 10.6, fore: 9.6, upperW: 10.5, foreW: 8.4, thighW: 12, shinW: 9.2, foot: 10.5, hand: 9.2 },
    widthScale: 1, options: {}, selected: () => true, hitFlash: false,
    armored: false, chemist: false, ninja: false, cowboy: false, assetMeshes: meshes, hudFaceState: 0,
  });

  assert.equal(restParts.find((q) => q.part === 'head').mesh, 'player_head_sphere');
  assert.equal(restParts.find((q) => q.part === 'player_face_expr').mesh, 'player_face_dead');
  assert.equal(restParts.some((q) => q.part === 'player_hair'), false, 'hair omitted by default on player corpse');
  assert.equal(restParts.filter((q) => q.mesh === 'player_jean_cuff').length, 2, 'bunched jean cuffs on both corpse legs');
  assert.equal(restParts.filter((q) => q.mesh === 'player_knee_pad').length, 2, 'knee pads on both corpse legs');
  assert.equal(restParts.filter((q) => q.mesh === 'player_boot_detailed').length, 2, 'detailed combat boots on both corpse feet');
  assert.ok(restParts.some((q) => q.part === 'player_collar'));
  assert.ok(restParts.some((q) => q.part === 'player_belt'));
  assert.equal(restParts.filter((q) => /^player_glove_/.test(q.part)).length, 2);

  // Mid-fall corpse (progress < 0.45) renders wince face before switching to X-eyes dead face
  const fallParts = makeParts();
  R.appendPlayerDetailParts({
    c: proxy, p: { ...pose, corpseFallProgress: 0.2 }, parts: fallParts, sockets: {},
    palette: { shirt: [190, 35, 35], pants: [45, 78, 150], skin: [235, 180, 140], boot: [34, 38, 44] },
    basis: pose.chestBasis, hipBasis: pose.hipBasis, headBasis: pose.headBasis,
    headRadius: 5.5, R: { upper: 10.6, fore: 9.6, upperW: 10.5, foreW: 8.4, thighW: 12, shinW: 9.2, foot: 10.5, hand: 9.2 },
    widthScale: 1, options: {}, selected: () => true, hitFlash: false,
    armored: false, chemist: false, ninja: false, cowboy: false, assetMeshes: meshes, hudFaceState: 0,
  });
  assert.equal(fallParts.find((q) => q.part === 'player_face_expr').mesh, 'player_face_hurt');
});

test('corpsePartMatchesRegion classifies all refined player_* detail parts accurately for splits, blast, and damaged heads', () => {
  assert.equal(R.corpsePartMatchesRegion('player_face_expr', 'head'), true);
  assert.equal(R.corpsePartMatchesRegion('player_hair', 'head'), true);
  assert.equal(R.corpsePartMatchesRegion('player_face_expr', 'legs'), false);
  assert.equal(R.corpsePartMatchesRegion('player_belt', 'legs'), true);
  assert.equal(R.corpsePartMatchesRegion('player_knee_left', 'leftLeg'), true);
  assert.equal(R.corpsePartMatchesRegion('player_jean_cuff_right', 'rightLeg'), true);
  assert.equal(R.corpsePartMatchesRegion('player_jean_cuff_right', 'legs'), true);
  assert.equal(R.corpsePartMatchesRegion('player_shoulder_left', 'leftArm'), true);
  assert.equal(R.corpsePartMatchesRegion('player_elbow_right', 'rightArm'), true);
  assert.equal(R.corpsePartMatchesRegion('player_glove_left', 'leftArm'), true);
  assert.equal(R.corpsePartMatchesRegion('player_collar', 'torso'), true);
  assert.equal(R.corpsePartMatchesRegion('player_collar', 'legs'), false);
});

test('resolveCorpseFloorCollision prevents floor clipping across 60 varied seeds (player & non-player, jetpack, face-up & face-down)', () => {
  for (let i = 0; i < 60; i++) {
    const faceDown = (i % 2) === 1;
    const isPlayer = (i % 3) !== 0;
    const hasJetpack = (i % 5) === 0;
    const hasArmor = (i % 7) === 0;
    const corpse = {
      id: { isPlayer, jetpack: hasJetpack, explosiveArmor: hasArmor },
      x: 150 + i * 23,
      y: 300 - i * 17,
      bW: 21,
      bH: 27,
      bA: (i * 0.61) % (Math.PI * 2),
      aA: (i * 0.37) % (Math.PI * 2),
      mA: (i * 0.21) % (Math.PI * 2),
      bornAt: 40 + i * 9,
      dT: 0,
      fP: 1,
      backFacing: faceDown,
    };

    let pose;
    if (isPlayer) {
      pose = R.solvePlayerCorpsePose(corpse, { yaw: corpse.aA }, { progress: 1, floorHeightFn: () => 0 });
    } else {
      pose = {
        head: { x: 18, y: 0, z: 2.0 },
        chest: { x: 0, y: 0, z: 1.5 },
        pelvis: { x: -12, y: 0, z: 1.0 },
        arms: [
          { shoulder: { x: 4, y: -8, z: 1.2 }, elbow: { x: 10, y: -14, z: 0.4 }, fist: { x: 14, y: -19, z: -0.5 }, widths: [6, 5, 4], foreWidth: 4, handDiameter: 5 },
          { shoulder: { x: 4, y: 8, z: 1.2 }, elbow: { x: 9, y: 15, z: 0.3 }, fist: { x: 12, y: 20, z: -0.8 }, widths: [6, 5, 4], foreWidth: 4, handDiameter: 5 },
        ],
        legs: [
          { hip: { x: -12, y: -4, z: 0.9 }, knee: { x: -22, y: -6, z: 0.5 }, ankle: { x: -32, y: -8, z: -0.4 }, heading: 0 },
          { hip: { x: -12, y: 4, z: 0.9 }, knee: { x: -22, y: 6, z: 0.6 }, ankle: { x: -32, y: 7, z: -0.3 }, heading: 0 },
        ],
        forward: { x: 0, y: 0, z: faceDown ? -1 : 1 },
        torsoWidth: 9.5,
        torsoLength: 10.5,
        torsoDepth: 3.4,
        headRadius: 4.6,
        yaw: corpse.aA,
      };
      R.resolveCorpseFloorCollision(pose, {
        corpse,
        floorHeightFn: () => 0,
        fallProgress: 1,
        isPlayer: false,
        hasJetpack,
        hasArmor,
      });
    }

    assert.ok(pose.head.z >= pose.headRadius * 0.98, `seed ${i} head above floor (${pose.head.z.toFixed(2)} >= ${(pose.headRadius * 0.98).toFixed(2)})`);
    assert.ok(pose.chest.z >= 3.2, `seed ${i} chest clears floor (${pose.chest.z.toFixed(2)})`);
    assert.ok(pose.pelvis.z >= 2.6, `seed ${i} pelvis clears floor (${pose.pelvis.z.toFixed(2)})`);
    if (hasJetpack && !faceDown) {
      assert.ok(pose.chest.z >= 6.4, `seed ${i} face-up jetpack lifts torso so pack never clips floor (${pose.chest.z.toFixed(2)})`);
    }
    for (const arm of pose.arms) {
      assert.ok(arm.shoulder.z >= 2.2 && arm.elbow.z >= 1.8 && arm.fist.z >= 1.5, `seed ${i} arm clears floor`);
    }
    for (const leg of pose.legs) {
      assert.ok(leg.hip.z >= 2.2 && leg.knee.z >= 2.0 && leg.ankle.z >= 1.4, `seed ${i} leg clears floor`);
    }
  }
});

test('resolveCorpseFloorCollision conforms 3D corpses to sloped terrain and sudden curbs while preserving bone lengths', () => {
  const slopeFn = (lx, ly) => lx * 0.28 + ly * 0.08;
  const corpse = { id: { isPlayer: true }, x: 200, y: 180, bW: 21, bH: 27, bA: 0, aA: 0, bornAt: 101, dT: 0, fP: 1, backFacing: false };
  const flatPose = R.solvePlayerCorpsePose(corpse, { yaw: 0 }, { progress: 1, floorHeightFn: () => 0 });
  const slopePose = R.solvePlayerCorpsePose(corpse, { yaw: 0 }, { progress: 1, floorHeightFn: slopeFn });

  const headFloor = slopeFn(slopePose.head.x, slopePose.head.y);
  assert.ok(slopePose.head.z >= headFloor + slopePose.headRadius * 0.98, 'uphill head stays above sloped floor');
  assert.ok(slopePose.head.z > flatPose.head.z + 2.5, 'head elevates smoothly up slope');

  for (const leg of slopePose.legs) {
    const aFloor = slopeFn(leg.ankle.x, leg.ankle.y);
    const kFloor = slopeFn(leg.knee.x, leg.knee.y);
    assert.ok(leg.ankle.z >= aFloor + 1.4, 'sloped ankle clears local floor');
    assert.ok(leg.knee.z >= kFloor + 1.8, 'sloped knee clears local floor');
    const flatIdx = slopePose.legs.indexOf(leg);
    const dFlatThigh = Math.hypot(
      flatPose.legs[flatIdx].knee.x - flatPose.legs[flatIdx].hip.x,
      flatPose.legs[flatIdx].knee.y - flatPose.legs[flatIdx].hip.y,
      flatPose.legs[flatIdx].knee.z - flatPose.legs[flatIdx].hip.z
    );
    const dSlopeThigh = Math.hypot(
      leg.knee.x - leg.hip.x,
      leg.knee.y - leg.hip.y,
      leg.knee.z - leg.hip.z
    );
    assert.ok(Math.abs(dSlopeThigh - dFlatThigh) < 2.2, `thigh length stays anatomical on slope (${dSlopeThigh.toFixed(2)} vs ${dFlatThigh.toFixed(2)})`);
  }

  const curbFn = (lx) => (lx > 6 ? 10 : 0);
  const curbPose = R.solvePlayerCorpsePose(corpse, { yaw: 0 }, { progress: 1, floorHeightFn: curbFn });
  assert.ok(curbPose.head.z >= 10 + curbPose.headRadius * 0.95, 'head on raised curb never embeds into curb');
});

test('createCorpseFloorPhysics & stepCorpseFloorPhysics simulate sequential impacts, bounces, slope sliding, and settling', () => {
  const c = { id: { isPlayer: true }, x: 100, y: 100, bA: 0.4, aA: 0.1, bornAt: 77, fP: 0.65, fall: { impulse: 3.6, done: false } };
  const phys = R.createCorpseFloorPhysics(c);
  assert.equal(phys.settled, false);
  assert.ok(R.CORPSE_LANDING_STATES.includes(phys.landingState), `valid landingState: ${phys.landingState}`);

  let maxBounces = 0;
  for (let frame = 0; frame < 110; frame++) {
    c.fP = Math.min(1, 0.65 + frame * 0.04);
    if (c.fP >= 1) c.fall.done = true;
    R.stepCorpseFloorPhysics(phys, c, () => 0, 1);
    for (const k of Object.keys(phys.parts)) {
      if (phys.parts[k].bounces > maxBounces) maxBounces = phys.parts[k].bounces;
    }
  }
  assert.equal(phys.settled, true, 'corpse floor physics settles deterministically');
  assert.ok(phys.totalContacts >= 7, `all 7 body parts contacted ground (${phys.totalContacts})`);
  assert.ok(maxBounces >= 1, `ground impact produces damped restitution bounce (${maxBounces})`);
  assert.ok(Math.hypot(c.x - 100, c.y - 100) > 0.5, 'initial impact velocity slides corpse across floor');

  const gentle = { id: { isPlayer: true }, x: 0, y: 0, bA: 0, aA: 0, fP: 1, fall: { impulse: 0, done: true } };
  const gentlePhys = R.createCorpseFloorPhysics(gentle, { seed: 91 });
  gentlePhys.settled = false; gentlePhys.slideVx = 0; gentlePhys.slideVy = 0;
  for (let i = 0; i < 40; i++) R.stepCorpseFloorPhysics(gentlePhys, gentle, (lx) => lx * 0.05, 1);
  assert.ok(Math.abs(gentle.x) < 0.05, 'gentle slope holds corpse via static friction');

  const steep = { id: { isPlayer: true }, x: 0, y: 0, bA: 0, aA: 0, fP: 1, fall: { impulse: 0, done: true } };
  const steepPhys = R.createCorpseFloorPhysics(steep, { seed: 91 });
  steepPhys.settled = false; steepPhys.slideVx = 0; steepPhys.slideVy = 0;
  for (let i = 0; i < 40; i++) R.stepCorpseFloorPhysics(steepPhys, steep, (lx) => lx * 0.55, 1);
  assert.ok(steep.x < -1.0, `steep slope slides corpse downhill (${steep.x.toFixed(2)})`);
});

test('all 6 CORPSE_LANDING_STATES produce distinct 3D poses without twin right-angled arms', () => {
  assert.equal(R.CORPSE_LANDING_STATES.length, 6);
  const signatures = new Set();
  for (const state of R.CORPSE_LANDING_STATES) {
    const c = { id: { isPlayer: true }, x: 50, y: 50, bW: 21, bH: 27, bA: 0.2, aA: 0.2, bornAt: 123, dT: 0, fP: 1, backFacing: state === 'face_plant' };
    const phys = R.createCorpseFloorPhysics(c, { seed: 123, landingState: state, settled: true });
    const pose = R.solvePlayerCorpsePose(c, { yaw: 0.2 }, { progress: 1, physState: phys, floorHeightFn: () => 0 });
    assert.equal(pose.landingState, state);
    const [flexL, flexR] = pose.armFlexions;
    assert.equal((flexL > 0.90 && flexL < 1.65) && (flexR > 0.90 && flexR < 1.65), false, `${state} has no twin right-angled arms`);
    signatures.add(`${pose.legMode}|${Math.round(pose.bodyRoll * 10)}|${Math.round(pose.pelvisTwist * 10)}|${pose.faceDown}`);
  }
  assert.ok(signatures.size >= 5, `landing states yield distinct physical configurations (${signatures.size}/6 unique)`);
});

test('enforceSnapshotFloorPlane lifts penetrating parts and loose props strictly above local floor', () => {
  const mkMat = (x, y, z, s) => new Float32Array([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, x, y, z, 1]);
  const snapshot = {
    parts: [
      { part: 'torso', mesh: 'torso', matrix: mkMat(0, 0, 2.0, 5.0) },
      { part: 'head', mesh: 'player_head_sphere', matrix: mkMat(14, 0, 1.5, 5.5) },
      { part: 'dropped_weapon_0', mesh: 'rifle', matrix: mkMat(22, 10, -2.0, 4.0) },
    ],
    sockets: { head: { x: 14, y: 0, z: 1.5 } },
  };
  R.enforceSnapshotFloorPlane(snapshot, () => 0, { mode: 'body' });
  assert.ok(snapshot.floorContact && snapshot.floorContact.minClearance >= -0.01, `no part clips floor (minClearance=${snapshot.floorContact.minClearance.toFixed(3)})`);
  assert.ok(snapshot.floorContact.lifted > 2.0, 'penetrating body was lifted coherently');
  assert.ok(snapshot.parts[2].matrix[14] > 0, 'loose dropped weapon lifted independently above floor');
  assert.ok(snapshot.sockets.head.z > 5.0, 'head socket lifted in lockstep with body');
});

test('stepCorpsePieceFloor3D arcs, bounces, damps spin/speed, and settles flying fragments above floor', () => {
  const c = { x: 100, y: 100 };
  const piece = { type: 'torso', x: 0, y: 0, vx: 5.5, vy: 2.0, rot: 0, vr: 0.35 };
  let peakZ = 0;
  for (let i = 0; i < 120; i++) {
    R.stepCorpsePieceFloor3D(c, piece, () => 0, 1);
    if (piece.z > peakZ) peakZ = piece.z;
  }
  assert.ok(peakZ > 10, `fragment launches into 3D ballistic arc (peakZ=${peakZ.toFixed(2)})`);
  assert.ok(piece.pbounces >= 1, `fragment bounces on floor impact (${piece.pbounces})`);
  assert.equal(piece.pSettled, true, 'fragment settles cleanly');
  assert.ok(piece.z >= 4.0, `settled fragment rests cleanly on floor (z=${piece.z.toFixed(2)})`);
});

test('buildVolumetricBloodPool produces organic non-circular silhouettes, downhill slope rivulets, and multi-kind palettes', () => {
  const flatPool = R.buildVolumetricBloodPool(4201, { baseRadius: 24, slopeX: 0, slopeY: 0 });
  assert.equal(flatPool.contour.length, 36);
  assert.equal(flatPool.coreContour.length, 36);
  assert.ok(flatPool.specArcs.length >= 1, 'precomputes up-light wet meniscus specular arcs');
  assert.ok(flatPool.droplets.length >= 6, 'generates outer satellite micro-droplets');
  assert.equal(flatPool.rivulets.length, 0, 'flat ground produces no downhill rivulets');

  const minR = Math.min(...flatPool.radii);
  const maxR = Math.max(...flatPool.radii);
  assert.ok((maxR - minR) / flatPool.baseRadius > 0.30, `organic contour varies significantly from circle (${((maxR - minR) / flatPool.baseRadius).toFixed(2)})`);

  const slopedPool = R.buildVolumetricBloodPool(4201, { baseRadius: 24, slopeX: 0.35, slopeY: 0.05 });
  assert.ok(slopedPool.rivulets.length >= 1, 'sloped ground generates downhill blood rivulets');
  const maxPosX = Math.max(...slopedPool.contour.map((p) => p[0]));
  const maxNegX = Math.abs(Math.min(...slopedPool.contour.map((p) => p[0])));
  assert.ok(maxPosX > maxNegX * 1.18, `pool elongates downhill (+x=${maxPosX.toFixed(1)} vs -x=${maxNegX.toFixed(1)})`);

  const bloodPal = R.deriveBloodPalette([90, 0, 0, 220]);
  const ichorPal = R.deriveBloodPalette([200, 230, 40, 220]);
  const oilPal = R.deriveBloodPalette([24, 21, 16, 220]);
  assert.equal(bloodPal.kind, 'blood');
  assert.equal(ichorPal.kind, 'ichor');
  assert.equal(oilPal.kind, 'oil');
});

test('paintVolumetricBloodPool, buildOrganicBloodDroplets, paintBloodDroplets, and paintEnhancedVectorBlood render cleanly', () => {
  const ops = [];
  const mockCtx = {
    save() { ops.push('save'); },
    restore() { ops.push('restore'); },
    translate(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); ops.push('translate'); },
    scale(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); },
    rotate(a) { assert.ok(Number.isFinite(a)); },
    beginPath() { ops.push('beginPath'); },
    closePath() {},
    moveTo(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); },
    lineTo(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); },
    quadraticCurveTo(a, b, c, d) { assert.ok(Number.isFinite(a + b + c + d)); },
    bezierCurveTo(a, b, c, d, e, f) { assert.ok(Number.isFinite(a + b + c + d + e + f)); },
    arc(x, y, r) { assert.ok(Number.isFinite(x + y + r) && r > 0); },
    ellipse(x, y, rx, ry) { assert.ok(Number.isFinite(x + y + rx + ry) && rx > 0 && ry > 0); },
    fill() { ops.push('fill'); },
    stroke() { ops.push('stroke'); },
    createRadialGradient() { return { addColorStop() {} }; },
  };

  const pool = R.buildVolumetricBloodPool(991, { baseRadius: 22, slopeX: 0.24, slopeY: 0.12 });
  assert.equal(R.paintVolumetricBloodPool(mockCtx, 50, 60, pool, [108, 10, 16, 226], 0.5), true);
  assert.equal(R.paintVolumetricBloodPool(mockCtx, 50, 60, pool, [108, 10, 16, 226], 1.0), true);
  assert.ok(ops.includes('fill') && ops.includes('stroke'), 'volumetric blood paints layered fills and specular/rivulet strokes');

  const drops = R.buildOrganicBloodDroplets(0.7, 20, 777, 5);
  // Pass 03: the count is scaled by the tuned droplet density (bigger, fewer drops at 0.55).
  assert.equal(drops.length, Math.max(1, Math.min(16, Math.round(5 * R.BLOOD_P3_DEFAULTS.density))));
  assert.equal(R.paintBloodDroplets(mockCtx, 10, 20, drops, [111, 9, 16, 224]), true);

  const samplePaths = [
    { points: [[0, 0], [10, -4], [18, 0], [12, 5], [2, 4]], tone: 0 },
    { points: [[14, -2], [24, -1], [22, 3]], tone: 1 },
  ];
  assert.equal(R.paintEnhancedVectorBlood(mockCtx, 30, 40, samplePaths, [111, 9, 16, 224]), true);
});

test('buildProceduralMeshes generates valid multi-stage 3D head hair, over-jetpack drapes, and beard meshes', () => {
  const meshes = R.buildProceduralMeshes();
  const hairMeshNames = [
    'player_hair_stubble',
    'player_hair_buzz',
    'player_hair_short',
    'player_hair_tactical',
    'player_hair_shaggy',
    'player_hair_parted',
    'player_hair_shoulder',
    'player_hair_long_parted',
    'player_hair_mane_parted',
  ];
  const drapeMeshNames = [
    'player_hair_drape_shoulder',
    'player_hair_drape_jetpack',
    'player_hair_drape_jetpack_bare',
    'player_hair_drape_waist',
    'player_hair_drape_waist_bare',
  ];
  const beardMeshNames = [
    'player_beard_shadow',
    'player_beard_stubble',
    'player_beard_short',
    'player_beard_medium',
    'player_beard_full',
    'player_beard_long',
  ];
  for (const name of [...hairMeshNames, ...drapeMeshNames, ...beardMeshNames]) {
    assert.ok(meshes[name], `mesh ${name} must exist`);
    validateMesh(name, meshes[name]);
  }
  const bounds = (m) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < m.positions.length; i += 3) {
      if (m.positions[i] < minX) minX = m.positions[i];
      if (m.positions[i] > maxX) maxX = m.positions[i];
      if (m.positions[i + 2] < minZ) minZ = m.positions[i + 2];
      if (m.positions[i + 2] > maxZ) maxZ = m.positions[i + 2];
    }
    return { minX, maxX, minZ, maxZ, spanZ: maxZ - minZ };
  };
  const bTac = bounds(meshes.player_hair_tactical);
  const bMane = bounds(meshes.player_hair_mane_parted);
  const bJet = bounds(meshes.player_hair_drape_jetpack);
  const bJetBare = bounds(meshes.player_hair_drape_jetpack_bare);
  const bWaist = bounds(meshes.player_hair_drape_waist);
  const bBeardShort = bounds(meshes.player_beard_short);
  const bBeardLong = bounds(meshes.player_beard_long);

  assert.ok(bMane.spanZ > bTac.spanZ, 'long parted mane crown has greater vertical span than tactical crop');
  assert.ok(bJet.minX < -1.15 && bJet.maxZ > 0.15, `jetpack drape clears rear face & arches above top (minX=${bJet.minX.toFixed(2)}, maxZ=${bJet.maxZ.toFixed(2)})`);
  assert.ok(bWaist.minZ < bJet.minZ - 0.50, 'over-jetpack waist mane drapes significantly further down than mid-jetpack drape');
  assert.ok(bWaist.minZ < -1.55, `waist mane reaches well below jetpack thrusters toward waist (minZ=${bWaist.minZ.toFixed(2)})`);
  assert.ok(bBeardLong.spanZ > bBeardShort.spanZ, 'long frontier beard cascades further down than short beard');
});

test('calendar hair growth rates match real-world biology on 48-min day, 28-day month, 12-month (336-day) year', () => {
  const cfg = R.HAIR_GROWTH_CONFIG;
  assert.equal(cfg.gameDayRealMinutes, 48);
  assert.equal(cfg.gameMonthDays, 28);
  assert.equal(cfg.gameYearMonths, 12);
  assert.equal(cfg.gameSeasonDays, 84);
  assert.equal(cfg.gameYearDays, 336);
  assert.ok(Math.abs(cfg.realDaysPerGameDay - (365.2425 / 336)) < 1e-6);

  assert.ok(Math.abs(cfg.gameHeadMmPerMonth - 12.7) < 0.02, `head month growth ~12.7 mm (got ${cfg.gameHeadMmPerMonth.toFixed(2)})`);
  assert.ok(Math.abs(cfg.gameHeadMmPerYear - 152.4) < 0.05, `head year growth ~152.4 mm (got ${cfg.gameHeadMmPerYear.toFixed(2)})`);
  assert.ok(Math.abs(cfg.gameBeardMmPerYear - 146.097) < 0.05, `beard year growth ~146.1 mm (got ${cfg.gameBeardMmPerYear.toFixed(2)})`);

  const state = R.createPlayerHairState();
  let info = R.evaluatePlayerHairGrowth(state);
  assert.equal(info.headStage, 0);
  assert.equal(info.beardStage, 0);
  assert.equal(info.calendarYear, 1);
  assert.equal(info.calendarMonth, 1);
  assert.equal(info.dayOfMonth, 1);

  // 1 week (7d): scalp stubble (Stage 1), shadow stubble (Stage 1)
  R.advancePlayerHairState(state, 7);
  info = R.evaluatePlayerHairGrowth(state);
  assert.equal(info.headStage, 1);
  assert.equal(info.headMesh, 'player_hair_stubble');
  assert.equal(info.beardStage, 1);
  assert.equal(info.beardMesh, 'player_beard_shadow');

  // 1 full 28-day month (+21d = 28d total): Month 2 Day 1, Buzz Cut (Stage 2), Heavy Stubble (Stage 2)
  R.advancePlayerHairState(state, 21);
  info = R.evaluatePlayerHairGrowth(state);
  assert.equal(info.calendarYear, 1);
  assert.equal(info.calendarMonth, 2);
  assert.equal(info.dayOfMonth, 1);
  assert.equal(info.headStage, 2);
  assert.equal(info.headMesh, 'player_hair_buzz');
  assert.equal(info.beardStage, 2);
  assert.equal(info.beardMesh, 'player_beard_stubble');
  assert.ok(Math.abs(info.headLengthMm - 12.7) < 0.05);

  // 8.5 months (238d total): naturally parted medium hair (Stage 6) & full beard (Stage 5)
  R.advancePlayerHairState(state, 210);
  info = R.evaluatePlayerHairGrowth(state);
  assert.equal(info.headStage, 6);
  assert.equal(info.headMesh, 'player_hair_parted');
  assert.equal(info.beardStage, 5);
  assert.equal(info.beardMesh, 'player_beard_full');

  // 1 full 336-day year (+98d = 336d total): Year 2 Month 1 Day 1, exactly 6.00 inches scalp hair
  R.advancePlayerHairState(state, 98);
  info = R.evaluatePlayerHairGrowth(state);
  assert.equal(info.calendarYear, 2);
  assert.equal(info.calendarMonth, 1);
  assert.equal(info.dayOfMonth, 1);
  assert.ok(Math.abs(info.headLengthInches - 6.0) < 0.02, `1 year = 6.0 inches head hair (${info.headLengthInches.toFixed(2)}")`);

  // ~1.8 years (605d total): Jetpack Drape (Stage 8) & Long Frontier Beard (Stage 6)
  R.advancePlayerHairState(state, 269);
  info = R.evaluatePlayerHairGrowth(state);
  assert.equal(info.headStage, 8);
  assert.equal(info.headMesh, 'player_hair_long_parted');
  assert.equal(info.headDrapeMesh, 'player_hair_drape_jetpack');
  assert.equal(info.beardStage, 6);
  assert.equal(info.beardMesh, 'player_beard_long');

  // ~2.85 years (955d total): Over-Jetpack Mane (Stage 9)
  R.advancePlayerHairState(state, 350);
  info = R.evaluatePlayerHairGrowth(state);
  assert.equal(info.headStage, 9);
  assert.equal(info.headMesh, 'player_hair_mane_parted');
  assert.equal(info.headDrapeMesh, 'player_hair_drape_waist');
});

test('haircut-only player actions strictly shorten hair/beard while debug controls retain magic grow & pause', () => {
  const s = R.createPlayerHairState({ calendarDays: 100, headDays: 940, beardDays: 370 });
  assert.equal(R.evaluatePlayerHairGrowth(s).headStage, 9);
  assert.equal(R.evaluatePlayerHairGrowth(s).beardStage, 6);

  // Player haircuts shorten step by step or down to presets
  R.trimPlayerHairState(s, 'trim_hair');
  assert.equal(R.evaluatePlayerHairGrowth(s).headStage, 8);
  R.trimPlayerHairState(s, 'short_crop');
  assert.equal(R.evaluatePlayerHairGrowth(s).headStage, 3);
  R.trimPlayerHairState(s, 'buzz_hair');
  assert.equal(R.evaluatePlayerHairGrowth(s).headStage, 2);
  R.trimPlayerHairState(s, 'shave_head');
  assert.equal(R.evaluatePlayerHairGrowth(s).headStage, 0);

  // Strict haircut-only invariant: calling buzz_hair, short_crop, or trim_hair when bald/short MUST NOT grow hair!
  R.trimPlayerHairState(s, 'buzz_hair');
  assert.equal(R.evaluatePlayerHairGrowth(s).headStage, 0, 'buzz_hair cannot magically grow bald head');
  R.trimPlayerHairState(s, 'short_crop');
  assert.equal(R.evaluatePlayerHairGrowth(s).headStage, 0, 'short_crop cannot magically grow bald head');
  R.trimPlayerHairState(s, 'trim_hair', 6);
  assert.equal(R.evaluatePlayerHairGrowth(s).headStage, 0, 'trim_hair with higher target cannot grow hair');

  R.trimPlayerHairState(s, 'trim_beard');
  assert.equal(R.evaluatePlayerHairGrowth(s).beardStage, 5);
  R.trimPlayerHairState(s, 'shave_beard');
  assert.equal(R.evaluatePlayerHairGrowth(s).beardStage, 0);
  R.trimPlayerHairState(s, 'trim_beard', 4);
  assert.equal(R.evaluatePlayerHairGrowth(s).beardStage, 0, 'trim_beard cannot magically grow clean-shaven face');

  // Debug set_stages & autoGrow pause still work for debug workflows
  R.trimPlayerHairState(s, 'set_stages', { headStage: 6, beardStage: 4 });
  assert.equal(R.evaluatePlayerHairGrowth(s).headStage, 6);
  assert.equal(R.evaluatePlayerHairGrowth(s).beardStage, 4);

  s.autoGrow = false;
  const beforeHead = s.headDays;
  R.advancePlayerHairState(s, 56);
  assert.equal(s.calendarDays, 156);
  assert.equal(s.headDays, beforeHead);

  R.setPlayerHairColorPreset(s, 'AUBURN');
  const raw = R.serializePlayerHairState(s);
  const restored = R.deserializePlayerHairState(raw);
  assert.deepEqual(restored, raw);
  assert.equal(restored.colorPresetId, 'AUBURN');
  assert.deepEqual(restored.hairColor, [124, 52, 32]);

  R.trimPlayerHairState(restored, 'clean_shave');
  assert.equal(R.evaluatePlayerHairGrowth(restored).headStage, 0);
  assert.equal(R.evaluatePlayerHairGrowth(restored).beardStage, 0);
});

test('hair growth applies strictly to human player, drapes over jetpack on stages 8-9, respects headwear, and persists on corpses', () => {
  const meshes = R.buildProceduralMeshes();
  const state = R.createPlayerHairState({ headDays: 940, beardDays: 200 });
  const npc = { isPlayer: false, bodyW: 21, bodyH: 27 };
  assert.equal(R.applyPlayerHairGrowthToActor(npc, state), null, 'NPC must never receive player hair growth');
  assert.equal(npc.hairGrowthStage, undefined);

  const playerActor = { isPlayer: true, bodyW: 21, bodyH: 27 };
  const applied = R.applyPlayerHairGrowthToActor(playerActor, state);
  assert.equal(applied.headStage, 9);
  assert.equal(applied.beardStage, 5);
  assert.equal(playerActor.hairStageIndex, 9);
  assert.equal(playerActor.beardStageIndex, 5);

  const basis = R.axialPostureFrame(0, 0, 0, 0);
  const makePose = (withJetpack) => ({
    chest: { x: 0, y: 0, z: 26 },
    pelvis: { x: 0, y: 0, z: 16 },
    head: { x: 0, y: 0, z: 37 },
    jetpack: withJetpack ? { center: { x: -7.6, y: 0, z: 26 }, scale: 17 } : null,
    arms: [],
    legs: [],
    stance: 'STAND',
  });
  const runDetail = (actor, flags = {}) => {
    const parts = [{ part: 'head', mesh: 'head', matrix: new Float32Array(16) }];
    if (flags.jetpack) parts.push({ part: 'jetpack', mesh: 'jetpack', matrix: new Float32Array(16) });
    R.appendPlayerDetailParts({
      c: actor, p: makePose(!!flags.jetpack), parts,
      sockets: flags.jetpack ? { jetpackCenter: { x: -7.6, y: 0, z: 26 } } : {},
      palette: { shirt: [190, 35, 35], pants: [45, 78, 150], skin: [235, 180, 140], boot: [34, 38, 44] },
      basis, hipBasis: basis, headBasis: basis,
      headRadius: 5.5, R: { upper: 10.6, fore: 9.6, upperW: 10.5, foreW: 8.4, thighW: 12, shinW: 9.2, foot: 10.5, hand: 9.2 },
      widthScale: 1, options: {}, selected: () => true, hitFlash: false,
      armored: !!flags.armored, chemist: !!flags.chemist, ninja: !!flags.ninja, cowboy: !!flags.cowboy,
      assetMeshes: meshes, hudFaceState: 0,
    });
    return parts;
  };

  const npcParts = runDetail({ isPlayer: false, hairGrowthStage: 1, beardGrowthStage: 1, hairStageIndex: 9, beardStageIndex: 6 }, { jetpack: true });
  assert.equal(npcParts.some((q) => q.part === 'player_hair' || q.part === 'player_hair_drape' || q.part === 'player_beard'), false);

  const jetpackParts = runDetail(playerActor, { jetpack: true });
  assert.equal(jetpackParts.find((q) => q.part === 'player_hair').mesh, 'player_hair_mane_parted');
  assert.equal(jetpackParts.find((q) => q.part === 'player_hair_drape').mesh, 'player_hair_drape_arch');
  assert.equal(jetpackParts.find((q) => q.part === 'player_hair_drape_mid').mesh, 'player_hair_tail_mid');
  assert.equal(jetpackParts.find((q) => q.part === 'player_hair_drape_tip').mesh, 'player_hair_tail_tip');
  assert.equal(jetpackParts.find((q) => q.part === 'player_hair_lock_l').mesh, 'player_hair_curtain_lock');
  assert.equal(jetpackParts.find((q) => q.part === 'player_hair_lock_r').mesh, 'player_hair_curtain_lock');
  assert.equal(jetpackParts.find((q) => q.part === 'player_beard').mesh, 'player_beard_full');
  assert.equal(jetpackParts.find((q) => q.part === 'player_beard_tail').mesh, 'player_beard_tail_dynamic');

  const bareBackParts = runDetail(playerActor, { jetpack: false });
  assert.equal(bareBackParts.some((q) => q.part === 'player_hair_drape'), false, 'bare back hinges directly at nape without jetpack arch');
  assert.equal(bareBackParts.find((q) => q.part === 'player_hair_drape_mid').mesh, 'player_hair_tail_mid');
  assert.equal(bareBackParts.find((q) => q.part === 'player_hair_drape_tip').mesh, 'player_hair_tail_tip');

  const cowboyParts = runDetail(playerActor, { cowboy: true, jetpack: true });
  assert.equal(cowboyParts.some((q) => q.part === 'player_hair' || q.part === 'player_hair_drape' || q.part === 'player_hair_drape_mid'), false, 'cowboy hat covers head hair & drape');
  assert.equal(cowboyParts.find((q) => q.part === 'player_beard').mesh, 'player_beard_full', 'beard stays visible under cowboy hat');
  assert.equal(cowboyParts.find((q) => q.part === 'player_beard_tail').mesh, 'player_beard_tail_dynamic', 'beard tail stays visible under cowboy hat');

  const armoredParts = runDetail(playerActor, { armored: true, jetpack: true });
  assert.equal(armoredParts.some((q) => q.part === 'player_hair' || q.part === 'player_hair_drape' || q.part === 'player_beard' || q.part === 'player_beard_tail'), false);

  assert.equal(R.corpsePartMatchesRegion('player_hair_drape', 'head'), true);
  assert.equal(R.corpsePartMatchesRegion('player_hair_drape_mid', 'head'), true);
  assert.equal(R.corpsePartMatchesRegion('player_hair_drape_tip', 'head'), true);
  assert.equal(R.corpsePartMatchesRegion('player_hair_lock_l', 'head'), true);
  assert.equal(R.corpsePartMatchesRegion('player_hair_lock_r', 'head'), true);
  assert.equal(R.corpsePartMatchesRegion('player_beard', 'head'), true);
  assert.equal(R.corpsePartMatchesRegion('player_beard_tail', 'head'), true);
  assert.equal(R.corpsePartMatchesRegion('player_beard_tail', 'legs'), false);
});

test('organic hair & beard physics: framerate-invariant, rotational whip lag, sprint slipstream, jetpack updraft, wind & rain wetness', () => {
  const meshes = R.buildProceduralMeshes();
  for (const name of [
    'player_hair_drape_arch',
    'player_hair_tail_mid',
    'player_hair_tail_tip',
    'player_hair_curtain_lock',
    'player_beard_tail_dynamic',
  ]) {
    assert.ok(meshes[name], `dynamic hair mesh ${name} must exist`);
    validateMesh(name, meshes[name]);
  }

  // 1. Framerate invariance across 60Hz vs 120Hz under identical sprint + turn motion
  let st60 = R.createPlayerHairPhysicsState();
  let st120 = R.createPlayerHairPhysicsState();
  for (let i = 0; i < 60; i++) {
    const t = i / 60;
    st60 = R.updatePlayerHairPhysics(st60, {
      dt: 1 / 60, frame: i, x: t * 180, y: 0, vx: 180, vy: 0, headYaw: t * 1.4,
      isMoving: true, gait: 1, walkCycle: t * 9, headStage: 9, beardStage: 6, hasJetpack: true,
      debugWind: { vx: 0, vy: 0, gust: 0 },
    });
  }
  for (let i = 0; i < 120; i++) {
    const t = i / 120;
    st120 = R.updatePlayerHairPhysics(st120, {
      dt: 1 / 120, frame: i, x: t * 180, y: 0, vx: 180, vy: 0, headYaw: t * 1.4,
      isMoving: true, gait: 1, walkCycle: t * 9, headStage: 9, beardStage: 6, hasJetpack: true,
      debugWind: { vx: 0, vy: 0, gust: 0 },
    });
  }
  assert.ok(Math.abs(st60.backMid.x - st120.backMid.x) < 0.08, `60Hz vs 120Hz backMid.x invariance (${st60.backMid.x.toFixed(3)} vs ${st120.backMid.x.toFixed(3)})`);
  assert.ok(Math.abs(st60.backTip.y - st120.backTip.y) < 0.12, `60Hz vs 120Hz backTip.y invariance (${st60.backTip.y.toFixed(3)} vs ${st120.backTip.y.toFixed(3)})`);

  // 2. Forward sprint streams back hair & beard backward while jetpack anti-clipping keeps backMid.x >= -0.06
  let sprintSt = R.createPlayerHairPhysicsState();
  for (let i = 0; i < 45; i++) {
    sprintSt = R.updatePlayerHairPhysics(sprintSt, {
      dt: 1 / 60, frame: i, vx: 220, vy: 0, headYaw: 0, isMoving: true, gait: 1, walkCycle: i * 0.25,
      headStage: 9, beardStage: 6, hasJetpack: true, debugWind: { vx: 0, vy: 0, gust: 0 },
    });
  }
  assert.ok(sprintSt.backMid.x > 0.45, `sprinting forward streams back hair backward (got ${sprintSt.backMid.x.toFixed(3)})`);
  assert.ok(sprintSt.backTip.x > sprintSt.backMid.x * 0.9, 'lower tip streams strongly with upper cascade');
  assert.ok(sprintSt.beardTip.x > 0.25, `sprinting streams long beard back toward chest (got ${sprintSt.beardTip.x.toFixed(3)})`);

  // 3. Fast clockwise spin (+headYawVel) whips trailing hair & beard in opposite (-Y) direction with S-curve lag
  let spinSt = R.createPlayerHairPhysicsState();
  for (let i = 0; i < 24; i++) {
    spinSt = R.updatePlayerHairPhysics(spinSt, {
      dt: 1 / 60, frame: i, vx: 0, vy: 0, headYaw: i * 0.16, headStage: 9, beardStage: 6,
      hasJetpack: true, debugWind: { vx: 0, vy: 0, gust: 0 },
    });
  }
  assert.ok(spinSt.backMid.y < -0.40, `clockwise spin whips back hair to -Y (got ${spinSt.backMid.y.toFixed(3)})`);
  assert.ok(spinSt.beardTip.y < -0.25, `clockwise spin whips long beard to -Y (got ${spinSt.beardTip.y.toFixed(3)})`);
  assert.ok(spinSt.backMid.x >= -0.06, `jetpack anti-clipping holds during spin (got ${spinSt.backMid.x.toFixed(3)})`);

  // 4. Jetpack dash updraft billows hair upward dramatically then settles cleanly when dash stops
  let jpSt = R.createPlayerHairPhysicsState();
  for (let i = 0; i < 30; i++) {
    jpSt = R.updatePlayerHairPhysics(jpSt, {
      dt: 1 / 60, frame: i, vx: 260, vy: 0, headYaw: 0, dashActive: true,
      headStage: 9, beardStage: 6, hasJetpack: true, debugWind: { vx: 0, vy: 0, gust: 0 },
    });
  }
  const peakLift = jpSt.backMid.z;
  const peakBillow = jpSt.jetpackBillow;
  assert.ok(peakLift > 0.55 && peakBillow > 0.85, `jetpack dash lifts mane upward (lift=${peakLift.toFixed(3)}, billow=${peakBillow.toFixed(3)})`);
  for (let i = 30; i < 180; i++) {
    jpSt = R.updatePlayerHairPhysics(jpSt, {
      dt: 1 / 60, frame: i, vx: 0, vy: 0, headYaw: 0, dashActive: false,
      headStage: 9, beardStage: 6, hasJetpack: true, debugWind: { vx: 0, vy: 0, gust: 0 },
    });
  }
  assert.ok(jpSt.backMid.z < peakLift * 0.25 && jpSt.jetpackBillow < 0.05, 'mane settles back cleanly after jetpack dash ends');

  // 5. Weather wind & rain wetness weight: rain raises wetness, dries when clear, and crosswind deflects hair
  let wSt = R.createPlayerHairPhysicsState();
  for (let i = 0; i < 90; i++) {
    wSt = R.updatePlayerHairPhysics(wSt, {
      dt: 1 / 30, frame: i, vx: 0, vy: 0, headYaw: 0, isRaining: true, weatherKind: 'ACID_RAIN',
      headStage: 9, beardStage: 6, hasJetpack: true, debugWind: { vx: 0, vy: 180, gust: 0.8 },
    });
  }
  const wetPeak = wSt.wetness;
  assert.ok(wetPeak > 0.14, `rain gradually wets hair (wetness=${wetPeak.toFixed(3)})`);
  assert.ok(wSt.backMid.y > 0.35 && wSt.rightCurtain.y > 0.25, `crosswind (+Y) deflects back hair & curtains to +Y (backY=${wSt.backMid.y.toFixed(3)})`);
  for (let i = 90; i < 180; i++) {
    wSt = R.updatePlayerHairPhysics(wSt, {
      dt: 1 / 30, frame: i, vx: 0, vy: 0, headYaw: 0, isRaining: false, weatherKind: '',
      headStage: 9, beardStage: 6, hasJetpack: true, debugWind: { vx: 0, vy: 0, gust: 0 },
    });
  }
  assert.ok(wSt.wetness < wetPeak, `hair evaporates and dries when rain stops (${wSt.wetness.toFixed(3)} < ${wetPeak.toFixed(3)})`);

  // 6. Live physics actively moves articulated 3D part matrices in appendPlayerDetailParts
  const basis = R.axialPostureFrame(0, 0, 0, 0);
  const makePartsForPhys = (phys) => {
    const actor = {
      isPlayer: true, bodyW: 21, bodyH: 27,
      hairGrowthStage: 1, beardGrowthStage: 1, hairStageIndex: 9, beardStageIndex: 6,
      _playerHairPhysics: phys,
    };
    const parts = [{ part: 'head', mesh: 'head', matrix: new Float32Array(16) }];
    R.appendPlayerDetailParts({
      c: actor,
      p: { chest: { x: 0, y: 0, z: 26 }, pelvis: { x: 0, y: 0, z: 16 }, head: { x: 0, y: 0, z: 37 }, jetpack: { center: { x: -7.6, y: 0, z: 26 }, scale: 17 }, arms: [], legs: [], stance: 'STAND' },
      parts, sockets: { jetpackCenter: { x: -7.6, y: 0, z: 26 } },
      palette: { shirt: [190, 35, 35], pants: [45, 78, 150], skin: [235, 180, 140], boot: [34, 38, 44] },
      basis, hipBasis: basis, headBasis: basis,
      headRadius: 5.5, R: { upper: 10.6, fore: 9.6, upperW: 10.5, foreW: 8.4, thighW: 12, shinW: 9.2, foot: 10.5, hand: 9.2 },
      widthScale: 1, options: {}, selected: () => true, hitFlash: false,
      armored: false, chemist: false, ninja: false, cowboy: false,
      assetMeshes: meshes, hudFaceState: 0,
    });
    return parts;
  };
  const restParts = makePartsForPhys(R.createPlayerHairPhysicsState());
  const spinParts = makePartsForPhys(spinSt);
  const restTipM = restParts.find((q) => q.part === 'player_hair_drape_tip').matrix;
  const spinTipM = spinParts.find((q) => q.part === 'player_hair_drape_tip').matrix;
  const tipDeltaY = Math.abs(spinTipM[13] - restTipM[13]);
  assert.ok(tipDeltaY > 1.5, `rotational whip visibly displaces articulated mane tip in 3D space (deltaY=${tipDeltaY.toFixed(2)})`);
});
