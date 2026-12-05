'use strict';
// Loads game.js in Node with p5 stand-ins, so real game code can be run and
// profiled without a browser. Unknown globals resolve to a forgiving stub.
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..', '..');
function stub(name) {
  const f = function () { return stub(name + '()'); };
  return new Proxy(f, {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === 'valueOf') return () => 0;
      if (k === 'toString') return () => '[stub ' + name + ']';
      if (k === 'length') return 0;
      if (k in t) return t[k];
      return stub(name + '.' + String(k));
    },
    apply() { return stub(name + '()'); },
    construct() { return stub('new ' + name); },
  });
}
function makeColor(r, g, b, a) {
  if (Array.isArray(r)) [r, g, b, a] = r;
  if (g === undefined) { g = r; b = r; }
  const levels = [r | 0, g | 0, b | 0, a === undefined ? 255 : a | 0];
  return { levels, _array: levels.map((v) => v / 255), toString() { return `rgba(${levels})`; } };
}
function load(opts = {}) {
  const missing = new Set();
  const base = {
    console, Math, JSON, Date, Number, String, Boolean, Array, Object, Symbol, Map, Set, WeakMap, WeakSet, Promise,
    Error, TypeError, RangeError, Float32Array, Float64Array, Int32Array, Uint8Array, Uint16Array, Uint32Array,
    Uint8ClampedArray, Int8Array, Int16Array, ArrayBuffer, DataView, Proxy, Reflect, parseInt, parseFloat, isFinite, isNaN,
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, requestAnimationFrame: () => 0,
    performance: { now: () => Number(process.hrtime.bigint()) / 1e6 },
    location: { search: opts.search || '', href: 'http://x/', protocol: 'http:' },
    navigator: { userAgent: 'node', getGamepads: () => [] },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { createElement: () => stub('element'), addEventListener() {}, body: stub('body'), getElementById: () => null,
                querySelector: () => null, documentElement: stub('docEl') },
    addEventListener() {}, removeEventListener() {},
    PI: Math.PI, TWO_PI: Math.PI * 2, HALF_PI: Math.PI / 2, QUARTER_PI: Math.PI / 4,
    sin: Math.sin, cos: Math.cos, tan: Math.tan, atan2: Math.atan2, atan: Math.atan, sqrt: Math.sqrt, abs: Math.abs,
    floor: Math.floor, ceil: Math.ceil, round: Math.round, min: Math.min, max: Math.max, pow: Math.pow, exp: Math.exp,
    log: Math.log, sq: (x) => x * x,
    dist: (a, b, c, d) => Math.hypot(c - a, d - b), lerp: (a, b, t) => a + (b - a) * t,
    constrain: (v, a, b) => Math.max(a, Math.min(b, v)),
    map: (v, a, b, c, d) => c + (d - c) * (v - a) / (b - a),
    random: (a, b) => { const r = Math.random(); if (Array.isArray(a)) return a[Math.floor(r * a.length)];
                        if (a === undefined) return r; if (b === undefined) return r * a; return a + r * (b - a); },
    noise: () => 0.5, randomSeed() {}, noiseSeed() {},
    color: makeColor, lerpColor: (a) => a, red: (c) => c.levels[0], green: (c) => c.levels[1], blue: (c) => c.levels[2],
    alpha: (c) => c.levels[3],
    createVector: (x = 0, y = 0, z = 0) => ({ x, y, z }),
    frameCount: 1, deltaTime: 16.7, width: 1280, height: 720, mouseX: 0, mouseY: 0, touches: [],
    CENTER: 'center', LEFT: 'left', RIGHT: 'right', TOP: 'top', BOTTOM: 'bottom', BASELINE: 'alphabetic', CLOSE: 'close',
    CORNER: 'corner', CORNERS: 'corners', RADIUS: 'radius', ROUND: 'round', SQUARE: 'square', PROJECT: 'project',
    MITER: 'miter', BEVEL: 'bevel', ADD: 'lighter', MULTIPLY: 'multiply', SCREEN: 'screen', BLEND: 'source-over',
    REMOVE: 'destination-out', DEGREES: 'degrees', RADIANS: 'radians', P2D: 'p2d', WEBGL: 'webgl', PIE: 'pie', CHORD: 'chord',
    OPEN: 'open',
  };
  const sandbox = new Proxy(base, {
    has(t, k) { return true; },
    get(t, k) {
      if (k in t) return t[k];
      if (k === Symbol.unscopables) return undefined;
      if (typeof k === 'string' && k !== 'undefined') { missing.add(k); }
      return undefined;
    },
  });
  // opts.native: run in Node's own global scope rather than a vm context. A vm
  // context reaches every global (Math, every game function) through an
  // interceptor, which makes global-heavy code look tens of times slower than
  // it is in a browser; a profile wants native. One game per process.
  const native = !!(opts.native || process.env.HEADLESS_NATIVE);
  if (native) { base.window = globalThis; base.self = globalThis; delete base.globalThis; }
  else { base.window = base; base.globalThis = base; base.self = base; }
  const ctx = native ? null : vm.createContext(base);
  // p5 drawing functions are no-ops that return stubs.
  for (const n of ['push', 'pop', 'translate', 'rotate', 'scale', 'fill', 'noFill', 'stroke', 'noStroke', 'strokeWeight',
                   'ellipse', 'rect', 'line', 'arc', 'triangle', 'quad', 'point', 'beginShape', 'endShape', 'vertex',
                   'bezierVertex', 'curveVertex', 'text', 'textSize', 'textAlign', 'textFont', 'textStyle', 'textWidth',
                   'image', 'tint', 'noTint', 'imageMode', 'rectMode', 'ellipseMode', 'blendMode', 'background', 'clear',
                   'resetMatrix', 'applyMatrix', 'erase', 'noErase', 'circle', 'square', 'strokeCap', 'strokeJoin',
                   'createGraphics', 'createCanvas', 'pixelDensity', 'displayDensity', 'loadPixels', 'updatePixels',
                   'frameRate', 'noSmooth', 'smooth', 'cursor', 'noCursor', 'loadImage', 'loadFont', 'shuffle'])
    base[n] = n === 'textWidth' ? () => 10 : n === 'pixelDensity' || n === 'displayDensity' ? () => 1 :
              n === 'frameRate' ? () => 60 : n === 'shuffle' ? (a) => a : () => stub(n);
  base.drawingContext = stub('drawingContext');
  // Stand-ins that must be in place before game.js runs (a WebGL mock behind
  // document.createElement, a real-ish drawingContext, missing p5 helpers).
  if (opts.globals) Object.assign(base, opts.globals);
  const files = opts.files || ['player3d-refinement.js', 'terrain-heightfield.js', 'terrain-physics.js',
                               'terrain-renderer.js', 'elevated-terrain.js', 'terrain-relief.js', 'rig-fx.js', 'game.js'];
  // Deterministic randomness, so two builds can be compared step for step.
  if (opts.seed !== undefined) {
    let st = opts.seed >>> 0 || 1;
    const rnd = () => { st ^= st << 13; st >>>= 0; st ^= st >>> 17; st ^= st << 5; st >>>= 0; return st / 4294967296; };
    if (native) Math.random = rnd; else base.Math = Object.create(Math, { random: { value: rnd } });
  }
  if (native) for (const k of Object.keys(base)) {
    if (k === 'Math' || k === 'console' || globalThis[k] === base[k]) continue;
    try { Object.defineProperty(globalThis, k, { value: base[k], writable: true, configurable: true, enumerable: true }); }
    catch (_) { try { globalThis[k] = base[k]; } catch (__) {} }
  }
  const runIn = (code, filename) => native ? vm.runInThisContext(code, filename ? { filename } : undefined)
                                           : vm.runInContext(code, ctx, filename ? { filename } : undefined);
  for (const f of files) {
    const src = (opts.sources && opts.sources[f]) || fs.readFileSync(path.join(ROOT, f), 'utf8');
    try { runIn(src, f); }
    catch (e) { throw new Error(f + ': ' + (e && e.stack || e)); }
  }
  return { ctx, missing, native, run: (code) => runIn(code) };
}
module.exports = { load, stub };
if (require.main === module) {
  const t0 = Date.now();
  const h = load();
  console.log('loaded in', Date.now() - t0, 'ms');
  console.log('player3DPose:', typeof h.run('player3DPose'), ' Character:', typeof h.run('Character'));
}
