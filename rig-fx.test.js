'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const FX = require('./rig-fx.js');

// ---------------------------------------------------------------------------
// GLSL static checks. There is no GL in node, so these catch the mistakes a
// driver would reject: an int literal meeting a float (GLSL ES 3.00 has no
// implicit conversion), unbalanced braces, a uniform the JS sets that the
// shader never declared.
// ---------------------------------------------------------------------------
const SHADERS = { reflect: FX.FS_REFLECT, composite: FX.FS_COMPOSITE };

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}
function uniformsOf(src) {
  const out = new Map();
  for (const m of stripComments(src).matchAll(/\buniform\s+(\w+)\s+(\w+)\s*;/g)) out.set(m[2], m[1]);
  return out;
}

test('FX shaders are GLSL ES 3.00 with balanced braces and parentheses', () => {
  for (const [name, src] of Object.entries(SHADERS)) {
    assert.ok(src.startsWith('#version 300 es\n'), name + ': #version must be the first line');
    assert.match(src, /precision highp float;/, name);
    assert.match(src, /out vec4 oCol;/, name);
    assert.match(src, /in vec2 vUV;/, name + ': must take the rig vertex shader varying');
    const s = stripComments(src);
    for (const [o, c] of [['{', '}'], ['(', ')'], ['[', ']']]) {
      assert.equal(s.split(o).length, s.split(c).length, `${name}: unbalanced ${o}${c}`);
    }
  }
});

test('FX shaders never mix an int literal into float arithmetic', () => {
  for (const [name, src] of Object.entries(SHADERS)) {
    const lines = stripComments(src).split('\n');
    lines.forEach((line, i) => {
      if (/^\s*#/.test(line)) return;
      // Loop headers and the int counters they declare are int arithmetic.
      if (/\bfor\s*\(\s*int\b/.test(line)) return;
      // A bare integer (not part of a float, identifier or swizzle) next to an
      // arithmetic or comparison operator.
      const scrub = line.replace(/\bfloat\s*\(\s*\w+\s*\)/g, 'F');
      const bad = scrub.match(/(?:[-+*/<>]=?\s*|[^\w.])(\d+)(?![\d.eE\w])\s*(?=[-+*/<>);,])/g) || [];
      const real = bad.filter((t) => {
        const tok = t.trim();
        if (/^\(\d+\)$/.test(tok)) return false;
        // Constructor/function args like vec2(0.0, 1.0) never hit this; a bare
        // "0" or "1" in one would, which is exactly what we want to flag.
        return /\d/.test(tok);
      });
      assert.deepEqual(real, [], `${name}:${i + 1}: int literal in float context: ${line.trim()}`);
    });
  }
});

test('FX shaders: every declared uniform is used', () => {
  for (const [name, src] of Object.entries(SHADERS)) {
    const body = stripComments(src);
    for (const u of uniformsOf(src).keys()) {
      const uses = body.split(new RegExp('\\b' + u + '\\b')).length - 1;
      assert.ok(uses >= 2, `${name}: uniform ${u} is declared but never read`);
    }
  }
});

test('every uniform game.js sets on an FX program exists in that program', () => {
  const game = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');
  const start = game.indexOf('function glRigFxComposite(');
  assert.ok(start > 0, 'glRigFxComposite must exist');
  const end = game.indexOf('\nfunction ', start + 10);
  const fn = game.slice(start, end);
  const reflStart = fn.indexOf('fx.prog.refl'), compStart = fn.indexOf('fx.prog.comp');
  assert.ok(reflStart > 0 && compStart > reflStart);
  const segRefl = fn.slice(reflStart, compStart), segComp = fn.slice(compStart);
  const setBy = (seg) => new Set([...seg.matchAll(/p\._u\.(u\w+)/g)].map((m) => m[1])
    .concat([...seg.matchAll(/glRigBindTex\(gl, p, '(u\w+)'/g)].map((m) => m[1])));
  const check = (seg, src, label) => {
    const decl = uniformsOf(src);
    for (const u of setBy(seg)) assert.ok(decl.has(u), `${label}: game.js sets ${u}, shader does not declare it`);
    // glRigBindHgt() supplies these two.
    if (/glRigBindHgt\(gl, p\)/.test(seg)) { assert.ok(decl.has('uHgt')); assert.ok(decl.has('uHgtXf')); }
    // ...and every uniform the shader declares is fed by the JS.
    const fed = setBy(seg);
    if (/glRigBindHgt\(gl, p\)/.test(seg)) { fed.add('uHgt'); fed.add('uHgtXf'); }
    for (const u of decl.keys()) assert.ok(fed.has(u), `${label}: shader uniform ${u} is never set by game.js`);
  };
  check(segRefl, FX.FS_REFLECT, 'reflect');
  check(segComp, FX.FS_COMPOSITE, 'composite');
});

test('game.js keeps the original composite as the fallback path', () => {
  const game = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');
  assert.match(game, /if \(!glRigFxComposite\(gl, W, H, T\)\) \{\s*p = GLRig\.prog\.comp;/);
  assert.match(game, /GLRig\.prog\.comp\s+= glRigProgram\(gl, GLRIG_FS_COMPOSITE, 'composite'\);/);
  // An FX compile failure must not mark the base rig as failed.
  assert.match(game, /GLRig\.failure = keep;/);
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  assert.ok(html.indexOf('rig-fx.js') > 0 && html.indexOf('rig-fx.js') < html.indexOf('src="game.js"'),
    'rig-fx.js must load before game.js');
});

// ---------------------------------------------------------------------------
// Governor
// ---------------------------------------------------------------------------
test('governor holds full FX at 60 fps and sheds within about a second when frames drop', () => {
  const g = FX.createGovernor(0);
  for (let i = 0; i < 2000; i++) FX.govern(g, 16.7, 16.7);
  assert.equal(g.tier, 0, 'a steady 60 Hz frame never sheds');
  let frames = 0;
  while (g.tier === 0 && frames < 600) { FX.govern(g, 22, 22); frames++; }
  assert.equal(g.tier, 1);
  assert.ok(frames * 22 < 1000, `shed took ${frames * 22} ms`);
  // Sustained overload walks down to the floor -- and stops there: liquids
  // are never shed, however slow the rest of the game frame is.
  for (let i = 0; i < 6000; i++) FX.govern(g, 45, 45);
  assert.equal(g.tier, FX.TIER_MIN);
  const floor = FX.TIERS[g.tier];
  assert.ok(floor, 'the cheapest tier still runs the FX composite');
  assert.equal(floor.refl, false);
  assert.equal(floor.mist, false);
  assert.equal(floor.taps, 0);
});

test('governor recovers slowly and backs off when recovery does not hold', () => {
  const g = FX.createGovernor(2);
  let n = 0;
  while (g.tier === 2 && n < 5000) { FX.govern(g, 16.0, 16.0); n++; }
  assert.equal(g.tier, 1);
  assert.ok(n > 400, 'recovery needs several seconds of headroom');
  const wait = g.wait;
  // Immediately slow again: shed, and the next recovery waits longer.
  while (g.tier === 1) FX.govern(g, 25, 25);
  assert.equal(g.tier, 2);
  assert.equal(g.wait, wait * 2);
  // A single spike inside a good run does not shed anything.
  const h = FX.createGovernor(0);
  for (let i = 0; i < 100; i++) FX.govern(h, 16.7, 16.7);
  FX.govern(h, 120, 120);
  for (let i = 0; i < 100; i++) FX.govern(h, 16.7, 16.7);
  assert.equal(h.tier, 0);
});

test('tiers get strictly cheaper', () => {
  const live = FX.TIERS.filter(Boolean);
  for (let i = 1; i < live.length; i++) {
    assert.ok(live[i].taps <= live[i - 1].taps);
    assert.ok(live[i].steps <= live[i - 1].steps);
  }
  assert.equal(FX.TIER_MIN, FX.TIERS.length - 1);
  assert.ok(FX.TIERS.every(Boolean), 'no tier switches the liquids off');
  // Each marching tier still reaches the tallest thing the height buffer holds.
  for (const t of live.filter((q) => q.refl)) {
    let reach = 0, s = t.step0;
    for (let i = 0; i < t.steps; i++) { reach += s; s *= t.grow; }
    assert.ok(reach >= 140, `tier reaches only ${reach.toFixed(0)} units`);
  }
});

// ---------------------------------------------------------------------------
// Scene terms
// ---------------------------------------------------------------------------
test('rain wets only for rain weather, and dries slower than it wets', () => {
  assert.equal(FX.rainTarget('ACID_RAIN', true), 1);
  assert.equal(FX.rainTarget('SNOW', true), 0);
  assert.equal(FX.rainTarget('DUST', true), 0);
  assert.equal(FX.rainTarget('ACID_RAIN', false), 0);
  let w = 0, wetFrames = 0;
  while (w < 0.95) { w = FX.easeRain(w, 1, 16.7); wetFrames++; }
  let dryFrames = 0;
  while (w > 0.05) { w = FX.easeRain(w, 0, 16.7); dryFrames++; }
  assert.ok(dryFrames > wetFrames * 3, `dry ${dryFrames} vs wet ${wetFrames}`);
  assert.equal(FX.easeRain(0.001, 0, 16.7), 0, 'settles exactly');
});

test('sky reflection follows the day and stays in range', () => {
  const sky = [96, 112, 130];
  const noon = FX.skyReflection(sky, 1, 0), night = FX.skyReflection(sky, 0, 0);
  for (const c of [noon, night, FX.skyReflection(sky, 0.5, 1)]) for (const v of c) assert.ok(v >= 0 && v <= 1);
  assert.ok(noon[2] > night[2] * 3);
  assert.ok(night[2] > night[0], 'night sky is blue-leaning');
  const golden = FX.skyReflection(sky, 1, 1);
  assert.ok(golden[0] - golden[2] > noon[0] - noon[2], 'golden hour warms the reflected sky');
});

test('air density and mist are bounded and respond to weather', () => {
  const clear = FX.airDensity({ golden: 0, night: 0, weather: null, rain: 0, biome: 1 });
  const fog = FX.airDensity({ golden: 0, night: 0, weather: 'FOG', rain: 0, biome: 1 });
  const worst = FX.airDensity({ golden: 1, night: 1, weather: 'FOG', rain: 1, biome: 2 });
  assert.ok(clear < 0.03, 'clear noon air must barely touch the picture');
  assert.ok(fog > clear + 0.1);
  assert.ok(worst <= 0.32);
  const desert = FX.mistStrength({ golden: 1, night: 0, weather: null, rain: 0, biome: 3 });
  const marsh = FX.mistStrength({ golden: 1, night: 0, weather: null, rain: 0, biome: 2 });
  assert.ok(desert < marsh);
  assert.ok(FX.mistStrength({ golden: 1, night: 1, weather: 'FOG', rain: 1, biome: 2 }) <= 0.45);
  for (const v of FX.airTint([30, 36, 48], [96, 112, 130])) assert.ok(v > 0.3 && v <= 1);
});

test('mask is at most half the screen and never larger than MASK_MAX', () => {
  for (const [w, h] of [[1920, 1080], [412, 915], [3840, 2160], [10, 10]]) {
    const m = FX.maskSize(w, h);
    assert.ok(Math.max(m.w, m.h) <= Math.max(16, FX.MASK_MAX));
    assert.ok(m.w <= Math.max(16, Math.ceil(w / 2)) && m.h <= Math.max(16, Math.ceil(h / 2)));
    assert.ok(m.k > 0 && m.k <= 0.5);
  }
  assert.deepEqual(FX.maskSize(1920, 1080), { w: 640, h: 360, k: 1 / 3 });
});

// ---------------------------------------------------------------------------
// Water geometry and the mask painter
// ---------------------------------------------------------------------------
const VIEW = { l: 0, r: 2000, t: 0, b: 2000 };
function riverRow(y0, xs, propType = 'RIVER', h = 120) {
  return xs.map((x) => ({ x, y: y0 + Math.sin(x / 300) * 40, w: 114, h, isRiver: true, isWater: true, propType }));
}

test('riverRibbons joins a row of channel segments into one closed ribbon', () => {
  const segs = riverRow(600, [55, 165, 275, 385, 495]);
  const out = FX.riverRibbons(segs, VIEW, 1200);
  assert.equal(out.length, 1);
  const poly = out[0];
  assert.equal(poly.length, (segs.length + 2) * 2);
  // Top edge west->east, bottom edge back east->west, and the water's width is
  // the channel's visual half-width either side of the centreline.
  assert.equal(poly[0][0], 55 - 57);
  assert.equal(poly[poly.length - 1][0], 55 - 57);
  const half = 120 / 1.52;
  assert.ok(Math.abs((poly[1][1] + half) - segs[0].y) < 1e-9);
  const canal = FX.riverRibbons(riverRow(600, [62, 186], 'CANAL', 160), VIEW, 1200);
  assert.ok(Math.abs(canal[0][1][1] - (600 + Math.sin(62 / 300) * 40 - 80)) < 1e-9, 'a canal fills its walls');
});

test('riverRibbons bridges a crossing gap but splits rows and far-apart runs', () => {
  const withBridge = riverRow(600, [55, 165, 275, 600, 710]);   // 325-unit clear span
  assert.equal(FX.riverRibbons(withBridge, VIEW, 1200).length, 1);
  const farApart = riverRow(600, [55, 165, 1500, 1610]);
  assert.equal(FX.riverRibbons(farApart, VIEW, 1200).length, 2);
  const twoRows = riverRow(600, [55, 165]).concat(riverRow(1800, [55, 165]));
  assert.equal(FX.riverRibbons(twoRows, VIEW, 1200).length, 2);
  const offscreen = riverRow(600, [5000, 5110]);
  assert.equal(FX.riverRibbons(offscreen, VIEW, 1200).length, 0);
});

// A 2D context that records what was asked of it.
function recorder(w, h) {
  const calls = [];
  const ctx = {
    canvas: { width: w, height: h, tag: 'canvas' },
    globalCompositeOperation: 'source-over', globalAlpha: 1, fillStyle: '#000',
    calls,
  };
  const log = (name) => function (...a) {
    calls.push({ name, args: a, op: ctx.globalCompositeOperation, fill: ctx.fillStyle, alpha: ctx.globalAlpha });
  };
  for (const n of ['setTransform', 'fillRect', 'clearRect', 'beginPath', 'closePath', 'moveTo', 'lineTo',
    'ellipse', 'arc', 'rect', 'fill', 'drawImage']) ctx[n] = log(n);
  return ctx;
}
function env(extra) {
  return Object.assign({ camX: 0, camY: 0, zoom: 0.65, k: 1 / 3, view: VIEW, rowSize: 1200,
    buildings: [], bloodLayers: [], pools: [], puddles: [] }, extra);
}

test('paintLiquidMask: an empty scene clears to black and reports nothing', () => {
  const m = recorder(64, 36), s = recorder(64, 36);
  assert.equal(FX.paintLiquidMask(m, s, 64, 36, env()), 0);
  const clear = m.calls.find((c) => c.name === 'fillRect');
  assert.equal(clear.fill, '#000');
  assert.equal(clear.op, 'source-over');
  assert.ok(!m.calls.some((c) => c.name === 'fill'), 'nothing to fill');
  assert.equal(m.globalCompositeOperation, 'source-over', 'leaves the context as it found it');
});

test('paintLiquidMask: water red and additive, decks punched out, world transform applied', () => {
  const bs = riverRow(600, [55, 165, 275]).concat([
    { x: 900, y: 900, w: 300, h: 200, isPond: true, isWater: true, k: 0.3 },
    { x: 1200, y: 400, w: 200, h: 200, isPond: true, isWater: true },
    { x: 165, y: 600, w: 168, h: 260, isDeck: true },
    { x: 9000, y: 9000, w: 300, h: 200, isPond: true, isWater: true },   // off screen
  ]);
  const m = recorder(640, 360), s = recorder(640, 360);
  const n = FX.paintLiquidMask(m, s, 640, 360, env({ camX: 100, camY: 50, buildings: bs }));
  assert.equal(n, 3, 'two ponds in view and one ribbon');
  const waterFill = m.calls.find((c) => c.name === 'fill');
  assert.equal(waterFill.fill, 'rgb(255,0,0)');
  assert.equal(waterFill.op, 'lighter');
  const deck = m.calls.filter((c) => c.name === 'fillRect' && c.fill === '#000' && c.op === 'source-over');
  assert.equal(deck.length, 2, 'the clear plus the one deck');
  assert.deepEqual(deck[1].args, [165 - 84, 600 - 130, 168, 260]);
  const xf = m.calls.filter((c) => c.name === 'setTransform')[1].args;
  const s0 = 0.65 / 3;
  assert.deepEqual(xf.map((v) => +v.toFixed(9)), [s0, 0, 0, s0, -100 * s0, -50 * s0].map((v) => +v.toFixed(9)));
});

test('paintLiquidMask: blood is recoloured to the green channel through its own alpha', () => {
  const img = { tag: 'blood-surface' };
  const m = recorder(640, 360), s = recorder(640, 360);
  const n = FX.paintLiquidMask(m, s, 640, 360, env({
    bloodLayers: [{ img, x: 10, y: 20, w: 256, h: 256 }],
    pools: [{ x: 500, y: 500, r: 20, a: 0.5 }],
  }));
  assert.equal(n, 2);
  const draw = s.calls.find((c) => c.name === 'drawImage');
  assert.deepEqual(draw.args, [img, 10, 20, 256, 256]);
  const recolour = s.calls.find((c) => c.name === 'fillRect' && c.op === 'source-in');
  assert.equal(recolour.fill, 'rgb(0,255,0)');
  const add = m.calls.find((c) => c.name === 'drawImage');
  assert.equal(add.args[0], s.canvas);
  assert.equal(add.op, 'lighter');
  const pool = s.calls.find((c) => c.name === 'fill');
  assert.equal(pool.alpha, 0.5);
  assert.equal(s.globalCompositeOperation, 'source-over');
});

test('paintLiquidMask: puddles go to blue and fade with their life', () => {
  const m = recorder(64, 36), s = recorder(64, 36);
  const blobs = [{ ox: 0, oy: 0, sz: 20 }, { ox: 10, oy: 4, sz: 12 }];
  const n = FX.paintLiquidMask(m, s, 64, 36, env({
    puddles: [{ x: 300, y: 300, blobs, a: 0.4 }, { x: 0, y: 0, blobs, a: 0 }],
  }));
  assert.equal(n, 1, 'a dried-up puddle is skipped');
  const fill = m.calls.find((c) => c.name === 'fill');
  assert.equal(fill.fill, 'rgb(0,0,255)');
  assert.equal(fill.alpha, 0.4);
  assert.equal(m.calls.filter((c) => c.name === 'arc').length, 2);
  assert.equal(m.globalAlpha, 1);
});

test('?fx=0 is the A/B switch and RigFX is exported for the browser', () => {
  assert.equal(FX.enabled, true);
  assert.equal(globalThis.RigFX, FX);
});

// ---------------------------------------------------------------------------
// The game.js side, run for real. The FX functions are lifted out of game.js
// verbatim and executed against a recording WebGL mock, so a typo'd global or
// a wrong call order fails here instead of silently standing the FX down in
// the browser (glRigFxComposite() catches and falls back).
// ---------------------------------------------------------------------------
const vm = require('node:vm');
function loadGameFx() {
  const game = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');
  const a = game.indexOf('const _glFxTerms = {};');
  const b = game.indexOf('// The whole rig, one frame.', a);
  assert.ok(a > 0 && b > a, 'FX block must be present in game.js');
  return game.slice(a, b);
}
function mockGL() {
  const log = [];
  let n = 0;
  const enums = new Map();
  const gl = new Proxy({ log, enums }, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k === 'string' && /^[A-Z0-9_]+$/.test(k)) {   // GL enums: one distinct value per name
        if (!enums.has(k)) enums.set(k, 0x1000 + enums.size);
        return enums.get(k);
      }
      return (...args) => {
        log.push([k, args]);
        if (/^uniform/.test(k) && args[0] === undefined) throw new Error('uniform with no location: ' + k);
        if (k === 'createTexture' || k === 'createFramebuffer') return { id: ++n };
        return undefined;
      };
    }
  });
  return gl;
}
function fxSandbox(over) {
  const draws = [];
  const canvas = () => {
    const c = { width: 0, height: 0 };
    c.getContext = () => { const r = recorder(c.width, c.height); r.canvas = c; return r; };
    return c;
  };
  const sb = {
    RigFX: FX, Math, Number, Infinity, String, parseInt, console,
    document: { createElement: canvas },
    GLRig: { ms: 16.7, failure: '', boundTex: [], tex: { diffuse: { d: 1 } }, fbo: { light: { tex: { l: 1 } } } },
    glRigProgram: (gl, fs, tag) => {
      const _u = {};
      for (const name of uniformsOf(fs).keys()) _u[name] = { name };
      return { tag, _u, _samplerUnits: {} };
    },
    glRigTexture: () => ({ t: 1 }),
    glRigTarget: (gl, w, h) => ({ tex: { w, h }, fbo: { w, h }, w, h }),
    glRigUploadCanvas: () => {},
    glRigBindTex: (gl, p, name) => { if (!p._u[name]) throw new Error(p.tag + ' has no sampler ' + name); },
    glRigBindHgt: (gl, p) => { if (!p._u.uHgt || !p._u.uHgtXf) throw new Error(p.tag + ' has no height buffer'); },
    glRigDraw: (gl, p) => draws.push(p.tag),
    glRigHeightOrigin: () => 0,
    GLRIG_FULL: [-1, -1, 1, 1],
    width: 1280, height: 720, zoom: 0.65, camX: 0, camY: 0,
    viewLeft: 0, viewRight: 1969, viewTop: 0, viewBottom: 1108,
    CHUNK_SIZE: 1024, CHUNK_W: 1200, MASS_LEAN: 1.5, MASS_TILT: 0.62,
    activeBuildings: riverRow(600, [55, 165, 275]).concat([{ x: 900, y: 900, w: 300, h: 200, isPond: true, isWater: true, k: 0.4 }]),
    bloodChunks: { '0,0': { bx: 0, by: 0, pg: { width: 256, height: 256, canvas: { blood: 1 } } },
                   '9,9,B': { bx: 0, by: 0, pg: { width: 256, height: 256, canvas: {} } } },
    corpses: [{ x: 400, y: 400, poolAge: 200, blastBlood: false }],
    bloodPoolProgress: () => 0.5,
    waterPuddles: [{ x: 300, y: 300, r: 150, life: 300, blobs: [{ ox: 0, oy: 0, sz: 20 }] }],
    inView: () => true,
    weather: { kind: 'ACID_RAIN' }, isRaining: true,
    goldenHour: () => 0.2, currentBiome: 2, BIOME_ACTIVE: true, groundElev: () => 12,
    deltaTime: 16.7,
  };
  Object.assign(sb, over || {});
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(loadGameFx(), sb);
  return { sb, draws };
}
function terms() {
  return { sunX: 0.3, sunY: 0.4, sunZ: 0.86, sunR: 1, sunG: 1, sunB: 0.9, sunFlat: 0.4, ambS: 0.6,
           shadowU: 0.001, shadowV: -0.001, heightRange: 200, night: 0.1, day: 0.9,
           fog: [30, 36, 48, 26], hazeA: 0.03, vignette: 0.02,
           def: { sky: [96, 112, 130], climate: { cloud: 0.35 } }, underground: false };
}

test('game.js FX frame: reflection + composite run end to end against a mock GL', () => {
  const { sb, draws } = fxSandbox();
  const gl = mockGL();
  assert.equal(vm.runInContext('glRigFxInit', sb)(gl), true);
  vm.runInContext('glRigFxResize', sb)(gl, 640, 360);
  const fx = sb.GLRig.fx;
  assert.equal(fx.ok, true, fx.failure);
  const frame = vm.runInContext('glRigFxComposite', sb);
  for (let i = 0; i < 30; i++) {
    assert.equal(frame(gl, 1280, 720, terms()), true, fx.failure);
  }
  assert.equal(fx.failure, '');
  assert.ok(fx.liquids >= 4, 'river, pond, blood surfaces, corpse pool and puddle all reach the mask');
  assert.deepEqual(draws.slice(0, 2), ['fx.reflect', 'fx.composite']);
  assert.equal(draws.length, 60);
  assert.ok(fx.rain > 0 && fx.rain < 1, 'surfaces are wetting, not instantly soaked');
  // The mask and the light mip chain are refreshed every frame.
  assert.ok(gl.log.filter(([k]) => k === 'generateMipmap').length >= 60);
  // Half the 1280-wide screen; MASK_MAX only bites above 1280.
  assert.equal(fx.mw, 640);
  assert.equal(fx.mh, 360);
});

test('game.js FX frame: a dry, liquid-free scene skips the reflection pass', () => {
  const { sb, draws } = fxSandbox({ activeBuildings: [], bloodChunks: {}, corpses: [], waterPuddles: [], isRaining: false });
  const gl = mockGL();
  vm.runInContext('glRigFxInit', sb)(gl);
  vm.runInContext('glRigFxResize', sb)(gl, 640, 360);
  const frame = vm.runInContext('glRigFxComposite', sb);
  assert.equal(frame(gl, 1280, 720, terms()), true);
  assert.equal(frame(gl, 1280, 720, terms()), true);
  assert.deepEqual(draws, ['fx.composite', 'fx.composite']);
  // One upload of the empty mask, then none.
  const uploads = gl.log.filter(([k, a]) => k === 'activeTexture' && a[0] === gl.TEXTURE7);
  assert.equal(uploads.length, 1);
});

test('game.js FX frame: overload sheds to the liquids-only floor but keeps compositing; ?fx=0 and missing module fall back', () => {
  const { sb } = fxSandbox();
  const gl = mockGL();
  vm.runInContext('glRigFxInit', sb)(gl);
  vm.runInContext('glRigFxResize', sb)(gl, 640, 360);
  const frame = vm.runInContext('glRigFxComposite', sb);
  sb.GLRig.ms = 30; sb.deltaTime = 30;
  for (let i = 0; i < 2000; i++) {
    assert.equal(frame(gl, 1280, 720, terms()), true, 'a slow game frame never switches liquids off');
  }
  assert.equal(sb.GLRig.fx.gov.tier, FX.TIER_MIN);
  assert.equal(sb.GLRig.fx.ok, true, 'shed, not broken');

  FX.enabled = false;
  try {
    const fresh = fxSandbox();
    vm.runInContext('glRigFxInit', fresh.sb)(gl);
    vm.runInContext('glRigFxResize', fresh.sb)(gl, 640, 360);
    assert.equal(vm.runInContext('glRigFxComposite', fresh.sb)(gl, 1280, 720, terms()), false);
  } finally { FX.enabled = true; }

  const none = fxSandbox({ RigFX: undefined });
  assert.equal(vm.runInContext('glRigFxInit', none.sb)(gl), false);
  assert.equal(vm.runInContext('glRigFxComposite', none.sb)(gl, 1280, 720, terms()), false);
});

test('game.js FX init: a shader that fails to compile leaves the base rig healthy', () => {
  const { sb } = fxSandbox({
    glRigProgram: (gl, fs, tag) => { if (tag === 'fx.composite') { sb.GLRig.failure = tag + ': boom'; return null; } return { _u: {}, _samplerUnits: {} }; },
  });
  sb.GLRig.failure = '';
  assert.equal(vm.runInContext('glRigFxInit', sb)(mockGL()), false);
  assert.equal(sb.GLRig.failure, '', 'base rig failure line untouched');
  assert.match(sb.GLRig.fx.failure, /boom/);
  assert.equal(vm.runInContext('glRigFxComposite', sb)(mockGL(), 1280, 720, terms()), false);
});

test('game.js FX composite: a frame that throws retries later instead of switching FX off for good', () => {
  const { sb } = fxSandbox();
  const gl = mockGL();
  vm.runInContext('glRigFxInit', sb)(gl);
  vm.runInContext('glRigFxResize', sb)(gl, 640, 360);
  const fx = sb.GLRig.fx;
  const comp = vm.runInContext('glRigFxComposite', sb);
  const real = sb.glRigDraw;
  sb.glRigDraw = () => { throw new Error('flaky'); };
  assert.equal(comp(gl, 1280, 720, terms()), false);
  assert.equal(fx.ok, true, 'one bad frame does not disable FX');
  assert.match(fx.failure, /flaky/);
  sb.glRigDraw = real;
  let frames = 0;
  while (!comp(gl, 1280, 720, terms()) && frames < 1000) frames++;
  assert.ok(frames > 60 && frames < 400, `came back after ${frames} frames`);
  assert.equal(fx.errors, 0);
  // Something that throws every time gives up for good.
  sb.glRigDraw = () => { throw new Error('broken'); };
  for (let i = 0; i < 5000 && fx.ok; i++) comp(gl, 1280, 720, terms());
  assert.equal(fx.ok, false);
});

// ---------------------------------------------------------------------------
// Light-rig watchdog: standing down is a trial
// ---------------------------------------------------------------------------
function watchdogSandbox() {
  const game = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');
  const a = game.indexOf('let _glDownFor = 0');
  const b = game.indexOf('\n}\n', game.indexOf('function glRigWatchdog()')) + 3;
  assert.ok(a > 0 && b > a, 'watchdog block must be present in game.js');
  const c0 = game.indexOf("const GLRIG_SHED_MSG");
  const c1 = game.indexOf('const GLRIG_TRIAL_COST');
  const consts = game.slice(c0, game.indexOf('\n', c1) + 1);
  const sb = {
    Math, deltaTime: 16,
    GLRIG_LIGHT_TIERS: [24, 12, 6], GLRIG_SCALES: [1, 0.75, 0.5], GLRIG_LIGHTS_MIN: 6,
    GLRig: { ok: true, on: true, failure: '', ms: 16, slow: 0, fast: 0, tier: 0, lightTier: 0,
             lights: [], trial: null, lastTrial: null, holdOn: 0, holdFor: 1800, resize: false },
  };
  vm.createContext(sb);
  vm.runInContext(consts.replace(/^const /gm, 'var ') + game.slice(a, b).replace(/^let /gm, 'var '), sb);
  // One frame of the real ordering: clock at the top, watchdog at the end of a
  // frame the rig actually drew.
  sb.frame = (dt) => {
    sb.deltaTime = dt;
    vm.runInContext('glRigClock()', sb);
    if (sb.GLRig.on) vm.runInContext('glRigWatchdog()', sb);
  };
  return sb;
}

test('watchdog: when the frame is slow for reasons the rig is not, it comes back on and stays on', () => {
  const sb = watchdogSandbox();
  const R = sb.GLRig;
  let stoodDown = false;
  // A CPU-bound battle: 40 ms whether the rig runs or not.
  for (let i = 0; i < 3000 && !stoodDown; i++) { sb.frame(40); if (!R.on) stoodDown = true; }
  assert.ok(stoodDown, 'it does try standing down');
  assert.equal(R.tier, sb.GLRIG_SCALES.length - 1, 'only after every tier is spent');
  assert.ok(R.trial, 'standing down starts a trial');
  for (let i = 0; i < 200; i++) sb.frame(40);
  assert.equal(R.on, true, 'no gain from switching off: back on');
  assert.match(R.lastTrial.verdict, /not the cost/);
  // ...and it is left alone for the hold, however slow the frame stays.
  for (let i = 0; i < 1500; i++) { sb.frame(40); assert.equal(R.on, true); }
});

test('watchdog: when the rig really is the cost, it stays off and recovers the old way', () => {
  const sb = watchdogSandbox();
  const R = sb.GLRig;
  // GPU-bound: 40 ms with the rig, 14 ms without.
  let i = 0;
  while (R.on && i < 3000) { sb.frame(40); i++; }
  while (!R.lastTrial && i < 3000) { sb.frame(R.on ? 40 : 14); i++; }
  assert.match(R.lastTrial.verdict, /was the cost/);
  assert.equal(JSON.stringify(R.lastTrial.pairs), '[[14,40],[14,40]]', 'off/on measured twice');
  let back = 0;
  while (!R.on && back < 3000) { sb.frame(14); back++; }
  assert.equal(R.on, true, 'eventually recovered (the old ms < 17 path)');
  assert.ok(back > 600, `recovered after ${back} frames, the old slow way`);
  const sb2 = watchdogSandbox();
  for (let i = 0; i < 3000 && sb2.GLRig.on; i++) sb2.frame(40);
  for (let i = 0; i < 300; i++) sb2.frame(sb2.GLRig.on ? 40 : 14);
  assert.equal(sb2.GLRig.on, false, 'a real gain keeps it off through the trial');
  assert.equal(sb2.GLRig.failure, 'stood down: frame budget');
});

test('watchdog: a fight that eases during the trial does not pass for the rig\'s cost', () => {
  const sb = watchdogSandbox();
  const R = sb.GLRig;
  for (let i = 0; i < 3000 && R.on; i++) sb.frame(40);
  assert.ok(R.trial, 'trial started');
  // The battle calms down right as the rig switches off, whatever the rig does:
  // the old before/after comparison read this as "the rig was the cost".
  let i = 0;
  while (R.trial && i < 1000) { sb.frame(i < 45 ? 22 : 18); i++; }
  assert.equal(R.on, true, 'back on: the rig is not slower in both pairs');
  assert.match(R.lastTrial.verdict, /not the cost/);
  assert.equal(R.lastTrial.pairs.length, 2);
});

// ---------------------------------------------------------------------------
// Frame profiler
// ---------------------------------------------------------------------------
test('frame profiler: laps, per-type AI and counts land in a report every window', () => {
  const game = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');
  const a = game.indexOf('const PROF_WINDOW');
  const b = game.indexOf('function draw() {', a);
  assert.ok(a > 0 && b > a);
  let now = 0;
  const sb = { Math, Object, deltaTime: 20, performance: { now: () => now },
               location: { search: '?graphics=1' },
               enemiesList: [{ hp: 5 }, { hp: 5, isFriendly: true }, { hp: 5, isCityCivilian: true }, { hp: 0 }],
               townCitizens: [1, 2], bullets: [1], particles: [1, 2, 3], corpses: [] };
  vm.createContext(sb);
  vm.runInContext(game.slice(a, b).replace(/^const /gm, 'var '), sb);
  const run = (code) => vm.runInContext(code, sb);
  for (let f = 0; f < 120; f++) {
    run('profStart()');
    now += 3; run("profLap('world')");
    now += 9; run("profAI('RIFLE', 6); profAI('RIFLE', 1); profLap('ent.ai+queue')");
    run('profEndFrame()');
  }
  const R = run('FrameProf.report');
  assert.ok(R, 'report after one window');
  assert.equal(R.fps, 50);
  assert.equal(R.sections.world, 3);
  assert.equal(R.sections['ent.ai+queue'], 9);
  assert.equal(R.unmeasuredMs, 8);
  assert.equal(R.aiByType[0].type, 'RIFLE');
  assert.equal(R.aiByType[0].ms, 7);
  assert.equal(R.aiByType[0].perFrame, 2);
  assert.equal(R.counts.hostile, 1);
  assert.equal(R.counts.friendly, 1);
  assert.equal(R.counts.cityCivilians, 1);
  // Laps outside a started frame are ignored, and ?prof=0 switches it off.
  run("profLap('stray')");
  assert.equal(run("FrameProf.acc.stray"), undefined);
  const off = { Math, Object, location: { search: '?prof=0' } };
  vm.createContext(off);
  vm.runInContext(game.slice(a, b).replace(/^const /gm, 'var '), off);
  assert.equal(vm.runInContext('FrameProf.on', off), false);
});

test('particle paints hand p5 the same colour string, made once', () => {
  const game = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');
  const a = game.indexOf('const PARTICLE_PAINT_MAX');
  const b = game.indexOf('\n}\n', game.indexOf('function particlePaint(', a)) + 3;
  let built = 0;
  class Color { constructor(r, g, b, al) { this.levels = [r, g, b, al]; }
    toString(f) { built++; return f === '#rrggbb' ? '#hex' : `rgba(${this.levels[0]},${this.levels[1]},${this.levels[2]},${this.levels[3] / 255})`; } }
  const sb = { Math, Map, Object, p5: {}, color: (r, g, bb, al) => new Color(r, g, bb, al) };
  vm.createContext(sb);
  vm.runInContext(game.slice(a, b).replace(/^const /gm, 'var '), sb);
  const p = sb.particlePaint([150, 20, 20], 128);
  const want = new Color(150, 20, 20, 128).toString();
  built = 0;
  for (let i = 0; i < 100; i++) assert.equal(p.toString(), want);
  assert.equal(built, 0, 'no string rebuilt per fill');
  assert.equal(p.toString('#rrggbb'), '#hex', 'other formats still answer as before');
  assert.equal(sb.particlePaint([150, 20, 20], 128), p, 'still the cached paint');
});

test('rig GPU timers: per-stage results arrive later, and a failing timer never breaks the rig', () => {
  const game = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');
  const a = game.indexOf('const _rigGpu = {');
  const b = game.indexOf('\n// The trial alternates');
  const subs = [];
  const sb = { FrameProf: { live: true }, profSub: (k, v) => subs.push([k, v]) };
  vm.createContext(sb);
  vm.runInContext(game.slice(a, b).replace(/^const /gm, 'var '), sb);
  let id = 0, ready = false;
  const ext = { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 };
  const gl = { QUERY_RESULT_AVAILABLE: 3, QUERY_RESULT: 4, getExtension: () => ext, createQuery: () => ({ id: ++id }),
               beginQuery() {}, endQuery() {}, getParameter: () => false,
               getQueryParameter: (q, p) => p === 3 ? ready : 2e6 };
  const frame = () => { assert.equal(sb.rigGpuStart(gl), true);
    for (const st of ['paintHeight', 'uploadFrame', 'normal', 'sun', 'lamps']) sb.rigGpuMark(gl, st, false);
    sb.rigGpuMark(gl, 'composite', true); };
  frame();
  assert.equal(subs.length, 0, 'nothing read in the frame it was issued');
  ready = true; frame();
  assert.ok(subs.some(([k, v]) => k === 'gpu.sun' && v === 2), 'gpu.sun = 2 ms, a frame later');
  // A throwing driver switches the timers off instead of throwing into the rig.
  gl.beginQuery = () => { throw new Error('INVALID_OPERATION'); };
  assert.equal(sb.rigGpuStart(gl), false);
  assert.doesNotThrow(() => sb.rigGpuMark(gl, 'sun', false));
  assert.equal(sb.rigGpuStart(gl), false, 'off for the session');
});
