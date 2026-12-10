// =============================================================================
//  CITY DISTRICT: a baked OpenStreetMap downtown streamed into Stick City
//
//  ?city=joliet loads assets/city/joliet-downtown.json -- written offline by
//  tools/city/bake-joliet.js from one Overpass query -- from the game's own
//  server, and level 1 becomes downtown Joliet, IL. Nothing here ever touches
//  the network beyond that local file.
//
//  game.js reaches the district through a handful of anchored hooks:
//    preload()             p5 preload: fetch the asset (only with the flag)
//    ready()               loaded, valid and switched on
//    ownsChunk(cx, cy)     a CHUNK_W chunk the district builds
//    chunkContent(cx, cy)  that chunk's solids/decor/cars for the streamer
//    paintGround(g,cx,cy)  that chunk's ground: land use, river, roads, rails,
//                          bridges and lots, baked once into its texture
//    collectMasses(...)    the visible building shells, into the depth pass
//    draw(b, part, edge)   one shell: walls (part 1), roof (part 2), or both
//    castShadows(...)      every visible shell into the cel shadow layer
//    paintHeight(g, wet)   every visible shell into the GL rig's height field
//    spawn()               the street in front of the Rialto Square Theatre
//
//  Collision is ordinary game solids: each footprint was cut into axis-aligned
//  pieces at bake time, and the river into pieces with the bridge decks left
//  open, so movement, bullets, sight lines and cover work unchanged. The
//  pieces carry `cityPiece` and are never drawn; the shells are drawn instead,
//  in the city kit's own projection, cel bands and ink, with each wall's
//  windows laid in one pattern fill along the lean.
//
//  The render paths allocate nothing per frame: shells, their projected rings
//  and their colour strings are built once and updated in place.
// =============================================================================
const CityDistrict = (() => {
  'use strict';
  const FLAG = typeof location !== 'undefined' && /[?&]city=joliet\b/.test(location.search || '');
  // ?citydetail=0 drops the small dressing (roof seams, vents, skylights,
  // shingles, house chimneys, shop floors): an A/B switch for slow devices.
  const DETAIL = !(typeof location !== 'undefined' && /[?&]citydetail=0\b/.test(location.search || ''));
  // ?cityground=0 leaves the district's ground to the chunk bake alone (no
  // live, textured ground pass).
  const LIVE_GROUND = !(typeof location !== 'undefined' && /[?&]cityground=0\b/.test(location.search || ''));
  const URL = 'assets/city/joliet-downtown.json';
  let A = null, on = false, failed = null, loading = false;
  let shells = [], stamp = null, frameStamp = 0, visList = null, sortKey = null;
  // The asset's own scale: UK world units a real metre, and SK how much
  // bigger than the first bake's 7.5 that is. Details sized in real terms
  // (window bays, plant rooms, rails, kerbs) grow with it; the game's own
  // props (cars, benches, lamps) keep the game's size.
  let UK = 7.5, SK = 1, LEAN_REACH = 176, maxRise = 80, detail = null;
  // The camera's lean (massLean) was tuned for Stick City's blocks, which rise
  // 26 to 40 units. At 20 units a metre a tower rises nearly 190, and the full
  // lean flung its roof a quarter of a portrait screen off its footprint -- off
  // the bottom of the screen, so the user saw walls and no top. The district's
  // shells lean by 1/sqrt(SK) of it: taller on screen than Stick City still,
  // with the roof where you can see it.
  let LEAN_K = 1;
  // ?citylean=0.8 sets the factor outright (1 is the camera's full lean).
  const LEAN_FLAG = typeof location !== 'undefined' && /[?&]citylean=([0-9.]+)/.exec(location.search || '');
  let grid = null, cells = null;
  // Per-frame counts (the last frame drawn) beside running totals.
  const stats = { frame: -1, shells: 0, visible: 0, drawn: 0, walls: 0, patterned: 0, roofs: 0, shadows: 0, shadowBuilds: 0,
    heightDraws: 0, chunksBuilt: 0, groundBakes: 0, ground: 0, groundAreas: 0, groundRoads: 0, groundCells: 0, signs: 0, furniture: 0, pieces: 0 };
  function frameStats() {
    const f = typeof frameCount === 'number' ? frameCount : 0;
    if (stats.frame === f) return;
    stats.frame = f; stats.visible = stats.drawn = stats.walls = stats.patterned = stats.roofs = stats.shadows = stats.heightDraws = 0;
    stats.ground = stats.groundAreas = stats.groundRoads = stats.groundCells = stats.signs = stats.furniture = stats.pieces = 0;
  }
  const lean = [0, 0];

  // ---- Palette ---------------------------------------------------------------
  // Daylight values, pushed from grey the way the city kit's vivid() does.
  const vivid = (c, k) => {
    const l = c[0] * .30 + c[1] * .59 + c[2] * .11;
    return [0, 1, 2].map((i) => Math.max(0, Math.min(255, Math.round(l + (c[i] - l) * k))));
  };
  // Per style: wall variants, roof, window, trim. Index order = asset.styles.
  const STYLE = {
    historic_brick:   { walls: [[151, 92, 70], [138, 80, 62], [168, 108, 80], [176, 150, 118]], roof: [92, 86, 84], win: [44, 88, 104], trim: [204, 190, 162], bay: 24, glass: false },
    downtown_midrise: { walls: [[164, 174, 171], [190, 180, 155], [96, 118, 127], [178, 166, 148]], roof: [110, 112, 116], win: [52, 104, 124], trim: [190, 194, 190], bay: 26, glass: true },
    casino_hotel:     { walls: [[214, 196, 150], [200, 182, 140]], roof: [128, 118, 100], win: [62, 116, 150], trim: [222, 186, 92], bay: 22, glass: true },
    civic_campus:     { walls: [[182, 160, 128], [150, 82, 64], [196, 186, 164]], roof: [104, 100, 98], win: [50, 96, 112], trim: [214, 204, 180], bay: 28, glass: false },
    stadium:          { walls: [[136, 146, 156], [150, 156, 160]], roof: [126, 132, 138], win: [56, 92, 120], trim: [196, 200, 204], bay: 34, glass: false },
    residential:      { walls: [[196, 182, 150], [168, 176, 160], [204, 172, 150], [150, 162, 178], [186, 186, 176]], roof: [112, 74, 62], roof2: [78, 84, 94], win: [58, 96, 110], trim: [226, 222, 208], bay: 22, glass: false },
    industrial:       { walls: [[140, 138, 126], [122, 128, 124], [150, 142, 120]], roof: [118, 124, 124], win: [70, 92, 100], trim: [168, 166, 158], bay: 44, glass: false },
  };
  // [value, r, g, b] multipliers for the three cel bands (city kit numbers).
  const CEL_WALL = [[.50, .86, .90, 1.16], [.74, .97, .98, 1.05], [.98, 1.05, 1.01, .93]];
  const CEL_ROOF = [[.64, .88, .92, 1.14], [.86, .98, .99, 1.03], [1.05, 1.05, 1.02, .94]];
  const CEL_INK = 'rgb(26,22,38)';
  const tone = (c, t, k) => 'rgb(' + Math.max(0, Math.min(255, Math.round(c[0] * t[0] * k * t[1]))) + ',' +
    Math.max(0, Math.min(255, Math.round(c[1] * t[0] * k * t[2]))) + ',' + Math.max(0, Math.min(255, Math.round(c[2] * t[0] * k * t[3]))) + ')';

  const hash = (i, salt) => {
    let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(salt ^ 0x27d4eb2f, 0xc2b2ae35);
    h = Math.imul(h ^ (h >>> 15), 0x2545f491);
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  };

  // ---- Loading -----------------------------------------------------------------
  function preload() {
    if (!FLAG || A || typeof loadJSON !== 'function') return;
    loadJSON(URL, (j) => { try { load(j); } catch (e) { fail(e); } }, (e) => fail(e));
  }
  // The main menu's debug jump: fetch the asset from this server on demand
  // (no ?city=joliet needed) and call back once it is loaded, or has failed.
  function request(cb) {
    if (A) { if (cb) cb(null); return; }
    if (loading) return;
    if (typeof fetch !== 'function') { if (cb) cb(new Error('fetch unavailable')); return; }
    loading = true; failed = null;
    // Only fetching and decoding can make the district unavailable; an error
    // in whatever the callback starts is that code's, and surfaces as such.
    fetch(URL)
      .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then((j) => { loading = false; load(j, true); })
      .then(() => { if (cb) cb(null); }, (e) => { loading = false; fail(e); if (cb) cb(e); });
  }
  // Whether level 1 is built as the district. Only a loaded asset can be on.
  function setEnabled(v) { on = !!v && !!A; return on; }
  function fail(e) {
    failed = e; on = false;
    if (typeof console !== 'undefined') console.warn('city district unavailable:', e && e.message || e);
  }
  // Decode the asset into shells and lookup tables. Also the test entry point.
  function load(j, force) {
    if (!j || j.format !== 'stick-city/city-district' || j.version !== 1) throw new Error('not a city district asset');
    A = j; grid = j.grid; cells = j.cells;
    BIZ_KINDS = j.bizKinds || [];
    signs.clear();
    UK = (j.units && j.units.unitsPerRealMeter) || 7.5;
    SK = (j.units && j.units.detailScale) || UK / 7.5;
    LEAN_K = LEAN_FLAG && +LEAN_FLAG[1] >= 0 ? Math.min(2, +LEAN_FLAG[1]) : Math.min(1, 1 / Math.sqrt(SK));
    const st = j.styles;
    shells = new Array(j.buildings.length);
    for (let i = 0; i < j.buildings.length; i++) shells[i] = makeShell(i, j.buildings[i], st);
    stamp = new Int32Array(shells.length);
    visList = new Int32Array(shells.length);
    maxRise = 1;
    for (const b of shells) if (b.topZ > maxRise) maxRise = b.topZ;
    LEAN_REACH = maxRise * 2.7 * LEAN_K + 20;
    prepGround();
    prepFurniture();
    prepPieces();
    detail = { on: DETAIL, unitsPerMeter: UK, seams: 0, vents: 0, skylights: 0, chimneys: 0, storefronts: 0,
      manholes: 0, drains: 0, patches: 0, cracks: 0, stains: 0, lawnPatches: 0 };
    if (cellDecals) for (const d of cellDecals) {
      if (!d) continue;
      detail.manholes += d.mh ? d.mh.length / 3 : 0; detail.drains += d.dr ? d.dr.length / 4 : 0;
      detail.patches += d.pa ? d.pa.length / 13 : 0; detail.cracks += d.cr ? d.cr.length / 10 : 0;
      detail.stains += d.st ? d.st.length / 5 : 0; detail.lawnPatches += d.la ? d.la.length / 5 : 0;
    }
    for (const b of shells) {
      const D = b.roofDetail;
      if (D) { detail.seams += D.seams ? D.seams.length / 4 : 0; detail.vents += D.vents ? D.vents.length / 3 : 0; detail.skylights += D.sky ? D.sky.length / 4 : 0; }
      if (b.chimney >= 0) detail.chimneys++;
      if (b.storefront) detail.storefronts++;
    }
    let maxN = 4;
    for (const b of shells) if (b.n > maxN) maxN = b.n;
    sortKey = new Float64Array(maxN);
    stats.shells = shells.length;
    on = FLAG || !!force;
    return true;
  }
  function makeShell(i, d, styleNames) {
    const p = d.p, n = p.length >> 1;
    const poly = new Float64Array(p);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < n; k++) {
      const x = poly[k * 2], y = poly[k * 2 + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    // Outward normals: the baker winds every ring with a positive shoelace
    // sum, so an edge a->b faces (dy, -dx).
    const nrm = new Float64Array(n * 2), len = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const a = k * 2, b = ((k + 1) % n) * 2;
      const dx = poly[b] - poly[a], dy = poly[b + 1] - poly[a + 1], l = Math.hypot(dx, dy) || 1;
      nrm[a] = dy / l; nrm[a + 1] = -dx / l; len[k] = l;
    }
    const style = styleNames[d.s] || 'residential', S = STYLE[style] || STYLE.residential;
    const variant = Math.floor(hash(i, 11) * S.walls.length);
    const wall = vivid(S.walls[variant], 1.5);
    const roofBase = d.rf === 2 && d.bz && d.pp ? [226, 226, 222] : style === 'residential' && (d.rf === 1 || d.rf === 3) ? (hash(i, 7) < 0.5 ? S.roof : S.roof2) : S.roof;
    const sh = {
      cityShell: true, id: i, x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0,
      x0, y0, x1, y1, poly, n, nrm, len, rise: d.h, _rise: d.h, lv: d.lv || 1, style, concave: !!d.cc,
      roof: d.rf === 1 ? 'gable' : d.rf === 2 ? 'canopy' : d.rf === 3 ? 'hip' : 'flat', obb: d.o, name: d.n || '',
      isHero: !!d.isHero, hero: d.hero || null, feature: d.ft || null, accent: d.ac || null, front: d.fe === undefined ? -1 : d.fe,
      wall, roofCol: vivid(roofBase, 1.42), winCol: vivid(S.win, 1.3), trim: vivid(S.trim, 1.2), bay: S.bay * SK, glass: S.glass && hash(i, 3) < 0.6,
      top: new Float64Array(n * 2), vis: new Uint8Array(n), order: new Int32Array(n), band: new Uint8Array(n),
      ux: 0, uy: 0, frame: -1, _depthKey: 0, _roofEdge: false,
      colourKey: -1, wallStyle: ['', '', ''], roofStyle: '', roofStyles: ['', '', ''], trimStyle: '', pats: [undefined, undefined, undefined],
      shadowPath: null, shadowOx: NaN, shadowOy: NaN, shadowStyle: '', shadowRGB: -1,
      heightKey: '', heightWall: '', heightRoof: '',
      boxes: null, gable: null, gables: null, roofDetail: null, chimney: -1, storefront: false, awning: null,
      seamStyle: '', shingleStyles: ['', '', ''], awningStyle: '', shopPats: [undefined, undefined, undefined],
      biz: null, pole: null, deck: null, saw: null, steeple: null, topZ: d.h, brandM: '', brandA: '',
    };
    if ((sh.roof === 'gable' || sh.roof === 'hip') && d.o) sh.gable = gableOf(sh);
    if (d.bz) sh.biz = { kind: BIZ_KINDS[d.bz[0]] || 'shop', name: String(d.bz[1] || ''), m: d.bz[2], a: d.bz[3], t: d.bz[4], invented: !!d.bi };
    if (d.ft === 'deck' && d.o) sh.deck = deckOf(sh, i);
    if (d.ft === 'sawtooth' && d.o) sh.saw = polyBands(sh.poly, d.o, 2.2 * UK);
    const plain = !sh.deck && !sh.saw;
    if (plain && sh.roof === 'flat') sh.boxes = rooftopBoxes(sh, i);
    if (DETAIL && plain && sh.roof === 'flat') sh.roofDetail = roofDetailOf(sh, i);
    if (DETAIL && sh.gable && sh.style === 'residential' && !sh.feature && hash(i, 21) < 0.55) sh.chimney = 0.2 + 0.6 * hash(i, 22);
    // Shop floors on the commercial streets: display glass under an awning.
    sh.storefront = DETAIL && (style === 'downtown_midrise' || style === 'historic_brick' || style === 'casino_hotel') && (d.lv || 1) >= 2;
    if (sh.storefront) sh.awning = sh.biz ? sh.biz.a : AWNINGS[Math.floor(hash(i, 31) * AWNINGS.length)];
    if (sh.biz && d.pl && !sh.isHero) sh.pole = poleOf(sh);
    // A Gothic landmark: limestone, lancets, battlements round its roof.
    if (d.gt) { sh.gothic = true; sh.wall = vivid(LIMESTONE[Math.floor(hash(i, 52) * LIMESTONE.length)], 1.15); }
    if (d.ft === 'steeple') {
      sh.steeple = steepleOf(sh);
      // A church: Joliet limestone, three in four, under steep slate roofs
      // that follow its plan.
      if (hash(i, 51) < .75) sh.wall = vivid(LIMESTONE[Math.floor(hash(i, 52) * LIMESTONE.length)], 1.15);
      sh.roofCol = vivid(SLATE[Math.floor(hash(i, 53) * SLATE.length)], 1.1);
      sh.gables = churchGables(sh);
      if (sh.gables) { sh.gable = null; sh.boxes = null; sh.roofDetail = null; }
      // Its tower clears the ridge, its spire the more.
      if (sh.gables && sh.steeple) {
        const need = sh.rise + sh.gables[0].pitch + 2.5 * UK - sh.steeple[3];
        if (need > 0) { sh.steeple[3] += need; sh.steeple[4] += need * 1.3; }
      }
    }
    // The highest thing on it, for the cull and the shadow's reach.
    sh.topZ = sh.rise + (sh.gable ? sh.gable.pitch : 0) + (sh.feature === 'clocktower' ? 24 * SK : 0);
    if (sh.gables) sh.topZ = Math.max(sh.topZ, sh.rise + sh.gables[0].pitch);
    if (sh.steeple) sh.topZ = Math.max(sh.topZ, sh.steeple[4] + 1.6 * UK);
    if (sh.pole) sh.topZ = Math.max(sh.topZ, sh.pole[2]);
    return sh;
  }
  // A church's roofs from its plan. Stepping along the plan's long axis, its
  // width at each step: the nave is the common width the whole length, and a
  // transept the run of steps half again as wide. Each is a gable, steeply
  // pitched, the two ridges level, the transept's across the nave's.
  const LIMESTONE = [[200, 188, 156], [188, 176, 146], [210, 200, 174]];
  const SLATE = [[66, 74, 88], [78, 84, 96], [58, 66, 78]];
  function gableRect(cx, cy, ang, hw, hh, pitch) {
    hw += 2 * SK; hh += 2 * SK;
    const c = Math.cos(ang), s = Math.sin(ang);
    const P = (u, v) => [cx + u * c - v * s, cy + u * s + v * c];
    const e = [P(-hw, -hh), P(hw, -hh), P(hw, hh), P(-hw, hh)], r = [P(-hw, 0), P(hw, 0)];
    return { e: new Float64Array(e.flat()), r: new Float64Array(r.flat()), pitch, ax: c, ay: s, hh, hip: false, proj: new Float64Array(12) };
  }
  function churchGables(sh) {
    const o = sh.obb;
    if (!o) return null;
    const c = Math.cos(o[4]), s = Math.sin(o[4]), hw = o[2], N = 24, step = 2 * hw / N;
    const lo = new Float64Array(N), hi = new Float64Array(N), wd = new Float64Array(N), p = sh.poly, n = sh.n;
    for (let k = 0; k < N; k++) {
      const u = -hw + (k + .5) * step;
      let v0 = Infinity, v1 = -Infinity;
      for (let e = 0; e < n; e++) {
        const f = (e + 1) % n, ax = p[e * 2] - o[0], ay = p[e * 2 + 1] - o[1], bx = p[f * 2] - o[0], by = p[f * 2 + 1] - o[1];
        const au = ax * c + ay * s, bu = bx * c + by * s;
        if ((au - u) * (bu - u) > 0 || au === bu) continue;
        const av = -ax * s + ay * c, bv = -bx * s + by * c, v = av + (bv - av) * (u - au) / (bu - au);
        if (v < v0) v0 = v;
        if (v > v1) v1 = v;
      }
      lo[k] = v0; hi[k] = v1; wd[k] = v1 > v0 ? v1 - v0 : 0;
    }
    const ws = Array.from(wd).filter((w) => w > 0).sort((a, b) => a - b);
    if (ws.length < 6) return null;
    const wn = ws[Math.floor(ws.length * .35)];
    const cs = [];
    for (let k = 0; k < N; k++) if (wd[k] > 0 && Math.abs(wd[k] - wn) < wn * .25) cs.push((lo[k] + hi[k]) / 2);
    cs.sort((a, b) => a - b);
    const vc = cs.length ? cs[cs.length >> 1] : 0;
    let k0 = 0, k1 = N - 1;
    while (k0 < N && wd[k0] < wn * .6) k0++;
    while (k1 >= 0 && wd[k1] < wn * .6) k1--;
    if (k1 <= k0) return null;
    const pitch = Math.max(10 * SK, Math.min(70 * SK, wn * .55));
    const u0 = -hw + k0 * step, u1 = -hw + (k1 + 1) * step, um = (u0 + u1) / 2;
    const out = [gableRect(o[0] + c * um - s * vc, o[1] + s * um + c * vc, o[4], (u1 - u0) / 2, wn / 2, pitch)];
    let t0 = -1, t1 = -1;
    for (let k = k0; k <= k1; k++) if (wd[k] > wn * 1.45) { if (t0 < 0) t0 = k; t1 = k; }
    if (t0 >= 0 && t1 - t0 + 1 <= N * .5) {
      let tl = Infinity, th = -Infinity;
      for (let k = t0; k <= t1; k++) { tl = Math.min(tl, lo[k]); th = Math.max(th, hi[k]); }
      const ta = -hw + t0 * step, tb = -hw + (t1 + 1) * step, tc = (ta + tb) / 2, tv = (tl + th) / 2;
      out.unshift(gableRect(o[0] + c * tc - s * tv, o[1] + s * tc + c * tv, o[4] + Math.PI / 2, (th - tl) / 2, (tb - ta) / 2, pitch));
    }
    return out;
  }
  // A ridge along the plan's long axis: eaves at the rise, ridge above it.
  function gableOf(sh) {
    const cx = sh.obb[0], cy = sh.obb[1], ang = sh.obb[4];
    // The eaves stand a little proud of the walls, so the roof reads as one.
    const hw = sh.obb[2] + 4 * SK, hh = sh.obb[3] + 4 * SK;
    const c = Math.cos(ang), s = Math.sin(ang);
    const pitch = Math.max(7 * SK, Math.min(24 * SK, hh * 0.34));
    const P = (u, v) => [cx + u * c - v * s, cy + u * s + v * c];
    // A hip roof's ridge stops short of each end by the half-depth, so its
    // ends slope as steeply as its sides (a square plan comes to a point).
    const hip = sh.roof === 'hip', inset = hip ? Math.min(hw, hh) : 0;
    const e = [P(-hw, -hh), P(hw, -hh), P(hw, hh), P(-hw, hh)], r = [P(-hw + inset, 0), P(hw - inset, 0)];
    return { e: new Float64Array(e.flat()), r: new Float64Array(r.flat()), pitch, ax: c, ay: s, hh, hip,
      proj: new Float64Array(12) };
  }
  // A few plant-room boxes on a big flat roof, inside its outline.
  function rooftopBoxes(sh, i) {
    const areaUnits = Math.abs(ringArea(sh.poly)) / (SK * SK);
    if (areaUnits < 26000) return null;
    const count = areaUnits > 90000 ? 3 : areaUnits > 50000 ? 2 : 1, out = [];
    for (let k = 0; k < count * 6 && out.length < count * 4; k++) {
      const x = sh.x0 + (0.18 + 0.64 * hash(i, 40 + k)) * (sh.x1 - sh.x0);
      const y = sh.y0 + (0.18 + 0.64 * hash(i, 80 + k)) * (sh.y1 - sh.y0);
      const half = (10 + 9 * hash(i, 120 + k)) * SK, m = 6 * SK;
      if (!inRing(sh.poly, x - half - m, y - half - m) || !inRing(sh.poly, x + half + m, y + half + m) ||
          !inRing(sh.poly, x - half - m, y + half + m) || !inRing(sh.poly, x + half + m, y - half - m)) continue;
      out.push(x, y, half, (4 + 4 * hash(i, 160 + k)) * SK);
    }
    return out.length ? new Float64Array(out) : null;
  }
  const AWNINGS = [[164, 48, 44], [38, 92, 70], [40, 66, 120], [150, 112, 46], [92, 52, 96], [60, 60, 64]];
  // Membrane seams, vents and skylights for a flat roof, sized in real metres.
  function roofDetailOf(sh, i) {
    const areaM2 = Math.abs(ringArea(sh.poly)) / (UK * UK);
    if (areaM2 < 60 || !sh.obb) return null;
    const vents = [], sky = [], m = UK;
    const nv = Math.min(16, Math.floor(areaM2 / 180));
    for (let k = 0; k < nv * 4 && vents.length < nv * 3; k++) {
      const x = sh.x0 + (0.1 + 0.8 * hash(i, 200 + k)) * (sh.x1 - sh.x0);
      const y = sh.y0 + (0.1 + 0.8 * hash(i, 260 + k)) * (sh.y1 - sh.y0);
      const h = (0.35 + 0.3 * hash(i, 320 + k)) * UK;
      if (!inRing(sh.poly, x - h - m, y - h - m) || !inRing(sh.poly, x + h + m, y + h + m) ||
          !inRing(sh.poly, x - h - m, y + h + m) || !inRing(sh.poly, x + h + m, y - h - m)) continue;
      vents.push(x, y, h);
    }
    if (areaM2 > 1500) {
      const o = sh.obb, c = Math.cos(o[4]), s = Math.sin(o[4]), n = areaM2 > 4000 ? 2 : 1;
      for (let k = 0; k < n * 6 && sky.length < n * 4; k++) {
        const u = (hash(i, 400 + k) - 0.5) * o[2] * 1.2, v = (hash(i, 440 + k) - 0.5) * o[3] * 1.2;
        const L = (4 + 4 * hash(i, 480 + k)) * UK, W = 0.9 * UK;
        const cx = o[0] + u * c - v * s, cy = o[1] + u * s + v * c;
        let ok = true;
        for (const q of [[-L, -W], [L, -W], [L, W], [-L, W], [0, -W], [0, W]]) {
          if (!inRing(sh.poly, cx + q[0] * c - q[1] * s, cy + q[0] * s + q[1] * c)) { ok = false; break; }
        }
        if (ok) sky.push(cx, cy, L, W);
      }
    }
    const seams = seamSegments(sh.poly, sh.obb, 3.2 * UK);
    return { seams, vents: vents.length ? new Float64Array(vents) : null, sky: sky.length ? new Float64Array(sky) : null };
  }
  // Membrane seams: lines along the plan's long axis every \`gap\`, cut to the
  // footprint here, once (crossings paired even-odd, so concave plans work), so
  // drawing them is a translate by the roof's lift and never a clip.
  function seamSegments(poly, o, gap) {
    const c = Math.cos(o[4]), s = Math.sin(o[4]), nx = -s, ny = c, out = [], ts = [];
    const n2 = poly.length;
    for (let v = -o[3] + gap * .5; v < o[3]; v += gap) {
      const d = nx * o[0] + ny * o[1] + v;
      ts.length = 0;
      for (let i = 0, j = n2 - 2; i < n2; j = i, i += 2) {
        const f1 = nx * poly[j] + ny * poly[j + 1] - d, f2 = nx * poly[i] + ny * poly[i + 1] - d;
        if ((f1 > 0) === (f2 > 0)) continue;
        const k = f1 / (f1 - f2), x = poly[j] + (poly[i] - poly[j]) * k, y = poly[j + 1] + (poly[i + 1] - poly[j + 1]) * k;
        ts.push((x - o[0]) * c + (y - o[1]) * s);
      }
      ts.sort((a, b) => a - b);
      for (let k = 0; k + 1 < ts.length; k += 2) {
        if (ts[k + 1] - ts[k] < gap * .25) continue;
        const px = o[0] + v * nx, py = o[1] + v * ny;
        out.push(px + ts[k] * c, py + ts[k] * s, px + ts[k + 1] * c, py + ts[k + 1] * s);
      }
    }
    return out.length ? new Float64Array(out) : null;
  }
  function ringArea(r) {
    let s = 0;
    for (let i = 0, n = r.length; i < n; i += 2) { const j = (i + 2) % n; s += r[i] * r[j + 1] - r[j] * r[i + 1]; }
    return s / 2;
  }
  function inRing(r, x, y) {
    let inside = false;
    for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) {
      const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  // ---- Ownership and chunk content ---------------------------------------------------
  function ready() { return on && !!A; }
  function cellAt(cx, cy) {
    if (!A) return null;
    const i = cx - grid.cx0, j = cy - grid.cy0;
    if (i < 0 || j < 0 || i >= grid.cols || j >= grid.rows) return null;
    return cells[j * grid.cols + i];
  }
  function ownsChunk(cx, cy) {
    if (!ready()) return false;
    const i = cx - grid.cx0, j = cy - grid.cy0;
    return i >= 0 && j >= 0 && i < grid.cols && j < grid.rows;
  }
  // Leon Bucks EV factory paint fleet (shared model, multi-color).
  const CAR_COLS = [[232, 236, 242], [40, 44, 52], [204, 44, 52], [38, 98, 206], [166, 174, 184], [70, 186, 166], [216, 172, 46], [112, 64, 146]];
  // What generateChunkContent() returns for a district chunk. Fresh objects
  // every call: the streamer marks and keeps them.
  function chunkContent(cx, cy) {
    const solid = [], decor = [], decorBake = [], cars = [];
    const c = cellAt(cx, cy);
    if (!c) return { solid, decor, decorBake, cars };
    stats.chunksBuilt++;
    if (c.s) for (const id of c.s) {
      const q = A.solids[id], o = { x: q[0], y: q[1], w: q[2], h: q[3], cityPiece: true };
      if (q[4] === 1) { o.isWater = true; o.isRiver = true; }
      else if (q[4] === 2) { o.isFence = true; o.coverType = 'LOW'; }
      else o.cityB = q[5];
      solid.push(o);
    }
    if (c.p) for (const id of c.p) {
      const p = A.props[id], kind = A.propKinds[p.k];
      const r = hash(id, 5);
      if (kind === 'car') {
        const keepRate = (typeof LeonEV !== 'undefined' && LeonEV.PARKING_KEEP_RATE) ? LeonEV.PARKING_KEEP_RATE : 0.32;
        const minSpace = (typeof LeonEV !== 'undefined' && LeonEV.PARKING_MIN_SPACING) ? LeonEV.PARKING_MIN_SPACING : 115;
        if (hash(id, 17) >= keepRate) continue;
        let crowded = false;
        const minSq = minSpace * minSpace;
        for (let ci = 0; ci < cars.length; ci++) {
          const dx = cars[ci].x - p.x, dy = cars[ci].y - p.y;
          if (dx * dx + dy * dy < minSq) { crowded = true; break; }
        }
        if (crowded) continue;
        const colorIdx = ((p.t || 0) + (id % CAR_COLS.length)) % CAR_COLS.length;
        cars.push(typeof LeonEV !== 'undefined' && typeof LeonEV.createVehicle === 'function'
          ? LeonEV.createVehicle({ x: p.x, y: p.y, angle: p.a || 0, colorIndex: colorIdx, parked: true, isParkingCar: true })
          : { x: p.x, y: p.y, w: 90, h: 50, isCar: true, isParkingCar: true, isLeonEV: true, model: 'LEON_EV_1',
              colorIndex: colorIdx, col: CAR_COLS[colorIdx].slice(), angle: p.a || 0, hp: 100, maxHp: 100, parked: true });
      }
      else if (kind === 'lamp') {
        const down = fallenProps.get(id);
        solid.push({ x: p.x, y: p.y, w: 16, h: 16, isStreetLight: true, lampStyle: p.t | 0, propId: id,
          lampAngle: Number.isFinite(p.a) ? p.a : null, fallen: down || null, noClip: !!down });
      }
      // Street and park trees grow with the city, short of real size: a real
      // crown would bury the street under it at this camera.
      else if (kind === 'tree') decor.push({ t: 'TREE', x: p.x, y: p.y, s: (0.9 + 0.35 * r) * Math.max(1, Math.min(2.2, SK * 0.6)),
        r: r * Math.PI * 2, c: hash(id, 9) });
      else if (kind === 'dumpster') solid.push({ x: p.x, y: p.y, w: 40, h: 25, isDumpster: true, angle: p.a || 0 });
      else if (kind === 'bench') solid.push({ x: p.x, y: p.y, w: 84, h: 26, isBiomeProp: true, propType: 'BENCH', angle: (p.a || 0) + Math.PI / 2 });
      else if (kind === 'planter') solid.push({ x: p.x, y: p.y, w: 70, h: 70, isBiomeProp: true, propType: 'PLANTER', tint: r });
      else if (kind === 'fountain') solid.push({ x: p.x, y: p.y, w: p.s || 190, h: p.s || 190, isBiomeProp: true, propType: 'FOUNTAIN', tint: r });
    }
    // A signal mast or a sign post is solid where it stands.
    if (c.f && furn) for (const id of c.f) {
      const f = furn[id];
      if (f.kind === 3) continue;
      solid.push({ x: f.x, y: f.y, w: f.kind === 0 ? 10 : 6, h: f.kind === 0 ? 10 : 6, cityPiece: true, pole: true, furnId: id,
        fallen: f.fallen || null, noClip: !!f.fallen });
    }
    // A band shell's stage and a park's sign are solid where they stand.
    if (c.k && pieces) for (const id of c.k) {
      const q = pieces[id];
      solid.push({ x: q.x, y: q.y, w: 2 * q.ex, h: 2 * q.ey, cityPiece: true });
    }
    return { solid, decor, decorBake, cars };
  }

  // ---- Ground ------------------------------------------------------------------------
  const GROUND = {
    base: [128, 140, 104], residential: [118, 142, 92], commercial: [170, 166, 158], industrial: [150, 146, 136],
    railway: [138, 130, 120], grass: [104, 148, 84], school: [124, 152, 96], park: [96, 152, 80],
    playground: [196, 160, 118], pitch: [84, 152, 74], stadium: [88, 154, 78], parking: [96, 98, 104],
    plaza: [188, 180, 166], cemetery: [108, 140, 94], brownfield: [150, 138, 112], platform: [178, 178, 172],
  };
  const rgb = (c, a) => a === undefined ? 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')' : 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  function tracePoly(ctx, p) {
    ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
    ctx.closePath();
  }
  function traceLine(ctx, p) {
    ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
  }
  // Hatch inside a polygon along an orientation: stall lines, joints, mowing.
  function hatch(ctx, poly, o, step, width, style, both) {
    if (!o) return;
    const [cx, cy, hw, hh, ang] = o, c = Math.cos(ang), s = Math.sin(ang);
    ctx.save();
    ctx.beginPath(); tracePoly(ctx, poly); ctx.clip();
    ctx.strokeStyle = style; ctx.lineWidth = width; ctx.beginPath();
    for (let u = -hw; u <= hw; u += step) {
      ctx.moveTo(cx + u * c + hh * s, cy + u * s - hh * c); ctx.lineTo(cx + u * c - hh * s, cy + u * s + hh * c);
    }
    if (both) for (let v = -hh; v <= hh; v += step) {
      ctx.moveTo(cx - hw * c - v * s, cy - hw * s + v * c); ctx.lineTo(cx + hw * c - v * s, cy + hw * s + v * c);
    }
    ctx.stroke(); ctx.restore();
  }
  const FOOT = new Set(['footway', 'path', 'cycleway', 'steps', 'sidewalk', 'crossing', 'pedestrian', 'track']);
  const MARKED = new Set(['primary', 'secondary', 'tertiary', 'trunk', 'motorway']);
  // The chunk's ground, in world units (the bake has already scaled and
  // translated g). Baked once per chunk when it streams in.
  function paintGround(g, cx, cy) {
    const c = cellAt(cx, cy);
    if (!c) return;
    stats.groundBakes++;
    const ctx = g.drawingContext || g, ox = cx * A.chunk, oy = cy * A.chunk, W = A.chunk;
    const pal = typeof BIOMES !== 'undefined' && BIOMES[1] ? BIOMES[1].pal : { road: [78, 81, 86], walk: [162, 166, 172], mark: [226, 208, 126] };
    ctx.save();
    ctx.beginPath(); ctx.rect(ox, oy, W, W); ctx.clip();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    // Land use under everything: lawns where the map says nothing.
    ctx.fillStyle = rgb(GROUND.base); ctx.fillRect(ox, oy, W, W);
    if (c.a) for (const id of c.a) {
      const a = A.areas[id], kind = A.areaKinds[a.k];
      ctx.fillStyle = rgb(GROUND[kind] || GROUND.base);
      ctx.beginPath(); tracePoly(ctx, a.p); ctx.fill();
      if (kind === 'parking') {
        if (a.t !== 2) hatch(ctx, a.p, a.o, Math.max(62, 2.6 * UK), 2.2 * Math.sqrt(SK), 'rgba(232,228,214,.75)', false);
        else hatch(ctx, a.p, a.o, 46 * SK * .6, 1.6 * Math.sqrt(SK), 'rgba(120,110,96,.45)', true);
        ctx.strokeStyle = 'rgba(54,56,60,.9)'; ctx.lineWidth = 4; ctx.beginPath(); tracePoly(ctx, a.p); ctx.stroke();
      } else if (kind === 'plaza' || kind === 'platform') {
        hatch(ctx, a.p, a.o, 40 * Math.max(1, SK * .6), 1.4 * Math.sqrt(SK), 'rgba(120,112,100,.35)', true);
      } else if (kind === 'pitch' || kind === 'stadium') {
        hatch(ctx, a.p, a.o, 34 * SK, 10 * SK, 'rgba(255,255,255,.06)', false);
        if (a.sp && /baseball|softball/.test(a.sp) && a.o) {
          // The infield: a dirt diamond and its bases.
          const [px, py, hw, hh, ang] = a.o, r = Math.min(hw, hh) * 0.42;
          ctx.save(); ctx.translate(px, py); ctx.rotate(ang + Math.PI / 4);
          ctx.fillStyle = 'rgb(178,132,92)'; ctx.fillRect(-r, -r, 2 * r, 2 * r);
          ctx.fillStyle = 'rgb(96,152,76)'; ctx.fillRect(-r * .72, -r * .72, r * 1.44, r * 1.44);
          ctx.fillStyle = '#f2f0ea';
          const bs = 4 * Math.sqrt(SK);
          for (const [bx, by] of [[-r, -r], [r, -r], [r, r], [-r, r]]) ctx.fillRect(bx - bs, by - bs, 2 * bs, 2 * bs);
          ctx.restore();
        } else {
          ctx.strokeStyle = 'rgba(244,244,236,.8)'; ctx.lineWidth = 3; ctx.beginPath(); tracePoly(ctx, a.p); ctx.stroke();
        }
      }
    }
    // The river, walled in concrete.
    if (c.w) {
      ctx.beginPath();
      for (const id of c.w) { const w = A.water[id]; tracePoly(ctx, w.p); if (w.i) for (const r of w.i) tracePoly(ctx, r); }
      ctx.fillStyle = 'rgb(66,112,140)'; ctx.fill('evenodd');
      ctx.strokeStyle = 'rgb(150,148,138)'; ctx.lineWidth = 1.3 * UK; ctx.stroke();
      ctx.strokeStyle = 'rgba(40,66,84,.8)'; ctx.lineWidth = 0.4 * UK; ctx.stroke();
    }
    // The riverwalks along it.
    if (c.q && A.walks) { const ws = c.q.map((id) => A.walks[id]); drawWalks(ctx, ws, ws.length, 'rgb(186,178,162)'); }
    // Bridge decks over the water: concrete with dark parapets.
    if (c.d) for (const id of c.d) {
      const d = A.decks[id];
      ctx.beginPath();
      if (d.k === 3) { tracePoly(ctx, d.p); ctx.fillStyle = 'rgb(138,138,134)'; ctx.fill(); ctx.strokeStyle = 'rgb(58,58,62)'; ctx.lineWidth = 5; ctx.stroke(); }
      else { traceLine(ctx, d.p); ctx.strokeStyle = 'rgb(58,58,62)'; ctx.lineWidth = d.w + 0.8 * UK; ctx.stroke();
             ctx.strokeStyle = 'rgb(140,140,136)'; ctx.lineWidth = d.w; ctx.stroke(); }
    }
    // Roads: kerbs and sidewalks, then asphalt, then paint -- each pass over
    // every road, so junctions merge.
    // A tunnel is not on the surface.
    const roads = (c.r || []).filter((id) => (A.roads[id].ly | 0) >= 0);
    ctx.strokeStyle = rgb(pal.walk);
    for (const id of roads) {
      const r = A.roads[id], cls = A.roadClasses[r.c];
      if (FOOT.has(cls) || cls === 'aisle' || cls === 'driveway' || cls === 'alley' || cls === 'service') continue;
      ctx.lineWidth = r.w + 5 * UK; ctx.beginPath(); traceLine(ctx, r.p); ctx.stroke();
    }
    for (const id of roads) {
      const r = A.roads[id], cls = A.roadClasses[r.c];
      // A crossing is a zebra now, and a mapped sidewalk inside a street's band is that band.
      if (!FOOT.has(cls) || cls === 'crossing' || (absorbed && absorbed[id])) continue;
      ctx.strokeStyle = cls === 'steps' ? 'rgb(170,166,156)' : cls === 'track' ? 'rgb(150,136,110)' : 'rgb(196,192,180)';
      ctx.lineWidth = Math.max(12, r.w); ctx.beginPath(); traceLine(ctx, r.p); ctx.stroke();
    }
    ctx.strokeStyle = rgb(pal.road);
    for (const id of roads) {
      const r = A.roads[id], cls = A.roadClasses[r.c];
      if (FOOT.has(cls)) continue;
      ctx.lineWidth = r.w; ctx.beginPath(); traceLine(ctx, r.p); ctx.stroke();
    }
    // The paint as the road network lays it (prepNetwork): lines cut at the
    // junctions, double yellow down the arterials, and the canonical zebras --
    // the same paint the live pass draws, for the far zoom.
    ctx.strokeStyle = rgb(pal.mark); ctx.lineWidth = 3 * Math.sqrt(SK); ctx.setLineDash([22 * SK, 18 * SK]);
    ctx.beginPath();
    for (const id of roads) if (centres && centres[id] && centreMode[id] === 1) for (const pc of centres[id]) traceLine(ctx, pc);
    ctx.stroke(); ctx.setLineDash([]);
    ctx.lineWidth = .12 * UK; ctx.beginPath();
    for (const id of roads) if (centres && centres[id] && centreMode[id] === 2) for (const pc of centres[id]) traceLine(ctx, pc);
    ctx.stroke();
    if (zebraCells) {
      ctx.strokeStyle = 'rgba(238,238,230,.9)'; ctx.lineCap = 'butt'; ctx.setLineDash(ZEBRA_DASH);
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ci = cx - grid.cx0 + di, cj = cy - grid.cy0 + dj;
        if (ci < 0 || cj < 0 || ci >= grid.cols || cj >= grid.rows) continue;
        const z = zebraCells[cj * grid.cols + ci];
        if (z) for (let k = 0; k < z.length; k += 5) { ctx.lineWidth = z[k + 4]; ctx.beginPath(); ctx.moveTo(z[k], z[k + 1]); ctx.lineTo(z[k + 2], z[k + 3]); ctx.stroke(); }
      }
      ctx.setLineDash([]); ctx.lineCap = 'round';
    }
    drawStopBars(ctx, ox, oy, ox + W, oy + W);
    // Rails: ballast, sleepers, two rails.
    if (c.l) {
      for (const pass of [0, 1, 2, 3]) for (const id of c.l) {
        const r = A.rails[id];
        // Ballast, sleepers, and the two rails (1.9 m apart outside, 1.35 m in).
        if (pass === 0) { ctx.strokeStyle = r.k ? 'rgb(128,118,104)' : 'rgb(132,124,114)'; ctx.lineWidth = 4 * UK; }
        else if (pass === 1) { ctx.strokeStyle = 'rgb(86,70,56)'; ctx.lineWidth = 2.9 * UK; ctx.setLineDash([.55 * UK, .8 * UK]); }
        else if (pass === 2) { if (r.k) continue; ctx.strokeStyle = 'rgb(64,66,70)'; ctx.lineWidth = 1.9 * UK; ctx.setLineDash([]); }
        else { if (r.k) continue; ctx.strokeStyle = 'rgb(118,106,92)'; ctx.lineWidth = 1.35 * UK; }
        ctx.beginPath(); traceLine(ctx, r.p); ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    // A movable span's steel, over its road or its track.
    if (c.d) for (const id of c.d) if (A.decks[id].mv) drawMovableDeck(ctx, A.decks[id]);
    // Chain-link round the fenced lots (their posts are solid pieces).
    if (c.p) {
      ctx.strokeStyle = 'rgba(70,74,78,.9)'; ctx.lineWidth = 2.4 * Math.sqrt(SK); ctx.beginPath();
      for (const id of c.p) {
        const p = A.props[id];
        if (A.propKinds[p.k] !== 'fence') continue;
        const h = (p.l || 22) / 2, dx = Math.cos(p.a) * h, dy = Math.sin(p.a) * h;
        ctx.moveTo(p.x - dx, p.y - dy); ctx.lineTo(p.x + dx, p.y + dy);
      }
      ctx.stroke();
    }
    // A building's plinth: its footprint in a dark contact tone, so no light
    // ground shows at the foot of a wall the lean leaves open.
    if (c.b) {
      ctx.beginPath();
      for (const id of c.b) { const b = shells[id]; if (b.roof !== 'canopy') tracePoly(ctx, b.poly); }
      ctx.fillStyle = 'rgb(70,70,72)'; ctx.fill();
    }
    ctx.restore();
  }

  // ---- Live ground -------------------------------------------------------------------
  // The chunk bake above is 3.125 world units a texel, and at the game's zoom on
  // a phone each texel lands on about four screen pixels: every kerb and stripe
  // comes out soft, and every surface is one flat colour. So while the district
  // is in view its ground is drawn again each frame, over the bake, straight
  // from the asset's vectors -- crisp at screen resolution -- with every surface
  // filled from a world-anchored texture tile (asphalt aggregate, concrete,
  // grass, gravel, pavers, dirt, water) and the wear laid once at load
  // (patches, cracks, manholes, drains, oil, bald lawn). The bake stays
  // underneath: the fallback (?cityground=0), and what the far zoom shows.
  const R_STREET = 0, R_LANE = 1, R_FOOT = 2, R_CROSS = 3;
  const M_STREET = 1 << R_STREET, M_PAVED = (1 << R_STREET) | (1 << R_LANE);
  const LANES = new Set(['aisle', 'driveway', 'alley', 'service']);
  const LAWNS = new Set(['park', 'grass', 'school', 'residential', 'cemetery']);
  const TAU = Math.PI * 2, NO_DASH = [];
  const KERB = 'rgb(192,192,186)', GUTTER = 'rgba(44,44,48,.6)', JOINT = 'rgba(66,66,70,.22)';
  let gsA = null, gsR = null, gsW = null, gsD = null, gsL = null, gsB = null, gFrame = 0;
  let glA = null, glR = null, glW = null, glD = null, glL = null, glB = null, glC = null;
  let gnA = 0, gnR = 0, gnW = 0, gnD = 0, gnL = 0, gnB = 0, gnC = 0;
  let rKind = null, rGroup = null, rFoot = null, rMarked = null, rWidths = [], edgeLines = null, edgeYellow = null, railLines = null;
  let areaLines = null, areaBands = null, areaInfield = null, fenceKind = -1;
  let rBox = null, aBox = null, wBox = null, dBox = null, lBox = null;
  const LR = [0, 0, 0, 0];
  let cellDecals = null, groundTiles = null, groundFill = null, groundOriented = false;
  let JOINT_DASH = NO_DASH, ZEBRA_DASH = NO_DASH, SLEEPER_DASH = NO_DASH, STEP_DASH = NO_DASH, CENTRE_DASH = NO_DASH, LANE_DASH = NO_DASH;

  function districtPal() {
    return typeof BIOMES !== 'undefined' && BIOMES[1] ? BIOMES[1].pal : { road: [78, 81, 86], walk: [162, 166, 172], mark: [226, 208, 126] };
  }
  function segDistance(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    let t = l > 0 ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }
  function lineDistance(p, x, y) {
    let d = Infinity;
    for (let i = 0; i + 3 < p.length; i += 2) d = Math.min(d, segDistance(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]));
    return d;
  }
  function lineLength(p) {
    let s = 0;
    for (let i = 2; i < p.length; i += 2) s += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
    return s;
  }
  // The point and heading at arc length s along a polyline, into out[0..3].
  function along(p, s, out) {
    for (let i = 2; i < p.length; i += 2) {
      const dx = p[i] - p[i - 2], dy = p[i + 1] - p[i - 1], l = Math.hypot(dx, dy);
      if (s <= l || i + 2 >= p.length) {
        const t = l > 0 ? Math.min(1, s / l) : 0;
        out[0] = p[i - 2] + dx * t; out[1] = p[i - 1] + dy * t; out[2] = l > 0 ? dx / l : 1; out[3] = l > 0 ? dy / l : 0;
        return out;
      }
      s -= l;
    }
    out[0] = p[0]; out[1] = p[1]; out[2] = 1; out[3] = 0;
    return out;
  }
  // A polyline moved sideways by d (left of travel when d > 0), mitred, with
  // the mitre capped so a sharp bend cannot throw the line across the street.
  function offsetLine(p, d) {
    const n = p.length / 2, out = new Float64Array(p.length);
    for (let i = 0; i < n; i++) {
      let nx = 0, ny = 0, k = 0, lx = 0, ly = 0;
      if (i > 0) { const dx = p[i * 2] - p[i * 2 - 2], dy = p[i * 2 + 1] - p[i * 2 - 1], l = Math.hypot(dx, dy) || 1; nx -= dy / l; ny += dx / l; k++; lx = -dy / l; ly = dx / l; }
      if (i < n - 1) { const dx = p[i * 2 + 2] - p[i * 2], dy = p[i * 2 + 3] - p[i * 2 + 1], l = Math.hypot(dx, dy) || 1; nx -= dy / l; ny += dx / l; k++; lx = -dy / l; ly = dx / l; }
      const m = Math.hypot(nx, ny) || 1;
      nx /= m; ny /= m;
      const scale = k === 2 ? d / Math.max(0.5, nx * lx + ny * ly) : d;
      out[i * 2] = p[i * 2] + nx * scale; out[i * 2 + 1] = p[i * 2 + 1] + ny * scale;
    }
    return out;
  }
  // Lines of direction (ax, ay), stepped along (nx, ny) from v0 to v1 about
  // (cx, cy), each cut to the polygon once here (crossings paired even-odd).
  function polyHatch(poly, cx, cy, ax, ay, nx, ny, v0, v1, step, out) {
    const ts = [], n2 = poly.length, base = nx * cx + ny * cy;
    for (let v = v0; v <= v1; v += step) {
      const d = base + v;
      ts.length = 0;
      for (let i = 0, j = n2 - 2; i < n2; j = i, i += 2) {
        const f1 = nx * poly[j] + ny * poly[j + 1] - d, f2 = nx * poly[i] + ny * poly[i + 1] - d;
        if ((f1 > 0) === (f2 > 0)) continue;
        const k = f1 / (f1 - f2), x = poly[j] + (poly[i] - poly[j]) * k, y = poly[j + 1] + (poly[i + 1] - poly[j + 1]) * k;
        ts.push((x - cx) * ax + (y - cy) * ay);
      }
      ts.sort((a, b) => a - b);
      const px = cx + v * nx, py = cy + v * ny;
      for (let k = 0; k + 1 < ts.length; k += 2) out.push(px + ts[k] * ax, py + ts[k] * ay, px + ts[k + 1] * ax, py + ts[k + 1] * ay);
    }
    return out;
  }
  // The polygon's part on one side of a line (Sutherland-Hodgman, one plane).
  function clipHalf(poly, nx, ny, d, sign) {
    const out = [], n2 = poly.length;
    for (let i = 0, j = n2 - 2; i < n2; j = i, i += 2) {
      const fj = (nx * poly[j] + ny * poly[j + 1] - d) * sign, fi = (nx * poly[i] + ny * poly[i + 1] - d) * sign;
      if (fi >= 0) {
        if (fj < 0) { const k = fj / (fj - fi); out.push(poly[j] + (poly[i] - poly[j]) * k, poly[j + 1] + (poly[i + 1] - poly[j + 1]) * k); }
        out.push(poly[i], poly[i + 1]);
      } else if (fj >= 0) { const k = fj / (fj - fi); out.push(poly[j] + (poly[i] - poly[j]) * k, poly[j + 1] + (poly[i + 1] - poly[j + 1]) * k); }
    }
    return out;
  }
  // Alternate mowing bands across a pitch, each its own polygon.
  function polyBands(poly, o, width) {
    const c = Math.cos(o[4]), s = Math.sin(o[4]), base = c * o[0] + s * o[1], out = [];
    for (let v = -o[2]; v < o[2]; v += 2 * width) {
      const q = clipHalf(clipHalf(poly, c, s, base + v, 1), c, s, base + v + width, -1);
      if (q.length >= 6) out.push(new Float64Array(q));
    }
    return out.length ? out : null;
  }
  // Does the segment pass through the open rectangle? (Liang-Barsky.)
  function segHitsRect(x0, y0, x1, y1, L, T, R, B) {
    if (Math.max(x0, x1) <= L || Math.min(x0, x1) >= R || Math.max(y0, y1) <= T || Math.min(y0, y1) >= B) return false;
    let t0 = 0, t1 = 1;
    const dx = x1 - x0, dy = y1 - y0;
    if (dx === 0) { if (x0 <= L || x0 >= R) return false; }
    else {
      let a = (L - x0) / dx, b = (R - x0) / dx;
      if (a > b) { const t = a; a = b; b = t; }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 >= t1) return false;
    }
    if (dy === 0) { if (y0 <= T || y0 >= B) return false; }
    else {
      let a = (T - y0) / dy, b = (B - y0) / dy;
      if (a > b) { const t = a; a = b; b = t; }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 >= t1) return false;
    }
    return true;
  }
  // Whether a simple polygon holds the whole rectangle: its four corners are
  // inside and no edge of the polygon passes through it.
  function coversRect(p, L, T, R, B) {
    if (!inRing(p, L, T) || !inRing(p, R, T) || !inRing(p, R, B) || !inRing(p, L, B)) return false;
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if (segHitsRect(p[j], p[j + 1], p[i], p[i + 1], L, T, R, B)) return false;
    return true;
  }
  // A square of half-side r about (x, y), turned by (c, s), as a closed subpath.
  function traceSquare(ctx, x, y, r, c, s) {
    ctx.moveTo(x + (-r * c + r * s), y + (-r * s - r * c)); ctx.lineTo(x + (r * c + r * s), y + (r * s - r * c));
    ctx.lineTo(x + (r * c - r * s), y + (r * s + r * c)); ctx.lineTo(x + (-r * c - r * s), y + (-r * s + r * c)); ctx.closePath();
  }
  function sortIds(list, n) {
    for (let i = 1; i < n; i++) { const v = list[i]; let j = i - 1; while (j >= 0 && list[j] > v) { list[j + 1] = list[j]; j--; } list[j + 1] = v; }
  }

  function prepGround() {
    const nA = A.areas.length, nR = A.roads.length, nW = A.water.length, nD = A.decks.length, nL = A.rails.length;
    gsA = new Int32Array(nA); glA = new Int32Array(nA); gsR = new Int32Array(nR); glR = new Int32Array(nR);
    gsW = new Int32Array(nW); glW = new Int32Array(nW); gsD = new Int32Array(nD); glD = new Int32Array(nD);
    gsL = new Int32Array(nL); glL = new Int32Array(nL); gsB = new Int32Array(shells.length); glB = new Int32Array(shells.length);
    glC = new Int32Array(grid.cols * grid.rows); gFrame = 0;
    JOINT_DASH = [.07 * UK, 1.43 * UK]; ZEBRA_DASH = [.55 * UK, .55 * UK]; SLEEPER_DASH = [.26 * UK, .34 * UK];
    STEP_DASH = [.05 * UK, .28 * UK]; CENTRE_DASH = [22 * SK, 18 * SK]; LANE_DASH = [3 * UK, 9 * UK];
    fenceKind = A.propKinds.indexOf('fence');
    // World boxes, so a pass skips whatever its cells hold off the screen.
    const box = (p, pad, out, k) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let q = 0; q < p.length; q += 2) { x0 = Math.min(x0, p[q]); x1 = Math.max(x1, p[q]); y0 = Math.min(y0, p[q + 1]); y1 = Math.max(y1, p[q + 1]); }
      out[k] = x0 - pad; out[k + 1] = y0 - pad; out[k + 2] = x1 + pad; out[k + 3] = y1 + pad;
    };
    rBox = new Float32Array(nR * 4); aBox = new Float32Array(nA * 4); wBox = new Float32Array(nW * 4);
    dBox = new Float32Array(nD * 4); lBox = new Float32Array(nL * 4);
    for (let i = 0; i < nR; i++) box(A.roads[i].p, A.roads[i].w / 2 + 3.5 * UK, rBox, i * 4);
    for (let i = 0; i < nA; i++) box(A.areas[i].p, 4, aBox, i * 4);
    for (let i = 0; i < nW; i++) box(A.water[i].p, UK, wBox, i * 4);
    for (let i = 0; i < nD; i++) box(A.decks[i].p, (A.decks[i].w || 0) / 2 + UK, dBox, i * 4);
    for (let i = 0; i < nL; i++) box(A.rails[i].p, 2.5 * UK, lBox, i * 4);
    // Road kinds, and widths in groups so each pass strokes a group at once.
    rKind = new Uint8Array(nR); rGroup = new Uint8Array(nR); rFoot = new Uint8Array(nR); rMarked = new Uint8Array(nR);
    const ws = [];
    for (let i = 0; i < nR; i++) {
      const r = A.roads[i], cls = A.roadClasses[r.c];
      rKind[i] = cls === 'crossing' ? R_CROSS : FOOT.has(cls) ? R_FOOT : LANES.has(cls) ? R_LANE : R_STREET;
      rFoot[i] = cls === 'steps' ? 2 : cls === 'track' ? 3 : cls === 'sidewalk' || cls === 'footway' || cls === 'pedestrian' ? 1 : 0;
      rMarked[i] = rKind[i] === R_STREET && MARKED.has(cls) && r.w >= 10.5 * UK ? 1 : 0;
      if (rKind[i] <= R_LANE && ws.indexOf(r.w) < 0) ws.push(r.w);
    }
    ws.sort((a, b) => a - b); rWidths = ws;
    edgeLines = new Array(nR).fill(null); edgeYellow = new Array(nR).fill(null);
    for (let i = 0; i < nR; i++) {
      if (rKind[i] <= R_LANE) rGroup[i] = ws.indexOf(A.roads[i].w);
    }
    // The two rails of every working track, standard gauge.
    railLines = new Array(nL).fill(null);
    for (let i = 0; i < nL; i++) { const r = A.rails[i]; if (!r.k) railLines[i] = [offsetLine(r.p, .7175 * UK), offsetLine(r.p, -.7175 * UK)]; }
    // Stall lines, slab joints and mowing bands, cut to their lots once.
    areaLines = new Array(nA).fill(null); areaBands = new Array(nA).fill(null); areaInfield = new Uint8Array(nA);
    for (let i = 0; i < nA; i++) {
      const a = A.areas[i], kind = A.areaKinds[a.k], o = a.o;
      if (!o) continue;
      const c = Math.cos(o[4]), s = Math.sin(o[4]);
      if (kind === 'parking') {
        const segs = [];
        if (a.t !== 2) polyHatch(a.p, o[0], o[1], -s, c, c, s, -o[2], o[2], Math.max(62, 2.6 * UK), segs);
        else { const st = 46 * SK * .6; polyHatch(a.p, o[0], o[1], -s, c, c, s, -o[2], o[2], st, segs); polyHatch(a.p, o[0], o[1], c, s, -s, c, -o[3], o[3], st, segs); }
        if (segs.length) areaLines[i] = { segs: new Float64Array(segs), style: a.t !== 2 ? 'rgba(232,228,214,.75)' : 'rgba(120,110,96,.45)',
          width: a.t !== 2 ? 2.2 * Math.sqrt(SK) : 1.6 * Math.sqrt(SK) };
      } else if (kind === 'platform') {
        const segs = [], st = 40 * Math.max(1, SK * .6);
        polyHatch(a.p, o[0], o[1], -s, c, c, s, -o[2], o[2], st, segs); polyHatch(a.p, o[0], o[1], c, s, -s, c, -o[3], o[3], st, segs);
        if (segs.length) areaLines[i] = { segs: new Float64Array(segs), style: 'rgba(120,112,100,.35)', width: 1.4 * Math.sqrt(SK) };
      } else if (kind === 'pitch' || kind === 'stadium') {
        areaInfield[i] = a.sp && /baseball|softball/.test(a.sp) ? 1 : 0;
        areaBands[i] = polyBands(a.p, o, 4.5 * UK);
      }
    }
    prepNetwork();
    cellDecals = DETAIL ? layDecals() : null;
    groundTiles = makeGroundTiles();
    groundFill = null;
  }

  // ---- The road network: junctions, cut markings, crosswalks -----------------------------
  // Paint belongs on the carriageway between junctions, and a crosswalk goes
  // square across a street, kerb to kerb, just outside the junction box. The
  // map does not say that: its centre lines are whole ways that run straight
  // through every junction, and its crossings are footway lines drawn kerb to
  // kerb, across the corners, or twice. So the paint is laid out here, once,
  // from the geometry: every line is cut where it enters another street's
  // carriageway, and every mapped crossing becomes one canonical zebra.
  let rLayer = null, nbr = null, joints = null, centres = null, centreMode = null, laneLines = null, rParkway = null;
  const PARKWAY = new Set(['residential', 'unclassified', 'living_street']);
  let absorbed = null, zebraCells = null, netStats = null;
  function cumLengths(p) {
    const n = p.length / 2, c = new Float64Array(n);
    for (let i = 1; i < n; i++) c[i] = c[i - 1] + Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]);
    return c;
  }
  // The point at arc length s, into out[0..1], given the cumulative lengths.
  function pointAtCum(p, cum, s, out) {
    const n = cum.length;
    let i = 1;
    while (i < n - 1 && cum[i] < s) i++;
    const l = cum[i] - cum[i - 1], t = l > 0 ? Math.max(0, Math.min(1, (s - cum[i - 1]) / l)) : 0;
    out[0] = p[i * 2 - 2] + (p[i * 2] - p[i * 2 - 2]) * t; out[1] = p[i * 2 - 1] + (p[i * 2 + 1] - p[i * 2 - 1]) * t;
    return out;
  }
  // The polyline between arc lengths s0 and s1.
  function cutLine(p, cum, s0, s1) {
    const out = [], P = [0, 0], n = cum.length;
    pointAtCum(p, cum, s0, P); out.push(P[0], P[1]);
    for (let i = 1; i < n - 1; i++) if (cum[i] > s0 && cum[i] < s1) out.push(p[i * 2], p[i * 2 + 1]);
    pointAtCum(p, cum, s1, P); out.push(P[0], P[1]);
    return new Float64Array(out);
  }
  // Is (x, y) inside the carriageway (+margin) of a street in `list` other than `self`?
  function inOtherStreet(list, self, x, y, margin) {
    for (let q = 0; q < list.length; q++) {
      const id = list[q];
      if (id === self) continue;
      const k = id * 4;
      if (x < rBox[k] || x > rBox[k + 2] || y < rBox[k + 1] || y > rBox[k + 3]) continue;
      if (lineDistance(A.roads[id].p, x, y) < A.roads[id].w / 2 + margin) return true;
    }
    return false;
  }
  // The stretches of p that stay out of every other street's carriageway.
  function openPieces(p, list, self, margin, step) {
    const cum = cumLengths(p), L = cum[cum.length - 1], out = [], P = [0, 0];
    if (!(L > 0)) return out;
    let start = -1;
    for (let s = 0; ; s += step) {
      const ss = Math.min(s, L);
      pointAtCum(p, cum, ss, P);
      const blocked = inOtherStreet(list, self, P[0], P[1], margin);
      if (!blocked && start < 0) start = ss;
      if ((blocked || ss >= L) && start >= 0) {
        const end = blocked ? Math.max(start, ss - step * .5) : ss;
        if (end - start >= step) out.push(cutLine(p, cum, start, end));
        start = -1;
      }
      if (ss >= L) break;
    }
    return out;
  }
  function prepNetwork() {
    const nR = A.roads.length, P = [0, 0];
    rLayer = new Int8Array(nR);
    for (let i = 0; i < nR; i++) rLayer[i] = Math.max(-1, Math.min(1, A.roads[i].ly | 0));
    // Each road's neighbours: the same-layer streets whose boxes meet its own.
    nbr = new Array(nR);
    const seen = new Int32Array(nR).fill(-1);
    for (let i = 0; i < nR; i++) {
      const k = i * 4, list = [];
      const c0 = Math.max(0, Math.floor(rBox[k] / A.chunk) - grid.cx0), c1 = Math.min(grid.cols - 1, Math.floor(rBox[k + 2] / A.chunk) - grid.cx0);
      const r0 = Math.max(0, Math.floor(rBox[k + 1] / A.chunk) - grid.cy0), r1 = Math.min(grid.rows - 1, Math.floor(rBox[k + 3] / A.chunk) - grid.cy0);
      for (let cj = r0; cj <= r1; cj++) for (let ci = c0; ci <= c1; ci++) {
        const c = cells[cj * grid.cols + ci];
        if (!c || !c.r) continue;
        for (let q = 0; q < c.r.length; q++) {
          const j = c.r[q];
          if (j === i || seen[j] === i || rKind[j] !== R_STREET || rLayer[j] !== rLayer[i]) continue;
          seen[j] = i;
          const m = j * 4;
          if (rBox[m] > rBox[k + 2] || rBox[m + 2] < rBox[k] || rBox[m + 1] > rBox[k + 3] || rBox[m + 3] < rBox[k + 1]) continue;
          list.push(j);
        }
      }
      nbr[i] = Int32Array.from(list);
    }
    joints = new Array(nR).fill(null); centres = new Array(nR).fill(null); laneLines = new Array(nR).fill(null);
    rParkway = new Uint8Array(nR);
    for (let i = 0; i < nR; i++) rParkway[i] = rKind[i] === R_STREET && PARKWAY.has(A.roadClasses[A.roads[i].c]) ? 1 : 0;
    centreMode = new Uint8Array(nR); absorbed = new Uint8Array(nR);
    netStats = { zebras: 0, crossingsDropped: 0, absorbedFootways: 0, centrePieces: 0, edgePieces: 0, oneWay: 0 };
    const step = .9 * UK;
    for (let i = 0; i < nR; i++) {
      const r = A.roads[i];
      if (rKind[i] !== R_STREET || rLayer[i] < 0) continue;
      // Slab joints stop short of a junction's corner, where two sidewalks meet.
      joints[i] = openPieces(r.p, nbr[i], i, 3 * UK, 1.5 * UK);
      if (!rMarked[i]) continue;
      // A one-way street has no centre line: white dashes between its lanes,
      // a white edge line on the right and, as American one-ways have it, a
      // yellow one on the left.
      if (r.ow) {
        const lanes = Math.max(1, Math.min(4, Math.round(r.w / (3.4 * UK)))), d = r.w / 2 - .5 * UK, left = r.ow > 0 ? -d : d;
        let pcs = [];
        for (let k = 1; k < lanes; k++) pcs = pcs.concat(openPieces(offsetLine(r.p, -r.w / 2 + r.w * k / lanes), nbr[i], i, 1.2 * UK, step));
        laneLines[i] = pcs.length ? pcs : null;
        edgeYellow[i] = openPieces(offsetLine(r.p, left), nbr[i], i, .4 * UK, step);
        edgeLines[i] = openPieces(offsetLine(r.p, -left), nbr[i], i, .4 * UK, step);
        netStats.edgePieces += edgeLines[i].length + edgeYellow[i].length; netStats.oneWay++;
        continue;
      }
      // An arterial (14 m and over) gets a double yellow line and white lane
      // dashes; a two-lane street a broken yellow centre line.
      if (r.w >= 14 * UK) {
        centreMode[i] = 2;
        centres[i] = openPieces(offsetLine(r.p, .14 * UK), nbr[i], i, 1.2 * UK, step)
          .concat(openPieces(offsetLine(r.p, -.14 * UK), nbr[i], i, 1.2 * UK, step));
        laneLines[i] = openPieces(offsetLine(r.p, r.w / 4), nbr[i], i, 1.2 * UK, step)
          .concat(openPieces(offsetLine(r.p, -r.w / 4), nbr[i], i, 1.2 * UK, step));
      } else {
        centreMode[i] = 1;
        centres[i] = openPieces(r.p, nbr[i], i, 1.2 * UK, step);
      }
      const d = r.w / 2 - .5 * UK;
      edgeLines[i] = openPieces(offsetLine(r.p, d), nbr[i], i, .4 * UK, step).concat(openPieces(offsetLine(r.p, -d), nbr[i], i, .4 * UK, step));
      netStats.centrePieces += centres[i].length; netStats.edgePieces += edgeLines[i].length;
    }
    // A mapped sidewalk lying inside a street's own sidewalk band is that band:
    // drawing it again only lays a second strip, off by a metre, over the first.
    for (let i = 0; i < nR; i++) {
      if (rKind[i] !== R_FOOT || rFoot[i] !== 1) continue;
      const p = A.roads[i].p, cum = cumLengths(p), L = cum[cum.length - 1];
      if (!(L > 0)) continue;
      let inside = 0, total = 0;
      for (let s = 0; s <= L; s += UK) {
        pointAtCum(p, cum, s, P); total++;
        const list = nbr[i];
        for (let q = 0; q < list.length; q++) {
          const j = list[q], rj = A.roads[j];
          if (lineDistance(rj.p, P[0], P[1]) < rj.w / 2 + 2.5 * UK + .8 * UK) { inside++; break; }
        }
      }
      if (inside >= total * .6) { absorbed[i] = 1; netStats.absorbedFootways++; }
    }
    zebraCells = layCrosswalks();
  }
  // One zebra for each place a mapped crossing crosses a street: square to the
  // street, kerb to kerb, outside any junction box, and only once.
  function layCrosswalks() {
    const N = grid.cols * grid.rows, Z = new Array(N).fill(null), placed = [];
    for (let i = 0; i < A.roads.length; i++) {
      if (rKind[i] !== R_CROSS || rLayer[i] < 0) continue;
      const c = A.roads[i], p = c.p, width = Math.max(2.4 * UK, Math.min(4 * UK, c.w || 3 * UK));
      let hit = false;
      for (let a = 0; a + 3 < p.length; a += 2) {
        const ax = p[a], ay = p[a + 1], bx = p[a + 2], by = p[a + 3], dx = bx - ax, dy = by - ay, dl = Math.hypot(dx, dy);
        if (!(dl > 0)) continue;
        for (let q = 0; q < nbr[i].length; q++) {
          const j = nbr[i][q], rj = A.roads[j], s = rj.p;
          for (let b = 0; b + 3 < s.length; b += 2) {
            const cx = s[b], cy = s[b + 1], ex = s[b + 2] - cx, ey = s[b + 3] - cy, den = dx * ey - dy * ex;
            if (Math.abs(den) < 1e-9) continue;
            const t = ((cx - ax) * ey - (cy - ay) * ex) / den, u = ((cx - ax) * dy - (cy - ay) * dx) / den;
            if (t < 0 || t > 1 || u < 0 || u > 1) continue;
            const el = Math.hypot(ex, ey), ux = ex / el, uy = ey / el;
            hit = true;
            // Mapped along the street rather than across it: not a crosswalk.
            if (Math.abs((dx * ux + dy * uy) / dl) > .6) { netStats.crossingsDropped++; continue; }
            const px = ax + dx * t, py = ay + dy * t;
            // In another street's carriageway: the middle of a junction.
            if (inOtherStreet(nbr[j], j, px, py, 0)) { netStats.crossingsDropped++; continue; }
            let dup = false;
            for (let k = 0; k < placed.length; k += 3) if (placed[k] === j && Math.hypot(placed[k + 1] - px, placed[k + 2] - py) < 3.5 * UK) { dup = true; break; }
            if (dup) { netStats.crossingsDropped++; continue; }
            placed.push(j, px, py);
            const half = rj.w / 2 - .35 * UK, nx = -uy, ny = ux;
            const ci = Math.floor(px / A.chunk) - grid.cx0, cj = Math.floor(py / A.chunk) - grid.cy0;
            if (ci < 0 || cj < 0 || ci >= grid.cols || cj >= grid.rows) continue;
            const key = cj * grid.cols + ci;
            (Z[key] || (Z[key] = [])).push(px - nx * half, py - ny * half, px + nx * half, py + ny * half, width);
            netStats.zebras++;
          }
        }
      }
      if (!hit) netStats.crossingsDropped++;
    }
    for (let k = 0; k < N; k++) if (Z[k]) Z[k] = new Float64Array(Z[k]);
    return Z;
  }

  // ---- Wear: laid once, bucketed by chunk ----------------------------------------------
  function layDecals() {
    const N = grid.cols * grid.rows, D = new Array(N).fill(null), Q = [0, 0, 0, 0];
    const bucket = (x, y) => {
      const i = Math.floor(x / A.chunk) - grid.cx0, j = Math.floor(y / A.chunk) - grid.cy0;
      if (i < 0 || j < 0 || i >= grid.cols || j >= grid.rows) return null;
      const k = j * grid.cols + i;
      return D[k] || (D[k] = { mh: [], dr: [], pa: [], cr: [], st: [], la: [] });
    };
    // Is (x, y) on, or at the kerb of, another paved road than `self`?
    const onOtherRoad = (self, x, y) => {
      const c = cellAt(Math.floor(x / A.chunk), Math.floor(y / A.chunk));
      if (!c || !c.r) return false;
      for (let q = 0; q < c.r.length; q++) {
        const id = c.r[q];
        if (id === self || rKind[id] > R_LANE) continue;
        if (lineDistance(A.roads[id].p, x, y) < A.roads[id].w / 2 + .6 * UK) return true;
      }
      return false;
    };
    for (let i = 0; i < A.roads.length; i++) {
      const r = A.roads[i], kind = rKind[i];
      if (kind > R_LANE || r.br || rLayer[i] !== 0) continue;
      const p = r.p, hw = r.w / 2, total = lineLength(p);
      if (total < 4 * UK) continue;
      // Manholes down the lanes, every 45 m or so (70 m on service lanes).
      const mh = (kind === R_STREET ? 45 : 70) * UK;
      for (let s = mh * (.25 + .5 * hash(i, 601)), k = 0; s < total - UK; s += mh * (.75 + .5 * hash(i, 602 + k)), k++) {
        along(p, s, Q);
        const lat = r.w >= 8 * UK ? (hash(i, 650 + k) < .5 ? -1 : 1) * r.w * .25 : 0;
        const x = Q[0] - Q[3] * lat, y = Q[1] + Q[2] * lat, b = bucket(x, y);
        if (b) b.mh.push(x, y, .36 * UK);
      }
      // Storm drains at the kerb, both sides in turn, clear of the junctions.
      if (kind === R_STREET) {
        const dr = 38 * UK;
        for (let s = dr * (.2 + .6 * hash(i, 701)), k = 0; s < total - 2 * UK; s += dr * (.8 + .4 * hash(i, 702 + k)), k++) {
          along(p, s, Q);
          const lat = (k & 1 ? 1 : -1) * (hw - .38 * UK), x = Q[0] - Q[3] * lat, y = Q[1] + Q[2] * lat;
          if (onOtherRoad(i, x, y)) continue;
          const b = bucket(x, y);
          if (b) b.dr.push(x, y, Q[2], Q[3]);
        }
      }
      // Patches: fresh tar (dark) or worn seal (light), each an uneven hexagon.
      const pa = 55 * UK;
      for (let s = pa * hash(i, 801), k = 0; s < total; s += pa * (.6 + .8 * hash(i, 802 + k)), k++) {
        if (hash(i, 850 + k) > .6) continue;
        along(p, s, Q);
        const L = (.8 + 1.8 * hash(i, 900 + k)) * UK, W = Math.min(hw - .4 * UK, (.5 + 1.1 * hash(i, 950 + k)) * UK);
        if (W < .3 * UK) continue;
        const lat = (hash(i, 1000 + k) * 2 - 1) * Math.max(0, hw - W - .3 * UK);
        const cx = Q[0] - Q[3] * lat, cy = Q[1] + Q[2] * lat, ux = Q[2], uy = Q[3], b = bucket(cx, cy);
        if (!b) continue;
        b.pa.push(hash(i, 1050 + k) < .62 ? 0 : 1);
        for (let q = 0; q < 6; q++) {
          const fu = q === 1 || q === 4 ? 0 : q === 0 || q === 5 ? -1 : 1, fv = q < 3 ? -1 : 1;
          const ju = (.75 + .35 * hash(i * 7 + q, 1100 + k)) * fu * L, jv = (.75 + .35 * hash(i * 7 + q, 1150 + k)) * fv * W * (fu ? 1 : 1.12);
          b.pa.push(cx + ux * ju - uy * jv, cy + uy * ju + ux * jv);
        }
      }
      // Cracks: across the road or along it, kept inside the carriageway.
      const cr = 30 * UK;
      for (let s = cr * hash(i, 1201), k = 0; s < total; s += cr * (.6 + .8 * hash(i, 1202 + k)), k++) {
        if (hash(i, 1250 + k) > .55) continue;
        along(p, s, Q);
        const ux = Q[2], uy = Q[3], across = hash(i, 1300 + k) < .5, lim = hw - .25 * UK;
        if (lim <= 0) continue;
        let lat = (hash(i, 1350 + k) * 2 - 1) * lim, x = Q[0] - uy * lat, y = Q[1] + ux * lat;
        let ang = Math.atan2(uy, ux) + (across ? Math.PI / 2 : 0) + (hash(i, 1400 + k) - .5) * .7;
        const step = (across ? Math.min(r.w * .8, (1.5 + 3 * hash(i, 1450 + k)) * UK) : (2 + 4 * hash(i, 1450 + k)) * UK) / 4;
        const b = bucket(x, y);
        if (!b) continue;
        b.cr.push(x, y);
        for (let q = 0; q < 4; q++) {
          ang += (hash(i * 5 + q, 1500 + k) - .5) * .9;
          x += Math.cos(ang) * step; y += Math.sin(ang) * step;
          lat = (x - Q[0]) * -uy + (y - Q[1]) * ux;
          if (Math.abs(lat) > lim) { const pull = Math.sign(lat) * lim - lat; x -= uy * pull; y += ux * pull; }
          b.cr.push(x, y);
        }
      }
    }
    // Oil under the parked cars, and bald patches in the lawns.
    for (let i = 0; i < A.areas.length; i++) {
      const a = A.areas[i], kind = A.areaKinds[a.k], lot = kind === 'parking' && a.t !== 2, lawn = LAWNS.has(kind);
      if (!lot && !lawn) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let q = 0; q < a.p.length; q += 2) { x0 = Math.min(x0, a.p[q]); x1 = Math.max(x1, a.p[q]); y0 = Math.min(y0, a.p[q + 1]); y1 = Math.max(y1, a.p[q + 1]); }
      const m2 = Math.abs(ringArea(a.p)) / (UK * UK), want = lot ? Math.min(80, Math.floor(m2 / 45)) : Math.min(30, Math.floor(m2 / 700));
      for (let k = 0, got = 0; k < want * 3 && got < want; k++) {
        const x = x0 + (x1 - x0) * hash(i, 2000 + k), y = y0 + (y1 - y0) * hash(i, 2100 + k);
        if (!inRing(a.p, x, y)) continue;
        const b = bucket(x, y);
        if (!b) continue;
        got++;
        if (lot) b.st.push(x, y, (.35 + .6 * hash(i, 2300 + k)) * UK, (.25 + .4 * hash(i, 2400 + k)) * UK, (a.o ? a.o[4] : 0) + (hash(i, 2200 + k) - .5) * .6);
        else b.la.push(x, y, (.8 + 1.6 * hash(i, 2300 + k)) * UK, (.6 + 1.0 * hash(i, 2400 + k)) * UK, hash(i, 2200 + k) * Math.PI);
      }
    }
    for (let k = 0; k < N; k++) {
      const b = D[k];
      if (!b) continue;
      for (const key of ['mh', 'dr', 'pa', 'cr', 'st', 'la']) b[key] = b[key].length ? new Float64Array(b[key]) : null;
    }
    return D;
  }

  // ---- Texture tiles ---------------------------------------------------------------------
  // One small canvas per surface, painted once from a seeded generator. A tile
  // texel is a world unit, so a 256 tile repeats every 12.8 m at 20 units a
  // metre; everything that crosses a tile edge is drawn again on the far side,
  // so the repeat has no seam.
  function mulberry(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const c255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const mix = (c, k, t) => t ? [c255(c[0] * k + t[0]), c255(c[1] * k + t[1]), c255(c[2] * k + t[2])] : [c255(c[0] * k), c255(c[1] * k), c255(c[2] * k)];
  function blotch(q, n, R, count, r0, r1, base, a0, a1) {
    for (let i = 0; i < count; i++) {
      const x = R() * n, y = R() * n, r = r0 + (r1 - r0) * R(), c = mix(base, R() < .5 ? 1.12 : .88), a = a0 + (a1 - a0) * R();
      for (let ox = -n; ox <= n; ox += n) for (let oy = -n; oy <= n; oy += n) {
        const px = x + ox, py = y + oy;
        if (px + r < 0 || py + r < 0 || px - r > n || py - r > n) continue;
        const g = q.createRadialGradient(px, py, 0, px, py, r);
        g.addColorStop(0, rgb(c, a)); g.addColorStop(1, rgb(c, 0));
        q.fillStyle = g; q.fillRect(px - r, py - r, 2 * r, 2 * r);
      }
    }
  }
  function speck(q, n, R, count, col, alpha, s0, s1) {
    q.globalAlpha = alpha; q.fillStyle = rgb(col); q.beginPath();
    for (let i = 0; i < count; i++) {
      const s = s0 + Math.floor((s1 - s0 + 1) * R()), x = Math.floor(R() * n), y = Math.floor(R() * n);
      q.rect(x, y, s, s);
      if (x + s > n) q.rect(x - n, y, s, s);
      if (y + s > n) q.rect(x, y - n, s, s);
      if (x + s > n && y + s > n) q.rect(x - n, y - n, s, s);
    }
    q.fill(); q.globalAlpha = 1;
  }
  function strokes(q, n, R, count, col, alpha, l0, l1, ang0, spread) {
    q.globalAlpha = alpha; q.strokeStyle = rgb(col); q.lineWidth = 1; q.lineCap = 'round'; q.beginPath();
    for (let i = 0; i < count; i++) {
      const x = R() * n, y = R() * n, a = ang0 + (R() - .5) * spread, l = l0 + (l1 - l0) * R();
      const x2 = x + Math.cos(a) * l, y2 = y + Math.sin(a) * l;
      for (let ox = -n; ox <= n; ox += n) for (let oy = -n; oy <= n; oy += n) {
        if (Math.max(x, x2) + ox < 0 || Math.min(x, x2) + ox > n || Math.max(y, y2) + oy < 0 || Math.min(y, y2) + oy > n) continue;
        q.moveTo(x + ox, y + oy); q.lineTo(x2 + ox, y2 + oy);
      }
    }
    q.stroke(); q.globalAlpha = 1;
  }
  const TILE_PAINT = {
    asphalt(q, n, R, c) {
      q.fillStyle = rgb(c); q.fillRect(0, 0, n, n);
      blotch(q, n, R, 18, 12, 44, c, .07, .14);
      speck(q, n, R, n * n / 16, mix(c, 1.30), .45, 1, 1);
      speck(q, n, R, n * n / 18, mix(c, .70), .50, 1, 1);
      speck(q, n, R, n * n / 300, mix(c, 1.45), .40, 2, 2);
    },
    concrete(q, n, R, c) {
      q.fillStyle = rgb(c); q.fillRect(0, 0, n, n);
      blotch(q, n, R, 10, 10, 36, c, .05, .10);
      speck(q, n, R, n * n / 12, mix(c, 1.10), .35, 1, 1);
      speck(q, n, R, n * n / 12, mix(c, .88), .35, 1, 1);
      speck(q, n, R, n * n / 500, mix(c, .66), .45, 1, 2);
    },
    grass(q, n, R, c) {
      q.fillStyle = rgb(c); q.fillRect(0, 0, n, n);
      blotch(q, n, R, 24, 14, 56, c, .12, .24);
      strokes(q, n, R, n * n / 34, mix(c, .76), .55, 1.5, 3.5, 0, TAU);
      strokes(q, n, R, n * n / 40, mix(c, 1.14, [6, 8, 0]), .5, 1.5, 3, 0, TAU);
      speck(q, n, R, n * n / 160, mix(c, 1.32, [10, 12, 0]), .45, 1, 1);
    },
    lawn(q, n, R, c) {
      TILE_PAINT.grass(q, n, R, c);
      speck(q, n, R, n * n / 2600, [236, 232, 214], .8, 1, 2);
      speck(q, n, R, n * n / 3400, [232, 204, 72], .8, 1, 2);
    },
    turf(q, n, R, c) {
      q.fillStyle = rgb(c); q.fillRect(0, 0, n, n);
      blotch(q, n, R, 10, 20, 60, c, .06, .12);
      strokes(q, n, R, n * n / 24, mix(c, .84), .45, 1, 2.2, 0, TAU);
      strokes(q, n, R, n * n / 30, mix(c, 1.12), .4, 1, 2, 0, TAU);
    },
    gravel(q, n, R, c) {
      q.fillStyle = rgb(mix(c, .86)); q.fillRect(0, 0, n, n);
      speck(q, n, R, n * n / 7, c, .9, 1, 2);
      speck(q, n, R, n * n / 9, mix(c, 1.22), .8, 1, 2);
      speck(q, n, R, n * n / 12, mix(c, .72), .8, 1, 2);
      speck(q, n, R, n * n / 60, mix(c, 1.4), .6, 2, 3);
    },
    dirt(q, n, R, c) {
      q.fillStyle = rgb(c); q.fillRect(0, 0, n, n);
      blotch(q, n, R, 14, 10, 40, c, .10, .20);
      speck(q, n, R, n * n / 14, mix(c, .82), .40, 1, 1);
      speck(q, n, R, n * n / 16, mix(c, 1.14), .35, 1, 1);
      speck(q, n, R, n * n / 220, mix(c, .66), .6, 2, 2);
    },
    // Running-bond concrete pavers, 0.6 m by 0.3 m: four across, eight rows.
    pavers(q, n, R, c) {
      const bw = n / 4, bh = n / 8;
      q.fillStyle = rgb(mix(c, .78)); q.fillRect(0, 0, n, n);
      for (let row = 0; row < 8; row++) {
        const tones = [R(), R(), R(), R()];
        for (let col = -1; col <= 4; col++) {
          const x = col * bw + (row & 1 ? bw / 2 : 0);
          q.fillStyle = rgb(mix(c, .92 + .14 * tones[(col + 4) % 4])); q.fillRect(x + 1, row * bh + 1, bw - 1, bh - 1);
        }
      }
      speck(q, n, R, n * n / 14, mix(c, .86), .25, 1, 1);
    },
    water(q, n, R, c) {
      q.fillStyle = rgb(c); q.fillRect(0, 0, n, n);
      blotch(q, n, R, 14, 24, 70, c, .08, .16);
      strokes(q, n, R, n * n / 300, mix(c, 1.45), .22, 5, 14, 0, .5);
      strokes(q, n, R, n * n / 500, mix(c, .78), .25, 6, 16, 0, .4);
    },
  };
  function groundMaterials() {
    const pal = districtPal(), pv = 8 * Math.max(4, Math.round(.3 * UK));
    return {
      base: ['grass', GROUND.base, 256], residential: ['lawn', GROUND.residential, 256], grass: ['grass', GROUND.grass, 256],
      school: ['grass', GROUND.school, 256], park: ['lawn', GROUND.park, 256], cemetery: ['grass', GROUND.cemetery, 256],
      pitch: ['turf', GROUND.pitch, 128], stadium: ['turf', GROUND.stadium, 128],
      commercial: ['concrete', GROUND.commercial, 128], industrial: ['concrete', GROUND.industrial, 128],
      platform: ['concrete', GROUND.platform, 128], railway: ['gravel', GROUND.railway, 128],
      brownfield: ['dirt', GROUND.brownfield, 128], playground: ['dirt', GROUND.playground, 128],
      parking: ['asphalt', GROUND.parking, 256], plaza: ['pavers', GROUND.plaza, pv],
      road: ['asphalt', pal.road, 256], walk: ['concrete', pal.walk, 128], foot: ['concrete', [196, 192, 180], 128],
      steps: ['concrete', [170, 166, 156], 128], track: ['dirt', [150, 136, 110], 128], deck: ['concrete', [140, 140, 136], 128],
      ballast: ['gravel', [132, 124, 114], 128], ballastK: ['gravel', [128, 118, 104], 128], water: ['water', [66, 112, 140], 256],
    };
  }
  function makeGroundTiles() {
    try {
      if (typeof document === 'undefined' || !document || typeof document.createElement !== 'function') return null;
      const M = groundMaterials(), T = {};
      for (const k in M) {
        const cv = document.createElement('canvas'), n = M[k][2];
        cv.width = n; cv.height = n;
        const q = cv.getContext ? cv.getContext('2d') : null;
        // A test stand-in hands back something that is not a real 2D context:
        // flat colours throughout, then.
        if (!q || typeof q !== 'object' || typeof q.fillRect !== 'function' || typeof q.createRadialGradient !== 'function') return null;
        let seed = 7;
        for (let i = 0; i < k.length; i++) seed = Math.imul(seed ^ k.charCodeAt(i), 0x01000193);
        TILE_PAINT[M[k][0]](q, n, mulberry(seed), M[k][1]);
        T[k] = cv;
      }
      return T;
    } catch (e) { return null; }
  }
  // Fill styles for every surface: a pattern where a tile was made, else its colour.
  function groundPatterns(ctx) {
    if (groundFill) return groundFill;
    const M = groundMaterials(), F = {};
    for (const k in M) {
      let pat = null;
      if (groundTiles && groundTiles[k]) { try { pat = ctx.createPattern(groundTiles[k], 'repeat'); } catch (e) { pat = null; } }
      F[k] = pat || rgb(M[k][1]);
    }
    groundOriented = typeof F.plaza === 'object' && !!F.plaza && typeof F.plaza.setTransform === 'function';
    F.mark = rgb(districtPal().mark);
    groundFill = F;
    return F;
  }

  // ---- The live pass --------------------------------------------------------------------
  const boxHit = (bx, k, L, T, R, B) => !(bx[k] > R || bx[k + 2] < L || bx[k + 1] > B || bx[k + 3] < T);
  function gatherGround(L, T, R, B) {
    if (++gFrame > 2e9) { gFrame = 1; gsA.fill(0); gsR.fill(0); gsW.fill(0); gsD.fill(0); gsL.fill(0); gsB.fill(0); }
    const f = gFrame, ch = A.chunk;
    gnA = gnR = gnW = gnD = gnL = gnB = gnC = 0;
    const c0 = Math.max(0, Math.floor(L / ch) - grid.cx0), c1 = Math.min(grid.cols - 1, Math.floor(R / ch) - grid.cx0);
    const r0 = Math.max(0, Math.floor(T / ch) - grid.cy0), r1 = Math.min(grid.rows - 1, Math.floor(B / ch) - grid.cy0);
    for (let j = r0; j <= r1; j++) for (let i = c0; i <= c1; i++) {
      const k = j * grid.cols + i, c = cells[k];
      if (!c) continue;
      glC[gnC++] = k;
      let v;
      if ((v = c.a)) for (let q = 0; q < v.length; q++) { const id = v[q]; if (gsA[id] !== f) { gsA[id] = f; if (boxHit(aBox, id * 4, L, T, R, B)) glA[gnA++] = id; } }
      if ((v = c.r)) for (let q = 0; q < v.length; q++) {
        const id = v[q];
        if (gsR[id] !== f) { gsR[id] = f; if (rLayer[id] >= 0 && boxHit(rBox, id * 4, L, T, R, B)) glR[gnR++] = id; }
      }
      if ((v = c.w)) for (let q = 0; q < v.length; q++) { const id = v[q]; if (gsW[id] !== f) { gsW[id] = f; if (boxHit(wBox, id * 4, L, T, R, B)) glW[gnW++] = id; } }
      if ((v = c.d)) for (let q = 0; q < v.length; q++) { const id = v[q]; if (gsD[id] !== f) { gsD[id] = f; if (boxHit(dBox, id * 4, L, T, R, B)) glD[gnD++] = id; } }
      if ((v = c.l)) for (let q = 0; q < v.length; q++) { const id = v[q]; if (gsL[id] !== f) { gsL[id] = f; if (boxHit(lBox, id * 4, L, T, R, B)) glL[gnL++] = id; } }
      if ((v = c.b)) for (let q = 0; q < v.length; q++) {
        const id = v[q];
        if (gsB[id] !== f) { gsB[id] = f; const b = shells[id]; if (!(b.x0 > R || b.x1 < L || b.y0 > B || b.y1 < T)) glB[gnB++] = id; }
      }
    }
    // Land use overlaps (a park inside a neighbourhood): keep the asset's order.
    sortIds(glA, gnA);
  }
  // One path of every gathered road whose kind is in `mask` and width in group g.
  function pathRoads(ctx, mask, g, layer) {
    let any = false;
    ctx.beginPath();
    for (let i = 0; i < gnR; i++) {
      const id = glR[i];
      if (!((1 << rKind[id]) & mask) || rGroup[id] !== g || rLayer[id] !== layer) continue;
      traceLine(ctx, A.roads[id].p); any = true;
    }
    return any;
  }
  function drawLand(ctx, F, L, T, R, B) {
    // Land use stacks (a ballpark in a park in a neighbourhood). Where one area
    // holds the whole view, the lawn and everything under it are never seen.
    let first = 0;
    for (let i = gnA - 1; i >= 0; i--) if (coversRect(A.areas[glA[i]].p, L, T, R, B)) { first = i; break; }
    if (first === 0 && !(gnA && coversRect(A.areas[glA[0]].p, L, T, R, B))) { ctx.fillStyle = F.base; ctx.fillRect(L, T, R - L, B - T); }
    for (let i = first; i < gnA; i++) {
      const id = glA[i], a = A.areas[id], kind = A.areaKinds[a.k];
      const fill = F[kind] || F.base;
      if (kind === 'plaza' && groundOriented && a.o) {
        const c = Math.cos(a.o[4]), s = Math.sin(a.o[4]);
        patM.a = c; patM.b = s; patM.c = -s; patM.d = c; patM.e = a.o[0]; patM.f = a.o[1];
        fill.setTransform(patM);
      }
      ctx.fillStyle = fill; ctx.beginPath(); tracePoly(ctx, a.p); ctx.fill();
      const bands = areaBands[id];
      if (bands) {
        ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.beginPath();
        for (let k = 0; k < bands.length; k++) tracePoly(ctx, bands[k]);
        ctx.fill();
      }
      const h = areaLines[id];
      if (h) {
        const g = h.segs;
        ctx.strokeStyle = h.style; ctx.lineWidth = h.width; ctx.lineCap = 'butt'; ctx.beginPath();
        for (let k = 0; k < g.length; k += 4) { ctx.moveTo(g[k], g[k + 1]); ctx.lineTo(g[k + 2], g[k + 3]); }
        ctx.stroke(); ctx.lineCap = 'round';
      }
      if (kind === 'parking') {
        ctx.strokeStyle = 'rgba(54,56,60,.9)'; ctx.lineWidth = 4; ctx.beginPath(); tracePoly(ctx, a.p); ctx.stroke();
      } else if (kind === 'pitch' || kind === 'stadium') {
        if (areaInfield[id]) {
          // The infield: a dirt diamond, its grass, and the bases -- laid in
          // world space, so the textures run on from the field round it.
          const o = a.o, r = Math.min(o[2], o[3]) * 0.42, bs = 4 * Math.sqrt(SK), t = o[4] + Math.PI / 4, c = Math.cos(t), s = Math.sin(t);
          ctx.fillStyle = F.playground; ctx.beginPath(); traceSquare(ctx, o[0], o[1], r, c, s); ctx.fill();
          ctx.fillStyle = F.pitch; ctx.beginPath(); traceSquare(ctx, o[0], o[1], r * .72, c, s); ctx.fill();
          ctx.fillStyle = '#f2f0ea'; ctx.beginPath();
          for (let q = 0; q < 4; q++) {
            const u = q === 0 || q === 3 ? -r : r, v = q < 2 ? -r : r;
            traceSquare(ctx, o[0] + u * c - v * s, o[1] + u * s + v * c, bs, c, s);
          }
          ctx.fill();
        } else {
          ctx.strokeStyle = 'rgba(244,244,236,.8)'; ctx.lineWidth = 3; ctx.beginPath(); tracePoly(ctx, a.p); ctx.stroke();
        }
      }
    }
    if (!cellDecals) return;
    // Bald lawn, then oil in the lots: under everything that follows.
    let any = false;
    ctx.beginPath();
    for (let ci = 0; ci < gnC; ci++) {
      const d = cellDecals[glC[ci]], v = d && d.la;
      if (!v) continue;
      for (let k = 0; k < v.length; k += 5) {
        ctx.moveTo(v[k] + v[k + 2] * Math.cos(v[k + 4]), v[k + 1] + v[k + 2] * Math.sin(v[k + 4]));
        ctx.ellipse(v[k], v[k + 1], v[k + 2], v[k + 3], v[k + 4], 0, TAU); any = true;
      }
    }
    if (any) { ctx.fillStyle = 'rgba(138,120,84,.26)'; ctx.fill(); }
    any = false; ctx.beginPath();
    for (let ci = 0; ci < gnC; ci++) {
      const d = cellDecals[glC[ci]], v = d && d.st;
      if (!v) continue;
      for (let k = 0; k < v.length; k += 5) {
        ctx.moveTo(v[k] + v[k + 2] * Math.cos(v[k + 4]), v[k + 1] + v[k + 2] * Math.sin(v[k + 4]));
        ctx.ellipse(v[k], v[k + 1], v[k + 2], v[k + 3], v[k + 4], 0, TAU); any = true;
      }
    }
    if (any) { ctx.fillStyle = 'rgba(26,26,30,.16)'; ctx.fill(); }
  }
  function drawWaterLive(ctx, F) {
    if (gnW) {
      ctx.beginPath();
      for (let i = 0; i < gnW; i++) {
        const w = A.water[glW[i]];
        tracePoly(ctx, w.p);
        if (w.i) for (let k = 0; k < w.i.length; k++) tracePoly(ctx, w.i[k]);
      }
      if (groundOriented && typeof F.water === 'object') {
        // The current: the surface drifts downstream (south, +x) at a walk.
        const t = (typeof millis === 'function' ? +millis() || 0 : 0) / 1000;
        patM.a = 1; patM.b = 0; patM.c = 0; patM.d = 1; patM.e = (t * .3 * UK) % 256; patM.f = 0;
        F.water.setTransform(patM);
      }
      ctx.fillStyle = F.water; ctx.fill('evenodd');
      ctx.strokeStyle = 'rgb(150,148,138)'; ctx.lineWidth = 1.3 * UK; ctx.stroke();
      ctx.strokeStyle = 'rgba(40,66,84,.8)'; ctx.lineWidth = 0.4 * UK; ctx.stroke();
    }
    for (let i = 0; i < gnD; i++) {
      const d = A.decks[glD[i]];
      ctx.beginPath();
      if (d.k === 3) { tracePoly(ctx, d.p); ctx.fillStyle = F.deck; ctx.fill(); ctx.strokeStyle = 'rgb(58,58,62)'; ctx.lineWidth = 5; ctx.stroke(); }
      else {
        traceLine(ctx, d.p); ctx.strokeStyle = 'rgb(58,58,62)'; ctx.lineWidth = d.w + 0.8 * UK; ctx.stroke();
        ctx.strokeStyle = F.deck; ctx.lineWidth = d.w; ctx.stroke();
      }
    }
  }
  function drawRoadsLive(ctx, F) {
    const nG = rWidths.length;
    drawRailBed(ctx, F, false);
    // Sidewalks along the streets, and their slab joints every 1.5 m, short of
    // each junction's corner.
    for (let g = 0; g < nG; g++) {
      if (!pathRoads(ctx, M_STREET, g, 0)) continue;
      ctx.strokeStyle = F.walk; ctx.lineWidth = rWidths[g] + 5 * UK; ctx.stroke();
      if (pathPieces(ctx, joints, M_STREET, g, 0)) {
        ctx.lineCap = 'butt'; ctx.setLineDash(JOINT_DASH); ctx.strokeStyle = JOINT; ctx.stroke();
        ctx.setLineDash(NO_DASH); ctx.lineCap = 'round';
      }
    }
    // Residential streets keep a grass parkway between the kerb and the
    // sidewalk. It stops short of each corner, where the sidewalk runs on to
    // the crossing, and a driveway's apron cuts it on its way to the street.
    for (let g = 0; g < nG; g++) {
      if (!pathPieces(ctx, joints, M_STREET, g, 0, rParkway)) continue;
      ctx.strokeStyle = F.residential; ctx.lineCap = 'butt'; ctx.lineWidth = rWidths[g] + 2.6 * UK; ctx.stroke(); ctx.lineCap = 'round';
    }
    // Foot ways, under the streets as the bake has them. A mapped sidewalk is
    // the same concrete as the street's own, so where the two meet they join.
    for (let i = 0; i < gnR; i++) {
      const id = glR[i];
      if (rKind[id] !== R_FOOT || absorbed[id] || rLayer[id] !== 0) continue;
      const r = A.roads[id], ft = rFoot[id];
      ctx.strokeStyle = ft === 1 ? F.walk : ft === 2 ? F.steps : ft === 3 ? F.track : F.foot; ctx.lineWidth = Math.max(12, r.w);
      ctx.beginPath(); traceLine(ctx, r.p); ctx.stroke();
      if (ft === 1 || ft === 2) {
        ctx.lineCap = 'butt'; ctx.setLineDash(ft === 2 ? STEP_DASH : JOINT_DASH);
        ctx.strokeStyle = ft === 2 ? 'rgba(60,58,54,.45)' : JOINT; ctx.stroke();
        ctx.setLineDash(NO_DASH); ctx.lineCap = 'round';
      }
    }
    // The kerb: once the asphalt is down, a light kerb top and a dark gutter
    // line are left along each edge.
    for (let g = 0; g < nG; g++) {
      if (!pathRoads(ctx, M_STREET, g, 0)) continue;
      ctx.strokeStyle = KERB; ctx.lineWidth = rWidths[g] + .6 * UK; ctx.stroke();
      ctx.strokeStyle = GUTTER; ctx.lineWidth = rWidths[g] + .16 * UK; ctx.stroke();
    }
    ctx.strokeStyle = F.road;
    for (let g = 0; g < nG; g++) {
      if (!pathRoads(ctx, M_PAVED, g, 0)) continue;
      ctx.lineWidth = rWidths[g]; ctx.stroke();
    }
    if (cellDecals) drawRoadWear(ctx);
    drawRoadPaint(ctx, F, 0);
    if (cellDecals) drawRoadIron(ctx);
    drawRailSteel(ctx, false);
    // What crosses over: bridges and overpasses, then the rail bridges.
    drawElevated(ctx, F);
  }
  // One path of the gathered roads' pieces (of `table`) whose kind is in mask,
  // width in group g and layer `layer`.
  function pathPieces(ctx, table, mask, g, layer, only) {
    let any = false;
    ctx.beginPath();
    for (let i = 0; i < gnR; i++) {
      const id = glR[i], pcs = table[id];
      if (!pcs || !((1 << rKind[id]) & mask) || rGroup[id] !== g || rLayer[id] !== layer || (only && !only[id])) continue;
      for (let k = 0; k < pcs.length; k++) { traceLine(ctx, pcs[k]); any = true; }
    }
    return any;
  }
  // Centre lines, lane dashes, lane edges and crosswalks, for one layer.
  function drawRoadPaint(ctx, F, layer) {
    let any = false;
    // A broken yellow centre line on two-lane streets...
    ctx.beginPath();
    for (let i = 0; i < gnR; i++) {
      const id = glR[i], pcs = centres[id];
      if (!pcs || centreMode[id] !== 1 || rLayer[id] !== layer) continue;
      for (let k = 0; k < pcs.length; k++) { traceLine(ctx, pcs[k]); any = true; }
    }
    if (any) { ctx.strokeStyle = F.mark; ctx.lineWidth = 3 * Math.sqrt(SK); ctx.setLineDash(CENTRE_DASH); ctx.stroke(); ctx.setLineDash(NO_DASH); }
    // ...and a double one down the arterials.
    any = false; ctx.beginPath();
    for (let i = 0; i < gnR; i++) {
      const id = glR[i], pcs = centres[id];
      if (!pcs || centreMode[id] !== 2 || rLayer[id] !== layer) continue;
      for (let k = 0; k < pcs.length; k++) { traceLine(ctx, pcs[k]); any = true; }
    }
    if (any) { ctx.strokeStyle = F.mark; ctx.lineWidth = .12 * UK; ctx.stroke(); }
    any = false; ctx.beginPath();
    for (let i = 0; i < gnR; i++) {
      const id = glR[i], pcs = laneLines[id];
      if (!pcs || rLayer[id] !== layer) continue;
      for (let k = 0; k < pcs.length; k++) { traceLine(ctx, pcs[k]); any = true; }
    }
    if (any) { ctx.strokeStyle = 'rgba(238,238,230,.8)'; ctx.lineWidth = .12 * UK; ctx.lineCap = 'butt'; ctx.setLineDash(LANE_DASH); ctx.stroke(); ctx.setLineDash(NO_DASH); ctx.lineCap = 'round'; }
    any = false; ctx.beginPath();
    for (let i = 0; i < gnR; i++) {
      const id = glR[i], pcs = edgeLines[id];
      if (!pcs || rLayer[id] !== layer) continue;
      for (let k = 0; k < pcs.length; k++) { traceLine(ctx, pcs[k]); any = true; }
    }
    if (any) { ctx.strokeStyle = 'rgba(236,236,228,.7)'; ctx.lineWidth = .12 * UK; ctx.stroke(); }
    any = false; ctx.beginPath();
    for (let i = 0; i < gnR; i++) {
      const id = glR[i], pcs = edgeYellow[id];
      if (!pcs || rLayer[id] !== layer) continue;
      for (let k = 0; k < pcs.length; k++) { traceLine(ctx, pcs[k]); any = true; }
    }
    if (any) { ctx.strokeStyle = F.mark; ctx.lineWidth = .12 * UK; ctx.stroke(); }
    if (layer !== 0 || !zebraCells) return;
    // The crosswalks: bars a street's width long, laid along it.
    ctx.lineCap = 'butt'; ctx.setLineDash(ZEBRA_DASH); ctx.strokeStyle = 'rgba(238,238,230,.9)';
    for (let ci = 0; ci < gnC; ci++) {
      const z = zebraCells[glC[ci]];
      if (!z) continue;
      for (let k = 0; k < z.length; k += 5) {
        ctx.lineWidth = z[k + 4]; ctx.beginPath(); ctx.moveTo(z[k], z[k + 1]); ctx.lineTo(z[k + 2], z[k + 3]); ctx.stroke();
      }
    }
    ctx.setLineDash(NO_DASH); ctx.lineCap = 'round';
    drawStopBars(ctx, LR[0], LR[1], LR[2], LR[3]);
  }
  // Bridges and overpasses: their own sidewalk edge, asphalt and paint, over
  // everything at grade; then the rail bridges.
  function drawElevated(ctx, F) {
    let any = false;
    ctx.beginPath();
    for (let i = 0; i < gnR; i++) { const id = glR[i]; if (rLayer[id] === 1 && rKind[id] <= R_LANE) { traceLine(ctx, A.roads[id].p); any = true; } }
    if (any) {
      for (let g = 0; g < rWidths.length; g++) {
        if (!pathRoads(ctx, M_STREET, g, 1)) continue;
        ctx.strokeStyle = 'rgb(58,58,62)'; ctx.lineWidth = rWidths[g] + 3.2 * UK; ctx.stroke();
        ctx.strokeStyle = F.walk; ctx.lineWidth = rWidths[g] + 2.4 * UK; ctx.stroke();
        ctx.strokeStyle = KERB; ctx.lineWidth = rWidths[g] + .6 * UK; ctx.stroke();
      }
      ctx.strokeStyle = F.road;
      for (let g = 0; g < rWidths.length; g++) {
        if (!pathRoads(ctx, M_PAVED, g, 1)) continue;
        ctx.lineWidth = rWidths[g]; ctx.stroke();
      }
      drawRoadPaint(ctx, F, 1);
    }
    drawRailBed(ctx, F, true);
    drawRailSteel(ctx, true);
  }
  // Ballast and sleepers. At grade they go down before the roads, so a level
  // crossing is asphalt with the rails let into it; a rail bridge goes over.
  function drawRailBed(ctx, F, bridges) {
    if (!gnL) return;
    ctx.lineWidth = 4 * UK;
    for (let i = 0; i < gnL; i++) {
      const r = A.rails[glL[i]];
      if (!!r.br !== bridges) continue;
      ctx.strokeStyle = r.k ? F.ballastK : F.ballast; ctx.beginPath(); traceLine(ctx, r.p); ctx.stroke();
    }
    let any = false;
    ctx.beginPath();
    for (let i = 0; i < gnL; i++) { const r = A.rails[glL[i]]; if (!r.k && !!r.br === bridges) { traceLine(ctx, r.p); any = true; } }
    if (!any) return;
    ctx.lineCap = 'butt'; ctx.setLineDash(SLEEPER_DASH); ctx.strokeStyle = 'rgb(96,78,60)'; ctx.lineWidth = 2.6 * UK; ctx.stroke();
    ctx.setLineDash(NO_DASH); ctx.lineCap = 'round';
  }
  function drawRailSteel(ctx, bridges) {
    let any = false;
    ctx.beginPath();
    for (let i = 0; i < gnL; i++) {
      const id = glL[i], rl = railLines[id];
      if (rl && !!A.rails[id].br === bridges) { traceLine(ctx, rl[0]); traceLine(ctx, rl[1]); any = true; }
    }
    if (!any) return;
    ctx.strokeStyle = 'rgb(66,68,74)'; ctx.lineWidth = .17 * UK; ctx.stroke();
    ctx.strokeStyle = 'rgba(206,208,214,.6)'; ctx.lineWidth = .06 * UK; ctx.stroke();
  }
  // Patches and cracks in the asphalt.
  function drawRoadWear(ctx) {
    for (let tone = 0; tone < 2; tone++) {
      let any = false;
      ctx.beginPath();
      for (let ci = 0; ci < gnC; ci++) {
        const d = cellDecals[glC[ci]], v = d && d.pa;
        if (!v) continue;
        for (let k = 0; k < v.length; k += 13) {
          if (v[k] !== tone) continue;
          ctx.moveTo(v[k + 1], v[k + 2]);
          for (let q = 3; q < 13; q += 2) ctx.lineTo(v[k + q], v[k + q + 1]);
          ctx.closePath(); any = true;
        }
      }
      if (any) { ctx.fillStyle = tone ? 'rgba(170,170,166,.15)' : 'rgba(34,36,40,.36)'; ctx.fill(); }
    }
    let any = false;
    ctx.beginPath();
    for (let ci = 0; ci < gnC; ci++) {
      const d = cellDecals[glC[ci]], v = d && d.cr;
      if (!v) continue;
      for (let k = 0; k < v.length; k += 10) {
        ctx.moveTo(v[k], v[k + 1]);
        for (let q = 2; q < 10; q += 2) ctx.lineTo(v[k + q], v[k + q + 1]);
        any = true;
      }
    }
    if (any) { ctx.strokeStyle = 'rgba(28,28,32,.5)'; ctx.lineWidth = Math.max(1, .07 * UK); ctx.stroke(); }
  }
  // Manhole covers and kerb drains.
  function drawRoadIron(ctx) {
    let any = false;
    ctx.beginPath();
    for (let ci = 0; ci < gnC; ci++) {
      const d = cellDecals[glC[ci]], v = d && d.mh;
      if (!v) continue;
      for (let k = 0; k < v.length; k += 3) { ctx.moveTo(v[k] + v[k + 2], v[k + 1]); ctx.arc(v[k], v[k + 1], v[k + 2], 0, TAU); any = true; }
    }
    if (any) {
      ctx.fillStyle = 'rgb(62,62,66)'; ctx.fill();
      ctx.strokeStyle = 'rgba(146,146,144,.75)'; ctx.lineWidth = .07 * UK; ctx.stroke();
      ctx.beginPath();
      for (let ci = 0; ci < gnC; ci++) {
        const d = cellDecals[glC[ci]], v = d && d.mh;
        if (!v) continue;
        for (let k = 0; k < v.length; k += 3) { const r = v[k + 2] * .58; ctx.moveTo(v[k] + r, v[k + 1]); ctx.arc(v[k], v[k + 1], r, 0, TAU); }
      }
      ctx.strokeStyle = 'rgba(30,30,34,.5)'; ctx.lineWidth = .05 * UK; ctx.stroke();
    }
    any = false; ctx.beginPath();
    const hl = .45 * UK, hw = .22 * UK;
    for (let ci = 0; ci < gnC; ci++) {
      const d = cellDecals[glC[ci]], v = d && d.dr;
      if (!v) continue;
      for (let k = 0; k < v.length; k += 4) {
        const x = v[k], y = v[k + 1], ux = v[k + 2], uy = v[k + 3];
        ctx.moveTo(x - ux * hl + uy * hw, y - uy * hl - ux * hw); ctx.lineTo(x + ux * hl + uy * hw, y + uy * hl - ux * hw);
        ctx.lineTo(x + ux * hl - uy * hw, y + uy * hl + ux * hw); ctx.lineTo(x - ux * hl - uy * hw, y - uy * hl + ux * hw); ctx.closePath();
        any = true;
      }
    }
    if (any) {
      ctx.fillStyle = 'rgb(38,38,42)'; ctx.fill();
      ctx.beginPath();
      for (let ci = 0; ci < gnC; ci++) {
        const d = cellDecals[glC[ci]], v = d && d.dr;
        if (!v) continue;
        for (let k = 0; k < v.length; k += 4) {
          const x = v[k], y = v[k + 1], ux = v[k + 2], uy = v[k + 3];
          for (let b = -2; b <= 2; b++) {
            const t = b * hl * .36;
            ctx.moveTo(x + ux * t + uy * hw * .7, y + uy * t - ux * hw * .7); ctx.lineTo(x + ux * t - uy * hw * .7, y + uy * t + ux * hw * .7);
          }
        }
      }
      ctx.strokeStyle = 'rgba(128,128,126,.7)'; ctx.lineWidth = .05 * UK; ctx.lineCap = 'butt'; ctx.stroke(); ctx.lineCap = 'round';
    }
  }
  function drawFencesAndPlinths(ctx) {
    let any = false;
    ctx.beginPath();
    for (let ci = 0; ci < gnC; ci++) {
      const c = cells[glC[ci]], v = c && c.p;
      if (!v) continue;
      for (let q = 0; q < v.length; q++) {
        const p = A.props[v[q]];
        if (p.k !== fenceKind) continue;
        const h = (p.l || 22) / 2, dx = Math.cos(p.a) * h, dy = Math.sin(p.a) * h;
        ctx.moveTo(p.x - dx, p.y - dy); ctx.lineTo(p.x + dx, p.y + dy); any = true;
      }
    }
    if (any) { ctx.strokeStyle = 'rgba(70,74,78,.9)'; ctx.lineWidth = 2.4 * Math.sqrt(SK); ctx.stroke(); }
    any = false; ctx.beginPath();
    for (let i = 0; i < gnB; i++) { const b = shells[glB[i]]; if (b.roof !== 'canopy') { tracePoly(ctx, b.poly); any = true; } }
    if (any) { ctx.fillStyle = 'rgb(70,70,72)'; ctx.fill(); }
  }
  // Checks on the laid-out paint, made from the geometry independently of how
  // it was laid: every zebra on a street and clear of junction boxes and of
  // other zebras, and no line deep inside another street's carriageway.
  function groundAudit() {
    if (!A || !nbr) return null;
    const out = { zebras: 0, zebrasOffStreet: 0, zebrasInJunction: 0, zebrasOverlapping: 0, paintSamples: 0, paintInJunction: 0 };
    const centersX = [], centersY = [];
    const streetsAt = (x, y, depth) => {
      const c = cellAt(Math.floor(x / A.chunk), Math.floor(y / A.chunk));
      let n = 0;
      if (c && c.r) for (let q = 0; q < c.r.length; q++) {
        const id = c.r[q];
        if (rKind[id] !== R_STREET || rLayer[id] !== 0) continue;
        if (lineDistance(A.roads[id].p, x, y) < A.roads[id].w / 2 - depth) n++;
      }
      return n;
    };
    if (zebraCells) for (const z of zebraCells) {
      if (!z) continue;
      for (let k = 0; k < z.length; k += 5) {
        const x = (z[k] + z[k + 2]) / 2, y = (z[k + 1] + z[k + 3]) / 2;
        out.zebras++;
        const n = streetsAt(x, y, 0);
        if (n === 0) out.zebrasOffStreet++;
        if (n > 1) out.zebrasInJunction++;
        for (let q = 0; q < centersX.length; q++) if (Math.hypot(centersX[q] - x, centersY[q] - y) < 2.5 * UK) { out.zebrasOverlapping++; break; }
        centersX.push(x); centersY.push(y);
      }
    }
    // A line may graze a kerb where it is cut; it may not run 0.3 m into another street.
    const P = [0, 0];
    for (const table of [centres, laneLines, edgeLines, edgeYellow]) for (let id = 0; id < table.length; id++) {
      const pcs = table[id];
      if (!pcs) continue;
      for (const piece of pcs) {
        const cum = cumLengths(piece), L = cum[cum.length - 1];
        for (let sp = 0; sp <= L; sp += UK) {
          pointAtCum(piece, cum, sp, P); out.paintSamples++;
          if (inOtherStreet(nbr[id], id, P[0], P[1], -.3 * UK)) out.paintInJunction++;
        }
      }
    }
    return out;
  }
  // The district's ground for the view [L, R] x [T, B] in world units, under the
  // world transform, right after the chunk bake is blitted. False when it did
  // not draw (off, not loaded, out of the district, or zoomed far out).
  // The part of a view the live pass draws, into LR; false when it draws
  // nothing (off, not loaded, out of the district, or zoomed far out, where
  // the bake is sharp already and the pass would walk half the city).
  function liveRect(L, T, R, B) {
    if (!LIVE_GROUND || !ready() || !gsA || typeof drawingContext === 'undefined' || !drawingContext) return false;
    const ch = A.chunk, X0 = grid.cx0 * ch, Y0 = grid.cy0 * ch, X1 = X0 + grid.cols * ch, Y1 = Y0 + grid.rows * ch;
    LR[0] = Math.max(L - 24, X0); LR[1] = Math.max(T - 24, Y0); LR[2] = Math.min(R + 24, X1); LR[3] = Math.min(B + 24, Y1);
    if (!(LR[0] < LR[2] && LR[1] < LR[3])) return false;
    return (LR[2] - LR[0]) * (LR[3] - LR[1]) <= 4 * ch * ch;
  }
  // Whether the live pass will cover this view's district chunks, so the
  // chunk blit can leave them out (ChunkManager.drawTerrain asks first).
  function groundLiveCovers(L, T, R, B) { return liveRect(L, T, R, B); }
  function drawGroundLive(L, T, R, B) {
    if (!liveRect(L, T, R, B)) return false;
    const ctx = drawingContext;
    frameStats();
    L = LR[0]; T = LR[1]; R = LR[2]; B = LR[3];
    const F = groundPatterns(ctx);
    gatherGround(L, T, R, B);
    ctx.save();
    try {
      ctx.beginPath(); ctx.rect(L, T, R - L, B - T); ctx.clip();
      ctx.globalAlpha = 1; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.setLineDash(NO_DASH);
      drawLand(ctx, F, L, T, R, B);
      drawWaterLive(ctx, F);
      drawWalksLive(ctx, F);
      drawRoadsLive(ctx, F);
      for (let i = 0; i < gnD; i++) { const d = A.decks[glD[i]]; if (d.mv) drawMovableDeck(ctx, d); }
      drawFencesAndPlinths(ctx);
    } finally { ctx.restore(); }
    stats.ground = 1; stats.groundAreas = gnA; stats.groundRoads = gnR; stats.groundCells = gnC;
    return true;
  }

  // ---- Businesses and the shapes that go with them -------------------------------------
  // The asset carries each business's off-brand name and colours (baked by
  // tools/city/brands.js: no real name or mark reaches the game). A flat roof
  // wears the name as a painted sign board; a filling station and a drive-in
  // stand a pole sign by the street; a drive-in's roof is banded in its colour.
  let BIZ_KINDS = [];
  const CAR_STYLES = CAR_COLS.map((c) => rgb(c));
  const SPIRE_FACES = [[0, -1, -1, -1, 1, -1], [1, 0, 1, -1, 1, 1], [0, 1, 1, 1, -1, 1], [-1, 0, -1, 1, -1, -1]];
  // A spire in weathered copper, a tower in pale stone: they read as a steeple
  // against any church's roof.
  const SPIRE_STYLES = ['rgb(42,76,70)', 'rgb(62,104,94)', 'rgb(90,136,122)'];
  const TOWER_STYLES = ['rgb(150,140,124)', 'rgb(186,176,158)', 'rgb(214,206,188)'];
  const POLE_KINDS = new Set(['fuel', 'fast_food']);
  const SIGN_MAX = 48, signs = new Map();
  // The sign board for a business, painted once into a small canvas and kept
  // for the last few dozen in use.
  function signSprite(b, price) {
    const key = b.id * 2 + (price ? 1 : 0);
    let cv = signs.get(key);
    if (cv !== undefined) { signs.delete(key); signs.set(key, cv); return cv; }
    cv = null;
    try {
      if (typeof document !== 'undefined' && document.createElement) {
        const z = b.biz, text = z.name.toUpperCase(), px = 34;
        const c0 = document.createElement('canvas'), q0 = c0.getContext('2d');
        if (q0 && typeof q0.measureText === 'function') {
          q0.font = '900 ' + px + 'px sans-serif';
          const tw = Math.max(px, q0.measureText(text).width || text.length * px * .62);
          const W = Math.ceil(tw + px * 1.1), H = Math.ceil(px * (price ? 2.5 : 1.55));
          const cvs = document.createElement('canvas'); cvs.width = W; cvs.height = H;
          const q = cvs.getContext('2d');
          q.fillStyle = rgb(z.m); q.fillRect(0, 0, W, H);
          q.strokeStyle = rgb(z.a); q.lineWidth = Math.max(4, px * .16); q.strokeRect(q.lineWidth / 2, q.lineWidth / 2, W - q.lineWidth, H - q.lineWidth);
          q.fillStyle = rgb(z.t); q.font = '900 ' + px + 'px sans-serif'; q.textAlign = 'center'; q.textBaseline = 'middle';
          q.fillText(text, W / 2, px * .8, W - px * .6);
          if (price) {
            // A price board under a filling station's name.
            q.fillStyle = 'rgb(24,24,28)'; q.fillRect(px * .4, px * 1.45, W - px * .8, px * .85);
            q.fillStyle = 'rgb(255,92,60)'; q.font = '700 ' + Math.round(px * .62) + 'px sans-serif';
            q.fillText('REG ' + (3.39 + (b.id % 7) * .1).toFixed(2) + '  DSL ' + (3.89 + (b.id % 5) * .1).toFixed(2), W / 2, px * 1.88, W - px);
          }
          cv = cvs;
        }
      }
    } catch (e) { cv = null; }
    signs.set(key, cv);
    if (signs.size > SIGN_MAX) signs.delete(signs.keys().next().value);
    return cv;
  }
  // The sign painted across a flat roof, along its long side, upright on screen.
  function drawRoofSign(ctx, b) {
    const o = b.obb;
    if (!o || !b.biz || b.feature === 'grandstand' || b.deck) return;
    const cv = signSprite(b, false);
    if (!cv || !cv.width) return;
    // Along whichever axis gives the larger letters; across the screen on a tie.
    const aspect = cv.width / cv.height, cap = 3.4 * UK;
    const hA = Math.min(cap, 2 * o[3] * .55, 2 * o[2] * .8 / aspect), hB = Math.min(cap, 2 * o[2] * .55, 2 * o[3] * .8 / aspect);
    let ang = o[4];
    if (hB > hA * 1.05 || (hB > hA * .95 && Math.abs(Math.cos(o[4] + Math.PI / 2)) > Math.abs(Math.cos(o[4])))) ang += Math.PI / 2;
    if (Math.cos(ang) < -1e-6) ang += Math.PI;
    const h = Math.max(1.1 * UK, Math.max(hA, hB)), w = h * aspect;
    ctx.save();
    ctx.translate(o[0] + b.ux * b.rise, o[1] + b.uy * b.rise); ctx.rotate(ang);
    ctx.fillStyle = 'rgba(20,20,24,.35)'; ctx.fillRect(-w / 2 + .2 * UK, -h / 2 + .2 * UK, w, h);
    ctx.drawImage(cv, -w / 2, -h / 2, w, h);
    ctx.restore();
    stats.signs++;
  }
  // A pole sign by the street: a mast from the lot, the board at its head.
  function drawPoleSign(ctx, b) {
    const pl = b.pole;
    if (!pl) return;
    const cv = signSprite(b, b.biz.kind === 'fuel');
    const x = pl[0], y = pl[1], z = pl[2], tx = x + b.ux * z, ty = y + b.uy * z;
    ctx.strokeStyle = 'rgb(54,56,62)'; ctx.lineWidth = .35 * UK; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke();
    if (!cv || !cv.width) return;
    const w = Math.min(5.5 * UK, Math.max(2.6 * UK, cv.width / cv.height * 1.6 * UK)), h = w * cv.height / cv.width;
    ctx.fillStyle = 'rgba(20,20,24,.3)'; ctx.fillRect(tx - w / 2 + .25 * UK, ty - h + .25 * UK, w, h);
    ctx.drawImage(cv, tx - w / 2, ty - h, w, h);
    ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1.2; ctx.strokeRect(tx - w / 2, ty - h, w, h);
    stats.signs++;
  }
  // Where a pole sign stands: off the middle of the front, out toward the street.
  function poleOf(sh) {
    const k = sh.front, p = sh.poly, n = sh.n;
    if (k < 0 || k >= n) return null;
    const a = k * 2, c = ((k + 1) % n) * 2;
    const t = .15 + .2 * hash(sh.id, 61), x = p[a] + (p[c] - p[a]) * t + sh.nrm[a] * 3.5 * UK, y = p[a + 1] + (p[c + 1] - p[a + 1]) * t + sh.nrm[a + 1] * 3.5 * UK;
    return [x, y, (sh.biz.kind === 'fuel' ? 7 : 9) * UK];
  }
  // A drive-in's roof band, a canopy's fascia: the brand's colour round the edge.
  function drawBrandEdge(ctx, b) {
    const z = b.biz;
    if (!z) return;
    const fuelCanopy = b.roof === 'canopy' && z.kind === 'fuel', drive = (z.kind === 'fast_food' || z.kind === 'ice_cream') && b.roof === 'flat';
    if (!fuelCanopy && !drive) return;
    ctx.lineJoin = 'miter';
    ctx.beginPath(); tracePoly(ctx, b.top);
    ctx.strokeStyle = b.brandM || (b.brandM = rgb(z.m)); ctx.lineWidth = (fuelCanopy ? .9 : 1.3) * UK; ctx.stroke();
    ctx.strokeStyle = b.brandA || (b.brandA = rgb(z.a)); ctx.lineWidth = .28 * UK; ctx.stroke();
  }
  // A multi-storey car park's top deck: asphalt, bays and the cars in them.
  function deckOf(sh, i) {
    const o = sh.obb;
    if (!o) return null;
    const c = Math.cos(o[4]), s = Math.sin(o[4]), segs = [], cars = [];
    polyHatch(sh.poly, o[0], o[1], -s, c, c, s, -o[2], o[2], 2.7 * UK, segs);
    const maxDeckCars = (typeof LeonEV !== 'undefined' && LeonEV.PARKING_DECK_MAX_CARS) ? LeonEV.PARKING_DECK_MAX_CARS : 5;
    for (let k = 0; k < 12 && cars.length < 4 * maxDeckCars; k++) {
      const u = (hash(i, 700 + k) - .5) * o[2] * 1.6, v = (hash(i, 760 + k) - .5) * o[3] * 1.4;
      const x = o[0] + u * c - v * s, y = o[1] + u * s + v * c;
      if (!inRing(sh.poly, x, y)) continue;
      let tooClose = false;
      for (let m = 0; m < cars.length; m += 4) {
        const ddx = cars[m] - x, ddy = cars[m + 1] - y;
        if (ddx * ddx + ddy * ddy < 100 * 100) { tooClose = true; break; }
      }
      if (tooClose) continue;
      cars.push(x, y, o[4] + (hash(i, 820 + k) < .5 ? Math.PI / 2 : -Math.PI / 2), Math.floor(hash(i, 880 + k) * CAR_COLS.length));
    }
    return { segs: segs.length ? new Float64Array(segs) : null, cars: cars.length ? new Float64Array(cars) : null };
  }
  function drawDeck(ctx, b) {
    const D = b.deck, zx = b.ux * b.rise, zy = b.uy * b.rise;
    if (!D || D === true) return;
    ctx.fillStyle = 'rgb(84,86,92)'; ctx.beginPath(); tracePoly(ctx, b.top); ctx.fill();
    if (D.segs) {
      const g = D.segs;
      ctx.strokeStyle = 'rgba(232,228,214,.75)'; ctx.lineWidth = .12 * UK; ctx.lineCap = 'butt'; ctx.beginPath();
      for (let k = 0; k < g.length; k += 4) { ctx.moveTo(g[k] + zx, g[k + 1] + zy); ctx.lineTo(g[k + 2] + zx, g[k + 3] + zy); }
      ctx.stroke(); ctx.lineCap = 'round';
    }
    if (D.cars) {
      const v = D.cars, L = 2.3 * UK, W = .95 * UK;
      const hasEvDeck = typeof LeonEV !== 'undefined' && typeof LeonEV.drawDeckCar === 'function';
      for (let k = 0; k < v.length; k += 4) {
        const x = v[k] + zx, y = v[k + 1] + zy;
        if (hasEvDeck) {
          LeonEV.drawDeckCar(ctx, x, y, v[k + 2], v[k + 3], L, W);
        } else {
          const c = Math.cos(v[k + 2]), s = Math.sin(v[k + 2]);
          ctx.fillStyle = CAR_STYLES[v[k + 3] % CAR_STYLES.length];
          ctx.beginPath();
          ctx.moveTo(x - L * c + W * s, y - L * s - W * c); ctx.lineTo(x + L * c + W * s, y + L * s - W * c);
          ctx.lineTo(x + L * c - W * s, y + L * s + W * c); ctx.lineTo(x - L * c - W * s, y - L * s + W * c); ctx.closePath();
          ctx.fill(); ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1; ctx.stroke();
        }
      }
    }
    ctx.beginPath(); tracePoly(ctx, b.top); ctx.strokeStyle = 'rgb(176,176,170)'; ctx.lineWidth = .5 * UK; ctx.stroke();
  }
  // North lights across a big shed: glazed strips between the roof's ridges.
  function drawSawtooth(ctx, b) {
    const bands = b.saw;
    if (!bands) return;
    const zx = b.ux * b.rise, zy = b.uy * b.rise;
    ctx.save(); ctx.translate(zx, zy);
    ctx.fillStyle = b.night ? 'rgba(255,210,140,.85)' : 'rgba(176,196,206,.88)'; ctx.beginPath();
    for (let k = 0; k < bands.length; k++) tracePoly(ctx, bands[k]);
    ctx.fill(); ctx.strokeStyle = 'rgba(26,22,38,.55)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();
  }
  // A church's steeple: a square tower at its front end, a spire, a cross.
  function drawSteeple(ctx, b) {
    const S = b.steeple;
    if (!S) return;
    const ux = b.ux, uy = b.uy, tx = S[0], ty = S[1], h = S[2], z0 = b.rise, z1 = S[3], z2 = S[4];
    const dx = typeof LIGHT_DX === 'number' ? LIGHT_DX : .6, dy = typeof LIGHT_DY === 'number' ? LIGHT_DY : .8;
    ctx.lineJoin = 'bevel'; ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1.4;
    // The tower's two faces the lean shows: its north or south, its west or east.
    for (let fi = 0; fi < 2; fi++) {
      const nx = fi ? (ux > 0 ? -1 : 1) : 0, ny = fi ? 0 : (uy > 0 ? -1 : 1);
      const ax = fi ? tx + nx * h : tx - h, ay = fi ? ty - h : ty + ny * h, bx = fi ? tx + nx * h : tx + h, by = fi ? ty + h : ty + ny * h;
      const lit = Math.max(0, -(nx * dx + ny * dy)) / 1.34536;
      ctx.fillStyle = TOWER_STYLES[lit < .10 ? 0 : lit < .36 ? 1 : 2];
      ctx.beginPath(); ctx.moveTo(ax + ux * z0, ay + uy * z0); ctx.lineTo(bx + ux * z0, by + uy * z0);
      ctx.lineTo(bx + ux * z1, by + uy * z1); ctx.lineTo(ax + ux * z1, ay + uy * z1); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    // The belfry's louvres: a dark slot high on the face the lean shows.
    const zb0 = z0 + (z1 - z0) * .62, zb1 = z0 + (z1 - z0) * .86, sw = h * .45, sy = uy > 0 ? ty - h : ty + h;
    ctx.fillStyle = 'rgba(30,24,22,.75)'; ctx.beginPath();
    ctx.moveTo(tx - sw + ux * zb0, sy + uy * zb0); ctx.lineTo(tx + sw + ux * zb0, sy + uy * zb0);
    ctx.lineTo(tx + sw + ux * zb1, sy + uy * zb1); ctx.lineTo(tx - sw + ux * zb1, sy + uy * zb1); ctx.closePath(); ctx.fill();
    // The spire: four faces up to the apex, the far ones first.
    const apx = tx + ux * z2, apy = ty + uy * z2, nz = h / Math.hypot(h, z2 - z1), nh = Math.sqrt(1 - nz * nz);
    for (let pass = 0; pass < 2; pass++) for (let fi = 0; fi < 4; fi++) {
      const f = SPIRE_FACES[fi];
      const front = f[0] * ux + f[1] * uy < 0;
      if ((pass === 0) === front) continue;
      const lit = Math.max(0, -(f[0] * nh * dx + f[1] * nh * dy) + nz * .9) / 1.34536;
      ctx.fillStyle = SPIRE_STYLES[lit < .56 ? 0 : lit < .74 ? 1 : 2];
      ctx.beginPath(); ctx.moveTo(tx + f[2] * h + ux * z1, ty + f[3] * h + uy * z1); ctx.lineTo(tx + f[4] * h + ux * z1, ty + f[5] * h + uy * z1);
      ctx.lineTo(apx, apy); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    // The cross, gilt, with an ink edge so it reads against the sky of the street.
    const cl = 2.2 * UK, cy0 = cl * .64, arm = .7 * UK;
    for (let pass = 0; pass < 2; pass++) {
      ctx.strokeStyle = pass ? 'rgb(236,204,108)' : CEL_INK; ctx.lineWidth = (pass ? .26 : .5) * UK; ctx.lineCap = 'butt'; ctx.beginPath();
      ctx.moveTo(apx, apy); ctx.lineTo(apx + ux * cl, apy + uy * cl);
      ctx.moveTo(apx + ux * cy0 - arm, apy + uy * cy0); ctx.lineTo(apx + ux * cy0 + arm, apy + uy * cy0);
      ctx.stroke();
    }
    ctx.lineCap = 'round';
  }
  function steepleOf(sh) {
    const o = sh.obb;
    if (!o) return null;
    const c = Math.cos(o[4]), s = Math.sin(o[4]), hw = o[2], hh = o[3];
    const h = Math.max(1.6 * UK, Math.min(3.2 * UK, Math.min(hw, hh) * .38));
    let sgn = 1;
    if (sh.front >= 0 && sh.front < sh.n) {
      const a = sh.front * 2, b2 = ((sh.front + 1) % sh.n) * 2, mx = (sh.poly[a] + sh.poly[b2]) / 2, my = (sh.poly[a + 1] + sh.poly[b2 + 1]) / 2;
      sgn = (mx - o[0]) * c + (my - o[1]) * s >= 0 ? 1 : -1;
    }
    const off = Math.max(0, hw - h - .3 * UK) * sgn, z1 = sh.rise + Math.max(4 * UK, sh.rise * .55);
    return [o[0] + c * off, o[1] + s * off, h, z1, z1 + Math.max(3.4 * h, 7 * UK)];
  }
  // Everything that sits on a roof once it is down.
  function drawRoofExtras(ctx, b) {
    if (b.deck) drawDeck(ctx, b);
    if (b.saw) drawSawtooth(ctx, b);
    drawBrandEdge(ctx, b);
    if (b.biz && b.roof === 'flat') drawRoofSign(ctx, b);
    if (b.steeple) drawSteeple(ctx, b);
    if (b.pole) drawPoleSign(ctx, b);
  }
  // A hip roof: the gable's eaves, its ridge drawn in from both ends, so all
  // four sides slope -- each shaded by the sun, the far ones hidden.
  function drawHip(ctx, b, edge) {
    const G = b.gable, e = G.e, r = G.r, ux = b.ux, uy = b.uy, z = b.rise, zr = z + G.pitch, P = G.proj;
    for (let i = 0; i < 4; i++) { P[i * 2] = e[i * 2] + ux * z; P[i * 2 + 1] = e[i * 2 + 1] + uy * z; }
    P[8] = r[0] + ux * zr; P[9] = r[1] + uy * zr; P[10] = r[2] + ux * zr; P[11] = r[3] + uy * zr;
    const dx = typeof LIGHT_DX === 'number' ? LIGHT_DX : .6, dy = typeof LIGHT_DY === 'number' ? LIGHT_DY : .8;
    const nz = G.hh / Math.hypot(G.hh, G.pitch * 4), nh = Math.sqrt(Math.max(0, 1 - nz * nz));
    ctx.lineJoin = 'bevel';
    // [horizontal normal, the face's points (indices into P), the eave pair and
    // the ridge pair its shingle courses run between]
    for (let f = 0; f < 4; f++) {
      let nx, ny, pts, e0, e1, r0, r1;
      if (f === 0) { nx = G.ay * nh; ny = -G.ax * nh; pts = HIP_F0; e0 = 0; e1 = 2; r0 = 8; r1 = 10; }
      else if (f === 1) { nx = -G.ay * nh; ny = G.ax * nh; pts = HIP_F1; e0 = 4; e1 = 6; r0 = 10; r1 = 8; }
      else if (f === 2) { nx = -G.ax * nh; ny = -G.ay * nh; pts = HIP_F2; e0 = 6; e1 = 0; r0 = 8; r1 = 8; }
      else { nx = G.ax * nh; ny = G.ay * nh; pts = HIP_F3; e0 = 2; e1 = 4; r0 = 10; r1 = 10; }
      if (nx * -ux + ny * -uy + nz <= 0) continue;
      const diffuse = Math.max(0, -nx * dx - ny * dy + nz * .9) / 1.34536, band = diffuse < .56 ? 0 : diffuse < .74 ? 1 : 2;
      ctx.fillStyle = b.roofStyles[band];
      ctx.beginPath(); ctx.moveTo(P[pts[0]], P[pts[0] + 1]);
      for (let q = 1; q < pts.length; q++) ctx.lineTo(P[pts[q]], P[pts[q] + 1]);
      ctx.closePath(); ctx.fill();
      if (DETAIL) {
        const courses = Math.max(3, Math.min(14, Math.round(G.hh / (0.75 * UK))));
        ctx.strokeStyle = b.shingleStyles[band]; ctx.lineWidth = Math.max(1, .12 * UK); ctx.beginPath();
        for (let q = 1; q < courses; q++) {
          const t = q / courses;
          ctx.moveTo(P[e0] + (P[r0] - P[e0]) * t, P[e0 + 1] + (P[r0 + 1] - P[e0 + 1]) * t);
          ctx.lineTo(P[e1] + (P[r1] - P[e1]) * t, P[e1 + 1] + (P[r1 + 1] - P[e1 + 1]) * t);
        }
        ctx.stroke();
      }
      ctx.beginPath(); ctx.moveTo(P[pts[0]], P[pts[0] + 1]);
      for (let q = 1; q < pts.length; q++) ctx.lineTo(P[pts[q]], P[pts[q] + 1]);
      ctx.closePath();
      ctx.strokeStyle = edge ? 'rgba(26,22,38,.85)' : 'rgba(26,22,38,.6)'; ctx.lineWidth = edge ? 1.6 : 1.1; ctx.stroke();
    }
    if (r[0] !== r[2] || r[1] !== r[3]) { ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(P[8], P[9]); ctx.lineTo(P[10], P[11]); ctx.stroke(); }
    if (b.chimney >= 0) {
      const f = b.chimney, h5 = .45 * UK, zc = zr + .4 * UK;
      const x = r[0] + (r[2] - r[0]) * f - G.ay * G.hh * .3, y = r[1] + (r[3] - r[1]) * f + G.ax * G.hh * .3;
      ctx.fillStyle = 'rgb(126,64,50)'; ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.rect(x - h5 + ux * zc, y - h5 + uy * zc, 2 * h5, 2 * h5); ctx.fill(); ctx.stroke();
    }
    stats.roofs++;
  }
  // The four slopes' corners, as offsets into the projected points: the long
  // sides are trapezoids up to the ridge, the ends triangles up to its tips.
  const HIP_F0 = [0, 2, 10, 8], HIP_F1 = [4, 6, 8, 10], HIP_F2 = [6, 0, 8], HIP_F3 = [2, 4, 10];

  // ---- Street furniture: traffic signals, stop and yield signs -------------------------
  // Baked by tools/city/junctions: one record for each controlled approach of a
  // junction -- a mast-arm signal on its far-right corner, or a stop or yield
  // sign on its near right -- and the stop line painted across its lanes.
  // Signals run a two-phase cycle (each junction offset from its neighbours),
  // and between 1 and 5 am flash amber on the main street, red across it.
  // Everything here stands in the depth pass like a lamp: a post, a capped
  // lean, and what it carries at the top.
  let furn = null;
  const SIG_GREEN = 13, SIG_AMBER = 3, SIG_CLEAR = 2, SIG_CYCLE = 2 * (SIG_GREEN + SIG_AMBER + SIG_CLEAR);
  const SIG_LIT = ['rgb(255,66,54)', 'rgb(255,188,44)', 'rgb(74,242,124)'];
  const SIG_DIM = ['rgb(72,28,26)', 'rgb(78,60,24)', 'rgb(24,64,38)'];
  const SIG_HALO = ['rgba(255,80,60,.30)', 'rgba(255,196,60,.30)', 'rgba(80,255,140,.30)'];
  function prepFurniture() {
    furn = [];
    const F = A.furniture || [];
    for (let i = 0; i < F.length; i++) {
      const f = F[i];
      furn.push({ cityShell: true, furniture: true, kind: f[0], x: f[1], y: f[2], w: 10, h: 10, sj: f[3], ph: f[4],
        mx: f[5] / 1000, my: f[6] / 1000, ml: f[7], fx: f[8] / 1000, fy: f[9] / 1000,
        bar: f[10] === f[12] && f[11] === f[13] ? null : [f[10], f[11], f[12], f[13]],
        heads: f[14] !== undefined ? f[14] : f[0] === 0 ? 2 : 0, _depthKey: f[2] });
    }
  }
  // A signal head's state: 0 red, 1 amber, 2 green, 3 dark (the off beat of a flash).
  function signalState(sj, ph) {
    const sig = A.signals && A.signals[sj], off = sig ? sig[2] / 1000 : 0;
    const t = (typeof millis === 'function' ? +millis() || 0 : 0) / 1000;
    const cal = typeof worldCalendar === 'function' ? worldCalendar() : null, h = cal ? cal.hour : 12;
    if (h >= 1 && h < 5) return Math.floor(t * 1.6 + off * 7) % 2 ? 3 : (ph === 0 ? 1 : 0);
    let u = (t + off * SIG_CYCLE) % SIG_CYCLE;
    if (ph === 1) u = (u + SIG_CYCLE / 2) % SIG_CYCLE;
    return u < SIG_GREEN ? 2 : u < SIG_GREEN + SIG_AMBER ? 1 : 0;
  }
  // The furniture standing in the view, for the depth pass.
  function collectFurniture(masses) {
    if (!furn || !furn.length) return;
    const ch = A.chunk, pad = 60;
    const L = viewLeft - pad, R = viewRight + pad, T = viewTop - pad, B = viewBottom + pad;
    const c0 = Math.max(0, Math.floor(L / ch) - grid.cx0), c1 = Math.min(grid.cols - 1, Math.floor(R / ch) - grid.cx0);
    const r0 = Math.max(0, Math.floor(T / ch) - grid.cy0), r1 = Math.min(grid.rows - 1, Math.floor(B / ch) - grid.cy0);
    for (let j = r0; j <= r1; j++) for (let i = c0; i <= c1; i++) {
      const c = cells[j * grid.cols + i], v = c && c.f;
      if (!v) continue;
      for (let q = 0; q < v.length; q++) {
        const f = furn[v[q]];
        if (f.kind === 3 || f.x < L || f.x > R || f.y < T || f.y > B) continue;
        f._depthKey = f.y;
        masses.push(f);
      }
    }
  }
  function drawFurniture(ctx, f) {
    if (f.fallen) { drawFallenFurniture(ctx, f); stats.furniture++; return; }
    // A post leans like a lamp: enough to stand up, capped before it falls over.
    massLean(f.x, f.y, 1, lean);
    const sig = f.kind === 0, H = (sig ? 7 : 2.6) * UK, cap = sig ? 22 : 13;
    let ox = lean[0] * LEAN_K * H, oy = lean[1] * LEAN_K * H;
    const m = Math.hypot(ox, oy);
    if (m > cap) { ox *= cap / m; oy *= cap / m; }
    const tx = f.x + ox, ty = f.y + oy;
    ctx.save();
    try {
      ctx.globalAlpha = 1; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.beginPath(); ctx.arc(f.x + 1.5, f.y + 2, (sig ? .55 : .3) * UK, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgb(46,48,52)'; ctx.beginPath(); ctx.arc(f.x, f.y, (sig ? .42 : .2) * UK, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgb(56,58,64)'; ctx.lineWidth = (sig ? .34 : .14) * UK;
      ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(tx, ty); ctx.stroke();
      if (sig) drawSignalHeads(ctx, f, tx, ty); else drawSignPlate(ctx, f, tx, ty);
    } finally { ctx.restore(); }
    stats.furniture++;
  }
  // The mast arm out over the approach's lanes and its heads, one over each
  // lane: three lamps laid along the way the head faces, the lit one bright
  // (and haloed after dark). A signal with no mast carries its head on the post.
  function drawSignalHeads(ctx, f, tx, ty) {
    const mast = f.ml > 1, ex = tx + f.mx * f.ml, ey = ty + f.my * f.ml;
    if (mast) {
      ctx.strokeStyle = CEL_INK; ctx.lineWidth = .3 * UK; ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.strokeStyle = 'rgb(84,88,96)'; ctx.lineWidth = .18 * UK; ctx.stroke();
    }
    const st = signalState(f.sj, f.ph), night = (typeof sceneLightDaylight === 'function' ? sceneLightDaylight() : 1) < .48;
    const fx = f.fx, fy = f.fy, px = -fy, py = fx, L = .7 * UK, W = .3 * UK, r = .19 * UK;
    const n = mast ? Math.max(1, f.heads) : 1;
    for (let hk = 0; hk < n; hk++) {
      const k = mast ? .32 + .64 * (hk + .5) / n : 0, hx = tx + f.mx * f.ml * k, hy = ty + f.my * f.ml * k;
      ctx.fillStyle = 'rgb(26,28,32)'; ctx.beginPath();
      ctx.moveTo(hx - fx * L - px * W, hy - fy * L - py * W); ctx.lineTo(hx + fx * L - px * W, hy + fy * L - py * W);
      ctx.lineTo(hx + fx * L + px * W, hy + fy * L + py * W); ctx.lineTo(hx - fx * L + px * W, hy - fy * L + py * W); ctx.closePath();
      ctx.fill(); ctx.strokeStyle = 'rgb(214,176,40)'; ctx.lineWidth = .06 * UK; ctx.stroke();
      for (let lamp = 0; lamp < 3; lamp++) {
        const s = (lamp - 1) * L * .64, lx = hx - fx * s, ly = hy - fy * s, lit = st === lamp;
        if (lit && night) { ctx.fillStyle = SIG_HALO[lamp]; ctx.beginPath(); ctx.arc(lx, ly, r * 4.2, 0, TAU); ctx.fill(); }
        ctx.fillStyle = lit ? SIG_LIT[lamp] : SIG_DIM[lamp]; ctx.beginPath(); ctx.arc(lx, ly, r, 0, TAU); ctx.fill();
      }
    }
  }
  // A sign plate faces the camera: a red octagon with its white rim and band,
  // or a white triangle point-down with a red border.
  function drawSignPlate(ctx, f, tx, ty) {
    const r = .46 * UK;
    ctx.beginPath();
    if (f.kind === 1) for (let k = 0; k < 8; k++) { const a = (k + .5) * Math.PI / 4; ctx.lineTo(tx + Math.cos(a) * r, ty + Math.sin(a) * r); }
    else { ctx.moveTo(tx - r, ty - r * .62); ctx.lineTo(tx + r, ty - r * .62); ctx.lineTo(tx, ty + r * .95); }
    ctx.closePath();
    ctx.fillStyle = f.kind === 1 ? 'rgb(204,30,36)' : 'rgb(246,244,238)'; ctx.fill();
    ctx.strokeStyle = CEL_INK; ctx.lineWidth = .1 * UK; ctx.stroke();
    if (f.kind === 1) {
      ctx.strokeStyle = 'rgb(246,244,238)'; ctx.lineWidth = .06 * UK; ctx.stroke();
      ctx.fillStyle = 'rgb(246,244,238)'; ctx.fillRect(tx - r * .58, ty - r * .13, r * 1.16, r * .26);
    } else {
      ctx.strokeStyle = 'rgb(204,30,36)'; ctx.lineWidth = .09 * UK; ctx.stroke();
    }
  }
  // Knocked over by a car (knockOverPole in game.js): the post swings down to
  // lie along the ground the way it was struck, over half a second. A
  // signal's mast lies beside it with its heads dark; a sign's plate lies
  // face up at the end of its post.
  function drawFallenFurniture(ctx, f) {
    const fl = f.fallen, sig = f.kind === 0, H = (sig ? 7 : 2.6) * UK;
    const t = Math.min(1, Math.max(0, ((typeof millis === 'function' ? +millis() || 0 : 0) - fl.t0) / 450)), e = t * t;
    massLean(f.x, f.y, 1, lean);
    let ox = lean[0] * LEAN_K * H, oy = lean[1] * LEAN_K * H;
    const cap = sig ? 22 : 13, m = Math.hypot(ox, oy);
    if (m > cap) { ox *= cap / m; oy *= cap / m; }
    const tx = f.x + ox + (fl.dx * H - ox) * e, ty = f.y + oy + (fl.dy * H - oy) * e;
    ctx.save();
    try {
      ctx.globalAlpha = 1; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.fillStyle = 'rgb(46,48,52)'; ctx.beginPath(); ctx.arc(f.x, f.y, (sig ? .42 : .2) * UK, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgb(56,58,64)'; ctx.lineWidth = (sig ? .34 : .14) * UK;
      ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(tx, ty); ctx.stroke();
      if (sig) {
        // The mast across the post's end, and its heads, dark.
        const mx = -fl.dy, my = fl.dx, ml = f.ml * (.4 + .6 * e) || 3 * UK;
        ctx.strokeStyle = CEL_INK; ctx.lineWidth = .3 * UK; ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(tx + mx * ml, ty + my * ml); ctx.stroke();
        ctx.fillStyle = 'rgb(26,28,32)';
        for (let k = 0; k < Math.max(1, f.heads); k++) {
          const q = (.4 + .5 * (k + .5) / Math.max(1, f.heads)) * ml;
          ctx.beginPath(); ctx.arc(tx + mx * q, ty + my * q, .4 * UK, 0, TAU); ctx.fill();
        }
      } else {
        const r = .46 * UK;
        ctx.beginPath();
        if (f.kind === 1) for (let k = 0; k < 8; k++) { const a = (k + .5) * Math.PI / 4; ctx.lineTo(tx + Math.cos(a) * r, ty + Math.sin(a) * r); }
        else { ctx.moveTo(tx - r, ty - r * .62); ctx.lineTo(tx + r, ty - r * .62); ctx.lineTo(tx, ty + r * .95); }
        ctx.closePath(); ctx.fillStyle = f.kind === 1 ? 'rgb(204,30,36)' : 'rgb(246,244,238)'; ctx.fill();
        ctx.strokeStyle = CEL_INK; ctx.lineWidth = .1 * UK; ctx.stroke();
      }
    } finally { ctx.restore(); }
  }
  // The district's own lamps and posts stay down once knocked down, for as long
  // as the district is loaded: a lamp by its prop, a post on its furniture.
  const fallenProps = new Map();
  function poleKnocked(b) {
    if (!b || !b.fallen) return;
    const done = { dx: b.fallen.dx, dy: b.fallen.dy, t0: b.fallen.t0 };
    if (b.propId !== undefined) fallenProps.set(b.propId, done);
    if (b.furnId !== undefined && furn && furn[b.furnId]) furn[b.furnId].fallen = done;
  }
  // The stop lines, for the furniture within reach of [L, R] x [T, B].
  function drawStopBars(ctx, L, T, R, B) {
    if (!furn || !furn.length) return;
    const ch = A.chunk, pad = 450;
    const c0 = Math.max(0, Math.floor((L - pad) / ch) - grid.cx0), c1 = Math.min(grid.cols - 1, Math.floor((R + pad) / ch) - grid.cx0);
    const r0 = Math.max(0, Math.floor((T - pad) / ch) - grid.cy0), r1 = Math.min(grid.rows - 1, Math.floor((B + pad) / ch) - grid.cy0);
    let any = false;
    ctx.beginPath();
    for (let j = r0; j <= r1; j++) for (let i = c0; i <= c1; i++) {
      const c = cells[j * grid.cols + i], v = c && c.f;
      if (!v) continue;
      for (let q = 0; q < v.length; q++) {
        const b = furn[v[q]].bar;
        if (!b || Math.max(b[0], b[2]) < L || Math.min(b[0], b[2]) > R || Math.max(b[1], b[3]) < T || Math.min(b[1], b[3]) > B) continue;
        ctx.moveTo(b[0], b[1]); ctx.lineTo(b[2], b[3]); any = true;
      }
    }
    if (!any) return;
    ctx.strokeStyle = 'rgba(240,240,232,.92)'; ctx.lineWidth = .45 * UK; ctx.lineCap = 'butt'; ctx.stroke(); ctx.lineCap = 'round';
  }

  // ---- Park set pieces: the band shell, the name signs, the riverwalks -----------------
  // Baked by bake-joliet's parks section: Bicentennial Park's band shell, each
  // named park's sign at its gates, and the promenade a park keeps along the
  // water -- pavers and an iron railing on the wall here; its lanterns and
  // benches are ordinary lamp and bench props.
  let pieces = null, gsQ = null;
  // Sized in real metres, so set once the asset has said how big one is.
  let WALK_W = 90, GRATE_DASH = NO_DASH, RAIL_DASH = NO_DASH, MERLONS = NO_DASH;
  function prepPieces() {
    WALK_W = 4.5 * UK; GRATE_DASH = [.14 * UK, .5 * UK]; RAIL_DASH = [.3 * UK, 1.7 * UK]; MERLONS = [.9 * UK, .8 * UK];
    pieces = [];
    for (const q of A.pieces || []) {
      const fx = Math.cos(q[3]), fy = Math.sin(q[3]), hd = q[4], hw = q[5];
      const ex = Math.abs(fx) * hd + Math.abs(fy) * hw, ey = Math.abs(fy) * hd + Math.abs(fx) * hw;
      pieces.push({ cityShell: true, piece: true, kind: q[0], x: q[1], y: q[2], fx, fy, hd, hw, ex, ey,
        text: q[6] >= 0 && A.pieceText ? A.pieceText[q[6]] : '', w: 2 * ex, h: 2 * ey, _depthKey: q[2] + ey });
    }
    gsQ = new Uint32Array((A.walks || []).length);
    for (const w of A.walks || []) { w.mid = offsetLine(w.p, w.s * WALK_W / 2); w.rail = offsetLine(w.p, w.s * .8 * UK); }
  }
  // The pieces standing in the view, for the depth pass.
  function collectPieces(masses) {
    if (!pieces || !pieces.length) return;
    const ch = A.chunk, pad = 320;
    const L = viewLeft - pad, R = viewRight + pad, T = viewTop - pad, B = viewBottom + pad;
    const c0 = Math.max(0, Math.floor(L / ch) - grid.cx0), c1 = Math.min(grid.cols - 1, Math.floor(R / ch) - grid.cx0);
    const r0 = Math.max(0, Math.floor(T / ch) - grid.cy0), r1 = Math.min(grid.rows - 1, Math.floor(B / ch) - grid.cy0);
    for (let j = r0; j <= r1; j++) for (let i = c0; i <= c1; i++) {
      const c = cells[j * grid.cols + i], v = c && c.k;
      if (!v) continue;
      for (let q = 0; q < v.length; q++) {
        const b = pieces[v[q]];
        if (b.x + b.ex < L || b.x - b.ex > R || b.y + b.ey < T || b.y - b.ey > B) continue;
        masses.push(b);
      }
    }
  }
  function drawPiece(ctx, b) {
    massLean(b.x, b.y, 1, lean);
    const ux = lean[0] * LEAN_K, uy = lean[1] * LEAN_K;
    ctx.save();
    try {
      ctx.globalAlpha = 1; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.setLineDash(NO_DASH);
      if (b.kind === 0) drawBandShell(ctx, b, ux, uy);
      else if (b.kind === 2) drawGrandFountain(ctx, b, ux, uy);
      else if (b.kind === 3) drawTenderHouse(ctx, b, ux, uy);
      else if (b.kind === 4) drawLiftTower(ctx, b, ux, uy);
      else drawParkSign(ctx, b, ux, uy);
    } finally { ctx.restore(); }
    stats.pieces++;
  }
  // The sun, as the shells see it: from the side the shadows leave, high up.
  function sunVec(out) {
    const dx = typeof LIGHT_DX === 'number' ? LIGHT_DX : .6, dy = typeof LIGHT_DY === 'number' ? LIGHT_DY : .8, m = Math.hypot(dx, dy, 1.1);
    out[0] = -dx / m; out[1] = -dy / m; out[2] = 1.1 / m;
    return out;
  }
  const SUN = [0, 0, 1];
  const shade = (c, k) => 'rgb(' + Math.min(255, c[0] * k | 0) + ',' + Math.min(255, c[1] * k | 0) + ',' + Math.min(255, c[2] * k | 0) + ')';
  // A box's upright faces, the ones the lean shows, between heights z0 and
  // z1(u) (a sloped top), in the frame (f, r) at (x, y).
  function drawBoxSides(ctx, b, ux, uy, hd, hw, zAt, col) {
    const fx = b.fx, fy = b.fy, rx = -fy, ry = fx;
    sunVec(SUN);
    for (const [nu, nv] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = fx * nu + rx * nv, ny = fy * nu + ry * nv;
      if (nx * ux + ny * uy >= 0) continue;
      const lit = .62 + .38 * Math.max(0, nx * SUN[0] + ny * SUN[1]) / Math.hypot(SUN[0], SUN[1]);
      const a = nu ? [nu * hd, -hw] : [-hd, nv * hw], c = nu ? [nu * hd, hw] : [hd, nv * hw];
      const za0 = zAt(a[0]), zc0 = zAt(c[0]);
      const P = (u, v, z) => [b.x + fx * u + rx * v + ux * z, b.y + fy * u + ry * v + uy * z];
      const p0 = P(a[0], a[1], 0), p1 = P(c[0], c[1], 0), p2 = P(c[0], c[1], zc0), p3 = P(a[0], a[1], za0);
      ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.lineTo(p3[0], p3[1]); ctx.closePath();
      ctx.fillStyle = shade(col, lit); ctx.fill(); ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1.2; ctx.stroke();
    }
  }
  // Bicentennial Park's band shell: a stage and, over its back half, a quarter
  // dome of white ribbed panels opening onto the lawn, lit warm inside after
  // dark. The dome is drawn panel by panel, far ones first, each shaded by the
  // sun: its outside where the camera sees the outside, its inside through
  // the opening.
  const BS_NT = 10, BS_NP = 4, bsQ = [];
  function drawBandShell(ctx, b, ux, uy) {
    const fx = b.fx, fy = b.fy, rx = -fy, ry = fx, hd = b.hd, hw = b.hw;
    const R = hw * .96, zs = 1.1 * UK, Hs = R * 1.15, uo = -(hd - R);
    const night = (typeof sceneLightDaylight === 'function' ? sceneLightDaylight() : 1) < .48;
    // The stage: its sides, then its boards.
    drawBoxSides(ctx, b, ux, uy, hd, hw, () => zs, [150, 146, 138]);
    const P = (u, v, z) => [b.x + fx * u + rx * v + ux * z, b.y + fy * u + ry * v + uy * z];
    const d0 = P(-hd, -hw, zs), d1 = P(hd, -hw, zs), d2 = P(hd, hw, zs), d3 = P(-hd, hw, zs);
    ctx.beginPath(); ctx.moveTo(d0[0], d0[1]); ctx.lineTo(d1[0], d1[1]); ctx.lineTo(d2[0], d2[1]); ctx.lineTo(d3[0], d3[1]); ctx.closePath();
    ctx.fillStyle = night ? 'rgb(150,112,74)' : 'rgb(128,96,66)'; ctx.fill(); ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1.2; ctx.stroke();
    // The dome's panels, each with its depth toward the camera.
    sunVec(SUN);
    bsQ.length = 0;
    const dx = -ux, dy = -uy;
    for (let i = 0; i < BS_NT; i++) for (let j = 0; j < BS_NP; j++) {
      const t0 = Math.PI / 2 + Math.PI * i / BS_NT, t1 = Math.PI / 2 + Math.PI * (i + 1) / BS_NT;
      const p0 = Math.PI / 2 * j / BS_NP, p1 = Math.PI / 2 * (j + 1) / BS_NP, tm = (t0 + t1) / 2, pm = (p0 + p1) / 2;
      const cu = Math.cos(pm) * Math.cos(tm), cv = Math.cos(pm) * Math.sin(tm);
      let nx = (cu * fx + cv * rx) / R, ny = (cu * fy + cv * ry) / R, nz = Math.sin(pm) / Hs;
      const nm = Math.hypot(nx, ny, nz); nx /= nm; ny /= nm; nz /= nm;
      const facing = nx * dx + ny * dy + nz;
      const mu = uo + R * cu, mv = R * cv, mz = zs + Hs * Math.sin(pm);
      const wx = b.x + fx * mu + rx * mv, wy = b.y + fy * mu + ry * mv;
      bsQ.push([wx * dx + wy * dy + mz, i, j, facing > 0 ? 1 : 0, nx, ny, nz]);
    }
    bsQ.sort((p, q) => p[0] - q[0]);
    const corner = (t, ph) => P(uo + R * Math.cos(ph) * Math.cos(t), R * Math.cos(ph) * Math.sin(t), zs + Hs * Math.sin(ph));
    ctx.lineWidth = Math.max(1, .07 * UK);
    for (const q of bsQ) {
      const i = q[1], j = q[2], outer = q[3];
      const t0 = Math.PI / 2 + Math.PI * i / BS_NT, t1 = Math.PI / 2 + Math.PI * (i + 1) / BS_NT;
      const p0 = Math.PI / 2 * j / BS_NP, p1 = Math.PI / 2 * (j + 1) / BS_NP;
      const a = corner(t0, p0), c = corner(t1, p0), e = corner(t1, p1), g = corner(t0, p1);
      const s = Math.max(0, (outer ? 1 : -1) * (q[4] * SUN[0] + q[5] * SUN[1] + q[6] * SUN[2]));
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(e[0], e[1]); ctx.lineTo(g[0], g[1]); ctx.closePath();
      const rib = (i % 2 ? .93 : 1) * (j === 0 ? .9 : 1);
      ctx.fillStyle = outer ? shade([232, 232, 224], (.42 + .66 * s) * rib) : night ? shade([255, 214, 150], .82 + .18 * s) : shade([238, 230, 210], (.66 + .34 * s) * rib);
      ctx.fill();
      ctx.strokeStyle = outer ? 'rgba(60,62,70,.35)' : 'rgba(120,96,60,.3)'; ctx.stroke();
    }
    // The lip of the opening, in one line over the panels' edges.
    ctx.beginPath();
    for (let k = 0; k <= 2 * BS_NP; k++) {
      const ph = Math.PI / 2 * (k <= BS_NP ? k / BS_NP : (2 * BS_NP - k) / BS_NP), t = k <= BS_NP ? Math.PI / 2 : 3 * Math.PI / 2;
      const p = corner(t, ph);
      if (k) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]);
    }
    ctx.strokeStyle = CEL_INK; ctx.lineWidth = Math.max(2, .3 * UK); ctx.stroke();
    ctx.strokeStyle = 'rgb(246,244,236)'; ctx.lineWidth = Math.max(1, .14 * UK); ctx.stroke();
  }
  // A park's name at its gates: a limestone plinth whose top slopes up from the
  // street, and on that top its panel -- park green, the name in cream capitals,
  // laid to read the right way up on screen.
  const nameSprites = new Map();
  function nameSprite(text) {
    let cv = nameSprites.get(text);
    if (cv !== undefined) return cv;
    cv = null;
    try {
      if (typeof document !== 'undefined' && document.createElement) {
        const words = text.toUpperCase().split(/\s+/);
        let lines = [words.join(' ')];
        if (lines[0].length > 14 && words.length > 1) {
          let best = 1, bd = Infinity;
          for (let k = 1; k < words.length; k++) { const d = Math.abs(words.slice(0, k).join(' ').length - words.slice(k).join(' ').length); if (d < bd) { bd = d; best = k; } }
          lines = [words.slice(0, best).join(' '), words.slice(best).join(' ')];
        }
        const W = 512, H = 148, c = document.createElement('canvas');
        c.width = W; c.height = H;
        const q = c.getContext('2d');
        if (q) {
          q.fillStyle = 'rgb(36,70,50)'; q.fillRect(0, 0, W, H);
          q.strokeStyle = 'rgb(206,176,98)'; q.lineWidth = 8; q.strokeRect(10, 10, W - 20, H - 20);
          q.fillStyle = 'rgb(242,230,190)'; q.textAlign = 'center'; q.textBaseline = 'middle';
          const px = lines.length > 1 ? 46 : 58;
          q.font = '700 ' + px + 'px Georgia, serif';
          lines.forEach((l, k) => q.fillText(l, W / 2, H / 2 + (k - (lines.length - 1) / 2) * px * 1.08, W - 44));
          cv = c;
        }
      }
    } catch (e) { cv = null; }
    nameSprites.set(text, cv);
    return cv;
  }
  function drawParkSign(ctx, b, ux, uy) {
    const fx = b.fx, fy = b.fy, rx = -fy, ry = fx, hd = b.hd, hw = b.hw, z0 = .55 * UK, z1 = 1.35 * UK;
    // The top runs from z1 at the back down to z0 at the street side.
    const zAt = (u) => z1 + (z0 - z1) * (u + hd) / (2 * hd);
    drawBoxSides(ctx, b, ux, uy, hd, hw, zAt, [204, 194, 170]);
    const P = (u, v, z) => [b.x + fx * u + rx * v + ux * z, b.y + fy * u + ry * v + uy * z];
    const fl = P(hd, -hw, z0), fr = P(hd, hw, z0), br = P(-hd, hw, z1), bl = P(-hd, -hw, z1);
    ctx.beginPath(); ctx.moveTo(fl[0], fl[1]); ctx.lineTo(fr[0], fr[1]); ctx.lineTo(br[0], br[1]); ctx.lineTo(bl[0], bl[1]); ctx.closePath();
    ctx.fillStyle = 'rgb(214,206,186)'; ctx.fill(); ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1.2; ctx.stroke();
    const cv = b.text ? nameSprite(b.text) : null;
    if (!cv) return;
    // The panel inset in the top, its lettering along whichever of its edges
    // runs left to right on screen.
    const k = .86, m = .78;
    const c0 = P(hd * m, -hw * k, z0 + (z1 - z0) * (1 - m) / 2), c1 = P(hd * m, hw * k, z0 + (z1 - z0) * (1 - m) / 2);
    const c3 = P(-hd * m, -hw * k, z1 - (z1 - z0) * (1 - m) / 2);
    let ox = c0[0], oy = c0[1], ax = c1[0] - c0[0], ay = c1[1] - c0[1], bx = c3[0] - c0[0], by = c3[1] - c0[1];
    if (Math.abs(ax) >= Math.abs(ay) ? ax < 0 : ay < 0) { ox += ax; oy += ay; ax = -ax; ay = -ay; }
    // Down the lettering is clockwise from along it.
    if (ax * by - ay * bx < 0) { ox += bx; oy += by; bx = -bx; by = -by; }
    ctx.save();
    ctx.transform(ax / cv.width, ay / cv.width, bx / cv.height, by / cv.height, ox, oy);
    ctx.drawImage(cv, 0, 0);
    ctx.restore();
  }
  // A grand fountain (one the map draws 12 m or more across): a limestone basin,
  // its water rippling out from a two-tier bowl whose spray stands high, and a
  // ring of jets arcing in from the rim; lit from under the water after dark.
  const FJ = 8;
  function drawGrandFountain(ctx, b, ux, uy) {
    const r = b.hw, zc = .6 * UK, zw = .42 * UK, x = b.x, y = b.y;
    const t = (typeof millis === 'function' ? +millis() || 0 : 0) / 1000;
    const night = (typeof sceneLightDaylight === 'function' ? sceneLightDaylight() : 1) < .48;
    const C = (cx, cy, rad, z) => { ctx.beginPath(); ctx.arc(cx + ux * z, cy + uy * z, rad, 0, TAU); };
    // The basin wall (its side, where the lean shows it), its coping, the water.
    C(x, y, r, 0); ctx.fillStyle = 'rgb(150,142,126)'; ctx.fill();
    C(x, y, r, zc); ctx.fillStyle = 'rgb(206,198,178)'; ctx.fill(); ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1.2; ctx.stroke();
    C(x, y, r - .9 * UK, zw); ctx.fillStyle = night ? 'rgb(86,170,196)' : 'rgb(78,142,170)'; ctx.fill();
    ctx.strokeStyle = 'rgba(30,58,72,.55)'; ctx.lineWidth = .25 * UK; ctx.stroke();
    // Ripples running out from the middle.
    ctx.lineWidth = .12 * UK;
    for (let k = 0; k < 4; k++) {
      const q = (t * .22 + k / 4) % 1;
      ctx.strokeStyle = 'rgba(214,240,250,' + (.5 * (1 - q)).toFixed(3) + ')';
      C(x, y, (r - 1 * UK) * (.3 + .7 * q), zw); ctx.stroke();
    }
    // The ring of jets: each an arc from the rim into the water, its drops
    // running down it.
    const rj = r - .6 * UK, land = r * .42, peak = 2.2 * UK;
    for (let k = 0; k < FJ; k++) {
      const a = k / FJ * TAU, ca = Math.cos(a), sa = Math.sin(a);
      const sx = x + ca * rj, sy = y + sa * rj, ex = x + ca * land, ey = y + sa * land;
      const mx = (sx + ex) / 2, my = (sy + ey) / 2;
      ctx.beginPath(); ctx.moveTo(sx + ux * zc, sy + uy * zc);
      ctx.quadraticCurveTo(mx + ux * (peak * 2 - (zc + zw) / 2), my + uy * (peak * 2 - (zc + zw) / 2), ex + ux * zw, ey + uy * zw);
      ctx.strokeStyle = 'rgba(236,248,255,.55)'; ctx.lineWidth = .3 * UK; ctx.stroke();
      ctx.fillStyle = 'rgba(244,252,255,.85)';
      for (let d = 0; d < 3; d++) {
        const s = (t * .9 + d / 3 + k * .13) % 1, u1 = 1 - s;
        const px = u1 * u1 * sx + 2 * u1 * s * mx + s * s * ex, py = u1 * u1 * sy + 2 * u1 * s * my + s * s * ey;
        const pz = u1 * u1 * zc + 2 * u1 * s * (peak * 2 - (zc + zw) / 2) + s * s * zw;
        ctx.beginPath(); ctx.arc(px + ux * pz, py + uy * pz, .16 * UK, 0, TAU); ctx.fill();
      }
      ctx.fillStyle = 'rgba(236,248,255,.45)';
      ctx.beginPath(); ctx.arc(ex + ux * zw, ey + uy * zw, (.35 + .12 * Math.sin(t * 6 + k)) * UK, 0, TAU); ctx.fill();
    }
    // The bowls on their column, the lower one catching what spills.
    const tiers = [[r * .3, 1.0 * UK], [r * .15, 1.9 * UK]];
    for (const [br, bz] of tiers) {
      C(x, y, br * .2, bz - .5 * UK); ctx.fillStyle = 'rgb(168,160,142)'; ctx.fill();
      C(x, y, br, bz); ctx.fillStyle = 'rgb(198,190,170)'; ctx.fill(); ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1; ctx.stroke();
      C(x, y, br * .78, bz); ctx.fillStyle = night ? 'rgb(120,196,220)' : 'rgb(110,170,196)'; ctx.fill();
    }
    // The spray from the top bowl, standing up and falling back in a veil.
    const z0 = 1.9 * UK, z1 = (3.8 + .25 * Math.sin(t * 3.1)) * UK;
    ctx.beginPath(); ctx.moveTo(x + ux * z0, y + uy * z0); ctx.lineTo(x + ux * z1, y + uy * z1);
    ctx.strokeStyle = 'rgba(244,252,255,.8)'; ctx.lineWidth = .45 * UK; ctx.stroke();
    C(x, y, r * .2, (z0 + z1) / 2); ctx.strokeStyle = 'rgba(236,248,255,.35)'; ctx.lineWidth = .2 * UK; ctx.stroke();
    C(x, y, .5 * UK, z1); ctx.fillStyle = 'rgba(250,254,255,.9)'; ctx.fill();
  }

  // A bascule's tender's house: two storeys of limestone with a window all
  // round each, under a copper pyramid roof.
  function drawTenderHouse(ctx, b, ux, uy) {
    const hd = b.hd, hw = b.hw, zt = 6.2 * UK, zr = zt + 2.4 * UK;
    drawBoxSides(ctx, b, ux, uy, hd, hw, () => zt, [204, 194, 170]);
    const fx = b.fx, fy = b.fy, rx = -fy, ry = fx;
    const P = (u, v, z) => [b.x + fx * u + rx * v + ux * z, b.y + fy * u + ry * v + uy * z];
    const night = (typeof sceneLightDaylight === 'function' ? sceneLightDaylight() : 1) < .48;
    // A window in each face the lean shows, upstairs where the tender sits.
    for (const [nu, nv] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = fx * nu + rx * nv, ny = fy * nu + ry * nv;
      if (nx * ux + ny * uy >= 0) continue;
      const cu = nu * hd, cv = nv * hw, au = nv ? .55 * hd : 0, av = nu ? .55 * hw : 0;
      const a = P(cu - au, cv - av, 3.6 * UK), c = P(cu + au, cv + av, 3.6 * UK), e = P(cu + au, cv + av, 5.4 * UK), g = P(cu - au, cv - av, 5.4 * UK);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(e[0], e[1]); ctx.lineTo(g[0], g[1]); ctx.closePath();
      ctx.fillStyle = night ? 'rgb(255,206,128)' : 'rgb(72,104,122)'; ctx.fill(); ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1; ctx.stroke();
    }
    // The roof: four faces up to its point, the far ones first, each by the sun.
    sunVec(SUN);
    const apex = P(0, 0, zr), cs = [P(hd, -hw, zt), P(hd, hw, zt), P(-hd, hw, zt), P(-hd, -hw, zt)];
    const faces = [];
    for (let k = 0; k < 4; k++) {
      const a = cs[k], c = cs[(k + 1) % 4], mu = [hd, 0, -hd, 0][k], mv = [0, hw, 0, -hw][k];
      const nx = fx * Math.sign(mu) + rx * Math.sign(mv), ny = fy * Math.sign(mu) + ry * Math.sign(mv);
      faces.push([-(nx * ux + ny * uy), a, c, nx, ny]);
    }
    faces.sort((p, q) => p[0] - q[0]);
    for (const [, a, c, nx, ny] of faces) {
      const lit = Math.max(0, nx * SUN[0] + ny * SUN[1]) / Math.hypot(SUN[0], SUN[1]);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(apex[0], apex[1]); ctx.closePath();
      ctx.fillStyle = SPIRE_STYLES[lit < .3 ? 0 : lit < .7 ? 1 : 2]; ctx.fill(); ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1.2; ctx.stroke();
    }
  }
  // A lift span's tower: four steel legs braced in X's on the faces the lean
  // shows, and the machinery house on top where the cables turn.
  function drawLiftTower(ctx, b, ux, uy) {
    const hd = b.hd, hw = b.hw, H = 22 * UK, fx = b.fx, fy = b.fy, rx = -fy, ry = fx;
    const P = (u, v, z) => [b.x + fx * u + rx * v + ux * z, b.y + fy * u + ry * v + uy * z];
    const legs = [[hd, -hw], [hd, hw], [-hd, hw], [-hd, -hw]];
    ctx.lineCap = 'butt';
    // The bracing, on each face the camera sees.
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      const [au, av] = legs[k], [cu, cv] = legs[(k + 1) % 4];
      const mu = (au + cu) / 2, mv = (av + cv) / 2, nx = fx * Math.sign(mu) + rx * Math.sign(mv), ny = fy * Math.sign(mu) + ry * Math.sign(mv);
      if (nx * ux + ny * uy >= 0) continue;
      for (let z = 0; z < H; z += 4 * UK) {
        const z1 = Math.min(H, z + 4 * UK), p0 = P(au, av, z), p1 = P(cu, cv, z1), p2 = P(cu, cv, z), p3 = P(au, av, z1);
        ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.moveTo(p2[0], p2[1]); ctx.lineTo(p3[0], p3[1]);
        ctx.moveTo(p3[0], p3[1]); ctx.lineTo(p1[0], p1[1]);
      }
    }
    ctx.strokeStyle = 'rgb(52,58,62)'; ctx.lineWidth = Math.max(1, .16 * UK); ctx.stroke();
    // The legs.
    ctx.beginPath();
    for (const [u, v] of legs) { const p0 = P(u, v, 0), p1 = P(u, v, H); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); }
    ctx.strokeStyle = CEL_INK; ctx.lineWidth = Math.max(2, .5 * UK); ctx.stroke();
    ctx.strokeStyle = 'rgb(84,94,98)'; ctx.lineWidth = Math.max(1, .3 * UK); ctx.stroke();
    // The machinery house on top, and its roof.
    const fake = { x: b.x + ux * H, y: b.y + uy * H, fx, fy };
    drawBoxSides(ctx, fake, ux, uy, hd * 1.1, hw * 1.05, () => 3 * UK, [96, 104, 108]);
    const t0 = P(hd * 1.1, -hw * 1.05, H + 3 * UK), t1 = P(hd * 1.1, hw * 1.05, H + 3 * UK), t2 = P(-hd * 1.1, hw * 1.05, H + 3 * UK), t3 = P(-hd * 1.1, -hw * 1.05, H + 3 * UK);
    ctx.beginPath(); ctx.moveTo(t0[0], t0[1]); ctx.lineTo(t1[0], t1[1]); ctx.lineTo(t2[0], t2[1]); ctx.lineTo(t3[0], t3[1]); ctx.closePath();
    ctx.fillStyle = 'rgb(118,126,128)'; ctx.fill(); ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.lineCap = 'round';
  }
  // A movable span on its deck: a bascule's leaves of steel grating meeting
  // at a joint in the middle; a lift's span between its two trusses.
  function drawMovableDeck(ctx, d) {
    if (!d.mv || !d.p || d.p.length < 4) return;
    const p = d.p, n = p.length, ax = p[0], ay = p[1], bx = p[n - 2], by = p[n - 1], L = Math.hypot(bx - ax, by - ay);
    if (!(L > 0)) return;
    const tx = (bx - ax) / L, ty = (by - ay) / L, nx = -ty, ny = tx, hw = d.w / 2 - .7 * UK;
    ctx.save();
    try {
      ctx.lineCap = 'butt'; ctx.setLineDash(NO_DASH);
      if (d.mv === 1) {
        ctx.beginPath(); ctx.moveTo(ax + tx * .12 * L, ay + ty * .12 * L); ctx.lineTo(bx - tx * .12 * L, by - ty * .12 * L);
        ctx.strokeStyle = 'rgba(70,80,92,.5)'; ctx.lineWidth = hw * 2; ctx.stroke();
        ctx.setLineDash(GRATE_DASH); ctx.strokeStyle = 'rgba(30,34,40,.45)'; ctx.stroke(); ctx.setLineDash(NO_DASH);
        const mx = (ax + bx) / 2, my = (ay + by) / 2;
        ctx.beginPath(); ctx.moveTo(mx - nx * hw, my - ny * hw); ctx.lineTo(mx + nx * hw, my + ny * hw);
        ctx.strokeStyle = 'rgb(24,26,30)'; ctx.lineWidth = .3 * UK; ctx.stroke();
      } else {
        ctx.beginPath();
        for (const s of [-1, 1]) { ctx.moveTo(ax + nx * s * hw, ay + ny * s * hw); ctx.lineTo(bx + nx * s * hw, by + ny * s * hw); }
        ctx.strokeStyle = 'rgb(46,52,56)'; ctx.lineWidth = .6 * UK; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
        ctx.setLineDash([.3 * UK, 2.6 * UK]); ctx.strokeStyle = 'rgba(46,52,56,.8)'; ctx.lineWidth = hw * 2; ctx.stroke();
      }
    } finally { ctx.setLineDash(NO_DASH); ctx.restore(); }
  }

  // Their shadows: the outline of each, carried along the sun by its height.
  const hullPts = [];
  function pieceShadows(ctx, ox, oy) {
    if (!pieces || !pieces.length) return 0;
    let n = 0;
    const count = pieces.length;
    for (let i = 0; i < count; i++) {
      const b = pieces[i];
      if (b.x + b.ex + 400 < viewLeft || b.x - b.ex - 400 > viewRight || b.y + b.ey + 400 < viewTop || b.y - b.ey - 400 > viewBottom) continue;
      const fx = b.fx, fy = b.fy, rx = -fy, ry = fx;
      hullPts.length = 0;
      const add = (u, v, z) => { hullPts.push([b.x + fx * u + rx * v + ox * z, b.y + fy * u + ry * v + oy * z]); };
      if (b.kind === 0) {
        const R = b.hw * .96, zs = 1.1 * UK, Hs = R * 1.15, uo = -(b.hd - R);
        for (const u of [-b.hd, b.hd]) for (const v of [-b.hw, b.hw]) { add(u, v, 0); add(u, v, zs); }
        for (let i2 = 0; i2 <= 8; i2++) for (let j = 0; j <= 4; j++) {
          const t = Math.PI / 2 + Math.PI * i2 / 8, ph = Math.PI / 2 * j / 4;
          add(uo + R * Math.cos(ph) * Math.cos(t), R * Math.cos(ph) * Math.sin(t), zs + Hs * Math.sin(ph));
        }
      } else if (b.kind === 2) {
        for (let k = 0; k < 12; k++) { const a = k / 12 * TAU, c = Math.cos(a) * b.hw, s2 = Math.sin(a) * b.hw; add(c, s2, 0); add(c, s2, .6 * UK); }
        add(0, 0, 3.8 * UK);
      } else if (b.kind === 3 || b.kind === 4) {
        const zt = b.kind === 3 ? 6.2 * UK : 25 * UK;
        for (const u of [-b.hd, b.hd]) for (const v of [-b.hw, b.hw]) { add(u, v, 0); add(u, v, zt); }
        if (b.kind === 3) add(0, 0, 8.6 * UK);
      } else for (const u of [-b.hd, b.hd]) for (const v of [-b.hw, b.hw]) { add(u, v, 0); add(u, v, u < 0 ? 1.35 * UK : .55 * UK); }
      const h = convexHull(hullPts);
      ctx.beginPath();
      for (let k = 0; k < h.length; k++) { if (k) ctx.lineTo(h[k][0], h[k][1]); else ctx.moveTo(h[k][0], h[k][1]); }
      ctx.closePath(); ctx.fill();
      n++;
    }
    return n;
  }
  function convexHull(pts) {
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    lo.pop(); up.pop();
    return lo.concat(up);
  }
  // The riverwalks: a kerb, pavers the width of the walk on the land side of
  // the wall, and on the wall an iron railing -- its shadow, the rail, a post
  // every 2 m.
  function drawWalks(ctx, list, n, paver) {
    if (!n) return;
    ctx.save();
    try {
      ctx.lineJoin = 'round'; ctx.lineCap = 'butt'; ctx.setLineDash(NO_DASH);
      ctx.beginPath();
      for (let i = 0; i < n; i++) traceLine(ctx, list[i].mid);
      ctx.strokeStyle = 'rgb(150,146,136)'; ctx.lineWidth = WALK_W + .5 * UK; ctx.stroke();
      ctx.strokeStyle = paver; ctx.lineWidth = WALK_W; ctx.stroke();
      const sx = (typeof LIGHT_DX === 'number' ? LIGHT_DX : .6) * .9 * UK, sy = (typeof LIGHT_DY === 'number' ? LIGHT_DY : .8) * .9 * UK;
      ctx.save(); ctx.translate(sx, sy);
      ctx.beginPath();
      for (let i = 0; i < n; i++) traceLine(ctx, list[i].rail);
      ctx.strokeStyle = 'rgba(0,0,0,.22)'; ctx.lineWidth = .22 * UK; ctx.stroke();
      ctx.restore();
      ctx.beginPath();
      for (let i = 0; i < n; i++) traceLine(ctx, list[i].rail);
      ctx.strokeStyle = 'rgb(30,32,36)'; ctx.lineWidth = .16 * UK; ctx.stroke();
      ctx.setLineDash(RAIL_DASH); ctx.lineWidth = .36 * UK; ctx.stroke();
    } finally { ctx.setLineDash(NO_DASH); ctx.restore(); }
  }
  // The live pass: the walks of the cells in view, once each.
  const glQ = [];
  function drawWalksLive(ctx, F) {
    if (!A.walks || !A.walks.length || !gsQ) return;
    glQ.length = 0;
    for (let k = 0; k < gnC; k++) {
      const c = cells[glC[k]], v = c && c.q;
      if (!v) continue;
      for (let q = 0; q < v.length; q++) { const id = v[q]; if (gsQ[id] !== gFrame) { gsQ[id] = gFrame; glQ.push(A.walks[id]); } }
    }
    drawWalks(ctx, glQ, glQ.length, F.plaza);
  }

  // ---- Traffic: a few Leon EVs driving the district's streets ---------------------------
  // Light traffic round the player: up to TRAFFIC_N cars (?traffic=N, 0 for
  // none), spawned on the streets out of sight 45-90 m away and dropped past
  // 130 m. Each keeps to its lane on the right, picks a way on where its street
  // ends (straight on the likelier), stops at a red light, waits at a stop
  // sign, slows at a yield, and brakes for the car ahead and for anybody in
  // the road. They are ordinary Leon EVs in the game's car lists (authoredCars,
  // so a chunk rebuild keeps them, parkingCars and activeParkingCars), so they
  // draw, throw shadows and block like the parked ones -- and can be driven off.
  const TRAFFIC_N = (() => {
    const m = /[?&]traffic=(\d+)/.exec((typeof location !== 'undefined' && location && location.search) || '');
    return m ? Math.min(20, +m[1]) : 5;
  })();
  const DRIVE = new Set(['primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'link', 'trunk', 'motorway']);
  // Top speeds, real metres a second.
  const VMAX = { motorway: 13, trunk: 12, primary: 11, secondary: 11, tertiary: 9.5, link: 8, unclassified: 8, residential: 7.5, living_street: 5 };
  let tr = null, trafficFrame = -1;
  const FR = [0, 0, 0, 0], FR2 = [0, 0, 0, 0];
  // The point at arc length s and the unit way along the line there.
  function frameAtCum(p, cum, s, out) {
    const n = cum.length;
    s = Math.max(0, Math.min(cum[n - 1], s));
    let lo = 0, hi = n - 2;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid - 1; }
    const ax = p[lo * 2], ay = p[lo * 2 + 1], bx = p[lo * 2 + 2], by = p[lo * 2 + 3], l = cum[lo + 1] - cum[lo] || 1, t = (s - cum[lo]) / l;
    out[0] = ax + (bx - ax) * t; out[1] = ay + (by - ay) * t; out[2] = (bx - ax) / l; out[3] = (by - ay) / l;
    return out;
  }
  function prepTraffic() {
    const roads = [], K = UK, CELL = 30 * K, segs = new Map();
    for (let i = 0; i < A.roads.length; i++) {
      const r = A.roads[i], cls = A.roadClasses[r.c];
      if (!DRIVE.has(cls) || (r.ly | 0) < 0 || r.p.length < 4) continue;
      const cum = cumLengths(r.p), L = cum[cum.length - 1];
      if (!(L > 2 * K)) continue;
      roads.push({ id: i, p: r.p, cum, L, w: r.w, ow: r.ow | 0, cls, ends: [[], []], bars: [], vmax: (VMAX[cls] || 8) * K });
    }
    roads.forEach((R, ri) => {
      for (let k = 0; k + 3 < R.p.length; k += 2) {
        const i0 = Math.floor(Math.min(R.p[k], R.p[k + 2]) / CELL), i1 = Math.floor(Math.max(R.p[k], R.p[k + 2]) / CELL);
        const j0 = Math.floor(Math.min(R.p[k + 1], R.p[k + 3]) / CELL), j1 = Math.floor(Math.max(R.p[k + 1], R.p[k + 3]) / CELL);
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const key = i + ',' + j; let b = segs.get(key); if (!b) segs.set(key, (b = [])); b.push(ri, k); }
      }
    });
    // Each segment near (x, y) as fn(road, segment start, t, distance, length).
    const near = (x, y, rad, fn) => {
      const i0 = Math.floor((x - rad) / CELL), i1 = Math.floor((x + rad) / CELL), j0 = Math.floor((y - rad) / CELL), j1 = Math.floor((y + rad) / CELL);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const b = segs.get(i + ',' + j);
        if (b) for (let q = 0; q < b.length; q += 2) {
          const R = roads[b[q]], k = b[q + 1], ax = R.p[k], ay = R.p[k + 1], dx = R.p[k + 2] - ax, dy = R.p[k + 3] - ay, l2 = dx * dx + dy * dy;
          const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
          fn(b[q], k, t, Math.hypot(ax + dx * t - x, ay + dy * t - y), Math.sqrt(l2));
        }
      }
    };
    // Where each street ends: the streets within 2.5 m of that end, and where on them.
    roads.forEach((R, ri) => {
      for (let e = 0; e < 2; e++) {
        const ex = e ? R.p[R.p.length - 2] : R.p[0], ey = e ? R.p[R.p.length - 1] : R.p[1], best = new Map();
        near(ex, ey, 2.5 * K, (rj, k, t, d, l) => {
          if (rj === ri || d > 2.5 * K) return;
          const o = best.get(rj), s = roads[rj].cum[k >> 1] + t * l;
          if (!o || d < o.d) best.set(rj, { j: rj, s, d });
        });
        R.ends[e] = [...best.values()];
      }
    });
    // The stop lines: on the street each crosses, for the traffic coming in
    // against its facing.
    for (const f of A.furniture || []) {
      if (f[10] === f[12] && f[11] === f[13]) continue;
      const mx = (f[10] + f[12]) / 2, my = (f[11] + f[13]) / 2;
      let b = null;
      near(mx, my, 10 * K, (rj, k, t, d, l) => {
        const R = roads[rj];
        if (d > R.w / 2 + K || (b && d >= b.d)) return;
        b = { rj, s: R.cum[k >> 1] + t * l, d, tx: (R.p[k + 2] - R.p[k]) / (l || 1), ty: (R.p[k + 3] - R.p[k + 1]) / (l || 1) };
      });
      if (b) roads[b.rj].bars.push({ s: b.s, dir: -(f[8] * b.tx + f[9] * b.ty) >= 0 ? 1 : -1, kind: f[0], sj: f[3], ph: f[4] });
    }
    // Where a car may start: every 30 m along every street.
    const samples = [];
    roads.forEach((R, ri) => { for (let s = 10 * K; s < R.L - 10 * K; s += 30 * K) samples.push(ri, s); });
    tr = { roads, samples: Float64Array.from(samples), cars: [] };
  }
  const carLists = () => [typeof authoredCars !== 'undefined' ? authoredCars : null, typeof parkingCars !== 'undefined' ? parkingCars : null,
    typeof activeParkingCars !== 'undefined' ? activeParkingCars : null];
  // Its lane: right of the centre line on a two-way street, any lane of a one-way.
  function setLane(car, R) {
    if (!R.ow) { car.lat = R.w / 4; return; }
    const lanes = Math.max(1, Math.round(R.w / (3.4 * UK)));
    car.lat = -R.w / 2 + (Math.floor(Math.random() * lanes) + .5) * R.w / lanes;
  }
  // Where on its lane a car is, and the way it heads: [x, y, hx, hy].
  const LT = [0, 0, 0, 0];
  function laneTarget(car, R) {
    frameAtCum(R.p, R.cum, car.s, FR);
    const off = R.ow ? car.lat : car.lat * car.dir;
    LT[0] = FR[0] - FR[3] * off; LT[1] = FR[1] + FR[2] * off; LT[2] = FR[2] * car.dir; LT[3] = FR[3] * car.dir;
    return LT;
  }
  function spawnCar(px, py) {
    const S = tr.samples, n = S.length / 2, K = UK;
    if (!n) return false;
    for (let attempt = 0; attempt < 14; attempt++) {
      const q = Math.floor(Math.random() * n), ri = S[q * 2], R = tr.roads[ri];
      const car = { ri, s: S[q * 2 + 1], dir: R.ow || (Math.random() < .5 ? 1 : -1), v: R.vmax * .7, lat: 0, stopBar: null, stopUntil: 0, stuck: 0, ev: null };
      setLane(car, R);
      const t = laneTarget(car, R), d = Math.hypot(t[0] - px, t[1] - py);
      if (d < 900 || d > 1800) continue;
      if (t[0] > viewLeft - 150 && t[0] < viewRight + 150 && t[1] > viewTop - 150 && t[1] < viewBottom + 150) continue;
      if (tr.cars.some((c) => Math.hypot(c.ev.x - t[0], c.ev.y - t[1]) < 20 * K)) continue;
      putCar(car, t, Math.floor(Math.random() * (LeonEV.PALETTES ? LeonEV.PALETTES.length : 8)));
      return true;
    }
    return false;
  }
  // The car's EV at its lane point t, into the game's car lists.
  function putCar(car, t, colour) {
    const a = Math.atan2(t[2], -t[3]);
    const ev = LeonEV.createVehicle({ x: t[0], y: t[1], angle: a, colorIndex: colour, parked: false, isParkingCar: true });
    ev.isTraffic = true; ev.lights = 'DRIVE'; ev.visAngle = a;
    if (LeonEV.crewLook) ev.crew = LeonEV.crewLook(Math.random);
    car.ev = ev;
    tr.cars.push(car);
    for (const list of carLists()) if (list && list.indexOf(ev) < 0) list.push(ev);
    return ev;
  }
  // A car put down at rest on the street nearest (x, y), heading (hx, hy) along
  // it -- for tests and debugging.
  function trafficSpawn(x, y, hx, hy) {
    if (!A || typeof LeonEV === 'undefined' || !LeonEV.createVehicle) return null;
    if (!tr) prepTraffic();
    let best = null;
    tr.roads.forEach((R, ri) => {
      for (let k = 0; k + 3 < R.p.length; k += 2) {
        const ax = R.p[k], ay = R.p[k + 1], dx = R.p[k + 2] - ax, dy = R.p[k + 3] - ay, l2 = dx * dx + dy * dy, l = Math.sqrt(l2) || 1;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0, d = Math.hypot(ax + dx * t - x, ay + dy * t - y);
        if (!best || d < best.d) best = { ri, s: R.cum[k >> 1] + t * l, d, tx: dx / l, ty: dy / l };
      }
    });
    if (!best) return null;
    const R = tr.roads[best.ri], car = { ri: best.ri, s: best.s, dir: best.tx * hx + best.ty * hy >= 0 ? 1 : -1, v: 0, lat: 0, stopBar: null, stopUntil: 0, stuck: 0, ev: null };
    setLane(car, R);
    return putCar(car, laneTarget(car, R), 0);
  }
  function dropCar(i) {
    const c = tr.cars[i];
    tr.cars.splice(i, 1);
    for (const list of carLists()) if (list) { const k = list.indexOf(c.ev); if (k >= 0) list.splice(k, 1); }
  }
  // On past a street's end: the streets met there, those it may enter (one-ways
  // in their own direction, never back the way it came), straight on twice as
  // likely; a dead end turns it round, or drops it on a one-way.
  function nextStreet(car, R) {
    const e = car.s > R.L ? 1 : 0, over = e ? car.s - R.L : -car.s, K = UK;
    frameAtCum(R.p, R.cum, e ? R.L : 0, FR);
    const hx = FR[2] * car.dir, hy = FR[3] * car.dir, opts = [];
    let total = 0;
    for (const c of R.ends[e]) {
      const J = tr.roads[c.j], dirs = c.s < K ? [1] : c.s > J.L - K ? [-1] : [1, -1];
      for (const d of dirs) {
        if (J.ow && d !== J.ow) continue;
        frameAtCum(J.p, J.cum, c.s, FR2);
        const dot = FR2[2] * d * hx + FR2[3] * d * hy;
        if (dot < -.6) continue;
        let w = 1 + 2 * Math.max(0, dot);
        // Fleeing: whichever way leads away from the gunfire.
        if (car.panic && car.panic.until > (typeof millis === 'function' ? +millis() || 0 : 0)) {
          const ax = car.ev.x - car.panic.x, ay = car.ev.y - car.panic.y, am = Math.hypot(ax, ay) || 1;
          w *= .2 + 4 * Math.max(0, (FR2[2] * d * ax + FR2[3] * d * ay) / am);
        }
        opts.push([c.j, c.s, d, w]); total += w;
      }
    }
    if (!opts.length) {
      if (R.ow) return false;
      car.dir = -car.dir; car.s = e ? R.L : 0; setLane(car, R);
      return true;
    }
    let u = Math.random() * total, o = opts[0];
    for (const q of opts) { u -= q[3]; if (u <= 0) { o = q; break; } }
    const J = tr.roads[o[0]];
    car.ri = o[0]; car.dir = o[2]; car.s = Math.max(0, Math.min(J.L, o[1] + o[2] * over)); car.stopBar = null;
    setLane(car, J);
    return true;
  }
  // A car come to rest after a knock picks up its street again where it lies:
  // the nearest point of the street it was on, the way it now faces (never
  // the wrong way down a one-way), easing back into its lane. Too far off it,
  // or facing back down a one-way, it is left where it lies.
  function rejoin(car) {
    const R = tr.roads[car.ri], ev = car.ev, K = UK;
    let best = null;
    for (let k = 0; k + 3 < R.p.length; k += 2) {
      const ax = R.p[k], ay = R.p[k + 1], dx = R.p[k + 2] - ax, dy = R.p[k + 3] - ay, l2 = dx * dx + dy * dy, l = Math.sqrt(l2) || 1;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((ev.x - ax) * dx + (ev.y - ay) * dy) / l2)) : 0, d = Math.hypot(ax + dx * t - ev.x, ay + dy * t - ev.y);
      if (!best || d < best.d) best = { s: R.cum[k >> 1] + t * l, d, tx: dx / l, ty: dy / l };
    }
    if (!best || best.d > R.w / 2 + 4 * K) return false;
    const dir = Math.sin(ev.angle) * best.tx - Math.cos(ev.angle) * best.ty >= 0 ? 1 : -1;
    if (R.ow && dir !== R.ow) return false;
    car.s = best.s; car.dir = dir; car.v = 0; car.stopBar = null; car.merge = 1.5;
    setLane(car, R);
    return true;
  }
  // A gunshot (cityNoise: every round fired, as the pedestrians hear it) within
  // earshot -- half again a pedestrian's, 50 m at least -- and the driver
  // panics for twelve seconds: flat out and away. Facing the shooting on a
  // two-way street, it turns about.
  function hear(car, noise, now) {
    const ev = car.ev, fc = typeof frameCount === 'number' ? frameCount : 0;
    for (let i = noise.length - 1; i >= 0; i--) {
      const n = noise[i];
      if (fc - n.t > 18 || n.t <= (car.heard === undefined ? -1 : car.heard)) continue;
      const d = Math.hypot(ev.x - n.x, ev.y - n.y);
      if (d > Math.max(1000, (n.r || 620) * 1.6)) continue;
      car.heard = n.t;
      const fresh = !(car.panic && now < car.panic.until);
      car.panic = { x: n.x, y: n.y, until: now + 12000 };
      const R = tr.roads[car.ri];
      if (fresh && !ev.loose && !R.ow && d < 900 && (n.x - ev.x) * Math.sin(ev.angle) - (n.y - ev.y) * Math.cos(ev.angle) > 0) {
        car.dir = -car.dir; setLane(car, R); car.v *= .3; car.stopBar = null;
      }
      return;
    }
  }
  function signalFlashing() {
    const cal = typeof worldCalendar === 'function' ? worldCalendar() : null;
    return !!cal && cal.hour >= 1 && cal.hour < 5;
  }
  function driveCar(car, dt, now, actors) {
    const ev = car.ev, K = UK;
    // Knocked loose by a blow (LeonEV.resolveContact): its tyres have it.
    if (ev.loose) { car.wasLoose = true; car.v = 0; return true; }
    // Back on its wheels: onto the street it was knocked about on, or gone.
    if (car.wasLoose) { car.wasLoose = false; if (!rejoin(car)) return false; }
    const R = tr.roads[car.ri];
    // Gunfire heard (hear): flat out and away from it, stopping for nothing.
    const panic = !!(car.panic && now < car.panic.until);
    let target = panic ? R.vmax * 1.7 : R.vmax;
    // The next stop line on this side of the street.
    let bar = null, bd = Infinity;
    for (const b of R.bars) {
      if (b.dir !== car.dir) continue;
      const d = (b.s - car.s) * car.dir;
      if (d > -K && d < bd && d < 40 * K) { bd = d; bar = b; }
    }
    if (bar && !panic) {
      const dist = bd - 2.6 * K;
      let stop = false, sign = bar.kind === 1 || bar.kind === 3;
      if (bar.kind === 0 && bar.sj >= 0) {
        if (signalFlashing()) sign = bar.ph === 1;
        else { const st = signalState(bar.sj, bar.ph); stop = st === 0 || (st === 1 && dist > 4 * K); }
      }
      if (sign && car.stopBar !== bar) {
        // A stop sign: right down to a halt at the line, a moment, then on.
        stop = true;
        if (car.v < .5 * K && dist < 2.5 * K) {
          if (!car.stopUntil) car.stopUntil = now + 1100;
          else if (now >= car.stopUntil) { car.stopBar = bar; car.stopUntil = 0; stop = false; }
        }
      }
      if (bar.kind === 2 && dist < 15 * K) target = Math.min(target, .45 * R.vmax);
      if (stop) target = Math.min(target, Math.sqrt(2 * 5 * K * Math.max(0, dist)));
    }
    // The car ahead in its lane, and anybody in the road.
    const hx = Math.sin(ev.angle), hy = -Math.cos(ev.angle);
    const others = typeof activeParkingCars !== 'undefined' && activeParkingCars ? activeParkingCars : [];
    if (!panic) for (let q = 0; q < others.length; q++) {
      const o = others[q];
      if (!o || o === ev || !(o.hp > 0)) continue;
      const dx = o.x - ev.x, dy = o.y - ev.y, ahead = dx * hx + dy * hy;
      if (ahead <= 0 || ahead > 24 * K || Math.abs(dx * hy - dy * hx) > 1.8 * K) continue;
      target = Math.min(target, Math.sqrt(2 * 5 * K * Math.max(0, ahead - 6.5 * K)));
    }
    if (!panic) for (const a of actors) {
      const dx = a.x - ev.x, dy = a.y - ev.y, ahead = dx * hx + dy * hy;
      if (ahead <= 0 || ahead > 12 * K || Math.abs(dx * hy - dy * hx) > 2.4 * K) continue;
      target = Math.min(target, Math.sqrt(2 * 7 * K * Math.max(0, ahead - 4.2 * K)));
    }
    const v0 = car.v;
    car.v = car.v < target ? Math.min(target, car.v + (panic ? 4.5 : 2.6) * K * dt) : Math.max(target, car.v - 9 * K * dt);
    ev.braking = car.v < v0 - 1e-6 || car.v < .3 * K;
    ev.speed = car.v; ev.vx = hx * car.v; ev.vy = hy * car.v; ev.angVel = 0;
    car.stuck = car.v < .3 * K ? car.stuck + dt : 0;
    car.s += car.dir * car.v * dt;
    if ((car.s < 0 || car.s > R.L) && !nextStreet(car, R)) return false;
    // A body it could not stop for is bumped aside -- and someone other than
    // the player knocked off their feet if it was going at a fair clip.
    if (car.v > 1.2 * K && LeonEV.resolveVehicleActorHit) for (const a of actors) {
      if (Math.abs(a.x - ev.x) > 70 || Math.abs(a.y - ev.y) > 70) continue;
      ev.vx = hx * car.v; ev.vy = hy * car.v;
      const hit = LeonEV.resolveVehicleActorHit(ev, a);
      if (!hit) continue;
      a.x += hit.pushX; a.y += hit.pushY;
      if (a !== player && !(a._carHitCooldown > 0)) {
        // A fleeing driver runs straight through: a hard enough hit is a kill.
        if (hit.severity === 'LETHAL' && typeof spawnRoadkillCorpse === 'function') { spawnRoadkillCorpse(a, hit, ev); a._carHitCooldown = 60; }
        else if (hit.severity === 'NUDGE' && typeof startVehicleNudgeFall === 'function') startVehicleNudgeFall(a, hit, ev);
      }
      car.v *= panic ? .85 : .4;
    }
    // Fleeing, it stops for no car either: it hits it, and both go spinning
    // (LeonEV.resolveContact) on their tyres.
    if (panic && LeonEV.obbVsObb && LeonEV.resolveContact) for (let q = 0; q < others.length; q++) {
      const o = others[q];
      if (!o || o === ev || !(o.hp > 0) || Math.abs(o.x - ev.x) > 100 || Math.abs(o.y - ev.y) > 100) continue;
      const oa = Number.isFinite(o.visAngle) ? o.visAngle : (o.angle || 0);
      const c = LeonEV.obbVsObb(ev.x, ev.y, ev.angle, LeonEV.CAR_HW, LeonEV.CAR_HL, o.x, o.y, oa, LeonEV.CAR_HW, LeonEV.CAR_HL);
      if (!c) continue;
      c.obj = o;
      LeonEV.resolveContact(ev, c);
      ev.loose = true; ev._rest = 0; car.wasLoose = true;
      return true;
    }
    // Onto its lane, smoothly: across a junction it swings round the corner.
    if (car.merge > 0) car.merge -= dt;
    const t = laneTarget(car, tr.roads[car.ri]), k = Math.min(1, dt * (car.merge > 0 ? 2.5 : 12));
    const nx = ev.x + (t[0] - ev.x) * k, ny = ev.y + (t[1] - ev.y) * k, mx = nx - ev.x, my = ny - ev.y;
    if (mx * mx + my * my > .25) ev.angle = Math.atan2(mx, -my);
    ev.x = nx; ev.y = ny;
    let da = ev.angle - ev.visAngle;
    while (da > Math.PI) da -= TAU;
    while (da < -Math.PI) da += TAU;
    ev.visAngle += da * Math.min(1, dt * 10);
    return true;
  }
  function trafficTick(dt) {
    if (!TRAFFIC_N || !A || typeof LeonEV === 'undefined' || !LeonEV.createVehicle || typeof player === 'undefined' || !player) return;
    if (!tr) prepTraffic();
    const now = typeof millis === 'function' ? +millis() || 0 : 0, px = player.x, py = player.y;
    const actors = [player];
    if (typeof enemiesList !== 'undefined' && enemiesList) for (const e of enemiesList) if (e && !e.dead && Math.abs(e.x - px) < 2600 && Math.abs(e.y - py) < 2600) actors.push(e);
    if (typeof allies !== 'undefined' && allies) for (const a of allies) if (a && !a.dead) actors.push(a);
    const lists = carLists();
    const noise = typeof cityNoise !== 'undefined' && cityNoise ? cityNoise : null;
    for (let i = tr.cars.length - 1; i >= 0; i--) {
      const c = tr.cars[i];
      if (noise && noise.length) hear(c, noise, now);
      // Driven off by the player, or swept away with its world: not traffic now.
      if (player.drivingCar === c.ev || (lists[1] && lists[1].indexOf(c.ev) < 0)) { tr.cars.splice(i, 1); continue; }
      if (!(c.ev.hp > 0) || Math.hypot(c.ev.x - px, c.ev.y - py) > 2600 || c.stuck > 25) { dropCar(i); continue; }
      if (!driveCar(c, dt, now, actors)) dropCar(i);
    }
    if (tr.cars.length < TRAFFIC_N) spawnCar(px, py);
  }
  function trafficCars() { return tr ? tr.cars.map((c) => c.ev) : []; }

  // ---- Shells in the depth pass ------------------------------------------------------
  // Every shell whose footprint or leaned roof reaches the view, keyed for the
  // sort the way CityBuildings3D.depth() keys its blocks.
  // The ids of every shell bucketed in the cells a world rectangle touches,
  // each once, into visList. Returns how many.
  function queryRect(L, R, T, B) {
    if (++frameStamp > 2e9) { frameStamp = 1; stamp.fill(0); }
    const c0 = Math.max(0, Math.floor(L / A.chunk) - grid.cx0), c1 = Math.min(grid.cols - 1, Math.floor(R / A.chunk) - grid.cx0);
    const r0 = Math.max(0, Math.floor(T / A.chunk) - grid.cy0), r1 = Math.min(grid.rows - 1, Math.floor(B / A.chunk) - grid.cy0);
    let count = 0;
    for (let j = r0; j <= r1; j++) for (let i = c0; i <= c1; i++) {
      const list = cells[j * grid.cols + i].b;
      if (!list) continue;
      for (let k = 0; k < list.length; k++) {
        const id = list[k];
        if (stamp[id] === frameStamp) continue;
        stamp[id] = frameStamp; visList[count++] = id;
      }
    }
    return count;
  }
  // Lean this frame, and whether the leaned solid reaches the view.
  // The camera's lean for one unit of rise at the shell, scaled for the district.
  function shellLean(b) {
    massLean(b.x, b.y, 1, lean);
    b.ux = lean[0] * LEAN_K; b.uy = lean[1] * LEAN_K; b.frame = frameCount;
  }
  function inViewNow(b) {
    shellLean(b);
    const ux = b.ux, uy = b.uy, z = b.topZ;
    const ex0 = Math.min(b.x0, b.x0 + ux * z), ex1 = Math.max(b.x1, b.x1 + ux * z);
    const ey0 = Math.min(b.y0, b.y0 + uy * z), ey1 = Math.max(b.y1, b.y1 + uy * z);
    return !(ex1 < viewLeft - 8 || ex0 > viewRight + 8 || ey1 < viewTop - 8 || ey0 > viewBottom + 8);
  }
  function collectMasses(masses, roofs, split) {
    if (!ready()) return;
    frameStats();
    // The traffic moves once a frame, while the game runs, before anything is drawn.
    if (trafficFrame !== frameCount) {
      trafficFrame = frameCount;
      if ((typeof doTick === 'undefined' || doTick) && !(typeof isPaused !== 'undefined' && isPaused))
        trafficTick(Math.min(.05, Math.max(0, (typeof deltaTime === 'number' ? deltaTime : 16.7) / 1000)));
    }
    const n = queryRect(viewLeft - LEAN_REACH, viewRight + LEAN_REACH, viewTop - LEAN_REACH, viewBottom + LEAN_REACH);
    for (let k = 0; k < n; k++) {
      const b = shells[visList[k]];
      if (!inViewNow(b)) continue;
      b._depthKey = Math.max(b.y1, b.y1 + b.uy * b.rise);
      stats.visible++;
      if (split) { b._splitMass = true; roofs.push(b); } else masses.push(b);
    }
    collectFurniture(masses);
    collectPieces(masses);
  }
  function project(b) {
    if (b.frame !== frameCount) shellLean(b);
    const ux = b.ux, uy = b.uy, zx = ux * b.rise, zy = uy * b.rise, n = b.n, p = b.poly, t = b.top;
    for (let k = 0; k < n * 2; k += 2) { t[k] = p[k] + zx; t[k + 1] = p[k + 1] + zy; }
    let m = 0;
    for (let k = 0; k < n; k++) {
      // A wall faces the camera when the lean carries its top away from it.
      const v = b.nrm[k * 2] * ux + b.nrm[k * 2 + 1] * uy < -1e-6;
      b.vis[k] = v ? 1 : 0;
      if (v) b.order[m++] = k;
    }
    // Far walls first where one can cover another (a concave plan): nearer to
    // the camera is further against the lean.
    if (b.concave && m > 1) {
      const sk = sortKey;
      for (let i = 0; i < m; i++) {
        const k = b.order[i], a = k * 2, c = ((k + 1) % n) * 2;
        sk[i] = -(ux * (p[a] + p[c]) + uy * (p[a + 1] + p[c + 1]));
      }
      for (let i = 1; i < m; i++) {
        const v = b.order[i], kv = sk[i];
        let j = i - 1;
        while (j >= 0 && sk[j] > kv) { b.order[j + 1] = b.order[j]; sk[j + 1] = sk[j]; j--; }
        b.order[j + 1] = v; sk[j + 1] = kv;
      }
    }
    return m;
  }
  // Colours follow the sun's cel bands and the daylight term, and are rebuilt
  // only when either has moved.
  function colours(b) {
    const dx = typeof LIGHT_DX === 'number' ? LIGHT_DX : .6, dy = typeof LIGHT_DY === 'number' ? LIGHT_DY : .8;
    const daylight = typeof sceneLightDaylight === 'function' ? sceneLightDaylight() : 1;
    const dayK = .90 + Math.max(0, Math.min(1, daylight)) * .10;
    const key = Math.round(dx * 256) * 1e6 + Math.round(dy * 256) * 1e3 + Math.round(dayK * 64) + (daylight < .48 ? .5 : 0);
    if (b.colourKey === key) return;
    b.colourKey = key;
    for (let band = 0; band < 3; band++) b.wallStyle[band] = tone(b.wall, CEL_WALL[band], dayK);
    b.roofStyle = tone(b.roofCol, CEL_ROOF[1], dayK);
    for (let band = 0; band < 3; band++) b.roofStyles[band] = tone(b.roofCol, CEL_ROOF[band], dayK);
    b.trimStyle = tone(b.trim, CEL_ROOF[2], dayK);
    b.seamStyle = tone(b.roofCol, [CEL_ROOF[1][0] * .80, CEL_ROOF[1][1], CEL_ROOF[1][2], CEL_ROOF[1][3]], dayK);
    for (let band = 0; band < 3; band++)
      b.shingleStyles[band] = tone(b.roofCol, [CEL_ROOF[band][0] * .78, CEL_ROOF[band][1], CEL_ROOF[band][2], CEL_ROOF[band][3]], dayK);
    if (b.awning) b.awningStyle = tone(b.awning, CEL_WALL[2], dayK);
    b.shopPats[0] = b.shopPats[1] = b.shopPats[2] = undefined;
    b.night = daylight < .48;
    b.dayK = dayK;
    b.pats[0] = b.pats[1] = b.pats[2] = undefined;
    const n = b.n;
    for (let k = 0; k < n; k++) {
      const diffuse = Math.max(0, -(b.nrm[k * 2] * dx + b.nrm[k * 2 + 1] * dy)) / 1.34536;
      b.band[k] = diffuse < .10 ? 0 : diffuse < .36 ? 1 : 2;
    }
  }

  // ---- Window patterns ---------------------------------------------------------------
  // One small tile per wall colour, band, glazing and night: a bay of one
  // storey with its window. A wall's fill maps the tile along the wall and up
  // the lean, so every window on it costs nothing more than the wall does.
  const TILE = 16, tiles = new Map(), patM = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  let patternsOk = null;
  function tilePattern(ctx, b, band) {
    // The building's own three, until its colours next change; the shared
    // table only when one is new.
    let pat = b.pats[band];
    if (pat !== undefined) return pat;
    const stone = !b.deck && !b.glass && (b.style === 'civic_campus' || !!b.steeple || !!b.gothic);
    const key = b.wallStyle[band] + (b.glass ? 'g' : '') + (b.night ? 'n' : '') + b.style[0] + (b.deck ? 'd' : '') + (stone ? 'm' : '') +
      (b.steeple ? 'L' : b.gothic ? 'G' : '');
    pat = tiles.get(key);
    if (pat !== undefined) { b.pats[band] = pat; return pat; }
    pat = null;
    try {
      if (typeof document !== 'undefined' && document.createElement) {
        const cv = document.createElement('canvas');
        cv.width = TILE; cv.height = TILE;
        const q = cv.getContext('2d');
        q.fillStyle = b.wallStyle[band]; q.fillRect(0, 0, TILE, TILE);
        const t = CEL_WALL[band], k = b.dayK || 1;
        const win = b.night ? [255, 196, 92] : b.winCol;
        const winStyle = b.night ? 'rgb(255,196,92)' : tone(win, [t[0] * 1.08, 1, 1, 1], k);
        const frame = tone(b.wall, [t[0] * .72, t[1], t[2], t[3]], k);
        if (b.deck) {
          // A car park's open storey: a dark slot between concrete spandrels.
          q.fillStyle = 'rgba(22,22,26,.9)'; q.fillRect(0, 4, TILE, 8);
          q.fillStyle = 'rgba(255,255,255,.12)'; q.fillRect(0, 12, TILE, 1);
        } else if (b.style === 'industrial') {
          q.fillStyle = frame; q.fillRect(0, 2, TILE, 4); q.fillStyle = winStyle; q.fillRect(1, 3, TILE - 2, 2);
          q.fillStyle = 'rgba(0,0,0,.10)'; for (let x = 0; x < TILE; x += 3) q.fillRect(x, 6, 1, TILE - 6);
        } else if ((b.steeple || b.gothic) && !b.glass) {
          // A church's bay: coursed limestone and a lancet -- a tall window
          // pointed at the top -- of stained glass in a stone frame, glowing
          // warm from inside after dark.
          q.fillStyle = 'rgba(46,42,36,.16)';
          for (let y = 0; y < TILE; y += 4) {
            q.fillRect(0, y, TILE, 1);
            for (let x = ((y >> 2) & 1) ? 4 : 0; x < TILE; x += 8) q.fillRect(x, y, 1, 4);
          }
          const arch = (inset) => {
            q.beginPath(); q.moveTo(4.5 + inset, 15); q.lineTo(4.5 + inset, 7.5);
            q.quadraticCurveTo(4.5 + inset, 3.2 + inset, 8, 1.4 + inset * 1.4);
            q.quadraticCurveTo(11.5 - inset, 3.2 + inset, 11.5 - inset, 7.5); q.lineTo(11.5 - inset, 15); q.closePath();
          };
          arch(0); q.fillStyle = frame; q.fill();
          arch(1); q.save(); q.clip();
          // A church's glass is stained; a Gothic library's or school's clear.
          const glassCols = b.night ? ['rgb(255,206,120)', 'rgb(255,170,96)', 'rgb(255,226,150)'] : b.steeple ?
            ['rgb(52,78,150)', 'rgb(150,44,52)', 'rgb(196,156,62)'] : ['rgb(92,126,146)', 'rgb(108,142,160)', 'rgb(82,114,132)'];
          for (let x = 5, k = 0; x < 11; x += 2, k++) { q.fillStyle = glassCols[(k + band) % 3]; q.fillRect(x, 0, 2, TILE); }
          q.fillStyle = 'rgba(255,255,255,.18)'; q.fillRect(5, 0, 6, 1.5);
          q.restore();
          q.fillStyle = frame; q.fillRect(7.5, 5, 1, 10); q.fillRect(5, 10, 6, .8);
        } else if (b.glass) {
          q.fillStyle = frame; q.fillRect(0, 3, TILE, 10);
          q.fillStyle = winStyle; q.fillRect(1, 4, TILE - 2, 8);
          q.fillStyle = 'rgba(255,255,255,.22)'; q.fillRect(1, 4, TILE - 2, 1);
        } else {
          const w0 = b.style === 'residential' ? 5 : 4, w1 = TILE - w0;
          q.fillStyle = frame; q.fillRect(w0 - 1, 3, w1 - w0 + 2, 10);
          q.fillStyle = winStyle; q.fillRect(w0, 4, w1 - w0, 8);
          q.fillStyle = 'rgba(255,255,255,.25)'; q.fillRect(w0, 4, w1 - w0, 1);
          if (stone) {
            // Joliet limestone / ashlar stone masonry for churches & civic buildings
            q.fillStyle = 'rgba(46,42,36,.16)';
            for (let y = 0; y < TILE; y += 4) {
              q.fillRect(0, y, TILE, 1);
              const off = ((y >> 2) & 1) ? 4 : 0;
              for (let x = off; x < TILE; x += 8) q.fillRect(x, y, 1, 4);
            }
            q.fillStyle = 'rgba(255,248,232,.14)';
            for (let y = 1; y < TILE; y += 4) q.fillRect(0, y, TILE, 1);
          } else if (b.style === 'historic_brick') { q.fillStyle = 'rgba(40,20,14,.12)'; for (let y = 1; y < TILE; y += 3) q.fillRect(0, y, TILE, 1); }
        }
        pat = ctx.createPattern(cv, 'repeat');
        if (pat && typeof pat.setTransform !== 'function') pat = null;
      }
    } catch (e) { pat = null; }
    if (tiles.size > 400) tiles.clear();
    tiles.set(key, pat);
    b.pats[band] = pat;
    return pat;
  }

  // The shop floor's tile: a sign band, display glass split by a mullion, a
  // kerb rail; lit warm after dark.
  function shopPattern(ctx, b, band) {
    let pat = b.shopPats[band];
    if (pat !== undefined) return pat;
    const key = 'shop' + b.wallStyle[band] + '|' + b.winCol + (b.night ? 'n' : '');
    pat = tiles.get(key);
    if (pat === undefined) {
      pat = null;
      try {
        if (typeof document !== 'undefined' && document.createElement) {
          const cv = document.createElement('canvas');
          cv.width = TILE; cv.height = TILE;
          const q = cv.getContext('2d'), t = CEL_WALL[band], k = b.dayK || 1;
          q.fillStyle = tone(b.wall, [t[0] * .55, t[1], t[2], t[3]], k); q.fillRect(0, 0, TILE, TILE);
          q.fillStyle = b.night ? 'rgb(255,214,140)' : tone(b.winCol, [t[0] * 1.25, 1, 1, 1], k);
          q.fillRect(1, 4, TILE - 2, 10);
          q.fillStyle = 'rgba(255,255,255,.28)'; q.fillRect(1, 4, TILE - 2, 1);
          q.fillStyle = tone(b.wall, [t[0] * .4, t[1], t[2], t[3]], k); q.fillRect(7, 4, 2, 10); q.fillRect(0, 14, TILE, 2);
          pat = ctx.createPattern(cv, 'repeat');
          if (pat && typeof pat.setTransform !== 'function') pat = null;
        }
      } catch (e) { pat = null; }
      tiles.set(key, pat);
    }
    b.shopPats[band] = pat;
    return pat;
  }
  // The ground storey of a commercial wall, and its awning.
  function drawStorefront(ctx, b, k, band) {
    const n = b.n, a = k * 2, c = ((k + 1) % n) * 2, p = b.poly;
    const lv = Math.max(1, Math.min(b.lv, 12)), sx = b.ux * b.rise / lv, sy = b.uy * b.rise / lv;
    if (Math.hypot(sx, sy) < 3) return;
    const pat = patternsOk !== false ? shopPattern(ctx, b, band) : null;
    if (pat) {
      const dx = (p[c] - p[a]) / b.len[k], dy = (p[c + 1] - p[a + 1]) / b.len[k];
      const bays = Math.max(1, Math.round(b.len[k] / (b.bay * 1.6))), bay = b.len[k] / bays;
      patM.a = dx * bay / TILE; patM.b = dy * bay / TILE; patM.c = -sx / TILE; patM.d = -sy / TILE;
      patM.e = p[a] + sx; patM.f = p[a + 1] + sy;
      pat.setTransform(patM); ctx.fillStyle = pat;
    } else ctx.fillStyle = b.wallStyle[0];
    ctx.beginPath(); ctx.moveTo(p[a], p[a + 1]); ctx.lineTo(p[c], p[c + 1]);
    ctx.lineTo(p[c] + sx, p[c + 1] + sy); ctx.lineTo(p[a] + sx, p[a + 1] + sy); ctx.closePath(); ctx.fill();
    ctx.fillStyle = b.awningStyle; ctx.beginPath();
    ctx.moveTo(p[a] + sx * .84, p[a + 1] + sy * .84); ctx.lineTo(p[c] + sx * .84, p[c + 1] + sy * .84);
    ctx.lineTo(p[c] + sx, p[c + 1] + sy); ctx.lineTo(p[a] + sx, p[a + 1] + sy); ctx.closePath(); ctx.fill();
  }

  // ---- Drawing ---------------------------------------------------------------------------
  function traceWall(ctx, b, k) {
    const n = b.n, a = k * 2, c = ((k + 1) % n) * 2, p = b.poly, t = b.top;
    ctx.moveTo(p[a], p[a + 1]); ctx.lineTo(p[c], p[c + 1]); ctx.lineTo(t[c], t[c + 1]); ctx.lineTo(t[a], t[a + 1]); ctx.closePath();
  }
  function fillWall(ctx, b, k, band) {
    // A wall seen nearly edge-on, or too short to hold a window, is one tone.
    const n = b.n, a = k * 2, c = ((k + 1) % n) * 2, p = b.poly;
    const wallPx = Math.hypot(b.ux, b.uy) * b.rise;
    const pat = wallPx > 9 && b.len[k] > 14 && patternsOk !== false ? tilePattern(ctx, b, band) : null;
    if (pat) {
      const lv = Math.max(1, Math.min(b.lv, 12)), storey = b.rise / lv;
      const dx = (p[c] - p[a]) / b.len[k], dy = (p[c + 1] - p[a + 1]) / b.len[k];
      const bays = Math.max(1, Math.round(b.len[k] / b.bay)), bay = b.len[k] / bays;
      patM.a = dx * bay / TILE; patM.b = dy * bay / TILE;
      patM.c = -b.ux * storey / TILE; patM.d = -b.uy * storey / TILE;
      patM.e = p[a] + b.ux * b.rise; patM.f = p[a + 1] + b.uy * b.rise;
      pat.setTransform(patM);
      ctx.fillStyle = pat; stats.patterned++;
    } else ctx.fillStyle = b.wallStyle[band];
    ctx.beginPath(); traceWall(ctx, b, k); ctx.fill();
    stats.walls++;
  }
  function draw(b, part, edge) {
    if (!b || !b.cityShell || typeof drawingContext === 'undefined' || !drawingContext) return false;
    const ctx = drawingContext;
    frameStats();
    if (b.furniture) { if (part !== 2) drawFurniture(ctx, b); return true; }
    if (b.piece) { if (part !== 2) drawPiece(ctx, b); return true; }
    const m = project(b);
    colours(b);
    ctx.save();
    try {
      ctx.globalAlpha = 1;
      if (part !== 2 && b.roof !== 'canopy') drawWalls(ctx, b, m);
      if (part !== 1) drawRoof(ctx, b, edge && part === 2);
    } finally { ctx.restore(); }
    if (part !== 2) stats.drawn++;
    return true;
  }
  function drawWalls(ctx, b, m) {
    const n = b.n, t = b.top;
    // Silhouette first, one stroke; the fills cover its inner half.
    ctx.strokeStyle = CEL_INK; ctx.lineJoin = 'bevel'; ctx.lineWidth = 3.4;
    ctx.beginPath();
    for (let i = 0; i < m; i++) traceWall(ctx, b, b.order[i]);
    if (b.roof !== 'gable') tracePoly(ctx, t);
    ctx.stroke();
    for (let i = 0; i < m; i++) {
      const k = b.order[i];
      fillWall(ctx, b, k, b.band[k]);
      if (b.storefront && b.len[k] > 4 * UK) drawStorefront(ctx, b, k, b.band[k]);
    }
    // Corners between showing walls, and the eave over them.
    ctx.lineWidth = 1.3; ctx.strokeStyle = 'rgba(26,22,38,.78)'; ctx.beginPath();
    for (let i = 0; i < m; i++) {
      const k = b.order[i], a = k * 2, c = ((k + 1) % n) * 2, p = b.poly;
      ctx.moveTo(p[a], p[a + 1]); ctx.lineTo(t[a], t[a + 1]); ctx.lineTo(t[c], t[c + 1]); ctx.lineTo(p[c], p[c + 1]);
    }
    ctx.stroke();
    if (b.feature === 'marquee' && m) drawMarquee(ctx, b, m);
  }
  // The Rialto's marquee and blade sign, on its front: the wall facing the
  // street it was built on (the baker's choice), whenever that wall shows.
  function drawMarquee(ctx, b, m) {
    const best = b.front;
    if (best < 0 || !b.vis[best]) return;
    const n = b.n, a = best * 2, c = ((best + 1) % n) * 2, p = b.poly, ux = b.ux, uy = b.uy;
    const ax = p[a], ay = p[a + 1], wx = p[c] - ax, wy = p[c + 1] - ay, nx = b.nrm[a], ny = b.nrm[a + 1];
    if (!b.marqueeStyle) { const ac = b.accent || [196, 52, 44]; b.marqueeStyle = 'rgb(' + ac[0] + ',' + ac[1] + ',' + ac[2] + ')'; }
    const z0 = b.rise * .26, z1 = b.rise * .40, zt = b.rise + 12 * SK, o2 = 2 * SK, o3 = 3 * SK;
    ctx.fillStyle = b.marqueeStyle; ctx.beginPath();
    ctx.moveTo(ax + wx * .18 + nx * o2 + ux * z0, ay + wy * .18 + ny * o2 + uy * z0);
    ctx.lineTo(ax + wx * .82 + nx * o2 + ux * z0, ay + wy * .82 + ny * o2 + uy * z0);
    ctx.lineTo(ax + wx * .82 + nx * o2 + ux * z1, ay + wy * .82 + ny * o2 + uy * z1);
    ctx.lineTo(ax + wx * .18 + nx * o2 + ux * z1, ay + wy * .18 + ny * o2 + uy * z1);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgb(255,232,150)'; ctx.lineWidth = 1.6; ctx.setLineDash(DASH_BULBS); ctx.stroke(); ctx.setLineDash(DASH_NONE);
    // The blade sign, standing off the facade above the marquee.
    ctx.fillStyle = 'rgb(236,224,196)'; ctx.beginPath();
    ctx.moveTo(ax + wx * .48 + nx * o3 + ux * z1, ay + wy * .48 + ny * o3 + uy * z1);
    ctx.lineTo(ax + wx * .52 + nx * o3 + ux * z1, ay + wy * .52 + ny * o3 + uy * z1);
    ctx.lineTo(ax + wx * .52 + nx * o3 + ux * zt, ay + wy * .52 + ny * o3 + uy * zt);
    ctx.lineTo(ax + wx * .48 + nx * o3 + ux * zt, ay + wy * .48 + ny * o3 + uy * zt);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1.2; ctx.stroke();
  }
  const DASH_BULBS = [2, 3], DASH_NONE = [];
  function drawRoof(ctx, b, edge) {
    if (b.gables) {
      // A church: what its gables leave of the plan (aisles, an apse) is a low
      // slate flat at the eaves; then the transept and the nave over it.
      const t = b.top;
      ctx.fillStyle = b.roofStyle; ctx.beginPath(); tracePoly(ctx, t); ctx.fill();
      ctx.lineJoin = 'bevel'; ctx.lineWidth = edge ? 1.3 : 1; ctx.strokeStyle = 'rgba(26,22,38,.7)'; ctx.stroke();
      for (let k = 0; k < b.gables.length; k++) drawGable(ctx, b, edge, b.gables[k]);
      drawRoofExtras(ctx, b);
      return;
    }
    if (b.gable) {
      if (b.gable.hip) drawHip(ctx, b, edge); else drawGable(ctx, b, edge);
      drawRoofExtras(ctx, b);
      return;
    }
    const t = b.top;
    if (edge) { ctx.lineJoin = 'bevel'; ctx.lineWidth = 1.3; ctx.strokeStyle = 'rgba(26,22,38,.78)'; ctx.beginPath(); tracePoly(ctx, t); ctx.stroke(); }
    ctx.fillStyle = b.roofStyle; ctx.beginPath(); tracePoly(ctx, t); ctx.fill();
    if (b.gothic) {
      // Battlements: the parapet's shadow on the roof, its wall walk, and the
      // merlons standing up from it.
      ctx.save();
      ctx.lineJoin = 'miter'; ctx.lineCap = 'butt';
      ctx.strokeStyle = 'rgba(40,34,28,.42)'; ctx.lineWidth = 1.6 * UK; ctx.stroke();
      ctx.strokeStyle = b.wallStyle[1]; ctx.lineWidth = 1.1 * UK; ctx.stroke();
      ctx.setLineDash(MERLONS); ctx.strokeStyle = b.wallStyle[2]; ctx.lineWidth = 1.4 * UK; ctx.stroke();
      ctx.setLineDash(NO_DASH); ctx.strokeStyle = 'rgba(26,22,38,.6)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.restore();
    }
    const D = b.roofDetail;
    if (D) {
      // Membrane seams and skylights, laid at load inside the footprint and
      // lifted with the roof.
      const zx = b.ux * b.rise, zy = b.uy * b.rise;
      if (D.seams) {
        const g = D.seams;
        ctx.strokeStyle = b.seamStyle; ctx.lineWidth = Math.max(1, .1 * UK); ctx.beginPath();
        for (let k = 0; k < g.length; k += 4) { ctx.moveTo(g[k] + zx, g[k + 1] + zy); ctx.lineTo(g[k + 2] + zx, g[k + 3] + zy); }
        ctx.stroke();
      }
      if (D.sky) {
        const o = b.obb, c = Math.cos(o[4]), s = Math.sin(o[4]);
        ctx.fillStyle = b.night ? 'rgba(255,214,140,.9)' : 'rgba(150,196,210,.9)'; ctx.strokeStyle = 'rgba(26,22,38,.7)';
        ctx.lineWidth = Math.max(1, .1 * UK); ctx.beginPath();
        for (let k = 0; k < D.sky.length; k += 4) {
          const x = D.sky[k] + zx, y = D.sky[k + 1] + zy, L = D.sky[k + 2], W = D.sky[k + 3];
          ctx.moveTo(x - L * c + W * s, y - L * s - W * c); ctx.lineTo(x + L * c + W * s, y + L * s - W * c);
          ctx.lineTo(x + L * c - W * s, y + L * s + W * c); ctx.lineTo(x - L * c - W * s, y - L * s + W * c); ctx.closePath();
        }
        ctx.fill(); ctx.stroke();
      }
      ctx.beginPath(); tracePoly(ctx, t);
    }
    // The parapet: a light rim, about a foot thick, on the roof's edge.
    ctx.strokeStyle = b.hero === 'harrahs' && b.feature === 'crown' ? 'rgb(226,184,84)' : b.trimStyle;
    ctx.lineWidth = b.feature === 'crown' ? Math.max(4.5, .45 * UK) : Math.max(2.6, .3 * UK); ctx.stroke();
    if (D && D.vents) {
      const zx = b.ux * b.rise, zy = b.uy * b.rise, v = D.vents;
      ctx.fillStyle = 'rgba(52,54,58,.92)'; ctx.beginPath();
      for (let k = 0; k < v.length; k += 3) ctx.rect(v[k] - v[k + 2] + zx, v[k + 1] - v[k + 2] + zy, 2 * v[k + 2], 2 * v[k + 2]);
      ctx.fill();
    }
    if (b.roof === 'canopy') {
      // Posts at the corners of a canopy: it stands on legs, not walls.
      ctx.strokeStyle = 'rgba(60,62,66,.9)'; ctx.lineWidth = 2.2; ctx.beginPath();
      for (let k = 0; k < b.n * 2; k += 2 * Math.max(1, Math.floor(b.n / 4))) { ctx.moveTo(b.poly[k], b.poly[k + 1]); ctx.lineTo(t[k], t[k + 1]); }
      ctx.stroke();
    }
    stats.roofs++;
    if (b.boxes) drawBoxes(ctx, b);
    if (b.feature === 'clocktower') drawClockTower(ctx, b);
    else if (b.feature === 'grandstand') drawGrandstand(ctx, b);
    drawRoofExtras(ctx, b);
  }
  // Plant rooms: a top and the two sides the lean shows.
  function drawBoxes(ctx, b) {
    const q = b.boxes, ux = b.ux, uy = b.uy, z0 = b.rise;
    ctx.fillStyle = b.wallStyle[0]; ctx.beginPath();
    for (let i = 0; i < q.length; i += 4) {
      const x = q[i], y = q[i + 1], h = q[i + 2], z1 = z0 + q[i + 3];
      // The sides toward the camera: the north face and the one the lean opens.
      const sx = ux > 0 ? -h : h;
      ctx.moveTo(x - h + ux * z0, y - h + uy * z0); ctx.lineTo(x + h + ux * z0, y - h + uy * z0);
      ctx.lineTo(x + h + ux * z1, y - h + uy * z1); ctx.lineTo(x - h + ux * z1, y - h + uy * z1); ctx.closePath();
      ctx.moveTo(x + sx + ux * z0, y - h + uy * z0); ctx.lineTo(x + sx + ux * z0, y + h + uy * z0);
      ctx.lineTo(x + sx + ux * z1, y + h + uy * z1); ctx.lineTo(x + sx + ux * z1, y - h + uy * z1); ctx.closePath();
    }
    ctx.fill();
    ctx.fillStyle = b.trimStyle; ctx.strokeStyle = 'rgba(26,22,38,.6)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let i = 0; i < q.length; i += 4) {
      const x = q[i], y = q[i + 1], h = q[i + 2], z1 = z0 + q[i + 3];
      ctx.rect(x - h + ux * z1, y - h + uy * z1, 2 * h, 2 * h);
    }
    ctx.fill(); ctx.stroke();
  }
  function drawGable(ctx, b, edge, G = b.gable) {
    const e = G.e, r = G.r, ux = b.ux, uy = b.uy, z = b.rise, zr = z + G.pitch, P = G.proj;
    for (let i = 0; i < 4; i++) { P[i * 2] = e[i * 2] + ux * z; P[i * 2 + 1] = e[i * 2 + 1] + uy * z; }
    P[8] = r[0] + ux * zr; P[9] = r[1] + uy * zr; P[10] = r[2] + ux * zr; P[11] = r[3] + uy * zr;
    const dx = typeof LIGHT_DX === 'number' ? LIGHT_DX : .6, dy = typeof LIGHT_DY === 'number' ? LIGHT_DY : .8;
    // Each slope's outward normal: across the ridge axis, tipped up by the pitch.
    const nz = G.hh / Math.hypot(G.hh, G.pitch * 4), nh = Math.sqrt(Math.max(0, 1 - nz * nz));
    ctx.lineJoin = 'bevel';
    // Gable ends (the two short walls' triangles), when they face the camera.
    for (let end = 0; end < 2; end++) {
      const sgn = end ? 1 : -1, nxw = G.ax * sgn, nyw = G.ay * sgn;
      if (nxw * ux + nyw * uy >= 0) continue;
      const i0 = end ? 1 : 0, i1 = end ? 2 : 3, ri = end ? 10 : 8;
      const dEnd = Math.max(0, -(nxw * dx + nyw * dy)) / 1.34536;
      ctx.fillStyle = b.wallStyle[dEnd < .10 ? 0 : dEnd < .36 ? 1 : 2];
      ctx.beginPath(); ctx.moveTo(P[i0 * 2], P[i0 * 2 + 1]); ctx.lineTo(P[i1 * 2], P[i1 * 2 + 1]); ctx.lineTo(P[ri], P[ri + 1]); ctx.closePath();
      ctx.fill(); ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1.6; ctx.stroke();
    }
    for (let side = 0; side < 2; side++) {
      // Side 0 holds eave corners 0,1 (v = -hh); side 1 holds 2,3 (v = +hh).
      const sv = side ? 1 : -1, nx = -G.ay * sv * nh, ny = G.ax * sv * nh;
      if (nx * -ux + ny * -uy + nz <= 0) continue;
      const diffuse = Math.max(0, -nx * dx - ny * dy + nz * .9) / 1.34536;
      const band = diffuse < .56 ? 0 : diffuse < .74 ? 1 : 2;
      ctx.fillStyle = b.roofStyles[band];
      ctx.beginPath();
      if (!side) { ctx.moveTo(P[0], P[1]); ctx.lineTo(P[2], P[3]); ctx.lineTo(P[10], P[11]); ctx.lineTo(P[8], P[9]); }
      else { ctx.moveTo(P[4], P[5]); ctx.lineTo(P[6], P[7]); ctx.lineTo(P[8], P[9]); ctx.lineTo(P[10], P[11]); }
      ctx.closePath(); ctx.fill();
      if (DETAIL) {
        // Shingle courses, parallel to the ridge: each runs between the slope's
        // two gable edges at the same fraction, so it never leaves the slope.
        const courses = Math.max(3, Math.min(14, Math.round(G.hh / (0.75 * UK))));
        const e0 = side ? 4 : 0, e1 = side ? 6 : 2, r0 = side ? 10 : 8, r1 = side ? 8 : 10;
        ctx.strokeStyle = b.shingleStyles[band]; ctx.lineWidth = Math.max(1, .12 * UK); ctx.beginPath();
        for (let q = 1; q < courses; q++) {
          const f = q / courses;
          ctx.moveTo(P[e0] + (P[r0] - P[e0]) * f, P[e0 + 1] + (P[r0 + 1] - P[e0 + 1]) * f);
          ctx.lineTo(P[e1] + (P[r1] - P[e1]) * f, P[e1 + 1] + (P[r1 + 1] - P[e1 + 1]) * f);
        }
        ctx.stroke();
      }
      ctx.beginPath();
      if (!side) { ctx.moveTo(P[0], P[1]); ctx.lineTo(P[2], P[3]); ctx.lineTo(P[10], P[11]); ctx.lineTo(P[8], P[9]); }
      else { ctx.moveTo(P[4], P[5]); ctx.lineTo(P[6], P[7]); ctx.lineTo(P[8], P[9]); ctx.lineTo(P[10], P[11]); }
      ctx.closePath();
      ctx.strokeStyle = edge ? 'rgba(26,22,38,.85)' : 'rgba(26,22,38,.6)'; ctx.lineWidth = edge ? 1.6 : 1.1; ctx.stroke();
    }
    // The ridge.
    ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(P[8], P[9]); ctx.lineTo(P[10], P[11]); ctx.stroke();
    if (b.chimney >= 0) {
      // A house's chimney, just off its ridge.
      const f = b.chimney, h5 = .45 * UK, zc = zr + .4 * UK;
      const x = r[0] + (r[2] - r[0]) * f - G.ay * G.hh * .3, y = r[1] + (r[3] - r[1]) * f + G.ax * G.hh * .3;
      ctx.fillStyle = 'rgb(126,64,50)'; ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.rect(x - h5 + ux * zc, y - h5 + uy * zc, 2 * h5, 2 * h5); ctx.fill(); ctx.stroke();
    }
    if (b.feature === 'chimneys') {
      ctx.fillStyle = 'rgb(118,56,44)'; ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1;
      for (let ci = 0; ci < 2; ci++) {
        const f = ci ? .72 : .28;
        const x = r[0] + (r[2] - r[0]) * f, y = r[1] + (r[3] - r[1]) * f, zc = zr + 8 * SK, h5 = 5 * SK;
        ctx.beginPath(); ctx.rect(x - h5 + ux * zc, y - h5 + uy * zc, 2 * h5, 2 * h5); ctx.fill(); ctx.stroke();
      }
    }
    stats.roofs++;
  }
  // A square tower at one end of the plan, with a clock on its face.
  function drawClockTower(ctx, b) {
    if (!b.obb) return;
    const o = b.obb, cx = o[0], cy = o[1], hw = o[2], hh = o[3], ang = o[4], c = Math.cos(ang), s = Math.sin(ang), ux = b.ux, uy = b.uy;
    const half = Math.max(12 * SK, Math.min(hh * .55, 30 * SK)), tx = cx + c * (hw - half - 6 * SK), ty = cy + s * (hw - half - 6 * SK);
    const z0 = b.rise, z1 = b.rise + 24 * SK;
    ctx.fillStyle = b.wallStyle[1]; ctx.strokeStyle = CEL_INK; ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(tx - half + ux * z0, ty - half + uy * z0); ctx.lineTo(tx + half + ux * z0, ty - half + uy * z0);
    ctx.lineTo(tx + half + ux * z1, ty - half + uy * z1); ctx.lineTo(tx - half + ux * z1, ty - half + uy * z1); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = b.roofStyles[2]; ctx.beginPath(); ctx.rect(tx - half + ux * z1, ty - half + uy * z1, 2 * half, 2 * half); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#f4efe2'; ctx.beginPath();
    const zc = z0 + 12 * SK;
    ctx.arc(tx + ux * zc, ty - half + uy * zc + 1, half * .45, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(tx + ux * zc, ty - half + uy * zc + 1);
    ctx.lineTo(tx + ux * zc, ty - half + uy * zc + 1 - half * .32); ctx.stroke();
  }
  // Seating rows across a grandstand roof.
  function drawGrandstand(ctx, b) {
    if (!b.obb) return;
    const o = b.obb, cx = o[0], cy = o[1], hw = o[2], hh = o[3], ang = o[4], c = Math.cos(ang), s = Math.sin(ang), zx = b.ux * b.rise, zy = b.uy * b.rise;
    if (!b.standStyle) { const ac = b.accent || [38, 86, 150]; b.standStyle = 'rgba(' + ac[0] + ',' + ac[1] + ',' + ac[2] + ',.8)'; }
    ctx.save(); ctx.beginPath(); tracePoly(ctx, b.top); ctx.clip();
    ctx.strokeStyle = b.standStyle; ctx.lineWidth = 5 * SK; ctx.beginPath();
    for (let v = -hh + 6 * SK; v < hh; v += 12 * SK) {
      ctx.moveTo(cx - hw * c - v * s + zx, cy - hw * s + v * c + zy); ctx.lineTo(cx + hw * c - v * s + zx, cy + hw * s + v * c + zy);
    }
    ctx.stroke(); ctx.restore();
  }

  // ---- Shadows ---------------------------------------------------------------------------
  // Each wall and the roof dropped to the ground along the sun, wound one way
  // so the nonzero rule unions them; in world space, so it is rebuilt only when
  // the throw moves a thirty-second of a unit per unit of height.
  function shadowPath(b, ox, oy) {
    const qx = Math.round(ox * 32) / 32, qy = Math.round(oy * 32) / 32;
    if (b.shadowPath && b.shadowOx === qx && b.shadowOy === qy) return b.shadowPath;
    const path = new Path2D(), p = b.poly, n = b.n, z = b.rise, sx = qx * z, sy = qy * z;
    // Footprint and roof (positive rings already).
    path.moveTo(p[0], p[1]); for (let k = 2; k < n * 2; k += 2) path.lineTo(p[k], p[k + 1]); path.closePath();
    path.moveTo(p[0] + sx, p[1] + sy); for (let k = 2; k < n * 2; k += 2) path.lineTo(p[k] + sx, p[k + 1] + sy); path.closePath();
    for (let k = 0; k < n; k++) {
      const a = k * 2, c = ((k + 1) % n) * 2;
      const ax = p[a], ay = p[a + 1], bx = p[c], by = p[c + 1];
      // Wound like the rings: a, b, b', a' when that is positive, else reversed.
      const area = (bx - ax) * (sy) - (by - ay) * (sx);
      if (Math.abs(area) < .5) continue;
      if (area < 0) { path.moveTo(ax, ay); path.lineTo(bx, by); path.lineTo(bx + sx, by + sy); path.lineTo(ax + sx, ay + sy); }
      else { path.moveTo(ax + sx, ay + sy); path.lineTo(bx + sx, by + sy); path.lineTo(bx, by); path.lineTo(ax, ay); }
      path.closePath();
    }
    // A church's roofs and steeple throw theirs as well: each gable's ridge
    // above the eaves, and the spire's point far out along the sun.
    if (b.gables || b.steeple) {
      const ring = (list) => {
        const h = convexHull(list);
        if (h.length < 3) return;
        path.moveTo(h[0][0], h[0][1]); for (let k = 1; k < h.length; k++) path.lineTo(h[k][0], h[k][1]); path.closePath();
      };
      if (b.gables) for (const G of b.gables) {
        const zr = z + G.pitch, e = G.e, r = G.r, list = [];
        for (let k = 0; k < 8; k += 2) list.push([e[k] + sx, e[k + 1] + sy]);
        list.push([r[0] + qx * zr, r[1] + qy * zr], [r[2] + qx * zr, r[3] + qy * zr]);
        ring(list);
      }
      if (b.steeple) {
        const S = b.steeple, h = S[2], list = [[S[0] + qx * S[4], S[1] + qy * S[4]]];
        for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          list.push([S[0] + u * h + sx, S[1] + v * h + sy], [S[0] + u * h + qx * S[3], S[1] + v * h + qy * S[3]]);
        }
        ring(list);
      }
    }
    b.shadowPath = path; b.shadowOx = qx; b.shadowOy = qy; stats.shadowBuilds++;
    return path;
  }
  // Called from drawBiomeShadows(): every shell whose shadow reaches the view.
  function castShadows(celOn, celK, SD, SL, sr, sg, sb) {
    if (!ready() || typeof drawingContext === 'undefined') return;
    frameStats();
    const dx = typeof LIGHT_DX === 'number' ? LIGHT_DX : .6, dy = typeof LIGHT_DY === 'number' ? LIGHT_DY : .8;
    const ox = dx * (celOn ? celK : SL * 0.95), oy = dy * (celOn ? celK : SL * 0.95);
    const celA = Math.min(1, SD * 3.2) * (0.34 + 0.24 * SD);
    if (celOn && celA <= 0.004) return;
    const layer = celOn && typeof celShadowLayerOpen === 'function' ? celShadowLayerOpen() : null;
    const ctx = layer || drawingContext, was = ctx.fillStyle;
    const reachX = ox * maxRise, reachY = oy * maxRise;
    const L = viewLeft - Math.max(0, reachX) - 60, R = viewRight - Math.min(0, reachX) + 60;
    const T = viewTop - Math.max(0, reachY) - 60, B = viewBottom - Math.min(0, reachY) + 60;
    const fixed = !layer && celOn && typeof celShadowStyle === 'function' ? celShadowStyle(celA, viewLeft, viewTop) : null;
    const count = queryRect(L, R, T, B);
    {
      for (let k = 0; k < count; k++) {
        const b = shells[visList[k]], z = b.gables || b.steeple ? b.topZ : b.rise;
        const ex0 = Math.min(b.x0, b.x0 + ox * z), ex1 = Math.max(b.x1, b.x1 + ox * z);
        const ey0 = Math.min(b.y0, b.y0 + oy * z), ey1 = Math.max(b.y1, b.y1 + oy * z);
        if (ex1 < viewLeft - 20 || ex0 > viewRight + 20 || ey1 < viewTop - 20 || ey0 > viewBottom + 20) continue;
        const path = shadowPath(b, ox, oy);
        if (layer) {
          const c = typeof celShadowRGB === 'function' ? celShadowRGB(b.x, b.y) : null;
          const key = c ? (c[0] << 16) | (c[1] << 8) | c[2] : 0;
          if (b.shadowRGB !== key) { b.shadowRGB = key; b.shadowStyle = c ? 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')' : 'rgb(0,0,0)'; }
          ctx.fillStyle = b.shadowStyle;
          if (typeof celShadowLayerMark === 'function') celShadowLayerMark(ex0 - 4, ey0 - 4, ex1 + 4, ey1 + 4);
        } else ctx.fillStyle = fixed || 'rgba(' + (sr | 0) + ',' + (sg | 0) + ',' + (sb | 0) + ',' + (0.45 * SD) + ')';
        ctx.fill(path);
        stats.shadows++;
      }
      // The park pieces, in the same shade.
      if (pieces && pieces.length) {
        if (layer) {
          const c = typeof celShadowRGB === 'function' ? celShadowRGB(viewLeft, viewTop) : null;
          ctx.fillStyle = c ? 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')' : 'rgb(0,0,0)';
          if (typeof celShadowLayerMark === 'function') celShadowLayerMark(viewLeft - 400, viewTop - 400, viewRight + 400, viewBottom + 400);
        } else ctx.fillStyle = fixed || 'rgba(' + (sr | 0) + ',' + (sg | 0) + ',' + (sb | 0) + ',' + (0.45 * SD) + ')';
        stats.shadows += pieceShadows(ctx, ox, oy);
      }
    }
    ctx.fillStyle = was;
  }

  // ---- GL rig height field -----------------------------------------------------------------
  function paintHeight(g, wet) {
    if (!ready()) return;
    const ctx = g && (g.drawingContext || g);
    if (!ctx || typeof ctx.fill !== 'function') return;
    const origin = typeof glRigHeightOrigin === 'function' ? glRigHeightOrigin() : 0;
    const range = typeof glRigHeightRange === 'function' ? glRigHeightRange() : 200;
    const gloss = Math.min(255, Math.round((.12 + .26 * (wet || 0)) * 255));
    const hk = origin * 1e6 + range * 1e3 + gloss;
    const count = queryRect(viewLeft - LEAN_REACH, viewRight + LEAN_REACH, viewTop - LEAN_REACH, viewBottom + LEAN_REACH);
    for (let i = 0; i < count; i++) {
      const b = shells[visList[i]];
      if (!inViewNow(b)) continue;
      const m = project(b);
      if (b.heightKey !== hk) {
        b.heightKey = hk;
        b.heightWall = 'rgb(' + Math.max(0, Math.min(255, Math.round((b.rise * .5 - origin) * 255 / range))) + ',' + gloss + ',0)';
        b.heightRoof = 'rgb(' + Math.max(0, Math.min(255, Math.round((b.rise - origin) * 255 / range))) + ',' + gloss + ',0)';
      }
      ctx.fillStyle = b.heightWall;
      ctx.beginPath(); for (let k = 0; k < m; k++) traceWall(ctx, b, b.order[k]); ctx.fill();
      ctx.fillStyle = b.heightRoof;
      ctx.beginPath(); tracePoly(ctx, b.top); ctx.fill();
      stats.heightDraws++;
    }
  }

  // The district's water in the GL rig's height buffer: the river polygons
  // whole (its collision is a staircase of rectangles, and painting those put
  // a jagged glossy edge along a smooth bank), then the bridge decks over it
  // as dry road. Before the masses, so whatever stands on or in it paints over.
  let waterStyle = '', deckStyle = '', waterKey = -1;
  function paintWater(g, wet) {
    if (!ready() || !gsW) return;
    const ctx = g && (g.drawingContext || g);
    if (!ctx || typeof ctx.fill !== 'function') return;
    // Water at the ground's height, gloss .95; a deck 1.5 up, as the rig paints its own.
    const hb = typeof glRigHeightByte === 'function' ? Math.round(glRigHeightByte(0)) : 0;
    const db = typeof glRigHeightByte === 'function' ? Math.round(glRigHeightByte(1.5)) : hb;
    const dg = Math.min(255, Math.round((.10 + .35 * (wet || 0)) * 255)), key = (hb * 256 + db) * 256 + dg;
    if (key !== waterKey) { waterKey = key; waterStyle = 'rgb(' + hb + ',242,0)'; deckStyle = 'rgb(' + db + ',' + dg + ',0)'; }
    if (++gFrame > 2e9) { gFrame = 1; gsA.fill(0); gsR.fill(0); gsW.fill(0); gsD.fill(0); gsL.fill(0); gsB.fill(0); }
    const f = gFrame, ch = A.chunk, pad = 200;
    const c0 = Math.max(0, Math.floor((viewLeft - pad) / ch) - grid.cx0), c1 = Math.min(grid.cols - 1, Math.floor((viewRight + pad) / ch) - grid.cx0);
    const r0 = Math.max(0, Math.floor((viewTop - pad) / ch) - grid.cy0), r1 = Math.min(grid.rows - 1, Math.floor((viewBottom + pad) / ch) - grid.cy0);
    let nw = 0, nd = 0;
    for (let j = r0; j <= r1; j++) for (let i = c0; i <= c1; i++) {
      const c = cells[j * grid.cols + i];
      if (!c) continue;
      if (c.w) for (let q = 0; q < c.w.length; q++) { const id = c.w[q]; if (gsW[id] !== f) { gsW[id] = f; glW[nw++] = id; } }
      if (c.d) for (let q = 0; q < c.d.length; q++) { const id = c.d[q]; if (gsD[id] !== f) { gsD[id] = f; glD[nd++] = id; } }
    }
    if (!nw) return;
    ctx.beginPath();
    for (let i = 0; i < nw; i++) { const w = A.water[glW[i]]; tracePoly(ctx, w.p); if (w.i) for (let k = 0; k < w.i.length; k++) tracePoly(ctx, w.i[k]); }
    ctx.fillStyle = waterStyle; ctx.fill('evenodd');
    ctx.save();
    ctx.fillStyle = deckStyle; ctx.strokeStyle = deckStyle; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (let i = 0; i < nd; i++) {
      const d = A.decks[glD[i]];
      ctx.beginPath();
      if (d.k === 3) { tracePoly(ctx, d.p); ctx.fill(); }
      else { traceLine(ctx, d.p); ctx.lineWidth = d.w + .8 * UK; ctx.stroke(); }
    }
    ctx.restore();
  }

  // ---- Arrival -----------------------------------------------------------------------------
  const NICHOLSON_SPAWN = { x: -36251, y: 22435, aim: -Math.PI * 0.5, name: '1001 Nicholson St' };
  function spawn() { return A ? NICHOLSON_SPAWN : null; }
  function bounds() { return A ? A.bounds : null; }
  let _govPerimeters = null;
  let _civSpawns = null;
  let _gangSpawns = null;
  function clearOfSolids(px, py, pad) {
    if (!A || !A.cells || !A.solids) return true;
    const cx = Math.floor(px / A.chunk), cy = Math.floor(py / A.chunk);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cell = A.cells[(cx + dx) + ',' + (cy + dy)];
        const sids = cell && cell.s;
        if (!sids) continue;
        for (let i = 0; i < sids.length; i++) {
          const q = A.solids[sids[i]];
          if (!q) continue;
          const hw = q[2] * 0.5 + pad, hh = q[3] * 0.5 + pad;
          if (Math.abs(px - q[0]) < hw && Math.abs(py - q[1]) < hh) return false;
        }
      }
    }
    return true;
  }
  function govPerimeters() {
    if (!A || !shells) return [];
    if (_govPerimeters) return _govPerimeters;
    const out = [];
    for (let i = 0; i < shells.length; i++) {
      const sh = shells[i];
      if (!sh || sh.style !== 'civic_campus' || !sh.obb) continue;
      out.push({ x: sh.obb[0], y: sh.obb[1], rx: (sh.obb[2] || 40) + 28, ry: (sh.obb[3] || 40) + 28, name: sh.name || 'Civic Building' });
    }
    _govPerimeters = out;
    return out;
  }
  function buildDistrictSpawns() {
    if (_civSpawns && _gangSpawns) return;
    _civSpawns = [];
    _gangSpawns = [];
    if (!A) return;
    const seen = new Set();
    const tryAdd = (arr, x, y, meta, cellSize) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      const gx = Math.round(x / cellSize), gy = Math.round(y / cellSize);
      const key = gx + ',' + gy;
      if (seen.has(key)) return false;
      if (!clearOfSolids(x, y, 22)) return false;
      seen.add(key);
      meta.x = x; meta.y = y;
      arr.push(meta);
      return true;
    };
    // 0) Church & civic building landmark spawn points (Sunday mornings, midday civic flow)
    for (let i = 0; i < shells.length; i++) {
      const sh = shells[i];
      if (!sh || !sh.obb) continue;
      if (sh.steeple) {
        tryAdd(_civSpawns, sh.obb[0] + (sh.obb[2] || 30) + 32, sh.obb[1], { kind: 'CHURCH', seed: 500 + i * 23 }, 220);
      } else if (sh.style === 'civic_campus') {
        tryAdd(_civSpawns, sh.obb[0] + (sh.obb[2] || 35) + 34, sh.obb[1], { kind: 'CIVIC', seed: 700 + i * 31 }, 240);
      }
    }
    // 1) Park & plaza civilian spawn points (Bicentennial Park, neighborhood parks, civic plazas)
    const areas = A.areas || [];
    const kinds = A.areaKinds || [];
    for (let i = 0; i < areas.length; i++) {
      const a = areas[i], kind = kinds[a.k];
      if (kind !== 'park' && kind !== 'plaza' && kind !== 'playground') continue;
      const pts = a.p;
      if (!pts || pts.length < 6) continue;
      let sx = 0, sy = 0, n = pts.length >> 1;
      for (let j = 0; j < pts.length; j += 2) { sx += pts[j]; sy += pts[j + 1]; }
      tryAdd(_civSpawns, sx / n, sy / n, { kind: 'PARK', seed: 1000 + i * 37 }, 260);
    }
    // 2) Road sidewalk civilian & gang turf spawn points across the district
    const roads = A.roads || [];
    for (let i = 0; i < roads.length; i++) {
      const r = roads[i], pts = r.p;
      if (!pts || pts.length < 4) continue;
      const sideOff = Math.max(26, (r.w || 120) * 0.42);
      for (let j = 0; j < pts.length - 2; j += 2) {
        const x0 = pts[j], y0 = pts[j + 1], x1 = pts[j + 2], y1 = pts[j + 3];
        const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
        if (len < 70) continue;
        const nx = -dy / len, ny = dx / len;
        const steps = Math.max(1, Math.min(8, Math.floor(len / 320)));
        for (let st = 0; st < steps; st++) {
          const frac = (st + 0.5) / steps;
          const mx = x0 + dx * frac, my = y0 + dy * frac;
          const side = ((i + j + st) & 1) ? 1 : -1;
          const px = mx + nx * sideOff * side, py = my + ny * sideOff * side;
          const seed = ((i * 73 + j * 19 + st * 41 + 17) >>> 0);
          // Partition Joliet into 3 recognizable street-gang turf zones (1=Purple/Yellow, 2=Black/Red, 3=Olive/Tan)
          const sector = ((Math.floor(px / 1400) * 3 + Math.floor(py / 1400) * 5) % 3 + 3) % 3;
          const gangId = sector + 1;
          if (((i + j + st) % 5) === 0) {
            tryAdd(_gangSpawns, px, py, { gangId, seed, kind: 'GANG_TURF' }, 540);
          } else {
            tryAdd(_civSpawns, px, py, { kind: 'SIDEWALK', seed, dx: dx / len, dy: dy / len }, 260);
          }
        }
      }
    }
  }
  function civilianSpawnPoints() { buildDistrictSpawns(); return _civSpawns || []; }
  function gangSpawnPoints() { buildDistrictSpawns(); return _gangSpawns || []; }
  function diagnostics() {
    return Object.assign({ flag: FLAG, ready: ready(), failed: failed ? String(failed.message || failed) : null,
      asset: A ? { id: A.id, buildings: A.buildings.length, roads: A.roads.length, solids: A.solids.length, props: A.props.length,
        chunks: grid.cols * grid.rows, attribution: A.attribution, furniture: furn ? furn.length : 0, signals: (A.signals || []).length,
        pieces: pieces ? pieces.length : 0, walks: (A.walks || []).length } : null, detail,
      groundLive: { on: LIVE_GROUND, textured: !!groundTiles, tiles: groundTiles ? Object.keys(groundTiles).length : 0 },
      network: netStats, lean: LEAN_K }, stats);
  }
  function resetStats() { stats.frame = -1; frameStats(); }

  return { preload, load, request, setEnabled, ready, ownsChunk, chunkContent, paintGround, drawGroundLive, groundLiveCovers, groundAudit, paintWater, collectMasses, draw, castShadows, signalState,
    trafficTick, trafficCars, trafficSpawn, poleKnocked,
    paintHeight, spawn, bounds, govPerimeters, civilianSpawnPoints, gangSpawnPoints, diagnostics, resetStats, get flag() { return FLAG; }, get loaded() { return !!A; },
    get loading() { return loading; }, get failed() { return failed; }, get shells() { return shells; } };
})();
if (typeof window !== 'undefined') window.CityDistrict = CityDistrict;
