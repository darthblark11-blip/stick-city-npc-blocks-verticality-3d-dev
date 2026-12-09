/* Player 3D Model Refinement, Oblique Depth Camera, Enhanced Cel Shader,
 * Layered Procedural Anatomy/Gear Meshes & Reworked 3D Prone Kinematics.
 * Loaded before game.js in browser and importable directly in Node tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.Player3DRefinement = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const TAU = Math.PI * 2;
  const HALF_PI = Math.PI * 0.5;

  function clamp(v, lo = 0, hi = 1) {
    const n = Number(v);
    if (!Number.isFinite(n)) return lo;
    return Math.max(lo, Math.min(hi, n));
  }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function wrapAngle(a) {
    const v = Number(a) || 0;
    return Math.atan2(Math.sin(v), Math.cos(v));
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function pt(x = 0, y = 0, z = 0) {
    return { x: Number(x) || 0, y: Number(y) || 0, z: Number(z) || 0 };
  }

  function add(a, b) {
    return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
  }

  function sub(a, b) {
    return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
  }

  function mul(a, k) {
    return { x: a.x * k, y: a.y * k, z: a.z * k };
  }

  function mix(a, b, t) {
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
    };
  }

  function dot(a, b) {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  }

  function cross(a, b) {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x,
    };
  }

  function len(a) {
    return Math.hypot(a.x, a.y, a.z);
  }

  function norm(a, fallback) {
    const l = Math.hypot(a.x, a.y, a.z);
    if (l < 1e-8) return fallback ? { ...fallback } : { x: 0, y: 0, z: 1 };
    return { x: a.x / l, y: a.y / l, z: a.z / l };
  }

  function rotZ(p, a) {
    const c = Math.cos(a);
    const s = Math.sin(a);
    return { x: c * p.x - s * p.y, y: s * p.x + c * p.y, z: p.z };
  }

  function mat4(p, x, y, z, sx = 1, sy = 1, sz = 1) {
    return new Float32Array([
      x.x * sx, x.y * sx, x.z * sx, 0,
      y.x * sy, y.y * sy, y.z * sy, 0,
      z.x * sz, z.y * sz, z.z * sz, 0,
      p.x, p.y, p.z, 1,
    ]);
  }

  function solveTwoBoneIK(origin, target, upperLen, lowerLen, pole) {
    const diff = sub(target, origin);
    const rawD = Math.hypot(diff.x, diff.y, diff.z);
    const axis = rawD > 1e-6 ? mul(diff, 1 / rawD) : pt(1, 0, 0);
    const minD = Math.abs(upperLen - lowerLen) + 0.01;
    const maxD = upperLen + lowerLen - 0.01;
    const d = Math.max(minD, Math.min(maxD, rawD));
    const along = (upperLen * upperLen - lowerLen * lowerLen + d * d) / (2 * d);
    const height = Math.sqrt(Math.max(0, upperLen * upperLen - along * along));
    const toPole = sub(pole, origin);
    let bend = sub(toPole, mul(axis, dot(toPole, axis)));
    if (len(bend) < 1e-4) bend = cross(axis, pt(0, 0, 1));
    if (len(bend) < 1e-4) bend = pt(0, 1, 0);
    bend = norm(bend);
    return add(add(origin, mul(axis, along)), mul(bend, height));
  }

  /**
   * Builds a strictly orthonormal, right-handed 3D posture frame with:
   * - heading: yaw angle on the XY ground plane
   * - pitch: forward inclination of the spine (0 = upright, +PI/2 = horizontal prone)
   * - spineRoll: axial rotation around the longitudinal spine axis z
   *   (0 = belly down, +PI/2 = rolled onto left side facing right, ±PI = supine belly up)
   * - localFlex: sagittal spine curvature around local right axis y
   *   (> 0 = cobra/prone arch lifting head/chest up from belly;
   *    < 0 = supine sit-up curl lifting chest/head up from back)
   */
  function axialPostureFrame(heading, pitch = 0, spineRoll = 0, localFlex = 0) {
    const ch = Math.cos(heading);
    const sh = Math.sin(heading);
    const fwd = { x: ch, y: sh, z: 0 };
    const side = { x: -sh, y: ch, z: 0 };

    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const x0 = { x: fwd.x * cp, y: fwd.y * cp, z: -sp };
    const y0 = side;
    const z0 = { x: fwd.x * sp, y: fwd.y * sp, z: cp };

    const cr = Math.cos(spineRoll);
    const sr = Math.sin(spineRoll);
    const x1 = add(mul(x0, cr), mul(y0, sr));
    const y1 = add(mul(x0, -sr), mul(y0, cr));
    const z1 = z0;

    if (!localFlex) {
      return { x: norm(x1), y: norm(y1), z: norm(z1) };
    }
    const cf = Math.cos(localFlex);
    const sf = Math.sin(localFlex);
    const x2 = add(mul(x1, cf), mul(z1, sf));
    const z2 = add(mul(x1, -sf), mul(z1, cf));
    return { x: norm(x2), y: norm(y1), z: norm(z2) };
  }

  // =========================================================================
  // 1. PROCEDURAL HIGH-DETAIL 3D MESH GENERATOR
  // =========================================================================

  function createMeshBuilder(defaultMaterial) {
    const positions = [];
    const normals = [];
    const groups = Object.create(null);

    function ensureGroup(mat) {
      const key = mat || defaultMaterial;
      if (!groups[key]) groups[key] = [];
      return groups[key];
    }

    function pushVertex(px, py, pz, nx, ny, nz) {
      const nl = Math.hypot(nx, ny, nz);
      const ux = nl > 1e-8 ? nx / nl : 0;
      const uy = nl > 1e-8 ? ny / nl : 0;
      const uz = nl > 1e-8 ? nz / nl : 1;
      const idx = positions.length / 3;
      positions.push(px, py, pz);
      normals.push(ux, uy, uz);
      return idx;
    }

    function addTri(a, b, c, mat, outwardHint) {
      const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
      const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
      let nx = aby * acz - abz * acy;
      let ny = abz * acx - abx * acz;
      let nz = abx * acy - aby * acx;
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-8) return;
      nx /= l; ny /= l; nz /= l;
      let v0 = a, v1 = b, v2 = c;
      if (outwardHint && nx * outwardHint[0] + ny * outwardHint[1] + nz * outwardHint[2] < 0) {
        v1 = c; v2 = b;
        nx = -nx; ny = -ny; nz = -nz;
      }
      const list = ensureGroup(mat);
      const i0 = pushVertex(v0[0], v0[1], v0[2], nx, ny, nz);
      const i1 = pushVertex(v1[0], v1[1], v1[2], nx, ny, nz);
      const i2 = pushVertex(v2[0], v2[1], v2[2], nx, ny, nz);
      list.push(i0, i1, i2);
    }

    function addQuad(a, b, c, d, mat, outwardHint) {
      addTri(a, b, c, mat, outwardHint);
      addTri(a, c, d, mat, outwardHint);
    }

    function addBox(cx, cy, cz, sx, sy, sz, mat, rx = 0, ry = 0, rz = 0) {
      const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
      const crx = Math.cos(rx), srx = Math.sin(rx);
      const cry = Math.cos(ry), sry = Math.sin(ry);
      const crz = Math.cos(rz), srz = Math.sin(rz);

      const xform = (x, y, z) => {
        const y1 = y * crx - z * srx;
        const z1 = y * srx + z * crx;
        const x2 = x * cry + z1 * sry;
        const z2 = -x * sry + z1 * cry;
        const x3 = x2 * crz - y1 * srz;
        const y3 = x2 * srz + y1 * crz;
        return [cx + x3, cy + y3, cz + z2];
      };
      const nform = (x, y, z) => {
        const y1 = y * crx - z * srx;
        const z1 = y * srx + z * crx;
        const x2 = x * cry + z1 * sry;
        const z2 = -x * sry + z1 * cry;
        const x3 = x2 * crz - y1 * srz;
        const y3 = x2 * srz + y1 * crz;
        return [x3, y3, z2];
      };

      const v = [
        xform(-hx, -hy, -hz), // 0
        xform( hx, -hy, -hz), // 1
        xform( hx,  hy, -hz), // 2
        xform(-hx,  hy, -hz), // 3
        xform(-hx, -hy,  hz), // 4
        xform( hx, -hy,  hz), // 5
        xform( hx,  hy,  hz), // 6
        xform(-hx,  hy,  hz), // 7
      ];
      addQuad(v[1], v[2], v[6], v[5], mat, nform(1, 0, 0));
      addQuad(v[3], v[0], v[4], v[7], mat, nform(-1, 0, 0));
      addQuad(v[2], v[3], v[7], v[6], mat, nform(0, 1, 0));
      addQuad(v[0], v[1], v[5], v[4], mat, nform(0, -1, 0));
      addQuad(v[4], v[5], v[6], v[7], mat, nform(0, 0, 1));
      addQuad(v[3], v[2], v[1], v[0], mat, nform(0, 0, -1));
    }

    function addEllipsoid(cx, cy, cz, rx, ry, rz, mat, segU = 10, segV = 6, phiMin = 0, phiMax = Math.PI, thetaMin = 0, thetaMax = TAU) {
      const list = ensureGroup(mat);
      const rings = [];
      for (let iv = 0; iv <= segV; iv++) {
        const phi = lerp(phiMin, phiMax, iv / segV);
        const sp = Math.sin(phi), cp = Math.cos(phi);
        const ring = [];
        for (let iu = 0; iu <= segU; iu++) {
          const theta = lerp(thetaMin, thetaMax, iu / segU);
          const ct = Math.cos(theta), st = Math.sin(theta);
          const lx = sp * ct, ly = sp * st, lz = cp;
          const px = cx + lx * rx;
          const py = cy + ly * ry;
          const pz = cz + lz * rz;
          const nx = lx / Math.max(1e-4, rx);
          const ny = ly / Math.max(1e-4, ry);
          const nz = lz / Math.max(1e-4, rz);
          ring.push({ idx: pushVertex(px, py, pz, nx, ny, nz), pos: [px, py, pz], norm: [nx, ny, nz] });
        }
        rings.push(ring);
      }
      for (let iv = 0; iv < segV; iv++) {
        for (let iu = 0; iu < segU; iu++) {
          const a = rings[iv][iu];
          const b = rings[iv + 1][iu];
          const c = rings[iv + 1][iu + 1];
          const d = rings[iv][iu + 1];
          const midN = [
            a.norm[0] + b.norm[0] + c.norm[0],
            a.norm[1] + b.norm[1] + c.norm[1],
            a.norm[2] + b.norm[2] + c.norm[2],
          ];
          const checkPush = (v0, v1, v2) => {
            const abx = v1.pos[0] - v0.pos[0], aby = v1.pos[1] - v0.pos[1], abz = v1.pos[2] - v0.pos[2];
            const acx = v2.pos[0] - v0.pos[0], acy = v2.pos[1] - v0.pos[1], acz = v2.pos[2] - v0.pos[2];
            const crx = aby * acz - abz * acy;
            const cry = abz * acx - abx * acz;
            const crz = abx * acy - aby * acx;
            if (Math.hypot(crx, cry, crz) < 1e-9) return;
            if (crx * midN[0] + cry * midN[1] + crz * midN[2] >= 0) {
              list.push(v0.idx, v1.idx, v2.idx);
            } else {
              list.push(v0.idx, v2.idx, v1.idx);
            }
          };
          checkPush(a, b, c);
          checkPush(a, c, d);
        }
      }
    }

    function addRingBand(zBottom, zTop, rxBot, ryBot, rxTop, ryTop, mat, segs = 16, cx = 0, cy = 0, closed = true) {
      const botPts = [];
      const topPts = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * TAU;
        const ca = Math.cos(a), sa = Math.sin(a);
        botPts.push([cx + ca * rxBot, cy + sa * ryBot, zBottom]);
        topPts.push([cx + ca * rxTop, cy + sa * ryTop, zTop]);
      }
      for (let i = 0; i < segs; i++) {
        const ni = (i + 1) % segs;
        const a = (i + 0.5) / segs * TAU;
        const out = [Math.cos(a), Math.sin(a), 0];
        addQuad(botPts[i], botPts[ni], topPts[ni], topPts[i], mat, out);
        if (closed) {
          addTri([cx, cy, zTop], topPts[i], topPts[ni], mat, [0, 0, 1]);
          addTri([cx, cy, zBottom], botPts[ni], botPts[i], mat, [0, 0, -1]);
        }
      }
    }

    function addRingTube(radiusX, radiusY, zCenter, tubeR, mat, segU = 18, segV = 8, zDropFn = null, cx = 0, cy = 0) {
      const list = ensureGroup(mat);
      const grid = [];
      for (let iu = 0; iu <= segU; iu++) {
        const u = (iu / segU) * TAU;
        const cu = Math.cos(u), su = Math.sin(u);
        const centerX = cx + cu * radiusX;
        const centerY = cy + su * radiusY;
        const centerZ = zCenter + (zDropFn ? zDropFn(u) : 0);
        const radX = cu, radY = su;
        const ring = [];
        for (let iv = 0; iv <= segV; iv++) {
          const v = (iv / segV) * TAU;
          const cv = Math.cos(v), sv = Math.sin(v);
          const nx = radX * cv;
          const ny = radY * cv;
          const nz = sv;
          const px = centerX + nx * tubeR;
          const py = centerY + ny * tubeR;
          const pz = centerZ + nz * tubeR;
          ring.push({ idx: pushVertex(px, py, pz, nx, ny, nz), pos: [px, py, pz], norm: [nx, ny, nz] });
        }
        grid.push(ring);
      }
      for (let iu = 0; iu < segU; iu++) {
        for (let iv = 0; iv < segV; iv++) {
          const a = grid[iu][iv];
          const b = grid[iu + 1][iv];
          const c = grid[iu + 1][iv + 1];
          const d = grid[iu][iv + 1];
          const mn = [a.norm[0] + b.norm[0] + c.norm[0], a.norm[1] + b.norm[1] + c.norm[1], a.norm[2] + b.norm[2] + c.norm[2]];
          const emit = (v0, v1, v2) => {
            const abx = v1.pos[0] - v0.pos[0], aby = v1.pos[1] - v0.pos[1], abz = v1.pos[2] - v0.pos[2];
            const acx = v2.pos[0] - v0.pos[0], acy = v2.pos[1] - v0.pos[1], acz = v2.pos[2] - v0.pos[2];
            const crx = aby * acz - abz * acy;
            const cry = abz * acx - abx * acz;
            const crz = abx * acy - aby * acx;
            if (Math.hypot(crx, cry, crz) < 1e-9) return;
            if (crx * mn[0] + cry * mn[1] + crz * mn[2] >= 0) list.push(v0.idx, v1.idx, v2.idx);
            else list.push(v0.idx, v2.idx, v1.idx);
          };
          emit(a, b, c);
          emit(a, c, d);
        }
      }
    }

    function spherePt(lat, lon, r) {
      const cl = Math.cos(lat);
      return [r * cl * Math.cos(lon), r * cl * Math.sin(lon), r * Math.sin(lat)];
    }

    function addSphereDisc(latC, lonC, rLat, rLon, r, mat, segs = 12, latClipMax = Infinity, latClipMin = -Infinity) {
      const cosLat = Math.max(0.25, Math.cos(latC));
      const clampedCenterLat = clamp(latC, latClipMin, latClipMax);
      const center = spherePt(clampedCenterLat, lonC, r);
      const hint = spherePt(latC, lonC, 1);
      const ring = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * TAU;
        const lat = clamp(latC + Math.sin(a) * rLat, latClipMin, latClipMax);
        const lon = lonC + (Math.cos(a) * rLon) / cosLat;
        ring.push(spherePt(lat, lon, r));
      }
      for (let i = 0; i < segs; i++) {
        addTri(center, ring[i], ring[(i + 1) % segs], mat, hint);
      }
    }

    function addSphereStroke(pts, halfThick, r, mat) {
      if (!pts || pts.length < 2) return;
      const leftPts = [];
      const rightPts = [];
      for (let i = 0; i < pts.length; i++) {
        const prev = pts[Math.max(0, i - 1)];
        const next = pts[Math.min(pts.length - 1, i + 1)];
        const lat = pts[i][0];
        const lon = pts[i][1];
        const cosLat = Math.max(0.25, Math.cos(lat));
        const dLat = next[0] - prev[0];
        const dLon = (next[1] - prev[1]) * cosLat;
        const l = Math.hypot(dLat, dLon) || 1;
        const pLat = (-dLon / l) * halfThick;
        const pLon = ((dLat / l) * halfThick) / cosLat;
        leftPts.push(spherePt(lat + pLat, lon + pLon, r));
        rightPts.push(spherePt(lat - pLat, lon - pLon, r));
      }
      for (let i = 0; i < pts.length - 1; i++) {
        const hint = spherePt((pts[i][0] + pts[i + 1][0]) * 0.5, (pts[i][1] + pts[i + 1][1]) * 0.5, 1);
        addQuad(leftPts[i], rightPts[i], rightPts[i + 1], leftPts[i + 1], mat, hint);
      }
    }

    function build() {
      const indices = [];
      const materialGroups = [];
      for (const mat of Object.keys(groups)) {
        const list = groups[mat];
        if (!list.length) continue;
        materialGroups.push({ start: indices.length, count: list.length, material: mat });
        for (let i = 0; i < list.length; i++) indices.push(list[i]);
      }
      return {
        positions,
        normals,
        indices,
        material: defaultMaterial,
        materialGroups,
      };
    }

    return { addTri, addQuad, addBox, addEllipsoid, addRingBand, addRingTube, addSphereDisc, addSphereStroke, build };
  }

  function buildProceduralMeshes() {
    const out = Object.create(null);

    // 1. Calendar-Driven Multi-Stage Head Hair Meshes (Stages 1..9)
    // Pure believable natural growth (no fancy styles):
    //   0: Clean Shaven (null)
    //   1: Scalp Stubble       (2.5mm, close shadow cap)
    //   2: Buzz Cut            (7mm, uniform tight buzz)
    //   3: Short Crop          (18mm, short everyday growth)
    //   4: Tactical Crop       (34mm, fuller crown & brow tufts, tapered temples)
    //   5: Shaggy Overgrown    (62mm, thick messy crown, fuller sides & collar nape)
    //   6: Parted Medium       (105mm, heavy enough to naturally part at center/brow)
    //   7: Shoulder Length     (165mm, natural center part + jaw curtains + shoulder back drape)
    //   8: Jetpack Drape       (265mm, deeper parted curtains + long back drape over jetpack)
    //   9: Over-Jetpack Mane   (420mm, full parted mane draping completely over jetpack to waist)

    // Stage 1: Scalp Stubble (tight shadow over upper cranium & nape, rendered with noInk)
    {
      const mb = createMeshBuilder('stubble');
      mb.addEllipsoid(-0.04, 0.0, 0.10, 1.016, 1.015, 0.99, 'stubble', 16, 8, 0.0, Math.PI * 0.48);
      mb.addEllipsoid(-0.16, 0.0, -0.02, 0.95, 0.99, 0.88, 'stubble', 14, 6, 0.14, Math.PI * 0.68);
      out.player_hair_stubble = mb.build();
    }

    // Stage 2: Tight Buzz Cut
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(-0.06, 0.0, 0.14, 1.032, 1.028, 0.96, 'hair', 16, 8, 0.0, Math.PI * 0.50);
      mb.addEllipsoid(-0.22, 0.0, -0.04, 0.89, 0.97, 0.84, 'hair', 14, 6, 0.14, Math.PI * 0.72);
      mb.addEllipsoid(-0.02, 0.0, 0.93, 0.50, 0.48, 0.16, 'hair_hi', 10, 4);
      mb.addBox(-0.10, -0.92, 0.12, 0.34, 0.14, 0.44, 'hair', 0, 0.14, 0.06);
      mb.addBox(-0.10,  0.92, 0.12, 0.34, 0.14, 0.44, 'hair', 0, 0.14, -0.06);
      out.player_hair_buzz = mb.build();
    }

    // Stage 3: Short Crop (natural 1-2 month growth between buzz and tactical)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(-0.08, 0.0, 0.19, 1.052, 1.046, 0.95, 'hair', 16, 8, 0.0, Math.PI * 0.54);
      mb.addEllipsoid(-0.28, 0.0, -0.05, 0.88, 0.975, 0.86, 'hair', 14, 7, 0.12, Math.PI * 0.76);
      mb.addEllipsoid(0.36, -0.14, 0.76, 0.52, 0.38, 0.26, 'hair', 10, 5);
      mb.addEllipsoid(0.42,  0.18, 0.72, 0.48, 0.36, 0.24, 'hair', 10, 5);
      mb.addEllipsoid(0.04, -0.02, 0.95, 0.56, 0.52, 0.18, 'hair_hi', 10, 4);
      mb.addBox(-0.07, -0.93, 0.08, 0.40, 0.17, 0.54, 'hair', 0, 0.16, 0.07);
      mb.addBox(-0.07,  0.93, 0.08, 0.40, 0.17, 0.54, 'hair', 0, 0.16, -0.07);
      out.player_hair_short = mb.build();
    }

    // Stage 4: Tactical Crop (crown + swept brow tufts + tapered sideburns & nape)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(-0.10, 0.0, 0.24, 1.07, 1.06, 0.94, 'hair', 16, 8, 0.0, Math.PI * 0.58);
      mb.addEllipsoid(-0.34, 0.0, -0.06, 0.88, 0.98, 0.88, 'hair', 14, 7, 0.12, Math.PI * 0.80);
      mb.addEllipsoid(0.42, -0.22, 0.72, 0.62, 0.42, 0.34, 'hair', 10, 6);
      mb.addEllipsoid(0.56,  0.14, 0.64, 0.56, 0.38, 0.30, 'hair', 10, 6);
      mb.addEllipsoid(0.30,  0.46, 0.68, 0.48, 0.36, 0.28, 'hair', 8, 5);
      mb.addEllipsoid(0.08, -0.04, 0.96, 0.62, 0.56, 0.22, 'hair_hi', 10, 5);
      mb.addBox(-0.04, -0.94, 0.05, 0.46, 0.20, 0.66, 'hair', 0, 0.18, 0.08);
      mb.addBox(-0.04,  0.94, 0.05, 0.46, 0.20, 0.66, 'hair', 0, 0.18, -0.08);
      out.player_hair_tactical = mb.build();
    }

    // Stage 5: Shaggy Overgrown (thick uneven crown, fuller sides past ears/temples, collar nape, heavy brow)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(-0.12, 0.0, 0.28, 1.12, 1.13, 1.00, 'hair', 16, 8, 0.0, Math.PI * 0.60);
      mb.addEllipsoid(-0.40, 0.0, -0.12, 0.94, 1.04, 0.94, 'hair', 14, 8, 0.10, Math.PI * 0.85);
      // Heavy overgrown brow tufts starting to droop forward before parting (kept clear of eyes)
      mb.addEllipsoid(0.38, -0.28, 0.80, 0.56, 0.44, 0.30, 'hair', 10, 6);
      mb.addEllipsoid(0.44,  0.14, 0.76, 0.54, 0.40, 0.28, 'hair', 10, 6);
      mb.addEllipsoid(0.28,  0.48, 0.74, 0.50, 0.38, 0.30, 'hair', 8, 5);
      // Shaggy side volume draping past temples
      mb.addEllipsoid(-0.08, -0.98, -0.08, 0.54, 0.28, 0.68, 'hair', 10, 6);
      mb.addEllipsoid(-0.08,  0.98, -0.08, 0.54, 0.28, 0.68, 'hair', 10, 6);
      // Fuller overgrown nape
      mb.addEllipsoid(-0.60, -0.32, -0.46, 0.42, 0.40, 0.48, 'hair', 8, 5);
      mb.addEllipsoid(-0.60,  0.32, -0.46, 0.42, 0.40, 0.48, 'hair', 8, 5);
      mb.addEllipsoid(-0.64,  0.00, -0.52, 0.40, 0.48, 0.50, 'hair', 10, 5);
      mb.addEllipsoid(0.06, -0.04, 1.03, 0.64, 0.58, 0.22, 'hair_hi', 10, 5);
      out.player_hair_shaggy = mb.build();
    }

    // Stage 6: Parted Medium (~4 inches: hair gets heavy enough to naturally split at center!)
    // Rear crown stops behind top-front cleft so the scalp/forehead part line is unmistakable from overhead
    // and eyes remain 100% unobstructed.
    {
      const mb = createMeshBuilder('hair');
      // Rear-upper & occipital dome pulled back behind the center parting cleft
      mb.addEllipsoid(-0.46, 0.0, 0.06, 0.86, 1.08, 0.98, 'hair', 16, 8, 0.0, Math.PI * 0.78);
      mb.addEllipsoid(-0.56, 0.0, -0.26, 0.84, 1.06, 0.92, 'hair', 14, 8, 0.14, Math.PI * 0.88);
      // Twin naturally parted upper-crown waves with a clean recessed center part cleft along y=0
      mb.addEllipsoid(0.02, -0.56, 0.66, 0.72, 0.48, 0.54, 'hair', 12, 6);
      mb.addEllipsoid(0.02,  0.56, 0.66, 0.72, 0.48, 0.54, 'hair', 12, 6);
      // Swept-back parted brow arches framing left & right temples (outer edge well clear of eyes)
      mb.addEllipsoid(0.28, -0.78, 0.52, 0.40, 0.30, 0.42, 'hair', 10, 6);
      mb.addEllipsoid(0.28,  0.78, 0.52, 0.40, 0.30, 0.42, 'hair', 10, 6);
      // Hanging temple/ear-level side curtains
      mb.addEllipsoid(-0.10, -1.04, -0.18, 0.58, 0.32, 0.78, 'hair', 10, 6);
      mb.addEllipsoid(-0.10,  1.04, -0.18, 0.58, 0.32, 0.78, 'hair', 10, 6);
      // Thick neck-covering nape locks
      mb.addEllipsoid(-0.70, -0.38, -0.58, 0.46, 0.44, 0.56, 'hair', 8, 5);
      mb.addEllipsoid(-0.70,  0.38, -0.58, 0.46, 0.44, 0.56, 'hair', 8, 5);
      mb.addEllipsoid(-0.76,  0.00, -0.66, 0.44, 0.56, 0.60, 'hair', 10, 5);
      // Split twin sheen highlights accentuating the two parted halves from overhead
      mb.addEllipsoid(-0.02, -0.56, 1.06, 0.58, 0.30, 0.18, 'hair_hi', 10, 4);
      mb.addEllipsoid(-0.02,  0.56, 1.06, 0.58, 0.30, 0.18, 'hair_hi', 10, 4);
      out.player_hair_parted = mb.build();
    }

    // Stage 7: Shoulder Length (distinct center part + jaw-framing curtains; pairs with drape_shoulder)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(-0.48, 0.0, 0.08, 0.90, 1.12, 1.00, 'hair', 16, 8, 0.0, Math.PI * 0.80);
      mb.addEllipsoid(-0.58, 0.0, -0.26, 0.88, 1.10, 0.94, 'hair', 14, 8, 0.14, Math.PI * 0.88);
      // Distinct parted upper crown halves with crisp center part line down y=0
      mb.addEllipsoid(0.02, -0.58, 0.68, 0.74, 0.50, 0.56, 'hair', 12, 6);
      mb.addEllipsoid(0.02,  0.58, 0.68, 0.74, 0.50, 0.56, 'hair', 12, 6);
      // Temple & outer-cheek curtains framing the face cleanly without obstructing eyes
      mb.addEllipsoid(0.24, -0.84, 0.38, 0.40, 0.30, 0.54, 'hair', 10, 6);
      mb.addEllipsoid(0.24,  0.84, 0.38, 0.40, 0.30, 0.54, 'hair', 10, 6);
      // Long jaw-to-shoulder side curtains
      mb.addEllipsoid(-0.12, -1.08, -0.34, 0.60, 0.35, 0.94, 'hair', 10, 6);
      mb.addEllipsoid(-0.12,  1.08, -0.34, 0.60, 0.35, 0.94, 'hair', 10, 6);
      mb.addEllipsoid(-0.32, -1.00, -0.84, 0.46, 0.34, 0.60, 'hair', 8, 5);
      mb.addEllipsoid(-0.32,  1.00, -0.84, 0.46, 0.34, 0.60, 'hair', 8, 5);
      // Seamless nape bridge into shoulder drape
      mb.addEllipsoid(-0.76,  0.00, -0.66, 0.50, 0.82, 0.64, 'hair', 12, 6);
      mb.addEllipsoid(-0.02, -0.58, 1.10, 0.62, 0.32, 0.19, 'hair_hi', 10, 4);
      mb.addEllipsoid(-0.02,  0.58, 1.10, 0.62, 0.32, 0.19, 'hair_hi', 10, 4);
      out.player_hair_shoulder = mb.build();
    }

    // Stage 8: Long Parted Head Crown (heavy parted curtains past collar; pairs with drape_jetpack)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(-0.50, 0.0, 0.10, 0.94, 1.16, 1.04, 'hair', 16, 8, 0.0, Math.PI * 0.80);
      mb.addEllipsoid(-0.62, 0.0, -0.22, 0.92, 1.14, 0.98, 'hair', 14, 8, 0.12, Math.PI * 0.90);
      // Heavy center-parted crown waves flanking a clear scalp part along y=0
      mb.addEllipsoid(0.02, -0.60, 0.70, 0.76, 0.52, 0.58, 'hair', 12, 6);
      mb.addEllipsoid(0.02,  0.60, 0.70, 0.76, 0.52, 0.58, 'hair', 12, 6);
      // Longer temple/cheek side curtains falling down past jaw (eyes completely clear)
      mb.addEllipsoid(0.22, -0.88, 0.28, 0.40, 0.32, 0.62, 'hair', 10, 6);
      mb.addEllipsoid(0.22,  0.88, 0.28, 0.40, 0.32, 0.62, 'hair', 10, 6);
      mb.addEllipsoid(-0.10, -1.12, -0.44, 0.62, 0.38, 1.06, 'hair', 10, 6);
      mb.addEllipsoid(-0.10,  1.12, -0.44, 0.62, 0.38, 1.06, 'hair', 10, 6);
      mb.addEllipsoid(-0.28, -1.04, -1.08, 0.46, 0.36, 0.68, 'hair', 8, 5);
      mb.addEllipsoid(-0.28,  1.04, -1.08, 0.46, 0.36, 0.68, 'hair', 8, 5);
      // Thick swept-back occipital mass bridging smoothly onto the over-jetpack arch
      mb.addEllipsoid(-0.88,  0.00, -0.34, 0.58, 0.94, 0.68, 'hair', 12, 6);
      mb.addEllipsoid(-0.02, -0.60, 1.14, 0.64, 0.34, 0.20, 'hair_hi', 10, 4);
      mb.addEllipsoid(-0.02,  0.60, 1.14, 0.64, 0.34, 0.20, 'hair_hi', 10, 4);
      out.player_hair_long_parted = mb.build();
    }

    // Stage 9: Over-Jetpack Mane Head Crown (maximum natural thickness & long chest-grazing parted locks; pairs with drape_waist)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(-0.52, 0.0, 0.12, 0.98, 1.20, 1.08, 'hair', 16, 8, 0.0, Math.PI * 0.80);
      mb.addEllipsoid(-0.66, 0.0, -0.20, 0.96, 1.18, 1.02, 'hair', 14, 8, 0.10, Math.PI * 0.90);
      // Full heavy parted crown halves with crisp center parting groove
      mb.addEllipsoid(0.02, -0.62, 0.72, 0.78, 0.54, 0.60, 'hair', 12, 6);
      mb.addEllipsoid(0.02,  0.62, 0.72, 0.78, 0.54, 0.60, 'hair', 12, 6);
      // Long parted temple/cheek curtains cascading down past shoulders onto upper chest (eyes 100% clear)
      mb.addEllipsoid(0.20, -0.92, 0.20, 0.42, 0.34, 0.70, 'hair', 10, 6);
      mb.addEllipsoid(0.20,  0.92, 0.20, 0.42, 0.34, 0.70, 'hair', 10, 6);
      mb.addEllipsoid(0.10, -0.98, -0.64, 0.42, 0.34, 0.74, 'hair', 8, 5);
      mb.addEllipsoid(0.10,  0.98, -0.64, 0.42, 0.34, 0.74, 'hair', 8, 5);
      // Thick side locks draping past shoulders
      mb.addEllipsoid(-0.12, -1.16, -0.50, 0.66, 0.40, 1.18, 'hair', 10, 6);
      mb.addEllipsoid(-0.12,  1.16, -0.50, 0.66, 0.40, 1.18, 'hair', 10, 6);
      mb.addEllipsoid(-0.30, -1.08, -1.30, 0.48, 0.38, 0.76, 'hair', 8, 5);
      mb.addEllipsoid(-0.30,  1.08, -1.30, 0.48, 0.38, 0.76, 'hair', 8, 5);
      // Heavy occipital bridge flowing into the full over-jetpack canopy
      mb.addEllipsoid(-0.94,  0.00, -0.30, 0.64, 1.02, 0.72, 'hair', 12, 6);
      mb.addEllipsoid(-0.03, -0.62, 1.18, 0.68, 0.36, 0.21, 'hair_hi', 10, 4);
      mb.addEllipsoid(-0.03,  0.62, 1.18, 0.68, 0.36, 0.21, 'hair_hi', 10, 4);
      out.player_hair_mane_parted = mb.build();
    }

    // 1a. Coordinated Back Hair Drape Cascades (anchored to torso/neck frame for Stages 7..9)
    // Stage 7 Drape: Shoulder & upper-back curtain in headRadius units (z down to -1.55)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(-0.78,  0.00, -0.45, 0.56, 0.92, 0.68, 'hair', 12, 6);
      mb.addEllipsoid(-0.96, -0.48, -0.92, 0.44, 0.52, 0.66, 'hair', 10, 5);
      mb.addEllipsoid(-0.96,  0.48, -0.92, 0.44, 0.52, 0.66, 'hair', 10, 5);
      mb.addEllipsoid(-1.02,  0.00, -1.04, 0.46, 0.68, 0.66, 'hair', 10, 6);
      mb.addEllipsoid(-1.14,  0.00, -0.56, 0.26, 0.68, 0.44, 'hair_hi', 8, 4);
      out.player_hair_drape_shoulder = mb.build();
    }

    // Stage 8 Drape (Jetpack Contour): Authored in normalized jetpack clearance coordinates!
    // Origin sits ABOVE the jetpack top (z=0), x=-1.0 clears the rearmost jetpack face, z=-1.0 reaches the thrusters.
    // Hair arches smoothly HIGH OVER the jetpack crown and cascades down its outer rear face without clipping!
    {
      const mb = createMeshBuilder('hair');
      // Nape-to-jetpack top bridge & high over-pack arch (z >= -0.02 across x = -0.30..-0.92)
      mb.addEllipsoid(-0.34,  0.00,  0.04, 0.28, 0.72, 0.16, 'hair', 12, 6);
      mb.addEllipsoid(-0.62,  0.00,  0.06, 0.34, 0.82, 0.16, 'hair', 12, 6);
      mb.addEllipsoid(-0.88,  0.00, -0.01, 0.28, 0.86, 0.17, 'hair', 12, 6);
      mb.addEllipsoid(-0.72, -0.52,  0.01, 0.28, 0.36, 0.16, 'hair', 10, 5);
      mb.addEllipsoid(-0.72,  0.52,  0.01, 0.28, 0.36, 0.16, 'hair', 10, 5);
      // Waterfall rounding the top-rear edge of the jetpack (x = -1.04, strictly outside pack rear)
      mb.addEllipsoid(-1.04,  0.00, -0.24, 0.20, 0.88, 0.28, 'hair', 12, 6);
      mb.addEllipsoid(-1.00, -0.52, -0.30, 0.18, 0.36, 0.26, 'hair', 10, 5);
      mb.addEllipsoid(-1.00,  0.52, -0.30, 0.18, 0.36, 0.26, 'hair', 10, 5);
      // Mid-pack outer rear cascade
      mb.addEllipsoid(-1.08,  0.00, -0.54, 0.18, 0.84, 0.30, 'hair', 12, 6);
      mb.addEllipsoid(-1.04, -0.46, -0.60, 0.16, 0.34, 0.28, 'hair', 10, 5);
      mb.addEllipsoid(-1.04,  0.46, -0.60, 0.16, 0.34, 0.28, 'hair', 10, 5);
      // Tapered lower locks reaching lower jetpack
      mb.addEllipsoid(-1.06,  0.00, -0.82, 0.15, 0.64, 0.24, 'hair', 10, 5);
      mb.addEllipsoid(-1.02, -0.34, -0.86, 0.13, 0.28, 0.20, 'hair', 8, 5);
      mb.addEllipsoid(-1.02,  0.34, -0.86, 0.13, 0.28, 0.20, 'hair', 8, 5);
      // Overhead top-arch & rear-face sheen highlights
      mb.addEllipsoid(-0.66,  0.00,  0.19, 0.26, 0.60, 0.07, 'hair_hi', 10, 4);
      mb.addEllipsoid(-1.20,  0.00, -0.48, 0.08, 0.62, 0.26, 'hair_hi', 8, 4);
      out.player_hair_drape_jetpack = mb.build();
    }

    // Stage 8 Drape (Bare Back fallback when jetpack is not worn, in headRadius units)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(-0.84,  0.00, -0.44, 0.56, 0.98, 0.68, 'hair', 12, 6);
      mb.addEllipsoid(-1.08,  0.00, -1.24, 0.48, 1.04, 0.88, 'hair', 12, 6);
      mb.addEllipsoid(-1.04, -0.66, -1.46, 0.40, 0.48, 0.82, 'hair', 10, 5);
      mb.addEllipsoid(-1.04,  0.66, -1.46, 0.40, 0.48, 0.82, 'hair', 10, 5);
      mb.addEllipsoid(-1.12,  0.00, -2.06, 0.40, 0.88, 0.78, 'hair', 12, 6);
      mb.addEllipsoid(-1.10,  0.00, -2.56, 0.30, 0.58, 0.52, 'hair', 10, 5);
      mb.addEllipsoid(-1.32,  0.00, -1.20, 0.22, 0.76, 0.62, 'hair_hi', 8, 4);
      out.player_hair_drape_jetpack_bare = mb.build();
    }

    // Stage 9 Drape (Full Over-Jetpack Mane): Normalized jetpack clearance coordinates!
    // Blankets cleanly over the top & outer rear of the jetpack and cascades PAST the thrusters (z = -1.52) to his waist!
    {
      const mb = createMeshBuilder('hair');
      // Heavy top canopy flowing cleanly UP AND OVER the jetpack crown
      mb.addEllipsoid(-0.34,  0.00,  0.06, 0.30, 0.78, 0.18, 'hair', 12, 6);
      mb.addEllipsoid(-0.64,  0.00,  0.09, 0.36, 0.90, 0.18, 'hair', 12, 6);
      mb.addEllipsoid(-0.90,  0.00,  0.01, 0.30, 0.96, 0.19, 'hair', 12, 6);
      mb.addEllipsoid(-0.76, -0.58,  0.03, 0.30, 0.40, 0.18, 'hair', 10, 5);
      mb.addEllipsoid(-0.76,  0.58,  0.03, 0.30, 0.40, 0.18, 'hair', 10, 5);
      // Full broad sheet rounding the top-rear edge & blanketing the rear face outside the jetpack
      mb.addEllipsoid(-1.06,  0.00, -0.26, 0.22, 0.98, 0.30, 'hair', 12, 6);
      mb.addEllipsoid(-1.02, -0.58, -0.34, 0.19, 0.40, 0.30, 'hair', 10, 5);
      mb.addEllipsoid(-1.02,  0.58, -0.34, 0.19, 0.40, 0.30, 'hair', 10, 5);
      mb.addEllipsoid(-1.12,  0.00, -0.60, 0.20, 0.94, 0.34, 'hair', 12, 6);
      mb.addEllipsoid(-1.08, -0.54, -0.68, 0.18, 0.38, 0.32, 'hair', 10, 5);
      mb.addEllipsoid(-1.08,  0.54, -0.68, 0.18, 0.38, 0.32, 'hair', 10, 5);
      // Lower jetpack & thruster-clearing cascade
      mb.addEllipsoid(-1.10,  0.00, -0.96, 0.19, 0.86, 0.34, 'hair', 12, 6);
      mb.addEllipsoid(-1.06, -0.48, -1.04, 0.16, 0.36, 0.30, 'hair', 10, 5);
      mb.addEllipsoid(-1.06,  0.48, -1.04, 0.16, 0.36, 0.30, 'hair', 10, 5);
      // Long flowing ends curling slightly inward below the jetpack down toward waist/hips
      mb.addEllipsoid(-1.02,  0.00, -1.26, 0.17, 0.72, 0.28, 'hair', 12, 6);
      mb.addEllipsoid(-0.98, -0.38, -1.34, 0.14, 0.30, 0.24, 'hair', 8, 5);
      mb.addEllipsoid(-0.98,  0.38, -1.34, 0.14, 0.30, 0.24, 'hair', 8, 5);
      mb.addEllipsoid(-0.94,  0.00, -1.50, 0.13, 0.48, 0.20, 'hair', 10, 5);
      // Flowing highlight ribbons across the jetpack top arch and long rear cascade
      mb.addEllipsoid(-0.68,  0.00,  0.22, 0.30, 0.68, 0.08, 'hair_hi', 10, 4);
      mb.addEllipsoid(-1.26,  0.00, -0.54, 0.09, 0.72, 0.30, 'hair_hi', 8, 4);
      mb.addEllipsoid(-1.22,  0.00, -1.08, 0.08, 0.58, 0.26, 'hair_hi', 8, 4);
      out.player_hair_drape_waist = mb.build();
    }

    // Stage 9 Drape (Bare Back fallback when jetpack is not worn)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(-0.88,  0.00, -0.44, 0.60, 1.06, 0.72, 'hair', 12, 6);
      mb.addEllipsoid(-1.12,  0.00, -1.30, 0.52, 1.18, 0.94, 'hair', 12, 6);
      mb.addEllipsoid(-1.08, -0.76, -1.56, 0.44, 0.52, 0.90, 'hair', 10, 5);
      mb.addEllipsoid(-1.08,  0.76, -1.56, 0.44, 0.52, 0.90, 'hair', 10, 5);
      mb.addEllipsoid(-1.16,  0.00, -2.26, 0.48, 1.12, 0.96, 'hair', 12, 6);
      mb.addEllipsoid(-1.12, -0.68, -2.62, 0.40, 0.48, 0.86, 'hair', 10, 5);
      mb.addEllipsoid(-1.12,  0.68, -2.62, 0.40, 0.48, 0.86, 'hair', 10, 5);
      mb.addEllipsoid(-1.14,  0.00, -3.20, 0.40, 0.94, 0.84, 'hair', 12, 6);
      mb.addEllipsoid(-1.10,  0.00, -3.82, 0.32, 0.66, 0.60, 'hair', 10, 5);
      mb.addEllipsoid(-1.40,  0.00, -1.56, 0.24, 0.86, 0.84, 'hair_hi', 8, 4);
      mb.addEllipsoid(-1.38,  0.00, -2.84, 0.20, 0.74, 0.68, 'hair_hi', 8, 4);
      out.player_hair_drape_waist_bare = mb.build();
    }

    // 1a-dyn. Articulated Physics-Driven Dynamic Hair Lock & Multi-Link Cascade Meshes
    // Every dynamic segment is hinged at local origin (0,0,0) and hangs downward along -Z (0 to -1.0)
    // with a rounded upper pivot ball so multi-link bending & 45+ deg whips stay 100% seamless with zero gaps!

    // Over-jetpack top arch bridge (anchored over pack crown; tails hinge off its rear rim seamlessly)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(-0.34,  0.00,  0.05, 0.30, 0.76, 0.17, 'hair', 12, 6);
      mb.addEllipsoid(-0.64,  0.00,  0.08, 0.36, 0.88, 0.16, 'hair', 12, 6);
      mb.addEllipsoid(-0.90,  0.00,  0.01, 0.30, 0.90, 0.17, 'hair', 12, 6);
      mb.addEllipsoid(-0.74, -0.54,  0.02, 0.28, 0.36, 0.15, 'hair', 10, 5);
      mb.addEllipsoid(-0.74,  0.54,  0.02, 0.28, 0.36, 0.15, 'hair', 10, 5);
      mb.addEllipsoid(-1.00,  0.00, -0.14, 0.19, 0.86, 0.20, 'hair', 12, 6);
      mb.addEllipsoid(-0.68,  0.00,  0.19, 0.28, 0.62, 0.07, 'hair_hi', 10, 4);
      out.player_hair_drape_arch = mb.build();
    }

    // Dynamic Mid-Cascade Sheet (Link 1: sleek, flat, continuously tapering layered hair curtain z=0..-1.0)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(0.00,  0.00, -0.05, 0.20, 0.88, 0.22, 'hair', 12, 6);
      mb.addEllipsoid(-0.02,  0.00, -0.38, 0.19, 0.86, 0.42, 'hair', 12, 6);
      mb.addEllipsoid(-0.01, -0.50, -0.46, 0.16, 0.36, 0.44, 'hair', 10, 5);
      mb.addEllipsoid(-0.01,  0.50, -0.46, 0.16, 0.36, 0.44, 'hair', 10, 5);
      mb.addEllipsoid(-0.02,  0.00, -0.78, 0.16, 0.72, 0.38, 'hair', 12, 6);
      mb.addEllipsoid(-0.01, -0.44, -0.86, 0.13, 0.26, 0.36, 'hair', 8, 5);
      mb.addEllipsoid(-0.01,  0.44, -0.86, 0.13, 0.26, 0.36, 'hair', 8, 5);
      // Silky vertical sheen ribbon on outer rear face (-X)
      mb.addEllipsoid(-0.16,  0.00, -0.42, 0.07, 0.56, 0.40, 'hair_hi', 8, 4);
      out.player_hair_tail_mid = mb.build();
    }

    // Dynamic Lower Flowing Feathered Mane Tips (Link 2: slender multi-lock tapered strands z=0..-1.0)
    {
      const mb = createMeshBuilder('hair');
      // Soft overlapping crown root blending seamlessly inside Link 1
      mb.addEllipsoid(0.00,  0.00, -0.06, 0.16, 0.68, 0.22, 'hair', 10, 5);
      // Center primary flowing lock tapering to a slender wavy point
      mb.addEllipsoid(-0.02,  0.00, -0.44, 0.15, 0.46, 0.44, 'hair', 10, 6);
      mb.addEllipsoid(0.00,  0.00, -0.84, 0.11, 0.24, 0.32, 'hair', 8, 5);
      mb.addEllipsoid(0.01,  0.00, -1.04, 0.07, 0.12, 0.18, 'hair', 8, 4);
      // Flanking feathered outer wisps separating organically from the center lock
      mb.addEllipsoid(-0.01, -0.40, -0.46, 0.13, 0.26, 0.40, 'hair', 8, 5);
      mb.addEllipsoid(-0.01,  0.40, -0.46, 0.13, 0.26, 0.40, 'hair', 8, 5);
      mb.addEllipsoid(0.00, -0.34, -0.80, 0.09, 0.16, 0.28, 'hair', 8, 4);
      mb.addEllipsoid(0.00,  0.34, -0.80, 0.09, 0.16, 0.28, 'hair', 8, 4);
      mb.addEllipsoid(-0.13,  0.00, -0.42, 0.06, 0.36, 0.34, 'hair_hi', 8, 4);
      out.player_hair_tail_tip = mb.build();
    }

    // Dynamic Temple/Face-Framing Parted Side Curtain Lock (sleek slender strand hinged at temple)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(0.00,  0.00, -0.08, 0.24, 0.19, 0.22, 'hair', 10, 5);
      mb.addEllipsoid(0.01,  0.00, -0.42, 0.24, 0.19, 0.40, 'hair', 10, 6);
      mb.addEllipsoid(-0.02,  0.00, -0.78, 0.18, 0.15, 0.32, 'hair', 10, 5);
      mb.addEllipsoid(-0.04,  0.00, -1.00, 0.11, 0.10, 0.18, 'hair', 8, 4);
      mb.addEllipsoid(0.12,  0.00, -0.40, 0.09, 0.10, 0.28, 'hair_hi', 8, 4);
      out.player_hair_curtain_lock = mb.build();
    }

    // Dynamic Lower Beard Pendulum (sleek tapered organic lower beard hinged smoothly into chin)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(0.00,  0.00, -0.06, 0.32, 0.50, 0.24, 'hair', 12, 6);
      mb.addEllipsoid(0.01,  0.00, -0.40, 0.29, 0.44, 0.40, 'hair', 12, 6);
      mb.addEllipsoid(-0.01, -0.22, -0.46, 0.20, 0.20, 0.32, 'hair', 8, 5);
      mb.addEllipsoid(-0.01,  0.22, -0.46, 0.20, 0.20, 0.32, 'hair', 8, 5);
      mb.addEllipsoid(0.00,  0.00, -0.78, 0.21, 0.28, 0.30, 'hair', 10, 5);
      mb.addEllipsoid(-0.01,  0.00, -0.98, 0.13, 0.16, 0.18, 'hair', 8, 4);
      mb.addEllipsoid(0.20,  0.00, -0.40, 0.10, 0.26, 0.28, 'hair_hi', 8, 4);
      out.player_beard_tail_dynamic = mb.build();
    }

    // 1b. Calendar-Driven Multi-Stage Facial Hair / Beard Meshes (Stages 1..6)
    // Authored in the tilted face sphere frame (faceX, headBasis.y, faceZ) so mustache,
    // jaw, and chin stay cleanly aligned below the mouth in all stances & poses.
    // Stage 1: Shadow Stubble (faint 3-day growth)
    {
      const mb = createMeshBuilder('stubble');
      mb.addSphereDisc(-0.46, 0.0, 0.14, 0.30, 1.013, 'stubble', 12);
      mb.addSphereStroke([[-0.24, -0.68], [-0.36, -0.48], [-0.45, -0.22], [-0.47, 0.0], [-0.45, 0.22], [-0.36, 0.48], [-0.24, 0.68]], 0.082, 1.012, 'stubble');
      mb.addSphereStroke([[-0.10, -0.19], [-0.08, 0.0], [-0.10, 0.19]], 0.024, 1.014, 'stubble');
      out.player_beard_shadow = mb.build();
    }

    // Stage 2: Heavy Stubble (10-day coarse scruff)
    {
      const mb = createMeshBuilder('stubble');
      mb.addSphereDisc(-0.44, 0.0, 0.18, 0.38, 1.016, 'stubble', 12);
      mb.addSphereStroke([[-0.18, -0.80], [-0.33, -0.58], [-0.44, -0.28], [-0.46, 0.0], [-0.44, 0.28], [-0.33, 0.58], [-0.18, 0.80]], 0.118, 1.015, 'stubble');
      mb.addSphereStroke([[-0.10, -0.24], [-0.08, 0.0], [-0.10, 0.24]], 0.034, 1.017, 'stubble');
      out.player_beard_stubble = mb.build();
    }

    // Stage 3: Short Beard (~1 month natural beard)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(0.76, 0.0, -0.54, 0.36, 0.56, 0.32, 'hair', 12, 6);
      mb.addEllipsoid(0.56, -0.56, -0.38, 0.32, 0.30, 0.34, 'hair', 10, 5);
      mb.addEllipsoid(0.56,  0.56, -0.38, 0.32, 0.30, 0.34, 'hair', 10, 5);
      mb.addEllipsoid(0.24, -0.84, -0.18, 0.24, 0.22, 0.32, 'hair', 8, 5);
      mb.addEllipsoid(0.24,  0.84, -0.18, 0.24, 0.22, 0.32, 'hair', 8, 5);
      mb.addSphereStroke([[-0.11, -0.28], [-0.075, -0.11], [-0.08, 0.0], [-0.075, 0.11], [-0.11, 0.28]], 0.044, 1.036, 'hair');
      mb.addEllipsoid(0.88, 0.0, -0.46, 0.18, 0.30, 0.14, 'hair_hi', 8, 4);
      out.player_beard_short = mb.build();
    }

    // Stage 4: Medium Beard (~3 month rounded natural beard)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(0.77, 0.0, -0.59, 0.42, 0.64, 0.40, 'hair', 14, 7);
      mb.addEllipsoid(0.82, 0.0, -0.76, 0.32, 0.46, 0.26, 'hair', 12, 6);
      mb.addEllipsoid(0.53, -0.62, -0.39, 0.35, 0.34, 0.40, 'hair', 10, 6);
      mb.addEllipsoid(0.53,  0.62, -0.39, 0.35, 0.34, 0.40, 'hair', 10, 6);
      mb.addEllipsoid(0.21, -0.87, -0.17, 0.26, 0.24, 0.37, 'hair', 8, 5);
      mb.addEllipsoid(0.21,  0.87, -0.17, 0.26, 0.24, 0.37, 'hair', 8, 5);
      mb.addEllipsoid(0.94, -0.15, -0.07, 0.15, 0.19, 0.09, 'hair', 8, 5);
      mb.addEllipsoid(0.94,  0.15, -0.07, 0.15, 0.19, 0.09, 'hair', 8, 5);
      mb.addEllipsoid(0.94, 0.0, -0.52, 0.21, 0.36, 0.17, 'hair_hi', 8, 4);
      out.player_beard_medium = mb.build();
    }

    // Stage 5: Full Beard (~6 month rugged beard & thick mustache)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(0.78, 0.0, -0.64, 0.48, 0.72, 0.48, 'hair', 14, 7);
      mb.addEllipsoid(0.86, 0.0, -0.94, 0.38, 0.54, 0.36, 'hair', 12, 6);
      mb.addEllipsoid(0.50, -0.68, -0.40, 0.38, 0.38, 0.46, 'hair', 10, 6);
      mb.addEllipsoid(0.50,  0.68, -0.40, 0.38, 0.38, 0.46, 'hair', 10, 6);
      mb.addEllipsoid(0.18, -0.90, -0.16, 0.28, 0.26, 0.42, 'hair', 8, 5);
      mb.addEllipsoid(0.18,  0.90, -0.16, 0.28, 0.26, 0.42, 'hair', 8, 5);
      mb.addEllipsoid(0.95, -0.17, -0.07, 0.18, 0.22, 0.11, 'hair', 8, 5);
      mb.addEllipsoid(0.95,  0.17, -0.07, 0.18, 0.22, 0.11, 'hair', 8, 5);
      mb.addEllipsoid(0.98, 0.0, -0.58, 0.24, 0.42, 0.20, 'hair_hi', 8, 4);
      out.player_beard_full = mb.build();
    }

    // Stage 6: Long Frontier Beard (~1+ year heavy beard cascading down over chest)
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(0.76, 0.0, -0.62, 0.52, 0.78, 0.50, 'hair', 14, 7);
      mb.addEllipsoid(0.48, -0.72, -0.38, 0.40, 0.40, 0.48, 'hair', 10, 6);
      mb.addEllipsoid(0.48,  0.72, -0.38, 0.40, 0.40, 0.48, 'hair', 10, 6);
      mb.addEllipsoid(0.16, -0.94, -0.14, 0.30, 0.28, 0.46, 'hair', 8, 5);
      mb.addEllipsoid(0.16,  0.94, -0.14, 0.30, 0.28, 0.46, 'hair', 8, 5);
      mb.addEllipsoid(0.96, -0.22, -0.08, 0.22, 0.28, 0.13, 'hair', 8, 5);
      mb.addEllipsoid(0.96,  0.22, -0.08, 0.22, 0.28, 0.13, 'hair', 8, 5);
      mb.addEllipsoid(0.86, 0.0, -1.06, 0.44, 0.64, 0.52, 'hair', 12, 6);
      mb.addEllipsoid(0.82, 0.0, -1.52, 0.36, 0.48, 0.46, 'hair', 10, 6);
      mb.addEllipsoid(0.76, -0.32, -1.20, 0.28, 0.28, 0.40, 'hair', 8, 5);
      mb.addEllipsoid(0.76,  0.32, -1.20, 0.28, 0.28, 0.40, 'hair', 8, 5);
      mb.addEllipsoid(1.00, 0.0, -0.80, 0.26, 0.44, 0.36, 'hair_hi', 8, 5);
      mb.addEllipsoid(0.94, 0.0, -1.32, 0.20, 0.28, 0.26, 'hair_hi', 8, 4);
      out.player_beard_long = mb.build();
    }

    // 2. Perfectly Spherical Player Head (no ears, no dents, true uniform radius = 1.0)
    {
      const mb = createMeshBuilder('skin');
      mb.addEllipsoid(0, 0, 0, 1.0, 1.0, 1.0, 'skin', 24, 14);
      out.player_head_sphere = mb.build();
    }

    // 2b. Simple Expressive Spherical-Surface Faces matching HUD health-bar emoji states (no ears!)
    // States: 0:idle, 1:stealth, 2:suspicious, 3:alert, 4:combat, 5:hurt, 6:critical
    {
      const EYE_LAT = 0.16;
      const EYE_LON = 0.34;
      const R_BASE = 1.016;
      const R_MID = 1.024;
      const R_TOP = 1.031;

      const addOpenEye = (mb, side, opts = {}) => {
        const lon = side * EYE_LON;
        const rLat = opts.rLat || 0.145;
        const rLon = opts.rLon || 0.155;
        const topLid = opts.topLid || 0;
        const botLid = opts.botLid || 0;
        const clipMax = topLid > 0 ? EYE_LAT + rLat * (1 - topLid * 1.55) : Infinity;
        const clipMin = botLid > 0 ? EYE_LAT - rLat * (1 - botLid * 1.35) : -Infinity;
        mb.addSphereDisc(EYE_LAT, lon, rLat, rLon, R_BASE, 'sclera', 12, clipMax, clipMin);
        const pLat = EYE_LAT + (opts.gazeLat || 0);
        const pLon = lon + (opts.gazeLon || 0);
        const pr = opts.pupilR || 0.085;
        mb.addSphereDisc(pLat, pLon, pr, pr * 1.04, R_MID, 'pupil', 10, clipMax, clipMin);
        if (pLat + 0.032 < clipMax) {
          mb.addSphereDisc(pLat + 0.032, pLon - 0.034, 0.030, 0.032, R_TOP, 'catchlight', 8);
        }
        // Crisp upper lid line when half-lidded
        if (topLid > 0.2) {
          mb.addSphereStroke([
            [clipMax, lon - rLon * 1.06],
            [clipMax, lon + rLon * 1.06],
          ], 0.024, R_TOP, 'brow');
        }
      };

      const addWinceEye = (mb, side) => {
        const lon = side * EYE_LON;
        // Left eye: '>' pointing inward (+lon); Right eye: '<' pointing inward (-lon)
        const outer = lon + side * 0.15;
        const inner = lon - side * 0.10;
        mb.addSphereStroke([
          [EYE_LAT + 0.11, outer],
          [EYE_LAT, inner],
          [EYE_LAT - 0.11, outer],
        ], 0.034, R_TOP, 'brow');
      };

      const addBrow = (mb, side, innerLat, outerLat, thick = 0.034) => {
        const innerLon = side * 0.16;
        const outerLon = side * 0.51;
        const midLat = (innerLat + outerLat) * 0.5 + 0.018;
        mb.addSphereStroke([
          [innerLat, innerLon],
          [midLat, (innerLon + outerLon) * 0.5],
          [outerLat, outerLon],
        ], thick, R_TOP, 'brow');
      };

      // 0: IDLE (calm open eyes, relaxed brows, clean simple mouth)
      {
        const mb = createMeshBuilder('pupil');
        addOpenEye(mb, -1);
        addOpenEye(mb, 1);
        addBrow(mb, -1, 0.37, 0.36);
        addBrow(mb, 1, 0.37, 0.36);
        mb.addSphereStroke([[-0.16, -0.20], [-0.18, 0.0], [-0.15, 0.20]], 0.030, R_MID, 'mouth');
        out.player_face_idle = mb.build();
      }

      // 1: STEALTH (focused half-lidded narrow eyes, lowered brows, tight flat mouth)
      {
        const mb = createMeshBuilder('pupil');
        addOpenEye(mb, -1, { topLid: 0.44, botLid: 0.16, pupilR: 0.080 });
        addOpenEye(mb, 1, { topLid: 0.44, botLid: 0.16, pupilR: 0.080 });
        addBrow(mb, -1, 0.31, 0.37, 0.036);
        addBrow(mb, 1, 0.31, 0.37, 0.036);
        mb.addSphereStroke([[-0.18, -0.19], [-0.18, 0.19]], 0.028, R_MID, 'mouth');
        out.player_face_stealth = mb.build();
      }

      // 2: SUSPICIOUS (asymmetric skeptical brows, slight left squint, pursed mouth)
      {
        const mb = createMeshBuilder('pupil');
        addOpenEye(mb, -1, { topLid: 0.34, pupilR: 0.082 });
        addOpenEye(mb, 1, { topLid: 0.08, pupilR: 0.082 });
        addBrow(mb, -1, 0.30, 0.38, 0.036);
        addBrow(mb, 1, 0.41, 0.44, 0.034);
        mb.addSphereStroke([[-0.18, -0.14], [-0.16, 0.02], [-0.18, 0.16]], 0.030, R_MID, 'mouth');
        out.player_face_suspicious = mb.build();
      }

      // 3: ALERT (wide startled eyes, high raised brows, open gasp 'O' mouth)
      {
        const mb = createMeshBuilder('pupil');
        addOpenEye(mb, -1, { rLat: 0.175, rLon: 0.165, pupilR: 0.068 });
        addOpenEye(mb, 1, { rLat: 0.175, rLon: 0.165, pupilR: 0.068 });
        addBrow(mb, -1, 0.45, 0.41, 0.034);
        addBrow(mb, 1, 0.45, 0.41, 0.034);
        mb.addSphereDisc(-0.19, 0.0, 0.11, 0.10, R_BASE, 'mouth', 12);
        out.player_face_alert = mb.build();
      }

      // 4: COMBAT (fierce angled V-scowl brows, intense narrowed eyes, gritted teeth)
      {
        const mb = createMeshBuilder('pupil');
        addOpenEye(mb, -1, { topLid: 0.28, botLid: 0.18, pupilR: 0.082 });
        addOpenEye(mb, 1, { topLid: 0.28, botLid: 0.18, pupilR: 0.082 });
        addBrow(mb, -1, 0.27, 0.41, 0.042);
        addBrow(mb, 1, 0.27, 0.41, 0.042);
        // Gritted teeth framed by dark mouth outline
        mb.addSphereDisc(-0.19, 0.0, 0.095, 0.24, R_BASE, 'mouth', 12);
        mb.addSphereDisc(-0.19, 0.0, 0.058, 0.19, R_MID, 'teeth', 10);
        out.player_face_combat = mb.build();
      }

      // 5: HURT (slammed > < wince eyes, pinched brows, grimace mouth)
      {
        const mb = createMeshBuilder('pupil');
        addWinceEye(mb, -1);
        addWinceEye(mb, 1);
        addBrow(mb, -1, 0.31, 0.42, 0.038);
        addBrow(mb, 1, 0.31, 0.42, 0.038);
        mb.addSphereStroke([[-0.22, -0.22], [-0.14, 0.0], [-0.22, 0.22]], 0.036, R_MID, 'mouth');
        out.player_face_hurt = mb.build();
      }

      // 6: CRITICAL (heavy tired droopy lids, worried upturned brows, panting mouth + sweat drop)
      {
        const mb = createMeshBuilder('pupil');
        addOpenEye(mb, -1, { topLid: 0.50, botLid: 0.14, pupilR: 0.078 });
        addOpenEye(mb, 1, { topLid: 0.50, botLid: 0.14, pupilR: 0.078 });
        addBrow(mb, -1, 0.41, 0.32, 0.034);
        addBrow(mb, 1, 0.41, 0.32, 0.034);
        mb.addSphereDisc(-0.20, 0.0, 0.095, 0.15, R_BASE, 'mouth', 12);
        // Glistening cyan sweat drop at temple
        mb.addSphereDisc(0.32, -0.62, 0.075, 0.052, R_TOP, 'accent', 8);
        out.player_face_critical = mb.build();
      }

      // 7: DEAD (simple crisp HUD-style X eyes, relaxed low brows, slack mouth)
      {
        const mb = createMeshBuilder('pupil');
        const addDeadXEye = (side) => {
          const lon = side * EYE_LON;
          const dLat = 0.115;
          const dLon = 0.125;
          mb.addSphereStroke([
            [EYE_LAT + dLat, lon - dLon],
            [EYE_LAT - dLat, lon + dLon],
          ], 0.036, R_TOP, 'brow');
          mb.addSphereStroke([
            [EYE_LAT + dLat, lon + dLon],
            [EYE_LAT - dLat, lon - dLon],
          ], 0.036, R_TOP, 'brow');
        };
        addDeadXEye(-1);
        addDeadXEye(1);
        addBrow(mb, -1, 0.36, 0.31, 0.028);
        addBrow(mb, 1, 0.36, 0.31, 0.028);
        // Slack slightly open / crooked mouth (crisp at standard gameplay zoom)
        mb.addSphereDisc(-0.20, 0.02, 0.085, 0.148, R_BASE, 'mouth', 12);
        mb.addSphereStroke([[-0.18, -0.18], [-0.21, 0.02], [-0.17, 0.19]], 0.030, R_MID, 'mouth');
        out.player_face_dead = mb.build();
      }
    }

    // 3. Tailored Shirt Collar + Chest Pocket & Slim Placket (torso unit frame)
    {
      const mb = createMeshBuilder('shirt');
      // Inner dark crew undershirt rim hugging neck base snugly (stays clean during mid-fall tilts)
      mb.addRingTube(0.36, 0.34, 0.96, 0.085, 'armor', 16, 6, (u) => -0.06 * Math.max(0, Math.cos(u)));
      // Crisp folded shirt collar lapel
      mb.addRingTube(0.46, 0.43, 0.91, 0.095, 'shirt', 16, 6, (u) => -0.12 * Math.max(0, Math.cos(u)));
      // Left breast pocket & flap seam
      mb.addBox(0.80, -0.34, 0.24, 0.22, 0.34, 0.34, 'trim', 0, 0.10, -0.06);
      mb.addBox(0.86, -0.34, 0.39, 0.16, 0.36, 0.09, 'armor', 0, 0.10, -0.06);
      // Slim center placket / zipper line down front of torso
      mb.addBox(0.90, 0.0, 0.04, 0.14, 0.12, 1.32, 'trim');
      out.player_collar = mb.build();
    }

    // 4. Snug Tactical Waist Belt + Metallic Buckle + Slim Pouches + Holster (pelvis unit frame)
    {
      const mb = createMeshBuilder('armor');
      // Contoured leather waist belt wrapping pelvis top snugly
      mb.addRingBand(0.28, 0.68, 0.94, 1.04, 0.95, 1.05, 'armor', 18, 0, 0, true);
      // Brushed metallic buckle frame + center bar in front (+X)
      mb.addBox(0.96, 0.0, 0.48, 0.18, 0.40, 0.36, 'metal');
      mb.addBox(1.01, 0.0, 0.48, 0.10, 0.20, 0.18, 'armor');
      // Slim left-hip utility mag pouches (-Y) hugging waist
      mb.addBox(0.18, -1.03, 0.36, 0.40, 0.22, 0.48, 'pouch', 0, 0, -0.14);
      mb.addBox(-0.30, -1.00, 0.36, 0.36, 0.20, 0.46, 'pouch', 0, 0, 0.14);
      // Low-profile right-hip tactical holster (+Y, slight forward cant)
      mb.addBox(0.12, 1.04, 0.10, 0.40, 0.26, 0.82, 'holster', 0.10, -0.16, 0.06);
      mb.addBox(0.17, 1.07, 0.52, 0.32, 0.18, 0.18, 'metal', 0, -0.14, 0);
      // Compact rear utility pouch
      mb.addBox(-0.92, 0.0, 0.42, 0.22, 0.72, 0.40, 'pouch');
      out.player_belt = mb.build();
    }

    // 5. Ultra-Sleek Tailored Shoulder Seam Cap (unit sphere frame — zero added shoulder bulk)
    {
      const mb = createMeshBuilder('shirt');
      mb.addEllipsoid(0.0, 0.0, 0.04, 0.92, 0.92, 0.78, 'shirt', 12, 6, 0.0, Math.PI * 0.60);
      // Crisp tailored sleeve seam stitch line
      mb.addEllipsoid(0.0, 0.0, 0.38, 0.64, 0.72, 0.22, 'trim', 10, 5);
      out.player_shoulder_cap = mb.build();
    }

    // 6. Contoured Low-Profile Tactical Knee Pad & Strapped Cuff (unit frame at knee socket)
    {
      const mb = createMeshBuilder('armor');
      // Tight molded knee shell facing forward (+X)
      mb.addEllipsoid(0.42, 0.0, 0.0, 0.54, 0.78, 0.82, 'armor', 10, 6);
      // Crisp center bumper ridge
      mb.addBox(0.76, 0.0, 0.0, 0.26, 0.62, 0.58, 'trim');
      // Rear elastic retention strap
      mb.addRingBand(-0.36, 0.36, 0.82, 0.86, 0.82, 0.86, 'strap', 12, -0.04, 0, false);
      out.player_knee_pad = mb.build();
    }

    // 7. Sleek Fingerless Tactical Glove Cuff + Knuckle Guard (unit hand frame)
    {
      const mb = createMeshBuilder('armor');
      // Tight contoured wrist strap
      mb.addRingBand(-0.56, -0.10, 0.76, 0.72, 0.82, 0.78, 'armor', 10, 0, 0, true);
      // Low-profile knuckle guard across dorsal hand
      mb.addEllipsoid(0.14, 0.0, 0.24, 0.30, 0.70, 0.20, 'trim', 8, 5);
      out.player_glove = mb.build();
    }

    // 7b. Sculpted 3D Padded Leather Boxing Glove (unit hand frame: +X toward knuckles, -X wrist)
    {
      const mb = createMeshBuilder('armor');
      // Taped wrist cuff + secure strap behind the glove body
      mb.addRingBand(-0.98, -0.34, 0.64, 0.60, 0.62, 0.58, 'trim', 12, 0, 0, true);
      mb.addRingBand(-0.78, -0.52, 0.69, 0.69, 0.66, 0.66, 'strap', 12, 0, 0, false);
      // Plump padded leather glove dome
      mb.addEllipsoid(0.28, 0.0, 0.04, 0.88, 0.78, 0.72, 'armor', 14, 9);
      // Molded front knuckle impact crest
      mb.addEllipsoid(0.76, 0.0, 0.14, 0.44, 0.66, 0.50, 'armor', 10, 6);
      // Tucked inner thumb bolster
      mb.addEllipsoid(0.14, -0.58, -0.10, 0.46, 0.32, 0.34, 'armor', 10, 6);
      // Crisp white cuff-to-leather collar welt
      mb.addRingTube(0.66, 0.64, -0.32, 0.08, 'trim', 12, 5, null, 0, 0);
      out.boxing_glove = mb.build();
    }

    // 8. Detailed Combat Boot (matches foot bounds: x -0.5..0.5, y -0.28..0.28, z -0.155..0.42)
    {
      const mb = createMeshBuilder('boots');
      // Lugged rubber sole + distinct heel block
      mb.addBox(0.00, 0.0, -0.10, 0.96, 0.52, 0.11, 'sole');
      mb.addBox(-0.28, 0.0, -0.11, 0.38, 0.50, 0.12, 'sole');
      // Sculpted leather upper vamp
      mb.addBox(-0.04, 0.0, 0.06, 0.82, 0.46, 0.23, 'boots');
      // Slim ankle boot shaft + padded collar
      mb.addRingBand(0.14, 0.42, 0.22, 0.22, 0.20, 0.20, 'boots', 12, -0.20, 0, true);
      mb.addRingTube(0.20, 0.20, 0.38, 0.048, 'armor', 12, 5, null, -0.20, 0);
      // Reinforced rounded armored toe cap (+X)
      mb.addEllipsoid(0.32, 0.0, 0.02, 0.21, 0.23, 0.13, 'armor', 10, 5);
      // Laces / tongue ridge
      mb.addBox(0.08, 0.0, 0.18, 0.26, 0.18, 0.055, 'sole', 0, 0.32, 0);
      out.player_boot_detailed = mb.build();
    }

    // 9. Tailored Low-Profile Tactical Chest Harness (mounted on torso unit frame)
    {
      const mb = createMeshBuilder('armor');
      // Sleek cross-chest diagonal tactical strap hugging leaner torso
      mb.addBox(0.76, 0.0, 0.08, 0.20, 1.24, 0.19, 'armor', 0.52, 0, 0);
      mb.addBox(-0.76, 0.0, 0.08, 0.20, 1.24, 0.19, 'armor', -0.52, 0, 0);
      // Slim shoulder strap keepers
      mb.addBox(0.0, -0.50, 0.88, 0.82, 0.18, 0.16, 'armor');
      mb.addBox(0.0,  0.50, 0.88, 0.82, 0.18, 0.16, 'armor');
      // Crisp chest clasp / radio clip
      mb.addBox(0.86, -0.30, 0.32, 0.16, 0.22, 0.28, 'metal');
      out.player_chest_rig = mb.build();
    }

    // 10. Sculpted Neck Scarf / Bandana (used for Ninja & Cowboy suits)
    {
      const mb = createMeshBuilder('trim');
      mb.addRingTube(0.54, 0.52, 0.92, 0.15, 'trim', 16, 6, (u) => -0.16 * Math.max(0, Math.cos(u)));
      // Front triangular drape
      mb.addBox(0.84, 0.0, 0.54, 0.20, 0.62, 0.48, 'trim', 0, -0.30, 0);
      // Trailing scarf tail in back
      mb.addBox(-0.88, 0.14, 0.62, 0.40, 0.26, 0.54, 'trim', 0.18, 0.40, 0.12);
      out.player_scarf = mb.build();
    }

    // 11. Sleek Forearm Cuff / Elbow Pad + Optional Wrist Watch Bezel (unit elbow/wrist frame)
    {
      const mb = createMeshBuilder('armor');
      // Low-profile articulated elbow/sleeve band
      mb.addRingBand(-0.46, 0.46, 0.94, 0.94, 0.90, 0.90, 'shirt', 12, 0, 0, false);
      // Compact dorsal elbow guard pad (-X posterior elbow cap)
      mb.addEllipsoid(-0.52, 0.0, 0.0, 0.46, 0.72, 0.78, 'armor', 8, 5);
      // Subtle seam accent ring
      mb.addRingTube(0.92, 0.92, 0.44, 0.09, 'trim', 12, 5, null, 0, 0);
      out.player_elbow_cuff = mb.build();
    }

    // 12. Bunched / Stacked Denim Jean Cuff (drapes & pools over the top of the boot heel)
    {
      const mb = createMeshBuilder('pants');
      // Upper gathered cuff sleeve wrapping the lower shin cleanly
      mb.addRingBand(0.16, 0.72, 0.90, 1.06, 0.92, 1.04, 'pants', 14, -0.04, 0, true);
      // Darker denim crease shadow tucked between the stacked cloth folds
      mb.addRingTube(0.99, 0.97, 0.14, 0.14, 'crease', 14, 6, (u) => -0.05 * Math.cos(u), -0.08, 0);
      // Lower wider bunched trouser cuff draping back and down over the heel (-X)
      mb.addRingBand(-0.46, 0.16, 1.18, 1.08, 1.14, 1.06, 'pants', 14, -0.16, 0, true);
      // Thick rounded hem roll pooling directly onto the top of the boot heel
      mb.addRingTube(1.14, 1.10, -0.44, 0.17, 'hem', 14, 6, (u) => 0.08 * Math.max(0, -Math.cos(u)), -0.20, 0);
      out.player_jean_cuff = mb.build();
    }

    // 13. NPC 3D Fitted Street Cap (sculpted crown + curved visor + accent band)
    {
      const mb = createMeshBuilder('shirt');
      mb.addEllipsoid(-0.04, 0.0, 0.30, 1.10, 1.08, 0.86, 'shirt', 16, 8, 0.0, Math.PI * 0.56);
      mb.addRingTube(1.06, 1.04, 0.24, 0.11, 'trim', 16, 6);
      // Curved forward brim (+X)
      mb.addBox(0.92, 0.0, 0.22, 1.05, 1.48, 0.14, 'trim', 0, 0.12, 0);
      mb.addEllipsoid(1.26, 0.0, 0.18, 0.50, 0.72, 0.09, 'trim', 12, 5);
      // Top crown button
      mb.addEllipsoid(-0.04, 0.0, 1.14, 0.16, 0.16, 0.08, 'trim', 8, 4);
      out.npc_cap_fitted = mb.build();
    }

    // 14. NPC 3D Knit Beanie (ribbed cuff + domed crown)
    {
      const mb = createMeshBuilder('shirt');
      mb.addEllipsoid(-0.08, 0.0, 0.34, 1.12, 1.10, 0.96, 'shirt', 16, 8, 0.0, Math.PI * 0.58);
      mb.addRingBand(0.06, 0.44, 1.13, 1.11, 1.14, 1.12, 'trim', 18, -0.06, 0, true);
      mb.addRingTube(1.13, 1.11, 0.08, 0.10, 'trim', 16, 6, null, -0.06, 0);
      out.npc_beanie = mb.build();
    }

    // 15. NPC 3D Wraparound Street Shades (dual tinted lenses + bridge + arms)
    {
      const mb = createMeshBuilder('armor');
      mb.addBox(0.96, -0.40, 0.10, 0.16, 0.58, 0.34, 'armor', 0, 0, -0.14);
      mb.addBox(0.96,  0.40, 0.10, 0.16, 0.58, 0.34, 'armor', 0, 0,  0.14);
      mb.addBox(1.00,  0.00, 0.15, 0.12, 0.28, 0.10, 'metal');
      mb.addBox(0.32, -0.96, 0.14, 1.24, 0.09, 0.12, 'armor');
      mb.addBox(0.32,  0.96, 0.14, 1.24, 0.09, 0.12, 'armor');
      out.npc_shades = mb.build();
    }

    // 16. NPC 3D Neck Bandana (folded gang kerchief + front knot triangle)
    {
      const mb = createMeshBuilder('trim');
      mb.addRingBand(0.46, 0.66, 0.56, 0.58, 0.50, 0.52, 'trim', 16, 0.04, 0, true);
      mb.addBox(0.56, 0.0, 0.38, 0.24, 0.56, 0.38, 'trim', 0, 0.36, 0);
      mb.addEllipsoid(0.60, 0.0, 0.22, 0.16, 0.24, 0.22, 'trim', 8, 5);
      out.npc_bandana_neck = mb.build();
    }

    // 17. NPC 3D Cuban-Link Chain resting on upper chest
    {
      const mb = createMeshBuilder('metal');
      mb.addRingTube(0.50, 0.42, 0.44, 0.065, 'metal', 18, 6, (u) => -0.22 * Math.max(0, Math.cos(u)), 0.16, 0);
      mb.addEllipsoid(0.66, 0.0, 0.20, 0.10, 0.12, 0.12, 'metal', 8, 5);
      out.npc_chain = mb.build();
    }

    // 18. NPC 3D Restaurant / Market Apron (bib + waist tie + front pocket)
    {
      const mb = createMeshBuilder('trim');
      mb.addBox(0.56, 0.0, -0.02, 0.18, 0.88, 0.92, 'trim');
      mb.addBox(0.66, 0.0, -0.18, 0.08, 0.56, 0.32, 'shirt');
      mb.addRingBand(-0.40, -0.24, 0.62, 0.66, 0.60, 0.64, 'trim', 16, 0, 0, true);
      out.npc_apron = mb.build();
    }

    // 19. NPC 3D Volumetric Afro Hair
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(-0.14, 0.0, 0.38, 1.36, 1.38, 1.24, 'hair', 16, 10, 0.0, Math.PI * 0.72);
      mb.addEllipsoid(-0.56, -0.68, 0.30, 0.66, 0.64, 0.62, 'hair', 10, 6);
      mb.addEllipsoid(-0.56,  0.68, 0.30, 0.66, 0.64, 0.62, 'hair', 10, 6);
      mb.addEllipsoid(-0.10,  0.00, 1.26, 0.72, 0.78, 0.32, 'hair_hi', 10, 5);
      out.npc_hair_afro = mb.build();
    }

    // 20. NPC 3D Braided Crown + Twin Rear Braids with Ties
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(-0.06, 0.0, 0.24, 1.08, 1.07, 0.94, 'hair', 16, 8, 0.0, Math.PI * 0.58);
      for (const side of [-1, 1]) {
        mb.addEllipsoid(-0.78, side * 0.42, -0.10, 0.34, 0.30, 0.56, 'hair', 10, 6);
        mb.addEllipsoid(-0.92, side * 0.48, -0.68, 0.28, 0.26, 0.52, 'hair', 10, 6);
        mb.addEllipsoid(-0.96, side * 0.50, -1.12, 0.22, 0.22, 0.16, 'trim', 8, 5);
      }
      out.npc_hair_braids = mb.build();
    }

    // 21. NPC 3D Clean Fade / Waves Cut
    {
      const mb = createMeshBuilder('hair');
      mb.addEllipsoid(-0.08, 0.0, 0.34, 1.05, 1.04, 0.80, 'hair', 16, 8, 0.0, Math.PI * 0.50);
      mb.addEllipsoid(-0.18, 0.0, 0.06, 1.02, 1.02, 0.52, 'hair_hi', 14, 6, 0.25, Math.PI * 0.58);
      out.npc_hair_fade = mb.build();
    }

    // 22. 60-Round Drum Modified Full-Auto Pistol (balanced handgun scale + twin-lobed drum + ported barrel + red auto switch)
    {
      const mb = createMeshBuilder('armor');
      mb.addBox(0.10, 0.0, 0.05, 0.64, 0.11, 0.11, 'armor');
      mb.addBox(0.06, 0.0, -0.02, 0.48, 0.10, 0.07, 'sole');
      mb.addBox(0.46, 0.0, 0.06, 0.16, 0.07, 0.07, 'metal');
      mb.addBox(-0.24, 0.0, 0.06, 0.06, 0.12, 0.09, 'trim');
      mb.addBox(-0.16, 0.0, -0.13, 0.12, 0.09, 0.19, 'sole', 0, 0.22, 0);
      mb.addEllipsoid(-0.08, -0.18, -0.20, 0.14, 0.14, 0.12, 'armor', 12, 8);
      mb.addEllipsoid(-0.08,  0.18, -0.20, 0.14, 0.14, 0.12, 'armor', 12, 8);
      mb.addEllipsoid(-0.08, -0.19, -0.20, 0.07, 0.07, 0.13, 'metal', 10, 6);
      mb.addEllipsoid(-0.08,  0.19, -0.20, 0.07, 0.07, 0.13, 'metal', 10, 6);
      mb.addBox(-0.08, 0.0, -0.18, 0.12, 0.22, 0.10, 'sole');
      const m = mb.build();
      m.grip = [-0.18, 0, -0.05];
      m.muzzle = [0.54, 0, 0.06];
      out.drum_auto_pistol = m;
    }

    // 23. Automatic Rifle-Stock Pistol (balanced braced auto-pistol + folding stock + reflex optic + foregrip)
    {
      const mb = createMeshBuilder('armor');
      mb.addBox(-0.30, 0.0, 0.03, 0.38, 0.07, 0.06, 'armor');
      mb.addBox(-0.30, 0.0, -0.06, 0.32, 0.05, 0.04, 'metal', 0, -0.18, 0);
      mb.addBox(-0.48, 0.0, -0.02, 0.07, 0.10, 0.19, 'sole');
      mb.addBox(0.12, 0.0, 0.04, 0.56, 0.12, 0.12, 'armor');
      mb.addBox(0.16, 0.0, 0.11, 0.40, 0.08, 0.05, 'metal');
      mb.addBox(0.06, 0.0, 0.16, 0.14, 0.09, 0.07, 'trim');
      mb.addBox(0.44, 0.0, 0.05, 0.16, 0.07, 0.07, 'metal');
      mb.addBox(-0.06, 0.0, -0.12, 0.11, 0.09, 0.19, 'sole', 0, 0.20, 0);
      mb.addBox(-0.05, 0.0, -0.27, 0.07, 0.07, 0.20, 'metal', 0, 0.22, 0);
      mb.addBox(0.25, 0.0, -0.10, 0.07, 0.07, 0.15, 'sole', 0, -0.16, 0);
      const m = mb.build();
      m.grip = [-0.06, 0, -0.04];
      m.muzzle = [0.52, 0, 0.05];
      out.stock_auto_pistol = m;
    }

    // 24. Compact AK Rifle / Micro Draco (balanced compact AK scale: blued steel receiver, warm hardwood handguard, Bakelite curved banana mag)
    {
      const mb = createMeshBuilder('armor');
      mb.addBox(-0.04, 0.0, 0.05, 0.50, 0.14, 0.15, 'armor');
      mb.addBox(-0.06, 0.0, 0.12, 0.42, 0.12, 0.06, 'metal');
      mb.addBox(-0.30, 0.0, 0.05, 0.07, 0.14, 0.14, 'metal');
      mb.addBox(0.28, 0.0, 0.05, 0.26, 0.16, 0.14, 'holster');
      mb.addBox(0.28, 0.0, 0.12, 0.22, 0.12, 0.07, 'boots');
      mb.addBox(0.44, 0.0, 0.06, 0.12, 0.08, 0.08, 'metal');
      mb.addBox(0.43, 0.0, 0.14, 0.06, 0.07, 0.11, 'armor');
      mb.addBox(0.51, 0.0, 0.06, 0.08, 0.11, 0.11, 'trim');
      mb.addBox(-0.20, 0.0, -0.12, 0.11, 0.10, 0.18, 'boots', 0, 0.26, 0);
      mb.addBox(0.12, 0.0, -0.15, 0.13, 0.10, 0.22, 'holster', 0, -0.18, 0);
      mb.addBox(0.18, 0.0, -0.30, 0.12, 0.09, 0.20, 'boots', 0, -0.42, 0);
      const m = mb.build();
      m.grip = [-0.22, 0, -0.04];
      m.muzzle = [0.55, 0, 0.06];
      out.micro_draco = m;
    }

    return out;
  }

  function registerMeshes(asset) {
    if (!asset || !asset.meshes) return false;
    const generated = buildProceduralMeshes();
    for (const name of Object.keys(generated)) {
      if (!asset.meshes[name]) {
        asset.meshes[name] = generated[name];
      }
    }
    return true;
  }

  // =========================================================================
  // 2. 3/4 OBLIQUE DEPTH CAMERA ENHANCEMENT
  // =========================================================================

  // Balanced south-facing 3/4 oblique camera angle (~11.3 deg): reveals chest,
  // collar, belt, knees, boots, and prone body depth while keeping the spherical
  // head mathematically round (~1.02 aspect, never egg-stretched!).
  const OBLIQUE_TILT = 0.20;

  // The live camera's tilt: how far a raised point moves on screen per unit of
  // height, `up` toward the top of the screen (the camera to the south) and
  // `right` toward the right (the camera to the west). It rests at OBLIQUE_TILT
  // and 0; game.js moves it while the aim is held one way (CAM_LEAN), and
  // every figure drawn through the live view takes the same tilt that frame.
  // Explicit camera descriptors (stamps, cutscenes, tests) never see it.
  let obliqueTiltNow = OBLIQUE_TILT, obliqueSideNow = 0;
  function setObliqueTilt(up, right = 0) {
    obliqueTiltNow = Number.isFinite(up) ? Math.max(0, Math.min(0.6, up)) : OBLIQUE_TILT;
    obliqueSideNow = Number.isFinite(right) ? Math.max(-0.6, Math.min(0.6, right)) : 0;
    return obliqueTiltNow;
  }
  function obliqueTilt() { return obliqueTiltNow; }
  function obliqueSide() { return obliqueSideNow; }

  function applyViewDepth(view, context, explicit, matrix, determinant, vw, vh, scale, actorScale, maxZ) {
    if (!view || !view.enabled) return view;
    // Respect explicit camera descriptors (cutscenes, stamps, tests) untouched.
    if (explicit) return view;
    if (!matrix || !Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) return view;

    // Gentle perspective height that gives 3D depth without stretching the head sphere into an egg.
    const rawHeight = 0.90 * Math.max(vw, vh) / Math.max(1e-4, scale);
    const height = Math.max(rawHeight, 270 / Math.max(0.1, actorScale), (Number(maxZ) || 0) - view.pivotZ + 150);
    if (!Number.isFinite(height) || !(height > 0)) return view;

    // Transform screen-space -Y (upward on screen = camera positioned slightly south)
    // into actor-local space via inverse(A), scaled to unit length so the 3/4 angle
    // remains completely zoom-invariant even at high close-up zoom.
    const syX = (-matrix.c / determinant) * scale;
    const syY = (matrix.a / determinant) * scale;
    const tiltDist = -obliqueTiltNow * height;

    let offsetX = view.offsetX + syX * tiltDist;
    let offsetY = view.offsetY + syY * tiltDist;
    if (obliqueSideNow) {
      // Screen +X into actor-local space the same way: inverse(A) * (1, 0).
      const sideDist = obliqueSideNow * height;
      offsetX += (matrix.d / determinant) * scale * sideDist;
      offsetY += (-matrix.b / determinant) * scale * sideDist;
    }
    if (!Number.isFinite(offsetX) || !Number.isFinite(offsetY)) return view;

    return {
      ...view,
      offsetX,
      offsetY,
      height,
      invH: 1 / height,
      obliqueTilt: obliqueTiltNow,
      obliqueSide: obliqueSideNow,
    };
  }

  // =========================================================================
  // 3. UPGRADED WEBGL2 CEL SHADER (WARM/COOL RAMP, FRESNEL RIM, Z-AO, SPEC)
  // =========================================================================

  const FRAGMENT_SOURCE = `#version 300 es
precision highp float;
in vec3 vNormal;
uniform vec3 uLight;
uniform vec3 uColor;
uniform vec3 uBands;
uniform vec2 uThresholds;
uniform float uShadeContrast;
uniform float uInk;
uniform float uAlpha;
uniform vec3 uTint;
uniform vec4 uView;
uniform vec4 uShadeBox[4];
uniform float uShadeTop[4];
uniform vec3 uShadeDir;
uniform float uShadeSoft;
uniform float uShadeGround;
uniform vec4 uShadeDisc[6];
uniform vec2 uShadeSpan[6];
uniform float uShadeLeaf;
in vec3 vPos;
out vec4 oColor;

float shadeAt(vec2 P) {
  float s = 0.0;
  vec2 inv = 1.0 / uShadeDir.xy;
  vec2 across = vec2(-uShadeDir.y, uShadeDir.x);
  float w = dot(P, across);
  for (int i = 0; i < 4; i++) {
    float tmax = uShadeTop[i] / uShadeDir.z;
    if (tmax <= 0.0) continue;
    vec4 b = uShadeBox[i];
    vec2 a = (b.xy - P) * inv, c = (b.zw - P) * inv;
    vec2 lo = min(a, c), hi = max(a, c);
    float t0 = max(max(lo.x, lo.y), 0.0), t1 = min(min(hi.x, hi.y), tmax);
    vec2 mid = (b.xy + b.zw) * 0.5, half2 = (b.zw - b.xy) * 0.5;
    float reach = abs(across.x) * half2.x + abs(across.y) * half2.y;
    float side = (reach - abs(w - dot(mid, across))) / uShadeSoft + 0.5;
    s = max(s, clamp((t1 - t0) / uShadeSoft + 0.5, 0.0, 1.0) * clamp(side, 0.0, 1.0));
  }
  for (int i = 0; i < 6; i++) {
    vec2 sp = uShadeSpan[i];
    if (sp.y <= 0.0) continue;
    vec4 d = uShadeDisc[i];
    vec2 a = (P + uShadeDir.xy * (sp.x / uShadeDir.z) - d.xy) / d.zw;
    vec2 b = (P + uShadeDir.xy * (sp.y / uShadeDir.z) - d.xy) / d.zw;
    vec2 ab = b - a;
    float t = clamp(-dot(a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
    float r = length(a + ab * t);
    s = max(s, clamp((1.0 - r) * min(d.z, d.w) / uShadeSoft + 0.5, 0.0, 1.0) * uShadeLeaf);
  }
  return s;
}

void main() {
  float vh = (vPos.z - uView.w) * uView.z;
  float sh = shadeAt((vPos.xy + uView.xy * vh) / (1.0 - vh));
  // Cast and outline passes already discard the material lighting result.
  // Keep the original tint and coverage, but bypass the cel/rim/specular ALU.
  if (uShadeGround == 1.0 && uInk == 0.0) {
    oColor = vec4(uColor, uAlpha * (1.0 - sh));
    return;
  }
  if (uInk == 1.0) {
    vec3 tint = mix(vec3(1.0), uTint, sh * (1.0 - uShadeGround));
    oColor = vec4(vec3(0.052, 0.044, 0.058) * tint, uAlpha * (1.0 - sh * uShadeGround));
    return;
  }

  // Guard zero-length normals & light vectors so unlit/night scenes never produce NaN (pure black)
  float nLen = length(vNormal);
  vec3 n = nLen > 1e-4 ? (vNormal / nLen) : vec3(0.0, 0.0, 1.0);
  vec3 moonDir = normalize(vec3(-0.32, -0.42, 0.85));
  float lLen = length(uLight);
  vec3 L = lLen > 1e-4 ? (uLight / lLen) : moonDir;

  float ndl = dot(n, L);
  float diffuse = ndl * 0.5 + 0.5;

  // Smooth antialiased 3-band cel ramp for crisp comic planes without jagged aliasing
  float t1 = smoothstep(uThresholds.x - 0.032, uThresholds.x + 0.032, diffuse);
  float t2 = smoothstep(uThresholds.y - 0.032, uThresholds.y + 0.032, diffuse);
  float bandShade = mix(uBands.x, uBands.y, t1);
  bandShade = mix(bandShade, uBands.z, t2);
  // Subtle micro-wrap shading inside each band so curved muscle/cloth reads in 3D
  bandShade *= mix(0.965, 1.035, diffuse);
  float shade = mix(1.0, bandShade, uShadeContrast);

  // Warm sunlight key / cool slate-indigo shadow tint shift
  vec3 shadowHue = vec3(0.86, 0.90, 1.06);
  vec3 midHue = vec3(0.98, 0.99, 1.02);
  vec3 keyHue = vec3(1.05, 1.02, 0.95);
  vec3 hueShift = mix(shadowHue, midHue, t1);
  hueShift = mix(hueShift, keyHue, t2);
  hueShift = mix(vec3(1.0), hueShift, uShadeContrast * 0.72);

  // Reconstruct camera view vector from pinhole uView (or overhead +Z if orthographic)
  vec3 viewRaw = uView.z > 1e-6 ? (vec3(-uView.xy, uView.w + 1.0 / uView.z) - vPos) : vec3(0.0, 0.0, 1.0);
  float vLen = length(viewRaw);
  vec3 V = vLen > 1e-4 ? (viewRaw / vLen) : vec3(0.0, 0.0, 1.0);

  // Z-height ground ambient occlusion + sky-crown fill
  float groundAO = mix(0.84, 1.0, smoothstep(0.0, 9.5, vPos.z));
  float skyFill = smoothstep(0.25, 0.90, n.z) * smoothstep(8.0, 26.0, vPos.z) * 0.075;

  // View-dependent Fresnel rim highlight along grazing silhouettes
  float fresnel = pow(clamp(1.0 - max(dot(n, V), 0.0), 0.0, 1.0), 2.3);
  float rimMask = smoothstep(0.36, 0.72, fresnel) * smoothstep(-0.35, 0.65, ndl + 0.35);
  vec3 rimColor = mix(uColor, vec3(0.95, 0.98, 1.04), 0.62) * (0.20 * rimMask * uShadeContrast * (1.0 - sh * 0.65));

  // Crisp cel specular catchlight on bright light-facing surfaces
  vec3 hSum = L + V;
  float hLen = length(hSum);
  vec3 H = hLen > 1e-4 ? (hSum / hLen) : n;
  float spec = smoothstep(0.84, 0.91, max(dot(n, H), 0.0)) * t2 * 0.13 * uShadeContrast * (1.0 - sh * 0.8);

  vec3 dayLit = uColor * shade * hueShift * mix(1.0, groundAO, uShadeContrast)
    + uColor * (skyFill * uShadeContrast)
    + rimColor
    + vec3(1.0, 0.98, 0.93) * spec;

  // Nighttime / unlit moonlight effect when out of sunlight and out of local lamps
  float nightAmt = (1.0 - smoothstep(0.05, 0.48, uShadeContrast)) * (1.0 - uShadeGround);
  float moonDiff = dot(n, moonDir) * 0.5 + 0.5;
  float moonBand = mix(0.68, 1.02, smoothstep(0.22, 0.82, moonDiff));
  vec3 moonTint = vec3(0.76, 0.85, 1.06);
  float moonRim = smoothstep(0.34, 0.76, fresnel) * smoothstep(-0.25, 0.70, dot(n, moonDir) + 0.30);
  vec3 nightLit = uColor * moonBand * moonTint * mix(0.88, 1.0, smoothstep(0.0, 9.5, vPos.z))
    + vec3(0.14, 0.20, 0.32) * (skyFill * 2.2)
    + mix(uColor, vec3(0.62, 0.78, 1.0), 0.72) * (0.28 * moonRim);

  vec3 litColor = mix(dayLit, nightLit, nightAmt);
  litColor = mix(litColor, uColor, uShadeGround);

  vec3 tint = mix(vec3(1.0), uTint, sh * (1.0 - uShadeGround));
  vec3 inkColor = vec3(0.052, 0.044, 0.058);
  vec3 color = mix(litColor, inkColor, uInk) * tint;
  oColor = vec4(color, uAlpha * (1.0 - sh * uShadeGround));
}`;

  // =========================================================================
  // 4. REWORKED 3D PRONE KINEMATICS (IDLE, 3-PHASE DIVE, LEOPARD CRAWL, 360° ROLL)
  // =========================================================================

  /**
   * Computes normalized 3-phase prone dive curves:
   * - launch (0..0.18): explosive spring crouch/push-off
   * - flight (0.18..0.76): true 3D Z-lifted superman arc
   * - impact (0.76..1.0): forearm-first landing compression & settle
   */
  function computeProneDivePhases(dive) {
    if (!dive || dive.landed) {
      return { active: false, t: 0, launch: 0, airborne: 0, impact: 0, liftZ: 0, pitch: 0 };
    }
    const t = clamp(dive.t, 0, 1);
    const launch = t < 0.22 ? Math.sin((t / 0.22) * Math.PI) : 0;
    const airU = clamp((t - 0.08) / 0.72, 0, 1);
    const airborne = t >= 0.08 && t <= 0.80 ? Math.pow(Math.sin(airU * Math.PI), 0.82) : 0;
    const impU = clamp((t - 0.74) / 0.26, 0, 1);
    const impact = t > 0.74 ? Math.sin(impU * Math.PI) : 0;
    const liftZ = airborne * 15.5 + launch * 2.2 - impact * 1.4;
    const pitch = lerp(0.55, 1.48, smoothstep(0.0, 0.32, t)) + (t > 0.65 ? smoothstep(0.65, 1.0, t) * 0.09 : 0);
    return { active: true, t, launch, airborne, impact, liftZ, pitch };
  }

  /**
   * Complete 3D prone pose solver.
   * Inputs:
   *   heading: body prone heading (head at +heading, feet at -heading)
   *   aimAngle: actor aim angle in world XY
   *   moveAngle: actor move angle in world XY
   *   floor: prone blend [0..1]
   *   crouch: crouch blend [0..1]
   *   size: height scale (~1.0)
   *   bw, bh: body width / height
   *   R: figureRig lengths
   *   cycle: walk/crawl phase in radians
   *   motion: movement amount [0..1]
   *   frame: frameCount for subtle breathing
   *   air: extra altitude (jetpack etc.)
   *   rollBlend: prone aim roll blend [0..1]
   *   dive: { active, t, landed } or null
   *   isArmed: boolean
   *   weaponHands: 1 or 2
   *   dual: boolean
   *   bow: boolean
   *   bowTension: 0..1
   *   pistol: boolean
   *   recoil: 0..1
   */
  function solvePronePose(ctx) {
    const floor = clamp(ctx.floor, 0, 1);
    const size = Number(ctx.size) > 0 ? Number(ctx.size) : 1;
    const bw = Number(ctx.bw) || 21;
    const bh = Number(ctx.bh) || 27;
    const heading = Number(ctx.heading) || 0;
    const aimAngle = Number.isFinite(ctx.aimAngle) ? ctx.aimAngle : heading;
    const moveAngle = Number.isFinite(ctx.moveAngle) ? ctx.moveAngle : heading;
    const cycle = Number(ctx.cycle) || 0;
    const motion = clamp(ctx.motion, 0, 1);
    const frame = Number(ctx.frame) || 0;
    const air = Number(ctx.air) || 0;
    const R = ctx.R || { upper: 11.4, fore: 10.1, thigh: 15.5, shin: 15.5, upperW: 8.4, foreW: 6.72, thighW: 9.6, shinW: 7.36, foot: 8.4 };

    const divePhase = computeProneDivePhases(ctx.dive);
    const diving = divePhase.active;
    const diveAir = divePhase.airborne;
    const diveImpact = divePhase.impact;

    // Effective crawl amount (suppressed while airborne diving or transitioning)
    const crawlMotion = diving ? 0 : motion * smoothstep(0.55, 0.92, floor);
    const moveDelta = wrapAngle(moveAngle - heading);
    const moveFwd = Math.cos(moveDelta);
    const moveLat = Math.sin(moveDelta);
    const crawlDir = moveFwd >= -0.25 ? 1 : -1;

    // Continuous 360-degree axial roll angle around the spine
    const delta = wrapAngle(aimAngle - heading);
    const rawRollBlend = diving ? 0 : clamp(ctx.rollBlend, 0, 1);
    // Crawling rolls torso slightly back toward belly for natural leverage
    const rollAmount = floor * rawRollBlend * (1 - 0.55 * crawlMotion);
    const spineRoll = delta * rollAmount;
    const absRoll = Math.abs(spineRoll);
    const sideRoll = Math.sin(absRoll); // peaks 1.0 at ±90° side-prop
    const backRoll = smoothstep(Math.PI * 0.42, Math.PI * 0.88, absRoll); // 1.0 at ±180° supine
    const supportSide = spineRoll > 0.08 ? -1 : spineRoll < -0.08 ? 1 : 0;

    // Breathing rhythm when stationary in prone
    const breathe = (1 - crawlMotion) * (diving ? 0 : 1) * Math.sin(frame * 0.055) * 0.45 * size;

    // Contralateral leopard crawl wave:
    // Left arm (-1) & Right leg (+1) share phase; Right arm (+1) & Left leg (-1) opposite
    const crawlWave = Math.sin(cycle) * crawlMotion;
    const crawlPulse = (1 - Math.cos(cycle * 2)) * 0.5 * crawlMotion;
    const crawlHeave = crawlPulse * 1.4 * size;

    // Pelvis & shoulder counter-yaw + axial spine rock during crawl
    const pelvisYaw = crawlWave * 0.24 * crawlDir + moveLat * 0.14 * crawlMotion;
    const chestYaw = -crawlWave * 0.26 * crawlDir + Math.sin(delta) * 0.14 * floor * (1 - backRoll);
    const crawlSpineRock = -crawlWave * 0.22 * crawlDir;
    const totalSpineRoll = spineRoll + crawlSpineRock;

    // Spine pitch: 0 = vertical, +PI/2 = horizontal along ground
    // During crouch->prone transition (floor 0..1), pitch smoothly tilts from crouch forward lean (0.38) to horizontal (1.55)
    const crouchPitch = 0.36;
    const basePitch = diving
      ? divePhase.pitch
      : lerp(crouchPitch, HALF_PI - 0.03, smoothstep(0, 1, floor));

    // Sagittal chest & head flex:
    // - Belly-down prone: positive flex (cobra prop-up) lifts chest & head to look downrange
    // - Supine on back: negative flex (sit-up curl) lifts upper back & head to look past raised knees
    const bellyFactor = Math.cos(absRoll); // +1 on belly, 0 on side, -1 on back
    const chestFlex = diving
      ? 0.20 * diveAir - 0.14 * diveImpact
      : floor * (bellyFactor * (0.24 - 0.08 * crawlMotion) - 0.10 * sideRoll);
    const headFlex = diving
      ? 0.65 * diveAir + 0.30 * (1 - diveAir)
      : floor * (bellyFactor * (0.94 - 0.14 * crawlMotion) - 0.18 * backRoll);

    // Helper: local body frame (+X along heading, +Y right of heading, +Z up)
    const toWorld = (lx, ly, lz) => {
      const r = rotZ({ x: lx * size, y: ly * size, z: lz }, heading);
      return { x: r.x, y: r.y, z: r.z + air };
    };

    // --- CORE SPINE POSITIONS (Pelvis, Chest, Head) ---
    // Keep pelvis-to-chest distance tightly coupled to torsoLength so waist NEVER separates even mid-dive!
    const diveZ = diving ? divePhase.liftZ * size : 0;
    const lateralShift = supportSide * sideRoll * 1.6 * size;

    const pelvisX = lerp(-4.2, -8.2 + crawlHeave * 0.45, floor) + (diving ? -0.9 * diveAir : 0);
    const pelvisY = lateralShift * 0.6 + crawlWave * 1.1;
    const pelvisZ = (lerp(9.0, 3.8 + sideRoll * 2.4 + backRoll * 0.4, floor) + diveZ * 0.92 + crawlPulse * 0.5) * size;

    const chestX = lerp(1.6, 3.8 + crawlHeave * 0.85, floor) + (diving ? 1.1 * diveAir : 0);
    const chestY = lateralShift * 0.85 - crawlWave * 0.9;
    const chestZ = (lerp(15.2, 6.0 + sideRoll * 1.3 + backRoll * 0.8 - crawlMotion * 0.6 - diveImpact * 1.2, floor) + diveZ + breathe) * size;

    const headX = lerp(4.5, 14.4 + crawlHeave * 0.75 - backRoll * 2.2, floor) + (diving ? 2.4 * diveAir : 0);
    const headY = lateralShift * 0.75 + Math.sin(delta) * (1.8 * (1 - backRoll) - 1.2 * backRoll) * floor;
    const headZ = (lerp(22.8, 9.6 + backRoll * 0.7 - sideRoll * 0.2 - crawlMotion * 0.9 - diveImpact * 1.5, floor) + diveZ * 1.04 + breathe * 0.7) * size;

    const pelvis = toWorld(pelvisX, pelvisY, pelvisZ);
    const chest = toWorld(chestX, chestY, chestZ);
    const head = toWorld(headX, headY, headZ);

    // Orthonormal 3D frames for torso, pelvis, and head
    const chestHeading = heading + chestYaw;
    const hipHeading = heading + pelvisYaw;
    const chestBasis = axialPostureFrame(chestHeading, basePitch, totalSpineRoll, chestFlex);
    const hipBasis = axialPostureFrame(hipHeading, basePitch, totalSpineRoll * 0.78, chestFlex * 0.25);

    // Head looks smoothly toward aimAngle while remaining anatomically attached to the neck
    const headAimDelta = clamp(delta * (1 - backRoll * 0.85), -0.65, 0.65);
    const headHeading = heading + headAimDelta * (0.45 + 0.35 * sideRoll) + chestYaw * 0.4;
    const headBasis = axialPostureFrame(headHeading, basePitch, totalSpineRoll * 0.82, headFlex);

    // --- LEGS (3D articulated thighs, knees, shins, splayed/planted boots) ---
    const legs = [];
    const isPlayerActor = ctx.isPlayer !== false;
    const hipHalfW = bh * 0.21 * size;
    const thighLen = 12.6 * size;
    const shinLen = 12.2 * size;

    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1; // -1 = left, +1 = right

      // Hip socket rotates naturally with hipBasis so rolling onto side stacks hips cleanly above floor
      const hip = add(pelvis, mul(hipBasis.y, side * hipHalfW));
      hip.z = Math.max(2.3 * size + air, hip.z);

      // Contralateral crawl phase for this leg (right leg +1 matches left arm -1)
      const legPhase = cycle + (side > 0 ? 0 : Math.PI);
      const rawSwing = Math.sin(legPhase);
      const hike = Math.max(0, rawSwing) * crawlMotion; // knee driving forward & outward
      const pushOff = Math.max(0, -rawSwing) * crawlMotion; // leg extending back pushing ground

      // Is this the bottom (ground) leg or top (bracing) leg during a 90° side-prop roll?
      const isTopSideLeg = supportSide !== 0 && side === -supportSide;
      const isBotSideLeg = supportSide !== 0 && side === supportSide;
      const topSideBrace = isTopSideLeg ? sideRoll * (1 - backRoll) : 0;
      const botSideExtend = isBotSideLeg ? sideRoll * (1 - backRoll) : 0;

      // Subtle natural asymmetry in prone idle so silhouette feels alive, not mirrored plastic
      const asymX = side > 0 ? -1.4 : 1.1;
      const asymY = side > 0 ? 0.9 : -0.6;

      let kneeLocalX, kneeLocalY, kneeLocalZ;
      let ankleLocalX, ankleLocalY, ankleLocalZ;
      let bootHeading, bootPitch, bootRoll;

      if (diving) {
        // 3-phase dive: trailing scissored aerodynamic legs in mid-air -> slap down on impact
        const scissor = side * 4.2 * diveAir;
        kneeLocalX = -18.0 + scissor - 2.0 * diveAir;
        kneeLocalY = side * (6.0 + 2.4 * diveAir);
        kneeLocalZ = Math.max(2.2, (2.6 + divePhase.liftZ * 0.78 + (side > 0 ? 2.2 : -0.4) * diveAir - diveImpact * 0.8)) * size;

        ankleLocalX = -29.5 + scissor * 1.2 - 2.8 * diveAir;
        ankleLocalY = side * (7.2 + 3.0 * diveAir);
        ankleLocalZ = Math.max(1.4, (1.6 + divePhase.liftZ * 0.62 + (side > 0 ? 2.8 : 0.2) * diveAir)) * size;

        bootHeading = heading + side * 0.24;
        bootPitch = -0.58 * diveAir - 0.30 * (1 - diveAir); // pointed toes trailing in flight
        bootRoll = side * 0.45 * (1 - diveAir);
      } else {
        // Blend cleanly between:
        // (A) Belly-down idle / leopard crawl
        // (B) 90° Side-prop (bottom leg long anchor, top leg bent forward bracing)
        // (C) 180° Supine (BOTH knees raised high into air, boots planted flat on ground!)

        // (A) Belly-down + Leopard Crawl target
        const bellyKneeX = -18.2 + asymX + hike * 16.5 * crawlDir - pushOff * 3.0;
        const bellyKneeY = side * (7.8 + hike * 9.8 + pushOff * 0.6) + asymY;
        const bellyKneeZ = (2.7 + hike * 3.2) * size;

        const bellyAnkleX = -29.6 + asymX * 1.1 + hike * 10.5 * crawlDir - pushOff * 3.5;
        const bellyAnkleY = side * (9.4 + hike * 4.8 - pushOff * 1.2) + asymY;
        const bellyAnkleZ = (1.65 + hike * 1.8) * size;

        // (B) Side-prop target (applied via topSideBrace / botSideExtend)
        const sideKneeX = topSideBrace > 0 ? -10.5 : -20.5;
        const sideKneeY = supportSide * (topSideBrace > 0 ? -7.8 : 4.2);
        const sideKneeZ = (topSideBrace > 0 ? 11.8 : 2.2) * size;

        const sideAnkleX = topSideBrace > 0 ? -19.5 : -31.8;
        const sideAnkleY = supportSide * (topSideBrace > 0 ? -6.2 : 4.6);
        const sideAnkleZ = (topSideBrace > 0 ? 1.8 : 1.5) * size;

        // (C) Supine target: raised bent knees splayed cleanly so gun fires between/above them!
        const supineKneeX = -12.6 + (side > 0 ? -1.4 : 1.2);
        const supineKneeY = side * 9.6;
        const supineKneeZ = (11.4 + (side > 0 ? -0.6 : 0.7)) * size;

        const supineAnkleX = -21.2 + (side > 0 ? -1.5 : 1.0);
        const supineAnkleY = side * 10.0;
        const supineAnkleZ = 1.65 * size;

        // Blend Belly -> Side -> Supine smoothly
        const sideW = topSideBrace + botSideExtend;
        const kX_bs = lerp(bellyKneeX, sideKneeX, sideW);
        const kY_bs = lerp(bellyKneeY, sideKneeY, sideW);
        const kZ_bs = lerp(bellyKneeZ, sideKneeZ, sideW);

        const aX_bs = lerp(bellyAnkleX, sideAnkleX, sideW);
        const aY_bs = lerp(bellyAnkleY, sideAnkleY, sideW);
        const aZ_bs = lerp(bellyAnkleZ, sideAnkleZ, sideW);

        kneeLocalX = lerp(kX_bs, supineKneeX, backRoll);
        kneeLocalY = lerp(kY_bs, supineKneeY, backRoll);
        kneeLocalZ = lerp(kZ_bs, supineKneeZ, backRoll);

        ankleLocalX = lerp(aX_bs, supineAnkleX, backRoll);
        ankleLocalY = lerp(aY_bs, supineAnkleY, backRoll);
        ankleLocalZ = lerp(aZ_bs, supineAnkleZ, backRoll);

        // Smooth blend from kneeling crouch (floor -> 0) into prone (floor -> 1)
        if (floor < 0.99) {
          const crouchKneeX = side > 0 ? 4.5 : -6.5;
          const crouchKneeY = side * 6.8;
          const crouchKneeZ = (side > 0 ? 7.6 : 3.6) * size;
          const crouchAnkleX = side > 0 ? 6.2 : -12.5;
          const crouchAnkleY = side * 6.4;
          const crouchAnkleZ = 1.6 * size;
          const tProne = smoothstep(0, 1, floor);
          kneeLocalX = lerp(crouchKneeX, kneeLocalX, tProne);
          kneeLocalY = lerp(crouchKneeY, kneeLocalY, tProne);
          kneeLocalZ = lerp(crouchKneeZ, kneeLocalZ, tProne);
          ankleLocalX = lerp(crouchAnkleX, ankleLocalX, tProne);
          ankleLocalY = lerp(crouchAnkleY, ankleLocalY, tProne);
          ankleLocalZ = lerp(crouchAnkleZ, ankleLocalZ, tProne);
        }

        // Boot orientation:
        // Belly-down: toes splayed outward naturally on inside edge
        // Supine: soles planted flat on ground, toes pointing away (-heading)
        const bellyBootHeading = heading + side * (0.62 + 0.25 * hike) + Math.PI * 0.14 * side;
        const supineBootHeading = heading + Math.PI - side * 0.22;
        bootHeading = backRoll > 0.5
          ? supineBootHeading
          : lerp(bellyBootHeading, heading + Math.PI * 0.5 * (-supportSide || side), sideW * 0.45);
        bootPitch = lerp(-0.36, 0.04, backRoll);
        bootRoll = lerp(side * 0.72, 0.0, backRoll) * floor;
      }

      const ankleWorld = toWorld(ankleLocalX, ankleLocalY, ankleLocalZ);
      const kneeHint = toWorld(kneeLocalX, kneeLocalY, kneeLocalZ);

      // Run 2-bone IK from hip -> ankle toward kneeHint so thighs/shins NEVER detach or stretch unnaturally
      const diffLeg = sub(ankleWorld, hip);
      const maxLegReach = (thighLen + shinLen) * 0.985;
      const legDist = len(diffLeg);
      const clampedAnkle = legDist > maxLegReach
        ? add(hip, mul(diffLeg, maxLegReach / legDist))
        : ankleWorld;
      const kneeWorld = solveTwoBoneIK(hip, clampedAnkle, thighLen, shinLen, kneeHint);
      // Keep knee above ground plane
      kneeWorld.z = Math.max(2.0 * size + air, kneeWorld.z);

      legs.push({
        side,
        hip,
        knee: kneeWorld,
        ankle: clampedAnkle,
        heading: bootHeading,
        pitch: bootPitch,
        roll: bootRoll,
        widths: [R.thighW * 0.94 * size, R.shinW * 0.94 * size, R.shinW * 0.82 * size],
      });
    }

    // --- ARMS (Elbows propped on ground, contralateral crawl reach, side-prop support, supine aim) ---
    const arms = [];
    const shoulderHalfW = bh * 0.42 * size;
    const upperLen = R.upper * 0.98 * size;
    const foreLen = R.fore * 0.98 * size;
    const aimDir = { x: Math.cos(aimAngle), y: Math.sin(aimAngle), z: 0 };
    const aimRight = { x: -Math.sin(aimAngle), y: Math.cos(aimAngle), z: 0 };
    const twoHand = !!(ctx.isArmed && ctx.weaponHands === 2);
    const dual = !!(ctx.isArmed && ctx.dual);
    const recoilBack = clamp(ctx.recoil, 0, 1) * 2.2 * size;

    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      const right = side > 0;
      // Shoulder socket positioned directly in the rolled 3D chest frame!
      const shoulder = add(
        add(chest, mul(chestBasis.z, 3.0 * size)),
        mul(chestBasis.y, side * shoulderHalfW)
      );
      shoulder.z = Math.max(2.5 * size + air, shoulder.z);

      // Contralateral crawl phase for this arm (left arm -1 opposite left leg -1)
      const armPhase = cycle + (side < 0 ? 0 : Math.PI);
      const armReach = Math.sin(armPhase) * crawlMotion;
      const armLift = Math.max(0, Math.cos(armPhase)) * crawlMotion; // lifted during forward recovery swing

      const isSupportArm = supportSide !== 0 && side === supportSide;

      let hand, elbowPole;

      if (diving) {
        // Superman dive: arms drive forward & slightly wide to break fall forearm-first on impact
        const reachX = 16.5 + 3.5 * diveAir - 3.0 * diveImpact;
        const spreadY = side * (9.5 + 3.5 * diveAir - 1.5 * diveImpact);
        const handZ = Math.max(1.8, (2.4 + divePhase.liftZ * 0.88 - diveImpact * 1.1)) * size;
        hand = toWorld(reachX, spreadY, handZ);
        elbowPole = toWorld(8.5, side * 14.5, Math.max(2.0, handZ - 1.2 * size));
      } else if (crawlMotion > 0.18 && (!ctx.isArmed || !right || crawlMotion > 0.55)) {
        // Active contralateral leopard crawl arm!
        // Reaching arm extends far forward (+11.5), lifts over ground on swing, plants firmly on pull-back
        const reachX = 12.8 + armReach * 11.2 * crawlDir;
        const spreadY = side * (9.8 + Math.max(0, armReach) * 2.6);
        const handZ = (2.3 + armLift * 3.0) * size;
        hand = toWorld(reachX, spreadY, handZ);
        const elbowX = 6.8 + armReach * 6.0 * crawlDir;
        const elbowY = side * (14.4 + Math.max(0, -armReach) * 2.0);
        elbowPole = toWorld(elbowX, elbowY, (2.2 + armLift * 2.4) * size);
      } else if (isSupportArm && sideRoll > 0.35 && backRoll < 0.72 && (!twoHand || sideRoll > 0.65)) {
        // Side-prop support elbow planted firmly into the ground holding upper torso aloft!
        hand = toWorld(11.5, supportSide * 10.5, 2.3 * size);
        elbowPole = toWorld(5.8, supportSide * 13.5, 1.8 * size);
      } else if (ctx.isArmed) {
        // Armed aiming in prone (belly-down, side-prop, OR supine firing cleanly above/between raised knees)
        const baseReach = twoHand
          ? (right ? 13.0 : 21.5)
          : (ctx.pistol ? (right ? 17.5 : 13.5) : (right ? 20.0 : (dual ? 20.0 : 14.0)));
        const latOff = twoHand
          ? (right ? 2.4 : -1.4)
          : (right ? 3.8 * (1 - backRoll * 0.55) : (dual ? -4.8 : -7.5));
        const gripZ = (lerp(6.4, 12.0, backRoll) + sideRoll * 1.6 - (right ? 0 : 0.4)) * size + air;
        const aimBase = backRoll > 0.5 ? mix(chest, pelvis, 0.25) : mix(chest, head, 0.32);

        if (!right && !twoHand && !dual) {
          // Off-hand braces against the ground (or props the upper torso when supine)
          const braceX = 12.5 - backRoll * 5.0;
          const braceY = -10.5 * (1 - 2 * backRoll);
          hand = toWorld(braceX, braceY, (2.4 + backRoll * 2.6) * size);
          elbowPole = toWorld(6.2, -14.5 * (1 - 2 * backRoll), 2.1 * size);
        } else {
          const dist = Math.max(8, baseReach - recoilBack - backRoll * 1.5) * size;
          hand = {
            x: aimBase.x + aimDir.x * dist + aimRight.x * latOff * size,
            y: aimBase.y + aimDir.y * dist + aimRight.y * latOff * size,
            z: gripZ,
          };
          // Elbow drops toward ground to form authentic propped shooting triangle!
          const elbowZ = (lerp(2.2, 5.4, backRoll) + (side === -supportSide ? sideRoll * 2.8 : 0)) * size + air;
          elbowPole = {
            x: (shoulder.x + hand.x) * 0.5 + aimRight.x * side * 9.5 * size,
            y: (shoulder.y + hand.y) * 0.5 + aimRight.y * side * 9.5 * size,
            z: elbowZ,
          };
        }
      } else {
        // Unarmed prone idle: forearms propped cleanly in front of chest supporting chin/shoulders
        const idleHandX = 15.2 - backRoll * 5.5;
        const idleHandY = side * (6.8 - backRoll * 1.2);
        const idleHandZ = (2.4 + backRoll * 2.2) * size;
        hand = toWorld(idleHandX, idleHandY, idleHandZ);
        elbowPole = toWorld(8.8 - backRoll * 3.0, side * 13.0, 2.0 * size);
      }

      const elbow = solveTwoBoneIK(shoulder, hand, upperLen, foreLen, elbowPole);
      elbow.z = Math.max(2.0 * size + air, elbow.z);

      arms.push({
        side,
        shoulder,
        elbow,
        fist: hand,
        handDiameter: (isPlayerActor ? (ctx.isArmed ? 6.6 : 6.2) : (ctx.isArmed ? 7.0 : 6.4)) * size,
        foreWidth: (isPlayerActor ? R.foreW * 0.82 : R.foreW * 0.84) * size,
        widths: isPlayerActor
          ? [R.upperW * 0.83 * size, (R.upperW + R.foreW) * 0.415 * size, R.foreW * 0.82 * size]
          : [R.upperW * 0.94 * size, (R.upperW + R.foreW) * 0.47 * size, R.foreW * 0.84 * size],
      });
    }

    return {
      head,
      chest,
      pelvis,
      forward: { x: Math.cos(chestHeading), y: Math.sin(chestHeading), z: 0 },
      chestHeading,
      hipHeading,
      headHeading,
      bodyPitch: basePitch,
      spineRoll: totalSpineRoll,
      chestFlex,
      headFlex,
      chestBasis,
      hipBasis,
      headBasis,
      torsoDepth: bw * 0.40 * size,
      torsoWidth: bh * 0.45 * size,
      torsoLength: 10.8 * size,
      torsoProjectedLength: bw * 0.86 * size,
      torsoProjectedWidth: bh * 0.92 * size,
      headRadius: 5.55 * size,
      headProjectedDiameter: 11.1 * size,
      arms,
      legs,
      reworkedProne: true,
      diveActive: diving,
      diveAirborne: diveAir,
      sideRoll,
      backRoll,
      crawlMotion,
    };
  }

  // =========================================================================
  // 5. STANDING & TACTICAL CROUCH DEPTH REFINEMENT (FOR PLAYER)
  // =========================================================================

  /**
   * Independent 3-tier turning cascade + framerate-invariant stride clock:
   * - Head leads the turn directly toward aimAngle (snappy sightline)
   * - Torso trails head/aim with a nuanced spring ease & subtle hip unwind
   * - Hips trail independently along travel when moving, or hold planted inside
   *   a natural waist-twist deadzone and pivot smoothly around on larger turns.
   * - Stride clock advances strictly in real time (dt), so 60Hz/120Hz/144Hz
   *   displays all share the same calm, deliberate athletic leg cadence.
   */
  function updatePlayerTurningCascade(state, opts) {
    const aim = Number(opts.aimAngle) || 0;
    const targetHip = Number.isFinite(opts.targetHipAngle) ? opts.targetHipAngle : aim;
    const isMoving = !!opts.isMoving;
    const isAiming = !!opts.isAiming;
    const gait = clamp(opts.gait, 0, 1);
    const dtMs = clamp(Number(opts.elapsedMs) || 16.667, 0, 100);
    const dt = dtMs * 0.001;
    // Clamp per-frame stride dt to 50ms so software-WebGL stalls never jump legs
    const strideDt = Math.min(dt, 0.05);

    const s = state && Number.isFinite(state.torsoAngle)
      ? state
      : {
          headAngle: aim,
          torsoAngle: aim,
          hipAngle: targetHip,
          hipPivoting: false,
          stridePhase: Number(opts.initialCycle) || 0,
          strideMotion: isMoving ? 1 : 0,
          pivotPhase: 0,
          frame: -1,
        };

    if (!Number.isFinite(s.stridePhase)) s.stridePhase = Number(opts.initialCycle) || 0;
    if (!Number.isFinite(s.strideMotion)) s.strideMotion = isMoving ? 1 : 0;
    if (!Number.isFinite(s.pivotPhase)) s.pivotPhase = 0;

    if (Number.isFinite(opts.frame) && s.frame === opts.frame) return s;
    if (Number.isFinite(opts.frame)) s.frame = opts.frame;
    if (dt <= 0) return s;

    // 1. Head leads the turn (very quick sightline acquisition)
    const headAlpha = 1 - Math.exp(-dtMs / 30);
    s.headAngle = wrapAngle(s.headAngle + wrapAngle(aim - s.headAngle) * headAlpha);

    // 2. Hips trail independently with weighty, unhurried human inertia
    if (isMoving) {
      s.hipPivoting = false;
      const hipAlpha = 1 - Math.exp(-dtMs / 215);
      const rawStep = wrapAngle(targetHip - s.hipAngle) * hipAlpha;
      const maxStep = dt * 4.7;
      s.hipAngle = wrapAngle(s.hipAngle + clamp(rawStep, -maxStep, maxStep));
    } else {
      const hipError = wrapAngle(aim - s.hipAngle);
      const absErr = Math.abs(hipError);
      // Natural waist-twist deadzone (~27 deg): feet stay quietly planted for
      // small aim sweeps; past threshold hips glide smoothly around to square up.
      if (absErr > 0.47) s.hipPivoting = true;
      else if (absErr < 0.055) s.hipPivoting = false;

      if (s.hipPivoting) {
        const pivotAlpha = 1 - Math.exp(-dtMs / 185);
        const rawStep = hipError * pivotAlpha;
        const maxStep = dt * 3.9;
        const step = clamp(rawStep, -maxStep, maxStep);
        s.hipAngle = wrapAngle(s.hipAngle + step);
        s.pivotPhase += Math.abs(step) * 2.2;
      }
    }

    // Hard anatomical waist-twist clamp (+/- 97 deg) so hips never twist backwards
    const hipRel = wrapAngle(s.hipAngle - aim);
    if (Math.abs(hipRel) > Math.PI * 0.54) {
      s.hipAngle = wrapAngle(aim + Math.sign(hipRel) * Math.PI * 0.54);
    }

    // 3. Torso bridges head/aim and hips smoothly (lags slightly behind head, unwinds with hips)
    const hipPull = wrapAngle(s.hipAngle - aim) * (isAiming ? 0.13 : 0.25);
    const desiredTorso = wrapAngle(aim + hipPull);
    const torsoTau = isAiming ? 88 : 125;
    const torsoAlpha = 1 - Math.exp(-dtMs / torsoTau);
    const maxTorsoLag = isAiming ? 0.28 : 0.48;
    let nextTorso = wrapAngle(s.torsoAngle + wrapAngle(desiredTorso - s.torsoAngle) * torsoAlpha);
    const torsoRel = wrapAngle(nextTorso - aim);
    if (Math.abs(torsoRel) > maxTorsoLag) {
      nextTorso = wrapAngle(aim + Math.sign(torsoRel) * maxTorsoLag);
    }
    s.torsoAngle = nextTorso;

    // 4. Time-normalized smooth stride clock (calm athletic cadence across all Hz)
    // Walk ~1.02 cyc/s -> full sprint ~1.68 cyc/s (~0.60s per full left-right-left cycle)
    const motionTau = isMoving ? 105 : 155;
    const motionAlpha = 1 - Math.exp(-dtMs / motionTau);
    s.strideMotion = clamp(s.strideMotion + ((isMoving ? 1 : 0) - s.strideMotion) * motionAlpha, 0, 1);
    if (s.strideMotion < 0.002) s.strideMotion = 0;

    if (s.strideMotion > 0.002) {
      const cyclesPerSec = lerp(1.02, 1.68, Math.pow(gait, 0.85));
      const rateScale = isMoving ? 1 : Math.max(0.25, s.strideMotion);
      s.stridePhase += cyclesPerSec * TAU * strideDt * rateScale;
    }

    return s;
  }

  /**
   * Persistent world-space 3D Foot IK solver for standing player locomotion:
   * - Locks supporting stance feet to world-space ground contacts (zero skating)
   * - Smooth quintic swing recovery arcs with prompt rear heel lift
   * - Grounded alternating step-pivots during large stationary turns
   * - Queries real terrain height & toe-to-heel slope for surface-conforming boots
   * - Keeps stride lanes strictly inline with hip sockets (zero crab splay)
   */
  // TERRAIN IK. How far a boot's ground may stand from the body's, and from
  // the other boot's, in figure units at size 1 (about half a leg each).
  const FOOT_GROUND_MAX = 7.0;
  const FOOT_GROUND_SPREAD = 8.0;

  function updatePlayerFootIK(state, opts = {}) {
    const actorX = Number(opts.actorX) || 0;
    const actorY = Number(opts.actorY) || 0;
    const scale = Number(opts.scale) > 0.05 ? Number(opts.scale) : 1;
    const bh = Number(opts.bodyH) || 27;
    const size = clamp(bh / 27, 0.86, 1.18);
    const hipAngle = Number(opts.hipAngle) || 0;
    const phase = Number(opts.stridePhase) || 0;
    const motion = clamp(opts.strideMotion, 0, 1);
    const gait = clamp(opts.gait, 0, 1);
    const isMoving = !!opts.isMoving;
    const hipPivoting = !!opts.hipPivoting;
    const rear = clamp(opts.rear, 0, 1);
    const dtMs = clamp(Number(opts.elapsedMs) || 16.667, 0, 100);
    const frame = Number.isFinite(opts.frame) ? opts.frame : -1;
    const groundHeightFn = typeof opts.groundHeightFn === 'function' ? opts.groundHeightFn : null;

    const axes = axialPostureFrame(hipAngle, 0, 0, 0);
    const thigh = (7.9 + 2.9 * motion) * size;
    const shin = (7.7 + 2.7 * motion) * size;
    const maxPlantHoriz = (thigh + shin) * 0.90;
    const laneHalf = 4.55 * size;

    const rawTx = Number.isFinite(opts.travelX) ? opts.travelX : axes.x.x;
    const rawTy = Number.isFinite(opts.travelY) ? opts.travelY : axes.x.y;
    const rawFwd = axes.x.x * rawTx + axes.x.y * rawTy;
    const rawLat = axes.y.x * rawTx + axes.y.y * rawTy;
    const tMag = Math.hypot(rawFwd, rawLat);
    const dirFwd = tMag > 0.08 ? rawFwd / tMag : (rear > 0.5 ? -1 : 1);
    const dirLat = tMag > 0.08 ? rawLat / tMag : 0;

    const toWorldXY = (fore, lat) => ({
      wx: actorX + scale * (axes.x.x * fore + axes.y.x * lat),
      wy: actorY + scale * (axes.x.y * fore + axes.y.y * lat),
    });

    const clampLaneLat = (side, lat) => {
      const minLat = 3.1 * size;
      const maxLat = 5.45 * size;
      return side > 0 ? clamp(lat, minLat, maxLat) : clamp(lat, -maxLat, -minLat);
    };

    const baseElev = groundHeightFn ? (Number(groundHeightFn(actorX, actorY)) || 0) : 0;
    const sampleSurface = (wx, wy, heading) => {
      if (!groundHeightFn) return { groundDz: 0, groundPitch: 0 };
      const at = (x, y, fallback) => { const v = Number(groundHeightFn(x, y)); return Number.isFinite(v) ? v : fallback; };
      const e0 = at(wx, wy, baseElev);
      // The ground under the boot against the ground under the body, all of
      // it, in the figure's own units (world over its render scale).
      const groundDz = clamp((e0 - baseElev) / scale, -FOOT_GROUND_MAX * size, FOOT_GROUND_MAX * size);
      const step = 3.5 * scale;
      const ch = Math.cos(heading), sh = Math.sin(heading);
      const eToe = at(wx + ch * step, wy + sh * step, e0);
      const eHeel = at(wx - ch * step, wy - sh * step, e0);
      // The sole along the slope: positive boot pitch tilts the toe down, so
      // uphill (eToe > eHeel) lifts it (negative pitch).
      const groundPitch = clamp(-Math.atan2((eToe - eHeel) / scale, 2 * 3.5), -0.45, 0.45);
      return { groundDz, groundPitch };
    };

    const prevActorX = state ? (Number(state.actorX) || actorX) : actorX;
    const prevActorY = state ? (Number(state.actorY) || actorY) : actorY;
    const jumped = !state || !Array.isArray(state.feet) || state.feet.length !== 2 ||
      (frame >= 0 && state.frame >= 0 && (frame - state.frame > 4 || frame < state.frame)) ||
      Math.hypot(actorX - prevActorX, actorY - prevActorY) > 55 * scale;

    const s = jumped ? { feet: [null, null], frame: -1, actorX, actorY, scale, vSmooth: 0, pelvisZ: null } : state;
    if (frame >= 0 && s.frame === frame) {
      // Same-frame secondary call (e.g. post-collision finally): keep actor origin fresh without double-stepping time
      const corrX = actorX - s.actorX;
      const corrY = actorY - s.actorY;
      if (Math.abs(corrX) > 1e-4 || Math.abs(corrY) > 1e-4) {
        s.actorX = actorX;
        s.actorY = actorY;
        s.scale = scale;
        if (motion >= 0.04 || isMoving) {
          for (let i = 0; i < 2; i++) {
            if (s.feet[i] && !s.feet[i].planted) {
              s.feet[i].wx += corrX;
              s.feet[i].wy += corrY;
            }
          }
        }
      }
      return s;
    }

    const actorDx = jumped ? 0 : (actorX - prevActorX);
    const actorDy = jumped ? 0 : (actorY - prevActorY);
    const dtSec = dtMs * 0.001;
    const instSpeed = dtSec > 1e-4 ? Math.hypot(actorDx, actorDy) / (scale * dtSec) : 0;
    const speedAlpha = jumped ? 1 : (1 - Math.exp(-dtMs / 55));
    s.vSmooth = (Number.isFinite(s.vSmooth) ? s.vSmooth : instSpeed) + (instSpeed - (Number.isFinite(s.vSmooth) ? s.vSmooth : instSpeed)) * speedAlpha;

    s.frame = frame;
    s.actorX = actorX;
    s.actorY = actorY;
    s.scale = scale;
    s.lastDtMs = dtMs;

    const baseReach = (8.4 + 10.6 * gait) * motion * size;
    const effReach = baseReach * lerp(1.0, 0.80, rear);
    const centerFore = lerp(1.2, lerp(2.2, -3.2, rear), motion) * size;

    // Velocity-matched continuous ground-lock ratio (eliminates stance tether ratcheting & shadow stutter):
    // At walk/jog speeds, lockRatio = 1 (true zero-slip world lock).
    // At fast sprint speeds where travel exceeds 2*reach per stance, carry glides smoothly every frame.
    const omega = 2 * Math.PI * (1.02 + 0.66 * gait);
    const stanceDurSec = Math.PI / Math.max(2.5, omega);
    const strideSpan = Math.max(4 * size, 2 * effReach);
    const estStanceTravel = s.vSmooth * stanceDurSec;
    const lockRatio = clamp(strideSpan / Math.max(1e-3, estStanceTravel), 0, 1);

    // Initialize feet cleanly under hips on first tick or teleport
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      if (!s.feet[i]) {
        const rest = toWorldXY(1.2 * size + side * 0.85 * size, side * laneHalf);
        const h = hipAngle + side * 0.03;
        const surf = sampleSurface(rest.wx, rest.wy, h);
        s.feet[i] = {
          wx: rest.wx, wy: rest.wy,
          fromWX: rest.wx, fromWY: rest.wy,
          toWX: rest.wx, toWY: rest.wy,
          planted: true,
          wasInSwing: false,
          swingU: 0,
          lift: 0,
          pivotStepping: false,
          pivotT: 0,
          plantHeading: h,
          groundDz: surf.groundDz,
          groundPitch: surf.groundPitch,
        };
      }
    }

    const stationary = motion < 0.04 && !isMoving;
    const liftAlpha = jumped ? 1 : (1 - Math.exp(-dtMs / 14));
    const surfAlpha = jumped ? 1 : (1 - Math.exp(-dtMs / 35));

    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      const foot = s.feet[i];
      const other = s.feet[1 - i];
      const legPhase = phase + (i ? Math.PI : 0);
      const swingSin = Math.sin(legPhase); // +1 front of travel, -1 back of travel
      const swingVel = Math.cos(legPhase); // > 0 swing recovery, <= 0 grounded stance
      const targetHeading = hipAngle + side * 0.03;

      const restFore = 1.2 * size + side * 0.85 * size;
      const restLat = side * laneHalf;
      const restW = toWorldXY(restFore, restLat);

      let targetLift = 0;

      if (stationary) {
        // Stationary Foot IK: keep both feet 100% world-locked inside deadzone;
        // execute smooth C2 quintic alternating grounded pivot-steps when hips turn past threshold.
        foot.wasInSwing = false;
        const err = Math.hypot((restW.wx - foot.wx) / scale, (restW.wy - foot.wy) / scale);
        if (foot.pivotStepping) {
          foot.pivotT = clamp(foot.pivotT + dtMs / 175, 0, 1);
          const q = foot.pivotT * foot.pivotT * foot.pivotT * (foot.pivotT * (foot.pivotT * 6 - 15) + 10);
          foot.wx = lerp(foot.fromWX, restW.wx, q);
          foot.wy = lerp(foot.fromWY, restW.wy, q);
          targetLift = Math.sin(Math.PI * foot.pivotT) * 2.1 * size;
          foot.plantHeading = wrapAngle(foot.plantHeading + wrapAngle(targetHeading - foot.plantHeading) * Math.min(1, q * 1.15));
          foot.planted = false;
          foot.swingU = foot.pivotT;
          if (foot.pivotT >= 0.999) {
            foot.pivotStepping = false;
            foot.planted = true;
            targetLift = 0;
            foot.swingU = 0;
            foot.plantHeading = targetHeading;
          }
        } else if ((hipPivoting && err > 2.8 * size && other.planted) || err > 7.5 * size) {
          foot.pivotStepping = true;
          foot.pivotT = 0;
          foot.fromWX = foot.wx;
          foot.fromWY = foot.wy;
          foot.planted = false;
        } else {
          // Smoothly settle any leftover running stride into a locked resting plant
          const settleAlpha = 1 - Math.exp(-dtMs / 110);
          if (err > 0.20 * size && !foot.planted) {
            foot.wx += (restW.wx - foot.wx) * settleAlpha;
            foot.wy += (restW.wy - foot.wy) * settleAlpha;
          }
          targetLift = 0;
          foot.planted = true;
          foot.swingU = 0;
          if (Math.abs(wrapAngle(targetHeading - foot.plantHeading)) > 0.36) {
            foot.plantHeading = wrapAngle(foot.plantHeading + wrapAngle(targetHeading - foot.plantHeading) * settleAlpha);
          }
        }
      } else {
        // C2-Continuous Locomotion Foot IK:
        // - Airborne swing interpolates smoothly in the runner's moving hip frame (zero drag/whip-snap!)
        // - Grounded stance anchors in world space with velocity-matched smooth ground flow (zero ratcheting!)
        foot.pivotStepping = false;
        const inSwing = swingVel > 0;

        const idealFore = centerFore + dirFwd * swingSin * effReach;
        const idealLat = clampLaneLat(side, side * laneHalf + dirLat * swingSin * effReach * 0.50);
        const idealW = toWorldXY(idealFore, idealLat);

        if (inSwing) {
          if (!foot.wasInSwing) {
            // Capture exact local offset at liftoff for zero-jump continuity into airborne swing
            const relX = (foot.wx - actorX) / scale;
            const relY = (foot.wy - actorY) / scale;
            foot.fromFore = clamp(axes.x.x * relX + axes.x.y * relY, -maxPlantHoriz, maxPlantHoriz);
            foot.fromLat = clampLaneLat(side, axes.y.x * relX + axes.y.y * relY);
            foot.fromWX = foot.wx;
            foot.fromWY = foot.wy;
            foot.wasInSwing = true;
          }
          foot.planted = false;
          // u = 0.5 + 0.5*sin(legPhase) is already C-infinity ease-in-out (zero velocity at liftoff & touchdown)
          // and matches stance velocity cleanly without a mid-swing whip spike.
          const u = clamp(0.5 + 0.5 * swingSin, 0, 1);
          const touchFore = centerFore + dirFwd * effReach;
          const touchLat = clampLaneLat(side, side * laneHalf + dirLat * effReach * 0.50);
          const curFore = lerp(Number.isFinite(foot.fromFore) ? foot.fromFore : idealFore, touchFore, u);
          const curLat = lerp(Number.isFinite(foot.fromLat) ? foot.fromLat : idealLat, touchLat, u);
          const swingW = toWorldXY(curFore, curLat);
          foot.wx = swingW.wx;
          foot.wy = swingW.wy;
          // Asymmetric running swing lift: prompt rear heel-tuck clearance, clean front descent
          const arc = Math.sin(Math.PI * u);
          const rearBias = Math.pow(1 - u * 0.22, 0.75);
          targetLift = (2.4 + 3.0 * gait) * motion * arc * arc * rearBias * size;
          foot.swingU = u;
          const hAlpha = 1 - Math.exp(-dtMs / 85);
          foot.plantHeading = wrapAngle(foot.plantHeading + wrapAngle(targetHeading - foot.plantHeading) * hAlpha);
        } else {
          // Planted Stance: zero touchdown snap; smooth velocity-matched ground tracking!
          if (foot.wasInSwing) {
            foot.wasInSwing = false;
            foot.plantHeading = targetHeading;
          }
          foot.planted = true;
          // At walk speeds (lockRatio = 1): zero carry, foot stays world-locked!
          // At sprint speeds (lockRatio < 1): smooth constant ground-flow carry with zero ratcheting.
          const carry = 1 - lockRatio;
          foot.wx += actorDx * carry;
          foot.wy += actorDy * carry;
          // Smooth critically damped lane & phase alignment (stronger at fast sprint, gentle at walk)
          const alignTau = lerp(55, 220, lockRatio);
          const alignAlpha = 1 - Math.exp(-dtMs / alignTau);
          foot.wx += (idealW.wx - foot.wx) * alignAlpha;
          foot.wy += (idealW.wy - foot.wy) * alignAlpha;
          // Smooth late-stance toe-off ankle rise (C1 at threshold)
          const toeOff = clamp((-swingSin - 0.52) / 0.48, 0, 1);
          targetLift = toeOff * toeOff * (1.0 + 0.9 * gait) * motion * size;
          foot.swingU = 0;
        }
      }

      // Critically damp lift & terrain sampling for stutter-free legs and 3D shadows
      foot.lift = (Number.isFinite(foot.lift) ? foot.lift : targetLift) + (targetLift - (Number.isFinite(foot.lift) ? foot.lift : targetLift)) * liftAlpha;
      if (foot.lift < 0.03 && targetLift === 0) foot.lift = 0;

      const surf = sampleSurface(foot.wx, foot.wy, foot.plantHeading);
      foot.groundDz = (Number.isFinite(foot.groundDz) ? foot.groundDz : surf.groundDz) + (surf.groundDz - (Number.isFinite(foot.groundDz) ? foot.groundDz : surf.groundDz)) * surfAlpha;
      foot.groundPitch = (Number.isFinite(foot.groundPitch) ? foot.groundPitch : surf.groundPitch) + (surf.groundPitch - (Number.isFinite(foot.groundPitch) ? foot.groundPitch : surf.groundPitch)) * surfAlpha;
    }

    return s;
  }

  /**
   * 3D Standing Player Leg & Foot IK Solver:
   * - Consumes world-space Foot IK contacts (grounded plant, quintic swing, terrain slope)
   * - Dynamic pelvis-drop IK keeps supporting feet solidly planted without overextension
   * - Pure anatomical 1-DOF sagittal knee hinge IK (cross(axis, hingeRight)):
   *   eliminates outward/crab-like knee flare completely, especially on rear leg projection!
   * - Inline hip-width stride lanes and surface-aligned heel-to-toe boot roll IK
   */
  function solvePlayerStandingLegs(c, p, opts = {}) {
    if (!c || !p) return p;
    const bh = Number(c.bodyH) || 27;
    const size = clamp(bh / 27, 0.86, 1.18);
    const motion = clamp(opts.motion, 0, 1);
    const gait = clamp(Number.isFinite(opts.gait) ? opts.gait : c.gait, 0, 1);
    const phase = Number(opts.cycle) || 0;
    const air = Number(opts.air) || 0;
    const hipHeading = Number.isFinite(p.hipHeading) ? p.hipHeading : (Number(c.aimAngle) || 0);
    const hipPivoting = !!opts.hipPivoting && motion < 0.08;
    const pivotPhase = Number(opts.pivotPhase) || 0;
    const footIK = opts.footIK && Array.isArray(opts.footIK.feet) && opts.footIK.feet.length === 2
      ? opts.footIK : null;

    const axes = axialPostureFrame(hipHeading, 0, 0, 0);
    const thigh = (7.9 + 2.9 * motion) * size;
    const shin = (7.7 + 2.7 * motion) * size;
    const legMax = (thigh + shin) * 0.985;
    const hipWidth = bh * 0.165;
    const laneHalf = 4.55 * size;

    // Smoothed world travel direction projected into the hip frame + rear backstep blend
    const lower = opts.lower || null;
    const rearPose = opts.rear || null;
    const rear = rearPose ? clamp(rearPose.blend, 0, 1) : (lower ? clamp(lower.backward, 0, 1) : 0);
    const worldTx = lower && Number.isFinite(lower.travelX)
      ? lower.travelX
      : Math.cos(Number.isFinite(c.moveAngle) ? c.moveAngle : hipHeading);
    const worldTy = lower && Number.isFinite(lower.travelY)
      ? lower.travelY
      : Math.sin(Number.isFinite(c.moveAngle) ? c.moveAngle : hipHeading);

    const rawFwd = axes.x.x * worldTx + axes.x.y * worldTy;
    const rawLat = axes.y.x * worldTx + axes.y.y * worldTy;
    const tMag = Math.hypot(rawFwd, rawLat);
    const dirFwd = tMag > 0.08 ? rawFwd / tMag : (rear > 0.5 ? -1 : 1);
    const dirLat = tMag > 0.08 ? rawLat / tMag : 0;

    // Step 1: Resolve both feet's 3D IK ankle targets (world-locked Foot IK or analytic fallback)
    const baseReach = (8.4 + 10.6 * gait) * motion * size;
    const effReach = baseReach * lerp(1.0, 0.80, rear);
    const centerFore = lerp(1.2, lerp(2.2, -3.2, rear), motion) * size;
    const targets = [];

    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      const legPhase = phase + (i ? Math.PI : 0);
      const swingSin = Math.sin(legPhase);
      const swingVel = Math.cos(legPhase);
      const recover = Math.max(0, swingVel);
      const liftCurve = recover * recover;

      let fore, lat, lift, planted, bootHeading, groundDz, groundPitch, swingU;
      if (footIK) {
        const fk = footIK.feet[i];
        const sc = footIK.scale > 0.05 ? footIK.scale : 1;
        const relX = (fk.wx - (Number(c.x) || 0)) / sc;
        const relY = (fk.wy - (Number(c.y) || 0)) / sc;
        fore = axes.x.x * relX + axes.x.y * relY;
        lat = axes.y.x * relX + axes.y.y * relY;
        lift = Math.max(0, Number(fk.lift) || 0);
        planted = !!fk.planted;
        bootHeading = Number.isFinite(fk.plantHeading) ? fk.plantHeading : hipHeading + side * 0.03;
        groundDz = Number(fk.groundDz) || 0;
        groundPitch = Number(fk.groundPitch) || 0;
        swingU = clamp(fk.swingU, 0, 1);
      } else {
        const along = swingSin * effReach;
        const idleStagger = (1 - motion) * side * 0.85 * size;
        const swingLift = (2.4 + 3.0 * gait) * motion * liftCurve * size;
        const toeOff = swingVel <= 0 ? clamp((-swingSin - 0.52) / 0.48, 0, 1) : 0;
        const toeLift = toeOff * toeOff * (1.2 + 1.0 * gait) * motion * size;
        const pivotLift = hipPivoting ? Math.max(0, Math.sin(pivotPhase + (i ? Math.PI : 0))) * 1.15 * size : 0;
        fore = centerFore + idleStagger + dirFwd * along;
        lat = side * laneHalf + dirLat * along * 0.50;
        lift = swingLift + toeLift + pivotLift;
        planted = motion < 0.04 || swingVel <= 0;
        bootHeading = hipHeading + side * 0.03;
        groundDz = 0;
        groundPitch = 0;
        swingU = planted ? 0 : clamp(0.5 + 0.5 * swingSin, 0, 1);
      }

      // Enforce tight inline stride lane (prevents midline crossing AND eliminates crab splay even during turns!)
      const minLat = 3.0 * size;
      const maxLat = 5.45 * size;
      lat = side > 0 ? clamp(lat, minLat, maxLat) : clamp(lat, -maxLat, -minLat);

      targets.push({
        side, fore, lat, lift, planted, bootHeading, groundDz, groundPitch,
        swingSin, swingVel, recover, liftCurve, swingU,
        ankleZ: air + 1.5 * size + groundDz + lift,
      });
    }

    // Step 1b (TERRAIN IK): the ground under each boot against the lower
    // boot's. That leg stands as it would on flat ground; the higher one folds
    // up to its own step. On flat ground both are zero and nothing changes.
    const lowGround = Math.min(targets[0].groundDz, targets[1].groundDz);
    for (const t of targets) {
      t.groundRel = Math.min(FOOT_GROUND_SPREAD * size, t.groundDz - lowGround);
      t.ankleZ = air + 1.5 * size + t.groundRel + t.lift;
    }

    // Step 2: C-infinity Smooth Pelvis-Drop IK — gently lowers hips over grounded feet
    // without any square-root vertical cliff or shadow-stuttering jumps.
    const strideSpread = Math.abs(Math.sin(phase));
    const minGroundDz = 0;   // the boots' ground is relative to the lower boot (Step 1b)
    const baseHipZ = (15.2 - 1.5 * gait * motion) * size + minGroundDz;
    const hipDip = strideSpread * (1.15 + 0.65 * gait) * motion * size;
    let targetPelvisZ = baseHipZ - hipDip + air;

    const supportCap = (thigh + shin) * 0.965;
    const softPadSq = (8.2 * size) * (8.2 * size);
    for (const t of targets) {
      const supportW = clamp(1 - t.lift / (2.6 * size), 0, 1);
      if (supportW <= 0.001) continue;
      const dHoriz = Math.hypot(t.fore, t.lat - t.side * hipWidth);
      // Bounded smooth reach drop: derivative stays finite everywhere (no vertical cliff as dHoriz -> supportCap)
      const ratio = clamp(dHoriz / Math.max(1e-3, supportCap), 0, 1.15);
      const remSq = Math.max(0, supportCap * supportCap * (1 - ratio * ratio * 0.86));
      const reqZ = t.ankleZ + Math.sqrt(remSq + softPadSq) * 0.86;
      const blendedReqZ = lerp(targetPelvisZ, reqZ, supportW * 0.85);
      if (blendedReqZ < targetPelvisZ) targetPelvisZ = blendedReqZ;
    }
    targetPelvisZ = Math.max(9.8 * size + minGroundDz + air, Math.min(16.0 * size + air, targetPelvisZ));
    let pelvisZ = targetPelvisZ;
    if (footIK) {
      const pAlpha = 1 - Math.exp(-(Number(footIK.lastDtMs) || 16.667) / 62);
      if (Number.isFinite(footIK.pelvisZ) && Math.abs(footIK.pelvisZ - targetPelvisZ) < 6 * size) {
        pelvisZ = footIK.pelvisZ + (targetPelvisZ - footIK.pelvisZ) * pAlpha;
      }
      footIK.pelvisZ = pelvisZ;
    }
    p.pelvis = pt(0, 0, pelvisZ);
    p.articulatedStanding = true;

    // Step 3: Solve pure anatomical 1-DOF sagittal knee hinge IK + boot orientation IK
    p.legs = [];
    for (let i = 0; i < 2; i++) {
      const t = targets[i];
      const side = t.side;
      const hip = add(p.pelvis, mul(axes.y, side * hipWidth));

      let fore = t.fore;
      let lat = t.lat;
      let ankleZ = t.ankleZ;

      // Keep ankle strictly within physical two-bone reach while preserving ground contact Z
      const dz = ankleZ - hip.z;
      const maxHoriz = Math.sqrt(Math.max(0.25, legMax * legMax - dz * dz));
      const relLat = lat - side * hipWidth;
      const rHoriz = Math.hypot(fore, relLat);
      if (rHoriz > maxHoriz && rHoriz > 1e-4) {
        const s = maxHoriz / rHoriz;
        fore *= s;
        lat = side * hipWidth + relLat * s;
      }

      const ankle = add(
        pt(p.pelvis.x, p.pelvis.y, ankleZ),
        add(mul(axes.x, fore), mul(axes.y, lat))
      );

      // EXACT ANATOMICAL SAGITTAL KNEE HINGE IK:
      // A human knee bends strictly perpendicular to BOTH the hip->ankle axis AND the hip's
      // lateral hinge axis (axes.y). Using cross(axis, axes.y) mathematically guarantees the
      // knee points straight forward at EVERY stride angle (front, mid, rear, backpedal) with
      // ZERO outward crab-leg flare!
      const axis = norm(sub(ankle, hip), pt(0, 0, -1));
      // Subtle hinge alignment when strafing laterally (capped tightly so knees never splay wide)
      const hingeAxis = axes.y;
      let sagittalFwd = norm(cross(axis, hingeAxis), axes.x);
      // Guarantee forward sagittal sense (+axes.x)
      if (dot(sagittalFwd, axes.x) < 0) {
        sagittalFwd = mul(sagittalFwd, -1);
      }
      // Zero outward splay on rear projection (fore <= 0); microscopic natural track (< 1.5 deg) on front
      const microOut = fore > 2 * size ? 0.025 * side : 0;
      const bendDir = norm(add(sagittalFwd, mul(hingeAxis, microOut)), axes.x);

      // Build knee pole directly along the exact orthogonal sagittal bend normal
      const midPoint = mix(hip, ankle, 0.5);
      const pole = add(midPoint, mul(bendDir, thigh));
      const knee = solveTwoBoneIK(hip, ankle, thigh, shin, pole);

      // Ground-clearance & athletic hip-ceiling guard: keep rear knee above ground and front recovery knee below torso
      const minKneeZ = air + 2.0 * size + t.groundRel;
      const maxKneeZ = pelvisZ + 0.6 * size;
      if (knee.z < minKneeZ) {
        knee.z = minKneeZ;
      } else if (knee.z > maxKneeZ) {
        knee.z = maxKneeZ;
      }

      // Heel-to-toe Foot Roll IK + Terrain Slope Pitch:
      // +pitch tilts toe down (rear push-off / lift-off), -pitch lifts toe up (front heel-strike / uphill)
      const rearTrail = clamp(-fore / Math.max(4 * size, effReach || 10 * size), 0, 1);
      const frontLead = clamp(fore / Math.max(4 * size, effReach || 10 * size), 0, 1);
      const stanceRoll = t.planted
        ? (0.30 * gait + 0.10) * motion * Math.pow(rearTrail, 1.35) * lerp(1, 0.55, rear)
        : 0;
      const swingRoll = !t.planted
        ? ((0.28 * (1 - t.swingU) - 0.22 * frontLead * t.swingU) * Math.sin(Math.PI * t.swingU) * motion)
        : 0;
      const bootPitch = clamp(t.groundPitch + stanceRoll + swingRoll, -0.38, 0.48);

      p.legs.push({
        hip,
        knee,
        ankle,
        heading: t.bootHeading,
        pitch: bootPitch,
        planted: t.planted,
        kneeForward: bendDir,
      });
    }

    return p;
  }

  /**
   * Refines player standing & crouch posture for unmistakable 3D depth:
   * - Standing: proper vertical torso stack on articulated 3D legs, preserving
   *   natural planted-leg hip bob, independent head/torso/hip trailing, and
   *   slightly skinnier player arms while keeping original body proportions.
   * - Tactical Crouch: asymmetric kneeling/low-ready crouch (front knee high,
   *   rear knee low, torso pitched forward ~21 deg, head pitched level to aim).
   */
  function refinePlayerVerticalPose(c, p, opts) {
    if (!c || !c.isPlayer || !p) return;
    const bh = Number(c.bodyH) || 27;
    const size = clamp(bh / 27, 0.86, 1.18);
    const frame = Number(opts.frame) || 0;
    const motion = clamp(opts.motion, 0, 1);
    const gaitSpeed = clamp(c.gait, 0, 1);
    const air = Number(opts.air) || 0;
    const crouch = clamp(opts.crouch, 0, 1);
    const floor = clamp(opts.floor, 0, 1);
    const cycle = Number(opts.cycle) || 0;
    const chestHeading = Number.isFinite(p.chestHeading) ? p.chestHeading : Number(c.aimAngle) || 0;
    const headHeading = Number.isFinite(p.headHeading) ? p.headHeading : (Number.isFinite(c.aimAngle) ? c.aimAngle : chestHeading);
    const hipHeading = Number.isFinite(p.hipHeading) ? p.hipHeading : chestHeading;
    const R = opts.R || { upper: 11.4, fore: 10.1, upperW: 8.4, foreW: 6.72, thighW: 9.6, shinW: 7.36, hand: 6.8 };

    if (floor > 0.02) return; // Handled by solvePronePose

    const breathe = (1 - motion) * Math.sin(frame * 0.055) * 0.35 * size;

    // Keep original shoulder/torso/leg proportions; only make arms slightly skinnier!
    const applySlightlySkinnierArms = () => {
      const upperW = R.upperW * 0.83 * size;
      const elbowW = (R.upperW + R.foreW) * 0.415 * size;
      const foreW = R.foreW * 0.82 * size;
      if (p.arms && p.arms.length) {
        for (const arm of p.arms) {
          arm.widths = [upperW, elbowW, foreW];
          arm.foreWidth = foreW;
          arm.handDiameter = (c.isArmed ? 6.8 : 6.3) * size;
        }
      }
    };

    if (crouch > 0.04) {
      // Tactical asymmetric low-ready crouch
      const leanPitch = 0.36 * crouch + 0.10 * motion * crouch;
      const crouchRoll = Math.sin(cycle) * 0.08 * motion * crouch;
      p.bodyPitch = leanPitch;
      p.spineRoll = crouchRoll;
      p.chestFlex = 0;
      p.headFlex = -leanPitch * 0.65; // head stays level looking forward!

      p.pelvis.z = lerp(p.pelvis.z, 9.2 * size + air, crouch);
      p.chest.z = lerp(p.chest.z, 15.8 * size + air + breathe, crouch);
      p.head.z = lerp(p.head.z, 23.2 * size + air + breathe * 0.7, crouch);
      p.torsoLength = lerp(p.torsoLength || 6.2 * size, 5.8 * size, crouch);

      p.chestBasis = axialPostureFrame(chestHeading, leanPitch, crouchRoll, 0);
      p.hipBasis = axialPostureFrame(hipHeading, leanPitch * 0.45, crouchRoll * 0.5, 0);
      p.headBasis = axialPostureFrame(headHeading, leanPitch * 0.30, crouchRoll * 0.25, 0);

      // Give crouched legs distinct 3D kneeling depth (front knee high, rear knee dropped lower)
      if (p.legs && p.legs.length === 2) {
        const axes = axialPostureFrame(hipHeading, 0, 0, 0);
        for (let i = 0; i < 2; i++) {
          const leg = p.legs[i];
          const side = i ? 1 : -1;
          const stepLift = leg.step ? clamp(leg.step.lift, 0, 1) : 0;
          const front = i === 0; // lead left foot braced forward, rear right knee tucked lower
          const targetKneeZ = (front ? 7.6 : 4.2) * size + stepLift * 2.6 * size + air;
          const targetAnkleZ = (1.55 + stepLift * 2.4) * size + air;
          leg.knee.z = lerp(leg.knee.z, targetKneeZ, crouch);
          leg.ankle.z = lerp(leg.ankle.z, targetAnkleZ, crouch);
          leg.pitch = (front ? 0.05 : -0.42) * crouch + stepLift * 0.5;
          leg.roll = 0;
          if (motion < 0.15) {
            const kShift = (front ? 2.4 : -2.6) * crouch * size;
            leg.knee.x += axes.x.x * kShift;
            leg.knee.y += axes.x.y * kShift;
          }
          leg.hip = add(p.pelvis, mul(axes.y, side * bh * 0.18));
        }
      }
      applySlightlySkinnierArms();
      return;
    }

    // Standing articulated player refinement (original torso/shoulder/leg proportions)
    if (p.articulatedStanding) {
      // Preserve Foot IK pelvis-drop compensation from solvePlayerStandingLegs when valid
      const baseHipZ = (15.2 - 1.6 * gaitSpeed * motion) * size + air;
      const hipZ = Number.isFinite(p.pelvis.z) && p.pelvis.z > 7.5 * size
        ? clamp(p.pelvis.z, 8.8 * size + air, 16.8 * size + air)
        : baseHipZ;
      const chestZ = hipZ + 6.4 * size + breathe;
      const headZ = chestZ + 9.0 * size + breathe * 0.7;

      const sprintPitch = 0.04 + 0.14 * gaitSpeed * motion;
      const strideRoll = Math.sin(cycle) * 0.055 * motion;
      const fwdDir = { x: Math.cos(chestHeading), y: Math.sin(chestHeading), z: 0 };

      p.pelvis.z = hipZ;
      p.chest.z = chestZ;
      p.chest.x += fwdDir.x * (sprintPitch * 3.5 * size);
      p.chest.y += fwdDir.y * (sprintPitch * 3.5 * size);
      p.head.z = headZ;
      p.head.x += fwdDir.x * (sprintPitch * 4.8 * size);
      p.head.y += fwdDir.y * (sprintPitch * 4.8 * size);
      p.torsoLength = 6.1 * size;

      // Independent 3-tier orientations: head leads -> torso follows -> hips trail
      p.bodyPitch = sprintPitch;
      p.spineRoll = strideRoll;
      p.chestBasis = axialPostureFrame(chestHeading, sprintPitch, strideRoll, 0);
      p.hipBasis = axialPostureFrame(hipHeading, sprintPitch * 0.30, -strideRoll * 0.55, 0);
      p.headBasis = axialPostureFrame(headHeading, sprintPitch * 0.20, strideRoll * 0.20, 0);

      // Align arms with leaning chest/shoulders and subtle running stride bounce (carries into held weapons)
      if (p.arms && p.arms.length) {
        const dzShoulder = (chestZ + 3.8 * size) - (17 + 7 + air);
        const dzHand = (chestZ + 2.0 * size) - (24 + air);
        const leanCarry = sprintPitch * 3.0 * size;
        const armBounceZ = Math.abs(Math.sin(cycle)) * 0.65 * motion * size;
        for (const arm of p.arms) {
          const sideSign = arm.side || 1;
          const sideRollZ = -sideSign * strideRoll * 4.5 * size;
          if (arm.shoulder) {
            arm.shoulder.x += fwdDir.x * leanCarry;
            arm.shoulder.y += fwdDir.y * leanCarry;
            arm.shoulder.z += dzShoulder + sideRollZ;
          }
          if (arm.elbow) {
            arm.elbow.x += fwdDir.x * (leanCarry * 0.82);
            arm.elbow.y += fwdDir.y * (leanCarry * 0.82);
            arm.elbow.z += (dzShoulder + dzHand) * 0.5 + armBounceZ * 0.65 + sideRollZ * 0.6;
          }
          if (arm.fist) {
            arm.fist.x += fwdDir.x * (leanCarry * 0.65);
            arm.fist.y += fwdDir.y * (leanCarry * 0.65);
            arm.fist.z += dzHand + armBounceZ + sideRollZ * 0.35;
          }
        }
      }
    }
    applySlightlySkinnierArms();
  }

  // =========================================================================
  // 6. LAYERED PLAYER 3D DETAIL PARTS BUILDER
  // =========================================================================

  function rgbNorm(rgb, flash) {
    const src = flash ? [255, 255, 255] : rgb;
    return [clamp(src[0] / 255, 0, 1), clamp(src[1] / 255, 0, 1), clamp(src[2] / 255, 0, 1)];
  }

  function scaleRgb(rgb, factor) {
    return [
      clamp(Math.round(rgb[0] * factor), 0, 255),
      clamp(Math.round(rgb[1] * factor), 0, 255),
      clamp(Math.round(rgb[2] * factor), 0, 255),
    ];
  }

  /**
   * Appends rich layered procedural 3D detail meshes to the player's snapshot parts:
   * sculpted hair, face nose/ears/brow, shirt collar/placket, waist belt/buckle/holster/pouches,
   * shoulder caps, tactical knee pads, fingerless gloves, suit-specific 3D accents, and upgrades
   * player boots to player_boot_detailed.
   */
  function appendPlayerDetailParts(ctx) {
    const {
      c, p, parts, sockets, palette, basis, hipBasis, headBasis,
      headRadius, R, widthScale, options, selected, hitFlash,
      armored, chemist, ninja, cowboy, assetMeshes,
    } = ctx;

    if (!c || !c.isPlayer || !assetMeshes || options.skeleton) return;
    const size = clamp((c.bodyH || 27) / 27, 0.86, 1.18);
    const shirt = palette.shirt || [200, 30, 30];
    const pants = palette.pants || [30, 80, 180];
    const skin = palette.skin || [235, 180, 140];
    const bootCol = palette.boot || [38, 42, 48];

    const darkShirt = scaleRgb(shirt, 0.64);
    const trimCol = armored ? [68, 76, 54]
      : chemist ? [188, 212, 224]
      : ninja ? [146, 26, 32]
      : cowboy ? [154, 48, 38]
      : [42, 46, 54];
    const leatherCol = cowboy ? [102, 64, 34] : armored ? [52, 58, 46] : [36, 34, 38];
    const pouchCol = cowboy ? [122, 78, 42] : armored ? [78, 86, 62] : [52, 54, 60];
    const metalCol = cowboy ? [208, 176, 78] : [172, 180, 190];
    const hairBase = Array.isArray(c.hairBaseCol) && c.hairBaseCol.length >= 3 ? c.hairBaseCol : [34, 28, 26];
    const hairHi = Array.isArray(c.hairHiCol) && c.hairHiCol.length >= 3 ? c.hairHiCol : [58, 48, 44];
    const stubbleCol = [
      Math.round(lerp(skin[0], hairBase[0], 0.46)),
      Math.round(lerp(skin[1], hairBase[1], 0.46)),
      Math.round(lerp(skin[2], hairBase[2], 0.46)),
    ];

    // 1. Perfectly Spherical Head (no ears, no dents) + Simple Expressive Face synced to HUD emoji states
    const headPart = parts.find((q) => q.part === 'head');
    if (headPart && assetMeshes.player_head_sphere && selected('head')) {
      headPart.mesh = 'player_head_sphere';
      headPart.matrix = mat4(p.head, headBasis.x, headBasis.y, headBasis.z, headRadius, headRadius, headRadius);
    }

    const faceStateNames = ['idle', 'stealth', 'suspicious', 'alert', 'combat', 'hurt', 'critical'];
    const rawState = Number.isInteger(ctx.hudFaceState) ? ctx.hudFaceState : 0;
    const isCorpse = !!(c.isCorpse || p.isPlayerCorpse);
    const fallProg = Number.isFinite(p.corpseFallProgress) ? p.corpseFallProgress : 1;
    const faceKey = isCorpse
      ? (fallProg < 0.45 ? 'player_face_hurt' : 'player_face_dead')
      : ('player_face_' + faceStateNames[clamp(rawState, 0, faceStateNames.length - 1)]);
    const visorCovered = armored || ninja || parts.some((q) => q.mesh === 'visor' || q.mesh === 'hood');
    // Standing/prone figures tilt the emoji face upward toward the overhead camera.
    // Lying corpses already orient headBasis.x toward the sky/camera when face-up,
    // so keep tilt subtle (0.08 rad) so features stay centered on the spherical head.
    // The beard is laid out in the same frame, so it is worked out for both.
    const faceUpTilt = isCorpse ? 0.08 : (p.reworkedProne ? 0.22 : 0.52);
    const cfFace = Math.cos(faceUpTilt);
    const sfFace = Math.sin(faceUpTilt);
    const faceX = norm(add(mul(headBasis.x, cfFace), mul(headBasis.z, sfFace)));
    const faceZ = norm(add(mul(headBasis.x, -sfFace), mul(headBasis.z, cfFace)));
    if (!visorCovered && assetMeshes[faceKey] && selected('head')) {
      parts.push({
        mesh: faceKey,
        color: [18, 20, 24],
        materials: {
          sclera: rgbNorm(rawState === 6 ? [244, 228, 222] : [252, 251, 250], false),
          pupil: rgbNorm([16, 20, 26], false),
          catchlight: rgbNorm([255, 255, 255], false),
          brow: rgbNorm([20, 18, 22], false),
          mouth: rgbNorm([28, 18, 20], false),
          teeth: rgbNorm([248, 248, 246], false),
          accent: rgbNorm([156, 238, 255], false),
        },
        matrix: mat4(p.head, faceX, headBasis.y, faceZ, headRadius, headRadius, headRadius),
        part: 'player_face_expr',
        noInk: true,
      });
    }

    // 2. Calendar-Driven Multi-Stage Head Hair & Over-Jetpack Back Cascade (Human Player Only)
    // Stage 0 = clean shaven (no mesh). Stages 1..9 progress gradually through natural growth
    // until hair parts naturally (Stage 6+) and drapes down over his jetpack (Stages 8..9).
    const maxHeadStage = HAIR_MESH_BY_STAGE.length - 1;
    const hairStageVal = clamp(Number(c.hairGrowthStage) || 0, 0, 1);
    const resolvedHairIdx = Number.isInteger(c.hairStageIndex)
      ? clamp(c.hairStageIndex, 0, maxHeadStage)
      : stageIndexFromProgress(hairStageVal, maxHeadStage);
    const coveredHead = armored || ninja || cowboy || parts.some(
      (q) => q.part === 'helmet' || q.part === 'headwear'
    );
    const scalpShadowCol = [
      Math.round(lerp(skin[0], hairBase[0], 0.44)),
      Math.round(lerp(skin[1], hairBase[1], 0.44)),
      Math.round(lerp(skin[2], hairBase[2], 0.44)),
    ];
    const lightStubbleCol = [
      Math.round(lerp(skin[0], hairBase[0], 0.30)),
      Math.round(lerp(skin[1], hairBase[1], 0.30)),
      Math.round(lerp(skin[2], hairBase[2], 0.30)),
    ];
    const heavyStubbleCol = [
      Math.round(lerp(skin[0], hairBase[0], 0.58)),
      Math.round(lerp(skin[1], hairBase[1], 0.58)),
      Math.round(lerp(skin[2], hairBase[2], 0.58)),
    ];

    // Local orthonormal basis rotation helper for organic articulated hair/beard chains:
    //   pitch (+): tilts hanging -Z lock backward (-X) and upward (wind / sprint / jetpack updraft)
    //   roll  (+): swings hanging -Z lock sideways toward +Y (rotational whip / crosswind)
    //   yaw   (+): twists lock gently around its spine Z axis
    function rotateLocalBasis(bx, by, bz, pitch, yaw, roll) {
      let rx = bx, ry = by, rz = bz;
      if (Math.abs(yaw) > 1e-5) {
        const cy = Math.cos(yaw), sy = Math.sin(yaw);
        const nx = norm(add(mul(rx, cy), mul(ry, sy)));
        const ny = norm(add(mul(rx, -sy), mul(ry, cy)));
        rx = nx; ry = ny;
      }
      if (Math.abs(pitch) > 1e-5) {
        const cp = Math.cos(pitch), sp = Math.sin(pitch);
        const nx = norm(add(mul(rx, cp), mul(rz, -sp)));
        const nz = norm(add(mul(rx, sp), mul(rz, cp)));
        rx = nx; rz = nz;
      }
      if (Math.abs(roll) > 1e-5) {
        const cr = Math.cos(roll), sr = Math.sin(roll);
        const ny = norm(add(mul(ry, cr), mul(rz, sr)));
        const nz = norm(add(mul(ry, -sr), mul(rz, cr)));
        ry = ny; rz = nz;
      }
      return { x: rx, y: ry, z: rz };
    }

    // Organic hair physics state (live spring-Verlet chains for human player; frozen calmly on corpses)
    const hairPhys = !isCorpse && c && c._playerHairPhysics && typeof c._playerHairPhysics === 'object'
      ? c._playerHairPhysics
      : null;
    const wetness = hairPhys ? clamp(Number(hairPhys.wetness) || 0, 0, 1) : 0;
    // Wet hair darkens slightly and develops a tighter glossy highlight in rain
    const effHairBase = wetness > 0.02 ? scaleRgb(hairBase, lerp(1.0, 0.80, wetness)) : hairBase;
    const effHairHi = wetness > 0.02
      ? [
          clamp(Math.round(lerp(hairHi[0], Math.min(255, hairHi[0] * 1.18 + 18), wetness)), 0, 255),
          clamp(Math.round(lerp(hairHi[1], Math.min(255, hairHi[1] * 1.20 + 20), wetness)), 0, 255),
          clamp(Math.round(lerp(hairHi[2], Math.min(255, hairHi[2] * 1.24 + 24), wetness)), 0, 255),
        ]
      : hairHi;

    if ((hairStageVal > 0 || resolvedHairIdx > 0) && !coveredHead && selected('head')) {
      const stageIdx = Math.max(1, resolvedHairIdx);
      const meshKey = HAIR_MESH_BY_STAGE[stageIdx] || 'player_hair_tactical';
      const chosenMesh = assetMeshes[meshKey] ? meshKey : 'player_hair_tactical';
      const subGrow = Number.isFinite(c.hairStageFrac)
        ? clamp(c.hairStageFrac, 0, 1)
        : clamp(hairStageVal * maxHeadStage - (stageIdx - 1), 0, 1);
      if (assetMeshes[chosenMesh]) {
        const isScalpStubble = stageIdx === 1;
        const growthScale = isScalpStubble ? 1.0 : lerp(0.985, 1.032, subGrow);
        // Subtle organic crown micro-tilt & bounce on Stages 4..9 (eyes remain 100% clear)
        const crownAmp = stageIdx >= 4 ? clamp((stageIdx - 3) / 6, 0.25, 1.0) : 0;
        const crPitch = hairPhys && crownAmp > 0 ? clamp((hairPhys.crown.x || 0) * 0.095 * crownAmp, -0.10, 0.12) : 0;
        const crRoll = hairPhys && crownAmp > 0 ? clamp((hairPhys.crown.y || 0) * 0.085 * crownAmp, -0.10, 0.10) : 0;
        const crLift = hairPhys && crownAmp > 0 ? clamp((hairPhys.crown.z || 0) * 0.045 * crownAmp, -0.05, 0.07) : 0;
        const crBasis = (Math.abs(crPitch) > 1e-4 || Math.abs(crRoll) > 1e-4)
          ? rotateLocalBasis(headBasis.x, headBasis.y, headBasis.z, crPitch, 0, crRoll)
          : headBasis;
        const crOrigin = Math.abs(crLift) > 1e-4 ? add(p.head, mul(headBasis.z, headRadius * crLift)) : p.head;
        parts.push({
          mesh: chosenMesh,
          color: isScalpStubble ? scalpShadowCol : effHairBase,
          materials: {
            stubble: rgbNorm(scalpShadowCol, false),
            hair: rgbNorm(effHairBase, false),
            hair_hi: rgbNorm(effHairHi, false),
          },
          matrix: mat4(crOrigin, crBasis.x, crBasis.y, crBasis.z, headRadius * growthScale, headRadius * growthScale, headRadius * growthScale),
          part: 'player_hair',
          noInk: isScalpStubble,
        });
      }

      // Dynamic Left & Right Parted Face-Framing Curtain Locks (Stages 6..9)
      // Swing independently with wind gusts, head-turn whip, stride bob, and jetpack updraft!
      if (stageIdx >= 6 && assetMeshes.player_hair_curtain_lock) {
        const lockLenFrac = clamp((stageIdx - 5 + subGrow * 0.65) / 4.2, 0.28, 1.15);
        const lockLen = headRadius * lerp(0.88, 1.88, clamp(lockLenFrac, 0, 1));
        const lockThick = headRadius * lerp(0.86, 1.16, clamp(lockLenFrac, 0, 1));
        const lNode = hairPhys ? hairPhys.leftCurtain : null;
        const rNode = hairPhys ? hairPhys.rightCurtain : null;
        const curtainDefs = [
          { side: -1, node: lNode, partTag: 'player_hair_lock_l' },
          { side:  1, node: rNode, partTag: 'player_hair_lock_r' },
        ];
        for (let ci = 0; ci < curtainDefs.length; ci++) {
          const cd = curtainDefs[ci];
          const sideSign = cd.side;
          // Anchor at outer temple behind the cheekbones so eyes stay 100% clear at all deflections
          const anchor = add(
            add(p.head, mul(headBasis.x, headRadius * 0.16)),
            add(mul(headBasis.y, headRadius * sideSign * 0.96), mul(headBasis.z, headRadius * 0.16))
          );
          const streamBack = cd.node ? clamp(cd.node.x || 0, -0.35, 1.15) : 0;
          const swaySide = cd.node ? clamp(cd.node.y || 0, -0.85, 0.85) : 0;
          const liftUp = cd.node ? clamp(cd.node.z || 0, -0.30, 0.95) : 0;
          // Prevent inner-cheek clipping: outward flare is unconstrained, inward swing softens against cheek
          const rawOut = swaySide * sideSign;
          const softOut = rawOut < -0.14 ? -0.14 + (rawOut + 0.14) * 0.28 : rawOut;
          const lockPitch = clamp(0.10 + streamBack * 0.68 + liftUp * 0.42, -0.18, 1.12);
          const lockRoll = clamp(sideSign * (0.12 + softOut * 0.64 + Math.max(0, liftUp) * 0.28), -0.95, 0.95);
          const lockYaw = clamp(-swaySide * 0.30, -0.45, 0.45);
          const lockBasis = rotateLocalBasis(headBasis.x, headBasis.y, headBasis.z, lockPitch, lockYaw, lockRoll);
          parts.push({
            mesh: 'player_hair_curtain_lock',
            color: effHairBase,
            materials: {
              hair: rgbNorm(effHairBase, false),
              hair_hi: rgbNorm(effHairHi, false),
            },
            matrix: mat4(anchor, lockBasis.x, lockBasis.y, lockBasis.z, lockThick, lockThick, lockLen),
            part: cd.partTag,
            noInk: true,
          });
        }
      }

      // Coordinated Articulated Back Hair Cascade for Shoulder Length (7), Jetpack Drape (8), and Over-Jetpack Mane (9)
      if (stageIdx >= 7) {
        const jpPart = parts.find((q) => q.part === 'jetpack');
        const hasJetpack = !!(jpPart || p.jetpack || (sockets && sockets.jetpackCenter));
        const useJetpackContour = hasJetpack && stageIdx >= 8;
        const canArticulate = !!(
          assetMeshes.player_hair_tail_mid &&
          assetMeshes.player_hair_tail_tip &&
          (!useJetpackContour || assetMeshes.player_hair_drape_arch)
        );
        const bm = hairPhys ? hairPhys.backMid : null;
        const bt = hairPhys ? hairPhys.backTip : null;
        const bmStream = bm ? clamp(bm.x || 0, -0.10, 1.35) : 0;
        const bmSway = bm ? clamp(bm.y || 0, -1.15, 1.15) : 0;
        const bmLift = bm ? clamp(bm.z || 0, -0.25, 1.15) : 0;
        const btStream = bt ? clamp(bt.x || 0, -0.15, 1.55) : 0;
        const btSway = bt ? clamp(bt.y || 0, -1.35, 1.35) : 0;
        const btLift = bt ? clamp(bt.z || 0, -0.25, 1.25) : 0;

        if (canArticulate) {
          let tailAnchor;
          let tailWidth;
          let tailDepth;
          let midLen;
          let tipLen;

          if (useJetpackContour) {
            // Measure exact transformed 3D bounds of the rendered jetpack in head-relative (basis.x, basis.y, basis.z) space
            // so the top hair arch clears the silver tanks and the articulated cascade swings cleanly OUTSIDE the rear face!
            let minX = Infinity;
            let maxZ = -Infinity;
            let minZ = Infinity;
            let maxAbsY = 0;
            const jpMesh = assetMeshes.jetpack && assetMeshes.jetpack.positions ? assetMeshes.jetpack.positions : null;
            const jpMat = jpPart && jpPart.matrix ? jpPart.matrix : null;
            if (jpMesh && jpMat) {
              for (let vi = 0; vi < jpMesh.length; vi += 3) {
                const vx = jpMesh[vi];
                const vy = jpMesh[vi + 1];
                const vz = jpMesh[vi + 2];
                const dx = jpMat[0] * vx + jpMat[4] * vy + jpMat[8] * vz + jpMat[12] - p.head.x;
                const dy = jpMat[1] * vx + jpMat[5] * vy + jpMat[9] * vz + jpMat[13] - p.head.y;
                const dz = jpMat[2] * vx + jpMat[6] * vy + jpMat[10] * vz + jpMat[14] - p.head.z;
                const lx = dx * basis.x.x + dy * basis.x.y + dz * basis.x.z;
                const ly = dx * basis.y.x + dy * basis.y.y + dz * basis.y.z;
                const lz = dx * basis.z.x + dy * basis.z.y + dz * basis.z.z;
                if (lx < minX) minX = lx;
                if (lz > maxZ) maxZ = lz;
                if (lz < minZ) minZ = lz;
                const absY = Math.abs(ly);
                if (absY > maxAbsY) maxAbsY = absY;
              }
            }
            const hasMeasuredPack = Number.isFinite(minX) && Number.isFinite(maxZ) && Number.isFinite(minZ);
            const rearDist = hasMeasuredPack ? Math.max(headRadius * 1.5, -minX) : headRadius * 2.15;
            const packTopZ = hasMeasuredPack ? maxZ : -headRadius * 0.25;
            const packBottomZ = hasMeasuredPack ? minZ : -headRadius * 2.45;
            const packHalfW = hasMeasuredPack ? Math.max(headRadius * 0.95, maxAbsY) : headRadius * 1.38;

            const archZ = clamp(Math.max(-headRadius * 0.08, packTopZ + headRadius * 0.26), -headRadius * 0.22, headRadius * 0.42);
            const archLift = Math.max(0, bmLift) * headRadius * 0.16;
            const archOrigin = add(p.head, mul(basis.z, archZ + archLift));
            let archScaleX = Math.max(headRadius * 1.65, rearDist + headRadius * 0.34);
            if (isCorpse && basis.x && basis.x.z > 0.35) archScaleX *= 0.65;
            const archScaleY = clamp(packHalfW * 0.86, headRadius * 0.96, headRadius * 1.44) * lerp(0.98, 1.05, subGrow);
            const packSpanZ = Math.max(headRadius * 1.95, archZ - packBottomZ);
            const archScaleZ = packSpanZ * lerp(0.95, 1.06, subGrow);

            // Subtle yaw/billow twist on the top arch bridge while keeping it strictly above the jetpack crown
            const archBasis = rotateLocalBasis(
              basis.x, basis.y, basis.z,
              clamp(Math.max(0, bmLift) * 0.09 + Math.max(0, bmStream) * 0.06, 0, 0.16),
              clamp(bmSway * 0.12, -0.18, 0.18),
              clamp(bmSway * 0.07, -0.12, 0.12)
            );
            parts.push({
              mesh: 'player_hair_drape_arch',
              color: effHairBase,
              materials: {
                hair: rgbNorm(effHairBase, false),
                hair_hi: rgbNorm(effHairHi, false),
              },
              matrix: mat4(archOrigin, archBasis.x, archBasis.y, archBasis.z, archScaleX, archScaleY, archScaleZ),
              part: 'player_hair_drape',
            });

            // Exact world-space rear-edge socket of the over-jetpack arch (x=-0.98, z=-0.12 in arch space)
            tailAnchor = add(
              archOrigin,
              add(mul(archBasis.x, -0.98 * archScaleX), mul(archBasis.z, -0.12 * archScaleZ))
            );
            tailWidth = archScaleY * (stageIdx >= 9 ? 1.00 : 0.90);
            tailDepth = headRadius * (stageIdx >= 9 ? 0.96 : 0.86);
            midLen = packSpanZ * (stageIdx >= 9 ? lerp(0.56, 0.64, subGrow) : lerp(0.42, 0.50, subGrow));
            tipLen = packSpanZ * (stageIdx >= 9 ? lerp(0.58, 0.68, subGrow) : lerp(0.32, 0.40, subGrow));
          } else {
            // Stage 7 Shoulder Length OR Bare-Back Stages 8..9 (hinged directly at nape behind head)
            const napeOffsetBack = stageIdx >= 8 ? -headRadius * 0.88 : -headRadius * 0.78;
            const napeOffsetZ = -headRadius * 0.34;
            tailAnchor = add(p.head, add(mul(basis.x, napeOffsetBack), mul(basis.z, napeOffsetZ)));
            tailWidth = headRadius * (stageIdx >= 9 ? 1.12 : stageIdx === 8 ? 1.02 : 0.94) * lerp(0.98, 1.05, subGrow);
            tailDepth = headRadius * (stageIdx >= 9 ? 0.92 : 0.82);
            midLen = headRadius * (stageIdx >= 9 ? lerp(1.52, 1.74, subGrow) : stageIdx === 8 ? lerp(1.16, 1.38, subGrow) : lerp(0.76, 0.96, subGrow));
            tipLen = stageIdx >= 8
              ? headRadius * (stageIdx >= 9 ? lerp(1.36, 1.62, subGrow) : lerp(0.88, 1.08, subGrow))
              : headRadius * lerp(0.42, 0.58, subGrow);
          }

          // Link 1 (Mid Cascade): strictly clears jetpack rear (pitch >= 0.05) and flows smoothly without ink-ring seams!
          const minClearPitch = useJetpackContour ? 0.06 : 0.02;
          const midPitch = clamp(minClearPitch + Math.max(0, bmStream) * 0.64 + Math.max(0, bmLift) * 0.48, minClearPitch, 1.18);
          const midRoll = clamp(bmSway * 0.66, -0.95, 0.95);
          const midYaw = clamp(bmSway * 0.28, -0.48, 0.48);
          const midBasis = rotateLocalBasis(basis.x, basis.y, basis.z, midPitch, midYaw, midRoll);
          parts.push({
            mesh: 'player_hair_tail_mid',
            color: effHairBase,
            materials: {
              hair: rgbNorm(effHairBase, false),
              hair_hi: rgbNorm(effHairHi, false),
            },
            matrix: mat4(tailAnchor, midBasis.x, midBasis.y, midBasis.z, tailDepth, tailWidth, midLen),
            part: 'player_hair_drape_mid',
            noInk: true,
          });

          // Link 2 (Lower Flowing Feathered Mane Tip): deeply overlapped at -0.74 * midLen for zero segment seam!
          const tipAnchor = add(tailAnchor, mul(midBasis.z, -midLen * 0.74));
          const tipDeltaPitch = clamp((btStream - bmStream * 0.52) * 0.52 + (btLift - bmLift * 0.45) * 0.42 + (stageIdx >= 9 ? -0.05 : 0.0), -0.32, 0.80);
          const tipDeltaRoll = clamp((btSway - bmSway * 0.42) * 0.78, -0.92, 0.92);
          const tipDeltaYaw = clamp((btSway - bmSway * 0.38) * 0.35, -0.50, 0.50);
          const tipBasis = rotateLocalBasis(midBasis.x, midBasis.y, midBasis.z, tipDeltaPitch, tipDeltaYaw, tipDeltaRoll);
          parts.push({
            mesh: 'player_hair_tail_tip',
            color: effHairBase,
            materials: {
              hair: rgbNorm(effHairBase, false),
              hair_hi: rgbNorm(effHairHi, false),
            },
            matrix: mat4(tipAnchor, tipBasis.x, tipBasis.y, tipBasis.z, tailDepth * 0.88, tailWidth * 0.92, tipLen),
            part: 'player_hair_drape_tip',
            noInk: true,
          });

          // Organic Fanning Side-Mane Wisps (Stages 8..9): separate naturally from the main ribbon in wind/jetpack blast!
          if (stageIdx >= 8) {
            const fanStrength = clamp(
              Math.max(0, bmStream) * 0.32 + Math.max(0, bmLift) * 0.40 + Math.abs(btSway) * 0.25,
              0.08, 0.65
            );
            const lcY = hairPhys && hairPhys.leftCurtain ? clamp(hairPhys.leftCurtain.y || 0, -0.6, 0.6) : 0;
            const rcY = hairPhys && hairPhys.rightCurtain ? clamp(hairPhys.rightCurtain.y || 0, -0.6, 0.6) : 0;
            const wispSides = [
              { sign: -1, extraRoll: -fanStrength * 0.48 + lcY * 0.22, extraPitch: 0.06 + Math.abs(lcY) * 0.14 },
              { sign:  1, extraRoll:  fanStrength * 0.48 + rcY * 0.22, extraPitch: 0.08 + Math.abs(rcY) * 0.14 },
            ];
            for (let wi = 0; wi < wispSides.length; wi++) {
              const ws = wispSides[wi];
              const wAnchor = add(
                add(tailAnchor, mul(midBasis.z, -midLen * 0.52)),
                mul(midBasis.y, ws.sign * tailWidth * 0.42)
              );
              const wBasis = rotateLocalBasis(
                midBasis.x, midBasis.y, midBasis.z,
                clamp(tipDeltaPitch + ws.extraPitch, -0.25, 0.88),
                clamp(tipDeltaYaw + ws.sign * 0.16, -0.58, 0.58),
                clamp(tipDeltaRoll + ws.extraRoll, -1.05, 1.05)
              );
              parts.push({
                mesh: 'player_hair_tail_tip',
                color: effHairBase,
                materials: {
                  hair: rgbNorm(effHairBase, false),
                  hair_hi: rgbNorm(effHairHi, false),
                },
                matrix: mat4(wAnchor, wBasis.x, wBasis.y, wBasis.z, tailDepth * 0.66, tailWidth * 0.46, tipLen * 0.90),
                part: 'player_hair_drape_tip',
                noInk: true,
              });
            }
          }
        } else {
          // Graceful fallback if dynamic tail meshes are unavailable
          let drapeKey = HAIR_DRAPE_BY_STAGE[stageIdx];
          if (!hasJetpack && HAIR_DRAPE_BARE_BY_STAGE[stageIdx]) {
            drapeKey = HAIR_DRAPE_BARE_BY_STAGE[stageIdx];
          }
          if (drapeKey && assetMeshes[drapeKey]) {
            const drapeOrigin = add(p.head, mul(basis.z, -headRadius * 0.28));
            parts.push({
              mesh: drapeKey,
              color: effHairBase,
              materials: {
                hair: rgbNorm(effHairBase, false),
                hair_hi: rgbNorm(effHairHi, false),
              },
              matrix: mat4(drapeOrigin, basis.x, basis.y, basis.z, headRadius, headRadius, headRadius),
              part: 'player_hair_drape',
            });
          }
        }
      }
    }

    // 2b. Calendar-Driven Multi-Stage Facial Hair / Beard (Stages 1..6; visible under open-face hats, hidden under visors/hoods)
    const maxBeardStage = BEARD_MESH_BY_STAGE.length - 1;
    const beardStageVal = clamp(Number(c.beardGrowthStage) || 0, 0, 1);
    const resolvedBeardIdx = Number.isInteger(c.beardStageIndex)
      ? clamp(c.beardStageIndex, 0, maxBeardStage)
      : stageIndexFromProgress(beardStageVal, maxBeardStage);
    if ((beardStageVal > 0 || resolvedBeardIdx > 0) && !visorCovered && selected('head')) {
      const bStageIdx = Math.max(1, resolvedBeardIdx);
      const beardKey = BEARD_MESH_BY_STAGE[bStageIdx];
      if (beardKey && assetMeshes[beardKey]) {
        const subGrow = Number.isFinite(c.beardStageFrac)
          ? clamp(c.beardStageFrac, 0, 1)
          : clamp(beardStageVal * maxBeardStage - (bStageIdx - 1), 0, 1);
        const isStubble = bStageIdx <= 2;
        const stCol = bStageIdx === 1 ? lightStubbleCol : heavyStubbleCol;
        const beardScale = isStubble ? 1.0 : lerp(0.975, 1.04, subGrow);
        const bm = hairPhys ? hairPhys.beardMid : null;
        const bt = hairPhys ? hairPhys.beardTip : null;
        // Subtle organic jaw/chin jiggle on Stages 3..6 while mustache stays anchored under nose
        const bAmp = bStageIdx >= 3 ? clamp((bStageIdx - 2) / 4, 0.2, 1.0) : 0;
        const rootPitch = bm && bAmp > 0 ? clamp((bm.x || 0) * 0.12 * bAmp, -0.10, 0.16) : 0;
        const rootRoll = bm && bAmp > 0 ? clamp((bm.y || 0) * 0.14 * bAmp, -0.16, 0.16) : 0;
        const bBasis = (Math.abs(rootPitch) > 1e-4 || Math.abs(rootRoll) > 1e-4)
          ? rotateLocalBasis(faceX, headBasis.y, faceZ, rootPitch, 0, rootRoll)
          : { x: faceX, y: headBasis.y, z: faceZ };
        parts.push({
          mesh: beardKey,
          color: isStubble ? stCol : effHairBase,
          materials: {
            stubble: rgbNorm(stCol, false),
            hair: rgbNorm(effHairBase, false),
            hair_hi: rgbNorm(effHairHi, false),
          },
          matrix: mat4(p.head, bBasis.x, bBasis.y, bBasis.z, headRadius * beardScale, headRadius * beardScale, headRadius * beardScale),
          part: 'player_beard',
          noInk: isStubble,
        });

        // Articulated Lower Beard Pendulum for Medium (4), Full (5), and Long Frontier Beard (6)
        // Swings visibly with head turns, sprint slipstream, gunfire recoil, and jetpack updraft!
        if (bStageIdx >= 4 && assetMeshes.player_beard_tail_dynamic) {
          const chinAnchor = add(
            p.head,
            add(mul(bBasis.x, headRadius * 0.82), mul(bBasis.z, -headRadius * (bStageIdx >= 6 ? 1.04 : 0.72)))
          );
          const bTailLen = headRadius * (bStageIdx >= 6 ? lerp(0.84, 0.98, subGrow) : bStageIdx === 5 ? lerp(0.56, 0.72, subGrow) : lerp(0.32, 0.44, subGrow));
          const bTailW = headRadius * (bStageIdx >= 6 ? 0.96 : bStageIdx === 5 ? 0.86 : 0.72);
          const bTailD = headRadius * (bStageIdx >= 6 ? 0.84 : 0.76);
          const btStream = bt ? clamp(bt.x || 0, -0.30, 1.15) : 0;
          const btSway = bt ? clamp(bt.y || 0, -1.15, 1.15) : 0;
          const btLift = bt ? clamp(bt.z || 0, -0.25, 0.95) : 0;
          // Press gently back toward chest when running forward; whip sideways on sharp head spins!
          const bTailPitch = clamp(btStream * 0.62 + btLift * 0.35, -0.22, 1.02);
          const bTailRoll = clamp(btSway * 0.82, -1.05, 1.05);
          const bTailYaw = clamp(btSway * 0.35, -0.50, 0.50);
          const bTailBasis = rotateLocalBasis(bBasis.x, bBasis.y, bBasis.z, bTailPitch, bTailYaw, bTailRoll);
          parts.push({
            mesh: 'player_beard_tail_dynamic',
            color: effHairBase,
            materials: {
              hair: rgbNorm(effHairBase, false),
              hair_hi: rgbNorm(effHairHi, false),
            },
            matrix: mat4(chinAnchor, bTailBasis.x, bTailBasis.y, bTailBasis.z, bTailD, bTailW, bTailLen),
            part: 'player_beard_tail',
            noInk: true,
          });
        }
      }
    }

    // 3. Collar, Yoke Seam & Chest Detail aligned cleanly to torso matrix
    const torsoPart = parts.find((q) => q.part === 'torso');
    if (torsoPart && assetMeshes.player_collar && selected('torso')) {
      parts.push({
        mesh: 'player_collar',
        color: shirt,
        materials: {
          shirt: rgbNorm(shirt, hitFlash),
          armor: rgbNorm(trimCol, hitFlash),
          trim: rgbNorm(darkShirt, hitFlash),
        },
        matrix: new Float32Array(torsoPart.matrix),
        part: 'player_collar',
      });
    }

    // 4. Suit-Specific Layered Chest Rig / Scarf
    if (torsoPart && selected('torso')) {
      if ((ninja || cowboy) && assetMeshes.player_scarf) {
        const scarfCol = ninja ? [168, 28, 36] : [164, 44, 34];
        parts.push({
          mesh: 'player_scarf',
          color: scarfCol,
          materials: { trim: rgbNorm(scarfCol, hitFlash) },
          matrix: new Float32Array(torsoPart.matrix),
          part: 'player_scarf',
        });
      } else if (!chemist && assetMeshes.player_chest_rig) {
        parts.push({
          mesh: 'player_chest_rig',
          color: leatherCol,
          materials: {
            armor: rgbNorm(armored ? [66, 74, 52] : leatherCol, hitFlash),
            metal: rgbNorm(metalCol, false),
          },
          matrix: new Float32Array(torsoPart.matrix),
          part: 'player_chest_rig',
        });
      }
    }

    // 5. Tactical Waist Belt + Buckle + Utility Pouches + Hip Holster on pelvis
    const pelvisPart = parts.find((q) => q.part === 'pelvis');
    if (pelvisPart && assetMeshes.player_belt && selected('pelvis')) {
      parts.push({
        mesh: 'player_belt',
        color: leatherCol,
        materials: {
          armor: rgbNorm(leatherCol, false),
          metal: rgbNorm(metalCol, false),
          pouch: rgbNorm(pouchCol, false),
          holster: rgbNorm(scaleRgb(leatherCol, 1.18), false),
        },
        matrix: new Float32Array(pelvisPart.matrix),
        part: 'player_belt',
      });
    }

    // 6. Sleek Shoulder Seam Caps, Articulated Elbow Cuffs & Fingerless Tactical Gloves
    const arms = p.arms || [];
    for (let i = 0; i < arms.length; i++) {
      const arm = arms[i];
      const side = arm.side === -1 || arm.side === 1 ? arm.side : i ? 1 : -1;
      const tag = side < 0 ? 'left' : 'right';
      const armUpperW = (arm.widths ? arm.widths[0] : R.upperW * 0.83) * widthScale;
      const armElbowW = (arm.widths ? arm.widths[1] : (R.upperW + R.foreW) * 0.415) * widthScale;
      const shR = armUpperW * 0.54;

      if (arm.shoulder && assetMeshes.player_shoulder_cap && selected('upper_arm_' + tag)) {
        const padScale = armored ? 1.12 : 0.88;
        const padMatCol = armored ? [82, 94, 68] : shirt;
        parts.push({
          mesh: 'player_shoulder_cap',
          color: padMatCol,
          materials: {
            shirt: rgbNorm(padMatCol, hitFlash),
            trim: rgbNorm(armored ? [52, 58, 44] : darkShirt, hitFlash),
          },
          matrix: mat4(arm.shoulder, basis.x, basis.y, basis.z, shR * padScale, shR * padScale, shR * padScale),
          part: 'player_shoulder_' + tag,
        });
      }

      // Low-profile articulated elbow cuff & guard aligned along arm bend
      const hand = arm.fist || arm.hand;
      if (arm.shoulder && arm.elbow && hand && assetMeshes.player_elbow_cuff && selected('forearm_' + tag)) {
        const toSh = norm(sub(arm.shoulder, arm.elbow), basis.z);
        const toHand = norm(sub(hand, arm.elbow), basis.x);
        const armAxis = norm(sub(hand, arm.shoulder), basis.x);
        const bendOut = norm(add(toSh, toHand), mul(basis.x, -1));
        const eSide = norm(cross(armAxis, bendOut), basis.y);
        const eFwd = norm(cross(eSide, armAxis), bendOut);
        const eR = armElbowW * 0.52;
        const padCol = armored ? [64, 72, 54] : leatherCol;
        parts.push({
          mesh: 'player_elbow_cuff',
          color: padCol,
          materials: {
            shirt: rgbNorm(darkShirt, hitFlash),
            armor: rgbNorm(padCol, false),
            trim: rgbNorm(trimCol, false),
          },
          matrix: mat4(arm.elbow, eFwd, eSide, armAxis, eR, eR, eR * 1.10),
          part: 'player_elbow_' + tag,
        });
      }

      if (hand && arm.elbow && assetMeshes.player_glove && !(c && c.cityBoxingGloves) && selected('hand_' + tag)) {
        const handDir = norm(sub(hand, arm.elbow), basis.x);
        const handSide = norm(cross(pt(0, 0, 1), handDir), basis.y);
        const handUp = norm(cross(handDir, handSide), pt(0, 0, 1));
        const gR = ((arm.handDiameter || R.hand) * 0.46) * widthScale;
        const gloveCol = chemist && side < 0 ? [177, 184, 194] : leatherCol;
        parts.push({
          mesh: 'player_glove',
          color: gloveCol,
          materials: {
            armor: rgbNorm(gloveCol, false),
            trim: rgbNorm(scaleRgb(gloveCol, 1.35), false),
          },
          matrix: mat4(hand, handDir, handSide, handUp, gR, gR, gR),
          part: 'player_glove_' + tag,
        });
      }
    }

    // 7. Contoured Tactical Knee Pads & Detailed Combat Boots
    const legs = p.legs || [];
    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i];
      const tag = i ? 'right' : 'left';
      if (!leg.hip || !leg.knee || !leg.ankle) continue;

      if (assetMeshes.player_knee_pad && selected('shin_' + tag)) {
        // Orient knee pad strictly along the anatomical sagittal kneeForward vector when provided
        // (keeps knee pads facing straight ahead even on near-straight rear push-off legs).
        const fromHip = norm(sub(leg.knee, leg.hip));
        const fromAnkle = norm(sub(leg.knee, leg.ankle));
        const kneeOut = leg.kneeForward
          ? norm(leg.kneeForward, hipBasis.x)
          : norm(add(fromHip, fromAnkle), hipBasis.x);
        const legAxis = norm(sub(leg.hip, leg.ankle), pt(0, 0, 1));
        const kneeSide = norm(cross(legAxis, kneeOut), hipBasis.y);
        const kneeFwd = norm(cross(kneeSide, legAxis), kneeOut);
        const kpR = R.shinW * 0.56 * widthScale * size;
        const padCol = armored ? [64, 72, 54] : scaleRgb(pants, 0.48);
        parts.push({
          mesh: 'player_knee_pad',
          color: padCol,
          materials: {
            armor: rgbNorm(padCol, false),
            trim: rgbNorm(scaleRgb(padCol, 1.32), false),
            strap: rgbNorm(leatherCol, false),
          },
          matrix: mat4(leg.knee, kneeFwd, kneeSide, legAxis, kpR, kpR, kpR * 1.15),
          part: 'player_knee_' + tag,
        });
      }

      // Bunched / stacked denim jean cuff pooling over the top of the boot heel (iconic Stick City stride look)
      if (assetMeshes.player_jean_cuff && selected('shin_' + tag)) {
        const bHeading = Number.isFinite(leg.heading) ? leg.heading : (Number(p.hipHeading) || 0);
        const bAxes = leg.bootAxes || axialPostureFrame(bHeading, (leg.pitch || 0) * 0.65, Number.isFinite(leg.roll) ? leg.roll : 0, 0);
        const shinUp = norm(sub(leg.knee, leg.ankle), bAxes.z);
        const rawSide = cross(shinUp, bAxes.x);
        const cuffSide = norm(len(rawSide) > 1e-4 ? rawSide : bAxes.y, bAxes.y);
        const cuffFwd = norm(cross(cuffSide, shinUp), bAxes.x);
        // Seat the bunched cuff right over the lower ankle/heel junction so denim drapes onto the heel
        const cuffCenter = add(
          mix(leg.ankle, leg.knee, isCorpse ? 0.11 : 0.14),
          add(mul(cuffFwd, (isCorpse ? -0.36 : -0.50) * size * widthScale), mul(shinUp, -0.28 * size * widthScale))
        );
        const cuffR = R.shinW * (isCorpse ? 0.53 : 0.56) * widthScale * size;
        const cuffH = (isCorpse ? 2.45 : 2.65) * size * widthScale;
        const cuffRx = cuffR * (isCorpse ? 1.03 : 1.10);
        const cuffRy = cuffR * (isCorpse ? 0.99 : 1.04);
        parts.push({
          mesh: 'player_jean_cuff',
          color: pants,
          materials: {
            pants: rgbNorm(pants, false),
            crease: rgbNorm(scaleRgb(pants, 0.68), false),
            hem: rgbNorm(scaleRgb(pants, 0.88), false),
          },
          matrix: mat4(cuffCenter, cuffFwd, cuffSide, shinUp, cuffRx, cuffRy, cuffH),
          part: 'player_jean_cuff_' + tag,
        });
      }

      // Upgrade player foot part mesh to player_boot_detailed (with sole, heel, toe cap & collar)
      if (assetMeshes.player_boot_detailed) {
        const footPart = parts.find((q) => q.part === 'foot_' + tag);
        if (footPart) {
          footPart.mesh = 'player_boot_detailed';
          footPart.materials = {
            boots: rgbNorm(bootCol, false),
            sole: rgbNorm([22, 24, 28], false),
            armor: rgbNorm(scaleRgb(bootCol, 0.72), false),
          };
          // Rebuild boot matrix cleanly whenever prone or corpse supplies explicit 3D boot orientation
          // (avoids the 90-degree-sideways M.segment matrix from the legacy corpse foot path)
          if (leg.bootAxes) {
            const bA = leg.bootAxes;
            const bootH = 4.2 * size * widthScale;
            const center = sub(add(leg.ankle, mul(bA.x, R.foot * 0.24 * size * widthScale)), mul(bA.z, 0.20 * bootH));
            footPart.matrix = mat4(center, bA.x, bA.y, bA.z, R.foot * 0.96 * size * widthScale, R.shinW * 1.12 * size * widthScale, bootH);
            sockets[tag + 'Foot'] = center;
          } else if ((p.reworkedProne || isCorpse) && (Number.isFinite(leg.roll) || isCorpse)) {
            const bHeading = Number.isFinite(leg.heading) ? leg.heading : (Number(p.yaw) || 0) + Math.PI;
            const bAxes = axialPostureFrame(bHeading, leg.pitch || 0, Number.isFinite(leg.roll) ? leg.roll : 0, 0);
            const bootH = 4.2 * size * widthScale;
            const center = sub(add(leg.ankle, mul(bAxes.x, R.foot * 0.25 * size * widthScale)), mul(bAxes.z, 0.18 * bootH));
            footPart.matrix = mat4(center, bAxes.x, bAxes.y, bAxes.z, R.foot * 0.96 * size * widthScale, R.shinW * 1.12 * size * widthScale, bootH);
            sockets[tag + 'Foot'] = center;
          }
        }
      }
    }
  }

  // =========================================================================
  // 7. DYNAMIC, STRUCTURED 3D PLAYER CORPSE POSE SOLVER & REGION FILTER
  // =========================================================================
  // Restores near-infinite, anatomically structured 3D corpse poses for the
  // refined player model — completely eliminating the symmetric "two arms
  // right-angled equally" regression while matching living 3D proportions.

  // 8 distinct anatomical arm archetypes:
  // [abductionMin, abductionMax, flexionMin, flexionMax, liftMin, liftMax, drapeOverChest]
  // abduction: negative = overhead past skull, 0 = straight out to side, positive = down along ribs/hips
  // flexion: 0 = near-straight, 1.57 = 90 deg, 2.2 = tightly folded
  const PLAYER_CORPSE_ARM_ARCHETYPES = [
    [-1.18, -0.62, 0.12, 0.68, 0.0, 0.8, 0],   // 0: flung overhead
    [-0.34,  0.34, 0.06, 0.42, 0.0, 0.6, 0],   // 1: sprawled wide, relaxed straight
    [ 0.68,  1.18, 0.08, 0.52, 0.0, 0.5, 0],   // 2: relaxed down along body
    [ 0.22,  0.76, 1.28, 2.02, 1.2, 2.8, 1],   // 3: forearm draped across chest/ribs
    [-0.72, -0.18, 0.48, 1.05, 0.2, 1.2, 0],   // 4: reaching diagonally outward
    [ 0.52,  1.02, 1.38, 2.12, 0.6, 1.8, 1],   // 5: tucked tightly near waist/stomach
    [ 0.88,  1.24, 0.05, 0.34, 0.0, 0.4, 0],   // 6: swept trailing past hip
    [-0.86, -0.32, 1.15, 1.85, 0.4, 1.6, 0],   // 7: bent cradling high near head
  ];

  // 6 distinct structured leg pair configurations:
  // mode: 'extended' | 'tented' | 'frog' | 'wide_sprawl' | 'side_recovery' | 'soft_tuck'
  const PLAYER_CORPSE_LEG_MODES = [
    'extended',
    'tented',
    'frog',
    'wide_sprawl',
    'side_recovery',
    'soft_tuck',
  ];

  function hashMix32(h, v) {
    let x = (h ^ ((v | 0) + 0x9e3779b9)) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
    return (x ^ (x >>> 16)) >>> 0;
  }

  function makePrng(seed) {
    let s = (seed >>> 0) || 0x13579bdf;
    return function next() {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function appendNpcDetailParts(ctx) {
    const {
      c, p, parts, palette, basis, hipBasis, headBasis,
      headRadius, R, widthScale, selected, hitFlash, assetMeshes
    } = ctx;
    if (!c || c.isPlayer || !c.isCityCivilian || !assetMeshes) return;

    const shirt = palette.shirt || [110, 118, 128];
    const pants = palette.pants || [52, 58, 66];
    const accent = Array.isArray(c.cityAccentCol && c.cityAccentCol.levels)
      ? [c.cityAccentCol.levels[0], c.cityAccentCol.levels[1], c.cityAccentCol.levels[2]]
      : (Array.isArray(c.cityAccentCol) ? c.cityAccentCol : [218, 208, 186]);
    const hairBase = Array.isArray(c.hairCol && c.hairCol.levels)
      ? [c.hairCol.levels[0], c.hairCol.levels[1], c.hairCol.levels[2]]
      : (Array.isArray(c.hairCol) ? c.hairCol : [38, 30, 26]);
    const hairHi = scaleRgb(hairBase, 1.32);
    const darkShirt = scaleRgb(shirt, 0.68);
    const metalCol = [212, 186, 108];
    const mesh3D = c.cityMesh3D || null;
    const isThug = c.cityClass === 'THUG' || c.eType === 'CITY_THUG_M';

    // 1. 3D Sculpted Facial Expression (idle / alert / combat)
    const faceKey = (c.cityThugHostile || c.cityStreetFight)
      ? 'player_face_combat'
      : (c.cityThugChecking ? 'player_face_alert' : 'player_face_idle');
    if (p.head && headBasis && assetMeshes[faceKey] && selected('head')) {
      const facePitch = -0.34;
      const cf = Math.cos(facePitch), sf = Math.sin(facePitch);
      const faceX = norm(add(mul(headBasis.x, cf), mul(headBasis.z, sf)));
      const faceZ = norm(add(mul(headBasis.x, -sf), mul(headBasis.z, cf)));
      parts.push({
        mesh: faceKey,
        color: [18, 20, 24],
        materials: {
          sclera: rgbNorm([252, 251, 250], false),
          pupil: rgbNorm([16, 20, 26], false),
          catchlight: rgbNorm([255, 255, 255], false),
          brow: rgbNorm(scaleRgb(hairBase, 0.72), false),
          mouth: rgbNorm([34, 22, 22], false),
          teeth: rgbNorm([248, 248, 246], false),
          accent: rgbNorm(accent, false),
        },
        matrix: mat4(p.head, faceX, headBasis.y, faceZ, headRadius, headRadius, headRadius),
        part: 'npc_face_expr',
        noInk: true,
      });
    }

    // 2. 3D Custom Hair or Headwear (cap, beanie, afro, braids, fade, straw/flat cap)
    if (p.head && headBasis && selected('head')) {
      const hairMesh = mesh3D && mesh3D.hairMesh;
      const hatMesh = mesh3D && mesh3D.hatMesh;
      if (hairMesh && assetMeshes[hairMesh]) {
        parts.push({
          mesh: hairMesh,
          color: hairBase,
          materials: {
            hair: rgbNorm(hairBase, false),
            hair_hi: rgbNorm(hairHi, false),
            trim: rgbNorm(accent, false),
          },
          matrix: mat4(p.head, headBasis.x, headBasis.y, headBasis.z, headRadius, headRadius, headRadius),
          part: 'civilian_hair',
        });
      }
      if (hatMesh && assetMeshes[hatMesh]) {
        const hatCol = (mesh3D && mesh3D.hatCol) || shirt;
        const hatTrim = (mesh3D && mesh3D.hatTrim) || accent;
        const isFrontierHat = hatMesh.startsWith('frontier_');
        const headPart = parts.find((q) => q.part === 'head');
        parts.push({
          mesh: hatMesh,
          color: hatCol,
          materials: {
            shirt: rgbNorm(hatCol, hitFlash),
            trim: rgbNorm(hatTrim, hitFlash),
            armor: rgbNorm(hatTrim, hitFlash),
          },
          matrix: (isFrontierHat && headPart && headPart.matrix)
            ? new Float32Array(headPart.matrix)
            : mat4(p.head, headBasis.x, headBasis.y, headBasis.z, headRadius * 1.03, headRadius * 1.03, headRadius * 1.03),
          part: 'hat',
        });
      }
      if (mesh3D && mesh3D.shades && assetMeshes.npc_shades) {
        parts.push({
          mesh: 'npc_shades',
          color: [22, 24, 30],
          materials: {
            armor: rgbNorm([22, 24, 30], false),
            metal: rgbNorm(metalCol, false),
          },
          matrix: mat4(p.head, headBasis.x, headBasis.y, headBasis.z, headRadius, headRadius, headRadius),
          part: 'npc_shades',
        });
      }
    }

    // 3. 3D Torso Details (collar, apron, gang neck bandana, Cuban chain)
    const torsoPart = parts.find((q) => q.part === 'torso');
    if (torsoPart && selected('torso')) {
      if (assetMeshes.player_collar) {
        parts.push({
          mesh: 'player_collar',
          color: shirt,
          materials: {
            shirt: rgbNorm(shirt, hitFlash),
            armor: rgbNorm(accent, hitFlash),
            trim: rgbNorm(darkShirt, hitFlash),
          },
          matrix: new Float32Array(torsoPart.matrix),
          part: 'npc_collar',
        });
      }
      if (mesh3D && mesh3D.apron && assetMeshes.npc_apron) {
        const apronCol = mesh3D.apronCol || accent;
        parts.push({
          mesh: 'npc_apron',
          color: apronCol,
          materials: {
            trim: rgbNorm(apronCol, hitFlash),
            shirt: rgbNorm(scaleRgb(apronCol, 0.78), hitFlash),
          },
          matrix: new Float32Array(torsoPart.matrix),
          part: 'npc_apron',
        });
      }
      if (((mesh3D && mesh3D.bandana) || isThug) && assetMeshes.npc_bandana_neck) {
        parts.push({
          mesh: 'npc_bandana_neck',
          color: accent,
          materials: { trim: rgbNorm(accent, hitFlash) },
          matrix: new Float32Array(torsoPart.matrix),
          part: 'npc_bandana',
        });
      }
      if (mesh3D && mesh3D.chain && assetMeshes.npc_chain) {
        parts.push({
          mesh: 'npc_chain',
          color: metalCol,
          materials: { metal: rgbNorm(metalCol, false) },
          matrix: new Float32Array(torsoPart.matrix),
          part: 'npc_chain',
        });
      }
    }

    // 4. 3D Waist Belt on Pelvis
    const pelvisPart = parts.find((q) => q.part === 'pelvis');
    if (pelvisPart && assetMeshes.player_belt && selected('pelvis')) {
      const beltCol = isThug ? [28, 28, 32] : [56, 44, 34];
      parts.push({
        mesh: 'player_belt',
        color: beltCol,
        materials: {
          armor: rgbNorm(beltCol, false),
          metal: rgbNorm(isThug ? accent : metalCol, false),
        },
        matrix: new Float32Array(pelvisPart.matrix),
        part: 'npc_belt',
      });
    }
  }

  function ensurePlayerCorpseSeed(c, explicitSeed) {
    if (Number.isFinite(explicitSeed)) return (explicitSeed >>> 0) || 1;
    if (c && Number.isFinite(c._playerCorpseSeed)) return c._playerCorpseSeed >>> 0;
    let h = 0x243f6a88;
    if (c) {
      h = hashMix32(h, Math.round((Number(c.x) || 0) * 16));
      h = hashMix32(h, Math.round((Number(c.y) || 0) * 16));
      h = hashMix32(h, Math.round((Number(c.bA) || 0) * 1000));
      h = hashMix32(h, Math.round((Number(c.aA) || 0) * 1000));
      h = hashMix32(h, Math.round((Number(c.mA) || 0) * 1000));
      h = hashMix32(h, (Number(c.bornAt) || 0) * 31 + (Number(c.dT) || 0) * 7);
      if (c.rag && Array.isArray(c.rag.limbs)) {
        for (let i = 0; i < c.rag.limbs.length; i++) {
          const L = c.rag.limbs[i];
          if (!L) continue;
          h = hashMix32(h, Math.round((Number(L.rest) || 0) * 1000));
          h = hashMix32(h, Math.round((Number(L.restB) || 0) * 1000));
        }
      }
    }
    const finalSeed = (h >>> 0) || 1;
    if (c && typeof c === 'object') c._playerCorpseSeed = finalSeed;
    return finalSeed;
  }

  function buildCorpseBasis(spineDir, frontDir) {
    const z = norm(spineDir, pt(1, 0, 0));
    const xRaw = sub(frontDir, mul(z, dot(frontDir, z)));
    const x = norm(len(xRaw) > 1e-4 ? xRaw : pt(0, 0, 1), pt(0, 0, 1));
    const y = norm(cross(z, x), pt(0, 1, 0));
    return { x, y, z };
  }

  function rotateAroundAxis(v, axis, angle) {
    const k = norm(axis, pt(0, 0, 1));
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const kv = dot(k, v);
    const kx = cross(k, v);
    return add(
      add(mul(v, c), mul(kx, s)),
      mul(k, kv * (1 - c))
    );
  }

  function buildCorpseBootAxes(knee, ankle, hipForward, side, faceDown, footFlopRoll, footPitchBias) {
    // Shin direction runs from ankle toward knee (shaft up direction of boot)
    const shinUp = norm(sub(knee, ankle), pt(0, 0, 1));
    // Project anterior knee direction perpendicular to shin to get natural toe direction
    let toeBase = sub(hipForward, mul(shinUp, dot(hipForward, shinUp)));
    if (len(toeBase) < 1e-4) {
      toeBase = sub(pt(0, 0, faceDown ? -1 : 1), mul(shinUp, dot(pt(0, 0, faceDown ? -1 : 1), shinUp)));
    }
    toeBase = norm(toeBase, pt(0, 0, 1));
    // Apply natural dead outward ankle flop around the shin axis
    const rolledToe = norm(rotateAroundAxis(toeBase, shinUp, side * footFlopRoll), toeBase);
    // Apply subtle plantarflexion (toes relax downward/away from shin on a dead body)
    const sideAxis = norm(cross(shinUp, rolledToe), pt(0, side, 0));
    const toeDir = norm(rotateAroundAxis(rolledToe, sideAxis, footPitchBias), rolledToe);
    const bootUp = norm(cross(toeDir, sideAxis), shinUp);
    const bootSide = norm(cross(bootUp, toeDir), sideAxis);
    return { x: toeDir, y: bootSide, z: bootUp };
  }

  function solvePlayerCorpsePose(c, basePose, options = {}) {
    const f = clamp(options.progress === undefined ? (c && Number.isFinite(c.fP) ? c.fP : 1) : options.progress, 0, 1);
    const bW = Number(c && c.bW) || 21;
    const bH = Number(c && c.bH) || 27;
    const size = clamp(bH / 27, 0.86, 1.18);
    // Use full living-model 3D proportions at default floor scale (scaleRatio = 1 when default RAG_SCALE)
    const defaultScale = 0.8;
    const rawScale = Number.isFinite(options.scale) ? options.scale : defaultScale;
    const scaleRatio = clamp(rawScale / defaultScale, 0.5, 1.6);
    const modelScale = size * scaleRatio;

    const yaw = Number.isFinite(options.angle)
      ? options.angle
      : (basePose && Number.isFinite(basePose.yaw) ? basePose.yaw : ((Number(c && c.aA) || 0) + (Number(c && c.rag && c.rag.ang) || 0)));
    const faceDown = !!(c && (c.backFacing || (c.fall && c.fall.faceDown)));
    const standing = 1 - f;

    const seed = ensurePlayerCorpseSeed(c, options.seed);
    const rnd = makePrng(seed);
    const range = (lo, hi) => lo + (hi - lo) * rnd();

    const crossImpact = clamp(Math.sin((Number(c && c.bA) || 0) - (Number(c && c.aA) || 0)), -1, 1);
    const rag = (c && c.rag && Array.isArray(c.rag.limbs) && c.rag.limbs.length >= 4) ? c.rag : null;
    const physState = options.physState || (c && c._floorPhys) || null;
    const landingState = options.landingState ||
      (physState && physState.landingState) ||
      selectCorpseLandingState(c, seed, faceDown, crossImpact);

    // 1. Continuous torso roll, pelvis twist & spine curl shaped by physical landing state
    const rollSign = Math.abs(crossImpact) > 0.16 ? (crossImpact >= 0 ? 1 : -1) : (rnd() < 0.5 ? -1 : 1);
    let sideRecoveryRoll = rnd() < 0.24 ? range(0.36, 0.56) : range(0.08, 0.28);
    let hipRollBias = range(-0.18, 0.18);
    let hipYawBias = range(-0.12, 0.12);
    let spineCurlBias = range(-0.13, 0.13);

    if (landingState === 'side_roll') {
      sideRecoveryRoll = range(0.56, 0.86);
      hipRollBias = rollSign * range(0.24, 0.44);
      spineCurlBias = rollSign * range(0.10, 0.22);
    } else if (landingState === 'twisted_collapse') {
      sideRecoveryRoll = range(0.28, 0.52);
      hipRollBias = -rollSign * range(0.26, 0.48);
      hipYawBias = rollSign * range(0.20, 0.36);
      spineCurlBias = rollSign * range(0.14, 0.26);
    } else if (landingState === 'crumple_knees') {
      sideRecoveryRoll = range(0.14, 0.36);
      spineCurlBias = rollSign * range(0.16, 0.28);
      hipYawBias = -rollSign * range(0.10, 0.22);
    } else if (landingState === 'face_plant') {
      sideRecoveryRoll = range(0.06, 0.22);
      hipRollBias = range(-0.12, 0.12);
    } else if (landingState === 'skid_slide') {
      sideRecoveryRoll = range(0.10, 0.30);
      spineCurlBias = crossImpact * range(0.14, 0.24);
    } else {
      // sprawl_back
      sideRecoveryRoll = range(0.05, 0.20);
    }

    const physRollDelta = physState && Number.isFinite(physState.rollOffset) ? physState.rollOffset : 0;
    const bodyRoll = clamp((rollSign * sideRecoveryRoll + physRollDelta) * f, -1.05, 1.05);
    const hipRoll = clamp((bodyRoll * 0.48 + hipRollBias * f), -0.95, 0.95);
    const hipYawOffset = (crossImpact * 0.08 + hipYawBias) * f;
    const spineCurl = (crossImpact * 0.09 + spineCurlBias) * f;

    // Living-matched proportions (eliminates the 20% shrink & flat-pancake torso from old 2D rig)
    const R = {
      upper: 10.6 * modelScale,
      fore: 9.6 * modelScale,
      thigh: 12.6 * modelScale,
      shin: 12.4 * modelScale,
      upperW: 10.5 * 0.83 * modelScale,
      foreW: 8.4 * 0.83 * modelScale,
      hand: 9.2 * 0.90 * modelScale,
      thighW: 12.0 * 0.96 * modelScale,
      shinW: 9.2 * 1.00 * modelScale,
    };

    const torsoWidth = 11.2 * modelScale;
    const torsoDepth = (7.2 + standing * 1.2) * modelScale;
    const torsoLength = (8.2 - standing * 1.8) * modelScale;
    const headRadius = 5.5 * modelScale;

    // 2. Spine joint positions in corpse-local 3D space
    const co = Math.cos(yaw);
    const si = Math.sin(yaw);
    const spineFwdXY = pt(co, si, 0);
    const spineRightXY = pt(-si, co, 0);
    const worldUp = pt(0, 0, 1);

    const pelvisZ = (4.3 + standing * 8.0 + Math.abs(hipRoll) * 1.4) * modelScale;
    const chestZ = (4.9 + standing * 16.5 + Math.abs(bodyRoll) * 2.1) * modelScale;
    const headZ = (5.5 + standing * 24.5 + Math.abs(bodyRoll) * 0.9) * modelScale;

    const chestSpan = (8.6 * f + 0.8 * standing) * modelScale;
    const pelvisSpan = (8.4 * f + 0.5 * standing) * modelScale;
    const headSpan = (10.4 * f + 1.2 * standing) * modelScale;

    const chestOffsetLat = Math.sin(spineCurl) * 1.4 * modelScale;
    const pelvisOffsetLat = -Math.sin(spineCurl) * 1.6 * modelScale;
    const headOffsetLat = Math.sin(spineCurl) * 2.4 * modelScale;

    const chest = pt(
      spineFwdXY.x * (0.8 * f * modelScale) + spineRightXY.x * chestOffsetLat,
      spineFwdXY.y * (0.8 * f * modelScale) + spineRightXY.y * chestOffsetLat,
      chestZ
    );
    const pelvis = pt(
      chest.x - spineFwdXY.x * (chestSpan * 0.48 + pelvisSpan * 0.52) + spineRightXY.x * pelvisOffsetLat,
      chest.y - spineFwdXY.y * (chestSpan * 0.48 + pelvisSpan * 0.52) + spineRightXY.y * pelvisOffsetLat,
      pelvisZ
    );
    const head = pt(
      chest.x + spineFwdXY.x * headSpan + spineRightXY.x * headOffsetLat,
      chest.y + spineFwdXY.y * headSpan + spineRightXY.y * headOffsetLat,
      headZ
    );

    // 3. True 3D orthonormal frames for chest, pelvis, and relaxed head
    const spineDir = norm(sub(head, pelvis), spineFwdXY);
    const rawFront = norm(pt(co * standing, si * standing, faceDown ? -f : f), worldUp);
    const chestBase = buildCorpseBasis(spineDir, rawFront);
    const chestFront = norm(rotateAroundAxis(chestBase.x, chestBase.z, bodyRoll), chestBase.x);
    const chestBasis = buildCorpseBasis(chestBase.z, chestFront);

    const hipSpine = norm(
      add(mul(chestBase.z, Math.cos(hipYawOffset)), mul(chestBase.y, Math.sin(hipYawOffset))),
      chestBase.z
    );
    const hipFront = norm(rotateAroundAxis(chestBase.x, hipSpine, hipRoll), chestBase.x);
    const hipBasis = buildCorpseBasis(hipSpine, hipFront);

    // Head relaxes to one side — face-down rests cheek on ground; face-up tilts naturally while keeping dead X-eyes readable
    const headYawSign = rnd() < 0.65 ? rollSign : -rollSign;
    const headYawMag = faceDown ? range(0.55, 1.05) : range(0.14, 0.52);
    const headTurn = headYawSign * headYawMag * f;
    const headPitch = range(-0.18, 0.20) * f;
    const headRoll = (bodyRoll * 0.45 + range(-0.14, 0.14) * f);
    let hFront = rotateAroundAxis(chestBase.x, chestBase.z, headTurn);
    let hSpine = rotateAroundAxis(chestBase.z, chestBase.y, headPitch);
    hFront = rotateAroundAxis(hFront, hSpine, headRoll);
    const headBasis = buildCorpseBasis(hSpine, hFront);

    // 4. Structured, Guaranteed-Asymmetric 3D Arms (8 archetypes + rag spring + wound hold)
    const leftArchIdx = Math.floor(rnd() * PLAYER_CORPSE_ARM_ARCHETYPES.length);
    let rightArchIdx = Math.floor(rnd() * (PLAYER_CORPSE_ARM_ARCHETYPES.length - 1));
    if (rightArchIdx >= leftArchIdx) rightArchIdx++;
    // Prevent pairing two identically-bent archetypes (e.g. chest_drape + tucked_under) at matching angles
    const archIndices = [leftArchIdx, rightArchIdx];

    const armParams = [0, 1].map((idx) => {
      const side = idx === 0 ? -1 : 1;
      const arch = PLAYER_CORPSE_ARM_ARCHETYPES[archIndices[idx]];
      let abd = range(arch[0], arch[1]);
      let flex = range(arch[2], arch[3]);
      let lift = range(arch[4], arch[5]);
      let drape = arch[6] > 0;

      // Blend in the corpse's real ragdoll spring dynamics so limbs visibly settle & trail the fall
      if (rag && rag.limbs[idx]) {
        const L = rag.limbs[idx];
        const ragAbd = clamp(Number(L.a) || 0, -1.2, 1.2);
        const ragFlex = clamp(Number(L.b) || 0, 0.05, 2.15);
        // Weight archetype strongly so face-down & face-up both keep rich variety, while preserving rag motion
        abd = clamp(lerp(abd, ragAbd + crossImpact * side * 0.22, 0.32), -1.24, 1.24);
        flex = clamp(lerp(flex, ragFlex, 0.28), 0.05, 2.18);
      } else {
        abd = clamp(abd + crossImpact * side * 0.24, -1.24, 1.24);
      }

      // Face-down bodies can drape an arm slightly underneath or splayed/overhead — avoid clipping through the back
      if (faceDown && drape) {
        flex = clamp(flex * 0.78 + range(-0.18, 0.28), 0.28, 1.65);
        abd = clamp(abd - 0.35, -1.18, 0.95);
        drape = false;
      }

      return { side, abd, flex, lift, drape, archIdx: archIndices[idx] };
    });

    // Hard anti-twin-90-degree asymmetry safeguard:
    // Guarantee left and right arms are unmistakably distinct in shoulder abduction or elbow flexion
    const abdDiff = Math.abs(armParams[0].abd - armParams[1].abd);
    const flexDiff = Math.abs(armParams[0].flex - armParams[1].flex);
    const bothRightAngled =
      armParams[0].flex > 0.90 && armParams[0].flex < 1.65 &&
      armParams[1].flex > 0.90 && armParams[1].flex < 1.65;
    if (bothRightAngled || (abdDiff < 0.34 && flexDiff < 0.42)) {
      const adjustIdx = rnd() < 0.5 ? 0 : 1;
      if (armParams[adjustIdx].flex > 0.85) {
        armParams[adjustIdx].flex = range(0.08, 0.42);
        armParams[adjustIdx].abd = clamp(armParams[adjustIdx].abd + (adjustIdx ? -0.48 : 0.48), -1.18, 1.18);
      } else {
        armParams[adjustIdx].flex = range(1.38, 2.05);
        armParams[adjustIdx].abd = clamp(armParams[adjustIdx].abd + (adjustIdx ? 0.42 : -0.42), -1.18, 1.18);
      }
    }

    const arms = [];
    // Helper to project a 2D corpse-plane angle around the spine into world XY
    // At rest: spineFwdXY is +head, spineRightXY is +right (when face-up: chestBasis.y points left or right)
    // Wait: let's verify handedness of chestBasis!
    // When face-up: chestBase.z = spineFwdXY = (co, si, 0), chestBase.x = (0, 0, +1).
    // cross(z, x) = (co, si, 0) x (0, 0, 1) = (si, -co, 0) = -spineRightXY!
    // In game coordinates (+X right, +Y down, +Z up):
    // For a standing player facing +X: forward=(1,0,0), up=(0,0,1), right=cross(up, forward)=(0,1,0)=+Y.
    // On a face-up corpse with head at +X: spineDir=(1,0,0), chestNormal=(0,0,1).
    // Right shoulder of a person lying on their back with head at +X is at -Y (since looking from above, their right side is at top = -Y)!
    // Check cross(chestBasis.z, chestBasis.x) = (1,0,0) x (0,0,1) = (0, -1, 0) = -Y!
    // And on a face-down corpse with head at +X: spineDir=(1,0,0), chestNormal=(0,0,-1).
    // Right shoulder of a person lying face-down with head at +X is at +Y!
    // Check cross(chestBasis.z, chestBasis.x) = (1,0,0) x (0,0,-1) = (0, +1, 0) = +Y!
    // SO `chestBasis.y` IS ALWAYS THE PERSON'S ANATOMICAL RIGHT (+side = +1), AND `-chestBasis.y` IS ALWAYS ANATOMICAL LEFT (-side = -1)!
    // That matches living player `M.postureFrame` (`y = right`, `side = -1` left, `side = +1` right) 100%!
    const woundHoldTarget = c && c.fall && c.fall.hold ? c.fall.hold : null;

    for (let i = 0; i < 2; i++) {
      const ap = armParams[i];
      const side = ap.side; // -1 = left, +1 = right
      // Shoulder socket mounted cleanly on rolled 3D ribcage
      const shoulder = add(
        chest,
        add(
          mul(chestBasis.y, side * torsoWidth * 0.86),
          add(
            mul(chestBasis.z, torsoLength * 0.34),
            mul(chestBasis.x, 0.35 * modelScale)
          )
        )
      );
      shoulder.z = Math.max(3.2 * modelScale, shoulder.z);

      // Compute outward arm direction in the ground plane relative to the body's anatomical side
      const sideOutXY = norm(pt(chestBasis.y.x * side, chestBasis.y.y * side, 0), mul(spineRightXY, side));
      const headDirXY = spineFwdXY;
      // abd = 0 -> straight out along sideOutXY
      // abd < 0 -> swung up toward headDirXY
      // abd > 0 -> swung down toward -headDirXY (hips)
      const uCos = Math.cos(ap.abd);
      const uSin = Math.sin(ap.abd);
      const upperDirXY = norm(
        add(mul(sideOutXY, uCos), mul(headDirXY, -uSin)),
        sideOutXY
      );

      // Elbow naturally bends inward toward head/chest (anatomical hinge direction)
      // For sideOutXY + (-headDirXY), bending inward rotates upperDirXY toward headDirXY (when arm is down)
      // or toward -sideOutXY (across torso). Specifically, in the (sideOutXY, headDirXY) 2D basis:
      // upper angle from sideOutXY toward -headDirXY is `ap.abd`.
      // Anatomical flexion folds the forearm inward toward the chest midline (-sideOutXY) and up toward head!
      // That corresponds to decreasing the angle from `sideOutXY` by `ap.flex` (rotating toward +headDirXY, then -sideOutXY).
      const foreAngle = ap.abd - ap.flex;
      const foreDirXY = norm(
        add(mul(sideOutXY, Math.cos(foreAngle)), mul(headDirXY, -Math.sin(foreAngle))),
        headDirXY
      );

      const elbowZ = clamp(
        (3.1 + ap.lift * 0.75 + standing * 11.5) * modelScale,
        2.7 * modelScale,
        shoulder.z + 3.2 * modelScale
      );
      const dz1 = clamp(elbowZ - shoulder.z, -R.upper * 0.65, R.upper * 0.65);
      const horiz1 = Math.sqrt(Math.max(1e-4, R.upper * R.upper - dz1 * dz1));
      const elbow = pt(
        shoulder.x + upperDirXY.x * horiz1,
        shoulder.y + upperDirXY.y * horiz1,
        shoulder.z + dz1
      );

      // Hand resting Z: if draped over chest/stomach on a face-up body, lift gently onto torso surface!
      let targetHandZ = (2.7 + standing * 10.0) * modelScale;
      let fist = pt(
        elbow.x + foreDirXY.x * R.fore,
        elbow.y + foreDirXY.y * R.fore,
        targetHandZ
      );

      // Check if wound-hold applies to this arm
      if (woundHoldTarget && ((woundHoldTarget.arm === 0 && side < 0) || (woundHoldTarget.arm === 1 && side > 0)) && !faceDown) {
        const wLocalX = (Number(woundHoldTarget.x) || 0) * 0.72 * modelScale;
        const wLocalY = (Number(woundHoldTarget.y) || 0) * 0.72 * modelScale;
        const wTarget = add(
          chest,
          add(
            mul(chestBasis.z, wLocalX * 0.5),
            add(mul(chestBasis.y, wLocalY * 0.5), mul(chestBasis.x, torsoDepth * 0.76))
          )
        );
        const reachVec = sub(wTarget, shoulder);
        const reachDist = len(reachVec);
        const maxReach = (R.upper + R.fore) * 0.96;
        if (reachDist > 2 && reachDist < maxReach) {
          fist = wTarget;
          const mid = mix(shoulder, fist, 0.5);
          const halfD = reachDist * 0.5;
          const hBend = Math.sqrt(Math.max(0.25, R.upper * R.upper - halfD * halfD));
          const pole = norm(add(mul(sideOutXY, 0.85), mul(worldUp, -0.35)), sideOutXY);
          const perp = norm(sub(pole, mul(norm(reachVec), dot(pole, norm(reachVec)))), sideOutXY);
          const solvedElbow = add(mid, mul(perp, hBend));
          solvedElbow.z = Math.max(2.9 * modelScale, solvedElbow.z);
          elbow.x = solvedElbow.x;
          elbow.y = solvedElbow.y;
          elbow.z = solvedElbow.z;
        }
      } else {
        // Compute torso envelope check so draped hands rest cleanly ON the chest instead of clipping through it
        const relHand = sub(fist, chest);
        const handAlongSpine = dot(relHand, chestBasis.z);
        const handAcross = Math.abs(dot(relHand, chestBasis.y));
        const overTorso = !faceDown && handAlongSpine > -torsoLength * 1.15 && handAlongSpine < torsoLength * 0.95 && handAcross < torsoWidth * 0.85;
        if (overTorso || ap.drape) {
          targetHandZ = Math.max(targetHandZ, chest.z + torsoDepth * 0.62);
        }
        const dz2 = clamp(targetHandZ - elbow.z, -R.fore * 0.72, R.fore * 0.72);
        const horiz2 = Math.sqrt(Math.max(1e-4, R.fore * R.fore - dz2 * dz2));
        fist = pt(
          elbow.x + foreDirXY.x * horiz2,
          elbow.y + foreDirXY.y * horiz2,
          Math.max(2.5 * modelScale, elbow.z + dz2)
        );
      }

      arms.push({
        side,
        shoulder,
        elbow,
        fist,
        widths: [R.upperW, (R.upperW + R.foreW) * 0.5, R.foreW * 0.88],
        foreWidth: R.foreW,
        handDiameter: R.hand,
      });
    }

    // 5. Anatomically Structured 3D Legs (6 pair modes guided by physical landing state)
    let legMode = PLAYER_CORPSE_LEG_MODES[Math.floor(rnd() * PLAYER_CORPSE_LEG_MODES.length)];
    if (landingState === 'side_roll') {
      legMode = rnd() < 0.72 ? 'side_recovery' : 'frog';
    } else if (landingState === 'crumple_knees') {
      legMode = rnd() < 0.55 ? 'frog' : (faceDown ? 'soft_tuck' : 'tented');
    } else if (landingState === 'sprawl_back') {
      legMode = rnd() < 0.55 ? 'wide_sprawl' : 'extended';
    } else if (landingState === 'twisted_collapse') {
      legMode = rnd() < 0.55 ? 'side_recovery' : 'soft_tuck';
    } else if (landingState === 'skid_slide') {
      legMode = rnd() < 0.60 ? 'extended' : 'wide_sprawl';
    } else if (landingState === 'face_plant') {
      legMode = rnd() < 0.55 ? 'frog' : 'wide_sprawl';
    }
    const activeLegIdx = rnd() < 0.5 ? 0 : 1;
    const downDirXY = mul(spineFwdXY, -1); // pelvis -> feet direction

    const legs = [];
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1; // -1 = left, +1 = right
      const hip = add(
        pelvis,
        add(
          mul(hipBasis.y, side * torsoWidth * 0.45),
          mul(hipBasis.z, -1.2 * modelScale)
        )
      );
      hip.z = Math.max(3.2 * modelScale, hip.z);

      const sideOutXY = norm(pt(hipBasis.y.x * side, hipBasis.y.y * side, 0), mul(spineRightXY, side));
      const ragLeg = rag && rag.limbs[i + 2];

      let splay = range(0.08, 0.26); // outward hip angle from straight down body
      let kneeTent = range(0.04, 0.18); // knee elevation bend (0 = flat, 1 = high tented knee)
      let shinInward = range(0.0, 0.12); // natural knee bend angle in ground plane
      let kneeOutRoll = range(0.18, 0.48); // outward roll of kneecap & foot
      let sweepSide = 0; // optional unified side-recovery leg sweep (both legs curve toward roll side)

      const isPrimary = i === activeLegIdx;
      if (legMode === 'extended') {
        splay = isPrimary ? range(0.14, 0.36) : range(0.04, 0.18);
        kneeTent = range(0.02, 0.14);
        shinInward = isPrimary ? range(0.10, 0.34) : range(0.0, 0.10);
        kneeOutRoll = range(0.28, 0.65);
      } else if (legMode === 'tented') {
        if (isPrimary && !faceDown) {
          splay = range(0.32, 0.68);
          kneeTent = range(0.58, 0.94);
          shinInward = range(0.42, 0.92);
          kneeOutRoll = range(0.22, 0.48);
        } else {
          splay = range(0.08, 0.28);
          kneeTent = range(0.05, 0.22);
          shinInward = range(0.05, 0.22);
          kneeOutRoll = range(0.34, 0.72);
        }
      } else if (legMode === 'frog') {
        // Bold figure-4 / runner's bend: one knee drawn wide out with shin folded cleanly back toward midline
        if (isPrimary) {
          splay = range(0.68, 1.14);
          kneeTent = faceDown ? range(0.08, 0.22) : range(0.18, 0.42);
          shinInward = range(0.88, 1.48);
          kneeOutRoll = range(0.62, 0.98);
        } else {
          splay = range(0.05, 0.22);
          kneeTent = range(0.03, 0.14);
          shinInward = range(0.02, 0.16);
          kneeOutRoll = range(0.26, 0.58);
        }
      } else if (legMode === 'wide_sprawl') {
        splay = isPrimary ? range(0.46, 0.82) : range(0.22, 0.48);
        kneeTent = isPrimary ? range(0.10, 0.28) : range(0.04, 0.16);
        shinInward = isPrimary ? range(0.38, 0.76) : range(0.08, 0.28);
        kneeOutRoll = range(0.44, 0.82);
      } else if (legMode === 'side_recovery') {
        // Dramatic side-lying / recovery sweep: top leg bends forward-outward, bottom leg trails softly behind
        sweepSide = rollSign;
        if (isPrimary) {
          splay = range(0.58, 0.98);
          kneeTent = faceDown ? range(0.10, 0.26) : range(0.24, 0.54);
          shinInward = range(0.76, 1.32);
          kneeOutRoll = range(0.48, 0.84);
        } else {
          splay = range(0.12, 0.34);
          kneeTent = range(0.04, 0.18);
          shinInward = range(0.22, 0.56);
          kneeOutRoll = range(0.24, 0.52);
        }
      } else {
        // soft_tuck: asymmetric relaxed bend with one knee clearly cocked outward & shin angled back
        splay = isPrimary ? range(0.48, 0.86) : range(0.10, 0.28);
        kneeTent = faceDown ? range(0.08, 0.22) : range(0.22, 0.48);
        shinInward = isPrimary ? range(0.62, 1.15) : range(0.10, 0.32);
        kneeOutRoll = range(0.34, 0.72);
      }

      if (ragLeg) {
        splay = clamp(lerp(splay, Math.max(0.04, Number(ragLeg.a) || 0.12), 0.22), 0.04, 1.18);
        kneeTent = clamp(lerp(kneeTent, clamp((Number(ragLeg.b) || 0) * 0.72, 0, 0.92), 0.22), 0.02, 0.94);
      }
      // Subtle impact drift downwind (never crossing hip socket)
      splay = clamp(splay + crossImpact * side * 0.08, 0.04, 1.18);
      // Allow true figure-4 knee flexion while preventing the ankle from crossing behind the opposite leg
      const maxInward = splay + 0.42;
      shinInward = Math.min(shinInward, maxInward);

      const bendOutXY = sweepSide !== 0
        ? norm(pt(hipBasis.y.x * sweepSide, hipBasis.y.y * sweepSide, 0), sideOutXY)
        : sideOutXY;
      const thighAngle = sweepSide !== 0 ? (isPrimary ? splay : splay * 0.65) : splay;
      const thighDirXY = norm(
        add(mul(downDirXY, Math.cos(thighAngle)), mul(bendOutXY, Math.sin(thighAngle))),
        downDirXY
      );
      const shinAngle = thighAngle - shinInward;
      const shinDirXY = norm(
        add(mul(downDirXY, Math.cos(shinAngle)), mul(bendOutXY, Math.sin(shinAngle))),
        downDirXY
      );

      // True 3D knee height with exact Pythagorean horizontal foreshortening
      const kneeRise = (faceDown ? kneeTent * 2.2 : kneeTent * 6.8) * f * modelScale;
      const kneeZ = (3.4 + standing * 4.5) * modelScale + kneeRise;
      const ankleZ = (2.3 + standing * 0.8 + (faceDown ? 0.5 : 0)) * modelScale;

      const tDz = clamp(kneeZ - hip.z, -R.thigh * 0.65, R.thigh * 0.72);
      const tHoriz = Math.sqrt(Math.max(1e-4, R.thigh * R.thigh - tDz * tDz));
      const knee = pt(
        hip.x + thighDirXY.x * tHoriz,
        hip.y + thighDirXY.y * tHoriz,
        hip.z + tDz
      );

      const sDz = clamp(ankleZ - knee.z, -R.shin * 0.74, R.shin * 0.65);
      const sHoriz = Math.sqrt(Math.max(1e-4, R.shin * R.shin - sDz * sDz));
      const ankle = pt(
        knee.x + shinDirXY.x * sHoriz,
        knee.y + shinDirXY.y * sHoriz,
        Math.max(2.0 * modelScale, knee.z + sDz)
      );

      // True anterior knee direction for tactical knee pad alignment
      const legAxis = norm(sub(hip, ankle), downDirXY);
      const baseKneeFront = norm(
        rotateAroundAxis(hipBasis.x, legAxis, side * kneeOutRoll * 0.65),
        hipBasis.x
      );
      const kneeForward = norm(sub(baseKneeFront, mul(legAxis, dot(baseKneeFront, legAxis))), hipBasis.x);

      // Natural dead combat boot orientation (relaxed outward ankle flop & soft plantarflexion)
      const footFlopRoll = (faceDown ? 0.42 : 0.58) * kneeOutRoll + range(0.08, 0.24);
      const footPitchBias = faceDown ? range(0.25, 0.55) : range(0.32, 0.62);
      const bootAxes = buildCorpseBootAxes(knee, ankle, kneeForward, side, faceDown, footFlopRoll, footPitchBias);
      const bootHeading = Math.atan2(bootAxes.x.y, bootAxes.x.x);

      legs.push({
        hip,
        knee,
        ankle,
        heading: bootHeading,
        kneeForward,
        bootAxes,
        roll: side * footFlopRoll,
        pitch: footPitchBias,
        corpseBoot: true,
        thighW: R.thighW,
        shinW: R.shinW,
      });
    }

    // Preserve particle beam death leg kick animation when active
    if (c && c.particleBeamDeath && typeof particleBeamLegKick === 'function') {
      const kick = particleBeamLegKick(c);
      for (const leg of legs) {
        leg.knee.z += 12 * kick;
        leg.ankle.z += 22 * kick;
        leg.knee.x += co * 12 * kick * rawScale;
        leg.knee.y += si * 12 * kick * rawScale;
        leg.ankle.x += co * 27 * kick * rawScale;
        leg.ankle.y += si * 27 * kick * rawScale;
      }
    }

    const solvedPose = {
      head,
      chest,
      pelvis,
      arms,
      legs,
      forward: chestBasis.x,
      up: chestBasis.z,
      chestBasis,
      hipBasis,
      headBasis,
      torsoWidth,
      torsoLength,
      torsoDepth,
      headRadius,
      yaw,
      isPlayerCorpse: true,
      corpseFallProgress: f,
      faceDown,
      bodyRoll,
      landingState,
      legMode,
      armArchetypes: [armParams[0].archIdx, armParams[1].archIdx],
      armAbductions: [armParams[0].abd, armParams[1].abd],
      armFlexions: [armParams[0].flex, armParams[1].flex],
    };

    // Enforce true 3D anatomical floor collision & terrain slope conformance
    return resolveCorpseFloorCollision(solvedPose, {
      floorHeightFn: options.floorHeightFn || null,
      physState,
      hasJetpack: !!(c && c.id && c.id.jetpack && !(c.isCharred || (c.id && c.id.isCharred))),
      hasArmor: !!(c && c.id && c.id.explosiveArmor && !(c.isCharred || (c.id && c.id.isCharred))),
      faceDown,
      modelScale,
      standing,
    });
  }

  // ---------------------------------------------------------------------------
  // 3D CORPSE FLOOR COLLISION, TERRAIN CONFORMANCE & IMPACT PHYSICS
  // ---------------------------------------------------------------------------
  const CORPSE_LANDING_STATES = Object.freeze([
    'sprawl_back',
    'crumple_knees',
    'side_roll',
    'face_plant',
    'twisted_collapse',
    'skid_slide',
  ]);

  function selectCorpseLandingState(c, seed, faceDown, crossImpact) {
    const rnd = makePrng((seed ^ 0x51f2b3a9) >>> 0);
    const impulse = Math.hypot(
      Number(c && c.vx) || 0,
      Number(c && c.vy) || 0
    ) + (Number(c && c.fall && c.fall.impulse) || 0);
    const r = rnd();
    if (impulse > 3.2 && r < 0.52) return 'skid_slide';
    if (faceDown) {
      if (r < 0.36) return 'face_plant';
      if (r < 0.62) return 'side_roll';
      if (r < 0.82) return 'crumple_knees';
      return 'twisted_collapse';
    }
    if (Math.abs(crossImpact) > 0.45 && r < 0.44) return 'side_roll';
    if (r < 0.24) return 'sprawl_back';
    if (r < 0.46) return 'crumple_knees';
    if (r < 0.66) return 'side_roll';
    if (r < 0.85) return 'twisted_collapse';
    return 'skid_slide';
  }

  function sampleLocalFloor(floorHeightFn, lx, ly) {
    if (typeof floorHeightFn !== 'function') return 0;
    const v = Number(floorHeightFn(lx, ly));
    return Number.isFinite(v) ? v : 0;
  }

  function sampleLocalFloorNormal(floorHeightFn, lx, ly, step = 4.0) {
    if (typeof floorHeightFn !== 'function') return pt(0, 0, 1);
    const hx1 = sampleLocalFloor(floorHeightFn, lx + step, ly);
    const hx0 = sampleLocalFloor(floorHeightFn, lx - step, ly);
    const hy1 = sampleLocalFloor(floorHeightFn, lx, ly + step);
    const hy0 = sampleLocalFloor(floorHeightFn, lx, ly - step);
    const dzdx = (hx1 - hx0) / (2 * step);
    const dzdy = (hy1 - hy0) / (2 * step);
    return norm(pt(-dzdx, -dzdy, 1), pt(0, 0, 1));
  }

  /**
   * Creates deterministic 3D floor-interaction physics state for any corpse.
   * Models sequential limb/pelvis/chest/head ground strikes, damped restitution
   * bounces, slope-driven sliding/rolling, and static friction lock.
   */
  function createCorpseFloorPhysics(c, options = {}) {
    const seed = ensurePlayerCorpseSeed(c, options.seed);
    const rnd = makePrng((seed ^ 0x9e3779b9) >>> 0);
    const faceDown = !!(c && (c.backFacing || (c.fall && c.fall.faceDown)));
    const crossImpact = clamp(Math.sin((Number(c && c.bA) || 0) - (Number(c && c.aA) || 0)), -1, 1);
    const landingState = options.landingState || selectCorpseLandingState(c, seed, faceDown, crossImpact);
    const alreadySettled = !!(options.settled || (c && c.fP >= 0.999 && (!c.fall || c.fall.done) && !c.fall3D));

    const hitAngle = Number(c && (c.bA !== undefined ? c.bA : c.aA)) || 0;
    const baseImpulse = Number(c && c.fall && c.fall.impulse) || 0;
    const slideBoost = landingState === 'skid_slide' ? 1.55 : landingState === 'sprawl_back' ? 1.15 : 0.85;
    const initSpeed = alreadySettled ? 0 : clamp((baseImpulse * 0.55 + (0.45 + rnd() * 0.95)) * slideBoost, 0, 4.8);

    const makeBodyPart = (delayFrames, initDropZ, initVz, restitution, maxBounces) => ({
      delay: alreadySettled ? 0 : delayFrames,
      z: alreadySettled ? 0 : initDropZ,
      vz: alreadySettled ? 0 : initVz,
      restitution,
      bounces: alreadySettled ? maxBounces : 0,
      maxBounces,
      contacted: alreadySettled,
      impactPulse: 0,
    });

    // Sequential anatomical contact cadence:
    // knees/feet strike first -> pelvis thuds -> chest/shoulders follow -> head slap & trailing arms flop
    const forwardOrder = faceDown;
    return {
      seed,
      landingState,
      age: 0,
      settled: alreadySettled,
      slideVx: Math.cos(hitAngle) * initSpeed,
      slideVy: Math.sin(hitAngle) * initSpeed,
      rollOffset: 0,
      rollVel: alreadySettled ? 0 : (crossImpact * 0.045 + (rnd() - 0.5) * 0.03),
      slopeNormal: pt(0, 0, 1),
      slopeGrade: 0,
      parts: {
        pelvis: makeBodyPart(forwardOrder ? 5 : 3, 2.2, -0.52, 0.22, 2),
        chest: makeBodyPart(forwardOrder ? 3 : 6, 3.4, -0.68, 0.24, 2),
        head: makeBodyPart(forwardOrder ? 7 : 9, 4.2, -0.78, 0.30, 3),
        armL: makeBodyPart(6 + Math.floor(rnd() * 4), 3.6, -0.64, 0.32, 3),
        armR: makeBodyPart(8 + Math.floor(rnd() * 4), 4.0, -0.70, 0.32, 3),
        legL: makeBodyPart(2 + Math.floor(rnd() * 3), 2.4, -0.48, 0.26, 2),
        legR: makeBodyPart(3 + Math.floor(rnd() * 3), 2.8, -0.52, 0.26, 2),
      },
      // Contact dust / thud event counters for callers or diagnostics
      totalContacts: alreadySettled ? 7 : 0,
    };
  }

  /**
   * Advances 3D corpse floor-impact physics by dt (60Hz frame units, default 1).
   * Applies gravity, damped ground bounce, slope tangent pull, surface friction,
   * and roll damping while keeping every contact physically bounded.
   */
  function stepCorpseFloorPhysics(state, c, floorHeightFn, dt = 1) {
    if (!state) return null;
    const stepDt = clamp(Number(dt) || 1, 0.25, 2.5);
    const normal = sampleLocalFloorNormal(floorHeightFn, 0, 0, 6.0);
    state.slopeNormal = normal;
    const slopeSin = Math.hypot(normal.x, normal.y);
    state.slopeGrade = slopeSin;

    if (state.settled) return state;

    state.age += stepDt;
    const fallProg = c && Number.isFinite(c.fP) ? clamp(c.fP, 0, 1) : 1;
    // Wait until the body approaches the floor (~55% of fall) before triggering floor bounce contacts
    const contactReady = fallProg >= 0.55 || !c || !c.fall || c.fall.done;
    const gravity = 0.24 * stepDt;
    let activeCount = 0;

    const partKeys = Object.keys(state.parts);
    for (let i = 0; i < partKeys.length; i++) {
      const key = partKeys[i];
      const bp = state.parts[key];
      bp.impactPulse *= Math.pow(0.76, stepDt);
      if (!contactReady) {
        activeCount++;
        continue;
      }
      if (bp.delay > 0) {
        bp.delay = Math.max(0, bp.delay - stepDt);
        activeCount++;
        continue;
      }
      if (bp.contacted && bp.z <= 0.015 && Math.abs(bp.vz) <= 0.045) {
        bp.z = 0;
        bp.vz = 0;
        continue;
      }
      bp.vz -= gravity;
      bp.z += bp.vz * stepDt;
      if (bp.z <= 0) {
        bp.z = 0;
        const impactSpd = Math.abs(bp.vz);
        if (!bp.contacted) {
          bp.contacted = true;
          state.totalContacts++;
        }
        if (impactSpd > 0.12 && bp.bounces < bp.maxBounces) {
          bp.vz = impactSpd * bp.restitution;
          bp.bounces++;
          bp.impactPulse = Math.min(1, impactSpd * 0.9);
          // Torso/head ground slap imparts a subtle secondary roll impulse
          if (key === 'chest' || key === 'pelvis') {
            state.rollVel += (state.rollVel >= 0 ? 1 : -1) * impactSpd * 0.018;
          }
          activeCount++;
        } else {
          bp.vz = 0;
        }
      } else {
        activeCount++;
      }
    }

    // Slope gravity tangent acceleration & ground Coulomb/viscous friction
    // Downhill tangent vector in XY is proportional to (normal.x, normal.y) since normal = (-dz/dx, -dz/dy, 1)
    const staticFrictionThreshold = 0.16; // ~9 deg slope holds static corpse; steeper slopes slide gently
    if (contactReady) {
      if (slopeSin > staticFrictionThreshold) {
        const slopeAccel = (slopeSin - staticFrictionThreshold) * 0.18 * stepDt;
        state.slideVx += (normal.x / slopeSin) * slopeAccel;
        state.slideVy += (normal.y / slopeSin) * slopeAccel;
      }
      const friction = Math.pow(0.84, stepDt);
      state.slideVx *= friction;
      state.slideVy *= friction;
      const slideSpd = Math.hypot(state.slideVx, state.slideVy);
      if (slideSpd < 0.035 && slopeSin <= staticFrictionThreshold + 0.04) {
        state.slideVx = 0;
        state.slideVy = 0;
      } else if (c && Number.isFinite(c.x) && Number.isFinite(c.y)) {
        const dx = state.slideVx * stepDt;
        const dy = state.slideVy * stepDt;
        if (typeof c._floorCanMove === 'function') {
          if (c._floorCanMove(c.x + dx, c.y)) c.x += dx; else state.slideVx *= -0.25;
          if (c._floorCanMove(c.x, c.y + dy)) c.y += dy; else state.slideVy *= -0.25;
        } else {
          c.x += dx;
          c.y += dy;
        }
        if (slideSpd > 0.05) activeCount++;
      }

      // Secondary roll oscillation damped cleanly by shoulder/hip ground contact
      state.rollVel += (-state.rollOffset * 0.08) * stepDt;
      state.rollVel *= Math.pow(0.82, stepDt);
      state.rollOffset = clamp(state.rollOffset + state.rollVel * stepDt, -0.35, 0.35);
      if (Math.abs(state.rollVel) > 0.004 || Math.abs(state.rollOffset) > 0.015) {
        activeCount++;
      } else {
        state.rollVel = 0;
      }
    }

    if (contactReady && activeCount === 0 && state.age >= 12) {
      state.settled = true;
    } else if (state.age >= 90) {
      // Deterministic safety cap so bodies always settle cleanly for ground stamping
      for (const k of partKeys) {
        state.parts[k].z = 0;
        state.parts[k].vz = 0;
        state.parts[k].contacted = true;
      }
      state.slideVx = 0;
      state.slideVy = 0;
      state.rollVel = 0;
      state.settled = true;
    }
    return state;
  }

  /**
   * Bone-length-preserving floor lift for a single segment (a -> b).
   * Raises b.z to targetZ while adjusting horizontal span cleanly along the
   * segment direction so bones neither stretch nor clip through the floor.
   */
  function liftSegmentEndToFloor(a, b, targetZ, origLen) {
    if (!a || !b || b.z >= targetZ) return;
    const dz = targetZ - a.z;
    const maxLen = Math.max(0.5, origLen);
    const clampedDz = clamp(dz, -maxLen * 0.96, maxLen * 0.96);
    const targetHoriz = Math.sqrt(Math.max(1e-4, maxLen * maxLen - clampedDz * clampedDz));
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const curHoriz = Math.hypot(dx, dy);
    if (curHoriz > 1e-4) {
      const scale = targetHoriz / curHoriz;
      b.x = a.x + dx * scale;
      b.y = a.y + dy * scale;
    }
    b.z = a.z + clampedDz;
    // If targetZ is still higher than max reachable from a (e.g. steep curb), honor floor clearance strictly
    if (b.z < targetZ) b.z = targetZ;
  }

  /**
   * Computes lowest Z corner of a detailed combat boot relative to its ankle.
   * Matches player_boot_detailed local bounds: X in [-0.62, 1.38], Y in [-0.46, 0.46], Z in [-0.95, 0.72]
   * scaled by (footLen * 0.56, footW * 0.46, bootH).
   */
  function computeBootLowestPoint(ankle, bootAxes, footLen, footW, bootH) {
    const sx = footLen * 0.56;
    const sy = footW * 0.46;
    const sz = bootH;
    const corners = [
      [-0.62, -0.44, -0.95], // heel left sole
      [-0.62,  0.44, -0.95], // heel right sole
      [ 1.38, -0.36, -0.92], // toe left sole
      [ 1.38,  0.36, -0.92], // toe right sole
      [ 1.38,  0.00,  0.10], // toe cap tip
      [-0.62,  0.00,  0.20], // heel counter back
    ];
    let worstDelta = 0;
    let worstPt = ankle;
    for (let i = 0; i < corners.length; i++) {
      const c = corners[i];
      const wx = ankle.x + bootAxes.x.x * c[0] * sx + bootAxes.y.x * c[1] * sy + bootAxes.z.x * c[2] * sz;
      const wy = ankle.y + bootAxes.x.y * c[0] * sx + bootAxes.y.y * c[1] * sy + bootAxes.z.y * c[2] * sz;
      const wz = ankle.z + bootAxes.x.z * c[0] * sx + bootAxes.y.z * c[1] * sy + bootAxes.z.z * c[2] * sz;
      const delta = wz - ankle.z;
      if (delta < worstDelta) {
        worstDelta = delta;
        worstPt = pt(wx, wy, wz);
      }
    }
    return { worstDelta, worstPt };
  }

  /**
   * True 3D anatomical floor-collision & terrain-conformance solver for corpses.
   * Works on BOTH player and non-player 3D skeletons, both at rest and mid-fall.
   * Guarantees zero floor clipping for head, rolled torso, jetpack, pelvis,
   * elbows, gloves, knees, bunched cuffs, and combat boot toes/heels.
   */
  function resolveCorpseFloorCollision(pose, options = {}) {
    if (!pose || !pose.pelvis || !pose.chest || !pose.head) return pose;
    const floorHeightFn = typeof options.floorHeightFn === 'function' ? options.floorHeightFn : null;
    const phys = options.physState || null;
    const modelScale = Number.isFinite(options.modelScale) ? options.modelScale : 1;
    const standing = clamp(Number(options.standing) || 0, 0, 1);
    const hasJetpack = !!options.hasJetpack;
    const hasArmor = !!options.hasArmor;

    const headR = (Number(pose.headRadius) || 5.5 * modelScale);
    const torsoW = (Number(pose.torsoWidth) || 10.5 * modelScale);
    const torsoD = (Number(pose.torsoDepth) || 6.5 * modelScale);
    const torsoL = (Number(pose.torsoLength) || 8.0 * modelScale);

    // Derive chest & hip bases if missing (e.g. non-player 3D corpses or mid-fall blends)
    const spineRaw = norm(sub(pose.head, pose.pelvis), pt(1, 0, 0));
    const chestB = pose.chestBasis || buildCorpseBasis(spineRaw, pose.forward || pt(0, 0, 1));
    const hipB = pose.hipBasis || chestB;

    // 1. Exact oriented vertical half-extents of pelvis, torso (+ jetpack/armor), and head sphere
    const hipHalfZ = Math.max(
      2.6 * modelScale,
      Math.abs(hipB.x.z) * torsoD * 0.48 + Math.abs(hipB.y.z) * torsoW * 0.42 + Math.abs(hipB.z.z) * torsoL * 0.30
    );
    const torsoBaseHalfZ = Math.max(
      3.0 * modelScale,
      Math.abs(chestB.x.z) * torsoD * 0.56 + Math.abs(chestB.y.z) * torsoW * 0.48 + Math.abs(chestB.z.z) * torsoL * 0.42
    );
    // When lying face-up (+chestB.x.z > 0), jetpack / armor back plate sits on -chestB.x and props the torso up!
    const backDownFactor = Math.max(0, chestB.x.z);
    const jetpackExtraZ = hasJetpack ? backDownFactor * 3.6 * modelScale : 0;
    const armorExtraZ = hasArmor ? (Math.abs(chestB.x.z) * 0.9 * modelScale) : 0;
    const chestHalfZ = torsoBaseHalfZ + jetpackExtraZ + armorExtraZ;
    const headHalfZ = headR * 1.03;

    // Bounce lifts from live floor physics (0 when settled)
    const pBounce = phys && phys.parts && phys.parts.pelvis ? phys.parts.pelvis.z : 0;
    const cBounce = phys && phys.parts && phys.parts.chest ? phys.parts.chest.z : 0;
    const hBounce = phys && phys.parts && phys.parts.head ? phys.parts.head.z : 0;

    const pelvisFloor = sampleLocalFloor(floorHeightFn, pose.pelvis.x, pose.pelvis.y);
    const chestFloor = sampleLocalFloor(floorHeightFn, pose.chest.x, pose.chest.y);
    const headFloor = sampleLocalFloor(floorHeightFn, pose.head.x, pose.head.y);

    // Conformance lift: on slopes, shift joints smoothly with local floor height so downhill limbs don't hover
    const terrainWeight = 1 - standing * 0.85;
    const targetPelvisZ = Math.max(pose.pelvis.z + pelvisFloor * terrainWeight, pelvisFloor + hipHalfZ) + pBounce;
    const targetChestZ = Math.max(pose.chest.z + chestFloor * terrainWeight, chestFloor + chestHalfZ) + cBounce;
    const targetHeadZ = Math.max(pose.head.z + headFloor * terrainWeight, headFloor + headHalfZ) + hBounce;

    const dPelvisZ = targetPelvisZ - pose.pelvis.z;
    const dChestZ = targetChestZ - pose.chest.z;
    const dHeadZ = targetHeadZ - pose.head.z;

    pose.pelvis.z = targetPelvisZ;
    pose.chest.z = targetChestZ;
    pose.head.z = targetHeadZ;

    // Re-align torso/hip/head bases to the slope-conformed 3D spine & terrain normal
    if (floorHeightFn || Math.abs(dChestZ - dPelvisZ) > 0.25 || Math.abs(dHeadZ - dChestZ) > 0.25) {
      const conformedSpine = norm(sub(pose.head, pose.pelvis), chestB.z);
      const slopeN = sampleLocalFloorNormal(floorHeightFn, pose.chest.x, pose.chest.y, 5.0);
      // Tilt front normal gently toward floor normal on slopes when resting
      const frontRef = (pose.faceDown ? mul(slopeN, -1) : slopeN);
      const blendedFront = norm(mix(chestB.x, frontRef, 0.35 * terrainWeight), chestB.x);
      const newChestB = buildCorpseBasis(conformedSpine, blendedFront);
      if (pose.chestBasis) pose.chestBasis = newChestB;
      pose.forward = newChestB.x;
      pose.up = newChestB.z;
      if (pose.hipBasis) {
        const hipFront = norm(mix(hipB.x, frontRef, 0.35 * terrainWeight), hipB.x);
        pose.hipBasis = buildCorpseBasis(conformedSpine, hipFront);
      }
      if (pose.headBasis) {
        const headSpine = norm(sub(pose.head, pose.chest), conformedSpine);
        const hFront = norm(mix(pose.headBasis.x, frontRef, 0.25 * terrainWeight), pose.headBasis.x);
        pose.headBasis = buildCorpseBasis(headSpine, hFront);
      }
    }

    // 2. Arms: shift shoulders with chest lift, then solve elbow & hand floor clearance preserving bone lengths
    const arms = pose.arms || [];
    for (let i = 0; i < arms.length; i++) {
      const arm = arms[i];
      if (!arm || !arm.shoulder || !arm.elbow) continue;
      const hand = arm.fist || arm.hand;
      const uLen = dist3(arm.shoulder, arm.elbow);
      const fLen = hand ? dist3(arm.elbow, hand) : 0;

      const upperR = ((arm.widths && arm.widths[0]) || 8.0 * modelScale) * 0.54;
      const elbowR = ((arm.widths && arm.widths[1]) || upperR * 1.7) * 0.54;
      const handR = ((arm.handDiameter || 7.5 * modelScale) * 0.52);
      const armBounce = phys && phys.parts ? (i === 0 ? phys.parts.armL.z : phys.parts.armR.z) : 0;

      const shFloor = sampleLocalFloor(floorHeightFn, arm.shoulder.x, arm.shoulder.y);
      arm.shoulder.z = Math.max(arm.shoulder.z + dChestZ, shFloor + upperR) + armBounce * 0.35;

      const elFloor = sampleLocalFloor(floorHeightFn, arm.elbow.x, arm.elbow.y);
      const elTargetZ = Math.max(arm.elbow.z + elFloor * terrainWeight, elFloor + elbowR) + armBounce * 0.72;
      if (arm.elbow.z < elTargetZ) {
        liftSegmentEndToFloor(arm.shoulder, arm.elbow, elTargetZ, uLen);
      } else {
        arm.elbow.z += armBounce * 0.72;
      }

      if (hand) {
        const hFloor = sampleLocalFloor(floorHeightFn, hand.x, hand.y);
        const handTargetZ = Math.max(hand.z + hFloor * terrainWeight, hFloor + handR) + armBounce;
        if (hand.z < handTargetZ) {
          liftSegmentEndToFloor(arm.elbow, hand, handTargetZ, fLen);
        } else {
          hand.z += armBounce;
        }
      }
    }

    // 3. Legs: shift hips with pelvis lift, solve knee & ankle + boot toe/heel exact floor clearance
    const legs = pose.legs || [];
    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i];
      if (!leg || !leg.hip || !leg.knee || !leg.ankle) continue;
      const tLen = dist3(leg.hip, leg.knee);
      const sLen = dist3(leg.knee, leg.ankle);

      const thighR = (Number(leg.thighW) || 10.5 * modelScale) * 0.52;
      const kneeR = Math.max(thighR, (Number(leg.shinW) || 8.5 * modelScale) * 0.58) * 1.05;
      const ankleR = (Number(leg.shinW) || 8.5 * modelScale) * 0.56;
      const legBounce = phys && phys.parts ? (i === 0 ? phys.parts.legL.z : phys.parts.legR.z) : 0;

      const hipFloor = sampleLocalFloor(floorHeightFn, leg.hip.x, leg.hip.y);
      leg.hip.z = Math.max(leg.hip.z + dPelvisZ, hipFloor + thighR) + legBounce * 0.30;

      const kneeFloor = sampleLocalFloor(floorHeightFn, leg.knee.x, leg.knee.y);
      const kneeTargetZ = Math.max(leg.knee.z + kneeFloor * terrainWeight, kneeFloor + kneeR) + legBounce * 0.75;
      if (leg.knee.z < kneeTargetZ) {
        liftSegmentEndToFloor(leg.hip, leg.knee, kneeTargetZ, tLen);
      } else {
        leg.knee.z += legBounce * 0.75;
      }

      // Compute exact boot toe & heel lowest point against local floor
      const footLen = 8.4 * modelScale;
      const footW = 4.6 * modelScale;
      const bootH = 3.2 * modelScale;
      const bAxes = leg.bootAxes || axialPostureFrame(
        Number.isFinite(leg.heading) ? leg.heading : (pose.yaw || 0),
        Number(leg.pitch) || 0,
        Number(leg.roll) || 0,
        0
      );
      const { worstDelta, worstPt } = computeBootLowestPoint(leg.ankle, bAxes, footLen, footW, bootH);
      const ankleFloor = sampleLocalFloor(floorHeightFn, leg.ankle.x, leg.ankle.y);
      const bootCornerFloor = sampleLocalFloor(floorHeightFn, worstPt.x, worstPt.y);
      const effectiveBootFloor = Math.max(ankleFloor, bootCornerFloor);
      // Required ankle height so both boot sole/toe/heel AND ankle cuff stay cleanly above floor
      const bootClearance = Math.max(ankleR, -worstDelta + 0.25 * modelScale);
      const ankleTargetZ = Math.max(
        leg.ankle.z + ankleFloor * terrainWeight,
        effectiveBootFloor + bootClearance
      ) + legBounce;

      if (leg.ankle.z < ankleTargetZ) {
        liftSegmentEndToFloor(leg.knee, leg.ankle, ankleTargetZ, sLen);
      } else {
        leg.ankle.z += legBounce;
      }

      // Re-verify boot corner after shin lift (if tilted toe still dips slightly below floor, gently lift ankle)
      const recheck = computeBootLowestPoint(leg.ankle, bAxes, footLen, footW, bootH);
      const recheckFloor = sampleLocalFloor(floorHeightFn, recheck.worstPt.x, recheck.worstPt.y);
      const minAllowedAnkleZ = recheckFloor - recheck.worstDelta + 0.18 * modelScale;
      if (leg.ankle.z < minAllowedAnkleZ) {
        leg.ankle.z = minAllowedAnkleZ;
      }
    }

    pose.floorConformed = true;
    return pose;
  }

  function dist3(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  }

  /**
   * Computes analytical vertical half-extent below matrix origin (m[14]) for a
   * Player3D part matrix. Handles spheres/capsules vs oriented boxes & boots.
   */
  function partVerticalExtentBelow(part) {
    const m = part && part.matrix;
    if (!m || m.length < 15) return 0;
    const mesh = String(part.mesh || '');
    // Ellipsoid / sphere exact vertical half-extent = sqrt(m[2]^2 + m[6]^2 + m[10]^2)
    const sphereHalf = Math.hypot(m[2], m[6], m[10]);
    if (mesh === 'player_head_sphere' || mesh === 'head' || mesh === 'hand' ||
        mesh === 'player_shoulder_cap' || mesh === 'player_glove' || mesh === 'boxing_glove' ||
        mesh === 'player_elbow_cuff' || mesh === 'player_knee_pad') {
      return sphereHalf;
    }
    if (mesh === 'player_face_expr' || /^player_face_/.test(mesh) ||
        /^player_hair_/.test(mesh) || /^player_beard_/.test(mesh)) {
      return sphereHalf * 1.03;
    }
    if (mesh === 'player_boot_detailed') {
      // Boot mesh local bounds: X in [-0.62, 1.38], Y in [-0.46, 0.46], Z in [-0.95, 0.72]
      const minX = m[2] >= 0 ? -0.62 * m[2] : 1.38 * m[2];
      const minY = -0.46 * Math.abs(m[6]);
      const minZ = m[10] >= 0 ? -0.95 * m[10] : 0.72 * m[10];
      return Math.max(0, -(minX + minY + minZ));
    }
    // General capsule / torso / limb / prop conservative oriented bounding extent
    if (/^(upper_arm|forearm|thigh|shin|torso|pelvis)$/.test(mesh)) {
      return Math.hypot(m[2], m[6]) + Math.abs(m[10]) * 0.96;
    }
    // Box-like gear (jetpack, belt, weapon, hat, collar)
    return (Math.abs(m[2]) + Math.abs(m[6]) + Math.abs(m[10])) * 0.92;
  }

  /**
   * Final mesh-level floor-plane safety guard for any 3D corpse snapshot.
   * Ensures ZERO triangles in the WebGL snapshot ever penetrate below the floor.
   * - mode='body' (default): coherently lifts the whole body if any structural part dips below floorZ,
   *   and independently lifts loose props (weapons, hats, gibs) so they never clip either.
   * - mode='parts': lifts each part independently onto its local floorZ.
   */
  function enforceSnapshotFloorPlane(snapshot, floorHeightFn, options = {}) {
    if (!snapshot || !Array.isArray(snapshot.parts) || !snapshot.parts.length) return snapshot;
    const mode = options.mode === 'parts' ? 'parts' : 'body';
    const margin = Number.isFinite(options.margin) ? options.margin : 0.08;
    const isLoose = (p) => /^(weapon_|held_|headwear|helmet|gib_)/.test(String((p && p.part) || ''));

    let bodyLift = 0;
    const looseLifts = new Map();
    for (let i = 0; i < snapshot.parts.length; i++) {
      const p = snapshot.parts[i];
      if (!p || !p.matrix || p.matrix.length < 15) continue;
      const m = p.matrix;
      const floorZ = sampleLocalFloor(floorHeightFn, m[12], m[13]);
      const ext = partVerticalExtentBelow(p);
      const bottomZ = m[14] - ext;
      const pen = (floorZ + margin) - bottomZ;
      if (pen > 0) {
        if (mode === 'parts' || isLoose(p)) {
          looseLifts.set(i, pen);
        } else if (pen > bodyLift) {
          bodyLift = pen;
        }
      }
    }

    if (bodyLift > 0 || looseLifts.size > 0) {
      const liftedParts = snapshot.parts.map((p, idx) => {
        const dz = looseLifts.has(idx) ? looseLifts.get(idx) : (isLoose(p) ? 0 : bodyLift);
        if (!dz || !p || !p.matrix) return p;
        const m = new Float32Array(p.matrix);
        m[14] += dz;
        return { ...p, matrix: m };
      });
      snapshot = { ...snapshot, parts: liftedParts };
      if (bodyLift > 0 && snapshot.sockets) {
        const sockets = {};
        for (const k of Object.keys(snapshot.sockets)) {
          const s = snapshot.sockets[k];
          sockets[k] = s && Number.isFinite(s.z) ? { ...s, z: s.z + bodyLift } : s;
        }
        snapshot.sockets = sockets;
      }
    }

    // Measure final clearance for floor contact diagnostics / shadow softness
    let minClearance = Infinity;
    let maxZ = 0;
    for (let i = 0; i < snapshot.parts.length; i++) {
      const p = snapshot.parts[i];
      if (!p || !p.matrix) continue;
      const floorZ = sampleLocalFloor(floorHeightFn, p.matrix[12], p.matrix[13]);
      const ext = partVerticalExtentBelow(p);
      const clr = (p.matrix[14] - ext) - floorZ;
      if (clr < minClearance) minClearance = clr;
      if (p.matrix[14] + ext > maxZ) maxZ = p.matrix[14] + ext;
    }
    snapshot.floorContact = {
      minClearance: Number.isFinite(minClearance) ? minClearance : 0,
      maxZ,
      lifted: bodyLift,
      grounded: Number.isFinite(minClearance) && minClearance < 1.2,
    };
    return snapshot;
  }

  /**
   * 3D vertical gravity, bounce restitution, spin damping, and floor clearance
   * for detached corpse fragments (overkillBits, aerialBits, gibs, split halves).
   */
  function stepCorpsePieceFloor3D(c, piece, floorHeightFn, dt = 1) {
    if (!piece || piece.wallImpact) return piece;
    const stepDt = clamp(Number(dt) || 1, 0.25, 2.5);
    const type = String(piece.type || '');
    const radius = type === 'torso' ? 4.4 : type === 'legs' ? 3.8 :
      (type === 'lArm' || type === 'rArm') ? 2.8 :
      (type === 'skull' || type === 'skull_frag') ? 3.2 : 2.2;

    if (!piece._floor3DInit) {
      piece._floor3DInit = true;
      const speedXY = Math.hypot(Number(piece.vx) || 0, Number(piece.vy) || 0);
      const launchZ = type === 'torso' ? 9.5 : type === 'legs' ? 5.5 : 8.5;
      piece.pz = Number.isFinite(piece.z) && piece.z > 0 ? piece.z : (speedXY > 0.6 ? launchZ : radius);
      piece.pvz = speedXY > 0.6 ? clamp(1.2 + speedXY * 0.34, 0.8, 4.4) : 0;
      piece.pbounces = 0;
      piece.pSettled = speedXY <= 0.6;
    }

    const floorZ = sampleLocalFloor(floorHeightFn, Number(piece.x) || 0, Number(piece.y) || 0);
    const minZ = floorZ + radius;
    if (piece.pSettled) {
      piece.pz = Math.max(piece.pz || minZ, minZ);
      piece.z = Math.max(0, piece.pz - floorZ);
      return piece;
    }

    const gravity = 0.28 * stepDt;
    piece.pvz -= gravity;
    piece.pz += piece.pvz * stepDt;

    if (piece.pz <= minZ) {
      piece.pz = minZ;
      const impact = Math.abs(piece.pvz);
      const restit = type === 'skull' || type === 'bone' ? 0.42 : 0.28;
      if (impact > 0.32 && (piece.pbounces || 0) < 3) {
        piece.pvz = impact * restit;
        piece.pbounces = (piece.pbounces || 0) + 1;
        // Ground bounce friction damps horizontal speed & spin naturally
        piece.vx = (piece.vx || 0) * 0.74;
        piece.vy = (piece.vy || 0) * 0.74;
        piece.vr = (piece.vr || 0) * 0.68;
      } else {
        piece.pvz = 0;
        piece.vx = (piece.vx || 0) * 0.65;
        piece.vy = (piece.vy || 0) * 0.65;
        piece.vr = (piece.vr || 0) * 0.55;
        if (Math.hypot(piece.vx || 0, piece.vy || 0) < 0.12) {
          piece.pSettled = true;
        }
      }
    }
    piece.z = Math.max(0, piece.pz - floorZ);
    return piece;
  }

  function slerpBasis(A0, A1, u) {
    const t = clamp(u, 0, 1);
    const z = norm(mix(A0.z, A1.z, t), A1.z);
    const xMix = mix(A0.x, A1.x, t);
    const xRaw = sub(xMix, mul(z, dot(xMix, z)));
    const x = norm(len(xRaw) > 1e-4 ? xRaw : A1.x, A1.x);
    const y = norm(cross(z, x), A1.y);
    return { x, y, z };
  }

  /**
   * Smoothly interpolates player corpse 3D bases, boot orientations, kneeForward
   * vectors, and arm side tags during the active fall blend so there is zero
   * visual pop on the settle handoff frame.
   */
  function blendPlayerCorpsePoseExtras(pose, F0, end, k, kh, e, armPairMap, legPairMap) {
    if (!pose || !end || !end.isPlayerCorpse) return pose;
    const chestB = end.chestBasis ? slerpBasis(F0, end.chestBasis, k) : null;
    const hipB = end.hipBasis ? slerpBasis(F0, end.hipBasis, k) : chestB;
    const headB = end.headBasis ? slerpBasis(F0, end.headBasis, kh) : chestB;
    if (chestB) pose.chestBasis = chestB;
    if (hipB) pose.hipBasis = hipB;
    if (headB) pose.headBasis = headB;
    pose.isPlayerCorpse = true;
    pose.corpseFallProgress = clamp(e, 0, 1);

    if (Array.isArray(pose.arms) && Array.isArray(end.arms)) {
      for (let j = 0; j < pose.arms.length; j++) {
        const a1 = end.arms[j];
        if (a1 && (a1.side === -1 || a1.side === 1)) {
          pose.arms[j].side = a1.side;
        }
      }
    }

    if (Array.isArray(pose.legs) && Array.isArray(end.legs)) {
      for (let j = 0; j < pose.legs.length; j++) {
        const leg = pose.legs[j];
        const l1 = end.legs[j];
        if (!leg || !l1) continue;
        if (Number.isFinite(l1.thighW)) leg.thighW = l1.thighW;
        if (Number.isFinite(l1.shinW)) leg.shinW = l1.shinW;
        const startKneeFwd = F0.x;
        if (l1.kneeForward) {
          leg.kneeForward = norm(mix(startKneeFwd, l1.kneeForward, k), l1.kneeForward);
        }
        const h0 = Number.isFinite(leg.heading) ? leg.heading : 0;
        const startBoot = axialPostureFrame(h0, 0, 0, 0);
        if (l1.bootAxes) {
          leg.bootAxes = slerpBasis(startBoot, l1.bootAxes, k);
        }
        leg.corpseBoot = true;
        leg.roll = (l1.roll || 0) * k;
        leg.pitch = (l1.pitch || 0) * k;
      }
    }
    return pose;
  }

  /**
   * Classifies both core Player3D parts and refined player_* detail parts into
   * anatomical regions for damaged-head, headless, split, blast, and fragment views.
   */
  function corpsePartMatchesRegion(tag, region) {
    const t = String(tag || '');
    if (region === 'head') {
      return t === 'head' || t === 'headwear' || t === 'helmet' ||
        t === 'player_face_expr' || t === 'player_hair' || t === 'player_hair_drape' ||
        t === 'player_hair_drape_mid' || t === 'player_hair_drape_tip' ||
        t === 'player_hair_lock_l' || t === 'player_hair_lock_r' ||
        t === 'player_beard' || t === 'player_beard_tail';
    }
    if (region === 'legs') {
      return t === 'pelvis' || t === 'player_belt' ||
        /^(thigh|shin|foot|player_knee|player_jean_cuff)_/.test(t);
    }
    if (region === 'torso') {
      return !corpsePartMatchesRegion(t, 'legs');
    }
    if (region === 'leftArm') {
      return /^(upper_arm|forearm|hand|armor_shoulder|player_shoulder|player_elbow|player_glove|boxing_glove)_left$/.test(t);
    }
    if (region === 'rightArm') {
      return /^(upper_arm|forearm|hand|armor_shoulder|player_shoulder|player_elbow|player_glove|boxing_glove)_right$/.test(t);
    }
    if (region === 'leftLeg') {
      return /^(thigh|shin|foot|player_knee|player_jean_cuff)_left$/.test(t);
    }
    if (region === 'rightLeg') {
      return /^(thigh|shin|foot|player_knee|player_jean_cuff)_right$/.test(t);
    }
    return t === region;
  }

  // =========================================================================
  // ORGANIC VOLUMETRIC BLOOD POOL & WET MENISCUS FLUID SYSTEM
  // Replaces legacy flat oval/circle blood blobs with slope-aware, multi-harmonic
  // fluid silhouettes, capillary rim staining, coagulated depth gradients, and
  // directional wet specular meniscus highlights aligned with the 3D lighting.
  // =========================================================================

  function extractBloodRGBA(col) {
    if (!col) return [110, 10, 16, 224];
    if (Array.isArray(col)) {
      return [
        clamp(Number(col[0]) || 0, 0, 255),
        clamp(Number(col[1]) || 0, 0, 255),
        clamp(Number(col[2]) || 0, 0, 255),
        col.length > 3 && Number.isFinite(Number(col[3])) ? clamp(Number(col[3]), 0, 255) : 224,
      ];
    }
    if (col.levels && col.levels.length >= 3) {
      return [
        clamp(Number(col.levels[0]) || 0, 0, 255),
        clamp(Number(col.levels[1]) || 0, 0, 255),
        clamp(Number(col.levels[2]) || 0, 0, 255),
        col.levels.length > 3 && Number.isFinite(Number(col.levels[3])) ? clamp(Number(col.levels[3]), 0, 255) : 224,
      ];
    }
    return [110, 10, 16, 224];
  }

  function rgbaStr(r, g, b, a) {
    return 'rgba(' + Math.round(clamp(r, 0, 255)) + ',' +
      Math.round(clamp(g, 0, 255)) + ',' +
      Math.round(clamp(b, 0, 255)) + ',' +
      clamp(a, 0, 1).toFixed(3) + ')';
  }

  // =========================================================================
  // Pass 03 Blood Refinement (Marker: PASS_03_BLOOD)
  // Tuned Parameters:
  // sizeVariance=1.65, density=0.55, gravity=580,
  // dripRate=1.75, wetReflectivity=1,
  // surfaceAdherence=0.98, poolViscosity=0.66, dryingRate=0.55
  // =========================================================================
  const BLOOD_P3_DEFAULTS = Object.freeze({
    sizeVariance: 1.65,
    density: 0.55,
    gravity: 580,
    dripRate: 1.75,
    wetReflectivity: 1,
    surfaceAdherence: 0.98,
    poolViscosity: 0.66,
    dryingRate: 0.55,
  });

  function parseRgbColor(col, defR = 152, defG = 18, defB = 26, defA = 1) {
    if (!col) return { r: defR, g: defG, b: defB, a: defA };
    if (Array.isArray(col) || (col.levels && col.levels.length >= 3)) {
      const [r, g, b, a255] = extractBloodRGBA(col);
      return { r, g, b, a: clamp(a255 / 255, 0.25, 1) };
    }
    if (typeof col === 'string') {
      const m = col.match(/rgba?\s*\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
      if (m) {
        return {
          r: clamp(Number(m[1]) || 0, 0, 255),
          g: clamp(Number(m[2]) || 0, 0, 255),
          b: clamp(Number(m[3]) || 0, 0, 255),
          a: m[4] !== undefined ? clamp(Number(m[4]), 0.25, 1) : defA,
        };
      }
    }
    if (typeof col === 'object' && Number.isFinite(col.r)) {
      return {
        r: clamp(Number(col.r) || 0, 0, 255),
        g: clamp(Number(col.g) || 0, 0, 255),
        b: clamp(Number(col.b) || 0, 0, 255),
        a: Number.isFinite(col.a) ? clamp(col.a > 1 ? col.a / 255 : col.a, 0.25, 1) : defA,
      };
    }
    return { r: defR, g: defG, b: defB, a: defA };
  }

  function deriveBloodPalette(col, lightCtx = null, oxidation = 0) {
    const parsed = parseRgbColor(col, 152, 18, 26, 1);
    const pr = parsed.r, pg = parsed.g, pb = parsed.b, alpha = parsed.a;
    const isOil = pr < 45 && pg < 45 && pb < 45;
    const isAlien = pg > pr * 1.15 && pg > pb * 1.3;
    const isCrimson = !isOil && !isAlien && pr >= pg * 1.6;

    const br = isCrimson ? clamp(Math.max(pr, 114), 92, 160) : pr;
    const bg = isCrimson ? clamp(Math.max(pg, 9), 4, 34) : pg;
    const bb = isCrimson ? clamp(Math.max(pb, 15), 8, 38) : pb;

    const ox = clamp(Number(oxidation) || 0, 0, 1);
    const contrast = lightCtx && Number.isFinite(lightCtx.contrast) ? lightCtx.contrast : 0.78;
    const sunW = lightCtx && Number.isFinite(lightCtx.sunWeight) ? lightCtx.sunWeight : 0.75;
    const localW = lightCtx && Number.isFinite(lightCtx.localWeight) ? lightCtx.localWeight : 0.0;

    // Respond naturally to night darkness & streetlamp warmth (no glowing red pools at night)
    const nightAmt = 1 - smoothstep(0.08, 0.52, contrast);
    const warmLamp = clamp(localW * (1 - sunW), 0, 1);
    const wet = clamp(BLOOD_P3_DEFAULTS.wetReflectivity * (1 - ox * 0.72), 0, 1);
    const lumaScale = clamp(1.0 - nightAmt * 0.44 - ox * 0.34, 0.28, 1.08);

    const sr = nightAmt > 0.5 ? 184 : (warmLamp > 0.35 ? 255 : 252);
    const sg = nightAmt > 0.5 ? 212 : (warmLamp > 0.35 ? 224 : 244);
    const sb = nightAmt > 0.5 ? 255 : (warmLamp > 0.35 ? 176 : 238);

    const specAlpha = clamp((0.12 + 0.28 * wet) * (1 - nightAmt * 0.20 + warmLamp * 0.18), 0.03, 0.48);
    const glintAlpha = clamp((0.18 + 0.40 * wet) * (1 - nightAmt * 0.16 + warmLamp * 0.20), 0.05, 0.68);

    if (isOil) {
      return {
        kind: 'oil',
        alpha,
        wetness: wet,
        soak: rgbaStr(10 * lumaScale, 10 * lumaScale, 12 * lumaScale, 0.34 * BLOOD_P3_DEFAULTS.surfaceAdherence * alpha),
        shadowLip: rgbaStr(4, 5, 8, 0.24 * alpha),
        edge: rgbaStr(30 * lumaScale, 32 * lumaScale, 38 * lumaScale, 0.86 * alpha),
        body: rgbaStr(18 * lumaScale, 19 * lumaScale, 24 * lumaScale, 0.94 * alpha),
        deepCore: rgbaStr(7 * lumaScale, 8 * lumaScale, 11 * lumaScale, 0.96 * alpha),
        clot: rgbaStr(42 * lumaScale, 48 * lumaScale, 58 * lumaScale, 0.42 * alpha),
        specular: rgbaStr(148, 174, 210, specAlpha * alpha),
        glint: rgbaStr(210, 228, 252, glintAlpha * alpha),
      };
    }
    if (isAlien) {
      return {
        kind: 'ichor',
        alpha,
        wetness: wet,
        soak: rgbaStr(br * 0.46 * lumaScale, bg * 0.50 * lumaScale, bb * 0.38 * lumaScale, 0.34 * BLOOD_P3_DEFAULTS.surfaceAdherence * alpha),
        shadowLip: rgbaStr(br * 0.24 * lumaScale, bg * 0.28 * lumaScale, bb * 0.16 * lumaScale, 0.24 * alpha),
        edge: rgbaStr(br * 0.96 * lumaScale, bg * 0.98 * lumaScale, bb * 0.90 * lumaScale, 0.86 * alpha),
        body: rgbaStr(br * 0.78 * lumaScale, bg * 0.86 * lumaScale, bb * 0.62 * lumaScale, 0.92 * alpha),
        deepCore: rgbaStr(br * 0.46 * lumaScale, bg * 0.56 * lumaScale, bb * 0.26 * lumaScale, 0.88 * alpha),
        clot: rgbaStr(br * 0.36 * lumaScale, bg * 0.44 * lumaScale, bb * 0.18 * lumaScale, 0.55 * alpha),
        specular: rgbaStr(236, 255, 176, specAlpha * alpha),
        glint: rgbaStr(252, 255, 224, glintAlpha * alpha),
      };
    }

    const r = br * lumaScale * (1 - ox * 0.24);
    const g = bg * lumaScale * (1 - ox * 0.32);
    const b = bb * lumaScale * (1 + nightAmt * 0.14 - ox * 0.22);

    return {
      kind: 'blood',
      alpha,
      wetness: wet,
      soak: rgbaStr(r * 0.32, g * 0.22, b * 0.30, (0.26 + ox * 0.16) * BLOOD_P3_DEFAULTS.surfaceAdherence * alpha),
      shadowLip: rgbaStr(r * 0.18, g * 0.10, b * 0.16, 0.16 * alpha),
      edge: rgbaStr(r * 0.86, g * 0.68, b * 0.76, 0.86 * alpha),
      body: rgbaStr(r * 0.68, g * 0.48, b * 0.56, 0.94 * alpha),
      deepCore: rgbaStr(r * 0.34, g * 0.18, b * 0.26, 0.97 * alpha),
      clot: rgbaStr(r * 0.20, g * 0.10, b * 0.16, (0.34 + ox * 0.26) * alpha),
      specular: rgbaStr(sr, sg, sb, specAlpha * alpha),
      glint: rgbaStr(sr, sg, sb, glintAlpha * alpha),
    };
  }

  /**
   * Builds a deterministic, organic multi-harmonic fluid pool contour with
   * optional downhill terrain-slope flow, secondary coalesced lobes, arterial
   * clots, micro-droplets, and raised wet-meniscus specular highlight arcs.
   */
  function buildVolumetricBloodPool(seed, options = {}) {
    const s = ((Number(seed) | 0) ^ 0x4b7d2e91) >>> 0 || 1;
    const rnd = makePrng(s);
    const baseRadius = clamp(Number(options.baseRadius) || (16 + rnd() * 14), 6, 68);
    const aspect = clamp(Number(options.aspect) || (0.82 + rnd() * 0.36), 0.55, 1.55);
    const rot = Number.isFinite(options.angle) ? options.angle : rnd() * Math.PI * 2;
    const slopeX = Number.isFinite(options.slopeX) ? options.slopeX : 0;
    const slopeY = Number.isFinite(options.slopeY) ? options.slopeY : 0;
    const slopeMag = Math.hypot(slopeX, slopeY);
    const slopeDirX = slopeMag > 1e-4 ? slopeX / slopeMag : Math.cos(rot);
    const slopeDirY = slopeMag > 1e-4 ? slopeY / slopeMag : Math.sin(rot);
    const lightDx = Number.isFinite(options.lightDx) ? options.lightDx : 0.60;
    const lightDy = Number.isFinite(options.lightDy) ? options.lightDy : 0.80;
    const lLen = Math.hypot(lightDx, lightDy) || 1;
    const ldx = lightDx / lLen;
    const ldy = lightDy / lLen;

    // Multi-harmonic waves break any circular/oval regularity
    const p2 = rnd() * Math.PI * 2;
    const p3 = rnd() * Math.PI * 2;
    const p5 = rnd() * Math.PI * 2;
    const p7 = rnd() * Math.PI * 2;
    const a2 = 0.13 + rnd() * 0.12;
    const a3 = 0.09 + rnd() * 0.11;
    const a5 = 0.06 + rnd() * 0.07;
    const a7 = 0.03 + rnd() * 0.04;

    // 2 to 4 viscous surface-tension bulge fingers around the perimeter
    const fingerCount = 2 + Math.floor(rnd() * 3);
    const fingers = [];
    for (let i = 0; i < fingerCount; i++) {
      fingers.push({
        ang: rnd() * Math.PI * 2,
        amp: 0.16 + rnd() * 0.24,
        sharp: 4 + rnd() * 5,
      });
    }

    const nPts = 36;
    const contour = [];
    const coreContour = [];
    const coreOffX = (rnd() - 0.5) * baseRadius * 0.22 + (slopeMag > 0.05 ? slopeDirX * baseRadius * 0.14 : 0);
    const coreOffY = (rnd() - 0.5) * baseRadius * 0.22 + (slopeMag > 0.05 ? slopeDirY * baseRadius * 0.14 : 0);
    const ca = Math.cos(rot), sa = Math.sin(rot);

    let maxExtent = baseRadius;
    const radii = [];

    for (let i = 0; i < nPts; i++) {
      const th = (i / nPts) * Math.PI * 2;
      let mod = 1 +
        a2 * Math.sin(2 * th + p2) +
        a3 * Math.cos(3 * th + p3) +
        a5 * Math.sin(5 * th + p5) +
        a7 * Math.cos(7 * th + p7);
      for (let f = 0; f < fingers.length; f++) {
        const d = Math.cos(th - fingers[f].ang);
        if (d > 0) mod += fingers[f].amp * Math.pow(d, fingers[f].sharp);
      }
      // Local rotated ellipse stretch before world slope stretch
      const lx = Math.cos(th) * baseRadius * mod;
      const ly = Math.sin(th) * baseRadius * aspect * mod;
      let wx = ca * lx - sa * ly;
      let wy = sa * lx + ca * ly;

      // Downhill gravity pull: blood creeps and elongates along terrain slope
      if (slopeMag > 0.04) {
        const lenW = Math.hypot(wx, wy) || 1;
        const downDot = (wx / lenW) * slopeDirX + (wy / lenW) * slopeDirY;
        if (downDot > 0) {
          const pull = clamp(slopeMag * 1.45, 0, 0.88) * Math.pow(downDot, 1.35);
          wx += slopeDirX * baseRadius * pull;
          wy += slopeDirY * baseRadius * pull;
        } else {
          // Uphill edge pulls slightly tighter
          const trim = clamp(slopeMag * 0.35, 0, 0.22) * (-downDot);
          wx *= (1 - trim);
          wy *= (1 - trim);
        }
      }
      const rDist = Math.hypot(wx, wy);
      radii.push(rDist);
      if (rDist > maxExtent) maxExtent = rDist;
      contour.push([wx, wy]);

      // Deep pooled arterial center contour (slightly tighter & asymmetrically shifted)
      const coreScale = 0.54 + 0.08 * Math.sin(3 * th + p2);
      coreContour.push([coreOffX + wx * coreScale, coreOffY + wy * coreScale]);
    }

    // Secondary coalesced satellite puddles pinched near the perimeter
    const lobeCount = options.compact ? 1 : (1 + Math.floor(rnd() * 3));
    const lobes = [];
    for (let i = 0; i < lobeCount; i++) {
      const idx = Math.floor(rnd() * nPts);
      const anchor = contour[idx];
      const ang = Math.atan2(anchor[1], anchor[0]) + (rnd() - 0.5) * 0.45;
      const dist = Math.hypot(anchor[0], anchor[1]) * (0.78 + rnd() * 0.36);
      const lr = baseRadius * (0.22 + rnd() * 0.22);
      const lcx = Math.cos(ang) * dist;
      const lcy = Math.sin(ang) * dist;
      const lPts = [];
      const lPhase = rnd() * Math.PI * 2;
      for (let k = 0; k < 14; k++) {
        const a = (k / 14) * Math.PI * 2;
        const m = 1 + 0.16 * Math.sin(2 * a + lPhase) + 0.11 * Math.cos(3 * a - lPhase);
        const px = lcx + Math.cos(a) * lr * m;
        const py = lcy + Math.sin(a) * lr * (0.76 + rnd() * 0.06) * m;
        maxExtent = Math.max(maxExtent, Math.hypot(px, py));
        lPts.push([px, py]);
      }
      lobes.push({
        cx: lcx,
        cy: lcy,
        r: lr,
        points: lPts,
        delay: 0.24 + i * 0.16,
      });
    }

    // Downhill gravity rivulets / runnels when resting on sloped ground
    const rivulets = [];
    if (slopeMag > 0.07) {
      const rivCount = slopeMag > 0.18 ? 2 : 1;
      for (let i = 0; i < rivCount; i++) {
        const perpX = -slopeDirY, perpY = slopeDirX;
        const lat = (i === 0 ? (rnd() - 0.5) * 0.45 : (rnd() < 0.5 ? -1 : 1) * (0.35 + rnd() * 0.25)) * baseRadius;
        const startDist = baseRadius * (0.72 + rnd() * 0.22);
        const runLen = baseRadius * clamp(0.55 + slopeMag * 2.1, 0.5, 1.85) * (0.8 + rnd() * 0.35);
        const halfW = clamp(baseRadius * (0.11 + rnd() * 0.06), 1.6, 5.2);
        const sx = slopeDirX * startDist + perpX * lat;
        const sy = slopeDirY * startDist + perpY * lat;
        const wig1 = (rnd() - 0.5) * halfW * 1.9;
        const wig2 = (rnd() - 0.5) * halfW * 2.2;
        const p0 = [sx, sy];
        const p1 = [sx + slopeDirX * runLen * 0.42 + perpX * wig1, sy + slopeDirY * runLen * 0.42 + perpY * wig1];
        const p2 = [sx + slopeDirX * runLen * 0.78 + perpX * wig2, sy + slopeDirY * runLen * 0.78 + perpY * wig2];
        const tip = [sx + slopeDirX * runLen + perpX * (wig2 * 0.8), sy + slopeDirY * runLen + perpY * (wig2 * 0.8)];
        maxExtent = Math.max(maxExtent, Math.hypot(tip[0], tip[1]) + halfW * 1.5);
        rivulets.push({ p0, p1, p2, tip, width: halfW, delay: 0.38 + i * 0.18 });
      }
    }

    // Fine directional satellite droplets breaking off the outer meniscus
    const dropCount = options.compact ? 4 : (6 + Math.floor(rnd() * 6));
    const droplets = [];
    for (let i = 0; i < dropCount; i++) {
      const idx = Math.floor(rnd() * nPts);
      const edgePt = contour[idx];
      const ang = Math.atan2(edgePt[1], edgePt[0]) + (rnd() - 0.5) * 0.35;
      const edgeR = Math.hypot(edgePt[0], edgePt[1]);
      const gap = 2.5 + rnd() * (baseRadius * 0.55);
      const dx = Math.cos(ang) * (edgeR + gap);
      const dy = Math.sin(ang) * (edgeR + gap);
      const lenD = 1.6 + rnd() * 3.4;
      const widD = 0.85 + rnd() * 1.65;
      maxExtent = Math.max(maxExtent, Math.hypot(dx, dy) + lenD + 2);
      droplets.push({ x: dx, y: dy, ang, len: lenD, wid: widD, delay: 0.42 + rnd() * 0.38 });
    }

    // Internal dark coagulated clot veins near center
    const clots = [];
    const clotCount = 2 + Math.floor(rnd() * 2);
    for (let i = 0; i < clotCount; i++) {
      const a = rnd() * Math.PI * 2;
      const d = baseRadius * (0.12 + rnd() * 0.28);
      clots.push({
        x: coreOffX + Math.cos(a) * d,
        y: coreOffY + Math.sin(a) * d,
        rx: baseRadius * (0.14 + rnd() * 0.16),
        ry: baseRadius * (0.06 + rnd() * 0.09),
        ang: rnd() * Math.PI,
      });
    }

    // Precompute up-light wet meniscus highlight arcs along contour points facing -lightDir
    const specArcs = [];
    let currentArc = [];
    for (let i = 0; i <= nPts; i++) {
      const ptIdx = i % nPts;
      const prev = contour[(ptIdx - 1 + nPts) % nPts];
      const curr = contour[ptIdx];
      const next = contour[(ptIdx + 1) % nPts];
      // Outward normal of CCW contour
      const tx = next[0] - prev[0];
      const ty = next[1] - prev[1];
      const tLen = Math.hypot(tx, ty) || 1;
      const nx = ty / tLen;
      const ny = -tx / tLen;
      // Up-light dot product (facing toward light source = -lightDir)
      const upLight = -(nx * ldx + ny * ldy);
      if (upLight > 0.36 && i < nPts) {
        // Inset slightly inside the wet rim where the domed meniscus catches sunlight
        const inset = clamp(baseRadius * 0.11, 1.4, 3.6);
        currentArc.push([curr[0] - nx * inset, curr[1] - ny * inset, upLight]);
      } else if (currentArc.length >= 3) {
        specArcs.push(currentArc);
        currentArc = [];
      } else {
        currentArc = [];
      }
    }
    if (currentArc.length >= 3) specArcs.push(currentArc);

    return {
      seed: s,
      baseRadius,
      aspect,
      angle: rot,
      slopeMag,
      lightDx: ldx,
      lightDy: ldy,
      coreOffset: [coreOffX, coreOffY],
      contour,
      coreContour,
      lobes,
      rivulets,
      droplets,
      clots,
      specArcs,
      radii,
      spread: Math.ceil(maxExtent) + 6,
    };
  }

  function traceClosedSmoothPath(ctx, pts) {
    if (!pts || pts.length < 3) return;
    const n = pts.length;
    const firstMidX = (pts[n - 1][0] + pts[0][0]) * 0.5;
    const firstMidY = (pts[n - 1][1] + pts[0][1]) * 0.5;
    ctx.beginPath();
    ctx.moveTo(firstMidX, firstMidY);
    for (let i = 0; i < n; i++) {
      const cur = pts[i];
      const nxt = pts[(i + 1) % n];
      const midX = (cur[0] + nxt[0]) * 0.5;
      const midY = (cur[1] + nxt[1]) * 0.5;
      ctx.quadraticCurveTo(cur[0], cur[1], midX, midY);
    }
    ctx.closePath();
  }

  function traceTeardrop(ctx, x, y, ang, len, wid) {
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const p = (u, v) => [x + ca * u - sa * v, y + sa * u + ca * v];
    const tail = p(-len * 1.05, 0);
    const c1 = p(-len * 0.15, -wid * 1.15);
    const tip = p(len * 0.95, 0);
    const c2 = p(-len * 0.15, wid * 1.15);
    ctx.beginPath();
    ctx.moveTo(tail[0], tail[1]);
    ctx.quadraticCurveTo(c1[0], c1[1], tip[0], tip[1]);
    ctx.quadraticCurveTo(c2[0], c2[1], tail[0], tail[1]);
    ctx.closePath();
  }

  /**
   * Zero-allocation pinched spatter silhouette (PASS_03_BLOOD).
   */
  function tracePinchedSpatter(ctx, ox, oy, ang, len, wid, neckRatio) {
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const uTail = -len * 0.78;
    const uNeck = -len * 0.12;
    const uHead = len * 0.52;
    const uTip = len * 0.92;
    const vNeck = wid * neckRatio;
    const vHead = wid * 0.96;

    const tailX = ox + ca * uTail, tailY = oy + sa * uTail;
    const neckLX = ox + ca * uNeck + sa * vNeck, neckLY = oy + sa * uNeck - ca * vNeck;
    const headLX = ox + ca * uHead + sa * vHead, headLY = oy + sa * uHead - ca * vHead;
    const tipX = ox + ca * uTip, tipY = oy + sa * uTip;
    const headRX = ox + ca * uHead - sa * vHead, headRY = oy + sa * uHead + ca * vHead;
    const neckRX = ox + ca * uNeck - sa * vNeck, neckRY = oy + sa * uNeck + ca * vNeck;

    ctx.beginPath();
    ctx.moveTo(tailX, tailY);
    ctx.bezierCurveTo(neckLX, neckLY, headLX, headLY, tipX, tipY);
    ctx.bezierCurveTo(headRX, headRY, neckRX, neckRY, tailX, tailY);
    ctx.closePath();
  }

  /**
   * Renders a layered volumetric blood pool (PASS_03_BLOOD) onto either a p5
   * Graphics/renderer (via .drawingContext) or a raw CanvasRenderingContext2D.
   */
  function paintVolumetricBloodPool(g, x, y, poolData, col, progress = 1, lightCtx = null, oxidation = 0) {
    if (!g || !poolData || !poolData.contour || poolData.contour.length < 3) return false;
    const ctx = g.drawingContext || g;
    if (!ctx || typeof ctx.beginPath !== 'function') return false;

    const p = clamp(Number(progress) || 0, 0, 1);
    if (p <= 0.005) return false;

    let resolvedLight = lightCtx;
    let resolvedOx = oxidation;
    let optWetness = undefined;
    if (lightCtx && typeof lightCtx === 'object' && (lightCtx.lightCtx !== undefined || lightCtx.oxidation !== undefined || lightCtx.wetness !== undefined)) {
      resolvedLight = lightCtx.lightCtx !== undefined ? lightCtx.lightCtx : lightCtx;
      if (Number.isFinite(lightCtx.oxidation)) resolvedOx = lightCtx.oxidation;
      if (Number.isFinite(lightCtx.wetness)) optWetness = clamp(lightCtx.wetness, 0, 1);
    }

    const pal = deriveBloodPalette(col, resolvedLight, resolvedOx);
    const easeExp = 2.4 + BLOOD_P3_DEFAULTS.poolViscosity * 1.4;
    const ease = 1 - Math.pow(1 - p, easeExp);
    const scale = 0.15 + 0.85 * ease;
    const fadeIn = smoothstep(0.0, 0.14, p);
    const br = poolData.baseRadius || 18;
    const baseWet = optWetness !== undefined ? optWetness : (poolData.wetness !== undefined ? poolData.wetness : 1);
    const wetness = pal.wetness * baseWet;

    ctx.save();
    try {
      ctx.globalAlpha = (ctx.globalAlpha || 1) * fadeIn;
      ctx.translate(x, y);
      ctx.scale(scale, scale);

      // 1. Capillary asphalt absorption halo (hugs ground grain, no floating drop shadow)
      ctx.save();
      ctx.scale(1.055, 1.055);
      traceClosedSmoothPath(ctx, poolData.contour);
      ctx.fillStyle = pal.soak;
      ctx.fill();
      ctx.restore();

      // 2. Single unified liquid silhouette (eliminates Pass 02 semi-transparent lobe seams)
      // Elliptical gradient matches 0.80 oblique ground-plane foreshortening
      ctx.save();
      ctx.scale(1, 0.80);
      if (typeof ctx.createRadialGradient === 'function') {
        const cx = poolData.coreOffset ? poolData.coreOffset[0] : 0;
        const cy = poolData.coreOffset ? poolData.coreOffset[1] / 0.80 : 0;
        const grad = ctx.createRadialGradient(cx, cy, br * 0.06, cx, cy, br * 1.38);
        grad.addColorStop(0, pal.deepCore);
        grad.addColorStop(0.56, pal.body);
        grad.addColorStop(1, pal.edge);
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = pal.body;
      }
      ctx.scale(1, 1 / 0.80);
      traceClosedSmoothPath(ctx, poolData.contour);
      ctx.fill();
      ctx.restore();

      // 3. Downhill gravity rivulets with tapered neck & viscous tip bead
      const rivulets = poolData.rivulets;
      if (rivulets && rivulets.length) {
        for (let i = 0; i < rivulets.length; i++) {
          const rv = rivulets[i];
          if (p <= rv.delay) continue;
          const rp = clamp((p - rv.delay) / Math.max(0.20, 1 - rv.delay), 0, 1);
          const rease = 1 - Math.pow(1 - rp, 2.3);
          const endX = rv.p0[0] + (rv.tip[0] - rv.p0[0]) * rease;
          const endY = rv.p0[1] + (rv.tip[1] - rv.p0[1]) * rease;
          const c1x = rv.p0[0] + (rv.p1[0] - rv.p0[0]) * rease;
          const c1y = rv.p0[1] + (rv.p1[1] - rv.p0[1]) * rease;
          const c2x = rv.p0[0] + (rv.p2[0] - rv.p0[0]) * rease;
          const c2y = rv.p0[1] + (rv.p2[1] - rv.p0[1]) * rease;

          ctx.save();
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(rv.p0[0], rv.p0[1]);
          ctx.bezierCurveTo(c1x, c1y, c2x, c2y, endX, endY);
          ctx.strokeStyle = pal.body;
          ctx.lineWidth = rv.width * (0.95 + 0.25 * (1 - rease));
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(endX, endY, rv.width * 0.68, 0, Math.PI * 2);
          ctx.fillStyle = pal.deepCore;
          ctx.fill();
          ctx.restore();
        }
      }

      // 4. Non-uniform pinched satellite droplets around perimeter
      const droplets = poolData.droplets;
      if (droplets && droplets.length) {
        for (let i = 0; i < droplets.length; i++) {
          const dr = droplets[i];
          if (p <= dr.delay) continue;
          const dp = smoothstep(dr.delay, Math.min(1, dr.delay + 0.24), p);
          ctx.save();
          ctx.globalAlpha = (ctx.globalAlpha || 1) * dp;
          tracePinchedSpatter(ctx, dr.x, dr.y, dr.ang, dr.len, dr.wid, dr.neckRatio || 0.42);
          ctx.fillStyle = i % 3 === 0 ? pal.body : pal.edge;
          ctx.fill();
          ctx.restore();
        }
      }

      // 5. Grazing-angle Fresnel meniscus reflection (responds to sun, lamp, or moonlight)
      if (wetness > 0.12 && p > 0.24) {
        const specAlpha = smoothstep(0.24, 0.80, p) * wetness;
        ctx.save();
        ctx.globalAlpha = (ctx.globalAlpha || 1) * specAlpha;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const specArcs = poolData.specArcs;
        if (specArcs && specArcs.length) {
          for (let a = 0; a < specArcs.length; a++) {
            const arc = specArcs[a];
            if (!arc || arc.length < 3) continue;
            ctx.beginPath();
            ctx.moveTo(arc[0][0], arc[0][1]);
            for (let k = 1; k < arc.length - 1; k++) {
              const mx = (arc[k][0] + arc[k + 1][0]) * 0.5;
              const my = (arc[k][1] + arc[k + 1][1]) * 0.5;
              ctx.quadraticCurveTo(arc[k][0], arc[k][1], mx, my);
            }
            ctx.lineTo(arc[arc.length - 1][0], arc[arc.length - 1][1]);
            ctx.strokeStyle = pal.specular;
            ctx.lineWidth = clamp(br * 0.048, 0.7, 1.4);
            ctx.stroke();

            // Tight peak glint along midpoint of the light-facing meniscus
            const mid = Math.floor(arc.length * 0.5);
            ctx.beginPath();
            ctx.moveTo(arc[Math.max(0, mid - 1)][0], arc[Math.max(0, mid - 1)][1]);
            ctx.quadraticCurveTo(arc[mid][0], arc[mid][1], arc[Math.min(arc.length - 1, mid + 1)][0], arc[Math.min(arc.length - 1, mid + 1)][1]);
            ctx.strokeStyle = pal.glint;
            ctx.lineWidth = clamp(br * 0.025, 0.5, 0.9);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    } finally {
      ctx.restore();
    }
    return true;
  }

  /**
   * Builds clustered, pinched directional blood droplets (PASS_03_BLOOD)
   * aligned to the 0.80 oblique ground plane.
   */
  function buildOrganicBloodDroplets(angle, radius, seed, count = 4) {
    const s = ((Number(seed) | 0) ^ 0x2f6e2b1) >>> 0 || 1;
    const rnd = makePrng(s);
    const baseAng = Number.isFinite(angle) ? angle : rnd() * Math.PI * 2;
    const out = [];
    const n = Math.max(1, Math.min(16, Math.round(count * BLOOD_P3_DEFAULTS.density)));
    const maxR = Math.min(38, (Number(radius) || 18) * 1.18 * BLOOD_P3_DEFAULTS.sizeVariance);

    // Cluster angles organically instead of uniform fan distribution
    const c0 = (rnd() - 0.5) * 0.45;
    const c1 = (rnd() - 0.5) * 0.45;
    const c2 = (rnd() - 0.5) * 0.65;

    for (let i = 0; i < n; i++) {
      const cOff = i % 3 === 0 ? c0 : (i % 3 === 1 ? c1 : c2);
      const dir = baseAng + cOff + (rnd() + rnd() - 1) * 0.28;
      const reach = 2.0 + Math.pow(rnd(), 0.72) * maxR;
      const ox = Math.cos(dir) * reach;
      const oy = Math.sin(dir) * reach * 0.80; // 3D oblique ground plane
      const sz = (0.9 + Math.pow(rnd(), 2.1) * 4.4) * BLOOD_P3_DEFAULTS.sizeVariance;
      const elongated = 1.15 + Math.pow(rnd(), 0.8) * 1.45;
      out.push({
        ox,
        oy,
        sz,
        ang: dir,
        len: sz * elongated,
        wid: sz * (0.28 + rnd() * 0.24),
        neckRatio: 0.28 + rnd() * 0.26,
      });
    }
    return out;
  }

  /**
   * Renders pinched organic blood droplets (PASS_03_BLOOD) onto a p5 graphics
   * buffer or CanvasRenderingContext2D.
   */
  function paintBloodDroplets(g, x, y, blobs, col, lightDx = 0.60, lightDy = 0.80, lightCtx = null) {
    if (!g || !Array.isArray(blobs) || !blobs.length) return false;
    const ctx = g.drawingContext || g;
    if (!ctx || typeof ctx.beginPath !== 'function') return false;
    const pal = deriveBloodPalette(col, lightCtx, 0.08);
    ctx.save();
    try {
      ctx.translate(x, y);
      for (let i = 0; i < blobs.length; i++) {
        const b = blobs[i];
        const ox = Number(b.ox) || 0;
        const oy = Number(b.oy) || 0;
        const sz = Math.max(0.8, Number(b.sz) || 2.2);
        const ang = Number.isFinite(b.ang) ? b.ang : Math.atan2(oy, ox);
        const len = Number.isFinite(b.len) ? b.len : sz * 1.4;
        const wid = Number.isFinite(b.wid) ? b.wid : sz * 0.34;
        tracePinchedSpatter(ctx, ox, oy, ang, len, wid, b.neckRatio || 0.38);
        ctx.fillStyle = i % 3 === 0 ? pal.deepCore : (i % 3 === 1 ? pal.body : pal.edge);
        ctx.fill();
      }
    } finally {
      ctx.restore();
    }
    return true;
  }

  /**
   * Enhances the existing directional vector splatters with cohesive wet depth:
   * soft ground-soak edge, original crisp polygon geometry, and subtle up-light
   * wet specular highlight glints so vector splatters and volumetric pools match.
   */
  function paintEnhancedVectorBlood(g, x, y, paths, col, lightDx = 0.60, lightDy = 0.80) {
    if (!g || !Array.isArray(paths) || !paths.length) return false;
    const ctx = g.drawingContext || g;
    if (!ctx || typeof ctx.beginPath !== 'function') return false;
    const pal = deriveBloodPalette(col);
    const lLen = Math.hypot(lightDx, lightDy) || 1;
    const ldx = lightDx / lLen, ldy = lightDy / lLen;

    ctx.save();
    try {
      ctx.translate(x, y);
      // Pass 1: subtle directional depth shadow under the vector fan
      ctx.fillStyle = pal.shadowLip;
      for (let i = 0; i < paths.length; i++) {
        const pts = paths[i].points;
        if (!pts || pts.length < 3) continue;
        ctx.beginPath();
        ctx.moveTo(pts[0][0] + ldx * 0.9, pts[0][1] + ldy * 0.9);
        for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0] + ldx * 0.9, pts[k][1] + ldy * 0.9);
        ctx.closePath();
        ctx.fill();
      }

      // Pass 2: crisp original directional vector polygons with arterial depth
      for (let i = 0; i < paths.length; i++) {
        const path = paths[i];
        const pts = path.points;
        if (!pts || pts.length < 3) continue;
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
        ctx.closePath();
        ctx.fillStyle = path.tone ? pal.edge : (i === 0 ? pal.deepCore : pal.body);
        ctx.fill();
      }

      // Pass 3: subtle wet specular rim glint on the primary core & thick fingers
      ctx.strokeStyle = pal.specular;
      ctx.lineWidth = 1.05;
      ctx.lineCap = 'round';
      for (let i = 0; i < Math.min(paths.length, 6); i++) {
        const pts = paths[i].points;
        if (!pts || pts.length < 5) continue;
        ctx.beginPath();
        let started = false;
        for (let k = 0; k < pts.length; k++) {
          const prev = pts[(k - 1 + pts.length) % pts.length];
          const cur = pts[k];
          const nxt = pts[(k + 1) % pts.length];
          const tx = nxt[0] - prev[0], ty = nxt[1] - prev[1];
          const tl = Math.hypot(tx, ty) || 1;
          const nx = ty / tl, ny = -tx / tl;
          if (-(nx * ldx + ny * ldy) > 0.45) {
            const hx = cur[0] - nx * 0.95;
            const hy = cur[1] - ny * 0.95;
            if (!started) { ctx.moveTo(hx, hy); started = true; }
            else ctx.lineTo(hx, hy);
          } else {
            started = false;
          }
        }
        ctx.stroke();
      }
    } finally {
      ctx.restore();
    }
    return true;
  }


  // =========================================================================
  // Nova-Inspired Physics Fluid Blood Surrogate (Unified Height-Field,
  // Beer-Lambert Optical Thickness, Surface-Normal Fresnel Specular,
  // 90-Degree Curb Bends, & Gravity Wall Drips + Base-Seam Pooling)
  // =========================================================================

  const BLOOD_KIND_EMPTY = 0;
  const BLOOD_KIND_CRIMSON = 1;
  const BLOOD_KIND_ICHOR = 2;
  const BLOOD_KIND_OIL = 3;

  // Precomputed Beer-Lambert optical absorption LUTs (256 thickness levels x 4 RGBA)
  // Zero Math.exp / Math.pow in the hot pixel shading loop for locked 60 FPS mobile.
  const _BLOOD_LUT = {
    [BLOOD_KIND_CRIMSON]: new Uint8Array(256 * 4),
    [BLOOD_KIND_ICHOR]: new Uint8Array(256 * 4),
    [BLOOD_KIND_OIL]: new Uint8Array(256 * 4),
  };

  (function initBloodOpticalLUTs() {
    const cLut = _BLOOD_LUT[BLOOD_KIND_CRIMSON];
    const iLut = _BLOOD_LUT[BLOOD_KIND_ICHOR];
    const oLut = _BLOOD_LUT[BLOOD_KIND_OIL];

    for (let h = 0; h < 256; h++) {
      const off = h * 4;
      if (h === 0) {
        cLut[off + 3] = 0; iLut[off + 3] = 0; oLut[off + 3] = 0;
        continue;
      }
      if (h < 20) {
        // Capillary asphalt/concrete soak skirt (absorbs softly into ground grain)
        const t = h / 20;
        const a = Math.round(t * t * 118);
        cLut[off] = 66; cLut[off + 1] = 8; cLut[off + 2] = 12; cLut[off + 3] = a;
        iLut[off] = 92; iLut[off + 1] = 112; iLut[off + 2] = 22; iLut[off + 3] = a;
        oLut[off] = 14; oLut[off + 1] = 15; oLut[off + 2] = 18; oLut[off + 3] = a;
      } else {
        // True liquid film: Beer-Lambert absorption I = I0 * exp(-alpha * tau)
        const tau = (h - 20) / 235;
        const alpha = Math.round(clamp(168 + Math.pow(tau, 0.42) * 84, 168, 252));

        // Crimson arterial -> venous -> deep coagulated oxblood core
        const cr = Math.round(clamp(162 * Math.exp(-1.28 * tau) + 14 * (1 - tau), 24, 178));
        const cg = Math.round(clamp(22 * Math.exp(-2.65 * tau) + 2, 3, 28));
        const cb = Math.round(clamp(28 * Math.exp(-2.15 * tau) + 4, 5, 34));
        cLut[off] = cr; cLut[off + 1] = cg; cLut[off + 2] = cb; cLut[off + 3] = alpha;

        // Alien ichor
        const ir = Math.round(clamp(196 * Math.exp(-1.05 * tau) + 18, 42, 215));
        const ig = Math.round(clamp(232 * Math.exp(-0.88 * tau) + 22, 68, 245));
        const ib = Math.round(clamp(54 * Math.exp(-1.75 * tau) + 6, 8, 66));
        iLut[off] = ir; iLut[off + 1] = ig; iLut[off + 2] = ib; iLut[off + 3] = alpha;

        // Viscous oil
        const or_ = Math.round(clamp(34 * Math.exp(-1.45 * tau) + 5, 5, 42));
        const og = Math.round(clamp(36 * Math.exp(-1.45 * tau) + 6, 6, 44));
        const ob = Math.round(clamp(44 * Math.exp(-1.35 * tau) + 8, 8, 52));
        oLut[off] = or_; oLut[off + 1] = og; oLut[off + 2] = ob; oLut[off + 3] = alpha;
      }
    }
  })();

  function classifyBloodKind(col) {
    const parsed = parseRgbColor(col, 152, 18, 26, 1);
    if (parsed.r < 45 && parsed.g < 45 && parsed.b < 45) return BLOOD_KIND_OIL;
    if (parsed.g > parsed.r * 1.15 && parsed.g > parsed.b * 1.3) return BLOOD_KIND_ICHOR;
    return BLOOD_KIND_CRIMSON;
  }

  /**
   * Compact per-chunk fluid height/thickness state.
   * Stores accumulated film thickness (0..255), fluid species, and riser-occlusion mask.
   */
  function createBloodFluidField(w, h) {
    const iw = Math.max(1, w | 0);
    const ih = Math.max(1, h | 0);
    const field = {
      w: iw,
      h: ih,
      height: new Uint8Array(iw * ih),
      kind: new Uint8Array(iw * ih),
      riser: new Uint8Array(iw * ih), // >0 marks 90-degree vertical curb riser face
      grow(oldBx, oldBy, newBx, newBy, newW, newH) {
        const nw = Math.max(1, newW | 0);
        const nh = Math.max(1, newH | 0);
        const nextH = new Uint8Array(nw * nh);
        const nextK = new Uint8Array(nw * nh);
        const nextR = new Uint8Array(nw * nh);
        const dx = (oldBx - newBx) | 0;
        const dy = (oldBy - newBy) | 0;
        const ow = this.w, oh = this.h;
        for (let y = 0; y < oh; y++) {
          const ty = y + dy;
          if (ty < 0 || ty >= nh) continue;
          const srcRow = y * ow;
          const dstRow = ty * nw + dx;
          for (let x = 0; x < ow; x++) {
            const tx = x + dx;
            if (tx < 0 || tx >= nw) continue;
            const hVal = this.height[srcRow + x];
            if (hVal !== 0) {
              nextH[dstRow + x] = hVal;
              nextK[dstRow + x] = this.kind[srcRow + x];
              nextR[dstRow + x] = this.riser[srcRow + x];
            }
          }
        }
        this.w = nw;
        this.h = nh;
        this.height = nextH;
        this.kind = nextK;
        this.riser = nextR;
      },
      clear() {
        this.height.fill(0);
        this.kind.fill(0);
        this.riser.fill(0);
      },
    };
    return field;
  }

  // Reusable scratch dirty rect to avoid per-stamp object allocations
  const _fluidDirty = { x0: 0, y0: 0, x1: 0, y1: 0, valid: false };

  function _resetFluidDirty() {
    _fluidDirty.x0 = 1e9;
    _fluidDirty.y0 = 1e9;
    _fluidDirty.x1 = -1e9;
    _fluidDirty.y1 = -1e9;
    _fluidDirty.valid = false;
  }

  function _expandFluidDirty(x0, y0, x1, y1, w, h) {
    const cx0 = Math.max(0, Math.floor(x0));
    const cy0 = Math.max(0, Math.floor(y0));
    const cx1 = Math.min(w - 1, Math.ceil(x1));
    const cy1 = Math.min(h - 1, Math.ceil(y1));
    if (cx1 < cx0 || cy1 < cy0) return;
    if (cx0 < _fluidDirty.x0) _fluidDirty.x0 = cx0;
    if (cy0 < _fluidDirty.y0) _fluidDirty.y0 = cy0;
    if (cx1 > _fluidDirty.x1) _fluidDirty.x1 = cx1;
    if (cy1 > _fluidDirty.y1) _fluidDirty.y1 = cy1;
    _fluidDirty.valid = true;
  }

  // Smooth coalescence operator: merges overlapping fluid volumes without harsh seams
  function _coalesceTexel(field, idx, deltaH, kindCode, riserFlag) {
    if (deltaH <= 0.25) return;
    const oldH = field.height[idx];
    // Lubrication film union: existing liquid slightly resists infinite piling while deepening core
    const add = deltaH * (1 - 0.24 * (oldH / 255));
    const nextH = oldH + add;
    field.height[idx] = nextH >= 255 ? 255 : (nextH | 0);
    if (kindCode && (oldH < 18 || deltaH >= oldH * 0.35)) {
      field.kind[idx] = kindCode;
    } else if (field.kind[idx] === 0) {
      field.kind[idx] = kindCode || BLOOD_KIND_CRIMSON;
    }
    if (riserFlag && riserFlag > field.riser[idx]) {
      field.riser[idx] = riserFlag;
    }
  }

  // Precomputes a 64-bin polar radius table from poolData.contour for O(1) pixel evaluation
  function _ensurePoolPolarLUT(poolData) {
    if (poolData._polarR) return poolData._polarR;
    const contour = poolData.contour;
    const bins = 64;
    const lut = new Float32Array(bins);
    if (!contour || contour.length < 3) {
      lut.fill(poolData.baseRadius || 16);
      poolData._polarR = lut;
      return lut;
    }
    const n = contour.length;
    const angles = new Float32Array(n);
    const rads = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const px = contour[i][0], py = contour[i][1];
      let a = Math.atan2(py, px);
      if (a < 0) a += Math.PI * 2;
      angles[i] = a;
      rads[i] = Math.hypot(px, py);
    }
    for (let b = 0; b < bins; b++) {
      const th = (b / bins) * Math.PI * 2;
      let bestR = poolData.baseRadius || 16;
      let bestD = 1e9;
      let secondR = bestR;
      let secondD = 1e9;
      for (let i = 0; i < n; i++) {
        let d = Math.abs(angles[i] - th);
        if (d > Math.PI) d = Math.PI * 2 - d;
        if (d < bestD) {
          secondD = bestD; secondR = bestR;
          bestD = d; bestR = rads[i];
        } else if (d < secondD) {
          secondD = d; secondR = rads[i];
        }
      }
      const sum = bestD + secondD;
      lut[b] = sum > 1e-5 ? (bestR * secondD + secondR * bestD) / sum : bestR;
    }
    poolData._polarR = lut;
    return lut;
  }

  function _samplePolarLUT(lut, dx, dy) {
    let a = Math.atan2(dy, dx);
    if (a < 0) a += Math.PI * 2;
    const f = (a * 10.185916357881302); // 64 / (2*PI)
    const i0 = (f | 0) & 63;
    const i1 = (i0 + 1) & 63;
    const t = f - (f | 0);
    return lut[i0] + (lut[i1] - lut[i0]) * t;
  }

  function _depositCapsule(field, x0, y0, x1, y1, r0, r1, peakH, kindCode, riserFlag) {
    const w = field.w, h = field.h;
    const maxR = Math.max(r0, r1) + 2;
    const bx0 = Math.max(0, Math.floor(Math.min(x0, x1) - maxR));
    const by0 = Math.max(0, Math.floor(Math.min(y0, y1) - maxR));
    const bx1 = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + maxR));
    const by1 = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + maxR));
    if (bx1 < bx0 || by1 < by0) return;
    _expandFluidDirty(bx0, by0, bx1, by1, w, h);

    const vx = x1 - x0, vy = y1 - y0;
    const lenSq = vx * vx + vy * vy;
    for (let py = by0; py <= by1; py++) {
      const row = py * w;
      const dy0 = py - y0;
      for (let px = bx0; px <= bx1; px++) {
        const dx0 = px - x0;
        let t = lenSq > 1e-4 ? (dx0 * vx + dy0 * vy) / lenSq : 0;
        if (t < 0) t = 0; else if (t > 1) t = 1;
        const cx = x0 + vx * t;
        const cy = y0 + vy * t;
        const rad = r0 + (r1 - r0) * t;
        const dSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
        const soakR = rad * 1.18;
        if (dSq >= soakR * soakR) continue;
        const d = Math.sqrt(dSq);
        let dh;
        if (d <= rad) {
          const u = 1 - (d * d) / (rad * rad + 1e-4);
          dh = peakH * (0.28 + 0.72 * Math.sqrt(u));
        } else {
          const u = 1 - (d - rad) / (soakR - rad + 1e-4);
          dh = 18 * u * u;
        }
        _coalesceTexel(field, row + px, dh, kindCode, riserFlag);
      }
    }
  }

  /**
   * Action-conditioned thin-film fluid deposition for a blood pool.
   * Uses telescoping delta deposition (progress - prevProgress) so growing pools
   * never self-stack, while overlapping separate pools coalesce seamlessly.
   * Optional curbInfo: { edgeX, edgeY, nx, ny, curbHeight } in field-local coords.
   */
  function depositFluidPool(field, x, y, poolData, colOrKind, progress = 1, prevProgress = 0, curbInfo = null) {
    if (!field || !poolData) return null;
    const p = clamp(Number(progress) || 0, 0, 1);
    const pPrev = clamp(Number(prevProgress) || 0, 0, p);
    if (p <= 0.005 || p <= pPrev + 1e-4) return null;

    const kindCode = typeof colOrKind === 'number' ? colOrKind : classifyBloodKind(colOrKind);
    const lut = _ensurePoolPolarLUT(poolData);
    const easeExp = 2.4 + BLOOD_P3_DEFAULTS.poolViscosity * 1.4;
    const easeNow = 1 - Math.pow(1 - p, easeExp);
    const easePrev = pPrev > 0.005 ? 1 - Math.pow(1 - pPrev, easeExp) : 0;
    const scaleNow = 0.15 + 0.85 * easeNow;
    const scalePrev = pPrev > 0.005 ? 0.15 + 0.85 * easePrev : 0;
    const fadeNow = smoothstep(0.0, 0.14, p);
    const fadePrev = pPrev > 0.005 ? smoothstep(0.0, 0.14, pPrev) : 0;

    const maxExtent = (poolData.maxExtent || poolData.baseRadius || 24) * scaleNow * 1.15 + 4;
    const w = field.w, h = field.h;
    const bx0 = Math.max(0, Math.floor(x - maxExtent));
    const by0 = Math.max(0, Math.floor(y - maxExtent));
    const bx1 = Math.min(w - 1, Math.ceil(x + maxExtent));
    const by1 = Math.min(h - 1, Math.ceil(y + maxExtent));

    _resetFluidDirty();
    if (bx1 >= bx0 && by1 >= by0) {
      _expandFluidDirty(bx0, by0, bx1, by1, w, h);
      const peakNow = (142 + Math.min(48, (poolData.baseRadius || 18) * 1.4)) * fadeNow;
      const peakPrev = (142 + Math.min(48, (poolData.baseRadius || 18) * 1.4)) * fadePrev;
      const hasCurb = !!(curbInfo && Number.isFinite(curbInfo.edgeX));
      const cEx = hasCurb ? curbInfo.edgeX : 0;
      const cEy = hasCurb ? curbInfo.edgeY : 0;
      const cNx = hasCurb ? curbInfo.nx : 0;
      const cNy = hasCurb ? curbInfo.ny : 0;

      for (let py = by0; py <= by1; py++) {
        const row = py * w;
        const dy = py - y;
        for (let px = bx0; px <= bx1; px++) {
          const dx = px - x;
          // If this pool is on a sidewalk next to a curb, clip direct flat spill past the curb lip
          // (the 90-degree curb bend solver handles vertical riser + gutter pooling separately!)
          let curbLipBoost = 1.0;
          if (hasCurb) {
            const signedOut = (px - cEx) * cNx + (py - cEy) * cNy;
            if (signedOut > 0.5) continue;
            // Surface tension pinning slightly thickens fluid right at the curb lip
            if (signedOut > -3.5) curbLipBoost = 1.18;
          }

          const dist = Math.hypot(dx, dy);
          const baseR = _samplePolarLUT(lut, dx, dy);
          const rNow = baseR * scaleNow;
          const soakNow = rNow * 1.08;
          if (dist >= soakNow) continue;

          let hNow;
          if (dist <= rNow) {
            const u = 1 - (dist * dist) / (rNow * rNow + 1e-4);
            // Thin-film lubrication dome profile: flat glossy core, curved capillary meniscus edge
            hNow = (22 + peakNow * Math.pow(u, 0.48)) * curbLipBoost;
          } else {
            const u = 1 - (dist - rNow) / (soakNow - rNow + 1e-4);
            hNow = 19 * u * u * fadeNow;
          }

          let hPrev = 0;
          if (scalePrev > 0) {
            const rPrev = baseR * scalePrev;
            const soakPrev = rPrev * 1.08;
            if (dist <= rPrev) {
              const u = 1 - (dist * dist) / (rPrev * rPrev + 1e-4);
              hPrev = (22 + peakPrev * Math.pow(u, 0.48)) * curbLipBoost;
            } else if (dist < soakPrev) {
              const u = 1 - (dist - rPrev) / (soakPrev - rPrev + 1e-4);
              hPrev = 19 * u * u * fadePrev;
            }
          }

          const dh = hNow - hPrev;
          if (dh > 0.35) {
            _coalesceTexel(field, row + px, dh, kindCode, 0);
          }
        }
      }
    }

    // Deposit downhill gravity rivulets seamlessly into the same height field
    const rivulets = poolData.rivulets;
    if (rivulets && rivulets.length) {
      for (let i = 0; i < rivulets.length; i++) {
        const rv = rivulets[i];
        if (p <= rv.delay) continue;
        const rpNow = clamp((p - rv.delay) / Math.max(0.20, 1 - rv.delay), 0, 1);
        const rpPrev = pPrev > rv.delay ? clamp((pPrev - rv.delay) / Math.max(0.20, 1 - rv.delay), 0, 1) : 0;
        if (rpNow <= rpPrev + 0.01) continue;
        const e0 = 1 - Math.pow(1 - rpPrev, 2.3);
        const e1 = 1 - Math.pow(1 - rpNow, 2.3);
        const sx = x + (rv.p0[0] + (rv.tip[0] - rv.p0[0]) * e0) * scaleNow;
        const sy = y + (rv.p0[1] + (rv.tip[1] - rv.p0[1]) * e0) * scaleNow;
        const ex = x + (rv.p0[0] + (rv.tip[0] - rv.p0[0]) * e1) * scaleNow;
        const ey = y + (rv.p0[1] + (rv.tip[1] - rv.p0[1]) * e1) * scaleNow;
        const rw = Math.max(1.2, (rv.width || 2.2) * 0.58 * scaleNow);
        _depositCapsule(field, sx, sy, ex, ey, rw, rw * 0.92, 138, kindCode, 0);
      }
    }

    // Deposit perimeter satellite droplets once their delay threshold crosses
    const droplets = poolData.droplets;
    if (droplets && droplets.length) {
      for (let i = 0; i < droplets.length; i++) {
        const dr = droplets[i];
        if (p >= dr.delay && pPrev < dr.delay) {
          const dx = x + dr.x * scaleNow;
          const dy = y + dr.y * scaleNow;
          const len = (dr.len || 3) * scaleNow;
          const wid = Math.max(0.9, (dr.wid || 1.4) * scaleNow);
          const ca = Math.cos(dr.ang || 0), sa = Math.sin(dr.ang || 0);
          _depositCapsule(
            field,
            dx - ca * len * 0.42, dy - sa * len * 0.42,
            dx + ca * len * 0.58, dy + sa * len * 0.58,
            wid * 0.45, wid * 0.95, 128, kindCode, 0
          );
        }
      }
    }

    // 90-degree curb bend solver: when sidewalk pool reaches the curb lip,
    // bend 90 degrees vertically down the curb riser face, then 90 degrees into the street gutter!
    if (curbInfo && Number.isFinite(curbInfo.edgeX)) {
      const reach = (poolData.baseRadius || 18) * scaleNow * 1.05;
      const distToEdge = -((x - curbInfo.edgeX) * curbInfo.nx + (y - curbInfo.edgeY) * curbInfo.ny);
      if (reach > distToEdge - 1) {
        const overflowNow = clamp((reach - distToEdge + 1) / Math.max(8, (poolData.baseRadius || 18) * 0.9), 0, 1);
        const reachPrev = (poolData.baseRadius || 18) * scalePrev * 1.05;
        const overflowPrev = scalePrev > 0 ? clamp((reachPrev - distToEdge + 1) / Math.max(8, (poolData.baseRadius || 18) * 0.9), 0, 1) : 0;
        if (overflowNow > overflowPrev + 0.01) {
          _depositCurbBendInternal(field, x, y, curbInfo, poolData, kindCode, overflowNow, overflowPrev);
        }
      }
    }

    return _fluidDirty.valid ? _fluidDirty : null;
  }

  function _depositCurbBendInternal(field, x, y, curbInfo, poolData, kindCode, ovNow, ovPrev) {
    const nx = curbInfo.nx, ny = curbInfo.ny;
    const tx = -ny, ty = nx;
    const curbH = curbInfo.curbHeight || 7;
    // Project pool center onto the curb edge line
    const alongDist = (x - curbInfo.edgeX) * tx + (y - curbInfo.edgeY) * ty;
    const lipX = curbInfo.edgeX + tx * alongDist;
    const lipY = curbInfo.edgeY + ty * alongDist;

    const halfSpan = Math.min(24, (poolData.baseRadius || 18) * 0.65);
    const seed = (poolData.seed || 1337) ^ 0x51a7c9;
    const rnd = makePrng(seed >>> 0 || 1);
    const streamCount = 2 + Math.floor(rnd() * 3);

    for (let i = 0; i < streamCount; i++) {
      const frac = streamCount === 1 ? 0 : (i / (streamCount - 1) - 0.5) * 2;
      const uOff = frac * halfSpan * 0.85 + (rnd() - 0.5) * 4.5;
      const streamDelay = 0.06 + rnd() * 0.28;
      if (ovNow <= streamDelay) continue;
      const spNow = clamp((ovNow - streamDelay) / Math.max(0.25, 1 - streamDelay), 0, 1);
      const spPrev = ovPrev > streamDelay ? clamp((ovPrev - streamDelay) / Math.max(0.25, 1 - streamDelay), 0, 1) : 0;
      if (spNow <= spPrev + 0.01) continue;

      const startX = lipX + tx * uOff;
      const startY = lipY + ty * uOff;
      const wStream = 1.4 + rnd() * 1.4;

      // Phase 1 (0..0.48): 90-degree vertical drop down the curb riser face (marked with riser=180 for shadow shading)
      const rNow = Math.min(1, spNow / 0.48);
      const rPrev = Math.min(1, spPrev / 0.48);
      if (rNow > rPrev) {
        const d0 = rPrev * curbH;
        const d1 = rNow * curbH;
        _depositCapsule(
          field,
          startX + nx * d0, startY + ny * d0,
          startX + nx * d1, startY + ny * d1,
          wStream * 0.95, wStream * 0.80, 148, kindCode, 180
        );
      }

      // Phase 2 (0.45..1.0): second 90-degree bend horizontally into the street asphalt gutter!
      if (spNow > 0.45) {
        const gNow = clamp((spNow - 0.45) / 0.55, 0, 1);
        const gPrev = spPrev > 0.45 ? clamp((spPrev - 0.45) / 0.55, 0, 1) : 0;
        const gutLen = 6 + rnd() * 12;
        const gutSpread = (rnd() - 0.5) * 5;
        const gx0 = startX + nx * (curbH + gPrev * gutLen) + tx * (gPrev * gutSpread);
        const gy0 = startY + ny * (curbH + gPrev * gutLen) + ty * (gPrev * gutSpread);
        const gx1 = startX + nx * (curbH + gNow * gutLen) + tx * (gNow * gutSpread);
        const gy1 = startY + ny * (curbH + gNow * gutLen) + ty * (gNow * gutSpread);
        _depositCapsule(field, gx0, gy0, gx1, gy1, wStream * 0.85, wStream * (1.2 + gNow * 1.4), 132, kindCode, 0);
      }
    }
  }

  /**
   * Deposits directional organic droplets (shotgun, single shot, arterial, slash)
   * directly into the unified fluid height field so spatters coalesce seamlessly with pools.
   */
  function depositFluidDroplets(field, x, y, blobs, colOrKind) {
    if (!field || !Array.isArray(blobs) || !blobs.length) return null;
    const kindCode = typeof colOrKind === 'number' ? colOrKind : classifyBloodKind(colOrKind);
    _resetFluidDirty();

    for (let i = 0; i < blobs.length; i++) {
      const b = blobs[i];
      if (!b || b.isScorch) continue;
      const ox = x + (Number(b.ox) || 0);
      const oy = y + (Number(b.oy) || 0);
      const sz = Math.max(0.8, Number(b.sz) || 2.2);
      const ang = Number.isFinite(b.ang) ? b.ang : Math.atan2(b.oy || 0, b.ox || 1);
      const len = Number.isFinite(b.len) ? b.len : sz * 1.45;
      const wid = Math.max(0.75, Number.isFinite(b.wid) ? b.wid : sz * 0.36);
      const ca = Math.cos(ang), sa = Math.sin(ang);
      // A blob may give its own depth (b.peak): a drop joining a puddle adds a thin film.
      const peak = Number.isFinite(b.peak) ? b.peak : 124 + Math.min(56, sz * 9);
      // Pinched-tail to bulbous-head directional trajectory
      _depositCapsule(
        field,
        ox - ca * len * 0.45, oy - sa * len * 0.45,
        ox + ca * len * 0.55, oy + sa * len * 0.55,
        wid * 0.38, wid * 0.98, peak, kindCode, 0
      );
    }
    return _fluidDirty.valid ? _fluidDirty : null;
  }

  /**
   * Deposits directional kill / sword vector fan polygons into the unified fluid height field.
   */
  function depositFluidVectors(field, x, y, paths, colOrKind) {
    if (!field || !Array.isArray(paths) || !paths.length) return null;
    const kindCode = typeof colOrKind === 'number' ? colOrKind : classifyBloodKind(colOrKind);
    _resetFluidDirty();
    const w = field.w, h = field.h;

    for (let pIdx = 0; pIdx < paths.length; pIdx++) {
      const pts = paths[pIdx] && paths[pIdx].points;
      if (!pts || pts.length < 3) continue;
      let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
      let cx = 0, cy = 0;
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const vx = x + pts[i][0], vy = y + pts[i][1];
        cx += vx; cy += vy;
        if (vx < minX) minX = vx;
        if (vx > maxX) maxX = vx;
        if (vy < minY) minY = vy;
        if (vy > maxY) maxY = vy;
      }
      cx /= n; cy /= n;
      const bx0 = Math.max(0, Math.floor(minX - 2));
      const by0 = Math.max(0, Math.floor(minY - 2));
      const bx1 = Math.min(w - 1, Math.ceil(maxX + 2));
      const by1 = Math.min(h - 1, Math.ceil(maxY + 2));
      if (bx1 < bx0 || by1 < by0) continue;
      _expandFluidDirty(bx0, by0, bx1, by1, w, h);

      const peakH = pIdx === 0 ? 156 : (paths[pIdx].tone ? 112 : 134);
      const radEst = Math.max(2, Math.hypot(maxX - minX, maxY - minY) * 0.5);

      for (let py = by0; py <= by1; py++) {
        const row = py * w;
        for (let px = bx0; px <= bx1; px++) {
          // Ray-casting point-in-polygon
          let inside = false;
          for (let i = 0, j = n - 1; i < n; j = i++) {
            const xi = x + pts[i][0], yi = y + pts[i][1];
            const xj = x + pts[j][0], yj = y + pts[j][1];
            if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / ((yj - yi) || 1e-6) + xi)) {
              inside = !inside;
            }
          }
          if (!inside) continue;
          const dNorm = clamp(Math.hypot(px - cx, py - cy) / radEst, 0, 1);
          const dh = 24 + peakH * (1 - 0.52 * dNorm * dNorm);
          _coalesceTexel(field, row + px, dh, kindCode, 0);
        }
      }
    }
    return _fluidDirty.valid ? _fluidDirty : null;
  }

  /**
   * Deposits a dynamically growing triangulated puddle from 2 or 3+ continuous
   * blood spray drop points (e.g. multi-hole auto-fire weapon deaths) into the
   * unified fluid height field. Drop-point lobes pool first, then coalesce
   * smoothly across the triangulated interior and connecting meniscus bridges.
   */
  function depositTriangulatedSprayPool(field, points, colOrKind, progress = 1, prevProgress = 0, seed = 1, curbInfo = null) {
    if (!field || !Array.isArray(points) || points.length < 2) return null;
    const p = clamp(Number(progress) || 0, 0, 1);
    const pPrev = clamp(Number(prevProgress) || 0, 0, p);
    if (p <= 0.005 || p <= pPrev + 1e-4) return null;

    const kindCode = typeof colOrKind === 'number' ? colOrKind : classifyBloodKind(colOrKind);
    const easeExp = 2.4 + BLOOD_P3_DEFAULTS.poolViscosity * 1.4;
    const easeNow = 1 - Math.pow(1 - p, easeExp);
    const easePrev = pPrev > 0.005 ? 1 - Math.pow(1 - pPrev, easeExp) : 0;
    const scaleNow = 0.20 + 0.80 * easeNow;
    const scalePrev = pPrev > 0.005 ? 0.20 + 0.80 * easePrev : 0;
    const fadeNow = smoothstep(0.0, 0.14, p);
    const fadePrev = pPrev > 0.005 ? smoothstep(0.0, 0.14, pPrev) : 0;
    // Triangulated interior / edge bridges coalesce once drop points have wet the floor
    const bridgeNow = smoothstep(0.20, 0.92, p);
    const bridgePrev = pPrev > 0.005 ? smoothstep(0.20, 0.92, pPrev) : 0;

    const n = points.length;
    let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
    let maxR = 8;
    for (let i = 0; i < n; i++) {
      const pt = points[i];
      const r = Math.max(5, Number(pt.r) || 10);
      if (r > maxR) maxR = r;
      if (pt.x - r < minX) minX = pt.x - r;
      if (pt.x + r > maxX) maxX = pt.x + r;
      if (pt.y - r < minY) minY = pt.y - r;
      if (pt.y + r > maxY) maxY = pt.y + r;
    }

    const pad = maxR * 0.45 + 4;
    const w = field.w, h = field.h;
    const bx0 = Math.max(0, Math.floor(minX - pad));
    const by0 = Math.max(0, Math.floor(minY - pad));
    const bx1 = Math.min(w - 1, Math.ceil(maxX + pad));
    const by1 = Math.min(h - 1, Math.ceil(maxY + pad));
    if (bx1 < bx0 || by1 < by0) return null;

    _resetFluidDirty();
    _expandFluidDirty(bx0, by0, bx1, by1, w, h);

    const hasCurb = !!(curbInfo && Number.isFinite(curbInfo.edgeX));
    const cEx = hasCurb ? curbInfo.edgeX : 0;
    const cEy = hasCurb ? curbInfo.edgeY : 0;
    const cNx = hasCurb ? curbInfo.nx : 0;
    const cNy = hasCurb ? curbInfo.ny : 0;

    const s0 = ((seed >>> 0) || 1);
    const ph1 = (s0 & 1023) * 0.0061359;
    const ph2 = ((s0 >>> 10) & 1023) * 0.0061359;
    const peakBase = 148 + Math.min(36, maxR * 1.4);
    const peakNow = peakBase * fadeNow;
    const peakPrev = peakBase * fadePrev;

    // Precompute triangle area sign for 3+ point fan triangulation (P0, Pi, Pi+1)
    const p0x = points[0].x, p0y = points[0].y;

    for (let py = by0; py <= by1; py++) {
      const row = py * w;
      for (let px = bx0; px <= bx1; px++) {
        let curbLipBoost = 1.0;
        if (hasCurb) {
          const signedOut = (px - cEx) * cNx + (py - cEy) * cNy;
          if (signedOut > 0.5) continue;
          if (signedOut > -3.5) curbLipBoost = 1.18;
        }

        // 1. Evaluate drop-point vertex lobes (smooth max across vertices)
        let uNow = 0, uPrev = 0;
        let soakNowU = 0, soakPrevU = 0;
        for (let i = 0; i < n; i++) {
          const pt = points[i];
          const dx = px - pt.x, dy = py - pt.y;
          const d = Math.hypot(dx, dy);
          const ang = Math.atan2(dy, dx);
          const mod = 1 + 0.13 * Math.cos(ang * 2 + ph1 + i * 1.9) + 0.08 * Math.sin(ang * 3 + ph2 - i * 1.3);
          const baseR = (Math.max(5, Number(pt.r) || 10)) * mod;

          const rN = baseR * scaleNow;
          if (d <= rN) {
            const u = 1 - (d * d) / (rN * rN + 1e-4);
            if (u > uNow) uNow = u;
          } else if (d < rN * 1.09) {
            const su = 1 - (d - rN) / (rN * 0.09 + 1e-4);
            if (su > soakNowU) soakNowU = su;
          }

          if (scalePrev > 0) {
            const rP = baseR * scalePrev;
            if (d <= rP) {
              const u = 1 - (d * d) / (rP * rP + 1e-4);
              if (u > uPrev) uPrev = u;
            } else if (d < rP * 1.09) {
              const su = 1 - (d - rP) / (rP * 0.09 + 1e-4);
              if (su > soakPrevU) soakPrevU = su;
            }
          }
        }

        // 2. Evaluate triangulated interior + connecting meniscus edge bridges
        if (bridgeNow > 0.005) {
          let insideTri = false;
          if (n >= 3) {
            for (let t = 1; t < n - 1; t++) {
              const ax = p0x, ay = p0y;
              const bx = points[t].x, by = points[t].y;
              const cx = points[t + 1].x, cy = points[t + 1].y;
              const v0x = cx - ax, v0y = cy - ay;
              const v1x = bx - ax, v1y = by - ay;
              const v2x = px - ax, v2y = py - ay;
              const dot00 = v0x * v0x + v0y * v0y;
              const dot01 = v0x * v1x + v0y * v1y;
              const dot02 = v0x * v2x + v0y * v2y;
              const dot11 = v1x * v1x + v1y * v1y;
              const dot12 = v1x * v2x + v1y * v2y;
              const denom = dot00 * dot11 - dot01 * dot01;
              if (Math.abs(denom) > 1e-4) {
                const inv = 1 / denom;
                const bu = (dot11 * dot02 - dot01 * dot12) * inv;
                const bv = (dot00 * dot12 - dot01 * dot02) * inv;
                if (bu >= 0 && bv >= 0 && bu + bv <= 1) {
                  insideTri = true;
                  break;
                }
              }
            }
          }

          // Edge distance across triangle perimeter (or single segment for 2 points)
          const edgeCount = n === 2 ? 1 : n;
          let minEdgeD = 1e9;
          let edgeMod = 1.0;
          for (let e = 0; e < edgeCount; e++) {
            const a = points[e];
            const b = points[(e + 1) % n];
            const ex = b.x - a.x, ey = b.y - a.y;
            const lenSq = ex * ex + ey * ey;
            const tProj = lenSq > 1e-4 ? clamp(((px - a.x) * ex + (py - a.y) * ey) / lenSq, 0, 1) : 0;
            const cx = a.x + ex * tProj, cy = a.y + ey * tProj;
            const dE = Math.hypot(px - cx, py - cy);
            if (dE < minEdgeD) {
              minEdgeD = dE;
              edgeMod = 0.84 + 0.16 * Math.sin(tProj * Math.PI) + 0.08 * Math.cos(tProj * 6.283 + ph1 + e);
            }
          }

          const bridgeHalfW = maxR * 0.56 * edgeMod;
          const bwNow = bridgeHalfW * bridgeNow;
          if (insideTri) {
            const triU = 0.72 * bridgeNow;
            if (triU > uNow) uNow = triU;
          } else if (minEdgeD <= bwNow) {
            const eu = (1 - (minEdgeD * minEdgeD) / (bwNow * bwNow + 1e-4)) * (0.78 * bridgeNow);
            if (eu > uNow) uNow = eu;
          } else if (minEdgeD < bwNow * 1.12) {
            const su = (1 - (minEdgeD - bwNow) / (bwNow * 0.12 + 1e-4)) * bridgeNow;
            if (su > soakNowU) soakNowU = su;
          }

          if (bridgePrev > 0.005) {
            const bwPrev = bridgeHalfW * bridgePrev;
            if (insideTri) {
              const triU = 0.72 * bridgePrev;
              if (triU > uPrev) uPrev = triU;
            } else if (minEdgeD <= bwPrev) {
              const eu = (1 - (minEdgeD * minEdgeD) / (bwPrev * bwPrev + 1e-4)) * (0.78 * bridgePrev);
              if (eu > uPrev) uPrev = eu;
            } else if (minEdgeD < bwPrev * 1.12) {
              const su = (1 - (minEdgeD - bwPrev) / (bwPrev * 0.12 + 1e-4)) * bridgePrev;
              if (su > soakPrevU) soakPrevU = su;
            }
          }
        }

        let hNow = 0;
        if (uNow > 0) {
          hNow = (22 + peakNow * Math.pow(uNow, 0.48)) * curbLipBoost;
        } else if (soakNowU > 0) {
          hNow = 19 * soakNowU * soakNowU * fadeNow;
        }

        let hPrev = 0;
        if (uPrev > 0) {
          hPrev = (22 + peakPrev * Math.pow(uPrev, 0.48)) * curbLipBoost;
        } else if (soakPrevU > 0) {
          hPrev = 19 * soakPrevU * soakPrevU * fadePrev;
        }

        const dh = hNow - hPrev;
        if (dh > 0.35) {
          _coalesceTexel(field, row + px, dh, kindCode, 0);
        }
      }
    }

    return _fluidDirty.valid ? _fluidDirty : null;
  }

  /**
   * Deposits an elongated wall-base seam meniscus pool hugging a wall face
   * when vertical wall gravity drips reach the floor junction.
   */
  function depositWallBaseSeamPool(field, x, y, tx, ty, nx, ny, vol, colOrKind) {
    if (!field) return null;
    const kindCode = typeof colOrKind === 'number' ? colOrKind : classifyBloodKind(colOrKind);
    _resetFluidDirty();
    const halfLen = clamp(4 + vol * 7.5, 3.5, 16);
    const width = clamp(2.2 + vol * 3.8, 1.8, 7.5);
    // Hugs the wall seam slightly outward along wall normal (nx, ny)
    const cx = x + nx * (width * 0.55);
    const cy = y + ny * (width * 0.55);
    _depositCapsule(
      field,
      cx - tx * halfLen, cy - ty * halfLen,
      cx + tx * halfLen, cy + ty * halfLen,
      width * 0.72, width * 0.72, 138 + Math.min(44, vol * 28), kindCode, 0
    );
    return _fluidDirty.valid ? _fluidDirty : null;
  }

  /**
   * Single-pass physical Beer-Lambert + Height-Gradient Normal Specular shader.
   * Shades ONLY the dirty rect (x0..x1, y0..y1) from the combined fluid height field.
   * Merged puddles share ONE continuous liquid surface and ONE unified meniscus highlight.
   * writeOnly: the surface holds this fluid and nothing else, so texels without
   * fluid are written clear and nothing is read back (a read from a GPU canvas
   * stalls the GPU).
   */
  function shadeBloodFluidRect(pg, field, x0, y0, x1, y1, lightDx = 0.60, lightDy = 0.80, lightCtx = null, writeOnly = false) {
    if (!pg || !field) return false;
    const ctx = pg.drawingContext || pg;
    if (!ctx || typeof ctx.putImageData !== 'function' ||
        typeof (writeOnly ? ctx.createImageData : ctx.getImageData) !== 'function') return false;

    const w = field.w, h = field.h;
    // Expand by 1px for Sobel height-gradient normal accuracy
    const rx0 = Math.max(0, Math.floor(x0) - 1);
    const ry0 = Math.max(0, Math.floor(y0) - 1);
    const rx1 = Math.min(w - 1, Math.ceil(x1) + 1);
    const ry1 = Math.min(h - 1, Math.ceil(y1) + 1);
    const rw = rx1 - rx0 + 1;
    const rh = ry1 - ry0 + 1;
    if (rw <= 0 || rh <= 0) return false;

    const img = writeOnly ? ctx.createImageData(rw, rh) : ctx.getImageData(rx0, ry0, rw, rh);
    const data = img.data;
    const hArr = field.height;
    const kArr = field.kind;
    const rArr = field.riser;

    // 3D light direction pointing TOWARD the light source (opposite shadow cast vector)
    const lLen = Math.hypot(lightDx, lightDy) || 1;
    const lx = -(lightDx / lLen) * 0.68;
    const ly = -(lightDy / lLen) * 0.68;
    const lz = 0.733;

    // Half-vector H = normalize(L + V) for oblique camera view V = (0, 0.34, 0.94)
    let hx = lx;
    let hy = ly + 0.34;
    let hz = lz + 0.94;
    const hLen = Math.hypot(hx, hy, hz) || 1;
    hx /= hLen; hy /= hLen; hz /= hLen;

    const contrast = lightCtx && Number.isFinite(lightCtx.contrast) ? lightCtx.contrast : 0.78;
    const nightAmt = 1 - smoothstep(0.08, 0.52, contrast);
    const lumaScale = clamp(1.0 - nightAmt * 0.42, 0.36, 1.04);
    const specStrength = BLOOD_P3_DEFAULTS.wetReflectivity * (1.0 - nightAmt * 0.25);

    const specR = nightAmt > 0.5 ? 186 : 254;
    const specG = nightAmt > 0.5 ? 214 : 244;
    const specB = nightAmt > 0.5 ? 255 : 238;

    for (let y = 0; y < rh; y++) {
      const fy = ry0 + y;
      const fRow = fy * w;
      const dRow = y * rw;
      const fRowUp = (fy > 0 ? fy - 1 : fy) * w;
      const fRowDn = (fy + 1 < h ? fy + 1 : fy) * w;

      for (let x = 0; x < rw; x++) {
        const fx = rx0 + x;
        const fIdx = fRow + fx;
        const hv = hArr[fIdx];
        if (hv === 0) continue; // Preserve any existing non-fluid paint (e.g. scorch marks)

        const kind = kArr[fIdx] || BLOOD_KIND_CRIMSON;
        const lut = _BLOOD_LUT[kind] || _BLOOD_LUT[BLOOD_KIND_CRIMSON];
        const lOff = hv * 4;
        let r = lut[lOff] * lumaScale;
        let g = lut[lOff + 1] * lumaScale;
        let b = lut[lOff + 2] * lumaScale;
        const a = lut[lOff + 3];

        // 90-degree vertical curb riser occlusion: darker vertical plane sells the 90-degree drop
        const riserVal = rArr[fIdx];
        if (riserVal > 0) {
          r *= 0.62;
          g *= 0.58;
          b *= 0.64;
        }

        // Height-gradient surface normal for liquid film (hv >= 20)
        if (hv >= 20) {
          const fxL = fx > 0 ? fx - 1 : fx;
          const fxR = fx + 1 < w ? fx + 1 : fx;
          const gx = hArr[fRow + fxL] - hArr[fRow + fxR];
          const gy = hArr[fRowUp + fx] - hArr[fRowDn + fx];
          const gz = 34.0;
          const invN = 1 / Math.sqrt(gx * gx + gy * gy + gz * gz);
          const nx = gx * invN;
          const ny = gy * invN;
          const nz = gz * invN;

          // Subtle directional meniscus shading (grounded lip shadow + gentle top light)
          const ndotl = nx * lx + ny * ly + nz * lz;
          const diff = 0.84 + 0.24 * clamp(ndotl, -0.5, 1.0);
          r *= diff;
          g *= diff;
          b *= diff;

          // Unified wet Fresnel + Blinn-Phong specular along curved outer meniscus ONLY
          // (Interior flat basin has gx~0, gy~0 -> zero fake stacked interior glints!)
          const slopeSq = nx * nx + ny * ny;
          if (slopeSq > 0.015 && specStrength > 0.05) {
            const ndoth = nx * hx + ny * hy + nz * hz;
            if (ndoth > 0.55) {
              const s2 = ndoth * ndoth;
              const s4 = s2 * s2;
              const s8 = s4 * s4;
              const s16 = s8 * s8;
              const s32 = s16 * s16;
              const meniscusMask = clamp((slopeSq - 0.015) * 4.2, 0, 1);
              const fresnel = 0.35 + 0.65 * Math.pow(1 - nz, 2);
              const spec = clamp((s16 * 0.28 + s32 * 0.95) * meniscusMask * fresnel * specStrength, 0, 0.82);
              r += (specR - r) * spec;
              g += (specG - g) * spec;
              b += (specB - b) * spec;
            }
          }
        }

        const pOff = (dRow + x) * 4;
        data[pOff] = r > 255 ? 255 : (r < 0 ? 0 : r | 0);
        data[pOff + 1] = g > 255 ? 255 : (g < 0 ? 0 : g | 0);
        data[pOff + 2] = b > 255 ? 255 : (b < 0 ? 0 : b | 0);
        data[pOff + 3] = a;
      }
    }

    ctx.putImageData(img, rx0, ry0);
    return true;
  }

  // =========================================================================
  // Physics-Driven Wall Splatter, Gravity Drips, & Wall-Base Seam Pooling
  // =========================================================================

  /**
   * Builds a physics-grounded wall splatter with organic impact splash,
   * radiating pinched wall droplets, and Rayleigh-Taylor gravity drips that
   * flow down the masonry and pool at the wall-sidewalk base seam.
   */
  function buildWallBloodSplash(seed, rise, col, opts = {}) {
    const s = ((Number(seed) | 0) ^ 0x6c8e9cf5) >>> 0 || 1;
    const rnd = makePrng(s);
    const wallRise = Math.max(8, Number(rise) || 24);
    const impactV = clamp(
      Number.isFinite(opts.impactV) ? opts.impactV : wallRise * (0.46 + rnd() * 0.32),
      3,
      wallRise - 2
    );
    const intensity = clamp(Number(opts.intensity) || 1.0, 0.45, 1.8);
    const coreR = clamp((5.5 + rnd() * 5.0) * intensity, 3.5, Math.min(18, wallRise * 0.45));

    // Organic multi-harmonic wall impact silhouette (16 pts)
    const p2 = rnd() * Math.PI * 2, p3 = rnd() * Math.PI * 2, p5 = rnd() * Math.PI * 2;
    const contour = [];
    for (let i = 0; i < 16; i++) {
      const th = (i / 16) * Math.PI * 2;
      const mod = 1 + 0.18 * Math.sin(2 * th + p2) + 0.14 * Math.cos(3 * th + p3) + 0.08 * Math.sin(5 * th + p5);
      const u = Math.cos(th) * coreR * (1.15 + rnd() * 0.18) * mod;
      const v = impactV + Math.sin(th) * coreR * 0.88 * mod;
      contour.push([u, clamp(v, 0.8, wallRise - 0.8)]);
    }

    // Radiating pinched spatter droplets across the masonry face
    const spatters = [];
    const spatCount = Math.round((8 + rnd() * 8) * intensity);
    for (let i = 0; i < spatCount; i++) {
      const ang = rnd() * Math.PI * 2;
      const reach = coreR * (0.85 + Math.pow(rnd(), 0.72) * 2.4);
      const su = Math.cos(ang) * reach * 1.25;
      const sv = clamp(impactV + Math.sin(ang) * reach * 0.85, 1.0, wallRise - 1.0);
      const sz = (1.1 + Math.pow(rnd(), 1.9) * 3.2) * intensity;
      spatters.push({
        u: su,
        v: sv,
        ang,
        len: sz * (1.2 + rnd() * 1.3),
        wid: sz * (0.30 + rnd() * 0.25),
        neckRatio: 0.30 + rnd() * 0.25,
      });
    }

    // Gravity-driven Rayleigh-Taylor drips spawning from the lower rim of the wall splash
    const dripCount = Math.max(2, Math.min(8, Math.round((3 + rnd() * 4) * intensity)));
    const drips = [];
    for (let i = 0; i < dripCount; i++) {
      const frac = dripCount === 1 ? 0 : (i / (dripCount - 1) - 0.5) * 2;
      const u = frac * coreR * 0.92 + (rnd() - 0.5) * 3.5;
      const vStart = clamp(impactV - coreR * (0.15 + rnd() * 0.45), 2.0, wallRise - 1.5);
      const vol = (0.42 + rnd() * 0.85) * intensity;
      // Heavy drips reach the base seam (v=0); light drips stall naturally mid-wall
      const reachesBase = vol > 0.58;
      const stallV = reachesBase ? 0.4 : clamp(vStart - (3 + rnd() * (vStart * 0.65)), 1.4, vStart - 1.0);
      drips.push({
        u,
        vStart,
        v: vStart,
        vel: 0,
        vol,
        initVol: vol,
        w: clamp(0.85 + vol * 1.15, 0.8, 2.8),
        headR: clamp(1.1 + vol * 1.35, 1.0, 3.3),
        wobbleAmp: 0.35 + rnd() * 0.85,
        wobbleFreq: 0.22 + rnd() * 0.25,
        wobblePhase: rnd() * Math.PI * 2,
        stallV,
        delay: rnd() * 0.45,
        age: 0,
        pooled: false,
        active: true,
      });
    }

    return {
      impactV,
      coreR,
      contour,
      spatters,
      drips,
      age: 0,
      hasActiveDrips: drips.length > 0,
    };
  }

  const _wallBaseDeposits = [];

  /**
   * Advances physics-driven wall gravity drips (lubrication velocity v ~ g*vol/mu(t)).
   * Returns a reused scratch array of { u, vol } for any drips that just reached
   * the wall-floor base seam so the caller can pool them onto the sidewalk fluid field.
   */
  function stepWallBloodDrips(splash, dtSec = 1 / 60) {
    _wallBaseDeposits.length = 0;
    if (!splash || !splash.hasActiveDrips || !splash.drips) return _wallBaseDeposits;
    const dt = clamp(Number(dtSec) || (1 / 60), 0.001, 0.06);
    splash.age += dt;
    const gWall = (BLOOD_P3_DEFAULTS.gravity || 580) * 0.032 * (BLOOD_P3_DEFAULTS.dripRate || 1.75);
    const drying = BLOOD_P3_DEFAULTS.dryingRate || 0.55;
    let anyActive = false;

    for (let i = 0; i < splash.drips.length; i++) {
      const d = splash.drips[i];
      if (!d.active) continue;
      d.age += dt;
      if (d.age < d.delay) {
        anyActive = true;
        continue;
      }
      // Coagulation/drying increases effective wall viscosity over time
      const muEff = 1.0 + d.age * drying * 0.65;
      const vTarget = (gWall * Math.pow(Math.max(0.08, d.vol), 1.15)) / muEff;
      d.vel += (vTarget - d.vel) * Math.min(1, dt * 6.5);
      const stepV = d.vel * dt;
      d.v -= stepV;
      // Trail consumes a fraction of drip head volume
      d.vol = Math.max(0.05, d.vol - stepV * 0.018);

      if (d.v <= d.stallV) {
        d.v = d.stallV;
        d.vel = 0;
        d.active = false;
        if (d.stallV <= 0.8 && !d.pooled) {
          d.pooled = true;
          _wallBaseDeposits.push({ u: d.u, vol: Math.max(0.25, d.vol * 1.15) });
        }
      } else {
        anyActive = true;
      }
    }
    splash.hasActiveDrips = anyActive;
    return _wallBaseDeposits;
  }

  /**
   * Renders the organic wall splatter, radiating pinched wall spatters,
   * meandering tapered gravity rivulets, and glossy bulbous drip heads.
   */
  function paintWallBloodSplash(ctx, splash, col, rise, lightCtx = null) {
    if (!ctx || !splash || !splash.contour) return false;
    const ox = clamp((splash.age || 0) * 0.018, 0, 0.45);
    const pal = deriveBloodPalette(col, lightCtx, ox);

    ctx.save();
    try {
      // 1. Subtle masonry soak halo behind impact core
      ctx.save();
      traceClosedSmoothPath(ctx, splash.contour);
      ctx.fillStyle = pal.soak;
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = pal.soak;
      ctx.stroke();
      ctx.fill();
      ctx.restore();

      // 2. Main organic impact core with deep venous center
      traceClosedSmoothPath(ctx, splash.contour);
      ctx.fillStyle = pal.body;
      ctx.fill();

      ctx.save();
      ctx.translate(0, splash.impactV);
      ctx.scale(0.62, 0.58);
      ctx.translate(0, -splash.impactV);
      traceClosedSmoothPath(ctx, splash.contour);
      ctx.fillStyle = pal.deepCore;
      ctx.fill();
      ctx.restore();

      // 3. Radiating pinched spatter droplets on the masonry
      const sp = splash.spatters;
      if (sp && sp.length) {
        for (let i = 0; i < sp.length; i++) {
          const d = sp[i];
          tracePinchedSpatter(ctx, d.u, d.v, d.ang, d.len, d.wid, d.neckRatio || 0.38);
          ctx.fillStyle = i % 3 === 0 ? pal.deepCore : pal.body;
          ctx.fill();
        }
      }

      // 4. Gravity-driven meandering vertical drips + bulbous glossy drip heads
      const drips = splash.drips;
      if (drips && drips.length) {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = 0; i < drips.length; i++) {
          const d = drips[i];
          const runLen = d.vStart - d.v;
          if (runLen <= 0.15) continue;

          const segs = Math.max(3, Math.min(10, Math.ceil(runLen / 2.6)));
          ctx.beginPath();
          let prevU = d.u;
          ctx.moveTo(d.u, d.vStart);
          for (let s = 1; s <= segs; s++) {
            const frac = s / segs;
            const curV = d.vStart - runLen * frac;
            const curU = d.u + Math.sin(curV * d.wobbleFreq + d.wobblePhase) * d.wobbleAmp * Math.min(1, frac * 2.2);
            ctx.lineTo(curU, curV);
            prevU = curU;
          }
          ctx.strokeStyle = pal.body;
          ctx.lineWidth = d.w;
          ctx.stroke();

          // Narrow dark venous centerline along thicker drips
          if (d.w > 1.35) {
            ctx.strokeStyle = pal.deepCore;
            ctx.lineWidth = d.w * 0.45;
            ctx.stroke();
          }

          // Bulbous teardrop drip head at tip (prevU, d.v)
          const hr = d.headR * (0.72 + 0.28 * (d.vol / Math.max(0.1, d.initVol)));
          ctx.beginPath();
          ctx.ellipse(prevU, d.v + hr * 0.25, hr * 0.85, hr * 1.12, 0, 0, Math.PI * 2);
          ctx.fillStyle = pal.deepCore;
          ctx.fill();

          // Tiny wet meniscus glint on the bulbous drip head
          if (pal.wetness > 0.18) {
            ctx.beginPath();
            ctx.arc(prevU - hr * 0.24, d.v + hr * 0.42, Math.max(0.42, hr * 0.26), 0, Math.PI * 2);
            ctx.fillStyle = pal.glint;
            ctx.fill();
          }

          // Wall-base horizontal meniscus crease where drip pools at the sidewalk seam
          if (d.pooled) {
            ctx.beginPath();
            ctx.ellipse(prevU, 0.9, hr * 2.6, Math.max(0.9, hr * 0.65), 0, 0, Math.PI * 2);
            ctx.fillStyle = pal.deepCore;
            ctx.fill();
          }
        }
      }
    } finally {
      ctx.restore();
    }
    return true;
  }

  // =========================================================================
  // 8. CALENDAR-DRIVEN HAIR & FACIAL HAIR GROWTH SYSTEM (HUMAN PLAYER ONLY)
  // Biologically calibrated to average human hair growth and converted to
  // Stick City's true calendar cycle:
  //   - 1 in-game day/night cycle = 48 real minutes (DAY_MS = 48 * 60 * 1000)
  //   - 1 in-game month           = 28 in-game days
  //   - 1 in-game season          = 3 months = 84 in-game days
  //   - 1 in-game year            = 12 months = 336 in-game days (= 365.2425 real days)
  //   - Calendar scale            = 365.2425 / 336 = 1.08703125 real days / game day
  //   - Human scalp hair average  = 0.4173 mm/real day (152.4 mm / 6.0 in per year)
  //       => 0.4536 mm/game day | 12.70 mm (0.50")/28d month | 152.40 mm (6.00")/year
  //   - Human facial hair average = 0.4000 mm/real day (146.1 mm / 5.75 in per year)
  //       => 0.4348 mm/game day | 12.17 mm (0.48")/28d month | 146.10 mm (5.75")/year
  // =========================================================================

  const GAME_DAY_REAL_MINUTES = 48;
  const GAME_MONTH_DAYS = 28;
  const GAME_YEAR_MONTHS = 12;
  const GAME_SEASON_DAYS = GAME_MONTH_DAYS * 3; // 84 in-game days per season (3 months)
  const GAME_YEAR_DAYS = GAME_MONTH_DAYS * GAME_YEAR_MONTHS; // 336 in-game days per year
  const REAL_YEAR_DAYS = 365.2425;
  const REAL_DAYS_PER_GAME_DAY = REAL_YEAR_DAYS / GAME_YEAR_DAYS;
  const REAL_HEAD_MM_PER_DAY = 152.4 / REAL_YEAR_DAYS; // ~0.4173 mm/real day (6.0 in/yr)
  const REAL_BEARD_MM_PER_DAY = 0.40;                  //  0.4000 mm/real day (5.75 in/yr)
  const GAME_HEAD_MM_PER_DAY = REAL_HEAD_MM_PER_DAY * REAL_DAYS_PER_GAME_DAY;   // ~0.4536 mm/game day
  const GAME_BEARD_MM_PER_DAY = REAL_BEARD_MM_PER_DAY * REAL_DAYS_PER_GAME_DAY; // ~0.4348 mm/game day

  // Believable natural length milestones (mm) converted directly to in-game calendar days
  // 10 head stages (0..9): clean -> stubble -> buzz -> short -> tactical -> shaggy -> parted -> shoulder -> jetpack drape -> over-jetpack mane
  const HAIR_STAGE_THRESHOLDS_MM = Object.freeze([0, 2.5, 7.0, 18.0, 34.0, 62.0, 105.0, 165.0, 265.0, 420.0]);
  // 7 beard stages (0..6): clean -> shadow -> heavy stubble -> short -> medium -> full -> long frontier
  const BEARD_STAGE_THRESHOLDS_MM = Object.freeze([0, 1.5, 4.5, 14.0, 36.0, 78.0, 155.0]);
  const HAIR_STAGE_THRESHOLDS_DAYS = Object.freeze(
    HAIR_STAGE_THRESHOLDS_MM.map((mm) => (mm === 0 ? 0 : Number((mm / GAME_HEAD_MM_PER_DAY).toFixed(4))))
  );
  const BEARD_STAGE_THRESHOLDS_DAYS = Object.freeze(
    BEARD_STAGE_THRESHOLDS_MM.map((mm) => (mm === 0 ? 0 : Number((mm / GAME_BEARD_MM_PER_DAY).toFixed(4))))
  );

  const HAIR_STAGE_LABELS = Object.freeze([
    'CLEAN SHAVEN',
    'SCALP STUBBLE',
    'BUZZ CUT',
    'SHORT CROP',
    'TACTICAL CROP',
    'SHAGGY OVERGROWN',
    'PARTED MEDIUM',
    'SHOULDER LENGTH',
    'JETPACK DRAPE',
    'OVER-JETPACK MANE',
  ]);

  const BEARD_STAGE_LABELS = Object.freeze([
    'CLEAN SHAVEN',
    'SHADOW STUBBLE',
    'HEAVY STUBBLE',
    'SHORT BEARD',
    'MEDIUM BEARD',
    'FULL BEARD',
    'LONG FRONTIER BEARD',
  ]);

  const HAIR_MESH_BY_STAGE = Object.freeze([
    null,
    'player_hair_stubble',
    'player_hair_buzz',
    'player_hair_short',
    'player_hair_tactical',
    'player_hair_shaggy',
    'player_hair_parted',
    'player_hair_shoulder',
    'player_hair_long_parted',
    'player_hair_mane_parted',
  ]);

  const HAIR_DRAPE_BY_STAGE = Object.freeze([
    null, null, null, null, null, null, null,
    'player_hair_drape_shoulder',
    'player_hair_drape_jetpack',
    'player_hair_drape_waist',
  ]);

  const HAIR_DRAPE_BARE_BY_STAGE = Object.freeze([
    null, null, null, null, null, null, null,
    'player_hair_drape_shoulder',
    'player_hair_drape_jetpack_bare',
    'player_hair_drape_waist_bare',
  ]);

  const BEARD_MESH_BY_STAGE = Object.freeze([
    null,
    'player_beard_shadow',
    'player_beard_stubble',
    'player_beard_short',
    'player_beard_medium',
    'player_beard_full',
    'player_beard_long',
  ]);

  const HAIR_COLOR_PRESETS = Object.freeze([
    Object.freeze({ id: 'ESPRESSO', name: 'DARK BROWN', base: [34, 28, 26], hi: [58, 48, 44] }),
    Object.freeze({ id: 'JET', name: 'JET BLACK', base: [22, 22, 26], hi: [46, 48, 56] }),
    Object.freeze({ id: 'CHESTNUT', name: 'CHESTNUT', base: [92, 54, 34], hi: [128, 82, 52] }),
    Object.freeze({ id: 'SANDY', name: 'SANDY BLOND', base: [164, 132, 78], hi: [204, 174, 114] }),
    Object.freeze({ id: 'AUBURN', name: 'AUBURN', base: [124, 52, 32], hi: [164, 78, 48] }),
    Object.freeze({ id: 'SILVER', name: 'SALT & PEPPER', base: [118, 122, 128], hi: [168, 172, 178] }),
  ]);

  const HAIR_GROWTH_CONFIG = Object.freeze({
    gameDayRealMinutes: GAME_DAY_REAL_MINUTES,
    gameMonthDays: GAME_MONTH_DAYS,
    gameYearMonths: GAME_YEAR_MONTHS,
    gameSeasonDays: GAME_SEASON_DAYS,
    gameYearDays: GAME_YEAR_DAYS,
    realYearDays: REAL_YEAR_DAYS,
    realDaysPerGameDay: REAL_DAYS_PER_GAME_DAY,
    realHeadMmPerDay: REAL_HEAD_MM_PER_DAY,
    realBeardMmPerDay: REAL_BEARD_MM_PER_DAY,
    gameHeadMmPerDay: GAME_HEAD_MM_PER_DAY,
    gameBeardMmPerDay: GAME_BEARD_MM_PER_DAY,
    gameHeadMmPerMonth: GAME_HEAD_MM_PER_DAY * GAME_MONTH_DAYS,
    gameBeardMmPerMonth: GAME_BEARD_MM_PER_DAY * GAME_MONTH_DAYS,
    gameHeadMmPerSeason: GAME_HEAD_MM_PER_DAY * GAME_SEASON_DAYS,
    gameBeardMmPerSeason: GAME_BEARD_MM_PER_DAY * GAME_SEASON_DAYS,
    gameHeadMmPerYear: GAME_HEAD_MM_PER_DAY * GAME_YEAR_DAYS,
    gameBeardMmPerYear: GAME_BEARD_MM_PER_DAY * GAME_YEAR_DAYS,
    headMaxDays: HAIR_STAGE_THRESHOLDS_DAYS[HAIR_STAGE_THRESHOLDS_DAYS.length - 1],
    beardMaxDays: BEARD_STAGE_THRESHOLDS_DAYS[BEARD_STAGE_THRESHOLDS_DAYS.length - 1],
    headThresholdsMm: HAIR_STAGE_THRESHOLDS_MM,
    beardThresholdsMm: BEARD_STAGE_THRESHOLDS_MM,
    headThresholds: HAIR_STAGE_THRESHOLDS_DAYS,
    beardThresholds: BEARD_STAGE_THRESHOLDS_DAYS,
    headLabels: HAIR_STAGE_LABELS,
    beardLabels: BEARD_STAGE_LABELS,
    headMeshes: HAIR_MESH_BY_STAGE,
    headDrapeMeshes: HAIR_DRAPE_BY_STAGE,
    headDrapeBareMeshes: HAIR_DRAPE_BARE_BY_STAGE,
    beardMeshes: BEARD_MESH_BY_STAGE,
    colorPresets: HAIR_COLOR_PRESETS,
  });

  function stageIndexFromProgress(progress, maxStage) {
    const p = clamp(Number(progress) || 0, 0, 1);
    if (!(p > 0)) return 0;
    return clamp(Math.ceil(p * maxStage), 1, maxStage);
  }

  function stageIndexFromDays(days, thresholds) {
    const d = Math.max(0, Number(days) || 0);
    let idx = 0;
    for (let i = 1; i < thresholds.length; i++) {
      if (d >= thresholds[i]) idx = i;
      else break;
    }
    return idx;
  }

  function stageFractionFromDays(days, thresholds) {
    const d = Math.max(0, Number(days) || 0);
    const maxStage = thresholds.length - 1;
    const idx = stageIndexFromDays(d, thresholds);
    if (idx <= 0) return thresholds[1] > 0 ? clamp(d / thresholds[1], 0, 1) : 0;
    if (idx >= maxStage) return 1;
    const t0 = thresholds[idx];
    const t1 = thresholds[idx + 1];
    return t1 > t0 ? clamp((d - t0) / (t1 - t0), 0, 1) : 1;
  }

  function normalizedProgressFromDays(days, thresholds) {
    const d = Math.max(0, Number(days) || 0);
    const maxStage = thresholds.length - 1;
    const maxDays = thresholds[maxStage];
    if (d < thresholds[1]) return 0;
    if (d >= maxDays) return 1;
    const idx = stageIndexFromDays(d, thresholds);
    const frac = stageFractionFromDays(d, thresholds);
    // Map stage [1..maxStage] smoothly across (0..1]
    return clamp(((idx - 1) + 0.20 + frac * 0.80) / maxStage, 0.01, 1);
  }

  function sanitizeRgb3(rgb, fallback) {
    if (!Array.isArray(rgb) || rgb.length < 3) return fallback.slice();
    return [
      clamp(Math.round(Number(rgb[0]) || 0), 0, 255),
      clamp(Math.round(Number(rgb[1]) || 0), 0, 255),
      clamp(Math.round(Number(rgb[2]) || 0), 0, 255),
    ];
  }

  function createPlayerHairState(overrides = {}) {
    const o = overrides && typeof overrides === 'object' ? overrides : {};
    const headMaxDays = HAIR_GROWTH_CONFIG.headMaxDays;
    const beardMaxDays = HAIR_GROWTH_CONFIG.beardMaxDays;
    const preset = HAIR_COLOR_PRESETS[0];
    return {
      calendarDays: Math.max(0, Number.isFinite(o.calendarDays) ? o.calendarDays : 0),
      headDays: clamp(Number.isFinite(o.headDays) ? o.headDays : 0, 0, headMaxDays * 2),
      beardDays: clamp(Number.isFinite(o.beardDays) ? o.beardDays : 0, 0, beardMaxDays * 2),
      growthRate: clamp(Number.isFinite(o.growthRate) ? o.growthRate : 1.0, 0, 100),
      autoGrow: o.autoGrow !== undefined ? !!o.autoGrow : true,
      colorPresetId: typeof o.colorPresetId === 'string' ? o.colorPresetId : preset.id,
      hairColor: sanitizeRgb3(o.hairColor, preset.base),
      hairHighlight: sanitizeRgb3(o.hairHighlight, preset.hi),
      lastCutDay: Math.max(0, Number.isFinite(o.lastCutDay) ? o.lastCutDay : 0),
      lastShaveDay: Math.max(0, Number.isFinite(o.lastShaveDay) ? o.lastShaveDay : 0),
    };
  }

  function advancePlayerHairState(state, deltaDays) {
    const s = state || createPlayerHairState();
    const d = Number(deltaDays);
    if (!Number.isFinite(d) || d === 0) return s;
    s.calendarDays = Math.max(0, (Number(s.calendarDays) || 0) + d);
    if (s.autoGrow !== false) {
      const rate = clamp(Number.isFinite(s.growthRate) ? s.growthRate : 1.0, 0, 100);
      const eff = d * rate;
      s.headDays = clamp((Number(s.headDays) || 0) + eff, 0, HAIR_GROWTH_CONFIG.headMaxDays * 1.5);
      s.beardDays = clamp((Number(s.beardDays) || 0) + eff, 0, HAIR_GROWTH_CONFIG.beardMaxDays * 1.5);
    }
    return s;
  }

  function setPlayerHairColorPreset(state, presetIdOrRgb, hiRgb) {
    const s = state || createPlayerHairState();
    if (typeof presetIdOrRgb === 'string') {
      const key = presetIdOrRgb.toUpperCase();
      const found = HAIR_COLOR_PRESETS.find((p) => p.id === key || p.name === key);
      if (found) {
        s.colorPresetId = found.id;
        s.hairColor = found.base.slice();
        s.hairHighlight = found.hi.slice();
        return s;
      }
    } else if (Array.isArray(presetIdOrRgb) && presetIdOrRgb.length >= 3) {
      const base = sanitizeRgb3(presetIdOrRgb, HAIR_COLOR_PRESETS[0].base);
      const hi = Array.isArray(hiRgb) && hiRgb.length >= 3
        ? sanitizeRgb3(hiRgb, HAIR_COLOR_PRESETS[0].hi)
        : [
            clamp(base[0] + 24, 0, 255),
            clamp(base[1] + 20, 0, 255),
            clamp(base[2] + 18, 0, 255),
          ];
      s.colorPresetId = 'CUSTOM';
      s.hairColor = base;
      s.hairHighlight = hi;
    }
    return s;
  }

  // Strictly haircut-only for player actions (never magically increases headDays or beardDays).
  // `set_stages` is retained exclusively for debug tools (window.PLAYER_HAIR.setStages).
  function trimPlayerHairState(state, action, targetStage) {
    const s = state || createPlayerHairState();
    const act = String(action || '').toLowerCase();
    const hT = HAIR_STAGE_THRESHOLDS_DAYS;
    const bT = BEARD_STAGE_THRESHOLDS_DAYS;
    const curHeadDays = Math.max(0, Number(s.headDays) || 0);
    const curBeardDays = Math.max(0, Number(s.beardDays) || 0);
    const curHeadStage = stageIndexFromDays(curHeadDays, hT);
    const curBeardStage = stageIndexFromDays(curBeardDays, bT);
    const eps = 0.25;

    if (act === 'shave_head') {
      if (curHeadDays > 0) {
        s.headDays = 0;
        s.lastCutDay = s.calendarDays;
      }
    } else if (act === 'buzz_hair') {
      // Buzz cut = Stage 2 (~7mm). Only allowed when hair is longer than buzz!
      const buzzDays = hT[2] + eps;
      if (curHeadDays > buzzDays) {
        s.headDays = buzzDays;
        s.lastCutDay = s.calendarDays;
      }
    } else if (act === 'short_crop') {
      // Short crop = Stage 3 (~18mm). Only allowed when hair is longer than short crop!
      const shortDays = hT[3] + eps;
      if (curHeadDays > shortDays) {
        s.headDays = shortDays;
        s.lastCutDay = s.calendarDays;
      }
    } else if (act === 'trim_hair') {
      const requested = Number.isInteger(targetStage)
        ? clamp(targetStage, 0, curHeadStage)
        : Math.max(0, curHeadStage - 1);
      const nextDays = requested === 0 ? 0 : (hT[requested] + eps);
      if (nextDays < curHeadDays) {
        s.headDays = nextDays;
        s.lastCutDay = s.calendarDays;
      }
    } else if (act === 'shave_beard') {
      if (curBeardDays > 0) {
        s.beardDays = 0;
        s.lastShaveDay = s.calendarDays;
      }
    } else if (act === 'trim_beard') {
      const requested = Number.isInteger(targetStage)
        ? clamp(targetStage, 0, curBeardStage)
        : Math.max(0, curBeardStage - 1);
      const nextDays = requested === 0 ? 0 : (bT[requested] + eps);
      if (nextDays < curBeardDays) {
        s.beardDays = nextDays;
        s.lastShaveDay = s.calendarDays;
      }
    } else if (act === 'clean_shave') {
      if (curHeadDays > 0) { s.headDays = 0; s.lastCutDay = s.calendarDays; }
      if (curBeardDays > 0) { s.beardDays = 0; s.lastShaveDay = s.calendarDays; }
    } else if (act === 'set_stages' && targetStage && typeof targetStage === 'object') {
      // Debug-only direct jump (allows growing or shortening for testing)
      if (Number.isFinite(targetStage.headStage)) {
        const hs = clamp(Math.round(targetStage.headStage), 0, hT.length - 1);
        s.headDays = hs === 0 ? 0 : (hT[hs] + eps);
      }
      if (Number.isFinite(targetStage.beardStage)) {
        const bs = clamp(Math.round(targetStage.beardStage), 0, bT.length - 1);
        s.beardDays = bs === 0 ? 0 : (bT[bs] + eps);
      }
    }
    return s;
  }

  function evaluatePlayerHairGrowth(state) {
    const s = state || createPlayerHairState();
    const hT = HAIR_STAGE_THRESHOLDS_DAYS;
    const bT = BEARD_STAGE_THRESHOLDS_DAYS;
    const calendarDays = Math.max(0, Number(s.calendarDays) || 0);
    const headDays = Math.max(0, Number(s.headDays) || 0);
    const beardDays = Math.max(0, Number(s.beardDays) || 0);
    const headStage = stageIndexFromDays(headDays, hT);
    const beardStage = stageIndexFromDays(beardDays, bT);
    const headStageFrac = stageFractionFromDays(headDays, hT);
    const beardStageFrac = stageFractionFromDays(beardDays, bT);
    const hairGrowthStage = normalizedProgressFromDays(headDays, hT);
    const beardGrowthStage = normalizedProgressFromDays(beardDays, bT);
    const headNextDays = headStage < hT.length - 1 ? Math.max(0, hT[headStage + 1] - headDays) : 0;
    const beardNextDays = beardStage < bT.length - 1 ? Math.max(0, bT[beardStage + 1] - beardDays) : 0;
    const headLengthMm = headDays * GAME_HEAD_MM_PER_DAY;
    const beardLengthMm = beardDays * GAME_BEARD_MM_PER_DAY;
    const wholeCalDays = Math.floor(calendarDays);
    const dayIdxInYear = wholeCalDays % GAME_YEAR_DAYS;
    const calendarMonth = Math.floor(dayIdxInYear / GAME_MONTH_DAYS) + 1; // 1..12
    const dayOfMonth = (dayIdxInYear % GAME_MONTH_DAYS) + 1;              // 1..28

    return {
      calendarDays,
      calendarDayNumber: wholeCalDays + 1,
      calendarYear: Math.floor(wholeCalDays / GAME_YEAR_DAYS) + 1,
      calendarMonth,
      dayOfMonth,
      dayOfYear: dayIdxInYear + 1,
      dayOfSeason: (wholeCalDays % GAME_SEASON_DAYS) + 1,
      headDays,
      beardDays,
      headRealDaysEquivalent: headDays * REAL_DAYS_PER_GAME_DAY,
      beardRealDaysEquivalent: beardDays * REAL_DAYS_PER_GAME_DAY,
      headLengthMm,
      headLengthInches: headLengthMm / 25.4,
      beardLengthMm,
      beardLengthInches: beardLengthMm / 25.4,
      headMmPerGameDay: GAME_HEAD_MM_PER_DAY,
      beardMmPerGameDay: GAME_BEARD_MM_PER_DAY,
      headMmPerGameMonth: GAME_HEAD_MM_PER_DAY * GAME_MONTH_DAYS,
      beardMmPerGameMonth: GAME_BEARD_MM_PER_DAY * GAME_MONTH_DAYS,
      headStage,
      beardStage,
      headStageFrac,
      beardStageFrac,
      headMaxStage: hT.length - 1,
      beardMaxStage: bT.length - 1,
      hairGrowthStage,
      beardGrowthStage,
      headLabel: HAIR_STAGE_LABELS[headStage],
      beardLabel: BEARD_STAGE_LABELS[beardStage],
      headMesh: HAIR_MESH_BY_STAGE[headStage],
      headDrapeMesh: HAIR_DRAPE_BY_STAGE[headStage],
      beardMesh: BEARD_MESH_BY_STAGE[beardStage],
      headNextDays,
      beardNextDays,
      colorPresetId: s.colorPresetId || HAIR_COLOR_PRESETS[0].id,
      hairColor: sanitizeRgb3(s.hairColor, HAIR_COLOR_PRESETS[0].base),
      hairHighlight: sanitizeRgb3(s.hairHighlight, HAIR_COLOR_PRESETS[0].hi),
    };
  }

  function applyPlayerHairGrowthToActor(actor, state) {
    if (!actor || !actor.isPlayer) return null;
    const info = evaluatePlayerHairGrowth(state);
    actor.hairGrowthStage = info.hairGrowthStage;
    actor.beardGrowthStage = info.beardGrowthStage;
    actor.hairStageIndex = info.headStage;
    actor.beardStageIndex = info.beardStage;
    actor.hairStageFrac = info.headStageFrac;
    actor.beardStageFrac = info.beardStageFrac;
    actor.hairBaseCol = info.hairColor.slice();
    actor.hairHiCol = info.hairHighlight.slice();
    return info;
  }

  function serializePlayerHairState(state) {
    const s = createPlayerHairState(state);
    return {
      calendarDays: s.calendarDays,
      headDays: s.headDays,
      beardDays: s.beardDays,
      growthRate: s.growthRate,
      autoGrow: s.autoGrow,
      colorPresetId: s.colorPresetId,
      hairColor: s.hairColor.slice(),
      hairHighlight: s.hairHighlight.slice(),
      lastCutDay: s.lastCutDay,
      lastShaveDay: s.lastShaveDay,
    };
  }

  function deserializePlayerHairState(raw) {
    if (!raw || typeof raw !== 'object') return createPlayerHairState();
    return createPlayerHairState(raw);
  }

  // =========================================================================
  // 9. ORGANIC MULTI-CHAIN HAIR & BEARD PHYSICS ENGINE (HUMAN PLAYER ONLY)
  // =========================================================================
  // Coupled spring-Verlet chains for crown micro-bounce, independent left/right
  // parted curtains, 2-link S-curve over-jetpack back mane, and 2-stage beard
  // pendulum. Responds to locomotion inertia, sudden stops, rotational head whip,
  // stride bounce, gunfire recoil, melee swings, jetpack thruster updraft,
  // multi-harmonic outdoor wind/weather gusts, and rain wetness weight.

  function createHairNode() {
    return { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  }

  function createPlayerHairPhysicsState(seed) {
    const s = seed && typeof seed === 'object' ? seed : {};
    return {
      time: Number.isFinite(s.time) ? s.time : 0,
      lastFrame: Number.isFinite(s.lastFrame) ? s.lastFrame : -1,
      prevX: Number.isFinite(s.prevX) ? s.prevX : NaN,
      prevY: Number.isFinite(s.prevY) ? s.prevY : NaN,
      prevHeadYaw: Number.isFinite(s.prevHeadYaw) ? s.prevHeadYaw : NaN,
      vx: 0,
      vy: 0,
      headYawVel: 0,
      windWx: 0,
      windWy: 0,
      windStrength: 0,
      wetness: clamp(Number(s.wetness) || 0, 0, 1),
      jetpackBillow: 0,
      recoilImpulse: 0,
      crown: createHairNode(),
      leftCurtain: createHairNode(),
      rightCurtain: createHairNode(),
      backMid: createHairNode(),
      backTip: createHairNode(),
      beardMid: createHairNode(),
      beardTip: createHairNode(),
    };
  }

  function stepHairSpringNode(node, tx, ty, tz, stiffness, damping, dt, minX, maxX, maxAbsY, minZ, maxZ) {
    const ax = (tx - node.x) * stiffness - node.vx * damping;
    const ay = (ty - node.y) * stiffness - node.vy * damping;
    const az = (tz - node.z) * stiffness - node.vz * damping;
    node.vx += ax * dt;
    node.vy += ay * dt;
    node.vz += az * dt;
    node.x += node.vx * dt;
    node.y += node.vy * dt;
    node.z += node.vz * dt;
    if (node.x < minX) { node.x = minX; if (node.vx < 0) node.vx *= -0.18; }
    else if (node.x > maxX) { node.x = maxX; if (node.vx > 0) node.vx *= -0.18; }
    if (node.y < -maxAbsY) { node.y = -maxAbsY; if (node.vy < 0) node.vy *= -0.22; }
    else if (node.y > maxAbsY) { node.y = maxAbsY; if (node.vy > 0) node.vy *= -0.22; }
    if (node.z < minZ) { node.z = minZ; if (node.vz < 0) node.vz *= -0.18; }
    else if (node.z > maxZ) { node.z = maxZ; if (node.vz > 0) node.vz *= -0.18; }
    if (!Number.isFinite(node.x) || !Number.isFinite(node.y) || !Number.isFinite(node.z)) {
      node.x = 0; node.y = 0; node.z = 0; node.vx = 0; node.vy = 0; node.vz = 0;
    }
  }

  function updatePlayerHairPhysics(prevState, input) {
    const st = prevState && typeof prevState === 'object' && prevState.backMid && prevState.backTip
      ? prevState
      : createPlayerHairPhysicsState();
    const inp = input && typeof input === 'object' ? input : {};

    const frame = Number.isFinite(inp.frame) ? inp.frame : -1;
    if (frame >= 0 && st.lastFrame === frame) return st;
    if (frame >= 0) st.lastFrame = frame;

    const rawDt = Number.isFinite(inp.dt)
      ? inp.dt
      : (Number.isFinite(inp.elapsedMs) ? inp.elapsedMs / 1000 : 1 / 60);
    const totalDt = clamp(rawDt, 1 / 240, 0.05);

    const x = Number.isFinite(inp.x) ? inp.x : (Number.isFinite(st.prevX) ? st.prevX : 0);
    const y = Number.isFinite(inp.y) ? inp.y : (Number.isFinite(st.prevY) ? st.prevY : 0);
    const headYaw = Number.isFinite(inp.headYaw) ? inp.headYaw : (Number.isFinite(st.prevHeadYaw) ? st.prevHeadYaw : 0);

    // Compute world velocity (use explicit vx/vy if supplied, else smooth frame delta, guarding teleports)
    let rawVx = 0;
    let rawVy = 0;
    if (Number.isFinite(inp.vx) && Number.isFinite(inp.vy)) {
      rawVx = inp.vx;
      rawVy = inp.vy;
    } else if (Number.isFinite(st.prevX) && Number.isFinite(st.prevY)) {
      const dx = x - st.prevX;
      const dy = y - st.prevY;
      if (Math.hypot(dx, dy) < 120) {
        rawVx = dx / totalDt;
        rawVy = dy / totalDt;
      }
    }
    st.prevX = x;
    st.prevY = y;

    // Wrapped angular velocity of head aim (rad/s) for rotational whip inertia
    let rawYawVel = 0;
    if (Number.isFinite(inp.headYawVel)) {
      rawYawVel = inp.headYawVel;
    } else if (Number.isFinite(st.prevHeadYaw)) {
      const dYaw = wrapAngle(headYaw - st.prevHeadYaw);
      rawYawVel = clamp(dYaw / totalDt, -18, 18);
    }
    st.prevHeadYaw = headYaw;

    // Smooth world velocity & angular velocity cleanly across frames
    const velAlpha = 1 - Math.exp(-22 * totalDt);
    const prevVx = st.vx;
    const prevVy = st.vy;
    st.vx = lerp(st.vx, clamp(rawVx, -650, 650), velAlpha);
    st.vy = lerp(st.vy, clamp(rawVy, -650, 650), velAlpha);
    st.headYawVel = lerp(st.headYawVel, clamp(rawYawVel, -18, 18), 1 - Math.exp(-24 * totalDt));

    // Acceleration kick (captures sudden starts & sudden stops -> organic overshoot!)
    const accelWx = clamp((st.vx - prevVx) / Math.max(totalDt, 1 / 120), -1800, 1800);
    const accelWy = clamp((st.vy - prevVy) / Math.max(totalDt, 1 / 120), -1800, 1800);

    const headStage = clamp(Math.round(Number(inp.headStage) || 0), 0, 9);
    const beardStage = clamp(Math.round(Number(inp.beardStage) || 0), 0, 6);
    const headLenFactor = clamp((headStage - 3) / 6, 0.15, 1.0);
    const beardLenFactor = clamp((beardStage - 2) / 4, 0.18, 1.0);
    const hasJetpack = inp.hasJetpack !== false;
    const dashActive = !!inp.dashActive;
    const meleeActive = !!inp.meleeActive;
    const recoil = clamp(Number(inp.recoil) || 0, 0, 1.5);
    const isMoving = !!inp.isMoving;
    const gait = clamp(Number(inp.gait) || 0, 0, 1);
    const walkCycle = Number.isFinite(inp.walkCycle) ? inp.walkCycle : 0;
    const crouch = clamp(Number(inp.crouch) || 0, 0, 1);
    const prone = clamp(Number(inp.prone) || 0, 0, 1);
    const weatherKind = inp.weatherKind ? String(inp.weatherKind) : '';
    const weatherGust = Number.isFinite(inp.weatherGust) ? clamp(inp.weatherGust, -1.5, 1.5) : 0;
    const isRaining = !!(inp.isRaining || weatherKind === 'ACID_RAIN');

    // Organic rain wetness accumulation & slow evaporation (unless overridden by debug API)
    if (Number.isFinite(inp.debugWetness)) {
      st.wetness = clamp(inp.debugWetness, 0, 1);
    } else if (isRaining) {
      st.wetness = clamp(st.wetness + totalDt / 18, 0, 1);
    } else {
      st.wetness = clamp(st.wetness - totalDt / 36, 0, 1);
    }

    // Jetpack billow envelope (ramps up fast on thruster burn, decays organically after dash ends)
    const targetBillow = dashActive ? 1.0 : 0.0;
    st.jetpackBillow = lerp(st.jetpackBillow, targetBillow, 1 - Math.exp(-(dashActive ? 22 : 6.5) * totalDt));
    st.recoilImpulse = Math.max(recoil, st.recoilImpulse * Math.exp(-14 * totalDt));

    // Fixed-step sub-integration (max 1/120s per substep) for exact 60Hz/120Hz framerate invariance
    const subSteps = Math.max(1, Math.min(8, Math.ceil(totalDt / (1 / 120))));
    const dt = totalDt / subSteps;
    const fwdX = Math.cos(headYaw);
    const fwdY = Math.sin(headYaw);
    const rightX = -fwdY;
    const rightY = fwdX;

    // Wetness physical scaling: wet hair is heavier, more damped, and less airy/fluttery
    const dampMult = lerp(1.0, 1.38, st.wetness);
    const stiffMult = lerp(1.0, 0.86, st.wetness);
    const flutterMult = lerp(1.0, 0.34, st.wetness);

    for (let stepIdx = 0; stepIdx < subSteps; stepIdx++) {
      st.time += dt;
      const t = st.time;

      // 1. Ambient Outdoor Breeze + Weather Wind Field (world-space)
      let windWx = 0;
      let windWy = 0;
      let gustTurb = 0.25;
      if (inp.debugWind && typeof inp.debugWind === 'object' &&
          Number.isFinite(inp.debugWind.vx) && Number.isFinite(inp.debugWind.vy)) {
        windWx = inp.debugWind.vx;
        windWy = inp.debugWind.vy;
        gustTurb = Number.isFinite(inp.debugWind.gust) ? clamp(inp.debugWind.gust, 0, 2) : 0.6;
      } else {
        // Multi-harmonic organic wind direction & breathing gusts
        const breezeAngle = 0.55 + Math.sin(t * 0.13) * 0.65 + Math.sin(t * 0.047) * 0.40;
        let baseSpeed = 24 + 14 * Math.sin(t * 0.72) + 8 * Math.sin(t * 1.63 + 1.1);
        if (weatherKind === 'DUST') {
          baseSpeed = 128 + 68 * Math.abs(weatherGust) + 32 * Math.sin(t * 2.4);
          gustTurb = 1.25;
        } else if (weatherKind === 'ACID_RAIN') {
          baseSpeed = 76 + 38 * Math.abs(weatherGust) + 18 * Math.sin(t * 1.9);
          gustTurb = 0.72;
        } else if (weatherKind === 'SNOW') {
          baseSpeed = 58 + 30 * Math.abs(weatherGust) + 16 * Math.sin(t * 1.3);
          gustTurb = 0.65;
        } else if (weatherKind === 'SPORES' || weatherKind === 'FOG') {
          baseSpeed = 32 + 16 * Math.abs(weatherGust);
          gustTurb = 0.35;
        } else {
          baseSpeed += Math.abs(weatherGust) * 26;
          gustTurb = 0.28;
        }
        // Indoors (a saloon, the boxing club) there is no breeze to speak of.
        const windScale = Number.isFinite(inp.windScale) ? clamp(inp.windScale, 0, 2) : 1;
        windWx = Math.cos(breezeAngle) * baseSpeed * windScale;
        windWy = Math.sin(breezeAngle) * baseSpeed * windScale;
      }
      st.windWx = windWx;
      st.windWy = windWy;
      st.windStrength = Math.hypot(windWx, windWy);

      // 2. Relative Air Velocity in Head-Local Frame
      // Moving forward (+fwd) creates relative air rushing BACKWARD (-fwd), streaming hair back!
      const relAirWx = windWx - st.vx * 1.35;
      const relAirWy = windWy - st.vy * 1.35;
      const airBack = -(relAirWx * fwdX + relAirWy * fwdY); // >0 streams hair backward (-X)
      const airSide = (relAirWx * rightX + relAirWy * rightY); // >0 pushes hair toward +Y (right)
      const airSpeed = Math.hypot(relAirWx, relAirWy);
      const speedNorm = clamp(airSpeed / 190, 0, 1.55);

      // Inertial overshoot from sudden acceleration/deceleration (stopping throws hair briefly forward/sideways!)
      const accelBack = (accelWx * fwdX + accelWy * fwdY) / 950;
      const accelSide = -(accelWx * rightX + accelWy * rightY) / 950;

      // 3. Rotational Whip + Centrifugal Flare from turning head/aim
      // Turning clockwise (+headYawVel) whips trailing hair in -Y (opposite direction) and flares outward!
      const whipSide = clamp(-st.headYawVel * 0.145, -1.25, 1.25);
      const spinCentrifugal = clamp(st.headYawVel * st.headYawVel * 0.016, 0, 0.58);

      // 4. Stride Bounce, Gunfire Recoil, Melee Whip & Jetpack Thruster Updraft
      const strideBob = isMoving ? Math.sin(walkCycle * 2) * (0.14 + 0.22 * gait) : 0;
      const jpUpdraft = st.jetpackBillow * (0.72 + 0.24 * Math.sin(t * 28.5));
      const jpFlutterL = st.jetpackBillow * Math.sin(t * 33.7 + 0.8) * 0.34;
      const jpFlutterR = st.jetpackBillow * Math.cos(t * 31.1 + 2.1) * 0.34;
      const meleeWhip = meleeActive ? Math.sin(t * 24) * 0.38 : 0;
      const recoilKick = st.recoilImpulse * 0.26;

      // Asymmetric organic wind flutter harmonics (each zone has its own frequency so strands never lock-step)
      const flBack = (Math.sin(t * 5.7) * 0.55 + Math.sin(t * 11.3 + 0.9) * 0.45) * (0.045 + 0.14 * speedNorm * gustTurb) * flutterMult;
      const flSideL = (Math.sin(t * 6.4 + 0.4) * 0.6 + Math.cos(t * 13.1) * 0.4) * (0.055 + 0.16 * speedNorm * gustTurb) * flutterMult;
      const flSideR = (Math.cos(t * 5.9 + 1.9) * 0.6 + Math.sin(t * 12.7 + 0.7) * 0.4) * (0.055 + 0.16 * speedNorm * gustTurb) * flutterMult;
      const flBeard = (Math.sin(t * 6.9 + 2.3) * 0.6 + Math.cos(t * 10.7) * 0.4) * (0.04 + 0.13 * speedNorm * gustTurb) * flutterMult;

      // Wetness pulls hair gently downward with extra gravity sag
      const wetSag = st.wetness * 0.10;
      const stanceLeanBack = crouch * 0.08 + prone * 0.24;

      // --- Node 1: Crown micro-bounce & breeze lean ---
      const crownTx = clamp((airBack / 280) * 0.45 + recoilKick * 0.7 + st.jetpackBillow * 0.35 + flBack * 0.4, -0.5, 0.8);
      const crownTy = clamp((airSide / 280) * 0.45 + whipSide * 0.35 + flSideL * 0.3, -0.6, 0.6);
      const crownTz = clamp(strideBob * 0.75 + jpUpdraft * 0.45 - wetSag, -0.4, 0.7);
      stepHairSpringNode(st.crown, crownTx, crownTy, crownTz, 72 * stiffMult, 11.5 * dampMult, dt, -0.7, 1.0, 0.8, -0.5, 0.9);

      // --- Node 2: Back Mid Cascade (Link 1 — over shoulders / jetpack) ---
      const bmLenW = lerp(0.55, 1.05, headLenFactor);
      const bmStreamTarget = clamp(
        (airBack / 185) * 0.82 * bmLenW + accelBack * 0.45 + spinCentrifugal * 0.85 +
        st.jetpackBillow * 0.74 + recoilKick * 0.42 + stanceLeanBack + flBack * 0.75,
        hasJetpack ? -0.04 : -0.22, 1.32
      );
      const bmSideTarget = clamp(
        (airSide / 185) * 0.78 * bmLenW + accelSide * 0.42 + whipSide * 0.92 * bmLenW +
        meleeWhip * 0.7 + flBack * 1.15 + jpFlutterL * 0.65,
        -1.15, 1.15
      );
      const bmLiftTarget = clamp(
        jpUpdraft * 0.88 + spinCentrifugal * 0.55 + Math.max(0, speedNorm - 0.35) * 0.34 +
        strideBob * 0.55 - wetSag,
        -0.22, 1.12
      );
      const bmPrevVx = st.backMid.vx;
      const bmPrevVy = st.backMid.vy;
      stepHairSpringNode(
        st.backMid,
        bmStreamTarget, bmSideTarget, bmLiftTarget,
        (40 - 6 * headLenFactor) * stiffMult,
        (7.2 - 0.8 * headLenFactor) * dampMult,
        dt,
        hasJetpack ? -0.05 : -0.35, 1.38, 1.18, -0.25, 1.18
      );

      // --- Node 3: Back Tip Cascade (Link 2 — coupled double-pendulum for genuine S-curve whip!) ---
      const bmAccelX = clamp((st.backMid.vx - bmPrevVx) / dt, -40, 40);
      const bmAccelY = clamp((st.backMid.vy - bmPrevVy) / dt, -40, 40);
      const btStreamTarget = clamp(
        st.backMid.x * 1.12 + (airBack / 165) * 0.38 - bmAccelX * 0.022 +
        st.jetpackBillow * 0.34 + Math.sin(t * 9.4 + 0.6) * (0.08 + 0.18 * speedNorm) * flutterMult,
        hasJetpack ? -0.08 : -0.35, 1.52
      );
      const btSideTarget = clamp(
        st.backMid.y * 1.18 + whipSide * 0.48 - bmAccelY * 0.026 +
        (airSide / 170) * 0.32 + Math.cos(t * 8.6 + 1.4) * (0.09 + 0.22 * speedNorm) * flutterMult + jpFlutterR * 0.9,
        -1.35, 1.35
      );
      const btLiftTarget = clamp(
        st.backMid.z * 1.12 + jpUpdraft * 0.46 + strideBob * 0.68 - wetSag * 1.2 +
        Math.sin(t * 10.2) * 0.08 * (0.3 + speedNorm) * flutterMult,
        -0.25, 1.24
      );
      stepHairSpringNode(
        st.backTip,
        btStreamTarget, btSideTarget, btLiftTarget,
        (23 - 4 * headLenFactor) * stiffMult,
        (4.5 - 0.6 * headLenFactor) * dampMult,
        dt,
        hasJetpack ? -0.10 : -0.45, 1.56, 1.38, -0.28, 1.28
      );

      // --- Nodes 4 & 5: Independent Left & Right Parted Face-Framing Curtains ---
      // Turning clockwise (+headYawVel) flings left curtain (-Y) outward and tucks right curtain softly!
      const lcStream = clamp((airBack / 180) * 0.78 + accelBack * 0.35 + st.jetpackBillow * 0.62 + recoilKick * 0.45 + flSideL * 0.5, -0.30, 1.12);
      const rcStream = clamp((airBack / 180) * 0.78 + accelBack * 0.35 + st.jetpackBillow * 0.62 + recoilKick * 0.45 + flSideR * 0.5, -0.30, 1.12);
      const lcSide = clamp((airSide / 195) * 0.65 + whipSide * 0.74 - spinCentrifugal * 0.58 + flSideL + jpFlutterL * 0.85, -0.85, 0.75);
      const rcSide = clamp((airSide / 195) * 0.65 + whipSide * 0.74 + spinCentrifugal * 0.58 + flSideR + jpFlutterR * 0.85, -0.75, 0.85);
      const lcLift = clamp(jpUpdraft * 0.68 + spinCentrifugal * 0.42 + strideBob * 0.48 - wetSag + Math.abs(flSideL) * 0.4, -0.25, 0.92);
      const rcLift = clamp(jpUpdraft * 0.68 + spinCentrifugal * 0.42 - strideBob * 0.32 - wetSag + Math.abs(flSideR) * 0.4, -0.25, 0.92);
      stepHairSpringNode(st.leftCurtain, lcStream, lcSide, lcLift, 34 * stiffMult, 5.6 * dampMult, dt, -0.35, 1.16, 0.88, -0.28, 0.96);
      stepHairSpringNode(st.rightCurtain, rcStream, rcSide, rcLift, 33 * stiffMult, 5.5 * dampMult, dt, -0.35, 1.16, 0.88, -0.28, 0.96);

      // --- Nodes 6 & 7: 2-Stage Organic Beard Pendulum ---
      const bW = lerp(0.45, 1.05, beardLenFactor);
      const bMidStream = clamp((airBack / 210) * 0.64 * bW + accelBack * 0.28 + st.jetpackBillow * 0.52 + recoilKick * 0.55 + flBeard * 0.5, -0.28, 0.98);
      const bMidSide = clamp((airSide / 205) * 0.66 * bW + accelSide * 0.32 + whipSide * 0.78 * bW + meleeWhip * 0.55 + flBeard * 0.85, -0.95, 0.95);
      const bMidLift = clamp(jpUpdraft * 0.55 + strideBob * 0.38 - wetSag * 0.8, -0.22, 0.78);
      const bPrevVy = st.beardMid.vy;
      stepHairSpringNode(st.beardMid, bMidStream, bMidSide, bMidLift, 48 * stiffMult, 8.2 * dampMult, dt, -0.30, 1.05, 1.02, -0.24, 0.84);

      const bAccelY = clamp((st.beardMid.vy - bPrevVy) / dt, -35, 35);
      const bTipStream = clamp(st.beardMid.x * 1.16 + (airBack / 185) * 0.28 + st.jetpackBillow * 0.32 + flBeard * 0.7, -0.32, 1.15);
      const bTipSide = clamp(st.beardMid.y * 1.24 + whipSide * 0.42 - bAccelY * 0.022 + flBeard * 1.25 + jpFlutterR * 0.55, -1.18, 1.18);
      const bTipLift = clamp(st.beardMid.z * 1.15 + jpUpdraft * 0.35 + strideBob * 0.52 - wetSag, -0.25, 0.96);
      stepHairSpringNode(st.beardTip, bTipStream, bTipSide, bTipLift, 28 * stiffMult, 5.1 * dampMult, dt, -0.34, 1.20, 1.22, -0.28, 0.98);
    }

    return st;
  }

  return {
    OBLIQUE_TILT,
    setObliqueTilt,
    obliqueTilt,
    obliqueSide,
    BLOOD_KIND_CRIMSON,
    BLOOD_KIND_ICHOR,
    BLOOD_KIND_OIL,
    classifyBloodKind,
    createBloodFluidField,
    depositFluidPool,
    depositFluidDroplets,
    depositFluidVectors,
    depositTriangulatedSprayPool,
    depositWallBaseSeamPool,
    shadeBloodFluidRect,
    buildWallBloodSplash,
    stepWallBloodDrips,
    paintWallBloodSplash,
    FRAGMENT_SOURCE,
    CORPSE_LANDING_STATES,
    HAIR_GROWTH_CONFIG,
    HAIR_COLOR_PRESETS,
    axialPostureFrame,
    computeProneDivePhases,
    solvePronePose,
    updatePlayerTurningCascade,
    updatePlayerFootIK,
    solvePlayerStandingLegs,
    refinePlayerVerticalPose,
    appendPlayerDetailParts,
    appendNpcDetailParts,
    createPlayerHairState,
    advancePlayerHairState,
    setPlayerHairColorPreset,
    trimPlayerHairState,
    evaluatePlayerHairGrowth,
    applyPlayerHairGrowthToActor,
    serializePlayerHairState,
    deserializePlayerHairState,
    createPlayerHairPhysicsState,
    updatePlayerHairPhysics,
    ensurePlayerCorpseSeed,
    createCorpseFloorPhysics,
    stepCorpseFloorPhysics,
    resolveCorpseFloorCollision,
    enforceSnapshotFloorPlane,
    stepCorpsePieceFloor3D,
    solvePlayerCorpsePose,
    blendPlayerCorpsePoseExtras,
    corpsePartMatchesRegion,
    BLOOD_P3_DEFAULTS,
    tracePinchedSpatter,
    deriveBloodPalette,
    buildVolumetricBloodPool,
    paintVolumetricBloodPool,
    buildOrganicBloodDroplets,
    paintBloodDroplets,
    paintEnhancedVectorBlood,
    buildProceduralMeshes,
    registerMeshes,
    applyViewDepth,
  };
});
