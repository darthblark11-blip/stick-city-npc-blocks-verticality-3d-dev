'use strict';
// Terrain chunks bake a step at a time, spread over frames (ChunkManager.stepBake),
// and read no pixels back. A bake spread over frames -- several chunks' steps
// interleaved -- must draw exactly what each chunk's bake does done whole:
// tools/headless/terrain-perf.js fingerprints every call made on a bake's
// buffers and every pixel written, as it would show.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const path = require('path');

const run = (env) => execFileSync(process.execPath, [path.join(__dirname, 'tools/headless/terrain-perf.js')],
  { env: { ...process.env, HEADLESS_NATIVE: '1', LEVEL: '2', RING: '3', MAX: '10', ...env }, encoding: 'utf8', maxBuffer: 1 << 26 });
const prints = (out) => out.split('\n').filter((l) => l.startsWith('fp ')).map((l) => l.split(' ').slice(0, 3).join(' '));

test('forest chunks baked in interleaved steps draw what whole bakes draw, and read nothing back', () => {
  const whole = prints(run({ EQUIV: '1', ADOPT_FIRST: '1' }));
  const staged = prints(run({ EQUIV: '1', STAGED: '1' }));
  assert.equal(whole.length, 10, 'ten chunks baked');
  assert.ok(new Set(whole.map((l) => l.split(' ')[2])).size >= 5, 'fingerprints tell chunks apart');
  assert.deepEqual(staged, whole);
  const steps = JSON.parse(run({ STAGED: '1' }).split('\n').find((l) => l.startsWith('{"steps"')));
  assert.equal(steps.reads, 0, 'pixels read back during bakes');
  assert.ok(steps.steps > 10, `bakes split into steps (${steps.steps})`);
});
