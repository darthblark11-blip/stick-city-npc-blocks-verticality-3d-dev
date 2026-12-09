'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const JolietLife = require('./joliet-life.js');

function makeMockCtx() {
  const texts = [];
  return {
    texts,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save() {},
    restore() {},
    beginPath() {},
    rect() {},
    roundRect() {},
    fill() {},
    stroke() {},
    fillText(txt) { texts.push(txt); }
  };
}

test('witnesses only trigger on kill, flee to safety first, dial/text then call, and queue 30s dispatch', () => {
  JolietLife.reset();
  const victim = { x: 100, y: 100, hp: 0, dead: true, isCityCivilian: true };
  const witness = { x: 180, y: 100, hp: 100, dead: false, isCityCivilian: true, citySeed: 1 };
  const farCiv = { x: 900, y: 900, hp: 100, dead: false, isCityCivilian: true, citySeed: 2 };
  const player = { x: 90, y: 100 };

  const count = JolietLife.notifyKill(100, 100, victim, [victim, witness, farCiv]);
  assert.equal(count, 1, 'only nearby living civilian becomes witness');
  assert.equal(witness._jolietWitness.state, 'FLEE');

  // Step witness fleeing away from kill site & player
  let intent = JolietLife.updateWitness(witness, player, 100);
  assert.equal(intent.mode, 'FLEE');
  assert.ok(intent.vx > 0, 'flees away from kill site/player');

  // Move witness past safe distance (>= 260u)
  witness.x = 420;
  intent = JolietLife.updateWitness(witness, player, 100);
  assert.equal(intent.mode, 'CALLING');
  assert.equal(witness._jolietWitness.state, 'CALLING');
  assert.ok(
    witness.cityActivity.kind === 'PHONE_TEXT' || witness.cityActivity.kind === 'PHONE_HOLD',
    'starts call with dialing/texting pose'
  );

  // Mid-call (>1.1s): switches to PHONE held to ear
  JolietLife.updateWitness(witness, player, 1400);
  assert.equal(witness.cityActivity.kind, 'PHONE');
  assert.equal(JolietLife.state.dispatches.length, 0, 'dispatch not sent until call completes');

  // Finish call (total >= 3.6s): queues 30-second police dispatch
  JolietLife.updateWitness(witness, player, 2400);
  assert.equal(witness._jolietWitness.state, 'DONE');
  assert.equal(JolietLife.state.dispatches.length, 1);
  assert.equal(JolietLife.state.dispatches[0].remainingMs, 30000);
});

test('30-second dispatch spawns search perimeter, cops draw pistols to search, and HOT meter clears at 0', () => {
  JolietLife.reset();
  JolietLife.scheduleDispatch(500, 500);
  let spawnedZones = [];

  // Tick 29.5s: still waiting on 30s response time
  for (let i = 0; i < 118; i++) JolietLife.tick(250, (z) => spawnedZones.push(z));
  assert.equal(spawnedZones.length, 0, 'cops do not arrive before 30s');

  // Tick final 0.6s: cops arrive and search perimeter activates
  for (let i = 0; i < 3; i++) JolietLife.tick(250, (z) => spawnedZones.push(z));
  assert.equal(spawnedZones.length, 1);
  const zone = spawnedZones[0];

  // Responding cop draws pistol and searches perimeter
  const cop = {
    eType: 'CITY_NEUTRAL_M',
    cityCop: true,
    hp: 100,
    dead: false,
    x: zone.x + 250,
    y: zone.y,
    _jolietCop: { role: 'RESPOND', zoneId: zone.id, homeX: zone.x, homeY: zone.y, wpAngle: 0, wpTimerMs: 0 }
  };
  // Player outside HOT zone -> cop searches perimeter
  const ciSearch = JolietLife.updateCop(cop, { x: 1400, y: 1400, hp: 100, dead: false }, 100, 23);
  assert.equal(ciSearch.mode, 'SEARCH');
  assert.equal(cop.isArmed, true);
  assert.equal(cop.isUnarmed, false);
  assert.equal(cop.cityCopGunDrawn, true);

  // Player spotted inside HOT zone -> cop engages player in COMBAT!
  const ciCombat = JolietLife.updateCop(cop, { x: 520, y: 520, hp: 100, dead: false }, 100, 23);
  assert.equal(ciCombat.mode, 'COMBAT');
  assert.equal(cop.isFriendly, false);

  // Player inside search perimeter -> HOT meter renders
  const ctx = makeMockCtx();
  assert.equal(JolietLife.drawHotMeter(ctx, 800, 450, { x: 540, y: 520 }), true);
  assert.ok(ctx.texts.some((t) => t.startsWith('HOT')), 'HOT meter label drawn');

  // Player outside search perimeter -> HOT meter hidden
  assert.equal(JolietLife.drawHotMeter(makeMockCtx(), 800, 450, { x: 1200, y: 1200 }), false);

  // Expire search timer -> meter goes to 0, player is good in area, cop holsters
  for (let i = 0; i < 125; i++) JolietLife.tick(250);
  assert.equal(JolietLife.activeHotZoneForPlayer({ x: 540, y: 520 }), null);
  // Let brief engage cooldown expire with player gone -> cop holsters and actively LEAVES the area
  cop._jolietCop.engageMs = 0;
  const after = JolietLife.updateCop(cop, { x: 1400, y: 1400, hp: 100, dead: false }, 100, 23);
  assert.equal(after.mode, 'LEAVE');
  assert.ok(Math.hypot(after.vx, after.vy) > 1.0, 'cop actively walks away after HOT search expires');
  assert.equal(cop.isArmed, false);
  assert.equal(cop.cityCopGunDrawn, false);
});

test('perimeter cops only guard government buildings during business hours (08:00-17:00)', () => {
  assert.equal(JolietLife.isBusinessHours(7.5), false);
  assert.equal(JolietLife.isBusinessHours(8), true);
  assert.equal(JolietLife.isBusinessHours(13.5), true);
  assert.equal(JolietLife.isBusinessHours(17), false);
  assert.equal(JolietLife.isBusinessHours(23), false);

  const cop = {
    eType: 'CITY_NEUTRAL_M',
    cityCop: true,
    hp: 100,
    dead: false,
    x: 100,
    y: 100,
    _jolietCop: { role: 'PERIMETER', zoneId: 0, homeX: 100, homeY: 100, wpAngle: 0, wpTimerMs: 0 }
  };
  const dayIntent = JolietLife.updateCop(cop, null, 100, 11);
  assert.equal(dayIntent.mode, 'PERIMETER');
  assert.equal(cop.isArmed, false, 'business-hours perimeter cop stays holstered');

  const nightIntent = JolietLife.updateCop(cop, null, 100, 22);
  assert.equal(nightIntent.mode, 'OFF_DUTY');
});

test('game.js supports widened cop pistol rendering and PHONE_HOLD / PHONE_TEXT poses', () => {
  const gameSrc = fs.readFileSync(require.resolve('./game.js'), 'utf8');
  assert.ok(gameSrc.includes("c.eType==='CITY_NEUTRAL_M' && c.cityCop && c.cityCopGunDrawn"), 'CITY_NEUTRAL_M cop pistol widened');
  assert.ok(gameSrc.includes("'PHONE_HOLD'"), 'PHONE_HOLD 90-deg pose wired');
  assert.ok(gameSrc.includes("'PHONE_TEXT'"), 'PHONE_TEXT two-handed pose wired');
});

test('CityDistrict generates collision-free civilian & 3-faction gang spawn points across Joliet, and Joliet skips NM0_ROOKIE patrols', () => {
  const vm = require('node:vm');
  const asset = JSON.parse(fs.readFileSync(require.resolve('./assets/city/joliet-downtown.json'), 'utf8'));
  const sandbox = { window: {}, console, Math, Set, Map, Float32Array, Int32Array };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(require.resolve('./city-district.js'), 'utf8'), sandbox);
  const CD = sandbox.CityDistrict;
  CD.setEnabled(true);
  CD.load(asset);

  const civs = CD.civilianSpawnPoints();
  const gangs = CD.gangSpawnPoints();
  assert.ok(civs.length >= 40, `expected >= 40 Joliet civilian spawn points, got ${civs.length}`);
  assert.ok(gangs.length >= 15, `expected >= 15 Joliet gang spawn points, got ${gangs.length}`);

  const spawn = CD.spawn();
  const nearArrival = civs.filter((pt) => Math.hypot(pt.x - spawn.x, pt.y - spawn.y) <= 1400);
  assert.ok(nearArrival.length >= 5, `expected civilians near Rialto arrival, got ${nearArrival.length}`);
  assert.ok(civs.some((pt) => pt.kind === 'PARK'), 'includes park civilian spawn points');

  const gangIds = new Set(gangs.map((g) => g.gangId));
  assert.deepEqual([...gangIds].sort(), [1, 2, 3], 'all 3 street gang factions represented across Joliet');

  const gameSrc = fs.readFileSync(require.resolve('./game.js'), 'utf8');
  const m = gameSrc.match(/function ensureCityRookiePatrols\(\) \{[\s\S]*?\n\}/);
  assert.ok(m && m[0].includes('cityDistrictOn()'), 'ensureCityRookiePatrols skips blue NM0_ROOKIE patrols in Joliet');
});

test('headless Joliet boot runs 35 live ticks without throwing, spawning civilians, gangs, and perimeter cops with 0 NM0_ROOKIE', () => {
  const { load } = require('./tools/headless/load.js');
  const A = JSON.parse(fs.readFileSync(require.resolve('./assets/city/joliet-downtown.json'), 'utf8'));
  const FILES = [
    'player3d-refinement.js', 'terrain-heightfield.js', 'terrain-physics.js',
    'terrain-renderer.js', 'elevated-terrain.js', 'terrain-relief.js',
    'rig-fx.js', 'city-district.js', 'torus-swap-fx.js', 'joliet-life.js', 'game.js'
  ];
  const h = load({ seed: 5, search: '?city=joliet', files: FILES, globals: { __cityAsset: A } });
  const r = (c) => h.run(c);
  r(`CityDistrict.load(__cityAsset); 'ok'`);
  r(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; isStoryMode = true; startAtLevel(1);
     width = 1280; height = 720; zoom = 0.66; started = true; doTick = true; frameCount = 1; 'ok'`);
  for (let f = 1; f <= 35; f++) {
    r(`frameCount = ${f}; deltaTime = 16.67; tickJolietDistrictLife(); 'ok'`);
  }
  const counts = JSON.parse(r(`JSON.stringify({
    civs: enemiesList.filter(e => e._jolietCiv).length,
    gangs: enemiesList.filter(e => e._jolietGang).length,
    cops: enemiesList.filter(e => e.cityCop).length,
    rookies: enemiesList.filter(e => e.eType === 'NM0_ROOKIE').length
  })`));
  assert.ok(counts.civs >= 10, `expected >= 10 live Joliet civilians, got ${counts.civs}`);
  assert.ok(counts.gangs >= 2, `expected >= 2 live Joliet gang members, got ${counts.gangs}`);
  assert.ok(counts.cops >= 1, `expected >= 1 gov perimeter cop, got ${counts.cops}`);
  assert.equal(counts.rookies, 0, 'zero blue NM0_ROOKIEs in Joliet');

  // Verify civilians and business-hours perimeter cops actually walk (not frozen by Stick City NM-0 box)
  const moved = JSON.parse(r(`(() => {
    const civ = enemiesList.find(e => e._jolietCiv);
    const cop = enemiesList.find(e => e.cityCop);
    const cx0 = civ.x, cy0 = civ.y, px0 = cop.x, py0 = cop.y;
    for (let i = 0; i < 40; i++) {
      frameCount++;
      deltaTime = 16.67;
      updateCityCivilian(civ);
      updateCityCivilian(cop);
    }
    return JSON.stringify({
      civDist: Math.hypot(civ.x - cx0, civ.y - cy0),
      copDist: Math.hypot(cop.x - px0, cop.y - py0)
    });
  })()`));
  assert.ok(moved.civDist > 15, `expected Joliet civilian to walk > 15u, moved ${moved.civDist.toFixed(1)}u`);
  assert.ok(moved.copDist > 10, `expected Joliet perimeter cop to walk > 10u, moved ${moved.copDist.toFixed(1)}u`);
});

test('12-month x 7-day breathing world rotates themes across months, seasons, time of day, and locations', () => {
  const m1Day1 = JolietLife.resolveAmbientRoutine({ month: 1, weekDay: 1, hour: 8, season: 'SPRING' }, 'SIDEWALK', 10);
  const m2Day1 = JolietLife.resolveAmbientRoutine({ month: 2, weekDay: 1, hour: 8, season: 'SPRING' }, 'SIDEWALK', 10);
  assert.notEqual(m1Day1.theme, m2Day1.theme, 'after 4 weeks (next month), 7-day energetic theme shifts');

  const summerPark = JolietLife.resolveAmbientRoutine({ month: 5, weekDay: 6, hour: 19, season: 'SUMMER' }, 'PARK', 12);
  const winterWalk = JolietLife.resolveAmbientRoutine({ month: 11, weekDay: 1, hour: 8, season: 'WINTER' }, 'SIDEWALK', 12);
  assert.ok(winterWalk.speed > summerPark.speed, 'winter morning commute moves faster than summer weekend park stroll');
  assert.ok(summerPark.pauseFrames > winterWalk.pauseFrames, 'summer park linger pauses longer than winter commute');
});

test('gang posses spawn 3-8, smoke/drink idle, retaliate as a posse with firearms, and attack rival gangs on sight', () => {
  const sizes = new Set();
  for (let s = 0; s < 12; s++) sizes.add(JolietLife.posseSizeForSeed(s));
  assert.deepEqual([...sizes].sort((a, b) => a - b), [3, 4, 5, 6, 7, 8], 'posse size spans 3..8');

  const player = { x: 0, y: 0, hp: 100, dead: false };
  const g1a = { x: 500, y: 500, hp: 100, dead: false, _jolietGang: true, cityGangId: 1, _jolietPosseId: 'p1', cityActivity: { kind: 'SMOKE' } };
  const g1b = { x: 530, y: 510, hp: 100, dead: false, _jolietGang: true, cityGangId: 1, _jolietPosseId: 'p1', cityActivity: { kind: 'BOTTLE' } };
  const rival = { x: 1500, y: 1500, hp: 100, dead: false, _jolietGang: true, cityGangId: 2, _jolietPosseId: 'p2', cityActivity: { kind: 'SMOKE' } };

  // Idle posse cycles SMOKE <-> BOTTLE
  const idle = JolietLife.updateGangMember(g1a, player, [g1a, g1b, rival], 4500);
  assert.equal(idle.mode, 'POSSE_IDLE');
  assert.equal(g1a.cityActivity.kind, 'BOTTLE');

  // Taking damage alerts entire posse to draw pistols & retaliate (never flees)
  g1a.hitFlash = 5;
  g1a.panicTimer = 90;
  const retA = JolietLife.updateGangMember(g1a, player, [g1a, g1b, rival], 100);
  const retB = JolietLife.updateGangMember(g1b, player, [g1a, g1b, rival], 100);
  assert.equal(retA.mode, 'COMBAT');
  assert.equal(retB.mode, 'COMBAT', 'posse mate retaliates too');
  assert.equal(g1a.panicTimer, 0, 'gang member never flees');
  assert.equal(g1a.cityThugGunDrawn, true);
  assert.equal(g1b.cityThugGunDrawn, true);

  // Rival gang within sight range -> Attack On Sight!
  const f1 = { x: 100, y: 100, hp: 100, dead: false, _jolietGang: true, cityGangId: 1, _jolietPosseId: 'a' };
  const f2 = { x: 260, y: 100, hp: 100, dead: false, _jolietGang: true, cityGangId: 3, _jolietPosseId: 'b' };
  const kos1 = JolietLife.updateGangMember(f1, player, [f1, f2], 100);
  const kos2 = JolietLife.updateGangMember(f2, player, [f1, f2], 100);
  assert.equal(kos1.mode, 'COMBAT');
  assert.equal(kos1.target, f2, 'Gang 1 attacks Gang 3 on sight');
  assert.equal(kos2.mode, 'COMBAT');
  assert.equal(kos2.target, f1, 'Gang 3 attacks Gang 1 on sight');
});

test('gang members respond to nearby player gunfire with small cower chance (~15%) and mostly FIGHT/TACTICAL', () => {
  let cower = 0, fight = 0, tactical = 0;
  for (let s = 1; s <= 200; s++) {
    const r = JolietLife.gangReactionForSeed(s);
    if (r === 'COWER') cower++;
    else if (r === 'FIGHT') fight++;
    else if (r === 'TACTICAL') tactical++;
  }
  assert.ok(cower > 10 && cower < 55, `small cower share expected (~15%), got ${cower}/200`);
  assert.ok(fight + tactical > 145, `majority FIGHT/TACTICAL expected, got ${fight + tactical}/200`);

  // Verify hearing player muzzleFlash triggers immediate response without needing a direct hit
  const player = { x: 100, y: 100, hp: 100, dead: false, muzzleFlash: 4 };
  const gangMember = { x: 300, y: 100, hp: 100, dead: false, _jolietGang: true, cityGangId: 1, citySeed: 7 };
  const gi = JolietLife.updateGangMember(gangMember, player, [gangMember], 100);
  assert.ok(gi.mode === 'COMBAT' || gi.mode === 'COWER', `expected immediate response to player gunfire, got ${gi.mode}`);
});

test('new gang weapons (DRUM_AUTO_PISTOL, STOCK_AUTO_PISTOL, MICRO_DRACO) match exact stats & bloom/recoil curves', () => {
  const { load } = require('./tools/headless/load.js');
  const FILES = [
    'player3d-refinement.js', 'terrain-heightfield.js', 'terrain-physics.js',
    'terrain-renderer.js', 'elevated-terrain.js', 'terrain-relief.js',
    'rig-fx.js', 'city-district.js', 'torus-swap-fx.js', 'joliet-life.js', 'game.js'
  ];
  const h = load({ seed: 5, search: '?city=joliet', files: FILES });
  const r = (c) => h.run(c);

  const stats = JSON.parse(r(`JSON.stringify({
    drum: WEAPONS.DRUM_AUTO_PISTOL,
    stock: WEAPONS.STOCK_AUTO_PISTOL,
    draco: WEAPONS.MICRO_DRACO
  })`));

  // 1) 60-round drum auto pistol
  assert.equal(stats.drum.maxAmmo, 60);
  assert.equal(stats.drum.enemyBurst, 6);
  assert.equal(stats.drum.enemyDmg, 10);
  assert.equal(stats.drum.fireCooldown, 4);
  assert.equal(stats.drum.bodyDmg, 35);
  assert.equal(stats.drum.headDmg, 90);

  // 2) Automatic rifle-stock pistol
  assert.equal(stats.stock.enemyBurst, 4);
  assert.equal(stats.stock.enemyDmg, 10);
  assert.equal(stats.stock.fireCooldown, 5);
  assert.equal(stats.stock.bodyDmg, 35);
  assert.equal(stats.stock.headDmg, 100);

  // 3) Compact Rifle / Micro Draco
  assert.equal(stats.draco.enemyBurst, 3);
  assert.equal(stats.draco.enemyDmg, 12);
  assert.equal(stats.draco.fireCooldown, 7);
  assert.equal(stats.draco.bodyDmg, 60);
  assert.equal(stats.draco.headDmg, 120);

  // Verify dynamic accuracy drop-off curves:
  //   - DRUM_AUTO_PISTOL rapidly plummets accuracy on consecutive auto shots
  //   - MICRO_DRACO stays tight for shots 1-2, then drops sharply after the 2nd spammed shot
  const bloom = JSON.parse(r(`(() => {
    const a = { isPlayer: true };
    const drumSpreads = [];
    for (let i = 0; i < 6; i++) { frameCount = 100 + i * 4; drumSpreads.push(computeDynamicWeaponSpread(a, WEAPONS.DRUM_AUTO_PISTOL)); }
    const b = { isPlayer: true };
    const dracoSpreads = [];
    for (let i = 0; i < 5; i++) { frameCount = 200 + i * 7; dracoSpreads.push(computeDynamicWeaponSpread(b, WEAPONS.MICRO_DRACO)); }
    return JSON.stringify({ drumSpreads, dracoSpreads });
  })()`));

  assert.ok(bloom.drumSpreads[5] > bloom.drumSpreads[0] + 0.18, 'drum auto pistol accuracy plummets rapidly on auto fire');
  assert.equal(bloom.dracoSpreads[0], bloom.dracoSpreads[1], 'micro draco stays crisp on shots 1-2');
  assert.ok(bloom.dracoSpreads[2] > bloom.dracoSpreads[1] + 0.08, 'micro draco accuracy drops off sharply after 2nd spammed shot');
  assert.ok(bloom.dracoSpreads[4] > 0.30, 'micro draco reaches heavy recoil spread under spam');
});


// ---- v12: Context/Environment NPC Dialogue + Unarmed Camera Aim + Melee Hold + Torus Exclusions ----
test('buildContextDialogue adapts to NPC role, 1001 Nicholson St, Leon EV, HOT meter, and player weapon state', () => {
  const cop = { cityCop: true, _jolietSeed: 11, _jolietLoc: 'CIVIC' };
  const copHot = JolietLife.buildContextDialogue(cop, { hour: 14, season: 'SUMMER', dayOfWeek: 2, hot: true });
  assert.ok(copHot && copHot.speaker && copHot.line && copHot.badge);
  assert.match(copHot.line, /perimeter|hot|shots|Dispatch/i);

  const copArmed = JolietLife.buildContextDialogue(cop, { hour: 10, season: 'SPRING', dayOfWeek: 1, playerArmed: true });
  assert.match(copArmed.line, /holster|open-carry|hardware|piece/i);

  const copBlade = JolietLife.buildContextDialogue(cop, { hour: 10, season: 'SPRING', dayOfWeek: 1, playerMelee: 'SWORD' });
  assert.match(copBlade.line, /sword|blade|sheathed/i);

  const gang = { _jolietGang: true, streetGang: 1, _jolietSeed: 7 };
  const gangArmed = JolietLife.buildContextDialogue(gang, { hour: 22, season: 'FALL', dayOfWeek: 5, playerArmed: true });
  assert.ok(gangArmed.speaker && gangArmed.line.length > 10);

  const civ = { _jolietSeed: 3, _jolietLoc: 'STREET' };
  const civNicholson = JolietLife.buildContextDialogue(civ, { hour: 16, season: 'WINTER', dayOfWeek: 6, nearNicholson: true });
  assert.match(civNicholson.badge, /1001 NICHOLSON ST/);
  assert.match(civNicholson.badge, /WINTER/);

  const civEv = JolietLife.buildContextDialogue(civ, { hour: 12, season: 'SUMMER', dayOfWeek: 0, nearLeonEV: true });
  assert.match(civEv.line, /Leon Bucks|EV|electric/i);

  // drawContextDialogue renders safely onto a mock canvas 2D context
  const calls = [];
  const mockCtx = {
    save() { calls.push('save'); },
    restore() { calls.push('restore'); },
    beginPath() {},
    roundRect() {},
    rect() {},
    fill() {},
    stroke() {},
    measureText(s) { return { width: String(s).length * 7 }; },
    fillText(s) { calls.push('text:' + s); },
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: ''
  };
  assert.equal(JolietLife.drawContextDialogue(mockCtx, 900, 600, civNicholson), true);
  assert.ok(calls.some(c => c.startsWith('text:')));
});

test('game.js v12 controls: unarmed right-stick camera pan, melee tap vs 1s hold, torus exclusions, A-button dialogue', () => {
  const fs = require('fs');
  const g = fs.readFileSync(require('path').join(__dirname, 'game.js'), 'utf8');
  // v21 right-stick & holster rules: melee (sword/pickaxe) instantly switches to firearm on right stick;
  // holstered (meleeTool === 'NONE' && _firearmHolstered) zooms/pans camera without drawing or firing.
  assert.ok(g.includes("if(c.meleeTimer>0||meleeTool()==='SHOVEL'||(meleeTool()==='NONE'&&c._firearmHolstered))c.isArmed=false;"), '3D draw must keep firearm holstered when no weapon in hand');
  assert.ok(g.includes('else if(c.muzzleFlash>0||rightStick.active)c.isArmed=true;'), '3D draw must auto-arm on rightStick when not holstered/shovel');
  assert.ok(g.includes('if (this.meleeTimer > 0 || meleeTool() === "SHOVEL" || (meleeTool() === "NONE" && this._firearmHolstered))'), '2D draw must keep firearm holstered when no weapon in hand');
  assert.ok(g.includes("(meleeTool() === 'NONE' && player._firearmHolstered) || boxingActive(player)"), 'playerWeaponFireInput must block firing only when holstered (not melee)');
  assert.ok(!g.includes('MELEE_SWAP_HOLD_MS'));
  // New 5-suit emoji artwork grafted cleanly without replacing main popup system (v17)
  assert.ok(g.includes("const HUD_HEAD_SUIT_KEYS = ['default', 'explosive', 'ninja', 'hooded_ninja', 'chemist'];"));
  assert.ok(g.includes('function getActivePlayerHudSuit()'));
  assert.ok(g.includes('function syncHudHeadSuitSheet()'));
  // Torus exclusions on melee, crouch, prone
  assert.ok(g.includes("actorStance(player) !== 'STAND'"));
  assert.ok(g.includes('_TORUS_EXCLUDED_WEAPONS'));
  assert.ok(g.includes("actorStance(c) !== 'STAND'"));
  // Context NPC dialogue on Gamepad A + HUD + touch prompt
  assert.ok(g.includes('function toggleContextNpcDialogue()'));
  assert.ok(g.includes('toggleContextNpcDialogue()') && g.includes('drawPromptBtn("TALK"'));
});

test('v13 Steelston rename + individualized dialogue per gang faction (1 Purple Crew, 2 Redline Syndicate, 3 Quarry Dogs)', () => {
  const g1 = JolietLife.buildContextDialogue({ _jolietGang: true, gangId: 1, cityGangId: 1, _jolietSeed: 5 }, { hour: 15, season: 'SUMMER', dayOfWeek: 3 });
  const g2 = JolietLife.buildContextDialogue({ _jolietGang: true, gangId: 2, cityGangId: 2, _jolietSeed: 5 }, { hour: 15, season: 'SUMMER', dayOfWeek: 3 });
  const g3 = JolietLife.buildContextDialogue({ _jolietGang: true, gangId: 3, cityGangId: 3, _jolietSeed: 5 }, { hour: 15, season: 'SUMMER', dayOfWeek: 3 });
  assert.equal(g1.speaker, 'PURPLE CREW');
  assert.equal(g2.speaker, 'REDLINE SYNDICATE');
  assert.equal(g3.speaker, 'QUARRY DOGS');
  assert.notEqual(g1.line, g2.line);
  assert.notEqual(g2.line, g3.line);
  assert.notEqual(g1.line, g3.line);

  const cop = JolietLife.buildContextDialogue({ cityCop: true, _jolietSeed: 2 }, { hour: 10, season: 'SPRING', dayOfWeek: 1 });
  const civ = JolietLife.buildContextDialogue({ _jolietSeed: 2 }, { hour: 10, season: 'SPRING', dayOfWeek: 1 });
  assert.equal(cop.speaker, 'STEELSTON PD');
  assert.equal(civ.speaker, 'STEELSTON RESIDENT');
  for (const d of [g1, g2, g3, cop, civ]) {
    assert.ok(!/joliet/i.test(d.speaker) && !/joliet/i.test(d.line), `Unexpected Joliet string in: ${d.speaker}: ${d.line}`);
  }
});

test('v20 melee-kill blood chunk GPU tile corruption fix + gang weapon ammo HUD initialization', () => {
  const fs = require('fs');
  const g = fs.readFileSync(require('path').join(__dirname, 'game.js'), 'utf8');
  // 1. Blood surfaces use software 2D context (willReadFrequently: true) + clean clearRect/state reset
  assert.ok(g.includes('function resetBloodSurfaceState(pg, w, h)'), 'resetBloodSurfaceState helper must exist');
  assert.ok(g.includes('willReadFrequently: true'), 'newBloodSurface must request software-backed 2D context');
  assert.ok(g.includes('finally { proto.getContext = origGetCtx; }'), 'getContext wrapper must always restore prototype');
  // 2. drawSwordCorpse clips guarded in try/finally
  assert.ok(g.includes('finally{if(dc)dc.restore();}'), 'sword head clip must restore in finally');
  assert.ok(g.includes('finally{if(clipBody)dc.restore();}'), 'sword body clip must restore in finally');
  // 3. drawPromptBtn avoids per-frame ctx.shadowBlur FBO allocations on mobile GPU
  assert.ok(!g.includes('ctx.shadowBlur = 7 + pulse * 5;'), 'drawPromptBtn must not use shadowBlur FBO');
  // 4. Character constructor initializes weaponAmmo & mags for all 3 gang weapons + drawUI finite guard
  assert.ok(g.includes('"DRUM AUTO PISTOL": weaponMagazineCapacity(this, WEAPONS.DRUM_AUTO_PISTOL)'), 'DRUM AUTO PISTOL ammo init');
  assert.ok(g.includes('"STOCK AUTO PISTOL": weaponMagazineCapacity(this, WEAPONS.STOCK_AUTO_PISTOL)'), 'STOCK AUTO PISTOL ammo init');
  assert.ok(g.includes('"MICRO DRACO": weaponMagazineCapacity(this, WEAPONS.MICRO_DRACO)'), 'MICRO DRACO ammo init');
  assert.ok(g.includes('"DRUM AUTO PISTOL": 0,'), 'DRUM AUTO PISTOL mags init');
  assert.ok(g.includes('let safePA = Number.isFinite(pA) ? pA : 0;'), 'drawUI ammo finite guard');
});

test('v21 right-stick melee->firearm instant switch + holstered camera zoom + D-Pad Up tap/hold holster', () => {
  const fs = require('fs');
  const g = fs.readFileSync(require('path').join(__dirname, 'game.js'), 'utf8');
  // 1. updatePlayer immediately re-arms on right stick when not shovel and not holstered
  assert.ok(
    g.includes('if (rightStick && rightStick.active && this.meleeTimer <= 0 && meleeTool() !== "SHOVEL" && !(meleeTool() === "NONE" && this._firearmHolstered))'),
    'updatePlayer must re-arm firearm on right stick from melee weapons'
  );
  // 2. D-Pad Up while melee tool (sword/pickaxe/shovel) is active immediately cycles melee tool (unrelated to holster)
  assert.ok(
    g.includes('if (_curMelee !== "NONE") {') &&
    g.includes('if (jP(12)) { cycleMeleeTool(); window._dpadUpHoldStart = 0; window._dpadUpHoldFired = false; }'),
    'D-Pad Up must cycle melee tool immediately while sword/pickaxe/shovel is active'
  );
  // 3. D-Pad Up press while holstered pulls firearm right back up
  assert.ok(
    g.includes('} else if (player._firearmHolstered) {') &&
    g.includes('player._firearmHolstered = false;') &&
    g.includes('player.isArmed = true;'),
    'D-Pad Up press while holstered must pull firearm back up'
  );
  // 4. D-Pad Up hold (>= 450ms) while armed holsters firearm; short tap cycles melee tool
  assert.ok(
    g.includes('(millis() - window._dpadUpHoldStart) >= 450') &&
    g.includes('player._firearmHolstered = true;') &&
    g.includes('if (!window._dpadUpHoldFired && window._dpadUpHoldStart > 0) cycleMeleeTool();'),
    'D-Pad Up hold >= 450ms must holster firearm and short tap must cycle melee tool'
  );
});
