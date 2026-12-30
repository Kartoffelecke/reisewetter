'use strict';

// ---- CONSTANTS ----

const APP_VERSION = (document.querySelector('meta[name="app-version"]') || {}).content || 'dev';

const COLOR_PALETTE = [
  '#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f',
  '#edc949', '#af7aa1', '#ff9da7', '#9c755f', '#bab0ab',
];

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];


const WEEKS = 52;

const CHART_SPECS = [
  // The average as a line, in a band from the daily low to the daily high.
  { id: 'chart-temp', variable: 'tmean', band: ['tmin', 'tmax'], yTitle: '°C' },
  { id: 'chart-raindays', variable: 'rain_days', yTitle: 'days' },
  { id: 'chart-rainmm', variable: 'rain_mm', yTitle: 'mm' },
];
const TEMP_VARIABLES = ['tmax', 'tmin', 'tmean'];
const PLOTLY_CONFIG = { responsive: true, displayModeBar: false, scrollZoom: false, doubleClick: false, showTips: false };
// The charts use a date axis: the 52 climate weeks sit at their centre days in the current year, and
// the first EXT_WEEKS weeks repeat after New Year (faded), so a zoom or forecast can run Dec -> Jan.
const REF_YEAR = new Date().getFullYear();
const EXT_WEEKS = 9;
const DEFAULT_X_RANGE = [`${REF_YEAR}-01-01`, `${REF_YEAR + 1}-02-15`];

function isoDate(year, month0, day) {
  return new Date(Date.UTC(year, month0, day)).toISOString().slice(0, 10);
}

// Chart x value (date string at midday) of a climate week's centre day; yearOffset 1 = next year.
function weekCenter(week, yearOffset = 0) {
  return `${isoDate(REF_YEAR + yearOffset, 0, (week - 1) * 7 + 4)} 12:00`;
}

// Climate week (1-52) of a chart x value or ISO date.
function weekOfDate(value) {
  const [y, m, d] = String(value).slice(0, 10).split('-').map(Number);
  const doy = (Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86400000 + 1;
  return Math.min(51, Math.floor((doy - 1) / 7)) + 1;
}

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
  tmean: (b) => b * 0.5 - 70,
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
  // Diverging scales with a neutral middle, for differences to the reference place.
  rdbu: {
    label: 'Blue – white – red',
    colors: ['#053061', '#2166ac', '#4393c3', '#92c5de', '#d1e5f0', '#f7f7f7', '#fddbc7', '#f4a582',
      '#d6604d', '#b2182b', '#67001f'],
  },
  brbg: {
    label: 'Brown – white – teal',
    colors: ['#543005', '#8c510a', '#bf812d', '#dfc27d', '#f6e8c3', '#f5f5f5', '#c7eae5', '#80cdc1',
      '#35978f', '#01665e', '#003c30'],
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
// Differences to the reference place: the same variables, with their own diverging colour settings.
const symmetric = (...widths) => widths.map((w) => ({ label: `±${w}`, min: -w, max: w }));
const REL_TEMP_PRESETS = symmetric(5, 10, 15, 25);
Object.assign(OVERLAYS, {
  tmax_rel: {
    base: 'tmax', label: 'Max temperature', unit: '°C', digits: 1,
    defaults: { palette: 'rdbu', min: -15, max: 15, reverse: false }, presets: REL_TEMP_PRESETS,
  },
  tmin_rel: {
    base: 'tmin', label: 'Min temperature', unit: '°C', digits: 1,
    defaults: { palette: 'rdbu', min: -15, max: 15, reverse: false }, presets: REL_TEMP_PRESETS,
  },
  rain_mm_rel: {
    base: 'rain_mm', label: 'Rain per week', unit: 'mm', digits: 0,
    defaults: { palette: 'brbg', min: -30, max: 30, reverse: false }, presets: symmetric(10, 30, 80),
  },
  rain_days_rel: {
    base: 'rain_days', label: 'Rain days per week', unit: 'days', digits: 1,
    defaults: { palette: 'brbg', min: -3, max: 3, reverse: false }, presets: symmetric(2, 4, 7),
  },
});
const COLOR_SETTINGS_KEY = 'reisewetter.colors.v1';
const RELATIVE_KEY = 'reisewetter.relative.v1';
const PINS_KEY = 'reisewetter.pins.v1';
const OVERLAY_OPACITY_KEY = 'reisewetter.overlayOpacity';
const DEFAULT_OPACITY = 0.65;
let overlayOpacity = (() => {
  try { const v = parseFloat(localStorage.getItem(OVERLAY_OPACITY_KEY)); return v >= 0.2 && v <= 1 ? v : DEFAULT_OPACITY; } catch (err) { return DEFAULT_OPACITY; }
})();
const phoneLayout = window.matchMedia('(max-width: 800px)'); // same limit as in style.css
const MERCATOR_MAX_LAT = 85.0511287798;

// ---- STATE ----

let markers = [];
let colorIndex = 0;
let climate = null;          // decoded climate dataset, see parseClimate()
let places = null;           // decoded place list, see parsePlaces()
let areas = null;            // countries, regions, islands ... for the search, see parseAreas()
let heights = null;          // ERA5 terrain height (m) per land cell, see parseHeights()
let selectedWeek = currentWeek();
let overlayVariable = 'tmax'; // '' = off
let colorSettings = loadColorSettings();
let referenceId = null;      // id of the reference marker, or null
// Map colours and charts relative to the reference place (both on unless turned off).
let relative = (() => {
  try { return Object.assign({ map: true, charts: true }, JSON.parse(localStorage.getItem(RELATIVE_KEY))); } catch (err) { return { map: true, charts: true }; }
})();

// The reference marker, if it has climate data.
function readyReference() {
  const ref = markers.find((m) => m.id === referenceId);
  return ref && ref.status === 'ready' ? ref : null;
}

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
// The only base map: contour lines and hill shading, to see altitude.
L.tileLayer('https://tile.opentopomap.org/{z}/{x}/{y}.png', {
  maxZoom: 17,
  className: 'basemap',
  attribution: 'Map data: &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, SRTM'
    + ' | Map style: &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)',
}).addTo(map);

// On narrow screens the map credits take one shortened line (so they don't cover the colour legend);
// a tap shows them in full, a tap on the map shortens them again.
(() => {
  const el = map.attributionControl.getContainer();
  el.addEventListener('click', (e) => {
    if (phoneLayout.matches && !el.classList.contains('expanded')) {
      e.preventDefault();
      e.stopPropagation();
      el.classList.add('expanded');
    }
  }, true);
  map.on('click movestart', () => el.classList.remove('expanded'));
})();

function buildIcon(marker) {
  return L.divIcon({
    className: '',
    html: `<div class="marker-pin status-${marker.status}${marker.id === referenceId ? ' is-ref' : ''}" style="background:${marker.color}">`
      + `${marker.id === referenceId ? '<span class="marker-star">★</span>' : ''}</div>`,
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
  const altitude = L.DomUtil.create('div', 'popup-altitude', container);
  const status = L.DomUtil.create('div', 'popup-status', container);
  const forecast = L.DomUtil.create('div', 'popup-forecast', container);
  const buttons = L.DomUtil.create('div', 'popup-buttons', container);
  const refBtn = L.DomUtil.create('button', 'popup-ref', buttons);
  refBtn.type = 'button';
  refBtn.addEventListener('click', () => setReference(marker.id === referenceId ? null : marker));
  const removeBtn = L.DomUtil.create('button', 'popup-remove', buttons);
  removeBtn.type = 'button';
  removeBtn.textContent = '× Remove';
  removeBtn.addEventListener('click', () => removeMarker(marker));

  marker._popupEls = { title, coords, altitude, status, forecast, refBtn };
  refreshPopupContent(marker);
  return container;
}

function refreshPopupContent(marker) {
  const els = marker._popupEls;
  if (!els) return;
  els.title.textContent = (marker.id === referenceId ? '★ ' : '') + markerLabel(marker);
  els.refBtn.textContent = marker.id === referenceId ? 'Unset reference' : '★ Set as reference';
  els.refBtn.classList.toggle('active', marker.id === referenceId);
  els.coords.textContent = `${marker.lat.toFixed(4)}, ${marker.lon.toFixed(4)}`;
  els.altitude.textContent = altitudeText(marker);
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
  els.forecast.textContent = forecastStatusText(marker);
  els.forecast.classList.toggle('error', !!(marker.forecast && marker.forecast.status === 'error'));
}

function markerLabel(marker) {
  return marker.place ? marker.place.label : `${marker.lat.toFixed(2)}, ${marker.lon.toFixed(2)}`;
}

// Short name for chart tooltips: just the place, without country.
function markerShortLabel(marker) {
  return marker.place ? marker.place.name : `${marker.lat.toFixed(1)}, ${marker.lon.toFixed(1)}`;
}

function updateMarkerVisual(marker) {
  marker.leafletMarker.setIcon(buildIcon(marker));
  refreshPopupContent(marker);
  updateLegend();
}

// ---- MARKER LIFECYCLE ----

let markerIdCounter = 0;

// pickedPlace: { name, label } of a place chosen in the search; otherwise the marker is named after its surroundings.
function createMarker(lat, lon, color = nextColor(), pickedPlace = null) {
  const marker = {
    id: 'm' + (markerIdCounter++),
    lat, lon,
    color,
    status: 'waiting',
    errorMessage: null,
    cell: null,
    place: null,
    pickedPlace,
    baseStats: null,             // climate of the grid cell
    weeklyStats: null,           // the same, temperatures adjusted to the marker's altitude
    heightShift: 0,
    altitude: null,
    forecast: null,
  };

  const leafletMarker = L.marker([lat, lon], { draggable: true, icon: buildIcon(marker) }).addTo(map);
  marker.leafletMarker = leafletMarker;
  leafletMarker.bindPopup(buildPopupContent(marker));

  leafletMarker.on('dragend', (e) => {
    const pos = e.target.getLatLng();
    marker.lat = pos.lat;
    marker.lon = pos.lng;
    marker.pickedPlace = null;
    savePins();
    loadMarkerData(marker);
    renderAllCharts();
  });

  if (!markers.length) referenceId = marker.id; // the first place is the reference until changed
  markers.push(marker);
  loadMarkerData(marker);
  renderAllCharts();
  return marker;
}

function removeMarker(marker) {
  map.removeLayer(marker.leafletMarker);
  markers = markers.filter((m) => m.id !== marker.id);
  if (marker.id === referenceId) {
    setReference(markers[0] || null); // hand the reference on to the oldest remaining place
    return;
  }
  savePins();
  updateLegend();
  renderAllCharts();
}

// Makes a marker the reference (null = none) and redraws everything that depends on it.
function setReference(marker) {
  const previous = markers.find((m) => m.id === referenceId);
  referenceId = marker ? marker.id : null;
  savePins();
  for (const m of [previous, marker]) {
    if (m && markers.includes(m)) updateMarkerVisual(m);
  }
  updateLegend();
  renderOverlay();
  renderAllCharts();
}

map.on('click', (e) => {
  createMarker(e.latlng.lat, e.latlng.lng);
  savePins();
});

// Remembers the pins (places, colours, which one is the reference) for the next visit. Everything else
// about a pin is looked up again when it is restored.
function savePins() {
  const pins = markers.map((m) => ({ lat: m.lat, lon: m.lon, color: m.color, place: m.pickedPlace || undefined }));
  const reference = markers.findIndex((m) => m.id === referenceId); // -1 = none
  try { localStorage.setItem(PINS_KEY, JSON.stringify({ pins, reference, colorIndex })); } catch (err) { /* ignore */ }
}

function restorePins() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(PINS_KEY)); } catch (err) { /* ignore unreadable pins */ }
  if (!saved || !Array.isArray(saved.pins)) return;
  const restored = saved.pins.map((p) => {
    if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) return null;
    const pos = L.latLng(p.lat, p.lon).wrap(); // the map opens on the main world copy
    const named = p.place && typeof p.place.name === 'string' && typeof p.place.label === 'string';
    return createMarker(pos.lat, pos.lng, COLOR_PALETTE.includes(p.color) ? p.color : undefined,
      named ? { name: p.place.name, label: p.place.label } : null);
  });
  if (Number.isInteger(saved.colorIndex) && saved.colorIndex >= 0) colorIndex = saved.colorIndex;
  // createMarker made the first pin the reference
  const reference = restored[saved.reference] || null;
  if (restored.some(Boolean) && (reference ? reference.id : null) !== referenceId) setReference(reference);
}

// Fills in a marker's name and weekly series from the local datasets.
function loadMarkerData(marker) {
  marker.place = marker.pickedPlace || (places ? nearestPlace(marker.lat, marker.lon) : null);
  if (!climate) {
    marker.status = 'waiting';
  } else {
    const cell = findCell(marker.lat, marker.lon, 4);
    if (!cell) {
      marker.status = 'error';
      marker.errorMessage = 'No land within ~100 km (open sea is not covered)';
      marker.cell = null;
      marker.baseStats = null;
      marker.weeklyStats = null;
    } else {
      marker.status = 'ready';
      marker.errorMessage = null;
      marker.cell = cell;
      marker.baseStats = {};
      for (const v of Object.keys(DECODERS)) marker.baseStats[v] = seriesAt(v, cell.index);
      applyHeightCorrection(marker);
    }
  }
  updateMarkerVisual(marker);
  requestElevation(marker);
  requestForecast(marker);
  if (marker.id === referenceId) renderOverlay();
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
  if (variable === 'tmean' && !climate.codes.tmean) {
    // Data stored before v2.10.0 has no average: use the middle of low and high until it is updated.
    const lo = seriesAt('tmin', index);
    return seriesAt('tmax', index).map((hi, w) => (hi + lo[w]) / 2);
  }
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

// TSV lines: name, country code, lat, lon, population, region, other names. Indexed in 1° buckets for lookups.
function parsePlaces(buf) {
  const lines = new TextDecoder().decode(buf).split('\n');
  const names = [], countries = [], lat = [], lon = [], pop = [], regions = [], others = [];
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
    regions.push(f[5] || '');
    others.push(f[6] || '');
    const key = Math.floor(+f[2]) * 1000 + Math.floor(+f[3]);
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = []));
    b.push(i);
  }
  return { names, countries, lat, lon, pop, regions, others, buckets };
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
  return { label: pick.km > 12 ? `near ${name}` : name, name: places.names[pick.i], km: pick.km };
}

// ---- ALTITUDE ----

// 'RWH1', uint32 nland, int16[nland]: mean terrain height of each land cell, in climate cell order.
function parseHeights(buf) {
  const dv = new DataView(buf);
  if (String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)) !== 'RWH1') {
    throw new Error('Unknown heights data format');
  }
  const n = dv.getUint32(4, true);
  if (buf.byteLength !== 8 + 2 * n) throw new Error('Heights data is corrupt (length)');
  return new Int16Array(buf.slice(8));
}

function cellHeight(cell) {
  return heights && climate && heights.length === climate.nland && cell ? heights[cell.index] : null;
}

// Temperature falls by about 6.5 °C per km of height; the station comparison (tools/validation)
// gave 6.4. A marker's temperatures are shifted from its grid cell's mean height to its own altitude.
const LAPSE_RATE = 0.0065;
const ELEVATION_URL = 'https://api.open-meteo.com/v1/elevation';
const ELEVATION_CACHE_KEY = 'reisewetter.elevation.v1';
const elevationCache = (() => {
  try { return JSON.parse(localStorage.getItem(ELEVATION_CACHE_KEY)) || {}; } catch (err) { return {}; }
})();
const elevationRequests = new Map();

// Altitude in metres of a point (Copernicus 90 m terrain model via Open-Meteo), cached for good.
function loadElevation(key) {
  if (key in elevationCache) return Promise.resolve(elevationCache[key]);
  if (elevationRequests.has(key)) return elevationRequests.get(key);
  const [lat, lon] = key.split(',');
  const promise = fetchJson(`${ELEVATION_URL}?latitude=${lat}&longitude=${lon}`)
    .then((data) => {
      const m = data.elevation && data.elevation[0];
      if (!Number.isFinite(m)) throw new Error('no altitude for this point');
      elevationCache[key] = m;
      const keys = Object.keys(elevationCache);
      if (keys.length > 500) delete elevationCache[keys[0]];
      try { localStorage.setItem(ELEVATION_CACHE_KEY, JSON.stringify(elevationCache)); } catch (err) { /* ignore */ }
      return m;
    })
    .finally(() => elevationRequests.delete(key));
  elevationRequests.set(key, promise);
  return promise;
}

// Shift the marker's temperatures from its cell's height to its own altitude (when both are known).
function applyHeightCorrection(marker) {
  if (!marker.baseStats) return;
  const cellH = cellHeight(marker.cell);
  const alt = marker.altitude && marker.altitude.status === 'ready' ? marker.altitude.m : null;
  marker.heightShift = cellH != null && alt != null ? LAPSE_RATE * (cellH - Math.max(0, alt)) : 0;
  marker.weeklyStats = Object.assign({}, marker.baseStats);
  for (const v of TEMP_VARIABLES) marker.weeklyStats[v] = marker.baseStats[v].map((x) => x + marker.heightShift);
}

function requestElevation(marker) {
  const key = forecastKey(marker.lat, marker.lon);
  if (marker.altitude && marker.altitude.key === key && marker.altitude.status !== 'error') return;
  marker.altitude = { key, status: 'loading' };
  loadElevation(key)
    .then((m) => { if (marker.altitude.key === key) marker.altitude = { key, status: 'ready', m }; })
    .catch((err) => { if (marker.altitude.key === key) marker.altitude = { key, status: 'error', error: err.message || String(err) }; })
    .finally(() => {
      if (marker.altitude.key !== key || !markers.includes(marker)) return;
      applyHeightCorrection(marker);
      refreshPopupContent(marker);
      renderAllCharts();
      if (marker.id === referenceId) renderOverlay();
    });
}

function altitudeText(marker) {
  const a = marker.altitude;
  if (!a || a.status === 'loading') return 'Altitude: loading…';
  if (a.status === 'error') return 'Altitude unknown: grid-cell temperatures shown';
  const cellH = cellHeight(marker.cell);
  let text = `Altitude ${Math.round(a.m)} m`;
  if (cellH != null && marker.status === 'ready') {
    const shift = marker.heightShift || 0;
    text += ` · grid cell ${cellH} m`;
    if (Math.abs(shift) >= 0.05) text += `, temperatures ${shift > 0 ? '+' : '−'}${Math.abs(shift).toFixed(1)} °C`;
  }
  return text;
}

// ---- FORECAST (Open-Meteo, fetched live per marker) ----

// Two sources, both free for non-commercial use without a key (CORS enabled):
// - 16-day forecast (best available models for the location), drawn dashed;
// - ECMWF EC46 ensemble, 51 members up to ~45 days, drawn dotted as median with a 10-90 % band.
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const OUTLOOK_URL = 'https://seasonal-api.open-meteo.com/v1/seasonal';
const FORECAST_TTL_MS = 3 * 3600 * 1000;
const FORECAST_CACHE_PREFIX = 'reisewetter.forecast.v2.';
const FORECAST_CACHE_ALL = 'reisewetter.forecast.'; // every version, to clear out expired entries
const FORECAST_TOGGLE_KEY = 'reisewetter.showForecast';
const RAIN_DAY_MM = 0.25; // same threshold as the climate data's rain days
const FORECAST_VARS = { tmax: 'temperature_2m_max', tmin: 'temperature_2m_min', tmean: 'temperature_2m_mean', precip: 'precipitation_sum' };

let showForecast = (() => {
  try { return localStorage.getItem(FORECAST_TOGGLE_KEY) !== '0'; } catch (err) { return true; }
})();
const forecastRequests = new Map(); // key -> pending promise, so markers at one spot share a request

function forecastKey(lat, lon) {
  const lng = ((((lon + 180) % 360) + 360) % 360) - 180;
  return `${lat.toFixed(2)},${lng.toFixed(2)}`;
}

function readForecastCache(key) {
  try {
    const entry = JSON.parse(localStorage.getItem(FORECAST_CACHE_PREFIX + key));
    if (entry && Date.now() - entry.fetched < FORECAST_TTL_MS) return entry;
  } catch (err) { /* ignore unreadable cache */ }
  return null;
}

function writeForecastCache(key, data) {
  try {
    // Drop expired entries first so the cache cannot grow without bound.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith(FORECAST_CACHE_ALL)) {
        try {
          if (Date.now() - JSON.parse(localStorage.getItem(k)).fetched >= FORECAST_TTL_MS) localStorage.removeItem(k);
        } catch (err) { localStorage.removeItem(k); }
      }
    }
    localStorage.setItem(FORECAST_CACHE_PREFIX + key, JSON.stringify(data));
  } catch (err) { /* storage full or unavailable: keep in memory only */ }
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) {
    let reason = '';
    try { reason = (await res.json()).reason || ''; } catch (err) { /* not JSON */ }
    throw new Error(reason || `HTTP ${res.status}`);
  }
  return res.json();
}

// Keeps only what the charts need: per variable, the control run and every ensemble member.
function compactEnsemble(daily) {
  const out = { time: daily.time };
  for (const [name, api] of Object.entries(FORECAST_VARS)) {
    out[name] = Object.keys(daily)
      .filter((k) => k === api || k.startsWith(api + '_member'))
      .map((k) => daily[k].map((v) => (v == null ? null : Math.round(v * 10) / 10)));
  }
  return out;
}

async function loadForecastData(key) {
  const cached = readForecastCache(key);
  if (cached) return cached;
  if (forecastRequests.has(key)) return forecastRequests.get(key);
  const [lat, lon] = key.split(',');
  const common = `latitude=${lat}&longitude=${lon}&daily=${Object.values(FORECAST_VARS).join(',')}&timezone=auto`;
  const promise = (async () => {
    const [short, ext] = await Promise.allSettled([
      fetchJson(`${FORECAST_URL}?${common}&forecast_days=16&past_days=3`),
      fetchJson(`${OUTLOOK_URL}?${common}&models=ecmwf_ec46&forecast_days=46`),
    ]);
    if (short.status === 'rejected' && ext.status === 'rejected') throw short.reason;
    const data = {
      fetched: Date.now(),
      short: short.status === 'fulfilled' ? short.value.daily : null,
      ext: ext.status === 'fulfilled' ? compactEnsemble(ext.value.daily) : null,
      errors: [short, ext].filter((r) => r.status === 'rejected').map((r) => r.reason.message),
    };
    if (!data.errors.length) writeForecastCache(key, data);
    return data;
  })();
  forecastRequests.set(key, promise);
  try {
    return await promise;
  } finally {
    forecastRequests.delete(key);
  }
}

// Forecast points sit at midday of their date on the chart's date axis.
const dateToX = (date) => `${date} 12:00`;

function formatDate(date) {
  const [, m, d] = date.split('-').map(Number);
  return `${d} ${MONTH_LABELS[m - 1]}`;
}

function quantile(sorted, q) {
  const pos = (sorted.length - 1) * q, i = Math.floor(pos), f = pos - i;
  return i + 1 < sorted.length ? sorted[i] + f * (sorted[i + 1] - sorted[i]) : sorted[i];
}

// Centred 7-day rain total and rain-day count, comparable to the weekly climate values.
function weeklyRain(precip, i) {
  let sum = 0, days = 0;
  for (let j = i - 3; j <= i + 3; j++) {
    const v = precip[j];
    if (v == null) return null;
    sum += v;
    if (v >= RAIN_DAY_MM) days++;
  }
  return { sum, days };
}

// Turns the raw forecast into chart points per climate variable:
// { short: [{x, y, date}], ext: [{x, y, lo, hi, date}] }.
function buildForecastSeries(data) {
  const series = {};
  for (const v of [...TEMP_VARIABLES, 'rain_mm', 'rain_days']) series[v] = { short: [], ext: [] };
  const lastShort = { temp: '', rain: '' };

  const s = data.short;
  if (s) {
    const today = 3; // past_days=3: index 3 is today (location's time zone)
    for (let i = today; i < s.time.length; i++) {
      const x = dateToX(s.time[i]), date = formatDate(s.time[i]);
      for (const name of TEMP_VARIABLES) {
        const y = s[FORECAST_VARS[name]][i];
        if (y != null) { series[name].short.push({ x, y, date }); lastShort.temp = s.time[i]; }
      }
      const r = weeklyRain(s[FORECAST_VARS.precip], i);
      if (r) {
        series.rain_mm.short.push({ x, y: r.sum, date: `week around ${date}` });
        series.rain_days.short.push({ x, y: r.days, date: `week around ${date}` });
        lastShort.rain = s.time[i];
      }
    }
  }

  const e = data.ext;
  if (e) {
    const band = (values) => {
      const vals = values.filter((v) => v != null).sort((a, b) => a - b);
      return vals.length >= 10 ? { y: quantile(vals, 0.5), lo: quantile(vals, 0.1), hi: quantile(vals, 0.9) } : null;
    };
    for (let i = 0; i < e.time.length; i++) {
      const x = dateToX(e.time[i]), date = formatDate(e.time[i]);
      if (e.time[i] > lastShort.temp) {
        for (const name of TEMP_VARIABLES) {
          const b = band(e[name].map((member) => member[i]));
          if (b) series[name].ext.push(Object.assign({ x, date }, b));
        }
      }
      if (e.time[i] > lastShort.rain) {
        const rains = e.precip.map((member) => weeklyRain(member, i)).filter(Boolean);
        const sums = band(rains.map((r) => r.sum)), days = band(rains.map((r) => r.days));
        if (sums) series.rain_mm.ext.push(Object.assign({ x, date: `week around ${date}` }, sums));
        if (days) series.rain_days.ext.push(Object.assign({ x, date: `week around ${date}` }, days));
      }
    }
  }
  return series;
}

// Forecast per climate week bin, for the tooltips: { variable: [52 x ({y, z} | null)] }.
// y uses the 16-day forecast where available, else the EC46 median; z is half the EC46 10-90 % range.
// Rain is scaled to 7 days; bins with fewer than 3 forecast days are left out.
function buildWeeklyForecast(data) {
  const s = data.short, e = data.ext;
  const days = new Map(); // date -> { bin, short: {tmax, tmin, tmean, precip}, ext: index into e }
  // Bin index on the chart: 0-51 for this year's weeks, 52.. for the repeated weeks after New Year.
  const binOf = (date) => {
    const offset = Number(date.slice(0, 4)) - REF_YEAR;
    const bin = weekOfDate(date) - 1 + offset * WEEKS;
    return offset < 0 || bin >= WEEKS + EXT_WEEKS ? -1 : bin;
  };
  const today = s ? s.time[3] : e.time[0];
  if (s) {
    s.time.forEach((date, i) => {
      if (date < today) return;
      const v = {};
      for (const [name, api] of Object.entries(FORECAST_VARS)) v[name] = s[api][i];
      if (Object.values(v).every((x) => x != null)) days.set(date, { bin: binOf(date), short: v });
    });
  }
  if (e) {
    e.time.forEach((date, i) => {
      if (date < today || e.tmax[0][i] == null) return;
      const entry = days.get(date) || { bin: binOf(date) };
      entry.ext = i;
      days.set(date, entry);
    });
  }
  const bins = new Map();
  for (const entry of days.values()) {
    if (entry.bin < 0) continue;
    if (!bins.has(entry.bin)) bins.set(entry.bin, []);
    bins.get(entry.bin).push(entry);
  }
  const out = { tmax: [], tmin: [], tmean: [], rain_mm: [], rain_days: [] };
  for (const k of Object.keys(out)) out[k] = new Array(WEEKS + EXT_WEEKS).fill(null);
  const median = (vals) => quantile(vals.slice().sort((a, b) => a - b), 0.5);
  const spread = (vals) => {
    const v = vals.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b);
    return v.length >= 10 ? (quantile(v, 0.9) - quantile(v, 0.1)) / 2 : null;
  };
  for (const [bin, entries] of bins) {
    const n = entries.length;
    if (n < 3) continue;
    const allExt = e && entries.every((en) => en.ext != null);
    const dayValue = (en, name) => (en.short ? en.short[name] : median(e[name].map((m) => m[en.ext]).filter((v) => v != null)));
    for (const name of TEMP_VARIABLES) {
      const y = entries.reduce((sum, en) => sum + dayValue(en, name), 0) / n;
      const z = allExt ? spread(e[name].map((m) => entries.reduce((sum, en) => sum + m[en.ext], 0) / n)) : null;
      out[name][bin] = { y, z };
    }
    const precip = entries.map((en) => dayValue(en, 'precip'));
    out.rain_mm[bin] = {
      y: (precip.reduce((a, b) => a + b, 0) * 7) / n,
      z: allExt ? spread(e.precip.map((m) => (entries.reduce((sum, en) => sum + m[en.ext], 0) * 7) / n)) : null,
    };
    out.rain_days[bin] = {
      y: (precip.filter((v) => v >= RAIN_DAY_MM).length * 7) / n,
      z: allExt ? spread(e.precip.map((m) => (entries.filter((en) => m[en.ext] >= RAIN_DAY_MM).length * 7) / n)) : null,
    };
  }
  return out;
}

function requestForecast(marker) {
  if (!showForecast) return;
  const key = forecastKey(marker.lat, marker.lon);
  if (marker.forecast && marker.forecast.key === key) return; // already loading, loaded or failed for this spot
  marker.forecast = { key, status: 'loading' };
  loadForecastData(key)
    .then((data) => {
      if (!marker.forecast || marker.forecast.key !== key) return;
      marker.forecast = {
        key, status: 'ready', fetched: data.fetched, errors: data.errors,
        series: buildForecastSeries(data), weekly: buildWeeklyForecast(data),
      };
    })
    .catch((err) => {
      if (!marker.forecast || marker.forecast.key !== key) return;
      marker.forecast = { key, status: 'error', error: err.message || String(err) };
    })
    .finally(() => {
      refreshPopupContent(marker);
      renderAllCharts();
    });
}

function forecastStatusText(marker) {
  const f = marker.forecast;
  if (!showForecast || !f) return '';
  if (f.status === 'loading') return 'Forecast: loading…';
  if (f.status === 'error') return `Forecast unavailable: ${f.error}`;
  const time = new Date(f.fetched).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `Forecast fetched ${time}` + (f.errors.length ? ` (partly unavailable: ${f.errors.join('; ')})` : '');
}

// ---- SEARCH ----
// Finds cities, countries, regions, islands, mountains ... in the stored place lists, so it also works offline.
// A city or a peak gets a pin; a larger area is only shown on the map, because one pin could not stand for it.

const SEARCH_RESULTS = 8;
let searchIndex = null; // see buildSearchIndex(), null = not built yet

// TSV lines: kind, name, country code or continent, west, south, east, north, weight, other names.
function parseAreas(buf) {
  return new TextDecoder().decode(buf).split('\n').filter(Boolean).map((line) => {
    const f = line.split('\t');
    return {
      kind: f[0], name: f[1], where: /^[A-Z]{2}$/.test(f[2]) ? countryName(f[2]) : f[2],
      west: +f[3], south: +f[4], east: +f[5], north: +f[6], weight: +f[7], others: f[8] || '',
    };
  });
}

// Spelling without case, accents and punctuation. tools/places/export.js has the same rules.
function searchKey(s) {
  const low = s.toLowerCase();
  if (/^[a-z]+( [a-z]+)*$/.test(low)) return low;
  return low.replace(/ß/g, 'ss').replace(/æ/g, 'ae').replace(/œ/g, 'oe').replace(/ø/g, 'o').replace(/ł/g, 'l')
    .replace(/đ/g, 'd').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f'’ʻ‘`.]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// "|munich|munchen|": all names of a place in one text, so that one search in it covers them all.
const searchKeys = (name, others) => `|${searchKey(name)}|${others ? others.split('|').map(searchKey).join('|') + '|' : ''}`;

function buildSearchIndex() {
  const areaKeys = (areas || []).map((a) => searchKeys(a.name, a.others));
  const countryKeys = new Map(); // all names of a country, by its English name
  (areas || []).forEach((a, i) => { if (a.kind === 'Country' || a.kind === 'Territory') countryKeys.set(searchKey(a.name), areaKeys[i]); });
  const byCode = new Map();
  for (const code of new Set(places ? places.countries : [])) {
    const k = searchKey(countryName(code));
    byCode.set(code, countryKeys.get(k) || `|${k}|`);
  }
  searchIndex = {
    areaKeys,
    areaWhere: (areas || []).map((a) => countryKeys.get(searchKey(a.where)) || searchKeys(a.where, '')),
    placeKeys: places ? places.names.map((n, i) => searchKeys(n, places.others[i])) : [],
    byCode,
  };
}

// How well a query fits: 0 = not at all, highest for a full name, then a name's start, then the start of a later word.
function matchScore(keys, q) {
  const at = keys.indexOf(q);
  if (at < 0) return 0;
  const main = keys.indexOf('|', 1);
  const full = keys.indexOf(`|${q}|`);
  if (full >= 0) return 4.5;
  const start = keys.indexOf(`|${q}`);
  if (start >= 0) return start < main ? 3 : 1.5;
  return keys.includes(` ${q}`) ? 1 : 0;
}

// Entries whose name fits `q` and, if given, whose region or country fits `within`, best first.
// A name spelled exactly as in `raw` comes before one that differs in its accents: Bali before Bāli.
function findEntries(q, within, raw) {
  const found = [];
  const exact = (name) => (name.toLowerCase() === raw ? 0.5 : 0);
  const fitsWithin = (keys) => matchScore(keys, within) > 0;
  searchIndex.areaKeys.forEach((keys, i) => {
    const m = matchScore(keys, q);
    if (m && (!within || fitsWithin(searchIndex.areaWhere[i]))) found.push({ area: i, score: m + areas[i].weight + exact(areas[i].name) });
  });
  searchIndex.placeKeys.forEach((keys, i) => {
    const m = matchScore(keys, q);
    if (m && (!within || fitsWithin(searchIndex.byCode.get(places.countries[i])) || fitsWithin(searchKeys(places.regions[i], '')))) {
      found.push({ place: i, score: m + Math.log10(places.pop[i]) + exact(places.names[i]) });
    }
  });
  return found.sort((a, b) => b.score - a.score).slice(0, SEARCH_RESULTS);
}

function searchPlaces(text) {
  if (!searchIndex) buildSearchIndex();
  const comma = text.indexOf(',');
  const typed = comma < 0 ? text : text.slice(0, comma);
  const query = searchKey(typed).replace(/^mt /, 'mount ');
  if (!query) return [];
  const within = comma < 0 ? '' : searchKey(text.slice(comma + 1).split(',')[0]);
  let found = findEntries(query, within, typed.trim().toLowerCase());
  // "paris texas": the last words can also be the region or country.
  const words = query.split(' ');
  for (let n = words.length - 1; n > 0 && !within && !found.length; n--) {
    found = findEntries(words.slice(0, n).join(' '), words.slice(n).join(' '));
  }
  // "Zuerich", typed without umlauts
  const plain = query.replace(/([aou])e/g, '$1');
  if (!found.length && plain !== query) found = findEntries(plain, within);
  return found.map((f) => describeEntry(f, query));
}

// What the list shows for an entry, and what choosing it needs.
function describeEntry(entry, query) {
  const area = entry.area === undefined ? null : areas[entry.area];
  const i = entry.place;
  const name = area ? area.name : places.names[i];
  const others = (area ? area.others : places.others[i]).split('|');
  const byName = matchScore(searchKeys(name, ''), query) > 0;
  const alias = byName ? '' : others.find((o) => o && matchScore(searchKeys(o, ''), query) > 0) || '';
  if (area) return { name, alias, detail: [area.kind, area.where].filter(Boolean).join(' · '), area };
  const country = countryName(places.countries[i]);
  const region = [name, country].includes(places.regions[i]) ? '' : places.regions[i];
  return { name, alias, detail: [region, country].filter(Boolean).join(', '), lat: places.lat[i], lon: places.lon[i], label: `${name}, ${country}` };
}

function goToResult(result) {
  const { area } = result;
  if (area && (area.west !== area.east || area.south !== area.north)) {
    map.closePopup();
    map.fitBounds([[area.south, area.west], [area.north, area.east]], { maxZoom: 12 });
    return;
  }
  const lat = area ? area.south : result.lat, lon = area ? area.west : result.lon;
  let marker = markers.find((m) => Math.abs(m.lat - lat) < 0.005 && Math.abs(m.lon - lon) < 0.005);
  if (!marker) {
    marker = createMarker(lat, lon, undefined, { name: result.name, label: result.label || result.name });
    savePins();
  }
  map.setView([lat, lon], Math.max(map.getZoom(), 7));
  marker.leafletMarker.openPopup();
}

const SearchControl = L.Control.extend({
  options: { position: 'topright' },
  onAdd() {
    const el = L.DomUtil.create('div', 'search-control');
    el.innerHTML = '<input type="search" id="search-input" placeholder="Search city, region, country…" autocomplete="off" autocorrect="off"'
      + ' spellcheck="false" enterkeyhint="search" role="combobox" aria-label="Search for a place" aria-autocomplete="list"'
      + ' aria-expanded="false" aria-controls="search-results"><div id="search-results" role="listbox" aria-label="Places" hidden></div>';
    L.DomEvent.disableClickPropagation(el);
    L.DomEvent.disableScrollPropagation(el);
    L.DomEvent.on(el, 'click', L.DomEvent.stopPropagation); // see DataControl
    return el;
  },
});
new SearchControl().addTo(map);

(() => {
  const input = document.getElementById('search-input');
  const list = document.getElementById('search-results');
  let results = [], active = 0;

  function close() {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function setActive(i) {
    active = i;
    [...list.children].forEach((row, n) => row.setAttribute('aria-selected', String(n === i)));
    input.setAttribute('aria-activedescendant', `search-result-${i}`);
    list.children[i].scrollIntoView({ block: 'nearest' });
  }

  function update() {
    results = [];
    if (!searchKey(input.value)) return close();
    if (places || areas) results = searchPlaces(input.value);
    list.innerHTML = results.length
      ? results.map((r, i) => `<div class="search-result" role="option" id="search-result-${i}"><span class="search-name">${escapeHtml(r.name)}`
        + `${r.alias ? ` <span class="search-alias">(${escapeHtml(r.alias)})</span>` : ''}</span><span class="search-detail">${escapeHtml(r.detail)}</span></div>`).join('')
      : `<div class="search-empty">${!places ? 'The search works once the climate data is downloaded.'
        : areas ? 'Nothing found' : 'Nothing found. Countries and regions need the data update.'}</div>`;
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    input.removeAttribute('aria-activedescendant');
    if (results.length) setActive(0);
  }

  function choose(i) {
    const result = results[i];
    if (!result) return;
    input.value = '';
    close();
    input.blur(); // hides the keyboard on phones
    goToResult(result);
  }

  input.addEventListener('input', update);
  input.addEventListener('focus', () => {
    if (phoneLayout.matches) setPaneLevel(0); // room for the results
    update();
  });
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      input.value = '';
      close();
    } else if (e.key === 'Enter') {
      choose(active);
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && results.length && !list.hidden) {
      e.preventDefault();
      setActive((active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
    }
  });
  list.addEventListener('mousedown', (e) => e.preventDefault()); // keeps the focus in the input until the click
  list.addEventListener('mousemove', (e) => {
    const i = [...list.children].indexOf(e.target.closest('.search-result'));
    if (i >= 0 && i !== active) setActive(i);
  });
  list.addEventListener('click', (e) => {
    const row = e.target.closest('.search-result');
    if (row) choose([...list.children].indexOf(row));
  });
})();

// ---- DATA LOADING ----

const PARSERS = { climate: parseClimate, places: parsePlaces, areas: parseAreas, heights: parseHeights };

function applyDataset(key, data) {
  if (key === 'climate') climate = data;
  if (key === 'places') places = data;
  if (key === 'areas') areas = data;
  if (key === 'heights') heights = data;
  if (key === 'places' || key === 'areas') searchIndex = null; // built again on the next search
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
  idbRequest('readwrite', (st) => st.delete('malaria')).catch(() => {}); // stored by v2.6.0, no longer used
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

function formatTick(v, signed) {
  const r = Math.abs(v) >= 10 ? Math.round(v) : Math.round(v * 10) / 10;
  return (signed && r > 0 ? '+' : '') + String(r).replace('-', '−');
}

// Signed number for differences: "+3.2", "−1.0", "0.0".
function formatDelta(v, digits) {
  const t = v.toFixed(digits);
  if (Number(t) === 0) return (0).toFixed(digits);
  return (v > 0 ? '+' : '−') + Math.abs(v).toFixed(digits);
}

// What the map shows right now: { key, base, ref, refValue }. key selects the colour settings
// ('tmax' or 'tmax_rel'); refValue is the reference place's value in the selected week.
function overlayMode() {
  const ref = relative.map ? readyReference() : null;
  if (!overlayVariable || !ref) return { key: overlayVariable, base: overlayVariable, ref: null, refValue: 0 };
  return {
    key: overlayVariable + '_rel', base: overlayVariable, ref,
    refValue: ref.weeklyStats[overlayVariable][selectedWeek - 1],
  };
}

let lutCache = {};

// Colour per stored byte. In relative mode the colour is for the value minus refValue.
function lutFor(key, base, refValue) {
  const s = settingsFor(key);
  const id = [key, s.palette, s.reverse, s.min, s.max, refValue].join('|');
  if (lutCache[id]) return lutCache[id];
  if (Object.keys(lutCache).length > 64) lutCache = {}; // one per reference week: keep it bounded
  const dec = DECODERS[base];
  const bytes = new Uint8ClampedArray(256 * 4);
  for (let b = 0; b < 256; b++) {
    const rgb = paletteColor(s.palette, s.reverse, scalePosition(key, s, dec(b) - refValue));
    bytes.set([rgb[0], rgb[1], rgb[2], 255], b * 4);
  }
  return (lutCache[id] = new Uint32Array(bytes.buffer)); // platform byte order, matches ImageData's Uint32 view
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
  // Grey base map under a colour overlay, so its own greens and browns don't shift the colours.
  map.getContainer().classList.toggle('overlay-on', !!(climate && overlayVariable));
  if (!climate || !overlayVariable) {
    if (overlayLayer && map.hasLayer(overlayLayer)) map.removeLayer(overlayLayer);
    if (map.hasLayer(fineLayer)) map.removeLayer(fineLayer);
    return;
  }
  if (map.getZoom() >= FINE_MIN_ZOOM) {
    // Zoomed in: terrain-resolution tiles instead of the 28 km cells.
    if (overlayLayer && map.hasLayer(overlayLayer)) map.removeLayer(overlayLayer);
    fineState = null;
    if (map.hasLayer(fineLayer)) redrawFineTiles();
    else fineLayer.addTo(map);
    return;
  }
  if (map.hasLayer(fineLayer)) map.removeLayer(fineLayer);
  const W = climate.nlon, H = climate.nlon; // full Mercator world is square
  if (!overlayCanvas) {
    overlayCanvas = document.createElement('canvas');
    overlayCanvas.width = W;
    overlayCanvas.height = H;
    overlayImageData = overlayCanvas.getContext('2d').createImageData(W, H);
    mercatorRowMap = buildMercatorRowMap(H);
  }
  const mode = overlayMode();
  const lut = lutFor(mode.key, mode.base, mode.refValue);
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
    overlayLayer = new CanvasOverlay(overlayCanvas, bounds, { opacity: overlayOpacity, className: 'climate-overlay' });
  }
  if (!map.hasLayer(overlayLayer)) overlayLayer.addTo(map);
}

// ---- DETAILED OVERLAY (zoomed in) ----
// From zoom FINE_MIN_ZOOM the map is drawn in 256 px tiles at terrain resolution: each pixel blends the
// four nearest climate cells (bilinear) and, for temperatures, is shifted from the cells' mean height to
// the ground height of the pixel (LAPSE_RATE), like the markers. The same heights give a soft hill shading.
// Heights: Mapzen/Tilezen terrain tiles on AWS Open Data (Terrarium PNG: h = R*256 + G + B/256 - 32768).
const FINE_MIN_ZOOM = 6;
const TERRAIN_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';
const TERRAIN_MAX_ZOOM = 15;
const SEA_BELOW_M = -10; // pixels lower than this are sea (keeps polders, drops shallow sea)
const terrainTiles = new Map(); // 'z/x/y' -> Promise<Float32Array(65536)>

function loadTerrainTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (terrainTiles.has(key)) return terrainTiles.get(key);
  const promise = new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = c.height = 256;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, 256, 256).data;
      const h = new Float32Array(65536);
      for (let i = 0; i < 65536; i++) h[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
      resolve(h);
    };
    img.onerror = () => reject(new Error('terrain tile failed'));
    img.src = `${TERRAIN_URL}${key}.png`;
  });
  terrainTiles.set(key, promise);
  promise.catch(() => terrainTiles.delete(key));
  if (terrainTiles.size > 400) { // forget the oldest tiles
    const oldest = terrainTiles.keys().next().value;
    terrainTiles.delete(oldest);
  }
  return promise;
}

// Heights for a map tile (z may be above the terrain tiles' maximum: then a parent tile is enlarged).
function terrainFor(coords) {
  const f = 2 ** Math.max(0, coords.z - TERRAIN_MAX_ZOOM);
  const z = coords.z - Math.log2(f);
  return loadTerrainTile(z, Math.floor(coords.x / f), Math.floor(coords.y / f)).then((h) => {
    if (f === 1) return h;
    const out = new Float32Array(65536), ox = (coords.x % f) * 256 / f, oy = (coords.y % f) * 256 / f;
    for (let j = 0; j < 256; j++) {
      for (let i = 0; i < 256; i++) out[j * 256 + i] = h[Math.floor(oy + j / f) * 256 + Math.floor(ox + i / f)];
    }
    return out;
  });
}

// Everything the fine tiles need for the current map variable and week, rebuilt when that changes.
let fineState = null;
function getFineState() {
  if (fineState) return fineState;
  const mode = overlayMode(), s = settingsFor(mode.key), spec = OVERLAYS[mode.key];
  const n = climate.nland, codes = climate.codes[overlayVariable], dec = DECODERS[overlayVariable];
  const off = (selectedWeek - 1) * n;
  const values = new Float32Array(n);
  for (let i = 0; i < n; i++) values[i] = dec(codes[off + i]) - mode.refValue;
  const f = spec.sqrt ? (x) => Math.sqrt(Math.max(0, x)) : (x) => x;
  const lo = f(s.min), hi = f(s.max);
  const lut = new Uint8Array(1024 * 3);
  for (let k = 0; k < 1024; k++) lut.set(paletteColor(s.palette, s.reverse, k / 1023), k * 3);
  return (fineState = {
    values, lut, lo, hi, sqrt: !!spec.sqrt,
    lapse: overlayVariable === 'tmax' || overlayVariable === 'tmin',
    useHeights: !!(heights && heights.length === n),
  });
}

// Blended value and cell height at a point: { v, h } or null over open sea.
function cellBlend(lat, lon, st) {
  const hd = climate.header, nlon = climate.nlon;
  const fr = (lat - hd.lat_first) / hd.lat_step, fc = (lon - hd.lon_first) / hd.lon_step;
  const r0 = Math.floor(fr), c0 = Math.floor(fc), wr = fr - r0, wc = fc - c0;
  let sw = 0, sv = 0, sh = 0;
  for (let dr = 0; dr < 2; dr++) {
    const r = r0 + dr;
    if (r < 0 || r >= climate.nlat) continue;
    for (let dc = 0; dc < 2; dc++) {
      const idx = climate.cellIndex[r * nlon + ((((c0 + dc) % nlon) + nlon) % nlon)];
      if (idx < 0) continue;
      const w = (dr ? wr : 1 - wr) * (dc ? wc : 1 - wc) + 1e-6;
      sw += w; sv += w * st.values[idx];
      if (st.useHeights) sh += w * heights[idx];
    }
  }
  return sw ? { v: sv / sw, h: sh / sw } : null;
}

function drawFineTile(canvas, coords, elev) {
  if (!climate || !overlayVariable) return;
  const st = getFineState();
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(256, 256), px = img.data;
  const n = 256 * 2 ** coords.z;
  const mPerPx = 40075016.686 / n;
  // Shading: sun from the north-west, 45 deg; relief exaggerated when zoomed out.
  const exag = coords.z < 11 ? 2 ** ((11 - coords.z) * 0.5) : 1;
  const SQ = Math.SQRT1_2;
  for (let j = 0; j < 256; j++) {
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (coords.y * 256 + j + 0.5)) / n))) * 180) / Math.PI;
    const dist = mPerPx * Math.cos((lat * Math.PI) / 180);
    for (let i = 0; i < 256; i++) {
      const k = j * 256 + i, o = k * 4;
      const hp = elev ? elev[k] : 0;
      if (elev && hp < SEA_BELOW_M) continue;
      const lon = ((coords.x * 256 + i + 0.5) / n) * 360 - 180;
      const b = cellBlend(lat, lon, st);
      if (!b) continue;
      let v = b.v;
      if (st.lapse && elev && st.useHeights) v += LAPSE_RATE * (b.h - Math.max(0, hp));
      const tv = st.sqrt ? Math.sqrt(Math.max(0, v)) : v;
      const t = st.hi === st.lo ? 0 : Math.max(0, Math.min(1, (tv - st.lo) / (st.hi - st.lo)));
      const c = Math.round(t * 1023) * 3;
      let shade = 1;
      if (elev) {
        const hx = elev[j * 256 + Math.min(255, i + 1)] - elev[j * 256 + Math.max(0, i - 1)];
        const hy = elev[Math.min(255, j + 1) * 256 + i] - elev[Math.max(0, j - 1) * 256 + i];
        const dx = (hx * exag) / (2 * dist), dy = (hy * exag) / (2 * dist);
        // Surface normal (-dx, -dy, 1) with x east and y south; light from the north-west, 45 deg up.
        // Flat ground gives lambert = cos 45 deg, scaled to shade 1 so flat areas keep the legend colour.
        const lambert = (0.5 * dx + 0.5 * dy + SQ) / Math.sqrt(1 + dx * dx + dy * dy);
        shade = 1 + 0.6 * (Math.max(0, Math.min(1, lambert)) - SQ);
      }
      px[o] = st.lut[c] * shade; px[o + 1] = st.lut[c + 1] * shade; px[o + 2] = st.lut[c + 2] * shade; px[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

const fineTiles = new Set();
const FineLayer = L.GridLayer.extend({
  createTile(coords, done) {
    const canvas = L.DomUtil.create('canvas', 'fine-tile');
    canvas.width = canvas.height = 256;
    canvas._coords = coords;
    fineTiles.add(canvas);
    terrainFor(coords)
      .then((elev) => { canvas._elev = elev; })
      .catch(() => { canvas._elev = null; }) // no heights: plain blended colours
      .then(() => { drawFineTile(canvas, coords, canvas._elev); done(null, canvas); });
    return canvas;
  },
});
const fineLayer = new FineLayer({
  opacity: overlayOpacity, className: 'climate-overlay', updateWhenZooming: false, keepBuffer: 1,
  zIndex: 50, // above the base map
  attribution: 'Heights: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Mapzen terrain tiles</a> (USGS, NOAA, Copernicus &amp; <a href="#sources" class="sources-link">others</a>)',
});
fineLayer.on('tileunload', (e) => fineTiles.delete(e.tile));

function redrawFineTiles() {
  for (const canvas of fineTiles) {
    if (canvas._elev !== undefined) drawFineTile(canvas, canvas._coords, canvas._elev);
  }
}

map.on('zoomend', () => {
  const fine = map.getZoom() >= FINE_MIN_ZOOM;
  if (fine !== map.hasLayer(fineLayer)) renderOverlay();
});

// ---- OVERLAY LEGEND (click to change colours) ----

const LegendControl = L.Control.extend({
  options: { position: 'bottomleft' },
  onAdd() {
    const el = L.DomUtil.create('div', 'overlay-legend');
    el.title = 'Change colours and range';
    L.DomEvent.disableClickPropagation(el);
    L.DomEvent.disableScrollPropagation(el);
    L.DomEvent.on(el, 'click', (e) => {
      L.DomEvent.stopPropagation(e);
      if (!e.target.closest('.overlay-legend-opacity')) openPaletteDialog();
    });
    L.DomEvent.on(el, 'input', (e) => {
      if (!e.target.closest('.overlay-legend-opacity')) return;
      setOverlayOpacity(parseFloat(e.target.value));
    });
    this._el = el;
    return el;
  },
});
const legendControl = new LegendControl().addTo(map);

function setOverlayOpacity(v) {
  overlayOpacity = v;
  if (overlayLayer) overlayLayer.setOpacity(v);
  fineLayer.setOpacity(v);
  // One slider in the legend, one in the colour dialog (phones); only one of them is visible.
  for (const input of document.querySelectorAll('.overlay-legend-opacity input, #palette-opacity')) input.value = v;
  try { localStorage.setItem(OVERLAY_OPACITY_KEY, String(v)); } catch (err) { /* ignore */ }
}

function updateOverlayLegend() {
  const el = legendControl._el;
  if (!climate || !overlayVariable) { el.style.display = 'none'; return; }
  const mode = overlayMode(), spec = OVERLAYS[mode.key], s = settingsFor(mode.key);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => formatTick(valueAtPosition(mode.key, s, t), !!mode.ref));
  ticks[0] = (s.min > 0 || mode.ref || overlayVariable.startsWith('t') ? '≤' : '') + ticks[0];
  ticks[4] = '≥' + ticks[4];
  const title = mode.ref
    ? `${spec.label} vs ★ ${escapeHtml(markerShortLabel(mode.ref))} (${mode.refValue.toFixed(spec.digits)} ${spec.unit})`
    : `${spec.label} (${spec.unit})`;
  el.style.display = '';
  el.classList.toggle('relative', !!mode.ref);
  el.innerHTML = `<div class="overlay-legend-title"><span>${title}</span><span class="overlay-legend-edit">✎</span></div>`
    + `<div class="overlay-legend-bar" style="background:${paletteGradient(s.palette, s.reverse)}"></div>`
    + `<div class="overlay-legend-scale">${ticks.map((t) => `<span>${t}</span>`).join('')}</div>`
    + `<label class="overlay-legend-opacity" title="How strongly the colours cover the map">Opacity`
    + `<input type="range" min="0.2" max="1" step="0.05" value="${overlayOpacity}" aria-label="Overlay opacity"></label>`;
}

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
  const v = overlayMode().key, spec = OVERLAYS[v], s = settingsFor(v);
  document.getElementById('palette-dialog-title').textContent = `Colours: ${spec.label}${spec.base ? ' (difference to reference)' : ''}`;
  const opts = document.getElementById('palette-options');
  opts.innerHTML = Object.entries(PALETTES).map(([key, p]) => `<button type="button" class="palette-option${key === s.palette ? ' selected' : ''}" data-palette="${key}">`
    + `<span class="palette-swatch" style="background:${paletteGradient(key, s.reverse)}"></span><span>${escapeHtml(p.label)}</span></button>`).join('');
  document.getElementById('palette-reverse').checked = !!s.reverse;
  document.getElementById('range-min').value = s.min;
  document.getElementById('range-max').value = s.max;
  document.getElementById('range-unit').textContent = spec.unit;
  document.getElementById('palette-opacity').value = overlayOpacity;
  document.getElementById('range-presets').innerHTML = spec.presets.map((p, i) => {
    const active = p.min === s.min && p.max === s.max;
    return `<button type="button" class="range-preset${active ? ' selected' : ''}" data-preset="${i}">${escapeHtml(p.label)}</button>`;
  }).join('');
}

function applyColorChange(patch) {
  saveSettings(overlayMode().key, patch);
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
    const p = OVERLAYS[overlayMode().key].presets[+preset.dataset.preset];
    applyColorChange({ min: p.min, max: p.max });
  }
  if (e.target.closest('#palette-reset')) {
    delete colorSettings[overlayMode().key];
    if (phoneLayout.matches) setOverlayOpacity(DEFAULT_OPACITY); // on phones the slider is in this dialog
    applyColorChange({});
  }
});
// While the opacity slider moves, the rest of the dialog steps aside so that the map is visible.
const paletteOpacity = document.getElementById('palette-opacity');
paletteOpacity.addEventListener('input', () => {
  paletteDialog.classList.add('adjusting');
  setOverlayOpacity(parseFloat(paletteOpacity.value));
});
for (const type of ['change', 'pointerup', 'pointercancel', 'blur']) {
  paletteOpacity.addEventListener(type, () => paletteDialog.classList.remove('adjusting'));
}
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

    const isRef = m.id === referenceId;
    item.classList.toggle('is-ref', isRef);
    const star = document.createElement('button');
    star.type = 'button';
    star.className = 'legend-ref' + (isRef ? ' active' : '');
    star.textContent = isRef ? '★' : '☆';
    star.title = isRef ? 'Reference place (click to unset)' : 'Use as reference: compare everything to this place';
    star.setAttribute('aria-pressed', String(isRef));
    star.addEventListener('click', () => setReference(isRef ? null : m));
    item.appendChild(star);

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
  updateReferenceBar();
}

// "Compared to ★ Berlin: [x] map [x] charts", shown while a reference is set.
function updateReferenceBar() {
  const ref = markers.find((m) => m.id === referenceId);
  const bar = document.getElementById('reference-bar');
  bar.hidden = !ref;
  if (!ref) return;
  document.getElementById('reference-name').textContent = markerShortLabel(ref);
  document.getElementById('rel-map').checked = relative.map;
  document.getElementById('rel-charts').checked = relative.charts;
}

for (const [id, key] of [['rel-map', 'map'], ['rel-charts', 'charts']]) {
  document.getElementById(id).addEventListener('change', (e) => {
    relative[key] = e.target.checked;
    try { localStorage.setItem(RELATIVE_KEY, JSON.stringify(relative)); } catch (err) { /* ignore */ }
    if (key === 'map') renderOverlay();
    else renderAllCharts();
  });
}

// ---- CHARTS ----

// Tooltip format per variable: digits and unit.
const HOVER_FORMAT = {
  tmean: { d: 1, unit: '°C' }, rain_mm: { d: 0, unit: 'mm' }, rain_days: { d: 1, unit: 'd' },
};

// The reference place the charts are relative to, or null for absolute charts. Needs the
// reference's data and at least one other place: with only the reference, absolute values say more.
function chartReference() {
  const ref = relative.charts ? readyReference() : null;
  return ref && markers.some((m) => m.status === 'ready' && m !== ref) ? ref : null;
}

function weeklyForecast(marker, variable) {
  const f = marker.forecast;
  return showForecast && f && f.status === 'ready' ? f.weekly[variable] : null;
}

// Forecast value and spread of a week bin, with ref as the difference to the reference's forecast.
function forecastAt(marker, variable, bin, ref) {
  const own = weeklyForecast(marker, variable);
  const fc = own && own[bin];
  if (!fc || !ref) return fc || null;
  const theirs = weeklyForecast(ref, variable);
  const r = theirs && theirs[bin];
  // Spread of a difference: the two spreads combined as if independent.
  return r ? { y: fc.y - r.y, z: fc.z != null && r.z != null ? Math.hypot(fc.z, r.z) : null } : null;
}

// The climate line carries the whole tooltip for its marker. Rain has one line,
// "Place: 12 mm (avg.) / 15 ± 9 mm (fc.)"; temperature adds the daily low and high and puts the forecast
// on a second line. The forecast part is only there for weeks that have one.
// With a reference (ref), other places show signed differences to it, the reference its own values.
function buildTraces(marker, spec, ref) {
  const { variable, band } = spec;
  const { d, unit } = HOVER_FORMAT[variable];
  const isRef = !!ref && marker === ref;
  const deltaRef = isRef ? null : ref;
  const values = marker.weeklyStats[variable].map((v, i) => (ref ? v - ref.weeklyStats[variable][i] : v));
  const climateAt = (v, w) => marker.weeklyStats[v][w] - (deltaRef ? deltaRef.weeklyStats[v][w] : 0);
  const num = (v) => (deltaRef ? formatDelta(v, d) : v.toFixed(d));
  const name = markerShortLabel(marker) + (isRef ? ' (ref.)' : '');
  const lowHigh = (at) => {
    const [lo, hi] = band.map(at);
    return lo == null || hi == null ? '' : ` (low ${num(lo)}, high ${num(hi)})`;
  };
  // bin: 0-51 this year, 52.. the repeated weeks after New Year.
  const tooltip = (bin) => {
    const w = bin % WEEKS;
    let text = `${name}: ${num(climateAt(variable, w))} ${unit}`;
    text += band ? lowHigh((v) => climateAt(v, w)) : ' (avg.)';
    const fc = forecastAt(marker, variable, bin, deltaRef);
    if (!fc) return escapeHtml(text);
    const fcText = `${num(fc.y)}${fc.z != null ? ` ± ${fc.z.toFixed(d)}` : ''} ${unit}`;
    if (!band) return escapeHtml(`${text} / ${fcText} (fc.)`);
    const fcBand = lowHigh((v) => { const f = forecastAt(marker, v, bin, deltaRef); return f && f.y; });
    return `${escapeHtml(text)}<br>   ${escapeHtml(`forecast ${fcText}${fcBand}`)}`;
  };
  const weeks = Array.from({ length: WEEKS }, (_, i) => i + 1);
  const ext = weeks.slice(0, EXT_WEEKS);
  const line = {
    type: 'scatter', mode: 'lines', hoverinfo: 'skip', showlegend: false,
    line: { color: marker.color, width: isRef ? 2.5 : 2 },
  };
  return [
    // This year, then next year's first weeks (faded, they repeat January) joined across New Year.
    Object.assign({}, line, { x: weeks.map((w) => weekCenter(w)), y: values }),
    Object.assign({}, line, {
      x: [weekCenter(WEEKS)].concat(ext.map((w) => weekCenter(w, 1))),
      y: [values[WEEKS - 1]].concat(ext.map((w) => values[w - 1])),
      opacity: 0.45,
    }),
    // One invisible line per place carries the tooltip, so each place appears exactly once.
    {
      type: 'scatter', mode: 'markers', name: markerLabel(marker), showlegend: false,
      x: weeks.map((w) => weekCenter(w)).concat(ext.map((w) => weekCenter(w, 1))),
      y: values.concat(ext.map((w) => values[w - 1])),
      customdata: weeks.map((w) => tooltip(w - 1)).concat(ext.map((w) => tooltip(WEEKS + w - 1))),
      marker: { color: marker.color, size: 0.1 },
      hovertemplate: '%{customdata}<extra></extra>',
    },
  ];
}

// The band from the daily low to the daily high, for this year and (faded) the repeated weeks after New Year.
// Only for absolute values: in a chart of differences, the low's difference can be above the high's.
function buildBandTraces(marker, spec) {
  const [lo, hi] = spec.band.map((v) => marker.weeklyStats[v]);
  const rgba = (alpha) => `rgba(${hexToRgb(marker.color).join(',')},${alpha})`;
  const segment = (x, weeks, fade) => [lo, hi].map((values, i) => Object.assign({
    type: 'scatter', mode: 'lines', hoverinfo: 'skip', showlegend: false,
    x, y: weeks.map((w) => values[w - 1]),
    line: { color: rgba(0.55 * fade), width: 1 },
  }, i ? { fill: 'tonexty', fillcolor: rgba(0.16 * fade) } : {})); // the high fills down to the low
  const year = Array.from({ length: WEEKS }, (_, i) => i + 1);
  const ext = year.slice(0, EXT_WEEKS);
  return [
    ...segment(year.map((w) => weekCenter(w)), year, 1),
    ...segment([weekCenter(WEEKS)].concat(ext.map((w) => weekCenter(w, 1))), [WEEKS].concat(ext), 0.45),
  ];
}

// Forecast points by chart x: the 16-day forecast where there is one, else the outlook median.
function forecastPoints(series) {
  const out = new Map();
  for (const p of series.ext) out.set(p.x, { y: p.y, short: false });
  for (const p of series.short) out.set(p.x, { y: p.y, short: true });
  return out;
}

function buildForecastTraces(marker, variable, ref) {
  const f = marker.forecast;
  if (!showForecast || !f || f.status !== 'ready') return [];
  let s = f.series[variable];
  if (ref) {
    // Relative: the forecast difference to the reference on the same dates; the reference is the zero line.
    const rf = ref.forecast;
    if (marker === ref || !rf || rf.status !== 'ready') return [];
    const mine = forecastPoints(s), theirs = forecastPoints(rf.series[variable]);
    s = { short: [], ext: [] };
    for (const x of Array.from(mine.keys()).sort()) {
      const a = mine.get(x), b = theirs.get(x);
      if (b) s[a.short && b.short ? 'short' : 'ext'].push({ x, y: a.y - b.y });
    }
  }
  const traces = [];
  const line = (seg, dash, width) => ({
    type: 'scatter', mode: 'lines', hoverinfo: 'skip', showlegend: false,
    x: seg.map((p) => p.x), y: seg.map((p) => p.y),
    line: { color: marker.color, width, dash },
  });
  if (s.ext.length) traces.push(line(s.ext, 'dot', 1.5));
  if (s.short.length) traces.push(line(s.short, 'dash', 2));
  return traces;
}

// Selected-week markers (this year and, if shown, its repeat after New Year) and the New Year divider.
function chartShapes() {
  const newYear = `${REF_YEAR + 1}-01-01`;
  const shapes = [{
    type: 'line', x0: newYear, x1: newYear, yref: 'paper', y0: 0, y1: 1, layer: 'below',
    line: { color: '#bbb', width: 1 },
  }];
  for (const x of [weekCenter(selectedWeek)].concat(selectedWeek <= EXT_WEEKS ? [weekCenter(selectedWeek, 1)] : [])) {
    shapes.push({ type: 'line', x0: x, x1: x, yref: 'paper', y0: 0, y1: 1, line: { color: '#888', width: 1, dash: 'dot' } });
  }
  return shapes;
}

function chartLayout(spec, ref) {
  return {
    margin: { l: 50, r: 10, t: 10, b: 30 },
    dragmode: 'zoom', // drag across a chart to zoom the weeks; y stays fixed
    xaxis: {
      type: 'date',
      range: (xRange || DEFAULT_X_RANGE).slice(),
      fixedrange: false,
      // Month names for the year view, day + month when zoomed in.
      tickformatstops: [
        { dtickrange: [null, 'M1'], value: '%-d %b' },
        { dtickrange: ['M1', null], value: '%b' },
      ],
      hoverformat: '~%-d %b',
      tickangle: 0, // keep month names horizontal on narrow screens
      tickfont: { size: window.innerWidth < 500 ? 9 : 12 },
    },
    yaxis: ref
      ? { title: `Δ ${spec.yTitle}`, fixedrange: true, zeroline: true, zerolinecolor: '#777', zerolinewidth: 1 }
      : { title: spec.yTitle, fixedrange: true },
    hovermode: 'x unified',
    hoverdistance: -1, // always the nearest week, also when zoomed in far
    hoverlabel: { font: { size: window.innerWidth < 500 ? 11 : 12 } },
    showlegend: false,
    shapes: chartShapes(),
    annotations: [{
      x: `${REF_YEAR + 1}-01-01`, xanchor: 'left', yref: 'paper', y: 1, yanchor: 'top',
      text: String(REF_YEAR + 1), showarrow: false, font: { size: 10, color: '#999' },
    }],
  };
}

// ---- SYNCHRONISED ZOOM ----

let xRange = null; // null = whole year
let syncingZoom = false;

function setXRange(range, sourceId) {
  xRange = range;
  document.getElementById('reset-zoom').hidden = !range;
  document.getElementById('zoom-hint').hidden = !!range;
  syncingZoom = true;
  Promise.all(CHART_SPECS.filter((s) => s.id !== sourceId)
    .map((s) => Plotly.relayout(s.id, { 'xaxis.range': (range || DEFAULT_X_RANGE).slice() })))
    .finally(() => { syncingZoom = false; });
}

function onChartRelayout(sourceId, ev) {
  if (syncingZoom) return;
  if (ev['xaxis.range[0]'] != null) setXRange([ev['xaxis.range[0]'], ev['xaxis.range[1]']], sourceId);
  else if (ev['xaxis.range']) setXRange(ev['xaxis.range'].slice(), sourceId);
  else if (ev['xaxis.autorange']) setXRange(null, null);
}

// Plotly takes every touch on a chart, so the pane could not be scrolled there. Hold a touch back until its
// direction is clear: sideways goes to Plotly (zoom), up or down scrolls (touch-action in style.css), and a
// tap reaches Plotly as the mouse click that browsers derive from it.
function letTouchScroll(el) {
  let held = null;
  el.addEventListener('touchstart', (e) => {
    if (!e.isTrusted) return; // the one passed on below
    e.stopPropagation();
    held = e.touches.length === 1 ? e : null;
  }, { capture: true, passive: true });
  el.addEventListener('touchmove', (e) => {
    if (!held) return;
    const from = held.changedTouches[0], to = e.changedTouches[0];
    const dx = Math.abs(to.clientX - from.clientX), dy = Math.abs(to.clientY - from.clientY);
    if (Math.max(dx, dy) < 6) return;
    held = null;
    if (dx <= dy) return;
    from.target.dispatchEvent(new TouchEvent('touchstart', {
      bubbles: true, cancelable: true, touches: [from], targetTouches: [from], changedTouches: [from],
    }));
  }, { capture: true, passive: true });
}

function initCharts() {
  for (const spec of CHART_SPECS) {
    Plotly.newPlot(spec.id, [], chartLayout(spec, null), PLOTLY_CONFIG);
    const el = document.getElementById(spec.id);
    // Clicking a chart picks that week for the map overlay.
    el.on('plotly_click', (ev) => {
      if (ev.points && ev.points.length) setWeek(weekOfDate(ev.points[0].x));
    });
    el.on('plotly_relayout', (ev) => onChartRelayout(spec.id, ev));
    el.addEventListener('dblclick', () => setXRange(null, null));
    letTouchScroll(el);
  }
  // Plotly only follows the window's size. The charts also shrink when the header grows with the first pins.
  const resized = new ResizeObserver((entries) => {
    for (const { target } of entries) if (target.offsetHeight) Plotly.Plots.resize(target);
  });
  for (const spec of CHART_SPECS) resized.observe(document.getElementById(spec.id));
  document.getElementById('reset-zoom').addEventListener('click', () => setXRange(null, null));
  // Zoom to the forecast period: from a week ago to 6 weeks ahead.
  document.getElementById('zoom-forecast').addEventListener('click', () => {
    const now = new Date();
    const day = (offset) => isoDate(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    setXRange([day(-7), day(44)], null);
  });
}

function renderAllCharts() {
  const readyMarkers = markers.filter((m) => m.status === 'ready');
  document.getElementById('forecast-note').hidden = !(showForecast && readyMarkers.some((m) => m.forecast && m.forecast.status === 'ready'));
  const ref = chartReference();
  for (const el of document.querySelectorAll('.chart-ref')) {
    el.textContent = ref ? ` · difference to ★ ${markerShortLabel(ref)}` : '';
  }
  document.getElementById('temp-title').textContent = ref ? 'Average Temperature (°C)' : 'Temperature (°C)';
  document.getElementById('temp-note').hidden = !!ref;
  for (const spec of CHART_SPECS) {
    const traces = [];
    // All bands first, so that no band covers another place's line.
    if (spec.band && !ref) for (const m of readyMarkers) traces.push(...buildBandTraces(m, spec));
    for (const m of readyMarkers) traces.push(...buildTraces(m, spec, ref));
    for (const m of readyMarkers) traces.push(...buildForecastTraces(m, spec.variable, ref));
    Plotly.react(spec.id, traces, chartLayout(spec, ref), PLOTLY_CONFIG);
  }
}

// ---- CHART PANE (phones) ----
// On phones the charts are in a pane over the map. Its handle can be dragged or tapped. The pane rests at
// one of three heights: only the handle, up to the temperature chart, or the whole map area.

const chartPane = document.getElementById('chart-pane');
const paneHandle = document.getElementById('pane-handle');
let paneLevel = 0; // 0 = collapsed, 1 = temperature chart, 2 = full height
let paneDrag = null;

function paneHeights() {
  const full = document.getElementById('main').clientHeight;
  const temp = document.querySelector('.chart-card-large');
  const middle = paneHandle.offsetHeight + temp.offsetTop + temp.offsetHeight + 8;
  return [paneHandle.offsetHeight, Math.min(middle, full), full];
}

function setPaneLevel(level) {
  paneLevel = level;
  chartPane.classList.toggle('collapsed', level === 0);
  chartPane.style.height = `${paneHeights()[level]}px`;
  paneHandle.setAttribute('aria-expanded', String(level > 0));
}

paneHandle.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !e.isPrimary) return;
  paneHandle.setPointerCapture(e.pointerId);
  paneDrag = { startY: e.clientY, startHeight: chartPane.offsetHeight, moved: false, y: e.clientY, time: e.timeStamp, speed: 0 };
});
paneHandle.addEventListener('pointermove', (e) => {
  const d = paneDrag;
  if (!d || d.ended || !e.isPrimary) return;
  if (!d.moved && Math.abs(e.clientY - d.startY) < 6) return; // still a tap
  d.moved = true;
  const dt = e.timeStamp - d.time;
  if (dt > 0) d.speed = (d.y - e.clientY) / dt; // px per ms, up is positive
  d.y = e.clientY;
  d.time = e.timeStamp;
  const [min, , max] = paneHeights();
  chartPane.classList.add('dragging');
  chartPane.classList.remove('collapsed');
  chartPane.style.height = `${Math.max(min, Math.min(max, d.startHeight + d.startY - e.clientY))}px`;
});
for (const type of ['pointerup', 'pointercancel']) {
  paneHandle.addEventListener(type, (e) => {
    const d = paneDrag;
    if (!d || d.ended || !e.isPrimary) return;
    d.ended = true; // kept for the click event that follows
    chartPane.classList.remove('dragging');
    if (!d.moved) return;
    // Rest at the height nearest to where the movement was heading, so a quick flick is enough.
    const speed = e.timeStamp - d.time < 100 ? d.speed : 0;
    const target = chartPane.offsetHeight + speed * 200;
    const distance = paneHeights().map((h) => Math.abs(h - target));
    setPaneLevel(distance.indexOf(Math.min(...distance)));
  });
}
paneHandle.addEventListener('click', (e) => {
  if (e.detail > 0 && paneDrag && paneDrag.moved) return; // the end of a drag, not a tap (detail is 0 for keys)
  setPaneLevel(paneLevel === 0 ? 1 : 0);
});

// Keep the resting height right when the header, the window or the chart area changes size.
const paneResized = new ResizeObserver(() => {
  if (!paneDrag || paneDrag.ended) setPaneLevel(paneLevel);
});
for (const id of ['main', 'charts']) paneResized.observe(document.getElementById(id));

// ---- CONTROLS ----

const weekInput = document.getElementById('week-input');
const weekLabelEl = document.getElementById('week-label');
const overlaySelect = document.getElementById('overlay-select');

function setWeek(week) {
  selectedWeek = Math.max(1, Math.min(WEEKS, week));
  weekInput.value = String(selectedWeek);
  weekLabelEl.textContent = weekLabel(selectedWeek) + (selectedWeek === currentWeek() ? ' (this week)' : '');
  renderOverlay();
  for (const spec of CHART_SPECS) Plotly.relayout(spec.id, { shapes: chartShapes() });
}

weekInput.addEventListener('input', () => setWeek(parseInt(weekInput.value, 10)));
document.getElementById('current-week-btn').addEventListener('click', () => setWeek(currentWeek()));
const forecastToggle = document.getElementById('forecast-toggle');
forecastToggle.checked = showForecast;
forecastToggle.addEventListener('change', () => {
  showForecast = forecastToggle.checked;
  try { localStorage.setItem(FORECAST_TOGGLE_KEY, showForecast ? '1' : '0'); } catch (err) { /* ignore */ }
  for (const m of markers) {
    if (showForecast) requestForecast(m);
    refreshPopupContent(m);
  }
  renderAllCharts();
});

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
  try {
    // the offline copy: fetch the newest service worker and drop the stored app files
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg) await reg.update();
    if (window.caches) for (const name of await caches.keys()) if (name.startsWith('reisewetter-shell-')) await caches.delete(name);
  } catch (err) { /* ignore */ }
  await Promise.all(urls.map((u) => fetch(u, { cache: 'reload' }).catch(() => null)));
  location.reload();
}

// Offline use: a service worker keeps the app files, libraries and recently viewed map tiles.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Offline mode unavailable:', err));
  });
}

// ---- DATA SOURCES DIALOG ----

const sourcesDialog = document.getElementById('sources-dialog');
document.addEventListener('click', (e) => {
  if (e.target.closest('.sources-link')) {
    e.preventDefault();
    sourcesDialog.hidden = false;
  } else if (e.target === sourcesDialog || (e.target.closest('#sources-dialog') && e.target.closest('.dialog-close, .dialog-done'))) {
    sourcesDialog.hidden = true;
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') sourcesDialog.hidden = true;
});

document.getElementById('version-label').textContent = `Reisewetter v${APP_VERSION}`;
document.getElementById('hard-reload-btn').addEventListener('click', hardReload);

// ---- BOOTSTRAP ----

initCharts();
overlaySelect.value = overlayVariable;
setWeek(selectedWeek);
updateLegend();
updateDataLabel();
restorePins();
initData();

// The map area changes with the window and when the header grows with the pins.
let resizeDebounceTimer = null;
new ResizeObserver(() => {
  clearTimeout(resizeDebounceTimer);
  resizeDebounceTimer = setTimeout(() => map.invalidateSize(), 150);
}).observe(map.getContainer());
