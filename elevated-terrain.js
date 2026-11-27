/* Stick City — Unified Elevated Terrain, Slope Physics & Visual Verticality Facade
 * Composes TerrainHeightfield, TerrainPhysics, and TerrainRenderer for game.js & diagnostics.
 */
(function (root, factory) {
  const hf = (typeof module === 'object' && module.exports)
    ? require('./terrain-heightfield')
    : (root && root.TerrainHeightfield);
  const phys = (typeof module === 'object' && module.exports)
    ? require('./terrain-physics')
    : (root && root.TerrainPhysics);
  const rend = (typeof module === 'object' && module.exports)
    ? require('./terrain-renderer')
    : (root && root.TerrainRenderer);
  const api = factory(hf, phys, rend);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ElevatedTerrain = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function (H, P, R) {
  'use strict';

  const telemetry = {
    biome: 0,
    lastTriangleCount: 0,
    lastCliffMassCount: 0,
    lastDeckCount: 0,
    lastBakes: 0,
  };

  function bakeChunkRelief(g, biome, cx, cy, ox, oy, pal, opts) {
    const res = R.bakeChunkRelief(g, biome, cx, cy, ox, oy, pal, opts);
    if (res && res.baked) {
      telemetry.biome = biome | 0;
      telemetry.lastBakes++;
    }
    return res;
  }

  function buildVisibleCliffMasses(biome, viewBounds, camState, lightState, envCtx) {
    const masses = R.buildVisibleCliffMasses(biome, viewBounds, camState, lightState, envCtx);
    telemetry.biome = biome | 0;
    telemetry.lastCliffMassCount = masses.length;
    return masses;
  }

  function drawElevatedDecks(ctx2d, biome, viewBounds, camState, lightState, pass, envCtx) {
    const n = R.drawElevatedDecks(ctx2d, biome, viewBounds, camState, lightState, pass, envCtx);
    if (pass === 'deck_surface') telemetry.lastDeckCount = n;
    return n;
  }

  function paintGLRigTerrainHeight(hgtCtx, biome, viewBounds, paintTriangleFn, envCtx) {
    const res = R.paintGLRigTerrainHeight(hgtCtx, biome, viewBounds, paintTriangleFn, envCtx);
    telemetry.biome = biome | 0;
    telemetry.lastTriangleCount = res.triangleCount;
    return res;
  }

  function drawTerrain3D(target, biome, viewBounds, camState, lightState, chunkTexLookup, envCtx) {
    if (typeof R.drawTerrain3D !== 'function') return false;
    const ok = R.drawTerrain3D(target, biome, viewBounds, camState, lightState, chunkTexLookup, envCtx);
    telemetry.biome = biome | 0;
    return ok;
  }

  function getDiagnostics(activeBiome, biomeActive = true) {
    const b = Number.isInteger(activeBiome) ? activeBiome : telemetry.biome;
    const active = Boolean(biomeActive && b >= 1 && b <= 7);
    const bounds = H.getBiomeElevationBounds(active ? b : 0);
    const cache = H.getCacheStats();
    const t3d = typeof R.getTerrain3DStats === 'function' ? R.getTerrain3DStats() : { mode: 'canvas2d', ready: false, active: false, gpuTilesCached: 0, lastDrawCalls: 0 };
    return {
      active,
      biome: active ? b : 0,
      mode: t3d.mode,
      terrain3dReady: t3d.ready,
      terrain3dActive: t3d.active,
      gpuTilesCached: t3d.gpuTilesCached,
      lastTerrain3dDrawCalls: t3d.lastDrawCalls,
      minZ: bounds.minZ,
      maxZ: bounds.maxZ,
      heightOrigin: bounds.heightOrigin,
      heightRange: bounds.heightRange,
      cachedChunks: cache.cachedChunks,
      maxChunks: cache.maxChunks,
      lastTriangleCount: telemetry.lastTriangleCount,
      lastCliffMassCount: telemetry.lastCliffMassCount,
      lastDeckCount: telemetry.lastDeckCount,
      totalChunkBakes: telemetry.lastBakes,
    };
  }

  return {
    Heightfield: H,
    Physics: P,
    Renderer: R,
    CHUNK_W: H.CHUNK_W,
    VERTICALITY_SALT: H.VERTICALITY_SALT,
    sampleHeight: H.sampleHeight,
    sampleDifferential: H.sampleDifferential,
    sampleDeck: H.sampleDeck,
    resolveSupportingSurface: H.resolveSupportingSurface,
    getChunkLandforms: H.getChunkLandforms,
    isScarpReserved: H.isScarpReserved,
    getBiomeElevationBounds: H.getBiomeElevationBounds,
    computeRenderScale: P.computeRenderScale,
    computeSlopeSpeedFactor: P.computeSlopeSpeedFactor,
    computeSteepSlideVelocity: P.computeSteepSlideVelocity,
    resolveTerrainMovement: P.resolveTerrainMovement,
    isSpawnSafe: P.isSpawnSafe,
    stepActorVerticalPhysics: P.stepActorVerticalPhysics,
    raycastTerrain3D: P.raycastTerrain3D,
    createActorSlopeHooks: P.createActorSlopeHooks,
    drawTerrain3D,
    isTerrain3DActive: R.isTerrain3DActive,
    getTerrain3DStats: R.getTerrain3DStats,
    clearTerrain3DCache: R.clearTerrain3DCache,
    bakeChunkRelief,
    buildVisibleCliffMasses,
    drawElevatedDecks,
    drawCliffShadows2D: R.drawCliffShadows2D,
    drawCanvas2DSunShading: R.drawCanvas2DSunShading,
    paintGLRigTerrainHeight,
    drawValleyAtmosphere: R.drawValleyAtmosphere,
    computeCameraFraming: R.computeCameraFraming,
    getDiagnostics,
  };
});
