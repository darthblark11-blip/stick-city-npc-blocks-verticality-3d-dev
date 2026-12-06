'use strict';
// The animals' frame atlas (wildlife-renderer.js): an animal drawn from the
// atlas must be the draw the direct path makes -- the same GPU inputs, the same
// destination -- and a herd must cost one copy out of WebGL a frame, not one
// per animal. No browser here: the renderer runs against a recording WebGL
// mock, with the real mesh asset.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, 'wildlife-renderer.js'), 'utf8');
const BIN = fs.readFileSync(path.join(__dirname, 'assets/wildlife/forest-wildlife.bin'));

function mockGL(log) {
  const enums = new Proxy({}, { get: (t, k) => (k in t ? t[k] : (t[k] = 0x3000 + Object.keys(t).length)) });
  const rec = (name) => (...args) => { log.push([name, args.map((v) => (ArrayBuffer.isView(v) ? Array.from(v) : v))]); };
  const gl = {
    __proto__: enums, NO_ERROR: 0,
    getError: () => 0, isContextLost: () => false,
    createShader: () => ({}), shaderSource() {}, compileShader() {}, getShaderParameter: () => true,
    getShaderInfoLog: () => '', deleteShader() {},
    createProgram: () => ({}), attachShader() {}, linkProgram() {}, getProgramParameter: () => true,
    getProgramInfoLog: () => '', deleteProgram() {}, useProgram() {},
    createVertexArray: () => ({}), bindVertexArray() {}, createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
    vertexAttribPointer() {}, vertexAttribIPointer() {}, enableVertexAttribArray() {},
    getUniformLocation: (p, name) => name, clearColor() {}, enable() {}, disable() {},
    clear: rec('clear'), viewport: rec('viewport'), drawArrays: rec('drawArrays'),
    uniformMatrix4fv: rec('uniformMatrix4fv'), uniform4f: rec('uniform4f'), uniform3f: rec('uniform3f'),
    uniform2f: rec('uniform2f'), uniform1i: rec('uniform1i'),
  };
  return gl;
}

async function makeRenderer(opts = {}) {
  const glLog = [], copies = [];
  const gl = mockGL(glLog);
  const canvases = [];
  const document = {
    baseURI: 'http://x/', currentScript: null,
    createElement: () => {
      const cv = { width: 300, height: 150, addEventListener() {} };
      cv.getContext = (kind) => {
        if (kind === 'webgl2') return gl;
        // The atlas's 2D copy: records the copy, answers the one validation read.
        return { canvas: cv, globalCompositeOperation: 'source-over', imageSmoothingEnabled: true,
          drawImage: (src, ...a) => copies.push({ src, dst: cv, a }),
          getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(opts.blankCopy ? 0 : 255) }) };
      };
      canvases.push(cv);
      return cv;
    },
  };
  const window = {};
  const sandbox = { window, document, URL, TextDecoder, console,
    location: { search: opts.search || '' },
    fetch: async () => ({ ok: true, arrayBuffer: async () => BIN.buffer.slice(BIN.byteOffset, BIN.byteOffset + BIN.byteLength) }),
    LIGHT_DX: 0.6, LIGHT_DY: 0.7, sunHeight: () => 0.5, daylight: () => 1 };
  vm.runInNewContext(SRC, sandbox);
  const R = window.ForestWildlife3D;
  assert.equal(await R.preload(), true);
  return { R, glLog, copies, canvases };
}

// The main canvas: a world transform, every drawImage recorded.
function mainCtx(t = { a: 0.8, b: 0, c: 0, d: 0.8, e: 312.5, f: 180.25 }) {
  const draws = [];
  return { draws, canvas: { width: 1280, height: 720 }, getTransform: () => ({ ...t }),
    drawImage: (src, ...a) => draws.push({ src, a }) };
}
const SPEC = { family: 'deer', speed: 3, size: 14 };
function deer(id, extra = {}) {
  return { id, species: 'WHITE_TAILED_DEER', state: 'GRAZE', clock: 40 + id, phase: id * 0.7, motionBlend: 0.3,
    vx: 0.4, vy: 0.1, angle: id * 0.3, ...extra };
}
function painter(a) {
  return { r: 14, c: Math.cos(a.angle), s: Math.sin(a.angle), fall: 0, tilt: 1, prone: false, headDx: 0, headDy: 0 };
}
// The GPU inputs of one draw (everything but where in the canvas it went).
function inputsOf(log) {
  return log.filter(([n]) => n !== 'viewport' && n !== 'clear');
}

test('an animal drawn from the atlas is the draw the direct path makes', async () => {
  const direct = await makeRenderer();
  const a = deer(3);
  const ctxD = mainCtx();
  // The first call compiles; the second is the steady-state draw.
  assert.equal(direct.R.draw(ctxD, a, SPEC, painter(a)), true);
  direct.glLog.length = 0; ctxD.draws.length = 0;
  assert.equal(direct.R.draw(ctxD, a, SPEC, painter(a)), true);
  const directInputs = inputsOf(direct.glLog), directDest = ctxD.draws[0].a.slice(4);
  assert.equal(directInputs.filter(([n]) => n === 'drawArrays').length, 1);

  const at = await makeRenderer();
  const ctxA = mainCtx();
  at.R.draw(ctxA, a, SPEC, painter(a)); // compile, as above
  at.glLog.length = 0; ctxA.draws.length = 0;
  assert.equal(at.R.begin(), true);
  assert.equal(at.R.prepare(ctxA, a, SPEC, painter(a)), true);
  assert.equal(at.R.end(), true);
  // Prepared with exactly the inputs the direct path sends.
  assert.deepEqual(inputsOf(at.glLog), directInputs);
  const vp = at.glLog.find(([n]) => n === 'viewport')[1];
  at.glLog.length = 0;
  assert.equal(at.R.draw(ctxA, a, SPEC, painter(a)), true);
  // The real draw: nothing sent to the GPU, one copy from the atlas's 2D canvas,
  // of the prepared slot's size, to the same destination as the direct draw.
  assert.equal(at.glLog.length, 0);
  assert.equal(ctxA.draws.length, 1);
  const d = ctxA.draws[0];
  // Drawn from the 2D copy the atlas made, not from the GL canvas.
  assert.equal(d.src, at.copies[0].dst);
  assert.notEqual(d.src, at.copies[0].src);
  assert.deepEqual(d.a.slice(2, 4), [vp[2], vp[3]]);
  assert.deepEqual(d.a.slice(4), directDest);
  assert.equal(at.R.stats().hits, 1);
});

test('a herd costs one copy out of WebGL a frame', async () => {
  const { R, copies } = await makeRenderer();
  const herd = Array.from({ length: 22 }, (_, i) => deer(i + 1, { angle: i * 0.41 }));
  const ctx = mainCtx();
  R.draw(ctx, herd[0], SPEC, painter(herd[0]));
  for (let frame = 0; frame < 3; frame++) {
    copies.length = 0; ctx.draws.length = 0;
    for (const a of herd) a.clock += 1;
    assert.equal(R.begin(), true);
    for (const a of herd) assert.equal(R.prepare(ctx, a, SPEC, painter(a)), true);
    R.end();
    for (const a of herd) assert.equal(R.draw(ctx, a, SPEC, painter(a)), true);
    assert.equal(copies.length, 1, 'one copy out of the GL canvas');
    const atlas2D = ctx.draws[0].src;
    assert.equal(atlas2D, copies[0].dst);
    assert.ok(ctx.draws.every((x) => x.src === atlas2D), 'every animal from the 2D atlas');
  }
  const s = R.stats();
  assert.equal(s.hits, 66); assert.equal(s.misses, 0); assert.equal(s.copies, 3);
});

test('an animal that changed after it was prepared renders directly, as before', async () => {
  const { R, glLog } = await makeRenderer();
  const a = deer(2), b = deer(4), ctx = mainCtx();
  R.draw(ctx, a, SPEC, painter(a));
  R.begin(); R.prepare(ctx, a, SPEC, painter(a)); R.prepare(ctx, b, SPEC, painter(b)); R.end();
  glLog.length = 0;
  a.clock += 1; // a step of its gait: a different pose
  assert.equal(R.draw(ctx, a, SPEC, painter(a)), true);
  assert.equal(glLog.filter(([n]) => n === 'drawArrays').length, 1);
  // A different camera transform (a different frame) also misses.
  glLog.length = 0;
  assert.equal(R.draw(mainCtx({ a: 0.8, b: 0, c: 0, d: 0.8, e: 313.5, f: 180.25 }), b, SPEC, painter(b)), true);
  assert.equal(glLog.filter(([n]) => n === 'drawArrays').length, 1);
  // An animal never prepared renders directly too.
  glLog.length = 0;
  const c = deer(9);
  assert.equal(R.draw(ctx, c, SPEC, painter(c)), true);
  assert.equal(glLog.filter(([n]) => n === 'drawArrays').length, 1);
  const s = R.stats();
  assert.equal(s.misses, 2); assert.equal(s.hits, 0); assert.equal(s.direct, 4);
});

test('?wildatlas=0 turns the atlas off; a copy that carried nothing turns it off for good', async () => {
  const off = await makeRenderer({ search: '?wildatlas=0' });
  assert.equal(off.R.begin(), false);
  const blank = await makeRenderer({ blankCopy: true });
  const a = deer(1), ctx = mainCtx();
  blank.R.draw(ctx, a, SPEC, painter(a));
  assert.equal(blank.R.begin(), true);
  blank.R.prepare(ctx, a, SPEC, painter(a));
  assert.equal(blank.R.end(), false);
  assert.equal(blank.R.stats().broken, true);
  assert.equal(blank.R.begin(), false);
  blank.glLog.length = 0;
  assert.equal(blank.R.draw(ctx, a, SPEC, painter(a)), true);
  assert.equal(blank.glLog.filter(([n]) => n === 'drawArrays').length, 1);
});

test('a full atlas leaves the rest to the direct path', async () => {
  const { R } = await makeRenderer();
  // Zoomed right in: each animal near the 512 px cap, so few slots fit.
  const ctx = mainCtx({ a: 9, b: 0, c: 0, d: 9, e: 640, f: 360 });
  const herd = Array.from({ length: 12 }, (_, i) => deer(i + 1));
  R.draw(ctx, herd[0], SPEC, painter(herd[0]));
  R.begin();
  let prepared = 0;
  for (const a of herd) if (R.prepare(ctx, a, SPEC, painter(a))) prepared++;
  R.end();
  assert.ok(prepared > 0 && prepared < herd.length, 'some fit, some do not: ' + prepared);
  for (const a of herd) assert.equal(R.draw(ctx, a, SPEC, painter(a)), true);
  const s = R.stats();
  assert.equal(s.hits, prepared); assert.equal(s.full, herd.length - prepared);
});
