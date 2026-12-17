'use strict';

// ---- CONSTANTS ----

const APP_VERSION = (document.querySelector('meta[name="app-version"]') || {}).content || 'dev';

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
const PLOTLY_CONFIG = { responsive: true, displayModeBar: false, scrollZoom: false, doubleClick: false };

// Data files are downloaded once and kept in IndexedDB. The manifest lists them with
// size and SHA-256; formats are documented in data/README.md.
const MANIFEST_URL = 'data/climate-manifest.json';
const DATA_DIR = 'data/';
const IDB_NAME = 'reisewetter';
const IDB_STORE = 'files';

// How each stored byte turns back into a value (must match tools/climate-data/pack.py).
const DECODERS = {
  tmax: (b) => b * 0.5 - 70,
  tmin: (b) => b * 0.5 - 70,
  rain_mm: (b) => (b / 9) * (b / 9),
  rain_days: (b) => b / 36,
};

// Colour scales, evenly spaced colour stops from low to high.
const PALETTES = {
  turbo: {
    label: 'Turbo',
    colors: ['#30123b', '#4145ab', '#4675ed', '#39a2fc', '#1bcfd4', '#24eca6', '#61fc6c', '#a4fc3b',
      '#d1e835', '#f3c63a', '#fe9b2d', '#f36315', '#d93806', '#b11901', '#7a0403'],
  },
  spectral: {
    label: 'Spectral',
    colors: ['#5e4fa2', '#3288bd', '#66c2a5', '#abdda4', '#e6f598', '#ffffbf', '#fee08b', '#fdae61',
      '#f46d43', '#d53e4f', '#9e0142'],
  },
  classic: {
    label: 'Blue – red',
    colors: ['#313695', '#4575b4', '#74add1', '#abd9e9', '#e0f3f8', '#ffffbf', '#fee090', '#fdae61',
      '#f46d43', '#d73027', '#a50026'],
  },
  viridis: {
    label: 'Viridis',
    colors: ['#440154', '#482878', '#3e4989', '#31688e', '#26828e', '#1f9e89', '#35b779', '#6ece58',
      '#b5de2b', '#fde725'],
  },
  ylgnbu: {
    label: 'Yellow – blue',
    colors: ['#ffffd9', '#edf8b1', '#c7e9b4', '#7fcdbb', '#41b6c4', '#1d91c0', '#225ea8', '#253494', '#081d58'],
  },
  blues: {
    label: 'Blues',
    colors: ['#f7fbff', '#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#08519c', '#08306b'],
  },
};

const TEMP_PRESETS = [
  { label: '−10 to 30', min: -10, max: 30 },
  { label: '0 to 45 (warm)', min: 0, max: 45 },
  { label: '−30 to 15 (cold)', min: -30, max: 15 },
  { label: '−40 to 45 (world)', min: -40, max: 45 },
];
const OVERLAYS = {
  tmax: {
    label: 'Max temperature', unit: '°C', digits: 1,
    defaults: { palette: 'turbo', min: -10, max: 30, reverse: false }, presets: TEMP_PRESETS,
  },
  tmin: {
    label: 'Min temperature', unit: '°C', digits: 1,
    defaults: { palette: 'turbo', min: -10, max: 30, reverse: false }, presets: TEMP_PRESETS,
  },
  rain_mm: {
    label: 'Rain per week', unit: 'mm', digits: 0, sqrt: true, // square-root scale: detail in the low range
    defaults: { palette: 'ylgnbu', min: 0, max: 100, reverse: false },
    presets: [{ label: '0 to 30', min: 0, max: 30 }, { label: '0 to 100', min: 0, max: 100 }, { label: '0 to 250', min: 0, max: 250 }],
  },
  rain_days: {
    label: 'Rain days per week', unit: 'days', digits: 1,
    defaults: { palette: 'ylgnbu', min: 0, max: 7, reverse: false },
    presets: [{ label: '0 to 7', min: 0, max: 7 }, { label: '0 to 3', min: 0, max: 3 }, { label: '2 to 7', min: 2, max: 7 }],
  },
};
const COLOR_SETTINGS_KEY = 'reisewetter.colors.v1';
const OVERLAY_OPACITY = 0.65;
const MERCATOR_MAX_LAT = 85.0511287798;

// ---- STATE ----

let markers = [];
let colorIndex = 0;
let climate = null;          // decoded climate dataset, see parseClimate()
let places = null;           // decoded place list, see parsePlaces()
let selectedWeek = currentWeek();
let overlayVariable = 'tmax'; // '' = off
let colorSettings = loadColorSettings();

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
  return `Week ${week} · ${fmt(start)} – ${fmt(end)}`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---- MAP ----

const map = L.map('map').setView([20, 10], 2);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 18,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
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
  const title = L.DomUtil.create('div', 'popup-title', container);
  const coords = L.DomUtil.create('div', 'popup-coords', container);
  const status = L.DomUtil.create('div', 'popup-status', container);
  const removeBtn = L.DomUtil.create('button', 'popup-remove', container);
  removeBtn.type = 'button';
  removeBtn.textContent = '× Remove';
  removeBtn.addEventListener('click', () => removeMarker(marker));

  marker._popupEls = { title, coords, status };
  refreshPopupContent(marker);
  return container;
}

function refreshPopupContent(marker) {
  const els = marker._popupEls;
  if (!els) return;
  els.title.textContent = markerLabel(marker);
  els.coords.textContent = `${marker.lat.toFixed(4)}, ${marker.lon.toFixed(4)}`;
  els.status.classList.toggle('error', marker.status === 'error');
  if (marker.status === 'waiting') {
    els.status.textContent = 'Waiting for climate data…';
  } else if (marker.status === 'error') {
    els.status.textContent = 'Error: ' + marker.errorMessage;
  } else if (marker.cell && marker.cell.snapped) {
    els.status.textContent = `Using nearest land cell (${marker.cell.lat.toFixed(2)}, ${marker.cell.lon.toFixed(2)})`;
  } else {
    els.status.textContent = '';
  }
}

function markerLabel(marker) {
  return marker.place ? marker.place.label : `${marker.lat.toFixed(2)}, ${marker.lon.toFixed(2)}`;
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
    place: null,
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

// Fills in a marker's name and weekly series from the local datasets.
function loadMarkerData(marker) {
  marker.place = places ? nearestPlace(marker.lat, marker.lon) : null;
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

// ---- INDEXEDDB ----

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

// ---- DOWNLOAD HELPERS ----

async function fetchManifest() {
  const res = await fetch(MANIFEST_URL, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Manifest HTTP ${res.status}`);
  const m = await res.json();
  if (!m.files) throw new Error('Unexpected manifest format');
  return m;
}

async function downloadWithProgress(url, onBytes) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    onBytes(buf.length);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onBytes(value.length);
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

// Files are stored gzipped; a server could also have decompressed one already in transit.
async function gunzip(bytes) {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unpack the data (no DecompressionStream)');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

// ---- CLIMATE DATA ----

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

// ---- PLACE NAMES ----

const regionNames = (typeof Intl !== 'undefined' && Intl.DisplayNames)
  ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;

function countryName(code) {
  try {
    return (regionNames && regionNames.of(code)) || code;
  } catch (err) {
    return code;
  }
}

// TSV lines: name, country code, lat, lon, population. Indexed in 1° buckets for lookups.
function parsePlaces(buf) {
  const lines = new TextDecoder().decode(buf).split('\n');
  const names = [], countries = [], lat = [], lon = [], pop = [];
  const buckets = new Map();
  for (const line of lines) {
    if (!line) continue;
    const f = line.split('\t');
    const i = names.length;
    names.push(f[0]);
    countries.push(f[1]);
    lat.push(+f[2]);
    lon.push(+f[3]);
    pop.push(+f[4]);
    const key = Math.floor(+f[2]) * 1000 + Math.floor(+f[3]);
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = []));
    b.push(i);
  }
  return { names, countries, lat, lon, pop, buckets };
}

// Picks a name for a clicked point: the place that best balances size and distance, so a
// click in a suburb says "Berlin" rather than the suburb, but a remote town still gets its own name.
function nearestPlace(lat, lng) {
  const lon = ((((lng + 180) % 360) + 360) % 360) - 180;
  const coslat = Math.cos((lat * Math.PI) / 180);
  let best = null, nearest = null;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      let bx = Math.floor(lon) + dx;
      if (bx < -180) bx += 360;
      if (bx >= 180) bx -= 360;
      const bucket = places.buckets.get((Math.floor(lat) + dy) * 1000 + bx);
      if (!bucket) continue;
      for (const i of bucket) {
        let dLon = Math.abs(places.lon[i] - lon);
        if (dLon > 180) dLon = 360 - dLon;
        const km = 111.2 * Math.hypot(places.lat[i] - lat, dLon * coslat);
        if (!nearest || km < nearest.km) nearest = { i, km };
        if (km <= 30) {
          const score = Math.log10(places.pop[i]) - km / 8;
          if (!best || score > best.score) best = { i, km, score };
        }
      }
    }
  }
  const pick = best || (nearest && nearest.km <= 150 ? nearest : null);
  if (!pick) return null;
  const name = `${places.names[pick.i]}, ${countryName(places.countries[pick.i])}`;
  return { label: pick.km > 12 ? `near ${name}` : name, km: pick.km };
}

// ---- DATA LOADING ----

const PARSERS = { climate: parseClimate, places: parsePlaces };

function applyDataset(key, data) {
  if (key === 'climate') climate = data;
  if (key === 'places') places = data;
}

function onDataChanged() {
  for (const m of markers) loadMarkerData(m);
  renderAllCharts();
  renderOverlay();
  updateDataLabel();
}

const DataControl = L.Control.extend({
  options: { position: 'topright' },
  onAdd() {
    const el = L.DomUtil.create('div', 'data-control');
    L.DomEvent.disableClickPropagation(el);
    // Buttons replace the control's content on click; once removed from the DOM, Leaflet can
    // no longer tell the click came from a control, so stop it from reaching the map here.
    L.DomEvent.on(el, 'click', L.DomEvent.stopPropagation);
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
  return bytes >= 1e7 ? `${(bytes / 1e6).toFixed(0)} MB` : `${(bytes / 1e6).toFixed(1)} MB`;
}

function showDownloadPrompt(manifest, keys, isUpdate) {
  const bytes = keys.reduce((s, k) => s + manifest.files[k].bytes, 0);
  const el = dataControl.show(
    `<div class="data-title">${isUpdate ? 'Data update available' : 'Climate data needed'}</div>`
    + `<div class="data-text">${isUpdate ? 'New or updated data is available' : 'Charts and the map use a dataset stored in your browser'}:`
    + ` one-time download of ${formatMB(bytes)}.</div>`
    + `<button type="button" class="data-button">${isUpdate ? 'Update' : 'Download climate data'}</button>`
    + (isUpdate ? ' <button type="button" class="data-button secondary">Later</button>' : ''),
  );
  el.querySelector('.data-button').addEventListener('click', () => downloadFiles(manifest, keys));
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
    '<div class="data-title error">Data unavailable</div><div class="data-text"></div>'
    + (retry ? '<button type="button" class="data-button">Try again</button>' : ''),
  );
  el.querySelector('.data-text').textContent = message;
  if (retry) el.querySelector('.data-button').addEventListener('click', retry);
}

async function downloadFiles(manifest, keys) {
  const total = keys.reduce((s, k) => s + manifest.files[k].bytes, 0);
  let received = 0;
  try {
    showDataStatus('Downloading… 0%', 0);
    for (const key of keys) {
      const info = manifest.files[key];
      const gz = await downloadWithProgress(DATA_DIR + info.file, (n) => {
        received += n;
        const p = Math.min(1, received / total);
        showDataStatus(`Downloading… ${Math.round(p * 100)}%`, p);
      });
      const hash = await sha256Hex(gz);
      if (hash && hash !== info.sha256) throw new Error('A downloaded file is damaged, please try again');
      applyDataset(key, PARSERS[key](await gunzip(gz)));
      try {
        await idbPut(key, { version: manifest.version, file: info.file, sha256: info.sha256, bytes: gz.buffer });
      } catch (err) {
        console.warn('Could not store data in the browser:', err);
      }
    }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    dataControl.show('');
    onDataChanged();
  } catch (err) {
    showDataError(err.message || String(err), () => downloadFiles(manifest, keys));
  }
}

const storedSha = {};

async function initData() {
  let loadedAny = false;
  for (const key of Object.keys(PARSERS)) {
    let stored = null;
    try {
      stored = await idbGet(key);
    } catch (err) {
      console.warn('IndexedDB unavailable:', err);
    }
    if (!stored) continue;
    try {
      if (key === 'climate') showDataStatus('Loading stored climate data…');
      applyDataset(key, PARSERS[key](await gunzip(new Uint8Array(stored.bytes))));
      storedSha[key] = stored.sha256;
      loadedAny = true;
    } catch (err) {
      console.warn(`Stored ${key} data unusable:`, err);
    }
  }
  dataControl.show('');
  if (loadedAny) onDataChanged();

  let manifest;
  try {
    manifest = await fetchManifest();
  } catch (err) {
    if (!climate) showDataError('Could not reach the data manifest. ' + (err.message || ''), initData);
    return; // offline with stored data: keep using it
  }
  const missing = Object.keys(PARSERS).filter((k) => manifest.files[k] && storedSha[k] !== manifest.files[k].sha256);
  if (missing.length) showDownloadPrompt(manifest, missing, !!climate);
}

// ---- COLOUR SCALES ----

function loadColorSettings() {
  try {
    return JSON.parse(localStorage.getItem(COLOR_SETTINGS_KEY)) || {};
  } catch (err) {
    return {};
  }
}

function settingsFor(variable) {
  const s = Object.assign({}, OVERLAYS[variable].defaults, colorSettings[variable] || {});
  if (!PALETTES[s.palette]) s.palette = OVERLAYS[variable].defaults.palette;
  return s;
}

function saveSettings(variable, patch) {
  colorSettings[variable] = Object.assign(settingsFor(variable), patch);
  try {
    localStorage.setItem(COLOR_SETTINGS_KEY, JSON.stringify(colorSettings));
  } catch (err) { /* private mode: keep for this session only */ }
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Position 0..1 of a value on the variable's scale (clamped to the chosen range).
function scalePosition(variable, s, v) {
  const f = OVERLAYS[variable].sqrt ? (x) => Math.sqrt(Math.max(0, x)) : (x) => x;
  const lo = f(s.min), hi = f(s.max);
  const t = hi === lo ? 0 : (f(v) - lo) / (hi - lo);
  return Math.max(0, Math.min(1, t));
}

function paletteColor(palette, reverse, t) {
  const cols = PALETTES[palette].colors;
  const x = (reverse ? 1 - t : t) * (cols.length - 1);
  const i = Math.min(cols.length - 2, Math.floor(x));
  const a = hexToRgb(cols[i]), b = hexToRgb(cols[i + 1]), f = x - i;
  return [0, 1, 2].map((k) => Math.round(a[k] + f * (b[k] - a[k])));
}

function paletteGradient(palette, reverse) {
  const cols = PALETTES[palette].colors.slice();
  if (reverse) cols.reverse();
  return `linear-gradient(to right, ${cols.join(', ')})`;
}

// Inverse of scalePosition, for legend tick labels.
function valueAtPosition(variable, s, t) {
  if (!OVERLAYS[variable].sqrt) return s.min + t * (s.max - s.min);
  const lo = Math.sqrt(Math.max(0, s.min)), hi = Math.sqrt(Math.max(0, s.max));
  const r = lo + t * (hi - lo);
  return r * r;
}

function formatTick(v) {
  const r = Math.abs(v) >= 10 ? Math.round(v) : Math.round(v * 10) / 10;
  return String(r).replace('-', '−');
}

const lutCache = {};

function lutFor(variable) {
  const s = settingsFor(variable);
  const key = [variable, s.palette, s.reverse, s.min, s.max].join('|');
  if (lutCache[key]) return lutCache[key];
  const dec = DECODERS[variable];
  const bytes = new Uint8ClampedArray(256 * 4);
  for (let b = 0; b < 256; b++) {
    const rgb = paletteColor(s.palette, s.reverse, scalePosition(variable, s, dec(b)));
    bytes.set([rgb[0], rgb[1], rgb[2], 255], b * 4);
  }
  return (lutCache[key] = new Uint32Array(bytes.buffer)); // platform byte order, matches ImageData's Uint32 view
}

// ---- MAP OVERLAY ----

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
  const lut = lutFor(overlayVariable);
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

// ---- OVERLAY LEGEND (click to change colours) ----

const LegendControl = L.Control.extend({
  options: { position: 'bottomleft' },
  onAdd() {
    const el = L.DomUtil.create('div', 'overlay-legend');
    el.title = 'Change colours and range';
    L.DomEvent.disableClickPropagation(el);
    L.DomEvent.on(el, 'click', (e) => { L.DomEvent.stopPropagation(e); openPaletteDialog(); });
    this._el = el;
    return el;
  },
});
const legendControl = new LegendControl().addTo(map);

function updateOverlayLegend() {
  const el = legendControl._el;
  if (!climate || !overlayVariable) { el.style.display = 'none'; return; }
  const spec = OVERLAYS[overlayVariable], s = settingsFor(overlayVariable);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => formatTick(valueAtPosition(overlayVariable, s, t)));
  ticks[0] = (s.min > 0 || overlayVariable.startsWith('t') ? '≤' : '') + ticks[0];
  ticks[4] = '≥' + ticks[4];
  el.style.display = '';
  el.innerHTML = `<div class="overlay-legend-title"><span>${spec.label} (${spec.unit})</span><span class="overlay-legend-edit">✎</span></div>`
    + `<div class="overlay-legend-bar" style="background:${paletteGradient(s.palette, s.reverse)}"></div>`
    + `<div class="overlay-legend-scale">${ticks.map((t) => `<span>${t}</span>`).join('')}</div>`
    + '<div class="overlay-legend-hover"></div>';
}

map.on('mousemove', (e) => {
  if (!climate || !overlayVariable) return;
  const hover = legendControl._el.querySelector('.overlay-legend-hover');
  if (!hover) return;
  const { row, col } = cellRowCol(e.latlng.lat, e.latlng.lng);
  const index = climate.cellIndex[row * climate.nlon + col];
  const spec = OVERLAYS[overlayVariable];
  if (index < 0) { hover.textContent = 'Sea: no data'; return; }
  const v = DECODERS[overlayVariable](climate.codes[overlayVariable][(selectedWeek - 1) * climate.nland + index]);
  hover.textContent = `Under cursor: ${v.toFixed(spec.digits)} ${spec.unit}`;
});
map.on('mouseout', () => {
  const hover = legendControl._el.querySelector('.overlay-legend-hover');
  if (hover) hover.textContent = '';
});

const paletteDialog = document.getElementById('palette-dialog');

function openPaletteDialog() {
  if (!overlayVariable) return;
  renderPaletteDialog();
  paletteDialog.hidden = false;
}

function closePaletteDialog() {
  paletteDialog.hidden = true;
}

function renderPaletteDialog() {
  const v = overlayVariable, spec = OVERLAYS[v], s = settingsFor(v);
  document.getElementById('palette-dialog-title').textContent = `Colours: ${spec.label}`;
  const opts = document.getElementById('palette-options');
  opts.innerHTML = Object.entries(PALETTES).map(([key, p]) => `<button type="button" class="palette-option${key === s.palette ? ' selected' : ''}" data-palette="${key}">`
    + `<span class="palette-swatch" style="background:${paletteGradient(key, s.reverse)}"></span><span>${escapeHtml(p.label)}</span></button>`).join('');
  document.getElementById('palette-reverse').checked = !!s.reverse;
  document.getElementById('range-min').value = s.min;
  document.getElementById('range-max').value = s.max;
  document.getElementById('range-unit').textContent = spec.unit;
  document.getElementById('range-presets').innerHTML = spec.presets.map((p, i) => {
    const active = p.min === s.min && p.max === s.max;
    return `<button type="button" class="range-preset${active ? ' selected' : ''}" data-preset="${i}">${escapeHtml(p.label)}</button>`;
  }).join('');
}

function applyColorChange(patch) {
  saveSettings(overlayVariable, patch);
  renderPaletteDialog();
  renderOverlay();
}

paletteDialog.addEventListener('click', (e) => {
  if (e.target === paletteDialog || e.target.closest('.dialog-close') || e.target.closest('.dialog-done')) {
    closePaletteDialog();
    return;
  }
  const option = e.target.closest('.palette-option');
  if (option) applyColorChange({ palette: option.dataset.palette });
  const preset = e.target.closest('.range-preset');
  if (preset) {
    const p = OVERLAYS[overlayVariable].presets[+preset.dataset.preset];
    applyColorChange({ min: p.min, max: p.max });
  }
  if (e.target.closest('#palette-reset')) {
    delete colorSettings[overlayVariable];
    applyColorChange({});
  }
});
document.getElementById('palette-reverse').addEventListener('change', (e) => applyColorChange({ reverse: e.target.checked }));
for (const id of ['range-min', 'range-max']) {
  document.getElementById(id).addEventListener('change', () => {
    const min = parseFloat(document.getElementById('range-min').value);
    const max = parseFloat(document.getElementById('range-max').value);
    if (Number.isFinite(min) && Number.isFinite(max) && max > min) applyColorChange({ min, max });
    else renderPaletteDialog(); // invalid: show the current values again
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !paletteDialog.hidden) closePaletteDialog();
});

// ---- MARKER LEGEND ----

function updateLegend() {
  const el = document.getElementById('marker-legend');
  el.innerHTML = '';
  for (const m of markers) {
    const item = document.createElement('div');
    item.className = 'legend-item';
    item.title = `${m.lat.toFixed(4)}, ${m.lon.toFixed(4)}`;

    const swatch = document.createElement('span');
    swatch.className = 'legend-swatch';
    swatch.style.background = m.color;
    item.appendChild(swatch);

    const label = document.createElement('span');
    label.textContent = markerLabel(m);
    item.appendChild(label);

    if (m.status !== 'ready') {
      const statusSpan = document.createElement('span');
      statusSpan.className = 'legend-status';
      statusSpan.textContent = m.status === 'waiting' ? '(waiting for data)' : '(no data)';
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
  el.hidden = markers.length === 0;
}

// ---- CHARTS ----

function buildTrace(marker, xs, values) {
  return {
    type: 'scatter',
    x: xs, y: values,
    mode: 'lines',
    line: { color: marker.color, width: 2 },
    name: markerLabel(marker),
  };
}

function chartLayout(spec) {
  return {
    margin: { l: 50, r: 10, t: 10, b: 30 },
    dragmode: false,
    xaxis: {
      tickmode: 'array',
      tickvals: MONTH_TICK_VALUES,
      ticktext: MONTH_LABELS,
      range: [0.5, WEEKS + 0.5],
      fixedrange: true,
      tickangle: 0, // keep month names horizontal on narrow screens
      tickfont: { size: window.innerWidth < 500 ? 9 : 12 },
    },
    yaxis: { title: spec.yTitle, fixedrange: true },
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
    Plotly.newPlot(spec.id, [], chartLayout(spec), PLOTLY_CONFIG);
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
    Plotly.react(spec.id, traces, chartLayout(spec), PLOTLY_CONFIG);
  }
}

// ---- CONTROLS ----

const weekInput = document.getElementById('week-input');
const weekLabelEl = document.getElementById('week-label');
const overlaySelect = document.getElementById('overlay-select');

function setWeek(week) {
  selectedWeek = Math.max(1, Math.min(WEEKS, week));
  weekInput.value = String(selectedWeek);
  weekLabelEl.textContent = weekLabel(selectedWeek) + (selectedWeek === currentWeek() ? ' (this week)' : '');
  renderOverlay();
  for (const spec of CHART_SPECS) Plotly.relayout(spec.id, { shapes: chartLayout(spec).shapes });
}

weekInput.addEventListener('input', () => setWeek(parseInt(weekInput.value, 10)));
document.getElementById('current-week-btn').addEventListener('click', () => setWeek(currentWeek()));
overlaySelect.addEventListener('change', () => {
  overlayVariable = overlaySelect.value;
  renderOverlay();
});

// ---- FOOTER: VERSION AND HARD RELOAD ----

function updateDataLabel() {
  const parts = [];
  if (climate) parts.push(`climate data ${climate.header.period || ''} stored`);
  if (places) parts.push(`${places.names.length.toLocaleString('en')} places`);
  document.getElementById('data-label').textContent = parts.length ? '· ' + parts.join(', ') : '· no data stored yet';
}

// Re-fetches the page and its scripts past the browser cache, then reloads. Stored data stays.
async function hardReload() {
  const btn = document.getElementById('hard-reload-btn');
  btn.disabled = true;
  btn.textContent = 'Reloading…';
  const urls = [location.pathname, 'app.js', 'style.css', 'app.js?v=' + APP_VERSION, 'style.css?v=' + APP_VERSION, MANIFEST_URL];
  await Promise.all(urls.map((u) => fetch(u, { cache: 'reload' }).catch(() => null)));
  location.reload();
}

document.getElementById('version-label').textContent = `Reisewetter v${APP_VERSION}`;
document.getElementById('hard-reload-btn').addEventListener('click', hardReload);

// ---- BOOTSTRAP ----

initCharts();
overlaySelect.value = overlayVariable;
setWeek(selectedWeek);
updateLegend();
updateDataLabel();
initData();

let resizeDebounceTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeDebounceTimer);
  resizeDebounceTimer = setTimeout(() => map.invalidateSize(), 150);
});
