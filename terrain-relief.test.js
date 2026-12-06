'use strict';
// terrain-relief.js: the world-locked relief light over the ground, and the
// game's use of it on level 2 (TERRAIN RELIEF LIGHT in game.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const TR = require('./terrain-relief.js');

const N = 49, STEP = 25;
// A lattice per chunk from a height function of world position.
function world(fn) {
  const cache = new Map();
  return (cx, cy) => {
    const k = cx + ',' + cy;
    if (!cache.has(k)) {
      const heights = new Float32Array(N * N), rampFlags = new Uint8Array(N * N);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) heights[j * N + i] = fn(cx * 1200 + i * STEP, cy * 1200 + j * STEP);
      cache.set(k, { heights, rampFlags, gridN: N });
    }
    return cache.get(k);
  };
}
// A round hill 120 high at the middle of chunk (0, 0), gentle enough never to
// shade itself; and a mesa, 120 high to radius 250 with steep sides to 330.
const hill = (x, y) => { const t = Math.max(0, 1 - Math.hypot(x - 600, y - 600) / 380); return 120 * t * t * (3 - 2 * t); };
const mesa = (x, y) => { const r = Math.hypot(x - 600, y - 600), t = Math.max(0, Math.min(1, (330 - r) / 80)); return 120 * t * t * (3 - 2 * t); };
const EAST_SUN = { dx: 1, dy: 0, slope: 0.5 };       // the sun in the east: shadows fall west
const px = (tile, wx, wy) => {
  // The texel whose centre is nearest world (wx, wy) in chunk (0, 0).
  const ox = Math.round(wx / TR.SS - 0.5) + 1, oy = Math.round(wy / TR.SS - 0.5) + 1, o = (oy * tile.size + ox) * 4;
  return { r: tile.pixels[o], g: tile.pixels[o + 1], b: tile.pixels[o + 2], a: tile.pixels[o + 3] };
};

test('flat ground gets no relief tile', () => {
  const tile = TR.buildTilePixels(0, 0, world(() => 0), EAST_SUN);
  assert.equal(tile.any, false);
  assert.ok(tile.pixels.every((v) => v === 0));
});

test('a hill: the sunward face lit, the far face shaded, its shadow cast away from the sun', () => {
  const tile = TR.buildTilePixels(0, 0, world(hill), EAST_SUN);
  assert.equal(tile.any, true);
  const lit = px(tile, 600 + 200, 600), shaded = px(tile, 600 - 200, 600);
  // Lit: the warm light colour; shaded: the cool shade colour, and stronger.
  assert.ok(lit.r > lit.b + 15, `lit face warm (${JSON.stringify(lit)})`);
  assert.ok(shaded.b > shaded.r, `shaded face cool (${JSON.stringify(shaded)})`);
  // A hill no steeper than the sun is high casts no shadow: the flat ground
  // round its foot, well clear of the foot's own shade, is untouched.
  assert.equal(px(tile, 600 - 520, 600).a, 0);
  assert.equal(px(tile, 600 + 520, 600).a, 0);
});

test('a steep-sided mesa casts its shadow away from the sun, onto flat ground', () => {
  // 120 high at slope 0.5: 240 units of shadow from the rim (r = 250), so
  // about 160 past the foot (r = 330).
  const tile = TR.buildTilePixels(0, 0, world(mesa), EAST_SUN);
  const west = px(tile, 600 - 330 - 100, 600), east = px(tile, 600 + 330 + 180, 600);
  assert.ok(west.a > 40, `cast shadow west of the mesa (alpha ${west.a})`);
  assert.ok(west.b > west.r, 'in the cool shade colour');
  assert.equal(east.a, 0, 'nothing on the flat ground on the sun side');
  // A sun in the west throws it the other way.
  const t2 = TR.buildTilePixels(0, 0, world(mesa), { dx: -1, dy: 0, slope: 0.5 });
  assert.ok(px(t2, 600 + 330 + 100, 600).a > 40 && px(t2, 600 - 330 - 180, 600).a === 0);
});

test('a higher sun throws a shorter shadow', () => {
  // How far past the mesa's foot the shade runs, west, for a sun in the east.
  const far = (slope) => {
    const tile = TR.buildTilePixels(0, 0, world(mesa), { dx: 1, dy: 0, slope });
    let x = 600 - 330; while (x > 0 && px(tile, x, 600).a > 10) x -= TR.SS;
    return 600 - 330 - x;
  };
  const low = far(0.5), high = far(1.5);
  assert.ok(low > high + 50, `low sun ${low} vs high sun ${high}`);
  assert.ok(Math.abs(low - 160) < 40, `120 high at slope 0.5: ~160 past the foot (${low})`);
});

test('neighbouring tiles agree across the seam', () => {
  // A ridge running across the seam between chunks (0, 0) and (1, 0).
  const lfs = world((x, y) => 90 * Math.max(0, 1 - Math.abs(y - 600) / 300) + 30 * Math.sin(x / 300));
  const a = TR.buildTilePixels(0, 0, lfs, { dx: 0.6, dy: -0.8, slope: 0.6 });
  const b = TR.buildTilePixels(1, 0, lfs, { dx: 0.6, dy: -0.8, slope: 0.6 });
  const S = a.size;
  let worst = 0;
  for (let y = 1; y < S - 1; y++) {
    // a's outer ring (column S-1) is b's first column (1), and a's last (S-2) is b's ring (0).
    for (const [ca, cb] of [[S - 1, 1], [S - 2, 0]]) for (let k = 0; k < 4; k++)
      worst = Math.max(worst, Math.abs(a.pixels[(y * S + ca) * 4 + k] - b.pixels[(y * S + cb) * 4 + k]));
  }
  assert.ok(worst <= 1, `seam differs by ${worst}`);
});

test('a tile built a few rows a frame is the tile built at once; the sun moving a step rebuilds it', () => {
  const lfs = world(hill);
  const whole = TR.buildTilePixels(0, 0, lfs, EAST_SUN).pixels;
  const canvases = [];
  const makeCanvas = (w, h) => {
    const data = new Uint8ClampedArray(w * h * 4);
    const ctx = { createImageData: (W, H) => ({ data: new Uint8ClampedArray(W * H * 4) }), putImageData: (img) => data.set(img.data) };
    const cv = { width: w, height: h, data, getContext: () => ctx };
    canvases.push(cv); return cv;
  };
  const layer = TR.createLayer({ makeCanvas });
  const draws = [];
  const ctx = { globalAlpha: 1, imageSmoothingEnabled: false, drawImage: (...a) => draws.push(a) };
  let clock = 0;
  const view = { biome: 2, left: 100, top: 100, right: 1100, bottom: 1100, sun: EAST_SUN, alpha: 1, landforms: lfs, ahead: 0,
    // Each read of the clock moves it on: a budget of 2 is a handful of steps.
    now: () => (clock += 0.5), budgetMs: 2 };
  let frames = 0;
  while (frames < 500) { frames++; layer.draw(ctx, view); if (!layer.stats.queued) break; }
  assert.ok(frames > 5, `spread over frames (${frames})`);
  assert.equal(layer.stats.built, 1);
  const cv = canvases[0];
  assert.deepEqual(Array.from(cv.data), Array.from(whole));
  // Drawn into the chunk's own square, the outer ring left out.
  const last = draws[draws.length - 1];
  assert.deepEqual(last.slice(1), [1, 1, TR.TEX, TR.TEX, 0, 0, 1200, 1200]);
  // The same sun: nothing rebuilt. The sun a step round: rebuilt once.
  for (let i = 0; i < 5; i++) layer.draw(ctx, view);
  assert.equal(layer.stats.rebuilt, 0);
  view.sun = { dx: Math.cos(0.2), dy: Math.sin(0.2), slope: 0.5 };
  for (let i = 0; i < 500 && (layer.stats.rebuilt === 0 || layer.stats.queued); i++) layer.draw(ctx, view);
  assert.equal(layer.stats.rebuilt, 1);
});

test('a tile waits for its neighbours\' lattices; it is never built from a partial margin', () => {
  const full = world(hill);
  let have = false;
  const lfs = (cx, cy) => (have || (cx === 0 && cy === 0) ? full(cx, cy) : null);
  const layer = TR.createLayer({ makeCanvas: () => ({ getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }) }) });
  const ctx = { globalAlpha: 1, drawImage() {} };
  const view = { biome: 2, left: 100, top: 100, right: 1100, bottom: 1100, sun: EAST_SUN, landforms: lfs, ahead: 0, now: () => 0, budgetMs: 1e9 };
  for (let i = 0; i < 3; i++) layer.draw(ctx, view);
  assert.equal(layer.stats.built, 0);
  have = true;
  layer.draw(ctx, view);
  assert.equal(layer.stats.built, 1);
});

// ---- the game's use of it -------------------------------------------------

const { load } = require('./tools/headless/load.js');
function level2(search) {
  const h = load({ seed: 4, search });
  const r = (c) => h.run(c);
  r(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(2);
     width = 1280; height = 720; zoom = 0.8; started = true; doTick = true; frameCount = 1; 'ok'`);
  return r;
}

test('level 2 lights its relief this way, and the old terrain lights stand down', () => {
  const r = level2('');
  assert.equal(r(`reliefActive()`), true);
  // A granite bluff north of the start: the ground there is high.
  const z = r(`groundElev(1403, -6271)`);
  assert.ok(z > 100, `bluff top ${z}`);
  // The figure on it still grows, at a fraction of the old rate.
  const s = r(`elevRenderScale(1403, -6271)`), old = r(`ElevatedTerrain.computeRenderScale(groundElev(1403, -6271))`);
  assert.ok(s > 1 && s < old, `scale ${s} vs old ${old}`);
  assert.ok(Math.abs((s - 1) - (old - 1) * 0.35) < 1e-9);
  // The 2D scarp rings are not built while it is on (piers would be).
  const kinds = r(`(() => { const m = ElevatedTerrain.buildVisibleCliffMasses(2, { left: 600, right: 2200, top: -7000, bottom: -5600 },
    { camX: 600, camY: -7000, width: 1280, height: 720, zoom: 0.8 },
    { lightDx: LIGHT_DX, lightDy: LIGHT_DY, webgl3dActive: reliefActive() }, _elevTerrainEnvCtx());
    return m.map((x) => x.kind).filter((k) => k !== 'bridge_pier').length; })()`);
  assert.equal(kinds, 0);
  // The rig's normal pass has the terrain deadband.
  assert.match(r(`GLRIG_FS_NORMAL`), /uniform float uFlat;/);
});

test('?relief=0 restores the old ground: figure scale and all', () => {
  const r = level2('?relief=0');
  assert.equal(r(`reliefActive()`), false);
  assert.equal(r(`elevRenderScale(1403, -6271)`), r(`ElevatedTerrain.computeRenderScale(groundElev(1403, -6271))`));
});

test('the ground pass draws relief tiles over a hill, inside its budget', () => {
  const r = level2('');
  r(`player.x = 1403; player.y = -6271; zoom = 0.8;
     camX = player.x - (width / 2) / zoom; camY = player.y - (height / 2) / zoom;
     viewLeft = camX; viewRight = camX + width / zoom; viewTop = camY; viewBottom = camY + height / zoom;
     for (let i = 0; i < 40; i++) { chunkMgr.update(player.x, player.y); chunkMgr.ensureVisibleBaked(); } 'ok'`);
  // drawGround() with the canvas calls stubbed: count the relief blits.
  r(`window.__reliefBlits = 0; { const dc = drawingContext; const real = dc && dc.drawImage;
     drawingContext = new Proxy({}, { get: (t, k) => k === 'drawImage' ? (img, ...a) => { if (a.length === 8 && a[2] === TerrainRelief.TEX) __reliefBlits++; }
       : k === 'getTransform' ? () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) : (k in t ? t[k] : () => {}),
       set: (t, k, v) => { t[k] = v; return true; } }); } 'ok'`);
  let frames = 0;
  for (; frames < 300; frames++) {
    r(`frameCount++; __reliefBlits = 0; drawGround(); 'ok'`);
    if (r(`_reliefLayer && _reliefLayer.stats.drawn >= 4 && _reliefLayer.stats.queued === 0`)) break;
  }
  assert.ok(r(`__reliefBlits`) >= 4, 'relief tiles drawn over the bluff');
  assert.ok(r(`_reliefLayer.stats.built`) >= 4);
  assert.equal(r(`_reliefLayer.stats.rebuilt`), 0, 'nothing built twice');
});
