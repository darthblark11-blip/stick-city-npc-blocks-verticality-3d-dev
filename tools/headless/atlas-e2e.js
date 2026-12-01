'use strict';
// The frame atlas end to end, headless: the real atlas pass
// (player3DPrepareAtlas) and the real depth pass (Character.show()) for a
// crowd of soldiers, some crouched or prone, on the recording WebGL mock from
// player3d-batch.test.js. Reports how many predicted figures came from the
// atlas, and checks that every draw onto the game canvas -- source size,
// place and size -- is the same with the atlas on and off.
//
//   node tools/headless/atlas-e2e.js            this build, atlas on vs off
//   node tools/headless/atlas-e2e.js HEAD~1     ... and that build as well
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');
const { load, stub } = require('./load.js');
const ROOT = path.resolve(__dirname, '..', '..');
const T = fs.readFileSync(path.join(ROOT, 'player3d-batch.test.js'), 'utf8');
const mockGL = new Function(T.slice(T.indexOf('const ENUMS'), T.indexOf('function loadPlayer3D')) + '; return mockGL;')();

function ctx2d() {
  const t = { drawingContext: undefined, canvas: { width: 1280, height: 720 }, globalAlpha: 1, drawImage() {},
              getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
              getTransform: () => ({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }) };
  return new Proxy(t, { get: (o, k) => (k in o ? o[k] : (typeof k === 'string' ? () => stub('ctx.' + k) : undefined)) });
}
// The game canvas: records [sw, sh, dx, dy, dw, dh] of every image drawn on it.
function gameCtx(rec) {
  const c = ctx2d();
  return new Proxy({}, {
    get: (o, k) => (k === 'drawImage'
      ? (...a) => { rec.push(a.length === 9 ? a.slice(3).map((v) => +(+v).toFixed(4)) : ['short', a.length]); } : c[k]),
    set: (o, k, v) => { c[k] = v; return true; },
  });
}

function run(label, gameSrc, atlas) {
  const rec = [], gl = mockGL(), noop = () => {};
  const element = () => new Proxy({ width: 32, height: 32, style: {}, addEventListener() {},
                                    getContext: (k) => (k === 'webgl2' ? gl : ctx2d()) },
    { get: (o, k) => (k in o ? o[k] : (typeof k === 'string' ? stub('element.' + k) : undefined)) });
  const globals = {
    drawingContext: gameCtx(rec), radians: (d) => d * Math.PI / 180, degrees: (r) => r * 180 / Math.PI, millis: () => 0,
    bezier: noop, curve: noop, bezierPoint: () => 0, bezierTangent: () => 0, shearX: noop, shearY: noop, textLeading: noop,
    document: { createElement: element, addEventListener() {}, body: stub('body'), getElementById: () => null,
                querySelector: () => null, documentElement: stub('docEl') },
  };
  const h = load({ seed: 7, search: atlas ? '?p3datlas=1' : '', sources: gameSrc ? { 'game.js': gameSrc } : undefined, globals });
  h.run(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; started = true; doTick = true;
    var __actors = [player], __errors = 0;
    const kinds = ['NORMAL', 'ARMORED_STANDARD', 'FEMALE_PISTOL', 'NM0_ROOKIE'];
    for (let i = 0; i < 36; i++) {
      const c = new Character(-300 + 50 * (i % 12), -200 + 60 * Math.floor(i / 12) + (i * 7) % 13, false, kinds[i % kinds.length]);
      c.isMilitary = true;
      if (i % 5 === 2) resetActorStance(c, i % 2 ? 'PRONE' : 'CROUCH');
      c.aimAngle = i * 0.4; c.walkCycle = i; c.isMoving = i % 2 === 0; c.gait = c.isMoving ? 0.4 : 0;
      __actors.push(c);
    }`);
  // Frame 2 readies the renderer; the atlas works from frame 3 on.
  for (let f = 2; f <= 31; f++) {
    h.run(`frameCount = ${f};
      for (const c of __actors) if (!c.isPlayer) { c.aimAngle += 0.03; c.walkCycle += 0.15; }
      { const actors = __actors.slice().sort((p, q) => p.y - q.y);
        if (PLAYER3D_ATLAS_ON) player3DPrepareAtlas(actors);
        // (The player's draw needs touch input the harness does not have.)
        for (const a of actors) { try { canyon3dShowActor(a); } catch (e) { __errors++; } } }`);
    gl.st.draws.length = 0;
  }
  const r = h.run(`({ drawn: Player3D.stats.draws, fromAtlas: Player3D.stats.atlasHits,
    predicted: _player3DAtlasPredicted, renderedTwice: Player3D.stats.atlasExpectedMisses,
    countShift: typeof _player3DAtlasShift === 'number' ? _player3DAtlasShift : 'n/a',
    skips: { ..._player3DAtlasSkips }, showErrors: __errors })`);
  console.log(label.padEnd(16), JSON.stringify(r));
  return rec;
}
const same = (x, y) => x.length === y.length && x.every((v, i) => JSON.stringify(v) === JSON.stringify(y[i]));

const on = run('atlas on', null, true), off = run('atlas off', null, false);
let ok = same(on, off);
console.log(`canvas draws: ${on.length}; atlas on == off: ${ok}`);
const ref = process.argv[2];
if (ref) {
  const src = execSync(`git -C "${ROOT}" show ${ref}:game.js`, { maxBuffer: 1 << 28 }).toString();
  const refOn = run(ref + ' atlas on', src, true), refOff = run(ref + ' atlas off', src, false);
  const a = same(refOn, refOff), b = same(off, refOff);
  console.log(`${ref}: atlas on == off: ${a}; this build == ${ref} (atlas off): ${b}`);
  ok = ok && a && b;
}
process.exitCode = ok ? 0 : 1;
