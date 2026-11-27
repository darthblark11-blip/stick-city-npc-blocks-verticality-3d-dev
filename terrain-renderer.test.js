const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('./terrain-renderer');
const H = require('./terrain-heightfield');

function createMockCtx() {
  let stackDepth = 0;
  let fills = 0;
  let strokes = 0;
  let fillRects = 0;
  return {
    get stackDepth() { return stackDepth; },
    get fills() { return fills; },
    get strokes() { return strokes; },
    get fillRects() { return fillRects; },
    save() { stackDepth++; },
    restore() { stackDepth--; assert.ok(stackDepth >= 0, 'restore never underflows save stack'); },
    scale(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); },
    translate(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); },
    rotate(a) { assert.ok(Number.isFinite(a)); },
    beginPath() {},
    closePath() {},
    moveTo(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); },
    lineTo(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); },
    arc(x, y, r) { assert.ok(Number.isFinite(x + y + r) && r > 0); },
    ellipse(x, y, rx, ry) { assert.ok(Number.isFinite(x + y + rx + ry) && rx > 0 && ry > 0); },
    fillRect(x, y, w, h) { assert.ok(Number.isFinite(x + y + w + h)); fillRects++; },
    fill() { fills++; },
    stroke() { strokes++; },
  };
}

test('bakeChunkRelief renders hypsometric tints, marching-squares contours, and stairs with balanced save/restore', () => {
  for (let biome = 1; biome <= 7; biome++) {
    const ctx = createMockCtx();
    const cx = 5;
    const cy = 5;
    const stats = R.bakeChunkRelief(ctx, biome, cx, cy, cx * H.CHUNK_W, cy * H.CHUNK_W, {});
    assert.equal(ctx.stackDepth, 0, `biome ${biome} save/restore stack balanced`);
    assert.equal(stats.baked, true, `biome ${biome} relief baked`);
    assert.ok(ctx.fillRects > 10, `biome ${biome} painted hypsometric/slope cells (${ctx.fillRects})`);
  }
});

test('buildVisibleCliffMasses extrudes 2.5D massLean cliff/retaining walls across camera quadrants with balanced stack', () => {
  const viewBounds = { left: 4800, right: 8400, top: 4800, bottom: 8400 };
  const camState = { camX: 5400, camY: 5400, width: 1280, height: 720, zoom: 1 };

  for (let biome = 1; biome <= 7; biome++) {
    const masses = R.buildVisibleCliffMasses(biome, viewBounds, camState, { cel: biome <= 2, lightDx: -0.6, lightDy: -0.8 });
    assert.ok(masses.length >= 1, `biome ${biome} emits visible 2.5D cliff/pier masses (${masses.length})`);
    const ctx = createMockCtx();
    for (const m of masses) {
      assert.equal(m._isTerrainRelief, true);
      assert.ok(Number.isFinite(m._depthKey));
      m.draw(ctx);
    }
    assert.equal(ctx.stackDepth, 0, `biome ${biome} cliff mass drawing leaves stack balanced`);
  }
});

test('drawElevatedDecks, drawCliffShadows2D, and drawValleyAtmosphere render cleanly with zero stack leak', () => {
  const ctx = createMockCtx();
  const bounds = { left: 4800, right: 12000, top: 4800, bottom: 12000 };
  const cam = { camX: 6000, camY: 6000, width: 1280, height: 720, zoom: 1 };
  const light = { daylight: 0.9, lightDx: -0.6, lightDy: -0.8, shadowLengthScale: 1.1 };

  let totalDecks = 0;
  for (let b = 1; b <= 7; b++) {
    totalDecks += R.drawElevatedDecks(ctx, b, bounds, cam, light, 'underpass_ao');
    totalDecks += R.drawElevatedDecks(ctx, b, bounds, cam, light, 'deck_surface');
    R.drawCliffShadows2D(ctx, b, bounds, light);
    R.drawValleyAtmosphere(ctx, b, bounds, light);
  }
  assert.ok(totalDecks >= 2, 'renders elevated bridge decks and underpass AO');
  assert.equal(ctx.stackDepth, 0, 'all ground/deck/mist passes preserve stack depth 0');
});

test('paintGLRigTerrainHeight enforces <= 1,080 triangle budget and preserves flat-ground noon neutrality', () => {
  const ctx = createMockCtx();
  // Flat protected Sector 1 core around (0,0) -> 0 triangles emitted!
  let triCalls = 0;
  const flatRes = R.paintGLRigTerrainHeight(
    ctx,
    1,
    { left: -900, right: 900, top: -600, bottom: 600 },
    () => { triCalls++; }
  );
  assert.equal(flatRes.triangleCount, 0, 'flat core emits 0 triangles (preserves noon neutrality)');
  assert.equal(triCalls, 0);

  // Huge overworld zoom-out view -> strictly <= 1,080 triangles!
  for (let b = 1; b <= 7; b++) {
    const res = R.paintGLRigTerrainHeight(
      ctx,
      b,
      { left: 4800, right: 12000, top: 4800, bottom: 10800 },
      () => {}
    );
    assert.ok(res.triangleCount > 0 && res.triangleCount <= 1080, `biome ${b} triangleCount=${res.triangleCount} <= 1080`);
    assert.equal(ctx.stackDepth, 0);
  }
});

test('computeCameraFraming provides smooth vista pull-back and exact invertible world <-> screen projection', () => {
  const state = {};
  let frame = null;
  for (let i = 0; i < 60; i++) {
    frame = R.computeCameraFraming(6200, 6400, 120, 1.0, state, 1 / 60, { viewportWidth: 1280, viewportHeight: 720 });
  }
  assert.ok(frame.effectiveZoom < 0.94 && frame.effectiveZoom >= 0.90, `high plateau pulls zoom out for vista (${frame.effectiveZoom.toFixed(3)})`);

  const screen = frame.worldToScreen(6350.5, 6280.25);
  const roundTrip = frame.screenToWorld(screen.sx, screen.sy);
  assert.ok(Math.abs(roundTrip.wx - 6350.5) < 1e-9 && Math.abs(roundTrip.wy - 6280.25) < 1e-9, 'zero mouse/aim unprojection drift');
});
