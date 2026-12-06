# Stick City — NPC & Unique City Blocks Build

Contains the complete offline Stick City build (`game.js`, `player3d-refinement.js`, `p5.min.js`, `index.html`) plus clean per-update unified patches in `patches/` for merging directly into your main Stick City repository.

## Included Updates (on top of `03-lighting-merge` baseline)
1. **Update #1 (`patches/01-update01.patch`)**: 28-day month / 12-month (336-day, 4 seasons × 3 months) + 7-day cyclical week clock (`worldCalendar()`), 3 street gangs (Gang 1 Purple/Yellow, Gang 2 Black/Red, Gang 3 Olive/Tan), Block #23 (*Parkside Soccer & Dining Commons* at chunk `4, 6`), and first 3 unique NPCs.
2. **Update #2 (`patches/02-update02.patch`)**: Block #24 (*Weekend Night Market & Domino Courtyard* at chunk `-5, 6`), 3 new unique NPCs, weekend night-check radius scaling, summer/gang gun-draw modulation, and gang-branded night-check HUD.
3. **Update #3 (`patches/03-3d-npcs.patch`)**: 9 procedural 3D WebGL NPC meshes (`npc_cap_fitted`, `npc_beanie`, `npc_shades`, `npc_bandana_neck`, `npc_chain`, `npc_apron`, `npc_hair_afro`, `npc_hair_braids`, `npc_hair_fade`) and `appendNpcDetailParts()` in `player3d-refinement.js` + `game.js`.

## Downtown Joliet district (`?city=joliet`)
Level 1 can be played in a city baked from OpenStreetMap: downtown Joliet, IL, from the river north past the 1000 block of Nicholson Street and a few blocks west of it (latitude 41.5195 to 41.5450, longitude -88.0985 to -88.0680). Open the game with `?city=joliet` (for example `http://localhost:3000/?city=joliet`) and start level 1. You arrive on Chicago Street in front of the Rialto Square Theatre. It is free roam for now: Stick City's gates, curtain walls, towers, sector roster and NM-0's relay forts are not built in it.

The district is baked at `WORLD_SCALE` 2.0, which is 20 game units per real metre. Downtown's blocks therefore stand larger than Stick City's own buildings.
- Window bays, roof seams, rails and kerbs are sized in real metres, so they grow with the scale.
- The game's own cars, benches and lamps keep their size.
- `?city=joliet&citydetail=0` turns off the small dressing (roof seams, vents, skylights, shingles, house chimneys and shop floors, plus the ground wear below). Use it for A/B checks on slow devices.

The district's ground is drawn live every frame, over the baked chunk textures, straight from the asset's vectors. The bake is about 3 world units a texel, which a phone magnifies about four times, so the live pass is what keeps kerbs, markings and edges crisp.
- **Textures:** every surface is filled from a texture tile painted once at load and anchored to the world: asphalt aggregate, concrete, grass and lawns, turf, gravel ballast, pavers, dirt and water. The river's texture drifts downstream.
- **Road and rail detail:** sidewalks with slab joints, kerbs and gutters, centre and edge lines, zebra crosswalks, sleepers and twin rails.
- **Wear:** placed once at load and bucketed by chunk. It includes manholes, kerb drains, tar patches, cracks, oil stains in the parking lots and bald patches in the lawns.
- **Far zoom:** zoomed far out, the bake carries the ground on its own.
- **Switch:** `?city=joliet&cityground=0` turns the live pass off and shows the bake alone, for comparison.
- **Paint from the road network:** the map's centre lines are whole ways and its crossings are footway lines, so the paint is laid out at load from the geometry.
  - Every line is cut where it enters another street's carriageway.
  - Each mapped crossing of a street becomes one zebra, square to the street, kerb to kerb, outside the junction box. Diagonal, doubled and mid-junction crossings are dropped.
  - Arterials of 14 m and wider get a double yellow line and white lane dashes.
  - A mapped sidewalk lying inside a street's own sidewalk band is absorbed into it.
  - Residential streets keep a grass parkway between the kerb and the sidewalk.
  - Tunnels are not painted. Bridges and rail bridges draw over everything at grade, and at a level crossing the rails run through the asphalt.
  - `CityDistrict.groundAudit()` checks all of this, and city-district.test.js asserts it.
- **Building lean:** the district's buildings lean by 1/sqrt(detailScale) of the camera's lean (about 0.61 at 20 units a metre), so a tower's roof stays on screen. `?citylean=1` restores the full lean, and any other value sets it outright.
- **Relief:** Stick City's downtown relief (its ridge and park mounds) and its civic terraces are off in Joliet mode, for the ground, for figures and for the GL rig. The rig takes the district's rivers from their polygons, not from their collision rectangles.

- `tools/city/bake-joliet.js` is the offline baker. It uses Node built-ins only, and its scale, rotation and bounding box are constants at the top of the file.
  - The first bake makes one Overpass query and caches it in `tools/city/joliet-osm-raw.json`.
  - Every later bake reads that cache. A cache fetched for another bounding box is refused, so change the box and run with `--refresh` (or without `--offline`) to fetch it again.
  - Commands: `node tools/city/bake-joliet.js` rebakes from the cache; `--offline` refuses to fetch; `--refresh` fetches again.
- `assets/city/joliet-downtown.json` is the baked district, bucketed into the game's 1200-unit chunks. It holds:
  - building footprints with heights and style buckets
  - collision pieces for buildings and the river, with the bridge decks left open
  - roads, rails, bridges, land use, lot props and the five landmarks
- `city-district.js` loads the asset from this server and draws it. The runtime makes no network request.
- `city-district.test.js` checks that the bake reproduces the committed asset and that bridges and the river collide correctly.

Map data © OpenStreetMap contributors, available under the Open Database License (ODbL 1.0). See https://www.openstreetmap.org/copyright. The baked asset carries the same notice. If you publish a build that includes it, credit OpenStreetMap where players can see it.

## Quick Merge / Push
```bash
# Push this repo straight to your new GitHub repository:
git remote add origin https://github.com/<your-user>/stick-city-npc-blocks.git
git push -u origin main

# Or apply all NPC + Block changes onto your existing Stick City checkout:
git apply patches/all-updates-from-baseline.patch
```
