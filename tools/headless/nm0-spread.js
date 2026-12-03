'use strict';
// Stick City's NM-0 ambush, run headless on the real level 1 map with a big
// escort: the old gate spawns and the spread ones side by side. Counts what
// the camera would have had to draw each frame, where NM-0 bodies arrive, how
// the fight drains, and what a frame of AI costs.
//   node tools/headless/nm0-spread.js [beat] [frames] [walk]
//     beat:   gate (default) | tower
//     frames: simulated frames (default 2400, 40 s)
//     walk:   1 to walk the player round a loop of streets (redraws the fronts)
//     NM0_PASSIVE=1 keeps the player's gun quiet; by default he shoots the
//     nearest hostile he can see, as a player would.
// Both games run in one process and take turns a frame at a time, so a phone
// that slows down as it heats up slows both of them down alike.
const { load } = require('./load.js');
const BEAT = process.argv[2] || 'gate', FRAMES = +(process.argv[3] || 2400), WALK = process.argv[4] === '1';
const SHOOT = !process.env.NM0_PASSIVE;
const LOOP = [[1200, 1200], [1200, -1200], [-1200, -1200], [-1200, 2400], [2400, 2400], [2400, 1200], [1200, 1200]];

function makeSim(search) {
  const clock = { ms: 0 };
  const timers = [];
  const h = load({ seed: 11, search, globals: {
    setTimeout: (fn, ms) => { timers.push({ at: clock.ms + (+ms || 0), fn }); return timers.length; },
  } });
  const r = (c) => h.run(c);
  r(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(1);
     width = 1280; height = 720; zoom = 0.66;
     // A street corner in the middle of the city.
     player.x = 1200; player.y = 1200; player.aimAngle = -HALF_PI;
     enemiesList.length = 0; corpses.length = 0; bullets.length = 0;
     for (let i = 0; i < 70; i++) spawnEscortSoldier({ x: player.x + (i % 10) * 40 - 180, y: player.y + 120 + Math.floor(i / 10) * 40 }, i % 4 ? 'M' : 'F', 'HOME');
     started = true; isDead = false; isWin = false; isPaused = false; killcamMode = false; doTick = true;
     var __drawn = 0, __shots = 0; actorShow = function () { __drawn++; };
     var __seeH = 0; const __ue = Character.prototype.updateEnemy;
     Character.prototype.updateEnemy = function () { const v = __ue.apply(this, arguments); if (!this.isFriendly && this.cachedCanSee) __seeH++; return v; };
     var __cam = () => { camX = player.x - (width / 2) / zoom; camY = player.y - (height / 2) / zoom;
       viewLeft = camX; viewRight = camX + width / zoom; viewTop = camY; viewBottom = camY + height / zoom; };
     __cam(); frameCount = 1;`);
  if (BEAT === 'gate') r(`triggerGateAmbush(5400, false)`);
  else r(`clearGateApproach();
     spawnNm0OpeningFlank(600, 4950, 4900, 8, 1, 1); spawnNm0OpeningFlank(-200, 4950, 4900, 9, 0, 1);
     for (let i = enemiesList.length - NM0_TOWER_INITIAL; i < enemiesList.length; i++) enemiesList[i].isAmbush = true;
     nm0AmbushActive = true; nm0AmbushKills = 300; window.ambushKillsTotal = 300;
     window.ambushSpawnsRemaining = 300 - NM0_TOWER_INITIAL; window.ambushOrigin = null; window.ambushFort = null;
     window.ambushKind = 'TOWER'; nm0SpreadOpening(NM0_TOWER_INITIAL);
     for (const e of enemiesList) if (!e.isFriendly) { e.state = 'CHASE'; e.loseSightTimer = 999; }`);
  const opening = JSON.parse(r(`JSON.stringify(enemiesList.filter(e => e.isAmbush).map(e => ({
     d: Math.round(Math.hypot(e.x - player.x, e.y - player.y)), seen: inView(e.x, e.y, 0) })))`));
  r(`enemiesList.forEach(e => { e.__seen = 1; })`);
  const per = { hostileSeen: [], allySeen: [], drawn: [], ms: [], fighting: [] };
  let errors = 0, firstErr = null, arrivals = 0, arrivalsSeen = 0, leg = 0, f = 0;
  function step() {
    clock.ms += 1000 / 60;
    for (let i = timers.length - 1; i >= 0; i--) if (timers[i].at <= clock.ms) {
      const t = timers.splice(i, 1)[0];
      try { t.fn(); } catch (e) { errors++; firstErr = firstErr || String(e.stack || e); }
    }
    if (WALK) {
      const [tx, ty] = LOOP[leg % LOOP.length];
      if (r(`(() => { const dx = ${tx} - player.x, dy = ${ty} - player.y, d = Math.hypot(dx, dy);
          if (d > 4) { player.x += dx / d * 3.2; player.y += dy / d * 3.2; return false; } return true; })()`)) leg++;
    }
    if (SHOOT) r(`(() => {
      let best = null, bd = 600 * 600;
      for (const e of enemiesList) {
        if (e.isFriendly || e.dead || !(e.hp > 0)) continue;
        const d = (e.x - player.x) ** 2 + (e.y - player.y) ** 2;
        if (d < bd && hasLOS(player.x, player.y, e.x, e.y)) { bd = d; best = e; }
      }
      if (player.fireTimer > 0) player.fireTimer--;
      if (best) { const a = Math.atan2(best.y - player.y, best.x - player.x); player.aimAngle = a; player.ammo = 30;
        if (!(player.fireTimer > 0)) { player.fire(a); __shots++; } }
    })()`);
    const t0 = process.hrtime.bigint();
    try {
      r(`frameCount++; deltaTime = 1000 / 60; doTick = true; player.hp = player.maxHp || 100; player.dead = false; isDead = false;
         __cam(); __drawn = 0; __seeH = 0; updateEntities(); updateBullets();`);
    } catch (e) { errors++; firstErr = firstErr || String(e.stack || e); }
    per.ms.push(Number(process.hrtime.bigint() - t0) / 1e6);
    const c = JSON.parse(r(`JSON.stringify({
      fresh: enemiesList.filter(e => !e.__seen && e.isAmbush).map(e => inView(e.x, e.y, 0)),
      h: enemiesList.filter(e => !e.isFriendly && e.hp > 0 && !e.dead && inView(e.x, e.y, 0)).length,
      a: enemiesList.filter(e => e.isFriendly && !e._reserve && e.hp > 0 && !e.dead && inView(e.x, e.y, 0)).length,
      d: __drawn, s: __seeH })`));
    r(`enemiesList.forEach(e => { e.__seen = 1; })`);
    for (const seen of c.fresh) { arrivals++; if (seen) arrivalsSeen++; }
    per.hostileSeen.push(c.h); per.allySeen.push(c.a); per.drawn.push(c.d); per.fighting.push(c.s);
    if (process.env.NM0_TRACE && f % 300 === 0) console.log(search || '(spread)', 'f' + f, JSON.stringify(c),
      r(`JSON.stringify({ left: nm0AmbushKills, nm0: nm0SpreadStats() })`));
    f++;
  }
  function result() {
    const end = JSON.parse(r(`JSON.stringify({ left: nm0AmbushKills, spawnsLeft: window.ambushSpawnsRemaining, active: nm0AmbushActive, playerShots: __shots,
       hostiles: enemiesList.filter(e => !e.isFriendly && e.hp > 0).length,
       allies: enemiesList.filter(e => e.isFriendly && !e._reserve && e.hp > 0).length,
       reserve: enemiesList.filter(e => e._reserve).length, corpses: corpses.length, nm0: nm0SpreadStats(),
       fronts: (nm0Fronts || []).map(f => ({ x: Math.round(f.x), y: Math.round(f.y), d: Math.round(Math.hypot(f.x - player.x, f.y - player.y)) })) })`));
    const stat = (a) => { const s = a.slice().sort((x, y) => x - y);
      return { avg: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1), p90: s[Math.floor(s.length * 0.9)], max: s[s.length - 1] }; };
    // The settled fight: the last two thirds of the run.
    const late = (a) => stat(a.slice(Math.floor(a.length / 3)));
    return { opening: { n: opening.length, inView: opening.filter(o => o.seen).length,
               minD: Math.min(...opening.map(o => o.d)), maxD: Math.max(...opening.map(o => o.d)) },
             arrivals, arrivalsSeen,
             settled: { drawn: late(per.drawn), hostileSeen: late(per.hostileSeen), allySeen: late(per.allySeen),
                        hostilesFighting: late(per.fighting), frameMs: late(per.ms) },
             whole: { drawn: stat(per.drawn), frameMs: stat(per.ms) },
             errors, firstErr: firstErr && firstErr.split('\n').slice(0, 4).join(' | '), end };
  }
  return { step, result };
}

console.log(`beat=${BEAT} frames=${FRAMES} walk=${WALK} playerShoots=${SHOOT}`);
const oldSim = makeSim('?nm0spread=0'), newSim = makeSim('');
for (let i = 0; i < FRAMES; i++) { oldSim.step(); newSim.step(); }
const before = oldSim.result(), after = newSim.result();
console.log('gate spawns (old):', JSON.stringify(before));
console.log('spread (new):     ', JSON.stringify(after));
let bad = 0;
if (after.errors) { console.log('FAIL: errors in the spread run'); bad++; }
if (after.opening.inView) { console.log('FAIL: opening bodies placed in view'); bad++; }
if (after.arrivalsSeen) { console.log('FAIL: reinforcements arrived in view'); bad++; }
if (!(after.settled.drawn.p90 < before.settled.drawn.p90)) { console.log('FAIL: no fewer figures on screen'); bad++; }
console.log(bad ? `${bad} check(s) failed` : 'all checks passed');
process.exitCode = bad ? 1 : 0;
