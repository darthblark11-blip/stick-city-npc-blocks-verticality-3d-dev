'use strict';
// Ally squad tactics: targets shared out, firing positions fanned and spaced.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const GAME = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');
const SRC = GAME.slice(GAME.indexOf('//  ALLY SQUAD TACTICS'), GAME.indexOf('function updateEntities() {'));

function load(search, world) {
  const sb = { Math, location: { search: search || '' }, enemiesList: world.list, player: world.player,
               shovelActorsVisible: world.visible || (() => true) };
  vm.createContext(sb);
  vm.runInContext(SRC.replace(/^const /gm, 'var '), sb);
  return sb;
}
function ally(x, y, slot, weapon) {
  return { x, y, isFriendly: true, hp: 100, allySlot: slot, currentWeapon: { name: weapon || 'ASSAULT RIFLE' },
           checkCol: () => false };
}
function hostile(x, y) { return { x, y, hp: 100 }; }
// 12 allies in a column south of 4 hostiles, the nearest of them dead ahead.
function battle() {
  const player = { x: 0, y: 400 };
  const foes = [hostile(0, -100), hostile(120, -160), hostile(-160, -180), hostile(60, -320)];
  const allies = [];
  for (let i = 0; i < 12; i++) allies.push(ally((i % 4) * 30 - 45, 200 + Math.floor(i / 4) * 30, i));
  return { player, foes, allies, list: allies.concat(foes) };
}
// Run the squad the way the game does: tally, then each ally on its slice.
function think(sb, w, rounds) {
  for (let r = 0; r < rounds; r++) {
    sb.allyTallyPressure();
    for (const a of w.allies) {
      const foe = sb.allyChooseFoe(a);
      if (foe !== a.allyFoe) { a.allyRangeScale = 1; a.allyEngage = null; }
      a.allyFoe = foe;
      sb.allyTallyPressure();
    }
  }
}

test('targets are shared out instead of the whole squad taking the nearest', () => {
  const w = battle(); const sb = load('', w);
  think(sb, w, 3);
  const per = new Map();
  for (const a of w.allies) per.set(a.allyFoe, (per.get(a.allyFoe) || 0) + 1);
  assert.equal(per.size, 4, 'every hostile is engaged');
  for (const [foe, n] of per) assert.ok(n <= 4, `${n} allies on one hostile`);
  // The old rule, for contrast: everyone on the nearest.
  const old = load('?squad=0', w);
  assert.equal(old.ALLY_SQUAD_ON, false);
});

test('an ally keeps its target unless another is clearly better', () => {
  const w = battle(); const sb = load('', w);
  think(sb, w, 3);
  const before = w.allies.map((a) => a.allyFoe);
  think(sb, w, 3);
  assert.deepEqual(w.allies.map((a) => a.allyFoe), before, 'stable once spread');
});

test('a hostile shooting at the player or this ally is preferred', () => {
  const w = battle(); const sb = load('', w);
  const a = w.allies[0];
  w.foes[3].aggroTarget = w.player;          // the far one is shooting at the player
  const near = sb.allyChooseFoe(a);
  w.foes[3].aggroTarget = null;
  assert.ok(near, 'picked something');
  // With the threat 1/0.7 x nearer in score, a mid-distance threat wins over
  // an unthreatening hostile only slightly closer.
  const b = ally(60, -150, 0); w.list.push(b);
  w.foes[1].aggroTarget = b;
  assert.equal(sb.allyChooseFoe(b), w.foes[1]);
});

test('firing positions sit at weapon range, fanned and spaced apart', () => {
  const w = battle(); const sb = load('', w);
  think(sb, w, 2);
  for (const a of w.allies) sb.allyPlanEngagement(a, a.allyFoe, true);
  for (const a of w.allies) {
    const ep = a.allyEngage, f = a.allyFoe;
    const r = Math.hypot(ep.x - f.x, ep.y - f.y);
    assert.ok(Math.abs(r - sb.allyPreferredRange(a)) < 1, `range ${r}`);
  }
  let minGap = Infinity;
  for (let i = 0; i < w.allies.length; i++) for (let j = i + 1; j < w.allies.length; j++) {
    const p = w.allies[i].allyEngage, q = w.allies[j].allyEngage;
    minGap = Math.min(minGap, Math.hypot(p.x - q.x, p.y - q.y));
  }
  assert.ok(minGap >= 69, `two firing positions ${minGap.toFixed(0)} apart`);
  // The shotgun closes in, the rifle stands off.
  const sg = ally(0, 300, 1, 'SHOTGUN'), rf = ally(0, 300, 2, 'ASSAULT RIFLE');
  assert.ok(sb.allyPreferredRange(sg) < sb.allyPreferredRange(rf));
});

test('positions inside solids are skipped', () => {
  const w = battle(); const sb = load('', w);
  const a = ally(0, 300, 0);
  let calls = 0;
  a.checkCol = (x, y) => { calls++; return calls === 1; };   // first candidate blocked
  const ep = sb.allyEngagePoint(a, w.foes[0]);
  const blocked = { x: w.foes[0].x + Math.cos(Math.atan2(400, 0)) * 380, y: w.foes[0].y + 380 };
  assert.ok(Math.hypot(ep.x - blocked.x, ep.y - blocked.y) > 1, 'moved off the blocked point');
});

test('an ally that cannot see its target closes in, and backs off again once it can', () => {
  const w = battle(); const sb = load('', w);
  const a = w.allies[0], f = w.foes[0];
  for (let i = 0; i < 30; i++) sb.allyPlanEngagement(a, f, false);
  assert.ok(a.allyRangeScale < 0.6, `range scale ${a.allyRangeScale}`);
  const blindR = Math.hypot(a.allyEngage.x - f.x, a.allyEngage.y - f.y);
  for (let i = 0; i < 40; i++) sb.allyPlanEngagement(a, f, true);
  const seenR = Math.hypot(a.allyEngage.x - f.x, a.allyEngage.y - f.y);
  assert.ok(seenR > blindR, 'stands off again');
  assert.ok(a.allyRangeScale <= 1);
});
