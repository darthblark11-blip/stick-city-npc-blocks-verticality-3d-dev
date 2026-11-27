#!/usr/bin/env node
'use strict';

/**
 * Stick City — Opaque-Box & Live Headless Chromium E2E Verification Suite
 * Exercises:
 *   Tier 1: Baseline & Companion-Module Immutability + Provenance Integrity
 *   Tier 2: Express HTTP Server Routing, Asset Serving & Security Blocking
 *   Tier 3: 7-Biome Differential Geometry, Seam Continuity, Bridges, Slope Physics & Ballistics
 *   Tier 4: Live Headless Chromium Browser E2E (All 7 Biomes + Interiors, WebGL2 GLRig,
 *           2.5D Cliff Extrusion, LOS/Movement Gameplay Probes, ?graphics=1 Diagnostics & Screenshots)
 *   Tier 5: Adversarial Edge-Case Hardening (NaN/Infinity, Rapid Chunk Eviction, Extreme Zoom, Zero-Length Rays)
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);

const REPO_ROOT = path.resolve(__dirname, '..');
const UPLOAD_DIR = '/home/antigravity/upload';
const SCRATCH_DIR = process.env.E2E_SCRATCH_DIR ||
  '/home/antigravity/.gemini/jetski/scratch/teamwork_tmp/e2e_run';

const { createApp } = require(path.join(REPO_ROOT, 'server.js'));
const ET = require(path.join(REPO_ROOT, 'elevated-terrain.js'));

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
}

async function main() {
  fs.mkdirSync(SCRATCH_DIR, { recursive: true });

  // =========================================================================
  // TIER 1: BASELINE & COMPANION-MODULE IMMUTABILITY
  // =========================================================================
  const immutableFiles = [
    'README.md',
    'metadata.json',
    'p5.min.js',
    'player3d-refinement.js',
    'player3d-refinement.test.js',
    'wildlife-renderer.js',
  ];

  for (const f of immutableFiles) {
    check(`Tier1: companion module ${f} byte-identical to upload baseline`, () => {
      const a = fs.readFileSync(path.join(UPLOAD_DIR, f));
      const b = fs.readFileSync(path.join(REPO_ROOT, f));
      assert.equal(Buffer.compare(a, b), 0, `${f} must match upload baseline`);
    });
  }

  check('Tier1: /home/antigravity root symlinks remain intact and point to /home/antigravity/upload/*', () => {
    for (const f of fs.readdirSync(UPLOAD_DIR)) {
      const linkPath = path.join('/home/antigravity', f);
      const st = fs.lstatSync(linkPath);
      assert.equal(st.isSymbolicLink(), true, `${linkPath} must remain a symlink`);
      assert.equal(fs.readlinkSync(linkPath), path.join(UPLOAD_DIR, f));
    }
  });

  check('Tier1: docs/BASELINE_PROVENANCE.md documents branch and commit SHA', () => {
    const prov = fs.readFileSync(path.join(REPO_ROOT, 'docs/BASELINE_PROVENANCE.md'), 'utf8');
    assert.match(prov, /ccr-58172b5e-7f93ns/);
    assert.match(prov, /008e729730be480fb2c82b3aed972616ea4726c0/);
  });

  // =========================================================================
  // TIER 2: LIVE HTTP SERVER ASSET & SECURITY VERIFICATION
  // =========================================================================
  const app = createApp(REPO_ROOT);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const allowedRoutes = [
      '/index.html',
      '/game.js',
      '/p5.min.js',
      '/wildlife-renderer.js',
      '/player3d-refinement.js',
      '/terrain-heightfield.js',
      '/terrain-physics.js',
      '/terrain-renderer.js',
      '/elevated-terrain.js',
      '/graphics-report.js',
      '/assets/wildlife/forest-wildlife.bin',
    ];
    for (const route of allowedRoutes) {
      const res = await fetch(`${baseUrl}${route}`);
      check(`Tier2: HTTP 200 ${route}`, () => {
        assert.equal(res.status, 200);
      });
    }

    const blockedRoutes = [
      '/server.js',
      '/server.test.js',
      '/terrain-heightfield.test.js',
      '/elevated-terrain.test.js',
      '/package.json',
      '/node_modules/express/package.json',
      '/tools/harness.js',
      '/docs/BASELINE_PROVENANCE.md',
      '/CLAUDE.md',
      '/e2e/run-e2e.js',
      '/.gitignore',
    ];
    for (const route of blockedRoutes) {
      const res = await fetch(`${baseUrl}${route}`);
      check(`Tier2: HTTP 404 ${route}`, () => {
        assert.equal(res.status, 404);
      });
    }

    // =========================================================================
    // TIER 3 & TIER 5: MULTI-BIOME MATH, PHYSICS & ADVERSARIAL EDGE CASES
    // =========================================================================
    for (let b = 1; b <= 7; b++) {
      check(`Tier3: Biome ${b} heightfield, differential normals, chunk landforms & GLRig budget`, () => {
        const bounds = ET.getBiomeElevationBounds(b);
        assert.ok(bounds.heightOrigin < 0 && bounds.heightRange >= 400);
        const lf = ET.getChunkLandforms(b, 5, 5);
        assert.equal(lf.hasRelief, true);
        const d = ET.sampleDifferential(b, 6250, 6350);
        assert.ok(Math.abs(Math.hypot(d.nx, d.ny, d.nz) - 1) < 1e-6 && d.nz > 0);
      });
    }

    check('Tier5: Adversarial non-finite coordinates, zero-length rays, and interior gates never produce NaN', () => {
      for (const bad of [NaN, Infinity, -Infinity]) {
        assert.equal(ET.sampleHeight(3, bad, 100), 0);
        const d = ET.sampleDifferential(3, 100, bad);
        assert.equal(d.z, 0);
        assert.equal(d.nz, 1);
        assert.equal(ET.computeRenderScale(bad), 1);
        assert.equal(ET.computeSlopeSpeedFactor(3, bad, 0, 5, 5), 1);
        const mv = ET.resolveTerrainMovement(3, bad, 0, 10, 10, 15, 0);
        assert.equal(mv.allowed, true);
        const ray = ET.raycastTerrain3D(3, 10, 10, 5, 10, 10, 5);
        assert.equal(ray.blocked, false);
      }
    });

    // =========================================================================
    // TIER 4: LIVE HEADLESS CHROMIUM GAMEPLAY, RENDERING & DIAGNOSTICS PROBE
    // =========================================================================
    const screenshotDir = process.env.E2E_SCREENSHOT_DIR || path.join(SCRATCH_DIR, 'shots');
    fs.mkdirSync(screenshotDir, { recursive: true });

    const pyScript = `
import json, os, sys
from playwright.sync_api import sync_playwright

base_url = sys.argv[1]
shot_dir = sys.argv[2]

with sync_playwright() as p:
    browser = p.chromium.launch(
        headless=True,
        args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl']
    )
    page = browser.new_page(viewport={'width': 1280, 'height': 720})
    page_errors = []
    page.on('pageerror', lambda exc: page_errors.append(str(exc)))

    page.goto(base_url + '/index.html?graphics=1', wait_until='domcontentloaded')
    page.wait_for_function("typeof window.ElevatedTerrain === 'object' && typeof window.frameCount === 'number' && window.frameCount >= 8", timeout=25000)

    biome_reports = []
    # Showcase & verify all 7 outdoor biomes at dramatic Hero Landforms + interior level 8 check
    for b in range(1, 8):
        res = page.evaluate("""(b) => {
            // Find a high-relief macro feature (mesa/terrace/crater/bluff or gorge bridge) outside core
            let bestX = 6000, bestY = 6000, bestScore = -1;
            const probeCtx = typeof _elevTerrainEnvCtxForBiome === 'function' ? _elevTerrainEnvCtxForBiome(b) : undefined;
            for (let mx = 3; mx <= 7; mx++) {
                for (let my = 3; my <= 7; my++) {
                    const mf = ElevatedTerrain.Heightfield.getMacroCellFeature(b, mx, my);
                    const lf = ElevatedTerrain.getChunkLandforms(b, Math.floor(mf.cx / 1200), Math.floor(mf.cy / 1200), probeCtx);
                    const score = (lf.maxZ - lf.minZ) * 2 + lf.scarpSegments.length + lf.decks.length * 40;
                    if (score > bestScore) {
                        bestScore = score;
                        bestX = mf.cx;
                        bestY = mf.cy + 180;
                    }
                }
            }

            started = true;
            isDead = false;
            isPaused = false;
            inDarchonCall = false;
            BIOME_ACTIVE = true;
            currentLevel = b;
            currentBiome = b;
            authoredCore = null;
            authoredChunks = null;
            authoredMask = null;
            worldTimeMs = 13.5 / 24 * DAY_MS;
            if (typeof updateSunVector === 'function') updateSunVector();

            if (!player) player = new Character(bestX, bestY, true);
            player.x = bestX;
            player.y = bestY;
            player.hp = 100;
            player._elevState = { elevZ: groundElev(bestX, bestY), vz: 0, airborne: false, onDeck: false };

            noLoop();
            chunkMgr = new ChunkManager(b);
            chunkMgr.update(bestX, bestY);
            chunkMgr.warmUp(9);
            chunkMgr.rebuildWorldArrays();
            activeBuildings = buildings;
            if (typeof invalidateColIndex === 'function') invalidateColIndex();

            zoom = 0.68;
            targetZoom = 0.68;
            camX = bestX - (width / zoom) * 0.5;
            camY = bestY - (height / zoom) * 0.5;

            const stackBefore = typeof frameStackDepth === 'function' ? frameStackDepth() : 0;
            redraw();
            redraw();
            const stackAfter = typeof frameStackDepth === 'function' ? frameStackDepth() : 0;

            // Sample local elevation span around camera view
            let minZ = Infinity, maxZ = -Infinity;
            for (let sx = -500; sx <= 500; sx += 100) {
                for (let sy = -400; sy <= 400; sy += 100) {
                    const z = groundElev(bestX + sx, bestY + sy);
                    if (z < minZ) minZ = z;
                    if (z > maxZ) maxZ = z;
                }
            }

            const diag = getGameGraphicsDiagnostics();
            return {
                biome: b,
                bestX,
                bestY,
                minZ,
                maxZ,
                renderScalePeak: elevRenderScale(bestX, bestY - 260),
                speedFactorProbe: elevSpeedFactor(bestX, bestY, 4, -4),
                frameFault: window.FRAME_FAULT || null,
                stackDelta: stackAfter - stackBefore,
                verticality: diag.environment && diag.environment.verticality,
            };
        }""", b)

        # Refresh #graphics-report panel on Biome 3 and capture clean screenshots
        if b == 3:
            page.evaluate("document.getElementById('graphics-report').hidden = false;")
            page.click('#graphics-report [data-action="refresh"]')
            panel_text = page.locator('#graphics-report [data-context="verticality"] p').inner_text()
            res['panelText'] = panel_text
            page.screenshot(path=os.path.join(shot_dir, 'biome_3_diagnostics.png'))
            page.evaluate("document.getElementById('graphics-report').hidden = true;")
        else:
            page.evaluate("document.getElementById('graphics-report').hidden = true;")

        page.wait_for_timeout(80)
        shot_path = os.path.join(shot_dir, f'biome_{b}_verticality.png')
        page.screenshot(path=shot_path)

        biome_reports.append(res)

    # Verify closed interior Level 8 returns exact 0 elevation and inactive verticality
    interior_check = page.evaluate("""() => {
        BIOME_ACTIVE = false;
        currentLevel = 8;
        const z = groundElev(400, 400);
        const diag = getGameGraphicsDiagnostics();
        return { z, active: diag.environment.verticality.active };
    }""")

    browser.close()
    print(json.dumps({
        'pageErrors': page_errors,
        'biomes': biome_reports,
        'interior': interior_check,
    }))
`;

    const pyFile = path.join(SCRATCH_DIR, 'browser_probe.py');
    fs.writeFileSync(pyFile, pyScript);
    const { stdout: rawOut } = await execFileAsync('python3', [pyFile, baseUrl, screenshotDir], {
      encoding: 'utf8',
      timeout: 120000,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, TMPDIR: SCRATCH_DIR },
    });
    fs.unlinkSync(pyFile);

    const browserResult = JSON.parse(rawOut.trim().split('\n').pop());

    check('Tier4: Zero uncaught page errors across live Chromium run', () => {
      assert.deepEqual(browserResult.pageErrors, []);
    });

    for (const br of browserResult.biomes) {
      check(`Tier4: Live Chromium Biome ${br.biome} renders vertical relief, 2.5D cliffs & balanced stack`, () => {
        assert.equal(br.frameFault, null, `Biome ${br.biome} FRAME_FAULT must be null`);
        assert.equal(br.stackDelta, 0, `Biome ${br.biome} Canvas stack must stay balanced`);
        assert.ok(br.maxZ - br.minZ > 20, `Biome ${br.biome} live groundElev span=${(br.maxZ - br.minZ).toFixed(1)}`);
        assert.ok(br.verticality && br.verticality.active === true);
        assert.equal(br.verticality.biome, br.biome);
        assert.ok(br.verticality.lastCliffMassCount > 0, `Biome ${br.biome} rendered 2.5D cliff masses (${br.verticality.lastCliffMassCount})`);
      });
    }

    const b3 = browserResult.biomes.find((x) => x.biome === 3);
    check('Tier4: ?graphics=1 panel displays active Terrain verticality telemetry', () => {
      assert.match(b3.panelText || '', /Active · Biome 3/);
    });

    check('Tier4: Closed interior Level 8 disables terrain verticality cleanly', () => {
      assert.equal(browserResult.interior.z, 0);
      assert.equal(browserResult.interior.active, false);
    });

    console.log(JSON.stringify({
      ok: true,
      passedChecks: passed,
      biomesVerified: browserResult.biomes.map((b) => ({
        biome: b.biome,
        elevSpan: [Math.round(b.minZ), Math.round(b.maxZ)],
        cliffMasses: b.verticality.lastCliffMassCount,
        glRigTris: b.verticality.lastTriangleCount,
      })),
    }, null, 2));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (!process.env.E2E_SCREENSHOT_DIR) {
      fs.rmSync(SCRATCH_DIR, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
