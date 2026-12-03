'use strict';
// The stage director: a cast budget for the screen, the wings waiting off it,
// spawn staging, and the player's squad with its outriders. Real level 1 map,
// real game code, headless.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./tools/headless/load.js');

function game(search) {
  const g = load({ seed: 5, search });
  g.run(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(1);
    width = 1280; height = 720; zoom = 0.66; started = true; doTick = true; actorShow = function () {};
    var __cam = () => { camX = player.x - (width / 2) / zoom; camY = player.y - (height / 2) / zoom;
      viewLeft = camX; viewRight = camX + width / zoom; viewTop = camY; viewBottom = camY + height / zoom; };
    // A hostile soldier after the player at (x, y), on open ground near it.
    var __foe = (x, y) => { for (let k = 0; k < 80; k++) {
        const a = k * 2.4, r = k * 9, px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
        const e = new Character(px, py, false, 'NORMAL');
        if (e.checkCol(px, py)) continue;
        e.state = 'CHASE'; e.loseSightTimer = 3500; e.lastKnownX = player.x; e.lastKnownY = player.y;
        enemiesList.push(e); return e; } return null; };`);
  return g;
}
function fresh(g, allies = 0) {
  g.run(`enemiesList.length = 0; corpses.length = 0; bullets.length = 0;
    isDead = false; isWin = false; isPaused = false; killcamMode = false; stealthPerceptionReset();
    nm0AmbushActive = false; nm0ClearFronts(); window.gateAmbushLevel = null;
    player.x = 1200; player.y = 1200; player.aimAngle = -HALF_PI; __cam(); frameCount = 30; playerSquadCap = 4;
    for (let i = 0; i < ${allies}; i++) spawnEscortSoldier({ x: player.x + (i % 6) * 40 - 100, y: player.y + 120 + Math.floor(i / 6) * 40 }, 'M', 'HOME');
    _stage.level = -1; stageTick(); frameCount += STAGE_SETTLE + 5; stageTick();`);
}
// Run the director's plan now.
const plan = (g) => g.run(`frameCount += STAGE_TICK; stageTick(); JSON.stringify(stageStats())`);

const G = game('');

test('only STAGE_CAP hostiles are let onto the screen; the rest wait round its edge, spread out', () => {
  fresh(G);
  // Twenty after the player from one side, all off screen.
  G.run(`for (let i = 0; i < 20; i++) __foe(player.x - 300 + i * 30, player.y + 1300);`);
  const st = JSON.parse(plan(G));
  assert.equal(st.combatants, 20);
  assert.ok(st.passes <= G.run('STAGE_CAP'));
  assert.equal(st.passes + st.wings, 20);
  const marks = JSON.parse(G.run(`JSON.stringify([..._stage.wings.values()].map(w => stageRingPoint(w.a, w.out)))`));
  for (const m of marks) assert.ok(!G.run(`inView(${m.x}, ${m.y}, 60)`), 'a wing waits off screen');
  let near = Infinity;
  for (let i = 0; i < marks.length; i++) for (let j = i + 1; j < marks.length; j++)
    near = Math.min(near, Math.hypot(marks[i].x - marks[j].x, marks[i].y - marks[j].y));
  assert.ok(near > 80, `and the wings are spread along it, not bunched (${Math.round(near)})`);
});

test('an off-screen entrance at a time; a body already on screen gets a pass first', () => {
  fresh(G);
  G.run(`for (let i = 0; i < 12; i++) __foe(player.x + 1500, player.y - 400 + i * 60);`);
  const a = JSON.parse(plan(G));
  assert.equal(a.passes, 1, 'one entrance per STAGE_ENTRANCE_MS');
  G.run(`var __in = __foe(player.x + 150, player.y + 60);`);
  plan(G);
  assert.equal(G.run('_stage.passes.has(__in)'), true, 'on screen already: in now');
  assert.equal(G.run('_stage.wings.has(__in)'), false);
});

test('a wing walks round the outside of the screen, never across it', () => {
  fresh(G);
  const r = JSON.parse(G.run(`JSON.stringify((() => {
    stageRect();
    const e = { x: player.x - 1300, y: player.y, checkCol: () => false };
    const goal = stageRingPoint(0, STAGE_WING_OUT);           // the far side
    let crossed = 0, steps = 0;
    while (Math.hypot(goal.x - e.x, goal.y - e.y) > 30 && steps < 4000) {
      const w = stageWaypoint(e, goal.x, goal.y), d = Math.hypot(w.x - e.x, w.y - e.y), v = Math.min(4, d);
      e.x += (w.x - e.x) / d * v; e.y += (w.y - e.y) / d * v; steps++;
      if (inView(e.x, e.y, 0)) crossed++;
    }
    return { crossed, steps, arrived: steps < 4000 }; })())`));
  assert.equal(r.arrived, true);
  assert.equal(r.crossed, 0, 'never in view on the way round');
});

test('a wing holds off screen and does not shoot the player; picked on by an ally out there, it fights him', () => {
  fresh(G);
  G.run(`for (let i = 0; i < 24; i++) __foe(player.x - 400 + i * 35, player.y + 1300);`);
  plan(G);
  const r = JSON.parse(G.run(`JSON.stringify((() => {
    const shots = new Map(), fire = Character.prototype.fire;
    Character.prototype.fire = function () { shots.set(this, (shots.get(this) || 0) + 1); return fire.apply(this, arguments); };
    const foes = enemiesList.filter(e => !e.isFriendly);
    let wingFrames = 0, wingInView = 0, wingShots = 0;
    for (let f = 0; f < 400; f++) {
      frameCount++; deltaTime = 1000 / 60; __cam(); stageTick();
      const wings = new Set(_stage.wings.keys());
      for (const e of foes) { const before = shots.get(e) || 0; e.updateEnemy();
        if (wings.has(e)) { wingFrames++; if (f > 240 && inView(e.x, e.y, 0)) wingInView++; wingShots += (shots.get(e) || 0) - before; } }
    }
    Character.prototype.fire = fire;
    const w = [..._stage.wings.keys()][0];
    const out = { wings: _stage.wings.size, passes: _stage.passes.size, wingFrames, wingInView, wingShots };
    const a = spawnEscortSoldier({ x: w.x + 250, y: w.y }, 'M', 'HOME');
    w.aggroTarget = a; w.aggroTimer = 240;
    out.handled = stageHoldHostile(w, 1);
    return out; })())`));
  assert.equal(r.passes, G.run('STAGE_CAP'));
  assert.equal(r.wings, 24 - r.passes, 'the rest are still waiting');
  assert.ok(r.wingFrames > 1000);
  assert.equal(r.wingInView, 0, 'waiting off screen');
  assert.equal(r.wingShots, 0, 'never fires at the player from there');
  assert.equal(r.handled, false, 'an ally off screen picking a fight with it gets one');
});

test('spawn staging: a hostile made on screen while the stage is full is moved off it before it is drawn', () => {
  fresh(G);
  G.run(`for (let i = 0; i < STAGE_CAP; i++) __foe(player.x - 250 + i * 90, player.y - 150);`);
  G.run(`stageNewcomers();`);
  const r = JSON.parse(G.run(`JSON.stringify((() => {
    const e = __foe(player.x + 220, player.y + 120), from = { x: e.x, y: e.y };
    stageNewcomers();
    const moved = { inView: inView(e.x, e.y, 0), d: Math.hypot(e.x - from.x, e.y - from.y) };
    // Room on the stage: a newcomer stays where it was made.
    enemiesList.splice(0, STAGE_CAP + 1);
    const f2 = __foe(player.x - 120, player.y + 120), at = { x: f2.x, y: f2.y };
    stageNewcomers();
    return { moved, kept: f2.x === at.x && f2.y === at.y, relocated: _stage.stats.relocated }; })())`));
  assert.equal(r.moved.inView, false, 'moved off screen');
  assert.ok(r.moved.d > 100);
  assert.equal(r.kept, true, 'room on the stage: left alone');
  assert.equal(r.relocated, 1);
});

test('the player leads four; the rest are outriders standing off screen; orders go to the squad', () => {
  fresh(G, 10);
  const st = JSON.parse(plan(G));
  assert.equal(st.squad, 4);
  assert.equal(st.outriders, 6);
  const r = JSON.parse(G.run(`JSON.stringify((() => {
    const allies = enemiesList.filter(e => e.isFriendly);
    issueSquadCommand('HOLD');
    const held = allies.filter(e => e.baseState === 'HOLD_PERIMETER');
    const stands = allies.filter(e => e.outrider).map(e => stageOutriderStand(e));
    return { held: held.length, heldAreSquad: held.every(e => e.squadMember),
      standsOff: stands.every(p => p && !inView(p.x, p.y, 20)) }; })())`));
  assert.equal(r.held, 4, 'HOLD reached the four in the squad');
  assert.equal(r.heldAreSquad, true);
  assert.equal(r.standsOff, true, 'outriders stand just off screen');
});

test('the squad grows with raisePlayerSquadCap and is saved; Stick City\'s escort is the squad', () => {
  fresh(G, 10);
  plan(G);
  const r = JSON.parse(G.run(`JSON.stringify((() => {
    const out = { escort4: nm0Escort() };
    out.cap = raisePlayerSquadCap(1);
    frameCount += STAGE_TICK; stageTick();
    out.squad = enemiesList.filter(e => e.squadMember).length;
    out.escort5 = nm0Escort();
    let saved = null; const set = localStorage.setItem;
    localStorage.setItem = (k, v) => { if (!saved && /playerSquadCap/.test(v)) saved = v; return set.call(localStorage, k, v); };
    try { saveGame(); } catch (e) {} localStorage.setItem = set;
    out.saved = !!saved && JSON.parse(saved).playerSquadCap;
    return out; })())`));
  assert.equal(r.escort4, 4);
  assert.equal(r.cap, 5);
  assert.equal(r.squad, 5);
  assert.equal(r.escort5, 5);
  assert.equal(r.saved, 5);
});

test('?stage=0: no director, no outriders -- the old fight', () => {
  const g = game('?stage=0');
  fresh(g, 8);
  g.run(`for (let i = 0; i < 12; i++) __foe(player.x - 200 + i * 40, player.y + 1300);`);
  const st = JSON.parse(plan(g));
  assert.equal(st.active, false);
  assert.equal(st.wings, 0);
  assert.equal(g.run('enemiesList.filter(e => e.outrider).length'), 0);
  assert.equal(g.run('nm0Escort()'), 6);
});

test('NM-0 arrivals: a muster ahead of the player sends its wave in off screen, spread, and not ahead of him', () => {
  fresh(G);
  const r = JSON.parse(G.run(`JSON.stringify((() => {
    _nm0Arrivals.length = 0;
    nm0AmbushActive = true; window.ambushSpawnsRemaining = 40; window.ambushKind = 'FORT';
    player.aimAngle = -HALF_PI; player.isMoving = false;
    window.ambushOrigin = { x: player.x, y: player.y - 500, aerY: player.y - 560, flank: 120, jitter: 90 };
    const before = enemiesList.length;
    for (let i = 0; i < 16; i++) spawnAmbushReinforcement();
    const made = enemiesList.slice(before);
    let near = Infinity;
    for (let i = 0; i < made.length; i++) for (let j = i + 1; j < made.length; j++)
      near = Math.min(near, Math.hypot(made[i].x - made[j].x, made[i].y - made[j].y));
    const out = { n: made.length, inView: made.filter(e => inView(e.x, e.y, 0)).length,
      ahead: made.filter(e => nm0ArriveAhead(e.x, e.y, [player.aimAngle])).length, near: Math.round(near),
      sides: new Set(made.map(e => Math.floor((Math.atan2(e.y - player.y, e.x - player.x) + Math.PI) / (Math.PI / 4)))).size };
    nm0AmbushActive = false; window.ambushOrigin = null;
    return out; })())`));
  assert.equal(r.n, 16);
  assert.equal(r.inView, 0, 'none made in view');
  assert.equal(r.ahead, 0, 'none made ahead of him');
  assert.ok(r.near >= 160, `no knot: nearest two ${r.near} apart`);
  assert.ok(r.sides >= 3, `from several directions (${r.sides})`);
});

test('?nm0arrive=0 keeps the old muster points', () => {
  const g = game('?nm0arrive=0');
  fresh(g);
  const ahead = g.run(`(() => { nm0AmbushActive = true; window.ambushSpawnsRemaining = 10;
    window.ambushOrigin = { x: player.x, y: player.y - 500, aerY: player.y - 560, flank: 120, jitter: 90 };
    const before = enemiesList.length; for (let i = 0; i < 6; i++) spawnAmbushReinforcement();
    const n = enemiesList.slice(before).filter(e => Math.abs(e.y - (player.y - 500)) < 120).length;
    nm0AmbushActive = false; window.ambushOrigin = null; return n; })()`);
  assert.equal(ahead, 6);
});

test('proximity: run from your attackers into new ones and the new ones attack, the old ones leave the screen', () => {
  fresh(G);
  const r = JSON.parse(G.run(`JSON.stringify((() => {
    // Six on the player, holding every pass.
    const old = []; for (let i = 0; i < STAGE_CAP; i++) old.push(__foe(player.x - 250 + i * 90, player.y - 180));
    frameCount += STAGE_TICK; stageTick();
    const before = old.filter(e => _stage.passes.has(e)).length;
    // He runs 1500 east, into six more.
    player.x += 1500; __cam();
    const fresh = []; for (let i = 0; i < STAGE_CAP; i++) fresh.push(__foe(player.x - 250 + i * 90, player.y + 180));
    for (let k = 0; k < 4; k++) { frameCount += STAGE_TICK; _stage.clock += 2000; stageTick(); }
    const out = { before, freshPass: fresh.filter(e => _stage.passes.has(e)).length,
      oldPass: old.filter(e => _stage.passes.has(e)).length, oldWing: old.filter(e => _stage.wings.has(e)).length };
    // And the old ones head off screen rather than back in.
    for (let f = 0; f < 240; f++) { frameCount++; deltaTime = 1000 / 60; __cam(); stageTick(); for (const e of old) e.updateEnemy(); }
    out.oldInView = old.filter(e => inView(e.x, e.y, 0)).length;
    return out; })())`));
  assert.equal(r.before, G.run('STAGE_CAP'));
  assert.equal(r.freshPass, G.run('STAGE_CAP'), 'the ones he ran into hold the passes');
  assert.equal(r.oldPass, 0, 'the ones he ran from gave theirs up');
  assert.ok(r.oldWing > 0, 'and wait off screen as wings');
  assert.equal(r.oldInView, 0, 'none of them in view');
});

test('proximity: a newcomer only a little nearer does not take a pass (no flicker)', () => {
  fresh(G);
  const r = JSON.parse(G.run(`JSON.stringify((() => {
    const held = []; for (let i = 0; i < STAGE_CAP; i++) held.push(__foe(player.x - 250 + i * 90, player.y - 300));
    frameCount += STAGE_TICK; _stage.clock += 2000; stageTick();
    const d = Math.min(...held.map(e => Math.hypot(e.x - player.x, e.y - player.y)));
    // A seventh, about 100 nearer than the farthest holder: not enough.
    const far = Math.max(...held.map(e => Math.hypot(e.x - player.x, e.y - player.y)));
    const n = __foe(player.x, player.y + far - 100);
    frameCount += STAGE_TICK; _stage.clock += 2000; stageTick();
    return { held: held.filter(e => _stage.passes.has(e)).length, newcomer: _stage.passes.has(n), d: Math.round(d) }; })())`));
  assert.equal(r.held, G.run('STAGE_CAP'));
  assert.equal(r.newcomer, false);
});

test('the eight shooters are the eight nearest', () => {
  fresh(G);
  const r = JSON.parse(G.run(`JSON.stringify((() => {
    const all = []; for (let i = 0; i < 12; i++) all.push(__foe(player.x + 120 + i * 25, player.y + (i % 2 ? 60 : -60)));
    for (const e of all) { e.cachedCanSee = true; e.cachedTargetActor = player; e.ammo = 30; }
    frameCount++; doTick = true; deltaTime = 1000 / 60; resetHostileFrontline();
    const ok = all.map(e => hostileFrontlineFireAllowed(e, player));
    const byDist = all.slice().sort((a, b) => Math.hypot(a.x - player.x, a.y - player.y) - Math.hypot(b.x - player.x, b.y - player.y));
    return { n: ok.filter(Boolean).length, nearestAllowed: byDist.slice(0, 8).filter(e => _hostileFrontline.allowed.has(e)).length,
      eligible: all.filter(e => hostileFrontlineEligible(e)).length, ctx: !!combatStanceContext() }; })())`));
  assert.ok(r.ctx, 'combat context');
  assert.ok(r.eligible >= 9, `eligible ${r.eligible}`);
  assert.equal(r.n, Math.min(8, r.eligible));
  assert.equal(r.nearestAllowed, Math.min(8, r.eligible), 'and they are the nearest');
});
