// Lightweight 3D "Leon Bucks" Electric Vehicle (EV) system for Stick World Revolution.
// Single shared multi-faceted 3D fastback EV mesh rendered in 8 factory paint finishes,
// zero per-frame heap allocations, true per-face view-depth painter's sorting,
// isometric/oblique verticality matching the 3D world, LOD, deferred heightfield support,
// and full electric driving kinematics.
(function (root) {
  'use strict';

  const MODEL_ID = 'LEON_EV_1';
  const BODY_W = 50;
  const BODY_L = 90;
  const ROOF_Z = 42.0;

  // 8 Leon Bucks EV factory paint finishes (same sleek EV chassis, different colors).
  const PALETTES = [
    { name: 'Pearl White',    body: [236, 240, 246], trim: [36, 40, 48] },
    { name: 'Obsidian Black', body: [42, 46, 56],    trim: [22, 25, 31] },
    { name: 'Crimson Surge',  body: [212, 42, 50],   trim: [30, 32, 38] },
    { name: 'Cobalt Volt',    body: [36, 102, 214],  trim: [28, 34, 42] },
    { name: 'Quicksilver',    body: [170, 178, 190], trim: [36, 40, 46] },
    { name: 'Cyber Mint',     body: [64, 196, 174],  trim: [28, 36, 42] },
    { name: 'Solar Gold',     body: [224, 176, 44],  trim: [34, 34, 40] },
    { name: 'Midnight Plum',  body: [118, 64, 156],  trim: [30, 28, 38] },
  ];

  // Material kinds for per-face 3D shading & live LED emission.
  const MAT_BODY = 0;
  const MAT_GLASS = 1;
  const MAT_TRIM = 2;
  const MAT_WHEEL = 3;
  const MAT_RIM = 4;
  const MAT_HEADLIGHT = 5;
  const MAT_TAILLIGHT = 6;
  const MAT_BADGE = 7;

  // Build a right-handed 3D face (local +X right, +Y rear, +Z up;
  // local front bumper at Y = -45, rear bumper at Y = +45).
  // Winding is chosen so (p1 - p0) x (p2 - p0) points outward.
  function makeFace(pts, mat, layer, win) {
    const a = pts[0], b = pts[1], c = pts[2];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    let cx = 0, cy = 0, cz = 0;
    const flat = new Float64Array(pts.length * 3);
    for (let i = 0; i < pts.length; i++) {
      flat[i * 3] = pts[i][0];
      flat[i * 3 + 1] = pts[i][1];
      flat[i * 3 + 2] = pts[i][2];
      cx += pts[i][0]; cy += pts[i][1]; cz += pts[i][2];
    }
    cx /= pts.length; cy /= pts.length; cz /= pts.length;
    return { pts: flat, n: pts.length, nx, ny, nz, cx, cy, cz, mat, layer, win: win || null };
  }

  function buildFullTemplate() {
    const F = [];
    const add = (pts, mat, layer, win) => F.push(makeFace(pts, mat, layer, win));

    // Helper: 3D wheel assembly with rubber tread + recessed metallic aero-turbine hubcap.
    const wheelAssembly = (xIn, xOut, y0, y1, z0, z1, sideSign) => {
      const x0 = Math.min(xIn, xOut), x1 = Math.max(xIn, xOut);
      const xm = (y0 + y1) * 0.5, zm = (z0 + z1) * 0.5;
      const ry = (y1 - y0) * 0.32, rz = (z1 - z0) * 0.32;
      // Outer tire sidewall
      if (sideSign < 0) {
        add([[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]], MAT_WHEEL, 0);
        // Silver aero rim face slightly proud of outer sidewall
        add([[x0 - 0.35, xm + ry, zm - rz], [x0 - 0.35, xm - ry, zm - rz],
             [x0 - 0.35, xm - ry, zm + rz], [x0 - 0.35, xm + ry, zm + rz]], MAT_RIM, 1);
      } else {
        add([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], MAT_WHEEL, 0);
        add([[x1 + 0.35, xm - ry, zm - rz], [x1 + 0.35, xm + ry, zm - rz],
             [x1 + 0.35, xm + ry, zm + rz], [x1 + 0.35, xm - ry, zm + rz]], MAT_RIM, 1);
      }
      // Front & rear tire faces + top tread
      add([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], MAT_WHEEL, 0);
      add([[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]], MAT_WHEEL, 0);
      add([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], MAT_WHEEL, 0);
    };

    // 4 chunky 3D aero wheels (z = 0..14.5)
    wheelAssembly(-20.2, -25.4, -31.5, -15.5, 0.2, 14.5, -1);
    wheelAssembly(20.2, 25.4, -31.5, -15.5, 0.2, 14.5, 1);
    wheelAssembly(-20.2, -25.4, 15.5, 31.5, 0.2, 14.5, -1);
    wheelAssembly(20.2, 25.4, 15.5, 31.5, 0.2, 14.5, 1);

    // Dark matte EV battery tray / lower rocker skirts / front splitter / rear diffuser (z = 4.5..9.5)
    add([[-20.0, -44.8, 4.5], [20.0, -44.8, 4.5], [19.4, -44.4, 9.5], [-19.4, -44.4, 9.5]], MAT_TRIM, 1);
    add([[20.4, 44.8, 4.8], [-20.4, 44.8, 4.8], [-20.0, 44.4, 10.2], [20.0, 44.4, 10.2]], MAT_TRIM, 1);
    add([[-23.6, 37.5, 4.8], [-23.6, -36.5, 4.5], [-23.6, -36.5, 9.5], [-23.6, 37.5, 9.8]], MAT_TRIM, 1);
    add([[23.6, -36.5, 4.5], [23.6, 37.5, 4.8], [23.6, 37.5, 9.8], [23.6, -36.5, 9.5]], MAT_TRIM, 1);

    // Sculpted lower body flanks with athletic beltline tumblehome (z = 9.5..23.5)
    // Left flank (-X): lower door + upper shoulder crease
    add([[-24.2, 37.5, 9.8], [-24.2, -36.5, 9.5], [-24.8, -36.5, 17.0], [-24.8, 37.5, 17.8]], MAT_BODY, 2);
    add([[-24.8, 37.5, 17.8], [-24.8, -36.5, 17.0], [-22.4, -36.0, 23.0], [-22.4, 37.0, 24.4]], MAT_BODY, 2);
    // Right flank (+X): lower door + upper shoulder crease
    add([[24.2, -36.5, 9.5], [24.2, 37.5, 9.8], [24.8, 37.5, 17.8], [24.8, -36.5, 17.0]], MAT_BODY, 2);
    add([[24.8, -36.5, 17.0], [24.8, 37.5, 17.8], [22.4, 37.0, 24.4], [22.4, -36.0, 23.0]], MAT_BODY, 2);

    // Sculpted Front Aero Nose Wedge (y = -44.6 -> -36.0)
    // Front bumper fascia
    add([[-19.4, -44.4, 9.5], [19.4, -44.4, 9.5], [19.8, -43.4, 18.8], [-19.8, -43.4, 18.8]], MAT_BODY, 2);
    // Front-left & front-right corner bevels
    add([[-24.2, -36.5, 9.5], [-19.4, -44.4, 9.5], [-19.8, -43.4, 18.8], [-24.8, -36.5, 17.0]], MAT_BODY, 2);
    add([[-24.8, -36.5, 17.0], [-19.8, -43.4, 18.8], [-19.4, -42.5, 19.6], [-22.4, -36.0, 23.0]], MAT_BODY, 2);
    add([[19.4, -44.4, 9.5], [24.2, -36.5, 9.5], [24.8, -36.5, 17.0], [19.8, -43.4, 18.8]], MAT_BODY, 2);
    add([[19.8, -43.4, 18.8], [24.8, -36.5, 17.0], [22.4, -36.0, 23.0], [19.4, -42.5, 19.6]], MAT_BODY, 2);

    // Two-plane sculpted EV hood (subtle center ridge catches light cleanly!)
    // Front nose hood slope
    add([[-19.8, -43.4, 18.8], [0, -43.6, 19.8], [0, -35.8, 23.6], [-22.4, -36.0, 23.0]], MAT_BODY, 3);
    add([[0, -43.6, 19.8], [19.8, -43.4, 18.8], [22.4, -36.0, 23.0], [0, -35.8, 23.6]], MAT_BODY, 3);
    // Main sculpted hood (left & right power dome halves)
    add([[-22.4, -36.0, 23.0], [0, -35.8, 23.6], [0, -18.0, 24.4], [-21.8, -18.0, 23.6]], MAT_BODY, 3);
    add([[0, -35.8, 23.6], [22.4, -36.0, 23.0], [21.8, -18.0, 23.6], [0, -18.0, 24.4]], MAT_BODY, 3);

    // Sculpted Rear Kammback Tail + Ducktail Spoiler Lip (y = +37.0 -> +44.6)
    add([[20.0, 44.4, 10.2], [-20.0, 44.4, 10.2], [-20.4, 43.8, 22.8], [20.4, 43.8, 22.8]], MAT_BODY, 2);
    add([[-20.0, 44.4, 10.2], [-24.2, 37.5, 9.8], [-24.8, 37.5, 17.8], [-20.4, 43.8, 22.8]], MAT_BODY, 2);
    add([[-20.4, 43.8, 22.8], [-24.8, 37.5, 17.8], [-22.4, 37.0, 24.4], [-19.8, 43.2, 25.4]], MAT_BODY, 2);
    add([[24.2, 37.5, 9.8], [20.0, 44.4, 10.2], [20.4, 43.8, 22.8], [24.8, 37.5, 17.8]], MAT_BODY, 2);
    add([[24.8, 37.5, 17.8], [20.4, 43.8, 22.8], [19.8, 43.2, 25.4], [22.4, 37.0, 24.4]], MAT_BODY, 2);
    // Rear trunk deck + subtle upturned ducktail lip
    add([[-20.8, 34.5, 24.6], [20.8, 34.5, 24.6], [19.8, 43.2, 25.6], [-19.8, 43.2, 25.6]], MAT_BODY, 3);

    // Beltline body shoulders framing the cabin base
    add([[-22.4, -18.0, 23.6], [-20.4, -18.0, 23.6], [-20.4, 34.5, 24.6], [-22.4, 37.0, 24.4]], MAT_BODY, 3);
    add([[20.4, -18.0, 23.6], [22.4, -18.0, 23.6], [22.4, 37.0, 24.4], [20.4, 34.5, 24.6]], MAT_BODY, 3);

    // 3D Side Mirrors protruding from A-pillar bases (z = 23..27.5)
    const mirror = (side) => {
      const x0 = side < 0 ? -28.4 : 22.2;
      const x1 = side < 0 ? -22.2 : 28.4;
      add([[x0, -15.5, 23.0], [x1, -15.5, 23.0], [x1, -15.5, 27.2], [x0, -15.5, 27.2]], MAT_BODY, 4);
      add([[x1, -11.5, 23.0], [x0, -11.5, 23.0], [x0, -11.5, 27.2], [x1, -11.5, 27.2]], MAT_TRIM, 4);
      if (side < 0) add([[x0, -11.5, 23.0], [x0, -15.5, 23.0], [x0, -15.5, 27.2], [x0, -11.5, 27.2]], MAT_BODY, 4);
      else add([[x1, -15.5, 23.0], [x1, -11.5, 23.0], [x1, -11.5, 27.2], [x1, -15.5, 27.2]], MAT_BODY, 4);
      add([[x0, -15.5, 27.2], [x1, -15.5, 27.2], [x1, -11.5, 27.2], [x0, -11.5, 27.2]], MAT_BODY, 4);
    };
    mirror(-1);
    mirror(1);

    // Smooth Multi-Ring Sculpted Fastback Greenhouse & Crowned Dome Roof (z = 23.8 -> 42.4)
    // Lower greenhouse tier (z = 23.8 -> 35.6) with chamfered A- and C-pillar corners (no boxy 90° edges)
    add([[-18.4, -18.2, 23.8], [18.4, -18.2, 23.8], [15.4, -9.2, 35.6], [-15.4, -9.2, 35.6]], MAT_GLASS, 4, 'front');
    add([[-15.4, -9.2, 35.6], [15.4, -9.2, 35.6], [12.8, -4.6, 40.2], [-12.8, -4.6, 40.2]], MAT_GLASS, 4, 'front');
    // Rounded A-pillar corner bevels (front-left & front-right)
    add([[-20.4, -15.6, 23.9], [-18.4, -18.2, 23.8], [-15.4, -9.2, 35.6], [-17.0, -6.4, 35.8]], MAT_BODY, 4);
    add([[18.4, -18.2, 23.8], [20.4, -15.6, 23.9], [17.0, -6.4, 35.8], [15.4, -9.2, 35.6]], MAT_BODY, 4);

    // Left & right sculpted side windows (lower + upper curved tumblehome, tagged 'left' / 'right')
    add([[-20.4, 30.8, 24.5], [-20.4, -15.6, 23.9], [-17.0, -6.4, 35.8], [-17.0, 17.5, 36.2]], MAT_GLASS, 4, 'left');
    add([[-17.0, 17.5, 36.2], [-17.0, -6.4, 35.8], [-13.6, -2.6, 40.4], [-13.6, 13.8, 40.4]], MAT_GLASS, 4, 'left');
    add([[20.4, -15.6, 23.9], [20.4, 30.8, 24.5], [17.0, 17.5, 36.2], [17.0, -6.4, 35.8]], MAT_GLASS, 4, 'right');
    add([[17.0, -6.4, 35.8], [17.0, 17.5, 36.2], [13.6, 13.8, 40.4], [13.6, -2.6, 40.4]], MAT_GLASS, 4, 'right');

    // Rounded C-pillar corner bevels (rear-left & rear-right)
    add([[-18.2, 34.4, 24.6], [-20.4, 30.8, 24.5], [-17.0, 17.5, 36.2], [-15.2, 20.6, 35.8]], MAT_BODY, 4);
    add([[20.4, 30.8, 24.5], [18.2, 34.4, 24.6], [15.2, 20.6, 35.8], [17.0, 17.5, 36.2]], MAT_BODY, 4);

    // Fastback rear windshield (upper curved + lower raked sweep, tagged 'rear')
    add([[-12.8, 16.0, 40.2], [12.8, 16.0, 40.2], [15.2, 20.6, 35.8], [-15.2, 20.6, 35.8]], MAT_GLASS, 4, 'rear');
    add([[-15.2, 20.6, 35.8], [15.2, 20.6, 35.8], [18.2, 34.4, 24.6], [-18.2, 34.4, 24.6]], MAT_GLASS, 4, 'rear');

    // Sculpted arched body-color roof rails & rounded corner chamfers (smooth transition into dome)
    add([[-17.0, -6.4, 35.8], [-15.4, -9.2, 35.6], [-12.8, -4.6, 40.2], [-13.6, -2.6, 40.4]], MAT_BODY, 5);
    add([[15.4, -9.2, 35.6], [17.0, -6.4, 35.8], [13.6, -2.6, 40.4], [12.8, -4.6, 40.2]], MAT_BODY, 5);
    add([[-15.2, 20.6, 35.8], [-17.0, 17.5, 36.2], [-13.6, 13.8, 40.4], [-12.8, 16.0, 40.2]], MAT_BODY, 5);
    add([[17.0, 17.5, 36.2], [15.2, 20.6, 35.8], [12.8, 16.0, 40.2], [13.6, 13.8, 40.4]], MAT_BODY, 5);

    // Gently crowned dome roof: sculpted rails + two-slope arched panoramic canopy peaking at z = 42.4
    add([[-13.6, -2.6, 40.4], [-10.8, -2.6, 41.3], [-10.8, 13.8, 41.3], [-13.6, 13.8, 40.4]], MAT_BODY, 5);
    add([[10.8, -2.6, 41.3], [13.6, -2.6, 40.4], [13.6, 13.8, 40.4], [10.8, 13.8, 41.3]], MAT_BODY, 5);
    add([[-12.8, -4.6, 40.2], [12.8, -4.6, 40.2], [10.8, -2.6, 41.3], [-10.8, -2.6, 41.3]], MAT_BODY, 5);
    add([[-10.8, 13.8, 41.3], [10.8, 13.8, 41.3], [12.8, 16.0, 40.2], [-12.8, 16.0, 40.2]], MAT_BODY, 5);
    // Crowned panoramic glass roof (left & right arched dome halves catching light smoothly)
    add([[-10.8, -2.6, 41.3], [0, -2.8, 42.4], [0, 14.0, 42.4], [-10.8, 13.8, 41.3]], MAT_GLASS, 5, 'roof');
    add([[0, -2.8, 42.4], [10.8, -2.6, 41.3], [10.8, 13.8, 41.3], [0, 14.0, 42.4]], MAT_GLASS, 5, 'roof');

    // Signature Leon Bucks EV 3D LED Lightbars
    // Front full-width icy-white LED lightbar
    add([[-17.4, -44.5, 13.0], [17.4, -44.5, 13.0], [17.4, -44.1, 16.4], [-17.4, -44.1, 16.4]], MAT_HEADLIGHT, 6);
    // Rear full-width ruby-red LED taillight bar (flares bright on braking)
    add([[18.0, 44.5, 16.5], [-18.0, 44.5, 16.5], [-18.0, 44.1, 20.4], [18.0, 44.1, 20.4]], MAT_TAILLIGHT, 6);

    // Leon Bucks metallic hood emblem
    add([[-2.6, -38.5, 22.4], [2.6, -38.5, 22.4], [2.0, -33.2, 23.9], [-2.0, -33.2, 23.9]], MAT_BADGE, 6);

    return F;
  }

  // Ultra-fast LOD template for zoomed-out views (6 faces total).
  function buildLodTemplate() {
    const F = [];
    const add = (pts, mat, layer) => F.push(makeFace(pts, mat, layer));
    add([[-23, -43, 8], [23, -43, 8], [23, -43, 24], [-23, -43, 24]], MAT_BODY, 0);
    add([[23, 43, 8], [-23, 43, 8], [-23, 43, 24], [23, 43, 24]], MAT_BODY, 0);
    add([[-23, 43, 8], [-23, -43, 8], [-23, -43, 24], [-23, 43, 24]], MAT_BODY, 0);
    add([[23, -43, 8], [23, 43, 8], [23, 43, 24], [23, -43, 24]], MAT_BODY, 0);
    add([[-23, -43, 24], [23, -43, 24], [23, 43, 24], [-23, 43, 24]], MAT_BODY, 1);
    add([[-16, -15, 41], [16, -15, 41], [16, 26, 41], [-16, 26, 41]], MAT_GLASS, 2);
    return F;
  }

  const FULL_FACES = buildFullTemplate();
  const LOD_FACES = buildLodTemplate();

  // Reusable zero-allocation scratch buffers shared across all car draws.
  const MAX_FACES = FULL_FACES.length;
  const _lean = [0, 0];
  const _px = new Float64Array(8);
  const _py = new Float64Array(8);
  const _visIdx = new Int32Array(MAX_FACES);
  const _visDepth = new Float64Array(MAX_FACES);

  // Parking lot density scrubbing configuration (used by city-district.js & game.js).
  // Thinned on the user's word (2026-12-09): a full 3D EV costs ~370 canvas
  // calls, so a city of them stays sparse -- one spot in ten, 12 m apart
  // (Joliet keeps ~200 of its 2,756 mapped spots, down from ~720).
  const PARKING_KEEP_RATE = 0.1;
  const PARKING_MIN_SPACING = 240;
  const PARKING_DECK_MAX_CARS = 5;

  // ---- Breakable Windows, Bullet-Hole Decals & Shatter FX ---------------------------------
  const WINDOW_MAX_HP = 3;
  function ensureWindows(car) {
    if (!car) return null;
    if (!car.windows) {
      car.windows = {
        front: { hp: WINDOW_MAX_HP, maxHp: WINDOW_MAX_HP, broken: false, decals: [] },
        rear:  { hp: WINDOW_MAX_HP, maxHp: WINDOW_MAX_HP, broken: false, decals: [] },
        left:  { hp: WINDOW_MAX_HP, maxHp: WINDOW_MAX_HP, broken: false, decals: [] },
        right: { hp: WINDOW_MAX_HP, maxHp: WINDOW_MAX_HP, broken: false, decals: [] },
      };
    }
    return car.windows;
  }

  function spawnGlassShards(car, zone) {
    if (!car) return;
    const shards = car._glassShards || (car._glassShards = []);
    const a = Number.isFinite(car.visAngle) ? car.visAngle : (car.angle || 0);
    const ca = Math.cos(a), sa = Math.sin(a);
    let lx = 0, ly = 0, lz = 32, nx = 0, ny = 0;
    if (zone === 'front') { lx = 0; ly = -14; lz = 33; ny = -1; }
    else if (zone === 'rear') { lx = 0; ly = 24; lz = 33; ny = 1; }
    else if (zone === 'left') { lx = -19; ly = 2; lz = 33; nx = -1; }
    else if (zone === 'right') { lx = 19; ly = 2; lz = 33; nx = 1; }
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * Math.PI * 2 + (i * 0.61);
      const spread = 12 + (i % 5) * 9;
      const dlx = lx + Math.cos(ang) * 7;
      const dly = ly + Math.sin(ang) * 7;
      const wx = car.x + dlx * ca - dly * sa;
      const wy = car.y + dlx * sa + dly * ca;
      const wnx = nx * ca - ny * sa;
      const wny = nx * sa + ny * ca;
      shards.push({
        x: wx, y: wy, z: lz + (i % 4) * 2,
        vx: (wnx * 48 + Math.cos(ang) * spread) + (car.vx || 0) * 0.35,
        vy: (wny * 48 + Math.sin(ang) * spread) + (car.vy || 0) * 0.35,
        vz: 38 + (i % 5) * 14,
        sz: 2.2 + (i % 3) * 1.1,
        rot: ang,
        life: 0.72 + (i % 4) * 0.12,
        maxLife: 0.95
      });
    }
    if (shards.length > 48) shards.splice(0, shards.length - 48);
  }

  function damageWindow(car, zone, hitU, hitV) {
    const wins = ensureWindows(car);
    if (!wins || !wins[zone]) return { broken: false, shatteredNow: false };
    const w = wins[zone];
    if (w.broken) return { broken: true, alreadyBroken: true, shatteredNow: false };
    w.hp = Math.max(0, (w.hp | 0) - 1);
    const u = Number.isFinite(hitU) ? Math.max(0.15, Math.min(0.85, hitU)) : (0.32 + ((w.decals.length * 0.23) % 0.42));
    const v = Number.isFinite(hitV) ? Math.max(0.18, Math.min(0.82, hitV)) : (0.35 + ((w.decals.length * 0.19) % 0.36));
    if (w.decals.length < 4) {
      w.decals.push({ u, v, seed: (w.decals.length + 1) * 13 + zone.charCodeAt(0) });
    }
    if (w.hp <= 0) {
      w.broken = true;
      spawnGlassShards(car, zone);
      return { broken: true, shatteredNow: true };
    }
    return { broken: false, shatteredNow: false, hp: w.hp };
  }

  function hitTestBullet(car, wx, wy) {
    if (!car || car.hp <= 0) return null;
    const a = Number.isFinite(car.visAngle) ? car.visAngle : (car.angle || 0);
    const ca = Math.cos(a), sa = Math.sin(a);
    const dx = wx - car.x, dy = wy - car.y;
    const lx = dx * ca + dy * sa;
    const ly = -dx * sa + dy * ca;
    if (Math.abs(lx) > 25 || Math.abs(ly) > 45) return null;
    let zone = null, u = 0.5, v = 0.5;
    if (ly >= -22 && ly <= -4 && Math.abs(lx) <= 21) {
      zone = 'front'; u = (lx + 20) / 40; v = (ly + 22) / 18;
    } else if (ly >= 14 && ly <= 36 && Math.abs(lx) <= 21) {
      zone = 'rear'; u = (lx + 20) / 40; v = (ly - 14) / 22;
    } else if (ly > -18 && ly < 32 && lx < -10) {
      zone = 'left'; u = (ly + 18) / 50; v = 0.5;
    } else if (ly > -18 && ly < 32 && lx > 10) {
      zone = 'right'; u = (ly + 18) / 50; v = 0.5;
    }
    if (!zone) return { hitBody: true, zone: null };
    const res = damageWindow(car, zone, u, v);
    return Object.assign({ hitBody: true, zone }, res);
  }

  // ---- Drive-By Mechanics: Driver (Left/Right Hand Relay) & 8-Dir Passengers -------------
  const ONE_HANDED_NAMES = new Set([
    'PISTOL', 'REVOLVER', 'TASER', 'SMG', 'DUAL_SMG',
    'DRUM_AUTO_PISTOL', 'STOCK_AUTO_PISTOL', 'MICRO_DRACO'
  ]);
  function isOneHandedWeapon(w) {
    if (!w) return false;
    const key = typeof w === 'string' ? w.toUpperCase() : String(w.id || w.name || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    if (ONE_HANDED_NAMES.has(key)) return true;
    if (key.includes('PISTOL') || key.includes('REVOLVER') || key.includes('SMG') ||
        key.includes('DRACO') || key.includes('TASER') || key.includes('DRUM')) return true;
    return false;
  }

  function resolveDriverDriveByPose(car, worldAimAngle) {
    const a = Number.isFinite(car && car.visAngle) ? car.visAngle : (Number.isFinite(car && car.angle) ? car.angle : 0);
    const carFwdWorld = a - Math.PI * 0.5;
    const relAim = wrapAngle((Number.isFinite(worldAimAngle) ? worldAimAngle : carFwdWorld) - carFwdWorld);
    const ca = Math.cos(a), sa = Math.sin(a);
    const dirX = Math.sin(relAim);
    const dirY = -Math.cos(relAim);

    const driverSide = relAim < 0;
    const shootHand = driverSide ? 'LEFT' : 'RIGHT';
    const wheelHand = driverSide ? 'RIGHT' : 'LEFT';

    const head = { x: -8.6, y: -0.5, z: 36.2 };
    const wheel = { x: -8.6, y: -9.8, z: 30.8 };
    let shoulder, elbow, hand, muzzleLocal;
    let selfWindowZone = null;

    if (driverSide) {
      // Relayed to LEFT hand: elbow slightly past the outside of driver-side window (-24.2)
      shoulder = { x: -13.5, y: -0.8, z: 32.8 };
      elbow = { x: -24.2, y: -1.6 + dirY * 4.5, z: 32.0 };
      hand = { x: elbow.x + dirX * 9.5, y: elbow.y + dirY * 9.5, z: 32.2 };
      muzzleLocal = { x: hand.x + dirX * 9.0, y: hand.y + dirY * 9.0, z: 32.4 };
      if (relAim > -0.38) selfWindowZone = 'front';
      else if (relAim < -2.72) selfWindowZone = 'rear';
      else selfWindowZone = 'left';
    } else {
      // Anchored LEFT hand on wheel, shooting with RIGHT hand across NE / E / SE (breaks own windshields)
      shoulder = { x: -4.2, y: -0.8, z: 32.8 };
      elbow = { x: -1.5 + dirX * 5.2, y: -1.5 + dirY * 5.2, z: 32.4 };
      hand = { x: elbow.x + dirX * 9.5, y: elbow.y + dirY * 9.5, z: 32.6 };
      muzzleLocal = { x: hand.x + dirX * 9.0, y: hand.y + dirY * 9.0, z: 32.8 };
      if (relAim < 0.98) selfWindowZone = 'front';
      else if (relAim < 2.22) selfWindowZone = 'right';
      else selfWindowZone = 'rear';
    }

    const muzzleWorldX = (car ? car.x : 0) + muzzleLocal.x * ca - muzzleLocal.y * sa;
    const muzzleWorldY = (car ? car.y : 0) + muzzleLocal.x * sa + muzzleLocal.y * ca;

    return {
      relAim,
      shootHand,
      wheelHand,
      driverSide,
      head,
      wheel,
      shoulder,
      elbow,
      hand,
      muzzleLocal,
      muzzleWorldX,
      muzzleWorldY,
      selfWindowZone
    };
  }

  const PASSENGER_DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const PASSENGER_SEATS = {
    FRONT_RIGHT: { side: 1,  baseX: 10.5,  baseY: -1.0, frameX: 18.8 },
    REAR_LEFT:   { side: -1, baseX: -10.5, baseY: 10.5, frameX: -18.8 },
    REAR_RIGHT:  { side: 1,  baseX: 10.5,  baseY: 10.5, frameX: 18.8 },
  };
  function resolvePassengerDriveByPose(seatKey, relAim, isFiring) {
    const seat = PASSENGER_SEATS[seatKey] || PASSENGER_SEATS.FRONT_RIGHT;
    const norm = ((relAim % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const octant = Math.round(norm / (Math.PI / 4)) % 8;
    const dirName = PASSENGER_DIRS[octant];
    const dirX = Math.sin(relAim);
    const dirY = -Math.cos(relAim);

    const outward = seat.side > 0 ? (dirName === 'E' || dirName === 'NE' || dirName === 'SE')
                                  : (dirName === 'W' || dirName === 'NW' || dirName === 'SW');
    const perchedOnFrame = !outward;
    const recoil = isFiring ? -2.2 : 0;

    let torso, head, shoulder, elbow, hand, muzzleLocal;
    if (perchedOnFrame) {
      // Sitting on window frame, elevated cleanly above roof rail aiming over hood/roof!
      torso = { x: seat.frameX * 0.96, y: seat.baseY, z: 39.2 };
      head = { x: seat.frameX * 0.92 + dirX * 2.0, y: seat.baseY + dirY * 2.0, z: 46.5 };
      shoulder = { x: torso.x + dirX * 2.2, y: torso.y + dirY * 2.2, z: 43.2 };
      elbow = { x: shoulder.x + dirX * 6.5, y: shoulder.y + dirY * 6.5, z: 43.8 };
      hand = { x: elbow.x + dirX * (8.5 + recoil), y: elbow.y + dirY * (8.5 + recoil), z: 44.0 };
      muzzleLocal = { x: hand.x + dirX * 9.5, y: hand.y + dirY * 9.5, z: 44.2 };
    } else {
      // Leaning smoothly out open side window frame
      torso = { x: seat.frameX * 0.92, y: seat.baseY, z: 31.8 };
      head = { x: seat.frameX + seat.side * 2.4, y: seat.baseY + dirY * 1.5, z: 36.2 };
      shoulder = { x: seat.frameX + seat.side * 3.0, y: seat.baseY, z: 33.4 };
      elbow = { x: shoulder.x + dirX * 6.2, y: shoulder.y + dirY * 6.2, z: 33.2 };
      hand = { x: elbow.x + dirX * (8.2 + recoil), y: elbow.y + dirY * (8.2 + recoil), z: 33.2 };
      muzzleLocal = { x: hand.x + dirX * 9.0, y: hand.y + dirY * 9.0, z: 33.4 };
    }

    return {
      seat: seatKey || 'FRONT_RIGHT',
      dirName,
      octant,
      perchedOnFrame,
      clearsOwnCar: true,
      torso,
      head,
      shoulder,
      elbow,
      hand,
      muzzleLocal
    };
  }

  // ---- Oriented 2D Vector Hitbox Solver (Roadkill & Non-Lethal Bump Physics) -------------
  // Transforms an actor into the car's exact oriented bounding box (halfW=25, halfL=45)
  // and returns impact zone, penetration push-out, relative impact speed, launch vector,
  // off-center bumper torque (spinSign), and severity ('LETHAL' | 'NUDGE' | 'BRUSH').
  function resolveVehicleActorHit(car, actor) {
    if (!car || !actor || car.hp <= 0 || actor.dead || actor.hp <= 0 || actor.isCorpse) return null;
    const a = Number.isFinite(car.visAngle) ? car.visAngle : (Number.isFinite(car.angle) ? car.angle : 0);
    const ca = Math.cos(a), sa = Math.sin(a);
    const dx = actor.x - car.x, dy = actor.y - car.y;
    // Car local space: +X right, +Y rear, -Y front bumper
    const lx = dx * ca + dy * sa;
    const ly = -dx * sa + dy * ca;
    const r = Math.max(8, ((actor.bodyW || 20) * 0.44));
    const halfW = 25 + r;
    const halfL = 45 + r;
    if (Math.abs(lx) > halfW || Math.abs(ly) > halfL) return null;

    const penX = halfW - Math.abs(lx);
    const penY = halfL - Math.abs(ly);
    let lnx = 0, lny = 0, pen = 0, zone = 'FRONT_BUMPER';
    if (penY <= penX) {
      pen = penY;
      lny = ly < 0 ? -1 : 1;
      zone = ly < 0 ? 'FRONT_BUMPER' : 'REAR_BUMPER';
    } else {
      pen = penX;
      lnx = lx < 0 ? -1 : 1;
      zone = lx < 0 ? 'SIDE_SWIPE_LEFT' : 'SIDE_SWIPE_RIGHT';
    }

    // Rotate local normal back to world space
    const nx = lnx * ca - lny * sa;
    const ny = lnx * sa + lny * ca;
    const pushX = nx * (pen + 2.5);
    const pushY = ny * (pen + 2.5);

    const vx = Number.isFinite(car.vx) ? car.vx : (Math.sin(a) * (car.speed || 0));
    const vy = Number.isFinite(car.vy) ? car.vy : (-Math.cos(a) * (car.speed || 0));
    const carSpeed = Math.hypot(vx, vy);
    const closingSpeed = Math.max(0, vx * nx + vy * ny);
    // Sideswipes impart glancing rotational momentum proportional to vehicle speed
    const impactSpeed = (zone === 'SIDE_SWIPE_LEFT' || zone === 'SIDE_SWIPE_RIGHT')
      ? Math.max(closingSpeed, carSpeed * 0.56)
      : Math.max(closingSpeed, carSpeed * 0.85);

    // Blend car velocity vector with OBB deflection normal so corner bumper hits whip diagonally
    const deflX = nx * (0.45 + Math.min(0.45, Math.abs(lx) / 28));
    const deflY = ny * (0.45 + Math.min(0.45, Math.abs(lx) / 28));
    const velScale = carSpeed > 1 ? 1 / carSpeed : 0;
    const dirX = vx * velScale * 0.72 + deflX;
    const dirY = vy * velScale * 0.72 + deflY;
    const launchAngle = Math.atan2(dirY, dirX);
    const spinSign = lx >= 0 ? 1 : -1;

    let severity = 'BRUSH';
    let damage = 0;
    if (impactSpeed >= 225) {
      severity = 'LETHAL';
      damage = Math.round(65 + (impactSpeed - 225) * 0.42);
    } else if (impactSpeed >= 38) {
      severity = 'NUDGE';
      damage = Math.round(5 + (impactSpeed - 38) * 0.09);
    }

    return {
      zone,
      nx, ny,
      pushX, pushY,
      lx, ly,
      carSpeed,
      impactSpeed,
      launchAngle,
      spinSign,
      severity,
      damage
    };
  }

  function paletteFor(car) {
    if (car && Number.isInteger(car.colorIndex)) {
      const idx = ((car.colorIndex % PALETTES.length) + PALETTES.length) % PALETTES.length;
      return PALETTES[idx];
    }
    if (car && Array.isArray(car.col) && car.col.length >= 3) {
      return { name: 'Custom', body: car.col, trim: [34, 38, 46] };
    }
    return PALETTES[0];
  }

  // Standard lightweight vehicle factory (parked & drivable ready).
  function createVehicle(opts) {
    const o = opts || {};
    const colorIndex = Number.isInteger(o.colorIndex)
      ? ((o.colorIndex % PALETTES.length) + PALETTES.length) % PALETTES.length
      : 0;
    const pal = PALETTES[colorIndex];
    const col = Array.isArray(o.col) && o.col.length >= 3
      ? [o.col[0], o.col[1], o.col[2]]
      : [pal.body[0], pal.body[1], pal.body[2]];
    const parked = o.parked !== false;
    return {
      x: Number(o.x) || 0,
      y: Number(o.y) || 0,
      w: BODY_L,
      h: BODY_W,
      angle: Number.isFinite(o.angle) ? o.angle : Math.PI * 0.5,
      isCar: true,
      isParkingCar: o.isParkingCar !== false,
      isLeonEV: true,
      model: MODEL_ID,
      colorIndex,
      col,
      hp: Number.isFinite(o.hp) ? o.hp : 100,
      maxHp: Number.isFinite(o.maxHp) ? o.maxHp : 100,
      parked,
      // Lightweight EV kinematics state
      vx: 0,
      vy: 0,
      speed: 0,
      steer: 0,
      throttle: 0,
      brake: 0,
      braking: false,
      wheelPhase: 0,
      lights: parked ? 'STANDBY' : 'DRIVE',
      driver: null,
    };
  }

  function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  // Convert twin-stick / WASD directional vector (ix, iy) + optional brake into
  // intuitive EV throttle & steer commands, then step kinematics + collision!
  // Local -Y is front bumper, so forward heading vector is (sin(angle), -cos(angle)).
  function driveVehicleFromInput(car, ix, iy, brakeHeld, dtSec, canMoveAt) {
    if (!car || car.hp <= 0) return;
    const mag = Math.hypot(ix || 0, iy || 0);
    if (brakeHeld) {
      car.throttle = 0;
      car.brake = 1;
      car.steer = (car.steer || 0) * 0.85;
      car.braking = true;
    } else if (mag > 0.14) {
      // Desired heading angle matching forward = (sin(a), -cos(a)) -> a = atan2(ix, -iy)
      const desired = Math.atan2(ix, -iy);
      const diff = wrapAngle(desired - (car.angle || 0));
      const absDiff = Math.abs(diff);
      const spd = car.speed || 0;
      // Smoothly brake before gliding into reverse — zero abrupt heading snaps!
      if (absDiff > 2.30 && spd <= 48) {
        car.throttle = -Math.min(1, mag) * 0.84;
        car.brake = 0;
        const revDiff = wrapAngle(desired - wrapAngle((car.angle || 0) + Math.PI));
        car.steer = Math.max(-0.68, Math.min(0.68, revDiff * 0.75));
        car.braking = false;
      } else if (absDiff > 2.25 && spd > 48) {
        // Progressive braking arc while scrubbing speed
        car.throttle = 0;
        car.brake = 0.88;
        car.steer = Math.max(-0.65, Math.min(0.65, diff * 0.55));
        car.braking = true;
      } else {
        // Gentle throttle ease when turning hard so corners feel sweeping & floaty
        const cornerEase = 1 - 0.24 * Math.min(1, absDiff / 1.8);
        car.throttle = Math.min(1, mag) * cornerEase;
        car.brake = 0;
        car.steer = Math.max(-0.78, Math.min(0.78, diff * 0.92));
        car.braking = false;
      }
    } else {
      car.throttle = 0;
      car.brake = 0;
      car.steer = 0;
      car.braking = false;
    }
    stepVehicle(car, dtSec, canMoveAt);
  }

  // Tank-style driving controls:
  // - throttle01 (0..1): analog R-trigger gas pressure (or interpolated touch ramp)
  // - brakeRev01 (0..1): analog L-trigger brake / reverse
  // - steerX (-1..+1): strict horizontal Left Stick axis (left = CCW, right = CW)
  function driveVehicleTank(car, throttle01, brakeRev01, steerX, dtSec, canMoveAt) {
    if (!car || car.hp <= 0) return;
    const gas = Math.max(0, Math.min(1, Number(throttle01) || 0));
    const brk = Math.max(0, Math.min(1, Number(brakeRev01) || 0));
    const sx = Math.max(-1, Math.min(1, Number(steerX) || 0));
    const fwd = Number.isFinite(car.speed) ? car.speed : 0;

    if (brk > 0.08 && fwd > 18) {
      // Braking proportionally while rolling forward
      car.throttle = 0;
      car.brake = brk;
      car.braking = true;
      car.gasCeiling = 1;
    } else if (brk > 0.12 && fwd <= 18 && gas < 0.1) {
      // Smoothly glide into reverse when stopped/slow
      car.throttle = -brk * 0.85;
      car.brake = 0;
      car.braking = false;
      car.gasCeiling = brk;
    } else if (gas > 0.04) {
      car.throttle = gas;
      car.brake = 0;
      car.braking = false;
      car.gasCeiling = gas;
    } else {
      car.throttle = 0;
      car.brake = brk;
      car.braking = brk > 0.08;
      car.gasCeiling = 1;
    }
    // Strict horizontal axis steering (tank controls)
    car.steer = sx * 0.82;
    car._tankSteer = true;
    stepVehicle(car, dtSec, canMoveAt);
  }

  // Floaty, weighty EV kinematics: persistent 2D velocity with lateral drift slip,
  // damped angular momentum, gentle coasting glide, and smooth suspension roll/pitch.
  // Zero-cost no-op for parked stationary cars.
  // ---- Precise outlines: a car is its own rotated box --------------------------------------
  // Car-local space: +x across to the right, +y back to the rear (the front
  // bumper is -y), half width 25 and half length 45 -- the same box the bullet
  // and run-over tests use. Each test gives the push out of the overlap:
  // { nx, ny } a unit normal pointing away from the other shape toward the car
  // (or the circle), and depth, how far along it the two overlap; null when
  // they do not touch.
  const CAR_HW = 25, CAR_HL = 45;
  function obbVsAabb(x, y, a, hw, hl, bx, by, bhw, bhh) {
    const ca = Math.cos(a), sa = Math.sin(a), dx = x - bx, dy = y - by;
    let best = Infinity, bnx = 0, bny = 0;
    for (let k = 0; k < 4; k++) {
      const ax = k === 0 ? 1 : k === 1 ? 0 : k === 2 ? ca : -sa, ay = k === 0 ? 0 : k === 1 ? 1 : k === 2 ? sa : ca;
      const rCar = hw * Math.abs(ca * ax + sa * ay) + hl * Math.abs(-sa * ax + ca * ay);
      const rBox = bhw * Math.abs(ax) + bhh * Math.abs(ay);
      const d = dx * ax + dy * ay, overlap = rCar + rBox - Math.abs(d);
      if (overlap <= 0) return null;
      if (overlap < best) { best = overlap; const s = d >= 0 ? 1 : -1; bnx = ax * s; bny = ay * s; }
    }
    return { nx: bnx, ny: bny, depth: best };
  }
  function obbVsObb(x, y, a, hw, hl, x2, y2, a2, hw2, hl2) {
    const c1 = Math.cos(a), s1 = Math.sin(a), c2 = Math.cos(a2), s2 = Math.sin(a2), dx = x - x2, dy = y - y2;
    const axes = [c1, s1, -s1, c1, c2, s2, -s2, c2];
    let best = Infinity, bnx = 0, bny = 0;
    for (let k = 0; k < 8; k += 2) {
      const ax = axes[k], ay = axes[k + 1];
      const r1 = hw * Math.abs(c1 * ax + s1 * ay) + hl * Math.abs(-s1 * ax + c1 * ay);
      const r2 = hw2 * Math.abs(c2 * ax + s2 * ay) + hl2 * Math.abs(-s2 * ax + c2 * ay);
      const d = dx * ax + dy * ay, overlap = r1 + r2 - Math.abs(d);
      if (overlap <= 0) return null;
      if (overlap < best) { best = overlap; const s = d >= 0 ? 1 : -1; bnx = ax * s; bny = ay * s; }
    }
    return { nx: bnx, ny: bny, depth: best };
  }
  // A circle (a body at px, py of radius r) against a car's box: the normal
  // points from the car out to the circle.
  function obbVsCircle(x, y, a, hw, hl, px, py, r) {
    const ca = Math.cos(a), sa = Math.sin(a), dx = px - x, dy = py - y;
    const lx = dx * ca + dy * sa, ly = -dx * sa + dy * ca;
    const qx = Math.max(-hw, Math.min(hw, lx)), qy = Math.max(-hl, Math.min(hl, ly));
    let ox = lx - qx, oy = ly - qy, d = Math.hypot(ox, oy), depth;
    if (d > 1e-6) { if (d >= r) return null; ox /= d; oy /= d; depth = r - d; }
    else {
      // The centre is inside the box: out by the nearest side.
      const px2 = hw - Math.abs(lx), py2 = hl - Math.abs(ly);
      if (px2 < py2) { ox = lx >= 0 ? 1 : -1; oy = 0; depth = px2 + r; } else { ox = 0; oy = ly >= 0 ? 1 : -1; depth = py2 + r; }
    }
    return { nx: ox * ca - oy * sa, ny: ox * sa + oy * ca, depth };
  }
  // ---- Rigid-body knocks: two axles, an impulse where the blow lands ----------------------
  // A car is a rigid box of mass MASS and moment INERTIA, balanced on two axles
  // AXLE before and behind its middle. A blow is an impulse at the point of
  // contact (resolveContact): it changes the car's speed and its spin at once,
  // as a struck body does -- a side blow to the tail swings the tail round the
  // front axle. On its tyres (stepLoose) each axle grips sideways in
  // proportion to its slip until the force passes the tyres' friction, and
  // then slides: so a car knocked loose fishtails, spins out and scrubs to a
  // stop, smoothly, frame by frame. Nothing is ever moved by a jump.
  const MASS = 1, INERTIA = MASS * (2 * CAR_HW * 2 * CAR_HW + 2 * CAR_HL * 2 * CAR_HL) / 12, AXLE = 30;
  const G = 196;   // 9.8 m/s/s at 20 units a metre
  const angleOf = (c) => Number.isFinite(c.angle) ? c.angle : (Number.isFinite(c.visAngle) ? c.visAngle : Math.PI * .5);
  // The corner of a car's box furthest along (dx, dy).
  function supportPoint(x, y, a, hw, hl, dx, dy) {
    const ca = Math.cos(a), sa = Math.sin(a), u = (ca * dx + sa * dy) >= 0 ? 1 : -1, v = (-sa * dx + ca * dy) >= 0 ? 1 : -1;
    return [x + ca * hw * u - sa * hl * v, y + sa * hw * u + ca * hl * v];
  }
  function pointInObb(px, py, x, y, a, hw, hl) {
    const ca = Math.cos(a), sa = Math.sin(a), dx = px - x, dy = py - y;
    return Math.abs(dx * ca + dy * sa) <= hw + .5 && Math.abs(-dx * sa + dy * ca) <= hl + .5;
  }
  const isCarObj = (o) => !!o && (o.isLeonEV || o.isCar || o.isParkingCar) && Number.isFinite(o.x) && !(o.w > 0 && o.h > 0 && !o.isLeonEV);
  // The blow: c is the push out of the overlap (c.nx, c.ny toward car), c.obj
  // what was struck -- another car (it takes the opposite impulse and is
  // knocked loose) or a solid box (immovable). Restitution and contact
  // friction both apply. The impact speed back, for the shake.
  function resolveContact(car, c) {
    const o = c && c.obj;
    if (!o) return 0;
    const a = angleOf(car), other = isCarObj(o) && o !== car ? o : null;
    const cA = supportPoint(car.x, car.y, a, CAR_HW, CAR_HL, -c.nx, -c.ny);
    let cB, inA, inB;
    if (other) {
      const ao = angleOf(other);
      cB = supportPoint(other.x, other.y, ao, CAR_HW, CAR_HL, c.nx, c.ny);
      inB = pointInObb(cA[0], cA[1], other.x, other.y, ao, CAR_HW, CAR_HL);
    } else {
      const hw = (o.w || 0) / 2, hh = (o.h || 0) / 2;
      cB = [o.x + (c.nx > .3 ? hw : c.nx < -.3 ? -hw : 0), o.y + (c.ny > .3 ? hh : c.ny < -.3 ? -hh : 0)];
      inB = Math.abs(cA[0] - o.x) <= hw + .5 && Math.abs(cA[1] - o.y) <= hh + .5;
    }
    inA = pointInObb(cB[0], cB[1], car.x, car.y, a, CAR_HW, CAR_HL);
    const px = inB && !inA ? cA[0] : inA && !inB ? cB[0] : (cA[0] + cB[0]) / 2;
    const py = inB && !inA ? cA[1] : inA && !inB ? cB[1] : (cA[1] + cB[1]) / 2;
    const wA = car.angVel || 0, wB = other ? other.angVel || 0 : 0;
    const rAx = px - car.x, rAy = py - car.y, rBx = other ? px - other.x : 0, rBy = other ? py - other.y : 0;
    const rvx = (car.vx || 0) - wA * rAy - (other ? (other.vx || 0) - wB * rBy : 0);
    const rvy = (car.vy || 0) + wA * rAx - (other ? (other.vy || 0) + wB * rBx : 0);
    const vn = rvx * c.nx + rvy * c.ny;
    if (vn >= 0) return 0;
    const invB = other ? 1 / MASS : 0, invIB = other ? 1 / INERTIA : 0;
    const rAn = rAx * c.ny - rAy * c.nx, rBn = rBx * c.ny - rBy * c.nx;
    const j = -(1 + (other ? .25 : .2)) * vn / (1 / MASS + invB + rAn * rAn / INERTIA + rBn * rBn * invIB);
    const tx = -c.ny, ty = c.nx, vt = rvx * tx + rvy * ty, rAt = rAx * ty - rAy * tx, rBt = rBx * ty - rBy * tx;
    const jt = Math.max(-.45 * j, Math.min(.45 * j, -vt / (1 / MASS + invB + rAt * rAt / INERTIA + rBt * rBt * invIB)));
    const Jx = c.nx * j + tx * jt, Jy = c.ny * j + ty * jt;
    car.vx = (car.vx || 0) + Jx / MASS; car.vy = (car.vy || 0) + Jy / MASS;
    car.angVel = wA + (rAx * Jy - rAy * Jx) / INERTIA;
    spinOut(car, car.angVel - wA, -vn);
    // Sparks where the metal met, in the game's comic hit style.
    if (typeof emitCarCrashSparks === 'function') emitCarCrashSparks(px, py, c.nx, c.ny, -vn, vt);
    if (other) {
      other.vx = (other.vx || 0) - Jx * invB; other.vy = (other.vy || 0) - Jy * invB;
      other.angVel = wB - (rBx * Jy - rBy * Jx) * invIB;
      if (other.driver) spinOut(other, other.angVel - wB, -vn);
      else { other.loose = true; other._rest = 0; }
    }
    return -vn;
  }
  // A driven car hit hard enough to turn it is the tyres', not the wheel's,
  // for a moment: it slides on until the driver has it back.
  function spinOut(car, dw, impact) {
    if (!car.driver) return;
    const k = Math.min(1.3, Math.abs(dw) * .45 + Math.max(0, impact - 160) / 500);
    if (k > .15) car._spin = Math.max(car._spin || 0, k);
  }
  // On its tyres alone: four substeps of the two-axle grip and slide, each
  // move tested against the world (canMoveAt, as the drive uses it) and every
  // contact resolved as a blow. roll: the wheels roll free (a spinning driven
  // car), else the brakes hold them (a car knocked loose). It comes to rest
  // when it has nearly stopped.
  function stepLoose(car, dtSec, canMoveAt, roll) {
    if (!car || !(car.hp > 0)) return;
    const dt = Math.min(0.05, Math.max(0, dtSec || 0));
    if (!(dt > 0)) return;
    const n = 4, h = dt / n, N = MASS * G / 2, muLong = roll ? .1 : .65;
    let impact = 0;
    if (!Number.isFinite(car.angVel)) car.angVel = 0;
    for (let k = 0; k < n; k++) {
      const a = angleOf(car), fx = Math.sin(a), fy = -Math.cos(a), rx = Math.cos(a), ry = Math.sin(a);
      let Fx = 0, Fy = 0, T = 0;
      for (let s = -1; s <= 1; s += 2) {
        const ox = -fx * s * AXLE, oy = -fy * s * AXLE;
        const vpx = (car.vx || 0) - car.angVel * oy, vpy = (car.vy || 0) + car.angVel * ox;
        const vLat = vpx * rx + vpy * ry, vLong = vpx * fx + vpy * fy;
        const fl = Math.max(-.9 * N, Math.min(.9 * N, -vLat * 20 * MASS)), fo = Math.max(-muLong * N, Math.min(muLong * N, -vLong * 12 * MASS));
        const wx = rx * fl + fx * fo, wy = ry * fl + fy * fo;
        Fx += wx; Fy += wy; T += ox * wy - oy * wx;
      }
      car.vx = (car.vx || 0) + Fx / MASS * h; car.vy = (car.vy || 0) + Fy / MASS * h; car.angVel += T / INERTIA * h;
      const nx = car.x + car.vx * h, ny = car.y + car.vy * h, na = wrapAngle(a + car.angVel * h);
      car.angle = na; car._contact = null;
      if (typeof canMoveAt !== 'function' || canMoveAt(nx, ny, car)) { car.x = nx; car.y = ny; continue; }
      const hit = car._contact;
      car.angle = a; car._contact = null;
      const clear = canMoveAt(car.x, car.y, car), now = car._contact;
      // Already pressed into something: any move that eases the overlap is
      // allowed, so a car pinned against another works itself free.
      if (!clear && now && hit && hit.depth < now.depth - 1e-3) { car.x = nx; car.y = ny; car.angle = na; continue; }
      if (hit) impact = Math.max(impact, resolveContact(car, hit));
      else { car.vx *= -.2; car.vy *= -.2; car.angVel *= -.2; }
      if (!clear && now) {
        // Out of the overlap a little a step, and no further into it.
        const e = Math.min(2, now.depth * .5 + .3), vn = car.vx * now.nx + car.vy * now.ny;
        car.x += now.nx * e; car.y += now.ny * e;
        if (vn < 0) { car.vx -= vn * now.nx; car.vy -= vn * now.ny; }
      }
    }
    const d = wrapAngle(car.angle - (Number.isFinite(car.visAngle) ? car.visAngle : car.angle));
    car.visAngle = wrapAngle((Number.isFinite(car.visAngle) ? car.visAngle : car.angle) + d * Math.min(1, dt * 25));
    car.speed = car.vx * Math.sin(car.angle) - car.vy * Math.cos(car.angle);
    car.braking = !roll;
    car._impact = Math.max(car._impact || 0, impact);
    if (Math.hypot(car.vx, car.vy) < 4 && Math.abs(car.angVel) < .06) {
      car._rest = (car._rest || 0) + dt;
      if (car._rest > .25) { car.vx = car.vy = 0; car.angVel = 0; car.speed = 0; car.loose = false; car._rest = 0; }
    } else car._rest = 0;
  }

  function stepVehicle(car, dtSec, canMoveAt) {
    if (!car || car.hp <= 0) return;
    // Spun out by a blow: the tyres have it, wheels rolling, until it is the driver's again.
    if (car._spin > 0) {
      car._spin = Math.max(0, car._spin - Math.min(0.05, Math.max(0, dtSec || 0)));
      stepLoose(car, dtSec, canMoveAt, true);
      car.loose = false;
      car.steerSmooth = 0;
      return;
    }
    const curVx = Number.isFinite(car.vx) ? car.vx : 0;
    const curVy = Number.isFinite(car.vy) ? car.vy : 0;
    if (car.parked && Math.abs(car.speed || 0) < 0.01 && Math.hypot(curVx, curVy) < 0.05) return;
    const dt = Math.min(0.05, Math.max(0, dtSec || 0));
    if (dt <= 0) return;

    const maxFwd = 520, maxRev = -175;
    const accel = 390, coastDrag = 115, brakeForce = 560;
    const thr = Math.max(-1, Math.min(1, car.throttle || 0));
    const brk = Math.max(0, Math.min(1, car.brake || 0));
    const a0 = Number.isFinite(car.angle) ? car.angle : 0;
    const fx0 = Math.sin(a0), fy0 = -Math.cos(a0);
    const rx0 = Math.cos(a0), ry0 = Math.sin(a0);

    // Decompose existing world velocity into forward + lateral drift components
    let fwd = curVx * fx0 + curVy * fy0;
    let lat = curVx * rx0 + curVy * ry0;
    if (Math.abs(fwd) < 0.01 && Math.abs(car.speed || 0) > 0.01) fwd = car.speed;

    const prevFwd = fwd;
    const gasCeil = Number.isFinite(car.gasCeiling) ? Math.max(0.18, Math.min(1, car.gasCeiling)) : 1;
    const targetCap = thr > 0 ? (95 + (maxFwd - 95) * gasCeil) : maxFwd;
    if (Math.abs(thr) > 0.02) {
      if (thr > 0 && fwd > targetCap) {
        // Gently ease down to partial-trigger cruise speed without snapping
        const easeDec = (coastDrag * 1.15) * dt;
        fwd = Math.max(targetCap, fwd - easeDec);
      } else {
        fwd += thr * accel * dt;
        if (thr > 0 && fwd > targetCap) fwd = targetCap;
      }
    } else if (Math.abs(fwd) > 0.6) {
      // Floaty coasting glide (soft regen + air drag)
      const dec = (coastDrag + Math.abs(fwd) * 0.22) * dt;
      fwd = Math.abs(fwd) <= dec ? 0 : fwd - Math.sign(fwd) * dec;
    } else {
      fwd = 0;
    }
    if (brk > 0.02 && Math.abs(fwd) > 0.1) {
      const dec = brk * brakeForce * dt;
      fwd = Math.abs(fwd) <= dec ? 0 : fwd - Math.sign(fwd) * dec;
    }
    fwd = Math.max(maxRev, Math.min(maxFwd, fwd));

    // Smoothly damped steering & angular velocity (no abrupt snapping)
    const targetSteer = Math.max(-0.78, Math.min(0.78, car.steer || 0));
    const steerLerp = 1 - Math.exp(-8.5 * dt);
    car.steerSmooth = (Number.isFinite(car.steerSmooth) ? car.steerSmooth : 0) +
      (targetSteer - (Number.isFinite(car.steerSmooth) ? car.steerSmooth : 0)) * steerLerp;

    const speedAbs = Math.abs(fwd);
    // Tank steering keeps gentle pivot authority even at low crawl speeds while staying buttery at speed
    const minTurn = car._tankSteer ? 0.34 : 0;
    const turnAuthority = Math.max(minTurn, Math.min(1, speedAbs / 85));
    const revSign = fwd >= -4 ? 1 : -1;
    const targetAngVel = car.steerSmooth * turnAuthority * revSign * 2.75;
    const angLerp = 1 - Math.exp(-9.0 * dt);
    car.angVel = (Number.isFinite(car.angVel) ? car.angVel : 0) +
      (targetAngVel - (Number.isFinite(car.angVel) ? car.angVel : 0)) * angLerp;

    const nextAngle = wrapAngle(a0 + car.angVel * dt);
    car.angle = nextAngle;

    // Smooth visual heading (eliminates any micro-snap across isometric angles)
    if (!Number.isFinite(car.visAngle)) car.visAngle = nextAngle;
    const visDiff = wrapAngle(nextAngle - car.visAngle);
    car.visAngle = wrapAngle(car.visAngle + visDiff * (1 - Math.exp(-15 * dt)));

    // Rotate old world velocity into new heading & apply floaty lateral tire grip
    const fx = Math.sin(nextAngle), fy = -Math.cos(nextAngle);
    const rx = Math.cos(nextAngle), ry = Math.sin(nextAngle);
    const worldVx = fx0 * fwd + rx0 * lat;
    const worldVy = fy0 * fwd + ry0 * lat;
    let newFwd = worldVx * fx + worldVy * fy;
    let newLat = worldVx * rx + worldVy * ry;

    // Floaty drift grip: softer when braking or high-speed cornering so tail glides smoothly
    const latGrip = brk > 0.2 ? 2.8 : (speedAbs > 260 ? 3.9 : 5.2);
    newLat *= Math.exp(-latGrip * dt);
    if (Math.abs(newLat) < 0.25) newLat = 0;

    let vx = fx * newFwd + rx * newLat;
    let vy = fy * newFwd + ry * newLat;
    const dx = vx * dt, dy = vy * dt;

    if (typeof canMoveAt === 'function') {
      // The game's test says whether the car fits at its next spot. Where it
      // does not, it says what it hit (car._contact: the push out of the
      // overlap) and the car bounces: the speed into the contact turned back
      // with a little restitution, the speed along it scrubbed, and a glancing
      // blow off a corner spins it. car._impact is how hard (the game shakes
      // the screen by it). A pole it bowled over (car._softHit) costs speed.
      const nx = car.x + dx, ny = car.y + dy;
      car._contact = null; car._softHit = 1;
      if (canMoveAt(nx, ny, car)) {
        car.x = nx; car.y = ny;
      } else if (car._contact) {
        // A blow where the bodies meet: speed and spin change together, and a
        // car struck is knocked loose to slide on its own tyres.
        const c = car._contact;
        car.vx = vx; car.vy = vy;
        car._impact = Math.max(car._impact || 0, resolveContact(car, c));
        vx = car.vx; vy = car.vy;
        // Pressed into something where it stands: eased out, a little a frame.
        if (!canMoveAt(car.x, car.y, car) && car._contact) { const e2 = Math.min(3, car._contact.depth * .5); car.x += car._contact.nx * e2; car.y += car._contact.ny * e2; }
        newFwd = vx * fx + vy * fy;
      } else if (canMoveAt(nx, car.y, car)) {
        car.x = nx; vx *= 0.78; vy *= 0.25; newFwd *= 0.76;
      } else if (canMoveAt(car.x, ny, car)) {
        car.y = ny; vy *= 0.78; vx *= 0.25; newFwd *= 0.76;
      } else {
        vx *= -0.22; vy *= -0.22; newFwd *= -0.22;
      }
      if (car._softHit < 1) { vx *= car._softHit; vy *= car._softHit; newFwd *= car._softHit; }
    } else {
      car.x += dx;
      car.y += dy;
    }

    car.vx = vx;
    car.vy = vy;
    car.speed = newFwd;
    car.wheelPhase = ((car.wheelPhase || 0) + newFwd * dt * 0.08) % (Math.PI * 2);

    // Smooth air-suspension roll, launch/brake pitch, and floaty road cushion
    const longAccel = (newFwd - prevFwd) / Math.max(0.008, dt);
    const targetRoll = Math.max(-0.14, Math.min(0.14, (newLat * 0.00055) + car.angVel * Math.min(1, speedAbs / 240) * 0.045));
    const targetPitch = Math.max(-0.08, Math.min(0.08, -longAccel * 0.00014));
    const suspLerp = 1 - Math.exp(-7.5 * dt);
    car.bodyRoll = (car.bodyRoll || 0) + (targetRoll - (car.bodyRoll || 0)) * suspLerp;
    car.bodyPitch = (car.bodyPitch || 0) + (targetPitch - (car.bodyPitch || 0)) * suspLerp;
    car.suspPhase = ((car.suspPhase || 0) + dt * (2.6 + speedAbs * 0.012)) % (Math.PI * 2);
    const targetSuspZ = speedAbs > 8 ? (1.1 + Math.sin(car.suspPhase) * Math.min(1.6, speedAbs * 0.004)) : 0;
    car.suspZ = (car.suspZ || 0) + (targetSuspZ - (car.suspZ || 0)) * suspLerp;
  }

  function depthKey(car) {
    if (!car) return 0;
    const a = Number.isFinite(car.angle) ? car.angle : Math.PI * 0.5;
    const halfY = Math.abs(Math.sin(a)) * 24 + Math.abs(Math.cos(a)) * 44;
    return car.y + halfY * 0.65;
  }

  // Match the world's isometric/oblique lean (MASS_TILT + radial parallax + CAM_LEAN)
  // so cars always read as sculptural, chunky 3D volumes even dead-center under camera.
  function resolveLean(x, y) {
    if (typeof massLean === 'function') {
      massLean(x, y, 1, _lean);
      // Guarantee strong isometric/oblique 3D pitch at screen center
      if (_lean[1] >= 0 && _lean[1] < 0.78) _lean[1] = 0.78;
      if (typeof CAM_LEAN === 'object' && CAM_LEAN && Number.isFinite(CAM_LEAN.x)) {
        _lean[0] += CAM_LEAN.x * 0.35;
        _lean[1] += CAM_LEAN.y * 0.35;
      }
      return;
    }
    _lean[0] = 0;
    _lean[1] = 0.78;
  }

  // Ground contact shadow, sun-cast shadow, and live night headlight cones (before actors).
  function drawShadows(cars, g) {
    if (!cars || !cars.length) return;
    const ctx = g && (g.drawingContext || g);
    if (!ctx || typeof ctx.fill !== 'function') return;
    const dx = typeof LIGHT_DX === 'number' ? LIGHT_DX : 0.6;
    const dy = typeof LIGHT_DY === 'number' ? LIGHT_DY : 0.8;
    const daylight = typeof sceneLightDaylight === 'function' ? sceneLightDaylight() : 1;
    const sunShift = 14 + 10 * daylight;
    const sx = dx * sunShift, sy = dy * sunShift;
    const hasInView = typeof inView === 'function';
    const night = daylight < 0.58;

    // Each shadow is painted once now. The game used to paint them twice (see
    // drawParkingCars in game.js), and these are the opacities those two
    // layers added up to (1 - (1 - a)^2), so they look as they always have.
    ctx.save();
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (!c || c.hp <= 0) continue;
      if (hasInView && !inView(c.x, c.y, 160)) continue;
      const a = Number.isFinite(c.visAngle) ? c.visAngle : (Number.isFinite(c.angle) ? c.angle : Math.PI * 0.5);
      const ca = Math.cos(a), sa = Math.sin(a);

      // Sun-cast shadow
      ctx.fillStyle = daylight < 0.45 ? 'rgba(6,8,14,0.62)' : 'rgba(10,12,20,0.51)';
      ctx.beginPath();
      const hw = 25, hl = 44;
      const x0 = c.x + sx, y0 = c.y + sy;
      ctx.moveTo(x0 - hw * ca + hl * sa, y0 - hw * sa - hl * ca);
      ctx.lineTo(x0 + hw * ca + hl * sa, y0 + hw * sa - hl * ca);
      ctx.lineTo(x0 + hw * ca - hl * sa, y0 + hw * sa + hl * ca);
      ctx.lineTo(x0 - hw * ca - hl * sa, y0 - hw * sa + hl * ca);
      ctx.closePath();
      ctx.fill();

      // Tight dark ambient occlusion directly under chassis & tires
      ctx.fillStyle = 'rgba(6,8,12,0.69)';
      ctx.beginPath();
      const aw = 25.5, al = 44;
      ctx.moveTo(c.x - aw * ca + al * sa, c.y - aw * sa - al * ca);
      ctx.lineTo(c.x + aw * ca + al * sa, c.y + aw * sa - al * ca);
      ctx.lineTo(c.x + aw * ca - al * sa, c.y + aw * sa + al * ca);
      ctx.lineTo(c.x - aw * ca - al * sa, c.y - aw * sa + al * ca);
      ctx.closePath();
      ctx.fill();

      // Headlights at night are the light rig's (gatherHeadlights); without the
      // rig, a painted cone on the pavement stands in for them.
      if ((!c.parked || c.lights === 'DRIVE') && night && !(typeof glRigActive === 'function' && glRigActive())) {
        const fx = Math.sin(a), fy = -Math.cos(a);
        const rx = ca, ry = sa;
        const bx = c.x + fx * 44, by = c.y + fy * 44;
        const beamLen = night ? 230 : 120;
        const beamW = night ? 78 : 48;
        ctx.fillStyle = night ? 'rgba(225,244,255,0.39)' : 'rgba(235,248,255,0.17)';
        ctx.beginPath();
        ctx.moveTo(bx - rx * 16, by - ry * 16);
        ctx.lineTo(bx + rx * 16, by + ry * 16);
        ctx.lineTo(bx + fx * beamLen + rx * beamW, by + fy * beamLen + ry * beamW);
        ctx.lineTo(bx + fx * beamLen - rx * beamW, by + fy * beamLen - ry * beamW);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // ---- Who rides in it: a driver at the wheel (and now and then a passenger),
  // seen through the glass of a car on the move. ----------------------------------------
  const SKINS = [[241, 200, 166], [214, 160, 118], [168, 112, 74], [118, 78, 52], [86, 58, 40]];
  const HAIRS = [[24, 20, 18], [70, 44, 26], [150, 110, 60], [204, 172, 112], [132, 132, 136]];
  const SHIRTS = [[38, 64, 120], [150, 40, 46], [44, 110, 70], [210, 200, 186], [60, 60, 66], [176, 120, 40], [96, 60, 130]];
  const DEFAULT_CREW = { s: 1, h: 0, t: 4, p: false };
  // A look for a car's crew from any random source: skin, hair, shirt, passenger.
  function crewLook(rnd) {
    const pick = (n) => Math.floor(rnd() * n) % n;
    return { s: pick(SKINS.length), h: pick(HAIRS.length), t: pick(SHIRTS.length), p: rnd() < 0.3,
      ps: pick(SKINS.length), ph: pick(HAIRS.length), pt: pick(SHIRTS.length) };
  }
  const rgbOf = (c, k) => 'rgb(' + Math.min(255, c[0] * k | 0) + ',' + Math.min(255, c[1] * k | 0) + ',' + Math.min(255, c[2] * k | 0) + ')';
  // The cabin in shadow under the glass, then each of them: shoulders, the
  // driver's arms out to the wheel, a head and its hair -- in car-local 3D
  // through P(x, y, z).
  function drawCrew(car, ctx, P) {
    const look = car.crew || DEFAULT_CREW;
    const poly = (pts, z, fill) => {
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) { const q = P(pts[i][0], pts[i][1], z); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); }
      ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
    };
    poly([[-16.5, -11], [16.5, -11], [16.5, 22], [-16.5, 22]], 24, 'rgb(22,24,30)');
    poly([[-16, -13], [16, -13], [16, -8.5], [-16, -8.5]], 27, 'rgb(42,44,50)');
    for (const sx of [-8.2, 8.2]) poly([[sx - 5.5, 3], [sx + 5.5, 3], [sx + 5.5, 13], [sx - 5.5, 13]], 26.5, 'rgb(48,50,58)');
    const seat = (x, skin, hair, shirt, driver) => {
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (driver) {
        // The wheel, then the arms reaching it.
        const w = P(x, -7.4, 29.2);
        ctx.strokeStyle = 'rgb(18,18,22)'; ctx.lineWidth = 1.7; ctx.beginPath(); ctx.ellipse(w[0], w[1], 4.3, 3.4, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = rgbOf(shirt, .86); ctx.lineWidth = 2.8; ctx.beginPath();
        for (const s of [-1, 1]) { const a = P(x + s * 4.8, 6.2, 29.4), b = P(x + s * 3.4, -6.4, 29); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
        ctx.stroke();
        ctx.fillStyle = rgbOf(skin, 1);
        for (const s of [-1, 1]) { const b = P(x + s * 3.4, -6.6, 29); ctx.beginPath(); ctx.arc(b[0], b[1], 1.5, 0, Math.PI * 2); ctx.fill(); }
      }
      poly([[x - 6.4, 4.4], [x + 6.4, 4.4], [x + 5.6, 9.6], [x - 5.6, 9.6]], 30.5, rgbOf(shirt, 1));
      const h = P(x, 6.2, 36.6), hr = P(x, 7.4, 37.6);
      ctx.fillStyle = rgbOf(skin, 1); ctx.beginPath(); ctx.arc(h[0], h[1], 4.3, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(14,16,24,.75)'; ctx.lineWidth = .8; ctx.stroke();
      ctx.fillStyle = rgbOf(hair, 1); ctx.beginPath(); ctx.arc(hr[0], hr[1], 3.9, 0, Math.PI * 2); ctx.fill();
    };
    seat(-8.2, SKINS[look.s], HAIRS[look.h], SHIRTS[look.t], true);
    if (look.p) seat(8.2, SKINS[look.ps], HAIRS[look.ph], SHIRTS[look.pt], false);
  }

  // ---- Headlights: the player's own flashlight beam, out of each car on the move --------
  // The same emitter the carried flashlight is (sceneEmitters in game.js): a
  // cone of warm white light from the nose, with the volumetric air beam and
  // the marched shadows. On when the flashlight would be; the four nearest
  // cars at most, so the street lamps keep their places in the light list.
  const _hlCand = [];
  function gatherHeadlights(out, cars, on, px, py) {
    if (!on || !cars || !cars.length) return;
    _hlCand.length = 0;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (!c || !(c.hp > 0) || (c.parked && c.lights !== 'DRIVE')) continue;
      if (typeof inView === 'function' && !inView(c.x, c.y, 700)) continue;
      _hlCand.push(c);
    }
    if (!_hlCand.length) return;
    const R = typeof TORCH_R === 'number' ? TORCH_R : 540, HALF = typeof TORCH_OUTER === 'number' ? TORCH_OUTER : .56;
    const INNER = typeof TORCH_INNER === 'number' ? TORCH_INNER : .16;
    _hlCand.sort((a, b) => ((a.x - px) ** 2 + (a.y - py) ** 2) - ((b.x - px) ** 2 + (b.y - py) ** 2));
    for (let i = 0; i < _hlCand.length && i < 4; i++) {
      const c = _hlCand[i], a = Number.isFinite(c.visAngle) ? c.visAngle : (Number.isFinite(c.angle) ? c.angle : Math.PI / 2);
      const fx = Math.sin(a), fy = -Math.cos(a), x = c.x + fx * 46, y = c.y + fy * 46, dx = x - px, dy = y - py;
      out.push({ x, y, z: 18, r: R, rMin: 24, soft: .018, p: 1.12, c: [1.0, .97, .90], aim: Math.atan2(fy, fx), half: HALF, inner: INNER,
        spill: .3, spillR: 40, fix: 'FLASHLIGHT', d2: dx * dx + dy * dy, playerFlashlight: true, carHeadlight: true });
    }
  }

  function drawOne(car, ctx, dx, dy, daylight, useLod) {
    if (!car || car.hp <= 0) return;
    const a = Number.isFinite(car.visAngle) ? car.visAngle : (Number.isFinite(car.angle) ? car.angle : Math.PI * 0.5);
    const ca = Math.cos(a), sa = Math.sin(a);
    resolveLean(car.x, car.y);
    // Smooth isometric lean on moving vehicles so crossing camera/angle zones never pops
    let ux = _lean[0], uy = _lean[1];
    if (!car.parked) {
      if (!Number.isFinite(car._sUx)) { car._sUx = ux; car._sUy = uy; }
      else {
        car._sUx += (ux - car._sUx) * 0.16;
        car._sUy += (uy - car._sUy) * 0.16;
      }
      ux = car._sUx; uy = car._sUy;
    }
    const roll = car.bodyRoll || 0;
    const pitch = car.bodyPitch || 0;
    const suspZ = car.suspZ || 0;

    const pal = paletteFor(car);
    const bodyRgb = pal.body;
    const trimRgb = pal.trim;
    const night = daylight < 0.52;
    const activeLights = car.lights === 'DRIVE' || !car.parked;
    const braking = !!car.braking || (car.brake || 0) > 0.2;
    const faces = useLod ? LOD_FACES : FULL_FACES;
    const dayScale = 0.72 + 0.28 * Math.max(0, Math.min(1, daylight));

    // Pass 1: Backface-cull & collect visible faces with exact 3D view-space depth
    let visCount = 0;
    for (let fi = 0; fi < faces.length; fi++) {
      const f = faces[fi];
      const pts = f.pts;
      const n = f.n;
      const sprung = f.mat !== MAT_WHEEL && f.mat !== MAT_RIM;
      for (let i = 0; i < n; i++) {
        const lx = pts[i * 3], ly = pts[i * 3 + 1];
        const lz = sprung ? Math.max(0, pts[i * 3 + 2] + suspZ + lx * roll + ly * pitch) : pts[i * 3 + 2];
        const wx = car.x + lx * ca - ly * sa;
        const wy = car.y + lx * sa + ly * ca;
        _px[i] = wx + ux * lz;
        _py[i] = wy + uy * lz;
      }
      let area = 0;
      const p0x = _px[0], p0y = _py[0];
      for (let i = 1; i < n - 1; i++) {
        area += (_px[i] - p0x) * (_py[i + 1] - p0y) - (_py[i] - p0y) * (_px[i + 1] - p0x);
      }
      if (area <= 1e-5) continue;

      // Exact camera-axis painter depth for 360° driving rotation
      const wcx = f.cx * ca - f.cy * sa;
      const wcy = f.cx * sa + f.cy * ca;
      const depth = f.layer * 140 + (wcx * ux + wcy * uy) * 0.85 + f.cz * 1.4;
      _visIdx[visCount] = fi;
      _visDepth[visCount] = depth;
      visCount++;
    }

    // Zero-allocation insertion sort (typically ~18-24 visible faces)
    for (let i = 1; i < visCount; i++) {
      const idx = _visIdx[i], dep = _visDepth[i];
      let j = i - 1;
      while (j >= 0 && _visDepth[j] > dep) {
        _visIdx[j + 1] = _visIdx[j];
        _visDepth[j + 1] = _visDepth[j];
        j--;
      }
      _visIdx[j + 1] = idx;
      _visDepth[j + 1] = dep;
    }

    // Pass 2: Shade and paint sorted 3D faces. A car on the move shows who
    // is in it: the crew goes down under the greenhouse (layer 4 and up), and
    // the glass over them is see-through.
    const crew = !useLod && (car.isTraffic ? !car.parked : !!car.driver && !(car._driverDriveBy && car._driverDriveBy.active));
    let crewDrawn = !crew;
    // A drive-by: the game puts the player's own figure in the cabin at the
    // same point (drawDriveByFigure) and names the window it leans out of,
    // which stays open.
    const dbo = car._driverDriveBy, wantFig = !!(dbo && dbo.active) && typeof drawDriveByFigure === 'function';
    let figDrawn = !wantFig, openWin = null;
    const P3 = (lx, ly, lz) => {
      const z = Math.max(0, lz + suspZ + lx * roll + ly * pitch);
      return [car.x + lx * ca - ly * sa + ux * z, car.y + lx * sa + ly * ca + uy * z];
    };
    for (let vi = 0; vi < visCount; vi++) {
      const f = faces[_visIdx[vi]];
      const pts = f.pts;
      const n = f.n;
      if (!crewDrawn && f.layer >= 4) { crewDrawn = true; drawCrew(car, ctx, P3); }
      if (!figDrawn && f.layer >= 4) {
        figDrawn = true;
        ctx.save();
        try { openWin = drawDriveByFigure(car) || null; } finally { ctx.restore(); }
      }
      if (openWin && f.mat === MAT_GLASS && f.win === openWin) continue;
      const sprung = f.mat !== MAT_WHEEL && f.mat !== MAT_RIM;
      for (let i = 0; i < n; i++) {
        const lx = pts[i * 3], ly = pts[i * 3 + 1];
        const lz = sprung ? Math.max(0, pts[i * 3 + 2] + suspZ + lx * roll + ly * pitch) : pts[i * 3 + 2];
        const wx = car.x + lx * ca - ly * sa;
        const wy = car.y + lx * sa + ly * ca;
        _px[i] = wx + ux * lz;
        _py[i] = wy + uy * lz;
      }

      const wnx = f.nx * ca - f.ny * sa;
      const wny = f.nx * sa + f.ny * ca;
      const wnz = f.nz;
      const ndl = Math.max(0, (-wnx * dx - wny * dy + wnz * 0.92) / 1.36);
      // Strong 3D contrast: crisp dark shaded sides + bright clearcoat sun catch
      const spec = ndl > 0.72 ? (ndl - 0.72) * 0.9 : 0;
      const shade = (0.48 + 0.56 * ndl) * dayScale;

      let r, gr, b;
      const mat = f.mat;
      if (mat === MAT_BODY) {
        r = bodyRgb[0] * shade + 42 * spec;
        gr = bodyRgb[1] * shade + 44 * spec;
        b = bodyRgb[2] * shade + 48 * spec;
      } else if (mat === MAT_GLASS) {
        const winState = (f.win && car.windows) ? car.windows[f.win] : null;
        if (winState && winState.broken) {
          r = 10; gr = 14; b = 22;
        } else {
          const gSpec = 0.65 + 0.65 * ndl;
          r = (20 + 28 * ndl) * gSpec * dayScale + 48 * spec;
          gr = (36 + 44 * ndl) * gSpec * dayScale + 56 * spec;
          b = (54 + 58 * ndl) * gSpec * dayScale + 66 * spec;
        }
      } else if (mat === MAT_TRIM) {
        r = trimRgb[0] * shade;
        gr = trimRgb[1] * shade;
        b = trimRgb[2] * shade;
      } else if (mat === MAT_WHEEL) {
        r = 24 * shade;
        gr = 26 * shade;
        b = 30 * shade;
      } else if (mat === MAT_RIM) {
        r = 178 * shade + 30 * spec;
        gr = 186 * shade + 30 * spec;
        b = 198 * shade + 30 * spec;
      } else if (mat === MAT_HEADLIGHT) {
        if (activeLights || night) { r = 244; gr = 252; b = 255; }
        else { r = 200 * dayScale; gr = 212 * dayScale; b = 226 * dayScale; }
      } else if (mat === MAT_TAILLIGHT) {
        if (braking) { r = 255; gr = 48; b = 52; }
        else if (activeLights || night) { r = 228; gr = 32; b = 40; }
        else { r = 158 * dayScale; gr = 24 * dayScale; b = 30 * dayScale; }
      } else {
        r = 220 * shade; gr = 226 * shade; b = 236 * shade;
      }

      ctx.fillStyle = 'rgb(' +
        (r > 255 ? 255 : r < 0 ? 0 : (r | 0)) + ',' +
        (gr > 255 ? 255 : gr < 0 ? 0 : (gr | 0)) + ',' +
        (b > 255 ? 255 : b < 0 ? 0 : (b | 0)) + ')';

      ctx.beginPath();
      ctx.moveTo(_px[0], _py[0]);
      for (let i = 1; i < n; i++) ctx.lineTo(_px[i], _py[i]);
      ctx.closePath();
      const seeThrough = crew && mat === MAT_GLASS;
      if (seeThrough) ctx.globalAlpha = 0.34;
      ctx.fill();

      if (!useLod && (mat === MAT_BODY || mat === MAT_GLASS || mat === MAT_RIM)) {
        ctx.stroke();
      }
      if (seeThrough) ctx.globalAlpha = 1;

      // Per-window spiderweb bullet decals (before shatter) or jagged glass remnants (after shatter)
      if (!useLod && mat === MAT_GLASS && f.win && car.windows && car.windows[f.win] && n >= 4) {
        const ws = car.windows[f.win];
        if (ws.broken) {
          ctx.save();
          ctx.strokeStyle = 'rgba(200, 232, 255, 0.55)';
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.moveTo(_px[0], _py[0]);
          ctx.lineTo(_px[0] + (_px[2] - _px[0]) * 0.16, _py[0] + (_py[2] - _py[0]) * 0.16);
          ctx.moveTo(_px[1], _py[1]);
          ctx.lineTo(_px[1] + (_px[3] - _px[1]) * 0.14, _py[1] + (_py[3] - _py[1]) * 0.14);
          ctx.stroke();
          ctx.restore();
        } else if (ws.decals && ws.decals.length) {
          ctx.save();
          for (let di = 0; di < ws.decals.length; di++) {
            const dc = ws.decals[di];
            const u = dc.u, v = dc.v;
            const bx = (1 - u) * (1 - v) * _px[0] + u * (1 - v) * _px[1] + u * v * _px[2] + (1 - u) * v * _px[3];
            const by = (1 - u) * (1 - v) * _py[0] + u * (1 - v) * _py[1] + u * v * _py[2] + (1 - u) * v * _py[3];
            ctx.strokeStyle = 'rgba(226, 244, 255, 0.85)';
            ctx.lineWidth = 0.9;
            ctx.beginPath();
            for (let rj = 0; rj < 6; rj++) {
              const ra = (rj * 1.05) + (dc.seed * 0.37);
              const rl = 3.2 + (rj % 3) * 1.8;
              ctx.moveTo(bx, by);
              ctx.lineTo(bx + Math.cos(ra) * rl, by + Math.sin(ra) * rl);
            }
            ctx.stroke();
            ctx.fillStyle = 'rgba(12, 16, 24, 0.92)';
            ctx.beginPath();
            ctx.arc(bx, by, 1.5, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
      }
    }

    // Draw articulated Driver & 8-Dir Passenger Drive-By silhouettes in exact car-local 3D space
    const proj = (pt) => {
      const lz = Math.max(0, pt.z + suspZ + pt.x * roll + pt.y * pitch);
      const wx = car.x + pt.x * ca - pt.y * sa;
      const wy = car.y + pt.x * sa + pt.y * ca;
      return [wx + ux * lz, wy + uy * lz];
    };

    const db = car._driverDriveBy;
    // The game drew the player's own figure leaning out (drawDriveByFigure,
    // above); this flat silhouette stands in where it cannot.
    if (db && db.active && !openWin) {
      const pose = resolveDriverDriveByPose(car, db.aimAngle);
      const pHead = proj(pose.head);
      const pWheel = proj(pose.wheel);
      const pSh = proj(pose.shoulder);
      const pElb = proj(pose.elbow);
      const pHand = proj(pose.hand);
      const pMuz = proj(pose.muzzleLocal);

      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      ctx.moveTo(pHead[0], pHead[1] + 2);
      ctx.lineTo(pWheel[0], pWheel[1]);
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(pHead[0], pHead[1], 4.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#f5cfa0';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(pSh[0], pSh[1]);
      ctx.lineTo(pElb[0], pElb[1]);
      ctx.lineTo(pHand[0], pHand[1]);
      ctx.stroke();

      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(pHand[0], pHand[1]);
      ctx.lineTo(pMuz[0], pMuz[1]);
      ctx.stroke();

      if (db.muzzleFlash > 0) {
        ctx.fillStyle = 'rgba(255, 224, 102, 0.92)';
        ctx.beginPath();
        ctx.arc(pMuz[0], pMuz[1], 4.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    if (car.passengers && car.passengers.length) {
      const carFwdWorld = a - Math.PI * 0.5;
      ctx.save();
      ctx.lineCap = 'round';
      for (let pi = 0; pi < car.passengers.length; pi++) {
        const pax = car.passengers[pi];
        if (!pax || !pax.active) continue;
        const relAim = wrapAngle((pax.aimAngle || carFwdWorld) - carFwdWorld);
        const pp = resolvePassengerDriveByPose(pax.seat || 'FRONT_RIGHT', relAim, pax.muzzleFlash > 0);
        const pTorso = proj(pp.torso);
        const pHead = proj(pp.head);
        const pSh = proj(pp.shoulder);
        const pElb = proj(pp.elbow);
        const pHand = proj(pp.hand);
        const pMuz = proj(pp.muzzleLocal);

        ctx.strokeStyle = pax.shirtColor || '#334155';
        ctx.lineWidth = 5.4;
        ctx.beginPath();
        ctx.moveTo(pTorso[0], pTorso[1]);
        ctx.lineTo(pSh[0], pSh[1]);
        ctx.stroke();

        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(pHead[0], pHead[1], 4.4, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#f5cfa0';
        ctx.lineWidth = 3.0;
        ctx.beginPath();
        ctx.moveTo(pSh[0], pSh[1]);
        ctx.lineTo(pElb[0], pElb[1]);
        ctx.lineTo(pHand[0], pHand[1]);
        ctx.stroke();

        ctx.strokeStyle = '#111827';
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.moveTo(pHand[0], pHand[1]);
        ctx.lineTo(pMuz[0], pMuz[1]);
        ctx.stroke();

        if (pax.muzzleFlash > 0) {
          ctx.fillStyle = 'rgba(255, 224, 102, 0.92)';
          ctx.beginPath();
          ctx.arc(pMuz[0], pMuz[1], 5.0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // Glittering 3D shattered glass shard particles
    if (car._glassShards && car._glassShards.length) {
      const dtS = 1 / 60;
      ctx.save();
      for (let si = car._glassShards.length - 1; si >= 0; si--) {
        const s = car._glassShards[si];
        s.life -= dtS;
        if (s.life <= 0) { car._glassShards.splice(si, 1); continue; }
        s.x += s.vx * dtS;
        s.y += s.vy * dtS;
        s.z = Math.max(0, s.z + s.vz * dtS);
        s.vz -= 160 * dtS;
        const sx = s.x + ux * s.z;
        const sy = s.y + uy * s.z;
        const alpha = Math.max(0, Math.min(1, s.life / s.maxLife));
        ctx.fillStyle = `rgba(210, 240, 255, ${(0.88 * alpha).toFixed(2)})`;
        ctx.beginPath();
        ctx.moveTo(sx - s.sz, sy);
        ctx.lineTo(sx, sy - s.sz * 1.2);
        ctx.lineTo(sx + s.sz, sy + s.sz * 0.4);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function draw(car, g) {
    const ctx = g && (g.drawingContext || g);
    if (!ctx || typeof ctx.fill !== 'function' || !car || car.hp <= 0) return false;
    const dx = typeof LIGHT_DX === 'number' ? LIGHT_DX : 0.6;
    const dy = typeof LIGHT_DY === 'number' ? LIGHT_DY : 0.8;
    const daylight = typeof sceneLightDaylight === 'function' ? sceneLightDaylight() : 1;
    const useLod = typeof zoom === 'number' && zoom < 0.42;
    ctx.save();
    ctx.strokeStyle = 'rgba(14,16,24,0.46)';
    ctx.lineWidth = 0.95;
    ctx.lineJoin = 'round';
    try {
      drawOne(car, ctx, dx, dy, daylight, useLod);
    } finally {
      ctx.restore();
    }
    return true;
  }

  function drawBatch(arr, s, e, g) {
    const ctx = g && (g.drawingContext || g);
    if (!ctx || typeof ctx.fill !== 'function' || !arr) return;
    const dx = typeof LIGHT_DX === 'number' ? LIGHT_DX : 0.6;
    const dy = typeof LIGHT_DY === 'number' ? LIGHT_DY : 0.8;
    const daylight = typeof sceneLightDaylight === 'function' ? sceneLightDaylight() : 1;
    const useLod = typeof zoom === 'number' && zoom < 0.42;
    const start = Math.max(0, s | 0);
    const end = Math.min(arr.length, e === undefined ? arr.length : (e | 0));
    if (start >= end) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(14,16,24,0.46)';
    ctx.lineWidth = 0.95;
    ctx.lineJoin = 'round';
    try {
      for (let i = start; i < end; i++) {
        drawOne(arr[i], ctx, dx, dy, daylight, useLod);
      }
    } finally {
      ctx.restore();
    }
  }

  // Paint visible 3D EVs into the deferred lighting heightfield (glRigPaintHeightInto).
  function paintHeightBatch(g, cars, wet) {
    if (!g || !cars || !cars.length || typeof glRigMat !== 'function') return;
    const hasInView = typeof inView === 'function';
    const hasElev = typeof groundElev === 'function';
    const gloss = 0.62 + 0.25 * (wet || 0);
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (!c || c.hp <= 0) continue;
      if (hasInView && !inView(c.x, c.y, 110)) continue;
      const a = Number.isFinite(c.visAngle) ? c.visAngle : (Number.isFinite(c.angle) ? c.angle : Math.PI * 0.5);
      const baseZ = hasElev ? groundElev(c.x, c.y) : 0;
      g.push();
      g.translate(c.x, c.y);
      g.rotate(a);
      glRigMat(g, 24 + baseZ, gloss, a / (Math.PI * 2));
      g.rect(-24, -44, 48, 88, 6);
      glRigMat(g, ROOF_Z + baseZ, Math.min(0.95, gloss + 0.16), a / (Math.PI * 2));
      g.rect(-16, -15, 32, 44, 4);
      g.pop();
    }
  }

  // Stylized top-down Leon Bucks EV for multi-storey parking garage roof decks.
  function drawDeckCar(ctx, x, y, angle, colorIdx, L, W) {
    const pal = PALETTES[((colorIdx | 0) % PALETTES.length + PALETTES.length) % PALETTES.length];
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = 'rgb(' + pal.body[0] + ',' + pal.body[1] + ',' + pal.body[2] + ')';
    ctx.beginPath();
    ctx.rect(-L, -W, L * 2, W * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(20,22,30,0.65)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = 'rgb(34,48,66)';
    ctx.fillRect(-L * 0.45, -W * 0.72, L * 1.05, W * 1.44);
    ctx.fillStyle = 'rgb(230,242,255)';
    ctx.fillRect(L * 0.84, -W * 0.65, L * 0.14, W * 1.3);
    ctx.fillStyle = 'rgb(218,38,46)';
    ctx.fillRect(-L * 0.98, -W * 0.65, L * 0.14, W * 1.3);
    ctx.restore();
  }

  const api = {
    MODEL_ID,
    ROOF_Z,
    PALETTES,
    FULL_FACES,
    LOD_FACES,
    PARKING_KEEP_RATE,
    PARKING_MIN_SPACING,
    PARKING_DECK_MAX_CARS,
    createVehicle,
    driveVehicleFromInput,
    driveVehicleTank,
    WINDOW_MAX_HP,
    ensureWindows,
    damageWindow,
    hitTestBullet,
    isOneHandedWeapon,
    resolveDriverDriveByPose,
    resolvePassengerDriveByPose,
    resolveVehicleActorHit,
    CAR_HW,
    CAR_HL,
    obbVsAabb,
    obbVsObb,
    obbVsCircle,
    MASS,
    INERTIA,
    AXLE,
    resolveContact,
    stepLoose,
    stepVehicle,
    paletteFor,
    depthKey,
    drawShadows,
    gatherHeadlights,
    crewLook,
    draw,
    drawBatch,
    paintHeightBatch,
    drawDeckCar,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.LeonEV = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
