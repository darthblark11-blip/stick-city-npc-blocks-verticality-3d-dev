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

Businesses are off-brand versions of the real ones (`tools/city/brands.js`, which future maps can reuse).
- Every business the map names, whether a point inside or beside a building, a lot area, or a tagged building, becomes a parody of itself.
  - A chain gets a hand-made pun on its name in colours in its spirit (McDougal's, Walgrains, Wendell's, Exxoff, B&P, Harrow's Casino).
  - A local shop gets one twist of its own name (Route 66 Diner becomes Route 67 Diner, Joe's becomes Kiki's).
- Law and insurance offices get invented names, because their real names are usually people's.
- A commercial building on a street that the map says nothing about gets an invented business three times in five: diners, taquerias, taps, barbers, corner shops.
- Places of worship, government, schools and landmarks are not businesses and are left alone.
- The baked asset keeps only the off-brand names; city-district.test.js asserts that no sign carries a name from the raw extract.
- A business with a flat roof wears its name as a painted sign board. A filling station or drive-in gets one pole sign by the street, a station's with a price board.
  - A drive-in's roof is banded in its colours.
  - A station's canopy is white with its brand on the fascia. A station with no mapped canopy gets one over its forecourt when the ground is clear.

Building shapes:
- Two houses in five take a hip roof instead of a gable.
- Churches carry a steeple: a stone tower at the front, a copper spire and a gilt cross.
- Multi-storey car parks have open storeys and a top deck of bays and cars.
- Big industrial sheds wear sawtooth north lights.

Landmarks:
- **Billie Limacher Bicentennial Park** lies along the river between the Cass and Jefferson Street bridges.
  - Its band shell is a stage under a quarter dome of ribbed white panels, opening onto the lawn and lit warm inside after dark.
  - The Bicentennial Fountain has a limestone basin, a two-tier bowl with its spray, and a ring of jets arcing in from the rim.
  - A riverwalk runs along the wall: pavers, an iron railing, lantern posts, and benches looking out over the water.
  - Its name stands at both gates.
- **Parks:** every named park shows its name on a limestone sign by its busiest street. A park on the river keeps a riverwalk along it.
  - Nothing is invented inside a public park, so the park's theatre stays itself.
  - A fountain the map draws 12 m or more across stands as a grand fountain.
- **Movable bridges:** each of the river's bascules (Cass, Jefferson and Ruby Streets, and one more) has a tender's house on the bank. The house is limestone with a window all round and a copper pyramid roof.
  - A bascule's deck is steel grating, with its two leaves meeting at a joint mid-span.
  - The railroad's lift span stands between two lattice steel towers, each with its machinery house on top.
- **Gothic landmarks:** the 1903 Main Library, Joliet Central High and the Historical Society Museum (the old Ottawa Street church) are limestone, with clear-glass lancets in their walls and battlements round their roofs.
- **Churches:** three in four are Joliet limestone, under steep slate roofs that follow the plan: the nave, plus a transept where the plan widens.
  - Their walls carry stained-glass lancets.
  - The tower clears the ridge, and the roofs and spire throw their shadows.

Traffic: a few Leon EVs drive the streets around you, five at most (`?traffic=N` to change it, `?traffic=0` for none).
- They spawn out of sight 45–90 m away and are dropped past 130 m.
- Each keeps to its lane on the right (any lane of a one-way) and, where its street ends, takes another, going straight on more often than not and never the wrong way down a one-way.
- They stop at red lights, wait a moment at stop signs (and at flashing reds after 1 am), slow at yields, and brake for the car ahead and for anybody in the road.
- They're ordinary Leon EVs in the game's car lists, so they draw, throw shadows (and headlight cones), block like parked cars, and can be driven off.
- Gunfire scares them. A driver within earshot of a shot (the same noise the pedestrians flee, half again as far, 50 m at least) panics for twelve seconds.
  - It keeps going the way it was heading, flat out: 28 m/s (some 63 mph) at least, nearly three times its street's speed. At a junction it goes straight on nearly always.
  - It stops for nothing: red lights, stop signs and the car ahead are ignored. It runs people down, knocking them off their feet or killing them outright at speed, and only shoves you aside.
  - It crashes into cars in its way, and both go spinning.
- A parked or moving car blocks along its own length, its outline turned with it.
- The EV you drive collides by its true outline, a rotated box tested exactly against the solids and other cars.
  - A blow is an impulse where the bodies meet, so speed and spin change together. A car is a rigid box balanced on two axles, front and back.
  - A car struck is knocked loose and moves on its own tyres. Each axle grips sideways until the force passes the tyres' friction, then slides.
  - Hit on the tail from the side, a car fishtails or spins out round its front axle and scrubs to a stop, smoothly, never jumping.
  - Your own car, hit hard enough to turn it, spins out for a moment before the wheel is yours again. A hard knock shakes the screen.
  - A crash throws sparks where the metal meets, in the style of the weapons' hits: the gold comic starburst, sized by the blow, and struck-metal flecks along the scrape. A knocked-over lamp or sign sparks at its foot.
  - A traffic car knocked loose picks up its street again once it stops, easing back into its lane.
  - A traffic car that can't stop for someone bumps them aside, and knocks anyone but you off their feet at a fair clip.
- Lamp posts, signal poles and stop and yield signs hit by a car at speed fall over the way it was going. A fallen lamp lies with its lantern broken, and a fallen signal lies with its heads dark.
  - Once down, they're no longer solid, lit or shadowed, and they stay down while you're in Joliet.

Traffic control and street lighting (`tools/city/junctions.js`, which future maps can reuse):
- **Junctions** are found where the streets meet in the map. Each one is controlled the way the map says: its traffic signals (including signalled crossings), stop signs and give-way signs.
  - Elsewhere the usual American rules apply. A street meeting a bigger one stops for it, two residential streets crossing stop all ways, and the stem of a residential T stops.
  - Where traffic only divides, like a slip lane splitting off, nothing is controlled.
- **One-way streets** keep the direction the map gives them.
  - An approach whose traffic only leaves the junction carries no hardware.
  - One-way streets are painted without a centre line: white dashes between the lanes, a white edge line on the right and a yellow one on the left.
- **Signals** stand on the far-right corner, on the right kerb of the street straight across, with a mast arm over that street's lanes and a head for each lane.
  - At the top of a T the mast runs along the far kerb.
  - Where no corner is clear, a single head stands on a post on the near right.
  - Each junction runs two phases: the main street, then the street across it. That is 13 s green, 3 s amber and 2 s all-red each, offset from its neighbours.
  - From 1 to 5 am the main street flashes amber and the street across it flashes red. After dark the lit lamp glows.
- **Signs**: a stop or yield sign stands on the near-right corner, and a one-way of two lanes or more gets a second on the near left.
  - Every controlled approach has a white stop line across its lanes, in the live ground and in the far-zoom bake.
  - Posts step back along the kerb until they are clear of every carriageway, crosswalk, building and the water. Masts never reach into a wall.
  - Lines and posts are placed along each street's own centre line, so they sit square to it even where the junction's centre is off the street (a jog).
- **Street lamps** stand at the kerb: at junction corners and down each block, every 24 m downtown and 34 m elsewhere. The map's own lamps go in first.
  - None stands in a carriageway (driveway and alley mouths included), on a crosswalk, inside a junction box or beside a signal.
  - Downtown posts carry twin globe lanterns. Elsewhere a cobra head reaches out over the street, and its pool of light lands on the road.
- Signal posts, sign posts and lamps are solid. `city-district.test.js` checks the hardware's placement, the signal phases and the paint.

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
