const { load } = require('./load.js');
function run(search) {
  const h = load({ seed: 21, search });
  const r = (c) => h.run(c);
  r(`player = new Character(0, 0, true, 'PLAYER'); player.isPlayer = true; doTick = true;
     viewLeft = -3000; viewRight = 3000; viewTop = -3000; viewBottom = 3000;
     var __stamps = new Map(), __stampFrame = new Map(), __gone = new Map(), __emits = 0;
     const __stamp = stampCorpse;
     stampCorpse = function (c) { const was = !!c._bodyStamped; __stamp(c);
       if (c._bodyStamped && !was) { __stamps.set(c, (__stamps.get(c) || 0) + 1); __stampFrame.set(c, frameCount); } };
     const __emit = emit; emit = function () { __emits++; return __emit.apply(this, arguments); };
     var __all = [];
     for (let i = 0; i < 24; i++) {
       const e = new Character(60 * i, 40 * (i % 4), false, i % 3 ? 'NORMAL' : 'ARMORED_STANDARD');
       const dTs = [0, 1, 2, 3, 4, 6, 7, 8, 10, 13, 14, 15];
       const dT = dTs[i % dTs.length], a = i * 0.7;
       try { corpses.push(new Corpse(e.x, e.y, e.moveAngle, e.aimAngle, e.shirtCol, e.pantsCol, dT, a, e.decals, e.currentWeapon, a, e.eType, e.bodyW, e.bodyH, e)); }
       catch (err) { console.log('dT', dT, 'construct failed:', String(err).slice(0, 120)); }
     }
     __all = corpses.slice();`);
  const n = r('__all.length');
  for (let f = 1; f <= 900; f++) {
    r(`frameCount = ${f}; updateCorpses(); for (const c of __all) if (!__gone.has(c) && corpses.indexOf(c) < 0) __gone.set(c, frameCount);`);
  }
  return {
    corpses: n,
    stampedOnce: r('__all.filter((c) => __stamps.get(c) === 1).length'),
    stampedTwice: r('__all.filter((c) => (__stamps.get(c) || 0) > 1).length'),
    stampFrames: r('JSON.stringify(__all.map((c) => __stampFrame.get(c) || -1))'),
    goneFrames: r('JSON.stringify(__all.map((c) => __gone.get(c) || -1))'),
    emits: r('__emits'),
    dTs: r('JSON.stringify(__all.map((c) => c.dT))'),
  };
}
const off = run('?corpseearly=0'), on = run('');
const sf = (x) => JSON.parse(x.stampFrames), gf = (x) => JSON.parse(x.goneFrames);
console.log('death types:', on.dTs);
console.log('corpses', on.corpses, '| stamped exactly once: off', off.stampedOnce, 'on', on.stampedOnce, '| twice: off', off.stampedTwice, 'on', on.stampedTwice);
const a = sf(off), b = sf(on);
let earlier = 0, same = 0, later = 0, saved = 0;
for (let i = 0; i < a.length; i++) { if (b[i] < a[i]) { earlier++; saved += a[i] - b[i]; } else if (b[i] === a[i]) same++; else later++; }
console.log('stamp frame vs before: earlier', earlier, 'same', same, 'later', later, '| body frames not redrawn:', saved);
console.log('left the list: same frame as before for', gf(off).filter((v, i) => v === gf(on)[i]).length, 'of', a.length);
console.log('effect particles emitted: off', off.emits, 'on', on.emits);
const ga = gf(off), gb = gf(on);
console.log('never left the list: off', ga.filter((v) => v < 0).length, 'on', gb.filter((v) => v < 0).length);
console.log('left earlier', ga.filter((v, i) => gb[i] < v).length, 'later', ga.filter((v, i) => gb[i] > v).length);
console.log('later stamps:', a.map((v, i) => b[i] > v ? `dT${JSON.parse(on.dTs)[i]}: ${v}->${b[i]}` : null).filter(Boolean).join(', '));
