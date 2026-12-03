'use strict';
// What a death's blood costs, frame by frame, with real canvases behind the
// blood (as blood-scene.js): each part's milliseconds, the pixels read back and
// written by the fluid shading, wall bakes and drips. One scenario:
//   SCEN=blastwall  an explosion death 30 units in front of a building's wall
//   SCEN=blast      the same in the open
//   SCEN=gunwall    a rifle headshot kill in front of the wall (blood-scene's WALL)
// N=3 repeats the death N times, a second apart, on the same spot (the blood
// already there is what the next one lands in).
//   HEADLESS_NATIVE=1 NODE_PATH=<@napi-rs/canvas> node tools/headless/blood-perf.js
// PROF=1 adds a CPU profile of the scenario's frames, by function.
const path = require('path');
const { createCanvas } = require('@napi-rs/canvas');
const { load } = require('./load.js');
const SCEN = process.env.SCEN || 'blastwall', N = +(process.env.N || 1), FRAMES = +(process.env.FRAMES || 150);
const W = 920, H = 560;
const view = createCanvas(W, H), vctx = view.getContext('2d');
const stats = { reads: 0, readPx: 0, writes: 0, writePx: 0, fills: 0, strokes: 0, draws: 0 };
function count(ctx) {
  const gid = ctx.getImageData.bind(ctx), pid = ctx.putImageData.bind(ctx);
  const fill = ctx.fill.bind(ctx), stroke = ctx.stroke.bind(ctx), di = ctx.drawImage.bind(ctx);
  ctx.getImageData = (x, y, w, h) => { stats.reads++; stats.readPx += w * h; return gid(x, y, w, h); };
  ctx.putImageData = (img, x, y) => { stats.writes++; stats.writePx += img.width * img.height; return pid(img, x, y); };
  ctx.fill = (...a) => { stats.fills++; return fill(...a); };
  ctx.stroke = (...a) => { stats.strokes++; return stroke(...a); };
  ctx.drawImage = (...a) => { stats.draws++; return di(...a); };
  return ctx;
}
count(vctx);
const css = (c) => {
  const l = c && c.levels ? c.levels : Array.isArray(c) ? c : [c, c, c, 255];
  return `rgba(${l[0] | 0},${l[1] | 0},${l[2] | 0},${((l[3] === undefined ? 255 : l[3]) / 255).toFixed(3)})`;
};
function graphics(w, h) {
  const cv = createCanvas(Math.max(1, w | 0), Math.max(1, h | 0)), ctx = count(cv.getContext('2d'));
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
// GAME_JS / P3R_JS: measure another build (say, the one before a change) the same way.
const sources = {};
if (process.env.GAME_JS) sources['game.js'] = require('fs').readFileSync(process.env.GAME_JS, 'utf8');
if (process.env.P3R_JS) sources['player3d-refinement.js'] = require('fs').readFileSync(process.env.P3R_JS, 'utf8');
const h = load({ seed: 11, globals, sources, search: process.env.SEARCH || '' });
const r = (c) => h.run(c);
r(`newBloodSurface = function (w, h) { return __bloodGraphics(w, h); }; 'ok'`);
r(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(1);
   width = ${W}; height = ${H}; zoom = 1; started = true; doTick = true;
   player.x = 1600; player.y = 1700; camX = 1300; camY = 1450;
   viewLeft = camX - 300; viewRight = camX + ${W} + 300; viewTop = camY - 300; viewBottom = camY + ${H} + 300;
   frameCount = 1; deltaTime = 1000 / 60; lastActiveUpdate = -99; updateActiveWorld(); 'ok'`);
// Counters on the wall pipeline.
r(`window.__perf = { seam: 0, wallBakes: 0, splashes: 0, landings: 0 };
   { const a = stampWallBaseSeamBlood; stampWallBaseSeamBlood = function () { __perf.seam++; return a.apply(this, arguments); }; }
   { const a = paintIntoWallFace; paintIntoWallFace = function () { __perf.wallBakes++; return a.apply(this, arguments); }; }
   { const a = addWallSplash; addWallSplash = function () { __perf.splashes++; return a.apply(this, arguments); }; }
   { const a = bloodLandingPush; bloodLandingPush = function () { __perf.landings++; return a.apply(this, arguments); }; }
   'ok'`);
const spot = JSON.parse(r(`(() => {
  let best = null;
  for (const b of activeBuildings) {
    if (!corpseBloodWall(b) || b.isGovFortress || !(b.w > 60) || !(b.h > 60) || wallBloodFrame(b).sa !== 0) continue;
    const d = Math.hypot(b.x - 1700, b.y - 1700);
    if (!best || d < best.d) best = { b, d };
  }
  const b = best.b; window.__wb = b;
  const wall = ${JSON.stringify(SCEN)} !== 'blast';
  return JSON.stringify({ x: wall ? b.x - b.w * 0.15 : 1540, y: wall ? b.y + b.h / 2 + 30 : 1720 });
})()`));
const kill = (i) => {
  r(`window.__v = new Character(${spot.x}, ${spot.y}, false, 'NORMAL'); __v.isMilitary = true; 'ok'`);
  const t0 = process.hrtime.bigint();
  r(`(() => {
    var v = __v;
    if (${JSON.stringify(SCEN)} === 'gunwall') {
      registerBloodCone(v, v.x, v.y - 4, -Math.PI / 2 + 0.12, CEL_FIGURE_H * 0.88, 0.42, 1.25);
      emit(v.x, v.y, 25, color(220, 200, 200), "BONE", 0, -18, v);
      emit(v.x, v.y, 60, color(90, 0, 0), "GORE", 0, 0, v);
      emit(v.x, v.y, 50, color(90, 0, 0), "BLOOD", 0, -18, v);
      corpses.push(new Corpse(v.x, v.y, 0, -Math.PI / 2, v.shirtCol, v.pantsCol, 9, 0, v.decals, v.currentWeapon, -Math.PI / 2, v.eType, v.bodyW, v.bodyH, v));
    } else {
      // triggerExplosion's enemy branch, the blast 50 units south-east (away from the wall).
      const ex = v.x + 35, ey = v.y + 35, a = Math.atan2(v.y - ey, v.x - ex);
      emit(v.x, v.y, 40, color(90, 0, 0), "GORE");
      corpses.push(explosionCorpse(v, a));
      spawnSplatter(v.x, v.y, "BLOOD", color(90, 0, 0), v, 'BLAST');
    }
  })()`);
  return Number(process.hrtime.bigint() - t0) / 1e6;
};
// PROF=1: a CPU profile of the scenario's frames only, summed by function (self time).
let session = null;
if (process.env.PROF) {
  const inspector = require('inspector');
  session = new inspector.Session(); session.connect();
  session.post('Profiler.enable'); session.post('Profiler.setSamplingInterval', { interval: 200 }); session.post('Profiler.start');
}
const parts = ['corpses', 'pools', 'particles', 'chunks', 'walls'];
const rows = [];
let deathMs = [];
const ms = (fn) => { const t0 = process.hrtime.bigint(); fn(); return Number(process.hrtime.bigint() - t0) / 1e6; };
let errors = 0, firstErr = null;
const ev = (code) => { try { r(code); } catch (e) { errors++; if (!firstErr) firstErr = String(e.stack || e).split('\n').slice(0, 3).join(' | '); } };
for (let f = 2; f < 2 + FRAMES; f++) {
  r(`frameCount = ${f}; deltaTime = 1000 / 60; 'ok'`);
  if ((f - 2) % 60 === 0 && (f - 2) / 60 < N) deathMs.push(kill((f - 2) / 60));
  for (const k in stats) stats[k] = 0;
  r(`__perf.seam = 0; __perf.wallBakes = 0; __perf.splashes = 0; __perf.landings = 0; 'ok'`);
  vctx.setTransform(1, 0, 0, 1, 0, 0);
  vctx.save(); vctx.translate(W / 2 - spot.x, H / 2 - spot.y);
  const row = { f };
  row.corpses = ms(() => ev(`for (const c of corpses) c.update();`));
  row.pools = ms(() => ev(`updateBloodPools();`));
  row.particles = ms(() => ev(`updateParticles();`));
  row.chunks = ms(() => ev(`drawBloodChunks();`));
  row.walls = ms(() => ev(`for (const b of activeBuildings) drawBuildingWallBlood(b);`));
  vctx.restore();
  Object.assign(row, stats, JSON.parse(r(`JSON.stringify(__perf)`)), { drops: +r(`particles.filter(p => p.drop && !p.landed).length`) });
  row.total = parts.reduce((s, k) => s + row[k], 0);
  rows.push(row);
}
const sum = (k) => rows.reduce((s, x) => s + x[k], 0), max = (k) => rows.reduce((m, x) => Math.max(m, x[k]), 0);
const top = rows.slice().sort((a, b) => b.total - a.total).slice(0, 8).map((x) =>
  `f${x.f} ${x.total.toFixed(1)}ms [${parts.map((k) => k[0] + x[k].toFixed(1)).join(' ')}] reads ${x.reads}/${x.readPx}px writes ${x.writes} fills ${x.fills} draws ${x.draws} seam ${x.seam} bakes ${x.wallBakes} splashes ${x.splashes} landings ${x.landings} drops ${x.drops}`);
console.log(JSON.stringify({ scen: SCEN, n: N, errors, firstErr, deathMs: deathMs.map((x) => +x.toFixed(1)),
  totalMs: +sum('total').toFixed(1), worstMs: +max('total').toFixed(1),
  byPart: Object.fromEntries(parts.map((k) => [k, { sum: +sum(k).toFixed(1), max: +max(k).toFixed(1) }])),
  reads: sum('reads'), readPx: sum('readPx'), writes: sum('writes'), fills: sum('fills'), strokes: sum('strokes'), draws: sum('draws'),
  seam: sum('seam'), wallBakes: sum('wallBakes'), splashes: sum('splashes'), landings: sum('landings'),
  faces: +r('wallFaces.size'), tiles: +r('_wallTileCount') }));
console.log(top.join('\n'));
if (session) {
  session.post('Profiler.stop', (err, res) => {
    const p = res.profile, self = new Map(), byId = new Map();
    for (const n of p.nodes) byId.set(n.id, n);
    const dt = p.timeDeltas, total = dt.reduce((s, x) => s + x, 0) / 1000;
    for (let i = 0; i < p.samples.length; i++) {
      const n = byId.get(p.samples[i]), cf = n.callFrame;
      const key = (cf.functionName || '(anon)') + ' ' + path.basename(cf.url || '') + ':' + (cf.lineNumber + 1);
      self.set(key, (self.get(key) || 0) + (dt[i] || 0) / 1000);
    }
    const rows2 = [...self].sort((a, b) => b[1] - a[1]).slice(0, +(process.env.PROF_TOP || 30));
    console.log('profile ' + total.toFixed(0) + 'ms');
    for (const [k, v] of rows2) console.log(v.toFixed(1).padStart(8) + 'ms ' + (100 * v / total).toFixed(1).padStart(5) + '% ' + k);
    process.exit(0);
  });
} else process.exit(0);
