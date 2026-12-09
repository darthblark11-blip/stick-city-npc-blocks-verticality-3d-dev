#!/usr/bin/env node
'use strict';
// =============================================================================
//  OSM -> STICK CITY DISTRICT BAKER: DOWNTOWN JOLIET, IL
//
//  One Overpass query (cached in tools/city/joliet-osm-raw.json), then a fully
//  offline, deterministic bake into assets/city/joliet-downtown.json, which the
//  game's city-district.js loads from its own server. Nothing at runtime ever
//  touches the network.
//
//    node tools/city/bake-joliet.js              bake (fetches once if no cache)
//    node tools/city/bake-joliet.js --offline    never fetch; fail without a cache
//    node tools/city/bake-joliet.js --refresh    fetch again, replacing the cache
//    node tools/city/bake-joliet.js --out <file> write somewhere else
//
//  Built-ins only (fetch, fs, path). Map data (c) OpenStreetMap contributors,
//  available under the Open Database License; the asset carries the notice.
// =============================================================================
const fs = require('fs');
const path = require('path');
const G = require('./geometry.js');
const { loadOsm } = require('./osm-fetch.js');
const Brands = require('./brands.js');
const Junctions = require('./junctions.js');

// ---- Configuration -----------------------------------------------------------
// North past the 1000 block of Nicholson, and a few blocks west of it (the
// user's extension, 2026-12-05). CENTER stays the first bake's, so everything
// already placed keeps its world coordinates.
const BBOX = { minLat: 41.5195, maxLat: 41.5450, minLon: -88.0985, maxLon: -88.0680 };
const CENTER = { lat: 41.5255, lon: -88.08075 };
// Real metres to game metres. 1.0 is 1:1. Stick City's figures, cars and
// props are drawn about twice real size, so the district is built at twice
// real size too: a main street comes out wider than Stick City's 240-unit
// avenues, a house as big as one of its blocks, and downtown bigger still.
const WORLD_SCALE = 2.0;
// game.js units per game metre. The HUD's own distance readouts are
// floor(d / 10) + "m" (waypoint markers, the forest quest card), and a
// 1200-unit CHUNK_W is "one city block plus streets" -- a 120 m block.
const PIXELS_PER_METER = 10;
// Rigid 90 degree counter-clockwise turn, no mirroring: north = -X, south = +X,
// east = -Y, west = +Y. The Des Plaines then runs across the bottom of the map
// with downtown built up above it.
const ROTATE_90_CCW = true;
const CHUNK = 1200;                 // game.js CHUNK_W
const SPAWN = { lat: 41.5262, lon: -88.0815, name: 'Rialto Square Theatre' };
const K = WORLD_SCALE * PIXELS_PER_METER;   // world units per real metre
// Everything tuned in world units at the first bake (7.5 units a real metre)
// grows with the world: building heights, collision steps, layout spacing.
const SK = K / 7.5;

const ROOT = path.resolve(__dirname, '..', '..');
const CACHE = path.join(__dirname, 'joliet-osm-raw.json');
const args = process.argv.slice(2);
const OUT = args.includes('--out') ? path.resolve(args[args.indexOf('--out') + 1]) :
  path.join(ROOT, 'assets', 'city', 'joliet-downtown.json');
const log = (...m) => console.log('[bake]', ...m);

// ---- Projection ----------------------------------------------------------------
const PHI = CENTER.lat * Math.PI / 180;
const M_LAT = 111132.92 - 559.82 * Math.cos(2 * PHI) + 1.175 * Math.cos(4 * PHI) - 0.0023 * Math.cos(6 * PHI);
const M_LON = 111412.84 * Math.cos(PHI) - 93.5 * Math.cos(3 * PHI) + 0.118 * Math.cos(5 * PHI);
function project(lat, lon) {
  const e = (lon - CENTER.lon) * M_LON, n = (lat - CENTER.lat) * M_LAT;
  return ROTATE_90_CCW ? [-n * K, -e * K] : [e * K, -n * K];
}
function projectGeom(geom) {
  const out = [];
  for (const g of geom) { if (!g) continue; const p = project(g.lat, g.lon); out.push(p[0], p[1]); }
  return out;
}

// ---- Deterministic noise ------------------------------------------------------
function hash01(...parts) {
  let h = 2166136261 >>> 0;
  const s = parts.join('|');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995) >>> 0; h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const r1 = (v) => Math.round(v * 10) / 10;
const ri = (v) => Math.round(v);
const intArr = (a) => a.map(ri);

// ---- District bounds ---------------------------------------------------------
const corners = [project(BBOX.minLat, BBOX.minLon), project(BBOX.minLat, BBOX.maxLon),
  project(BBOX.maxLat, BBOX.minLon), project(BBOX.maxLat, BBOX.maxLon)];
const DX0 = Math.min(...corners.map((c) => c[0])), DX1 = Math.max(...corners.map((c) => c[0]));
const DY0 = Math.min(...corners.map((c) => c[1])), DY1 = Math.max(...corners.map((c) => c[1]));
const CX0 = Math.floor(DX0 / CHUNK), CX1 = Math.floor((DX1 - 1e-6) / CHUNK);
const CY0 = Math.floor(DY0 / CHUNK), CY1 = Math.floor((DY1 - 1e-6) / CHUNK);
const inDistrict = (x, y, pad = 0) => x >= DX0 - pad && x <= DX1 + pad && y >= DY0 - pad && y <= DY1 + pad;

// ---- OSM helpers -------------------------------------------------------------
// A relation's rings from its member ways, stitched end to end.
function assembleRings(ways) {
  const open = ways.map((w) => w.slice()).filter((w) => w.length >= 4);
  const rings = [];
  const same = (ax, ay, bx, by) => Math.abs(ax - bx) < 1e-3 && Math.abs(ay - by) < 1e-3;
  while (open.length) {
    let cur = open.shift();
    let grown = true;
    while (grown && !same(cur[0], cur[1], cur[cur.length - 2], cur[cur.length - 1])) {
      grown = false;
      for (let i = 0; i < open.length; i++) {
        const w = open[i], ex = cur[cur.length - 2], ey = cur[cur.length - 1];
        if (same(ex, ey, w[0], w[1])) { cur = cur.concat(w.slice(2)); }
        else if (same(ex, ey, w[w.length - 2], w[w.length - 1])) {
          const rev = []; for (let j = w.length - 2; j >= 0; j -= 2) rev.push(w[j], w[j + 1]);
          cur = cur.concat(rev.slice(2));
        } else continue;
        open.splice(i, 1); grown = true; break;
      }
    }
    if (cur.length >= 8) rings.push(G.dedupe(cur));
  }
  return rings;
}
function polygonsOf(el) {
  // -> [{ outer: ring, inner: [ring...] }]
  if (el.type === 'way') {
    if (!el.geometry || el.geometry.length < 4) return [];
    const p = projectGeom(el.geometry);
    const closed = Math.abs(p[0] - p[p.length - 2]) < 1e-3 && Math.abs(p[1] - p[p.length - 1]) < 1e-3;
    if (!closed) return [];
    const r = G.dedupe(p);
    return r.length >= 6 ? [{ outer: r, inner: [] }] : [];
  }
  if (el.type === 'relation' && el.members) {
    const outer = [], inner = [];
    for (const m of el.members) {
      if (m.type !== 'way' || !m.geometry) continue;
      (m.role === 'inner' ? inner : outer).push(projectGeom(m.geometry));
    }
    const outs = assembleRings(outer), ins = assembleRings(inner);
    return outs.map((o) => ({ outer: o, inner: ins.filter((r) => G.pointInRing(r[0], r[1], o)) }));
  }
  return [];
}
function lineOf(el) {
  if (el.type !== 'way' || !el.geometry || el.geometry.length < 2) return null;
  return projectGeom(el.geometry);
}
const num = (v) => { const f = parseFloat(String(v || '').replace(',', '.')); return Number.isFinite(f) ? f : NaN; };

// ---- Style buckets -----------------------------------------------------------
const STYLES = ['historic_brick', 'downtown_midrise', 'casino_hotel', 'civic_campus', 'stadium', 'residential', 'industrial'];
const S = Object.fromEntries(STYLES.map((s, i) => [s, i]));
const HOUSE = new Set(['house', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'cabin', 'farm', 'residential', 'dormitory']);
const SMALL = new Set(['garage', 'garages', 'shed', 'carport', 'hut', 'kiosk', 'roof', 'service']);
const CIVIC_B = new Set(['school', 'college', 'university', 'civic', 'public', 'government', 'train_station', 'fire_station',
  'hospital', 'transportation', 'courthouse', 'library', 'prison', 'post_office', 'townhall']);
const CIVIC_A = new Set(['school', 'college', 'university', 'library', 'townhall', 'courthouse', 'police', 'fire_station',
  'post_office', 'community_centre', 'hospital', 'prison', 'bus_station']);
const INDUSTRIAL_B = new Set(['industrial', 'warehouse', 'manufacture', 'storage_tank', 'hangar', 'power_substation', 'parking', 'construction']);
const HISTORIC_B = new Set(['church', 'chapel', 'cathedral', 'temple', 'synagogue', 'mosque']);

// The five hero landmarks (the fifth is the Henry Mansion with Union Station).
const HEROES = [
  { id: 'rialto', re: /rialto square/i, style: 'historic_brick', feature: 'marquee', sign: 'RIALTO', minStoreys: 5, accent: [196, 52, 44] },
  { id: 'harrahs', re: /^harrah/i, style: 'casino_hotel', feature: 'crown', sign: "HARRAH'S", minStoreys: 3, accent: [212, 170, 72] },
  { id: 'duly_field', re: /duly health|slammers|dupage medical group field/i, style: 'stadium', feature: 'grandstand', accent: [38, 86, 150] },
  { id: 'joliet_central', re: /joliet central high/i, style: 'civic_campus', feature: 'clocktower', minStoreys: 3, accent: [150, 62, 48] },
  { id: 'henry_mansion', re: /^jacob henry mansion$/i, style: 'historic_brick', feature: 'chimneys', roof: 'gable', minStoreys: 3, accent: [132, 58, 44] },
  { id: 'henry_mansion', re: /jacob henry mansion ballroom/i, style: 'historic_brick', minStoreys: 2, accent: [132, 58, 44] },
  { id: 'union_station', re: /joliet union station/i, style: 'historic_brick', feature: 'clocktower', minStoreys: 3, accent: [170, 128, 84] },
];
const HERO_IDS = ['rialto', 'harrahs', 'duly_field', 'joliet_central', 'henry_mansion', 'union_station'];
// Joliet's Gothic limestone landmarks, by name: battlements round the roof,
// lancets in the stone (the 1903 library, Central High, the old Ottawa Street
// church that holds the historical museum).
const GOTHIC = /^joliet public libr?a?ry|^joliet central high|historical society museum/i;
// Landmark set pieces drawn in place of a mapped building, by its OSM id. The
// map has Bicentennial Park's band shell as a plain building.
const SET_PIECES = { w539682204: 'bandshell' };

function heroFor(name) {
  if (!name) return null;
  for (const h of HEROES) if (h.re.test(name)) return h;
  return null;
}

// ---- Road classes ---------------------------------------------------------------
const ROAD_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential',
  'living_street', 'service', 'busway', 'pedestrian', 'footway', 'path', 'cycleway', 'steps', 'track', 'link', 'sidewalk', 'crossing', 'alley', 'aisle', 'driveway'];
const RC = Object.fromEntries(ROAD_CLASSES.map((s, i) => [s, i]));
const ROAD_WIDTH_M = { motorway: 22, trunk: 18, primary: 15, secondary: 13, tertiary: 11, unclassified: 8, residential: 8.5,
  living_street: 6.5, service: 5, busway: 7, pedestrian: 7, footway: 2.4, path: 2, cycleway: 2.4, steps: 2.6, track: 3.5,
  link: 7, sidewalk: 2.4, crossing: 3, alley: 4.5, aisle: 6, driveway: 3.6 };
function roadClass(t) {
  let c = t.highway;
  if (/_link$/.test(c)) return 'link';
  if (c === 'footway' && t.footway === 'sidewalk') return 'sidewalk';
  if (c === 'footway' && t.footway === 'crossing') return 'crossing';
  if (c === 'service' && t.service === 'alley') return 'alley';
  if (c === 'service' && t.service === 'parking_aisle') return 'aisle';
  if (c === 'service' && t.service === 'driveway') return 'driveway';
  if (c === 'bridleway' || c === 'corridor') return 'path';
  return RC[c] !== undefined ? c : null;
}
const CAR_ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'link', 'busway']);

// ---- Area kinds ----------------------------------------------------------------
const AREA_KINDS = ['residential', 'commercial', 'industrial', 'railway', 'grass', 'school', 'park', 'playground',
  'pitch', 'stadium', 'parking', 'plaza', 'cemetery', 'brownfield', 'platform'];
const AK = Object.fromEntries(AREA_KINDS.map((s, i) => [s, i]));
function areaKind(t) {
  if (t.amenity === 'parking' && t.parking !== 'underground' && t.parking !== 'multi-storey') return 'parking';
  if (t.highway === 'pedestrian' || t.place === 'square') return 'plaza';
  if (t.railway === 'platform' || t.public_transport === 'platform') return 'platform';
  if (t.leisure === 'stadium') return 'stadium';
  if (t.leisure === 'pitch' || t.leisure === 'track') return 'pitch';
  if (t.leisure === 'playground') return 'playground';
  if (t.leisure === 'park' || t.leisure === 'garden' || t.leisure === 'recreation_ground') return 'park';
  if (t.amenity === 'school' || t.amenity === 'college' || t.amenity === 'university') return 'school';
  if (t.landuse === 'cemetery' || t.amenity === 'grave_yard') return 'cemetery';
  if (t.landuse === 'grass' || t.landuse === 'meadow' || t.landuse === 'village_green' || t.landuse === 'recreation_ground') return 'grass';
  if (t.landuse === 'residential') return 'residential';
  if (t.landuse === 'commercial' || t.landuse === 'retail') return 'commercial';
  if (t.landuse === 'industrial') return 'industrial';
  if (t.landuse === 'railway') return 'railway';
  if (t.landuse === 'brownfield' || t.landuse === 'construction') return 'brownfield';
  return null;
}

// =============================================================================
async function main() {
  const t0 = Date.now();
  const osm = await loadOsm({ bbox: BBOX, cacheFile: CACHE, offline: args.includes('--offline'),
    refresh: args.includes('--refresh'), log: (m) => log(m) });
  const els = osm.elements.slice().sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : a.id - b.id));
  log(`district ${Math.round(DX1 - DX0)} x ${Math.round(DY1 - DY0)} units, chunks ${CX0}..${CX1} x ${CY0}..${CY1}`);

  // ---- Areas first: they give buildings their neighbourhood context. -------
  const areas = [];
  for (const el of els) {
    const t = el.tags || {};
    const kind = areaKind(t);
    if (!kind) continue;
    for (const poly of polygonsOf(el)) {
      const outer = G.clipRingToRect(G.orientPositive(poly.outer), DX0 - 40 * K, DY0 - 40 * K, DX1 + 40 * K, DY1 + 40 * K);
      if (outer.length < 6) continue;
      const areaM2 = Math.abs(G.signedArea(outer)) / (K * K);
      if (areaM2 < 8) continue;
      areas.push({ osm: el.type[0] + el.id, kind, ring: G.simplifyRing(outer, 0.4 * K), inner: poly.inner, areaM2, tags: t,
        name: t.name || '' });
    }
  }
  const contextAt = (x, y) => {
    let best = null;
    for (const a of areas) {
      if (!['residential', 'commercial', 'industrial', 'railway', 'school', 'park', 'stadium', 'brownfield'].includes(a.kind)) continue;
      const b = a.bb || (a.bb = G.bbox(a.ring));
      if (x < b[0] || x > b[2] || y < b[1] || y > b[3] || !G.pointInRing(x, y, a.ring)) continue;
      if (!best || a.areaM2 < best.areaM2) best = a;
    }
    return best ? best.kind : null;
  };

  // Named points (a hotel, a theatre, a bar) that sit inside a building.
  const namedNodes = els.filter((e) => e.type === 'node' && e.tags && e.tags.name).map((e) => {
    const p = project(e.lat, e.lon); return { x: p[0], y: p[1], tags: e.tags };
  });

  // ---- Buildings ----------------------------------------------------------------
  const buildings = [], setPieceRings = [];
  for (const el of els) {
    const t = el.tags || {};
    if (!t.building || t.building === 'no') continue;
    for (const poly of polygonsOf(el)) {
      let r = G.orientPositive(poly.outer);
      const c0 = G.centroid(r);
      if (!inDistrict(c0[0], c0[1], 15 * K)) continue;
      r = G.removeCollinear(G.simplifyRing(r, 0.35 * K), 5);
      r = G.orientPositive(G.dedupe(r));
      if (r.length < 6) continue;
      const areaM2 = Math.abs(G.signedArea(r)) / (K * K);
      if (areaM2 < 12) continue;
      if (SET_PIECES[el.type[0] + el.id]) { setPieceRings.push({ kind: SET_PIECES[el.type[0] + el.id], ring: r, osm: el.type[0] + el.id }); continue; }
      buildings.push({ osm: el.type[0] + el.id, ring: r, inner: poly.inner, areaM2, tags: t, name: t.name || '' });
    }
  }
  for (const b of buildings) {
    const t = b.tags, bt = t.building, c = G.centroid(b.ring);
    b.cx = c[0]; b.cy = c[1]; b.bb = G.bbox(b.ring);
    b.obb = G.minAreaRect(b.ring);
    b.fill = b.areaM2 * K * K / Math.max(1, 4 * b.obb.hw * b.obb.hh);
    b.convex = G.isConvex(b.ring);
    // A named point inside lends its name and amenity.
    if (!b.name) for (const n of namedNodes) {
      if (n.x < b.bb[0] || n.x > b.bb[2] || n.y < b.bb[1] || n.y > b.bb[3]) continue;
      if (G.pointInRing(n.x, n.y, b.ring)) { b.name = n.tags.name; b.nodeTags = n.tags; break; }
    }
    const ctx = contextAt(b.cx, b.cy);
    const amen = t.amenity || (b.nodeTags && b.nodeTags.amenity) || '';
    const rnd = hash01(b.osm, 'style');
    let style;
    if (amen === 'casino' || t.tourism === 'hotel' || bt === 'hotel' || /casino|hotel/i.test(b.name)) style = 'casino_hotel';
    else if (t.leisure === 'stadium' || bt === 'stadium' || bt === 'grandstand') style = 'stadium';
    else if (CIVIC_B.has(bt) || CIVIC_A.has(amen) || t.office === 'government' || ctx === 'school') style = 'civic_campus';
    else if (t.historic || HISTORIC_B.has(bt) || amen === 'place_of_worship' || /theat(re|er)|historic|mansion/i.test(b.name)) style = 'historic_brick';
    else if (INDUSTRIAL_B.has(bt) || ctx === 'industrial' || ctx === 'railway' || ctx === 'brownfield') style = 'industrial';
    else if (HOUSE.has(bt) || bt === 'apartments' || SMALL.has(bt)) style = 'residential';
    else if (['commercial', 'office', 'retail', 'supermarket'].includes(bt) || ctx === 'commercial')
      style = rnd < 0.42 ? 'historic_brick' : 'downtown_midrise';
    else if (ctx === 'residential') style = 'residential';
    else style = b.areaM2 > 400 ? (rnd < 0.35 ? 'historic_brick' : 'downtown_midrise') : 'residential';
    b.style = style;
    b.hero = heroFor(b.name);
    if (b.hero) b.style = b.hero.style;

    // Storeys: height, then levels, then the bucket's deterministic range.
    const sr = hash01(b.osm, 'storeys');
    let st = 0;
    const hm = num(t.height), lv = num(t['building:levels']);
    if (hm > 0) st = Math.round(hm / 3.4);
    else if (lv > 0) st = Math.round(lv);
    else switch (b.style) {
      case 'casino_hotel': st = 3 + Math.floor(sr * 3); break;
      case 'downtown_midrise': st = b.areaM2 < 160 ? 2 + Math.floor(sr * 2) : 3 + Math.floor(sr * 5); break;
      case 'historic_brick': st = 2 + Math.floor(sr * 3); break;
      case 'civic_campus': st = 2 + Math.floor(sr * 3); break;
      case 'stadium': st = 2; break;
      case 'industrial': st = sr < 0.6 ? 1 : 2; break;
      default:
        st = SMALL.has(bt) ? 1 : bt === 'apartments' ? 3 + Math.floor(sr * 2) : b.areaM2 > 260 ? 2 + Math.floor(sr * 2) : sr < 0.45 ? 1 : 2;
    }
    if (b.hero && b.hero.minStoreys) st = Math.max(st, b.hero.minStoreys);
    b.storeys = clamp(st, 1, 30);
    b.canopy = bt === 'roof' || bt === 'carport';
    // Roof: houses with a near-rectangular plan take a gable along their long
    // axis; everything else is flat behind a parapet.
    const houseLike = b.style === 'residential' && (HOUSE.has(bt) || SMALL.has(bt) || bt === 'yes') && b.areaM2 < 320 && !b.canopy;
    b.roof = b.canopy ? 'canopy' : (b.hero && b.hero.roof) || ((houseLike || HISTORIC_B.has(bt)) && b.fill > 0.8 ? 'gable' : 'flat');
    // Two houses in five on a near-rectangular plan take a hip roof instead,
    // which is what most of the city's bungalows and foursquares wear.
    if (b.roof === 'gable' && houseLike && !b.hero && hash01(b.osm, 'hip') < 0.4) b.roof = 'hip';
  }
  // Harrah's hotel tower: the building that holds the hotel's point, or the
  // biggest one beside it.
  const hotel = namedNodes.find((n) => /harrah/i.test(n.tags.name || '') && (n.tags.tourism === 'hotel'));
  if (hotel) {
    let best = null, bd = Infinity;
    for (const b of buildings) {
      const inside = G.pointInRing(hotel.x, hotel.y, b.ring);
      const d = inside ? 0 : Math.hypot(b.cx - hotel.x, b.cy - hotel.y);
      if (d < 70 * K && (d < bd || (d === bd && best && b.areaM2 > best.areaM2))) { bd = d; best = b; }
    }
    if (best) {
      best.hero = HEROES.find((h) => h.id === 'harrahs'); best.style = 'casino_hotel';
      best.storeys = Math.max(best.storeys, 9); best.heroTower = true; best.name = best.name || hotel.tags.name;
    }
  }
  // Rise: storeys on the cel city's own scale (CITY_RISE_STOREY 27/33/39 for
  // two, three and four storeys), compressed above four, capped by the short
  // side so a slender block cannot lean across the next street.
  for (const b of buildings) {
    const s = b.storeys, short = 2 * b.obb.hh;
    // Heights grow with the footprints (SK), so a scaled-up block keeps its
    // proportions instead of flattening into a slab.
    let rise = (s <= 4 ? 15 + 6 * s : 39 + 3.2 * (s - 4)) * SK;
    rise = Math.min(rise, (b.heroTower ? 70 : 64) * SK);
    const cap = Math.max(21 * SK, short * (b.hero ? 0.34 : 0.26));
    b.rise = b.canopy ? 17 * SK : r1(Math.min(rise, cap));
  }
  buildings.sort((a, b) => (a.osm < b.osm ? -1 : a.osm > b.osm ? 1 : 0));
  log(`buildings ${buildings.length} (heroes ${buildings.filter((b) => b.hero).length})`);

  // ---- Roads, rails, waterways ------------------------------------------------
  const roads = [], rails = [], waterLines = [], decks = [];
  for (const el of els) {
    const t = el.tags || {};
    if (el.type !== 'way') continue;
    const line = lineOf(el);
    if (!line) continue;
    const bridge = t.bridge && t.bridge !== 'no';
    if (t.highway && t.area !== 'yes') {
      const cls = roadClass(t);
      if (!cls) continue;
      let wm = ROAD_WIDTH_M[cls];
      const lanes = num(t.lanes);
      if (lanes > 0 && CAR_ROADS.has(cls)) wm = Math.max(wm, lanes * 3.3 + 1.5);
      if (num(t.width) > 0) wm = num(t.width);
      // One-way along the way's own nodes (1) or against them (-1); clipping and
      // simplifying keep their order.
      const ow = t.oneway === 'yes' || t.oneway === 'true' || t.oneway === '1' ? 1 : t.oneway === '-1' || t.oneway === 'reverse' ? -1
        : t.oneway !== 'no' && (t.junction === 'roundabout' || t.junction === 'circular' || t.highway === 'motorway') ? 1 : 0;
      for (const part of G.clipLineToRect(line, DX0 - 27 * K, DY0 - 27 * K, DX1 + 27 * K, DY1 + 27 * K)) {
        const p = G.simplifyLine(part, 0.4 * K);
        roads.push({ osm: 'w' + el.id, cls, w: wm * K, p, bridge, layer: num(t.layer) || 0, name: t.name || '', ow });
        // A movable span (Joliet's bascules, the railroads' lifts) says how it moves.
        const movable = t.bridge === 'movable' ? (t['bridge:movable'] || 'bascule') : '';
        if (bridge) decks.push({ kind: CAR_ROADS.has(cls) || cls === 'service' ? 'road' : 'foot', p, half: (wm * K) / 2 + 1.2 * K, movable });
      }
    } else if (t.railway && ['rail', 'light_rail', 'subway', 'tram', 'narrow_gauge', 'abandoned', 'disused', 'preserved'].includes(t.railway)) {
      for (const part of G.clipLineToRect(line, DX0 - 27 * K, DY0 - 27 * K, DX1 + 27 * K, DY1 + 27 * K)) {
        const p = G.simplifyLine(part, 0.35 * K);
        rails.push({ osm: 'w' + el.id, kind: t.railway === 'abandoned' || t.railway === 'disused' ? 'abandoned' : 'rail',
          p, bridge, service: t.service || '' });
        if (bridge) decks.push({ kind: 'rail', p, half: 5 * K, movable: t.bridge === 'movable' ? (t['bridge:movable'] || 'lift') : '' });
      }
    } else if (t.waterway && ['river', 'canal', 'stream', 'ditch', 'drain'].includes(t.waterway) && t.tunnel !== 'culvert' && t.tunnel !== 'yes') {
      for (const part of G.clipLineToRect(line, DX0 - 53 * K, DY0 - 53 * K, DX1 + 53 * K, DY1 + 53 * K))
        waterLines.push({ kind: t.waterway, p: G.simplifyLine(part, 0.5 * K), width: (num(t.width) || (t.waterway === 'river' ? 60 : t.waterway === 'canal' ? 18 : 3)) * K });
    }
  }
  // Bridge outlines drawn as areas are better decks than buffered lines.
  for (const el of els) {
    const t = el.tags || {};
    if (t.man_made !== 'bridge') continue;
    for (const poly of polygonsOf(el)) decks.push({ kind: 'outline', ring: G.orientPositive(poly.outer) });
  }
  log(`roads ${roads.length} (bridges ${roads.filter((r) => r.bridge).length}), rails ${rails.length} (bridge spans ${rails.filter((r) => r.bridge).length}), decks ${decks.length}`);

  // ---- Water ----------------------------------------------------------------------
  const water = [];
  for (const el of els) {
    const t = el.tags || {};
    if (!(t.natural === 'water' || t.waterway === 'riverbank' || (t.water && t.natural !== 'wetland'))) continue;
    for (const poly of polygonsOf(el)) {
      const M = 53 * K;
      const outer = G.clipRingToRect(G.orientPositive(poly.outer), DX0 - M, DY0 - M, DX1 + M, DY1 + M);
      if (outer.length < 6) continue;
      const inner = poly.inner.map((r) => G.clipRingToRect(r, DX0 - M, DY0 - M, DX1 + M, DY1 + M)).filter((r) => r.length >= 6);
      water.push({ osm: el.type[0] + el.id, ring: G.simplifyRing(outer, 0.5 * K), inner: inner.map((r) => G.simplifyRing(r, 0.5 * K)),
        kind: t.water || 'water' });
    }
  }
  // A channel drawn only as a centre line still has to be water.
  for (const wl of waterLines) {
    if (wl.kind === 'river') {
      const mid = wl.p.length >> 1 & ~1;
      if (water.some((w) => G.pointInRing(wl.p[mid], wl.p[mid + 1], w.ring))) continue;
    }
    if (wl.width < 2.5 * K) continue;
    const half = wl.width / 2, pts = wl.p;
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const ax = pts[i], ay = pts[i + 1], bx = pts[i + 2], by = pts[i + 3];
      const l = Math.hypot(bx - ax, by - ay) || 1, nx = -(by - ay) / l * half, ny = (bx - ax) / l * half;
      water.push({ osm: 'line', ring: G.orientPositive([ax + nx, ay + ny, bx + nx, by + ny, bx - nx, by - ny, ax - nx, ay - ny]), inner: [], kind: wl.kind, fromLine: true });
    }
  }
  log(`water polygons ${water.length}`);

  // Water collision: every water cell minus every bridge deck over it.
  const WRES = Math.round(16 * Math.sqrt(SK));
  let wb = [Infinity, Infinity, -Infinity, -Infinity];
  for (const w of water) { const b = G.bbox(w.ring); wb = [Math.min(wb[0], b[0]), Math.min(wb[1], b[1]), Math.max(wb[2], b[2]), Math.max(wb[3], b[3])]; }
  wb = [Math.max(wb[0], DX0), Math.max(wb[1], DY0), Math.min(wb[2], DX1), Math.min(wb[3], DY1)];
  const waterSolids = [];
  let deckCells = 0;
  if (wb[2] > wb[0] && wb[3] > wb[1]) {
    const wr = new G.Raster(wb[0], wb[1], wb[2], wb[3], WRES);
    for (const w of water) wr.fillRings([w.ring].concat(w.inner), 1);
    const before = wr.count();
    for (const d of decks) {
      if (d.ring) wr.fillRing(d.ring, 0);
      else for (let i = 0; i + 3 < d.p.length; i += 2) wr.fillSegment(d.p[i], d.p[i + 1], d.p[i + 2], d.p[i + 3], d.half + WRES, 0);
    }
    deckCells = before - wr.count();
    for (const q of wr.rects()) waterSolids.push({ x: (q.x0 + q.x1) / 2, y: (q.y0 + q.y1) / 2, w: q.x1 - q.x0, h: q.y1 - q.y0, k: 'w' });
  }
  log(`water collision rects ${waterSolids.length}; ${deckCells} water cells opened by bridge decks`);

  // ---- Building collision pieces -------------------------------------------------
  const pieces = [];
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (b.canopy) { b.pieces = 0; continue; }
    const angled = Math.abs(Math.sin(2 * b.obb.angle)) > 0.17;
    // A step of about half a real metre (twelve units at this scale) keeps a
    // diagonal wall's staircase inside a figure's radius.
    const res = Math.max(8, Math.round((angled && b.areaM2 > 220 ? 0.8 : 0.6) * K));
    const ras = new G.Raster(b.bb[0] - res, b.bb[1] - res, b.bb[2] + res, b.bb[3] + res, res);
    ras.fillRing(b.ring, 1);
    const rects = ras.rects();
    if (!rects.length) {     // a sliver thinner than a cell: its own AABB
      rects.push({ x0: b.bb[0], y0: b.bb[1], x1: b.bb[2], y1: b.bb[3] });
    }
    b.pieces = rects.length;
    for (const q of rects) pieces.push({ x: (q.x0 + q.x1) / 2, y: (q.y0 + q.y1) / 2, w: q.x1 - q.x0, h: q.y1 - q.y0, k: 'b', b: i });
  }
  log(`building collision rects ${pieces.length}`);

  // A fast occupancy test for placing props: a coarse grid of building ids.
  const OCC = 240, occ = new Map();
  buildings.forEach((b, i) => {
    for (let gx = Math.floor(b.bb[0] / OCC); gx <= Math.floor(b.bb[2] / OCC); gx++)
      for (let gy = Math.floor(b.bb[1] / OCC); gy <= Math.floor(b.bb[3] / OCC); gy++) {
        const k = gx + ',' + gy; if (!occ.has(k)) occ.set(k, []); occ.get(k).push(i);
      }
  });
  const inBuilding = (x, y, pad = 0) => {
    for (let gx = Math.floor((x - pad) / OCC); gx <= Math.floor((x + pad) / OCC); gx++)
      for (let gy = Math.floor((y - pad) / OCC); gy <= Math.floor((y + pad) / OCC); gy++) {
        const list = occ.get(gx + ',' + gy); if (!list) continue;
        for (const i of list) {
          const b = buildings[i];
          if (x < b.bb[0] - pad || x > b.bb[2] + pad || y < b.bb[1] - pad || y > b.bb[3] + pad) continue;
          if (G.pointInRing(x, y, b.ring)) return true;
          if (pad > 0) {
            const r = b.ring;
            for (let j = 0, n = r.length; j < n; j += 2) {
              const k2 = (j + 2) % n;
              if (G.segDist(x, y, r[j], r[j + 1], r[k2], r[k2 + 1]) < pad) return true;
            }
          }
        }
      }
    return false;
  };
  const inWater = (x, y) => water.some((w) => {
    const b = w.bb || (w.bb = G.bbox(w.ring));
    if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) return false;
    return G.pointInRing(x, y, w.ring) && !w.inner.some((r) => G.pointInRing(x, y, r));
  });
  const onDeck = (x, y) => decks.some((d) => {
    if (d.ring) return G.pointInRing(x, y, d.ring);
    for (let i = 0; i + 3 < d.p.length; i += 2) if (G.segDist(x, y, d.p[i], d.p[i + 1], d.p[i + 2], d.p[i + 3]) < d.half) return true;
    return false;
  });
  const roadNear = (x, y, pad) => roads.some((r) => {
    if (!CAR_ROADS.has(r.cls) && r.cls !== 'service' && r.cls !== 'alley' && r.cls !== 'aisle' && r.cls !== 'driveway') return false;
    for (let i = 0; i + 3 < r.p.length; i += 2) if (G.segDist(x, y, r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3]) < r.w / 2 + pad) return true;
    return false;
  });

  // ---- Props: lots, plazas, alleys, lamps ------------------------------------------
  // Props are the game's own furniture at the game's own size (a parked car is
  // 90 x 50, a planter 70 square, a bench 84 x 26), which is about twice real
  // scale -- the figures are drawn that way in Stick City too -- so lots are
  // laid out in those units rather than real stall widths.
  const props = [];
  // A stall is the real one where that holds the game's car, else the car.
  const CAR_LEN = 90, CAR_WID = 50, STALL = Math.max(62, 2.6 * K), ROW = Math.max(96, 5.4 * K), AISLE = Math.max(84, 6.5 * K);
  const fits = (x, y, half) => !inBuilding(x, y, half) && !inWater(x, y);
  const lotStats = { fenced: 0, plaza: 0, alley: 0, plain: 0 };
  for (const a of areas) {
    if (a.kind !== 'parking' || !inDistrict(...G.centroid(a.ring))) continue;
    const ring = a.ring, obb = G.minAreaRect(ring), ca = Math.cos(obb.angle), sa = Math.sin(obb.angle);
    const big = a.areaM2 > 900, h = hash01(a.osm, 'lot');
    a.treatment = !big ? 'plain' : h < 0.5 ? 'fenced' : h < 0.8 ? 'plaza' : 'alley';
    lotStats[a.treatment]++;
    const local = (u, v) => [obb.cx + u * ca - v * sa, obb.cy + u * sa + v * ca];
    const inside = (x, y, m) => G.pointInRing(x, y, ring) &&
      G.pointInRing(x + m, y, ring) && G.pointInRing(x - m, y, ring) && G.pointInRing(x, y + m, ring) && G.pointInRing(x, y - m, ring);
    // A footprint of half-sizes (hu along the lot's long axis, hv across it)
    // wholly inside the lot and clear of buildings and water.
    const boxFits = (u, v, hu, hv) => {
      for (const [du, dv] of [[-hu, -hv], [hu, -hv], [hu, hv], [-hu, hv], [0, 0]]) {
        const [x, y] = local(u + du, v + dv);
        if (!G.pointInRing(x, y, ring) || inBuilding(x, y, 2) || inWater(x, y)) return false;
      }
      return true;
    };
    if (a.treatment === 'plaza') {
      // Trees on a loose grid with planters and benches between them; a
      // fountain holds the middle of a big square.
      if (a.areaM2 > 2500) {
        const c = G.centroid(ring);
        if (inside(c[0], c[1], 110) && fits(c[0], c[1], 110)) props.push({ k: 'fountain', x: c[0], y: c[1] });
      }
      const step = Math.round(150 * Math.max(1, SK * 0.6));
      for (let u = -obb.hw + step * 0.6; u < obb.hw - step * 0.4; u += step)
        for (let v = -obb.hh + step * 0.6; v < obb.hh - step * 0.4; v += step) {
          const [x, y] = local(u + (hash01(a.osm, u, v) - 0.5) * 24, v + (hash01(a.osm, v, u) - 0.5) * 24);
          if (!inside(x, y, 48) || !fits(x, y, 48)) continue;
          if (props.some((p) => p.k === 'fountain' && Math.hypot(p.x - x, p.y - y) < 190)) continue;
          const pick = hash01(a.osm, 'p', u, v);
          props.push(pick < 0.55 ? { k: 'tree', x, y } : pick < 0.8 ? { k: 'planter', x, y } : { k: 'bench', x, y, a: obb.angle });
        }
      continue;
    }
    // Double rows of stalls back to back, an aisle between each pair; cars
    // nose in across the row.
    // About half full, as a downtown lot mostly is: cover, with room to move.
    const occRate = a.treatment === 'fenced' ? 0.46 : a.treatment === 'alley' ? 0.34 : 0.4;
    for (let v = -obb.hh + ROW / 2 + 6; v <= obb.hh - ROW / 2; v += 2 * ROW + AISLE) {
      for (const side of [0, 1]) {
        const vv = v + side * ROW;
        if (vv > obb.hh - ROW / 2) continue;
        if (a.treatment === 'alley' && Math.abs(vv) < CAR_LEN) continue;
        for (let u = -obb.hw + STALL / 2 + 4; u <= obb.hw - STALL / 2; u += STALL) {
          if (hash01(a.osm, 'car', u, vv) > occRate) continue;
          if (!boxFits(u, vv, CAR_WID / 2 + 4, CAR_LEN / 2 + 3)) continue;
          const [x, y] = local(u, vv);
          props.push({ k: 'car', x, y, a: obb.angle + Math.PI / 2, t: Math.floor(hash01(a.osm, 'tint', u, vv) * 6) });
        }
      }
    }
    if (a.treatment === 'alley') {
      // Dumpsters along the cut-through.
      for (let u = -obb.hw + 70; u < obb.hw - 70; u += 160 * Math.max(1, SK * 0.6)) {
        const v = (hash01(a.osm, 'd', u) < 0.5 ? -1 : 1) * Math.max(58, 3.2 * K);
        if (!boxFits(u, v, 24, 16)) continue;
        const [x, y] = local(u, v);
        props.push({ k: 'dumpster', x, y, a: obb.angle });
      }
    }
    if (a.treatment === 'fenced') {
      // A chain-link run on every edge, opened where a road meets it.
      for (let i = 0, n = ring.length; i < n; i += 2) {
        const ax = ring[i], ay = ring[i + 1], bx = ring[(i + 2) % n], by = ring[(i + 3) % n];
        const len = Math.hypot(bx - ax, by - ay), step = 3 * K;
        for (let s2 = step / 2; s2 < len; s2 += step) {
          const x = ax + (bx - ax) * s2 / len, y = ay + (by - ay) * s2 / len;
          if (roadNear(x, y, 2.5 * K) || inBuilding(x, y, 1.5 * K) || inWater(x, y)) continue;
          props.push({ k: 'fence', x, y, a: Math.atan2(by - ay, bx - ax), l: step });
        }
      }
    }
  }
  // Every carriageway (driveways and alleys too) and crossing, in 30 m cells:
  // what a pole or a lamp may not stand in.
  const LANE_CLASSES = new Set([...CAR_ROADS, 'service', 'alley', 'aisle', 'driveway']);
  const lampRoads = roads.filter((r) => LANE_CLASSES.has(r.cls) && !(r.layer < 0));
  const crossings = roads.filter((r) => r.cls === 'crossing');
  const RG = 30 * K, rgrid = new Map();
  const rput = (key, v) => { let b = rgrid.get(key); if (!b) rgrid.set(key, (b = [])); b.push(v); };
  for (const r of lampRoads.concat(crossings)) {
    const b = r.bb || (r.bb = G.bbox(r.p)), pad = r.w / 2 + 2 * K;
    for (let i = Math.floor((b[0] - pad) / RG); i <= Math.floor((b[2] + pad) / RG); i++)
      for (let j = Math.floor((b[1] - pad) / RG); j <= Math.floor((b[3] + pad) / RG); j++) rput(i + ',' + j, r);
  }
  const roadsAt = (x, y) => rgrid.get(Math.floor(x / RG) + ',' + Math.floor(y / RG)) || [];
  const lineD = (p, x, y) => { let d = Infinity; for (let i = 0; i + 3 < p.length; i += 2) d = Math.min(d, G.segDist(x, y, p[i], p[i + 1], p[i + 2], p[i + 3])); return d; };
  const inCarriage = (x, y, pad) => roadsAt(x, y).some((r) => r.cls !== 'crossing' && lineD(r.p, x, y) < r.w / 2 + pad);
  const onCrossing = (x, y, pad) => roadsAt(x, y).some((r) => r.cls === 'crossing' && lineD(r.p, x, y) < r.w / 2 + pad);
  // ---- Junctions, signals and signs (tools/city/junctions) ----------------------------
  // The map's traffic_signals (and signalled crossings), stop and give_way
  // points decide control where it has them; the usual American rules do
  // elsewhere. Each controlled approach gets its hardware: a mast-arm signal
  // on the far-right corner, or a sign on the near right, and its stop line.
  const nodePts = (pred) => els.filter((e) => e.type === 'node' && e.tags && pred(e.tags)).map((e) => project(e.lat, e.lon));
  const jr = Junctions.findJunctions(roads, K, {
    signals: nodePts((t) => t.highway === 'traffic_signals' || t.crossing === 'traffic_signals'),
    stops: nodePts((t) => t.highway === 'stop'), yields: nodePts((t) => t.highway === 'give_way'),
  });
  const junctions = jr.junctions.filter((jn) => inDistrict(jn.x, jn.y));
  // Furniture records: [type (0 signal, 1 stop sign, 2 yield sign, 3 a stop line
  // alone), x, y, signal index, phase, mast dx*1000, dy*1000, mast length,
  // facing dx*1000, dy*1000, stop line x0, y0, x1, y1, heads]. An approach's
  // stop line rides on its first pole.
  const signalJ = [], furniture = [];
  const poleClear = (x, y) => inDistrict(x, y) && !inCarriage(x, y, 0.4 * K) && !onCrossing(x, y, 0.3 * K) &&
    !inBuilding(x, y, 0.2 * K) && !inWater(x, y);
  let barOnly = 0, oneWayIn = 0;
  for (const jn of junctions) {
    let sj = -1;
    if (jn.sig) { sj = signalJ.length; signalJ.push([ri(jn.x), ri(jn.y), Math.floor(hash01(Math.round(jn.x), Math.round(jn.y), 'cycle') * 1000)]); }
    for (const a of jn.arms) {
      const hw = Junctions.hardwareFor(jn, a, K, poleClear, (x, y) => !inBuilding(x, y, 0.6 * K));
      if (!hw) continue;
      if (a.ow === 1) oneWayIn++;
      const type = a.ctrl === Junctions.SIGNAL ? 0 : a.ctrl === Junctions.STOP ? 1 : 2;
      const bar = [ri(hw.bar.x0), ri(hw.bar.y0), ri(hw.bar.x1), ri(hw.bar.y1)];
      const face = [Math.round(hw.face[0] * 1000), Math.round(hw.face[1] * 1000)];
      if (!hw.poles.length) {
        barOnly++;
        furniture.push([3, ri((hw.bar.x0 + hw.bar.x1) / 2), ri((hw.bar.y0 + hw.bar.y1) / 2), -1, 0, 0, 0, 0, ...face, ...bar, 0]);
        continue;
      }
      hw.poles.forEach((pl, k) => furniture.push([type, ri(pl.x), ri(pl.y), sj, a.phase,
        pl.mast ? Math.round(pl.mast[0] * 1000) : 0, pl.mast ? Math.round(pl.mast[1] * 1000) : 0, pl.mast ? r1(pl.mast[2]) : 0,
        ...face, ...(k === 0 ? bar : [0, 0, 0, 0]), pl.heads]));
    }
  }
  const ft = (k) => furniture.filter((f) => f[0] === k).length;
  log(`junctions ${junctions.length}: signalled ${signalJ.length} (map ${jr.stats.signalled}), stop/yield arms ${jr.stats.mappedStops} mapped + ` +
    `${jr.stats.ruledStops} by rule; ${oneWayIn} one-way approaches; poles: ${ft(0)} signals (${furniture.filter((f) => f[0] === 0 && !f[7]).length} on posts), ` +
    `${ft(1)} stop and ${ft(2)} yield signs; ${barOnly} stop lines with no kerb for their pole`);

  // ---- Parks: Bicentennial Park's band shell, riverwalks, fountains, name signs ---------
  // pieces: [kind (0 band shell, 1 name sign, 2 grand fountain, 3 bridge tender's house, 4 lift tower), x, y, facing (radians: the way
  // its open side or its lettered face looks), half depth (along the facing),
  // half width (across it), text (into pieceText) or -1].
  // walks:  a park's promenade along the water: p, the water's edge; s, the
  // side the land lies (+1 right of p's direction on screen, -1 left).
  const setPieces = [], pieceText = [], walks = [], clearSpots = [];
  const WALK_W = 4.5 * K;
  const parks = areas.filter((a) => a.kind === 'park');
  for (const a of parks) a.bb = a.bb || G.bbox(a.ring);
  const parkOf = (x, y) => parks.find((a) => x >= a.bb[0] && x <= a.bb[2] && y >= a.bb[1] && y <= a.bb[3] && G.pointInRing(x, y, a.ring)) || null;
  const keepClear = (x, y, r) => clearSpots.some((c) => Math.hypot(c[0] - x, c[1] - y) < c[2] + r) ||
    walks.some((w) => { const p = w.p; for (let i = 0; i + 3 < p.length; i += 2) if (G.segDist(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) < WALK_W + r) return true; return false; });
  // The band shell opens onto its lawn: of the four ways its sides look, the
  // one with the most open park in front of it.
  for (const sp of setPieceRings) {
    if (sp.kind !== 'bandshell') continue;
    const o = G.minAreaRect(sp.ring);
    let best = -1, face = o.angle, depth = o.hw, width = o.hh;
    for (let k = 0; k < 4; k++) {
      const ang = o.angle + k * Math.PI / 2, fx = Math.cos(ang), fy = Math.sin(ang);
      const hd = k % 2 ? o.hh : o.hw, hw = k % 2 ? o.hw : o.hh;
      let open = 0;
      for (let d = 4; d <= 40; d += 4) for (const s of [-0.6, 0, 0.6]) {
        const px = o.cx + fx * (hd + d * K) - fy * s * hw, py = o.cy + fy * (hd + d * K) + fx * s * hw;
        if (parkOf(px, py) && !inBuilding(px, py, 0) && !inWater(px, py) && !roadNear(px, py, 0)) open++;
      }
      if (open > best) { best = open; face = ang; depth = hd; width = hw; }
    }
    setPieces.push([0, o.cx, o.cy, Math.atan2(Math.sin(face), Math.cos(face)), depth, width, -1]);
    clearSpots.push([o.cx, o.cy, Math.hypot(depth, width) + 3 * K]);
    clearSpots.push([o.cx + Math.cos(face) * (depth + 14 * K), o.cy + Math.sin(face) * (depth + 14 * K), 12 * K]);
  }
  // A mapped fountain stands where the map has it, as big as it is, in place of
  // any fountain a square was given there.
  let mappedFountains = 0;
  for (const e of els) {
    const t = e.tags;
    if (!t || t.amenity !== 'fountain' || t.drinking_water === 'yes') continue;
    let x, y, d = 9.5 * K;
    if (e.type === 'node') [x, y] = project(e.lat, e.lon);
    else {
      const ps = polygonsOf(e);
      if (!ps.length) continue;
      const ring = G.orientPositive(ps[0].outer), bb = G.bbox(ring);
      [x, y] = G.centroid(ring);
      d = Math.max(bb[2] - bb[0], bb[3] - bb[1]) * 0.9;
    }
    if (!inDistrict(x, y) || inBuilding(x, y, 0) || inWater(x, y)) continue;
    for (let i = props.length - 1; i >= 0; i--) if (props[i].k === 'fountain' && Math.hypot(props[i].x - x, props[i].y - y) < 20 * K) props.splice(i, 1);
    const s = Math.max(8 * K, Math.min(22 * K, d));
    // One 12 m or more across is a grand fountain, drawn as a set piece; a
    // smaller one is the game's own.
    if (s >= 12 * K) setPieces.push([2, x, y, 0, s / 2, s / 2, -1]);
    else props.push({ k: 'fountain', x, y, s });
    clearSpots.push([x, y, s / 2 + 3 * K]);
    mappedFountains++;
  }
  // A park on the water keeps a promenade along its edge: pavers, an iron
  // railing on the wall, lanterns and benches looking out over the water.
  for (const a of parks) {
    if (!inDistrict(...G.centroid(a.ring), 20 * K)) continue;
    for (const w of water) {
      const wb = w.bb || (w.bb = G.bbox(w.ring));
      if (wb[0] > a.bb[2] + 10 * K || wb[2] < a.bb[0] - 10 * K || wb[1] > a.bb[3] + 10 * K || wb[3] < a.bb[1] - 10 * K) continue;
      const ring = w.ring, n = ring.length / 2;
      let run = [], side = 0;
      const flush = () => {
        if (run.length >= 6 && G.lineLength(run) > 30 * K) walks.push({ p: G.simplifyLine(run, 0.3 * K), s: side, park: a.osm });
        run = [];
      };
      for (let i = 0; i < n; i++) {
        const ax = ring[i * 2], ay = ring[i * 2 + 1], bx = ring[((i + 1) % n) * 2], by = ring[((i + 1) % n) * 2 + 1];
        const len = Math.hypot(bx - ax, by - ay);
        if (len < 1) continue;
        const nx = -(by - ay) / len, ny = (bx - ax) / len, steps = Math.max(1, Math.ceil(len / (2 * K)));
        for (let s = 0; s < steps; s++) {
          const x = ax + (bx - ax) * s / steps, y = ay + (by - ay) * s / steps;
          // The land is whichever side of the edge is not water.
          const sg = inWater(x + nx * 2 * K, y + ny * 2 * K) ? -1 : 1;
          const lx = x + nx * sg * 3 * K, ly = y + ny * sg * 3 * K;
          const ok = G.pointInRing(lx, ly, a.ring) && !inWater(lx, ly) && !inBuilding(lx, ly, 0) && !roadNear(lx, ly, 0) && !onDeck(x, y);
          if (!ok) { flush(); continue; }
          if (run.length && sg !== side) flush();
          if (!run.length) side = sg;
          run.push(x, y);
        }
      }
      flush();
    }
  }
  // A named park shows its name at its gates: a low stone sign by the biggest
  // street along it, its lettered face sloped up to the sky; a long frontage
  // gets one at each end.
  const SIGN_RANK = { primary: 4, secondary: 3, tertiary: 2, unclassified: 1, residential: 1 };
  for (const a of parks) {
    if (!a.name || a.areaM2 < 600 || !inDistrict(...G.centroid(a.ring))) continue;
    const streets = roads.filter((r) => SIGN_RANK[r.cls] && !r.bridge && !(r.layer < 0) && (() => {
      const b = r.bb || (r.bb = G.bbox(r.p));
      return !(b[0] > a.bb[2] + 20 * K || b[2] < a.bb[0] - 20 * K || b[1] > a.bb[3] + 20 * K || b[3] < a.bb[1] - 20 * K);
    })());
    if (!streets.length) continue;
    const ring = a.ring, n = ring.length / 2, cand = [];
    for (let i = 0; i < n; i++) {
      const ax = ring[i * 2], ay = ring[i * 2 + 1], bx = ring[((i + 1) % n) * 2], by = ring[((i + 1) % n) * 2 + 1];
      const len = Math.hypot(bx - ax, by - ay);
      for (let s = 2 * K; s < len - 2 * K; s += 4 * K) {
        const x = ax + (bx - ax) * s / len, y = ay + (by - ay) * s / len;
        let kd = Infinity, rank = 0, tx = 0, ty = 0;
        for (const r of streets) for (let k = 0; k + 3 < r.p.length; k += 2) {
          const px = r.p[k], py = r.p[k + 1], dx = r.p[k + 2] - px, dy = r.p[k + 3] - py, l2 = dx * dx + dy * dy;
          const u = l2 > 0 ? Math.max(0, Math.min(1, ((x - px) * dx + (y - py) * dy) / l2)) : 0;
          const qx = px + dx * u, qy = py + dy * u, d = Math.hypot(qx - x, qy - y) - r.w / 2;
          if (d < kd) { kd = d; rank = SIGN_RANK[r.cls]; tx = qx; ty = qy; }
        }
        if (kd > 14 * K) continue;
        cand.push({ x, y, ang: Math.atan2(ty - y, tx - x), score: rank * 100 - kd / K });
      }
    }
    cand.sort((p, q) => q.score - p.score || p.x - q.x || p.y - q.y);
    const placed = [];
    for (const c of cand) {
      if (placed.length >= 2) break;
      if (placed.length && (c.score < placed[0].score - 150 || placed.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < 120 * K))) continue;
      const ix = c.x - Math.cos(c.ang) * 4 * K, iy = c.y - Math.sin(c.ang) * 4 * K;
      if (!G.pointInRing(ix, iy, a.ring) || inBuilding(ix, iy, 2 * K) || inWater(ix, iy) || roadNear(ix, iy, 1.5 * K) || keepClear(ix, iy, 3 * K)) continue;
      placed.push({ x: ix, y: iy, ang: c.ang, score: c.score });
    }
    if (!placed.length) continue;
    const ti = pieceText.length;
    pieceText.push(a.name);
    for (const p of placed) { setPieces.push([1, p.x, p.y, p.ang, 0.9 * K, 3.4 * K, ti]); clearSpots.push([p.x, p.y, 5 * K]); }
  }
  log(`parks ${parks.length}: ${setPieces.filter((q) => q[0] === 0).length} band shell, ${setPieces.filter((q) => q[0] === 1).length} name signs ` +
    `(${pieceText.length} parks), ${walks.length} riverwalks (${Math.round(walks.reduce((m, w) => m + G.lineLength(w.p), 0) / K)} m), ${mappedFountains} mapped fountains`);

  // ---- Movable bridges: a tender's house by each bascule, towers over each lift ---------
  // pieces kind 3: the bridge tender's house, on the bank beside one end of a
  // bascule, just off its deck; kind 4: a lift span's tower, astride the
  // track at each end of the span.
  let tenders = 0, liftTowers = 0;
  for (const d of decks) {
    if (!d.movable || !d.p || d.p.length < 4) continue;
    const n = d.p.length, ax = d.p[0], ay = d.p[1], bx = d.p[n - 2], by = d.p[n - 1], L = Math.hypot(bx - ax, by - ay);
    if (L < 10 * K) continue;
    const tx = (bx - ax) / L, ty = (by - ay) / L, nx = -ty, ny = tx;
    if (d.movable === 'lift') {
      for (const [ex, ey] of [[ax, ay], [bx, by]]) { setPieces.push([4, ex, ey, Math.atan2(ty, tx), 2.6 * K, d.half + 1.2 * K, -1]); liftTowers++; }
      continue;
    }
    let placed = false;
    for (const [ex, ey, back, sg] of [[ax, ay, -1, 1], [ax, ay, -1, -1], [bx, by, 1, 1], [bx, by, 1, -1]]) {
      for (let st = 0; st < 8 && !placed; st++) {
        const x = ex + tx * back * (2 + st * 2) * K + nx * sg * (d.half + 3.2 * K), y = ey + ty * back * (2 + st * 2) * K + ny * sg * (d.half + 3.2 * K);
        if (!inDistrict(x, y) || inWater(x, y) || inBuilding(x, y, 3 * K) || roadNear(x, y, 1.5 * K) || keepClear(x, y, 2 * K)) continue;
        setPieces.push([3, x, y, Math.atan2(-ny * sg, -nx * sg), 2.2 * K, 2.2 * K, -1]);
        clearSpots.push([x, y, 4 * K]);
        tenders++; placed = true;
      }
      if (placed) break;
    }
  }
  log(`movable bridges: ${decks.filter((d) => d.movable).length} spans, ${tenders} tender houses, ${liftTowers} lift towers`);

  // ---- Street lamps ---------------------------------------------------------------
  // A column at the kerb at the corners of the junctions and down each block
  // between them -- never in a carriageway (a driveway's or an alley's mouth
  // included), on a crossing, inside a junction box, or hard by a signal or
  // a sign. The map's own lamps go in first. Downtown wears twin-lantern
  // posts; the neighbourhoods cobra heads reaching over the street.
  const JG = 40 * K, jgrid = new Map();
  for (const jn of junctions) { const k = Math.floor(jn.x / JG) + ',' + Math.floor(jn.y / JG); (jgrid.get(k) || jgrid.set(k, []).get(k)).push(jn); }
  const inJunction = (x, y, pad) => {
    const ci = Math.floor(x / JG), cj = Math.floor(y / JG);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) for (const jn of jgrid.get(i + ',' + j) || []) {
      const reach = Math.max(...jn.arms.map((a) => a.box)) + pad;
      if (Math.hypot(x - jn.x, y - jn.y) < reach) return true;
    }
    return false;
  };
  const LG = 20 * K, lgrid = new Map(), lamps = [];
  const nearLamp = (x, y, d) => {
    const ci = Math.floor(x / LG), cj = Math.floor(y / LG);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) for (const q of lgrid.get(i + ',' + j) || []) if (Math.hypot(q.x - x, q.y - y) < d) return true;
    return false;
  };
  const nearHardware = (x, y, d) => furniture.some((f) => f[0] !== 3 && Math.abs(f[1] - x) < d && Math.abs(f[2] - y) < d);
  const downtown = (x, y) => contextAt(x, y) === 'commercial';
  const tryLamp = (x, y, toward, corner, style) => {
    if (!inDistrict(x, y) || inBuilding(x, y, 0.6 * K) || inWater(x, y) || onDeck(x, y)) return false;
    if (inCarriage(x, y, 0.35 * K) || onCrossing(x, y, 2 * K) || (!corner && inJunction(x, y, 4 * K))) return false;
    if (nearLamp(x, y, 9 * K) || nearHardware(x, y, 2.5 * K)) return false;
    const q = { k: 'lamp', x, y, a: toward, t: style !== undefined ? style : downtown(x, y) ? 1 : 0 };
    lamps.push(q); props.push(q);
    const key = Math.floor(x / LG) + ',' + Math.floor(y / LG);
    (lgrid.get(key) || lgrid.set(key, []).get(key)).push(q);
    return true;
  };
  // The bearing from a point to the nearest street's centre line.
  const towardStreet = (x, y) => {
    let best = Infinity, ang = 0;
    for (const r of roadsAt(x, y)) {
      if (!CAR_ROADS.has(r.cls)) continue;
      for (let i = 0; i + 3 < r.p.length; i += 2) {
        const ax = r.p[i], ay = r.p[i + 1], dx = r.p[i + 2] - ax, dy = r.p[i + 3] - ay, l2 = dx * dx + dy * dy;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
        const px = ax + dx * t, py = ay + dy * t, d = Math.hypot(px - x, py - y);
        if (d < best) { best = d; ang = Math.atan2(py - y, px - x); }
      }
    }
    return ang;
  };
  let mappedLamps = 0, cornerLamps = 0;
  for (const e of els) {
    if (e.type !== 'node' || !e.tags || e.tags.highway !== 'street_lamp') continue;
    const q = project(e.lat, e.lon);
    if (tryLamp(q[0], q[1], towardStreet(q[0], q[1]), true)) mappedLamps++;
  }
  // The riverwalks: a lantern at the wall, and between each two a bench at the
  // promenade's inner edge, looking out over the water.
  let walkLamps = 0, walkBenches = 0;
  for (const w of walks) {
    const p = w.p;
    let next = 6 * K, acc = 0, flip = 0;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const ax = p[i], ay = p[i + 1], bx = p[i + 2], by = p[i + 3], len = Math.hypot(bx - ax, by - ay);
      if (len < 1) continue;
      const tx = (bx - ax) / len, ty = (by - ay) / len, nx = -ty * w.s, ny = tx * w.s;
      while (next <= acc + len) {
        const u = next - acc, x = ax + tx * u, y = ay + ty * u;
        if (flip++ % 2 === 0) {
          if (tryLamp(x + nx * 1.2 * K, y + ny * 1.2 * K, Math.atan2(-ny, -nx), true, 1)) walkLamps++;
        } else {
          const qx = x + nx * (WALK_W - 0.9 * K), qy = y + ny * (WALK_W - 0.9 * K);
          if (!inBuilding(qx, qy, 1 * K) && !roadNear(qx, qy, 1 * K) && !keepClear(qx, qy, -WALK_W + 0.5 * K)) {
            props.push({ k: 'bench', x: qx, y: qy, a: Math.atan2(ty, tx) - Math.PI / 2 }); walkBenches++;
          }
        }
        next += 11 * K;
      }
      acc += len;
    }
  }
  // Corners: where two arms of a junction meet, a lamp set back from both kerbs.
  for (const jn of junctions) {
    if (Math.max(...jn.arms.map((a) => a.rank)) < 2) continue;
    const n = jn.arms.length;
    for (let i = 0; i < n; i++) {
      if ((i + Math.round(jn.x)) % 2) continue;
      const a = jn.arms[i], b = jn.arms[(i + 1) % n];
      let turn = Math.atan2(b.dy, b.dx) - Math.atan2(a.dy, a.dx);
      while (turn <= 0) turn += 2 * Math.PI;
      if (turn < 0.7 || turn > 2.9) continue;
      // Each kerb line, pushed out toward the other arm, and where they meet.
      const na = [-a.dy, a.dx], nb = [b.dy, -b.dx], oa = a.w / 2 + 1.1 * K, ob = b.w / 2 + 1.1 * K;
      const pax = jn.x + na[0] * oa, pay = jn.y + na[1] * oa, pbx = jn.x + nb[0] * ob, pby = jn.y + nb[1] * ob;
      const den = a.dx * b.dy - a.dy * b.dx;
      if (Math.abs(den) < 0.2) continue;
      const t = ((pbx - pax) * b.dy - (pby - pay) * b.dx) / den, x = pax + a.dx * t, y = pay + a.dy * t;
      if (t < 0 || Math.hypot(x - jn.x, y - jn.y) > 30 * K) continue;
      if (tryLamp(x, y, Math.atan2(jn.y - y, jn.x - x), true)) cornerLamps++;
    }
  }
  // Down each block, both sides in turn.
  let lampCount = 0;
  for (const r of roads) {
    if (!['primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'link'].includes(r.cls) || r.bridge || r.layer < 0) continue;
    let carry = hash01(r.osm, 'lamp') * 20 * K, sideFlip = 0;
    for (let i = 0; i + 3 < r.p.length; i += 2) {
      const ax = r.p[i], ay = r.p[i + 1], bx = r.p[i + 2], by = r.p[i + 3], len = Math.hypot(bx - ax, by - ay);
      if (len < 1) continue;
      const nx = -(by - ay) / len, ny = (bx - ax) / len;
      for (let s = carry; s < len;) {
        const mx = ax + (bx - ax) * s / len, my = ay + (by - ay) * s / len, spacing = (downtown(mx, my) ? 24 : 34) * K;
        const side = (sideFlip++ % 2) ? 1 : -1, off = r.w / 2 + 0.9 * K;
        const x = mx + nx * off * side, y = my + ny * off * side;
        if (tryLamp(x, y, Math.atan2(my - y, mx - x), false)) lampCount++;
        s += spacing;
        carry = s - len;
      }
      if (carry < 0) carry = 0;
    }
  }
  log(`lamps ${lamps.length}: ${mappedLamps} mapped, ${walkLamps} on the riverwalks (and ${walkBenches} benches), ${cornerLamps} at corners, ` +
    `${lampCount} down the blocks (${lamps.filter((q) => q.t === 1).length} lantern posts)`);
  // Trees in the parks.
  for (const a of areas) {
    if (!['park', 'school', 'cemetery', 'grass'].includes(a.kind) || a.areaM2 < 150) continue;
    const bb = G.bbox(a.ring), step = (a.kind === 'park' ? 105 : 150) * Math.max(1, SK * 0.75);
    for (let x = bb[0] + step / 2; x < bb[2]; x += step)
      for (let y = bb[1] + step / 2; y < bb[3]; y += step) {
        const jx = x + (hash01(a.osm, 't', x, y) - 0.5) * step * 0.8, jy = y + (hash01(a.osm, 't', y, x) - 0.5) * step * 0.8;
        if (hash01(a.osm, 'keep', x, y) > (a.kind === 'park' ? 0.55 : 0.3)) continue;
        if (!inDistrict(jx, jy) || !G.pointInRing(jx, jy, a.ring) || !fits(jx, jy, 34 * Math.max(1, SK * 0.6)) || roadNear(jx, jy, 2 * K) ||
          keepClear(jx, jy, 2 * K)) continue;
        props.push({ k: 'tree', x: jx, y: jy });
      }
  }
  // The fence posts become small solid pieces.
  const fenceSolids = [];
  for (const p of props) if (p.k === 'fence') {
    const c = Math.abs(Math.cos(p.a)), s = Math.abs(Math.sin(p.a));
    const w = Math.max(3, c * p.l + s * 3), h = Math.max(3, s * p.l + c * 3);
    fenceSolids.push({ x: p.x, y: p.y, w, h, k: 'f' });
  }
  log(`props ${props.length} (cars ${props.filter((p) => p.k === 'car').length}, lamps ${props.filter((p) => p.k === 'lamp').length}, trees ${props.filter((p) => p.k === 'tree').length}, fence runs ${fenceSolids.length}); lots ${JSON.stringify(lotStats)}`);

  // ---- Landmark fronts: the wall that faces the busiest street ----------------------------
  const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'link']);
  const roadDist = (x, y, set) => {
    let best = Infinity;
    for (const r of roads) {
      if (set && !set.has(r.cls)) continue;
      for (let i = 0; i + 3 < r.p.length; i += 2) {
        const d = G.segDist(x, y, r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3]) - r.w / 2;
        if (d < best) best = d;
      }
    }
    return best;
  };
  for (const b of buildings) {
    if (!b.hero) continue;
    const r = b.ring, n = r.length / 2;
    let best = -1, bs = -Infinity;
    for (let k = 0; k < n; k++) {
      const ax = r[k * 2], ay = r[k * 2 + 1], bx = r[((k + 1) % n) * 2], by = r[((k + 1) % n) * 2 + 1];
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 4 * K) continue;
      const nx = (by - ay) / len, ny = -(bx - ax) / len;
      const d = roadDist((ax + bx) / 2 + nx * 6 * K, (ay + by) / 2 + ny * 6 * K, MAJOR);
      const score = len / (1 + Math.max(0, d) / K);
      if (score > bs) { bs = score; best = k; }
    }
    b.front = best;
  }

  // ---- Businesses, churches and the shapes that go with them -------------------------
  // Every business the map names gets its off-brand version (tools/city/brands):
  // a point inside a building or beside it, an area over a lot, or a building
  // tagged as one. The asset keeps only the off-brand names.
  const streetRoads = roads.filter((r) => !['footway', 'path', 'cycleway', 'steps', 'track', 'sidewalk', 'crossing', 'pedestrian'].includes(r.cls));
  const nearRoads = (bb, pad) => streetRoads.filter((r) => {
    const rb = r.bb || (r.bb = G.bbox(r.p));
    return !(rb[0] > bb[2] + pad || rb[2] < bb[0] - pad || rb[1] > bb[3] + pad || rb[3] < bb[1] - pad);
  });
  const ringDist = (b, x, y) => {
    if (G.pointInRing(x, y, b.ring)) return 0;
    let d = Infinity;
    const r = b.ring, n = r.length / 2;
    for (let k = 0; k < n; k++) d = Math.min(d, G.segDist(x, y, r[k * 2], r[k * 2 + 1], r[((k + 1) % n) * 2], r[((k + 1) % n) * 2 + 1]));
    return d;
  };
  const byOsm = new Map(buildings.map((b) => [b.osm, b]));
  const give = (b, ob) => {
    if (!b || !ob) return;
    b.biz = b.biz || [];
    if (!b.biz.some((x) => x.name === ob.name)) b.biz.push(ob);
  };
  const fuelSpots = [];
  for (const e of els) {
    const t = e.tags;
    if (!t) continue;
    const ob = Brands.offBrand(t, e.type[0] + e.id);
    if (!ob) continue;
    if (e.type === 'node') {
      const q = project(e.lat, e.lon);
      if (ob.kind === 'fuel') fuelSpots.push({ x: q[0], y: q[1], ob });
      // The building it stands in; or, beside it, the nearest that is not a
      // house (a filling station's point is usually out on its forecourt).
      let best = null, bd = 25 * K;
      for (const b of buildings) {
        if (q[0] < b.bb[0] - bd || q[0] > b.bb[2] + bd || q[1] < b.bb[1] - bd || q[1] > b.bb[3] + bd) continue;
        const d = ringDist(b, q[0], q[1]);
        if (d > 0 && (b.style === 'residential' || HOUSE.has(b.tags.building))) continue;
        if (d < bd || (d === 0 && best && b.areaM2 < best.areaM2)) { bd = d; best = b; }
      }
      give(best, ob);
    } else if (t.building && t.building !== 'no') give(byOsm.get(e.type[0] + e.id), ob);
    else for (const poly of polygonsOf(e)) {
      const ring = G.orientPositive(poly.outer), c = G.centroid(ring);
      if (ob.kind === 'fuel') fuelSpots.push({ x: c[0], y: c[1], ob });
      const bb = G.bbox(ring);
      for (const b of buildings) {
        if (b.cx < bb[0] || b.cx > bb[2] || b.cy < bb[1] || b.cy > bb[3]) continue;
        if (G.pointInRing(b.cx, b.cy, ring)) give(b, ob);
      }
    }
  }
  // A filling station: its canopies get its brand and pumps under them, and
  // the small shop beside them its sign.
  for (const f of fuelSpots) for (const b of buildings) {
    if (Math.hypot(b.cx - f.x, b.cy - f.y) > 40 * K) continue;
    if (b.canopy) { give(b, f.ob); b.pumps = true; }
    else if (b.areaM2 < 450 && !b.biz && b.style !== 'residential' && !HOUSE.has(b.tags.building)) give(b, f.ob);
  }
  // Places of worship, before anything is invented for an empty storefront.
  const worship = [];
  for (const e of els) if (e.type === 'node' && e.tags && e.tags.amenity === 'place_of_worship') { const q = project(e.lat, e.lon); worship.push(q); }
  for (const b of buildings) {
    const t = b.tags;
    if (!b.hero && (t.amenity === 'place_of_worship' || HISTORIC_B.has(t.building) || worship.some((q) => G.pointInRing(q[0], q[1], b.ring))) && b.areaM2 > 120) b.shape = 'steeple';
  }
  // A filling station with no canopy on the map gets one over its forecourt,
  // where its point is, when that ground is clear of buildings and streets.
  let synth = 0;
  for (const f of fuelSpots) {
    if (buildings.some((b) => b.canopy && Math.hypot(b.cx - f.x, b.cy - f.y) < 40 * K)) continue;
    const rs = nearRoads([f.x - 40 * K, f.y - 40 * K, f.x + 40 * K, f.y + 40 * K], 0);
    let ang = 0, bestD = Infinity;
    for (const r of rs) for (let i = 0; i + 3 < r.p.length; i += 2) {
      const d = G.segDist(f.x, f.y, r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3]);
      if (d < bestD) { bestD = d; ang = Math.atan2(r.p[i + 3] - r.p[i + 1], r.p[i + 2] - r.p[i]); }
    }
    const hw = 10 * K, hh = 4.5 * K, c = Math.cos(ang), s = Math.sin(ang);
    let placed = null;
    for (const shift of [0, 4, 8, 12, -4]) {
      // Away from the street when the first spot is not clear.
      const nx = -s, ny = c, sideSign = rs.length ? Math.sign(((f.x - rs[0].p[0]) * nx + (f.y - rs[0].p[1]) * ny) || 1) : 1;
      const cx = f.x + nx * shift * K * sideSign, cy = f.y + ny * shift * K * sideSign;
      const ring = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].flatMap(([u, v]) => [cx + u * c - v * s, cy + u * s + v * c]);
      const pts = [];
      for (let k = 0; k < 8; k += 2) pts.push([ring[k], ring[k + 1]]);
      pts.push([cx, cy]);
      const hitsBuilding = buildings.some((b) => pts.some(([x, y]) => x >= b.bb[0] && x <= b.bb[2] && y >= b.bb[1] && y <= b.bb[3] && G.pointInRing(x, y, b.ring)) ||
        (b.bb[0] < Math.max(...pts.map((q) => q[0])) && b.bb[2] > Math.min(...pts.map((q) => q[0])) && b.bb[1] < Math.max(...pts.map((q) => q[1])) && b.bb[3] > Math.min(...pts.map((q) => q[1])) &&
          (() => { for (let k = 0; k < b.ring.length; k += 2) if (G.pointInRing(b.ring[k], b.ring[k + 1], ring)) return true; return false; })()));
      const hitsStreet = rs.some((r) => pts.some(([x, y]) => { for (let i = 0; i + 3 < r.p.length; i += 2) if (G.segDist(x, y, r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3]) < r.w / 2 + 1.2 * K) return true; return false; }));
      if (!hitsBuilding && !hitsStreet) { placed = { ring: G.orientPositive(ring), cx, cy }; break; }
    }
    if (!placed) continue;
    const b = { osm: 'zfuel' + synth++, ring: placed.ring, inner: [], areaM2: 4 * hw * hh / (K * K), tags: { building: 'roof' }, name: '',
      cx: placed.cx, cy: placed.cy, bb: G.bbox(placed.ring), obb: G.minAreaRect(placed.ring), fill: 1, convex: true,
      style: 'industrial', storeys: 1, canopy: true, roof: 'canopy', rise: 17 * SK, pumps: true, synthetic: true };
    give(b, f.ob);
    buildings.push(b);
  }
  // Storefronts the map says nothing about: a commercial building on a street
  // gets an invented business, three in five of them.
  const INVENT = [['restaurant', .18], ['bar', .11], ['shop', .17], ['beauty', .1], ['convenience', .07], ['office', .1],
    ['clothes', .06], ['cafe', .05], ['liquor', .04], ['phone', .03], ['bakery', .03], ['law', .03], ['insurance', .03]];
  let invented = 0;
  for (const b of buildings) {
    if (b.biz || b.hero || b.canopy || b.shape === 'steeple' || HISTORIC_B.has(b.tags.building)) continue;
    // Nor is anything invented inside a public park (Bicentennial Park's theatre).
    if (parkOf(b.cx, b.cy)) continue;
    if (!(b.style === 'downtown_midrise' || b.style === 'historic_brick') || b.areaM2 < 60 || b.areaM2 > 3000 || b.storeys > 5) continue;
    if (hash01(b.osm, 'invent') > 0.62) continue;
    const pad = 12 * K, rs = nearRoads(b.bb, pad);
    let onStreet = false;
    for (const r of rs) { for (let i = 0; i + 3 < r.p.length && !onStreet; i += 2) {
      const r0 = b.ring, n = r0.length / 2;
      for (let k = 0; k < n && !onStreet; k++) if (G.segDist(r0[k * 2], r0[k * 2 + 1], r.p[i], r.p[i + 1], r.p[i + 2], r.p[i + 3]) - r.w / 2 < pad) onStreet = true;
    } if (onStreet) break; }
    if (!onStreet) continue;
    let u = hash01(b.osm, 'kind'), kind = 'shop';
    for (const [k, w] of INVENT) { if (u < w) { kind = k; break; } u -= w; }
    give(b, Brands.inventBusiness(kind, b.osm)); invented++;
  }
  // A church carries a steeple; a multi-storey car park is a deck; a big shed
  // is roofed in sawtooth lights.
  for (const b of buildings) {
    const t = b.tags;
    if (b.hero || b.shape) continue;
    if ((t.building === 'parking' || t.parking === 'multi-storey' || (t.amenity === 'parking' && t.building)) && b.roof === 'flat') b.shape = 'deck';
    else if (b.style === 'industrial' && b.roof === 'flat' && b.areaM2 > 1500) b.shape = 'sawtooth';
  }
  // A business or a church faces its street: the long side nearest a road.
  for (const b of buildings) {
    if (b.hero || !(b.biz || b.shape === 'steeple')) continue;
    const r = b.ring, n = r.length / 2, rs = nearRoads(b.bb, 40 * K);
    let best = -1, bs = -Infinity;
    for (let k = 0; k < n; k++) {
      const ax = r[k * 2], ay = r[k * 2 + 1], bx = r[((k + 1) % n) * 2], by = r[((k + 1) % n) * 2 + 1];
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 3 * K) continue;
      const nx = (by - ay) / len, ny = -(bx - ax) / len, mx = (ax + bx) / 2 + nx * 4 * K, my = (ay + by) / 2 + ny * 4 * K;
      let d = Infinity;
      for (const q of rs) for (let i = 0; i + 3 < q.p.length; i += 2) d = Math.min(d, G.segDist(mx, my, q.p[i], q.p[i + 1], q.p[i + 2], q.p[i + 3]) - q.w / 2);
      const score = len / (1 + Math.max(0, d) / K);
      if (score > bs) { bs = score; best = k; }
    }
    b.front = best;
  }
  for (const b of buildings) {
    const z = b.biz && b.biz[0];
    if (!z || b.hero || (z.kind !== 'fuel' && z.kind !== 'fast_food')) continue;
    const kin = buildings.filter((x) => x.biz && x.biz[0].name === z.name && Math.hypot(x.cx - b.cx, x.cy - b.cy) < 60 * K);
    const shop = kin.filter((x) => !x.canopy).sort((a, c) => c.areaM2 - a.areaM2)[0] || kin.sort((a, c) => c.areaM2 - a.areaM2)[0];
    if (shop === b) b.pole = true;
  }
  log(`businesses ${buildings.filter((b) => b.biz).length} (${buildings.filter((b) => b.biz && b.biz.some((x) => x.chain)).length} chains, ${invented} invented), ` +
    `steeples ${buildings.filter((b) => b.shape === 'steeple').length}, decks ${buildings.filter((b) => b.shape === 'deck').length}, ` +
    `sawtooth ${buildings.filter((b) => b.shape === 'sawtooth').length}, pumps ${buildings.filter((b) => b.pumps).length} (${synth} new canopies), ` +
    `pole signs ${buildings.filter((b) => b.pole).length}, hip roofs ${buildings.filter((b) => b.roof === 'hip').length}`);

  // ---- Spawn: the street in front of the Rialto -------------------------------------
  const allSolids = pieces.concat(waterSolids, fenceSolids);
  const solidAt = (x, y, pad) => allSolids.some((q) => Math.abs(x - q.x) < q.w / 2 + pad && Math.abs(y - q.y) < q.h / 2 + pad);
  let sp = project(SPAWN.lat, SPAWN.lon);
  let spawn = null;
  const rialto = buildings.find((b) => b.hero && b.hero.id === 'rialto');
  // Asked for "near the Rialto": stand in the street its marquee faces.
  if (rialto && rialto.front >= 0) {
    const r = rialto.ring, n = r.length / 2, k = rialto.front;
    const ax = r[k * 2], ay = r[k * 2 + 1], bx = r[((k + 1) % n) * 2], by = r[((k + 1) % n) * 2 + 1];
    const len = Math.hypot(bx - ax, by - ay), nx = (by - ay) / len, ny = -(bx - ax) / len;
    sp = [(ax + bx) / 2 + nx * 9 * K, (ay + by) / 2 + ny * 9 * K];
  }
  for (let rad = 0; rad <= 900 * SK && !spawn; rad += 10) {
    for (let k = 0; k < Math.max(1, Math.round(rad / 8)); k++) {
      const ang = k / Math.max(1, Math.round(rad / 8)) * Math.PI * 2;
      const x = sp[0] + Math.cos(ang) * rad, y = sp[1] + Math.sin(ang) * rad;
      if (solidAt(x, y, 40) || inWater(x, y) || !roadNear(x, y, 12 * K)) continue;
      spawn = { x, y }; break;
    }
  }
  if (!spawn) spawn = { x: sp[0], y: sp[1] };
  spawn.aim = rialto ? Math.atan2(rialto.cy - spawn.y, rialto.cx - spawn.x) : -Math.PI / 2;
  const asked = project(SPAWN.lat, SPAWN.lon);
  log(`spawn ${Math.round(spawn.x)},${Math.round(spawn.y)} (asked ${Math.round(asked[0])},${Math.round(asked[1])}; front of the marquee ${Math.round(sp[0])},${Math.round(sp[1])}) near ${SPAWN.name}`);

  // ---- Encode ----------------------------------------------------------------------
  const outBuildings = buildings.map((b) => {
    const o = { p: intArr(b.ring), h: b.rise, lv: b.storeys, s: S[b.style] };
    if (!b.convex) o.cc = 1;
    if (b.roof !== 'flat') o.rf = b.roof === 'gable' ? 1 : b.roof === 'hip' ? 3 : 2;
    if (b.roof === 'gable' || b.roof === 'hip') o.ax = r1(b.obb.angle * 100) / 100;
    if (b.biz) {
      // The business on its sign: kind, off-brand name, board, accent, letters.
      const z = b.biz[0];
      o.bz = [Brands.KINDS.indexOf(z.kind), z.name, z.pal.m, z.pal.a, z.pal.t];
      if (z.invented) o.bi = 1;
      if (b.front >= 0 && !b.hero) o.fe = b.front;
    }
    if (b.shape) { o.ft = b.shape; if (b.shape === 'steeple' && b.front >= 0) o.fe = b.front; }
    if (b.pumps) o.pp = 1;
    if (b.pole) o.pl = 1;
    if (GOTHIC.test(b.name)) o.gt = 1;
    if (b.hero) {
      o.isHero = true; o.hero = b.hero.id;
      // A landmark of several buildings carries its feature on the biggest.
      const group = buildings.filter((x) => x.hero && x.hero.id === b.hero.id && x.hero.feature === b.hero.feature);
      const lead = b.hero.id === 'harrahs' && buildings.some((x) => x.heroTower) ? buildings.find((x) => x.heroTower) :
        group.reduce((m, x) => (x.areaM2 > m.areaM2 ? x : m), group[0]);
      if (b.hero.feature && lead === b) o.ft = b.hero.feature;
      if (b.hero.sign && o.ft) o.sg = b.hero.sign;
      o.ac = b.hero.accent;
      if (b.front >= 0) o.fe = b.front;
    }
    if (b.name) o.n = b.name;
    o.o = [ri(b.obb.cx), ri(b.obb.cy), r1(b.obb.hw), r1(b.obb.hh), Math.round(b.obb.angle * 1000) / 1000];
    return o;
  });
  const outRoads = roads.map((r) => {
    const o = { c: RC[r.cls], w: r1(r.w), p: intArr(r.p) };
    if (r.bridge) o.br = 1;
    if (r.layer) o.ly = r.layer;
    if (r.ow) o.ow = r.ow;
    return o;
  });
  const outRails = rails.map((r) => {
    const o = { k: r.kind === 'abandoned' ? 1 : 0, p: intArr(r.p) };
    if (r.bridge) o.br = 1;
    if (r.service) o.sv = 1;
    return o;
  });
  const outWater = water.map((w) => {
    const o = { p: intArr(w.ring) };
    if (w.inner.length) o.i = w.inner.map(intArr);
    return o;
  });
  const outDecks = decks.map((d) => {
    if (d.ring) return { k: 3, p: intArr(d.ring) };
    const o = { k: d.kind === 'road' ? 0 : d.kind === 'rail' ? 1 : 2, w: r1(d.half * 2), p: intArr(d.p) };
    if (d.movable) o.mv = d.movable === 'lift' ? 2 : 1;
    return o;
  });
  const outAreas = areas.filter((a) => a.kind).map((a) => {
    const o = { k: AK[a.kind], p: intArr(a.ring) };
    if (a.treatment) o.t = ['plain', 'fenced', 'plaza', 'alley'].indexOf(a.treatment);
    if (a.tags.sport) o.sp = a.tags.sport;
    // Lots, fields and squares carry their orientation for stall lines,
    // diamonds and paving joints.
    if (['parking', 'pitch', 'stadium', 'plaza', 'platform'].includes(a.kind)) {
      const m = G.minAreaRect(a.ring);
      o.o = [ri(m.cx), ri(m.cy), r1(m.hw), r1(m.hh), Math.round(m.angle * 1000) / 1000];
    }
    return o;
  });
  // Paint order: big land uses first, details last.
  const order = ['residential', 'commercial', 'industrial', 'railway', 'brownfield', 'cemetery', 'school', 'grass', 'park',
    'stadium', 'pitch', 'playground', 'parking', 'plaza', 'platform'];
  outAreas.sort((a, b) => order.indexOf(AREA_KINDS[a.k]) - order.indexOf(AREA_KINDS[b.k]));
  const PROP_KINDS = ['car', 'lamp', 'tree', 'dumpster', 'bench', 'planter', 'fence', 'fountain'];
  const outProps = props.map((p) => {
    const o = { k: PROP_KINDS.indexOf(p.k), x: ri(p.x), y: ri(p.y) };
    if (p.a !== undefined) o.a = Math.round(p.a * 1000) / 1000;
    if (p.l !== undefined) o.l = r1(p.l);
    if (p.t !== undefined) o.t = p.t;
    if (p.s !== undefined) o.s = ri(p.s);
    return o;
  });
  const outSolids = allSolids.map((q) => {
    const o = [ri(q.x * 10) / 10, ri(q.y * 10) / 10, ri(q.w * 10) / 10, ri(q.h * 10) / 10, q.k === 'b' ? 0 : q.k === 'w' ? 1 : 2];
    if (q.k === 'b') o.push(q.b);
    return o;
  });

  // ---- Spatial grid, one cell per game chunk ------------------------------------------
  const cols = CX1 - CX0 + 1, rows = CY1 - CY0 + 1;
  const cells = Array.from({ length: cols * rows }, () => ({ b: [], s: [], r: [], a: [], w: [], d: [], l: [], p: [], f: [], k: [], q: [] }));
  const putBox = (list, id, b, pad = 0) => {
    const c0 = Math.max(CX0, Math.floor((b[0] - pad) / CHUNK)), c1 = Math.min(CX1, Math.floor((b[2] + pad) / CHUNK));
    const r0 = Math.max(CY0, Math.floor((b[1] - pad) / CHUNK)), r1_ = Math.min(CY1, Math.floor((b[3] + pad) / CHUNK));
    for (let cy = r0; cy <= r1_; cy++) for (let cx = c0; cx <= c1; cx++) cells[(cy - CY0) * cols + (cx - CX0)][list].push(id);
  };
  const putPoint = (list, id, x, y) => {
    const cx = Math.floor(x / CHUNK), cy = Math.floor(y / CHUNK);
    if (cx < CX0 || cx > CX1 || cy < CY0 || cy > CY1) return false;
    cells[(cy - CY0) * cols + (cx - CX0)][list].push(id); return true;
  };
  // A piece past the grid (a building straddling the box's edge) belongs to
  // no chunk, so nothing would ever stream it in: it is not kept at all.
  const inGrid = (x, y) => { const cx = Math.floor(x / CHUNK), cy = Math.floor(y / CHUNK); return cx >= CX0 && cx <= CX1 && cy >= CY0 && cy <= CY1; };
  outBuildings.forEach((b, i) => putBox('b', i, G.bbox(b.p)));
  let droppedSolids = 0;
  for (let i = outSolids.length - 1; i >= 0; i--) if (!inGrid(outSolids[i][0], outSolids[i][1])) { outSolids.splice(i, 1); droppedSolids++; }
  outSolids.forEach((q, i) => putPoint('s', i, q[0], q[1]));
  outRoads.forEach((r, i) => putBox('r', i, G.bbox(r.p), r.w / 2 + 3 * K));
  outAreas.forEach((a, i) => putBox('a', i, G.bbox(a.p)));
  outWater.forEach((w, i) => putBox('w', i, G.bbox(w.p), 2 * K));
  outDecks.forEach((d, i) => putBox('d', i, G.bbox(d.p), (d.w || 0) / 2 + 2 * K));
  outRails.forEach((r, i) => putBox('l', i, G.bbox(r.p), 4 * K));
  let droppedProps = 0;
  for (let i = outProps.length - 1; i >= 0; i--) if (!inGrid(outProps[i].x, outProps[i].y)) { outProps.splice(i, 1); droppedProps++; }
  outProps.forEach((p, i) => putPoint('p', i, p.x, p.y));
  for (let i = furniture.length - 1; i >= 0; i--) if (!inGrid(furniture[i][1], furniture[i][2])) furniture.splice(i, 1);
  furniture.forEach((f, i) => putPoint('f', i, f[1], f[2]));
  for (let i = setPieces.length - 1; i >= 0; i--) if (!inGrid(setPieces[i][1], setPieces[i][2])) setPieces.splice(i, 1);
  const outPieces = setPieces.map((q) => [q[0], ri(q[1]), ri(q[2]), Math.round(q[3] * 1000) / 1000, r1(q[4]), r1(q[5]), q[6]]);
  outPieces.forEach((q, i) => putPoint('k', i, q[1], q[2]));
  const outWalks = walks.map((w) => ({ p: intArr(w.p), s: w.s }));
  outWalks.forEach((w, i) => putBox('q', i, G.bbox(w.p), WALK_W + 2 * K));
  const outCells = cells.map((c) => {
    const o = {};
    for (const k of Object.keys(c)) if (c[k].length) o[k] = c[k];
    return o;
  });

  const asset = {
    format: 'stick-city/city-district', version: 1, id: 'joliet-downtown', name: 'Downtown Joliet, IL',
    bizKinds: Brands.KINDS,
    attribution: 'Map data (c) OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)',
    source: { bbox: BBOX, center: CENTER, fetched: osm.fetched || null, elements: osm.elements.length },
    units: { pixelsPerMeter: PIXELS_PER_METER, worldScale: WORLD_SCALE, unitsPerRealMeter: K, rotate90ccw: ROTATE_90_CCW,
      detailScale: SK },
    chunk: CHUNK, bounds: [ri(DX0), ri(DY0), ri(DX1), ri(DY1)],
    grid: { cx0: CX0, cy0: CY0, cols, rows },
    spawn: { x: ri(spawn.x), y: ri(spawn.y), aim: Math.round(spawn.aim * 1000) / 1000, name: SPAWN.name },
    styles: STYLES, roadClasses: ROAD_CLASSES, areaKinds: AREA_KINDS, propKinds: PROP_KINDS, heroes: HERO_IDS,
    buildings: outBuildings, roads: outRoads, rails: outRails, water: outWater, decks: outDecks, areas: outAreas,
    props: outProps, solids: outSolids, cells: outCells,
    // Street furniture: [type (0 signal, 1 stop, 2 yield, 3 a stop line with no
    // pole), pole x, y, signal junction (into signals), phase, mast dir x, y
    // (x1000), mast length (0: the heads ride the post), facing x, y (x1000,
    // toward the traffic it faces), stop line x0, y0, x1, y1 (all 0 on an
    // approach's second pole), heads]. signals: [x, y, cycle offset x1000].
    furniture, signals: signalJ,
    // Set pieces: [kind (0 band shell, 1 name sign, 2 grand fountain, 3 bridge tender's house, 4 lift tower), x, y, facing, half
    // depth, half width, text (into pieceText) or -1]; walks: promenades along
    // the water, p its edge and s the side the land lies (+1 right of p).
    pieces: outPieces, pieceText, walks: outWalks,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const text = JSON.stringify(asset);
  fs.writeFileSync(OUT, text);
  const stats = {
    buildings: outBuildings.length, heroes: outBuildings.filter((b) => b.hero).length,
    heroIds: [...new Set(outBuildings.filter((b) => b.hero).map((b) => b.hero))],
    roads: outRoads.length, roadSegments: outRoads.reduce((n, r) => n + r.p.length / 2 - 1, 0),
    bridges: outRoads.filter((r) => r.br).length + outRails.filter((r) => r.br).length, roadBridges: outRoads.filter((r) => r.br).length,
    railBridges: outRails.filter((r) => r.br).length, decks: outDecks.length, rails: outRails.length,
    water: outWater.length, areas: outAreas.length, props: outProps.length,
    solids: outSolids.length, buildingPieces: pieces.length, waterPieces: waterSolids.length, fencePieces: fenceSolids.length,
    chunks: cols * rows, chunksWithBuildings: outCells.filter((c) => c.b).length,
    droppedOutsideGrid: { solids: droppedSolids, props: droppedProps },
    bytes: Buffer.byteLength(text), ms: Date.now() - t0,
  };
  log('wrote', path.relative(ROOT, OUT), JSON.stringify(stats));
  return stats;
}

if (require.main === module) main().catch((e) => { console.error('[bake] failed:', e && e.stack || e); process.exit(1); });
module.exports = { main, project, BBOX, CENTER, WORLD_SCALE, PIXELS_PER_METER, ROTATE_90_CCW, K };
