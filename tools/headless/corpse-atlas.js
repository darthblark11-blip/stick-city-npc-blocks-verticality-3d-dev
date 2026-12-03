'use strict';
// The corpse atlas end to end, headless: level 1 at noon, a pile of bodies
// in every state the guns leave them in (death types 0-20, blasts, falling
// and lying still), drawn by the game's own updateCorpses() on the recording
// WebGL mock. Checks, with the corpse atlas on and off:
//  - the corpse draw is the same: every Player3D.draw() by its inputs, every
//    p5 drawing call, every call or property set on the game canvas;
//  - every corpse's state at the end of every frame is the same (the atlas
//    pass only fills, a little early, the caches the draw fills anyway), and
//    the atlas pass spawns no particle and draws no random number;
// and reports how many model draws came from the atlas.
//   HEADLESS_NATIVE=1 node tools/headless/corpse-atlas.js [frames]
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { load, stub } = require('./load.js');
const ROOT = path.resolve(__dirname, '..', '..');
const T = fs.readFileSync(path.join(ROOT, 'player3d-batch.test.js'), 'utf8');
const mockGL = new Function(T.slice(T.indexOf('const ENUMS'), T.indexOf('function loadPlayer3D')) + '; return mockGL;')();
const FRAMES = +(process.argv[2] || 70);
const MODE = process.env.CORPSE_ATLAS === '0' ? 'off' : 'on';

function plain(v) {
  if (v === null || v === undefined || typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  if (v && Array.isArray(v.levels)) return ['rgba', ...v.levels];
  if (Array.isArray(v) || ArrayBuffer.isView(v)) return Array.from(v, plain);
  return typeof v;
}
const digest = (o) => crypto.createHash('sha1').update(JSON.stringify(o)).digest('hex').slice(0, 16);
function drawInputs(s, o) {
  o = o || {};
  const pick = (x, keys) => x ? keys.map((k) => plain(x[k])) : null;
  return digest({
    parts: (s && s.parts || []).map((p) => [p.mesh, p.part || p.name, plain(p.matrix), plain(p.color), p.alpha,
      !!p.noInk, !!p.overrideMaterials, p.materials ? Object.keys(p.materials).map((k) => [k, plain(p.materials[k])]) : null]),
    stains: (s && s.stains || []).map((t) => [t.x, t.y, t.size, t.part, plain(t.color), !!t.align]),
    origin: s && s.worldOrigin ? [s.worldOrigin.x, s.worldOrigin.y, s.worldOrigin.z] : null,
    opts: pick(o, ['mode', 'enemy', 'npc', 'weapon', 'view', 'resolutionScale', 'outline', 'fall', 'skeleton']),
    lighting: o.lighting ? [plain(o.lighting.direction), o.lighting.contrast] : null,
    shade: pick(o.shade, ['tint', 'boxes', 'tops', 'dir', 'soft', 'spans', 'discs', 'leaf']),
    cast: o.cast ? [plain(o.cast.matrix), plain(o.cast.color)] : null,
  });
}
// A corpse's state, deep (cycles and the source actor's internals cut off).
function stateOf(c) {
  const seen = new WeakSet();
  const walk = (v, d) => {
    if (v === null || typeof v !== 'object') return typeof v === 'function' ? 'fn' : v;
    if (seen.has(v)) return '<cycle>';
    seen.add(v);
    if (d > 5) return '<deep>';
    if (Array.isArray(v) || ArrayBuffer.isView(v)) return Array.from(v, (x) => walk(x, d + 1));
    const o = {};
    for (const k of Object.keys(v).sort()) o[k] = walk(v[k], d + 1);
    return o;
  };
  return digest(walk(c, 0));
}

let tracing = false, trace = [], dry = () => false;
const rec = (e) => { if (tracing && !dry()) trace.push(JSON.stringify(e)); };
function gameContext() {
  let m = [1, 0, 0, 1, 0, 0]; const stack = [];
  const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  const t = { canvas: { width: 1280, height: 720 }, globalAlpha: 1,
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
    getTransform: () => ({ a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] }),
    setTransform: (a, b, c, d, e, f) => { m = typeof a === 'object' ? [a.a, a.b, a.c, a.d, a.e, a.f] : [a, b, c, d, e, f]; },
    resetTransform: () => { m = [1, 0, 0, 1, 0, 0]; },
    save: () => stack.push(m.slice()), restore: () => { if (stack.length) m = stack.pop(); },
    translate: (x, y) => { m = mul(m, [1, 0, 0, 1, x, y]); },
    scale: (x, y = x) => { m = mul(m, [x, 0, 0, y, 0, 0]); },
    rotate: (r) => { const c = Math.cos(r), s = Math.sin(r); m = mul(m, [c, s, -s, c, 0, 0]); },
    transform: (a, b, c, d, e, f) => { m = mul(m, [a, b, c, d, e, f]); } };
  const own = {};
  return new Proxy(t, {
    get: (o, k) => {
      if (k === 'drawingContext') return undefined;
      if (k in own) return own[k];
      if (k === 'drawImage') return (...a) => rec(['drawImage', ...(a.length === 9 ? a.slice(3) : a.slice(1)).map(plain)]);
      const v = o[k];
      if (typeof v === 'function') return (...a) => { if (k !== 'getTransform' && k !== 'getImageData') rec(['ctx.' + String(k), ...a.map(plain)]); return v(...a); };
      if (v !== undefined || typeof k !== 'string') return v;
      return (...a) => { rec(['ctx.' + k, ...a.map(plain)]); return stub('ctx.' + k); };
    },
    set: (o, k, v) => { if (typeof v === 'function') own[k] = v; else { rec(['set', k, plain(v)]); o[k] = v; } return true; },
    has: (o, k) => k in own || k in o,
    getOwnPropertyDescriptor: (o, k) => (k in own ? { value: own[k], writable: true, configurable: true, enumerable: true } : Reflect.getOwnPropertyDescriptor(o, k)),
    deleteProperty: (o, k) => { delete own[k]; return true; },
  });
}
function ctx2d() {
  const t = { canvas: { width: 1280, height: 720 }, globalAlpha: 1, drawImage() {},
              getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
              getTransform: () => ({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }) };
  return new Proxy(t, { get: (o, k) => (k === 'drawingContext' ? undefined : k in o ? o[k] : (typeof k === 'string' ? () => stub('ctx.' + k) : undefined)) });
}

const gl = mockGL(), game = gameContext();
const element = () => new Proxy({ width: 32, height: 32, style: {}, addEventListener() {},
                                  getContext: (k) => (k === 'webgl2' ? gl : ctx2d()) },
  { get: (o, k) => (k in o ? o[k] : (typeof k === 'string' ? stub('element.' + k) : undefined)) });
const P5_DRAWING = ['fill', 'noFill', 'stroke', 'noStroke', 'strokeWeight', 'ellipse', 'rect', 'line', 'arc', 'triangle',
  'quad', 'point', 'beginShape', 'endShape', 'vertex', 'bezierVertex', 'curveVertex', 'text', 'textSize', 'textAlign',
  'image', 'tint', 'noTint', 'blendMode', 'circle', 'square', 'bezier', 'curve', 'erase', 'noErase', 'strokeCap',
  'strokeJoin', 'imageMode', 'rectMode', 'ellipseMode', 'shearX', 'shearY', 'textLeading', 'textStyle', 'textFont',
  'beginContour', 'endContour', 'quadraticVertex', 'clear', 'background'];
const globals = {};
for (const n of P5_DRAWING) globals[n] = (...a) => { rec([n, ...a.map(plain)]); return stub(n); };
const search = MODE === 'off' ? '?p3datlas=1&p3dcorpseatlas=0' : '?p3datlas=1';
const h = load({ seed: 7, search, globals: { ...globals, bezierPoint: () => 0, bezierTangent: () => 0,
  degrees: (r) => r * 180 / Math.PI, drawingContext: game, millis: () => 0, radians: (d) => d * Math.PI / 180,
  push: () => { rec(['push']); game.save(); }, pop: () => { rec(['pop']); game.restore(); },
  translate: (x, y) => { rec(['translate', x, y]); game.translate(x, y); },
  scale: (x, y) => { rec(['scale', x, y]); game.scale(x, y === undefined ? x : y); },
  rotate: (r) => { rec(['rotate', r]); game.rotate(r); },
  resetMatrix: () => game.resetTransform(),
  __traceDraw: (s, o) => rec(['Player3D.draw', drawInputs(s, o)]), __stateOf: stateOf,
  document: { createElement: element, addEventListener() {}, body: stub('body'), getElementById: () => null,
              querySelector: () => null, documentElement: stub('docEl') } } });
const r = (c) => h.run(c);
dry = () => { try { return !!r('corpseDryRunActive()'); } catch (_) { return false; } };
r(`{ const draw = Player3D.draw; Player3D.draw = (s, t, o) => { __traceDraw(s, o); return draw(s, t, o); }; }
   player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(1);
   width = 1280; height = 720; zoom = 0.66; started = true; doTick = true;
   player.x = 1200; player.y = 1200; worldTimeMs = DAY_MS * 0.5;
   var __cam = () => { camX = player.x - (width / 2) / zoom; camY = player.y - (height / 2) / zoom;
     viewLeft = camX; viewRight = camX + width / zoom; viewTop = camY; viewBottom = camY + height / zoom; };
   __cam(); enemiesList.length = 0; corpses.length = 0;
   var __victims = [], __bad = [], __randoms = 0, __particlesAdded = 0, __prepared = 0;
   const kinds = ['NORMAL', 'ARMORED_STANDARD', 'FEMALE_PISTOL', 'NM0_ROOKIE'];
   for (let k = 0; __victims.length < 18 && k < 4000; k++) {
     const x = player.x + (Math.random() - .5) * 1100, y = player.y + (Math.random() - .5) * 650;
     const c = new Character(x, y, false, kinds[__victims.length % kinds.length]);
     if (c.checkCol(x, y)) continue;
     c.isMilitary = true; c.aimAngle = Math.random() * 6.28; c.walkCycle = k;
     __victims.push(c);
   }
   'ok'`);
r(`Player3D.measureSnapshot(player3DPose(__victims[0]))`);
// The victims are drawn as living figures first, so their bodies are the model's.
for (let f = 2; f <= 4; f++) r(`frameCount = ${f}; __cam(); updateActiveWorld();
  drawingContext.resetTransform(); drawingContext.scale(zoom, zoom); drawingContext.translate(-camX, -camY);
  _depthOn = true; _depthActors.length = 0; for (const c of __victims) _depthActors.push(c); drawDepthSorted(); _depthOn = false;`);
// Every way a gun leaves a body.
r(`const deaths = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 13, 14, 18, 19, 20];
   __victims.forEach((e, i) => {
     const a = i * 0.7;
     const c = i >= deaths.length ? explosionCorpse(e, a) :
       new Corpse(e.x, e.y, e.moveAngle || 0, e.aimAngle || 0, e.shirtCol, e.pantsCol, deaths[i], a, e.decals,
                  e.currentWeapon, a, e.eType, e.bodyW, e.bodyH, e);
     corpses.push(c);
   });
   // The atlas pass, checked: it must change nothing.
   { const prep = player3DPrepareCorpseAtlas;
     player3DPrepareCorpseAtlas = function (list) {
       const n = particles.length, rnd = Math.random;
       let calls = 0; Math.random = function () { calls++; return rnd.apply(this, arguments); };
       let out; try { out = prep(list); } finally { Math.random = rnd; }
       __randoms += calls; __particlesAdded += particles.length - n;
       if (out) __prepared += out.size;
       return out;
     }; }
   JSON.stringify({ corpses: corpses.length, ready: corpses.filter((c) => player3DCorpseReady(window, c)).length })`);
const frames = [], states = [];
for (let f = 5; f < 5 + FRAMES; f++) {
  trace = [];
  r(`frameCount = ${f}; deltaTime = 1000 / 60; __cam();
     drawingContext.resetTransform(); drawingContext.scale(zoom, zoom); drawingContext.translate(-camX, -camY);`);
  tracing = true;
  r(`updateCorpses()`);
  tracing = false;
  frames.push(trace);
  states.push(r(`corpses.map(__stateOf).join(',')`));
  gl.st.draws.length = 0;
}
const out = JSON.parse(r(`JSON.stringify({ corpses: corpses.length,
  falling: corpses.filter((c) => !c.isStatic).length, hits: Player3D.stats.atlasHits,
  misses: Player3D.stats.atlasExpectedMisses, prepared: __prepared, draws: Player3D.stats.draws,
  randoms: __randoms, particlesAdded: __particlesAdded,
  why: Player3D.stats.atlasMissWhy || {} })`));
out.mode = MODE; out.steps = frames.reduce((n, t) => n + t.length, 0);
out.trace = digest(frames); out.state = digest(states);
console.log(JSON.stringify(out));
if (process.env.CORPSE_TRACE_OUT) fs.writeFileSync(process.env.CORPSE_TRACE_OUT, JSON.stringify(frames));
