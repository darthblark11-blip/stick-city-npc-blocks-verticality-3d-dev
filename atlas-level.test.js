'use strict';
// The frame atlas in a live level 1 fight at noon and at night: every figure
// and shadow the atlas pass predicted is copied from it in the depth pass,
// none drawn twice. (A shared shade descriptor used to carry the last
// figure's building boxes into the next figure's fingerprint.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const path = require('path');

function run(env) {
  const out = execFileSync(process.execPath, [path.join(__dirname, 'tools/headless/atlas-level.js'), '12', '14'],
    { env: { ...process.env, ...env }, encoding: 'utf8', maxBuffer: 1 << 26 });
  return JSON.parse(out.split('\n').filter(Boolean)[1]);
}

test('a live fight at noon: every predicted figure and shadow comes from the atlas', () => {
  const r = run({ LIVE: '1' });
  assert.equal(r.errors, 0, r.firstErr);
  assert.ok(r.hits > 100, `hits ${r.hits}`);
  assert.equal(r.misses, 0, JSON.stringify(r.why));
});

test('and at night, under the lamps', () => {
  const r = run({ LIVE: '1', NIGHT: '1' });
  assert.equal(r.errors, 0, r.firstErr);
  assert.ok(r.hits > 100, `hits ${r.hits}`);
  assert.equal(r.misses, 0, JSON.stringify(r.why));
});
