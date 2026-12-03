// The ally reserve, on real escort soldiers, in the real game code.
const { load } = require('./load.js');
const h = load({ seed: 4 });
const r = (c) => h.run(c);
r(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; player.aimAngle = 0;
   doTick = true; zoom = 0.65; width = 1280; height = 720;
   viewLeft = -985; viewRight = 985; viewTop = -554; viewBottom = 554;
   enemiesList.length = 0;
   for (let i = 0; i < 60; i++) spawnEscortSoldier({ x: (i % 10) * 70 - 300, y: Math.floor(i / 10) * 90 - 200 }, i % 4 ? 'M' : 'F', 'HOME');
   for (let i = 0; i < 20; i++) { const h = new Character(800 + i * 30, -400, false, 'NORMAL'); enemiesList.push(h); }`);
const state = () => JSON.parse(r(`JSON.stringify({
   active: enemiesList.filter((e) => e.isFriendly && e.isMilitary && !e._reserve && e.hp > 0).length,
   reserve: enemiesList.filter((e) => e._reserve).length,
   escorts: countEscort(false) + countEscort(true),
   roster: liveMilitaryRoster().length,
   rosterAtPlayer: liveMilitaryRoster().filter((p) => p.x === player.x && p.y === player.y).length,
   hostiles: enemiesList.filter((e) => !e.isFriendly).length,
   parkedFar: enemiesList.filter((e) => e._reserve && Math.hypot(e.x - player.x, e.y - player.y) > 50000).length })`));
r('frameCount = 20; allyReserveTick();');
console.log('after one budget tick:', JSON.stringify(state()));
// Kill five active allies; the reserve tops the squad back up, one a tick, from off-screen.
r(`let k = 0; for (const e of enemiesList) if (e.isFriendly && !e._reserve && k < 5) { e.hp = 0; e.dead = true; k++; }`);
const entries = [];
for (let t = 1; t <= 6; t++) {
  const before = r('new Set(enemiesList.filter((e) => e._reserve))');
  r(`frameCount = ${20 + t * 20}; allyReserveTick();`);
  const came = r(`enemiesList.filter((e) => !e._reserve && e.isFriendly && e.isMilitary && e.hp > 0)`).filter((e) => before.has(e));
  for (const e of came) entries.push({ x: Math.round(e.x), y: Math.round(e.y), onScreen: r(`inView(${e.x}, ${e.y}, 0)`) });
}
console.log('after five fell and six ticks:', JSON.stringify(state()));
console.log('reinforcements came in at:', JSON.stringify(entries));
// Hold-perimeter order reaches a reserve: it comes back on the field.
r(`const rs = enemiesList.find((e) => e._reserve); rs.baseState = 'HOLD_PERIMETER'; rs.holdPos = { x: 0, y: 0 }; frameCount = 200; allyReserveTick();
   var __held = rs;`);
console.log('reserve ordered to hold: back on the field:', r('!__held._reserve'), 'near player:', r('Math.hypot(__held.x - player.x, __held.y - player.y) < 3000'));
console.log('allycap=0 means no reserve at all:', (() => { const h0 = load({ seed: 4, search: '?allycap=0' });
  h0.run(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; doTick = true; enemiesList.length = 0;
    for (let i = 0; i < 60; i++) spawnEscortSoldier({ x: i * 10, y: 0 }, 'M', 'HOME'); frameCount = 20; allyReserveTick();`);
  return h0.run('enemiesList.filter((e) => e._reserve).length') === 0; })());
