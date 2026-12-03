'use strict';
// Hold the aim straight up or down and the camera drops a few degrees
// (game.js, CAM_LEAN): after a moment's hold the 3D figures ease into a lower
// oblique tilt -- more back when aiming up, more chest and face when aiming
// down -- and the walking camera's zoom eases out (up) or in (down). Let go and
// it eases back to level.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./tools/headless/load.js');

const UP = -Math.PI / 2, DOWN = Math.PI / 2, RIGHT = 0;
const REST = 0.20, FULL = 0.36;

function game(search = '') {
  const h = load({ search });
  const r = (c) => h.run(c);
  r(`player = { aimAngle: ${UP}, hp: 100, dead: false, mounted: false }; isDead = false;
     rightStick = { active: false, dx: 0, dy: 0, dist: 0 };
     frameCount = 1; deltaTime = 1000 / 60; cameraLeanReset(); 'ok'`);
  // `ms` of 60 fps frames with the aim held at `angle` (null: let go), on the
  // walking camera unless `live` is false (a killcam or a cutscene).
  const frames = (ms, angle, { dist = 0.6, live = true } = {}) => JSON.parse(r(`(() => {
    for (let t = 0; t < ${ms}; t += 1000 / 60) {
      ${angle === null ? 'rightStick.active = false; rightStick.dist = 0;'
                       : `rightStick.active = true; rightStick.dist = ${dist}; player.aimAngle = ${angle};`}
      frameCount++; cameraLeanStep(${live});
    }
    return JSON.stringify({ tilt: Player3DRefinement.obliqueTilt(), zoom: cameraLeanZoom() });
  })()`));
  return { r, frames };
}
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);

test('aiming up for a moment lowers the camera behind the player and widens the view; letting go levels it', () => {
  const { frames } = game();
  let s = frames(450, UP);
  near(s.tilt, REST, 'no lean before the hold has lasted');
  near(s.zoom, 1, 'no zoom before the hold has lasted');
  s = frames(1500, UP);
  near(s.tilt, FULL, 'figures at the lowered tilt');
  near(s.zoom, 1 - 0.035, 'view eased out');
  s = frames(200, null);
  near(s.tilt, FULL, 'a moment off the stick (a re-grip) keeps it');
  s = frames(1100, null);
  near(s.tilt, REST, 'back to level');
  near(s.zoom, 1, 'zoom back');
});

test('aiming down lowers it in front: the same figure tilt, and the view closes in', () => {
  const { frames } = game();
  const s = frames(2000, DOWN);
  near(s.tilt, FULL, 'figures at the lowered tilt');
  near(s.zoom, 1 + 0.025, 'view eased in');
});

test('the lean eases in and out without a jump', () => {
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

test('aiming to the side, a light touch, a mounted or dead player never lowers it', () => {
  const { r, frames } = game();
  near(frames(2500, RIGHT).tilt, REST, 'aiming to the side');
  near(frames(2500, UP, { dist: 0.1 }).tilt, REST, 'stick barely pushed');
  r(`player.mounted = true; 'ok'`);
  near(frames(2500, UP).tilt, REST, 'mounted');
  r(`player.mounted = false; player.hp = 0; 'ok'`);
  near(frames(2500, UP).tilt, REST, 'dead');
});

test('once lowered, the aim can drift off vertical; swinging it to the side levels it', () => {
  const { frames } = game();
  frames(2000, UP);
  near(frames(1000, UP + 0.75).tilt, FULL, 'about 43 degrees off vertical keeps it');
  near(frames(1500, UP + 1.2).tilt, REST, 'about 69 degrees off levels it');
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

test('a killcam or cutscene camera eases the lean out under it', () => {
  const { frames } = game();
  frames(2000, UP);
  near(frames(1000, UP, { live: false }).tilt, REST, 'level under another camera');
});

test('?camlean=0 leaves the figures at OBLIQUE_TILT and the zoom alone; ?camlean=1.5 scales it', () => {
  const off = game('?camlean=0').frames(2500, UP);
  near(off.tilt, REST, 'tilt untouched');
  near(off.zoom, 1, 'zoom untouched');
  const more = game('?x=1&camlean=1.5').frames(2500, DOWN);
  near(more.tilt, REST + 0.16 * 1.5, 'tilt scaled');
  near(more.zoom, 1 + 0.025 * 1.5, 'zoom scaled');
});

test('the figures drawn through the live view take the lowered tilt', () => {
  const { r, frames } = game();
  frames(2000, DOWN);
  const ratio = Number(r(`(() => {
    const v = Player3DRefinement.applyViewDepth({ enabled: true, offsetX: 0, offsetY: 0, height: 1000, invH: 0.001, pivotZ: 0 },
      null, null, { a: 2, b: 0, c: 0, d: 2, e: 720, f: 450 }, 4, 1440, 900, 2, 1, 36);
    return v.offsetY / v.height; })()`));
  near(ratio, -FULL, 'camera offset toward the bottom of the screen');
});
