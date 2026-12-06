/* Stick City — Terrain relief light.
 *
 * What makes a hill read from an overhead camera is light: the face turned to
 * the sun is brighter than flat ground, the face turned away is darker, a
 * bluff throws its shadow over the ground beside it, valleys and the foot of a
 * slope sit in a little shade of their own, crests catch a little more light,
 * and steep ground shows bare rock. This module draws exactly that, as one
 * overlay tile per chunk, over the baked ground.
 *
 * The tiles are world-locked. Nothing is displaced: the ground, the props and
 * the figures stay where they are and only the light on the ground changes, so
 * a hill cannot swim with the camera or show a second, shifted copy of the
 * ground. Each tile is built from the chunk's own 25-unit height lattice --
 * the one movement, the figure scale and the lighting rig already read -- with
 * a margin from its neighbours, so what you see is the ground you walk on and
 * a shadow cast across a chunk seam is continuous.
 *
 * Cost: a tile is built once per chunk and rebuilt only when the sun has
 * moved a step (its direction or its height), a few rows at a time inside a
 * per-frame budget, nearest the view first. Drawing it is one image per
 * visible chunk.
 *
 * Standalone UMD module (browser global window.TerrainRelief + Node CommonJS).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TerrainRelief = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const CHUNK_W = 1200;
  const NODE = 25;                 // the height lattice's spacing (TerrainHeightfield GRID_STEP)
  const NODES = 48;                // lattice cells per chunk side (49 nodes)
  const TEX = 96;                  // tile texels per chunk side: 12.5 world units each
  const SS = CHUNK_W / TEX;        // world units per texel
  const MARGIN_NODES = 12;         // 300 units of neighbouring ground round a tile
  const MARGIN = MARGIN_NODES * 2; // ... in texels
  const G = TEX + 2 * MARGIN;      // the working grid's side, texels
  const LN = NODES + 1 + 2 * MARGIN_NODES; // the padded lattice's side, nodes
  const OUT = TEX + 2;             // the tile, with a one-texel ring for seamless filtering

  const PARAMS = {
    exaggerate: 2.8,       // slope multiplier for the light, so gentle hills still read
    lightTan: 0.9,         // the light's elevation for slope shading (tan): fixed, for legibility
    band: 0.06,            // how quickly the lit and shaded faces ease in
    darkMin: 0.12, darkMax: 0.32,  // shade on a face turned away, gentle to steep
    litMax: 0.26,          // light on a face turned to the sun
    castMax: 0.30,         // a cast shadow
    shadowSoft: 4, shadowBias: 0.6,  // height units: the shadow's soft edge, and self-shadow bias
    aoR1: 35, aoR2: 110,   // the two radii the openness compares against
    aoLo: 1.0, aoHi: 10, aoMax: 0.20, crestMax: 0.10,
    rockLo: 0.42, rockHi: 0.80, rockMax: 0.34,   // bare rock on steep ground
    pathMax: 0.30,         // the carved ramps up a landform: a trodden path
    tintRange: 140, tintHigh: 0.09, tintLow: 0.14,  // high ground lighter, low ground cooler
    rock: [158, 156, 144], pathCol: [176, 150, 108],
    highCol: [246, 240, 206], lowCol: [18, 50, 58],
    shadeCol: [14, 40, 46], litCol: [255, 250, 212],
  };

  const sstep = (e0, e1, x) => {
    const t = (x - e0) / (e1 - e0);
    const u = t <= 0 ? 0 : t >= 1 ? 1 : t;
    return u * u * (3 - 2 * u);
  };

  // Catmull-Rom weights at the two phases a texel centre falls on: node + 1/4
  // and node + 3/4 (texels are half a node, centred).
  const CR = (t) => {
    const t2 = t * t, t3 = t2 * t;
    return [(-t3 + 2 * t2 - t) / 2, (3 * t3 - 5 * t2 + 2) / 2, (-3 * t3 + 4 * t2 + t) / 2, (t3 - t2) / 2];
  };
  const W25 = CR(0.25), W75 = CR(0.75);

  // ---- one tile's build, as a job run a band of rows at a time --------------
  //
  // Phases, each resumable at any row: the padded lattice (once), heights
  // along x for every lattice row, heights along y for every texel row, the
  // shadow sweep (a line at a time), the shadow mask round the tile, the
  // summed-area table, and the overlay's own rows.

  // One job runs at a time, so its working arrays (about 0.6 MB) are made
  // once and reused. Every array a phase reads is fully rewritten before it,
  // except the lattice and ramp flags, which gather() clears.
  let pool = null;
  function buffers() {
    return pool || (pool = {
      lat: new Float32Array(LN * LN), ramp: new Float32Array(LN * LN),
      rowsX: new Float32Array(LN * G), H: new Float32Array(G * G),
      Wv: new Float32Array(G * G), WM: new Float32Array(G * G),
      raw: new Float32Array((OUT + 2) * (OUT + 2)), shd: new Float32Array(OUT * OUT),
      rampT: new Float32Array(OUT * OUT),
      sat: new Float64Array((G + 1) * (G + 1)),
      px: new Uint8ClampedArray(OUT * OUT * 4),
    });
  }
  function newJob(cx, cy, landforms, sun, sunKey, P) {
    const ax = Math.abs(sun.dx), ay = Math.abs(sun.dy), m = Math.max(ax, ay) || 1;
    return Object.assign({
      cx, cy, sun, sunKey, P, phase: 0, row: 0, ms: 0,
      major: ax >= ay ? 0 : 1, vx: sun.dx / m, vy: sun.dy / m,
      any: false, landforms, sources: [],
    }, buffers());
  }

  // The padded lattice -- this chunk's 49x49 nodes and 12 nodes of each
  // neighbour's, stitched (shared edges agree) -- and the ramp flags per texel.
  function gather(job) {
    const { cx, cy, lat, ramp } = job;
    lat.fill(0); ramp.fill(0);
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const lf = job.landforms(cx + ox, cy + oy);
      job.sources.push(lf || null);
      if (!lf || !lf.heights) continue;
      const h = lf.heights, rf = lf.rampFlags;
      const bx = ox * NODES + MARGIN_NODES, by = oy * NODES + MARGIN_NODES;
      for (let j = 0; j <= NODES; j++) {
        const py = j + by;
        if (py < 0 || py >= LN) continue;
        for (let i = 0; i <= NODES; i++) {
          const pxl = i + bx;
          if (pxl < 0 || pxl >= LN) continue;
          lat[py * LN + pxl] = h[j * (NODES + 1) + i];
          if (rf && rf[j * (NODES + 1) + i]) ramp[py * LN + pxl] = 1;
        }
      }
    }
    // Ramp per tile texel: the four nodes round its centre, blended.
    const { rampT } = job;
    for (let oy = 0; oy < OUT; oy++) for (let ox = 0; ox < OUT; ox++) {
      const gx = ox - 1 + MARGIN, gy = oy - 1 + MARGIN;
      const fx = (gx + 0.5) / 2 - 0.5, fy = (gy + 0.5) / 2 - 0.5;   // node coordinates
      const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j, n = j * LN + i;
      rampT[oy * OUT + ox] = (ramp[n] * (1 - tx) + ramp[n + 1] * tx) * (1 - ty) + (ramp[n + LN] * (1 - tx) + ramp[n + LN + 1] * tx) * ty;
    }
  }

  // Heights at every texel centre: Catmull-Rom, separably. Texel g is centred
  // at node (g + 0.5) / 2: node g>>1 at phase 1/4 or 3/4.
  function heightsX(job, j0, j1) {
    const { lat, rowsX } = job;
    for (let j = j0; j < j1; j++) {
      const r = j * LN, o = j * G;
      for (let g = 0; g < G; g++) {
        const i = g >> 1, w = (g & 1) ? W75 : W25;
        const a = i - 1 < 0 ? 0 : i - 1, b = i, c = i + 1 >= LN ? LN - 1 : i + 1, d = i + 2 >= LN ? LN - 1 : i + 2;
        rowsX[o + g] = w[0] * lat[r + a] + w[1] * lat[r + b] + w[2] * lat[r + c] + w[3] * lat[r + d];
      }
    }
  }
  function heightsY(job, y0, y1) {
    const { rowsX, H } = job;
    for (let gy = y0; gy < y1; gy++) {
      const j = gy >> 1, w = (gy & 1) ? W75 : W25;
      const ra = (j - 1 < 0 ? 0 : j - 1) * G, rb = j * G, rc = (j + 1 >= LN ? LN - 1 : j + 1) * G, rd = (j + 2 >= LN ? LN - 1 : j + 2) * G;
      const o = gy * G;
      for (let g = 0; g < G; g++) H[o + g] = w[0] * rowsX[ra + g] + w[1] * rowsX[rb + g] + w[2] * rowsX[rc + g] + w[3] * rowsX[rd + g];
    }
  }
  // A landform's tier risers are steeper than the 25-unit lattice can carry,
  // and alias into stair-steps along a diagonal wall. A [1 2 1] pass each way
  // (12.5 units) takes the steps out and leaves the shape: x into Wv, then y
  // back into H. Wv is free until the sweep.
  function smoothX(job, y0, y1) {
    const { H, Wv } = job;
    for (let y = y0; y < y1; y++) {
      const o = y * G;
      Wv[o] = H[o]; Wv[o + G - 1] = H[o + G - 1];
      for (let x = 1; x < G - 1; x++) Wv[o + x] = (H[o + x - 1] + 2 * H[o + x] + H[o + x + 1]) * 0.25;
    }
  }
  function smoothY(job, y0, y1) {
    const { H, Wv } = job;
    for (let y = y0; y < y1; y++) {
      const o = y * G;
      if (y === 0 || y === G - 1) { for (let x = 0; x < G; x++) H[o + x] = Wv[o + x]; continue; }
      for (let x = 0; x < G; x++) H[o + x] = (Wv[o + x - G] + 2 * Wv[o + x] + Wv[o + x + G]) * 0.25;
    }
  }

  // Cast shadows in one sweep. A point is shaded when anything toward the sun
  // stands above a ray leaving it at the sun's slope k. With
  // W(p) = h(p) - k * (p's distance toward the sun), that is: the largest W
  // beyond p, toward the sun, is above W(p). The running maximum WM is
  // carried from line to line toward the sun, one interpolation a texel.
  // The WM one step toward the sun from texel (x, y), or -Infinity off the grid.
  function beyond(job, x, y) {
    const { WM, vx, vy } = job;
    const fx = x + vx, fy = y + vy;
    if (fx < 0 || fx > G - 1 || fy < 0 || fy > G - 1) return -Infinity;
    if (job.major === 0) {
      const xi = Math.round(fx), y0 = Math.floor(fy), t = fy - y0, y1 = y0 + 1 > G - 1 ? G - 1 : y0 + 1;
      return WM[y0 * G + xi] * (1 - t) + WM[y1 * G + xi] * t;
    }
    const yi = Math.round(fy), x0 = Math.floor(fx), t = fx - x0, x1 = x0 + 1 > G - 1 ? G - 1 : x0 + 1;
    return WM[yi * G + x0] * (1 - t) + WM[yi * G + x1] * t;
  }
  function sweep(job, n0, n1) {
    const { H, Wv, WM, sun } = job;
    const k = sun.slope * SS, sx = sun.dx, sy = sun.dy;
    for (let n = n0; n < n1; n++) {
      // Lines nearest the sun first.
      const toward = job.major === 0 ? job.vx : job.vy;
      const line = toward > 0 ? G - 1 - n : n;
      for (let t = 0; t < G; t++) {
        const x = job.major === 0 ? line : t, y = job.major === 0 ? t : line, i = y * G + x;
        const here = H[i] - k * (x * sx + y * sy);
        Wv[i] = here;
        const b = beyond(job, x, y);
        WM[i] = b > here ? b : here;
      }
    }
  }
  // The shadow round the tile (one ring more than the tile, for the blur):
  // how far the horizon toward the sun stands above this point's own ray.
  function shadowMask(job, r0, r1) {
    const { Wv, raw, P } = job, SW = OUT + 2;
    for (let ry = r0; ry < r1; ry++) for (let rx = 0; rx < SW; rx++) {
      const x = rx - 2 + MARGIN, y = ry - 2 + MARGIN;
      raw[ry * SW + rx] = sstep(0, P.shadowSoft, beyond(job, x, y) - Wv[y * G + x] - P.shadowBias);
    }
  }
  function shadowBlur(job, y0, y1) {
    const { raw, shd } = job, SW = OUT + 2;
    for (let oy = y0; oy < y1; oy++) for (let ox = 0; ox < OUT; ox++) {
      const c = (oy + 1) * SW + ox + 1;
      shd[oy * OUT + ox] = (4 * raw[c] + 2 * (raw[c - 1] + raw[c + 1] + raw[c - SW] + raw[c + SW]) +
        raw[c - SW - 1] + raw[c - SW + 1] + raw[c + SW - 1] + raw[c + SW + 1]) / 16;
    }
  }
  // The summed-area table the openness reads.
  function areaTable(job, y0, y1) {
    const { H, sat } = job, G1 = G + 1;
    for (let y = y0; y < y1; y++) {
      let row = 0;
      for (let x = 0; x < G; x++) { row += H[y * G + x]; sat[(y + 1) * G1 + x + 1] = sat[y * G1 + x + 1] + row; }
    }
  }

  // The overlay's texels.
  function shadeRows(job, y0, y1) {
    const { H, sat, shd, rampT, px, sun, P } = job, G1 = G + 1;
    const r1 = Math.max(1, Math.round(P.aoR1 / SS)), r2 = Math.max(2, Math.round(P.aoR2 / SS));
    const n1 = (2 * r1 + 1) * (2 * r1 + 1), n2 = (2 * r2 + 1) * (2 * r2 + 1);
    const Lh = 1 / Math.hypot(1, P.lightTan), Lz = P.lightTan * Lh;
    const sdx = sun.dx * Lh, sdy = sun.dy * Lh, ex = P.exaggerate, inv2 = 1 / (2 * SS);
    const c = P.rock, pc = P.pathCol, hc = P.highCol, lc = P.lowCol, sc = P.shadeCol, lic = P.litCol;
    for (let oy = y0; oy < y1; oy++) for (let ox = 0; ox < OUT; ox++) {
      // The working grid is MARGIN (24) texels wider than the tile on every
      // side and the radii are smaller than that: no clamping needed here.
      const x = ox - 1 + MARGIN, y = oy - 1 + MARGIN, i = y * G + x, h = H[i];
      const gx = (H[i + 1] - H[i - 1]) * inv2, gy = (H[i + G] - H[i - G]) * inv2;
      const slope = Math.sqrt(gx * gx + gy * gy);
      const nx = -gx * ex, ny = -gy * ex, nl = Math.sqrt(nx * nx + ny * ny + 1);
      const d = (nx * sdx + ny * sdy + Lz) / nl - Lz;   // vs flat ground
      const cast = shd[oy * OUT + ox];
      const b1 = (sat[(y + r1 + 1) * G1 + x + r1 + 1] - sat[(y - r1) * G1 + x + r1 + 1] - sat[(y + r1 + 1) * G1 + x - r1] + sat[(y - r1) * G1 + x - r1]) / n1;
      const b2 = (sat[(y + r2 + 1) * G1 + x + r2 + 1] - sat[(y - r2) * G1 + x + r2 + 1] - sat[(y + r2 + 1) * G1 + x - r2] + sat[(y - r2) * G1 + x - r2]) / n2;
      const open = (b1 - h) * 0.6 + (b2 - h) * 0.4;   // + concave, - convex
      const crease = sstep(P.aoLo, P.aoHi, open) * P.aoMax;
      const crest = sstep(-P.aoLo, -P.aoHi, open) * P.crestMax;
      const rf = rampT[oy * OUT + ox];
      const steep = sstep(P.rockLo, P.rockHi, slope) * (1 - rf * 0.8);
      const path = rf * sstep(0.10, 0.30, slope);
      const dark = Math.max(sstep(-0.01, -0.01 - P.band, d) * (P.darkMin + (P.darkMax - P.darkMin) * sstep(-0.05, -0.40, d)), cast * P.castMax);
      const lit = sstep(0.01, 0.01 + P.band, d) * P.litMax * (1 - cast);
      // Layers, bottom to top, collapsed into one source-over colour.
      let Cr = 0, Cg = 0, Cb = 0, A = 0, a;
      const ht = h / P.tintRange, htc = ht > 1 ? 1 : ht < -1 ? -1 : ht;
      if (htc > 0) { a = htc * P.tintHigh; Cr = hc[0] * a; Cg = hc[1] * a; Cb = hc[2] * a; A = a; }
      else if (htc < 0) { a = -htc * P.tintLow; Cr = lc[0] * a; Cg = lc[1] * a; Cb = lc[2] * a; A = a; }
      a = path * P.pathMax; if (a > 0) { Cr = Cr * (1 - a) + pc[0] * a; Cg = Cg * (1 - a) + pc[1] * a; Cb = Cb * (1 - a) + pc[2] * a; A = A + a - A * a; }
      a = steep * P.rockMax; if (a > 0) { Cr = Cr * (1 - a) + c[0] * a; Cg = Cg * (1 - a) + c[1] * a; Cb = Cb * (1 - a) + c[2] * a; A = A + a - A * a; }
      a = dark + crease * (1 - dark); if (a > 0.8) a = 0.8;
      if (a > 0) { Cr = Cr * (1 - a) + sc[0] * a; Cg = Cg * (1 - a) + sc[1] * a; Cb = Cb * (1 - a) + sc[2] * a; A = A + a - A * a; }
      a = lit + crest * (1 - cast); if (a > 0.5) a = 0.5;
      if (a > 0) { Cr = Cr * (1 - a) + lic[0] * a; Cg = Cg * (1 - a) + lic[1] * a; Cb = Cb * (1 - a) + lic[2] * a; A = A + a - A * a; }
      const o = (oy * OUT + ox) * 4;
      if (A > 0.002) { px[o] = Cr / A; px[o + 1] = Cg / A; px[o + 2] = Cb / A; px[o + 3] = A * 255; job.any = true; }
      else { px[o] = px[o + 1] = px[o + 2] = px[o + 3] = 0; }
    }
  }

  // The phases and how many rows each has; each step does BAND[k] rows.
  const PHASES = [
    { rows: 1, band: 1, run: (j) => gather(j) },
    { rows: LN, band: 12, run: (j, a, b) => heightsX(j, a, b) },
    { rows: G, band: 24, run: (j, a, b) => heightsY(j, a, b) },
    { rows: G, band: 48, run: (j, a, b) => smoothX(j, a, b) },
    { rows: G, band: 48, run: (j, a, b) => smoothY(j, a, b) },
    { rows: G, band: 24, run: (j, a, b) => sweep(j, a, b) },
    { rows: OUT + 2, band: 25, run: (j, a, b) => shadowMask(j, a, b) },
    { rows: OUT, band: 49, run: (j, a, b) => shadowBlur(j, a, b) },
    { rows: G, band: 48, run: (j, a, b) => areaTable(j, a, b) },
    { rows: OUT, band: 7, run: (j, a, b) => shadeRows(j, a, b) },
  ];
  // Runs the job until it is done or the clock passes `until`. True when done.
  function stepJob(job, now, until) {
    while (job.phase < PHASES.length) {
      const ph = PHASES[job.phase];
      const b = Math.min(ph.rows, job.row + ph.band);
      ph.run(job, job.row, b);
      job.row = b;
      if (job.row >= ph.rows) { job.phase++; job.row = 0; }
      if (job.phase < PHASES.length && now() >= until) return false;
    }
    return true;
  }

  // ---- the layer: a tile cache, the build queue, and the blit ---------------

  function createLayer(opts = {}) {
    const P = Object.assign({}, PARAMS, opts.params || {});
    const makeCanvas = opts.makeCanvas;
    const tiles = new Map();          // 'biome:cx:cy' -> { canvas, ctx, sunKey, sources, empty, lastSeen }
    let job = null, jobKey = null, frame = 0;
    const stats = { built: 0, rebuilt: 0, buildMs: 0, lastBuildMs: 0, drawn: 0, queued: 0, cached: 0 };
    const MAX_TILES = opts.maxTiles || 40;

    function sunKeyOf(sun) {
      return Math.round(sun.dx * 48) + ',' + Math.round(sun.dy * 48) + ',' + Math.round(sun.slope * 24);
    }
    function sameSources(entry, landforms, cx, cy) {
      if (!entry.sources) return false;
      let k = 0;
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++, k++)
        if (entry.sources[k] !== (landforms(cx + ox, cy + oy) || null)) return false;
      return true;
    }
    function evict() {
      if (tiles.size <= MAX_TILES) return;
      let oldKey = null, oldSeen = Infinity;
      for (const [k, v] of tiles) if (k !== jobKey && v.lastSeen < oldSeen) { oldSeen = v.lastSeen; oldKey = k; }
      if (oldKey !== null) tiles.delete(oldKey);
    }

    // o: { biome, left, top, right, bottom, sun: {dx, dy, slope}, alpha,
    //      landforms(cx, cy) -> lattice descriptor or null, now() -> ms, budgetMs,
    //      ahead: chunks of margin to prepare past the view (default 1) }
    function draw(ctx, o) {
      frame++;
      const sun = o.sun, key = sunKeyOf(sun);
      const cx0 = Math.floor(o.left / CHUNK_W), cx1 = Math.floor(o.right / CHUNK_W);
      const cy0 = Math.floor(o.top / CHUNK_W), cy1 = Math.floor(o.bottom / CHUNK_W);
      const ahead = o.ahead === undefined ? 1 : o.ahead;
      // What needs building, visible first, then the ring around the view.
      const want = [];
      const midX = (o.left + o.right) / 2, midY = (o.top + o.bottom) / 2;
      for (let cy = cy0 - ahead; cy <= cy1 + ahead; cy++) for (let cx = cx0 - ahead; cx <= cx1 + ahead; cx++) {
        const k = o.biome + ':' + cx + ':' + cy;
        const e = tiles.get(k);
        const visible = cx >= cx0 && cx <= cx1 && cy >= cy0 && cy <= cy1;
        if (e) e.lastSeen = frame;
        if (e && e.sunKey === key && sameSources(e, o.landforms, cx, cy)) continue;
        const dist = Math.hypot((cx + 0.5) * CHUNK_W - midX, (cy + 0.5) * CHUNK_W - midY);
        want.push({ k, cx, cy, pri: (visible ? 0 : 1e7) + (e ? 5e6 : 0) + dist });
      }
      stats.queued = want.length;
      if (want.length || job) {
        want.sort((a, b) => a.pri - b.pri);
        const until = o.now() + (o.budgetMs === undefined ? 2 : o.budgetMs);
        let guard = 0;
        while (guard++ < 8) {
          if (!job) {
            const next = want.shift();
            if (!next) break;
            // The list was made at the top of the frame: a tile finished since
            // (this frame's own job included) is not started again.
            const cur = tiles.get(next.k);
            if (cur && cur.sunKey === key && sameSources(cur, o.landforms, next.cx, next.cy)) continue;
            // Only tiles whose nine lattices all exist (the streamer makes them
            // as chunks load) are built; one that waits is tried next frame.
            let ready = true;
            for (let oy = -1; oy <= 1 && ready; oy++) for (let ox = -1; ox <= 1 && ready; ox++)
              if (!o.landforms(next.cx + ox, next.cy + oy)) ready = false;
            if (!ready) continue;
            job = newJob(next.cx, next.cy, o.landforms, sun, key, P); jobKey = next.k;
          }
          const t0 = o.now();
          const done = stepJob(job, o.now, until);
          job.ms += o.now() - t0;
          if (!done) break;
          // Done: put it on a canvas, or record an empty tile.
          let e = tiles.get(jobKey);
          const fresh = !e;
          if (!e) { e = { canvas: null, ctx: null, sunKey: null, sources: null, empty: true, lastSeen: frame }; tiles.set(jobKey, e); }
          if (job.any) {
            if (!e.canvas) { e.canvas = makeCanvas(OUT, OUT); e.ctx = e.canvas.getContext('2d'); }
            const img = e.ctx.createImageData(OUT, OUT);
            img.data.set(job.px);
            e.ctx.putImageData(img, 0, 0);
            e.empty = false;
          } else e.empty = true;
          e.sunKey = job.sunKey; e.sources = job.sources; e.lastSeen = frame;
          stats.lastBuildMs = job.ms; stats.buildMs += job.ms;
          if (fresh) stats.built++; else stats.rebuilt++;
          job = null; jobKey = null;
          evict();
          if (o.now() >= until) break;
        }
      }
      // The blit: every visible chunk that has a tile. A stale tile (the sun
      // has moved a step since) is drawn until its rebuild lands.
      stats.drawn = 0; stats.cached = tiles.size;
      const prevAlpha = ctx.globalAlpha, prevSmooth = ctx.imageSmoothingEnabled;
      ctx.globalAlpha = prevAlpha * (o.alpha === undefined ? 1 : o.alpha);
      ctx.imageSmoothingEnabled = true;
      try {
        for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
          const e = tiles.get(o.biome + ':' + cx + ':' + cy);
          if (!e || e.empty || !e.canvas) continue;
          ctx.drawImage(e.canvas, 1, 1, TEX, TEX, cx * CHUNK_W, cy * CHUNK_W, CHUNK_W, CHUNK_W);
          stats.drawn++;
        }
      } finally {
        ctx.globalAlpha = prevAlpha; ctx.imageSmoothingEnabled = prevSmooth;
      }
      return stats.drawn;
    }

    function clear() { tiles.clear(); job = null; jobKey = null; }

    return { draw, clear, stats, params: P, tiles };
  }

  // One tile's pixels in one go (tests, tools): the overlay texels, OUT x OUT
  // RGBA, the outer ring included.
  function buildTilePixels(cx, cy, landforms, sun, params) {
    const P = Object.assign({}, PARAMS, params || {});
    const job = newJob(cx, cy, landforms, sun, '', P);
    stepJob(job, () => 0, Infinity);
    return { pixels: job.px.slice(), size: OUT, any: job.any, heights: job.H.slice(), grid: G, margin: MARGIN };
  }

  return { CHUNK_W, TEX, OUT, SS, PARAMS, createLayer, buildTilePixels };
});
