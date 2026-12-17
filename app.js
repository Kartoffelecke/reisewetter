'use strict';

// ---- CONSTANTS ----

const COLOR_PALETTE = [
  '#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f',
  '#edc949', '#af7aa1', '#ff9da7', '#9c755f', '#bab0ab',
];

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Day-of-year each month starts on (non-leap-year basis), converted to the week-bin
// (1-52) it falls into, so the weekly x-axis can show month names as tick labels
// instead of week numbers.
const MONTH_START_DOY = [1, 32, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];
const MONTH_TICK_VALUES = MONTH_START_DOY.map((doy) => Math.min(51, Math.floor((doy - 1) / 7)) + 1);

const WEEKS = 52;

const CHART_SPECS = [
  { id: 'chart-tmax', variable: 'tmax', yTitle: '°C' },
  { id: 'chart-tmin', variable: 'tmin', yTitle: '°C' },
  { id: 'chart-raindays', variable: 'rain_days', yTitle: 'days' },
  { id: 'chart-rainmm', variable: 'rain_mm', yTitle: 'mm' },
];

// Climate data: one gzipped file, downloaded once and kept in IndexedDB.
// Format is documented in data/README.md.
const MANIFEST_URL = 'data/climate-manifest.json';
const DATA_DIR = 'data/';
const IDB_NAME = 'reisewetter';
const IDB_STORE = 'files';
const IDB_KEY = 'climate';

// How each stored byte turns back into a value (must match tools/climate-data/pack.py).
const DECODERS = {
  tmax: (b) => b * 0.5 - 70,
  tmin: (b) => b * 0.5 - 70,
  rain_mm: (b) => (b / 9) * (b / 9),
  rain_days: (b) => b / 36,
};

// Colour scales for the map overlay: [value, [r, g, b]] stops, linearly interpolated.
const TEMP_STOPS = [
  [-40, [49, 54, 149]], [-20, [69, 117, 180]], [-10, [116, 173, 209]], [0, [224, 243, 248]],
  [10, [254, 224, 144]], [20, [253, 174, 97]], [30, [215, 48, 39]], [40, [120, 0, 40]],
];
const OVERLAYS = {
  tmax: { label: 'Max temperature', unit: '°C', digits: 1, stops: TEMP_STOPS },
  tmin: { label: 'Min temperature', unit: '°C', digits: 1, stops: TEMP_STOPS },
  rain_mm: {
    label: 'Rain per week', unit: 'mm', digits: 0,
    stops: [[0, [255, 255, 229]], [5, [199, 233, 180]], [15, [127, 205, 187]], [30, [65, 182, 196]],
      [60, [29, 145, 192]], [120, [34, 94, 168]], [250, [12, 44, 132]]],
  },
  rain_days: {
    label: 'Rain days per week', unit: 'days', digits: 1,
    stops: [[0, [255, 255, 229]], [1, [217, 240, 163]], [2, [173, 221, 142]], [3, [120, 198, 121]],
      [4, [65, 171, 93]], [5, [35, 132, 67]], [7, [0, 69, 41]]],
  },
};
const OVERLAY_OPACITY = 0.65;
const MERCATOR_MAX_LAT = 85.0511287798;

// ---- STATE ----

let markers = [];
let colorIndex = 0;
let climate = null;          // decoded dataset, see parseClimate()
let selectedWeek = currentWeek();
let overlayVariable = 'tmax'; // '' = off

function nextColor() {
  const c = COLOR_PALETTE[colorIndex % COLOR_PALETTE.length];
  colorIndex++;
  return c;
}

function currentWeek() {
  const now = new Date();
  const doy = Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(now.getFullYear(), 0, 1)) / 86400000) + 1;
  return Math.min(51, Math.floor((doy - 1) / 7)) + 1;
}

function weekLabel(week) {
  const fmt = (doy) => {
    const d = new Date(Date.UTC(2001, 0, doy)); // non-leap reference year
    return `${d.getUTCDate()} ${MONTH_LABELS[d.getUTCMonth()]}`;
  };
  const start = (week - 1) * 7 + 1;
  const end = week === WEEKS ? 365 : start + 6;
  return `Week ${week} · ${fmt(start)}–${fmt(end)}`;
}

// ---- MAP ----

const map = L.map('map').setView([20, 10], 2);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 18,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    + ' | Climate: ERA5 1990–2019 (Copernicus C3S) via WeatherBench2',
}).addTo(map);

function buildIcon(marker) {
  return L.divIcon({
    className: '',
    html: `<div class="marker-pin status-${marker.status}" style="background:${marker.color}"></div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 19],
    popupAnchor: [0, -18],
  });
}

// ---- POPUP ----

function buildPopupContent(marker) {
  const container = L.DomUtil.create('div', 'popup-content');
  const coords = L.DomUtil.create('div', 'popup-coords', container);
  const status = L.DomUtil.create('div', 'popup-status', container);
  const removeBtn = L.DomUtil.create('button', 'popup-remove', container);
  removeBtn.type = 'button';
  removeBtn.textContent = '× Remove';
  removeBtn.addEventListener('click', () => removeMarker(marker));

  marker._popupEls = { coords, status };
  refreshPopupContent(marker);
  return container;
}

function refreshPopupContent(marker) {
  const els = marker._popupEls;
  if (!els) return;
  els.coords.textContent = `${marker.lat.toFixed(4)}, ${marker.lon.toFixed(4)}`;
  els.status.classList.toggle('error', marker.status === 'error');
  if (marker.status === 'waiting') {
    els.status.textContent = 'Waiting for climate data…';
  } else if (marker.status === 'error') {
    els.status.textContent = 'Error: ' + marker.errorMessage;
  } else if (marker.cell && marker.cell.snapped) {
    els.status.textContent = `Nearest land cell: ${marker.cell.lat.toFixed(2)}, ${marker.cell.lon.toFixed(2)}`;
  } else {
    els.status.textContent = 'Ready';
  }
}

function updateMarkerVisual(marker) {
  marker.leafletMarker.setIcon(buildIcon(marker));
  refreshPopupContent(marker);
  updateLegend();
}

// ---- MARKER LIFECYCLE ----

let markerIdCounter = 0;

function createMarker(lat, lon) {
  const marker = {
    id: 'm' + (markerIdCounter++),
    lat, lon,
    color: nextColor(),
    status: 'waiting',
    errorMessage: null,
    cell: null,
    weeklyStats: null,
  };

  const leafletMarker = L.marker([lat, lon], { draggable: true, icon: buildIcon(marker) }).addTo(map);
  marker.leafletMarker = leafletMarker;
  leafletMarker.bindPopup(buildPopupContent(marker));

  leafletMarker.on('dragend', (e) => {
    const pos = e.target.getLatLng();
    marker.lat = pos.lat;
    marker.lon = pos.lng;
    loadMarkerData(marker);
    renderAllCharts();
  });

  markers.push(marker);
  loadMarkerData(marker);
  renderAllCharts();
  return marker;
}

function removeMarker(marker) {
  map.removeLayer(marker.leafletMarker);
  markers = markers.filter((m) => m.id !== marker.id);
  updateLegend();
  renderAllCharts();
}

map.on('click', (e) => {
  createMarker(e.latlng.lat, e.latlng.lng);
});

// Fills in a marker's weekly series from the local dataset (synchronous once loaded).
function loadMarkerData(marker) {
  if (!climate) {
    marker.status = 'waiting';
  } else {
    const cell = findCell(marker.lat, marker.lon, 4);
    if (!cell) {
      marker.status = 'error';
      marker.errorMessage = 'No land within ~100 km (open sea is not covered)';
      marker.cell = null;
      marker.weeklyStats = null;
    } else {
      marker.status = 'ready';
      marker.errorMessage = null;
      marker.cell = cell;
      marker.weeklyStats = {};
      for (const spec of CHART_SPECS) marker.weeklyStats[spec.variable] = seriesAt(spec.variable, cell.index);
    }
  }
  updateMarkerVisual(marker);
}

// ---- CLIMATE DATA: DOWNLOAD, STORE, DECODE ----

function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbRequest(mode, fn) {
  const db = await idbOpen();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, mode);
      const req = fn(tx.objectStore(IDB_STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Storage transaction aborted'));
    });
  } finally {
    db.close();
  }
}

const idbGet = (key) => idbRequest('readonly', (s) => s.get(key));
const idbPut = (key, value) => idbRequest('readwrite', (s) => s.put(value, key));

async function fetchManifest() {
  const res = await fetch(MANIFEST_URL, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Manifest HTTP ${res.status}`);
  return res.json();
}

async function downloadWithProgress(url, totalBytes, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onProgress(Math.min(1, received / totalBytes));
  }
  const out = new Uint8Array(received);
  let pos = 0;
  for (const c of chunks) { out.set(c, pos); pos += c.length; }
  return out;
}

async function sha256Hex(bytes) {
  if (!(window.crypto && crypto.subtle)) return null; // not a secure context: skip the check
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

// The stored file is gzip; a server could also have decompressed it already in transit.
async function gunzip(bytes) {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unpack the data (no DecompressionStream)');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

function parseClimate(buf) {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'RWC1') throw new Error('Unknown climate data format');
  const headerLen = dv.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, headerLen)));
  const { nlat, nlon, nland } = header;
  let pos = 8 + headerLen;

  // Land mask bitset -> index of each grid cell into the per-variable arrays (-1 = sea).
  const cells = nlat * nlon;
  const bits = new Uint8Array(buf, pos, Math.ceil(cells / 8));
  pos += bits.length;
  const cellIndex = new Int32Array(cells);
  let k = 0;
  for (let i = 0; i < cells; i++) cellIndex[i] = (bits[i >> 3] >> (i & 7)) & 1 ? k++ : -1;
  if (k !== nland) throw new Error('Climate data is corrupt (land mask)');

  // Each variable: week 1 holds codes, later weeks hold deltas to the previous week (mod 256).
  const codes = {};
  for (const v of header.variables) {
    if (!DECODERS[v.name]) throw new Error(`Unknown variable ${v.name}`);
    const a = new Uint8Array(buf, pos, WEEKS * nland);
    pos += a.length;
    for (let w = 1; w < WEEKS; w++) {
      const off = w * nland, prev = off - nland;
      for (let i = 0; i < nland; i++) a[off + i] += a[prev + i]; // Uint8Array wraps mod 256
    }
    codes[v.name] = a;
  }
  if (pos !== buf.byteLength) throw new Error('Climate data is corrupt (length)');
  return { header, nlat, nlon, nland, cellIndex, codes };
}

function seriesAt(variable, index) {
  const a = climate.codes[variable], dec = DECODERS[variable], n = climate.nland;
  return Array.from({ length: WEEKS }, (_, w) => dec(a[w * n + index]));
}

function cellRowCol(lat, lon) {
  const h = climate.header;
  const row = Math.max(0, Math.min(climate.nlat - 1, Math.round((lat - h.lat_first) / h.lat_step)));
  const col = ((Math.round((lon - h.lon_first) / h.lon_step) % climate.nlon) + climate.nlon) % climate.nlon;
  return { row, col };
}

// Nearest land cell, searching up to maxRadius cells around the clicked point.
function findCell(lat, lon, maxRadius) {
  const h = climate.header;
  const { row, col } = cellRowCol(lat, lon);
  const coslat = Math.cos((lat * Math.PI) / 180);
  let best = null;
  for (let r = 0; r <= maxRadius && !best; r++) {
    for (let dr = -r; dr <= r; dr++) {
      for (let dc = -r; dc <= r; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== r) continue; // ring only
        const rr = row + dr;
        if (rr < 0 || rr >= climate.nlat) continue;
        const cc = (col + dc + climate.nlon) % climate.nlon;
        const index = climate.cellIndex[rr * climate.nlon + cc];
        if (index < 0) continue;
        const d = dr * dr + (dc * coslat) * (dc * coslat);
        if (!best || d < best.d) best = { d, index, row: rr, col: cc };
      }
    }
  }
  if (!best) return null;
  return {
    index: best.index,
    lat: h.lat_first + best.row * h.lat_step,
    lon: h.lon_first + best.col * h.lon_step,
    snapped: best.row !== row || best.col !== col,
  };
}

function onClimateReady(data) {
  climate = data;
  for (const m of markers) loadMarkerData(m);
  renderAllCharts();
  renderOverlay();
}

// ---- DATA CONTROL (download banner on the map) ----

const DataControl = L.Control.extend({
  options: { position: 'topright' },
  onAdd() {
    const el = L.DomUtil.create('div', 'data-control');
    L.DomEvent.disableClickPropagation(el);
    // Buttons replace the control's content on click; once removed from the DOM, Leaflet can
    // no longer tell the click came from a control, so stop it from reaching the map here.
    L.DomEvent.on(el, 'click', L.DomEvent.stopPropagation);
    L.DomEvent.disableScrollPropagation(el);
    this._el = el;
    return el;
  },
  show(html) {
    this._el.innerHTML = html;
    this._el.style.display = html ? '' : 'none';
    return this._el;
  },
});
const dataControl = new DataControl().addTo(map);

function formatMB(bytes) {
  return `${(bytes / 1e6).toFixed(0)} MB`;
}

function showDownloadPrompt(manifest, isUpdate) {
  const el = dataControl.show(
    `<div class="data-title">${isUpdate ? 'Climate data update available' : 'Climate data needed'}</div>`
    + `<div class="data-text">${isUpdate ? 'A newer dataset is available.' : 'Charts and the temperature map use a dataset stored in your browser.'}`
    + ` One-time download of ${formatMB(manifest.bytes)}.</div>`
    + `<button type="button" class="data-button">${isUpdate ? 'Update' : 'Download climate data'}</button>`
    + (isUpdate ? ' <button type="button" class="data-button secondary">Later</button>' : ''),
  );
  el.querySelector('.data-button').addEventListener('click', () => downloadDataset(manifest));
  const later = el.querySelector('.data-button.secondary');
  if (later) later.addEventListener('click', () => dataControl.show(''));
}

function showDataStatus(text, progress) {
  dataControl.show(
    `<div class="data-text">${text}</div>`
    + (progress == null ? '' : `<div class="data-progress"><div style="width:${(progress * 100).toFixed(1)}%"></div></div>`),
  );
}

function showDataError(message, retry) {
  const el = dataControl.show(
    `<div class="data-title error">Climate data unavailable</div><div class="data-text"></div>`
    + (retry ? '<button type="button" class="data-button">Try again</button>' : ''),
  );
  el.querySelector('.data-text').textContent = message;
  if (retry) el.querySelector('.data-button').addEventListener('click', retry);
}

async function downloadDataset(manifest) {
  try {
    showDataStatus('Downloading… 0%', 0);
    const gz = await downloadWithProgress(DATA_DIR + manifest.file, manifest.bytes, (p) => {
      showDataStatus(`Downloading… ${Math.round(p * 100)}%`, p);
    });
    const hash = await sha256Hex(gz);
    if (hash && manifest.sha256 && hash !== manifest.sha256) throw new Error('Downloaded file is damaged, please try again');
    showDataStatus('Unpacking…');
    const data = parseClimate(await gunzip(gz));
    try {
      await idbPut(IDB_KEY, { version: manifest.version, sha256: manifest.sha256, bytes: gz.buffer });
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    } catch (err) {
      console.warn('Could not store climate data in the browser:', err);
    }
    dataControl.show('');
    onClimateReady(data);
  } catch (err) {
    showDataError(err.message || String(err), () => downloadDataset(manifest));
  }
}

async function initClimateData() {
  let stored = null;
  try {
    stored = await idbGet(IDB_KEY);
  } catch (err) {
    console.warn('IndexedDB unavailable:', err);
  }

  if (stored) {
    try {
      showDataStatus('Loading stored climate data…');
      onClimateReady(parseClimate(await gunzip(new Uint8Array(stored.bytes))));
      dataControl.show('');
    } catch (err) {
      console.warn('Stored climate data unusable:', err);
      stored = null;
    }
  }

  let manifest;
  try {
    manifest = await fetchManifest();
  } catch (err) {
    if (!stored) showDataError('Could not reach the data manifest. ' + (err.message || ''), initClimateData);
    return; // offline with stored data: keep using it
  }
  if (!stored) showDownloadPrompt(manifest, false);
  else if (stored.sha256 !== manifest.sha256) showDownloadPrompt(manifest, true);
}

// ---- MAP OVERLAY ----

function buildLut(variable) {
  const spec = OVERLAYS[variable], dec = DECODERS[variable];
  const bytes = new Uint8ClampedArray(256 * 4);
  for (let b = 0; b < 256; b++) {
    const rgb = colorFor(spec.stops, dec(b));
    bytes.set([rgb[0], rgb[1], rgb[2], 255], b * 4);
  }
  return new Uint32Array(bytes.buffer); // platform byte order, matches ImageData's Uint32 view
}

function colorFor(stops, v) {
  if (v <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [v1, c1] = stops[i];
    if (v <= v1) {
      const [v0, c0] = stops[i - 1];
      const t = (v - v0) / (v1 - v0);
      return [0, 1, 2].map((k) => Math.round(c0[k] + t * (c1[k] - c0[k])));
    }
  }
  return stops[stops.length - 1][1];
}

const lutCache = {};
let overlayLayer = null;
let overlayCanvas = null;
let overlayImageData = null;
let mercatorRowMap = null;

// An image overlay whose "image" is a canvas, so redrawing a week is just putImageData.
const CanvasOverlay = L.ImageOverlay.extend({
  _initImage() {
    const el = (this._image = this._url);
    L.DomUtil.addClass(el, 'leaflet-image-layer');
    if (this._zoomAnimated) L.DomUtil.addClass(el, 'leaflet-zoom-animated');
    if (this.options.className) L.DomUtil.addClass(el, this.options.className);
    el.onselectstart = L.Util.falseFn;
    el.onmousemove = L.Util.falseFn;
    if (this.options.zIndex != null) this._updateZIndex();
    this._updateOpacity();
  },
});

// The data grid is regular in latitude, the map is Web Mercator: map each output image
// row to the data row whose latitude it shows.
function buildMercatorRowMap(height) {
  const h = climate.header;
  const yMax = Math.log(Math.tan(Math.PI / 4 + (MERCATOR_MAX_LAT * Math.PI) / 360));
  const rows = new Int32Array(height);
  for (let y = 0; y < height; y++) {
    const merc = yMax - ((y + 0.5) / height) * 2 * yMax;
    const lat = (Math.atan(Math.sinh(merc)) * 180) / Math.PI;
    rows[y] = Math.max(0, Math.min(climate.nlat - 1, Math.round((lat - h.lat_first) / h.lat_step)));
  }
  return rows;
}

function renderOverlay() {
  updateOverlayLegend();
  if (!climate || !overlayVariable) {
    if (overlayLayer && map.hasLayer(overlayLayer)) map.removeLayer(overlayLayer);
    return;
  }
  const W = climate.nlon, H = climate.nlon; // full Mercator world is square
  if (!overlayCanvas) {
    overlayCanvas = document.createElement('canvas');
    overlayCanvas.width = W;
    overlayCanvas.height = H;
    overlayImageData = overlayCanvas.getContext('2d').createImageData(W, H);
    mercatorRowMap = buildMercatorRowMap(H);
  }
  if (!lutCache[overlayVariable]) lutCache[overlayVariable] = buildLut(overlayVariable);
  const lut = lutCache[overlayVariable];
  const codes = climate.codes[overlayVariable];
  const weekOffset = (selectedWeek - 1) * climate.nland;
  const px = new Uint32Array(overlayImageData.data.buffer);
  const { cellIndex } = climate;
  for (let y = 0; y < H; y++) {
    const base = mercatorRowMap[y] * W, out = y * W;
    for (let x = 0; x < W; x++) {
      const idx = cellIndex[base + x];
      px[out + x] = idx < 0 ? 0 : lut[codes[weekOffset + idx]];
    }
  }
  overlayCanvas.getContext('2d').putImageData(overlayImageData, 0, 0);

  if (!overlayLayer) {
    const h = climate.header;
    const bounds = [
      [-MERCATOR_MAX_LAT, h.lon_first - h.lon_step / 2],
      [MERCATOR_MAX_LAT, h.lon_first + (W - 0.5) * h.lon_step],
    ];
    overlayLayer = new CanvasOverlay(overlayCanvas, bounds, { opacity: OVERLAY_OPACITY, className: 'climate-overlay' });
  }
  if (!map.hasLayer(overlayLayer)) overlayLayer.addTo(map);
}

const LegendControl = L.Control.extend({
  options: { position: 'bottomleft' },
  onAdd() {
    const el = L.DomUtil.create('div', 'overlay-legend');
    L.DomEvent.disableClickPropagation(el);
    this._el = el;
    return el;
  },
});
const legendControl = new LegendControl().addTo(map);

function updateOverlayLegend(hoverText) {
  const el = legendControl._el;
  if (!climate || !overlayVariable) { el.style.display = 'none'; return; }
  const spec = OVERLAYS[overlayVariable];
  const first = spec.stops[0][0], last = spec.stops[spec.stops.length - 1][0];
  const gradient = spec.stops
    .map(([v, c]) => `rgb(${c.join(',')}) ${(((v - first) / (last - first)) * 100).toFixed(1)}%`)
    .join(', ');
  el.style.display = '';
  el.innerHTML = `<div class="overlay-legend-title">${spec.label} (${spec.unit}) · ${weekLabel(selectedWeek)}</div>`
    + `<div class="overlay-legend-bar" style="background:linear-gradient(to right, ${gradient})"></div>`
    + `<div class="overlay-legend-scale"><span>${first}</span><span>${last}+</span></div>`
    + `<div class="overlay-legend-hover">${hoverText || 'Hover the map for values'}</div>`;
}

map.on('mousemove', (e) => {
  if (!climate || !overlayVariable) return;
  const { row, col } = cellRowCol(e.latlng.lat, e.latlng.lng);
  const index = climate.cellIndex[row * climate.nlon + col];
  const spec = OVERLAYS[overlayVariable];
  const hover = legendControl._el.querySelector('.overlay-legend-hover');
  if (!hover) return;
  if (index < 0) { hover.textContent = 'Sea: no data'; return; }
  const v = DECODERS[overlayVariable](climate.codes[overlayVariable][(selectedWeek - 1) * climate.nland + index]);
  hover.textContent = `${v.toFixed(spec.digits)} ${spec.unit}`;
});

// ---- LEGEND ----

function updateLegend() {
  const el = document.getElementById('marker-legend');
  el.innerHTML = '';
  for (const m of markers) {
    const item = document.createElement('div');
    item.className = 'legend-item';

    const swatch = document.createElement('span');
    swatch.className = 'legend-swatch';
    swatch.style.background = m.color;
    item.appendChild(swatch);

    const label = document.createElement('span');
    label.textContent = `${m.lat.toFixed(2)}, ${m.lon.toFixed(2)}`;
    item.appendChild(label);

    if (m.status !== 'ready') {
      const statusSpan = document.createElement('span');
      statusSpan.className = 'legend-status';
      statusSpan.textContent = m.status === 'waiting' ? '(waiting for data)' : '(error)';
      item.appendChild(statusSpan);
    }

    const removeBtn = document.createElement('span');
    removeBtn.className = 'legend-remove';
    removeBtn.textContent = '×';
    removeBtn.title = 'Remove this location';
    removeBtn.addEventListener('click', () => removeMarker(m));
    item.appendChild(removeBtn);

    el.appendChild(item);
  }
}

// ---- CHARTS ----

function buildTrace(marker, xs, values) {
  return {
    type: 'scatter',
    x: xs, y: values,
    mode: 'lines',
    line: { color: marker.color, width: 2 },
    name: `${marker.lat.toFixed(2)}, ${marker.lon.toFixed(2)}`,
  };
}

function chartLayout(spec) {
  return {
    margin: { l: 50, r: 10, t: 10, b: 30 },
    xaxis: {
      tickmode: 'array',
      tickvals: MONTH_TICK_VALUES,
      ticktext: MONTH_LABELS,
      range: [0.5, WEEKS + 0.5],
    },
    yaxis: { title: spec.yTitle },
    hovermode: 'x unified',
    showlegend: false,
    shapes: [{
      type: 'line', x0: selectedWeek, x1: selectedWeek, yref: 'paper', y0: 0, y1: 1,
      line: { color: '#888', width: 1, dash: 'dot' },
    }],
  };
}

function initCharts() {
  for (const spec of CHART_SPECS) {
    Plotly.newPlot(spec.id, [], chartLayout(spec), { responsive: true, displayModeBar: false });
    // Clicking a chart picks that week for the map overlay.
    document.getElementById(spec.id).on('plotly_click', (ev) => {
      if (ev.points && ev.points.length) setWeek(Math.round(ev.points[0].x));
    });
  }
}

function renderAllCharts() {
  const readyMarkers = markers.filter((m) => m.status === 'ready');
  const xs = Array.from({ length: WEEKS }, (_, i) => i + 1);

  for (const spec of CHART_SPECS) {
    const traces = readyMarkers.map((m) => buildTrace(m, xs, m.weeklyStats[spec.variable]));
    Plotly.react(spec.id, traces, chartLayout(spec), { responsive: true, displayModeBar: false });
  }
}

// ---- CONTROLS ----

const weekInput = document.getElementById('week-input');
const weekLabelEl = document.getElementById('week-label');
const overlaySelect = document.getElementById('overlay-select');

function setWeek(week) {
  selectedWeek = Math.max(1, Math.min(WEEKS, week));
  weekInput.value = String(selectedWeek);
  weekLabelEl.textContent = weekLabel(selectedWeek);
  renderOverlay();
  for (const spec of CHART_SPECS) Plotly.relayout(spec.id, { shapes: chartLayout(spec).shapes });
}

weekInput.addEventListener('input', () => setWeek(parseInt(weekInput.value, 10)));
overlaySelect.addEventListener('change', () => {
  overlayVariable = overlaySelect.value;
  renderOverlay();
});

// ---- BOOTSTRAP ----

initCharts();
overlaySelect.value = overlayVariable;
setWeek(selectedWeek);
initClimateData();

let resizeDebounceTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeDebounceTimer);
  resizeDebounceTimer = setTimeout(() => map.invalidateSize(), 150);
});
