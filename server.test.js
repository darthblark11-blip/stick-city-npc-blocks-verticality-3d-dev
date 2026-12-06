const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp, isBlockedPath } = require('./server');

test('isBlockedPath allows game and asset routes', () => {
  assert.equal(isBlockedPath('/'), false);
  assert.equal(isBlockedPath('/index.html'), false);
  assert.equal(isBlockedPath('/game.js'), false);
  assert.equal(isBlockedPath('/p5.min.js'), false);
  assert.equal(isBlockedPath('/wildlife-renderer.js'), false);
  assert.equal(isBlockedPath('/graphics-report.js'), false);
  assert.equal(isBlockedPath('/assets/wildlife/forest-wildlife.bin'), false);
  assert.equal(isBlockedPath('/city-district.js'), false);
  assert.equal(isBlockedPath('/assets/city/joliet-downtown.json'), false);
});

test('isBlockedPath blocks server, config, dotfiles, and tooling paths', () => {
  assert.equal(isBlockedPath('/server.js'), true);
  assert.equal(isBlockedPath('/package.json'), true);
  assert.equal(isBlockedPath('/package-lock.json'), true);
  assert.equal(isBlockedPath('/metadata.json'), true);
  assert.equal(isBlockedPath('/node_modules/express/package.json'), true);
  assert.equal(isBlockedPath('/tools/wildlife/build.py'), true);
  // The city baker and its raw OpenStreetMap cache are build inputs, not game assets.
  assert.equal(isBlockedPath('/tools/city/bake-joliet.js'), true);
  assert.equal(isBlockedPath('/tools/city/joliet-osm-raw.json'), true);
  assert.equal(isBlockedPath('/.env'), true);
  assert.equal(isBlockedPath('/..%2fserver.js'), true);
  assert.equal(isBlockedPath('/%E0%A4%A'), true);
});

test('server serves index.html, game assets, and blocks internal files over HTTP', async () => {
  const app = createApp(__dirname);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const indexRes = await fetch(`${baseUrl}/`);
    assert.equal(indexRes.status, 200);
    const html = await indexRes.text();
    assert.match(html, /<title>Stick City<\/title>/);

    const binRes = await fetch(`${baseUrl}/assets/wildlife/forest-wildlife.bin`);
    assert.equal(binRes.status, 200);
    const buf = await binRes.arrayBuffer();
    assert.ok(buf.byteLength > 0);

    // The baked Joliet district and its loader are served to the game as-is.
    const cityRes = await fetch(`${baseUrl}/assets/city/joliet-downtown.json`);
    assert.equal(cityRes.status, 200);
    const city = await cityRes.json();
    assert.equal(city.format, 'stick-city/city-district');
    assert.ok(city.buildings.length > 0);
    const loaderRes = await fetch(`${baseUrl}/city-district.js`);
    assert.equal(loaderRes.status, 200);
    assert.match(await loaderRes.text(), /const CityDistrict = /);
    const rawRes = await fetch(`${baseUrl}/tools/city/joliet-osm-raw.json`);
    assert.equal(rawRes.status, 404);

    const blockedRes = await fetch(`${baseUrl}/package.json`);
    assert.equal(blockedRes.status, 404);

    const serverRes = await fetch(`${baseUrl}/server.js`);
    assert.equal(serverRes.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
