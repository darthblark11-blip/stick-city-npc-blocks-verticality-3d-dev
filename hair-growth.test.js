'use strict';
// The player's hair grows (game.js, HAIR THAT GROWS; the growth model, meshes
// and physics are in player3d-refinement.js). These run the game's side
// headless: the clock grows it without touching the actor every frame, cuts
// only shorten, the grooming card fits a phone held sideways, saves carry it,
// the 3D player and his corpse wear it, the physics sleeps on a buzz cut, and
// the HUD portrait repaints only the frames it shows.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./tools/headless/load.js');

function game(search = '') {
  const h = load({ search });
  const r = (c) => h.run(c);
  r(`Player3DRefinement.registerMeshes(PLAYER3D_ASSET);
     player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; player.hp = 100; isDead = false;
     isPaused = false; pauseMenuState = 'MAIN'; frameCount = 1; deltaTime = 1000 / 60;
     // The pause menu's input latch reads sticks and pads setup() builds; it is
     // the ordinary pause's, called the same way, and not what is tested here.
     consumePauseControlInputs = () => {}; millis = () => 0;
     resetPlayerHairState(); 'ok'`);
  const j = (c) => JSON.parse(r(`JSON.stringify(${c})`));
  const hairParts = () => j(`player3DPose(player).parts.filter(p => /player_(hair|beard)/.test(p.part)).map(p => p.part + ':' + p.mesh)`);
  return { r, j, hairParts };
}
const center = (b) => [b.x + b.w / 2, b.y + b.h / 2];

test('a run opens on the tactical crop and a bare chin, and the days grow both', () => {
  const { r, j } = game();
  assert.deepEqual(j('[player.hairStageIndex, player.beardStageIndex, player.hairBaseCol]'), [4, 0, [34, 28, 26]]);
  r('advancePlayerHairByDays(3.5)');
  assert.equal(j('player.beardStageIndex'), 1, 'shadow stubble after three and a half days');
  r('advancePlayerHairByDays(61)');
  assert.deepEqual(j('[player.hairStageIndex, player.beardStageIndex]'), [5, 3],
    'two months on: the crop has gone shaggy and the stubble is a short beard');
  assert.deepEqual(j('[getPlayerHairInfo().headLabel, getPlayerHairInfo().beardLabel]'), ['SHAGGY OVERGROWN', 'SHORT BEARD']);
});

test('the clock leaves the actor alone frame to frame, and re-syncs once the hair has grown', () => {
  const { r, j } = game();
  r(`globalThis.__syncs = 0;
     const api = Player3DRefinement, f = api.applyPlayerHairGrowthToActor;
     api.applyPlayerHairGrowthToActor = (...a) => (globalThis.__syncs++, f(...a)); 'ok'`);
  r('for (let i = 0; i < 3600; i++) advancePlayerHairByDays((1000 / 60) / DAY_MS); "ok"');
  assert.equal(j('__syncs'), 0, 'a real minute of frames: nothing re-evaluated');
  r('for (let i = 0; i < 7200; i++) advancePlayerHairByDays((1000 / 60) / DAY_MS); "ok"');
  assert.equal(j('__syncs'), 1, 'three real minutes: once');
});

test('?hairstage puts the hair at a stage; ?hairrate speeds the growth but not the calendar, and is not saved', () => {
  const { r, j } = game('?hairstage=8,5&hairrate=100');
  assert.deepEqual(j('[player.hairStageIndex, player.beardStageIndex]'), [8, 5]);
  const before = j('[playerHairState.headDays, playerHairState.calendarDays]');
  r('advancePlayerHairByDays(1)');
  const after = j('[playerHairState.headDays, playerHairState.calendarDays]');
  assert.ok(Math.abs(after[0] - before[0] - 100) < 1e-6, 'a hundred days of hair');
  assert.ok(Math.abs(after[1] - before[1] - 1) < 1e-9, 'one day of calendar');
  assert.equal(j('serializeCurrentPlayerHair().growthRate'), 1);
  // A loaded save gets the URL stages too, so the switch works on "continue".
  r(`restoreCurrentPlayerHair(Player3DRefinement.serializePlayerHairState(Player3DRefinement.createPlayerHairState({ headDays: 10 })))`);
  assert.equal(j('player.hairStageIndex'), 8);
});

test("Dad's tablet and the barber open the same chair: it fits a phone held sideways, cuts only shorten, tones recolour", () => {
  const { r, j } = game('?hairstage=9,6');
  r(`width = 805; height = 411; openPlayerGroomingMenu('TABLET'); 'ok'`);
  assert.deepEqual(j('[isPaused, pauseMenuState]'), [true, 'GROOMING']);
  const layout = () => j(`(() => { const L = playerGroomingLayout(); const pick = (b) => ({ id: b.id, label: b.label,
    x: b.x, y: b.y, w: b.w, h: b.h, disabled: !!b.disabled });
    return { s: L.s, actions: L.actions.map(pick), swatches: L.swatches.map(pick), back: pick(L.backBtn) }; })()`);
  let L = layout();
  const rects = [...L.actions, ...L.swatches, L.back];
  for (const b of rects) {
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 805 && b.y + b.h <= 411, `${b.id || b.label} on screen`);
  }
  for (let a = 0; a < rects.length; a++) for (let b = a + 1; b < rects.length; b++) {
    const p = rects[a], q = rects[b];
    const overlap = p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
    assert.ok(!overlap, `${p.id || p.label} clear of ${q.id || q.label}`);
  }
  assert.ok(L.s > 0.95, 'barely scaled on a phone');
  const tap = (id) => {
    const b = [...layout().actions, ...layout().swatches].find((q) => q.id === id) || layout().back;
    const [x, y] = center(b);
    r(`handlePlayerGroomingClicks(${x}, ${y})`);
  };
  tap('TRIM_HAIR');
  assert.equal(j('player.hairStageIndex'), 8, 'a trim takes off a stage');
  tap('SHORT_CROP');
  assert.equal(j('player.hairStageIndex'), 3);
  tap('BUZZ_HAIR');
  assert.equal(j('player.hairStageIndex'), 2);
  tap('SHORT_CROP');
  assert.equal(j('player.hairStageIndex'), 2, 'a crop cannot lengthen a buzz cut');
  tap('TRIM_BEARD');
  assert.equal(j('player.beardStageIndex'), 5);
  tap('AUBURN');
  assert.deepEqual(j('player.hairBaseCol'), [124, 52, 32]);
  L = layout();
  assert.equal(L.back.label, 'BACK');
  tap('BACK');
  assert.deepEqual(j('[isPaused, pauseMenuState]'), [true, 'TABLET'], 'back to the tablet');
  // The barber: DONE goes back to the street.
  r(`pauseMenuState = 'MAIN'; isPaused = false; openPlayerGroomingMenu(null); 'ok'`);
  assert.equal(layout().back.label, 'DONE');
  tap('CLEAN_SHAVE');
  assert.deepEqual(j('[player.hairStageIndex, player.beardStageIndex]'), [0, 0]);
  assert.equal(layout().actions.filter((b) => !b.disabled).length, 0, 'nothing left to cut');
  tap('BACK');
  assert.deepEqual(j('[isPaused, pauseMenuState]'), [false, 'MAIN']);
});

test('the gamepad and the tablet list see the chair as well', () => {
  const { r, j } = game();
  r(`width = 805; height = 411; isPaused = true; pauseMenuState = 'TABLET'; 'ok'`);
  const ids = (c) => j(`(() => { const s = controllerPauseScreen(); const list = s.buttons || s.items || s.entries || []; return list.map(b => b.id); })()`);
  assert.ok(ids().includes('GROOMING'), 'GROOMING & HAIR on the tablet');
  r(`pauseMenuState = 'GROOMING'; 'ok'`);
  const g = ids();
  for (const id of ['TRIM_HAIR', 'CLEAN_SHAVE', 'COLOR:AUBURN', 'BACK']) assert.ok(g.includes(id), id);
});

test('a save carries the hair; a save from before hair existed opens on the crop', () => {
  const { r, j } = game();
  r(`PLAYER_HAIR.setStages(7, 4); setPlayerHairColor('SANDY');
     globalThis.__saved = JSON.parse(JSON.stringify(serializeCurrentPlayerHair())); resetPlayerHairState(); 'ok'`);
  assert.equal(j('player.hairStageIndex'), 4);
  r('restoreCurrentPlayerHair(__saved)');
  assert.deepEqual(j('[player.hairStageIndex, player.beardStageIndex, player.hairBaseCol]'), [7, 4, [164, 132, 78]]);
  r('restoreCurrentPlayerHair(undefined)');
  assert.deepEqual(j('[player.hairStageIndex, player.beardStageIndex]'), [4, 0]);
});

test('the 3D player wears it, a cowboy hat covers the head but not the beard, and his corpse keeps it', () => {
  const { r, j, hairParts } = game();
  assert.deepEqual(hairParts(), ['player_hair:player_hair_tactical']);
  r('PLAYER_HAIR.setStages(0, 0)');
  assert.deepEqual(hairParts(), [], 'shaved: nothing');
  r('PLAYER_HAIR.setStages(9, 6)');
  const long = hairParts();
  for (const p of ['player_hair:player_hair_mane_parted', 'player_hair_drape:player_hair_drape_arch',
    'player_hair_drape_mid:player_hair_tail_mid', 'player_hair_lock_l:player_hair_curtain_lock',
    'player_beard:player_beard_long', 'player_beard_tail:player_beard_tail_dynamic']) assert.ok(long.includes(p), p);
  r('cowboySuitEquipped = true');
  const hat = hairParts();
  assert.ok(!hat.some((p) => p.startsWith('player_hair')), 'hat covers the hair');
  assert.ok(hat.includes('player_beard:player_beard_long'), 'beard still shows');
  r('cowboySuitEquipped = false');
  const corpse = j(`(() => { const q = player3DCorpseProxy({ id: figureIdentity(player), eT: 'NORMAL', bW: 21, bH: 27 });
    return [q.hairStageIndex, q.beardStageIndex, q.hairBaseCol]; })()`);
  assert.deepEqual(corpse, [9, 6, [34, 28, 26]]);
  const npc = j(`(() => { const e = new Character(60, 0, false, 'NORMAL'); e.hairStageIndex = 9;
    return [player3DPose(e).parts.some(p => /player_(hair|beard)/.test(p.part)), figureIdentity(e).hairStageIndex]; })()`);
  assert.deepEqual(npc, [false, 0], 'nobody else grows the player\'s hair');
});

test('the hair physics sleeps on a buzz cut, wakes for long hair, follows the wind, holds still in a pause and indoors', () => {
  const { r, j } = game();
  const frames = (n) => r(`for (let i = 0; i < ${n}; i++) { frameCount++; updateCurrentPlayerHairPhysics(player, 0, 0); } 'ok'`);
  r('PLAYER_HAIR.setStages(2, 0)');
  frames(5);
  assert.equal(j('player._playerHairPhysics'), null, 'buzz cut: nothing to run');
  r('PLAYER_HAIR.setStages(9, 6); PLAYER_HAIR.setWind(0, 180, 0.8)');
  frames(90);
  assert.ok(j('player._playerHairPhysics.backMid.y') > 0.3, 'a crosswind blows the back of it aside');
  r('isPaused = true');
  const held = j('player._playerHairPhysics.backMid');
  frames(30);
  assert.deepEqual(j('player._playerHairPhysics.backMid'), held, 'a pause holds it');
  r(`isPaused = false; PLAYER_HAIR.setWind(null); frontierSaloonIsInside = () => true; 'ok'`);
  frames(10);
  assert.deepEqual(j('[player._playerHairPhysics.windWx, player._playerHairPhysics.windWy]'), [0, 0], 'no breeze indoors');
});

test('the HUD portrait repaints only the frames it shows after a change, and one more a frame behind', () => {
  const { r, j } = game();
  r(`initHudHeadWidget(); globalThis.__ctx = { drawImage() {} }; 'ok'`);
  assert.equal(j('_hudHeadHair.pending'), 0, 'built with the hair it has');
  r(`PLAYER_HAIR.setStages(4, 0)`);
  assert.equal(j('_hudHeadHair.pending'), 0, 'the same hair again: nothing to repaint');
  r(`trimPlayerHair('buzz_hair')`);
  assert.equal(j('_hudHeadHair.pending'), 380, 'a cut marks every frame');
  r(`_hudHead.srcX = 3 * 128; _hudHead.srcY = 2 * 128; drawHudHeadWidget(__ctx, 0, 0, 64)`);
  assert.equal(j('_hudHeadHair.stale[2 * 20 + 3]'), 0, 'the frame on show first');
  assert.equal(j('_hudHeadHair.pending'), 378);
  r(`for (let i = 0; i < 378; i++) drawHudHeadWidget(__ctx, 0, 0, 64); 'ok'`);
  assert.equal(j('_hudHeadHair.pending'), 0, 'the rest catch up within about six seconds');
});

test('the portrait painter draws every hair and beard stage, in every kind of frame, with finite geometry', () => {
  const { r, j } = game();
  const res = j(`(() => {
    const bad = [];
    const ctx = () => new Proxy({}, {
      get(t, k) {
        if (k in t) return t[k];
        return (...args) => {
          for (const a of args) if (typeof a === 'number' && !Number.isFinite(a)) bad.push(String(k));
          if (k === 'createRadialGradient' || k === 'createLinearGradient') return { addColorStop() {} };
          if (k === 'measureText') return { width: 0 };
          return undefined;
        };
      },
      set(t, k, v) { t[k] = v; return true; },
    });
    let frames = 0, stagesSeen = [];
    for (let hs = 0; hs <= 9; hs++) for (let bs = 0; bs <= 6; bs++) {
      PLAYER_HAIR.setStages(hs, bs);
      for (let s = 0; s < HUD_HEAD_STATE_COUNT; s++) for (const f of [0, 2]) {
        paintHudHeadFallbackFrame(ctx(), 0, 0, s, (s + hs) % 5, f); frames++;
      }
      stagesSeen.push(_hudHeadHair.paint.head * 10 + _hudHeadHair.paint.beard);
    }
    return { bad: bad.slice(0, 5), frames, stagesSeen: stagesSeen.length, last: stagesSeen[stagesSeen.length - 1] };
  })()`);
  assert.deepEqual(res.bad, []);
  assert.equal(res.frames, 10 * 7 * 19 * 2);
  assert.equal(res.last, 96, 'painted with the hair it was given');
});

test('the frontier barber: a door on the street below its south front, and its prompt opens the chair', () => {
  const { r, j } = game();
  const b = j('FRONTIER_TOWN_LANDMARKS.barber');
  assert.equal(b.door.x, b.x);
  assert.ok(b.door.y > b.y + b.h / 2 + 20, 'outside the footprint, on the boardwalk');
  assert.deepEqual(j('frontierSaloonSites().barber'), b.door);
  r(`_frontierSaloonPrompt = { kind: 'BARBER' }; frontierSaloonContext = () => true; updateFrontierSaloonActivity = () => {}; 'ok'`);
  assert.equal(j('frontierSaloonButtons()[0].label'), 'VISIT THE BARBER');
  r('interactFrontierSaloonActivity()');
  assert.deepEqual(j('[isPaused, pauseMenuState, playerHairGroomingReturnState]'), [true, 'GROOMING', null]);
});
