'use strict';
// Stick City's NM-0 ambush, spread through the city: run on the real level 1
// map, in the real game code, headless.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./tools/headless/load.js');

function game(search) {
  const g = load({ seed: 5, search });
  g.run(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(1);
    width = 1280; height = 720; zoom = 0.66; started = true; doTick = true;
    var __cam = () => { camX = player.x - (width / 2) / zoom; camY = player.y - (height / 2) / zoom;
      viewLeft = camX; viewRight = camX + width / zoom; viewTop = camY; viewBottom = camY + height / zoom; };`);
  return g;
}
// A clean field: the player on a street corner mid-city with `allies` armed
// escorts in formation behind them, and no fight on.
function fresh(g, allies = 0) {
  g.run(`enemiesList.length = 0; corpses.length = 0; bullets.length = 0;
    nm0AmbushActive = false; nm0AmbushKills = 0; window.ambushSpawnsRemaining = 0; window.ambushKillsTotal = 0;
    window.ambushOrigin = null; window.ambushFort = null; window.ambushKind = null;
    window.gateAmbushLevel = null; window.gateAmbushFortIds = []; window.gateOverworldSuspended = false;
    nm0ClearFronts(); _nm0NextFront = 0; _nm0NextPress = 0;
    player.x = 1200; player.y = 1200; player.aimAngle = -HALF_PI; __cam(); frameCount = 30;
    for (let i = 0; i < ${allies}; i++) spawnEscortSoldier({ x: player.x + (i % 6) * 40 - 100, y: player.y + 120 + Math.floor(i / 6) * 40 }, 'M', 'HOME');`);
}
// The city's own beat, as the tower cutscene stages it: twenty made at the
// south gate, then the spread.
function openAmbush(g) {
  return g.run(`spawnNm0OpeningFlank(600, 4950, 4900, 8, 1, 1); spawnNm0OpeningFlank(-200, 4950, 4900, 9, 0, 1);
    for (let i = enemiesList.length - NM0_TOWER_INITIAL; i < enemiesList.length; i++) enemiesList[i].isAmbush = true;
    nm0AmbushActive = true; nm0AmbushKills = 300; window.ambushSpawnsRemaining = 280; window.ambushKind = 'TOWER';
    nm0SpreadOpening(NM0_TOWER_INITIAL);`);
}
const bodies = (g) => JSON.parse(g.run(`JSON.stringify(enemiesList.filter(e => e.isAmbush).map(e => ({
  x: e.x, y: e.y, d: Math.hypot(e.x - player.x, e.y - player.y), seen: inView(e.x, e.y, 0),
  inside: insideSector(e.x, e.y, 100), open: nm0Clear(e.x, e.y, 30), front: e.nm0Front, press: !!e.nm0Press })))`));

const G = game('');

test('a Great Gate breach sends the garrison into the streets round the player, out of sight', () => {
  fresh(G, 0);
  G.run('triggerGateAmbush(5400, false)');
  const b = bodies(G);
  assert.equal(b.length, 20);
  const reach = G.run('nm0ViewReach()');
  for (const e of b) {
    assert.ok(!e.seen, 'not in view');
    assert.ok(e.inside, 'inside the walls');
    assert.ok(e.open, 'on open ground');
    assert.ok(e.d > reach + 200, `off screen whichever way the camera faces (${Math.round(e.d)})`);
    assert.ok(e.d < 4000, 'not left at the gate, 3700 away');
  }
  assert.equal(new Set(b.map((e) => e.front)).size, G.run('nm0Fronts.length'), 'on every front');
});

test('the tower ambush does the same, and its reinforcements arrive past a front', () => {
  fresh(G, 0);
  assert.equal(openAmbush(G), 20, 'all twenty moved out');
  for (let i = 0; i < 12; i++) G.run('spawnAmbushReinforcement()');
  const b = bodies(G);
  assert.equal(b.length, 32);
  for (const e of b) assert.ok(!e.seen && e.inside && e.open, JSON.stringify(e));
  const per = new Map();
  for (const e of b) per.set(e.front, (per.get(e.front) || 0) + 1);
  for (const n of per.values()) assert.ok(n >= 32 / per.size - 2, 'shared round the fronts');
});

test('only NM0_PRESS_MAX hunt the player; the rest hold their fronts, and walking up to one starts the fight', () => {
  fresh(G, 0);
  openAmbush(G);
  G.run('nm0FrontTick()');
  let b = bodies(G);
  assert.equal(b.filter((e) => e.press).length, G.run('NM0_PRESS_MAX'));
  // A holder stays out on its front...
  const holder = G.run('enemiesList.find(e => e.isAmbush && !e.nm0Press)');
  assert.equal(G.run('nm0HoldUpdate')(holder, 1), true);
  // ...until the player comes to it.
  G.run(`player.x = ${holder.x}; player.y = ${holder.y + 300}; __cam();`);
  assert.equal(G.run('nm0HoldUpdate')(holder, 1), false);
  assert.equal(holder.nm0Press, true);
});

test('six allies stay with the player; the rest go out as even fire teams', () => {
  fresh(G, 24);
  openAmbush(G);
  G.run('nm0FrontTick()');
  const s = JSON.parse(G.run('JSON.stringify(nm0SpreadStats())'));
  assert.equal(s.escort, 6);
  assert.equal(s.posted, 18);
  const teams = JSON.parse(G.run(`JSON.stringify(nm0Fronts.map((f, k) => enemiesList.filter(e => e.nm0Post === k).length))`));
  assert.ok(Math.max(...teams) - Math.min(...teams) <= 1, `even: ${teams}`);
  // A fire team's stations are off screen, across its street.
  const stands = JSON.parse(G.run(`JSON.stringify(enemiesList.filter(e => e.nm0Post !== undefined).map(e => nm0AllyStand(e))
    .map(p => ({ seen: inView(p.x, p.y, 0), open: nm0Clear(p.x, p.y, 20) })))`));
  assert.ok(stands.every((p) => !p.seen), 'stations out of view');
  assert.ok(stands.filter((p) => p.open).length >= stands.length - 2, 'stations on open street');
});

test('allies walk out corner to corner along the streets', () => {
  // On the same street: straight there.
  assert.deepEqual(JSON.parse(G.run('JSON.stringify(nm0StreetStep(1200, 1250, 2500, 1180))')), { x: 2500, y: 1180 });
  // From a north-south street to an east-west one: to the crossing first.
  assert.deepEqual(JSON.parse(G.run('JSON.stringify(nm0StreetStep(1210, 1700, 2500, 0))')), { x: 1200, y: 0 });
  // Between two parallel streets: to the nearest crossing.
  assert.deepEqual(JSON.parse(G.run('JSON.stringify(nm0StreetStep(1210, 1700, 2410, 300))')), { x: 1200, y: 1200 });
});

test('leaving the walls, or the fight ending, lets everyone go back to normal', () => {
  fresh(G, 12);
  openAmbush(G);
  G.run('nm0FrontTick()');
  assert.ok(G.run('nm0Fronts !== null'));
  G.run('nm0AmbushActive = false; frameCount = 60; nm0FrontTick()');
  assert.equal(G.run('nm0Fronts'), null);
  assert.equal(G.run('enemiesList.filter(e => e.nm0Post !== undefined || e.nm0Front !== undefined).length'), 0);
});

test('?nm0spread=0 keeps the old gate spawn, and other sectors never spread', () => {
  const old = game('?nm0spread=0');
  fresh(old, 0);
  openAmbush(old);
  for (const e of bodies(old)) assert.ok(Math.abs(e.y - 4950) < 120, 'at the south gate');
  fresh(G, 0);
  G.run('currentLevel = 2');
  try { assert.equal(G.run('nm0SpreadReady()'), false); }
  finally { G.run('currentLevel = 1'); }
});
