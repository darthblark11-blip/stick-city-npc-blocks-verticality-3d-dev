const express = require('express');
const path = require('path');

const BLOCKED_PREFIXES = [
  '/server.js',
  '/server.test.js',
  '/player3d-refinement.test.js',
  '/terrain-heightfield.test.js',
  '/terrain-physics.test.js',
  '/terrain-renderer.test.js',
  '/elevated-terrain.test.js',
  '/rig-fx.test.js',
  '/player3d-batch.test.js',
  '/ally-squad.test.js',
  '/pose-golden.test.js',
  '/torus-swap-fx.test.js',
  '/joliet-life.test.js',
  '/tools/',
  '/package.json',
  '/package-lock.json',
  '/metadata.json',
  '/node_modules',
  '/tools',
  '/patches',
  '/e2e',
  '/docs',
  '/claude.md',
];

function isBlockedPath(reqPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(reqPath);
  } catch {
    return true;
  }
  const normalized = path.posix.normalize(decoded);
  if (normalized.split('/').some((segment) => segment.startsWith('.'))) {
    return true;
  }
  const lower = normalized.toLowerCase();
  return BLOCKED_PREFIXES.some(
    (prefix) => lower === prefix || lower.startsWith(`${prefix}/`)
  );
}

function createApp(rootDir = __dirname) {
  const app = express();

  app.get('/health', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  app.use((req, res, next) => {
    if (isBlockedPath(req.path)) {
      return res.status(404).send('Not Found');
    }
    next();
  });

  app.use(
    express.static(rootDir, {
      dotfiles: 'ignore',
      index: 'index.html',
      etag: true,
      setHeaders: (res) => {
        res.setHeader('Cache-Control', 'no-store');
      },
    })
  );

  return app;
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3000;
  const HOST = process.env.HOST || '0.0.0.0';
  const app = createApp(__dirname);
  app.listen(PORT, HOST, () => {
    console.log(`Stick City server listening on http://${HOST}:${PORT}`);
  });
}

module.exports = { createApp, isBlockedPath };
