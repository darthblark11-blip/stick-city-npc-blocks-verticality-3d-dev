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
    isDead = false; isWin = false; isPaused = false; killcamMode = false; stealthPerceptionReset();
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

test('only NM0_PRESS_MAX are sent in; a holder notices the player only by seeing him', () => {
  fresh(G, 0);
  openAmbush(G);
  G.run('nm0FrontTick()');
  assert.equal(bodies(G).filter((e) => e.press).length, G.run('NM0_PRESS_MAX'));
  const r = JSON.parse(G.run(`JSON.stringify((() => {
    const h = enemiesList.find(e => e.isAmbush && !e.nm0Press), f = nm0Fronts[h.nm0Front];
    frameCount = 40 + (h.aiOffset || 0);               // its sight slice
    const out = { far: nm0HoldUpdate(h, 1) };
    // Close, but round a corner: it does not know he is there.
    let spot = null;
    for (let rr = 250; rr <= 600 && !spot; rr += 50) for (let k = 0; k < 24 && !spot; k++) {
      player.x = h.x + Math.cos(k * Math.PI / 12) * rr; player.y = h.y + Math.sin(k * Math.PI / 12) * rr;
      if (!shovelActorLOS(h, player)) spot = { x: player.x, y: player.y };
    }
    out.hiddenSpot = !!spot;
    if (spot) { player.x = spot.x; player.y = spot.y; out.hidden = nm0HoldUpdate(h, 1); out.hiddenPress = !!h.nm0Press; }
    // In plain view down its street: it has seen him.
    player.x = h.x - f.ux * 300; player.y = h.y - f.uy * 300;
    out.inSight = shovelActorLOS(h, player);
    out.seen = nm0HoldUpdate(h, 1); out.seenPress = !!h.nm0Press;
    return out; })())`));
  assert.equal(r.far, true, 'holds while the player is far off');
  assert.ok(r.hiddenSpot, 'found a hidden spot to test');
  assert.equal(r.hidden, true, 'still holding with the player close but out of sight');
  assert.equal(r.hiddenPress, false);
  assert.ok(r.inSight);
  assert.equal(r.seen, false, 'hands over to the ordinary AI once it sees him');
  assert.equal(r.seenPress, true);
});

test('NM-0 goes by what it hears: holders to nearby shooting, the men sent in after the player\'s shots', () => {
  fresh(G, 0);
  openAmbush(G);
  G.run('nm0FrontTick()');
  const r = JSON.parse(G.run(`JSON.stringify((() => {
    const holders = enemiesList.filter(e => e.isAmbush && !e.nm0Press);
    const near = holders[0], far = holders.find(e => Math.hypot(e.x - near.x, e.y - near.y) > 2500);
    const hunters = enemiesList.filter(e => e.isAmbush && e.nm0Press);
    const tick = () => { frameCount += 30 - (frameCount % 30); nm0FrontTick(); };
    // An ally's burst of fire 500 from one holder.
    const sx = near.x + 500, sy = near.y, before = hunters.map(e => [e.lastKnownX, e.lastKnownY]);
    nm0BattleNoise(sx, sy, NM0_HEAR_SHOT, false); tick();
    const out = { nearGoes: !!near.nm0Heard && !near.nm0Press, nearGoal: Math.round(Math.hypot(near.lastKnownX - sx, near.lastKnownY - sy)),
      farHolds: far ? !far.nm0Press && !far.nm0Heard : null,
      huntersIgnoreAlly: hunters.every((e, i) => e.lastKnownX === before[i][0] && e.lastKnownY === before[i][1]) };
    // The player opens fire somewhere new; hunters within NM0_PRESS_HEAR go there,
    // and the investigating holder, out of earshot of it, does not.
    player.x = 2400; player.y = 0; const px = player.x, py = player.y;
    const nearGoal = [near.lastKnownX, near.lastKnownY];
    nm0BattleNoise(px, py, NM0_HEAR_SHOT, true); tick();
    const inEar = hunters.filter(e => !e.cachedCanSee && Math.hypot(e.x - px, e.y - py) < NM0_PRESS_HEAR);
    out.inEar = inEar.length;
    out.huntersFollow = inEar.every(e => Math.hypot(e.lastKnownX - px, e.lastKnownY - py) < 200);
    out.investigatorStays = Math.hypot(near.x - px, near.y - py) < NM0_HEAR_SHOT ||
      near.lastKnownX === nearGoal[0] && near.lastKnownY === nearGoal[1];
    // Quiet for longer than a cold trail: the investigator goes back to its line.
    frameCount += NM0_COLD_FRAMES + 60; tick();
    out.backToLine = !near.nm0Heard && !near.nm0Press;
    return out; })())`));
  assert.equal(r.nearGoes, true, 'the holder by the shooting leaves its line to investigate, not to hunt');
  assert.ok(r.nearGoal < 200, `and goes to it (${r.nearGoal})`);
  assert.notEqual(r.farHolds, false, 'a holder out of earshot stays put');
  assert.equal(r.huntersIgnoreAlly, true, 'the men sent in keep after the player');
  assert.ok(r.inEar > 0);
  assert.equal(r.huntersFollow, true, 'and go to where he was last heard');
  assert.equal(r.investigatorStays, true, 'an investigator does not hunt the player across the city');
  assert.equal(r.backToLine, true, 'and returns to its line when the trail is cold');
});

test('a guard who spots the player is alerted alone; the rest hear the shooting; ?radio=1 still tells everyone', () => {
  for (const [g, radio] of [[G, false], [game('?radio=1'), true]]) {
    fresh(g, 0);
    const r = JSON.parse(g.run(`JSON.stringify((() => {
      const a = new Character(player.x + 400, player.y, false, 'NORMAL');
      const b = new Character(player.x - 2400, player.y + 1200, false, 'NORMAL');
      const c = new Character(player.x, player.y - 350, false, 'NORMAL');
      enemiesList.push(a, b, c);
      const ok = [a, b, c].every(e => stealthPerceptionActor(e));
      stealthAlert(a, player.x, player.y);
      stealthUpdateNoise(16.7); stealthUpdateEnemy(b, 1);
      const out = { ok, a: stealthPerceptionState(a).phase, b: stealthPerceptionState(b).phase };
      // The player opens fire: the guard within earshot turns to it.
      if (!${radio}) { stealthShotNoise(player); stealthUpdateEnemy(c, 1);
        const s = stealthPerceptionState(c); out.c = s.phase; out.cGoal = Math.round(Math.hypot(s.goalX - player.x, s.goalY - player.y)); }
      return out; })())`));
    assert.ok(r.ok, 'ordinary perceiving guards');
    assert.equal(r.a, 'ALERT', 'the spotter is alerted');
    assert.equal(r.b, radio ? 'ALERT' : 'PATROL', radio ? 'the radio reaches everyone' : 'nobody else is told');
    if (!radio) {
      assert.notEqual(r.c, 'PATROL', 'a guard who hears the shot reacts to it');
      assert.ok(r.cGoal < 30, 'toward where it came from');
    }
  }
});

test('the player\'s squad stays with him; the rest go out as even fire teams', () => {
  fresh(G, 24);
  openAmbush(G);
  G.run('nm0FrontTick()');
  const s = JSON.parse(G.run('JSON.stringify(nm0SpreadStats())'));
  const squad = G.run('playerSquadCap');
  assert.equal(squad, 4, 'the squad starts at four');
  assert.equal(s.escort, squad);
  assert.equal(s.posted, 24 - squad);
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

test('?nm0spread=0&nm0arrive=0 keeps the old gate spawn, and other sectors never spread', () => {
  const old = game('?nm0spread=0&nm0arrive=0');
  fresh(old, 0);
  openAmbush(old);
  for (const e of bodies(old)) assert.ok(Math.abs(e.y - 4950) < 120, 'at the south gate');
  fresh(G, 0);
  G.run('currentLevel = 2');
  try { assert.equal(G.run('nm0SpreadReady()'), false); }
  finally { G.run('currentLevel = 1'); }
});

test('spotted means eyes on the player: hearing alone never alerts; ?earalert=1 restores it', () => {
  for (const [g, ear] of [[G, false], [game('?earalert=1'), true]]) {
    fresh(g, 0);
    const r = JSON.parse(g.run(`JSON.stringify((() => {
      // A guard down the street: inside a shot's earshot (850), past sight
      // range (680), held there while the player keeps firing.
      const gx = player.x + 720, gy = player.y;
      const c = new Character(gx, gy, false, 'NORMAL');
      enemiesList.push(c);
      for (let i = 0; i < 30; i++) {
        stealthShotNoise(player); frameCount++; stealthUpdateEnemy(c, 1); stealthUpdateNoise(120);
        c.x = gx; c.y = gy;
      }
      const s = stealthPerceptionState(c);
      return { phase: s.phase, suspicion: +s.suspicion.toFixed(2), sees: !!s.visible, eyes: enemyEyesOnPlayer(c) };
    })())`));
    if (!ear) {
      assert.notEqual(r.phase, 'ALERT', 'heard, not seen: investigating, not alerted');
      assert.ok(r.suspicion <= 0.95);
      assert.equal(r.eyes, r.sees, 'eyes on him exactly when it sees him');
    } else assert.equal(r.phase, 'ALERT', '?earalert=1: enough noise alerts');
  }
});

test('a soldier hunting the player without sight of him is not spotting him', () => {
  fresh(G, 0);
  const r = JSON.parse(G.run(`JSON.stringify((() => {
    const e = new Character(player.x + 300, player.y, false, 'ARMORED_STANDARD');
    enemiesList.push(e);
    e.state = 'CHASE'; e.cachedTargetActor = player;
    e.cachedCanSee = false; const blind = enemyEyesOnPlayer(e);
    e.cachedCanSee = true; const seeing = enemyEyesOnPlayer(e);
    e.cachedTargetActor = null; const atAlly = enemyEyesOnPlayer(e);
    return { blind, seeing, atAlly };
  })())`));
  assert.deepEqual(r, { blind: false, seeing: true, atAlly: false });
});

test('level 2: the pistol women keep their senses through an NM-0 ambush; ?fpsenses=0 restores the old chase', () => {
  for (const search of ['', '?fpsenses=0']) {
    const g = load({ seed: 3, search });
    const r = JSON.parse(g.run(`JSON.stringify((() => {
      player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(2);
      width = 1280; height = 720; zoom = 0.66; started = true; doTick = true;
      isDead = false; isWin = false; isPaused = false; killcamMode = false; frameCount = 30;
      triggerGateAmbush(3000, false);                       // the Undercity's south wall comes down
      const women = enemiesList.filter(e => e.eType === 'FEMALE_PISTOL' && !e.isFriendly && e.hp > 0);
      const far = women.filter(e => Math.hypot(e.x - player.x, e.y - player.y) > 1500);
      for (const e of far) { e.lastKnownX = undefined; e.lastKnownY = undefined; }
      for (let f = 0; f < 40; f++) { frameCount++; for (const e of far) e.updateEnemy(); }
      return { ambush: nm0AmbushActive, women: women.length, far: far.length,
        chasing: women.filter(e => e.state === 'CHASE').length,
        perceiving: women.filter(e => stealthPerceptionActor(e)).length,
        farKnowPlayer: far.filter(e => Number.isFinite(e.lastKnownX) &&
          Math.hypot(e.lastKnownX - player.x, e.lastKnownY - player.y) < 50).length };
    })())`));
    assert.equal(r.ambush, true, 'an ambush is on');
    assert.ok(r.women > 10 && r.far > 5, JSON.stringify(r));
    if (!search) {
      assert.equal(r.perceiving, r.women, 'every one of them still perceives');
      assert.ok(r.chasing < r.women / 4, `not ordered into the chase (${r.chasing}/${r.women})`);
      assert.equal(r.farKnowPlayer, 0, 'none far off is handed his position');
    } else {
      assert.equal(r.perceiving, 0, '?fpsenses=0: the ambush owns them, as before');
      assert.ok(r.chasing > r.women / 2);
    }
  }
});
