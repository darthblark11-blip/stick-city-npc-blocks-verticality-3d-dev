'use strict';
// Street junctions for a baked city: where streets meet, the arms that leave
// each meeting point, and how the traffic there is controlled -- from the
// map's own traffic_signals / stop / give_way points where it has them, else
// by the usual American rules for which street gives way:
//   - a street meeting a bigger one stops for it;
//   - two residential streets crossing stop all-way;
//   - the stem of a residential T stops, the through street does not.
// Built-ins only. Coordinates are world units, K of them a metre.
//
//   const J = require('./junctions');
//   const { junctions, stats } = J.findJunctions(roads, K, { signals, stops, yields });
//   roads:   [{ cls, w, p: [x0, y0, x1, y1, ...], bridge, layer, ow }]
//     ow: 1 one-way along p, -1 one-way against it, 0 (or absent) two-way
//   signals, stops, yields: [[x, y], ...] (the map's points, projected)
//   junctions: [{ x, y, sig, arms: [{ dx, dy, w, road, rank, ow, ctrl, phase, box }] }]
//     ow: 1 its traffic only comes in, -1 only goes out (never controlled), 0 both;
//     ctrl: 0 free, 1 stop, 2 yield, 3 signal; phase: 0 or 1 (signals only);
//     box: how far along the arm the junction box reaches (its carriageways).

const G = require('./geometry.js');

const RANK = { motorway: 6, trunk: 5, primary: 5, secondary: 4, tertiary: 3, link: 3,
  unclassified: 2, residential: 2, living_street: 1 };
const FREE = 0, STOP = 1, YIELD = 2, SIGNAL = 3;

function findJunctions(roads, K, opts = {}) {
  const streets = [];
  roads.forEach((r, id) => { if (RANK[r.cls] !== undefined && !(r.layer < 0) && !r.bridge) streets.push(id); });
  // Every street segment, bucketed in 40 m cells.
  const CELL = 40 * K, segs = new Map();
  const bucket = (i, j) => { const k = i + ',' + j; let b = segs.get(k); if (!b) segs.set(k, (b = [])); return b; };
  for (const id of streets) {
    const p = roads[id].p;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const i0 = Math.floor(Math.min(p[k], p[k + 2]) / CELL), i1 = Math.floor(Math.max(p[k], p[k + 2]) / CELL);
      const j0 = Math.floor(Math.min(p[k + 1], p[k + 3]) / CELL), j1 = Math.floor(Math.max(p[k + 1], p[k + 3]) / CELL);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) bucket(i, j).push(id, k);
    }
  }
  const segsNear = (x, y, rad, out) => {
    out.length = 0;
    const i0 = Math.floor((x - rad) / CELL), i1 = Math.floor((x + rad) / CELL), j0 = Math.floor((y - rad) / CELL), j1 = Math.floor((y + rad) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const b = segs.get(i + ',' + j); if (b) for (let q = 0; q < b.length; q++) out.push(b[q]); }
    return out;
  };
  const layerOf = (id) => roads[id].layer || 0;

  // 1. Where a street ends on another (or on another's end), and where two
  //    cross between their vertices.
  const cands = [], scratch = [];
  for (const id of streets) {
    const p = roads[id].p, n = p.length;
    for (const e of [0, n - 2]) {
      const x = p[e], y = p[e + 1], hits = new Set([id]);
      segsNear(x, y, 2.5 * K, scratch);
      for (let q = 0; q < scratch.length; q += 2) {
        const j = scratch[q], k = scratch[q + 1];
        if (j === id || layerOf(j) !== layerOf(id)) continue;
        const s = roads[j].p;
        if (G.segDist(x, y, s[k], s[k + 1], s[k + 2], s[k + 3]) < 2 * K) hits.add(j);
      }
      if (hits.size > 1) cands.push({ x, y, ids: hits });
    }
  }
  const seenPair = new Set();
  for (const b of segs.values()) {
    for (let a = 0; a < b.length; a += 2) for (let c = a + 2; c < b.length; c += 2) {
      const i = b[a], ki = b[a + 1], j = b[c], kj = b[c + 1];
      if (i === j || layerOf(i) !== layerOf(j)) continue;
      const pk = i < j ? i + ':' + ki + ':' + j + ':' + kj : j + ':' + kj + ':' + i + ':' + ki;
      if (seenPair.has(pk)) continue;
      seenPair.add(pk);
      const P = roads[i].p, Q = roads[j].p;
      const ax = P[ki], ay = P[ki + 1], dx = P[ki + 2] - ax, dy = P[ki + 3] - ay;
      const cx = Q[kj], cy = Q[kj + 1], ex = Q[kj + 2] - cx, ey = Q[kj + 3] - cy, den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((cx - ax) * ey - (cy - ay) * ex) / den, u = ((cx - ax) * dy - (cy - ay) * dx) / den;
      // Inclusive: two through streets that share a map point cross exactly
      // at a vertex of each, and neither ends there.
      if (t < -0.001 || t > 1.001 || u < -0.001 || u > 1.001) continue;
      cands.push({ x: ax + dx * t, y: ay + dy * t, ids: new Set([i, j]) });
    }
  }
  // 2. One junction per meeting place: candidates within 8 m are one.
  const MERGE = 8 * K, jgrid = new Map(), clusters = [];
  const jkey = (x, y) => Math.floor(x / MERGE) + ',' + Math.floor(y / MERGE);
  for (const c of cands) {
    let into = null;
    const ci = Math.floor(c.x / MERGE), cj = Math.floor(c.y / MERGE);
    for (let i = ci - 1; i <= ci + 1 && !into; i++) for (let j = cj - 1; j <= cj + 1 && !into; j++) {
      const list = jgrid.get(i + ',' + j);
      if (list) for (const cl of list) if (Math.hypot(cl.x - c.x, cl.y - c.y) < MERGE) { into = cl; break; }
    }
    if (into) {
      into.n++; into.x += (c.x - into.x) / into.n; into.y += (c.y - into.y) / into.n;
      for (const id of c.ids) into.ids.add(id);
    } else {
      const cl = { x: c.x, y: c.y, n: 1, ids: new Set(c.ids) };
      clusters.push(cl);
      const k = jkey(c.x, c.y);
      (jgrid.get(k) || jgrid.set(k, []).get(k)).push(cl);
    }
  }
  // 3. The arms leaving each junction, along each street through it.
  const junctions = [];
  for (const cl of clusters) {
    const arms = [];
    for (const id of cl.ids) {
      const r = roads[id], p = r.p;
      let best = Infinity, bs = 0, acc = 0;
      for (let k = 0; k + 3 < p.length; k += 2) {
        const dx = p[k + 2] - p[k], dy = p[k + 3] - p[k + 1], l = Math.hypot(dx, dy);
        if (!(l > 0)) continue;
        const t = Math.max(0, Math.min(1, ((cl.x - p[k]) * dx + (cl.y - p[k + 1]) * dy) / (l * l)));
        const d = Math.hypot(p[k] + dx * t - cl.x, p[k + 1] + dy * t - cl.y);
        if (d < best) { best = d; bs = acc + l * t; }
        acc += l;
      }
      const L = acc, look = 9 * K;
      for (const dir of [-1, 1]) {
        const s = dir < 0 ? bs - Math.min(look, bs) : bs + Math.min(look, L - bs);
        if (Math.abs(s - bs) < 2.5 * K) continue;
        const q = pointAt(p, s), vx = q[0] - cl.x, vy = q[1] - cl.y, vl = Math.hypot(vx, vy);
        if (!(vl > 0)) continue;
        // A one-way street's traffic comes in along one arm and leaves by the other.
        const ow = r.ow ? (dir < 0 ? r.ow : -r.ow) : 0;
        arms.push({ dx: vx / vl, dy: vy / vl, w: r.w, road: id, rank: RANK[r.cls], ow, ctrl: FREE, phase: 0, box: 0, p, bs, dir });
      }
    }
    // A street split into two ways at the junction leaves one arm, not two. Of
    // two that differ, the arm is the two-way street's; of a divided street's
    // two carriageways, the one coming in -- the approach is all of it, and the
    // one going out only an exit.
    arms.sort((a, b) => b.rank - a.rank || b.w - a.w);
    const kept = [];
    for (const a of arms) {
      const k = kept.findIndex((b) => a.dx * b.dx + a.dy * b.dy > Math.cos(20 * Math.PI / 180));
      if (k < 0) kept.push(a);
      else if (kept[k].ow !== a.ow && (a.ow === 0 || (a.ow === 1 && kept[k].ow === -1))) kept[k] = a;
    }
    if (kept.length < 3) continue;
    kept.sort((a, b) => Math.atan2(a.dy, a.dx) - Math.atan2(b.dy, b.dx));
    // How far each arm's stop line stands off: clear of every street across it.
    for (const a of kept) {
      let box = 0;
      for (const b of kept) {
        if (b === a) continue;
        const cross = Math.abs(a.dx * b.dy - a.dy * b.dx);
        if (cross < 0.35) continue;
        box = Math.max(box, (b.w / 2) / Math.max(0.5, cross));
      }
      a.box = box + 0.6 * K;
    }
    // Where traffic only divides (one way in), nothing crosses anything: no control.
    junctions.push({ x: cl.x, y: cl.y, sig: 0, arms: kept, approaches: kept.filter((a) => a.ow !== -1).length });
  }
  // 4. Control. The map's own points first.
  // A map point belongs to the nearest junction where two streams of traffic
  // meet -- a signal mapped on an approach must not land on the split just
  // upstream of it.
  const nearJunction = (x, y, rad) => {
    let best = null, bd = rad;
    for (const jn of junctions) {
      if (jn.approaches < 2) continue;
      const d = Math.hypot(jn.x - x, jn.y - y);
      if (d < bd) { bd = d; best = jn; }
    }
    return best;
  };
  let signalled = 0, mappedStops = 0, ruledStops = 0;
  for (const s of opts.signals || []) {
    const jn = nearJunction(s[0], s[1], 26 * K);
    if (jn && !jn.sig) { jn.sig = 1; signalled++; }
  }
  const armOf = (jn, x, y) => {
    let best = null, bl = Infinity;
    for (const a of jn.arms) {
      const along = (x - jn.x) * a.dx + (y - jn.y) * a.dy, lat = Math.abs((x - jn.x) * a.dy - (y - jn.y) * a.dx);
      if (along > 0 && lat < bl) { bl = lat; best = a; }
    }
    return best;
  };
  for (const [list, ctrl] of [[opts.stops || [], STOP], [opts.yields || [], YIELD]]) for (const s of list) {
    const jn = nearJunction(s[0], s[1], 25 * K);
    if (!jn || jn.sig) continue;
    const a = armOf(jn, s[0], s[1]);
    if (a && a.ctrl === FREE && a.ow !== -1) { a.ctrl = ctrl; jn.mapped = 1; mappedStops++; }
  }
  for (const jn of junctions) {
    if (jn.sig) {
      // Two phases: the arms along the biggest street, and the ones across it.
      const axis = jn.arms.reduce((m, a) => (a.rank > m.rank || (a.rank === m.rank && a.w > m.w) ? a : m), jn.arms[0]);
      for (const a of jn.arms) if (a.ow !== -1) { a.ctrl = SIGNAL; a.phase = Math.abs(a.dx * axis.dx + a.dy * axis.dy) > 0.7 ? 0 : 1; }
      continue;
    }
    if (jn.mapped || jn.approaches < 2) continue;
    const top = Math.max(...jn.arms.map((a) => a.rank));
    if (top >= 3) {
      for (const a of jn.arms) if (a.rank < top && a.ow !== -1) { a.ctrl = STOP; ruledStops++; }
      continue;
    }
    // Residential streets: a T stops its stem; a crossing stops all ways.
    let through = null;
    for (let i = 0; i < jn.arms.length && !through; i++) for (let k = i + 1; k < jn.arms.length; k++) {
      const a = jn.arms[i], b = jn.arms[k];
      if (a.dx * b.dx + a.dy * b.dy < -0.87) { through = [a, b]; break; }
    }
    if (jn.arms.length === 3 && through) {
      for (const a of jn.arms) if (a !== through[0] && a !== through[1] && a.ow !== -1) { a.ctrl = STOP; ruledStops++; }
    } else for (const a of jn.arms) if (a.ow !== -1) { a.ctrl = STOP; ruledStops++; }
  }
  return { junctions, stats: { junctions: junctions.length, signalled, mappedStops, ruledStops } };
}

// The point at arc length s along a flat polyline and the unit tangent there,
// [x, y, dx, dy]; before its start or past its end, the line goes on straight.
function frameAt(p, s) {
  let acc = 0;
  for (let k = 0; k + 3 < p.length; k += 2) {
    const dx = p[k + 2] - p[k], dy = p[k + 3] - p[k + 1], l = Math.hypot(dx, dy);
    if (!(l > 0)) continue;
    if (s <= acc + l || k + 4 >= p.length) { const t = (s - acc) / l; return [p[k] + dx * t, p[k + 1] + dy * t, dx / l, dy / l]; }
    acc += l;
  }
  return [p[0], p[1], 1, 0];
}

// The point at arc length s along a flat polyline.
function pointAt(p, s) {
  for (let k = 0; k + 3 < p.length; k += 2) {
    const dx = p[k + 2] - p[k], dy = p[k + 3] - p[k + 1], l = Math.hypot(dx, dy);
    if (s <= l || k + 4 >= p.length) { const t = l > 0 ? Math.max(0, Math.min(1, s / l)) : 0; return [p[k] + dx * t, p[k + 1] + dy * t]; }
    s -= l;
  }
  return [p[0], p[1]];
}

// Where the hardware stands for one approach. The approaching driver travels
// along (-dx, -dy) and keeps right: right of travel is (dy, -dx) here (screen
// y down, the bake's rotation keeps the map's handedness).
//   bar:    the stop line across the approach's lanes -- the right half of a
//           two-way street, the whole of a one-way;
//   signal: a pole on the far-right corner -- the right kerb of the street
//           straight across, its mast arm out over that street's lanes, one
//           head a lane (two at least); at the top of a T, past the far kerb in
//           line with the approach; failing both, a head on a near-right post;
//   sign:   a stop or yield sign on the near right, and on a one-way of two
//           lanes or more a second on the near left.
// clear(x, y) says whether a pole may stand at a point (not in a carriageway,
// a building, the water), overhead(x, y) whether a mast may reach over it (not
// into a building); each pole steps back and outward from its ideal spot until
// it finds one, and is left out when it does not.
//   -> { bar: { x0, y0, x1, y1 }, poles: [{ x, y, mast: [dx, dy, len] | null, heads }], face: [dx, dy] } or null
//      (face: the way the approach's hardware looks, back along it at its stop line)
function hardwareFor(jn, a, K, clear = () => true, overhead = () => true) {
  if (a.ctrl === FREE || a.ow === -1) return null;
  const half = a.w / 2, one = a.ow === 1;
  const inner = one ? -half : 0, span = half - inner;
  const lanes = Math.max(1, Math.min(4, Math.round(span / (3.4 * K))));
  // The arm's own street d out from the junction -- its centre line and the way
  // out along it, so a line or a post is square to the street it serves even
  // where the street does not run through the junction's centre (a jog).
  const frame = (arm, d) => {
    if (!arm.p) return [jn.x + arm.dx * d, jn.y + arm.dy * d, arm.dx, arm.dy];
    const f = frameAt(arm.p, arm.bs + arm.dir * d);
    return [f[0], f[1], f[2] * arm.dir, f[3] * arm.dir];
  };
  // d along the approach, side to the right of the traffic coming in.
  const at = (d, side) => { const f = frame(a, d); return [f[0] + f[3] * side, f[1] - f[2] * side, f[2], f[3]]; };
  const stop = a.box + 1.6 * K;
  const b0 = at(stop, inner + (one ? 0.3 * K : 0)), b1 = at(stop, half - 0.3 * K);
  const bar = { x0: b0[0], y0: b0[1], x1: b1[0], y1: b1[1] }, face = [b0[2], b0[3]];
  const step = 0.5 * K;
  // The first clear point of a little grid off (bx, by): i steps along u, j along v.
  const find = (bx, by, ux, uy, vx, vy, nu, nv, also) => {
    let best = null;
    for (let n = 0; n <= nu + nv && !best; n++) for (let i = Math.max(0, n - nv); i <= Math.min(n, nu) && !best; i++) {
      const j = n - i, x = bx + (ux * i + vx * j) * step, y = by + (uy * i + vy * j) * step;
      if (clear(x, y) && (!also || also(x, y, j))) best = { x, y, j };
    }
    return best;
  };
  const poles = [];
  if (a.ctrl === SIGNAL) {
    // Over the street straight across, if there is one: its lanes leaving the
    // junction (all of a one-way, else its right half), from its right kerb.
    let o = null;
    for (const b of jn.arms) if (b !== a && -(b.dx * a.dx + b.dy * a.dy) > 0.6 && (!o || b.dx * a.dx + b.dy * a.dy < o.dx * a.dx + o.dy * a.dy)) o = b;
    const tries = [];
    if (o) {
      const oside = o.w / 2 + 1.7 * K, ospan = o.ow === -1 ? o.w : o.w / 2, f = frame(o, o.box + 1.8 * K);
      const odx = f[2], ody = f[3], orx = -ody, ory = odx;
      tries.push({ x: f[0] + orx * oside, y: f[1] + ory * oside, ux: odx, uy: ody, vx: orx, vy: ory,
        mx: -orx, my: -ory, len: 1.1 * K + ospan, heads: Math.max(2, Math.min(lanes, Math.round(ospan / (3.2 * K)))) });
    }
    // At the top of a T or round a bend, straight ahead past the far kerb, the
    // mast along it in line with the approach's lanes.
    // (Straight on from where the approach meets the junction: a street that
    // bends there must not lead the pole round the bend.)
    const back = a.box + 1.8 * K, side = half + 1.7 * K, f0 = frame(a, 0), tx = f0[2], ty = f0[3];
    tries.push({ x: f0[0] - tx * back + ty * side, y: f0[1] - ty * back - tx * side, ux: -tx, uy: -ty, vx: ty, vy: -tx,
      mx: -ty, my: tx, len: side - inner - 0.6 * K, heads: Math.max(2, lanes) });
    for (const t of tries) {
      // ...and the mast's far end in the open air, not through a wall.
      const f = find(t.x, t.y, t.ux, t.uy, t.vx, t.vy, 6, 12, (x, y, j) => overhead(x + t.mx * (t.len + j * step), y + t.my * (t.len + j * step)));
      if (f) { poles.push({ x: f.x, y: f.y, mast: [t.mx, t.my, t.len + f.j * step], heads: t.heads }); break; }
    }
    // Failing both, a head on a post on the near right.
    if (!poles.length) {
      const q = at(a.box + 1.4 * K, half + 0.9 * K), f = find(q[0], q[1], q[2], q[3], q[3], -q[2], 8, 5);
      if (f) poles.push({ x: f.x, y: f.y, mast: null, heads: 1 });
    }
    return { bar, poles, face };
  }
  // A stop or yield sign.
  const ahead = a.box + 1.4 * K;
  const q = at(ahead, half + 0.9 * K);
  let f = find(q[0], q[1], q[2], q[3], q[3], -q[2], 8, 5);
  if (f) poles.push({ x: f.x, y: f.y, mast: null, heads: 0 });
  if (one && lanes >= 2) {
    const l = at(ahead, inner - 0.9 * K);
    f = find(l[0], l[1], l[2], l[3], -l[3], l[2], 8, 5);
    if (f) poles.push({ x: f.x, y: f.y, mast: null, heads: 0 });
  }
  return { bar, poles, face };
}

module.exports = { findJunctions, hardwareFor, RANK, FREE, STOP, YIELD, SIGNAL };
