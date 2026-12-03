'use strict';
// What a terrain chunk costs to stream in: generateChunkContent (adopt) and
// the bake (bakeChunkTerrain), chunk by chunk, on a story level -- with
// stand-in canvases that keep real pixel buffers and count what a browser
// would send to the GPU: pixel reads (loadPixels / getImageData: each one a
// GPU stall on an accelerated canvas), pixel writes, draws, new surfaces.
//   HEADLESS_NATIVE=1 LEVEL=2 node tools/headless/terrain-perf.js
// RING=3 bakes the ring of chunks that many out from the start (new ground).
// PROF=1 profiles the bakes, by function. GAME_JS measures another build.
// EQUIV=1 prints a fingerprint of every bake -- every call made on its
// buffers and every pixel written, in order -- to compare two builds' output
// exactly; STAGED=1 bakes the chunks interleaved, a step of each in turn
// (ChunkManager.stepBake), which must fingerprint the same as ADOPT_FIRST=1 --
// the ring adopted first, then each baked whole -- as the streamer orders it.
// WALK=1: a walk across the level, the streamer's frame times (see below).
const path = require('path'), fs = require('fs');
const { load } = require('./load.js');
const LEVEL = +(process.env.LEVEL || 2), RING = +(process.env.RING || 3);
const counts = { surfaces: 0, reads: 0, readPx: 0, writes: 0, writePx: 0, draws: 0 };
const EQUIV = !!process.env.EQUIV;
// Fingerprints: FNV-1a over each buffer's calls; a buffer passed as an argument
// stands for what had been put into it.
const fpOf = new WeakMap();
const fnv = (h, str) => { for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h; };
const fnvBytes = (h, a) => { for (let i = 0; i < a.length; i++) { h ^= a[i]; h = Math.imul(h, 16777619) >>> 0; } return h; };
// RGBA as it shows: a clear texel is clear whatever colour sits under it
// (a reused buffer keeps the last bake's colour there).
const fnvRGBA = (h, a) => { for (let i = 0; i + 3 < a.length; i += 4) { const clear = a[i + 3] === 0;
  for (let k = 0; k < 4; k++) { h ^= clear ? 0 : a[i + k]; h = Math.imul(h, 16777619) >>> 0; } } return h; };
function ser(v, depth = 0) {
  if (v === null || v === undefined) return String(v);
  const t = typeof v;
  if (t === 'number' || t === 'boolean' || t === 'string') return String(v);
  if (t === 'function') return 'fn';
  if (fpOf.has(v)) return 'B' + fpOf.get(v).h.toString(16);
  if (ArrayBuffer.isView(v)) return 'px' + (v.length % 4 === 0 ? fnvRGBA : fnvBytes)(2166136261, v).toString(16);
  if (Array.isArray(v)) return depth > 3 ? '[..]' : '[' + v.map((x) => ser(x, depth + 1)).join(',') + ']';
  if (v.levels) return 'col(' + v.levels.join(',') + ')';
  if (depth > 2) return '{..}';
  return '{' + Object.keys(v).sort().map((k) => k + ':' + ser(v[k], depth + 1)).join(',') + '}';
}
// EQUIV_LOG=file: every buffer's record kept, and the last bake's written there, for a diff.
const EQUIV_LOG = process.env.EQUIV_LOG || '';
const allFps = [];
// A whole-buffer pixel write defines the buffer from then on: its history goes
// (a buffer shared between bakes is the same content however many came before).
function record(owner, text) {
  if (!EQUIV) return;
  const f = fpOf.get(owner);
  if (!f) return;
  if (text.startsWith('pixels ')) { f.h = fnv(2166136261, f.name || ''); if (f.log) f.log.length = 0; }
  f.h = fnv(f.h, text + ';');
  if (EQUIV_LOG) (f.log || (f.log = [])).push(text);
}
function makeCtx(w, h) {
  const t = {
    canvas: null, fillStyle: '#000', strokeStyle: '#000', globalAlpha: 1, lineWidth: 1, globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: true, font: '10px sans-serif',
    createImageData(a, b) { const W = a && a.width ? a.width : a, H = a && a.height ? a.height : b;
      return { width: W, height: H, data: new Uint8ClampedArray(Math.max(1, W * H * 4)) }; },
    getImageData(x, y, W, H) { counts.reads++; counts.readPx += W * H; return { width: W, height: H, data: new Uint8ClampedArray(Math.max(1, W * H * 4)) }; },
    putImageData(img) { counts.writes++; counts.writePx += img.width * img.height; },
    drawImage() { counts.draws++; },
    createLinearGradient() { return { addColorStop() {} }; }, createRadialGradient() { return { addColorStop() {} }; },
    createPattern() { return {}; }, measureText() { return { width: 10 }; },
    getTransform() { return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }; },
  };
  let owner = null;
  const px = new Proxy(t, {
    get(o, k) {
      if (k === '__setOwner') return (x) => { owner = x; };
      const v = k in o ? o[k] : ((k === 'fill' || k === 'stroke' || k === 'fillRect' || k === 'strokeRect') ? () => { counts.draws++; } : () => {});
      if (typeof v !== 'function' || !EQUIV || typeof k !== 'string' || k === 'createImageData') return v;
      // A whole buffer's pixels are content, however they arrive (updatePixels or this).
      if (k === 'putImageData') return (img, x, y) => {
        if (!x && !y && owner && img.width === owner.width && img.height === owner.height) record(owner, 'pixels ' + ser(img.data));
        else record(owner, 'ctx.putImageData(' + ser(img.data) + ',' + x + ',' + y + ')');
        return v.apply(o, [img, x, y]); };
      return (...a) => { record(owner, 'ctx.' + k + '(' + a.map((x) => ser(x)).join(',') + ')'); return v.apply(o, a); };
    },
    set(o, k, v) { record(owner, 'ctx.' + String(k) + '=' + ser(v)); o[k] = v; return true; },
  });
  return px;
}
function makeCanvas(w = 300, h = 150) {
  counts.surfaces++;
  const cv = { width: w, height: h, style: {}, getContext() { return ctx; }, remove() {} };
  const ctx = makeCtx(w, h); ctx.canvas = cv;
  const f = { h: fnv(2166136261, 'canvas ' + w + 'x' + h), name: 'canvas ' + w + 'x' + h };
  fpOf.set(cv, f); ctx.__setOwner(cv); if (EQUIV_LOG) allFps.push(f);
  return cv;
}
function graphics(w, h) {
  const cv = makeCanvas(w, h), ctx = cv.getContext('2d');
  const g = { width: w, height: h, canvas: cv, elt: cv, drawingContext: ctx, pixels: null,
    loadPixels() { counts.reads++; counts.readPx += w * h; if (!this.pixels) this.pixels = new Uint8ClampedArray(w * h * 4); },
    updatePixels() { counts.writes++; counts.writePx += w * h; },
    pixelDensity() { return 1; }, remove() {}, noSmooth() {}, smooth() {},
    image() { counts.draws++; }, ellipse() { counts.draws++; }, rect() { counts.draws++; }, circle() { counts.draws++; },
    line() { counts.draws++; }, triangle() { counts.draws++; }, quad() { counts.draws++; }, arc() { counts.draws++; },
    endShape() { counts.draws++; }, point() { counts.draws++; } };
  if (EQUIV) {
    const lp = g.updatePixels; g.updatePixels = function () { record(cv, 'pixels ' + ser(this.pixels)); return lp.call(this); };
  }
  const gp = new Proxy(g, {
    get(o, k) {
      const v = k in o ? o[k] : () => {};
      if (typeof v !== 'function' || !EQUIV || typeof k !== 'string' || k === 'loadPixels' || k === 'updatePixels' || k === 'pixelDensity') return v;
      return (...a) => { record(cv, k + '(' + a.map((x) => ser(x)).join(',') + ')'); return v.apply(gp, a); };
    },
    set(o, k, v) { if (k !== 'pixels') record(cv, 'set ' + String(k) + '=' + ser(v)); o[k] = v; return true; },   // pixels: p5's own array
  });
  fpOf.set(gp, fpOf.get(cv));
  return gp;
}
const sources = {};
if (process.env.GAME_JS) sources['game.js'] = fs.readFileSync(process.env.GAME_JS, 'utf8');
if (process.env.TH_JS) sources['terrain-heightfield.js'] = fs.readFileSync(process.env.TH_JS, 'utf8');
const doc = { createElement: (t) => t === 'canvas' ? makeCanvas() : { style: {}, appendChild() {}, remove() {} },
  addEventListener() {}, body: { appendChild() {} }, getElementById: () => null, querySelector: () => null, documentElement: {} };
const h = load({ seed: 7, sources, globals: { createGraphics: graphics, document: doc,
  __fp: (g) => fpOf.has(g) ? fpOf.get(g).h.toString(16) : 'unknown',
  __dumpLog: (g) => { const f = g && fpOf.get(g); if (f && EQUIV_LOG) fs.writeFileSync(EQUIV_LOG, (f.log || []).join('\n') + '\n');
    if (EQUIV_LOG) fs.writeFileSync(EQUIV_LOG + '.all', allFps.filter((x) => x.name.indexOf('200x200') >= 0)
      .map((x) => '## ' + x.name + ' ' + x.h.toString(16) + '\n' + (x.log || []).join('\n')).join('\n') + '\n'); } },
  search: process.env.SEARCH || '' });
const r = (c) => h.run(c);
const t0 = Date.now();
r(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(${LEVEL});
   width = 1280; height = 720; zoom = 1; started = true; doTick = true; frameCount = 1; deltaTime = 1000 / 60; 'ok'`);
const start = JSON.parse(r(`JSON.stringify({ x: player.x, y: player.y, biome: currentBiome, chunks: chunkMgr ? chunkMgr.chunks.size : 0 })`));
console.log('level', LEVEL, 'start', JSON.stringify(start), 'setup', Date.now() - t0, 'ms');
let session = null;
if (process.env.PROF) {
  const inspector = require('inspector');
  session = new inspector.Session(); session.connect();
  session.post('Profiler.enable'); session.post('Profiler.setSamplingInterval', { interval: 200 }); session.post('Profiler.start');
}
const rows = [];
const ms = (fn) => { const a = process.hrtime.bigint(); fn(); return Number(process.hrtime.bigint() - a) / 1e6; };
r(`window.__pc = chunkMgr.worldToChunk(player.x, player.y); 'ok'`);
const ring = [];
for (let j = -RING; j <= RING; j++) for (let i = -RING; i <= RING; i++) if (Math.max(Math.abs(i), Math.abs(j)) === RING) ring.push([i, j]);
const picked = ring.slice(0, +(process.env.MAX || 12));
if (process.env.WALK) {
  // A walk across the level with the camera on the player, as the game runs
  // the streamer every frame: chunkMgr.update, then drawTerrain's
  // ensureVisibleBaked. FRAMES at SPEED units a frame along DIR, a VW x VH view.
  const F = +(process.env.FRAMES || 900), speed = +(process.env.SPEED || 8);
  const [dx, dy] = (process.env.DIR || '1,0').split(',').map(Number), dl = Math.hypot(dx, dy) || 1;
  const vw = +(process.env.VW || 1400), vh = +(process.env.VH || 650);
  const times = [], slow = [];
  const st0 = JSON.parse(r(`JSON.stringify(chunkMgr.stats)`));
  // What each frame spent where: new chunks' content, bake steps, forced bakes, the rest.
  r(`window.__wf = {}; { const M = chunkMgr, P = ChunkManager.prototype;
     const wrap = (name, tag, test) => { const f = M[name]; if (typeof f !== 'function') return;
       M[name] = function () { const fresh = test ? test.apply(this, arguments) : true; const t = performance.now();
         try { return f.apply(this, arguments); } finally { if (fresh) __wf[tag] = (__wf[tag] || 0) + performance.now() - t; } }; };
     wrap('adopt', 'adopt', (i, j) => !M.chunks.has(ChunkManager.keyOf(i, j)));
     wrap('stepBake', 'step'); wrap('bakeChunk', 'bake'); wrap('rebuildWorldArrays', 'rebuild'); }
     if (typeof refreshPopulation === 'function') { const f = refreshPopulation; refreshPopulation = function () { const t = performance.now();
       try { return f.apply(this, arguments); } finally { __wf.pop = (__wf.pop || 0) + performance.now() - t; } }; } 'ok'`);
  for (let f = 0; f < F; f++) {
    r(`player.x += ${dx / dl * speed}; player.y += ${dy / dl * speed};
       viewLeft = player.x - ${vw / 2}; viewRight = player.x + ${vw / 2}; viewTop = player.y - ${vh / 2}; viewBottom = player.y + ${vh / 2};
       frameCount++; __wf = {}; 'ok'`);
    const t = ms(() => r(`chunkMgr.update(player.x, player.y); __wf.ensure0 = 1; chunkMgr.ensureVisibleBaked(); 'ok'`));
    times.push(t);
    if (t > 16) slow.push('f' + f + ' ' + t.toFixed(1) + 'ms ' + r(`JSON.stringify(Object.fromEntries(Object.entries(__wf).filter(([k]) => k !== 'ensure0').map(([k, v]) => [k, +v.toFixed(1)])))`));
  }
  if (process.env.SLOW) console.log(slow.join('\n'));
  const st1 = JSON.parse(r(`JSON.stringify(chunkMgr.stats)`)), sorted = times.slice().sort((a, b) => b - a);
  console.log(JSON.stringify({ walk: `${F} frames x ${speed} along ${dx},${dy}`, worst: sorted.slice(0, 8).map((x) => +x.toFixed(1)),
    p99: +sorted[Math.floor(F * 0.01)].toFixed(1), over16: times.filter((x) => x > 16).length, over33: times.filter((x) => x > 33).length,
    totalMs: Math.round(times.reduce((s, x) => s + x, 0)), baked: st1.baked - st0.baked, loaded: st1.loaded - st0.loaded,
    forced: (st1.forced || 0) - (st0.forced || 0), reads: counts.reads }));
  process.exit(0);
}
if (process.env.ADOPT_FIRST) {
  // As the streamer does it: the whole ring adopted, then each baked in turn.
  r(`window.__af = []; 'ok'`);
  for (const [i, j] of picked) r(`__af.push(chunkMgr.adopt(__pc.cx + ${i}, __pc.cy + ${j})); 'ok'`);
  picked.forEach(([i, j], n) => { r(`chunkMgr.bakeChunk(__af[${n}]); 'ok'`); console.log('fp ' + i + ',' + j + ' ' + r(`__af[${n}].tex ? __fp(__af[${n}].tex) : 'none'`));
    if (process.env.LOG_CHUNK === i + ',' + j) r(`__dumpLog(__af[${n}].tex)`); });
  process.exit(0);
}
if (process.env.STAGED) {
  // Every chunk adopted, then one bake step of each in turn until all are done.
  r(`window.__stg = []; 'ok'`);
  for (const [i, j] of picked) r(`__stg.push(chunkMgr.adopt(__pc.cx + ${i}, __pc.cy + ${j})); 'ok'`);
  let steps = 0;
  r(`window.__stepMs = []; 'ok'`);
  for (const k in counts) counts[k] = 0;
  while (r(`(() => { let left = 0; for (const ch of __stg) { if (ch.tex) continue; const t = performance.now(); const done = chunkMgr.stepBake(ch);
      __stepMs.push(performance.now() - t); if (!done) left++; } return left; })()`) > 0) steps++;
  console.log('staged: all baked after', steps + 1, 'rounds');
  if (!EQUIV) { const st = JSON.parse(r(`JSON.stringify(__stepMs)`)).sort((a, b) => b - a);
    console.log(JSON.stringify({ steps: st.length, worstSteps: st.slice(0, 6).map((x) => +x.toFixed(1)),
      over7ms: st.filter((x) => x > 7).length, reads: counts.reads, writes: counts.writes })); }
  picked.forEach(([i, j], n) => { console.log('fp ' + i + ',' + j + ' ' + r(`__stg[${n}].tex ? __fp(__stg[${n}].tex) : 'none'`));
    if (process.env.LOG_CHUNK === i + ',' + j) r(`__dumpLog(__stg[${n}].tex)`); });
  process.exit(0);
}
for (const [i, j] of picked) {
  for (const k in counts) counts[k] = 0;
  let adopt = 0, bake = 0;
  adopt = ms(() => r(`window.__ch = chunkMgr.adopt(__pc.cx + ${i}, __pc.cy + ${j}); 'ok'`));
  bake = ms(() => r(`chunkMgr.bakeChunk(__ch); 'ok'`));
  rows.push({ chunk: `${i},${j}`, adopt: +adopt.toFixed(1), bake: +bake.toFixed(1), ...counts,
    decor: +r(`(__ch.decorBake || []).length`), solids: +r(`(__ch.solid || []).length`) });
  if (EQUIV) console.log('fp ' + i + ',' + j + ' ' + r(`__ch.tex ? __fp(__ch.tex) : 'none'`) + ' content ' +
    fnv(2166136261, r(`JSON.stringify({ s: (__ch.solid || []).map((b) => [b.x, b.y, b.w, b.h, b.type || b.propType || b.kind || '']),
      d: (__ch.decorBake || []).map((d) => [d.x, d.y, d.t || d.type || '']), a: (__ch.decor || []).map((d) => [d.x, d.y, d.t || d.type || '']) })`)).toString(16));
  if (EQUIV_LOG) r(`__dumpLog(__ch.tex)`);
}
for (const x of rows) console.log(JSON.stringify(x));
const avg = (k) => rows.reduce((s, x) => s + x[k], 0) / rows.length, mx = (k) => rows.reduce((m, x) => Math.max(m, x[k]), 0);
console.log(JSON.stringify({ level: LEVEL, chunks: rows.length, adoptAvg: +avg('adopt').toFixed(1), adoptMax: +mx('adopt').toFixed(1),
  bakeAvg: +avg('bake').toFixed(1), bakeMax: +mx('bake').toFixed(1), readsPerBake: +avg('reads').toFixed(1),
  surfacesPerBake: +avg('surfaces').toFixed(1), drawsPerBake: Math.round(avg('draws')) }));
if (session) {
  session.post('Profiler.stop', (err, res) => {
    const p = res.profile, self = new Map(), byId = new Map();
    for (const n of p.nodes) byId.set(n.id, n);
    const dt = p.timeDeltas, total = dt.reduce((s, x) => s + x, 0) / 1000;
    for (let i = 0; i < p.samples.length; i++) {
      const cf = byId.get(p.samples[i]).callFrame;
      const key = (cf.functionName || '(anon)') + ' ' + path.basename(cf.url || '') + ':' + (cf.lineNumber + 1);
      self.set(key, (self.get(key) || 0) + (dt[i] || 0) / 1000);
    }
    console.log('profile ' + total.toFixed(0) + 'ms');
    for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, +(process.env.PROF_TOP || 30)))
      console.log(v.toFixed(1).padStart(8) + 'ms ' + (100 * v / total).toFixed(1).padStart(5) + '% ' + k);
    process.exit(0);
  });
} else process.exit(0);
