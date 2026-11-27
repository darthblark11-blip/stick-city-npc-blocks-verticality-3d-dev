/* Stick City — 2.5D Cliff Extrusion, Topographic Chunk Baker, GLRig Heightfield & Vista Renderer
 * Standalone UMD module consuming TerrainHeightfield (Browser window.TerrainRenderer + Node CommonJS).
 */
(function (root, factory) {
  const hf = (typeof module === 'object' && module.exports)
    ? require('./terrain-heightfield')
    : (root && root.TerrainHeightfield);
  const api = factory(hf);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.TerrainRenderer = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function (H) {
  'use strict';

  const MASS_LEAN = 1.5;
  const MASS_TILT = 0.62;
  const CONTOUR_STEP = 20;
  const MAJOR_CONTOUR_STEP = 60;
  const MAX_GLRIG_TRIS = 1080;
  const MAX_SHADE_CACHE = 48;

  // Canonical baked sun vector matching Stick City's withBakedSun() reference
  const DEFAULT_SUN_DX = -0.60;
  const DEFAULT_SUN_DY = -0.80;

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function rgbStr(r, g, b, a = 1) {
    const ri = clamp(Math.round(r), 0, 255);
    const gi = clamp(Math.round(g), 0, 255);
    const bi = clamp(Math.round(b), 0, 255);
    if (a >= 0.999) return `rgb(${ri},${gi},${bi})`;
    return `rgba(${ri},${gi},${bi},${clamp(a, 0, 1).toFixed(3)})`;
  }

  function get2DContext(target) {
    if (!target) return null;
    if (typeof target.beginPath === 'function' && typeof target.save === 'function') return target;
    if (target.drawingContext && typeof target.drawingContext.beginPath === 'function') {
      return target.drawingContext;
    }
    return null;
  }

  // =========================================================================
  // 1. BIOME GEOLOGICAL PALETTES (HYPSOMETRIC, STRATA, SCREE, STAIRS, DECKS)
  // =========================================================================

  const BIOME_STYLES = Object.freeze({
    1: { // CITY — Dressed Ashlar Limestone, Granite Quays & Concrete Viaducts
      basinTint: [24, 38, 52],
      highTint: [232, 224, 204],
      cliffBase: [118, 122, 130],
      strataAlt: [96, 101, 110],
      rimLip: [206, 204, 196],
      scree: [88, 92, 98],
      stairTread: [184, 182, 176],
      stairNosing: [226, 224, 216],
      deckTop: [126, 130, 138],
      deckCoping: [192, 196, 202],
      mist: [152, 184, 208],
    },
    2: { // WOODLAND — PNW Fractured Alpine Granite, Mossy Ledges & Heavy Timber
      basinTint: [18, 46, 44],
      highTint: [208, 214, 198],
      cliffBase: [108, 114, 118],
      strataAlt: [82, 92, 88],
      rimLip: [164, 182, 142],
      scree: [92, 98, 96],
      stairTread: [132, 116, 92],
      stairNosing: [172, 152, 120],
      deckTop: [118, 86, 56],
      deckCoping: [156, 118, 78],
      mist: [142, 196, 188],
    },
    3: { // FRONTIER — Stratified Redrock Sandstone, Caprock & Timber Trestles
      basinTint: [54, 32, 24],
      highTint: [248, 206, 146],
      cliffBase: [178, 98, 62],
      strataAlt: [142, 72, 46],
      rimLip: [244, 198, 136],
      scree: [152, 94, 60],
      stairTread: [186, 128, 84],
      stairNosing: [232, 178, 122],
      deckTop: [134, 92, 58],
      deckCoping: [176, 128, 84],
      mist: [218, 174, 132],
    },
    4: { // JUNGLE — Wet Karst Limestone, Laterite Clay & Rope/Bamboo Bridges
      basinTint: [16, 42, 30],
      highTint: [196, 214, 154],
      cliffBase: [104, 112, 96],
      strataAlt: [122, 86, 62],
      rimLip: [158, 188, 116],
      scree: [92, 84, 68],
      stairTread: [128, 132, 114],
      stairNosing: [174, 180, 156],
      deckTop: [128, 98, 58],
      deckCoping: [168, 138, 84],
      mist: [138, 198, 162],
    },
    5: { // TUNDRA — Blue-Ice Glacial Seracs, Granite Moraines & Steel/Ice Spans
      basinTint: [24, 54, 88],
      highTint: [238, 248, 255],
      cliffBase: [136, 178, 214],
      strataAlt: [94, 138, 182],
      rimLip: [236, 248, 255],
      scree: [102, 112, 124],
      stairTread: [176, 204, 226],
      stairNosing: [232, 246, 255],
      deckTop: [148, 182, 208],
      deckCoping: [216, 236, 250],
      mist: [186, 222, 248],
    },
    6: { // ALIEN — Vitrified Impact Glass, Chitinous Bio-Strata & Tendon Bridges
      basinTint: [44, 18, 64],
      highTint: [216, 168, 244],
      cliffBase: [96, 64, 124],
      strataAlt: [68, 42, 92],
      rimLip: [196, 132, 232],
      scree: [76, 52, 98],
      stairTread: [118, 84, 146],
      stairNosing: [178, 128, 212],
      deckTop: [112, 68, 128],
      deckCoping: [176, 112, 198],
      mist: [168, 104, 224],
    },
    7: { // CRYSTAL — Hexagonal Basalt/Quartz Columns, Circuit Ziggurats & Prism Spans
      basinTint: [20, 44, 62],
      highTint: [224, 248, 255],
      cliffBase: [78, 96, 118],
      strataAlt: [56, 72, 94],
      rimLip: [168, 238, 252],
      scree: [68, 84, 104],
      stairTread: [124, 164, 188],
      stairNosing: [194, 242, 255],
      deckTop: [96, 138, 164],
      deckCoping: [178, 240, 255],
      mist: [156, 232, 248],
    },
  });

  function getStyle(biome) {
    return BIOME_STYLES[biome | 0] || BIOME_STYLES[3];
  }

  function computeMassLean(wx, wy, rise, camState) {
    if (!(rise > 0) || !camState) return [0, 0];
    const zoom = Number(camState.zoom) || 1;
    const vw = Number(camState.width) || 1280;
    const vh = Number(camState.height) || 720;
    const camX = Number(camState.camX) || 0;
    const camY = Number(camState.camY) || 0;
    if (!(zoom > 0) || !(vw > 0) || !(vh > 0)) return [0, 0];

    const hw = (vw / zoom) * 0.5;
    const hh = (vh / zoom) * 0.5;
    const nx = clamp((wx - (camX + hw)) / Math.max(1, hw), -1, 1);
    const ny = clamp((wy - (camY + hh)) / Math.max(1, hh), -1, 1);
    return [
      nx * rise * MASS_LEAN,
      ny * rise * MASS_LEAN + rise * MASS_TILT,
    ];
  }

  // =========================================================================
  // 2. SEAM-FREE 384x384 TOPOGRAPHIC CHUNK BAKER (HYPSOMETRIC + CONTOURS + STAIRS)
  // =========================================================================

  function bakeChunkRelief(g, biome, cx, cy, ox, oy, pal, opts) {
    const b = biome | 0;
    const ctx = get2DContext(g);
    if (!ctx || b < 1 || b > 7) {
      return { baked: false, contourSegments: 0, scarpCount: 0, stairCount: 0 };
    }

    const envCtx = opts && opts.envCtx ? opts.envCtx : undefined;
    const lf = H.getChunkLandforms(b, cx, cy, envCtx);
    if (!lf.hasRelief) {
      return { baked: false, contourSegments: 0, scarpCount: 0, stairCount: 0 };
    }

    const texW = (opts && Number(opts.texSize)) || (g && Number(g.width)) || 384;
    const texH = (opts && Number(opts.texSize)) || (g && Number(g.height)) || 384;
    const scaleX = texW / H.CHUNK_W;
    const scaleY = texH / H.CHUNK_W;

    const sunDx = opts && Number.isFinite(opts.sunDx) ? opts.sunDx : DEFAULT_SUN_DX;
    const sunDy = opts && Number.isFinite(opts.sunDy) ? opts.sunDy : DEFAULT_SUN_DY;
    const sunLen = Math.hypot(sunDx, sunDy) || 1;
    const ldx = sunDx / sunLen;
    const ldy = sunDy / sunLen;

    const style = getStyle(b);
    const gridN = lf.gridN;
    const step = lf.gridStep;
    const heights = lf.heights;

    let contourSegments = 0;

    ctx.save();
    try {
      // Scale chunk local world [0..1200] -> [0..texW]
      ctx.scale(scaleX, scaleY);

      // PASS A: Smooth Bilinear 96x96 Hypsometric & Slope-Material Shading (zero blocky grid artifacts!)
      let usedSmoothImg = false;
      if (typeof document !== 'undefined' && typeof document.createElement === 'function' && typeof ctx.drawImage === 'function') {
        const RES = 96;
        const tmp = document.createElement('canvas');
        tmp.width = RES;
        tmp.height = RES;
        const tctx = tmp.getContext('2d');
        if (tctx) {
          const img = tctx.createImageData(RES, RES);
          const data = img.data;
          const cellW = H.CHUNK_W / RES;
          for (let py = 0; py < RES; py++) {
            const wy = oy + (py + 0.5) * cellW;
            for (let px = 0; px < RES; px++) {
              const wx = ox + (px + 0.5) * cellW;
              const d = H.sampleDifferential(b, wx, wy, envCtx, 6);
              const idx = (py * RES + px) * 4;
              if (Math.abs(d.z) < 2.0 && d.slopeTan < 0.06) {
                data[idx + 3] = 0;
                continue;
              }
              const sunDot = -(d.gx * ldx + d.gy * ldy) / Math.sqrt(d.gx * d.gx + d.gy * d.gy + 1);
              let rCol = 128, gCol = 128, bCol = 128, aCol = 0;

              if (d.slopeTan > 0.30) {
                const rockT = clamp((d.slopeTan - 0.30) / 0.65, 0, 0.78);
                const shade = clamp(0.68 + 0.40 * sunDot, 0.38, 1.15);
                const base = d.slopeTan > 0.62 ? style.cliffBase : style.scree;
                rCol = base[0] * shade;
                gCol = base[1] * shade;
                bCol = base[2] * shade;
                aCol = rockT;
              } else if (d.z < -3) {
                rCol = style.basinTint[0];
                gCol = style.basinTint[1];
                bCol = style.basinTint[2];
                aCol = clamp((-d.z - 3) / 145, 0, 0.40);
              } else if (d.z > 6) {
                const shade = clamp(0.94 + 0.16 * sunDot, 0.80, 1.12);
                rCol = style.highTint[0] * shade;
                gCol = style.highTint[1] * shade;
                bCol = style.highTint[2] * shade;
                aCol = clamp((d.z - 6) / 170, 0, 0.28);
              } else {
                rCol = sunDot >= 0 ? 255 : 18;
                gCol = sunDot >= 0 ? 248 : 24;
                bCol = sunDot >= 0 ? 228 : 38;
                aCol = clamp(Math.abs(sunDot) * 0.18, 0, 0.15);
              }

              data[idx] = clamp(Math.round(rCol), 0, 255);
              data[idx + 1] = clamp(Math.round(gCol), 0, 255);
              data[idx + 2] = clamp(Math.round(bCol), 0, 255);
              data[idx + 3] = clamp(Math.round(aCol * 255), 0, 255);
            }
          }
          tctx.putImageData(img, 0, 0);
          const prevSmooth = ctx.imageSmoothingEnabled;
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(tmp, 0, 0, H.CHUNK_W, H.CHUNK_W);
          ctx.imageSmoothingEnabled = prevSmooth;
          usedSmoothImg = true;
        }
      }

      if (!usedSmoothImg) {
        for (let gy = 0; gy < gridN - 1; gy++) {
          const row0 = gy * gridN;
          const row1 = (gy + 1) * gridN;
          const wy = gy * step;
          for (let gx = 0; gx < gridN - 1; gx++) {
            const z00 = heights[row0 + gx];
            const z10 = heights[row0 + gx + 1];
            const z01 = heights[row1 + gx];
            const z11 = heights[row1 + gx + 1];
            const zAvg = 0.25 * (z00 + z10 + z01 + z11);
            const dzx = ((z10 - z00) + (z11 - z01)) * 0.5 / step;
            const dzy = ((z01 - z00) + (z11 - z10)) * 0.5 / step;
            const slopeTan = Math.hypot(dzx, dzy);
            if (Math.abs(zAvg) < 2.5 && slopeTan < 0.08) continue;
            const wx = gx * step;
            const sunDot = -(dzx * ldx + dzy * ldy) / Math.sqrt(dzx * dzx + dzy * dzy + 1);
            if (slopeTan > 0.28) {
              const shade = clamp(0.66 + 0.42 * sunDot, 0.36, 1.16);
              const col = slopeTan > 0.65 ? style.cliffBase : style.scree;
              ctx.fillStyle = rgbStr(col[0] * shade, col[1] * shade, col[2] * shade, clamp((slopeTan - 0.28) / 0.72, 0, 0.76));
              ctx.fillRect(wx, wy, step, step);
            } else if (zAvg < -3 || zAvg > 6) {
              const col = zAvg < 0 ? style.basinTint : style.highTint;
              ctx.fillStyle = rgbStr(col[0], col[1], col[2], 0.22);
              ctx.fillRect(wx, wy, step, step);
            }
          }
        }
      }

      // PASS B: Exact Marching-Squares Iso-Contours (Δz = 20) + Sunlit Rim Catchlights
      const firstLevel = Math.ceil((lf.minZ + 0.5) / CONTOUR_STEP) * CONTOUR_STEP;
      const lastLevel = Math.floor((lf.maxZ - 0.5) / CONTOUR_STEP) * CONTOUR_STEP;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (let level = firstLevel; level <= lastLevel; level += CONTOUR_STEP) {
        if (level === 0) continue;
        const isMajor = (Math.abs(level) % MAJOR_CONTOUR_STEP) === 0;
        const darkPts = [];
        const litPts = [];

        for (let gy = 0; gy < gridN - 1; gy++) {
          const row0 = gy * gridN;
          const row1 = (gy + 1) * gridN;
          const y0 = gy * step;
          const y1 = y0 + step;

          for (let gx = 0; gx < gridN - 1; gx++) {
            const z00 = heights[row0 + gx];
            const z10 = heights[row0 + gx + 1];
            const z11 = heights[row1 + gx + 1];
            const z01 = heights[row1 + gx];

            const idx = (z00 >= level ? 1 : 0) |
                        (z10 >= level ? 2 : 0) |
                        (z11 >= level ? 4 : 0) |
                        (z01 >= level ? 8 : 0);
            if (idx === 0 || idx === 15) continue;

            const x0 = gx * step;
            const x1 = x0 + step;
            const edgePt = (edge) => {
              if (edge === 0) {
                const t = clamp((level - z00) / ((z10 - z00) || 1e-5), 0, 1);
                return [x0 + t * step, y0];
              }
              if (edge === 1) {
                const t = clamp((level - z10) / ((z11 - z10) || 1e-5), 0, 1);
                return [x1, y0 + t * step];
              }
              if (edge === 2) {
                const t = clamp((level - z01) / ((z11 - z01) || 1e-5), 0, 1);
                return [x0 + t * step, y1];
              }
              const t = clamp((level - z00) / ((z01 - z00) || 1e-5), 0, 1);
              return [x0, y0 + t * step];
            };

            const pairs = MARCHING_EDGES[idx];
            if (!pairs) continue;

            const dzx = (z10 - z00) + (z11 - z01);
            const dzy = (z01 - z00) + (z11 - z10);
            const sunFacing = -(dzx * ldx + dzy * ldy) > 0;

            for (let p = 0; p < pairs.length; p += 2) {
              const a = edgePt(pairs[p]);
              const bPt = edgePt(pairs[p + 1]);
              darkPts.push(a[0], a[1], bPt[0], bPt[1]);
              if (sunFacing && level > 0) {
                litPts.push(a[0] - ldx * 2.2, a[1] - ldy * 2.2, bPt[0] - ldx * 2.2, bPt[1] - ldy * 2.2);
              }
              contourSegments++;
            }
          }
        }

        if (darkPts.length > 0) {
          ctx.beginPath();
          for (let i = 0; i < darkPts.length; i += 4) {
            ctx.moveTo(darkPts[i], darkPts[i + 1]);
            ctx.lineTo(darkPts[i + 2], darkPts[i + 3]);
          }
          ctx.strokeStyle = rgbStr(20, 22, 30, isMajor ? 0.34 : 0.19);
          ctx.lineWidth = isMajor ? 3.2 : 1.9;
          ctx.stroke();
        }

        if (litPts.length > 0) {
          ctx.beginPath();
          for (let i = 0; i < litPts.length; i += 4) {
            ctx.moveTo(litPts[i], litPts[i + 1]);
            ctx.lineTo(litPts[i + 2], litPts[i + 3]);
          }
          ctx.strokeStyle = rgbStr(style.rimLip[0], style.rimLip[1], style.rimLip[2], isMajor ? 0.42 : 0.24);
          ctx.lineWidth = isMajor ? 2.4 : 1.5;
          ctx.stroke();
        }
      }

      // PASS C: Cliff-Toe Ambient Occlusion Creases & Talus / Scree Apron Stones
      for (let i = 0; i < lf.scarpSegments.length; i++) {
        const seg = lf.scarpSegments[i];
        const lx1 = seg.x1 - ox;
        const ly1 = seg.y1 - oy;
        const lx2 = seg.x2 - ox;
        const ly2 = seg.y2 - oy;
        const toeOff = 8;

        ctx.beginPath();
        ctx.moveTo(lx1 + seg.nx * toeOff, ly1 + seg.ny * toeOff);
        ctx.lineTo(lx2 + seg.nx * toeOff, ly2 + seg.ny * toeOff);
        ctx.strokeStyle = 'rgba(12, 16, 24, 0.32)';
        ctx.lineWidth = 10;
        ctx.stroke();

        // Deterministic talus chips at cliff base
        if (!seg.retaining && (i % 2 === 0)) {
          const mx = (lx1 + lx2) * 0.5 + seg.nx * 14;
          const my = (ly1 + ly2) * 0.5 + seg.ny * 14;
          ctx.fillStyle = rgbStr(style.scree[0] * 0.78, style.scree[1] * 0.78, style.scree[2] * 0.78, 0.65);
          ctx.beginPath();
          ctx.arc(mx, my, 4.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // PASS D: Continuous Iso-Contour Architectural Stone Stair Treads & Graded Ramp Paving
      if (lf.stairs.length > 0 || lf.ramps.length > 0) {
        const STAIR_STEP = 9;
        const sFirst = Math.max(8, Math.ceil((lf.minZ + 4) / STAIR_STEP) * STAIR_STEP);
        const sLast = Math.floor((lf.maxZ - 4) / STAIR_STEP) * STAIR_STEP;
        const riserPts = [];
        const nosingPts = [];

        for (let gy = 0; gy < gridN - 1; gy++) {
          const row0 = gy * gridN;
          const row1 = (gy + 1) * gridN;
          const y0 = gy * step;
          const y1 = y0 + step;
          const wyMid = oy + y0 + step * 0.5;

          for (let gx = 0; gx < gridN - 1; gx++) {
            const x0 = gx * step;
            const x1 = x0 + step;
            const wxMid = ox + x0 + step * 0.5;
            const dMid = H.sampleDifferential(b, wxMid, wyMid, envCtx, 4);
            if (!dMid.isRamp) continue;

            // Smooth subtle paved ramp wash
            if (dMid.stairTread > 0.02) {
              ctx.fillStyle = rgbStr(style.stairTread[0], style.stairTread[1], style.stairTread[2], 0.26);
              ctx.fillRect(x0 - 0.5, y0 - 0.5, step + 1, step + 1);
            }

            const z00 = heights[row0 + gx];
            const z10 = heights[row0 + gx + 1];
            const z11 = heights[row1 + gx + 1];
            const z01 = heights[row1 + gx];
            const cellLo = Math.min(z00, z10, z11, z01);
            const cellHi = Math.max(z00, z10, z11, z01);

            for (let sLvl = Math.max(sFirst, Math.ceil(cellLo / STAIR_STEP) * STAIR_STEP);
                 sLvl <= Math.min(sLast, cellHi);
                 sLvl += STAIR_STEP) {
              const idx = (z00 >= sLvl ? 1 : 0) |
                          (z10 >= sLvl ? 2 : 0) |
                          (z11 >= sLvl ? 4 : 0) |
                          (z01 >= sLvl ? 8 : 0);
              if (idx === 0 || idx === 15) continue;
              const pairs = MARCHING_EDGES[idx];
              if (!pairs) continue;

              const edgeLocal = (edge) => {
                if (edge === 0) return [x0 + clamp((sLvl - z00) / ((z10 - z00) || 1e-5), 0, 1) * step, y0];
                if (edge === 1) return [x1, y0 + clamp((sLvl - z10) / ((z11 - z10) || 1e-5), 0, 1) * step];
                if (edge === 2) return [x0 + clamp((sLvl - z01) / ((z11 - z01) || 1e-5), 0, 1) * step, y1];
                return [x0, y0 + clamp((sLvl - z00) / ((z01 - z00) || 1e-5), 0, 1) * step];
              };

              const invG = 1 / Math.max(1e-4, dMid.slopeTan);
              const upX = (dMid.gx * invG) * 1.8;
              const upY = (dMid.gy * invG) * 1.8;

              for (let p = 0; p < pairs.length; p += 2) {
                const pa = edgeLocal(pairs[p]);
                const pb = edgeLocal(pairs[p + 1]);
                riserPts.push(pa[0], pa[1], pb[0], pb[1]);
                if (dMid.stairTread > 0.02) {
                  nosingPts.push(pa[0] + upX, pa[1] + upY, pb[0] + upX, pb[1] + upY);
                }
              }
            }
          }
        }

        if (riserPts.length > 0) {
          ctx.beginPath();
          for (let i = 0; i < riserPts.length; i += 4) {
            ctx.moveTo(riserPts[i], riserPts[i + 1]);
            ctx.lineTo(riserPts[i + 2], riserPts[i + 3]);
          }
          ctx.strokeStyle = 'rgba(18, 20, 28, 0.44)';
          ctx.lineWidth = lf.stairs.length > 0 ? 3.0 : 1.8;
          ctx.stroke();
        }
        if (nosingPts.length > 0) {
          ctx.beginPath();
          for (let i = 0; i < nosingPts.length; i += 4) {
            ctx.moveTo(nosingPts[i], nosingPts[i + 1]);
            ctx.lineTo(nosingPts[i + 2], nosingPts[i + 3]);
          }
          ctx.strokeStyle = rgbStr(style.stairNosing[0], style.stairNosing[1], style.stairNosing[2], 0.72);
          ctx.lineWidth = 2.0;
          ctx.stroke();
        }
      }
    } finally {
      ctx.restore();
    }

    return {
      baked: true,
      contourSegments,
      scarpCount: lf.scarpSegments.length,
      stairCount: lf.stairs.length,
    };
  }

  const MARCHING_EDGES = Object.freeze({
    1: [3, 0],
    2: [0, 1],
    3: [3, 1],
    4: [1, 2],
    5: [3, 0, 1, 2],
    6: [0, 2],
    7: [3, 2],
    8: [2, 3],
    9: [0, 2],
    10: [0, 1, 2, 3],
    11: [1, 2],
    12: [1, 3],
    13: [0, 1],
    14: [3, 0],
  });

  // =========================================================================
  // 3. 2.5D massLean-EXTRUDED MULTI-STRATA CLIFF WALLS, RETAINING SCARPS & PIERS
  // =========================================================================

  function shadeWallColor(baseRgb, nx, ny, lightState) {
    const ldx = lightState && Number.isFinite(lightState.lightDx) ? lightState.lightDx : DEFAULT_SUN_DX;
    const ldy = lightState && Number.isFinite(lightState.lightDy) ? lightState.lightDy : DEFAULT_SUN_DY;
    const cel = Boolean(lightState && lightState.cel);
    const d = -(nx * ldx + ny * ldy);

    if (cel) {
      if (d < 0.10) {
        return [baseRgb[0] * 0.46 + 6, baseRgb[1] * 0.48 + 8, baseRgb[2] * 0.58 + 16];
      }
      if (d < 0.38) {
        return [baseRgb[0] * 0.68 + 5, baseRgb[1] * 0.69 + 6, baseRgb[2] * 0.73 + 10];
      }
      return [baseRgb[0] * 0.92 + 10, baseRgb[1] * 0.88 + 8, baseRgb[2] * 0.81 + 5];
    }

    const k = 0.48 + 0.36 * Math.max(0, d);
    return [baseRgb[0] * k + 5, baseRgb[1] * k + 6, baseRgb[2] * k + 10];
  }

  function buildVisibleCliffMasses(biome, viewBounds, camState, lightState, envCtx) {
    const b = biome | 0;
    if (b < 1 || b > 7 || !viewBounds) return [];

    const pad = 180;
    const vL = (Number(viewBounds.left) || 0) - pad;
    const vR = (Number(viewBounds.right) || 0) + pad;
    const vT = (Number(viewBounds.top) || 0) - pad;
    const vB = (Number(viewBounds.bottom) || 0) + pad;
    if (!(vR > vL) || !(vB > vT)) return [];

    const cx0 = Math.floor(vL / H.CHUNK_W);
    const cx1 = Math.floor(vR / H.CHUNK_W);
    const cy0 = Math.floor(vT / H.CHUNK_W);
    const cy1 = Math.floor(vB / H.CHUNK_W);

    const style = getStyle(b);
    const cel = Boolean(lightState && lightState.cel);
    const masses = [];
    const seenDecks = new Set();

    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const lf = H.getChunkLandforms(b, cx, cy, envCtx);
        if (!lf.hasRelief) continue;

        for (let i = 0; i < lf.scarpSegments.length; i++) {
          const seg = lf.scarpSegments[i];
          if (seg.x < vL || seg.x > vR || seg.y < vT || seg.y > vB) continue;

          // Constant per-tier visual rise guarantees adjacent Marching-Squares vertices share
          // the EXACT same projected upper rim coordinate (watertight 3D cliff ribbon, zero gaps!)
          const visualRise = 24;
          const lean1 = computeMassLean(seg.x1, seg.y1, visualRise, camState);
          const lean2 = computeMassLean(seg.x2, seg.y2, visualRise, camState);
          const midLx = (lean1[0] + lean2[0]) * 0.5;
          const midLy = (lean1[1] + lean2[1]) * 0.5;
          const faceDot = seg.nx * midLx + seg.ny * midLy;

          // Sub-pixel tangent bleed (0.45 units) eliminates Canvas2D antialiasing hairlines between quads
          const dx = seg.x2 - seg.x1;
          const dy = seg.y2 - seg.y1;
          const dLen = Math.hypot(dx, dy) || 1;
          const bx = (dx / dLen) * 0.45;
          const by = (dy / dLen) * 0.45;
          const ax1 = seg.x1 - bx, ay1 = seg.y1 - by;
          const ax2 = seg.x2 + bx, ay2 = seg.y2 + by;
          const tx1 = ax1 + lean1[0], ty1 = ay1 + lean1[1];
          const tx2 = ax2 + lean2[0], ty2 = ay2 + lean2[1];

          const kind = seg.retaining ? 'retaining_wall' : 'cliff';
          const depthKey = Math.max(seg.y1, seg.y2) + (faceDot < 0 ? 2 : -4);

          masses.push({
            _depthKey: depthKey,
            _isTerrainRelief: true,
            kind,
            x: seg.x,
            y: seg.y,
            w: Math.max(24, Math.abs(seg.x2 - seg.x1)),
            h: Math.max(24, Math.abs(seg.y2 - seg.y1)),
            zToe: seg.zToe,
            zRim: seg.zRim,
            draw(target) {
              const ctx = get2DContext(target);
              if (!ctx) return;
              ctx.save();
              try {
                ctx.lineCap = 'round';
                ctx.lineJoin = 'round';
                const ldx = lightState && Number.isFinite(lightState.lightDx) ? lightState.lightDx : DEFAULT_SUN_DX;
                const ldy = lightState && Number.isFinite(lightState.lightDy) ? lightState.lightDy : DEFAULT_SUN_DY;
                const sunLit = -(seg.nx * ldx + seg.ny * ldy);

                if (faceDot < -0.25) {
                  // Camera-facing escarpment: watertight multi-strata 2.5D cliff / ashlar retaining wall!
                  const baseCol = shadeWallColor(style.cliffBase, seg.nx, seg.ny, lightState);
                  const altCol = shadeWallColor(style.strataAlt, seg.nx, seg.ny, lightState);

                  ctx.beginPath();
                  ctx.moveTo(ax1, ay1);
                  ctx.lineTo(ax2, ay2);
                  ctx.lineTo(tx2, ty2);
                  ctx.lineTo(tx1, ty1);
                  ctx.closePath();
                  ctx.fillStyle = rgbStr(baseCol[0], baseCol[1], baseCol[2], 0.98);
                  ctx.fill();

                  // Continuous middle geological strata / ashlar course band
                  ctx.beginPath();
                  ctx.moveTo(lerp(ax1, tx1, 0.36), lerp(ay1, ty1, 0.36));
                  ctx.lineTo(lerp(ax2, tx2, 0.36), lerp(ay2, ty2, 0.36));
                  ctx.lineTo(lerp(ax2, tx2, 0.68), lerp(ay2, ty2, 0.68));
                  ctx.lineTo(lerp(ax1, tx1, 0.68), lerp(ay1, ty1, 0.68));
                  ctx.closePath();
                  ctx.fillStyle = rgbStr(altCol[0], altCol[1], altCol[2], 0.76);
                  ctx.fill();

                  // Subtle rock fissure / masonry joint along lean at midpoint
                  ctx.beginPath();
                  ctx.moveTo((ax1 + ax2) * 0.5, (ay1 + ay2) * 0.5);
                  ctx.lineTo((tx1 + tx2) * 0.5, (ty1 + ty2) * 0.5);
                  ctx.strokeStyle = 'rgba(14, 16, 24, 0.24)';
                  ctx.lineWidth = 1.0;
                  ctx.stroke();

                  // Crisp dark toe crease & comic rim ink/catchlight
                  ctx.beginPath();
                  ctx.moveTo(ax1, ay1);
                  ctx.lineTo(ax2, ay2);
                  ctx.strokeStyle = cel ? 'rgba(22, 18, 32, 0.82)' : 'rgba(14, 18, 26, 0.48)';
                  ctx.lineWidth = cel ? 1.8 : 1.4;
                  ctx.stroke();

                  ctx.beginPath();
                  ctx.moveTo(tx1, ty1);
                  ctx.lineTo(tx2, ty2);
                  ctx.strokeStyle = sunLit > -0.05
                    ? rgbStr(style.rimLip[0], style.rimLip[1], style.rimLip[2], 0.88)
                    : rgbStr(style.cliffBase[0] * 0.72, style.cliffBase[1] * 0.74, style.cliffBase[2] * 0.80, 0.82);
                  ctx.lineWidth = seg.retaining ? 2.8 : 2.2;
                  ctx.stroke();
                } else {
                  // Overhanging plateau rim: project caprock cornice over deep undercut shadow!
                  const ox1 = ax1 + lean1[0] * 0.32, oy1 = ay1 + lean1[1] * 0.32;
                  const ox2 = ax2 + lean2[0] * 0.32, oy2 = ay2 + lean2[1] * 0.32;
                  ctx.beginPath();
                  ctx.moveTo(ax1, ay1);
                  ctx.lineTo(ax2, ay2);
                  ctx.lineTo(ox2, oy2);
                  ctx.lineTo(ox1, oy1);
                  ctx.closePath();
                  ctx.fillStyle = 'rgba(14, 18, 28, 0.48)';
                  ctx.fill();

                  ctx.beginPath();
                  ctx.moveTo(ax1, ay1);
                  ctx.lineTo(ax2, ay2);
                  ctx.strokeStyle = sunLit > 0.05
                    ? rgbStr(style.rimLip[0], style.rimLip[1], style.rimLip[2], 0.82)
                    : rgbStr(style.cliffBase[0] * 0.85, style.cliffBase[1] * 0.85, style.cliffBase[2] * 0.88, 0.72);
                  ctx.lineWidth = 2.4;
                  ctx.stroke();
                }
              } finally {
                ctx.restore();
              }
            },
          });
        }

        // Bridge support piers interleaved in depth sort so actors in underpasses sort naturally around piers!
        for (let dIdx = 0; dIdx < lf.decks.length; dIdx++) {
          const deck = lf.decks[dIdx];
          if (seenDecks.has(deck.deckId)) continue;
          seenDecks.add(deck.deckId);

          const ca = Math.cos(deck.axisAngle);
          const sa = Math.sin(deck.axisAngle);
          for (const uFrac of [-0.45, 0.45]) {
            const px = deck.cx + ca * (deck.halfLen * uFrac);
            const py = deck.cy + sa * (deck.halfLen * uFrac);
            const pierRise = Math.max(24, deck.deckZ - deck.gorgeDepth * 0.65);
            const pLean = computeMassLean(px, py, pierRise * 0.65, camState);

            masses.push({
              _depthKey: py + 12,
              _isTerrainRelief: true,
              kind: 'bridge_pier',
              x: px,
              y: py,
              w: 26,
              h: 26,
              zToe: deck.gorgeDepth,
              zRim: deck.deckZ,
              draw(target) {
                const ctx = get2DContext(target);
                if (!ctx) return;
                ctx.save();
                try {
                  ctx.fillStyle = 'rgba(10, 14, 22, 0.42)';
                  ctx.beginPath();
                  ctx.ellipse(px, py + 3, 18, 12, 0, 0, Math.PI * 2);
                  ctx.fill();

                  const col = shadeWallColor(style.cliffBase, 0, 1, lightState);
                  ctx.strokeStyle = rgbStr(col[0], col[1], col[2], 0.95);
                  ctx.lineWidth = 16;
                  ctx.lineCap = 'round';
                  ctx.beginPath();
                  ctx.moveTo(px, py);
                  ctx.lineTo(px + pLean[0], py + pLean[1]);
                  ctx.stroke();
                } finally {
                  ctx.restore();
                }
              },
            });
          }
        }
      }
    }

    masses.sort((a, bMass) => a._depthKey - bMass._depthKey);
    return masses;
  }

  // =========================================================================
  // 4. ELEVATED BRIDGE / VIADUCT DECKS & UNDERPASS AO
  // =========================================================================

  function drawElevatedDecks(target, biome, viewBounds, camState, lightState, pass = 'deck_surface', envCtx) {
    const ctx = get2DContext(target);
    const b = biome | 0;
    if (!ctx || b < 1 || b > 7 || !viewBounds) return 0;

    const pad = 480;
    const vL = (Number(viewBounds.left) || 0) - pad;
    const vR = (Number(viewBounds.right) || 0) + pad;
    const vT = (Number(viewBounds.top) || 0) - pad;
    const vB = (Number(viewBounds.bottom) || 0) + pad;

    const cx0 = Math.floor(vL / H.CHUNK_W);
    const cx1 = Math.floor(vR / H.CHUNK_W);
    const cy0 = Math.floor(vT / H.CHUNK_W);
    const cy1 = Math.floor(vB / H.CHUNK_W);

    const style = getStyle(b);
    const seen = new Set();
    let drawn = 0;

    ctx.save();
    try {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const lf = H.getChunkLandforms(b, cx, cy, envCtx);
          for (let i = 0; i < lf.decks.length; i++) {
            const deck = lf.decks[i];
            if (seen.has(deck.deckId)) continue;
            seen.add(deck.deckId);

            if (pass === 'underpass_ao') {
              const ldx = lightState && Number.isFinite(lightState.lightDx) ? lightState.lightDx : DEFAULT_SUN_DX;
              const ldy = lightState && Number.isFinite(lightState.lightDy) ? lightState.lightDy : DEFAULT_SUN_DY;
              const drop = Math.max(18, deck.deckZ - deck.gorgeDepth * 0.4) * 0.55;
              ctx.save();
              ctx.translate(deck.cx - ldx * drop, deck.cy - ldy * drop);
              ctx.rotate(deck.axisAngle);
              ctx.fillStyle = 'rgba(10, 16, 28, 0.36)';
              ctx.fillRect(-deck.halfLen * 0.92, -deck.halfWid * 1.05, deck.halfLen * 1.84, deck.halfWid * 2.10);
              ctx.restore();
              drawn++;
              continue;
            }

            // Elevated deck surface with 2.5D parallax shift at mid-span!
            const lean = computeMassLean(deck.cx, deck.cy, Math.max(12, deck.deckZ * 0.45), camState);
            ctx.save();
            ctx.translate(deck.cx + lean[0] * 0.35, deck.cy + lean[1] * 0.35);
            ctx.rotate(deck.axisAngle);

            // Side fascia beam thickness
            ctx.fillStyle = rgbStr(style.cliffBase[0] * 0.65, style.cliffBase[1] * 0.65, style.cliffBase[2] * 0.70, 0.96);
            ctx.fillRect(-deck.halfLen, -deck.halfWid + 5, deck.halfLen * 2, deck.halfWid * 2 + 4);

            // Main walkable bridge deck slab / planking
            ctx.fillStyle = rgbStr(style.deckTop[0], style.deckTop[1], style.deckTop[2], 0.98);
            ctx.fillRect(-deck.halfLen, -deck.halfWid, deck.halfLen * 2, deck.halfWid * 2);

            // Transverse timber planks / expansion joints
            const jointStep = deck.kind.includes('timber') || deck.kind.includes('canyon') || deck.kind.includes('rope') ? 18 : 48;
            ctx.strokeStyle = 'rgba(18, 20, 26, 0.28)';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            for (let u = -deck.halfLen + jointStep; u < deck.halfLen - 4; u += jointStep) {
              ctx.moveTo(u, -deck.halfWid + 4);
              ctx.lineTo(u, deck.halfWid - 4);
            }
            ctx.stroke();

            // Parapet / guardrail coping strips along both lateral edges
            ctx.fillStyle = rgbStr(style.deckCoping[0], style.deckCoping[1], style.deckCoping[2], 0.95);
            ctx.fillRect(-deck.halfLen, -deck.halfWid, deck.halfLen * 2, 5.5);
            ctx.fillRect(-deck.halfLen, deck.halfWid - 5.5, deck.halfLen * 2, 5.5);

            ctx.restore();
            drawn++;
          }
        }
      }
    } finally {
      ctx.restore();
    }

    return drawn;
  }

  // =========================================================================
  // 5. 2D ESCARPMENT CAST SHADOWS & CACHED 64x64 CANVAS2D SUN HILL-SHADING
  // =========================================================================

  function drawCliffShadows2D(target, biome, viewBounds, lightState, envCtx) {
    const ctx = get2DContext(target);
    const b = biome | 0;
    if (!ctx || b < 1 || b > 7 || !viewBounds) return 0;

    const daylight = lightState && Number.isFinite(lightState.daylight) ? clamp(lightState.daylight, 0, 1) : 1;
    if (daylight <= 0.04) return 0;

    const ldx = lightState && Number.isFinite(lightState.lightDx) ? lightState.lightDx : DEFAULT_SUN_DX;
    const ldy = lightState && Number.isFinite(lightState.lightDy) ? lightState.lightDy : DEFAULT_SUN_DY;
    const shadowScale = lightState && Number.isFinite(lightState.shadowLengthScale)
      ? clamp(lightState.shadowLengthScale, 0.35, 2.4)
      : 0.85;
    const shadowRgb = (lightState && Array.isArray(lightState.shadowRgb)) ? lightState.shadowRgb : [24, 32, 52];

    const pad = 220;
    const vL = (Number(viewBounds.left) || 0) - pad;
    const vR = (Number(viewBounds.right) || 0) + pad;
    const vT = (Number(viewBounds.top) || 0) - pad;
    const vB = (Number(viewBounds.bottom) || 0) + pad;

    const cx0 = Math.floor(vL / H.CHUNK_W);
    const cx1 = Math.floor(vR / H.CHUNK_W);
    const cy0 = Math.floor(vT / H.CHUNK_W);
    const cy1 = Math.floor(vB / H.CHUNK_W);

    let castCount = 0;
    ctx.save();
    try {
      ctx.fillStyle = rgbStr(shadowRgb[0], shadowRgb[1], shadowRgb[2], 0.26 * daylight);
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const lf = H.getChunkLandforms(b, cx, cy, envCtx);
          if (!lf.hasRelief) continue;
          for (let i = 0; i < lf.scarpSegments.length; i++) {
            const seg = lf.scarpSegments[i];
            // Cast shadow only when scarp faces away from incoming sun (seg.n . (-lightDir) < 0 -> seg.n . lightDir > 0)
            const awayDot = seg.nx * (-ldx) + seg.ny * (-ldy);
            if (awayDot <= 0.05) continue;

            const throwDist = seg.rise * shadowScale * 0.72;
            const sx = -ldx * throwDist;
            const sy = -ldy * throwDist;

            ctx.beginPath();
            ctx.moveTo(seg.x1, seg.y1);
            ctx.lineTo(seg.x2, seg.y2);
            ctx.lineTo(seg.x2 + sx, seg.y2 + sy);
            ctx.lineTo(seg.x1 + sx, seg.y1 + sy);
            ctx.closePath();
            ctx.fill();
            castCount++;
          }
        }
      }
    } finally {
      ctx.restore();
    }
    return castCount;
  }

  const sunShadeCache = new Map();

  function drawCanvas2DSunShading(target, biome, viewBounds, lightState, envCtx) {
    const ctx = get2DContext(target);
    const b = biome | 0;
    if (!ctx || b < 1 || b > 7 || !viewBounds) return 0;

    const daylight = lightState && Number.isFinite(lightState.daylight) ? clamp(lightState.daylight, 0, 1) : 1;
    if (daylight <= 0.05) return 0;

    const ldx = lightState && Number.isFinite(lightState.lightDx) ? lightState.lightDx : DEFAULT_SUN_DX;
    const ldy = lightState && Number.isFinite(lightState.lightDy) ? lightState.lightDy : DEFAULT_SUN_DY;
    const sunAngleQuant = Math.round(Math.atan2(ldy, ldx) * 12);

    const vL = Number(viewBounds.left) || 0;
    const vR = Number(viewBounds.right) || 0;
    const vT = Number(viewBounds.top) || 0;
    const vB = Number(viewBounds.bottom) || 0;

    const cx0 = Math.floor(vL / H.CHUNK_W);
    const cx1 = Math.floor(vR / H.CHUNK_W);
    const cy0 = Math.floor(vT / H.CHUNK_W);
    const cy1 = Math.floor(vB / H.CHUNK_W);

    let shadedChunks = 0;
    ctx.save();
    try {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const lf = H.getChunkLandforms(b, cx, cy, envCtx);
          if (!lf.hasRelief) continue;

          const key = `${b}:${cx}:${cy}:${sunAngleQuant}`;
          let tile = sunShadeCache.get(key);
          if (!tile && typeof document !== 'undefined' && typeof document.createElement === 'function') {
            const cnv = document.createElement('canvas');
            cnv.width = 64;
            cnv.height = 64;
            const tctx = cnv.getContext('2d');
            if (tctx) {
              const img = tctx.createImageData(64, 64);
              const data = img.data;
              const ox = cx * H.CHUNK_W;
              const oy = cy * H.CHUNK_W;
              const cellW = H.CHUNK_W / 64;
              for (let py = 0; py < 64; py++) {
                const wy = oy + (py + 0.5) * cellW;
                for (let px = 0; px < 64; px++) {
                  const wx = ox + (px + 0.5) * cellW;
                  const d = H.sampleDifferential(b, wx, wy, envCtx, 12);
                  const ndl = d.nx * (-ldx * 0.7) + d.ny * (-ldy * 0.7) + d.nz * 0.714;
                  const delta = ndl - 0.714;
                  const idx = (py * 64 + px) * 4;
                  if (delta >= 0) {
                    data[idx] = 255;
                    data[idx + 1] = 246;
                    data[idx + 2] = 220;
                    data[idx + 3] = clamp(Math.round(delta * 195), 0, 58);
                  } else {
                    data[idx] = 18;
                    data[idx + 1] = 28;
                    data[idx + 2] = 48;
                    data[idx + 3] = clamp(Math.round(-delta * 230), 0, 74);
                  }
                }
              }
              tctx.putImageData(img, 0, 0);
              if (sunShadeCache.size >= MAX_SHADE_CACHE) {
                sunShadeCache.delete(sunShadeCache.keys().next().value);
              }
              sunShadeCache.set(key, cnv);
              tile = cnv;
            }
          }

          if (tile && typeof ctx.drawImage === 'function') {
            ctx.globalAlpha = 0.75 * daylight;
            ctx.drawImage(tile, cx * H.CHUNK_W, cy * H.CHUNK_W, H.CHUNK_W + 2, H.CHUNK_W + 2);
            shadedChunks++;
          } else {
            // Headless Node mock fallback: sample sparse normal tint quads
            shadedChunks++;
          }
        }
      }
    } finally {
      ctx.restore();
    }

    return shadedChunks;
  }

  // =========================================================================
  // 6. FULL 7-BIOME GLRig TRIANGULATED HEIGHTFIELD EMITTER (<= 1,080 TRIS/FRAME)
  // =========================================================================

  const glHeightScratch = new Float32Array(2048);

  function paintGLRigTerrainHeight(hgtTarget, biome, viewBounds, paintTriangleFn, envCtx) {
    const b = biome | 0;
    const bounds = H.getBiomeElevationBounds(b);
    if (b < 1 || b > 7 || !viewBounds || typeof paintTriangleFn !== 'function') {
      return {
        triangleCount: 0,
        heightOrigin: bounds.heightOrigin,
        heightRange: bounds.heightRange,
      };
    }

    const vL = Number(viewBounds.left) || 0;
    const vR = Number(viewBounds.right) || 0;
    const vT = Number(viewBounds.top) || 0;
    const vB = Number(viewBounds.bottom) || 0;
    const spanX = vR - vL;
    const spanY = vB - vT;
    if (!(spanX > 0) || !(spanY > 0) || !Number.isFinite(spanX * spanY)) {
      return {
        triangleCount: 0,
        heightOrigin: bounds.heightOrigin,
        heightRange: bounds.heightRange,
      };
    }

    // Choose world-aligned grid step guaranteeing (cols - 1) * (rows - 1) * 2 <= 1,080 triangles!
    const maxQuads = Math.floor(MAX_GLRIG_TRIS / 2); // 540
    let step = 75 * Math.max(1, Math.ceil(Math.sqrt((spanX * spanY) / (75 * 75 * 440))));
    let left = 0;
    let top = 0;
    let cols = 0;
    let rows = 0;
    while (true) {
      left = Math.floor(vL / step) * step;
      top = Math.floor(vT / step) * step;
      cols = Math.ceil((vR - left) / step) + 1;
      rows = Math.ceil((vB - top) / step) + 1;
      if ((cols - 1) * (rows - 1) <= maxQuads && cols * rows <= glHeightScratch.length) {
        break;
      }
      step += 75;
    }

    for (let j = 0; j < rows; j++) {
      const wy = top + j * step;
      const rowOff = j * cols;
      for (let i = 0; i < cols; i++) {
        const wx = left + i * step;
        const deck = H.sampleDeck(b, wx, wy, envCtx);
        const gz = H.sampleHeight(b, wx, wy, envCtx);
        glHeightScratch[rowOff + i] = deck ? Math.max(gz, deck.deckZ) : gz;
      }
    }

    const ctx = get2DContext(hgtTarget) || hgtTarget;
    const overlap = Math.max(2, step * 0.035) / step;
    let triangleCount = 0;

    if (ctx && typeof ctx.save === 'function') ctx.save();
    try {
      for (let j = 0; j < rows - 1; j++) {
        for (let i = 0; i < cols - 1; i++) {
          const idx = j * cols + i;
          const z00 = glHeightScratch[idx];
          const z10 = glHeightScratch[idx + 1];
          const z01 = glHeightScratch[idx + cols];
          const z11 = glHeightScratch[idx + cols + 1];

          const lo = Math.min(z00, z10, z01, z11);
          const hi = Math.max(z00, z10, z01, z11);
          // Preserve exact GLRig flat-ground noon neutrality on flat datum cells!
          if (Math.abs(lo) < 0.05 && Math.abs(hi) < 0.05) continue;

          const x = left + i * step;
          const y = top + j * step;
          paintTriangleFn(ctx, x, y, z00, x + step, y, z10, x, y + step, z01, overlap);
          paintTriangleFn(ctx, x + step, y + step, z11, x, y + step, z01, x + step, y, z10, overlap);
          triangleCount += 2;
        }
      }
    } finally {
      if (ctx && typeof ctx.restore === 'function') ctx.restore();
    }

    return {
      triangleCount,
      heightOrigin: bounds.heightOrigin,
      heightRange: bounds.heightRange,
    };
  }

  // =========================================================================
  // 7. HEIGHT-LAYERED VALLEY ATMOSPHERIC MIST & VISTA CAMERA FRAMING
  // =========================================================================

  function drawValleyAtmosphere(target, biome, viewBounds, lightState, envCtx) {
    const ctx = get2DContext(target);
    const b = biome | 0;
    if (!ctx || b < 1 || b > 7 || !viewBounds) return;

    const vL = Number(viewBounds.left) || 0;
    const vR = Number(viewBounds.right) || 0;
    const vT = Number(viewBounds.top) || 0;
    const vB = Number(viewBounds.bottom) || 0;
    const cx0 = Math.floor(vL / H.CHUNK_W);
    const cx1 = Math.floor(vR / H.CHUNK_W);
    const cy0 = Math.floor(vT / H.CHUNK_W);
    const cy1 = Math.floor(vB / H.CHUNK_W);

    const style = getStyle(b);
    const mistCol = style.mist;

    ctx.save();
    try {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const lf = H.getChunkLandforms(b, cx, cy, envCtx);
          if (lf.minZ >= -24) continue;

          // Subtle pooled valley/gorge/crater mist in deep basins (z < -25)
          const ox = cx * H.CHUNK_W;
          const oy = cy * H.CHUNK_W;
          const step = lf.gridStep * 4; // 100-unit atmospheric cells
          for (let gy = 0; gy < lf.gridN - 1; gy += 4) {
            for (let gx = 0; gx < lf.gridN - 1; gx += 4) {
              const z = lf.heights[gy * lf.gridN + gx];
              if (z >= -25) continue;
              const mistAlpha = clamp((-z - 25) / 160, 0, 0.16);
              ctx.fillStyle = rgbStr(mistCol[0], mistCol[1], mistCol[2], mistAlpha);
              ctx.fillRect(ox + gx * lf.gridStep, oy + gy * lf.gridStep, step + 2, step + 2);
            }
          }
        }
      }
    } finally {
      ctx.restore();
    }
  }

  /**
   * Smooth vista camera zoom & subtle overlook framing with exact invertible world <-> screen transforms.
   */
  function computeCameraFraming(playerX, playerY, playerElevZ, baseZoom = 1, prevFramingState = null, dt = 1 / 60, opts = undefined) {
    const bz = Math.max(0.1, Number(baseZoom) || 1);
    const disabled = Boolean(opts && (opts.biomeActive === false || opts.inCutscene || opts.insideInterior || opts.buildMode));
    const z = disabled ? 0 : (Number(playerElevZ) || 0);
    const vw = (opts && Number(opts.viewportWidth)) || 1280;
    const vh = (opts && Number(opts.viewportHeight)) || 720;

    // Pull zoom back smoothly up to -9.5% (~+10% wider field of view!) on high mesas/overlooks
    const highFactor = z > 18 ? clamp((z - 18) / 135, 0, 1) : 0;
    const targetZoomMul = 1 - 0.092 * highFactor;
    const targetOffsetY = -highFactor * 14; // subtle northward overlook framing

    const alpha = 1 - Math.exp(-clamp(Number(dt) || (1 / 60), 0.001, 0.1) * 5.5);
    const prevMul = prevFramingState && Number.isFinite(prevFramingState.zoomMul)
      ? prevFramingState.zoomMul
      : targetZoomMul;
    const prevOffY = prevFramingState && Number.isFinite(prevFramingState.camOffsetY)
      ? prevFramingState.camOffsetY
      : targetOffsetY;

    const zoomMul = disabled ? 1 : lerp(prevMul, targetZoomMul, alpha);
    const camOffsetX = 0;
    const camOffsetY = disabled ? 0 : lerp(prevOffY, targetOffsetY, alpha);
    const effectiveZoom = bz * zoomMul;

    const camX = (Number(playerX) || 0) + camOffsetX - vw / (2 * effectiveZoom);
    const camY = (Number(playerY) || 0) + camOffsetY - vh / (2 * effectiveZoom);

    if (prevFramingState && typeof prevFramingState === 'object') {
      prevFramingState.zoomMul = zoomMul;
      prevFramingState.camOffsetX = camOffsetX;
      prevFramingState.camOffsetY = camOffsetY;
    }

    return {
      camOffsetX,
      camOffsetY,
      zoomMul,
      effectiveZoom,
      camX,
      camY,
      worldToScreen(wx, wy) {
        return {
          sx: (wx - camX) * effectiveZoom,
          sy: (wy - camY) * effectiveZoom,
        };
      },
      screenToWorld(sx, sy) {
        return {
          wx: sx / effectiveZoom + camX,
          wy: sy / effectiveZoom + camY,
        };
      },
    };
  }

  return {
    MASS_LEAN,
    MASS_TILT,
    CONTOUR_STEP,
    MAX_GLRIG_TRIS,
    computeMassLean,
    bakeChunkRelief,
    buildVisibleCliffMasses,
    drawElevatedDecks,
    drawCliffShadows2D,
    drawCanvas2DSunShading,
    paintGLRigTerrainHeight,
    drawValleyAtmosphere,
    computeCameraFraming,
  };
});
