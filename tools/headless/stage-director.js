'use strict';
// The stage director, headless on a real level: the same encounter with the
// director off (?stage=0) and on, in lockstep. Counts the hostiles and allies
// the camera has in view each frame, how the fight drains, and frame cost.
//   node tools/headless/stage-director.js [scenario] [frames] [allies] [level]
//     scenario: swarm (default) -- a mob of soldiers sent at the player from
//               one side, the way most encounters arrive
//               ring  -- the same mob spawned all round, some on screen
//               gate  -- Stick City's Great Gate ambush (level 1 only)
//               muster -- an NM-0 ambush whose muster point is 500 ahead of
//               the player, reinforcing every 40 frames (fort/outpost style)
//   STAGE_CMP=?nm0arrive=0 compares against that instead of ?stage=0.
//     frames:   simulated frames (default 2400, 40 s)
//     allies:   armed escorts with the player (default 20)
//     level:    1 (default), 2, ...
//   STAGE_TRACE=1 prints a line every 300 frames.
const { load } = require('./load.js');
const SCEN = process.argv[2] || 'swarm', FRAMES = +(process.argv[3] || 2400);
const ALLIES = +(process.argv[4] || 20), LEVEL = +(process.argv[5] || 1);
const MOB = +(process.env.STAGE_MOB || 36);

function makeSim(search) {
  const clock = { ms: 0 }, timers = [];
  const h = load({ seed: 11, search, globals: {
    setTimeout: (fn, ms) => { timers.push({ at: clock.ms + (+ms || 0), fn }); return timers.length; },
  } });
  const r = (c) => h.run(c);
  r(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(${LEVEL});
     width = 1280; height = 720; zoom = 0.66;
     if (${LEVEL} === 1) { player.x = 1200; player.y = 1200; }
     // Headless nobody watches an intro cutscene to its end.
     inFarmCutscene = false; if (typeof inTownCutscene !== "undefined") inTownCutscene = false;
     player.aimAngle = -HALF_PI;
     enemiesList.length = 0; corpses.length = 0; bullets.length = 0;
     for (let i = 0; i < ${ALLIES}; i++) spawnEscortSoldier({ x: player.x + (i % 10) * 40 - 180, y: player.y + 120 + Math.floor(i / 10) * 40 }, i % 4 ? 'M' : 'F', 'HOME');
     started = true; isDead = false; isWin = false; isPaused = false; killcamMode = false; doTick = true; actorShow = function () {};
     var __cam = () => { camX = player.x - (width / 2) / zoom; camY = player.y - (height / 2) / zoom;
       viewLeft = camX; viewRight = camX + width / zoom; viewTop = camY; viewBottom = camY + height / zoom; };
     __cam(); frameCount = 1;
     var __mob = (cx, cy, n, spread) => { let made = 0;
       for (let k = 0; k < n * 20 && made < n; k++) {
         const a = Math.random() * Math.PI * 2, rr = Math.random() * spread;
         const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
         const e = new Character(x, y, false, made % 4 ? 'NORMAL' : 'FEMALE_PISTOL');
         if (e.checkCol(x, y)) continue;
         e.state = 'CHASE'; e.loseSightTimer = 3500; e.lastKnownX = player.x; e.lastKnownY = player.y;
         e.isAmbush = false; enemiesList.push(e); made++;
       } return made; };`);
  if (SCEN === 'gate') r(`triggerGateAmbush(5400, false)`);
  else if (SCEN === 'muster') r(`nm0AmbushActive = true; nm0AmbushKills = 200; window.ambushKillsTotal = 200;
     window.ambushSpawnsRemaining = 200; window.ambushKind = 'FORT';
     window.ambushOrigin = { x: player.x, y: player.y - 500, aerY: player.y - 560, flank: 120, jitter: 90 };
     for (let i = 0; i < 12; i++) spawnAmbushReinforcement();`);
  else if (SCEN === 'ring') r(`for (let k = 0; k < 6; k++) __mob(player.x + Math.cos(k) * 650, player.y + Math.sin(k) * 500, ${MOB} / 6, 160);`);
  else r(`__mob(player.x, player.y + 1100, ${MOB}, 260);`);
  // Let the director meet the cast the encounter made (its first frames
  // belong to the level), as the game would.
  const per = { h: [], a: [], ms: [] };
  r(`enemiesList.forEach(e => { e.__seen = 1; })`);
  let arrivals = 0, arrivalsSeen = 0, gaps = [];
  let errors = 0, firstErr = null, f = 0;
  function step() {
    clock.ms += 1000 / 60;
    for (let i = timers.length - 1; i >= 0; i--) if (timers[i].at <= clock.ms) {
      const t = timers.splice(i, 1)[0];
      try { t.fn(); } catch (e) { errors++; firstErr = firstErr || String(e.stack || e); }
    }
    r(`(() => {
      let best = null, bd = 600 * 600;
      for (const e of enemiesList) {
        if (e.isFriendly || e.dead || !(e.hp > 0) || !inView(e.x, e.y, 0)) continue;
        const d = (e.x - player.x) ** 2 + (e.y - player.y) ** 2;
        if (d < bd && hasLOS(player.x, player.y, e.x, e.y)) { bd = d; best = e; }
      }
      if (player.fireTimer > 0) player.fireTimer--;
      if (best) { const a = Math.atan2(best.y - player.y, best.x - player.x); player.aimAngle = a; player.ammo = 30;
        if (!(player.fireTimer > 0)) player.fire(a); }
    })()`);
    if (SCEN === 'muster' && f % 40 === 0) r(`spawnAmbushReinforcement(); spawnAmbushReinforcement();`);
    const fresh = JSON.parse(r(`JSON.stringify((() => { const out = [], old = enemiesList.filter(e => e.__seen && !e.isFriendly && e.hp > 0);
      for (const e of enemiesList) if (!e.__seen) { e.__seen = 1; if (e.isFriendly) continue;
        let near = Infinity; for (const o of old) near = Math.min(near, Math.hypot(o.x - e.x, o.y - e.y));
        out.push({ seen: inView(e.x, e.y, 0), near }); old.push(e); }
      return out; })())`));
    for (const a of fresh) { arrivals++; if (a.seen) arrivalsSeen++; gaps.push(a.near); }
    const t0 = process.hrtime.bigint();
    try {
      r(`frameCount++; deltaTime = 1000 / 60; doTick = true; player.hp = player.maxHp || 100; player.dead = false; isDead = false;
         __cam(); updateEntities(); updateBullets();`);
    } catch (e) { errors++; firstErr = firstErr || String(e.stack || e); }
    per.ms.push(Number(process.hrtime.bigint() - t0) / 1e6);
    const c = JSON.parse(r(`JSON.stringify({
      h: enemiesList.filter(e => !e.isFriendly && !e.isNeutral && e.hp > 0 && !e.dead && inView(e.x, e.y, 0)).length,
      a: enemiesList.filter(e => e.isFriendly && !e._reserve && e.hp > 0 && !e.dead && inView(e.x, e.y, 0)).length })`));
    per.h.push(c.h); per.a.push(c.a);
    if (process.env.STAGE_TRACE && f % 300 === 0) console.log(search || '(stage)', 'f' + f, JSON.stringify(c), r('JSON.stringify(stageStats())'));
    f++;
  }
  function result() {
    const end = JSON.parse(r(`JSON.stringify({
       hostiles: enemiesList.filter(e => !e.isFriendly && !e.isNeutral && e.hp > 0 && !e.dead).length,
       allies: enemiesList.filter(e => e.isFriendly && e.hp > 0 && !e.dead).length, stage: stageStats() })`));
    const stat = (a) => { const s = a.slice().sort((x, y) => x - y);
      return { avg: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1), p90: s[Math.floor(s.length * 0.9)], max: s[s.length - 1] }; };
    const late = (a) => stat(a.slice(600));
    const gs = gaps.slice().sort((x, y) => x - y);
    return { arrivals, arrivalsSeen, arrivalNearest: { p10: Math.round(gs[Math.floor(gs.length * .1)] || 0), median: Math.round(gs[Math.floor(gs.length / 2)] || 0) },
             settledHostileInView: late(per.h), hostileInView: stat(per.h), allyInView: stat(per.a), frameMs: stat(per.ms), errors,
             firstErr: firstErr && firstErr.split("\n").slice(0, 14).join(' | '), end };
  }
  return { step, result };
}

console.log(`scenario=${SCEN} frames=${FRAMES} allies=${ALLIES} level=${LEVEL}`);
const oldSim = makeSim(process.env.STAGE_CMP || '?stage=0'), newSim = makeSim('');
for (let i = 0; i < FRAMES; i++) { oldSim.step(); newSim.step(); }
const before = oldSim.result(), after = newSim.result();
console.log((process.env.STAGE_CMP || '?stage=0') + ':', JSON.stringify(before));
console.log('current:', JSON.stringify(after));
let bad = 0;
if (after.errors) { console.log('FAIL: errors with the director on'); bad++; }
if (after.end.stage && after.settledHostileInView.p90 > after.end.stage.cap + 2) { console.log('FAIL: more than the cast on screen'); bad++; }
console.log(bad ? `${bad} check(s) failed` : 'all checks passed');
process.exitCode = bad ? 1 : 0;
