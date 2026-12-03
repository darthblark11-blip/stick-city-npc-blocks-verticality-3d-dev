import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_BLOOD_CONFIG,
  LIGHTING_PRESETS,
  buildRefinedBloodPool,
  createInitialSimState,
  deriveLitBloodPalette,
  emitBloodImpact,
  resolveLightVector,
  seedDemoScene,
  stepBloodSimulation,
} from './bloodEngine';
import {
  analyzeStickCityFile,
  applyPass03ToSource,
  generateGameJsPass03Snippet,
  generatePlayer3DPass03Snippet,
} from './patchGenerator';

test('resolveLightVector guards against zero-length light vectors with Pass 01 moonlight fallback', () => {
  const zeroPreset = {
    ...LIGHTING_PRESETS.moonlight,
    lightDirection: [0, 0, 0] as [number, number, number],
  };
  const v = resolveLightVector(zeroPreset);
  assert.ok(Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]));
  assert.equal(v[0], -0.32);
  assert.equal(v[1], -0.42);
  assert.equal(v[2], 0.85);
});

test('deriveLitBloodPalette darkens blood under moonlit night and reduces wetness during oxidation', () => {
  const day = deriveLitBloodPalette([152, 18, 26], LIGHTING_PRESETS.daylight, 0.8, 0.0);
  const night = deriveLitBloodPalette([152, 18, 26], LIGHTING_PRESETS.moonlight, 0.8, 0.0);
  const dried = deriveLitBloodPalette([152, 18, 26], LIGHTING_PRESETS.daylight, 0.8, 0.85);

  assert.ok(night.lumaScale < day.lumaScale, 'night blood should be darker than daylight blood');
  assert.ok(dried.lumaScale < day.lumaScale, 'oxidized blood should darken over time');
  assert.ok(dried.wetnessFactor < day.wetnessFactor, 'dried blood should be less reflective');
  assert.ok(night.specular.startsWith('rgba('));
});

test('buildRefinedBloodPool generates deterministic 44-point unified contour and slope rivulets', () => {
  const lightDir = resolveLightVector(LIGHTING_PRESETS.moonlight);
  const p1 = buildRefinedBloodPool(24, 4242, DEFAULT_BLOOD_CONFIG, lightDir);
  const p2 = buildRefinedBloodPool(24, 4242, DEFAULT_BLOOD_CONFIG, lightDir);

  assert.equal(p1.contour.length, 44);
  assert.deepEqual(p1.contour, p2.contour);
  assert.ok(p1.rivulets.length >= 1, 'sloped terrain should generate downhill rivulets');
  assert.ok(p1.droplets.length >= 4, 'pool should include satellite micro-droplets');
  for (const [x, y] of p1.contour) {
    assert.ok(Number.isFinite(x) && Number.isFinite(y));
  }
});

test('stepBloodSimulation applies gravity and spawns wall drips when droplets hit vertical wall', () => {
  const state = createInitialSimState();
  const lightDir = resolveLightVector(LIGHTING_PRESETS.streetlamp);
  const wallPlaneY = 168;
  const curbY = 312;

  // Fire directly upward into the vertical wall facade
  emitBloodImpact(state, 360, wallPlaneY + 18, 48, -Math.PI * 0.5, 'shotgun', DEFAULT_BLOOD_CONFIG, lightDir, 999);
  assert.ok(state.particles.length >= 20);

  for (let i = 0; i < 60; i++) {
    stepBloodSimulation(state, 0.025, DEFAULT_BLOOD_CONFIG, lightDir, wallPlaneY, curbY);
  }

  assert.ok(state.wallDrips.length > 0, 'wall hits must spawn gravity-driven vertical wall drips');
  const dripped = state.wallDrips.some((d) => d.currentY > d.startY + 2);
  assert.ok(dripped, 'wall drips must visibly trickle downward under gravity');
});

test('seedDemoScene produces pools, ground spatter decals, and wall drips without NaN', () => {
  const lightDir = resolveLightVector(LIGHTING_PRESETS.moonlight);
  const state = seedDemoScene(DEFAULT_BLOOD_CONFIG, lightDir, 920, 560, 168, 314);
  assert.ok(state.pools.length >= 2);
  assert.ok(state.decals.length >= 25);
  assert.ok(state.wallDrips.length >= 1);
  for (const d of state.decals) {
    assert.ok(Number.isFinite(d.x) && Number.isFinite(d.y) && Number.isFinite(d.len));
  }
});

test('patchGenerator embeds tuned parameters and detects/patches Pass 02 Stick City files', () => {
  const customCfg = { ...DEFAULT_BLOOD_CONFIG, gravity: 720, density: 1.65, wetReflectivity: 0.88 };
  const p3 = generatePlayer3DPass03Snippet(customCfg);
  const game = generateGameJsPass03Snippet(customCfg);

  assert.ok(p3.includes('gravity: 720'));
  assert.ok(p3.includes('density: 1.65'));
  assert.ok(p3.includes('wetReflectivity: 0.88'));
  assert.ok(game.includes('BLOOD_GRAVITY_ACCEL = 720'));

  const sampleGame = `function drawActiveBloodPools() {\n  console.log('old');\n}\nfunction other() {}`;
  const analysis = analyzeStickCityFile('game.js', sampleGame);
  assert.equal(analysis.fileKind, 'game');
  assert.equal(analysis.detectedPass, 'pass02');
  assert.equal(analysis.canAutoPatch, true);

  const patched = applyPass03ToSource('game.js', sampleGame, customCfg);
  assert.equal(patched.changed, true);
  assert.ok(patched.patched.includes('getBloodLightingContext'));
  assert.ok(patched.patched.includes('function other() {}'));

  const handoffAnalysis = analyzeStickCityFile(
    'stick-city-ai-studio-handoff-01-02.md',
    'Unified Diff: player3d-refinement.js\nfunction buildOrganicBloodDroplets() {}\nrgbaStr(218, 174, 178'
  );
  assert.equal(handoffAnalysis.fileKind, 'handoff');
  assert.equal(handoffAnalysis.detectedPass, 'pass02');
});
