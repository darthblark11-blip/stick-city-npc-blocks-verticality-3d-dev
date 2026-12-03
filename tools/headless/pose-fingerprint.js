'use strict';
// A fingerprint of every pose matrix a scripted squad produces over a run of
// frames: walking, idle sway, aiming, reloading, recoil, hit flash, six
// soldier types. Any change to how figures are posed -- one bit of one
// matrix -- changes it. Usage: node tools/headless/pose-fingerprint.js [ref]
// (ref: a git commit to fingerprint instead of the working tree).
const crypto = require('crypto');
const { load } = require('./load.js');
function fingerprint(sources) {
  const h = load({ seed: 7, sources });
  h.run(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true;
var __squad = [];
const kinds = ['NORMAL','ARMORED_STANDARD','ARMORED','NM0_ROOKIE','FEMALE_PISTOL','NORMAL'];
for (let i = 0; i < 24; i++) {
  const c = new Character(100 + i * 31, 40 + (i % 7) * 23, false, kinds[i % kinds.length]);
  c.isMilitary = i % 4 !== 3; c.isFriendly = i % 2 === 0;
  c.isMoving = i % 3 !== 1; c.gait = c.isMoving ? 0.3 + (i % 4) * 0.2 : 0; c.walkCycle = i * 0.7;
  c.aimAngle = i * 0.37; c.moveAngle = i * 0.21; c.hitFlash = i % 9 === 0 ? 3 : 0;
  if (i % 5 === 0) c.reloadTimer = 40;
  if (i % 7 === 0) c.weaponKick = 2;
  __squad.push(c);
}`);
  const hash = crypto.createHash('sha256');
  let parts = 0;
  for (let f = 1; f <= 60; f++) {
    h.run(`frameCount = ${f}; for (const c of __squad) { c.walkCycle += c.isMoving ? 0.2 : 0; c.aimAngle += 0.013; if (c.reloadTimer > 0) c.reloadTimer--; }`);
    const snaps = h.run(`__squad.map((c) => player3DPose(c))`);
    for (const s of snaps) for (const p of s.parts) {
      parts++;
      hash.update(p.mesh + '|' + p.part + '|');
      hash.update(Buffer.from(Float64Array.from(p.matrix).buffer));
    }
  }
  return { hash: hash.digest('hex'), parts };
}
module.exports = { fingerprint };
if (require.main === module) {
  const ref = process.argv[2];
  const sources = ref ? { 'game.js': require('child_process').execSync(
    `git show ${ref}:game.js`, { cwd: require('path').resolve(__dirname, '..', '..'), maxBuffer: 1 << 30 }).toString() } : undefined;
  console.log(JSON.stringify(fingerprint(sources)));
}
