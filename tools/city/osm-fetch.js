'use strict';
// One Overpass query for a bounding box, cached on disk. Built-ins only
// (fetch, fs). The public Overpass servers are often at capacity, so the
// query walks a list of mirrors with exponential backoff, and every later
// bake reads the cache instead of the network.
//
//   const { loadOsm } = require('./osm-fetch.js');
//   const osm = await loadOsm({ bbox, cacheFile, offline, refresh, log });
const fs = require('fs');

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
  'https://z.overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

// Everything the city baker reads, in one round trip. `out geom` puts each
// way's coordinates inline, and a relation's member geometry with it.
function overpassQuery(b) {
  const box = `${b.minLat},${b.minLon},${b.maxLat},${b.maxLon}`;
  return `[out:json][timeout:180][bbox:${box}];
(
  way["building"];
  relation["building"];
  way["building:part"];
  way["highway"];
  way["railway"];
  relation["railway"];
  way["waterway"];
  relation["waterway"];
  way["natural"="water"];
  relation["natural"="water"];
  way["water"];
  relation["water"];
  way["landuse"];
  relation["landuse"];
  way["leisure"];
  relation["leisure"];
  way["amenity"];
  relation["amenity"];
  way["man_made"="bridge"];
  way["bridge"];
  node["name"]["amenity"];
  node["name"]["tourism"];
  node["name"]["historic"];
  node["shop"];
  node["brand"];
  node["amenity"~"^(fuel|fast_food|restaurant|cafe|bar|pub|pharmacy|bank|place_of_worship|car_wash|car_rental|doctors|dentist|clinic|hospital|cinema|nightclub)$"];
  node["office"]["name"];
  node["craft"]["name"];
  node["leisure"]["name"];
  way["shop"];
  way["brand"];
  way["office"]["name"];
  way["craft"]["name"];
  node["highway"~"^(traffic_signals|stop|give_way|street_lamp|crossing|mini_roundabout)$"];
  node["crossing"="traffic_signals"];
  node["railway"="station"];
  node["public_transport"="station"];
);
out geom;`;
}

// A short fingerprint of a query, kept with the cache it fetched.
function queryHash(q) {
  let h = 2166136261;
  for (let i = 0; i < q.length; i++) h = Math.imul(h ^ q.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchOverpass(query, log, maxMinutes) {
  const deadline = Date.now() + maxMinutes * 60000;
  let wait = 4000, attempt = 0;
  for (;;) {
    for (const url of MIRRORS) {
      attempt++;
      try {
        log(`overpass: try ${attempt} ${url}`);
        const res = await fetch(url, {
          method: 'POST',
          // A generic client name; no contact details leave this machine.
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'osm-city-baker/1.0' },
          body: 'data=' + encodeURIComponent(query),
          signal: AbortSignal.timeout(200000),
        });
        const text = await res.text();
        if (res.ok && text.trim().startsWith('{')) {
          const json = JSON.parse(text);
          if (json && Array.isArray(json.elements) && json.elements.length) {
            if (json.remark && /error|timed out|out of memory/i.test(json.remark)) throw new Error('remark: ' + json.remark);
            return { json, url };
          }
          throw new Error('empty result');
        }
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 120).replace(/\s+/g, ' ')}`);
      } catch (e) {
        log(`overpass: ${url} failed: ${e.message}`);
      }
      if (Date.now() > deadline) throw new Error('Overpass unreachable before the deadline; try again later');
    }
    log(`overpass: every mirror failed; waiting ${Math.round(wait / 1000)} s`);
    await sleep(wait);
    wait = Math.min(wait * 2, 120000);
  }
}

async function loadOsm({ bbox, cacheFile, offline = false, refresh = false, log = () => {}, maxMinutes = 30 }) {
  const query = overpassQuery(bbox), qhash = queryHash(query);
  if (!refresh && fs.existsSync(cacheFile)) {
    const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    // A cache fetched for another box, or by another query, is another map:
    // never bake it silently.
    const was = cached.fetched && cached.fetched.bbox;
    const sameBox = !was || ['minLat', 'maxLat', 'minLon', 'maxLon'].every((k) => Math.abs(was[k] - bbox[k]) < 1e-9);
    const sameQuery = !cached.fetched || cached.fetched.q === qhash;
    if (sameBox && sameQuery) { log(`osm: cache ${cacheFile}`); return cached; }
    const why = sameBox ? 'by another query' : `for another bbox (${JSON.stringify(was)})`;
    if (offline) throw new Error(`--offline, and the cache at ${cacheFile} was fetched ${why}`);
    log(`osm: cache was fetched ${why}, fetching again`);
  }
  if (offline) throw new Error(`--offline and no cache at ${cacheFile}`);
  const { json, url } = await fetchOverpass(query, log, maxMinutes);
  json.fetched = { from: url, at: new Date().toISOString(), bbox, q: qhash };
  fs.writeFileSync(cacheFile, JSON.stringify(json));
  log(`osm: ${json.elements.length} elements cached to ${cacheFile}`);
  return json;
}

module.exports = { loadOsm, overpassQuery, MIRRORS };

if (require.main === module) {
  // node tools/city/osm-fetch.js <cache.json> minLat minLon maxLat maxLon
  const [file, a, b, c, d] = process.argv.slice(2);
  loadOsm({ bbox: { minLat: +a, minLon: +b, maxLat: +c, maxLon: +d }, cacheFile: file, refresh: process.argv.includes('--refresh'),
    log: (m) => console.log(new Date().toISOString().slice(11, 19), m) })
    .then((j) => console.log('elements', j.elements.length))
    .catch((e) => { console.error(e.message); process.exit(1); });
}
