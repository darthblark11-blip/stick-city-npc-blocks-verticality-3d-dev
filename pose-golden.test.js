'use strict';
// Every pose matrix a scripted squad produces must stay bit-for-bit what the
// original pose code produced. Speed work on player3DPose and Player3DMath
// is only acceptable if this holds: the fingerprint below was recorded from
// the code as it was before any of that work.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fingerprint } = require('./tools/headless/pose-fingerprint.js');
const ORIGINAL = '2c6b8628362ea1286d137a0ab332be32c2c863a577c842c7753701898b870d1d';
test('figure poses are bit-identical to the original pose code', () => {
  const fp = fingerprint();
  assert.equal(fp.parts, 30240, 'same number of posed parts');
  assert.equal(fp.hash, ORIGINAL, 'every matrix value of every part, every frame');
});
