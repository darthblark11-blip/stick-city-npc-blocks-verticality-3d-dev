'use strict';
// Ballistic blood (game.js, BALLISTIC BLOOD): a hit's spray, a death spray's
// stream and an explosion death's bucket, run through the game's own particle
// loop on level 1. Reports, as JSON:
//  - drops: how many flew; landed: how many came down; marks: how many marks
//    their landings made (a drop that falls into standing liquid joins it);
//  - lost: drops gone without landing (must be 0 -- no blood disappears);
//  - burst: drops one explosion death threw; goreBaked: gore chunks baked into
//    the body layer; bodyLayer: whether that layer exists;
//  - randoms: p5/Math.random() draws made by the WOUND_BLOOD init and the
//    burst (must be 0: the wildlife and fatal-spray emitters rely on it).
//   HEADLESS_NATIVE=1 node tools/headless/blood-drops.js
const { load } = require('./load.js');
const h = load({ seed: 5 });
const r = (c) => h.run(c);
r(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(1);
   width = 1280; height = 720; zoom = 0.66; started = true; doTick = true;
   player.x = 1600; player.y = 1700; camX = 1100; camY = 1300;
   viewLeft = camX; viewRight = camX + 2000; viewTop = camY; viewBottom = camY + 1200;
   frameCount = 1; deltaTime = 1000 / 60; lastActiveUpdate = -99; updateActiveWorld();
   var __st = { landed: 0, lost: 0, marks: 0, goreBaked: 0 };
   { const land = bloodDropLand; bloodDropLand = function (p) { if (p.t !== 'GORE') __st.landed++; return land.apply(this, arguments); }; }
   { const push = bloodLandingPush; bloodLandingPush = function (x, y, col, ang, len, wid, neck, gs) { if (gs) __st.goreBaked++; else __st.marks++; return push.apply(this, arguments); }; }
   'ok'`);
// The draws the new emitters make from the shared random sequence.
r(`var __bv = new Character(1500, 1700, false, 'NORMAL'); 'ok'`);
const randoms = r(`(() => { let n = 0; const rnd = Math.random; Math.random = function () { n++; return rnd.apply(this, arguments); };
  try {
    const v = __bv;
    for (let i = 0; i < 20; i++) particles.push(newParticle(1500, 1700, color(90, 0, 0), 'WOUND_BLOOD', 2, 1, { isCorpse: true, fP: 0.5 }));
    spawnBloodBurst(v, 0.4, impactBloodColor(), 1);
  } finally { Math.random = rnd; }
  return n; })()`);
const burst = r(`particles.filter(p => p.drop && p.t === 'BLOOD').length`);
// A hit's spray, a bullet's, gore, an explosion death through explosionCorpse.
r(`{ const v = new Character(1600, 1760, false, 'NORMAL'); v.isMilitary = true;
     emit(1600, 1760, 15, color(90, 0, 0), "BLOOD", 0, 0, v); emit(1600, 1760, 8, color(108, 10, 16), "BLOOD", 18, 3, v);
     emit(1640, 1760, 40, color(90, 0, 0), "GORE", 0, 0, v);
     const w = new Character(1700, 1640, false, 'NORMAL'); w.isMilitary = true; corpses.push(explosionCorpse(w, -0.6)); }
   'ok'`);
// A gun kill's cone: struck at (1400, 1600), the shot flying along 0.5 rad.
r(`var __cv = new Character(1406, 1600, false, 'NORMAL'), __coneLand = [];
   { const land = bloodDropLand; bloodDropLand = function (p) { if (p.bloodOwner === __cv) __coneLand.push([p.x, p.y]); return land.apply(this, arguments); }; }
   registerBloodCone(__cv, 1400, 1600, 0.5, CEL_FIGURE_H * 0.62, 0.42, 1);
   emit(__cv.x, __cv.y, 40, color(90, 0, 0), "GORE", 0, 0, __cv); emit(1400, 1600, 50, color(90, 0, 0), "BLOOD", 18, 9, __cv);
   'ok'`);
const drops = r(`particles.filter(p => p.drop).length`);
for (let f = 2; f < 400; f++) r(`frameCount = ${f}; updateParticles();`);
const out = JSON.parse(r(`JSON.stringify({ left: particles.filter(p => p.drop).length, waiting: _bloodLandings.length,
  landed: __st.landed, marks: __st.marks, goreBaked: __st.goreBaked,
  bodyLayer: Object.keys(bloodChunks).some(k => isBodyLayer(k)), floorLayer: Object.keys(bloodChunks).some(k => !isBodyLayer(k)) })`));
out.drops = drops; out.burst = burst; out.randoms = randoms;
// Of the cone's pieces: how many came down within 0.7 rad of the shot's line,
// downrange of where it struck; how many behind it.
const cone = JSON.parse(r(`JSON.stringify(__coneLand)`));
let inCone = 0, behind = 0;
for (const [x, y] of cone) {
  const dx = x - 1400, dy = y - 1600, d = Math.hypot(dx, dy);
  const off = Math.abs(Math.atan2(Math.sin(Math.atan2(dy, dx) - 0.5), Math.cos(Math.atan2(dy, dx) - 0.5)));
  if (d > 2 && off <= 0.7) inCone++;
  if (dx * Math.cos(0.5) + dy * Math.sin(0.5) < -2) behind++;
}
out.coneLanded = cone.length; out.inCone = inCone; out.behindShot = behind;
out.lost = out.left;
console.log(JSON.stringify(out));
