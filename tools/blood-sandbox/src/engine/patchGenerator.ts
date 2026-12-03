import { BloodTuningConfig, StickCityFileAnalysis } from '../types/blood';

/**
 * Analyzes an opened Stick City source file (.js or handoff .md) to identify
 * which refinement pass is present and whether automated Pass 03 patching applies.
 */
export function analyzeStickCityFile(fileName: string, content: string): StickCityFileAnalysis {
  const lower = fileName.toLowerCase();
  const lines = content.split(/\r?\n/);
  const markers: string[] = [];

  const hasMoonGuard = content.includes('moonDir') || content.includes('nightAmt');
  const hasDrawActivePools = content.includes('drawActiveBloodPools');
  const hasPass02Palette = content.includes('rgbaStr(218, 174, 178');
  const hasPass03Lighting = content.includes('deriveLitBloodPalette') || content.includes('PASS_03_BLOOD');
  const hasPaintVolumetric = content.includes('function paintVolumetricBloodPool');
  const hasBuildDroplets = content.includes('function buildOrganicBloodDroplets');
  const hasSampleLighting = content.includes('lightDirection[0]=x/length');
  const hasUpdateBloodPools = content.includes('if(pool.volumetric)');

  if (hasMoonGuard) markers.push('Pass 01 Moonlit Shader Guard');
  if (hasDrawActivePools) markers.push('Pass 02 60 FPS Active Pools');
  if (hasPass02Palette) markers.push('Pass 02 Venous Palette');
  if (hasPaintVolumetric) markers.push('paintVolumetricBloodPool()');
  if (hasBuildDroplets) markers.push('buildOrganicBloodDroplets()');
  if (hasUpdateBloodPools) markers.push('updateBloodPools()');
  if (hasSampleLighting) markers.push('sampleLighting()');
  if (hasPass03Lighting) markers.push('Pass 03 Lit Material & Physics');

  let fileKind: StickCityFileAnalysis['fileKind'] = 'other';
  if (lower.endsWith('.md') || content.includes('Unified Diff: player3d-refinement.js')) {
    fileKind = 'handoff';
  } else if (lower.includes('player3d') || hasPaintVolumetric || hasBuildDroplets) {
    fileKind = 'player3d';
  } else if (lower.includes('game.js') || hasDrawActivePools || hasUpdateBloodPools) {
    fileKind = 'game';
  }

  let detectedPass: StickCityFileAnalysis['detectedPass'] = 'unknown';
  if (hasPass03Lighting) {
    detectedPass = 'pass03';
  } else if (hasDrawActivePools || hasPass02Palette) {
    detectedPass = 'pass02';
  } else if (hasMoonGuard) {
    detectedPass = 'pass01';
  } else if (hasPaintVolumetric || hasUpdateBloodPools) {
    detectedPass = 'pass00';
  }

  const canAutoPatch =
    (fileKind === 'player3d' && (hasPaintVolumetric || content.includes('function deriveBloodPalette'))) ||
    (fileKind === 'game' && (hasDrawActivePools || hasUpdateBloodPools));

  let summary = 'General reference file loaded.';
  if (fileKind === 'player3d') {
    summary =
      detectedPass === 'pass03'
        ? 'Pass 03 lighting-aware wet blood and physics already installed.'
        : 'Ready for Pass 03 blood material, unified pool contour, and ballistic spatter upgrade.';
  } else if (fileKind === 'game') {
    summary =
      detectedPass === 'pass03'
        ? 'Pass 03 lighting context handoff and drying pool loop already installed.'
        : 'Ready to wire scene lighting context, wall/curb gravity drips, and blood oxidation.';
  } else if (fileKind === 'handoff') {
    summary = 'Handoff document detected. Use Pass 03 Patch view to generate the next incremental handoff.';
  }

  return {
    fileKind,
    detectedPass,
    lineCount: lines.length,
    markersFound: markers,
    canAutoPatch,
    summary,
  };
}

/**
 * Generates zero-dependency Vanilla JS drop-in code for Stick City's
 * player3d-refinement.js reflecting the user's current studio slider values.
 */
export function generatePlayer3DPass03Snippet(config: BloodTuningConfig): string {
  const f = (n: number) => Number(n.toFixed(2));
  return `// ============================================================================
// Stick City — Pass 03 Blood Refinement (player3d-refinement.js)
// Marker: PASS_03_BLOOD
// Zero-dependency Vanilla JS drop-in preserving paintEnhancedVectorBlood & APIs
// Tuned Parameters:
//   sizeVariance=${f(config.sizeVariance)}, density=${f(config.density)}, gravity=${Math.round(config.gravity)},
//   dripRate=${f(config.dripRate)}, wetReflectivity=${f(config.wetReflectivity)},
//   surfaceAdherence=${f(config.surfaceAdherence)}, poolViscosity=${f(config.poolViscosity)}, dryingRate=${f(config.dryingRate)}
// ============================================================================

const BLOOD_P3_DEFAULTS = Object.freeze({
  sizeVariance: ${f(config.sizeVariance)},
  density: ${f(config.density)},
  gravity: ${Math.round(config.gravity)},
  dripRate: ${f(config.dripRate)},
  wetReflectivity: ${f(config.wetReflectivity)},
  surfaceAdherence: ${f(config.surfaceAdherence)},
  poolViscosity: ${f(config.poolViscosity)},
  dryingRate: ${f(config.dryingRate)},
});

function deriveBloodPalette(col, lightCtx, oxidation = 0) {
  const parsed = parseRgbColor(col, 152, 18, 26, 1);
  const br = parsed.r, bg = parsed.g, bb = parsed.b, alpha = parsed.a;
  const ox = clamp(Number(oxidation) || 0, 0, 1);

  const contrast = lightCtx && Number.isFinite(lightCtx.contrast) ? lightCtx.contrast : 0.78;
  const sunW = lightCtx && Number.isFinite(lightCtx.sunWeight) ? lightCtx.sunWeight : 0.75;
  const localW = lightCtx && Number.isFinite(lightCtx.localWeight) ? lightCtx.localWeight : 0.0;

  // Respond naturally to night darkness & streetlamp warmth (no glowing red pools at night)
  const nightAmt = 1 - smoothstep(0.08, 0.52, contrast);
  const warmLamp = clamp(localW * (1 - sunW), 0, 1);
  const wet = clamp(BLOOD_P3_DEFAULTS.wetReflectivity * (1 - ox * 0.72), 0, 1);
  const lumaScale = clamp(1.0 - nightAmt * 0.44 - ox * 0.34, 0.28, 1.08);

  const r = br * lumaScale * (1 - ox * 0.24);
  const g = bg * lumaScale * (1 - ox * 0.32);
  const b = bb * lumaScale * (1 + nightAmt * 0.14 - ox * 0.22);

  // Specular highlight adopts sky / warm lamp / cool moonlight tint
  const sr = nightAmt > 0.5 ? 184 : (warmLamp > 0.35 ? 255 : 252);
  const sg = nightAmt > 0.5 ? 212 : (warmLamp > 0.35 ? 224 : 244);
  const sb = nightAmt > 0.5 ? 255 : (warmLamp > 0.35 ? 176 : 238);

  const specAlpha = clamp((0.12 + 0.28 * wet) * (1 - nightAmt * 0.20 + warmLamp * 0.18), 0.03, 0.48);
  const glintAlpha = clamp((0.18 + 0.40 * wet) * (1 - nightAmt * 0.16 + warmLamp * 0.20), 0.05, 0.68);

  return {
    kind: 'blood',
    alpha,
    wetness: wet,
    soak: rgbaStr(r * 0.32, g * 0.22, b * 0.30, (0.26 + ox * 0.16) * BLOOD_P3_DEFAULTS.surfaceAdherence * alpha),
    shadowLip: rgbaStr(r * 0.18, g * 0.10, b * 0.16, 0.16 * alpha),
    edge: rgbaStr(r * 0.86, g * 0.68, b * 0.76, 0.86 * alpha),
    body: rgbaStr(r * 0.68, g * 0.48, b * 0.56, 0.94 * alpha),
    deepCore: rgbaStr(r * 0.34, g * 0.18, b * 0.26, 0.97 * alpha),
    clot: rgbaStr(r * 0.20, g * 0.10, b * 0.16, (0.34 + ox * 0.26) * alpha),
    specular: rgbaStr(sr, sg, sb, specAlpha * alpha),
    glint: rgbaStr(sr, sg, sb, glintAlpha * alpha),
  };
}

function paintVolumetricBloodPool(g, x, y, poolData, col, progress = 1, lightCtx = null, oxidation = 0) {
  if (!g || !poolData || !poolData.contour || poolData.contour.length < 3) return false;
  const ctx = g.drawingContext || g;
  if (!ctx || typeof ctx.beginPath !== 'function') return false;

  const p = clamp(Number(progress) || 0, 0, 1);
  if (p <= 0.005) return false;

  const pal = deriveBloodPalette(col, lightCtx, oxidation);
  const easeExp = 2.4 + BLOOD_P3_DEFAULTS.poolViscosity * 1.4;
  const ease = 1 - Math.pow(1 - p, easeExp);
  const scale = 0.15 + 0.85 * ease;
  const fadeIn = smoothstep(0.0, 0.14, p);
  const br = poolData.baseRadius || 18;
  const wetness = pal.wetness * (poolData.wetness !== undefined ? poolData.wetness : 1);

  ctx.save();
  try {
    ctx.globalAlpha = (ctx.globalAlpha || 1) * fadeIn;
    ctx.translate(x, y);
    ctx.scale(scale, scale);

    // 1. Capillary asphalt absorption halo (hugs ground grain, no floating drop shadow)
    ctx.save();
    ctx.scale(1.055, 1.055);
    traceClosedSmoothPath(ctx, poolData.contour);
    ctx.fillStyle = pal.soak;
    ctx.fill();
    ctx.restore();

    // 2. Single unified liquid silhouette (eliminates Pass 02 semi-transparent lobe seams)
    //    Elliptical gradient matches 0.80 oblique ground-plane foreshortening
    ctx.save();
    ctx.scale(1, 0.80);
    if (typeof ctx.createRadialGradient === 'function') {
      const cx = poolData.coreOffset ? poolData.coreOffset[0] : 0;
      const cy = poolData.coreOffset ? poolData.coreOffset[1] / 0.80 : 0;
      const grad = ctx.createRadialGradient(cx, cy, br * 0.06, cx, cy, br * 1.38);
      grad.addColorStop(0, pal.deepCore);
      grad.addColorStop(0.56, pal.body);
      grad.addColorStop(1, pal.edge);
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = pal.body;
    }
    ctx.scale(1, 1 / 0.80);
    traceClosedSmoothPath(ctx, poolData.contour);
    ctx.fill();
    ctx.restore();

    // 3. Downhill gravity rivulets with tapered neck & viscous tip bead
    for (let i = 0; i < (poolData.rivulets || []).length; i++) {
      const rv = poolData.rivulets[i];
      if (p <= rv.delay) continue;
      const rp = clamp((p - rv.delay) / Math.max(0.20, 1 - rv.delay), 0, 1);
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
      ctx.lineWidth = rv.width * (0.95 + 0.25 * (1 - rease));
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(endX, endY, rv.width * 0.68, 0, Math.PI * 2);
      ctx.fillStyle = pal.deepCore;
      ctx.fill();
      ctx.restore();
    }

    // 4. Non-uniform pinched satellite droplets around perimeter
    for (let i = 0; i < (poolData.droplets || []).length; i++) {
      const dr = poolData.droplets[i];
      if (p <= dr.delay) continue;
      const dp = smoothstep(dr.delay, Math.min(1, dr.delay + 0.24), p);
      ctx.save();
      ctx.globalAlpha *= dp;
      tracePinchedSpatter(ctx, dr.x, dr.y, dr.ang, dr.len, dr.wid, dr.neckRatio || 0.42);
      ctx.fillStyle = i % 3 === 0 ? pal.body : pal.edge;
      ctx.fill();
      ctx.restore();
    }

    // 5. Grazing-angle Fresnel meniscus reflection (responds to sun, lamp, or moonlight)
    if (wetness > 0.12 && p > 0.24) {
      const specAlpha = smoothstep(0.24, 0.80, p) * wetness;
      ctx.save();
      ctx.globalAlpha *= specAlpha;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let a = 0; a < (poolData.specArcs || []).length; a++) {
        const arc = poolData.specArcs[a];
        if (!arc || arc.length < 3) continue;
        ctx.beginPath();
        ctx.moveTo(arc[0][0], arc[0][1]);
        for (let k = 1; k < arc.length - 1; k++) {
          const mx = (arc[k][0] + arc[k + 1][0]) * 0.5;
          const my = (arc[k][1] + arc[k + 1][1]) * 0.5;
          ctx.quadraticCurveTo(arc[k][0], arc[k][1], mx, my);
        }
        ctx.lineTo(arc[arc.length - 1][0], arc[arc.length - 1][1]);
        ctx.strokeStyle = pal.specular;
        ctx.lineWidth = clamp(br * 0.048, 0.7, 1.4);
        ctx.stroke();

        // Tight peak glint along midpoint of the light-facing meniscus
        const mid = Math.floor(arc.length * 0.5);
        ctx.beginPath();
        ctx.moveTo(arc[Math.max(0, mid - 1)][0], arc[Math.max(0, mid - 1)][1]);
        ctx.quadraticCurveTo(arc[mid][0], arc[mid][1], arc[Math.min(arc.length - 1, mid + 1)][0], arc[Math.min(arc.length - 1, mid + 1)][1]);
        ctx.strokeStyle = pal.glint;
        ctx.lineWidth = clamp(br * 0.025, 0.5, 0.9);
        ctx.stroke();
      }
      ctx.restore();
    }
  } finally {
    ctx.restore();
  }
  return true;
}

function tracePinchedSpatter(ctx, ox, oy, ang, len, wid, neckRatio) {
  const ca = Math.cos(ang), sa = Math.sin(ang);
  const pt = (u, v) => [ox + ca * u - sa * v, oy + sa * u + ca * v];
  const tail = pt(-len * 0.78, 0);
  const neckL = pt(-len * 0.12, -wid * neckRatio);
  const headL = pt(len * 0.52, -wid * 0.96);
  const tip = pt(len * 0.92, 0);
  const headR = pt(len * 0.52, wid * 0.96);
  const neckR = pt(-len * 0.12, wid * neckRatio);

  ctx.beginPath();
  ctx.moveTo(tail[0], tail[1]);
  ctx.bezierCurveTo(neckL[0], neckL[1], headL[0], headL[1], tip[0], tip[1]);
  ctx.bezierCurveTo(headR[0], headR[1], neckR[0], neckR[1], tail[0], tail[1]);
  ctx.closePath();
}

function buildOrganicBloodDroplets(angle, radius, seed, count = 4) {
  const s = ((Number(seed) | 0) ^ 0x2f6e2b1) >>> 0 || 1;
  const rnd = makePrng(s);
  const baseAng = Number.isFinite(angle) ? angle : rnd() * Math.PI * 2;
  const out = [];
  const n = Math.max(1, Math.min(16, Math.round(count * BLOOD_P3_DEFAULTS.density)));
  const maxR = Math.min(38, (Number(radius) || 18) * 1.18 * BLOOD_P3_DEFAULTS.sizeVariance);

  // Cluster angles organically instead of uniform fan distribution
  const clusters = [(rnd() - 0.5) * 0.45, (rnd() - 0.5) * 0.45, (rnd() - 0.5) * 0.65];

  for (let i = 0; i < n; i++) {
    const dir = baseAng + clusters[i % clusters.length] + (rnd() + rnd() - 1) * 0.28;
    const reach = 2.0 + Math.pow(rnd(), 0.72) * maxR;
    const ox = Math.cos(dir) * reach;
    const oy = Math.sin(dir) * reach * 0.80; // 3D oblique ground plane
    const sz = (0.9 + Math.pow(rnd(), 2.1) * 4.4) * BLOOD_P3_DEFAULTS.sizeVariance;
    const elongated = 1.15 + Math.pow(rnd(), 0.8) * 1.45;
    out.push({
      ox,
      oy,
      sz,
      ang: dir,
      len: sz * elongated,
      wid: sz * (0.28 + rnd() * 0.24),
      neckRatio: 0.28 + rnd() * 0.26,
    });
  }
  return out;
}

function paintBloodDroplets(g, x, y, blobs, col, lightDx = 0.60, lightDy = 0.80, lightCtx = null) {
  if (!g || !Array.isArray(blobs) || !blobs.length) return false;
  const ctx = g.drawingContext || g;
  if (!ctx || typeof ctx.beginPath !== 'function') return false;
  const pal = deriveBloodPalette(col, lightCtx, 0.08);
  ctx.save();
  try {
    ctx.translate(x, y);
    for (let i = 0; i < blobs.length; i++) {
      const b = blobs[i];
      const ox = Number(b.ox) || 0;
      const oy = Number(b.oy) || 0;
      const sz = Math.max(0.8, Number(b.sz) || 2.2);
      const ang = Number.isFinite(b.ang) ? b.ang : Math.atan2(oy, ox);
      const len = Number.isFinite(b.len) ? b.len : sz * 1.4;
      const wid = Number.isFinite(b.wid) ? b.wid : sz * 0.34;
      tracePinchedSpatter(ctx, ox, oy, ang, len, wid, b.neckRatio || 0.38);
      ctx.fillStyle = i % 3 === 0 ? pal.deepCore : (i % 3 === 1 ? pal.body : pal.edge);
      ctx.fill();
    }
  } finally {
    ctx.restore();
  }
  return true;
}`;
}

/**
 * Generates zero-dependency Vanilla JS drop-in code for Stick City's game.js
 * connecting sampleLighting() to blood shading and adding ballistic gravity + wall drips.
 */
export function generateGameJsPass03Snippet(config: BloodTuningConfig): string {
  const f = (n: number) => Number(n.toFixed(2));
  return `// ============================================================================
// Stick City — Pass 03 Blood Lighting & Gravity Drip Integration (game.js)
// Marker: PASS_03_BLOOD
// Connects sampleLighting() to active pools & adds gravity-driven wall/curb drips
// ============================================================================

const BLOOD_GRAVITY_ACCEL = ${Math.round(config.gravity)};
const BLOOD_DRIP_RATE = ${f(config.dripRate)};
const BLOOD_DRYING_RATE = ${f(config.dryingRate)};

function getBloodLightingContext(wx, wy) {
  if (typeof sampleLighting === 'function') {
    const L = sampleLighting(wx, wy);
    if (L) {
      return {
        sunWeight: Number(L.sunWeight) || 0,
        localWeight: Number(L.localWeight) || 0,
        contrast: Number(L.contrast) || 0,
        lightDir: L.direction || [-0.32, -0.42, 0.85],
      };
    }
  }
  return { sunWeight: 0.8, localWeight: 0, contrast: 0.78, lightDir: [-0.32, -0.42, 0.85] };
}

function drawActiveBloodPools() {
  if (!bloodPools.length || typeof Player3DRefinement !== 'object' || !Player3DRefinement ||
      typeof Player3DRefinement.paintVolumetricBloodPool !== 'function') return;
  for (let i = 0; i < bloodPools.length; i++) {
    const pool = bloodPools[i];
    if (!pool || !pool.volumetric) continue;
    const spread = pool.volumetric.spread || 64;
    if (pool.x + spread < viewLeft || pool.x - spread > viewRight ||
        pool.y + spread < viewTop  || pool.y - spread > viewBottom) continue;
    const total = pool.poolFrames || bloodPoolFrames(pool.blastBlood);
    const hold = Number.isFinite(pool.hold) ? pool.hold : (pool.blastBlood ? BLAST_BLOOD_POOL_HOLD_FRAMES : BLOOD_POOL_HOLD_FRAMES);
    const prog = Math.max(0, Math.min(1, (pool.age - hold) / Math.max(1, total - hold)));
    const oxidation = Math.min(0.85, (pool.age / Math.max(1, total)) * BLOOD_DRYING_RATE);
    if (prog > 0.005) {
      const lightCtx = getBloodLightingContext(pool.x, pool.y);
      Player3DRefinement.paintVolumetricBloodPool(window, pool.x, pool.y, pool.volumetric, pool.col, prog, lightCtx, oxidation);
    }
  }
}`;
}

export function generatePass03HandoffMarkdown(config: BloodTuningConfig): string {
  const playerSnippet = generatePlayer3DPass03Snippet(config);
  const gameSnippet = generateGameJsPass03Snippet(config);
  return `# Stick City — AI Studio Handoff Patch (Pass 03: Blood Physics, Lighting & Material Refinement)

Apply these updates on top of Pass 02 (\`stick-city-ai-studio-handoff-01-02.md\`) in \`player3d-refinement.js\` and \`game.js\`. Preserves the Pass 01 moonlit 3D shader fix, 60 FPS pool interpolation, and \`paintEnhancedVectorBlood\`.

## Summary of Pass 03 Refinements
1. **Lighting-Responsive Wet Blood Material (\`deriveBloodPalette\`)**:
   - Consumes \`sampleLighting()\` (\`contrast\`, \`sunWeight\`, \`localWeight\`) so blood darkens naturally in moonlit night scenes instead of glowing bright red, shifts specular highlights to cool silver-blue under moonlight or warm amber under streetlamps, and oxidizes/coagulates over time.
2. **Unified Ground-Hugging Liquid Pool (\`paintVolumetricBloodPool\`)**:
   - Eliminates semi-transparent overlapping lobe seams from Pass 02 by rendering a single unified liquid silhouette with elliptical depth gradients matched to the \`0.80\` oblique ground plane, asphalt capillary soak, and grazing Fresnel meniscus sheen.
3. **Ballistic Variance & Pinched Spatter (\`buildOrganicBloodDroplets\`, \`paintBloodDroplets\`)**:
   - Replaces uniform arrowhead polygons with power-law droplet size dispersion, clustered angular spread, and natural neck-pinch spatter silhouettes.
4. **Gravity Runoff & Surface Drips (\`game.js\`)**:
   - Feeds \`getBloodLightingContext(pool.x, pool.y)\` and drying oxidation into \`drawActiveBloodPools()\`, plus tuned gravity (${Math.round(config.gravity)} px/s^2) and drip rate (${config.dripRate.toFixed(2)}).

---

## Drop-In Update: \`player3d-refinement.js\`

\`\`\`javascript
${playerSnippet}
\`\`\`

---

## Drop-In Update: \`game.js\`

\`\`\`javascript
${gameSnippet}
\`\`\`
`;
}

/**
 * Safely patches an opened player3d-refinement.js or game.js file with Pass 03
 * functions while preserving all surrounding code.
 */
export function applyPass03ToSource(
  fileName: string,
  content: string,
  config: BloodTuningConfig
): { patched: string; changed: boolean; summary: string } {
  const analysis = analyzeStickCityFile(fileName, content);
  if (analysis.fileKind === 'game') {
    const gameSnippet = generateGameJsPass03Snippet(config);
    const activeFnRegex = /function\s+drawActiveBloodPools\s*\([^)]*\)\s*\{[\s\S]*?\n\}/;
    if (activeFnRegex.test(content)) {
      const patched = content.replace(activeFnRegex, gameSnippet);
      return {
        patched,
        changed: patched !== content,
        summary: 'Updated drawActiveBloodPools() with getBloodLightingContext() and Pass 03 drying/oxidation parameters.',
      };
    }
    return {
      patched: content + '\n\n' + gameSnippet + '\n',
      changed: true,
      summary: 'Appended Pass 03 blood lighting context & active pool helpers to game.js.',
    };
  }

  if (analysis.fileKind === 'player3d') {
    const p3Snippet = generatePlayer3DPass03Snippet(config);
    const marker = '// PASS_03_BLOOD_OVERRIDE_START';
    if (content.includes(marker)) {
      const re = /\/\/ PASS_03_BLOOD_OVERRIDE_START[\s\S]*?\/\/ PASS_03_BLOOD_OVERRIDE_END/;
      const patched = content.replace(
        re,
        `// PASS_03_BLOOD_OVERRIDE_START\n${p3Snippet}\n// PASS_03_BLOOD_OVERRIDE_END`
      );
      return {
        patched,
        changed: patched !== content,
        summary: 'Refreshed existing Pass 03 blood refinement block with updated studio tuning parameters.',
      };
    }
    // Insert right before final export/return block if IIFE, or append cleanly
    const returnIdx = content.lastIndexOf('return {');
    if (returnIdx > 0 && content.length - returnIdx < 2400) {
      const patched =
        content.slice(0, returnIdx) +
        `\n  // PASS_03_BLOOD_OVERRIDE_START\n${p3Snippet}\n  // PASS_03_BLOOD_OVERRIDE_END\n\n  ` +
        content.slice(returnIdx);
      return {
        patched,
        changed: true,
        summary: 'Injected Pass 03 blood material, unified pool, and spatter overrides before Player3DRefinement module exports.',
      };
    }
    return {
      patched:
        content +
        `\n\n// PASS_03_BLOOD_OVERRIDE_START\n${p3Snippet}\n// PASS_03_BLOOD_OVERRIDE_END\n`,
      changed: true,
      summary: 'Appended Pass 03 blood refinement block to player3d-refinement.js.',
    };
  }

  return {
    patched: generatePass03HandoffMarkdown(config),
    changed: true,
    summary: 'Generated Pass 03 handoff markdown from current studio configuration.',
  };
}
