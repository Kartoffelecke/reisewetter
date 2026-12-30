// Opens the app in Chromium and walks through its main features. Leaflet and Plotly come from npm
// packages, and Open-Meteo and the map tiles are stand-ins, so nothing is fetched from outside.
// How to run it: tools/checks/README.md. Screenshots go to the folder in SCREENSHOTS, if set.
const fs = require('fs'), http = require('http'), path = require('path'), zlib = require('zlib');
const assert = require('assert');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..', '..');
const TIMEOUT = 15000;
const NOW = new Date('2027-05-12T10:00:00Z'); // every run starts at this moment, so the day does not matter
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png',
};

// ---- Local web server ----

function startServer() {
  const server = http.createServer((req, res) => {
    let file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
    if (file.endsWith(path.sep)) file += 'index.html';
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// ---- Stand-ins for the external services ----

// A 256 x 256 PNG in one colour.
function png(r, g, b) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.from([0, 0, 1, 0, 0, 0, 1, 0, 8, 2, 0, 0, 0]);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(256 * 3, Buffer.from([r, g, b]))]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(256).fill(row)))), chunk('IEND', Buffer.alloc(0)),
  ]);
}
const BASE_TILE = png(221, 221, 221);
const TERRAIN_TILE = png(129, 244, 0); // 129 * 256 + 244 - 32768 = 500 m

function daily(firstDay, count, members) {
  const out = { time: [] };
  for (let i = 0; i < count; i++) out.time.push(new Date(NOW.getTime() + (firstDay + i) * 86400000).toISOString().slice(0, 10));
  const names = [''].concat(Array.from({ length: members }, (_, m) => `_member${String(m + 1).padStart(2, '0')}`));
  names.forEach((suffix, m) => {
    out['temperature_2m_max' + suffix] = out.time.map((_, i) => 20 + (i % 5) + m / 10);
    out['temperature_2m_min' + suffix] = out.time.map((_, i) => 10 + (i % 5) + m / 10);
    out['temperature_2m_mean' + suffix] = out.time.map((_, i) => 14 + (i % 5) + m / 10);
    out['precipitation_sum' + suffix] = out.time.map((_, i) => (i % 3 ? 0 : 2 + m / 10));
  });
  return { daily: out };
}

// The file of an installed npm package that a CDN address stands for. The versions must agree.
function libraryFile(url) {
  const leaflet = url.match(/^https:\/\/unpkg\.com\/leaflet@([^/]+)\/(dist\/.+)$/);
  const plotly = url.match(/^https:\/\/cdn\.plot\.ly\/plotly-(.+)\.min\.js$/);
  if (!leaflet && !plotly) return null;
  const [name, version, file] = leaflet ? ['leaflet', leaflet[1], leaflet[2]] : ['plotly.js-dist-min', plotly[1], 'plotly.min.js'];
  const manifest = require.resolve(`${name}/package.json`);
  const installed = JSON.parse(fs.readFileSync(manifest, 'utf8')).version;
  if (installed !== version) {
    throw new Error(`The app loads ${name} ${version}, but ${installed} is installed for the checks. Change it in .github/workflows/checks.yml.`);
  }
  return path.join(path.dirname(manifest), file);
}

async function openContext(browser, origin, problems, options) {
  const context = await browser.newContext(Object.assign({ timezoneId: 'Europe/Berlin', locale: 'en-GB' }, options));
  context.setDefaultTimeout(TIMEOUT);
  await context.clock.setSystemTime(NOW);
  await context.route((url) => url.origin !== origin, (route) => {
    const url = route.request().url();
    const headers = { 'access-control-allow-origin': '*' };
    const { hostname, pathname } = new URL(url);
    const json = (data) => route.fulfill({ headers, json: data });
    try {
      const lib = libraryFile(url);
      if (lib) return route.fulfill({ headers, path: lib });
    } catch (err) {
      problems.push(err.message);
      return route.abort();
    }
    if (hostname === 'tile.opentopomap.org') {
      return route.fulfill({ headers, contentType: 'image/png', body: BASE_TILE });
    }
    if (url.startsWith('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/')) {
      return route.fulfill({ headers, contentType: 'image/png', body: TERRAIN_TILE });
    }
    if (hostname === 'api.open-meteo.com' && pathname === '/v1/elevation') return json({ elevation: [40] });
    if (hostname === 'api.open-meteo.com' && pathname === '/v1/forecast') return json(daily(-3, 19, 0));
    if (hostname === 'seasonal-api.open-meteo.com' && pathname === '/v1/seasonal') return json(daily(0, 46, 50));
    problems.push(`Request to a service without a stand-in: ${url}`);
    return route.abort();
  });
  return context;
}

function watch(page, problems) {
  page.on('pageerror', (err) => problems.push(`Page error: ${err.stack || err}`));
  page.on('console', (msg) => { if (msg.type() === 'error') problems.push(`Console error: ${msg.text()} ${msg.location().url || ''}`); });
}

async function openPage(context, origin, problems) {
  const page = await context.newPage();
  watch(page, problems);
  await page.goto(origin + '/');
  return page;
}

// ---- Steps ----
// The app is a classic script, so its top-level variables (map, markers, climate, ...) are readable in evaluate().

async function clickMap(page, lat, lon) {
  const box = await page.locator('#map').boundingBox();
  const p = await page.evaluate(([la, lo]) => { const q = map.latLngToContainerPoint([la, lo]); return { x: q.x, y: q.y }; }, [lat, lon]);
  await page.mouse.click(box.x + p.x, box.y + p.y);
}

const placesReady = (page, count) => page.waitForFunction((n) => markers.length === n
  && markers.every((m) => m.status === 'ready' && m.altitude.status === 'ready' && m.forecast.status === 'ready'), count);

const chartTraces = (page) => page.evaluate(() => CHART_SPECS.map((s) => document.getElementById(s.id).data
  .filter((t) => t.y.length && t.y.every(Number.isFinite)).length));

// Sum over the world overlay's pixels: 0 = nothing drawn, and it changes when the colours do.
const overlaySum = (page) => page.evaluate(() => (overlayCanvas
  ? overlayCanvas.getContext('2d').getImageData(0, 0, overlayCanvas.width, overlayCanvas.height).data.reduce((a, b) => a + b, 0) : 0));

// The app writes this footer text last, after it has parsed the data and redrawn everything.
const dataStored = (page) => page.waitForFunction(() => climate && places && areas && heights
  && /stored.*places/.test(document.getElementById('data-label').textContent));

// What the page looked like when a step failed, for the log.
const pageState = (page) => page.evaluate(() => JSON.stringify({
  window: [innerWidth, innerHeight], pageWidth: document.documentElement.scrollWidth, map: map.getSize(),
  mapBox: map.getContainer().getBoundingClientRect(), data: document.getElementById('data-label').textContent,
  markers: markers.map((m) => ({ lat: m.lat, lon: m.lon, status: m.status, error: m.errorMessage, altitude: m.altitude, forecast: m.forecast && m.forecast.status })),
}));

async function main() {
  const version = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/name="app-version" content="([^"]*)"/)[1];
  const server = await startServer();
  const origin = `http://localhost:${server.address().port}`;
  const browser = await chromium.launch();
  const problems = [];
  const shots = process.env.SCREENSHOTS;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const openPages = [];
  const screenshot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const step = async (name, fn) => {
    try {
      await fn();
      assert.deepStrictEqual(problems, []);
    } catch (err) {
      for (const [i, page] of openPages.entries()) {
        await screenshot(page, `failed-${i}`).catch(() => {});
        console.error(await pageState(page).catch((e) => `No page state: ${e.message}`));
      }
      if (problems.length) console.error(problems.join('\n'));
      if (process.env.GITHUB_ACTIONS) console.error(`::error::Browser check failed: ${name}`);
      throw new Error(`${name}: ${err.stack}`);
    }
    console.log(`ok  ${name}`);
  };

  try {
    const context = await openContext(browser, origin, problems, { viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
    let page;

    await step('the app starts and shows its version', async () => {
      page = await openPage(context, origin, problems);
      openPages.push(page);
      await page.getByText(`Reisewetter v${version}`, { exact: true }).waitFor();
    });
    await step('the search says that it needs the data, above the download box', async () => {
      await page.locator('#search-input').fill('rome');
      const onTop = await page.evaluate(() => {
        const box = document.querySelector('.search-empty').getBoundingClientRect();
        return !!document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2).closest('.search-empty');
      });
      assert(onTop, 'the message is covered');
      await page.locator('#search-input').press('Escape');
    });
    await step('the climate data downloads and colours the map', async () => {
      await page.getByRole('button', { name: 'Download climate data' }).click();
      await dataStored(page);
      assert(await overlaySum(page) > 0, 'the overlay is empty');
    });
    await step('a reload uses the stored data without a new download prompt', async () => {
      // initData asks for the manifest last and shows the prompt right after it.
      const manifest = page.waitForResponse(/climate-manifest\.json/);
      await page.reload();
      await (await manifest).finished();
      await dataStored(page);
      await page.waitForTimeout(500);
      assert.strictEqual(await page.locator('.data-button').count(), 0, 'the download prompt is back');
    });
    await step('two places show climate and forecast', async () => {
      await page.evaluate(() => map.setView([47, 6], 5, { animate: false }));
      await clickMap(page, 52.52, 13.4);
      await placesReady(page, 1);
      await clickMap(page, 41.9, 12.5);
      await placesReady(page, 2);
      const names = await page.locator('.legend-item').allInnerTexts();
      // Every chart fits its card, also after the header grew with the pins.
      await page.waitForFunction(() => CHART_SPECS.every((c) => {
        const el = document.getElementById(c.id);
        return el.querySelector('.main-svg').getBoundingClientRect().height <= el.clientHeight + 1;
      }));
      assert(/Berlin/.test(names[0]) && /Rome/.test(names[1]), `unexpected names: ${names.join(' | ')}`);
    });
    await step('the reference mode switches for map and charts', async () => {
      const inTitle = page.locator('.chart-ref', { hasText: 'difference to ★ Berlin' });
      assert.strictEqual(await inTitle.count(), 3, 'the charts are not relative to Berlin');
      const relative = { traces: await chartTraces(page), overlay: await overlaySum(page) };
      await page.locator('#rel-charts').uncheck();
      await page.locator('#rel-map').uncheck();
      assert.strictEqual(await inTitle.count(), 0, 'the charts are still relative');
      const absolute = { traces: await chartTraces(page), overlay: await overlaySum(page) };
      // Climate: 3 lines per place. Forecast: 2 per place, but none for the reference in relative charts.
      // Absolute temperatures also have a band per place: low and high, for this year and after New Year.
      assert.deepStrictEqual(relative.traces, [8, 8, 8], 'lines in the relative charts');
      assert.deepStrictEqual(absolute.traces, [18, 10, 10], 'lines in the absolute charts');
      assert.notStrictEqual(absolute.overlay, relative.overlay, 'the map colours did not change');
      await screenshot(page, 'desktop');
    });
    await step('the temperature average lies between low and high, and the tooltip shows all three', async () => {
      const inOrder = await page.evaluate(() => markers.every((m) => m.weeklyStats.tmean
        .every((v, w) => m.weeklyStats.tmin[w] <= v && v <= m.weeklyStats.tmax[w])));
      assert(inOrder, 'an average is outside its band');
      const tooltip = await page.evaluate(() => document.getElementById('chart-temp').data
        .find((t) => t.customdata).customdata[weekOfDate(new Date().toISOString())]); // next week: a full forecast week
      const range = '[\\d.]+ °C \\(low [\\d.]+, high [\\d.]+\\)';
      assert(new RegExp(`^Berlin: ${range}<br>\\s+forecast ${range}$`).test(tooltip.replace(/ ± [\d.]+/, '')), `unexpected tooltip: ${tooltip}`);
    });
    await step('pins, colours and the reference survive a reload', async () => {
      const pins = () => page.evaluate(() => markers.map((m) => [m.lat.toFixed(6), m.lon.toFixed(6), m.color, m.id === referenceId]));
      await page.locator('.legend-ref').nth(1).click(); // Rome instead of the first pin
      const before = await pins();
      await page.reload();
      await dataStored(page);
      await placesReady(page, 2);
      assert.deepStrictEqual(await pins(), before);
      assert(before[1][3], 'Rome is not the reference');
    });
    await step('the search finds places by name, also in other languages', async () => {
      const first = (text) => page.evaluate((t) => { const [r] = searchPlaces(t); return r ? `${r.name}: ${r.detail}` : ''; }, text);
      for (const [text, expected] of [
        ['par', 'Paraguay: Country · South America'], ['paris', 'Paris: Île-de-France, France'], ['Paris, Texas', 'Paris: Texas, United States'],
        ['springfield illinois', 'Springfield: Illinois, United States'], ['münchen', 'Munich: Bavaria, Germany'], ['Zuerich', 'Zürich: Switzerland'],
        ['USA', 'United States: Country · North America'], ['toskana', 'Tuscany: Region · Italy'], ['zugspitze', 'Zugspitze: Mountain · Germany / Austria'],
        ['gardasee', 'Lake Garda: Lake'], ['xyzzy', ''],
      ]) assert.strictEqual(await first(text), expected, `search for "${text}"`);
    });
    await step('choosing a city sets a pin with its name, choosing a country only shows it', async () => {
      const input = page.locator('#search-input');
      await input.fill('potsdam');
      await screenshot(page, 'search');
      await page.locator('.search-result').first().click();
      await placesReady(page, 3);
      const pin = () => page.evaluate(() => { const m = markers[2]; return [m.lat.toFixed(3), m.lon.toFixed(3), markerLabel(m)]; });
      assert.strictEqual((await pin())[2], 'Potsdam, Germany');
      assert(await page.evaluate(() => map.getBounds().contains(markers[2].leafletMarker.getLatLng()) && map.getZoom() >= 7), 'the pin is not in view');
      const before = await pin();
      await page.reload();
      await dataStored(page);
      await placesReady(page, 3);
      assert.deepStrictEqual(await pin(), before);
      await input.fill('potsdam');
      await input.press('Enter');
      await input.fill('ital');
      await input.press('ArrowDown');
      await input.press('ArrowUp');
      await input.press('Enter');
      await page.waitForFunction(() => map.getBounds().contains([[37, 7], [47, 18]]) && map.getZoom() >= 4);
      assert.strictEqual(await page.evaluate(() => markers.length), 3, 'the search set a pin it should not');
      assert(!await page.locator('#search-results').isVisible(), 'the results are still open');
      await page.evaluate(() => removeMarker(markers[2]));
    });
    await step('the detailed map is drawn from zoom 6, the world map below it', async () => {
      await page.evaluate(() => map.setView([47, 11], 7, { animate: false }));
      await page.waitForFunction(() => map.hasLayer(fineLayer) && !map.hasLayer(overlayLayer) && fineTiles.size > 0
        && [...fineTiles].every((c) => c._elev && c.getContext('2d').getImageData(128, 128, 1, 1).data[3] === 255));
      await screenshot(page, 'zoomed-in');
      await page.evaluate(() => map.setView([47, 11], 5, { animate: false }));
      await page.waitForFunction(() => !map.hasLayer(fineLayer) && map.hasLayer(overlayLayer));
    });
    await step('the app fits a phone screen', async () => {
      const desktop = page;
      page = await context.newPage();
      openPages[0] = page;
      watch(page, problems);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(origin + '/');
      await desktop.close();
      await dataStored(page);
      await page.waitForFunction(() => map.getSize().x > 0 && map.getSize().x <= 390);
      await clickMap(page, 48, 10); // southern Germany, in view at the start position
      await placesReady(page, 3); // with the two stored pins
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      assert(width <= 390, `the page is ${width} px wide`);
      await screenshot(page, 'phone');
    });
    await step('on a phone the search fits next to the zoom buttons', async () => {
      await page.locator('#search-input').fill('santa');
      await page.locator('.search-result').first().waitFor();
      await screenshot(page, 'phone-search');
      const box = await page.locator('.search-control').boundingBox();
      const zoom = await page.locator('.leaflet-control-zoom').boundingBox();
      assert(box.x >= zoom.x + zoom.width && box.x + box.width <= 390, 'the search covers the zoom buttons or leaves the screen');
      await page.locator('#search-input').press('Escape');
      assert(!await page.locator('#search-results').isVisible(), 'Escape does not close the results');
    });
    await step('on a phone the charts are a pane that is pulled up', async () => {
      const handle = page.locator('#pane-handle');
      const settled = (level) => page.waitForFunction((l) => paneLevel === l
        && Math.abs(chartPane.offsetHeight - paneHeights()[l]) <= 1, level);
      const dragHandle = async (dy) => {
        const box = await handle.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + 20);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2, box.y + 20 + dy, { steps: 5 });
        await page.mouse.up();
      };
      await settled(0);
      assert(!await page.locator('#chart-temp').isVisible(), 'the charts are visible in the collapsed pane');
      await handle.click();
      await settled(1);
      await screenshot(page, 'phone-pane');
      await dragHandle(-600);
      await settled(2);
      await page.locator('#hard-reload-btn').scrollIntoViewIfNeeded(); // the footer is at the end of the pane
      await dragHandle(700);
      await settled(0);
    });
    await step('on a phone a chart scrolls up and down and zooms sideways', async () => {
      await page.locator('#pane-handle').click();
      await page.locator('#pane-handle').press('Enter'); // closes it again, by keyboard
      await page.waitForFunction(() => paneLevel === 0);
      await page.evaluate(() => setPaneLevel(2));
      await page.waitForFunction(() => Math.abs(chartPane.offsetHeight - paneHeights()[2]) <= 1);
      const touch = await page.context().newCDPSession(page);
      const swipe = async (dx, dy) => {
        await page.locator('#pane-body').evaluate((el) => { el.scrollTop = 0; });
        const box = await page.locator('#chart-temp').boundingBox();
        const x = box.x + 130, y = box.y + 110;
        const send = (type, touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints });
        await send('touchStart', [{ x, y }]);
        for (let i = 1; i <= 10; i++) await send('touchMove', [{ x: x + (dx * i) / 10, y: y + (dy * i) / 10 }]);
        await send('touchEnd', []);
      };
      const week = await page.evaluate(() => selectedWeek);
      await swipe(3, -90);
      await page.waitForFunction(() => document.getElementById('pane-body').scrollTop > 30);
      assert.deepStrictEqual(await page.evaluate(() => [xRange, selectedWeek]), [null, week], 'scrolling changed the charts');
      await swipe(120, 3);
      await page.waitForFunction(() => xRange && xRange[0] > DEFAULT_X_RANGE[0] && xRange[1] < DEFAULT_X_RANGE[1]);
      await page.evaluate(() => { setXRange(null, null); setPaneLevel(0); });
    });
    await step('on a phone the opacity slider is in the colour dialog', async () => {
      await page.waitForFunction(() => chartPane.offsetHeight === paneHeights()[0]);
      assert(!await page.locator('.overlay-legend-opacity').isVisible(), 'the slider is still in the legend');
      await page.locator('.overlay-legend').click();
      await page.locator('#palette-opacity').fill('0.4');
      assert.strictEqual(await page.evaluate(() => overlayLayer.options.opacity), 0.4);
      await page.locator('#palette-dialog .dialog-done').click();
    });
    await context.close();
    openPages.length = 0;

    const offline = await openContext(browser, origin, problems, { serviceWorkers: 'allow' });
    await step('the app opens again without a network', async () => {
      const p = await openPage(offline, origin, problems);
      openPages.push(p);
      await p.waitForFunction(() => navigator.serviceWorker.controller);
      await p.evaluate(async (v) => {
        for (const url of ['./', `app.js?v=${v}`, `style.css?v=${v}`]) {
          if (!await caches.match(url)) throw new Error(`${url} is not stored`);
        }
      }, version);
      p.removeAllListeners('console'); // failed requests are expected from here on
      await offline.unrouteAll();
      await offline.setOffline(true);
      server.close();
      server.closeAllConnections();
      await p.reload();
      await p.getByText(`Reisewetter v${version}`, { exact: true }).waitFor();
    });
  } finally {
    await browser.close();
    server.close();
  }
}

main().then(() => console.log('Browser check passed.'), (err) => { console.error(`FAILED  ${err.message}`); process.exit(1); });
