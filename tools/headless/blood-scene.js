'use strict';
// The game's own blood code (spawnSplatter, stampImpactBlood, the pools in
// updateBloodPools, wall splashes and their drips) on level 1, with real
// canvases behind the blood chunks and the view, saved as a PNG. Runs the
// current build, or any game.js / player3d-refinement.js pair given:
//   HEADLESS_NATIVE=1 node tools/headless/blood-scene.js out.png [game.js] [player3d-refinement.js]
// Needs @napi-rs/canvas resolvable (NODE_PATH) -- it is not a game dependency.
const fs = require('fs'), path = require('path');
const { createCanvas } = require('@napi-rs/canvas');
const { load, stub } = require('./load.js');
const ROOT = path.resolve(__dirname, '..', '..');
const OUT = process.argv[2] || 'blood-scene.png';
const sources = {};
if (process.argv[3]) sources['game.js'] = fs.readFileSync(process.argv[3], 'utf8');
if (process.argv[4]) sources['player3d-refinement.js'] = fs.readFileSync(process.argv[4], 'utf8');

const W = 920, H = 560, ZOOM = +(process.env.ZOOM || 1), CX = +(process.env.CX || 1760), CY = +(process.env.CY || 1730);
const view = createCanvas(W, H), vctx = view.getContext('2d');
let errors = 0, firstErr = null;
const css = (c) => {
  const l = c && c.levels ? c.levels : Array.isArray(c) ? c : [c, c, c, 255];
  return `rgba(${l[0] | 0},${l[1] | 0},${l[2] | 0},${((l[3] === undefined ? 255 : l[3]) / 255).toFixed(3)})`;
};
// The few p5.Graphics calls the blood code makes, on a real canvas.
function graphics(w, h) {
  const cv = createCanvas(Math.max(1, w | 0), Math.max(1, h | 0)), ctx = cv.getContext('2d');
  let fillOn = true;
  return {
    canvas: cv, drawingContext: ctx, get width() { return cv.width; }, get height() { return cv.height; },
    pixelDensity() {}, noStroke() {}, remove() {}, clear() { ctx.clearRect(0, 0, cv.width, cv.height); },
    image(src, x, y) { ctx.drawImage(src.canvas || src, x, y); },
    fill(c) { fillOn = true; ctx.fillStyle = css(c); }, noFill() { fillOn = false; },
    ellipse(x, y, w2, h2 = w2) { if (!fillOn) return; ctx.beginPath(); ctx.ellipse(x, y, Math.abs(w2) / 2, Math.abs(h2) / 2, 0, 0, Math.PI * 2); ctx.fill(); },
    push() { ctx.save(); }, pop() { ctx.restore(); }, translate(x, y) { ctx.translate(x, y); }, rotate(a) { ctx.rotate(a); },
  };
}
let fillOn = true;
const globals = {
  __bloodGraphics: graphics, drawingContext: vctx, millis: () => 0,
  image: (src, x, y) => vctx.drawImage(src.canvas || src, x, y),
  push: () => vctx.save(), pop: () => vctx.restore(), translate: (x, y) => vctx.translate(x, y),
  rotate: (a) => vctx.rotate(a), scale: (x, y = x) => vctx.scale(x, y),
  applyMatrix: (a, b, c, d, e, f) => vctx.transform(a, b, c, d, e, f),
  fill: (...a) => { fillOn = true; vctx.fillStyle = css(a.length > 1 ? a : a[0]); }, noFill: () => { fillOn = false; },
  noStroke: () => {}, stroke: () => {}, strokeWeight: () => {},
  ellipse: (x, y, w2, h2 = w2) => { if (!fillOn) return; vctx.beginPath(); vctx.ellipse(x, y, Math.abs(w2) / 2, Math.abs(h2) / 2, 0, 0, Math.PI * 2); vctx.fill(); },
  rect: (x, y, w2, h2) => { if (fillOn) vctx.fillRect(x, y, w2, h2); },
  radians: (d) => d * Math.PI / 180, degrees: (r) => r * 180 / Math.PI,
};
const h = load({ seed: 11, sources, globals, search: process.env.SEARCH || '' });
const r = (c) => h.run(c);
// Real canvases for the blood surfaces only; everything else keeps the stubs.
r(`newBloodSurface = function (w, h) { return __bloodGraphics(w, h); }; 'ok'`);
r(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(1);
   width = ${W}; height = ${H}; zoom = 1; started = true; doTick = true;
   // A sidewalk two steps from the west curb of block (1,1) (the 1200 grid: x 1320..2280).
   player.x = 1600; player.y = 1700; camX = 1300; camY = 1450;
   viewLeft = camX - 300; viewRight = camX + ${W} + 300; viewTop = camY - 300; viewBottom = camY + ${H} + 300;
   frameCount = 1; deltaTime = 1000 / 60; lastActiveUpdate = -99; updateActiveWorld(); 'ok'`);
const ev = (code) => { try { r(code); } catch (e) { errors++; if (!firstErr) firstErr = String(e.stack || e).split('\n').slice(0, 4).join(' | '); } };
// The events: a few gunshot impacts, a sword hit, a death spray's drop puddle,
// a triangulated multi-wound puddle, a pistol headshot's single puddle, wall splashes.
// KILL=1: a kill's flying blood instead -- a hit's spray and a bullet's,
// a falling body's death-spray stream, an explosive kill's gore -- with a
// frame saved mid-flight (out-air.png) and the marks after (OUT).
// FATAL=1: a rifle kill through the game's own Corpse: its fatal spray (three
// wound jets), the stream's drops and the puddle at their drop points.
// BURST=1: an explosion death through the game's own explosionCorpse -- the
// bucket of blood thrown up and raining down, and the gore -- with frames in
// the air (AIRFRAME, AIRFRAME2) and after.
// CONE=1: the kill branch of updateBullets, replayed with its own emits --
// a body-shot kill (dT 0: 40 gore), a rifle headshot kill (dT 9: bone, gore,
// blood), and an explosion death (gore thrown before explosionCorpse, as in
// triggerExplosion) -- frames in the air and after.
// WALL=1: a headshot kill 25 units in front of a building's wall, the shot
// flying at it: the blood that reaches the wall splashes there (baked into the
// face, drips running down and pooling at its foot). Faces drawn grey.
if (process.env.WALL) {
  const info = JSON.parse(r(`(() => {
    let best = null;
    for (const b of activeBuildings) {
      if (!corpseBloodWall(b) || b.isGovFortress || !(b.w > 60) || !(b.h > 60) || wallBloodFrame(b).sa !== 0) continue;
      const d = Math.hypot(b.x - 1700, b.y - 1700);
      if (!best || d < best.d) best = { b, d };
    }
    const b = best.b; window.__wb = b;
    // In front of its south face (+y), facing it.
    const vx = b.x - b.w * 0.15, vy = b.y + b.h / 2 + 25;
    var v = new Character(vx, vy, false, 'NORMAL'); window.__wv = v;
    registerBloodCone(v, vx, vy - 4, -Math.PI / 2 + 0.12, CEL_FIGURE_H * 0.88, 0.42, 1.25);
    emit(vx, vy, 25, color(220, 200, 200), "BONE", 0, -18, v);
    emit(vx, vy, 60, color(90, 0, 0), "GORE", 0, 0, v);
    emit(vx, vy, 50, color(90, 0, 0), "BLOOD", 0, -18, v);
    return JSON.stringify({ x: b.x, y: b.y, w: b.w, h: b.h, rise: wallBloodRise(b), vx, vy });
  })()`));
  console.log('wall', JSON.stringify(info));
  const shot = (f, name) => {
    vctx.setTransform(1, 0, 0, 1, 0, 0); vctx.fillStyle = '#3b414c'; vctx.fillRect(0, 0, W, H);
    vctx.save(); vctx.translate(W / 2, H / 2); vctx.scale(ZOOM, ZOOM); vctx.translate(-(info.vx + (+process.env.DX || 0)), -(info.vy - info.rise * 0.4));
    // The building: its footprint, and its faces as the wall blood projects them.
    ev(`{ const b = __wb, pr = corpseWallProjection(b), ctx = drawingContext; ctx.save();
          ctx.fillStyle = '#596170'; ctx.fillRect(b.x - b.w / 2, b.y - b.h / 2, b.w, b.h);
          for (const [fx, fy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
            const nx = fx, ny = fy; if (pr.projected && nx * pr.lx + ny * pr.ly >= -0.01) continue;
            const span = fx ? b.h : b.w, cx = b.x + fx * b.w / 2, cy = b.y + fy * b.h / 2;
            const tx = fy ? 1 : 0, ty = fy ? 0 : 1, ux = pr.lx / pr.rise, uy = pr.ly / pr.rise;
            ctx.save(); ctx.translate(cx, cy); ctx.transform(tx, ty, ux, uy, 0, 0);
            ctx.fillStyle = fy ? '#7d8595' : '#6c7484'; ctx.fillRect(-span / 2, 0, span, pr.rise); ctx.restore();
          } ctx.restore(); }`);
    ev(`drawBloodChunks()`); ev(`drawBuildingWallBlood(__wb)`); ev(`frameCount = ${f}; updateParticles()`);
    vctx.restore();
    fs.writeFileSync(name, view.toBuffer('image/png'));
  };
  for (let f = 3; f < 420; f++) {
    ev(`frameCount = ${f}; deltaTime = 1000 / 60; updateBloodPools();`);
    if (f === 24) shot(f, OUT.replace(/\.png$/, '') + '-a.png');
    else if (f === 70) shot(f, OUT.replace(/\.png$/, '') + '-b.png');
    else { vctx.save(); vctx.translate(-1e5, -1e5); ev(`frameCount = ${f}; updateParticles()`); vctx.restore(); }
  }
  shot(420, OUT);
  // The face's baked strips themselves, flipped so up is up, 4x.
  { const faces = r('[...wallFaces.values()]');
    faces.forEach((f, fi) => { for (const [idx, t] of f.tiles) {
      const src = t.pg.canvas, out = createCanvas(src.width * 4, src.height * 4), o = out.getContext('2d');
      o.fillStyle = '#6c7484'; o.fillRect(0, 0, out.width, out.height);
      o.imageSmoothingEnabled = false; o.translate(0, out.height); o.scale(4, -4); o.drawImage(src, 0, 0);
      fs.writeFileSync(OUT.replace(/\.png$/, '') + '-face' + fi + '-' + idx + '.png', out.toBuffer('image/png'));
    } }); }
  console.log(JSON.stringify({ out: OUT, errors, firstErr, faces: r('wallFaces.size'), live: r('[...wallFaces.values()].reduce((n, f) => n + f.live.length, 0)'),
    tiles: r('[...wallFaces.values()].reduce((n, f) => n + f.tiles.size, 0)'), left: r('particles.filter(p => p.drop).length') }));
  process.exit(0);
}
if (process.env.CONE) {
  r(`frameCount = 2;
     var __a = new Character(1480, 1700, false, 'NORMAL'), __b = new Character(1560, 1800, false, 'NORMAL'), __e = new Character(1700, 1660, false, 'NORMAL');
     { const bc = color(90, 0, 0);
       // Body shot from the left: the bullet is at the body's near edge, flying right.
       registerBloodCone(__a, __a.x - 6, __a.y, 0, CEL_FIGURE_H * 0.62, 0.42, 1);
       emit(__a.x, __a.y, 40, bc, "GORE", 0, 0, __a);
       // Rifle headshot from below-left, flying up-right.
       const bvx = 18, bvy = -9;
       registerBloodCone(__b, __b.x - 5, __b.y + 3, Math.atan2(bvy, bvx), CEL_FIGURE_H * 0.88, 0.42, 1);
       emit(__b.x - 5, __b.y + 3, 25, color(220, 200, 200), "BONE", bvx, bvy, __b);
       emit(__b.x - 5, __b.y + 3, 60, bc, "GORE", 0, 0, __b);
       emit(__b.x - 5, __b.y + 3, 50, bc, "BLOOD", bvx, bvy, __b);
       // A grenade to the upper left: gore first, then the corpse (and its bucket).
       emit(__e.x, __e.y, 40, bc, "GORE", 0, 0, __e);
       corpses.push(explosionCorpse(__e, Math.atan2(__e.y - 1600, __e.x - 1640))); }
     'ok'`);
  const shot = (f, name) => {
    vctx.setTransform(1, 0, 0, 1, 0, 0); vctx.fillStyle = '#3b414c'; vctx.fillRect(0, 0, W, H);
    vctx.save(); vctx.translate(W / 2, H / 2); vctx.scale(ZOOM, ZOOM); vctx.translate(-CX, -CY);
    ev(`drawBloodChunks()`); ev(`frameCount = ${f}; updateParticles()`);
    // Where the shots struck, and which way they flew.
    vctx.strokeStyle = 'rgba(255,230,120,0.9)'; vctx.lineWidth = 1.2 / ZOOM * 2;
    for (const [x, y, a] of [[1474, 1700, 0], [1555, 1803, Math.atan2(-9, 18)], [1700, 1660, Math.atan2(60, 60)]]) {
      vctx.beginPath(); vctx.moveTo(x - Math.cos(a) * 30, y - Math.sin(a) * 30); vctx.lineTo(x, y); vctx.stroke();
    }
    vctx.restore();
    fs.writeFileSync(name, view.toBuffer('image/png'));
  };
  for (let f = 3; f < 260; f++) {
    ev(`frameCount = ${f}; deltaTime = 1000 / 60; for (const c of corpses) c.update(); updateBloodPools();`);
    if (f === +(process.env.AIRFRAME || 12)) shot(f, OUT.replace(/\.png$/, '') + '-air.png');
    else { vctx.save(); vctx.translate(-1e5, -1e5); ev(`frameCount = ${f}; updateParticles()`); vctx.restore(); }
  }
  shot(260, OUT);
  console.log(JSON.stringify({ out: OUT, errors, firstErr, left: r('particles.filter(p => p.drop).length') }));
  process.exit(0);
}
if (process.env.BURST) {
  r(`frameCount = 2; var __v = new Character(1540, 1720, false, 'NORMAL'); __v.isMilitary = true;
     var __c = explosionCorpse(__v, 0.35); corpses.push(__c); emit(__v.x, __v.y, 60, color(90, 0, 0), "GORE", 0, 0, __v); 'ok'`);
  const shot = (f, name) => {
    vctx.setTransform(1, 0, 0, 1, 0, 0); vctx.fillStyle = '#3b414c'; vctx.fillRect(0, 0, W, H);
    vctx.save(); vctx.translate(W / 2, H / 2); vctx.scale(ZOOM, ZOOM); vctx.translate(-CX, -CY);
    ev(`drawBloodChunks()`); ev(`frameCount = ${f}; updateParticles()`); vctx.restore();
    fs.writeFileSync(name, view.toBuffer('image/png'));
  };
  const a1 = +(process.env.AIRFRAME || 18), a2 = +(process.env.AIRFRAME2 || 48);
  let landedAt = 0;
  for (let f = 3; f < 300; f++) {
    ev(`frameCount = ${f}; deltaTime = 1000 / 60; __c.update(); updateBloodPools();`);
    if (f === a1) shot(f, OUT.replace(/\.png$/, '') + '-air1.png');
    else if (f === a2) shot(f, OUT.replace(/\.png$/, '') + '-air2.png');
    else { vctx.save(); vctx.translate(-1e5, -1e5); ev(`frameCount = ${f}; updateParticles()`); vctx.restore(); }
    if (!landedAt && f > 5 && r('particles.filter(p => p.drop).length') === 0) landedAt = f;
  }
  shot(300, OUT);
  console.log(JSON.stringify({ out: OUT, errors, firstErr, drops: r('_bloodDropSerial'), allLandedByFrame: landedAt,
    left: r('particles.length'), waiting: r('_bloodLandings.length'), chunks: r('Object.keys(bloodChunks).join(" ")') }));
  process.exit(0);
}
if (process.env.FATAL) {
  r(`frameCount = 2; var __v = new Character(1520, 1700, false, 'NORMAL'); __v.isMilitary = true;
     __v.decals = [{ x: 2, y: -3, sz: 4, isBulletHole: true, col: [90, 0, 0, 220] }, { x: -3, y: 2, sz: 4, isBulletHole: true, col: [90, 0, 0, 220] },
                   { x: 4, y: 3, sz: 4, isBulletHole: true, col: [90, 0, 0, 220] }];
     __v.fallHit = { frame: frameCount, fatal: true, wound: __v.decals[2], weapon: WEAPONS.ASSAULT_RIFLE, angle: 0.5, x: __v.x, y: __v.y };
     var __c = new Corpse(__v.x, __v.y, 0, 0, __v.shirtCol, __v.pantsCol, 0, 0.5, __v.decals, WEAPONS.ASSAULT_RIFLE, 0.5, 'NORMAL', __v.bodyW, __v.bodyH, __v);
     JSON.stringify({ spray: !!__c.fatalSpray, wounds: __c.fatalSpray ? __c.fatalSpray.wounds.length : 0 })`);
  console.log('corpse', r(`JSON.stringify({ spray: !!__c.fatalSpray, wounds: __c.fatalSpray ? __c.fatalSpray.wounds.length : 0 })`));
  const shot = (f, name) => {
    vctx.setTransform(1, 0, 0, 1, 0, 0); vctx.fillStyle = '#3b414c'; vctx.fillRect(0, 0, W, H);
    vctx.save(); vctx.translate(W / 2, H / 2); vctx.scale(ZOOM, ZOOM); vctx.translate(-CX, -CY);
    ev(`drawBloodLayer(false)`); ev(`frameCount = ${f}; updateParticles()`); vctx.restore();
    fs.writeFileSync(name, view.toBuffer('image/png'));
  };
  for (let f = 3; f < 330; f++) {
    ev(`frameCount = ${f}; deltaTime = 1000 / 60; __c.update(); updateBloodPools();`);
    if (f === +(process.env.AIRFRAME || 60)) shot(f, OUT.replace(/\.png$/, '') + '-air.png');
    else { vctx.save(); vctx.translate(-1e5, -1e5); ev(`frameCount = ${f}; updateParticles()`); vctx.restore(); }
  }
  shot(330, OUT);
  console.log(JSON.stringify({ out: OUT, errors, firstErr, pools: r('bloodPools.length'), drops: r('_bloodDropSerial'), left: r('__c.fatalSpray ? __c.fatalSpray.left : -1') }));
  process.exit(0);
}
if (process.env.KILL) {
  r(`var __victim = new Character(1520, 1700, false, 'NORMAL'); __victim.isMilitary = true; var __body = { isCorpse: true, fP: 0.45 }; 'ok'`);
  ev(`emit(1520, 1700, 15, color(90, 0, 0), "BLOOD", 0, 0, __victim)`);
  ev(`emit(1520, 1700, 8, color(108, 10, 16), "BLOOD", 18, 3, __victim)`);
  ev(`emit(1640, 1760, 60, color(108, 10, 16), "GORE", 0, 0, __victim)`);
  const shot = (f) => {
    vctx.setTransform(1, 0, 0, 1, 0, 0); vctx.fillStyle = '#3b414c'; vctx.fillRect(0, 0, W, H);
    vctx.save(); vctx.translate(W / 2, H / 2); vctx.scale(ZOOM, ZOOM); vctx.translate(-CX, -CY);
    ev(`drawBloodLayer(false)`); ev(`frameCount = ${f}; updateParticles()`); vctx.restore();
  };
  for (let f = 2; f < 260; f++) {
    if (f < 64 && f % 2 === 0) ev(`{ const a = -0.5 + Math.sin(${f} * 0.31) * 0.25, sp = 3.6 * (0.55 + 0.45 * (1 - ${f} / 64)); particles.push(newParticle(1500, 1690, color(90, 0, 0), 'WOUND_BLOOD', Math.cos(a) * sp, Math.sin(a) * sp, __body)); }`);
    ev(`frameCount = ${f}; deltaTime = 1000 / 60; updateBloodPools();`);
    if (f === +(process.env.AIRFRAME || 14)) { shot(f); fs.writeFileSync(OUT.replace(/\.png$/, '') + '-air.png', view.toBuffer('image/png')); }
    else { vctx.save(); vctx.translate(-1e5, -1e5); ev(`frameCount = ${f}; updateParticles()`); vctx.restore(); }
  }
  vctx.setTransform(1, 0, 0, 1, 0, 0); vctx.fillStyle = '#3b414c'; vctx.fillRect(0, 0, W, H);
  vctx.save(); vctx.translate(W / 2, H / 2); vctx.scale(ZOOM, ZOOM); vctx.translate(-CX, -CY); ev(`drawBloodLayer(false)`); vctx.restore();
  fs.writeFileSync(OUT, view.toBuffer('image/png'));
  console.log(JSON.stringify({ out: OUT, errors, firstErr, particles: r('particles.length'), drops: r('_bloodDropSerial') }));
  process.exit(0);
}
ev(`stampImpactBlood(1390, 1560, 0.4, 18, 1111)`);
ev(`stampImpactBlood(1430, 1600, -0.6, 20, 2222)`);
ev(`stampImpactBlood(1700, 1820, 2.6, 18, 3333)`);
ev(`spawnSplatter(1520, 1640, "BLOOD", color(108,10,16,226), null, null)`);
ev(`spawnSplatter(1338, 1700, "BLOOD", color(108,10,16,226), null, "SPRAY_DROP")`);
ev(`spawnSplatter(1880, 1600, "BLOOD", color(108,10,16,226), null, "BLAST")`);
ev(`if (typeof stampTriangulatedSprayPool === 'function') bloodPools.push({ x: 1620, y: 1760, col: color(108,10,16,226), triPoints: [{x:1600,y:1750,r:10.5},{x:1640,y:1745,r:10.5},{x:1622,y:1782,r:10.5}],
     seed: 77, hold: 4, poolFrames: 150, age: 0, blastBlood: false, source: 'SPRAY_DROP' })`);
ev(`stampSwordHitBlood(1780, 1680, 0.9, null, color(108,10,16,226), 0.9)`);
ev(`if (typeof spawnImpactWallBlood === 'function') for (const b of activeBuildings) { if (corpseBloodWall(b) && Math.abs(b.x - 1800) < 700 && Math.abs(b.y - 1700) < 700) { spawnImpactWallBlood(b.x - b.w / 2 - 10, b.y, 0, 22, 4242); spawnImpactWallBlood(b.x, b.y + b.h / 2 + 10, Math.PI / 2, 22, 5252); break; } }`);
for (let f = 2; f < 380; f++) ev(`frameCount = ${f}; updateBloodPools();`);
// The view: the ground colour, the floor blood, the walls with their blood.
vctx.fillStyle = '#3b414c'; vctx.fillRect(0, 0, W, H);
vctx.save(); vctx.translate(W / 2, H / 2); vctx.scale(ZOOM, ZOOM); vctx.translate(-CX, -CY);
ev(`drawBloodLayer(false)`);
ev(`for (const b of activeBuildings) if (b.x > viewLeft - 400 && b.x < viewRight + 400 && b.y > viewTop - 400 && b.y < viewBottom + 400 && wallBloodMarks.has(wallBloodKey(b))) drawBuildingWallBlood(b)`);
vctx.restore();
fs.writeFileSync(OUT, view.toBuffer('image/png'));
console.log(JSON.stringify({ out: OUT, errors, firstErr,
  chunks: Object.keys(r('bloodChunks')).length, pools: r('bloodPools.length'),
  fluid: r(`Object.values(bloodChunks).filter(e => e && e.fluid).length`),
  wallMarks: r(`wallBloodCount`) }));
