'use strict';
// Plane geometry for the city baker. Rings are flat arrays [x0, y0, x1, y1, ...]
// without the closing repeat. "Positive" orientation is a positive shoelace
// sum, which on the game's y-down screen is clockwise; an edge a->b of such a
// ring has its outward normal at (dy, -dx).

function signedArea(r) {
  let s = 0;
  for (let i = 0, n = r.length; i < n; i += 2) {
    const j = (i + 2) % n;
    s += r[i] * r[j + 1] - r[j] * r[i + 1];
  }
  return s / 2;
}
function orientPositive(r) {
  if (signedArea(r) >= 0) return r;
  const out = [];
  for (let i = r.length - 2; i >= 0; i -= 2) out.push(r[i], r[i + 1]);
  return out;
}
function bbox(r) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < r.length; i += 2) {
    const x = r[i], y = r[i + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}
function centroid(r) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, n = r.length; i < n; i += 2) {
    const j = (i + 2) % n, f = r[i] * r[j + 1] - r[j] * r[i + 1];
    a += f; cx += (r[i] + r[j]) * f; cy += (r[i + 1] + r[j + 1]) * f;
  }
  if (Math.abs(a) < 1e-9) { const b = bbox(r); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; }
  return [cx / (3 * a), cy / (3 * a)];
}
// Drop repeated points (and the closing repeat).
function dedupe(r, eps = 1e-6) {
  const out = [];
  for (let i = 0; i < r.length; i += 2) {
    const n = out.length;
    if (n && Math.abs(out[n - 2] - r[i]) < eps && Math.abs(out[n - 1] - r[i + 1]) < eps) continue;
    out.push(r[i], r[i + 1]);
  }
  while (out.length >= 4 && Math.abs(out[0] - out[out.length - 2]) < eps && Math.abs(out[1] - out[out.length - 1]) < eps)
    out.length -= 2;
  return out;
}
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  let t = l > 0 ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
// Douglas-Peucker on an open polyline.
function simplifyLine(p, tol) {
  const n = p.length / 2;
  if (n <= 2) return p.slice();
  const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let worst = -1, wi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = segDist(p[i * 2], p[i * 2 + 1], p[a * 2], p[a * 2 + 1], p[b * 2], p[b * 2 + 1]);
      if (d > worst) { worst = d; wi = i; }
    }
    if (worst > tol) { keep[wi] = 1; stack.push([a, wi], [wi, b]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 2], p[i * 2 + 1]);
  return out;
}
// Douglas-Peucker on a closed ring: split at the vertex farthest from vertex 0.
function simplifyRing(r, tol) {
  const n = r.length / 2;
  if (n <= 4) return r.slice();
  let far = 0, fd = -1;
  for (let i = 1; i < n; i++) {
    const d = Math.hypot(r[i * 2] - r[0], r[i * 2 + 1] - r[1]);
    if (d > fd) { fd = d; far = i; }
  }
  const a = r.slice(0, far * 2 + 2), b = r.slice(far * 2).concat(r.slice(0, 2));
  const sa = simplifyLine(a, tol), sb = simplifyLine(b, tol);
  const out = sa.concat(sb.slice(2, sb.length - 2));
  return out.length >= 6 ? out : r.slice();
}
// Remove vertices whose turn is under `deg` degrees (noise on straight walls).
function removeCollinear(r, deg = 6) {
  const lim = Math.sin(deg * Math.PI / 180);
  let cur = r.slice(), changed = true;
  while (changed && cur.length > 6) {
    changed = false;
    const n = cur.length / 2, out = [];
    for (let i = 0; i < n; i++) {
      const a = (i + n - 1) % n, c = (i + 1) % n;
      const ux = cur[i * 2] - cur[a * 2], uy = cur[i * 2 + 1] - cur[a * 2 + 1];
      const vx = cur[c * 2] - cur[i * 2], vy = cur[c * 2 + 1] - cur[i * 2 + 1];
      const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
      if (lu < 1e-9 || lv < 1e-9) { changed = true; continue; }
      const cross = (ux * vy - uy * vx) / (lu * lv), dot = (ux * vx + uy * vy) / (lu * lv);
      if (Math.abs(cross) < lim && dot > 0 && out.length / 2 + (n - i) > 3) { changed = true; continue; }
      out.push(cur[i * 2], cur[i * 2 + 1]);
    }
    cur = out;
  }
  return cur;
}
function isConvex(r) {
  const n = r.length / 2;
  if (n < 4) return true;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const a = i, b = (i + 1) % n, c = (i + 2) % n;
    const cr = (r[b * 2] - r[a * 2]) * (r[c * 2 + 1] - r[b * 2 + 1]) - (r[b * 2 + 1] - r[a * 2 + 1]) * (r[c * 2] - r[b * 2]);
    if (Math.abs(cr) < 1e-7) continue;
    const s = cr > 0 ? 1 : -1;
    if (!sign) sign = s; else if (s !== sign) return false;
  }
  return true;
}
function convexHull(r) {
  const pts = [];
  for (let i = 0; i < r.length; i += 2) pts.push([r[i], r[i + 1]]);
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
  lo.pop(); hi.pop();
  return lo.concat(hi);
}
// Minimum-area enclosing rectangle (rotating calipers over the hull edges).
function minAreaRect(r) {
  const h = convexHull(r);
  if (h.length < 3) { const b = bbox(r); return { cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2, hw: (b[2] - b[0]) / 2, hh: (b[3] - b[1]) / 2, angle: 0 }; }
  let best = null;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(ang), s = Math.sin(ang);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of h) {
      const u = p[0] * c + p[1] * s, v = -p[0] * s + p[1] * c;
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) {
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
      best = { area, cx: cu * c - cv * s, cy: cu * s + cv * c, hw: (u1 - u0) / 2, hh: (v1 - v0) / 2, angle: ang };
    }
  }
  // Long axis first, angle folded into (-90, 90].
  if (best.hh > best.hw) { const t = best.hw; best.hw = best.hh; best.hh = t; best.angle += Math.PI / 2; }
  while (best.angle > Math.PI / 2) best.angle -= Math.PI;
  while (best.angle <= -Math.PI / 2) best.angle += Math.PI;
  return best;
}
function pointInRing(x, y, r) {
  let inside = false;
  for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// Sutherland-Hodgman against an axis-aligned rectangle.
function clipRingToRect(r, x0, y0, x1, y1) {
  let pts = r.slice();
  const edges = [
    (x, y) => x >= x0, (x, y) => x <= x1, (x, y) => y >= y0, (x, y) => y <= y1,
  ];
  const cut = [
    (ax, ay, bx, by) => { const t = (x0 - ax) / (bx - ax); return [x0, ay + (by - ay) * t]; },
    (ax, ay, bx, by) => { const t = (x1 - ax) / (bx - ax); return [x1, ay + (by - ay) * t]; },
    (ax, ay, bx, by) => { const t = (y0 - ay) / (by - ay); return [ax + (bx - ax) * t, y0]; },
    (ax, ay, bx, by) => { const t = (y1 - ay) / (by - ay); return [ax + (bx - ax) * t, y1]; },
  ];
  for (let e = 0; e < 4 && pts.length >= 6; e++) {
    const out = [], n = pts.length;
    for (let i = 0; i < n; i += 2) {
      const ax = pts[(i - 2 + n) % n], ay = pts[(i - 1 + n) % n], bx = pts[i], by = pts[i + 1];
      const ain = edges[e](ax, ay), bin = edges[e](bx, by);
      if (bin) { if (!ain) out.push(...cut[e](ax, ay, bx, by)); out.push(bx, by); }
      else if (ain) out.push(...cut[e](ax, ay, bx, by));
    }
    pts = out;
  }
  return pts.length >= 6 ? dedupe(pts) : [];
}
// Liang-Barsky: an open polyline cut to a rectangle (may become several).
function clipLineToRect(p, x0, y0, x1, y1) {
  const parts = [];
  let cur = null;
  for (let i = 0; i + 3 < p.length; i += 2) {
    let ax = p[i], ay = p[i + 1], bx = p[i + 2], by = p[i + 3];
    let t0 = 0, t1 = 1;
    const dx = bx - ax, dy = by - ay;
    let ok = true;
    for (const [pp, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
      if (pp === 0) { if (q < 0) { ok = false; break; } continue; }
      const t = q / pp;
      if (pp < 0) { if (t > t1) { ok = false; break; } if (t > t0) t0 = t; }
      else { if (t < t0) { ok = false; break; } if (t < t1) t1 = t; }
    }
    if (!ok) { if (cur) { parts.push(cur); cur = null; } continue; }
    const sx = ax + dx * t0, sy = ay + dy * t0, ex = ax + dx * t1, ey = ay + dy * t1;
    if (!cur) cur = [sx, sy];
    cur.push(ex, ey);
    if (t1 < 1) { parts.push(cur); cur = null; }
  }
  if (cur) parts.push(cur);
  return parts.filter((q) => q.length >= 4);
}
function lineLength(p) {
  let s = 0;
  for (let i = 0; i + 3 < p.length; i += 2) s += Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
  return s;
}

// A boolean raster over a world rectangle, for collision pieces and masks.
class Raster {
  constructor(x0, y0, x1, y1, res) {
    this.res = res; this.x0 = Math.floor(x0 / res) * res; this.y0 = Math.floor(y0 / res) * res;
    this.w = Math.max(1, Math.ceil((x1 - this.x0) / res)); this.h = Math.max(1, Math.ceil((y1 - this.y0) / res));
    this.a = new Uint8Array(this.w * this.h);
  }
  // Cells whose centres lie inside the ring (even-odd, so inner rings punch).
  fillRing(r, v = 1) {
    const n = r.length / 2, xs = [];
    for (let j = 0; j < this.h; j++) {
      const y = this.y0 + (j + 0.5) * this.res;
      xs.length = 0;
      for (let i = 0; i < n; i++) {
        const k = (i + 1) % n, ay = r[i * 2 + 1], by = r[k * 2 + 1];
        if ((ay > y) !== (by > y)) xs.push(r[i * 2] + (y - ay) / (by - ay) * (r[k * 2] - r[i * 2]));
      }
      xs.sort((a, b) => a - b);
      for (let q = 0; q + 1 < xs.length; q += 2) {
        const c0 = Math.max(0, Math.ceil((xs[q] - this.x0) / this.res - 0.5));
        const c1 = Math.min(this.w - 1, Math.floor((xs[q + 1] - this.x0) / this.res - 0.5));
        for (let c = c0; c <= c1; c++) this.a[j * this.w + c] = v;
      }
    }
  }
  fillRings(rings, v = 1) {
    // Even-odd across every ring of one polygon: outer plus its holes.
    const tmp = new Raster(this.x0, this.y0, this.x0 + this.w * this.res, this.y0 + this.h * this.res, this.res);
    for (const r of rings) {
      const t2 = new Raster(tmp.x0, tmp.y0, tmp.x0 + tmp.w * tmp.res, tmp.y0 + tmp.h * tmp.res, tmp.res);
      t2.fillRing(r, 1);
      for (let i = 0; i < tmp.a.length; i++) tmp.a[i] ^= t2.a[i];
    }
    for (let i = 0; i < tmp.a.length; i++) if (tmp.a[i]) this.a[i] = v;
  }
  // A thick segment (a capsule's rectangle part), for bridge decks.
  fillSegment(ax, ay, bx, by, half, v = 1) {
    const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy) || 1;
    const nx = -dy / l * half, ny = dx / l * half;
    this.fillRing([ax + nx, ay + ny, bx + nx, by + ny, bx - nx, by - ny, ax - nx, ay - ny], v);
  }
  // Greedy merge of set cells into rectangles: a maximal row run, stacked
  // down while every cell under it is set and unclaimed.
  rects() {
    const out = [], used = new Uint8Array(this.a.length), W = this.w;
    for (let j = 0; j < this.h; j++) {
      let i = 0;
      while (i < W) {
        if (!this.a[j * W + i] || used[j * W + i]) { i++; continue; }
        let e = i;
        while (e + 1 < W && this.a[j * W + e + 1] && !used[j * W + e + 1]) e++;
        let k = j + 1;
        for (;;) {
          if (k >= this.h) break;
          let ok = true;
          for (let c = i; ok && c <= e; c++) if (!this.a[k * W + c] || used[k * W + c]) ok = false;
          if (!ok) break;
          k++;
        }
        for (let r = j; r < k; r++) for (let c = i; c <= e; c++) used[r * W + c] = 1;
        out.push({ x0: this.x0 + i * this.res, y0: this.y0 + j * this.res,
                   x1: this.x0 + (e + 1) * this.res, y1: this.y0 + k * this.res });
        i = e + 1;
      }
    }
    return out;
  }
  count() { let n = 0; for (let i = 0; i < this.a.length; i++) n += this.a[i] ? 1 : 0; return n; }
}

module.exports = {
  signedArea, orientPositive, bbox, centroid, dedupe, simplifyLine, simplifyRing, removeCollinear,
  isConvex, convexHull, minAreaRect, pointInRing, clipRingToRect, clipLineToRect, lineLength, segDist, Raster,
};
