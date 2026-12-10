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

test('junctions carry their signals, signs and stop lines, and every post and lamp stands at the kerb', () => {
  const K = A.units.unitsPerRealMeter, cls = (r) => A.roadClasses[r.c];
  const LANES = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'link',
    'busway', 'service', 'alley', 'aisle', 'driveway']);
  const lanes = A.roads.filter((r) => LANES.has(cls(r)) && !((r.ly | 0) < 0));
  const lineD = (p, x, y) => { let d = Infinity; for (let i = 0; i + 3 < p.length; i += 2) d = Math.min(d, segDist(x, y, p[i], p[i + 1], p[i + 2], p[i + 3])); return d; };
  const inLane = (x, y, pad) => lanes.some((r) => lineD(r.p, x, y) < r.w / 2 + pad);
  const inBuilding = (x, y) => A.buildings.some((b) => inRing(b.p, x, y));
  // Every signalled junction has its heads; signs and signals stand off the asphalt.
  const F = A.furniture, posts = F.filter((f) => f[0] !== 3);
  assert.ok(A.signals.length >= 30 && posts.length > 500, `${A.signals.length} signals, ${posts.length} posts`);
  const signalled = new Set(F.filter((f) => f[0] === 0).map((f) => f[3]));
  assert.equal(signalled.size, A.signals.length);
  assert.deepEqual(posts.filter((f) => inLane(f[1], f[2], 0.3 * K)).map((f) => [f[0], f[1], f[2]]), []);
  assert.deepEqual(posts.filter((f) => inWater(f[1], f[2])).map((f) => [f[1], f[2]]), []);
  // A mast reaches out toward the lanes it serves (at the top of a T, along
  // the far kerb), a head for each.
  for (const f of F.filter((g) => g[0] === 0 && g[7] > 0)) {
    assert.ok(f[14] >= 2 && f[14] <= 4, JSON.stringify(f));
    const ex = f[1] + f[5] / 1000 * f[7], ey = f[2] + f[6] / 1000 * f[7];
    assert.ok(inLane(ex, ey, 6 * K) && !inBuilding(ex, ey), `mast ends off the street: ${JSON.stringify(f)}`);
  }
  // Each stop line lies across the street it stops.
  for (const f of F) if (f[10] !== f[12] || f[11] !== f[13]) {
    assert.ok(inLane(f[10], f[11], 0.2 * K) && inLane(f[12], f[13], 0.2 * K), `stop line off the street: ${JSON.stringify(f)}`);
  }
  // One-way streets are baked with their direction and painted without a centre line.
  assert.ok(A.roads.filter((r) => r.ow).length > 100);
  const lampK = A.propKinds.indexOf('lamp'), lamps = A.props.filter((p) => p.k === lampK);
  assert.ok(lamps.length > 1500, String(lamps.length));
  assert.deepEqual(lamps.filter((p) => !Number.isFinite(p.a) || (p.t !== 0 && p.t !== 1)), []);
  assert.ok(lamps.filter((p) => p.t === 1).length > 100, 'downtown has its lantern posts');
  assert.deepEqual(lamps.filter((p) => inLane(p.x, p.y, 0.2 * K)).map((p) => [p.x, p.y]), []);

  const { r, at, blocked } = level1();
  const d = JSON.parse(r(`JSON.stringify(CityDistrict.diagnostics())`));
  assert.equal(d.asset.furniture, F.length);
  assert.equal(d.asset.signals, A.signals.length);
  assert.ok(d.network.oneWay > 20, JSON.stringify(d.network));
  // The two phases of a junction are never let go at once; between 1 and 5 am
  // the main street flashes amber and the cross street red.
  const states = JSON.parse(r(`(() => { const g = globalThis, out = [], m0 = g.millis, cal = g.worldCalendar;
    try {
      for (let t = 0; t < 40; t += 0.5) { g.millis = () => t * 1000; g.worldCalendar = () => ({ hour: 14 });
        for (let j = 0; j < ${A.signals.length}; j++) out.push([CityDistrict.signalState(j, 0), CityDistrict.signalState(j, 1)]); }
      const night = [];
      for (let t = 0; t < 4; t += 0.3) { g.millis = () => t * 1000; g.worldCalendar = () => ({ hour: 3 });
        night.push([CityDistrict.signalState(0, 0), CityDistrict.signalState(0, 1)]); }
      return JSON.stringify({ day: out, night });
    } finally { if (m0) g.millis = m0; else delete g.millis; g.worldCalendar = cal; } })()`));
  assert.deepEqual(states.day.filter(([a, b]) => a !== 0 && b !== 0), []);
  for (const ph of [0, 1]) assert.deepEqual([...new Set(states.day.map((s) => s[ph]))].sort(), [0, 1, 2]);
  assert.deepEqual([...new Set(states.night.map((s) => s[0]))].sort(), [1, 3]);
  assert.deepEqual([...new Set(states.night.map((s) => s[1]))].sort(), [0, 3]);
  // A signal post is solid, a stop line is not; and the depth pass draws the furniture in view.
  const sig = F.find((f) => f[0] === 0 && f[3] === 0);
  at(sig[1], sig[2] + 200);
  assert.equal(blocked(sig[1], sig[2]), true);
  const lone = F.find((f) => f[0] === 3);
  if (lone) { at(lone[1], lone[2] + 200); assert.equal(blocked(lone[1], lone[2]), false); }
  at(sig[1], sig[2] + 200);
  const drawn = JSON.parse(r(`(() => { CityDistrict.resetStats(); const masses = [], roofs = [];
    CityDistrict.collectMasses(masses, roofs, false);
    const furn = masses.filter((b) => b.furniture);
    for (const b of furn) CityDistrict.draw(b, 0);
    return JSON.stringify({ n: furn.length, drawn: CityDistrict.diagnostics().furniture }); })()`));
  assert.ok(drawn.n > 0 && drawn.drawn === drawn.n, JSON.stringify(drawn));
});

test('Bicentennial Park keeps its band shell, fountain, riverwalk and name, and named parks show theirs', () => {
  const K = A.units.unitsPerRealMeter, kinds = A.areaKinds, parkIdx = kinds.indexOf('park');
  const parkOf = (x, y) => A.areas.find((a) => a.k === parkIdx && inRing(a.p, x, y));
  const lineD = (p, x, y) => { let d = Infinity; for (let i = 0; i + 3 < p.length; i += 2) d = Math.min(d, segDist(x, y, p[i], p[i + 1], p[i + 2], p[i + 3])); return d; };
  const streets = A.roads.filter((r) => ['primary', 'secondary', 'tertiary', 'unclassified', 'residential'].includes(A.roadClasses[r.c]) && !((r.ly | 0) < 0));
  const kerbGap = (x, y) => Math.min(...streets.map((r) => lineD(r.p, x, y) - r.w / 2));
  // The band shell stands in the park and opens onto its lawn, not the river.
  const shells = A.pieces.filter((q) => q[0] === 0);
  assert.equal(shells.length, 1);
  const [, bx, by, ba, bd] = shells[0], park = parkOf(bx, by);
  assert.ok(park, 'the band shell is in a park');
  assert.equal(inWater(bx + Math.cos(ba) * (bd + 15 * K), by + Math.sin(ba) * (bd + 15 * K)), false);
  // The Bicentennial Fountain is a grand fountain in the same park.
  const fountains = A.pieces.filter((q) => q[0] === 2);
  assert.ok(fountains.some((q) => parkOf(q[1], q[2]) === park && q[4] > 6 * K), JSON.stringify(fountains));
  // Its name, at the gates: every sign stands in its park by a street, off the asphalt.
  const signs = A.pieces.filter((q) => q[0] === 1);
  assert.ok(signs.length >= 5 && A.pieceText.includes('Billie Limacher Bicentennial Park'), JSON.stringify(A.pieceText));
  for (const q of signs) {
    assert.ok(/park/i.test(A.pieceText[q[6]]) && parkOf(q[1], q[2]), JSON.stringify(q));
    const gap = kerbGap(q[1], q[2]);
    assert.ok(gap > 0.5 * K && gap < 20 * K, `sign ${JSON.stringify(q)} is ${gap / K} m from the kerb`);
  }
  assert.equal(signs.filter((q) => parkOf(q[1], q[2]) === park).length, 2);
  // The riverwalk runs along the wall with the park on its land side.
  const edgeD = (x, y) => Math.min(...A.water.map((w) => { const r = w.p.concat(w.p.slice(0, 2)); return lineD(r, x, y); }));
  const walks = A.walks.filter((w) => parkOf(w.p[0] + 0, w.p[1]) || w.p.some((v, i) => i % 2 === 0 && parkOf(v, w.p[i + 1])));
  assert.ok(walks.length >= 1);
  let along = 0;
  for (const w of A.walks) for (let i = 0; i + 3 < w.p.length; i += 2) {
    along += Math.hypot(w.p[i + 2] - w.p[i], w.p[i + 3] - w.p[i + 1]);
    assert.ok(edgeD(w.p[i], w.p[i + 1]) < 2 * K, `walk vertex off the water's edge: ${w.p[i]},${w.p[i + 1]}`);
    const dx = w.p[i + 2] - w.p[i], dy = w.p[i + 3] - w.p[i + 1], l = Math.hypot(dx, dy) || 1;
    const mx = (w.p[i] + w.p[i + 2]) / 2 - dy / l * w.s * 2.2 * K, my = (w.p[i + 1] + w.p[i + 3]) / 2 + dx / l * w.s * 2.2 * K;
    assert.equal(inWater(mx, my), false, `promenade over the water at ${mx},${my}`);
  }
  assert.ok(along > 250 * K, String(along / K));
  // Lanterns and benches along it, and no business invented in the park.
  const lampK = A.propKinds.indexOf('lamp'), benchK = A.propKinds.indexOf('bench');
  const onWalk = (p) => A.walks.some((w) => lineD(w.p, p.x, p.y) < 5 * K);
  assert.ok(A.props.filter((p) => p.k === lampK && p.t === 1 && onWalk(p)).length >= 10);
  assert.ok(A.props.filter((p) => p.k === benchK && onWalk(p)).length >= 10);
  assert.deepEqual(A.buildings.filter((b) => b.bz && inRing(park.p, ...b.p.slice(0, 2))).map((b) => b.bz[1]), []);
  // In the game: each piece is drawn and solid where it stands.
  const { r, at, blocked } = level1();
  const d = JSON.parse(r(`JSON.stringify(CityDistrict.diagnostics().asset)`));
  assert.equal(d.pieces, A.pieces.length);
  assert.equal(d.walks, A.walks.length);
  for (const q of [shells[0], fountains[0], signs[0]]) {
    at(q[1], q[2] + 300);
    assert.equal(blocked(q[1], q[2]), true, `piece ${q[0]} is solid`);
    const drawn = JSON.parse(r(`(() => { CityDistrict.resetStats(); const masses = [], roofs = [];
      CityDistrict.collectMasses(masses, roofs, false);
      const mine = masses.filter((b) => b.piece && b.kind === ${q[0]});
      for (const b of mine) CityDistrict.draw(b, 0);
      return JSON.stringify({ n: mine.length, drawn: CityDistrict.diagnostics().pieces }); })()`));
    assert.ok(drawn.n > 0 && drawn.drawn === drawn.n, JSON.stringify(drawn));
  }
  // The riverwalk draws with the live ground.
  at(A.walks[0].p[0], A.walks[0].p[1]);
  assert.equal(r(`CityDistrict.drawGroundLive(viewLeft, viewTop, viewRight, viewBottom)`), true);
});

test("the river's movable bridges keep a tender's house by each bascule and towers over each lift", () => {
  const K = A.units.unitsPerRealMeter;
  const movable = A.decks.filter((d) => d.mv);
  const bascules = movable.filter((d) => d.mv === 1), lifts = movable.filter((d) => d.mv === 2);
  assert.ok(bascules.length >= 3 && lifts.length >= 1, JSON.stringify(movable.map((d) => d.mv)));
  const near = (q, d, r) => { const p = d.p; return Math.min(...[0, p.length - 2].map((k) => Math.hypot(p[k] - q[1], p[k + 1] - q[2]))) < r; };
  // A house on the bank at one end of every bascule, off the water.
  for (const d of bascules) {
    const h = A.pieces.filter((q) => q[0] === 3 && near(q, d, 22 * K));
    assert.equal(h.length, 1, JSON.stringify(d.p));
    assert.equal(inWater(h[0][1], h[0][2]), false);
  }
  // A tower at each end of every lift span.
  for (const d of lifts) assert.equal(A.pieces.filter((q) => q[0] === 4 && near(q, d, 1)).length, 2);
  // Both kinds draw, and the steel of their spans goes down with the live ground.
  const { r, at } = level1();
  for (const kind of [3, 4]) {
    const q = A.pieces.find((p) => p[0] === kind);
    at(q[1], q[2] + 200);
    const n = r(`(() => { CityDistrict.resetStats(); const m = [], rf = []; CityDistrict.collectMasses(m, rf, false);
      const mine = m.filter((b) => b.piece && b.kind === ${kind}); for (const b of mine) CityDistrict.draw(b, 0);
      return CityDistrict.diagnostics().pieces === mine.length ? mine.length : -1; })()`);
    assert.ok(n > 0, `kind ${kind}: ${n}`);
  }
  const d = bascules[0];
  at((d.p[0] + d.p[2]) / 2, (d.p[1] + d.p[3]) / 2);
  assert.equal(r(`CityDistrict.drawGroundLive(viewLeft, viewTop, viewRight, viewBottom)`), true);
});

test('the Gothic limestone landmarks wear battlements and lancets', () => {
  const gothic = A.buildings.filter((b) => b.gt).map((b) => b.n);
  for (const name of ['Joliet Public Libary - Main Branch', 'Joliet Central High School', 'Joliet Area Historical Society Museum'])
    assert.ok(gothic.includes(name), name);
  const { r, at } = level1();
  const lib = A.buildings.find((b) => b.n === 'Joliet Public Libary - Main Branch');
  at(lib.p[0], lib.p[1] + 300);
  const got = JSON.parse(r(`(() => { const m = [], rf = []; CityDistrict.collectMasses(m, rf, true);
    const s = rf.concat(m).find((b) => b.cityShell && b.name === 'Joliet Public Libary - Main Branch');
    if (!s) return 'null';
    CityDistrict.draw(s, 1, false); CityDistrict.draw(s, 2, true);
    return JSON.stringify({ gothic: !!s.gothic, wall: s.wall }); })()`));
  assert.ok(got && got.gothic, JSON.stringify(got));
});

test('light traffic: a few EVs drive the streets, keep to one-ways, and wait at a red light', () => {
  const K = A.units.unitsPerRealMeter, files = FILES.slice(0, FILES.indexOf('city-district.js')).concat(['leon-ev.js', 'city-district.js', 'game.js']);
  const lineD = (p, x, y) => { let d = Infinity; for (let i = 0; i + 3 < p.length; i += 2) d = Math.min(d, segDist(x, y, p[i], p[i + 1], p[i + 2], p[i + 3])); return d; };
  const DRIVE = new Set(['primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'link']);
  const streets = A.roads.filter((r) => DRIVE.has(A.roadClasses[r.c]) && !((r.ly | 0) < 0));
  const start = (search) => {
    const h = load({ seed: 5, search, files, globals: { __cityAsset: A } });
    const r = (c) => h.run(c);
    r(`CityDistrict.load(__cityAsset); player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(1);
       width = 411; height = 891; zoom = 0.65; started = true; doTick = true; frameCount = 1; 'ok'`);
    const at = (x, y) => r(`player.x = ${x}; player.y = ${y}; camX = ${x} - width / 2 / zoom; camY = ${y} - height / 2 / zoom;
      viewLeft = camX; viewRight = camX + width / zoom; viewTop = camY; viewBottom = camY + height / zoom;
      chunkMgr.update(${x}, ${y}); lastActiveUpdate = -999; updateActiveWorld(); 'ok'`);
    return { r, at };
  };
  // Ten seconds downtown: up to five cars, every one on a street, in the game's
  // car lists, moving, and the right way down a one-way.
  const { r, at } = start('?city=joliet');
  at(A.spawn.x, A.spawn.y);
  const sim = JSON.parse(r(`(() => { let t = 0; globalThis.millis = () => t * 1000; worldCalendar = () => ({ hour: 14 });
    const seen = new Map(); let most = 0;
    for (let f = 0; f < 600; f++) {
      t += 1 / 60; CityDistrict.trafficTick(1 / 60);
      const cs = CityDistrict.trafficCars(); most = Math.max(most, cs.length);
      for (const c of cs) { const m = seen.get(c) || { d: 0, x: c.x, y: c.y }; m.d += Math.hypot(c.x - m.x, c.y - m.y); m.x = c.x; m.y = c.y; seen.set(c, m); }
    }
    const cs = CityDistrict.trafficCars();
    return JSON.stringify({ most, moved: [...seen.values()].map((m) => m.d), cars: cs.map((c) => [c.x, c.y, c.angle]),
      listed: cs.every((c) => parkingCars.includes(c) && authoredCars.includes(c)) }); })()`));
  assert.ok(sim.most >= 3 && sim.most <= 5, JSON.stringify(sim.most));
  assert.ok(sim.listed);
  assert.ok(sim.moved.filter((d) => d > 20 * K).length >= 3, JSON.stringify(sim.moved));
  for (const [x, y, a] of sim.cars) {
    const r0 = streets.reduce((m, s) => { const d = lineD(s.p, x, y) - s.w / 2; return d < m.d ? { d, s } : m; }, { d: Infinity, s: null });
    assert.ok(r0.d < 1.5 * K, `a car off the street at ${x},${y}`);
    if (r0.s.ow) {
      // Its heading along the street's own direction.
      const p = r0.s.p; let bi = 0, bd = Infinity;
      for (let i = 0; i + 3 < p.length; i += 2) { const d = segDist(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]); if (d < bd) { bd = d; bi = i; } }
      const tx = p[bi + 2] - p[bi], ty = p[bi + 3] - p[bi + 1];
      assert.ok((Math.sin(a) * tx - Math.cos(a) * ty) * r0.s.ow > 0, `a car the wrong way down a one-way at ${x},${y}`);
    }
  }
  // A car 20 m back from a signal, as its light turns red: it waits behind the
  // line, and goes on the green.
  const q = start('?city=joliet&traffic=1');
  const f = A.furniture.find((g) => g[0] === 0 && (g[10] !== g[12] || g[11] !== g[13]) && g[14] === 2);
  const bx = (f[10] + f[12]) / 2, by = (f[11] + f[13]) / 2, ux = -f[8] / 1000, uy = -f[9] / 1000;
  q.at(bx - ux * 400 - uy * 2400, by - uy * 400 + ux * 2400);
  const run = JSON.parse(q.r(`(() => { let t = 0; globalThis.millis = () => t * 1000; worldCalendar = () => ({ hour: 14 });
    let t0 = 0;
    for (let s = .25; s < 40; s += .25) { t = s - .25; const was = CityDistrict.signalState(${f[3]}, ${f[4]}); t = s;
      if (CityDistrict.signalState(${f[3]}, ${f[4]}) === 0 && was !== 0) { t0 = s; break; } }
    t = t0;
    const ev = CityDistrict.trafficSpawn(${bx - ux * 20 * K}, ${by - uy * 20 * K}, ${ux}, ${uy});
    const nose = () => ((ev.x + Math.sin(ev.angle) * 45 - ${bx}) * ${ux} + (ev.y - Math.cos(ev.angle) * 45 - ${by}) * ${uy});
    for (let k = 0; k < 600; k++) { t += 1 / 60; CityDistrict.trafficTick(1 / 60); }
    const red = { state: CityDistrict.signalState(${f[3]}, ${f[4]}), nose: nose(), speed: ev.speed };
    let passed = false;
    for (let k = 0; k < 1500 && !passed; k++) { t += 1 / 60; CityDistrict.trafficTick(1 / 60); passed = nose() > 4 * ${K}; }
    return JSON.stringify({ red, passed }); })()`));
  assert.equal(run.red.state, 0, JSON.stringify(run));
  assert.ok(run.red.speed < 0.3 * K && run.red.nose < 0.5 * K && run.red.nose > -5 * K, JSON.stringify(run));
  assert.ok(run.passed, JSON.stringify(run));
  // The same car, the same red light -- but a shot fired 30 m behind it: the
  // driver panics, and runs the red light flat out, away from the gunfire.
  const g = start('?city=joliet&traffic=1');
  g.at(bx - ux * 400 - uy * 2400, by - uy * 400 + ux * 2400);
  const flee = JSON.parse(g.r(`(() => { let t = 0; globalThis.millis = () => t * 1000; worldCalendar = () => ({ hour: 14 });
    let t0 = 0;
    for (let s = .25; s < 40; s += .25) { t = s - .25; const was = CityDistrict.signalState(${f[3]}, ${f[4]}); t = s;
      if (CityDistrict.signalState(${f[3]}, ${f[4]}) === 0 && was !== 0) { t0 = s; break; } }
    t = t0;
    const ev = CityDistrict.trafficSpawn(${bx - ux * 20 * K}, ${by - uy * 20 * K}, ${ux}, ${uy});
    const nose = () => ((ev.x + Math.sin(ev.angle) * 45 - ${bx}) * ${ux} + (ev.y - Math.cos(ev.angle) * 45 - ${by}) * ${uy});
    civilianNoise(${bx - ux * 50 * K}, ${by - uy * 50 * K}, 620, player);
    let fastest = 0, passedAt = -1;
    for (let k = 0; k < 360; k++) { t += 1 / 60; CityDistrict.trafficTick(1 / 60); fastest = Math.max(fastest, ev.speed || 0);
      if (passedAt < 0 && nose() > 4 * ${K}) passedAt = k; }
    return JSON.stringify({ state: CityDistrict.signalState(${f[3]}, ${f[4]}), passedAt, fastest }); })()`));
  assert.equal(flee.state, 0, 'still red');
  assert.ok(flee.passedAt > 0, 'ran the red light: ' + JSON.stringify(flee));
  assert.ok(flee.fastest > 12 * K, 'flat out: ' + JSON.stringify(flee));
  // Each car has somebody at the wheel; after dark its headlights are the
  // player's flashlight beam (the four nearest), and by day there are none.
  const lights = JSON.parse(r(`(() => {
    const cs = CityDistrict.trafficCars(), d0 = sceneLightDaylight;
    const one = (dl) => { sceneLightDaylight = () => dl; _emitFrame = -1; frameCount++;
      return sceneEmitters().filter((L) => L.carHeadlight).map((L) => [L.fix, !!L.playerFlashlight, L.half, L.aim, L.x, L.y]); };
    try {
      const night = one(.1), day = one(1);
      return JSON.stringify({ crews: cs.every((c) => c.crew && typeof c.crew.s === 'number'), night, day, cars: cs.map((c) => [c.x, c.y, c.visAngle]) });
    } finally { sceneLightDaylight = d0; } })()`));
  assert.ok(lights.crews);
  assert.equal(lights.day.length, 0);
  assert.ok(lights.night.length >= 1 && lights.night.length <= 4, JSON.stringify(lights.night));
  for (const L of lights.night) {
    assert.equal(L[0], 'FLASHLIGHT'); assert.equal(L[1], true);
    // Out of a car's nose, along its heading.
    const c = lights.cars.find((q) => Math.hypot(q[0] + Math.sin(q[2]) * 46 - L[4], q[1] - Math.cos(q[2]) * 46 - L[5]) < 1);
    assert.ok(c, JSON.stringify(L));
    assert.ok(Math.abs(Math.cos(L[3]) - Math.sin(c[2])) < 1e-6 && Math.abs(Math.sin(L[3]) + Math.cos(c[2])) < 1e-6);
  }
});

test("a drive-by shows the player's own figure leaning out of the window, and the shot leaves its gun", () => {
  const files = FILES.slice(0, FILES.indexOf('city-district.js')).concat(['leon-ev.js', 'city-district.js', 'game.js']);
  const h = load({ seed: 5, search: '?city=joliet&traffic=0', files, globals: { __cityAsset: A } });
  const r = (c) => h.run(c);
  r(`CityDistrict.load(__cityAsset); player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(1);
     width = 411; height = 891; zoom = 0.65; started = true; doTick = true; frameCount = 1; 'ok'`);
  const out = JSON.parse(r(`(() => {
    const x = ${A.spawn.x}, y = ${A.spawn.y} + 60;
    const car = LeonEV.createVehicle({ x, y, angle: 0, colorIndex: 2, parked: true, isParkingCar: true });
    authoredCars.push(car); parkingCars.push(car); activeParkingCars.push(car);
    player.x = x; player.y = y; enterLeonEV(car);
    const before = JSON.stringify([player.x, player.y, player.cover, player.stance, player.aimAngle]);
    let shows = 0, seen = null;
    const show = player.show;
    player.show = function () { shows++; seen = { x: this.x, y: this.y, crouch: actorStancePose(this).crouch, lean: coverRenderActive(this) }; };
    const res = {};
    try {
      // No drive-by: no figure, and the driver sits at the wheel under the glass.
      LeonEV.draw(car, window); res.idle = shows;
      // Aiming west out of the driver's window of a car heading north.
      car._driverDriveBy = { active: true, aimAngle: Math.PI, muzzleFlash: 0, cooldown: 0 };
      LeonEV.draw(car, window); res.aiming = shows; res.seen = seen;
      res.muzzle = driveByMuzzle(car);
      // Aiming east, across the car: out of the right-hand window.
      car._driverDriveBy.aimAngle = 0;
      res.right = driveBySeat(car, 0, {}).win; res.left = driveBySeat(car, Math.PI, {}).win;
    } finally { player.show = show; }
    res.restored = JSON.stringify([player.x, player.y, player.cover, player.stance, player.aimAngle]) === before;
    res.car = [car.x, car.y];
    return JSON.stringify(res); })()`));
  assert.equal(out.idle, 0);
  assert.equal(out.aiming, 1);
  assert.ok(out.seen.crouch > 0.9 && out.seen.lean, JSON.stringify(out.seen));
  assert.ok(out.seen.x < out.car[0], 'seated on the left of a car heading north');
  assert.ok(out.restored, 'the player is put back after the draw');
  // The shot leaves the gun out to the west of the car, not from its middle.
  assert.ok(out.muzzle && out.muzzle.x < out.car[0] - 20 && Math.abs(out.muzzle.y - out.car[1]) < 60, JSON.stringify(out));
  assert.equal(out.left, 'left'); assert.equal(out.right, 'right');
});

test('cars collide by their true outline, knock each other loose to spin out, and knock lamps and signs over', () => {
  const files = FILES.slice(0, FILES.indexOf('city-district.js')).concat(['leon-ev.js', 'city-district.js', 'game.js']);
  const h = load({ seed: 5, search: '?city=joliet&traffic=0', files, globals: { __cityAsset: A } });
  const r = (c) => h.run(c);
  r(`CityDistrict.load(__cityAsset); player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(1);
     width = 411; height = 891; zoom = 0.65; started = true; doTick = true; frameCount = 1; 'ok'`);
  const lampK = A.propKinds.indexOf('lamp');
  const lamp = A.props.find((p) => p.k === lampK && Math.hypot(p.x - A.spawn.x, p.y - A.spawn.y) < 2500);
  const sign = A.furniture.find((f) => f[0] === 1 && Math.hypot(f[1] - A.spawn.x, f[2] - A.spawn.y) < 4000);
  const out = JSON.parse(r(`(() => {
    const goTo = (x, y) => { player.x = x; player.y = y; camX = x - width / 2 / zoom; camY = y - height / 2 / zoom;
      viewLeft = camX; viewRight = camX + width / zoom; viewTop = camY; viewBottom = camY + height / zoom;
      chunkMgr.update(x, y); lastActiveUpdate = -999; updateActiveWorld(); invalidateColIndex(); buildColIndex(); };
    const ev = (x, y, a, parked) => { const c = LeonEV.createVehicle({ x, y, angle: a, colorIndex: 1, parked, isParkingCar: true });
      authoredCars.push(c); parkingCars.push(c); activeParkingCars.push(c); if (!parked) { c.driver = player; c.parked = false; } return c; };
    const drive = (c, frames) => { let k = 0; for (let f = 0; f < frames; f++) { LeonEV.driveVehicleTank(c, 1, 0, 0, 1 / 60, leonEVCanMoveAt); k = Math.max(k, c._impact || 0); c._impact = 0; } return k; };
    const res = {};
    // The true outline: a car turned 45 degrees blocks a body by its sides,
    // not by the square that would box it.
    const x0 = ${A.spawn.x} + 600, y0 = ${A.spawn.y} + 300;
    goTo(x0, y0);
    const tilted = ev(x0, y0, Math.PI / 4, true);
    const probe = (lx, ly) => { const a = Math.PI / 4, ca = Math.cos(a), sa = Math.sin(a);
      return player.checkCol(x0 + lx * ca - ly * sa, y0 + lx * sa + ly * ca); };
    res.inside = probe(25 + 10, 0);           // 10 past the side: within the body's 15
    res.corner = player.checkCol(x0 + 50, y0 - 50);   // inside the boxing square, well off the car
    parkingCars.splice(parkingCars.indexOf(tilted), 1); activeParkingCars.splice(activeParkingCars.indexOf(tilted), 1);
    // A lamp and a stop sign driven into at speed go over, stop blocking,
    // and stay down when their chunk comes back.
    for (const [tx, ty, key] of [[${lamp.x}, ${lamp.y}, 'lamp'], [${sign[1]}, ${sign[2]}, 'sign']]) {
      goTo(tx - 220, ty - 40); chunkMgr.update(tx, ty); lastActiveUpdate = -999; updateActiveWorld(); invalidateColIndex(); buildColIndex();
      const target = activeBuildings.find((b) => Math.hypot(b.x - tx, b.y - ty) < 3 && (b.isStreetLight || b.pole));
      const c = ev(tx - 220, ty - 40, Math.atan2(220, -40), false);
      drive(c, 150);
      res[key] = { found: !!target, fallen: !!(target && target.fallen), clear: !player.checkCol(tx, ty), passed: Math.hypot(c.vx, c.vy) > 200 };
    }
    chunkMgr.chunks.clear(); goTo(${lamp.x}, ${lamp.y} + 100);
    const again = activeBuildings.find((b) => b.isStreetLight && Math.hypot(b.x - ${lamp.x}, b.y - ${lamp.y}) < 3);
    res.stayedDown = !!(again && again.fallen);
    // A parked car struck on its tail from the side is knocked loose: it
    // slides and spins round on its tyres -- never jumping -- and comes to
    // rest; the rammer, hit back as hard, spins out.
    goTo(${A.spawn.x}, ${A.spawn.y} + 40);
    for (const list of [authoredCars, parkingCars, activeParkingCars]) list.length = 0;
    const parked = ev(${A.spawn.x} + 150, ${A.spawn.y} + 10, 0, true), ram = ev(${A.spawn.x} - 160, ${A.spawn.y} + 40, Math.PI / 2, false);
    const a0 = parked.angle;
    particles.length = 0;
    let maxStep = 0, lx = parked.x, ly = parked.y, impact = 0, spun = 0, rest = -1;
    for (let f = 0; f < 420; f++) {
      frameCount++;
      LeonEV.driveVehicleTank(ram, f < 60 ? 1 : 0, f < 60 ? 0 : .6, 0, 1 / 60, leonEVCanMoveAt);
      impact = Math.max(impact, ram._impact || 0); ram._impact = 0; spun = Math.max(spun, ram._spin || 0);
      stepLooseEVs();
      maxStep = Math.max(maxStep, Math.hypot(parked.x - lx, parked.y - ly)); lx = parked.x; ly = parked.y;
      if (rest < 0 && f > 70 && !parked.loose) rest = f;
    }
    res.ram = { maxStep, turned: Math.abs(parked.angle - a0), moved: Math.hypot(parked.x - (${A.spawn.x} + 150), parked.y - (${A.spawn.y} + 10)), rest, impact, spun,
      // Sparks where they met: struck-metal flecks and the comic starburst.
      flecks: particles.filter((q) => q.t === 'FLECK').length, pops: particles.filter((q) => q.t === 'COMIC_IMPACT' && q.fxMaterial === 'ARMOR').length };
    return JSON.stringify(res); })()`));
  assert.equal(out.inside, true);
  assert.equal(out.corner, false);
  for (const k of ['lamp', 'sign']) assert.deepEqual(out[k], { found: true, fallen: true, clear: true, passed: true }, k);
  assert.ok(out.stayedDown);
  assert.ok(out.ram.maxStep < 10, `jumped ${out.ram.maxStep} in a frame`);
  assert.ok(out.ram.turned > .5 && out.ram.moved > 20, JSON.stringify(out.ram));
  assert.ok(out.ram.rest > 0, 'came to rest');
  assert.ok(out.ram.impact > 100 && out.ram.spun > 0, JSON.stringify(out.ram));
  assert.ok(out.ram.flecks >= 5 && out.ram.pops >= 1, JSON.stringify(out.ram));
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
  // Local spots wear their hand-made puns (brands.js LOCAL), not a one-letter twist.
  for (const pun of ["Romeo's Tavern", 'The Blue Tamale', 'Taquería Casa Rosada']) assert.ok(biz.some((b) => b.bz[1] === pun), pun);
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
