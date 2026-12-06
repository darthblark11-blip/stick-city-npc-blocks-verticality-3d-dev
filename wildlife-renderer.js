(() => {
  'use strict';

  const assetUrl = new URL('assets/wildlife/forest-wildlife.bin',
    document.currentScript?.src || document.baseURI);
  const stride = 16;
  const cameraTilt = .30;
  const parts = ['body', 'head', 'tail', 'legFL', 'legFR', 'legHL', 'legHR', 'wingL', 'wingR', 'antlers'];
  const poses = new Float32Array(parts.length * 16);
  const bounds = new Float64Array(6);
  const projection = new Float64Array(9);
  const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
  const smooth = (value) => value * value * (3 - 2 * value);
  let asset, loading, unavailable = false;
  let canvas, gl, resources, lost = false, failed = false;

  const vertexShader = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec3 aPosition;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aColor;
layout(location=3) in uint aPart;
uniform mat4 uPose[10];
uniform vec4 uBox;
uniform vec4 uCamera;
uniform vec2 uDepth;
uniform vec3 uSlither;
uniform bool uHideAntlers;
out vec3 vNormal;
flat out vec3 vColor;

void main() {
  if (uHideAntlers && aPart == 9u) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 point = aPosition / 4096.0;
  vec3 normal = aNormal;
  if (uSlither.z > 0.0) {
    float back = uSlither.y - point.x;
    float envelope = clamp(back * 0.49, 0.0, 1.0);
    float phase = uSlither.x - back * 5.7;
    float wave = sin(phase);
    float slope = 5.7 * cos(phase) * envelope;
    if (envelope > 0.0 && envelope < 1.0) slope -= 0.49 * wave;
    point.y += uSlither.z * envelope * wave;
    normal.x -= uSlither.z * slope * normal.y;
  }

  mat4 pose = uPose[aPart];
  vec3 world = (pose * vec4(point, 1.0)).xyz;
  world.z += uCamera.w;
  float t = world.z * uCamera.z;
  float w = 1.0 - t;
  vec2 numerator = world.xy + uCamera.xy * t;
  vec2 xy = ((numerator - uBox.xy * w) * uBox.zw - vec2(w)) * vec2(1.0, -1.0);
  gl_Position = vec4(xy, uDepth.x + uDepth.y * world.z, w);
  vNormal = mat3(pose) * normal;
  vColor = aColor;
}`;

  const fragmentShader = `#version 300 es
precision mediump float;
uniform vec4 uLight;
in vec3 vNormal;
flat in vec3 vColor;
out vec4 fragColor;

void main() {
  vec3 normal = normalize(vNormal);
  float diffuse = dot(normal, uLight.xyz);
  float direct = 0.18 * smoothstep(-0.22, 0.12, diffuse)
               + 0.17 * smoothstep(0.47, 0.68, diffuse);
  float sky = 0.07 * max(0.0, normal.z);
  float tone = 0.64 + sky + direct * uLight.w;
  fragColor = vec4(vColor * tone, 1.0);
}`;

  function parseAsset(buffer) {
    if (buffer.byteLength < 4) throw new Error('Missing wildlife mesh header');
    const data = new DataView(buffer);
    const headerLength = data.getUint32(0, true);
    const start = Math.ceil((4 + headerLength) / 4) * 4;
    if (start >= buffer.byteLength || (buffer.byteLength - start) % stride)
      throw new Error('Invalid wildlife mesh payload');
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, headerLength)));
    if (!Array.isArray(header.parts) || header.parts.length < 9 || header.parts.length > parts.length ||
      header.parts.some((name, index) => name !== parts[index]) || !header.models)
      throw new Error('Invalid wildlife mesh layout');

    const vertices = new Uint8Array(buffer, start);
    const models = Object.create(null);
    for (const [id, model] of Object.entries(header.models)) {
      const {first, count, pivots} = model;
      if (!Number.isInteger(first) || first < 0 || !Number.isInteger(count) || count <= 0 || count % 3 ||
        first + count > vertices.length / stride || !Array.isArray(model.bounds) ||
        model.bounds.length !== 6 || !model.bounds.every(Number.isFinite) || !Array.isArray(pivots))
        throw new Error('Invalid wildlife mesh: ' + id);

      const boxes = new Array(parts.length);
      for (let i = first; i < first + count; i++) {
        const offset = start + stride * i;
        const part = data.getUint8(offset + 12);
        if (part >= header.parts.length) throw new Error('Invalid wildlife mesh part: ' + id);
        let box = boxes[part];
        if (!box) box = boxes[part] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        for (let axis = 0; axis < 3; axis++) {
          const position = data.getInt16(offset + axis * 2, true) / 4096;
          box[axis] = Math.min(box[axis], position);
          box[axis + 3] = Math.max(box[axis + 3], position);
        }
      }
      const groups = [];
      boxes.forEach((box, part) => {
        const pivot = pivots[part === 9 ? 1 : part];
        if (!Array.isArray(pivot) || pivot.length !== 3 || !pivot.every(Number.isFinite))
          throw new Error('Invalid wildlife mesh pivot: ' + id);
        groups.push({part, pivot,
          x: (box[0] + box[3]) * .5, y: (box[1] + box[4]) * .5, z: (box[2] + box[5]) * .5,
          rx: (box[3] - box[0]) * .5, ry: (box[4] - box[1]) * .5, rz: (box[5] - box[2]) * .5});
      });
      models[id] = {first, count, groups, nose: model.bounds[3]};
    }
    if (!Object.keys(models).length) throw new Error('Missing wildlife meshes');
    return {vertices, models};
  }

  function preload() {
    if (!loading) loading = fetch(assetUrl).then((response) => {
      if (!response.ok) throw new Error('Failed to load wildlife meshes');
      return response.arrayBuffer();
    }).then((buffer) => {
      asset = parseAsset(buffer);
      return true;
    }).catch(() => {
      unavailable = true;
      return false;
    });
    return loading;
  }

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
    const message = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(message);
  }

  function createResources() {
    let vertex, fragment, program, buffer, vao;
    try {
      vertex = compile(gl.VERTEX_SHADER, vertexShader);
      fragment = compile(gl.FRAGMENT_SHADER, fragmentShader);
      program = gl.createProgram();
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));

      vao = gl.createVertexArray();
      buffer = gl.createBuffer();
      if (!vao || !buffer) throw new Error('Wildlife mesh buffer unavailable');
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, asset.vertices, gl.STATIC_DRAW);
      gl.vertexAttribPointer(0, 3, gl.SHORT, false, stride, 0);
      gl.vertexAttribPointer(1, 3, gl.BYTE, true, stride, 6);
      gl.vertexAttribPointer(2, 3, gl.UNSIGNED_BYTE, true, stride, 9);
      gl.vertexAttribIPointer(3, 1, gl.UNSIGNED_BYTE, stride, 12);
      for (let i = 0; i < 4; i++) gl.enableVertexAttribArray(i);

      const uniform = (name) => gl.getUniformLocation(program, name);
      const uniforms = {pose: uniform('uPose[0]'), box: uniform('uBox'), camera: uniform('uCamera'),
        depth: uniform('uDepth'), slither: uniform('uSlither'), hideAntlers: uniform('uHideAntlers'),
        light: uniform('uLight')};
      gl.useProgram(program);
      gl.clearColor(0, 0, 0, 0);
      gl.enable(gl.DEPTH_TEST);
      if (gl.getError() !== gl.NO_ERROR) throw new Error('Wildlife mesh setup failed');
      return {program, buffer, vao, uniforms};
    } catch (error) {
      if (vao) gl.deleteVertexArray(vao);
      if (buffer) gl.deleteBuffer(buffer);
      if (program) gl.deleteProgram(program);
      throw error;
    } finally {
      if (vertex) gl.deleteShader(vertex);
      if (fragment) gl.deleteShader(fragment);
    }
  }

  function ensureResources() {
    if (unavailable || lost || failed) return false;
    if (!asset) { preload(); return false; }
    if (resources) return true;
    try {
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.width = canvas.height = 32;
        canvas.addEventListener('webglcontextlost', (event) => {
          event.preventDefault();
          lost = true;
          resources = null;
        });
        canvas.addEventListener('webglcontextrestored', () => {
          lost = false;
          failed = false;
        });
      }
      if (!gl) gl = canvas.getContext('webgl2', {alpha: true, depth: true, stencil: false,
        antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: true,
        powerPreference: 'high-performance'});
      if (!gl) throw new Error('WebGL2 unavailable');
      resources = createResources();
      return true;
    } catch (_) {
      failed = true;
      return false;
    }
  }

  function includeBounds(group, offset, slither) {
    for (let axis = 0; axis < 3; axis++) {
      const i = offset + axis;
      const center = poses[i] * group.x + poses[i + 4] * group.y + poses[i + 8] * group.z + poses[i + 12];
      const radius = Math.abs(poses[i]) * group.rx + Math.abs(poses[i + 4]) * (group.ry + slither)
        + Math.abs(poses[i + 8]) * group.rz;
      bounds[axis] = Math.min(bounds[axis], center - radius);
      bounds[axis + 3] = Math.max(bounds[axis + 3], center + radius);
    }
  }

  function setPart(group, headingX, headingY, rootCos, rootSin, pitch, roll, yaw, dx, dy, dz) {
    const [x, y, z] = group.pivot;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const offset = group.part * 16;
    // Rz * Ry * Rx around the anatomical pivot, then the animal's roll and heading.
    poses[offset] = cy * cp;
    poses[offset + 1] = sy * cp;
    poses[offset + 2] = -sp;
    poses[offset + 4] = cy * sp * sr - sy * cr;
    poses[offset + 5] = sy * sp * sr + cy * cr;
    poses[offset + 6] = cp * sr;
    poses[offset + 8] = cy * sp * cr + sy * sr;
    poses[offset + 9] = sy * sp * cr - cy * sr;
    poses[offset + 10] = cp * cr;
    poses[offset + 12] = x + dx - poses[offset] * x - poses[offset + 4] * y - poses[offset + 8] * z;
    poses[offset + 13] = y + dy - poses[offset + 1] * x - poses[offset + 5] * y - poses[offset + 9] * z;
    poses[offset + 14] = z + dz - poses[offset + 2] * x - poses[offset + 6] * y - poses[offset + 10] * z;
    poses[offset + 15] = 1;
    for (let column = offset; column < offset + 16; column += 4) {
      const px = poses[column], py = poses[column + 1], pz = poses[column + 2];
      const side = py * rootCos - pz * rootSin;
      poses[column] = headingX * px - headingY * side;
      poses[column + 1] = headingY * px + headingX * side;
      poses[column + 2] = py * rootSin + pz * rootCos;
    }
  }

  function poseAnimal(a, spec, p, model, bird, slither, hideAntlers) {
    const family = spec.family;
    const crawl = family === 'snake' || family === 'amphibian' || family === 'turtle';
    const fall = smooth(clamp(p.fall || 0, 0, 1));
    const side = p.tilt < 0 ? -1 : 1;
    const motion = p.prone ? 0 : Number.isFinite(a.motionBlend) ? clamp(a.motionBlend, 0, 1)
      : clamp(Math.hypot(a.vx || 0, a.vy || 0) / (spec.speed || 1), 0, 1);
    const clock = a.clock || 0, phase = a.phase || 0;
    const step = phase + clock * .012;
    const wingPhase = Number.isFinite(a.wingPhase) ? a.wingPhase : phase;
    const flap = Math.sin(wingPhase);
    const drop = clamp(a.fall?.drop || 0, 0, 1);
    const flight = a.airborne ? 1 - drop : 0;
    const warning = a.state === 'WARNING', charging = a.state === 'TERRITORIAL';
    const breathe = Math.sin(phase + clock * .048);
    const headPitch = fall * .21 + (crawl ? 0 : warning ? -.20 : charging ? .13 :
      a.state === 'GRAZE' && !bird ? (.14 + .24 * breathe) * (1 - motion) : -.025 * breathe);
    const headYaw = (warning || charging || p.prone ? 0 : .10 * Math.sin(phase + clock * .031) * (1 - motion));
    const rootRoll = -side * fall * (crawl ? .46 : 1.38) - clamp(a.turnVelocity || 0, -.2, .2) * flight * 1.3;
    const rootCos = Math.cos(rootRoll), rootSin = Math.sin(rootRoll);
    const gaitLift = (bird ? .015 : .035) * motion * (1 - Math.cos(step * 2));
    const stepSin = Math.sin(step), stepCos = Math.cos(step);

    bounds[0] = bounds[1] = bounds[2] = Infinity;
    bounds[3] = bounds[4] = bounds[5] = -Infinity;
    for (const group of model.groups) {
      const {part} = group;
      if (part === 9 && hideAntlers) continue;
      let pitch = 0, roll = 0, yaw = 0, dx = 0, dy = 0, dz = 0;
      if (part === 1 || part === 9) {
        pitch = headPitch;
        yaw = headYaw;
        dx = p.headDx || 0;
        dy = p.headDy || 0;
      } else if (part === 2) {
        pitch = -fall * .22 + (bird ? .1 * flap * flight : .07 * breathe * motion);
        yaw = .21 * Math.sin(step - .85) * motion;
      } else if (part >= 3 && part <= 6) {
        const legSide = part % 2 === 1 ? 1 : -1;
        const pair = part === 3 || part === 6 ? 1 : -1;
        const swing = stepSin * pair, lift = Math.max(0, stepCos * pair);
        const splay = a.deathType === 'EXPLOSIVE' ? 1.35 : 1;
        pitch = swing * motion * (crawl ? .20 : .42) - flight * .88 + (part < 5 ? -.34 : .25) * fall;
        roll = legSide * fall * splay * (legSide === side ? .37 : .21);
        dz = lift * motion * (crawl ? .028 : .095) + flight * .06;
      } else if (part === 7 || part === 8) {
        const wingSide = part === 7 ? 1 : -1;
        const fold = 1 - flight;
        // The authored flight rest has outstretched wings. Swing the spans
        // rearward, then settle them against the back in grounded poses.
        yaw = wingSide * (1.33 * fold + .12 * flap * flight);
        roll = wingSide * (.66 * flap * flight - .26 * fold + .18 * fall * side);
        pitch = -.11 * flap * flight;
        dz = .04 * fold;
      }
      setPart(group, p.c, p.s, rootCos, rootSin, pitch, roll, yaw, dx, dy, dz);
      includeBounds(group, part * 16, slither);
    }
    return flight * (1.3 + .075 * (1 - Math.cos(wingPhase))) + gaitLift - Math.min(0, bounds[2]) * fall;
  }

  function fitProjection(ctx, transform, radius, zOffset) {
    const {a, b, c, d, e, f} = transform;
    const det = a * d - b * c;
    const sx = Math.hypot(a, b) * radius, sy = Math.hypot(c, d) * radius;
    if (Math.abs(det) < 1e-10 || !Number.isFinite(sx) || !Number.isFinite(sy)) return false;
    const w = ctx.canvas.width, h = ctx.canvas.height;
    const dx = e - w * .5, dy = f - h * .5;
    const cameraX = (d * dx - c * dy) / det / radius;
    const low = bounds[2] + zOffset - .02, high = bounds[5] + zOffset + .02;
    const invHeight = 1 / Math.max(256 / radius, .9 * Math.max(w, h) / Math.max(sx, sy), high + 128 / radius);
    // Offset the overhead eye northward in the same direction as the world's
    // mass lean. Ground contacts stay fixed, even at screen center.
    const cameraY = (a * dy - b * dx) / det / radius + cameraTilt / invHeight;
    const t1 = low * invHeight, t2 = high * invHeight, w1 = 1 - t1, w2 = 1 - t2;
    const padX = 2 / Math.max(1, sx), padY = 2 / Math.max(1, sy);
    // With positive w, each projected bound extremum lies on a corner of
    // the posed AABB. Fit both Z planes so offset tall parts cannot clip.
    projection[0] = Math.min((bounds[0] + cameraX * t1) / w1, (bounds[0] + cameraX * t2) / w2) - padX;
    projection[1] = Math.min((bounds[1] + cameraY * t1) / w1, (bounds[1] + cameraY * t2) / w2) - padY;
    projection[2] = Math.max((bounds[3] + cameraX * t1) / w1, (bounds[3] + cameraX * t2) / w2) + padX;
    projection[3] = Math.max((bounds[4] + cameraY * t1) / w1, (bounds[4] + cameraY * t2) / w2) + padY;
    projection[4] = cameraX;
    projection[5] = cameraY;
    projection[6] = invHeight;
    projection[8] = -(w1 + w2) / (high - low);
    projection[7] = w1 - projection[8] * low;
    return Number.isFinite(projection[0]) && Number.isFinite(projection[3]);
  }

  // Everything one animal's draw sends the GPU, and where its picture lands:
  // the part matrices (0-159), the uniforms (160-177), the mesh range, the
  // pixel size and the destination rectangle. Two draws with the same record
  // put the same pixels in the same place.
  const SIG = 186;
  const sig = new Float64Array(SIG);
  const posesOut = new Float32Array(parts.length * 16);

  function compute(ctx, a, spec, p) {
    const model = asset.models[a.species];
    if (!model) return false;
    const t = ctx.getTransform();
    const bird = spec.family === 'bird' || spec.family === 'raptor' || spec.family === 'owl';
    const slither = spec.family === 'snake' ? .18 * (p.prone ? .15 : clamp(a.motionBlend || 0, 0, 1)) : 0;
    const hideAntlers = a.id % 5 === 1;
    // Parts a model does not have (and hidden antlers) are never drawn; zeroed
    // they do not carry the previous animal's matrices into this record.
    poses.fill(0);
    const heightOffset = poseAnimal(a, spec, p, model, bird, slither, hideAntlers);
    if (!fitProjection(ctx, t, p.r, heightOffset)) return false;
    const x = projection[0] * p.r, y = projection[1] * p.r;
    const width = (projection[2] - projection[0]) * p.r;
    const height = (projection[3] - projection[1]) * p.r;
    const pixelW = clamp(Math.ceil(width * Math.hypot(t.a, t.b)), 16, 512);
    const pixelH = clamp(Math.ceil(height * Math.hypot(t.c, t.d)), 16, 512);
    const lx = typeof LIGHT_DX === 'number' ? -LIGHT_DX : -.5;
    const ly = typeof LIGHT_DY === 'number' ? -LIGHT_DY : -.55;
    const lz = typeof sunHeight === 'function' ? .44 + sunHeight() * .80 : .9;
    const lightLength = Math.hypot(lx, ly, lz) || 1;
    const strength = typeof daylight === 'function' ? .57 + .43 * daylight() : .94;
    sig.set(poses, 0);
    sig[160] = projection[0]; sig[161] = projection[1]; sig[162] = 2 * p.r / width; sig[163] = 2 * p.r / height;
    sig[164] = projection[4]; sig[165] = projection[5]; sig[166] = projection[6]; sig[167] = heightOffset;
    sig[168] = projection[7]; sig[169] = projection[8];
    sig[170] = (a.phase || 0) + (a.clock || 0) * .012; sig[171] = model.nose; sig[172] = slither;
    sig[173] = hideAntlers ? 1 : 0;
    sig[174] = lx / lightLength; sig[175] = ly / lightLength; sig[176] = lz / lightLength; sig[177] = strength;
    sig[178] = model.first; sig[179] = model.count; sig[180] = pixelW; sig[181] = pixelH;
    sig[182] = x; sig[183] = y; sig[184] = width; sig[185] = height;
    return true;
  }

  // The draw in sig, into the pixelW x pixelH region whose bottom-left is (vx, vy).
  function render(vx, vy) {
    gl.viewport(vx, vy, sig[180], sig[181]);
    const u = resources.uniforms;
    for (let i = 0; i < 160; i++) posesOut[i] = sig[i];
    gl.uniformMatrix4fv(u.pose, false, posesOut);
    gl.uniform4f(u.box, sig[160], sig[161], sig[162], sig[163]);
    gl.uniform4f(u.camera, sig[164], sig[165], sig[166], sig[167]);
    gl.uniform2f(u.depth, sig[168], sig[169]);
    gl.uniform3f(u.slither, sig[170], sig[171], sig[172]);
    gl.uniform1i(u.hideAntlers, sig[173]);
    gl.uniform4f(u.light, sig[174], sig[175], sig[176], sig[177]);
    gl.drawArrays(gl.TRIANGLES, sig[178], sig[179]);
  }

  // ---- frame atlas -------------------------------------------------------
  // One copy out of WebGL a frame instead of one per animal. Every copy out of
  // a WebGL canvas makes the CPU wait for the GPU to finish everything queued
  // before it, so a herd of twenty deer on screen was twenty waits a frame.
  // The figures' renderer solved the same thing the same way (see "frame
  // atlas" in game.js). Before the depth pass the game prepares every animal
  // on screen: each is rendered into its own slot of one big canvas, and end()
  // copies that canvas to a 2D canvas once. The animal's real draw, meeting the
  // same record (sig), draws its slot from the 2D copy: same shaders, same
  // inputs, the same pixels. Anything not prepared, or prepared differently,
  // renders as before. ?wildatlas=0 turns it off.
  const ATLAS_SIZE = 1024, ATLAS_PAD = 8;
  const atlasOn = !(typeof location !== 'undefined' && /[?&]wildatlas=0\b/.test(location.search || ''));
  const atlasSlots = new Map(), slotPool = [];
  let poolUsed = 0, atlasX = 0, atlasY = 0, atlasRowH = 0;
  let atlasOpen = false, atlasReady = false, atlasValidated = false, atlasBroken = false;
  let atlas2D = null, atlas2DCtx = null;
  const stats = {prepared: 0, hits: 0, misses: 0, full: 0, copies: 0, direct: 0};

  function atlasAlloc(w, h) {
    if (atlasX + w + ATLAS_PAD * 2 > ATLAS_SIZE) { atlasY += atlasRowH; atlasX = 0; atlasRowH = 0; }
    if (atlasY + h + ATLAS_PAD * 2 > ATLAS_SIZE || w + ATLAS_PAD * 2 > ATLAS_SIZE) return null;
    const slot = slotPool[poolUsed] || (slotPool[poolUsed] = {x: 0, y: 0, w: 0, h: 0, sig: new Float64Array(SIG)});
    poolUsed++;
    slot.x = atlasX + ATLAS_PAD; slot.y = atlasY + ATLAS_PAD; slot.w = w; slot.h = h;
    atlasX += w + ATLAS_PAD * 2; atlasRowH = Math.max(atlasRowH, h + ATLAS_PAD * 2);
    return slot;
  }

  function begin() {
    atlasOpen = atlasReady = false;
    atlasSlots.clear(); poolUsed = 0; atlasX = atlasY = atlasRowH = 0;
    if (!atlasOn || atlasBroken || !ensureResources() || gl.isContextLost()) return false;
    if (canvas.width !== ATLAS_SIZE || canvas.height !== ATLAS_SIZE) canvas.width = canvas.height = ATLAS_SIZE;
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    atlasOpen = true;
    return true;
  }

  function prepare(ctx, a, spec, p) {
    if (!atlasOpen || !ctx || !a || !p || !(p.r > 0) || atlasSlots.has(a)) return false;
    try {
      if (!compute(ctx, a, spec, p)) return false;
      const slot = atlasAlloc(sig[180], sig[181]);
      if (!slot) { stats.full++; return false; }
      render(slot.x, ATLAS_SIZE - slot.y - slot.h);
      slot.sig.set(sig);
      atlasSlots.set(a, slot);
      stats.prepared++;
      return true;
    } catch (_) {
      return false;
    }
  }

  function end() {
    atlasOpen = false;
    if (!atlasSlots.size || atlasBroken) return false;
    try {
      if (gl.isContextLost()) return false;
      if (!atlas2D) { atlas2D = document.createElement('canvas'); atlas2DCtx = atlas2D.getContext('2d'); }
      if (!atlas2DCtx) { atlasBroken = true; return false; }
      if (atlas2D.width !== ATLAS_SIZE) atlas2D.width = ATLAS_SIZE;
      if (atlas2D.height !== ATLAS_SIZE) atlas2D.height = ATLAS_SIZE;
      atlas2DCtx.globalCompositeOperation = 'copy';
      atlas2DCtx.imageSmoothingEnabled = false;
      // Only the rows the slots reach; nothing is read from below them.
      const usedH = Math.min(ATLAS_SIZE, atlasY + atlasRowH);
      atlas2DCtx.drawImage(canvas, 0, 0, ATLAS_SIZE, usedH, 0, 0, ATLAS_SIZE, usedH);
      stats.copies++;
      if (!atlasValidated) {
        // Once: the copy carried what the GPU drew. If not, never use the atlas.
        let probe = null;
        for (const slot of atlasSlots.values()) { probe = slot; break; }
        const data = atlas2DCtx.getImageData(probe.x, probe.y, probe.w, probe.h).data;
        let any = false;
        for (let i = 3; i < data.length && !any; i += 4) any = data[i] !== 0;
        if (!any) { atlasBroken = true; atlasSlots.clear(); return false; }
        atlasValidated = true;
      }
      atlasReady = true;
      return true;
    } catch (_) {
      atlasBroken = true; atlasSlots.clear();
      return false;
    }
  }

  function sameRecord(other) {
    for (let i = 0; i < SIG; i++) if (other[i] !== sig[i]) return false;
    return true;
  }

  function draw(ctx, a, spec, p) {
    if (!ctx || !p || !(p.r > 0) || !ensureResources() || gl.isContextLost()) return false;
    try {
      if (!compute(ctx, a, spec, p)) return false;
      const pixelW = sig[180], pixelH = sig[181];
      const x = sig[182], y = sig[183], width = sig[184], height = sig[185];
      if (atlasReady) {
        const slot = atlasSlots.get(a);
        if (slot && sameRecord(slot.sig)) {
          ctx.drawImage(atlas2D, slot.x, slot.y, pixelW, pixelH, x, y, width, height);
          stats.hits++;
          return true;
        }
        if (slot) stats.misses++;
      }
      if (canvas.width < pixelW) canvas.width = 2 ** Math.ceil(Math.log2(pixelW));
      if (canvas.height < pixelH) canvas.height = 2 ** Math.ceil(Math.log2(pixelH));

      // Clear outside the source crop too. Canvas filtering may sample those
      // texels when the current animal is narrower than the previous draw.
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      render(0, canvas.height - pixelH);
      if (gl.isContextLost()) return false;
      ctx.drawImage(canvas, 0, 0, pixelW, pixelH, x, y, width, height);
      stats.direct++;
      return true;
    } catch (_) {
      return false;
    }
  }

  window.ForestWildlife3D = Object.freeze({draw, preload, begin, prepare, end,
    stats: () => Object.assign({ready: atlasReady, broken: atlasBroken, slots: atlasSlots.size}, stats)});
})();
