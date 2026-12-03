import {
  ActiveBloodPool,
  BloodSimState,
  BloodTuningConfig,
  GroundSpatterDecal,
  RenderPassMode,
  StickCityLighting,
  WallDrip,
} from '../types/blood';
import {
  clamp,
  deriveLitBloodPalette,
  derivePass02Palette,
  makePrng,
  smoothstep,
} from './bloodEngine';

export interface SceneGeometry {
  width: number;
  height: number;
  wallTopY: number;
  wallBottomY: number;
  curbY: number;
}

export function computeSceneGeometry(width: number, height: number): SceneGeometry {
  const wallTopY = Math.round(height * 0.04);
  const wallBottomY = Math.round(height * 0.30);
  const curbY = Math.round(height * 0.56);
  return { width, height, wallTopY, wallBottomY, curbY };
}

function traceClosedSmoothPath(ctx: CanvasRenderingContext2D, pts: Array<[number, number]>): void {
  const n = pts.length;
  if (n < 3) return;
  const firstMidX = (pts[n - 1][0] + pts[0][0]) * 0.5;
  const firstMidY = (pts[n - 1][1] + pts[0][1]) * 0.5;
  ctx.beginPath();
  ctx.moveTo(firstMidX, firstMidY);
  for (let i = 0; i < n; i++) {
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const mx = (curr[0] + next[0]) * 0.5;
    const my = (curr[1] + next[1]) * 0.5;
    ctx.quadraticCurveTo(curr[0], curr[1], mx, my);
  }
  ctx.closePath();
}

function tracePinchedSpatter(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  ang: number,
  len: number,
  wid: number,
  neckRatio: number
): void {
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const pt = (u: number, v: number): [number, number] => [ox + ca * u - sa * v, oy + sa * u + ca * v];
  const tail = pt(-len * 0.78, 0);
  const neckL = pt(-len * 0.14, -wid * neckRatio);
  const headL = pt(len * 0.52, -wid * 0.96);
  const tip = pt(len * 0.94, 0);
  const headR = pt(len * 0.52, wid * 0.96);
  const neckR = pt(-len * 0.14, wid * neckRatio);

  ctx.beginPath();
  ctx.moveTo(tail[0], tail[1]);
  ctx.bezierCurveTo(neckL[0], neckL[1], headL[0], headL[1], tip[0], tip[1]);
  ctx.bezierCurveTo(headR[0], headR[1], neckR[0], neckR[1], tail[0], tail[1]);
  ctx.closePath();
}

function tracePass02Arrowhead(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  ang: number,
  len: number,
  wid: number
): void {
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const pt = (u: number, v: number): [number, number] => [ox + ca * u - sa * v, oy + sa * u + ca * v];
  const back = pt(-len * 0.95, 0);
  const midL = pt(-len * 0.1, -wid * 1.08);
  const bulgeL = pt(len * 0.48, -wid * 0.72);
  const tip = pt(len * 1.05, 0);
  const bulgeR = pt(len * 0.48, wid * 0.72);
  const midR = pt(-len * 0.1, wid * 1.08);

  ctx.beginPath();
  ctx.moveTo(back[0], back[1]);
  ctx.quadraticCurveTo(midL[0], midL[1], bulgeL[0], bulgeL[1]);
  ctx.lineTo(tip[0], tip[1]);
  ctx.lineTo(bulgeR[0], bulgeR[1]);
  ctx.quadraticCurveTo(midR[0], midR[1], back[0], back[1]);
  ctx.closePath();
}

/**
 * Draws the Stick City 3D-oblique city street backdrop: brick/concrete facade wall,
 * concrete sidewalk with expansion joints, granite curb drop-off, asphalt road with
 * micro-grain texture, slope directional guide, and directional lighting glow.
 */
let cachedBackdropCanvas: HTMLCanvasElement | null = null;
let cachedBackdropKey = '';

function drawCityEnvironment(
  ctx: CanvasRenderingContext2D,
  scene: SceneGeometry,
  lighting: StickCityLighting,
  lightDir: [number, number, number],
  config: BloodTuningConfig
): void {
  const { width, height, wallTopY, wallBottomY, curbY } = scene;
  const key = `${width}x${height}|${lighting.id}|${lightDir[0].toFixed(2)},${lightDir[1].toFixed(2)}|${config.slopeAngleDeg}|${config.slopeStrength.toFixed(2)}`;

  if (typeof document !== 'undefined') {
    if (cachedBackdropCanvas && cachedBackdropKey === key) {
      ctx.drawImage(cachedBackdropCanvas, 0, 0);
      return;
    }
    if (!cachedBackdropCanvas) {
      cachedBackdropCanvas = document.createElement('canvas');
    }
    cachedBackdropCanvas.width = width;
    cachedBackdropCanvas.height = height;
    const bctx = cachedBackdropCanvas.getContext('2d');
    if (bctx) {
      paintCityBackdrop(bctx, scene, lighting, lightDir, config);
      cachedBackdropKey = key;
      ctx.drawImage(cachedBackdropCanvas, 0, 0);
      return;
    }
  }
  paintCityBackdrop(ctx, scene, lighting, lightDir, config);
}

function paintCityBackdrop(
  ctx: CanvasRenderingContext2D,
  scene: SceneGeometry,
  lighting: StickCityLighting,
  lightDir: [number, number, number],
  config: BloodTuningConfig
): void {
  const { width, height, wallTopY, wallBottomY, curbY } = scene;

  // Base deep backdrop above wall
  ctx.fillStyle = '#0a0d13';
  ctx.fillRect(0, 0, width, height);

  // 1. Vertical Concrete/Plaster Building Wall Facade
  const wallGrad = ctx.createLinearGradient(0, wallTopY, 0, wallBottomY);
  wallGrad.addColorStop(0, lighting.wallTint);
  wallGrad.addColorStop(1, lighting.groundTint);
  ctx.fillStyle = wallGrad;
  ctx.fillRect(0, wallTopY, width, wallBottomY - wallTopY);

  // Architectural wall panel seams & cornice
  ctx.strokeStyle = 'rgba(0,0,0,0.28)';
  ctx.lineWidth = 1;
  for (let x = 80; x < width; x += 120) {
    ctx.beginPath();
    ctx.moveTo(x, wallTopY);
    ctx.lineTo(x, wallBottomY);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.fillRect(0, wallTopY, width, 3);

  // Wall base ambient occlusion shadow
  const baseAO = ctx.createLinearGradient(0, wallBottomY - 12, 0, wallBottomY + 14);
  baseAO.addColorStop(0, 'rgba(0,0,0,0)');
  baseAO.addColorStop(0.5, 'rgba(0,0,0,0.42)');
  baseAO.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = baseAO;
  ctx.fillRect(0, wallBottomY - 12, width, 26);

  // 2. Concrete Sidewalk (between wallBottomY and curbY)
  ctx.fillStyle = lighting.curbTint;
  ctx.fillRect(0, wallBottomY, width, curbY - wallBottomY);

  // Sidewalk slab joints in subtle 3D perspective
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.lineWidth = 1;
  for (let x = 40; x < width; x += 96) {
    ctx.beginPath();
    ctx.moveTo(x, wallBottomY);
    ctx.lineTo(x - 10, curbY);
    ctx.stroke();
  }

  // 3. Granite Curb Lip & 3D Vertical Drop-Off Face
  ctx.fillStyle = 'rgba(255,255,255,0.09)';
  ctx.fillRect(0, curbY - 3, width, 3);
  ctx.fillStyle = 'rgba(0,0,0,0.48)';
  ctx.fillRect(0, curbY, width, 12);

  // 4. Asphalt Road Surface (curbY + 12 to bottom)
  ctx.fillStyle = lighting.groundTint;
  ctx.fillRect(0, curbY + 12, width, height - (curbY + 12));

  // Road lane dashes
  ctx.fillStyle =
    lighting.id === 'moonlight'
      ? 'rgba(130, 145, 175, 0.16)'
      : lighting.id === 'streetlamp'
      ? 'rgba(210, 180, 118, 0.22)'
      : 'rgba(220, 200, 130, 0.26)';
  const laneY = curbY + Math.round((height - curbY) * 0.56);
  for (let x = 32; x < width; x += 92) {
    ctx.fillRect(x, laneY, 46, 5);
  }

  // Deterministic asphalt mineral grain so blood adherence reads clearly
  const rnd = makePrng(9001);
  ctx.fillStyle = lighting.id === 'moonlight' ? 'rgba(190,210,255,0.035)' : 'rgba(255,255,255,0.045)';
  for (let i = 0; i < 340; i++) {
    const gx = rnd() * width;
    const gy = wallBottomY + rnd() * (height - wallBottomY);
    const gs = 1 + rnd() * 1.4;
    ctx.fillRect(gx, gy, gs, gs);
  }

  // Directional sky / streetlamp pool of light across the street
  const lx = width * 0.5 - lightDir[0] * width * 0.42;
  const ly = height * 0.46 - lightDir[1] * height * 0.36;
  const lightWash = ctx.createRadialGradient(lx, ly, 20, lx, ly, Math.max(width, height) * 0.65);
  lightWash.addColorStop(0, lighting.skyGlow);
  lightWash.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = lightWash;
  ctx.fillRect(0, 0, width, height);

  // Subtle terrain slope compass indicator in bottom-right corner
  if (config.slopeStrength > 0.04) {
    const cx = width - 46;
    const cy = height - 42;
    const sRad = (config.slopeAngleDeg * Math.PI) / 180;
    const r = 16;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();

    const ax = Math.cos(sRad) * (r - 3);
    const ay = Math.sin(sRad) * (r - 3);
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-ax * 0.45, -ay * 0.45);
    ctx.lineTo(ax, ay);
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.arc(ax, ay, 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/**
 * Draws a Stick City 3D-shaded character silhouette faithfully reflecting Pass 01's
 * moonlit slate-indigo night shading + silver-blue Fresnel rim (proving the night
 * blackout bug is fixed and showing blood contrast against the 3D player model).
 */
function drawStickCityCharacter(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  lighting: StickCityLighting,
  lightDir: [number, number, number]
): void {
  const isNight = lighting.contrast < 0.28;
  const shadowDx = lightDir[0] * 28;
  const shadowDy = lightDir[1] * 22;

  ctx.save();
  ctx.translate(x, y);

  // Ground cast shadow
  ctx.fillStyle = isNight ? 'rgba(6, 10, 18, 0.52)' : 'rgba(8, 10, 14, 0.44)';
  ctx.beginPath();
  ctx.ellipse(shadowDx * 0.45, shadowDy * 0.35 + 2, 18, 9, Math.atan2(shadowDy, shadowDx), 0, Math.PI * 2);
  ctx.fill();

  const bodyFill = isNight
    ? '#465878'
    : lighting.id === 'streetlamp'
    ? '#5a5047'
    : lighting.id === 'dusk'
    ? '#594c52'
    : '#535e70';
  const rimStroke = isNight
    ? 'rgba(158, 199, 255, 0.78)'
    : lighting.id === 'streetlamp'
    ? 'rgba(255, 218, 152, 0.72)'
    : 'rgba(240, 246, 255, 0.65)';
  const inkStroke = '#0d0b0f';

  // Helper for 3D-cylindrical capsule limb with Pass 01 Fresnel rim
  const drawCapsule = (x1: number, y1: number, x2: number, y2: number, w: number) => {
    ctx.lineCap = 'round';
    // Ink outline
    ctx.strokeStyle = inkStroke;
    ctx.lineWidth = w + 3;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Base cel-lit cylinder body
    ctx.strokeStyle = bodyFill;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Up-light Fresnel rim highlight
    ctx.strokeStyle = rimStroke;
    ctx.lineWidth = Math.max(1.2, w * 0.24);
    ctx.beginPath();
    ctx.moveTo(x1 - lightDir[0] * (w * 0.24), y1 - lightDir[1] * (w * 0.24));
    ctx.lineTo(x2 - lightDir[0] * (w * 0.24), y2 - lightDir[1] * (w * 0.24));
    ctx.stroke();
  };

  // Legs
  drawCapsule(-2, -16, -9, 0, 5.5);
  drawCapsule(3, -16, 10, 1, 5.5);
  // Torso
  drawCapsule(0, -17, 0, -40, 7.5);
  // Arms (ready stance)
  drawCapsule(-1, -36, -13, -24, 5);
  drawCapsule(1, -36, 15, -30, 5);

  // Head sphere with radial 3D volume shading + moonlit rim
  const headY = -51;
  const headR = 9.5;
  ctx.beginPath();
  ctx.arc(0, headY, headR + 1.4, 0, Math.PI * 2);
  ctx.fillStyle = inkStroke;
  ctx.fill();

  const headGrad = ctx.createRadialGradient(
    -lightDir[0] * 4.5,
    headY - lightDir[1] * 4.5 - 2,
    1.5,
    0,
    headY,
    headR
  );
  if (isNight) {
    headGrad.addColorStop(0, '#8ba9d8');
    headGrad.addColorStop(0.55, '#4b5f82');
    headGrad.addColorStop(1, '#263147');
  } else if (lighting.id === 'streetlamp') {
    headGrad.addColorStop(0, '#d9b584');
    headGrad.addColorStop(0.55, '#6a5b4e');
    headGrad.addColorStop(1, '#2e2725');
  } else {
    headGrad.addColorStop(0, '#a6b3c7');
    headGrad.addColorStop(0.55, '#596578');
    headGrad.addColorStop(1, '#2a303c');
  }
  ctx.beginPath();
  ctx.arc(0, headY, headR, 0, Math.PI * 2);
  ctx.fillStyle = headGrad;
  ctx.fill();

  // Pass 01 Silver-Blue Moon / Key Fresnel Rim Arc on head
  ctx.beginPath();
  const rimAng = Math.atan2(-lightDir[1], -lightDir[0]);
  ctx.arc(0, headY, headR - 1.2, rimAng - 0.9, rimAng + 0.9);
  ctx.strokeStyle = rimStroke;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.restore();
}

function paintPoolsPass03Layered(
  ctx: CanvasRenderingContext2D,
  pools: ActiveBloodPool[],
  lighting: StickCityLighting,
  config: BloodTuningConfig
): void {
  const prepared = pools
    .map((pool) => {
      const prog = clamp((pool.age - pool.hold) / Math.max(0.1, pool.duration - pool.hold), 0, 1);
      if (prog <= 0.005) return null;
      const pal = deriveLitBloodPalette(pool.baseRgb, lighting, config.wetReflectivity, pool.oxidation);
      const easeExp = 2.4 + config.poolViscosity * 1.4;
      const ease = 1 - Math.pow(1 - prog, easeExp);
      const scale = 0.15 + 0.85 * ease;
      const fadeIn = smoothstep(0, 0.14, prog);
      return { pool, prog, pal, scale, fadeIn };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  if (prepared.length === 0) return;

  // Layer A: All capillary asphalt absorption halos underneath liquid sheets
  for (let i = 0; i < prepared.length; i++) {
    const { pool, pal, scale, fadeIn } = prepared[i];
    const g = pool.geometry;
    ctx.save();
    ctx.globalAlpha = fadeIn;
    ctx.translate(pool.x, pool.y);
    ctx.scale(scale, scale);
    const soakExpand = 1.035 + config.surfaceAdherence * 0.04;
    ctx.scale(soakExpand, soakExpand);
    traceClosedSmoothPath(ctx, g.contour);
    ctx.fillStyle = pal.soak;
    ctx.fill();
    ctx.restore();
  }

  // Layer B: Unified liquid body, asphalt pores, downhill rivulets, and perimeter satellites
  for (let i = 0; i < prepared.length; i++) {
    const { pool, prog, pal, scale, fadeIn } = prepared[i];
    const g = pool.geometry;
    const br = g.baseRadius;

    ctx.save();
    ctx.globalAlpha = fadeIn;
    ctx.translate(pool.x, pool.y);
    ctx.scale(scale, scale);

    ctx.save();
    ctx.scale(1, 0.8);
    const grad = ctx.createRadialGradient(
      g.coreOffset[0],
      g.coreOffset[1] / 0.8,
      br * 0.08,
      g.coreOffset[0],
      g.coreOffset[1] / 0.8,
      br * 1.38
    );
    grad.addColorStop(0, pal.deepCore);
    grad.addColorStop(0.58, pal.body);
    grad.addColorStop(1, pal.edge);
    ctx.fillStyle = grad;
    ctx.scale(1, 1 / 0.8);
    traceClosedSmoothPath(ctx, g.contour);
    ctx.fill();
    ctx.restore();

    // Subtle asphalt pore adherence near rim
    if (config.surfaceAdherence > 0.25) {
      ctx.fillStyle = pal.soak;
      for (let p = 0; p < g.asphaltPores.length; p++) {
        const pore = g.asphaltPores[p];
        ctx.beginPath();
        ctx.arc(pore.x, pore.y, pore.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Downhill gravity rivulets with viscous tip bead
    for (let r = 0; r < g.rivulets.length; r++) {
      const rv = g.rivulets[r];
      if (prog <= rv.delay) continue;
      const rp = clamp((prog - rv.delay) / Math.max(0.2, 1 - rv.delay), 0, 1);
      const rease = 1 - Math.pow(1 - rp, 2.3);
      const endX = rv.p0[0] + (rv.tip[0] - rv.p0[0]) * rease;
      const endY = rv.p0[1] + (rv.tip[1] - rv.p0[1]) * rease;
      const c1x = rv.p0[0] + (rv.p1[0] - rv.p0[0]) * rease;
      const c1y = rv.p0[1] + (rv.p1[1] - rv.p0[1]) * rease;
      const c2x = rv.p0[0] + (rv.p2[0] - rv.p0[0]) * rease;
      const c2y = rv.p0[1] + (rv.p2[1] - rv.p0[1]) * rease;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(rv.p0[0], rv.p0[1]);
      ctx.bezierCurveTo(c1x, c1y, c2x, c2y, endX, endY);
      ctx.strokeStyle = pal.body;
      ctx.lineWidth = rv.width * (0.95 + 0.2 * (1 - rease));
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(endX, endY, rv.width * 0.65, 0, Math.PI * 2);
      ctx.fillStyle = pal.deepCore;
      ctx.fill();
      ctx.restore();
    }

    // Pinched satellite micro-droplets
    for (let d = 0; d < g.droplets.length; d++) {
      const dr = g.droplets[d];
      if (prog <= dr.delay) continue;
      const dp = smoothstep(dr.delay, Math.min(1, dr.delay + 0.24), prog);
      ctx.save();
      ctx.globalAlpha *= dp;
      tracePinchedSpatter(ctx, dr.x, dr.y, dr.ang, dr.len, dr.wid, dr.neckRatio);
      ctx.fillStyle = d % 3 === 0 ? pal.body : pal.edge;
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  // Layer C: Soft Fresnel wet meniscus reflections on top of merged liquid surface
  for (let i = 0; i < prepared.length; i++) {
    const { pool, prog, pal, scale, fadeIn } = prepared[i];
    if (pal.wetnessFactor <= 0.1 || prog <= 0.24) continue;
    const g = pool.geometry;
    const br = g.baseRadius;
    const specAlpha = smoothstep(0.24, 0.8, prog) * pal.wetnessFactor * 0.78;

    ctx.save();
    ctx.globalAlpha = fadeIn * specAlpha;
    ctx.translate(pool.x, pool.y);
    ctx.scale(scale, scale);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let a = 0; a < g.specArcs.length; a++) {
      const arc = g.specArcs[a];
      if (arc.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(arc[0][0], arc[0][1]);
      for (let k = 1; k < arc.length - 1; k++) {
        const mx = (arc[k][0] + arc[k + 1][0]) * 0.5;
        const my = (arc[k][1] + arc[k + 1][1]) * 0.5;
        ctx.quadraticCurveTo(arc[k][0], arc[k][1], mx, my);
      }
      ctx.lineTo(arc[arc.length - 1][0], arc[arc.length - 1][1]);
      ctx.strokeStyle = pal.specular;
      ctx.lineWidth = clamp(br * 0.044, 0.65, 1.25);
      ctx.stroke();

      const mid = Math.floor(arc.length * 0.5);
      ctx.beginPath();
      ctx.moveTo(arc[Math.max(0, mid - 1)][0], arc[Math.max(0, mid - 1)][1]);
      ctx.quadraticCurveTo(
        arc[mid][0],
        arc[mid][1],
        arc[Math.min(arc.length - 1, mid + 1)][0],
        arc[Math.min(arc.length - 1, mid + 1)][1]
      );
      ctx.strokeStyle = pal.glint;
      ctx.lineWidth = clamp(br * 0.022, 0.45, 0.82);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/**
 * Renders Pass 02 pool style (unlit fixed palette + overlapping separate lobes)
 * for direct before/after comparison.
 */
function paintPoolPass02(ctx: CanvasRenderingContext2D, pool: ActiveBloodPool): void {
  const prog = clamp((pool.age - pool.hold) / Math.max(0.1, pool.duration - pool.hold), 0, 1);
  if (prog <= 0.005) return;

  const pal = derivePass02Palette(pool.baseRgb);
  const ease = 1 - Math.pow(1 - prog, 2.8);
  const scale = 0.16 + 0.84 * ease;
  const fadeIn = smoothstep(0, 0.16, prog);
  const g = pool.geometry;
  const br = g.baseRadius;

  ctx.save();
  ctx.globalAlpha = fadeIn;
  ctx.translate(pool.x, pool.y);
  ctx.scale(scale, scale);

  // Soft soak
  ctx.save();
  ctx.scale(1.045, 1.045);
  traceClosedSmoothPath(ctx, g.contour);
  ctx.fillStyle = pal.soak;
  ctx.fill();
  ctx.restore();

  // Main contour with un-foreshortened radial gradient
  const grad = ctx.createRadialGradient(g.coreOffset[0], g.coreOffset[1], br * 0.05, g.coreOffset[0], g.coreOffset[1], br * 1.32);
  grad.addColorStop(0, pal.deepCore);
  grad.addColorStop(0.52, pal.body);
  grad.addColorStop(1, pal.edge);
  ctx.fillStyle = grad;
  traceClosedSmoothPath(ctx, g.contour);
  ctx.fill();

  // Pass 02 overlapping lobes (causes visible darker overlap seam)
  for (let i = 0; i < g.lobes.length; i++) {
    const lobe = g.lobes[i];
    if (prog <= lobe.delay) continue;
    const lp = clamp((prog - lobe.delay) / Math.max(0.22, 1 - lobe.delay), 0, 1);
    const ls = 0.25 + 0.75 * (1 - Math.pow(1 - lp, 2.4));
    ctx.save();
    ctx.translate(lobe.cx * (1 - ls), lobe.cy * (1 - ls));
    ctx.scale(ls, ls);
    traceClosedSmoothPath(ctx, lobe.contour);
    ctx.fillStyle = pal.body;
    ctx.fill();
    ctx.restore();
  }

  // Pass 02 faint static pink-white specular arc
  if (prog > 0.3) {
    ctx.save();
    ctx.globalAlpha *= smoothstep(0.3, 0.85, prog) * 0.5;
    for (let a = 0; a < g.specArcs.length; a++) {
      const arc = g.specArcs[a];
      if (arc.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(arc[0][0], arc[0][1]);
      for (let k = 1; k < arc.length; k++) ctx.lineTo(arc[k][0], arc[k][1]);
      ctx.strokeStyle = pal.specular;
      ctx.lineWidth = clamp(br * 0.042, 0.65, 1.15);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.restore();
}

function paintGroundDecals(
  ctx: CanvasRenderingContext2D,
  decals: GroundSpatterDecal[],
  lighting: StickCityLighting,
  config: BloodTuningConfig,
  usePass02: boolean
): void {
  for (let i = 0; i < decals.length; i++) {
    const d = decals[i];
    const pal = usePass02
      ? derivePass02Palette([152, 18, 26], d.opacity)
      : deriveLitBloodPalette([152, 18, 26], lighting, config.wetReflectivity, d.oxidation, d.opacity);

    ctx.save();
    if (usePass02) {
      tracePass02Arrowhead(ctx, d.x, d.y, d.ang, d.len, d.wid);
      ctx.fillStyle = i % 3 === 0 ? pal.deepCore : i % 3 === 1 ? pal.body : pal.edge;
      ctx.fill();
    } else {
      if (d.wid > 1.8 && config.surfaceAdherence > 0.3) {
        tracePinchedSpatter(ctx, d.x, d.y, d.ang, d.len * 1.08, d.wid * 1.14, d.neckPinch);
        ctx.fillStyle = pal.soak;
        ctx.fill();
      }
      tracePinchedSpatter(ctx, d.x, d.y, d.ang, d.len, d.wid, d.neckPinch);
      ctx.fillStyle = d.variant === 'fleck' ? pal.edge : i % 3 === 0 ? pal.deepCore : pal.body;
      ctx.fill();

      if (d.wid > 2.1 && pal.wetnessFactor > 0.25) {
        const ca = Math.cos(d.ang);
        const sa = Math.sin(d.ang);
        ctx.fillStyle = pal.specular;
        ctx.beginPath();
        ctx.arc(d.x + ca * d.len * 0.34, d.y + sa * d.len * 0.34, Math.max(0.5, d.wid * 0.22), 0, Math.PI * 2);
        ctx.fill();
      }

      for (let s = 0; s < d.satellites.length; s++) {
        const sat = d.satellites[s];
        ctx.save();
        ctx.translate(d.x + sat.ox, d.y + sat.oy);
        ctx.rotate(sat.ang);
        ctx.beginPath();
        ctx.ellipse(0, 0, sat.r * sat.elongated, sat.r * 0.72, 0, 0, Math.PI * 2);
        ctx.fillStyle = pal.edge;
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
  }
}

function paintWallDrips(
  ctx: CanvasRenderingContext2D,
  drips: WallDrip[],
  lighting: StickCityLighting,
  config: BloodTuningConfig,
  lightDir: [number, number, number]
): void {
  for (let i = 0; i < drips.length; i++) {
    const d = drips[i];
    const pal = deriveLitBloodPalette([148, 17, 24], lighting, config.wetReflectivity, d.oxidation, 0.94);
    const len = d.currentY - d.startY;

    ctx.save();
    // Impact blotch adhering to vertical concrete wall
    ctx.fillStyle = pal.soak;
    ctx.beginPath();
    ctx.ellipse(d.x, d.startY, d.impactRadius * 1.15, d.impactRadius * 1.05, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = len > 1.5 ? pal.deepCore : pal.body;
    ctx.beginPath();
    ctx.ellipse(d.x, d.startY, d.impactRadius, d.impactRadius * 0.88, 0, 0, Math.PI * 2);
    ctx.fill();

    // Gravity-driven sinuous tapered trickle trail (thin upper neck -> heavy bottom bead)
    if (len > 1.5) {
      const wobble1 = Math.sin(d.wobbleSeed) * 2.1;
      const wobble2 = Math.cos(d.wobbleSeed * 0.7) * 1.4;
      const midY = d.startY + len * 0.5;
      const tipX = d.x + wobble2 * 0.45;

      // Upper translucent meniscus trail
      ctx.beginPath();
      ctx.moveTo(d.x, d.startY);
      ctx.quadraticCurveTo(d.x + wobble1, midY, tipX, d.currentY);
      ctx.strokeStyle = pal.body;
      ctx.lineWidth = d.trailWidth;
      ctx.lineCap = 'round';
      ctx.stroke();

      // Heavy surface-tension droplet bead at drip tip
      ctx.beginPath();
      ctx.ellipse(tipX, d.currentY, d.beadRadius * 0.84, d.beadRadius * 1.18, 0, 0, Math.PI * 2);
      ctx.fillStyle = pal.deepCore;
      ctx.fill();

      // Subtle grazing wet glint on the tip bead
      if (pal.wetnessFactor > 0.16) {
        ctx.beginPath();
        ctx.arc(
          tipX - lightDir[0] * d.beadRadius * 0.3,
          d.currentY - d.beadRadius * 0.25,
          Math.max(0.45, d.beadRadius * 0.28),
          0,
          Math.PI * 2
        );
        ctx.fillStyle = pal.glint;
        ctx.fill();
      }
    }
    ctx.restore();
  }
}

function paintAirborneParticles(
  ctx: CanvasRenderingContext2D,
  state: BloodSimState,
  lighting: StickCityLighting,
  config: BloodTuningConfig
): void {
  const pal = deriveLitBloodPalette([168, 22, 30], lighting, config.wetReflectivity, 0, 0.94);

  for (let i = 0; i < state.particles.length; i++) {
    const p = state.particles[i];
    const sx = p.x;
    const sy = p.y - p.z * 0.85;
    const trailX = sx - p.vx * 0.022;
    const trailY = sy - (p.vy - p.vz * 0.85) * 0.022;

    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, Math.max(0.8, p.radius * 0.7), Math.max(0.5, p.radius * 0.45), 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = pal.edge;
    ctx.lineWidth = Math.max(1.1, p.radius * 0.95);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(trailX, trailY);
    ctx.lineTo(sx, sy);
    ctx.stroke();

    ctx.fillStyle = pal.body;
    ctx.beginPath();
    ctx.arc(sx, sy, Math.max(0.9, p.radius * 0.62), 0, Math.PI * 2);
    ctx.fill();
  }
}

export function renderBloodScene(
  ctx: CanvasRenderingContext2D,
  state: BloodSimState,
  scene: SceneGeometry,
  lighting: StickCityLighting,
  lightDir: [number, number, number],
  config: BloodTuningConfig,
  passMode: RenderPassMode,
  splitRatio = 0.5
): void {
  const { width, height, curbY } = scene;
  drawCityEnvironment(ctx, scene, lighting, lightDir, config);

  const renderBloodLayer = (usePass02: boolean) => {
    paintGroundDecals(ctx, state.decals, lighting, config, usePass02);

    if (usePass02) {
      for (let i = 0; i < state.pools.length; i++) {
        paintPoolPass02(ctx, state.pools[i]);
      }
    } else {
      paintPoolsPass03Layered(ctx, state.pools, lighting, config);
      paintWallDrips(ctx, state.wallDrips, lighting, config, lightDir);
    }

    paintAirborneParticles(ctx, state, lighting, config);
  };

  if (passMode === 'split') {
    const splitX = Math.round(width * clamp(splitRatio, 0.1, 0.9));

    // Left side: Pass 02 (Before)
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, splitX, height);
    ctx.clip();
    renderBloodLayer(true);
    ctx.restore();

    // Right side: Pass 03 (Refined)
    ctx.save();
    ctx.beginPath();
    ctx.rect(splitX, 0, width - splitX, height);
    ctx.clip();
    renderBloodLayer(false);
    ctx.restore();

    // Crisp hairline divider
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(splitX, 0);
    ctx.lineTo(splitX, height);
    ctx.stroke();

    // Clean typographic labels inside split viewport
    ctx.font = '600 11px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(11, 14, 20, 0.78)';
    ctx.fillRect(14, 14, 134, 24);
    ctx.fillRect(width - 154, 14, 140, 24);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText('Pass 02 (Handoff)', 24, 30);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText('Pass 03 (Refined)', width - 142, 30);
  } else {
    renderBloodLayer(passMode === 'pass02');
  }

  // Draw the Pass 01 moonlit/lit 3D Stick City character standing near sidewalk
  drawStickCityCharacter(ctx, Math.round(width * 0.2), curbY - 18, lighting, lightDir);
}
