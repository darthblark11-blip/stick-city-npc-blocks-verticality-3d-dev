'use strict';
// FOREST CROWN SPRITES (game.js): the foliage pass lays each on-screen crown
// as six blits from canvases of its own, repaints a body only when the lean
// has carried it, repaints on a sun step, skips crowns wholly off the screen,
// and ?crowncache=0 paints every crown live. The canvases here are recording
// mocks; the pixels were compared against the live painter on a real canvas.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./tools/headless/load.js');

// A 2D context that records what is called on it and tracks its transform.
function mockContext(canvas, log) {
  const state = { fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'round', lineJoin: 'miter',
    miterLimit: 10, globalAlpha: 1, globalCompositeOperation: 'source-over', imageSmoothingEnabled: true, filter: 'none' };
  let T = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const ops = {
    getTransform: () => ({ a: T[0], b: T[1], c: T[2], d: T[3], e: T[4], f: T[5] }),
    setTransform: (a, b, c, d, e, f) => { T = [a, b, c, d, e, f]; },
    translate: (x, y) => { T = [T[0], T[1], T[2], T[3], T[4] + T[0] * x + T[2] * y, T[5] + T[1] * x + T[3] * y]; },
    save: () => { stack.push([T.slice(), Object.assign({}, state)]); },
    restore: () => { const s = stack.pop(); if (s) { T = s[0]; Object.assign(state, s[1]); } },
  };
  return new Proxy({}, {
    get(_, k) {
      if (k === 'canvas') return canvas;
      if (k in state) return state[k];
      if (typeof k !== 'string') return undefined;
      return (...a) => { log.push(k); if (ops[k]) return ops[k](...a);
        if (k === 'measureText') return { width: 10 };
        if (k.startsWith('create')) return { addColorStop() {} }; };
    },
    set(_, k, v) { state[k] = v; log.push('=' + k); return true; },
  });
}
function mockCanvas(w, h, logs) {
  const log = []; logs.push(log);
  const c = { width: w, height: h, log };
  const ctx = mockContext(c, log);
  c.getContext = () => ctx;
  return c;
}

function forest(search) {
  const logs = [];
  const screen = mockCanvas(1800, 810, logs), main = screen.getContext();
  class Path2D { moveTo() {} lineTo() {} closePath() {} }
  const document = { createElement: (tag) => tag === 'canvas' ? mockCanvas(16, 16, logs) : { style: {} },
    addEventListener() {}, getElementById: () => null, querySelector: () => null, body: {}, documentElement: {} };
  const h = load({ seed: 5, search, globals: { Path2D, document, drawingContext: main } });
  const r = (c) => h.run(c);
  r(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(2);
     width = 900; height = 405; zoom = 0.65; started = true; doTick = true; frameCount = 1;
     // The verified native p5 route, as p5.min.js 1.9.0 presents it.
     class Renderer2D {}
     const renderer = Object.create(Renderer2D.prototype);
     Object.assign(renderer, { drawingContext, isP3D: false, _clipping: false, _isErasing: false, _ellipseMode: CENTER,
       _doFill: true, _doStroke: true, _setFill(s) { drawingContext.fillStyle = s; }, _setStroke(s) { drawingContext.strokeStyle = s; },
       quad(...a) { const c = drawingContext; c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(a[2], a[3]); c.lineTo(a[4], a[5]);
         c.lineTo(a[6], a[7]); c.closePath(); if (this._doFill) c.fill(); if (this._doStroke) c.stroke(); } });
     globalThis.p5 = { VERSION: '1.9.0', Renderer2D, Color: class {}, instance: { _renderer: renderer, _colorMode: 'rgb',
       _colorMaxes: { rgb: [255, 255, 255, 255] }, _angleMode: RADIANS, _accessibleOutputs: null } };
     noStroke = () => { renderer._doStroke = false; }; fill = () => { renderer._doFill = true; };
     'ok'`);
  // Look at the woods south-west of the gate, and list the crowns whose leaned
  // volume is on the screen and one that is not.
  const look = (x, y) => r(`player.x = ${x}; player.y = ${y}; camX = player.x - width / 2 / zoom; camY = player.y - height / 2 / zoom;
    viewLeft = camX; viewRight = camX + width / zoom; viewTop = camY; viewBottom = camY + height / zoom;
    chunkMgr.update(player.x, player.y); 'ok'`);
  const pass = () => {
    const log0 = logs.map((l) => l.length);
    r(`frameCount++; drawingContext.setTransform(zoom * 2, 0, 0, zoom * 2, -camX * zoom * 2, -camY * zoom * 2);
      globalThis.__crowns = []; for (const ch of chunkMgr.chunks.values()) for (const d of ch.decor)
        if (forestRaisedCrown(d) && d.forestSpecies !== 'CHARRED_SNAG' &&
            Math.abs(d.x - player.x) < 1100 && Math.abs(d.y - player.y) < 700) __crowns.push(d);
      forestCrownSpritesBegin();
      for (const d of __crowns) paintForestClutter(window, d, frameCount, 'foliage');
      forestCrownSpritesEnd(); 'ok'`);
    const count = (l, from, k) => { let n = 0; for (let i = from; i < l.length; i++) if (l[i] === k) n++; return n; };
    const sprites = logs.slice(1);
    return {
      blits: count(logs[0], log0[0], 'drawImage'), screenFills: count(logs[0], log0[0], 'fill'),
      spriteFills: sprites.reduce((n, l, i) => n + count(l, log0[i + 1] || 0, 'fill'), 0),
    };
  };
  return { r, look, pass, logs };
}

test('crowns are laid as six blits each, painted once, and repainted only when the lean carries them', () => {
  const f = forest('');
  f.look(-4800, 2400);
  // Sprites wait for the zoom to hold still two frames; until then, live.
  const live = f.pass();
  assert.equal(live.blits, 0);
  assert.ok(live.screenFills > 0);
  f.pass();
  const first = f.pass();
  const shown = +f.r(`[..._crownSprites.entries.values()].filter(e => e.body).length`);
  assert.ok(shown > 3, `crowns on the screen: ${shown}`);
  // Everything on the screen arrives as blits; the painting went into the sprites.
  assert.equal(first.screenFills, 0);
  assert.equal(first.blits, shown * 6);
  assert.ok(first.spriteFills > shown * 30, `sprite fills ${first.spriteFills}`);
  // The same view again: no painting at all, the same blits.
  const again = f.pass();
  assert.deepEqual(again, { blits: shown * 6, screenFills: 0, spriteFills: 0 });
  // Crowns wholly off the screen are neither painted nor laid.
  assert.ok(+f.r(`__crowns.length`) > shown, 'some listed crowns lean off the screen');
  assert.equal(+f.r(`[..._crownSprites.entries.values()].filter(e => !e.body).length`), +f.r(`__crowns.length`) - shown);
  // A step east moves every lean a little: a few bodies repaint, no boughs.
  f.r(`globalThis.__paints = { body: 0, boughs: 0 }; const b = crownBodyPaint, o = crownBoughsPaint;
    crownBodyPaint = (...a) => (__paints.body++, b(...a)); crownBoughsPaint = (...a) => (__paints.boughs++, o(...a)); 'ok'`);
  f.look(-4800 + 60, 2400); f.pass();
  const paints = JSON.parse(f.r(`JSON.stringify(__paints)`));
  assert.ok(paints.body > 0 && paints.body <= shown + 4, `bodies repainted ${paints.body}`);
  assert.equal(paints.boughs, 0);
  // Standing still settles every body to within CROWN_BODY_REST of the live lean.
  for (let i = 0; i < 3; i++) f.pass();
  const worst = +f.r(`(() => { let w = 0; for (const [d, e] of _crownSprites.entries) { if (!e.body || e.used !== frameCount) continue;
    const cm = forestCanopyMass(d); massLean(d.x, d.y, cm[0] * (d.s || 1), _leanTmp);
    const k = (FOREST_CROWN_HIGH - FOREST_CROWN_LOW) * _crownSprites.S;
    w = Math.max(w, Math.hypot(_leanTmp[0] * k - e.tx, _leanTmp[1] * k - e.ty)); } return w; })()`);
  assert.ok(worst <= 0.35, `worst drift at rest ${worst}`);
  // A sun step repaints bodies and boughs (their colours); the next frame is quiet.
  f.r(`__paints.body = __paints.boughs = 0; worldTimeMs += DAY_MS / 24; 'ok'`); f.pass();
  const sun = JSON.parse(f.r(`JSON.stringify(__paints)`));
  assert.ok(sun.body > 0 && sun.boughs > 0, JSON.stringify(sun));
  f.r(`__paints.body = __paints.boughs = 0; 'ok'`); f.pass();
  assert.deepEqual(JSON.parse(f.r(`JSON.stringify(__paints)`)), { body: 0, boughs: 0 });
  // A new map hands every canvas back.
  f.r(`forestCrownSpritesReset(); 'ok'`);
  assert.equal(+f.r(`_crownSprites.entries.size + _crownSprites.px`), 0);
});

test('?crowncache=0 paints every crown live, with its facets on the screen', () => {
  const f = forest('?crowncache=0');
  f.look(-4800, 2400);
  const p = f.pass();
  assert.equal(p.blits, 0);
  assert.equal(p.spriteFills, 0);
  assert.ok(p.screenFills > +f.r(`__crowns.length`) * 30, `live fills ${p.screenFills}`);
  assert.equal(+f.r(`_crownSprites.entries.size`), 0);
});
