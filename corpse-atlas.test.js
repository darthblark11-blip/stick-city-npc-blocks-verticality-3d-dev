'use strict';
// The corpse atlas: a pile of bodies in every state the guns leave them in
// (death types 0-20 and blasts), drawn by updateCorpses() with the corpse
// atlas on and off. Same draw, call for call; same corpse state every frame;
// every model draw of a body comes from the atlas; the atlas pass spawns no
// particle and draws no random number.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const path = require('path');

function run(env) {
  const out = execFileSync(process.execPath, [path.join(__dirname, 'tools/headless/corpse-atlas.js'), '30'],
    { env: { ...process.env, HEADLESS_NATIVE: '1', ...env }, encoding: 'utf8', maxBuffer: 1 << 26 });
  return JSON.parse(out.split('\n').filter(Boolean).pop());
}

test('bodies come from the atlas, drawn exactly as without it', () => {
  const on = run({}), off = run({ CORPSE_ATLAS: '0' });
  assert.ok(on.corpses >= 15, `corpses ${on.corpses}`);
  assert.ok(on.hits - off.hits > 500, `atlas hits ${on.hits - off.hits}`);
  assert.equal(on.misses, 0, JSON.stringify(on.why));
  assert.equal(on.randoms, 0, 'random numbers drawn by the atlas pass');
  assert.equal(on.particlesAdded, 0, 'particles spawned by the atlas pass');
  assert.equal(on.steps, off.steps);
  assert.equal(on.trace, off.trace, 'the corpse draw differs with the atlas on');
  assert.equal(on.state, off.state, 'corpse state differs with the atlas on');
});
