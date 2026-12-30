// Builds the two files behind the place names and the search:
//   places-v2.tsv.gz  cities and towns, from GeoNames (population >= 1000, via the all-the-cities npm package)
//   areas-v1.tsv.gz   countries, regions, islands, mountains, lakes ..., from Natural Earth and extra-areas.tsv
// Formats and how to run it: data/README.md.
//   node tools/places/export.js <all-the-cities folder> <folder with the Natural Earth GeoJSON files> <output folder>
const zlib = require('zlib'), fs = require('fs'), path = require('path');

const [citiesDir, earthDir, outDir] = process.argv.slice(2).map((p) => path.resolve(p));
const cities = require(citiesDir);
const SKIP = new Set(['PPLX', 'PPLH', 'PPLQ', 'PPLW', 'PPLCH']); // city sections, historical, abandoned, destroyed
// Languages whose names can be searched for, besides English.
const LANGUAGES = ['de', 'fr', 'es', 'it', 'nl', 'pl', 'pt', 'sv', 'tr', 'hu'];
// Countries whose first-level units in Natural Earth are small provinces: there the regions above them are used too.
const GROUPED = new Set(['FR', 'IT', 'ES']);
// English names for those regions, and other names people search for. Natural Earth only has the local ones.
const REGION_NAMES = {
  Bretagne: 'Brittany', Normandie: 'Normandy', Corse: 'Corsica|Korsika', Occitanie: 'Occitania|Okzitanien',
  "Provence-Alpes-Côte-d'Azur": "Provence-Alpes-Côte d'Azur", 'Bourgogne-Franche-Comté': 'Bourgogne-Franche-Comté|Burgundy|Burgund',
  Lombardia: 'Lombardy|Lombardei', Toscana: 'Tuscany|Toskana', Sicily: 'Sicily|Sizilien|Sicilia', Piemonte: 'Piedmont|Piemont',
  Sardegna: 'Sardinia|Sardinien', Veneto: 'Veneto|Venetien', Apulia: 'Apulia|Apulien|Puglia', Marche: 'Marche|Marken',
  Calabria: 'Calabria|Kalabrien', Campania: 'Campania|Kampanien', Lazio: 'Lazio|Latium', Liguria: 'Liguria|Ligurien',
  'Friuli-Venezia Giulia': 'Friuli-Venezia Giulia|Friaul-Julisch Venetien', Abruzzo: 'Abruzzo|Abruzzen',
  'Trentino-Alto Adige': 'Trentino-South Tyrol|Trentino-Alto Adige|Trentino-Südtirol', Umbria: 'Umbria|Umbrien', "Valle d'Aosta": 'Aosta Valley|Aostatal',
  'Castilla y León': 'Castile and León|Kastilien und León', Andalucía: 'Andalusia|Andalusien', 'Castilla-La Mancha': 'Castilla-La Mancha|Kastilien-La Mancha',
  Cataluña: 'Catalonia|Katalonien|Catalunya', Galicia: 'Galicia|Galicien', 'País Vasco': 'Basque Country|Baskenland|Euskadi',
  Aragón: 'Aragon|Aragonien', Valenciana: 'Valencian Community|Comunitat Valenciana', 'Foral de Navarra': 'Navarre|Navarra',
  Asturias: 'Asturias|Asturien', Cantabria: 'Cantabria|Kantabrien', 'Canary Is.': 'Canary Islands|Kanarische Inseln|Kanaren|Canarias',
  'Islas Baleares': 'Balearic Islands|Balearen|Baleares',
};
// Further names for areas, by their English name in Natural Earth.
const OTHER_NAMES = {
  'United States of America': 'USA|US|United States|America|Amerika', 'United Kingdom': 'UK|Great Britain|Grossbritannien',
  'United Arab Emirates': 'UAE|VAE|Emirates', Netherlands: 'Holland', Czechia: 'Czech Republic|Tschechien', Myanmar: 'Burma',
  'Ivory Coast': "Côte d'Ivoire", Turkey: 'Türkiye', Eswatini: 'Swaziland', Mallorca: 'Majorca', Menorca: 'Minorca',
  'Canary Islands': 'Kanaren|Canaries', "People's Republic of China": 'China', 'Mount Everest': 'Everest', 'Lake Como': 'Comer See|Lago di Como', 'Lake Maggiore': 'Lago Maggiore',
  'Democratic Republic of the Congo': 'DR Congo|Congo-Kinshasa', 'Republic of the Congo': 'Congo-Brazzaville',
};
const SHOWN_AS = { // where the official name is not what people call it
  'United States of America': 'United States', "People's Republic of China": 'China', 'Republic of the Congo': 'Congo (Brazzaville)',
  'Democratic Republic of the Congo': 'Congo (Kinshasa)', 'The Bahamas': 'Bahamas', 'The Gambia': 'Gambia',
  'Turkish Republic of Northern Cyprus': 'Northern Cyprus',
};
const KINDS = {
  Island: 'Island', 'Island group': 'Islands', 'Range/mtn': 'Mountains', Plateau: 'Plateau', Desert: 'Desert', 'Pen/cape': 'Peninsula',
  Peninsula: 'Peninsula', Geoarea: 'Region', Coast: 'Coast', Plain: 'Plain', Delta: 'Delta', Basin: 'Basin', Continent: 'Continent',
  Valley: 'Valley', Lowland: 'Lowland', Tundra: 'Region', Isthmus: 'Isthmus', Wetlands: 'Wetlands', Gorge: 'Gorge',
  Foothills: 'Region', Depression: 'Depression', island: 'Island', 'island group': 'Islands', cape: 'Cape', waterfall: 'Waterfall',
  pole: 'Pole', plain: 'Plain', mountain: 'Mountain', 'spot elevation': 'Mountain', depression: 'Depression', plateau: 'Plateau',
  pass: 'Pass', Lake: 'Lake', Reservoir: 'Lake', 'Alkaline Lake': 'Lake',
};

// ---- Helpers ----

// Reads a Natural Earth layer; property names are lower case (the files differ).
function layer(name) {
  const file = path.join(earthDir, `ne_10m_${name}.geojson`);
  return JSON.parse(fs.readFileSync(file, 'utf8')).features.map((f) => ({
    p: Object.fromEntries(Object.entries(f.properties).map(([k, v]) => [k.toLowerCase(), typeof v === 'string' ? v.trim() : v])),
    polygons: !f.geometry ? [] : f.geometry.type === 'Polygon' ? [f.geometry.coordinates]
      : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [],
    point: f.geometry && f.geometry.type === 'Point' ? f.geometry.coordinates : null,
  }));
}

const clean = (s) => String(s).replace(/[\t\n|]/g, ' ').replace(/ {2,}/g, ' ').trim();
// The same rules as searchKey() in app.js.
const key = (s) => s.toLowerCase().replace(/ß/g, 'ss').replace(/æ/g, 'ae').replace(/œ/g, 'oe').replace(/ø/g, 'o').replace(/ł/g, 'l')
  .replace(/đ/g, 'd').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f'’ʻ‘`.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Other names, without those that are the same as the shown name for the search.
function otherNames(shown, names) {
  const seen = new Set([key(shown)]), out = [];
  for (const n of names) {
    if (!n) continue;
    const c = clean(n), k = key(c);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out.join('|');
}
const translations = (p) => ['en', ...LANGUAGES].map((l) => p[`name_${l}`]);

const ringBox = (ring) => ring.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)],
  [Infinity, Infinity, -Infinity, -Infinity]);
const join = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const boxArea = (b) => (b[2] - b[0]) * (b[3] - b[1]) * Math.cos(((b[1] + b[3]) * Math.PI) / 360);

// The area to show: the largest part and everything within `gap` degrees of it, so that France is not shown
// together with French Guiana. Parts across the date line are moved next to the largest one (east can be > 180).
function mainBox(polygons, gap) {
  const boxes = polygons.map((poly) => ringBox(poly[0])).sort((a, b) => boxArea(b) - boxArea(a));
  let box = boxes.shift();
  for (let added = true; added;) {
    added = false;
    for (let i = boxes.length - 1; i >= 0; i--) {
      let b = boxes[i];
      const shift = Math.round(((box[0] + box[2]) / 2 - (b[0] + b[2]) / 2) / 360) * 360;
      b = [b[0] + shift, b[1], b[2] + shift, b[3]];
      if (b[0] - box[2] > gap || box[0] - b[2] > gap || b[1] - box[3] > gap || box[1] - b[3] > gap) continue;
      box = join(box, b);
      boxes.splice(i, 1);
      added = true;
    }
  }
  return box[0] > 180 ? [box[0] - 360, box[1], box[2] - 360, box[3]] : box;
}

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function writeTsv(name, rows) {
  const gz = zlib.gzipSync(Buffer.from(rows.map((r) => r.join('\t')).join('\n') + '\n'), { level: 9 });
  fs.writeFileSync(path.join(outDir, name), gz);
  console.log(`${name}: ${rows.length} rows, ${gz.length} bytes`);
}

// ---- Regions: which one a place is in ----

const provinces = layer('admin_1_states_provinces').filter((f) => f.polygons.length && (f.p.name_en || f.p.name));
for (const f of provinces) {
  f.boxes = f.polygons.map((poly) => ringBox(poly[0]));
  f.box = f.boxes.reduce(join);
  f.names = GROUPED.has(f.p.iso_a2) && f.p.region
    ? (REGION_NAMES[f.p.region] || f.p.region).split('|') : [clean(f.p.name_en || f.p.name)];
}
const provincesOf = new Map();
for (const f of provinces) {
  if (!provincesOf.has(f.p.iso_a2)) provincesOf.set(f.p.iso_a2, []);
  provincesOf.get(f.p.iso_a2).push(f);
}

function provinceAt(country, lat, lon) {
  const NEAR = 0.3; // degrees; simplified coastlines leave some ports in the sea
  let nearest = null, best = NEAR;
  for (const f of provincesOf.get(country) || []) {
    if (lon < f.box[0] - NEAR || lon > f.box[2] + NEAR || lat < f.box[1] - NEAR || lat > f.box[3] + NEAR) continue;
    for (const [i, poly] of f.polygons.entries()) {
      const b = f.boxes[i];
      if (lon < b[0] - NEAR || lon > b[2] + NEAR || lat < b[1] - NEAR || lat > b[3] + NEAR) continue;
      if (inRing(lon, lat, poly[0]) && !poly.slice(1).some((hole) => inRing(lon, lat, hole))) return f;
      for (const [x, y] of poly[0]) {
        const d = Math.hypot(x - lon, y - lat);
        if (d < best) { best = d; nearest = f; }
      }
    }
  }
  return nearest;
}

// ---- Places ----

const earthPlaces = new Map(layer('populated_places').filter((f) => f.p.geonamesid > 0).map((f) => [f.p.geonamesid, f.p]));
const places = cities
  .filter((c) => !SKIP.has(c.featureCode) && c.name && c.population > 0)
  .sort((a, b) => b.population - a.population)
  .map((c) => {
    const [lon, lat] = c.loc.coordinates;
    return { id: c.cityId, name: clean(c.name), country: c.country, lat, lon, population: c.population, province: provinceAt(c.country, lat, lon) };
  });
let translated = 0;
writeTsv('places-v2.tsv.gz', places.map((c) => {
  const p = earthPlaces.get(c.id);
  if (p) translated++;
  return [c.name, c.country, c.lat.toFixed(3), c.lon.toFixed(3), c.population, c.province ? c.province.names[0] : '',
    p ? otherNames(c.name, [...translations(p), p.name, ...(p.namealt || '').split('|')]) : ''];
}));
console.log(`with a region: ${places.filter((c) => c.province).length}, with other names: ${translated}`);

// ---- Areas ----
// weight: on the scale of log10(population), so that the search can sort areas and cities together

const areas = [];
function addArea(kind, name, others, where, box, weight) {
  const shown = clean(SHOWN_AS[name] || name);
  const extra = (OTHER_NAMES[name] || OTHER_NAMES[shown] || '').split('|');
  areas.push({ kind, name: shown, others: otherNames(shown, [name, ...extra, ...others]), where: where === shown ? '' : where, box, weight });
}

for (const f of layer('admin_0_countries')) {
  const { p } = f;
  if (p.type === 'Lease' || (p.type === 'Indeterminate' && !['Palestine', 'Western Sahara', 'Antarctica'].includes(p.name_en))) continue;
  if (/buffer zone|cantonment|sovereign base/i.test(p.name_en)) continue;
  const own = ['Sovereign country', 'Country', 'Sovereignty'].includes(p.type) || ['Israel', 'Palestine', 'Kosovo'].includes(p.name_en);
  addArea(own ? 'Country' : 'Territory', p.name_en, [...translations(p), p.name_long], p.continent === 'Seven seas (open ocean)' ? '' : p.continent,
    mainBox(f.polygons, 3), (own ? 7 : 6) + Math.log10(Math.max(1, p.pop_est)) / 10);
}
for (const f of layer('admin_0_map_units')) {
  const { p } = f;
  if (!['Geo unit', 'Dependency', 'Disputed'].includes(p.type) || p.name_en === p.admin) continue;
  addArea('Region', p.name_en, translations(p), p.iso_a2_eh.length === 2 && !p.iso_a2_eh.startsWith('-') ? p.iso_a2_eh : '', mainBox(f.polygons, 3), 5.8);
}
const groups = new Map();
for (const f of provinces.filter((q) => GROUPED.has(q.p.iso_a2) && q.p.region)) {
  const id = `${f.p.iso_a2} ${f.p.region}`;
  if (!groups.has(id)) groups.set(id, { f, polygons: [] });
  groups.get(id).polygons.push(...f.polygons);
}
for (const { f, polygons } of groups.values()) {
  addArea('Region', f.names[0], [...f.names.slice(1), f.p.region], f.p.iso_a2, mainBox(polygons, 1.5), 5.7);
}
const townsIn = new Map();
for (const c of places) {
  if (!c.province) continue;
  if (!townsIn.has(c.province)) townsIn.set(c.province, new Set());
  townsIn.get(c.province).add(key(c.name));
}
for (const f of provinces) {
  const { p } = f, name = p.name_en || p.name;
  // "Province of Pisa" next to Pisa helps nobody, but the states of New York or São Paulo do.
  const core = key(name).replace(/^(province|metropolitan city|city|state|governorate|department) of (the )?| (province|city|governorate|department|district|region|county)$/g, '');
  const towns = townsIn.get(f) || new Set();
  const box = mainBox(f.polygons, 1.5), km2 = boxArea(box) * 12300; // the file's own area field is mostly empty
  if (km2 < 100000 && (towns.has(core) || towns.has(key(p.name || '')))) continue;
  addArea('Region', name, [...translations(p), p.name, ...(p.name_alt || '').split('|')], p.iso_a2.length === 2 && !p.iso_a2.startsWith('-') ? p.iso_a2 : '',
    box, 3 + Math.log10(Math.max(10, km2)) / 2.5);
}
// The country of a small island: Tenerife is better described by Spain than by Africa.
function countryOf(box) {
  if (box[2] - box[0] > 3) return '';
  const lon = (box[0] + box[2]) / 2, lat = (box[1] + box[3]) / 2;
  const f = provinces.find((q) => /^[A-Z]{2}$/.test(q.p.iso_a2) && lon >= q.box[0] && lon <= q.box[2] && lat >= q.box[1] && lat <= q.box[3]
    && q.polygons.some((poly) => inRing(lon, lat, poly[0])));
  return f ? f.p.iso_a2 : '';
}
// The country of a peak, unless it is so close to a border that it may belong to two.
function peakCountry([lon, lat]) {
  const around = [[0, 0], [0.1, 0], [-0.1, 0], [0, 0.1], [0, -0.1]].map(([x, y]) => countryOf([lon + x, lat + y, lon + x, lat + y]));
  return around.every((c) => c === around[0]) ? around[0] : '';
}
const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const countryName = (s) => (/^[A-Z]{2}$/.test(s) ? regionNames.of(s) : s);
// Natural Earth writes the names of large features in capitals.
const title = (s) => (s && s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s\-(])\p{L}/gu, (m) => m.toUpperCase()) : s);
for (const name of ['geography_regions_polys', 'geography_regions_points', 'geography_regions_elevation_points', 'lakes']) {
  for (const f of layer(name)) {
    const { p } = f, kind = KINDS[p.featurecla];
    let shown = p.name_en || title(p.name);
    if (/lake$/i.test(p.featurecla) && shown && !/(lake|see|sea|loch|lough|lagoon|lagoa)( |$)/i.test(shown)) { // "Garda"
      shown = /\blake\b/i.test(p.name) ? p.name : /^\p{L}+$/u.test(shown) ? `Lake ${shown}` : shown;
    }
    if (!kind || !shown) continue;
    const box = f.point ? [f.point[0], f.point[1], f.point[0], f.point[1]] : mainBox(f.polygons, 1.5);
    const nations = [p.nation1, p.nation2].filter(Boolean);
    const where = (nations.length > 1 ? nations.map(countryName).join(' / ') : nations[0])
      || (kind === 'Island' && countryOf(box)) || (kind === 'Mountain' && peakCountry(box))
      || (p.region && p.region !== 'Seven seas (open ocean)' ? title(p.region) : title(p.subregion || ''));
    addArea(kind, shown, [...translations(p), title(p.name), ...(p.name_alt || p.namealt || '').split('|')], clean(where), box, 7 - p.scalerank * 0.35);
  }
}
// Holiday regions that Natural Earth does not have: kind, name, country, west, south, east, north, other names.
for (const line of fs.readFileSync(path.join(__dirname, 'extra-areas.tsv'), 'utf8').split('\n')) {
  if (!line || line.startsWith('#')) continue;
  const [kind, name, where, w, s, e, n, others = ''] = line.split('\t');
  addArea(kind, name, others.split('|'), where, [+w, +s, +e, +n], 5.5);
}

// Several layers hold the same thing, such as Martinique: keep the first, with the highest weight.
const near = (a, b) => a[0] < b[2] + 1 && b[0] < a[2] + 1 && a[1] < b[3] + 1 && b[1] < a[3] + 1;
const kept = new Map();
const unique = areas.filter((a) => {
  const k = key(a.name).replace(/^lake | (lake|island|islands|province)$/g, '');
  const same = (kept.get(k) || []).find((b) => near(a.box, b.box));
  if (same) {
    same.weight = Math.max(same.weight, a.weight);
    return false;
  }
  kept.set(k, [...(kept.get(k) || []), a]);
  return true;
}).sort((a, b) => b.weight - a.weight);
writeTsv('areas-v1.tsv.gz', unique.map((a) => [a.kind, a.name, a.where, ...a.box.map((v) => v.toFixed(2)), a.weight.toFixed(2), a.others]));
