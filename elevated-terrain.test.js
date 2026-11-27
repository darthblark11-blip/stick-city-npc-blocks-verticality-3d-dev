const test = require('node:test');
const assert = require('node:assert/strict');
const ET = require('./elevated-terrain');

test('ElevatedTerrain facade re-exports Heightfield, Physics, Renderer, and live diagnostics', () => {
  assert.ok(ET.Heightfield && ET.Physics && ET.Renderer);
  assert.equal(typeof ET.sampleHeight, 'function');
  assert.equal(typeof ET.sampleDifferential, 'function');
  assert.equal(typeof ET.resolveSupportingSurface, 'function');
  assert.equal(typeof ET.computeRenderScale, 'function');
  assert.equal(typeof ET.computeSlopeSpeedFactor, 'function');
  assert.equal(typeof ET.resolveTerrainMovement, 'function');
  assert.equal(typeof ET.stepActorVerticalPhysics, 'function');
  assert.equal(typeof ET.raycastTerrain3D, 'function');
  assert.equal(typeof ET.createActorSlopeHooks, 'function');
  assert.equal(typeof ET.bakeChunkRelief, 'function');
  assert.equal(typeof ET.buildVisibleCliffMasses, 'function');
  assert.equal(typeof ET.paintGLRigTerrainHeight, 'function');
  assert.equal(typeof ET.computeCameraFraming, 'function');

  const masses = ET.buildVisibleCliffMasses(
    3,
    { left: 4800, right: 8400, top: 4800, bottom: 8400 },
    { camX: 5200, camY: 5200, width: 1280, height: 720, zoom: 1 },
    { cel: false, lightDx: -0.6, lightDy: -0.8 }
  );
  assert.ok(masses.length > 0);

  const diag = ET.getDiagnostics(3, true);
  assert.equal(diag.active, true);
  assert.equal(diag.biome, 3);
  assert.equal(diag.heightOrigin, -192);
  assert.equal(diag.lastCliffMassCount, masses.length);

  const interiorDiag = ET.getDiagnostics(8, false);
  assert.equal(interiorDiag.active, false);
});
