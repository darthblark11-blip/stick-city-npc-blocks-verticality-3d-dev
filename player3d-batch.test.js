'use strict';
// The batched character path must draw exactly what the per-part path draws.
// No browser here, so both paths run against a recording WebGL mock and both
// vertex shaders are replayed in JS over what was uploaded: every triangle's
// clip-space position, normal, colour, alpha, winding and order must agree.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const GAME = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');
function slice(from, to) {
  const a = GAME.indexOf(from), b = GAME.indexOf(to, a + 1);
  assert.ok(a >= 0 && b > a, 'missing ' + from);
  return GAME.slice(a, b);
}
const ASSET_LINE = GAME.split('\n').find((l) => l.startsWith('const PLAYER3D_ASSET = '));
const ASSET = JSON.parse(ASSET_LINE.slice(ASSET_LINE.indexOf('{'), ASSET_LINE.lastIndexOf('}') + 1));

// ---- recording WebGL2 mock --------------------------------------------------
// One enum table for every mock, so GL constants compare across instances.
const ENUMS = new Proxy({}, { get: (t, k) => (k in t ? t[k] : (t[k] = 0x2000 + Object.keys(t).length)) });
function mockGL() {
  let id = 0;
  const E = ENUMS;
  const st = { program: null, vao: null, arrayBuf: null, frontFace: null, cull: null, depthMask: true,
               stencil: false, draws: [] };
  const programs = new Map();
  const gl = {
    __proto__: E, st,
    NO_ERROR: 0, FRAMEBUFFER_COMPLETE: 1,
    get drawingBufferWidth() { return 4096; }, get drawingBufferHeight() { return 4096; },
    getError: () => 0, isContextLost: () => false,
    getParameter: () => 1024, checkFramebufferStatus: () => 1,
    createShader: (type) => ({ id: ++id, type }), shaderSource: (s, t) => { s.src = t; }, compileShader() {},
    getShaderParameter: () => true, getShaderInfoLog: () => '', deleteShader() {},
    createProgram: () => { const p = { id: ++id, shaders: [], u: new Map() }; programs.set(p.id, p); return p; },
    attachShader: (p, s) => p.shaders.push(s), linkProgram() {}, getProgramParameter: () => true,
    getProgramInfoLog: () => '', deleteProgram() {},
    getUniformLocation: (p, name) => {
      const vs = p.shaders.map((s) => s.src).join('\n');
      if (!new RegExp('uniform [^;]*\\b' + name + '\\b').test(vs)) return null;
      return { p, name };
    },
    useProgram: (p) => { st.program = p; },
    createVertexArray: () => ({ id: ++id, attribs: {}, elements: null }),
    bindVertexArray: (v) => { st.vao = v; }, deleteVertexArray() {},
    createBuffer: () => ({ id: ++id, data: null }), deleteBuffer() {},
    bindBuffer: (target, b) => { if (target === gl.ARRAY_BUFFER) st.arrayBuf = b; else if (st.vao) st.vao.elements = b; },
    bufferData: (target, data) => {
      const b = target === gl.ARRAY_BUFFER ? st.arrayBuf : st.vao.elements;
      b.data = data.slice ? data.slice() : data;
    },
    enableVertexAttribArray() {},
    vertexAttribPointer: (loc, size) => { st.vao.attribs[loc] = { buf: st.arrayBuf, size }; },
    frontFace: (f) => { st.frontFace = f; }, cullFace: (f) => { st.cull = f; },
    depthMask: (m) => { st.depthMask = m; },
    enable: (c) => { if (c === gl.STENCIL_TEST) st.stencil = true; if (c === gl.CULL_FACE) st.cullOn = true; },
    disable: (c) => { if (c === gl.STENCIL_TEST) st.stencil = false; if (c === gl.CULL_FACE) st.cullOn = false; },
    readPixels: (x, y, w, h, f, t, out) => out.fill(255),
    viewport: (...a) => { st.viewport = a; }, scissor: (...a) => { st.scissor = a; },
    drawElements: (mode, count, type, offset) => {
      st.draws.push({ program: st.program, vao: st.vao, count, type, offset,
                      u: new Map([...st.program.u].map(([k, v]) => [k, Array.from(v)])),
                      frontFace: st.frontFace, cull: st.cull, cullOn: st.cullOn, depthMask: st.depthMask,
                      colorOn: st.colorOn, stencilOn: st.stencil, stencilFn: st.stencilFn, stencilRef: st.stencilRef,
                      viewport: st.viewport && st.viewport.slice() });
    },
  };
  const setU = (loc, v) => { if (loc) loc.p.u.set(loc.name, Float32Array.from(v)); };
  for (const n of ['uniform1f', 'uniform2f', 'uniform3f', 'uniform4f'])
    gl[n] = (loc, ...v) => setU(loc, v);
  for (const n of ['uniform1fv', 'uniform2fv', 'uniform3fv', 'uniform4fv'])
    gl[n] = (loc, v, off, len) => setU(loc, Array.from(v).slice(off || 0, len ? (off || 0) + len : undefined));
  gl.uniformMatrix4fv = (loc, t, v) => setU(loc, v);
  gl.uniformMatrix3fv = (loc, t, v) => setU(loc, v);
  st.colorOn = true;
  gl.colorMask = (r) => { st.colorOn = r; };
  gl.stencilFunc = (fn, ref) => { st.stencilFn = fn; st.stencilRef = ref; };
  for (const n of ['stencilMask', 'clearColor', 'clearDepth', 'clearStencil', 'clear',
                   'depthFunc', 'blendEquation', 'blendFuncSeparate', 'stencilOp',
                   'pixelStorei', 'polygonOffset'])
    gl[n] = () => {};
  return gl;
}

function loadPlayer3D(search, extra) {
  const gl = mockGL();
  const ctx2d = () => ({ drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
                         getTransform: () => ({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }) });
  const sb = {
    Math, Object, Array, Number, String, Error, Float32Array, Float64Array, Uint8Array, Uint16Array, Uint32Array,
    Int32Array, Uint8ClampedArray, Map, Set, WeakMap, JSON, Infinity, NaN, console,
    location: { search: search || '' },
    performance: { now: () => 0 },
    PLAYER3D_ASSET: ASSET,
    document: { createElement: () => ({ width: 32, height: 32, addEventListener() {},
                                       getContext: (k) => (k === 'webgl2' ? gl : ctx2d()) }) },
  };
  if (extra) extra(sb, gl);
  sb.window = sb; sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(slice('const Player3DView = (() => {', 'const Player3DMath = (() => {').replace(/^const /, 'var '), sb);
  vm.runInContext(slice('const Player3DMath = (() => {', '\nconst ', ).replace(/^const /, 'var '), sb);
  vm.runInContext(slice('function createPlayer3D(role) {', 'const Player3DQuat = (() => {').replace(/^const Player3D = /m, 'var Player3D = '), sb);
  return { P: sb.Player3D, gl, ctx: ctx2d() };
}

// ---- a synthetic soldier ------------------------------------------------------
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function affine(r, mirror) {
  // random rotation*scale, translated; mirror flips one axis
  const ax = r() * 6, ay = r() * 6, az = r() * 6;
  const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay), cz = Math.cos(az), sz = Math.sin(az);
  const R = [cy * cz, sx * sy * cz - cx * sz, cx * sy * cz + sx * sz,
             cy * sz, sx * sy * sz + cx * cz, cx * sy * sz - sx * cz,
             -sy, sx * cy, cx * cy];
  const S = [0.6 + r() * 2, (0.6 + r() * 2) * (mirror ? -1 : 1), 0.6 + r() * 2];
  const m = new Array(16).fill(0);
  for (let c = 0; c < 3; c++) for (let row = 0; row < 3; row++) m[c * 4 + row] = R[row * 3 + c] * S[c];
  m[12] = (r() - 0.5) * 8; m[13] = (r() - 0.5) * 8; m[14] = 4 + r() * 10; m[15] = 1;
  return m;
}
function soldier(seed) {
  const r = rng(seed);
  const names = ['head', 'torso', 'pelvis', 'hand', 'hand', 'joint', 'joint', 'upper_arm', 'upper_arm', 'forearm',
                 'forearm', 'thigh', 'thigh', 'shin', 'shin', 'foot', 'foot', 'helmet', 'vest', 'rifle'];
  return { parts: names.map((mesh, i) => ({
    mesh, part: mesh + i, matrix: affine(r, i % 2 === 1 && i > 2),
    color: i === 1 ? [200, 30, 40] : undefined,
    alpha: i === 18 ? 0.35 : undefined,
    noInk: i === 6,
  })), stains: [], sockets: {}, worldOrigin: null };
}

// ---- replay both vertex shaders ------------------------------------------------
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
function project(p, u) {
  const V = u.get('uView'), B = u.get('uBounds'), D = u.get('uDepth');
  const h = (p[2] - V[3]) * V[2], w = 1 - h;
  const num = [p[0] + V[0] * h, p[1] + V[1] * h];
  const crop = [(num[0] - B[0] * w) * B[2], (num[1] - B[1] * w) * B[3]];
  return [(crop[0] * 2 - w) / w, (w - crop[1] * 2) / w];
}
// The triangles of one draw that survive culling, in order. The per-part path
// culls in fixed function (frontFace per part, cullFace per pass); the batch
// path turns culling off and discards in the fragment shader when the
// triangle's facing (against CW) XOR its part's mirroring equals uBCullFront.
function trianglesOf(draw) {
  const u = draw.u, vao = draw.vao, P = vao.attribs[0].buf.data, N = vao.attribs[1].buf.data;
  const I = vao.elements.data, outline = u.get('uOutline')[0];
  const bytes = draw.type === undefined ? 2 : (I.BYTES_PER_ELEMENT || 2);
  const first = draw.offset / bytes;
  const out = [];
  const batched = !!vao.attribs[2];
  for (let t = first; t < first + draw.count; t += 3) {
    const verts = [], ns = [];
    let color, alpha, skip = false, neg = false;
    for (let k = 0; k < 3; k++) {
      const vi = I[t + k], pos = [P[vi * 3], P[vi * 3 + 1], P[vi * 3 + 2]], nor = [N[vi * 3], N[vi * 3 + 1], N[vi * 3 + 2]];
      let a, b, c, tr;
      if (batched) {
        const ref = vao.attribs[2].buf.data, part = Math.round(ref[vi * 2]), slot = Math.round(ref[vi * 2 + 1]);
        const S = u.get('uS'), M = u.get('uM');
        alpha = S[slot * 4 + 3]; color = [S[slot * 4], S[slot * 4 + 1], S[slot * 4 + 2]];
        if (alpha < 0) { skip = true; break; }
        const r0 = M.slice(part * 12, part * 12 + 4), r1 = M.slice(part * 12 + 4, part * 12 + 8), r2 = M.slice(part * 12 + 8, part * 12 + 12);
        a = [r0[0], r1[0], r2[0]]; b = [r0[1], r1[1], r2[1]]; c = [r0[2], r1[2], r2[2]]; tr = [r0[3], r1[3], r2[3]];
      } else {
        const M = u.get('uModel');
        a = [M[0], M[1], M[2]]; b = [M[4], M[5], M[6]]; c = [M[8], M[9], M[10]]; tr = [M[12], M[13], M[14]];
        color = Array.from(u.get('uColor') || [0, 0, 0]); alpha = u.get('uAlpha') ? u.get('uAlpha')[0] : 1;
      }
      const bc = cross(b, c), det = dot(a, bc);
      if (k === 0) neg = det < 0;
      const cols = [bc, cross(c, a), cross(a, b)].map((v) => v.map((x) => x / det));
      const n = norm([0, 1, 2].map((r) => cols[0][r] * nor[0] + cols[1][r] * nor[1] + cols[2][r] * nor[2]));
      const p = [0, 1, 2].map((r) => a[r] * pos[0] + b[r] * pos[1] + c[r] * pos[2] + tr[r] + n[r] * outline);
      verts.push(project(p, u)); ns.push(n);
    }
    if (skip) continue;
    const [p0, p1, p2] = verts;
    const area = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1]);
    // NDC y up: counter-clockwise has positive area.
    const ccw = area > 0;
    let kept;
    if (batched) {
      assert.equal(draw.cullOn, false, 'batch draws with fixed-function culling off');
      const frontCW = !ccw;                       // gl.frontFace(gl.CW)
      const effFront = frontCW !== neg;
      kept = effFront !== (draw.u.get('uBCullFront')[0] > 0.5);
    } else {
      const isFront = draw.frontFace === ENUMS.CCW ? ccw : !ccw;
      kept = draw.cull === ENUMS.BACK ? isFront : !isFront;
    }
    if (kept) out.push({ verts, ns, color, alpha });
  }
  return out;
}
// Canonical form: which way a triangle faces after the draw's own frontFace.
function canon(list) {
  return list.map((t) => {
    // Facing is compared on its own, so the vertices can be put in a fixed
    // order: a mirrored part's triangle is stored reversed in the batch.
    const order = [0, 1, 2].sort((i, j) => (t.verts[i][0] - t.verts[j][0]) || (t.verts[i][1] - t.verts[j][1]));
    const verts = order.map((i) => t.verts[i]);
    const ns = order.map((i) => t.ns[i]);
    return { verts, ns, color: t.color, alpha: t.alpha };
  });
}
function close(a, b, eps, what, ink) {
  assert.equal(a.length, b.length, what + ': triangle count');
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    for (let k = 0; k < 3; k++) for (let j = 0; j < 2; j++)
      assert.ok(Math.abs(x.verts[k][j] - y.verts[k][j]) < eps, `${what}: triangle ${i} vertex ${k} ${x.verts[k]} vs ${y.verts[k]}`);
    for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++)
      assert.ok(Math.abs(x.ns[k][j] - y.ns[k][j]) < 1e-4, `${what}: triangle ${i} normal`);
    // The outline pass paints a fixed ink in both fragment shaders and never
    // reads uColor, which the per-part path leaves at whatever it set last.
    if (!ink) for (let j = 0; j < 3; j++) assert.ok(Math.abs(x.color[j] - y.color[j]) < 1e-5, `${what}: triangle ${i} colour`);
    assert.ok(Math.abs(x.alpha - y.alpha) < 1e-6, `${what}: triangle ${i} alpha`);
  }
}
// Group a run of draws into passes by (uInk, uOutline, cull) the way pass() issues them.
function passes(draws) {
  const out = [];
  for (const d of draws) {
    const key = d.u.get('uInk')[0] + '/' + d.u.get('uOutline')[0];
    if (!out.length || out[out.length - 1].key !== key) out.push({ key, draws: [] });
    out[out.length - 1].draws.push(d);
  }
  return out;
}

function render(search, snap, options) {
  const { P, gl, ctx } = loadPlayer3D(search);
  assert.equal(P.draw(snap, ctx, options || {}), true, P.failure);
  return { P, gl };
}

test('batched character path draws exactly the per-part path, outline and body', () => {
  for (const seed of [1, 7, 42, -1]) {
    const snap = soldier(Math.abs(seed));
    // seed -1: the whole figure mirrored, as when it turns to face the other way
    if (seed < 0) for (const p of snap.parts) for (const k of [0, 1, 2]) p.matrix[k] *= -1;
    const per = render('?p3dbatch=0', snap), bat = render('', snap);
    assert.equal(per.P.getDiagnostics().batch.ready, false);
    assert.equal(bat.P.getDiagnostics().batch.ready, true, bat.P.getDiagnostics().batch.failure);
    const pp = passes(per.gl.st.draws), bp = passes(bat.gl.st.draws);
    assert.equal(bp.length, pp.length, 'same passes');
    for (const p of bp) assert.equal(p.draws.length, 1, 'one draw per pass when batched');
    assert.ok(per.gl.st.draws.length > 40, `per-part path issued ${per.gl.st.draws.length} draws`);
    for (let i = 0; i < pp.length; i++) {
      assert.equal(pp[i].key, bp[i].key);
      const a = canon(pp[i].draws.flatMap(trianglesOf));
      const b = canon(bp[i].draws.flatMap(trianglesOf));
      close(a, b, 1e-4, `seed ${seed} pass ${pp[i].key}`, pp[i].draws[0].u.get('uInk')[0] === 1);
    }
    assert.equal(bat.P.stats.batchedDraws, 1);
  }
});

test('both fragment shaders paint the outline without reading uColor', () => {
  const ref = fs.readFileSync(path.join(__dirname, 'player3d-refinement.js'), 'utf8');
  const frags = [slice('const fragmentSource = `', '}`;'), ref.slice(ref.indexOf('const FRAGMENT_SOURCE = `'), ref.indexOf('}`;', ref.indexOf('const FRAGMENT_SOURCE = `')))];
  for (const f of frags) {
    const ink = f.slice(f.indexOf('if (uInk == 1.0)'), f.indexOf('return;', f.indexOf('if (uInk == 1.0)')));
    assert.ok(ink.length > 10, 'ink branch found');
    assert.ok(!/uColor/.test(ink), 'ink branch reads no uColor');
    assert.match(f, /^uniform vec3 uColor;$/m, 'batchFragment() can rewrite uColor');
    assert.match(f, /^uniform float uAlpha;$/m, 'batchFragment() can rewrite uAlpha');
    assert.match(f, /void main\(\) \{/, 'batchFragment() can add the cull test');
  }
});

test('batched cast shadow matches the per-part cast', () => {
  const snap = soldier(3);
  const cast = { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0.55, 0.7, 0.05, 0, 0, 0, 0, 1], color: [0.1, 0.1, 0.12] };
  const per = render('?p3dbatch=0', snap, { cast }), bat = render('', snap, { cast });
  assert.equal(bat.gl.st.draws.length, 1);
  const a = canon(per.gl.st.draws.flatMap(trianglesOf));
  const b = canon(bat.gl.st.draws.flatMap(trianglesOf));
  close(a, b, 1e-4, 'cast');
});

// Every blood cap a run of draws paints, as {ref, m (column-major 4x4 xyz
// rows), color, alpha}, whether drawn one per call (uModel/uColor/uAlpha) or
// many per call (uM/uS rows, cap meshes back to back).
const CAP_COUNT = ASSET.meshes.cap.indices.length;
function capsOf(draws) {
  const out = [];
  for (const d of draws) {
    if (!(d.stencilOn && d.stencilFn === ENUMS.EQUAL)) continue;
    if (d.u.has('uM') && d.vao.attribs[2]) {
      const M = d.u.get('uM'), S = d.u.get('uS'), n = d.count / CAP_COUNT;
      assert.equal(n, Math.floor(n), 'whole caps per draw');
      for (let i = 0; i < n; i++) {
        const r = M.slice(i * 12, i * 12 + 12);
        out.push({ ref: d.stencilRef, m: [r[0], r[4], r[8], r[1], r[5], r[9], r[2], r[6], r[10], r[3], r[7], r[11]],
                   color: S.slice(i * 4, i * 4 + 3), alpha: S[i * 4 + 3] });
      }
    } else {
      const m = d.u.get('uModel');
      out.push({ ref: d.stencilRef, m: [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10], m[12], m[13], m[14]],
                 color: Array.from(d.u.get('uColor')), alpha: d.u.get('uAlpha')[0] });
    }
  }
  return out;
}
// Caps on different parts never share a pixel, so compare per part, in order.
function sameCaps(a, b) {
  assert.equal(b.length, a.length, 'same number of caps');
  const byRef = (list) => { const m = new Map(); for (const c of list) { if (!m.has(c.ref)) m.set(c.ref, []); m.get(c.ref).push(c); } return m; };
  const A = byRef(a), B = byRef(b);
  assert.deepEqual([...B.keys()].sort(), [...A.keys()].sort(), 'same parts');
  for (const [ref, la] of A) {
    const lb = B.get(ref);
    assert.equal(lb.length, la.length, `part ${ref} cap count`);
    for (let i = 0; i < la.length; i++) {
      for (let k = 0; k < 12; k++) assert.ok(Math.abs(la[i].m[k] - lb[i].m[k]) < 1e-5, `part ${ref} cap ${i} matrix[${k}]`);
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(la[i].color[k] - lb[i].color[k]) < 1e-6, `part ${ref} cap ${i} colour`);
      assert.ok(Math.abs(la[i].alpha - lb[i].alpha) < 1e-6, `part ${ref} cap ${i} alpha`);
    }
  }
}
function wounded(seed) {
  const snap = soldier(seed);
  const at = (i) => ({ x: snap.parts[i].matrix[12], y: snap.parts[i].matrix[13] });
  snap.stains = [
    { ...at(1), z: 0, part: 'torso1', size: 2, color: [102, 4, 14, 220] },
    { ...at(0), z: 0, part: 'head0', size: 1, color: [120, 10, 20, 200] },
    { ...at(1), z: 0, part: 'torso1', size: 1.5, color: [90, 0, 10, 255] },
    { ...at(0), z: 0, part: 'head0', size: 0.8, color: [80, 0, 0] },
  ];
  return snap;
}

test('blood caps: one draw per wounded part, the same caps as one draw per wound', () => {
  const snap = wounded(8);
  const per = render('?p3dbatch=0', snap), bat = render('', snap);
  const a = capsOf(per.gl.st.draws), b = capsOf(bat.gl.st.draws);
  assert.ok(a.length === 4, `per-wound path drew ${a.length} caps`);
  sameCaps(a, b);
  const capDraws = bat.gl.st.draws.filter((d) => d.stencilOn && d.stencilFn === ENUMS.EQUAL);
  assert.equal(capDraws.length, 2, 'one cap draw per wounded part');
  for (const d of capDraws) assert.equal(d.cullOn, false, 'culled in the shader, like the body');
  for (const d of capDraws) assert.equal(d.u.get('uBCullFront')[0], 0, 'back faces culled, as cullFace(BACK)');
  for (const d of capDraws) assert.equal(d.depthMask, false);
});

test('a corpse keeps its per-part body and gets the same blood', () => {
  const snap = wounded(11);
  const per = loadPlayer3D('?p3dbatch=0'), bat = loadPlayer3D('');
  per.P.noBatch = 1; bat.P.noBatch = 1;
  assert.equal(per.P.draw(snap, per.ctx, {}), true);
  assert.equal(bat.P.draw(snap, bat.ctx, {}), true);
  assert.equal(bat.P.stats.batchedDraws, 0, 'body per part');
  // Identical body draws...
  const body = (g) => g.st.draws.filter((d) => !(d.stencilOn && d.stencilFn === ENUMS.EQUAL));
  const pb = body(per.gl), bb = body(bat.gl);
  assert.equal(bb.length, pb.length);
  for (let i = 0; i < pb.length; i++) for (const k of ['uModel', 'uColor', 'uAlpha', 'uInk'])
    assert.deepEqual(bb[i].u.get(k), pb[i].u.get(k), `body draw ${i} ${k}`);
  // ...and the same caps.
  sameCaps(capsOf(per.gl.st.draws), capsOf(bat.gl.st.draws));
});

test('a wound\'s surface height is remembered only while its part has not moved', () => {
  const { P, ctx } = loadPlayer3D('');
  const snap = wounded(12);
  P.noBatch = 1;
  P.draw(snap, ctx, {});
  const first = P.stats.stainSurfaceHits || 0;
  P.draw(snap, ctx, {});
  assert.equal((P.stats.stainSurfaceHits || 0) - first, 4, 'all four reused while still');
  snap.parts[1].matrix[14] += 0.5;                     // the torso moved
  const before = P.stats.stainSurfaceHits;
  P.draw(snap, ctx, {});
  // The two head wounds are reused; of the two torso wounds -- both at the
  // same point -- the first is recomputed against the new matrix and the
  // second reuses that fresh answer (identical inputs, identical height).
  assert.equal(P.stats.stainSurfaceHits - before, 3, 'head wounds reused, torso recomputed once');
});

test('wounded figures are batched and their blood caps match the per-part path', () => {
  const snap = soldier(5);
  // Wounds on two parts, two on the torso; positions inside each part's mesh
  // so stainSurface() finds a surface.
  const at = (i) => ({ x: snap.parts[i].matrix[12], y: snap.parts[i].matrix[13] });
  snap.stains = [
    { ...at(1), z: 0, part: 'torso1', size: 2, color: [102, 4, 14, 220] },
    { ...at(1), z: 0, part: 'torso1', size: 1.5, color: [90, 0, 10, 255] },
    { ...at(0), z: 0, part: 'head0', size: 1, color: [120, 10, 20, 200] },
  ];
  const per = render('?p3dbatch=0', snap), bat = render('', snap);
  assert.equal(bat.P.stats.batchedDraws, 1, 'wounded figure took the batch path');
  const a = capsOf(per.gl.st.draws), b = capsOf(bat.gl.st.draws);
  assert.ok(a.length >= 2, `per-part path drew ${a.length} caps`);
  sameCaps(a, b);
  // The batch path marks each wounded part once, colour off, with its id.
  const marks = bat.gl.st.draws.filter((d) => d.colorOn === false);
  assert.deepEqual(marks.map((d) => d.stencilRef).sort(), [1 % 254 + 1, 0 % 254 + 1].sort());
  for (const m of marks) assert.equal(m.stencilFn, ENUMS.ALWAYS);
  // ...and the cap draws see the same view and light as the per-part caps.
  const capDraw = (g) => g.st.draws.find((d) => d.stencilOn && d.stencilFn === ENUMS.EQUAL);
  for (const k of ['uBounds', 'uDepth', 'uView', 'uLight', 'uBands', 'uThresholds', 'uShadeContrast', 'uTint'])
    assert.deepEqual(capDraw(bat.gl).u.get(k), capDraw(per.gl).u.get(k), `cap sees ${k}`);
});

test('oversized figures fall back to the per-part path', () => {
  const big = soldier(6);
  while (big.parts.length <= 48) big.parts.push({ ...big.parts[3], part: 'extra' + big.parts.length });
  const b = render('', big);
  assert.equal(b.P.stats.batchedDraws, 0);
});

test('geometry is cached per mesh combination, not per mirroring', () => {
  const { P, gl, ctx } = loadPlayer3D('');
  const snap = soldier(9);
  for (let i = 0; i < 5; i++) P.draw(snap, ctx, {});
  assert.equal(P.stats.batchGeometries, 1);
  for (const k of [0, 1, 2]) snap.parts[3].matrix[k] *= -1;   // mirroring flips: same geometry
  for (const k of [0, 1, 2, 4, 5, 6]) snap.parts[0].matrix[k] *= -1;
  P.draw(snap, ctx, {});
  assert.equal(P.stats.batchGeometries, 1, 'mirroring is not part of the cache key');
  snap.parts[19].mesh = 'pistol';                                  // a different weapon is
  P.draw(snap, ctx, {});
  assert.equal(P.stats.batchGeometries, 2);
});

test('corpses keep the original per-part path', () => {
  const { P, ctx } = loadPlayer3D('');
  P.noBatch = 1;
  assert.equal(P.draw(soldier(4), ctx, {}), true);
  assert.equal(P.stats.batchedDraws, 0, 'held: per-part');
  assert.equal(P.stats.unbatchedDraws, 1);
  P.noBatch = 0;
  P.draw(soldier(4), ctx, {});
  assert.equal(P.stats.batchedDraws, 1, 'released: batched again');
  // Every corpse draw goes through player3DCorpseRender(), the falling body's
  // shadow through player3DFallRenderOptions(); both raise the hold, and a
  // queued wall shadow remembers it.
  const render = slice('function player3DCorpseRender(', '\nfunction ');
  assert.match(render, /const hold=!PLAYER3D_CORPSE_BATCH;\s*if\(hold\)Player3D\.noBatch\+\+[\s\S]*Player3D\.draw[\s\S]*if\(hold\)Player3D\.noBatch--/);
  const fall = slice('function player3DFallRenderOptions(', '\nfunction ');
  assert.match(fall, /const hold=!PLAYER3D_CORPSE_BATCH;\s*if\(hold\)Player3D\.noBatch\+\+[\s\S]*celFigureCast3D[\s\S]*if\(hold\)Player3D\.noBatch--/);
  assert.match(GAME, /const PLAYER3D_CORPSE_BATCH = typeof location !== 'undefined' && \/\[\?&\]corpsebatch=1\\b\//, 'only on request');
  const flush = slice('function celFigureWallFlush(', '\nfunction ');
  assert.match(flush, /if \(job\.noBatch\) Player3D\.noBatch\+\+/);
  assert.equal((GAME.match(/Player3D\.draw\(/g) || []).length, 5, 'no new unguarded Player3D.draw call sites');
});

// ---------------------------------------------------------------------------
// Corpse wounds in 3D
// ---------------------------------------------------------------------------
test('a living wound is still the flat cap it always was', () => {
  const snap = wounded(13);
  const { P, gl, ctx } = loadPlayer3D('?p3dbatch=0');
  P.draw(snap, ctx, {});
  const caps = gl.st.draws.filter((d) => d.stencilOn && d.stencilFn === ENUMS.EQUAL);
  assert.equal(caps.length, 4);
  for (const d of caps) {
    const m = d.u.get('uModel'), size = m[4];
    // the literal old stainMatrix: [0,0,.08,0, size,0,0,0, 0,size,0,0, x,y,z+.08,1]
    const want = [0, 0, 0.08, 0, size, 0, 0, 0, 0, size, 0, 0];
    for (let k = 0; k < 12; k++) assert.ok(Math.abs(m[k] - want[k]) < 1e-6, `stainMatrix[${k}]`);
  }
});

test('a corpse wound lies against the surface under it, same diameter, never mirrored', () => {
  for (const search of ['?p3dbatch=0', '']) {
    const { P, gl, ctx } = loadPlayer3D(search);
    // A head turned onto its side: its top surface under the wound slopes.
    const snap = soldier(14);
    const head = snap.parts[0];
    const x = head.matrix[12] + 0.3, y = head.matrix[13];
    const hit = P.surfaceAt(snap, x, y);
    assert.ok(hit, 'something is under the head');
    snap.stains = [{ x, y, part: hit.part, size: 2, color: [90, 0, 0, 220], align: true }];
    P.noBatch = 1;
    assert.equal(P.draw(snap, ctx, {}), true);
    const caps = capsOf(gl.st.draws);
    assert.equal(caps.length, 1, search + ': drawn');
    const m = caps[0].m;   // [col0 xyz, col1 xyz, col2 xyz, t xyz]
    const c0 = m.slice(0, 3), c1 = m.slice(3, 6), c2 = m.slice(6, 9);
    const len = (v) => Math.hypot(...v), dotp = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    assert.ok(Math.abs(len(c0) - 0.08) < 1e-6, 'thin axis is .08 along the normal');
    assert.ok(Math.abs(len(c1) - 2) < 1e-5 && Math.abs(len(c2) - 2) < 1e-5, 'disc spans the old diameter');
    assert.ok(Math.abs(dotp(c0, c1)) < 1e-5 && Math.abs(dotp(c0, c2)) < 1e-5 && Math.abs(dotp(c1, c2)) < 1e-4, 'orthogonal');
    const cr = [c1[1] * c2[2] - c1[2] * c2[1], c1[2] * c2[0] - c1[0] * c2[2], c1[0] * c2[1] - c1[1] * c2[0]];
    assert.ok(dotp(c0, cr) > 0, 'right-handed: culled like every other cap');
    assert.ok(c0[2] > 0, 'faces up, toward the camera');
    // It sits on the surface it was placed on, lifted along its normal.
    const t = m.slice(9, 12);
    assert.ok(Math.abs(t[0] - x - c0[0]) < 1e-5 && Math.abs(t[1] - y - c0[1]) < 1e-5, 'centred on the wound point');
    assert.ok(Math.abs(t[2] - (hit.z + c0[2])) < 1e-4, 'on the surface');
  }
});

test('surfaceAt finds the topmost part, and nothing off the body', () => {
  const { P } = loadPlayer3D('');
  const snap = soldier(15);
  // Stack: the vest (18) is lifted above the torso (1) at the same place.
  snap.parts[18].matrix = snap.parts[1].matrix.slice(); snap.parts[18].matrix[14] += 3;
  const x = snap.parts[1].matrix[12], y = snap.parts[1].matrix[13];
  const hit = P.surfaceAt(snap, x, y);
  assert.ok(hit);
  const zs = [1, 18].map((i) => ({ i, z: P.surfaceAt({ parts: [snap.parts[i]] }, x, y) }));
  assert.equal(hit.part, snap.parts[18].part, 'the part on top wins');
  assert.equal(P.surfaceAt(snap, 1e4, 1e4), null, 'nothing out in the street');
});

test('the main corpse draw converts wounds and paints only the rest flat', () => {
  const draw = slice('function drawPlayer3DCorpse(', '// END GENERATED PLAYER3D');
  assert.match(draw, /wounds=player3DCorpseWoundStains\(c,body\)/);
  assert.match(draw, /player3DCorpseRender\(r,wounds\?wounds\.snapshot:body\)/);
  assert.match(draw, /player3DCorpseDecals\(r,c,snapshot,wounds&&wounds\.converted\)/);
  const conv = slice('function player3DCorpseWoundStains(', '\nfunction ');
  assert.match(conv, /if\(d\.particleBeam\)continue;/, 'beam burns stay 2D');
  assert.match(conv, /if\(!hit\)continue;/, 'no body under it: stays 2D');
  const flat = slice('function _player3DCorpseDecalsImpl(', '\nfunction ');
  assert.match(flat, /if\(skip&&skip\.has\(d\)\)continue;/);
});

// ---------------------------------------------------------------------------
// Exact render cache for bodies
// ---------------------------------------------------------------------------
function spyCtx() {
  const calls = [];
  const ctx = { calls, drawImage: (...a) => calls.push(a), getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
                getTransform: () => ({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }) };
  return ctx;
}
function corpseDraws(search, script) {
  const { P, gl } = loadPlayer3D(search);
  const ctx = spyCtx();
  P.noBatch = 1;
  const out = [];
  for (const step of script) {
    const before = gl.st.draws.length;
    const opts = step.opts || {};
    assert.equal(P.draw(step.snap, ctx, opts), true);
    out.push({ glDraws: gl.st.draws.length - before, image: ctx.calls[ctx.calls.length - 1] });
  }
  return { P, out };
}

test('a still body renders twice, then comes from the cache with no GL work', () => {
  const snap = wounded(16);
  // Draw 0 is the renderer's one-time pipeline check (startup, in the game).
  const { P, out } = corpseDraws('', [{ snap }, { snap }, { snap }, { snap }, { snap }]);
  assert.ok(out[1].glDraws > 0 && out[2].glDraws > 0, 'first two frames render');
  assert.equal(out[3].glDraws, 0, 'third frame: cached');
  assert.equal(out[4].glDraws, 0);
  assert.equal(P.stats.renderCacheHits, 2);
  // Drawn with exactly the rendered copy's source rectangle and destination.
  const live = out[2].image, cached = out[3].image;
  assert.notEqual(cached[0], live[0], 'from the cached copy, not the GL canvas');
  assert.deepEqual(cached.slice(1), live.slice(1), 'same source rect, same destination');
});

test('anything that changes the pixels renders again', () => {
  const a = wounded(17);
  const moved = wounded(17); moved.parts[3].matrix[12] += 0.01;                 // a twitch
  const lit = { lighting: { direction: [0.3, 0.1, 0.9], contrast: 0.7 } };    // a light passes
  const hurt = wounded(17); hurt.stains = hurt.stains.concat([{ ...hurt.stains[0], size: 3 }]);
  const { out } = corpseDraws('', [{ snap: a }, { snap: a }, { snap: a }, { snap: a }, { snap: moved }, { snap: a, opts: lit }, { snap: hurt }]);
  assert.equal(out[3].glDraws, 0, 'cached while still');
  assert.ok(out[4].glDraws > 0, 'a moved part renders');
  assert.ok(out[5].glDraws > 0, 'different light renders');
  assert.ok(out[6].glDraws > 0, 'a new wound renders');
});

test('living figures, shadows and ?p3dcache=0 are never cached', () => {
  const snap = wounded(18);
  const living = loadPlayer3D(''); living.P.noBatch = 0;
  const ctx = spyCtx();
  for (let i = 0; i < 4; i++) living.P.draw(snap, ctx, {});
  assert.equal(living.P.stats.renderCacheHits, 0, 'living: never');
  const cast = { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0.55, 0.7, 0.05, 0, 0, 0, 0, 1], color: [0.1, 0.1, 0.12] };
  const { P: Pc } = corpseDraws('', [{ snap, opts: { cast } }, { snap, opts: { cast } }, { snap, opts: { cast } }]);
  assert.equal(Pc.stats.renderCacheHits, 0, 'shadows: never');
  const { P: Poff } = corpseDraws('?p3dcache=0', [{ snap }, { snap }, { snap }]);
  assert.equal(Poff.stats.renderCacheHits, 0, 'switched off');
});

// ---------------------------------------------------------------------------
// ?p3dbitmap=1: renders handed over as ImageBitmaps
// ---------------------------------------------------------------------------
function bitmapWorld() {
  const events = [], bitmaps = [];
  const extra = (sb, gl) => {
    const read = gl.readPixels;
    gl.readPixels = (...a) => { events.push('readPixels'); return read(...a); };
    sb.OffscreenCanvas = class { constructor(w, h) { this.width = w; this.height = h; }
      getContext(k) { return k === 'webgl2' ? gl : null; } addEventListener() {}
      transferToImageBitmap() { events.push('transfer'); const b = { bitmap: bitmaps.length, closed: 0, close() { this.closed++; } }; bitmaps.push(b); return b; } };
  };
  return { events, bitmaps, extra };
}
test('?p3dbitmap=1 hands each render over as one bitmap, after the pixel check, and releases it', () => {
  const w = bitmapWorld();
  const { P, gl } = loadPlayer3D('?p3dbitmap=1', w.extra);
  const ctx = spyCtx();
  const snap = soldier(21);
  assert.equal(P.draw(snap, ctx, {}), true);
  assert.equal(P.getDiagnostics().bitmap, true);
  assert.deepEqual(w.events.slice(0, 2), ['readPixels', 'transfer'], 'pixels checked before the buffer is handed over');
  const main = ctx.calls[ctx.calls.length - 1];
  assert.equal(main[0], w.bitmaps[0], 'drawn from the bitmap');
  assert.equal(w.bitmaps.length, 1, 'one bitmap per render, shared by every reader');
  assert.ok(w.bitmaps.every((b) => b.closed === 1), 'released once');
  // Same GL work as the ordinary path, same destination.
  const plain = loadPlayer3D(''); const pctx = spyCtx();
  plain.P.draw(soldier(21), pctx, {});
  assert.equal(gl.st.draws.length, plain.gl.st.draws.length);
  assert.deepEqual(main.slice(1), pctx.calls[pctx.calls.length - 1].slice(1), 'same source rect and destination');
  // Shadows: the four taps read a copy made from the bitmap, then it is released.
  const cast = { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0.55, 0.7, 0.05, 0, 0, 0, 0, 1], color: [0.1, 0.1, 0.12] };
  P.draw(snap, ctx, { cast });
  assert.equal(w.bitmaps.length, 2);
  assert.equal(w.bitmaps[1].closed, 1);
});
test('without ?p3dbitmap=1, or without OffscreenCanvas, renders copy from the canvas as before', () => {
  const w = bitmapWorld();
  const { P } = loadPlayer3D('', w.extra);
  P.draw(soldier(22), spyCtx(), {});
  assert.equal(P.getDiagnostics().bitmap, false);
  assert.equal(w.bitmaps.length, 0);
  const none = loadPlayer3D('?p3dbitmap=1');                 // no OffscreenCanvas in this sandbox
  assert.equal(none.P.draw(soldier(22), spyCtx(), {}), true);
  assert.equal(none.P.getDiagnostics().bitmap, false);
});

// ---------------------------------------------------------------------------
// Frame atlas: figures rendered ahead, copied once, drawn from slots
// ---------------------------------------------------------------------------
function atlasWorld() {
  const w = loadPlayer3D('');
  const sb = w.P && vm.runInContext('this', vm.createContext({})) && null;   // (unused)
  return w;
}
function atlasSetup() {
  const { P, gl } = loadPlayer3D('');
  const ctx = spyCtx();
  // The atlas renderer lives in the same sandbox as P.
  const A = P.__createAtlas ? P.__createAtlas() : null;
  return { P, gl, ctx, A };
}
function loadWithAtlas() {
  const gl = mockGL();
  const ctx2d = () => ({ drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
                         getTransform: () => ({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }) });
  const sb = {
    Math, Object, Array, Number, String, Error, Float32Array, Float64Array, Uint8Array, Uint16Array, Uint32Array,
    Int32Array, Uint8ClampedArray, Map, Set, WeakMap, JSON, Infinity, NaN, console, location: { search: '' },
    performance: { now: () => 0 }, PLAYER3D_ASSET: ASSET, frameCount: 5,
    document: { createElement: () => ({ width: 32, height: 32, addEventListener() {}, getContext: (k) => (k === 'webgl2' ? gl : ctx2d()) }) },
  };
  sb.window = sb; sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(slice('const Player3DView = (() => {', 'const Player3DMath = (() => {').replace(/^const /, 'var '), sb);
  vm.runInContext(slice('const Player3DMath = (() => {', '\nconst ').replace(/^const /, 'var '), sb);
  vm.runInContext(slice('function createPlayer3D(role) {', 'const Player3DQuat = (() => {').replace(/^const Player3D = /m, 'var Player3D = '), sb);
  vm.runInContext('var A = createPlayer3D("atlas"); Player3D.linkAtlas(A);', sb);
  return { P: sb.Player3D, A: sb.A, gl, sb };
}

test('atlas: a prepared figure renders the same GL work into its slot', () => {
  const { P, A, gl } = loadWithAtlas();
  const ctx = spyCtx();
  P.draw(soldier(30), ctx, {});                        // the main renderer verifies itself
  const before = gl.st.draws.length;
  const plain = loadPlayer3D(''); plain.P.draw(soldier(31), spyCtx(), {});
  const live = plain.gl.st.draws.length;
  assert.equal(A.atlasBegin(), true);
  A.preparingNow = true;
  assert.equal(P.draw(soldier(31), ctx, {}), true, 'routed to the atlas');
  A.preparingNow = false;
  const prepared = gl.st.draws.slice(before);
  assert.equal(prepared.length, plain.gl.st.draws.slice(-prepared.length).length);
  const immediate = plain.gl.st.draws.slice(live - prepared.length);
  for (let i = 0; i < prepared.length; i++) {
    for (const [k, v] of immediate[i].u) {
      if (k === 'uM' || k === 'uS' || k === 'uBounds' || k === 'uDepth' || k === 'uView' || k === 'uLight' || k === 'uModel' || k === 'uColor')
        assert.deepEqual(prepared[i].u.get(k), v, `draw ${i} ${k}`);
    }
    assert.equal(prepared[i].count, immediate[i].count);
  }
  const vp = prepared[0].viewport, st = A.atlasState();
  assert.equal(st.slots, 1);
  assert.ok(vp[0] >= 8, 'drawn into a padded slot, not the corner');
});

test('atlas: the figure is then drawn from its slot with no GL work, same destination', () => {
  const { P, A, gl } = loadWithAtlas();
  const ctx = spyCtx();
  P.draw(soldier(32), ctx, {});                        // verify
  const ref = ctx.calls[ctx.calls.length - 1];
  A.atlasBegin(); A.preparingNow = true; P.draw(soldier(32), ctx, {}); A.preparingNow = false;
  assert.equal(A.atlasEnd(5), true, 'copied once, validated');
  const before = gl.st.draws.length, calls = ctx.calls.length;
  P.expectAtlas = true;                                // the game predicted this figure
  assert.equal(P.draw(soldier(32), ctx, {}), true);
  assert.equal(gl.st.draws.length, before, 'no GL work');
  const hit = ctx.calls[calls];
  assert.equal(hit[0], A.atlasImage(), 'from the 2D atlas');
  assert.deepEqual(hit.slice(3), ref.slice(3), 'same size and destination');
  assert.equal(P.stats.atlasHits, 1);
  // Another frame: the slots are stale, the figure renders normally.
  vm.runInContext('frameCount = 6', loadWithAtlas().sb);
});

test('atlas: a cast shadow comes from its slot as the same four taps', () => {
  const { P, A, gl } = loadWithAtlas();
  const ctx = spyCtx();
  const cast = { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0.55, 0.7, 0.05, 0, 0, 0, 0, 1], color: [0.1, 0.1, 0.12] };
  P.draw(soldier(33), ctx, {});
  const live = spyCtx(); P.draw(soldier(33), live, { cast });
  A.atlasBegin(); A.preparingNow = true; P.draw(soldier(33), ctx, { cast }); A.preparingNow = false; A.atlasEnd(5);
  const before = gl.st.draws.length; ctx.calls.length = 0;
  P.expectAtlas = true;
  P.draw(soldier(33), ctx, { cast });
  assert.equal(gl.st.draws.length, before, 'no GL work');
  assert.equal(ctx.calls.length, 4, 'four taps');
  for (let i = 0; i < 4; i++) {
    assert.equal(ctx.calls[i][0], A.atlasImage());
    assert.deepEqual(ctx.calls[i].slice(3), live.calls[live.calls.length - 4 + i].slice(3), `tap ${i} lands where it did`);
  }
});

test('atlas: a draw that differs from the prediction renders normally', () => {
  const { P, A, gl } = loadWithAtlas();
  const ctx = spyCtx();
  P.draw(soldier(34), ctx, {});
  A.atlasBegin(); A.preparingNow = true; P.draw(soldier(34), ctx, {}); A.preparingNow = false; A.atlasEnd(5);
  const before = gl.st.draws.length;
  P.expectAtlas = true;
  P.draw(soldier(34), ctx, { lighting: { direction: [0.2, 0.3, 0.9], contrast: 0.6 } });
  assert.ok(gl.st.draws.length > before, 'rendered');
  assert.equal(P.stats.atlasHits, 0);
  assert.equal(P.stats.atlasExpectedMisses, 1);
  const moved = soldier(34); moved.parts[2].matrix[12] += 0.25;
  const b2 = gl.st.draws.length;
  P.draw(moved, ctx, {});
  assert.ok(gl.st.draws.length > b2, 'a moved part renders');
  assert.equal(P.stats.atlasExpectedMisses, 2);
});

test('atlas: a draw the game did not predict never looks the atlas up', () => {
  const { P, A, gl } = loadWithAtlas();
  const ctx = spyCtx();
  P.draw(soldier(36), ctx, {});
  A.atlasBegin(); A.preparingNow = true; P.draw(soldier(36), ctx, {}); A.preparingNow = false; A.atlasEnd(5);
  const before = gl.st.draws.length;
  P.expectAtlas = false;                               // a corpse, the player, a wall shadow
  assert.equal(P.draw(soldier(36), ctx, {}), true);
  assert.ok(gl.st.draws.length > before, 'rendered as before');
  assert.equal(P.stats.atlasHits, 0);
  assert.equal(P.stats.atlasMisses, 0, 'not even counted as a miss');
});

test('atlas: a figure too big for the atlas still counts as drawn, and renders in the pass', () => {
  const { P, A } = loadWithAtlas();
  const ctx = spyCtx();
  P.draw(soldier(37), ctx, {});
  A.atlasBegin(); A.preparingNow = true;
  assert.equal(P.draw(soldier(37), ctx, { resolutionScale: 64 }), true, 'counted, so the crowd count stays in step');
  A.preparingNow = false;
  assert.equal(A.stats.atlasFull, 1);
  assert.equal(A.atlasState().slots, 0, 'nothing allocated');
});

test('atlas: an empty copy switches the atlas off for good', () => {
  const { P, A, gl, sb } = loadWithAtlas();
  const ctx = spyCtx();
  P.draw(soldier(35), ctx, {});
  gl.readPixels = (x, y, w, h, f, t, out) => out.fill(0);   // the GPU drew nothing
  A.atlasBegin(); A.preparingNow = true; P.draw(soldier(35), ctx, {}); A.preparingNow = false;
  assert.equal(A.atlasEnd(5), false);
  assert.equal(A.atlasState().broken, true);
  assert.equal(A.atlasBegin(), false, 'stays off');
});
