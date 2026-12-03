'use strict';
// The frame atlas in a real scene: level 1 at noon, a crowd of soldiers in
// the streets round the player among the buildings, and the game's own
// depth pass (drawDepthSorted: walls, figures, wall shadows, roofs) on the
// recording WebGL mock from player3d-batch.test.js. Reports how many
// predicted figure draws came from the atlas and, for the ones that did not,
// which ingredient of the draw's fingerprint changed (Player3D atlasMissWhy).
//   node tools/headless/atlas-level.js [frames] [soldiers]
const fs = require('fs'), path = require('path');
const { load, stub } = require('./load.js');
const ROOT = path.resolve(__dirname, '..', '..');
const T = fs.readFileSync(path.join(ROOT, 'player3d-batch.test.js'), 'utf8');
const mockGL = new Function(T.slice(T.indexOf('const ENUMS'), T.indexOf('function loadPlayer3D')) + '; return mockGL;')();
const FRAMES = +(process.argv[2] || 40), N = +(process.argv[3] || 24);

function ctx2d() {
  const t = { drawingContext: undefined, canvas: { width: 1280, height: 720 }, globalAlpha: 1, drawImage() {},
              getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
              getTransform: () => ({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }) };
  return new Proxy(t, { get: (o, k) => (k in o ? o[k] : (typeof k === 'string' ? () => stub('ctx.' + k) : undefined)) });
}
// The game canvas keeps a real 2D transform, so the figures' frames are real.
function gameContext() {
  let m = [1, 0, 0, 1, 0, 0]; const stack = [];
  const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  const t = { drawingContext: undefined, canvas: { width: 1280, height: 720 }, globalAlpha: 1, drawImage() {},
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
    getTransform: () => ({ a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] }),
    setTransform: (a, b, c, d, e, f) => { m = typeof a === 'object' ? [a.a, a.b, a.c, a.d, a.e, a.f] : [a, b, c, d, e, f]; },
    resetTransform: () => { m = [1, 0, 0, 1, 0, 0]; },
    save: () => stack.push(m.slice()), restore: () => { if (stack.length) m = stack.pop(); },
    translate: (x, y) => { m = mul(m, [1, 0, 0, 1, x, y]); },
    scale: (x, y = x) => { m = mul(m, [x, 0, 0, y, 0, 0]); },
    rotate: (r) => { const c = Math.cos(r), s = Math.sin(r); m = mul(m, [c, s, -s, c, 0, 0]); },
    transform: (a, b, c, d, e, f) => { m = mul(m, [a, b, c, d, e, f]); } };
  return new Proxy(t, { get: (o, k) => (k in o ? o[k] : (typeof k === 'string' ? () => stub('ctx.' + k) : undefined)),
                        set: (o, k, v) => { o[k] = v; return true; } });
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
const p5stubs = {};
for (const n of P5_DRAWING) p5stubs[n] = () => stub(n);
// Diagnose every frame here, not one in fifteen.
const SRC0 = fs.readFileSync(path.join(ROOT, 'game.js'), 'utf8');
const SRC = process.env.REALDIAG ? SRC0 : SRC0.replace('ATLAS_DIAG_EVERY=15', 'ATLAS_DIAG_EVERY=1');
// LIVE=1 runs the game's update between frames (AI moving, firing, getting
// hit); NIGHT=1 sets the clock to night (lamp shadows); PLAYER=1 draws the
// player in the pass too.
const LIVE = !!process.env.LIVE, NIGHT = !!process.env.NIGHT, PLAYER = !!process.env.PLAYER;
const h = load({ seed: 7, search: '?p3datlas=1', sources: { 'game.js': SRC }, globals: { ...p5stubs, bezierPoint: () => 0, bezierTangent: () => 0,
  degrees: (r) => r * 180 / Math.PI,
  drawingContext: game, millis: () => 0, radians: (d) => d * Math.PI / 180,
  push: () => game.save(), pop: () => game.restore(), translate: (x, y) => game.translate(x, y),
  scale: (x, y) => game.scale(x, y === undefined ? x : y), rotate: (r) => game.rotate(r),
  resetMatrix: () => game.resetTransform(),
  document: { createElement: element, addEventListener() {}, body: stub('body'), getElementById: () => null,
              querySelector: () => null, documentElement: stub('docEl') } } });
const r = (c) => h.run(c);
r(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(1);
   width = 1280; height = 720; zoom = 0.66; started = true; doTick = true;
   player.x = 1200; player.y = 1200; player.aimAngle = -HALF_PI;
   worldTimeMs = DAY_MS * (${NIGHT} ? 0.95 : 0.5);
   var __cam = () => { camX = player.x - (width / 2) / zoom; camY = player.y - (height / 2) / zoom;
     viewLeft = camX; viewRight = camX + width / zoom; viewTop = camY; viewBottom = camY + height / zoom; };
   __cam(); enemiesList.length = 0;
   var __actors = [], __errors = 0, __firstErr = null;
   const kinds = ['NORMAL', 'ARMORED_STANDARD', 'FEMALE_PISTOL', 'NM0_ROOKIE'];
   for (let k = 0; __actors.length < ${N} && k < 4000; k++) {
     const x = player.x + (Math.random() - .5) * 1400, y = player.y + (Math.random() - .5) * 800;
     const c = new Character(x, y, false, kinds[__actors.length % kinds.length]);
     if (c.checkCol(x, y)) continue;
     c.isMilitary = true; c.state = 'CHASE'; c.aimAngle = Math.random() * 6.28; c.walkCycle = k;
     c.isMoving = k % 2 === 0; c.gait = c.isMoving ? .4 : 0;
     if (__actors.length % 5 === 2) resetActorStance(c, __actors.length % 2 ? 'PRONE' : 'CROUCH');
     enemiesList.push(c); __actors.push(c);
   }
   JSON.stringify({ biome: BIOME_ACTIVE, cel: celScene(), day: +daylight().toFixed(2), shadow: +shadowDensity().toFixed(2), actors: __actors.length })`);
// Ready the renderer the way the game's first figure draw does.
r(`Player3D.measureSnapshot(player3DPose(__actors[0]))`);
console.log('scene', r(`JSON.stringify({ biome: BIOME_ACTIVE, cel: celScene(), day: +daylight().toFixed(2), actors: __actors.length })`));
for (let f = 2; f <= FRAMES + 1; f++) {
  r(`frameCount = ${f}; deltaTime = 1000 / 60; __cam(); lastActiveUpdate = -99; updateActiveWorld();
     if (${LIVE}) { try { player.hp = player.maxHp || 100; player.dead = false; isDead = false;
         // As the game does (draw(): _depthOn = depthSortActive()): the update
         // queues figures for the depth pass instead of drawing them itself.
         _depthOn = true; _depthActors.length = 0; updateEntities(); updateBullets(); _depthOn = false; }
       catch (e) { __errors++; if (!__firstErr) __firstErr = 'update: ' + String(e.stack || e).split('\\n').slice(0, 4).join(' | '); }
       for (let i = __actors.length - 1; i >= 0; i--) if (__actors[i].dead || !(__actors[i].hp > 0)) __actors.splice(i, 1);
       if (${f} % 20 === 0 && __actors.length) { const v = __actors[${f} % __actors.length]; v.takeDamage(10); v.hitFlash = 6; } }
     else for (const c of __actors) { c.aimAngle += 0.03; c.walkCycle += 0.15; if (c.isMoving) { c.x += Math.cos(c.aimAngle) * 1.2; } }
     drawingContext.resetTransform(); drawingContext.scale(zoom, zoom); drawingContext.translate(-camX, -camY);
     _depthOn = true; _depthActors.length = 0; for (const c of __actors) _depthActors.push(c); if (${PLAYER}) _depthActors.push(player);
     try { drawDepthSorted(); } catch (e) { __errors++; if (!__firstErr) __firstErr = String(e.stack || e).split('\\n').slice(0, 5).join(' | '); }
     _depthOn = false;`);
}
console.log(r(`JSON.stringify({ hits: Player3D.stats.atlasHits, misses: Player3D.stats.atlasExpectedMisses,
  castMisses: Player3D.stats.atlasCastMisses, prepared: _player3DAtlas ? _player3DAtlas.stats.atlasPrepared : 0,
  predicted: _player3DAtlasPredicted, skips: { ..._player3DAtlasSkips }, why: Player3D.stats.atlasMissWhy || {},
  errors: __errors, firstErr: __firstErr })`));
if (process.env.ATLAS_DEBUG) console.log(r(`JSON.stringify({ ready: Player3D.ready, enabled: Player3D.enabled, failure: Player3D.failure,
  draws: Player3D.stats.draws, atlas: !!_player3DAtlas, atlasReady: _player3DAtlas && _player3DAtlas.ready,
  atlasFail: _player3DAtlas && _player3DAtlas.failure, eligible: __actors.filter(a => enemy3DLivingEligible(a)).length,
  why: __actors.map(a => player3DAtlasSkipReason(a)).slice(0, 6), on: PLAYER3D_ATLAS_ON })`));
if (process.env.ATLAS_DEBUG) console.log(r(`(() => { const a = __actors[0]; let out = {};
  try { const s = player3DPose(a); out.pose = !!s && s.parts && s.parts.length; out.measure = !!Player3D.measureSnapshot(s); } catch (e) { out.err = String(e).slice(0, 200); }
  out.ready = Player3D.ready; out.failure = Player3D.failure; out.diag = JSON.stringify(Player3D.getDiagnostics().pipeline);
  try { push(); translate(a.x, a.y); out.drawn = player3DDrawActor(a, window, { mode: 'NORMAL', enemy: true }); pop(); } catch (e) { out.err2 = String(e.stack).slice(0, 300); }
  out.draws = Player3D.stats.draws; out.fail2 = Player3D.failure; out.ok = typeof drawingContext.drawImage;
  return JSON.stringify(out); })()`));
if (process.env.ATLAS_DEBUG2) console.log(r(`(() => { const a = __actors[1]; const out = {};
  const s = player3DPose(a);
  for (let i = 0; i < 3; i++) { try { out['d' + i] = Player3D.draw(s, drawingContext, { mode: 'NORMAL', enemy: true }); } catch (e) { out['e' + i] = String(e.stack).slice(0, 400); } }
  const d = Player3D.getDiagnostics(); out.pipeline = d.pipeline; out.failures = d.failures; out.failure = d.failure;
  out.draws = d.draws; out.gpu = d.gpuDrawCalls; out.lost = d.lost; out.bitmap = d.bitmap;
  return JSON.stringify(out); })()`));
