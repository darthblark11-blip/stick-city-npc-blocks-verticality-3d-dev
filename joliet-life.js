/* Joliet Living District — Witness 911, Police Response, Search Perimeter & HOT Meter
 *
 * Rules:
 *   - Cops are CITY_NEUTRAL_M with cityCop=true (holstered by default; widened
 *     3D pistol rendering when armed/responding).
 *   - Cops do NOT patrol on foot randomly. They only guard government building
 *     perimeters (courthouses, police dept, library, city hall) during business
 *     hours (08:00 - 17:00).
 *   - Civilians ONLY call the cops if they witness a kill.
 *   - Witnesses flee away from the kill site & player to establish safety first,
 *     then dial/text (PHONE_HOLD / PHONE_TEXT) and call (PHONE to ear).
 *   - Once a 911 call completes, cops have a 30-second (30,000 ms) response time.
 *   - Responding cops check the kill area and spread out into a small search
 *     perimeter (radius 220u).
 *   - While the player is inside an active search perimeter, a "HOT" meter shows
 *     how long the search remains. When the meter reaches 0, the player is good
 *     in that area.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.JolietLife = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const RESPONSE_DELAY_MS = 30000;   // 30 real seconds (~30 in-game minutes)
  const SEARCH_DURATION_MS = 30000;  // 30s active search perimeter ("HOT" meter)
  const SEARCH_RADIUS = 220;
  const WITNESS_SIGHT_RANGE = 420;
  const WITNESS_SAFE_DIST = 260;
  const WITNESS_CALL_MS = 3600;      // 1.1s dial/text (PHONE_HOLD/PHONE_TEXT) + 2.5s call (PHONE)
  const BUSINESS_OPEN_H = 8;
  const BUSINESS_CLOSE_H = 17;

  const state = {
    dispatches: [],     // { id, x, y, remainingMs, spawned }
    searchZones: [],    // { id, x, y, radius, remainingMs, durationMs, copIds }
    nextId: 1
  };

  function reset() {
    state.dispatches.length = 0;
    state.searchZones.length = 0;
    state.nextId = 1;
  }

  function isBusinessHours(hour) {
    const h = Number(hour);
    if (!Number.isFinite(h)) return true;
    const norm = ((h % 24) + 24) % 24;
    return norm >= BUSINESS_OPEN_H && norm < BUSINESS_CLOSE_H;
  }

  // Triggered strictly when an NPC is killed in the Joliet district.
  // Nearby living non-cop civilians become witnesses and flee to safety first.
  function notifyKill(killX, killY, victim, entities) {
    if (!Array.isArray(entities)) return 0;
    let count = 0;
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e || e === victim || e.isPlayer || e.dead || !(e.hp > 0) || e.knockedOut) continue;
      if (!e.isCityCivilian || e.cityCop) continue;
      const d = Math.hypot((e.x || 0) - killX, (e.y || 0) - killY);
      if (d > WITNESS_SIGHT_RANGE) continue;
      if (!e._jolietWitness) {
        e._jolietWitness = {
          state: 'FLEE',
          killX,
          killY,
          fleeMs: 0,
          callMs: 0,
          useTextPose: ((e.citySeed || i) & 1) === 1,
          reported: false
        };
      } else {
        e._jolietWitness.state = 'FLEE';
        e._jolietWitness.killX = killX;
        e._jolietWitness.killY = killY;
        e._jolietWitness.fleeMs = 0;
        e._jolietWitness.callMs = 0;
        e._jolietWitness.reported = false;
      }
      count++;
    }
    return count;
  }

  // Schedules a 30-second police dispatch at (x, y), deduplicating nearby pending calls.
  function scheduleDispatch(x, y) {
    for (let i = 0; i < state.dispatches.length; i++) {
      const d = state.dispatches[i];
      if (Math.hypot(d.x - x, d.y - y) < SEARCH_RADIUS * 0.85) return d;
    }
    for (let i = 0; i < state.searchZones.length; i++) {
      const z = state.searchZones[i];
      if (Math.hypot(z.x - x, z.y - y) < z.radius * 0.85) {
        // Refresh active search if a new kill is reported inside it
        z.remainingMs = z.durationMs;
        return null;
      }
    }
    const entry = {
      id: state.nextId++,
      x,
      y,
      remainingMs: RESPONSE_DELAY_MS,
      spawned: false
    };
    state.dispatches.push(entry);
    return entry;
  }

  function createSearchZone(x, y, id) {
    const zone = {
      id: id || state.nextId++,
      x,
      y,
      radius: SEARCH_RADIUS,
      remainingMs: SEARCH_DURATION_MS,
      durationMs: SEARCH_DURATION_MS
    };
    state.searchZones.push(zone);
    return zone;
  }

  // Updates a witnessing civilian:
  //   FLEE    -> runs away from kill site & player until safe distance reached
  //   CALLING -> stops, dials/texts (PHONE_HOLD or PHONE_TEXT) then holds PHONE to ear
  //   DONE    -> resumes normal ambient life after 911 dispatch is queued
  // Returns a steering/activity intent object (mutated on e._jolietIntent, zero allocs) or null.
  function updateWitness(e, player, dtMs) {
    const w = e && e._jolietWitness;
    if (!w || w.state === 'DONE') return null;
    if (e.dead || !(e.hp > 0) || e.knockedOut) {
      w.state = 'DONE';
      return null;
    }
    const intent = e._jolietIntent || (e._jolietIntent = { mode: 'NONE', vx: 0, vy: 0, aim: 0 });
    const px = player ? (player.x || 0) : w.killX;
    const py = player ? (player.y || 0) : w.killY;
    const dKill = Math.hypot((e.x || 0) - w.killX, (e.y || 0) - w.killY);
    const dPlayer = Math.hypot((e.x || 0) - px, (e.y || 0) - py);

    if (w.state === 'FLEE') {
      w.fleeMs += dtMs;
      const safe = (dKill >= WITNESS_SAFE_DIST && dPlayer >= WITNESS_SAFE_DIST * 0.85)
        || (w.fleeMs >= 4500 && dPlayer >= 170);
      if (safe) {
        w.state = 'CALLING';
        w.callMs = 0;
        if (!e.cityActivity) {
          e.cityActivity = { kind: w.useTextPose ? 'PHONE_TEXT' : 'PHONE_HOLD', phase: 'USE', timeMs: 0, durationMs: WITNESS_CALL_MS, cycle: 0 };
        } else {
          e.cityActivity.kind = w.useTextPose ? 'PHONE_TEXT' : 'PHONE_HOLD';
          e.cityActivity.phase = 'USE';
          e.cityActivity.timeMs = 0;
          e.cityActivity.durationMs = WITNESS_CALL_MS;
        }
        intent.mode = 'CALLING';
        intent.vx = 0;
        intent.vy = 0;
        return intent;
      }
      // Run directly away from the closer threat (player or kill site)
      const tx = dPlayer < dKill ? px : w.killX;
      const ty = dPlayer < dKill ? py : w.killY;
      let ax = (e.x || 0) - tx;
      let ay = (e.y || 0) - ty;
      const alen = Math.hypot(ax, ay) || 1;
      ax /= alen; ay /= alen;
      intent.mode = 'FLEE';
      intent.vx = ax * 2.8;
      intent.vy = ay * 2.8;
      intent.aim = Math.atan2(ay, ax);
      return intent;
    }

    if (w.state === 'CALLING') {
      // If player closes back in during the call, bolt again!
      if (dPlayer < 130) {
        w.state = 'FLEE';
        w.callMs = 0;
        intent.mode = 'FLEE';
        return intent;
      }
      w.callMs += dtMs;
      if (e.cityActivity) {
        e.cityActivity.phase = 'USE';
        e.cityActivity.timeMs = w.callMs;
        e.cityActivity.durationMs = WITNESS_CALL_MS;
        // First 1.1s: dial/text pose (PHONE_HOLD or PHONE_TEXT); remaining 2.5s: PHONE to ear
        e.cityActivity.kind = w.callMs < 1100
          ? (w.useTextPose ? 'PHONE_TEXT' : 'PHONE_HOLD')
          : 'PHONE';
      }
      if (w.callMs >= WITNESS_CALL_MS) {
        w.reported = true;
        w.state = 'DONE';
        scheduleDispatch(w.killX, w.killY);
        if (e.cityActivity) {
          e.cityActivity.phase = 'WAIT';
          e.cityActivity.timeMs = 0;
        }
        return null;
      }
      intent.mode = 'CALLING';
      intent.vx = 0;
      intent.vy = 0;
      return intent;
    }

    return null;
  }

  // Updates cop behavior:
  //   - Responding / Searching cops move to kill site, draw pistol, and sweep search perimeter.
  //   - Government perimeter cops hold/walk short beats near civic buildings during business hours (08:00-17:00),
  //     and go off-duty (holstered/despawned) outside business hours unless actively responding.
  function updateCop(e, player, dtMs, hour) {
    if (!e || !e.cityCop || e.dead || !(e.hp > 0) || e.knockedOut) return null;
    const intent = e._jolietIntent || (e._jolietIntent = { mode: 'HOLD', target: null, vx: 0, vy: 0, aim: e.aimAngle || 0 });
    const cop = e._jolietCop || (e._jolietCop = {
      role: 'PERIMETER', // 'PERIMETER' | 'RESPOND' | 'LEAVE'
      zoneId: 0,
      homeX: e.x || 0,
      homeY: e.y || 0,
      wpAngle: ((e.citySeed || 0) % 6) * (Math.PI / 3),
      wpTimerMs: 0,
      lastHp: e.hp,
      engageMs: 0,
      exitX: (e.x || 0) + 1200,
      exitY: (e.y || 0)
    });
    if (cop.lastHp === undefined) cop.lastHp = e.hp;
    if (cop.engageMs === undefined) cop.engageMs = 0;

    // Detect being shot or player firing near this cop -> engage immediately
    const px = player ? (player.x || 0) : 0;
    const py = player ? (player.y || 0) : 0;
    const playerAlive = !!(player && !player.dead && player.hp > 0);
    const dPlayer = playerAlive ? Math.hypot(px - (e.x || 0), py - (e.y || 0)) : Infinity;
    const wasHit = e.hp < cop.lastHp || e.hitFlash > 0;
    cop.lastHp = e.hp;
    if (wasHit && playerAlive) {
      cop.engageMs = 14000;
      if (cop.role === 'LEAVE') cop.role = 'RESPOND';
    }
    if (cop.engageMs > 0) cop.engageMs = Math.max(0, cop.engageMs - dtMs);

    if (cop.role === 'LEAVE') {
      e.isArmed = false;
      e.isUnarmed = true;
      e.cityCopGunDrawn = false;
      e.isFriendly = true;
      e.isNeutral = true;
      const ex = (cop.exitX || 0) - (e.x || 0);
      const ey = (cop.exitY || 0) - (e.y || 0);
      const ed = Math.hypot(ex, ey) || 1;
      intent.mode = 'LEAVE';
      intent.target = null;
      intent.vx = (ex / ed) * 1.45;
      intent.vy = (ey / ed) * 1.45;
      intent.aim = Math.atan2(ey, ex);
      return intent;
    }

    if (cop.role === 'RESPOND') {
      let zone = null;
      for (let i = 0; i < state.searchZones.length; i++) {
        if (state.searchZones[i].id === cop.zoneId) { zone = state.searchZones[i]; break; }
      }
      if ((!zone || zone.remainingMs <= 0) && cop.engageMs <= 0) {
        // Search finished and no active firefight: holster pistol and walk out of the area
        e.isArmed = false;
        e.isUnarmed = true;
        e.cityCopGunDrawn = false;
        e.isFriendly = true;
        e.isNeutral = true;
        cop.role = 'LEAVE';
        const outAng = cop.wpAngle + Math.PI * 0.25;
        cop.exitX = (e.x || 0) + Math.cos(outAng) * 1500;
        cop.exitY = (e.y || 0) + Math.sin(outAng) * 1500;
        intent.mode = 'LEAVE';
        intent.target = null;
        intent.vx = Math.cos(outAng) * 1.45;
        intent.vy = Math.sin(outAng) * 1.45;
        intent.aim = outAng;
        return intent;
      }

      // Draw pistol while investigating/searching or engaging
      e.isArmed = true;
      e.isUnarmed = false;
      e.cityCopGunDrawn = true;

      // Spot player inside/near the active HOT search perimeter or firing nearby -> COMBAT!
      const playerInHot = !!(zone && playerAlive && Math.hypot(px - zone.x, py - zone.y) <= zone.radius + 90);
      const playerShootingNear = !!(playerAlive && player.muzzleFlash > 0 && dPlayer < 420);
      if ((playerInHot && dPlayer < 460) || playerShootingNear || (cop.engageMs > 0 && dPlayer < 600)) {
        if (playerInHot || playerShootingNear) cop.engageMs = Math.max(cop.engageMs, 6000);
        e.isFriendly = false;
        e.isNeutral = false;
        const dx = px - (e.x || 0), dy = py - (e.y || 0), d = Math.hypot(dx, dy) || 1;
        intent.mode = 'COMBAT';
        intent.target = player;
        intent.aim = Math.atan2(dy, dx);
        if (d > 230) {
          intent.vx = (dx / d) * 1.95;
          intent.vy = (dy / d) * 1.95;
        } else if (d < 110) {
          intent.vx = -(dx / d) * 1.15;
          intent.vy = -(dy / d) * 1.15;
        } else {
          // Slight tactical strafe
          const sgn = ((e.citySeed || 1) & 1) ? 1 : -1;
          intent.vx = (-dy / d) * 0.85 * sgn;
          intent.vy = (dx / d) * 0.85 * sgn;
        }
        return intent;
      }

      // Spread out across a small search perimeter around (zone.x, zone.y)
      e.isFriendly = true;
      e.isNeutral = true;
      cop.wpTimerMs += dtMs;
      if (cop.wpTimerMs >= 3200) {
        cop.wpTimerMs = 0;
        cop.wpAngle += 1.15;
      }
      const orbitR = zone ? zone.radius * 0.55 : 120;
      const tx = (zone ? zone.x : cop.homeX) + Math.cos(cop.wpAngle) * orbitR;
      const ty = (zone ? zone.y : cop.homeY) + Math.sin(cop.wpAngle) * orbitR;
      const dx = tx - (e.x || 0);
      const dy = ty - (e.y || 0);
      const d = Math.hypot(dx, dy);
      intent.target = null;
      if (d > 14) {
        intent.mode = 'SEARCH';
        intent.vx = (dx / d) * 1.95;
        intent.vy = (dy / d) * 1.95;
        intent.aim = Math.atan2(dy, dx);
      } else {
        intent.mode = 'SCAN';
        intent.vx = 0;
        intent.vy = 0;
        intent.aim = (e.aimAngle || 0) + 0.015;
      }
      return intent;
    }

    if (cop.role === 'PERIMETER') {
      // Only guard government building perimeters during business hours (8:00 - 17:00)
      if (!isBusinessHours(hour)) {
        e.isArmed = false;
        e.isUnarmed = true;
        e.cityCopGunDrawn = false;
        intent.mode = 'OFF_DUTY';
        intent.vx = 0;
        intent.vy = 0;
        return intent;
      }
      e.isArmed = false;
      e.isUnarmed = true;
      e.cityCopGunDrawn = false;
      cop.wpTimerMs += dtMs;
      if (cop.wpTimerMs >= 5000) {
        cop.wpTimerMs = 0;
        cop.wpAngle += Math.PI * 0.5;
      }
      const tx = cop.homeX + Math.cos(cop.wpAngle) * 42;
      const ty = cop.homeY + Math.sin(cop.wpAngle) * 42;
      const dx = tx - (e.x || 0);
      const dy = ty - (e.y || 0);
      const d = Math.hypot(dx, dy);
      if (d > 10) {
        intent.mode = 'PERIMETER';
        intent.vx = (dx / d) * 0.85;
        intent.vy = (dy / d) * 0.85;
        intent.aim = Math.atan2(dy, dx);
      } else {
        intent.mode = 'HOLD';
        intent.vx = 0;
        intent.vy = 0;
        intent.aim = e.aimAngle || 0;
      }
      return intent;
    }

    return null;
  }

  // Advances 30s dispatch countdowns and active search perimeter timers.
  // Calls spawnRespondersFn(zone) when a 30s dispatch arrives.
  function tick(dtMs, spawnRespondersFn) {
    const dt = Math.max(0, Math.min(250, Number(dtMs) || 16.6667));
    for (let i = state.dispatches.length - 1; i >= 0; i--) {
      const d = state.dispatches[i];
      d.remainingMs -= dt;
      if (d.remainingMs <= 0) {
        state.dispatches.splice(i, 1);
        const zone = createSearchZone(d.x, d.y, d.id);
        if (typeof spawnRespondersFn === 'function') spawnRespondersFn(zone);
      }
    }
    for (let i = state.searchZones.length - 1; i >= 0; i--) {
      const z = state.searchZones[i];
      z.remainingMs -= dt;
      if (z.remainingMs <= 0) {
        state.searchZones.splice(i, 1);
      }
    }
  }

  // Returns the active HOT search zone the player is currently inside, or null.
  function activeHotZoneForPlayer(player) {
    if (!player) return null;
    const px = Number(player.x) || 0;
    const py = Number(player.y) || 0;
    let hottest = null;
    for (let i = 0; i < state.searchZones.length; i++) {
      const z = state.searchZones[i];
      if (z.remainingMs <= 0) continue;
      if (Math.hypot(px - z.x, py - z.y) <= z.radius) {
        if (!hottest || z.remainingMs > hottest.remainingMs) hottest = z;
      }
    }
    return hottest;
  }

  // Draws the "HOT" meter on the HUD when player is inside an active search perimeter.
  function drawHotMeter(ctx, width, _height, player) {
    const zone = activeHotZoneForPlayer(player);
    if (!zone || !ctx) return false;
    const frac = Math.max(0, Math.min(1, zone.remainingMs / (zone.durationMs || SEARCH_DURATION_MS)));
    const secs = Math.ceil(zone.remainingMs / 1000);
    const w = Math.min(220, Math.max(150, width * 0.36));
    const h = 26;
    const x = (width - w) * 0.5;
    const y = 42;

    ctx.save();
    ctx.fillStyle = 'rgba(18, 12, 14, 0.86)';
    ctx.strokeStyle = frac > 0.35 ? '#ef4444' : '#f59e0b';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, 6);
    else ctx.rect(x, y, w, h);
    ctx.fill();
    ctx.stroke();

    // Fill bar
    const pad = 3;
    const barW = Math.max(0, (w - pad * 2) * frac);
    ctx.fillStyle = frac > 0.35 ? 'rgba(239, 68, 68, 0.78)' : 'rgba(245, 158, 11, 0.78)';
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(x + pad, y + pad, barW, h - pad * 2, 4);
    else ctx.rect(x + pad, y + pad, barW, h - pad * 2);
    ctx.fill();

    // Label
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`HOT · SEARCH ${secs}s`, x + w * 0.5, y + h * 0.5 + 0.5);
    ctx.restore();
    return true;
  }


  // --- Breathing World: 12-Month x 7-Day Macro Activity Engine ---
  // Uses the in-game 7-day week as the base energetic theme, rotates every 4 weeks
  // across the 12-month macro cycle, and layers season + time-of-day + location.
  const WEEK_THEMES = Object.freeze([
    Object.freeze({ name: 'COMMUTE',  speed: 1.35, pauseMod: 0.70, acts: ['PHONE', 'PHONE_HOLD', 'PHONE_TEXT'] }),      // Day 1 (Mon)
    Object.freeze({ name: 'CIVIC',    speed: 1.18, pauseMod: 0.90, acts: ['PHONE_TEXT', 'PHONE', 'PHONE_HOLD'] }),      // Day 2 (Tue)
    Object.freeze({ name: 'MIDWEEK',  speed: 1.05, pauseMod: 1.10, acts: ['SMOKE', 'PHONE_HOLD', 'PHONE_TEXT'] }),      // Day 3 (Wed)
    Object.freeze({ name: 'BUILDUP',  speed: 1.08, pauseMod: 1.15, acts: ['PHONE_TEXT', 'SMOKE', 'BOTTLE'] }),          // Day 4 (Thu)
    Object.freeze({ name: 'SOCIAL',   speed: 0.96, pauseMod: 1.35, acts: ['BOTTLE', 'SMOKE', 'PHONE_TEXT'] }),          // Day 5 (Fri)
    Object.freeze({ name: 'WEEKEND',  speed: 0.88, pauseMod: 1.50, acts: ['BOTTLE', 'PHONE_HOLD', 'SMOKE'] }),          // Day 6 (Sat)
    Object.freeze({ name: 'QUIET',    speed: 0.92, pauseMod: 1.25, acts: ['PHONE_HOLD', 'PHONE', 'SMOKE'] })            // Day 7 (Sun)
  ]);

  const SEASON_MODS = Object.freeze({
    SPRING: Object.freeze({ speedMul: 1.00, pauseMul: 1.05, socialBoost: 1.0,  parkBias: 1.15 }),
    SUMMER: Object.freeze({ speedMul: 0.92, pauseMul: 1.35, socialBoost: 1.35, parkBias: 1.45 }),
    AUTUMN: Object.freeze({ speedMul: 1.08, pauseMul: 0.95, socialBoost: 0.95, parkBias: 0.95 }),
    WINTER: Object.freeze({ speedMul: 1.22, pauseMul: 0.65, socialBoost: 0.65, parkBias: 0.55 })
  });

  function resolveAmbientRoutine(cal, locKind, seed, out) {
    const res = out || { theme: 'COMMUTE', speed: 1.1, pauseFrames: 60, activityKind: 'PHONE', macroIndex: 0 };
    const month = Math.max(1, Math.min(12, (cal && Number.isFinite(cal.month)) ? (cal.month | 0) : 1));
    const weekDay = Math.max(1, Math.min(7, (cal && Number.isFinite(cal.weekDay)) ? (cal.weekDay | 0) : 1));
    const hour = (cal && Number.isFinite(cal.hour)) ? (((cal.hour % 24) + 24) % 24) : 12;
    const seasonKey = (cal && typeof cal.season === 'string' && SEASON_MODS[cal.season]) ? cal.season : 'SPRING';
    const sMod = SEASON_MODS[seasonKey];

    // Macro 12-month x 7-day index: each 4-week month shifts the 7-day activity cadence
    const macroIdx = ((weekDay - 1) + (month - 1) * 2) % 7;
    const theme = WEEK_THEMES[macroIdx];

    // Time-of-day modulation
    const isMorning = hour >= 6 && hour < 10;
    const isMidday = hour >= 10 && hour < 16;
    const isEvening = hour >= 16 && hour < 22;
    const isNight = !isMorning && !isMidday && !isEvening;

    let speed = theme.speed * sMod.speedMul;
    let pauseMul = theme.pauseMod * sMod.pauseMul;
    if (isMorning) { speed *= 1.16; pauseMul *= 0.72; }
    else if (isEvening) { speed *= 0.92; pauseMul *= 1.25; }
    else if (isNight) { speed *= 1.10; pauseMul *= 0.60; }

    // Location modulation (PARK / PLAZA / CIVIC / CHURCH / SIDEWALK)
    const loc = locKind || 'SIDEWALK';
    if (loc === 'PARK' || loc === 'PLAZA') { speed *= 0.86; pauseMul *= 1.30 * sMod.parkBias; }
    else if (loc === 'CHURCH' && weekDay === 7 && isMorning) { speed *= 0.78; pauseMul *= 1.65; }
    else if (loc === 'CIVIC' && isMidday && weekDay <= 5) { speed *= 1.05; pauseMul *= 1.10; }

    const s = (seed >>> 0) + month * 13 + weekDay * 7;
    let act = theme.acts[s % theme.acts.length];
    if (isEvening && (loc === 'PARK' || loc === 'PLAZA') && (s % 3 === 0)) act = 'BOTTLE';
    else if (isMorning && loc === 'SIDEWALK' && (s % 2 === 0)) act = 'PHONE_HOLD';
    else if (loc === 'CHURCH' && weekDay === 7 && isMorning) act = 'PHONE_HOLD';

    res.theme = theme.name;
    res.macroIndex = (month - 1) * 7 + (weekDay - 1);
    res.speed = Math.max(0.65, Math.min(1.85, speed));
    res.pauseFrames = Math.max(25, Math.min(180, Math.round(58 * pauseMul)));
    res.activityKind = act;
    return res;
  }

  // --- Gang Posse Rework (3-8 posse size, smoking/drinking, all armed, retaliate + rival KOS) ---
  const GANG_RIVAL_SIGHT = 340;
  const GANG_POSSE_MIN = 3;
  const GANG_POSSE_MAX = 8;

  function posseSizeForSeed(seed) {
    return GANG_POSSE_MIN + ((Math.abs(seed | 0)) % (GANG_POSSE_MAX - GANG_POSSE_MIN + 1));
  }

  // Deterministic gang combat personality when responding to gunfire:
  //   ~15% COWER (small chance to start), ~42% FIGHT (aggressive), ~43% TACTICAL (take cover & fight)
  function gangReactionForSeed(seed) {
    const r = ((Math.abs(seed | 0) * 2654435761) >>> 0) % 100;
    if (r < 15) return 'COWER';
    if (r < 57) return 'FIGHT';
    return 'TACTICAL';
  }

  // Updates a Joliet gang posse member:
  //   - Idle: hangs around posse anchor, cycling SMOKE and BOTTLE (drinking).
  //   - Responds to player gunfire (within 440u) OR damage OR posse alert:
  //       * ~15% COWER briefly under fire
  //       * ~42% FIGHT aggressively with pistol
  //       * ~43% TACTICAL take cover / strafe / crouch-fire with pistol
  //   - Rival Gang KOS: if a living member of another gang faction is within sight range, draws & engages on sight!
  function updateGangMember(e, player, entities, dtMs) {
    if (!e || !e._jolietGang || e.dead || !(e.hp > 0) || e.knockedOut) return null;
    const intent = e._jolietIntent || (e._jolietIntent = { mode: 'IDLE', tactic: 'FIGHT', target: null, vx: 0, vy: 0, aim: e.aimAngle || 0 });
    const gState = e._jolietGangState || (e._jolietGangState = {
      alertMs: 0,
      target: null,
      lastHp: e.hp,
      actTimerMs: 0,
      tactic: gangReactionForSeed(e.citySeed || 1),
      strafeTimerMs: 0,
      strafeDir: ((e.citySeed || 1) & 1) ? 1 : -1
    });

    const playerAlive = !!(player && !player.dead && player.hp > 0);
    const dPlayer = playerAlive ? Math.hypot((player.x || 0) - (e.x || 0), (player.y || 0) - (e.y || 0)) : Infinity;
    const heardPlayerFire = !!(playerAlive && player.muzzleFlash > 0 && dPlayer < 440);
    const tookDamage = e.hp < gState.lastHp || e.hitFlash > 0;
    gState.lastHp = e.hp;

    // Detect damage OR nearby player gunfire -> alert entire posse!
    if (tookDamage || heardPlayerFire) {
      gState.alertMs = 12000;
      if (!gState.target && playerAlive) gState.target = player;
      if (Array.isArray(entities) && e._jolietPosseId) {
        for (let i = 0; i < entities.length; i++) {
          const mate = entities[i];
          if (!mate || mate === e || !mate._jolietGang || mate._jolietPosseId !== e._jolietPosseId) continue;
          if (mate.dead || !(mate.hp > 0)) continue;
          const ms = mate._jolietGangState || (mate._jolietGangState = {
            alertMs: 0, target: null, lastHp: mate.hp, actTimerMs: 0,
            tactic: gangReactionForSeed(mate.citySeed || (i + 3)), strafeTimerMs: 0, strafeDir: (i & 1) ? 1 : -1
          });
          ms.alertMs = Math.max(ms.alertMs, 12000);
          if (!ms.target && gState.target) ms.target = gState.target;
        }
      }
    }
    if (gState.alertMs > 0) gState.alertMs = Math.max(0, gState.alertMs - dtMs);

    // Clear dead or out-of-range targets
    if (gState.target && (gState.target.dead || !(gState.target.hp > 0) || Math.hypot(gState.target.x - e.x, gState.target.y - e.y) > 840)) {
      gState.target = null;
    }

    // Rival gang Attack-On-Sight scan
    if (!gState.target && Array.isArray(entities)) {
      let best = null, bestD = GANG_RIVAL_SIGHT;
      const myGang = e.cityGangId || e.gangId || 1;
      for (let i = 0; i < entities.length; i++) {
        const o = entities[i];
        if (!o || o === e || !o._jolietGang || o.dead || !(o.hp > 0)) continue;
        const otherGang = o.cityGangId || o.gangId || 1;
        if (otherGang === myGang) continue;
        const d = Math.hypot((o.x || 0) - (e.x || 0), (o.y || 0) - (e.y || 0));
        if (d < bestD) { bestD = d; best = o; }
      }
      if (best) {
        gState.target = best;
        gState.alertMs = 10000;
      }
    }

    // Never blindly flee: armed gang members either cower briefly, fight, or take cover & fight tactically
    e.panicTimer = 0;

    if (gState.target) {
      const t = gState.target;
      const dx = t.x - e.x, dy = t.y - e.y, d = Math.hypot(dx, dy) || 1;
      intent.target = t;
      intent.tactic = gState.tactic;
      intent.aim = Math.atan2(dy, dx);

      // Small cower chance (~15%) when startled by gunfire (unless directly wounded -> fights back)
      if (gState.tactic === 'COWER' && !tookDamage && gState.alertMs > 7500) {
        e.cityThugGunDrawn = false;
        e.isArmed = false;
        e.isUnarmed = true;
        intent.mode = 'COWER';
        intent.vx = -(dx / d) * 0.6;
        intent.vy = -(dy / d) * 0.6;
        return intent;
      }

      e.cityThugGunDrawn = true;
      e.cityThugHostile = true;
      e.isArmed = true;
      e.isUnarmed = false;
      e.isFriendly = false;
      e.isNeutral = false;
      intent.mode = 'COMBAT';

      if (gState.tactic === 'TACTICAL') {
        // Take cover / lateral tactical strafing & hold mid-range firing lane
        gState.strafeTimerMs += dtMs;
        if (gState.strafeTimerMs >= 1600) {
          gState.strafeTimerMs = 0;
          gState.strafeDir = -gState.strafeDir;
        }
        const latX = (-dy / d) * gState.strafeDir;
        const latY = (dx / d) * gState.strafeDir;
        if (d < 165) {
          intent.vx = -(dx / d) * 1.35 + latX * 1.1;
          intent.vy = -(dy / d) * 1.35 + latY * 1.1;
        } else if (d > 310) {
          intent.vx = (dx / d) * 1.45 + latX * 0.9;
          intent.vy = (dy / d) * 1.45 + latY * 0.9;
        } else {
          intent.vx = latX * 1.25;
          intent.vy = latY * 1.25;
        }
      } else {
        // Direct aggressive fight
        if (d > 210) {
          intent.vx = (dx / d) * 1.95;
          intent.vy = (dy / d) * 1.95;
        } else if (d < 95) {
          intent.vx = -(dx / d) * 1.1;
          intent.vy = -(dy / d) * 1.1;
        } else {
          intent.vx = 0;
          intent.vy = 0;
        }
      }
      return intent;
    }

    // Idle posse behavior: holster pistol, smoke & drink on their corner
    e.cityThugGunDrawn = false;
    e.cityThugHostile = false;
    e.isArmed = false;
    e.isUnarmed = true;
    e.isFriendly = true;
    e.isNeutral = true;
    gState.actTimerMs += dtMs;
    if (gState.actTimerMs >= 4200) {
      gState.actTimerMs = 0;
      if (e.cityActivity) {
        e.cityActivity.kind = e.cityActivity.kind === 'SMOKE' ? 'BOTTLE' : 'SMOKE';
      }
    }
    intent.mode = 'POSSE_IDLE';
    intent.target = null;
    intent.vx = 0;
    intent.vy = 0;
    return intent;
  }

  // ---- Context & Environment-Based NPC Dialogue (Gamepad A / Interact) ----------------
  const GANG_PROFILES = {
    1: {
      name: 'PURPLE CREW',
      accent: '#c084fc',
      hot: [
        "Yo, Steelston PD's sweeping the block—keep that heat away from Purple & Gold!",
        "Twelve's crawling all over the avenue right now. Keep stepping before you blow our spot.",
        "Sirens up and down Steelston—chill out or dip down the alley, homie.",
      ],
      armed: [
        "Flashing iron in front of Purple Crew? Bold move... holstering it keeps the block pretty.",
        "We stay strapped in purple and gold too, playa. Keep your finger off that trigger.",
        "Easy with the strap—you're standing on Purple Crew pavement right now.",
      ],
      melee: [
        "A whole blade out here in Steelston?! Alright samurai, respect the drip—just don't swing it this way.",
        "Walking down the avenue with steel in hand like it's feudal Steelston, lol. Keep it sheathed.",
      ],
      nearEv: [
        "Leon Bucks got all of Steelston gliding around in the same silent toaster in eight paint jobs, lol.",
        "Catch me in a Cyber Mint Leon EV before I walk—still gotta paint the trim purple and gold though.",
        "Those Leon EVs creep up way too quiet on the corners. Gotta keep your ears open.",
      ],
      nearNicholson: [
        "Nicholson and Moran? Purple Crew's just cruising the west side—don't make it loud and we're cool.",
        "Quiet neighborhood over by 1001 Nicholson. We keep the static downtown, not by the school.",
      ],
      hangout: (smoking, timeBand) => [
        smoking ? "Just catching a smoke in purple and gold. You good or you looking for static?"
                : "Cracking a cold one with the Purple Crew. Keep the vibes right.",
        `${timeBand === 'LATE NIGHT' ? 'Late night' : 'Easy'} Steelston energy with the Purple Crew. Watch yourself if you cross Redline turf.`,
        "Purple Crew runs the smooth side of Steelston—tell the Quarry Dogs we said what's up.",
      ],
      general: (season, timeBand, weekTheme) => [
        `You're walking through Purple Crew territory. Stay chill and enjoy the ${timeBand.toLowerCase()}.`,
        `Word is Redline's packing 60-round drums this ${season.toLowerCase()}. Good thing we're loaded too.`,
        `${weekTheme.name} in Steelston always brings everybody out. Keep your head on a swivel.`,
      ],
    },
    2: {
      name: 'REDLINE SYNDICATE',
      accent: '#f87171',
      hot: [
        "Steelston PD perimeter's active. Walk past, don't look back, don't draw eyes to Redline.",
        "Cops are hot on this grid. Take your trouble two blocks east—not near our crew.",
        "Badges are sweeping every corner. Keep moving before this turns into a shootout.",
      ],
      armed: [
        "You're open-carrying on Redline Syndicate ground? Drop the barrel before we return fire.",
        "We've got Dracos and stock pistols in the posse. Put yours away unless you want a war.",
        "Don't test Redline with a drawn piece. One twitch and the whole block lights up.",
      ],
      melee: [
        "Bringing a blade to a Steelston gunfight? Bold—keep it pointed at the pavement.",
        "Steel blade on Redline turf... respect the grit, just keep walking.",
      ],
      nearEv: [
        "Leon Bucks monopolized every lot in Steelston—no engine roar, zero warning when someone rolls up.",
        "Silent electric getaway cars... honestly, Leon Bucks did Redline a favor with these EVs.",
        "Eight colors of the exact same Leon EV. Makes spotting unmarked Steelston PD harder.",
      ],
      nearNicholson: [
        "1001 Nicholson? We're just passing through the west blocks—business is down by the old steel yards.",
        "Redline doesn't start static on Nicholson unless somebody brings it to us.",
      ],
      hangout: (smoking, timeBand) => [
        smoking ? "Burning one between shifts on the block. Keep moving, civilian."
                : "Taking five with the Syndicate. Don't interrupt business.",
        `${timeBand === 'LATE NIGHT' ? 'After-hours' : 'Day-shift'} watch for Redline Syndicate. Purple Crew knows better than to cross this line.`,
        "Steelston was built on iron and grit—Redline keeps it that way.",
      ],
      general: (season, timeBand, weekTheme) => [
        "Redline Syndicate holds this stretch. Mind your business and you'll walk clean.",
        `Cold steel, clean lines—even in ${season.toLowerCase()}, Redline doesn't slip.`,
        `${weekTheme.name} crowds make sloppy streets. Stay out of our sightlines.`,
      ],
    },
    3: {
      name: 'QUARRY DOGS',
      accent: '#a3e635',
      hot: [
        "Steelston PD's swarming the blocks—lay low, Quarry Dogs aren't catching a case today.",
        "Whole strip's lit up with badges. Keep your pace steady and don't lead 'em here.",
        "Hot perimeter on the stone blocks. Wait it out or cut through the side street.",
      ],
      armed: [
        "Whoa now—put that iron away on Quarry Dogs turf. We're solid till somebody starts shooting.",
        "Olive and tan don't back down, friend. Holster that piece and walk on.",
        "You really pulling heat out here? Whole posse's strapped—don't make it ugly.",
      ],
      melee: [
        "Ha! Swinging steel in Steelston—Quarry Dogs dig the old-school hustle, just keep it down.",
        "That's a serious piece of metal. Keep it off our corner and we're square.",
      ],
      nearEv: [
        "Used to hear V8s echoing off the limestone walls—now it's just Leon Bucks EVs humming by.",
        "Everybody in Steelston drives a Leon EV now. At least the torque's snappy on these hills.",
        "Leon Bucks bought every dealership from the river to the quarry. Wild times.",
      ],
      nearNicholson: [
        "1001 Nicholson's solid ground—Quarry Dogs grew up walking these limestone curbs.",
        "Nice breeze off Moran and Nicholson. Keep the block respectful and you're good with us.",
      ],
      hangout: (smoking, timeBand) => [
        smoking ? "Just having a smoke with the Quarry Dogs. You straight?"
                : "Splitting a drink with the crew after a long stretch. Pull up or roll through, no drama.",
        `${timeBand === 'LATE NIGHT' ? 'Quiet night' : 'Solid'} watch with the Quarry Dogs. Keep an eye out for Purple Crew and Redline.`,
        "Built from Steelston limestone—Quarry Dogs been holding these corners since day one.",
      ],
      general: (season, timeBand, weekTheme) => [
        "Quarry Dogs run olive and tan on this side of Steelston. Treat the block right.",
        `Tough ${season.toLowerCase()} air out here, just how the Quarry Dogs like it.`,
        `${weekTheme.name} in Steelston—everybody's out, so we're keeping the posse close.`,
      ],
    },
  };

  function pickLine(list, seed) {
    if (!list || !list.length) return '';
    return list[((seed | 0) % list.length + list.length) % list.length];
  }

  function buildContextDialogue(npc, ctx) {
    const c = ctx || {};
    const hour = Number.isFinite(c.hour) ? c.hour : 12;
    const season = String(c.season || 'SUMMER').toUpperCase();
    const dayOfWeek = ((c.dayOfWeek | 0) % 7 + 7) % 7;
    const weekTheme = WEEK_THEMES[dayOfWeek] || WEEK_THEMES[0];
    const timeBand = hour < 6 || hour >= 21 ? 'LATE NIGHT' : hour < 12 ? 'MORNING' : hour < 17 ? 'AFTERNOON' : 'EVENING';
    const location = String(c.location || (npc && npc._jolietLoc) || 'STREET').toUpperCase();
    const seed = (((npc && (npc._jolietSeed || npc.citySeed || npc.seed)) || 0) + ((c.turnCount || 0) * 17) + Math.floor(hour)) >>> 0;

    const isCop = !!(npc && npc.cityCop);
    const isGang = !!(npc && (npc._jolietGang || (npc.gangId > 0) || (npc.cityGangId > 0) || (npc.streetGang > 0)));
    const rawGid = npc ? (npc.gangId || npc.cityGangId || npc.streetGang || npc._jolietGangId) : 0;
    const gangId = (rawGid === 1 || rawGid === 2 || rawGid === 3) ? rawGid : 1;
    const hot = !!c.hot;
    const armed = !!c.playerArmed;
    const melee = String(c.playerMelee || 'NONE').toUpperCase();
    const nearEv = !!c.nearLeonEV;
    const nearNicholson = !!c.nearNicholson;
    const locLabel = nearNicholson ? '1001 NICHOLSON ST' : location;
    const badge = `${locLabel} · ${timeBand} · ${season}`;

    if (isCop) {
      let line;
      if (hot) {
        line = pickLine([
          "Hold it right there—we've got an active search perimeter in this block. Hands where I can see 'em.",
          "Dispatch called in shots fired here. Keep moving or step back behind the line.",
          "Area's hot right now, pal. Stay clear while Steelston PD sweeps the perimeter.",
        ], seed);
      } else if (armed) {
        line = pickLine([
          "Whoa—holster that firearm before I call in backup. Keep it peaceful in Steelston.",
          "You're walking around open-carry on my beat? Put the piece away, now.",
          "Easy with the hardware. One twitch and this whole Steelston block locks down.",
        ], seed);
      } else if (melee !== 'NONE') {
        line = pickLine([
          `Walking around with a ${melee.toLowerCase()} in broad daylight? Keep it sheathed, citizen.`,
          "I don't care if it's forged in old Steelston—keep that blade down near city property.",
        ], seed);
      } else if (nearEv) {
        line = pickLine([
          "Another Leon Bucks EV... guy bought out every dealership from the steel bridge to the courthouse.",
          "At least those Leon Bucks electric rigs are quiet—used to hear mufflers rattling all shift.",
          "Zero tailpipe emissions, 100% monopoly. Welcome to Steelston.",
        ], seed);
      } else if (location === 'CIVIC') {
        line = pickLine([
          "Civic perimeter's quiet right now. Courthouse wraps up at five sharp.",
          "Keeping watch over the Steelston limestone steps during business hours. Have a good one.",
        ], seed);
      } else {
        line = pickLine([
          `Quiet ${timeBand.toLowerCase()} in Steelston. Stay safe out there.`,
          "Keep your eyes open near the east blocks—Purple Crew, Redline, and Quarry Dogs have been restless.",
          `${weekTheme.name} patrol's been smooth so far. Enjoy the ${season.toLowerCase()} air.`,
        ], seed);
      }
      return { speaker: 'STEELSTON PD', role: 'COP', badge, line, accent: '#60a5fa' };
    }

    if (isGang) {
      const prof = GANG_PROFILES[gangId] || GANG_PROFILES[1];
      const drinking = npc && npc.cityActivity && npc.cityActivity.kind === 'BOTTLE';
      const smoking = npc && npc.cityActivity && npc.cityActivity.kind === 'SMOKE';
      let line;
      if (hot) {
        line = pickLine(prof.hot, seed);
      } else if (armed) {
        line = pickLine(prof.armed, seed);
      } else if (melee !== 'NONE') {
        line = pickLine(prof.melee, seed);
      } else if (nearEv) {
        line = pickLine(prof.nearEv, seed);
      } else if (nearNicholson) {
        line = pickLine(prof.nearNicholson, seed);
      } else if (drinking || smoking) {
        line = pickLine(prof.hangout(smoking, timeBand), seed);
      } else {
        line = pickLine(prof.general(season, timeBand, weekTheme), seed);
      }
      return { speaker: prof.name, role: 'GANG', gangId, badge, line, accent: prof.accent };
    }

    // Steelston civilian context/environment dialogue
    let line;
    if (hot) {
      line = pickLine([
        "Did you hear those sirens?! I'm getting off this street before Steelston PD locks it down!",
        "Please—I didn't see anything! Just trying to get home safe!",
        "My heart's pounding—they've got squad cars sweeping the whole neighborhood!",
      ], seed);
    } else if (armed) {
      line = pickLine([
        "Whoa, hey! Please put that gun away—I'm just walking to the store!",
        "Not today, man! Keep that thing pointed somewhere else!",
        "Easy! I'm just a Steelston local grabbing groceries!",
      ], seed);
    } else if (melee === 'SWORD') {
      line = pickLine([
        "Is that a real sword?! Only in Steelston, I swear...",
        "Please tell me that's a Rialto theatre prop and not for me.",
        "Steelston really lives up to its name—folks out here carrying forged steel!",
      ], seed);
    } else if (nearEv) {
      line = pickLine([
        "Every single car in Steelston is a Leon Bucks EV now! At least they come in different colors.",
        "Leon Bucks really monopolized the whole county—I couldn't even find a gas station open!",
        "My neighbor's got a Cyber Mint Leon EV, I got Pearl White. Same car, different paint!",
        "They glide so smooth over the hills—Leon Bucks knew what he was doing.",
      ], seed);
    } else if (nearNicholson) {
      line = pickLine([
        "Over by 1001 Nicholson? Great Steelston block—quiet till the weekend cruisers roll down Moran.",
        "Just taking a walk past Cunningham Elementary. Nice breeze off Nicholson Street today.",
        "You live right off Nicholson? Half the block's got those new Leon Bucks electrics parked out front.",
        "Love the old stone porches on Nicholson—classic Steelston character.",
      ], seed);
    } else if (location === 'CHURCH') {
      line = pickLine([
        dayOfWeek === 0 ? "Lovely Sunday service at the limestone church—bells sounded crisp today." : "Nothing beats the old Steelston limestone stonework on these churches.",
        "Peaceful corner by the steeple. Good place to catch your breath.",
      ], seed);
    } else if (location === 'PARK' || location === 'PLAZA') {
      line = pickLine([
        season === 'WINTER' ? "Freezing out in the park, but the crisp Steelston air wakes you right up." : `Great ${season.toLowerCase()} ${timeBand.toLowerCase()} to stroll through the park.`,
        `Feels like a classic ${weekTheme.name.toLowerCase()} out on the plaza.`,
      ], seed);
    } else if (location === 'CIVIC') {
      line = pickLine([
        "Heading past the Steelston Courthouse—parking lot's finally not jammed bumper-to-bumper today.",
        "City hall's busy during business hours, then a ghost town after five.",
      ], seed);
    } else if (timeBand === 'LATE NIGHT') {
      line = pickLine([
        "Cutting it late tonight—watch out for the crews hanging near the corners.",
        "Steelston streets hit different after dark. Keep your head on a swivel.",
        "Quiet humming of Leon EVs and limestone shadows—Steelston at midnight is something else.",
      ], seed);
    } else {
      line = pickLine([
        `Nice ${timeBand.toLowerCase()} in Steelston. ${weekTheme.name} energy's got everybody moving.`,
        season === 'AUTUMN' ? "Crisp autumn air today—makes walking downtown Steelston actually enjoyable." : `Can't complain about this ${season.toLowerCase()} weather in Steelston.`,
        "Steel mills and quarry stone built this town—now it's all electric cars and wild nights.",
      ], seed);
    }
    return { speaker: 'STEELSTON RESIDENT', role: 'CIVILIAN', badge, line, accent: '#38bdf8' };
  }

  function drawContextDialogue(ctx, width, height, dlg) {
    if (!ctx || !dlg || !dlg.line) return false;
    const boxW = Math.min(520, Math.max(280, width - 36));
    const boxH = 86;
    const x = (width - boxW) * 0.5;
    const y = height - boxH - 96;

    ctx.save();
    ctx.fillStyle = 'rgba(12, 16, 24, 0.90)';
    ctx.strokeStyle = dlg.accent || '#38bdf8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, boxW, boxH, 10);
    else ctx.rect(x, y, boxW, boxH);
    ctx.fill();
    ctx.stroke();

    // Speaker + environment context badge
    ctx.fillStyle = dlg.accent || '#38bdf8';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(dlg.speaker || 'NPC', x + 14, y + 10);

    ctx.fillStyle = 'rgba(180, 196, 214, 0.78)';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText((dlg.badge || '') + '  ·  A CLOSE', x + boxW - 14, y + 11);

    // Word-wrap dialogue line (up to 2 crisp lines)
    ctx.fillStyle = '#f1f5f9';
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'left';
    const maxW = boxW - 28;
    const words = String(dlg.line).split(' ');
    let line1 = '', line2 = '';
    for (let i = 0; i < words.length; i++) {
      const test = line1 ? line1 + ' ' + words[i] : words[i];
      if (typeof ctx.measureText === 'function' && ctx.measureText(test).width > maxW && line1) {
        line2 = words.slice(i).join(' ');
        break;
      }
      line1 = test;
    }
    ctx.fillText(line1, x + 14, y + 32);
    if (line2) ctx.fillText(line2, x + 14, y + 52);
    ctx.restore();
    return true;
  }

  return {
    RESPONSE_DELAY_MS,
    WEEK_THEMES,
    SEASON_MODS,
    GANG_POSSE_MIN,
    GANG_POSSE_MAX,
    GANG_RIVAL_SIGHT,
    resolveAmbientRoutine,
    posseSizeForSeed,
    gangReactionForSeed,
    updateGangMember,
    SEARCH_DURATION_MS,
    SEARCH_RADIUS,
    WITNESS_SIGHT_RANGE,
    WITNESS_SAFE_DIST,
    WITNESS_CALL_MS,
    BUSINESS_OPEN_H,
    BUSINESS_CLOSE_H,
    state,
    reset,
    isBusinessHours,
    notifyKill,
    scheduleDispatch,
    createSearchZone,
    updateWitness,
    updateCop,
    tick,
    activeHotZoneForPlayer,
    drawHotMeter,
    buildContextDialogue,
    drawContextDialogue
  };
});
