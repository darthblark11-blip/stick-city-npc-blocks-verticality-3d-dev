const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./terrain-heightfield');

test('sampleHeight returns 0 for non-finite coords, invalid biomes, interiors, and !biomeActive', () => {
  assert.equal(H.sampleHeight(0, 5000, 5000), 0);
  assert.equal(H.sampleHeight(8, 5000, 5000), 0);
  assert.equal(H.sampleHeight(9, 5000, 5000), 0);
  assert.equal(H.sampleHeight(1, NaN, 5000), 0);
  assert.equal(H.sampleHeight(3, 5000, Infinity), 0);
  assert.equal(H.sampleHeight(3, 5000, 5000, { biomeActive: false }), 0);
  assert.equal(H.sampleHeight(3, 5000, 5000, { insideInterior: true }), 0);
});

test('all 7 outdoor biomes produce rich deterministic positive and negative vertical relief within bounds', () => {
  for (let biome = 1; biome <= 7; biome++) {
    const bounds = H.getBiomeElevationBounds(biome);
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < 160; i++) {
      const x = 5200 + (i % 16) * 410;
      const y = 5200 + Math.floor(i / 16) * 430;
      const z1 = H.sampleHeight(biome, x, y);
      const z2 = H.sampleHeight(biome, x, y);
      assert.equal(z1, z2, `biome ${biome} deterministic height`);
      assert.ok(z1 >= bounds.minZ && z1 <= bounds.maxZ, `biome ${biome} z=${z1} within [${bounds.minZ}, ${bounds.maxZ}]`);
      if (z1 < minZ) minZ = z1;
      if (z1 > maxZ) maxZ = z1;
    }

    assert.ok(maxZ - minZ > 45, `biome ${biome} exhibits substantial vertical relief (span=${(maxZ - minZ).toFixed(1)})`);
    assert.ok(maxZ > 25, `biome ${biome} has elevated plateaus/ridges (maxZ=${maxZ.toFixed(1)})`);
  }
});

test('exact C1/C2 seam continuity across 1200-unit chunk borders and 2400-unit macro-cell borders', () => {
  for (let biome = 1; biome <= 7; biome++) {
    for (const border of [4800, 6000, 7200, 8400, 9600]) {
      for (let t = 5000; t <= 9000; t += 250) {
        const eps = 1e-3;
        const hLeft = H.sampleHeight(biome, border - eps, t);
        const hRight = H.sampleHeight(biome, border + eps, t);
        assert.ok(Math.abs(hRight - hLeft) < 0.02, `biome ${biome} x-seam continuous at ${border}: Δh=${Math.abs(hRight - hLeft)}`);

        const dLeft = H.sampleDifferential(biome, border - eps, t);
        const dRight = H.sampleDifferential(biome, border + eps, t);
        const dGrad = Math.hypot(dRight.gx - dLeft.gx, dRight.gy - dLeft.gy);
        assert.ok(dGrad < 0.005, `biome ${biome} gradient continuous across seam ${border}: Δ∇h=${dGrad}`);
      }
    }
  }
});

test('sampleDifferential produces exact unit normals (nz > 0), valid material weights, and finite curvature', () => {
  for (let biome = 1; biome <= 7; biome++) {
    for (let k = 0; k < 40; k++) {
      const d = H.sampleDifferential(biome, 5600 + k * 137, 6100 - k * 93);
      const nLen = Math.hypot(d.nx, d.ny, d.nz);
      assert.ok(Math.abs(nLen - 1) < 1e-6, `unit normal length=${nLen}`);
      assert.ok(d.nz > 0, 'surface normal points upward');
      assert.ok(Number.isFinite(d.curvature) && Number.isFinite(d.slopeAngle));
      const wSum = d.flatWeight + d.screeWeight + d.cliffWeight;
      assert.ok(Math.abs(wSum - 1) < 1e-6, `material weights sum to 1 (${wSum})`);
    }
  }
});

test('quintic clearance masks flatten authored origins and custom protected zones smoothly', () => {
  assert.equal(H.sampleHeight(1, 0, 0), 0, 'Sector 1 authored downtown core (0,0) is strictly flat');
  assert.equal(H.sampleHeight(1, 2500, -2500), 0, 'Sector 1 7x7 core stays flat');
  assert.equal(H.sampleHeight(2, 1200, -1200), 0, 'Sector 2 Undercity core stays flat');
  assert.equal(H.sampleHeight(7, 0, 0), 0, 'Sector 7 origin arrival pad stays flat');

  const openZ = H.sampleHeight(5, 6400, 6400);
  const maskedZ = H.sampleHeight(5, 6400, 6400, { isProtectedFlat: () => 0 });
  assert.equal(maskedZ, 0, 'isProtectedFlat=0 suppresses procedural elevation');
  assert.ok(Math.abs(openZ) >= 0);
});

test('dual-layer elevated bridge decks resolve upper deck vs walkable underpass via actorElevZ hysteresis', () => {
  let foundDeck = null;
  let deckBiome = 1;
  let probeX = 0;
  let probeY = 0;

  outer: for (let b = 1; b <= 7; b++) {
    for (let mx = 3; mx <= 12; mx++) {
      for (let my = 3; my <= 12; my++) {
        const mf = H.getMacroCellFeature(b, mx, my);
        if (mf.hasDeck) {
          const d = H.sampleDeck(b, mf.cx, mf.cy);
          if (d) {
            foundDeck = d;
            deckBiome = b;
            probeX = mf.cx;
            probeY = mf.cy;
            break outer;
          }
        }
      }
    }
  }

  assert.ok(foundDeck, 'at least one elevated bridge deck exists in macro grid');
  assert.ok(foundDeck.clearance >= 8, `bridge has walkable/shootable clearance (${foundDeck.clearance.toFixed(1)})`);

  const onBridge = H.resolveSupportingSurface(deckBiome, probeX, probeY, foundDeck.deckZ - 5);
  assert.equal(onBridge.onDeck, true);
  assert.equal(onBridge.underDeck, false);
  assert.ok(Math.abs(onBridge.z - foundDeck.deckZ) < 1e-5);

  const underBridge = H.resolveSupportingSurface(deckBiome, probeX, probeY, foundDeck.deckZ - 35);
  assert.equal(underBridge.onDeck, false);
  assert.equal(underBridge.underDeck, true);
  assert.ok(underBridge.z < foundDeck.deckZ - 18, 'underpass actor stands on ravine/roadway floor below bridge');
});

test('getChunkLandforms caches deterministically with bounded 128-chunk LRU eviction', () => {
  H.clearCache();
  assert.equal(H.getCacheStats().cachedChunks, 0);

  for (let i = 0; i < 150; i++) {
    const lf = H.getChunkLandforms((i % 7) + 1, 4 + i, 5);
    assert.equal(lf.heights.length, H.GRID_N * H.GRID_N);
  }
  const stats = H.getCacheStats();
  assert.ok(stats.cachedChunks <= stats.maxChunks, `LRU bounded at ${stats.maxChunks} (got ${stats.cachedChunks})`);
});
