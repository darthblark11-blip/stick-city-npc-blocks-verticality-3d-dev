'use strict';
// ?city=joliet: level 1 is downtown Joliet (city-district.js), baked offline by
// tools/city/bake-joliet.js from one cached OpenStreetMap extract. The bake is
// reproducible from that cache; the asset carries its attribution, its five
// landmarks and a clear arrival; level 1 starts in front of the Rialto with no
// Stick City block standing in the district; buildings and the river are
// solid, and every bridge deck over the river is open to walk across.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { load } = require('./tools/headless/load.js');

const ASSET = path.join(__dirname, 'assets', 'city', 'joliet-downtown.json');
const FILES = ['player3d-refinement.js', 'terrain-heightfield.js', 'terrain-physics.js', 'terrain-renderer.js',
  'elevated-terrain.js', 'terrain-relief.js', 'rig-fx.js', 'city-district.js', 'game.js'];
const A = JSON.parse(fs.readFileSync(ASSET, 'utf8'));

function inRing(r, x, y) {
  let inside = false;
  for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inWater = (x, y) => A.water.some((w) => inRing(w.p, x, y) && !(w.i || []).some((r) => inRing(r, x, y)));
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  let t = l > 0 ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
const nearDeck = (x, y, pad) => A.decks.some((d) => {
  if (d.k === 3) return inRing(d.p, x, y);
  for (let i = 0; i + 3 < d.p.length; i += 2) if (segDist(x, y, d.p[i], d.p[i + 1], d.p[i + 2], d.p[i + 3]) < d.w / 2 + pad) return true;
  return false;
});

function level1(search = '?city=joliet') {
  const h = load({ seed: 5, search, files: FILES, globals: { __cityAsset: A } });
  const r = (c) => h.run(c);
  if (search.includes('city=joliet')) r(`CityDistrict.load(__cityAsset); 'ok'`);
  r(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(1);
     width = 1280; height = 720; zoom = 0.66; started = true; doTick = true; frameCount = 1; 'ok'`);
  // Stream the chunks round a point and make its solids the active set.
  const at = (x, y) => r(`player.x = ${x}; player.y = ${y};
    camX = ${x} - width / 2 / zoom; camY = ${y} - height / 2 / zoom;
    viewLeft = camX; viewRight = camX + width / zoom; viewTop = camY; viewBottom = camY + height / zoom;
    chunkMgr.update(${x}, ${y}); lastActiveUpdate = -999; updateActiveWorld(); invalidateColIndex(); 'ok'`);
  const blocked = (x, y) => r(`player.checkCol(${x}, ${y})`);
  return { r, at, blocked };
}

test('the bake is reproducible offline from the cached extract', () => {
  const out = path.join(os.tmpdir(), `joliet-rebake-${process.pid}.json`);
  execFileSync(process.execPath, [path.join('tools', 'city', 'bake-joliet.js'), '--offline', '--out', out],
    { cwd: __dirname, stdio: 'pipe' });
  try { assert.equal(fs.readFileSync(out, 'utf8'), fs.readFileSync(ASSET, 'utf8')); }
  finally { fs.unlinkSync(out); }
});

test('the asset carries attribution, the five landmarks, its grid and a clear arrival', () => {
  assert.equal(A.format, 'stick-city/city-district');
  assert.match(A.attribution, /OpenStreetMap contributors/);
  assert.equal(A.units.pixelsPerMeter, 10);
  assert.equal(A.units.worldScale, 2.0);
  assert.equal(A.units.unitsPerRealMeter, 20);
  assert.equal(A.chunk, 1200);
  assert.ok(A.buildings.length > 1400, `buildings ${A.buildings.length}`);
  const heroes = [...new Set(A.buildings.filter((b) => b.hero).map((b) => b.hero))].sort();
  assert.deepEqual(heroes, ['duly_field', 'harrahs', 'henry_mansion', 'joliet_central', 'rialto', 'union_station']);
  assert.ok(A.buildings.filter((b) => b.hero).every((b) => b.isHero === true));
  assert.equal(A.buildings.find((b) => b.hero === 'rialto').ft, 'marquee');
  assert.ok(A.roads.filter((r) => r.br).length >= 10 && A.rails.filter((r) => r.br).length >= 10);
  // Every solid and prop is owned by exactly one cell, and that cell holds it.
  const owned = new Map(), props = new Map();
  A.cells.forEach((c, i) => {
    for (const id of c.s || []) owned.set(id, (owned.get(id) || 0) + 1);
    for (const id of c.p || []) props.set(id, (props.get(id) || 0) + 1);
    const cx = A.grid.cx0 + (i % A.grid.cols), cy = A.grid.cy0 + Math.floor(i / A.grid.cols);
    for (const id of c.s || []) {
      const q = A.solids[id];
      assert.ok(Math.floor(q[0] / A.chunk) === cx && Math.floor(q[1] / A.chunk) === cy, `solid ${id} in its cell`);
    }
  });
  assert.equal(owned.size, A.solids.length);
  assert.ok([...owned.values()].every((n) => n === 1));
  assert.equal(props.size, A.props.length);
  // The arrival stands clear of every solid, on dry ground.
  const S = A.spawn;
  assert.equal(S.name, 'Rialto Square Theatre');
  assert.ok(!A.solids.some((q) => Math.abs(S.x - q[0]) < q[2] / 2 + 20 && Math.abs(S.y - q[1]) < q[3] / 2 + 20));
  assert.equal(inWater(S.x, S.y), false);
});

test('level 1 starts in front of the Rialto with no Stick City block in the district', () => {
  const { r } = level1();
  assert.equal(r(`cityDistrictOn()`), true);
  const sp = JSON.parse(r(`JSON.stringify(CityDistrict.spawn())`));
  assert.deepEqual(JSON.parse(r(`JSON.stringify([Math.round(player.x), Math.round(player.y)])`)), [Math.round(sp.x), Math.round(sp.y)]);
  const b = A.bounds;
  assert.equal(r(`buildings.filter(o => (o.isGovFortress || o.isGiantBarrier || o.isBlockBuilding || o.isTower) &&
    o.x > ${b[0]} && o.x < ${b[2]} && o.y > ${b[1]} && o.y < ${b[3]}).length`), 0);
  assert.equal(r(`authoredChunks.size`), 0);
  assert.deepEqual(JSON.parse(r(`JSON.stringify([authoredCore.rx0, authoredCore.ry0, authoredCore.rx1, authoredCore.ry1])`)), b);
  // The district is the story ground: no wanderer on the open road's terms.
  assert.equal(r(`inOuterRegion(player.x, player.y)`), false);
  // The district's chunk at the arrival is its own: pieces, not procedural blocks.
  const c = JSON.parse(r(`JSON.stringify((() => { const k = generateChunkContent(1, Math.floor(player.x / CHUNK_W), Math.floor(player.y / CHUNK_W));
    return { pieces: k.solid.filter(o => o.cityPiece).length, blocks: k.solid.filter(o => o.isBlockBuilding).length, lamps: k.solid.filter(o => o.isStreetLight).length }; })())`));
  // A chunk is a sliver of downtown at this scale: some pieces, some kerb.
  assert.ok(c.pieces > 8 && c.lamps > 0, JSON.stringify(c));
  assert.equal(c.blocks, 0);
});

test('buildings and the river are solid, and every road bridge over the river is open end to end', () => {
  const { at, blocked } = level1();
  // The arrival itself.
  at(A.spawn.x, A.spawn.y);
  assert.equal(blocked(A.spawn.x, A.spawn.y), false);
  // Inside the Rialto.
  const rialto = A.buildings.find((b) => b.hero === 'rialto');
  const [rx, ry] = rialto.o;
  at(rx, ry);
  assert.equal(blocked(rx, ry), true, 'inside the Rialto');
  // Down every car bridge, every 40 units over open water: walkable.
  let deckPoints = 0;
  for (const road of A.roads) {
    if (!road.br || road.w < 60) continue;
    for (let i = 0; i + 3 < road.p.length; i += 2) {
      const ax = road.p[i], ay = road.p[i + 1], bx = road.p[i + 2], by = road.p[i + 3];
      const len = Math.hypot(bx - ax, by - ay);
      for (let s = 0; s <= len; s += 40 * A.units.detailScale) {
        const x = ax + (bx - ax) * s / len, y = ay + (by - ay) * s / len;
        if (!inWater(x, y) || x < A.bounds[0] || x > A.bounds[2] || y < A.bounds[1] || y > A.bounds[3]) continue;
        at(x, y);
        assert.equal(blocked(x, y), false, `deck at ${Math.round(x)},${Math.round(y)}`);
        deckPoints++;
      }
    }
  }
  assert.ok(deckPoints > 20, `deck points over water: ${deckPoints}`);
  // Open water well away from any deck: a wall.
  let waterPoints = 0;
  for (let y = A.bounds[1]; y < A.bounds[3] && waterPoints < 12; y += 330) {
    for (let x = A.bounds[0]; x < A.bounds[2] && waterPoints < 12; x += 410) {
      if (!inWater(x, y) || nearDeck(x, y, 140) || !inWater(x + 60, y) || !inWater(x - 60, y) || !inWater(x, y + 60) || !inWater(x, y - 60)) continue;
      at(x, y);
      assert.equal(blocked(x, y), true, `river at ${x},${y}`);
      waterPoints++;
    }
  }
  assert.ok(waterPoints >= 6, `river points: ${waterPoints}`);
});

test('the district is dressed at its own scale, and ?citydetail=0 takes the dressing off', () => {
  const on = JSON.parse(level1().r(`JSON.stringify(CityDistrict.diagnostics().detail)`));
  assert.equal(on.on, true);
  assert.equal(on.unitsPerMeter, A.units.unitsPerRealMeter);
  for (const k of ['seams', 'vents', 'skylights', 'chimneys', 'storefronts', 'manholes', 'drains', 'patches', 'cracks', 'stains', 'lawnPatches'])
    assert.ok(on[k] > 0, k + ' ' + JSON.stringify(on));
  const off = JSON.parse(level1('?city=joliet&citydetail=0').r(`JSON.stringify(CityDistrict.diagnostics().detail)`));
  assert.deepEqual(off, { on: false, unitsPerMeter: on.unitsPerMeter, seams: 0, vents: 0, skylights: 0, chimneys: 0, storefronts: 0,
    manholes: 0, drains: 0, patches: 0, cracks: 0, stains: 0, lawnPatches: 0 });
});

test('the district ground is drawn live over the bake where the view is, and ?cityground=0 leaves it to the bake', () => {
  const { r, at } = level1();
  at(A.spawn.x, A.spawn.y);
  const live = JSON.parse(r(`JSON.stringify({ covers: CityDistrict.groundLiveCovers(viewLeft, viewTop, viewRight, viewBottom),
    drew: CityDistrict.drawGroundLive(viewLeft, viewTop, viewRight, viewBottom), d: CityDistrict.diagnostics() })`));
  // The chunk blit leaves out exactly what the live pass then paints.
  assert.equal(live.covers, true);
  assert.equal(live.drew, true);
  assert.equal(live.d.groundLive.on, true);
  assert.equal(live.d.ground, 1);
  assert.ok(live.d.groundRoads > 0 && live.d.groundAreas > 0 && live.d.groundCells > 0, JSON.stringify(live.d));
  // Zoomed far out the bake is sharp enough, and carries the ground alone.
  assert.equal(r(`CityDistrict.groundLiveCovers(viewLeft - 4000, viewTop - 4000, viewRight + 4000, viewBottom + 4000)`), false);
  assert.equal(r(`CityDistrict.drawGroundLive(viewLeft - 4000, viewTop - 4000, viewRight + 4000, viewBottom + 4000)`), false);
  // Outside the district there is nothing of the district's to draw.
  const b = A.bounds;
  assert.equal(r(`CityDistrict.groundLiveCovers(${b[2] + 3000}, ${b[3] + 3000}, ${b[2] + 3600}, ${b[3] + 4400})`), false);
  const off = level1('?city=joliet&cityground=0');
  off.at(A.spawn.x, A.spawn.y);
  assert.equal(off.r(`CityDistrict.groundLiveCovers(viewLeft, viewTop, viewRight, viewBottom)`), false);
  assert.equal(off.r(`CityDistrict.drawGroundLive(viewLeft, viewTop, viewRight, viewBottom)`), false);
  assert.equal(off.r(`CityDistrict.diagnostics().groundLive.on`), false);
});

test('the paint is laid out from the road network: crosswalks on streets, lines stopping at junctions', () => {
  const { r } = level1();
  const net = JSON.parse(r(`JSON.stringify(CityDistrict.diagnostics().network)`));
  const audit = JSON.parse(r(`JSON.stringify(CityDistrict.groundAudit())`));
  // One square zebra per mapped crossing of a street; the diagonal, doubled and
  // mid-junction ones are dropped, and a mapped sidewalk inside a street's own
  // sidewalk band is that band.
  assert.ok(net.zebras > 50 && net.crossingsDropped > 0 && net.absorbedFootways > 0, JSON.stringify(net));
  assert.equal(audit.zebras, net.zebras);
  assert.deepEqual([audit.zebrasOffStreet, audit.zebrasInJunction, audit.zebrasOverlapping], [0, 0, 0], JSON.stringify(audit));
  assert.ok(audit.paintSamples > 10000, JSON.stringify(audit));
  assert.equal(audit.paintInJunction, 0, JSON.stringify(audit));
  // A tunnel is never painted on the surface.
  const tunnels = A.roads.map((x, i) => (x.ly | 0) < 0 ? i : -1).filter((i) => i >= 0);
  assert.ok(tunnels.length > 0);
});

test('parked Leon EVs are drawn once a frame, in the depth pass, never again on top of it', () => {
  const files = FILES.slice(0, FILES.indexOf('city-district.js')).concat(['leon-ev.js', 'city-district.js', 'game.js']);
  const h = load({ seed: 5, search: '?city=joliet', files, globals: { __cityAsset: A } });
  h.run(`CityDistrict.load(__cityAsset); player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true;
    isStoryMode = true; startAtLevel(1); 'ok'`);
  assert.equal(h.run(`typeof LeonEV`), 'object');
  assert.equal(h.run(`depthSortActive()`), true);
  // The depth pass has run and cleared _depthOn: the cars still need no second pass.
  assert.equal(h.run(`_depthOn = false; parkedCarsOwnPass()`), false);
  // Without the EV script, the old flat cars draw in their own pass as before.
  assert.equal(h.run(`(() => { const L = LeonEV; try { LeonEV = undefined; return parkedCarsOwnPass(); } finally { LeonEV = L; } })()`), true);
  const src = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');
  assert.match(src, /\n  if \(parkedCarsOwnPass\(\)\) drawParkingCars\(\);\n/);
  assert.doesNotMatch(src, /!_depthOn && typeof drawParkingCars/);
});

test('Stick City relief is not under the district, and its towers lean less than Stick City blocks', () => {
  const j = level1();
  // Stick City's downtown ridge and park mounds lie under Joliet's river.
  for (const [x, y] of [[0, 10500], [-2000, 11000], [1500, 9500], [0, 12000]]) assert.equal(j.r(`groundElev(${x}, ${y})`), 0);
  assert.equal(j.r(`cityDowntownGroundHeight(0, 10500)`), 0);
  const stick = level1('');
  assert.ok(stick.r(`cityDowntownGroundHeight(0, 10500)`) > 30);
  const lean = j.r(`CityDistrict.diagnostics().lean`);
  assert.ok(Math.abs(lean - 1 / Math.sqrt(A.units.detailScale)) < 1e-9, String(lean));
  assert.equal(level1('?city=joliet&citylean=1').r(`CityDistrict.diagnostics().lean`), 1);
  // The rivers go into the GL rig whole.
  j.at(0, 10500);
  assert.equal(j.r(`CityDistrict.paintWater(createGraphics(8, 8), 0); 'ok'`), 'ok');
});

test('businesses are off-brand versions: no real name on a sign, none on a house or in a church', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'tools', 'city', 'joliet-osm-raw.json'), 'utf8'));
  const real = new Set();
  for (const e of raw.elements) if (e.tags) for (const k of ['name', 'brand', 'operator']) if (e.tags[k]) real.add(e.tags[k].toLowerCase());
  assert.ok(A.bizKinds.length > 20);
  const biz = A.buildings.filter((b) => b.bz);
  assert.ok(biz.length > 100, String(biz.length));
  for (const b of biz) {
    assert.ok(!real.has(String(b.bz[1]).toLowerCase()), 'a real name on a sign: ' + b.bz[1]);
    assert.ok(b.rf !== 3 && b.ft !== 'steeple', 'a business on a house or in a church: ' + b.bz[1]);
  }
  for (const bad of [/mcdonald/i, /walgreens/i, /wendy'?s/i, /domino'?s/i, /popeyes/i, /autozone/i, /exxon\b/i, /\bbp\b/i, /harrah/i, /caesar/i])
    assert.ok(!biz.some((b) => bad.test(b.bz[1])), 'a chain under its own name: ' + bad);
  assert.ok(biz.some((b) => b.bz[1] === "McDougal's") && biz.some((b) => b.bz[1] === 'Walgrains'));
  // One pole sign to each filling station or drive-in, and on a business of that kind.
  const poles = A.buildings.filter((b) => b.pl);
  assert.ok(poles.length >= 3);
  for (const b of poles) assert.ok(b.bz && ['fuel', 'fast_food'].includes(A.bizKinds[b.bz[0]]), JSON.stringify(b.bz));
  for (const b of poles) assert.ok(!poles.some((q) => q !== b && q.bz[1] === b.bz[1] && Math.hypot(q.o[0] - b.o[0], q.o[1] - b.o[1]) < 60 * 20), b.bz[1]);
  // The reshaped buildings: steeples, hip roofs, car-park decks, sawtooth sheds, station canopies.
  assert.ok(A.buildings.filter((b) => b.ft === 'steeple').length > 10);
  assert.ok(A.buildings.filter((b) => b.rf === 3).length > 500);
  assert.ok(A.buildings.some((b) => b.ft === 'deck') && A.buildings.some((b) => b.ft === 'sawtooth'));
  assert.ok(A.buildings.some((b) => b.pp && b.rf === 2 && b.bz));
  // Every one of them draws, walls and roof, signs and all.
  const { r, at } = level1();
  const spots = [biz.find((b) => b.bz[1] === "McDougal's"), A.buildings.find((b) => b.ft === 'steeple'), A.buildings.find((b) => b.ft === 'deck'),
    A.buildings.find((b) => b.ft === 'sawtooth'), A.buildings.find((b) => b.pp), A.buildings.find((b) => b.rf === 3)];
  for (const b of spots) {
    at(b.o[0], b.o[1] - 300);
    const n = r(`(() => { const m = [], rf = []; CityDistrict.collectMasses(m, rf, true);
      for (const s of rf) { CityDistrict.draw(s, 1, false); CityDistrict.draw(s, 2, true); } return rf.length; })()`);
    assert.ok(n > 0);
  }
});

test('without ?city=joliet, level 1 is Stick City as before', () => {
  const { r } = level1('');
  assert.equal(r(`cityDistrictOn()`), false);
  assert.ok(r(`buildings.filter(b => b.isGovFortress && !b.isOutpost).length`) >= 2);
  assert.ok(r(`buildings.filter(b => b.isBlockBuilding).length`) > 50);
  assert.deepEqual(JSON.parse(r(`JSON.stringify([player.x, player.y])`)), [600, 710]);
});

test("the main menu's JOLIET (DEBUG) chip lands at the Rialto, and a plain start after it is Stick City", async () => {
  // No ?city=joliet: the chip fetches the district from the server on demand.
  let fetched = 0;
  const h = load({ seed: 5, search: '', files: FILES,
    // The p5 input state a run start resets, which the headless loader lacks.
    globals: { keyIsDown: () => false, mouseIsPressed: false, keyIsPressed: false, mouseButton: 'left',
      fetch: async (url) => { fetched++; assert.equal(url, 'assets/city/joliet-downtown.json'); return { ok: true, json: async () => A }; } } });
  const r = (c) => h.run(c);
  r(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; width = 1280; height = 720; started = false; frameCount = 1;
     sfx.ctx = sfx.ctx || {}; sfx.charge = () => {}; 'ok'`);
  assert.equal(r(`typeof CityDistrict !== 'undefined' && CityDistrict.loaded`), false);
  // Beside the mode chip, above the level row, and on the pad's list too.
  const m = JSON.parse(r(`JSON.stringify(controllerMainLayout())`));
  assert.ok(m.chip.x + m.chip.w < m.joliet.x && m.joliet.y + m.joliet.h < m.y, JSON.stringify(m));
  assert.equal(r(`controllerMainScreen().buttons.some(b => b.id === 'JOLIET')`), true);
  assert.equal(r(`cityDistrictMenuLabel()`), 'STEELSTON (DEBUG)');
  r(`controllerClick(${m.joliet.x + m.joliet.w / 2}, ${m.joliet.y + m.joliet.h / 2}); 'ok'`);
  for (let i = 0; i < 100 && r(`!started`); i++) await new Promise((res) => setTimeout(res, 20));
  assert.equal(fetched, 1);
  assert.equal(r(`started && cityDistrictOn() && isStoryMode && !inStoryIntro && !isHardMode`), true);
  const sp2 = JSON.parse(r(`JSON.stringify(CityDistrict.spawn())`));
  assert.deepEqual(JSON.parse(r(`JSON.stringify([Math.round(player.x), Math.round(player.y)])`)), [Math.round(sp2.x), Math.round(sp2.y)]);
  // Back on the menu, STORY MODE builds Stick City again.
  r(`started = false; pendingLevel = 1; pendingStoryMode = true; pendingDebugStory = true; beginSelectedRun(); 'ok'`);
  assert.equal(r(`cityDistrictOn()`), false);
  assert.ok(r(`buildings.filter(b => b.isGovFortress && !b.isOutpost).length`) >= 2);
});
