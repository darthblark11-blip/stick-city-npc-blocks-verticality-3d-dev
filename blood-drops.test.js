'use strict';
// Ballistic blood: every drop that flies comes down and is baked into the
// ground (or joins standing liquid) -- no blood disappears; an explosion
// death throws its whole bucket; gore lies baked in the body layer; and the
// emitters draw nothing from the shared random sequence; a kill's blood and
// gore explode from the killshot point in a cone along the shot.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const path = require('path');

test('blood drops all land and bake; explosion deaths throw a bucket; no random() draws', () => {
  const out = execFileSync(process.execPath, [path.join(__dirname, 'tools/headless/blood-drops.js')],
    { env: { ...process.env, HEADLESS_NATIVE: '1' }, encoding: 'utf8', maxBuffer: 1 << 26 });
  const r = JSON.parse(out.trim().split('\n').pop());
  assert.equal(r.lost, 0, 'drops gone without landing');
  assert.equal(r.waiting, 0, 'marks never baked');
  assert.ok(r.drops > 300, `drops ${r.drops}`);
  assert.ok(r.landed + r.goreBaked + r.wallHits >= r.drops, `landed ${r.landed} + gore ${r.goreBaked} + walls ${r.wallHits} of ${r.drops}`);
  assert.equal(r.wallPending, 0, 'wall hits never splashed');
  assert.ok(r.marks >= r.landed * 0.8, `marks ${r.marks} for ${r.landed} landings`);
  assert.equal(r.burst, 210, 'an explosion death throws its bucket');
  assert.ok(r.goreBaked >= 40 && r.bodyLayer && r.floorLayer, 'gore baked into the body layer');
  assert.equal(r.randoms, 0, 'random() draws by the WOUND_BLOOD init and the burst');
  // A kill's blood explodes from the killshot point in a cone, not round the body.
  assert.ok(r.coneLanded >= 85, `cone pieces landed ${r.coneLanded}`);
  assert.ok(r.inCone >= r.coneLanded * 0.85, `in the cone ${r.inCone} of ${r.coneLanded}`);
  assert.equal(r.behindShot, 0, 'pieces landed behind the killshot');
});
