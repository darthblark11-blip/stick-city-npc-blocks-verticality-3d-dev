'use strict';
// Level 2 is the forest (LEVEL 2 IS THE FOREST in game.js): the Undercity's
// blocks, curtain walls and north gate are gone, the south gate and the
// transmission towers stand in the woods, the eighty residents keep to cover,
// the woods lose their city-style remnants and keep NM-0's posts, and
// ?undercity=1 builds the old walled city again.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./tools/headless/load.js');

function level2(search) {
  const h = load({ seed: 5, search });
  const r = (c) => h.run(c);
  r(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(2);
     width = 1280; height = 720; zoom = 0.66; started = true; doTick = true; frameCount = 1; 'ok'`);
  return r;
}
const J = (r, code) => JSON.parse(r(`JSON.stringify(${code})`));

test('the forest level authors only the south gate, its guard walls and two towers', () => {
  const r = level2('');
  const a = J(r, `authoredSolids.map(b => b.isGovFortress ? 'GATE@' + b.x + ',' + b.y : b.isWall ? 'WALL' : b.isTower ? 'TOWER' : 'OTHER')`);
  assert.deepEqual(a.slice().sort(), ['GATE@600,3000', 'TOWER', 'TOWER', 'WALL', 'WALL']);
  assert.equal(r(`sealedSector`), null);
  assert.equal(r(`authoredChunks.size`), 0);
  assert.equal(r(`buildings.some(b => (b.isBlockBuilding && !b.isLandmark) || b.isDumpster || b.isStreetLight || b.isGiantBarrier)`), false);
  // The player still arrives at the gate, facing into the sector.
  assert.deepEqual(J(r, `[player.x, player.y]`), [600, 2800]);
  // The ground the city stood on is woodland, with trees standing on it.
  assert.equal(r(`layoutFor(2, 0, 0)`), 'WOODLAND');
  assert.equal(r(`layoutFor(2, 0, 2)`), 'WOODLAND');
  const trees = r(`(() => { let n = 0; for (let cy = -1; cy <= 1; cy++) for (let cx = -1; cx <= 1; cx++)
    n += generateChunkContent(2, cx, cy).solid.filter(b => b.isTreeTrunk).length; return n; })()`);
  assert.ok(trees > 150, `trees on the old city's nine chunks: ${trees}`);
  // The arrival is a clearing: no trunk in the apron north of the door.
  assert.equal(r(`generateChunkContent(2, 0, 1).solid.concat(generateChunkContent(2, 0, 2).solid)
    .some(b => b.isTreeTrunk && Math.abs(b.x - 600) < 380 && b.y > 2180 && b.y < 2600)`), false);
  // Footsteps there fall on earth, not paving.
  assert.equal(r(`stealthSurfaceAt(1500, 900)`), 'EARTH');
  // No Directive anchors while the story runs: the gate is the landmark.
  assert.equal(r(`chunkMgr.anchors.some(b => b.propType === 'HELIPAD')`), false);
});

test('the towers stand in the woods, off every track, each in a glade', () => {
  const r = level2('');
  const sites = J(r, `level2TowerSites().map(s => ({ x: s.x, y: s.y, clear: level2TowerSiteClear(s.x, s.y, 230),
    reserved: groundReserved(2, Math.floor(s.x / CHUNK_W), Math.floor(s.y / CHUNK_W), s.x, s.y, 120, 120, 60) }))`);
  assert.equal(sites.length, 4);
  for (const s of sites) {
    assert.equal(s.clear, true, JSON.stringify(s));
    assert.equal(s.reserved, false, JSON.stringify(s));
  }
  const towers = J(r, `buildings.filter(b => b.isTower && !b.isOutpost).map(b => ({ x: b.x, y: b.y,
    trunk: (() => { for (let cy = Math.floor(b.y / CHUNK_W) - 1; cy <= Math.floor(b.y / CHUNK_W) + 1; cy++)
      for (let cx = Math.floor(b.x / CHUNK_W) - 1; cx <= Math.floor(b.x / CHUNK_W) + 1; cx++)
        if (generateChunkContent(2, cx, cy).solid.some(o => !o.isTreeTrunk ? false : Math.abs(o.x - b.x) < 220 && Math.abs(o.y - b.y) < 220)) return true;
      return false; })() }))`);
  assert.equal(towers.length, 2);
  for (const t of towers) {
    assert.ok(sites.some((s) => s.x === t.x && s.y === t.y), `tower ${t.x},${t.y} on a site`);
    assert.equal(t.trunk, false, `a trunk in the glade of ${t.x},${t.y}`);
  }
  // Level ground under the gate and every tower site; the old city's ground
  // itself is free to carry hills.
  assert.equal(r(`forestLandscapeGroundMask(600, 2900)`), 0);
  for (const s of sites) assert.equal(r(`forestLandscapeGroundMask(${s.x}, ${s.y})`), 0);
  const open = r(`(() => { let best = 0; for (let y = -1200; y <= 1600; y += 100) for (let x = -1000; x <= 2200; x += 100)
    best = Math.max(best, forestLandscapeGroundMask(x, y)); return best; })()`);
  assert.equal(open, 1);
});

test('the eighty residents keep to the woods on the story ground, clear of the arrival', () => {
  const r = level2('');
  const p = J(r, `(() => { const pop = enemiesList.filter(e => e.isPopulation);
    return { n: pop.length, near: pop.filter(e => Math.hypot(e.x - player.x, e.y - player.y) < 520).length,
      off: pop.filter(e => e.x < -1200 || e.x > 2400 || e.y < -1400 || e.y > 2500).length,
      blocked: pop.filter(e => buildings.some(b => b.w > 0 && b.h > 0 && !b.noClip && !(b.isGrassLot && !b.isPond) &&
        Math.abs(e.x - b.x) < b.w / 2 + 10 && Math.abs(e.y - b.y) < b.h / 2 + 10)).length,
      types: [...new Set(pop.map(e => e.eType))] }; })()`);
  assert.equal(p.n, 80);
  assert.equal(p.near, 0);
  assert.equal(p.off, 0);
  assert.equal(p.blocked, 0);
  assert.deepEqual(p.types, ['FEMALE_PISTOL']);
});

test("the woods lose their city-style remnants, keep NM-0's fort, and everything else keeps its key and place", () => {
  // Both on the old terrain (?undercity=1 implies it), so the strip is the
  // only difference. Well clear of the old city, where its authored chunks
  // shaped nothing.
  const forest = level2('?l2terrain=0'), old = level2('?undercity=1');
  const sample = (r) => J(r, `(() => { const out = {};
    for (let cy = -5; cy <= 7; cy++) for (let cx = -8; cx <= -4; cx++)
      for (const s of generateChunkContent(2, cx, cy).solid) {
        if (!s.chunkKey || s.chunkKey.indexOf('forest:') >= 0) continue;
        out[s.chunkKey] = (s.isBlockBuilding ? 'RUIN' : s.propType || (s.isTreeTrunk ? 'TREE' : s.isPond ? 'POND' : 'OTHER')) +
          '@' + Math.round(s.x) + ',' + Math.round(s.y);
      }
    return out; })()`);
  const f = sample(forest), o = sample(old);
  let stripped = 0, kept = 0;
  for (const k of Object.keys(o)) {
    const kind = o[k].split('@')[0];
    if (kind === 'RUIN' || kind === 'WRECK') { assert.equal(f[k], undefined, `${k} ${o[k]} is stripped`); stripped++; continue; }
    assert.equal(f[k], o[k], `${k} keeps its key and place`);
    kept++;
  }
  for (const k of Object.keys(f)) assert.ok(o[k] !== undefined, `${k} ${f[k]} stood there before`);
  assert.ok(stripped > 0, 'the window held remnants to strip');
  assert.ok(kept > 500);
  // The Timber Watch fort -- NM-0's post in these woods -- is built the same.
  const fort = (r) => J(r, `chunkMgr.anchors.map(b => (b.propType || (b.isGovFortress ? 'GATE' : b.isTower ? 'MAST' : 'WALL')) +
    '@' + Math.round(b.x) + ',' + Math.round(b.y) + ',' + b.w + 'x' + b.h)`);
  const ff = fort(forest);
  assert.ok(ff.some((s) => s.startsWith('WATCHTOWER')) && ff.some((s) => s.startsWith('GATE')));
  assert.deepEqual(ff, fort(old));
});

test('?undercity=1 builds the walled city again', () => {
  const r = level2('?undercity=1');
  assert.ok(r(`authoredSolids.filter(b => b.isBlockBuilding).length`) > 50);
  assert.equal(r(`authoredSolids.filter(b => b.isGovFortress).length`), 2);
  assert.equal(r(`authoredSolids.filter(b => b.isGiantBarrier).length`), 2);
  assert.ok(r(`sealedSector !== null`));
  assert.equal(r(`layoutFor(2, 0, 0)`), 'CITY_DENSE');
});

test('the roads follow the ground instead of a trench, and the gate and the tower sites stand level', () => {
  const sample = (r) => J(r, `(() => {
    // A track (column 1) north of the old sector, over rolling ground and
    // past a granite bluff: its centre line, and the ground 600 either side of
    // it, every 100 along 4000 of its run.
    const line = [], off = [], shoulder = [];
    for (let y = -9000; y <= -5000; y += 100) {
      const x = woodTrailX(2, 1, y);
      line.push(groundElev(x, y));
      off.push((groundElev(x - 600, y) + groundElev(x + 600, y)) / 2);
      // The steepest step across the road and out along one shoulder.
      let steep = 0, prev = groundElev(x, y);
      for (let d = 20; d <= 460; d += 20) { const z = groundElev(x + d, y); steep = Math.max(steep, Math.abs(z - prev) / 20); prev = z; }
      shoulder.push(steep);
    }
    const g = L2_ARRIVAL_GROUND;
    const gate = [-1100, -400, 600, 1600, 2300].map(x => Math.abs(groundElev(x, 2560)));
    const towers = level2TowerSites().map(t => Math.abs(groundElev(t.x, t.y)));
    return { line, off, shoulder, gate, towers };
  })()`);
  const r = level2(''), o = level2('?l2terrain=0');
  const a = sample(r), b = sample(o);
  const mean = (v) => v.reduce((s, x) => s + x, 0) / v.length;
  // Old: the track is flattened to the floor wherever it goes.
  assert.ok(Math.max(...b.line.map(Math.abs)) < 2, 'the old track lies in its trench');
  // New: it rides the ground -- high where the ground is high -- and the
  // ground beside it is not chopped off at its edge.
  assert.ok(Math.max(...a.line) > 40, `the track climbs to ${Math.max(...a.line).toFixed(1)}`);
  assert.ok(mean(a.line.map(Math.abs)) > 15, `track level ${mean(a.line.map(Math.abs)).toFixed(1)}`);
  let agree = 0;
  for (let i = 0; i < a.line.length; i++) if (Math.sign(a.line[i]) === Math.sign(a.off[i]) || Math.abs(a.off[i]) < 5) agree++;
  assert.ok(agree / a.line.length > 0.8, `the track follows the ground (${agree}/${a.line.length})`);
  assert.ok(Math.max(...a.shoulder) < 0.75, `steepest across a road ${Math.max(...a.shoulder).toFixed(2)}`);
  // Level where something stands.
  for (const z of a.gate) assert.ok(z < 1, `gate ground ${z}`);
  for (const z of a.towers) assert.ok(z < 1, `tower site ground ${z}`);
});

test('the woods take no wanderers until the towers fall or the player is 2000 m out', () => {
  const roamers = `enemiesList.filter(e => cityOverworldRoamer(e)).length`;
  // Every way a wanderer comes in: the slow top-up, a kill's replacement and
  // the four exterior patrol posts.
  // The headless page has no p5 clock; the robot cooldown only needs one.
  const fill = (r) => r(`(() => { if (typeof millis !== 'function') globalThis.millis = () => 0;
    for (let i = 0; i < 14; i++) { frameCount++; spawnSingleEnemy(); }
    ensureCityRookiePatrols(); return ${roamers}; })()`);
  // Stand the player on open road (the outer region) near a point.
  const stand = (r, x0, y0) => J(r, `(() => { for (let i = 0; i < 64; i++) {
    const x = ${x0} + (i % 8 - 4) * 300, y = ${y0} - Math.floor(i / 8) * 300;
    if (inOuterRegion(x, y)) { player.x = x; player.y = y; frameCount++; return [x, y]; } } return null; })()`);
  const r = level2('');
  assert.equal(r(roamers), 0);
  assert.equal(r(`level2WoodsQuiet()`), true);
  // Out past the story ground, a few hundred metres north of the gate.
  const near = stand(r, 600, -3400);
  assert.ok(near, 'open road near the start');
  assert.ok(Math.hypot(near[0] - 600, near[1] - 2800) < 20000);
  assert.equal(fill(r), 0, 'no wanderers while the towers stand');
  // 2000 m out the road opens, and it stays open on the walk back.
  const far = stand(r, 600, 2800 - 20300);
  assert.ok(far, 'open road 2000 m out');
  const out = fill(r);
  assert.ok(out > 0, `wanderers 2000 m out: ${out}`);
  r(`player.x = ${near[0]}; player.y = ${near[1]}; frameCount++; 'ok'`);
  assert.equal(r(`level2WoodsQuiet()`), false);

  // A fresh entry: dropping the towers opens the road right by the start.
  const t = level2('');
  assert.ok(stand(t, 600, -3400));
  assert.equal(fill(t), 0);
  assert.equal(t(`sectorTowers().filter(b => b.hp > 0).length`), 2);
  t(`for (const b of sectorTowers()) b.hp = 0; 'ok'`);
  const freed = fill(t);
  assert.ok(freed > 0, `wanderers once the towers are down: ${freed}`);

  // The old walled Undercity keeps its old road.
  assert.equal(level2('?undercity=1')(`level2WoodsQuiet()`), false);
});
