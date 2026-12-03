'use strict';
// Hold the aim one way and the camera moves round behind it (game.js,
// CAM_LEAN): after a moment's hold the 3D figures ease into a moved oblique
// camera -- lower behind the player aiming up, round behind him aiming left or
// right, lower in front of him aiming down -- and the walking camera's zoom
// eases out (in, aiming down). Letting go holds everything a moment, the
// look-ahead toward the aim included, before it eases home: a thumb moving
// between the HEAD, BODY and LEGS pads lifts the stick and lands it at zero.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./tools/headless/load.js');

const UP = -Math.PI / 2, DOWN = Math.PI / 2, RIGHT = 0, LEFT = Math.PI;
const REST = 0.20, FULL = 0.36, SIDE = 0.16;

function game(search = '') {
  const h = load({ search });
  const r = (c) => h.run(c);
  r(`player = { aimAngle: ${UP}, hp: 100, dead: false, mounted: false }; isDead = false;
     rightStick = { active: false, dx: 0, dy: 0, dist: 0 };
     frameCount = 1; deltaTime = 1000 / 60; cameraLeanReset(); 'ok'`);
  // `ms` of 60 fps frames as the walking camera runs them, with the aim held
  // at `angle` (null: let go); `live: false` is a killcam or cutscene camera.
  // `face` turns the figure without the stick, as walking does.
  const frames = (ms, angle, { dist = 0.6, live = true, face = null } = {}) => JSON.parse(r(`(() => {
    let low = Infinity, high = -Infinity;
    for (let t = 0; t < ${ms}; t += 1000 / 60) {
      ${angle === null ? 'rightStick.active = false; rightStick.dist = 0;'
                       : `rightStick.active = true; rightStick.dist = ${dist}; player.aimAngle = ${angle};`}
      ${face === null ? '' : `player.aimAngle = ${face};`}
      frameCount++; cameraLeanStep(${live});
      ${live ? 'const p = cameraAimPan(); low = Math.min(low, p); high = Math.max(high, p);' : ''}
    }
    return JSON.stringify({ tilt: Player3DRefinement.obliqueTilt(), side: Player3DRefinement.obliqueSide(),
      zoom: cameraLeanZoom(), pan: CAM_LEAN.pan, panAngle: CAM_LEAN.panAngle, low, high });
  })()`));
  return { r, frames };
}
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);

test('aiming up for a moment lowers the camera behind the player and widens the view', () => {
  const { frames } = game();
  let s = frames(450, UP);
  near(s.tilt, REST, 'no lean before the hold has lasted');
  near(s.zoom, 1, 'no zoom before the hold has lasted');
  s = frames(1500, UP);
  near(s.tilt, FULL, 'figures at the lowered tilt');
  near(s.side, 0, 'no sideways lean');
  near(s.zoom, 1 - 0.035, 'view eased out');
});

test('aiming down lowers it in front: the same figure tilt, and the view closes in', () => {
  const s = game().frames(2000, DOWN);
  near(s.tilt, FULL, 'figures at the lowered tilt');
  near(s.zoom, 1 + 0.025, 'view eased in');
});

test('aiming left or right slides it round behind the player and widens the view', () => {
  let s = game().frames(2000, RIGHT);
  near(s.side, SIDE, 'aiming right: tops move right, the camera to the west');
  near(s.tilt, REST, 'the usual tilt kept');
  near(s.zoom, 1 - 0.035, 'view eased out');
  s = game().frames(2000, LEFT);
  near(s.side, -SIDE, 'aiming left: tops move left, the camera to the east');
  near(s.tilt, REST, 'the usual tilt kept');
});

test('letting go holds the camera a moment, then eases it home', () => {
  const { frames } = game();
  frames(2000, UP, { dist: 0.8 });
  let s = frames(650, null);
  near(s.tilt, FULL, 'lean held');
  near(s.pan, 120, 'look-ahead held');
  s = frames(1500, null);
  near(s.tilt, REST, 'back to level');
  near(s.zoom, 1, 'zoom back');
  assert.ok(s.pan < 2, `look-ahead home: ${s.pan}`);
});

test('a thumb moving between the aim pads does not swing the camera in and out', () => {
  const { frames } = game();
  frames(2000, UP, { dist: 0.8 });
  // Lift, while the figure turns to face where it walks; land on the next
  // pad at zero; drag out again.
  const phases = [frames(250, null, { face: RIGHT }), frames(150, UP, { dist: 0 }), frames(200, UP, { dist: 0.8 })];
  for (const [i, s] of phases.entries()) {
    near(s.tilt, FULL, `lean held through the switch (phase ${i})`);
    assert.ok(s.low >= 120 - 1e-9, `look-ahead dipped to ${s.low} (phase ${i})`);
    near(s.panAngle, UP, `look-ahead still points up the screen (phase ${i})`);
  }
});

test('the look-ahead follows the stick out at once, and eases off it only after the hold', () => {
  const { frames } = game();
  let s = frames(1000 / 60, RIGHT, { dist: 0.5 });
  near(s.pan, 75, 'out at once');
  s = frames(500, RIGHT, { dist: 0.2 });
  near(s.pan, 75, 'held while the stick eases off');
  s = frames(2000, RIGHT, { dist: 0.2 });
  assert.ok(Math.abs(s.pan - 30) < 0.5, `settled on the lighter push: ${s.pan}`);
});

test('the lean eases in without a jump', () => {
  const { frames } = game();
  frames(600, UP);
  let last = REST;
  for (let i = 0; i < 80; i++) {
    const { tilt } = frames(1000 / 60, UP);
    assert.ok(tilt >= last && tilt - last < 0.004, `step ${i}: ${last} -> ${tilt}`);
    last = tilt;
  }
  near(last, FULL, 'reached the full lean');
});

test('a diagonal aim, a light touch, a mounted or dead player never moves it', () => {
  const { r, frames } = game();
  let s = frames(2500, -Math.PI / 4);
  near(s.tilt, REST, 'diagonal: tilt'); near(s.side, 0, 'diagonal: side');
  near(frames(2500, UP, { dist: 0.1 }).tilt, REST, 'stick barely pushed');
  r(`player.mounted = true; 'ok'`);
  near(frames(2500, UP).tilt, REST, 'mounted');
  r(`player.mounted = false; player.hp = 0; 'ok'`);
  near(frames(2500, UP).tilt, REST, 'dead');
});

test('once moved, the aim can drift off its axis; held round to the next side, the camera follows', () => {
  const { frames } = game();
  frames(2000, UP);
  let s = frames(1000, UP + 0.75);
  near(s.tilt, FULL, 'about 43 degrees off still counts as up');
  s = frames(400, RIGHT);
  near(s.tilt, FULL, 'not turned before the new side has been held');
  near(s.side, 0, 'no sideways lean yet');
  s = frames(1500, RIGHT);
  near(s.side, SIDE, 'round behind him to the west');
  near(s.tilt, REST, 'the usual tilt');
});

test('a flip from up to down keeps the camera lowered; the view swings once down has been held', () => {
  const { frames } = game();
  frames(2000, UP);
  let s = frames(400, DOWN);
  near(s.tilt, FULL, 'still lowered through the flip');
  near(s.zoom, 1 - 0.035, 'view not swung yet');
  s = frames(1500, DOWN);
  near(s.tilt, FULL, 'still lowered');
  near(s.zoom, 1 + 0.025, 'view swung to aiming-down');
});

test('a killcam or cutscene camera eases the lean out under it, and keeps no look-ahead back', () => {
  const { frames } = game();
  frames(2000, UP, { dist: 0.8 });
  near(frames(1000, UP, { live: false }).tilt, REST, 'level under another camera');
  const s = frames(1000 / 60, null);
  assert.ok(s.pan < 120, `look-ahead easing home at once: ${s.pan}`);
});

test('?camlean=0 leaves the figures at OBLIQUE_TILT and the zoom alone; ?camlean=1.5 scales it', () => {
  const off = game('?camlean=0').frames(2500, RIGHT);
  near(off.tilt, REST, 'tilt untouched');
  near(off.side, 0, 'side untouched');
  near(off.zoom, 1, 'zoom untouched');
  const more = game('?x=1&camlean=1.5').frames(2500, DOWN);
  near(more.tilt, REST + 0.16 * 1.5, 'tilt scaled');
  near(more.zoom, 1 + 0.025 * 1.5, 'zoom scaled');
});

test('the figures drawn through the live view take the moved camera', () => {
  const { r, frames } = game();
  const view = () => JSON.parse(r(`(() => {
    const v = Player3DRefinement.applyViewDepth({ enabled: true, offsetX: 0, offsetY: 0, height: 1000, invH: 0.001, pivotZ: 0 },
      null, null, { a: 2, b: 0, c: 0, d: 2, e: 720, f: 450 }, 4, 1440, 900, 2, 1, 36);
    return JSON.stringify({ x: v.offsetX / v.height, y: v.offsetY / v.height }); })()`));
  frames(2000, DOWN);
  let v = view();
  near(v.y, -FULL, 'camera toward the bottom of the screen'); near(v.x, 0, 'and not to the side');
  frames(2500, RIGHT);
  v = view();
  near(v.x, SIDE, 'camera toward the left of the screen'); near(v.y, -REST, 'and the usual tilt');
});
