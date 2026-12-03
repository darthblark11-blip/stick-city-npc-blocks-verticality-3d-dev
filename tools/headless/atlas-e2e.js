'use strict';
// The frame atlas end to end, headless: the real atlas pass
// (player3DPrepareAtlas) and the real depth pass (Character.show()) for a
// crowd of soldiers, some crouched or prone, on the recording WebGL mock from
// player3d-batch.test.js. Reports how many predicted figures came from the
// atlas, and checks that the depth pass is the same with the atlas on and off:
//  - every Player3D.draw() it makes, by its inputs (each part's mesh, matrix,
//    colour, alpha and materials, the wounds, and the size, shade, cast and
//    view options), and
//  - every p5 drawing call and every call or property set on the game canvas
//    (an image drawn onto it by its source size, place and size).
//
//   node tools/headless/atlas-e2e.js            this build, atlas on vs off
//   node tools/headless/atlas-e2e.js HEAD~1     ... and that build as well
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execSync } = require('child_process');
const { load, stub } = require('./load.js');
const ROOT = path.resolve(__dirname, '..', '..');
const T = fs.readFileSync(path.join(ROOT, 'player3d-batch.test.js'), 'utf8');
const mockGL = new Function(T.slice(T.indexOf('const ENUMS'), T.indexOf('function loadPlayer3D')) + '; return mockGL;')();

const P5_DRAWING = ['push', 'pop', 'translate', 'rotate', 'scale', 'fill', 'noFill', 'stroke', 'noStroke', 'strokeWeight',
  'ellipse', 'rect', 'line', 'arc', 'triangle', 'quad', 'point', 'beginShape', 'endShape', 'vertex', 'bezierVertex',
  'curveVertex', 'text', 'textSize', 'textAlign', 'image', 'tint', 'noTint', 'blendMode', 'circle', 'square', 'bezier',
  'curve', 'erase', 'noErase', 'strokeCap', 'strokeJoin', 'imageMode', 'rectMode', 'ellipseMode'];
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
    parts2: [plain(o.includeParts), plain(o.excludeParts)],
    lighting: o.lighting ? [plain(o.lighting.direction), o.lighting.contrast] : null,
    shade: pick(o.shade, ['tint', 'boxes', 'tops', 'dir', 'soft', 'spans', 'discs', 'leaf']),
    cast: o.cast ? [plain(o.cast.matrix), plain(o.cast.color)] : null,
  });
}

function ctx2d() {
  const t = { drawingContext: undefined, canvas: { width: 1280, height: 720 }, globalAlpha: 1, drawImage() {},
              getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
              getTransform: () => ({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }) };
  return new Proxy(t, { get: (o, k) => (k in o ? o[k] : (typeof k === 'string' ? () => stub('ctx.' + k) : undefined)) });
}

function run(label, gameSrc, atlas) {
  const gl = mockGL(), noop = () => {};
  let tracing = false, trace = [], canvasDraws = 0;
  const frames = [];
  const rec = (entry) => { if (tracing) trace.push(JSON.stringify(entry)); };
  // The game canvas: every call and property set, while tracing.
  const inner = ctx2d();
  const gameCtx = new Proxy({}, {
    get: (o, k) => {
      if (k === 'drawImage') return (...a) => { canvasDraws++; rec(['drawImage', ...(a.length === 9 ? a.slice(3) : a.slice(1)).map(plain)]); };
      const v = inner[k];
      if (typeof v === 'function' && typeof k === 'string' && k !== 'getTransform' && k !== 'getImageData')
        return (...a) => { rec(['ctx.' + k, ...a.map(plain)]); return v(...a); };
      return v;
    },
    set: (o, k, v) => { rec(['set', k, plain(v)]); inner[k] = v; return true; },
  });
  const element = () => new Proxy({ width: 32, height: 32, style: {}, addEventListener() {},
                                    getContext: (k) => (k === 'webgl2' ? gl : ctx2d()) },
    { get: (o, k) => (k in o ? o[k] : (typeof k === 'string' ? stub('element.' + k) : undefined)) });
  const globals = {
    drawingContext: gameCtx, radians: (d) => d * Math.PI / 180, degrees: (r) => r * 180 / Math.PI, millis: () => 0,
    bezierPoint: () => 0, bezierTangent: () => 0, shearX: noop, shearY: noop, textLeading: noop,
    document: { createElement: element, addEventListener() {}, body: stub('body'), getElementById: () => null,
                querySelector: () => null, documentElement: stub('docEl') },
    __trace: (on) => { tracing = !!on; },
    __traceDraw: (s, o) => rec(['Player3D.draw', drawInputs(s, o)]),
  };
  for (const n of P5_DRAWING) globals[n] = (...a) => { rec([n, ...a.map(plain)]); return stub(n); };
  const h = load({ seed: 7, search: atlas ? '?p3datlas=1' : '?p3datlas=0', sources: gameSrc ? { 'game.js': gameSrc } : undefined, globals });
  h.run(`{ const draw = Player3D.draw; Player3D.draw = (s, t, o) => { __traceDraw(s, o); return draw(s, t, o); }; }
    player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; started = true; doTick = true;
    var __actors = [player], __errors = 0;
    const kinds = ['NORMAL', 'ARMORED_STANDARD', 'FEMALE_PISTOL', 'NM0_ROOKIE'];
    for (let i = 0; i < 36; i++) {
      const c = new Character(-300 + 50 * (i % 12), -200 + 60 * Math.floor(i / 12) + (i * 7) % 13, false, kinds[i % kinds.length]);
      c.isMilitary = true;
      if (i % 5 === 2) resetActorStance(c, i % 2 ? 'PRONE' : 'CROUCH');
      c.aimAngle = i * 0.4; c.walkCycle = i; c.isMoving = i % 2 === 0; c.gait = c.isMoving ? 0.4 : 0;
      if (i % 9 === 4) c.hitFlash = 6;
      __actors.push(c);
    }`);
  // Frame 2 readies the renderer; the atlas works from frame 3 on. Only the
  // depth pass is traced: the atlas pass is what differs, by design.
  for (let f = 2; f <= 31; f++) {
    trace = [];
    h.run(`frameCount = ${f};
      for (const c of __actors) if (!c.isPlayer) { c.aimAngle += 0.03; c.walkCycle += 0.15; }
      { const actors = __actors.slice().sort((p, q) => p.y - q.y);
        if (PLAYER3D_ATLAS_ON) player3DPrepareAtlas(actors);
        __trace(true);
        // (The player's draw needs touch input the harness does not have.)
        for (const a of actors) { try { canyon3dShowActor(a); } catch (e) { __errors++; } }
        __trace(false); }`);
    frames.push(trace);
    gl.st.draws.length = 0;
  }
  const r = h.run(`({ drawn: Player3D.stats.draws, fromAtlas: Player3D.stats.atlasHits,
    predicted: _player3DAtlasPredicted, renderedTwice: Player3D.stats.atlasExpectedMisses,
    countShift: typeof _player3DAtlasShift === 'number' ? _player3DAtlasShift : 'n/a',
    skips: { ..._player3DAtlasSkips }, showErrors: __errors })`);
  r.traced = frames.reduce((n, t) => n + t.length, 0); r.canvasDraws = canvasDraws;
  console.log(label.padEnd(16), JSON.stringify(r));
  return frames;
}
function compare(what, a, b) {
  for (let f = 0; f < Math.max(a.length, b.length); f++) {
    const x = a[f] || [], y = b[f] || [];
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      if (x[i] !== y[i]) {
        console.log(`${what}: DIFFERENT at frame ${f + 2}, step ${i}:\n  ${String(x[i]).slice(0, 300)}\n  ${String(y[i]).slice(0, 300)}`);
        return false;
      }
    }
  }
  console.log(`${what}: identical (${a.reduce((n, t) => n + t.length, 0)} steps)`);
  return true;
}

const on = run('atlas on', null, true), off = run('atlas off', null, false);
let ok = compare('depth pass, atlas on vs off', on, off);
const ref = process.argv[2];
if (ref) {
  const src = execSync(`git -C "${ROOT}" show ${ref}:game.js`, { maxBuffer: 1 << 28 }).toString();
  const refOn = run(ref + ' atlas on', src, true), refOff = run(ref + ' atlas off', src, false);
  ok = compare(`${ref}: atlas on vs off`, refOn, refOff) && ok;
  ok = compare(`this build vs ${ref}, atlas off`, off, refOff) && ok;
}
process.exitCode = ok ? 0 : 1;
