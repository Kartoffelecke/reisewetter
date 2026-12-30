# Reisewetter: overview for agents

Interactive map that compares the travel climate of places: click the map or search for a place, get weekly temperature (low, average, high),
rain and rain days, plus a live forecast. Live at https://kartoffelecke.github.io/reisewetter/ (public repo and site).

This file covers how the code is organised, how to release and test, and past decisions. Read these for the rest:

- [`README.md`](README.md): what the app does, feature by feature.
- [`data/README.md`](data/README.md): data sources, binary formats, accuracy, how to rebuild the data.
- [`tools/validation/README.md`](tools/validation/README.md): comparison with weather stations.
- [`tools/checks/README.md`](tools/checks/README.md): the automatic release checks and how to run them.

## Architecture

- Static HTML/CSS/JS on GitHub Pages. No backend, build step, package.json or linter.
- Leaflet 1.9.4 (unpkg) and Plotly 2.35.2 (cdn.plot.ly) load from their CDNs as globals `L` and `Plotly`. A version
  change must be made in `index.html`, `LIB_FILES` in `sw.js` and `.github/workflows/checks.yml`. Leaflet also has
  integrity hashes.
- `app.js` is one classic script (no modules): state is in top-level variables, functions call each other directly.
- Climate data is downloaded once from `data/` when the user clicks the button, checked against the manifest's
  SHA-256 and kept in IndexedDB. Forecasts, pin altitudes and map/terrain tiles are fetched live.
- Every push to `main` deploys the whole repository (`.github/workflows/deploy-pages.yml`), including this file,
  but only if the checks in `.github/workflows/checks.yml` pass. They also run on pull requests.
  Build and deploy are separate jobs on purpose: as one job, the deploy step did not find its artifact.

## Code map

`app.js` has `// ---- NAME ----` section headers; search for them. In file order:

| Section | Main contents |
|---|---|
| CONSTANTS, STATE | `CHART_SPECS`, `DECODERS`, `PALETTES`, `OVERLAYS` (`*_rel` = relative to the reference), week helpers; `markers`, `climate`, `heights`, `places`, `selectedWeek`, `referenceId`, `relative` |
| MAP, POPUP, MARKER LIFECYCLE | the base map, `createMarker`, `setReference`, `savePins`/`restorePins`, `loadMarkerData` |
| INDEXEDDB, DOWNLOAD HELPERS | `idbGet`/`idbPut`, `fetchManifest`, `gunzip`, `sha256Hex` |
| CLIMATE DATA, PLACE NAMES | `parseClimate`, `findCell` (nearest land cell), `nearestPlace` |
| ALTITUDE | `parseHeights`, `LAPSE_RATE`, `loadElevation`, `applyHeightCorrection` |
| FORECAST | `loadForecastData` (16-day and ECMWF EC46), `buildForecastSeries`, `buildWeeklyForecast` |
| SEARCH | `parseAreas`, `searchKey`, `buildSearchIndex`, `matchScore`, `searchPlaces`, `goToResult`, the search box |
| DATA LOADING | `PARSERS`, `initData`, `downloadFiles`, the download box |
| COLOUR SCALES | `settingsFor`, `overlayMode` (absolute or relative), `lutFor` |
| MAP OVERLAY | `renderOverlay`: one world canvas of 28 km cells, below zoom 6 |
| DETAILED OVERLAY | `drawFineTile`, `cellBlend`: terrain-resolution tiles, from zoom 6 (`FINE_MIN_ZOOM`) |
| OVERLAY LEGEND, MARKER LEGEND | legend, opacity slider, colour dialog, marker chips, reference bar |
| CHARTS, SYNCHRONISED ZOOM | `buildTraces`, `buildBandTraces`, `buildForecastTraces`, `chartLayout`, `setXRange`, `letTouchScroll` |
| CHART PANE | `setPaneLevel`: the pull-up pane with the charts and the footer on phones |
| CONTROLS, FOOTER, DATA SOURCES DIALOG, BOOTSTRAP | week slider, toggles, `hardReload`, sources dialog, start-up |

Other files:

- `index.html`: page skeleton, app version, colour dialog, "All sources" dialog with the credits.
- `style.css`: sections marked with `/* ---- */`; the mobile layout starts at 800 px and below (`phoneLayout` in `app.js` has the same limit).
- `sw.js`: service worker for offline use. App files are network first, libraries and tiles stored copy first.
  It does not touch `data/`, forecasts or altitude lookups.
- `manifest.webmanifest`, `icons/`: for adding the app to a home screen.
- `tools/climate-data/`: `reduce.py`, `correct.py`, `pack.py`, `check.py` build and check the climate files.
- `tools/manifest.py`, `tools/places/export.js`: data manifest; place names and areas for the search
  (`extra-areas.tsv` there: holiday regions added by hand).
- `tools/checks/`: `versions.js` and `browser.js`, the automatic release checks.
- `tools/validation/`: station comparison, and the fit behind the temperature correction.

User settings are in localStorage under `reisewetter.*` keys.

## Data in short

- Source: ERA5 1990–2019 averages at 0.25° (about 28 km) via WeatherBench2, land cells only, 52 weekly values.
- **Temperature correction** (in the data file): the source has 4 samples a day and misses the daily peak and
  minimum. `correct.py` adjusts both with a model fitted on weather stations.
- **Daily average** (`tmean`): the mean of the 4 samples, close enough to the 24-hour mean without a correction.
- **Height shift** (in the app): temperatures move by 6.5 °C per km from the cell's mean height to the pin's altitude,
  or from zoom 6 to each pixel's ground height. Below-zero altitudes count as 0 m.
- These must stay in step:
  - `DECODERS` in `app.js` with `tools/climate-data/pack.py`;
  - the week formula in `app.js`, `reduce.py` and `data/README.md`;
  - `RAIN_DAY_MM` in `app.js` with the 0.25 mm threshold that is built into the source data;
  - `searchKey` in `app.js` with `key` in `tools/places/export.js`;
  - the cell order of `heights-v1.bin.gz` and `climate-v3.bin.gz`.
- When data changes, use a new file name (`climate-v4…`) and regenerate the manifest; see `data/README.md`.

## Release checklist

1. Bump the version in **four places**: in `index.html` the `app-version` meta tag, `style.css?v=` and `app.js?v=`;
   in `sw.js` `VERSION`. Check with `node tools/checks/versions.js`.
2. Update the READMEs if behaviour or data changed, and the credits if a source was added.
3. Test (below), then commit with the version in the subject, e.g. `Offline mode, … (v2.8.0)`.
4. Get the change onto `main` (see Working rules). The push starts the checks, then the deploy.
5. Check that the "Deploy to GitHub Pages" run succeeded and that the live page's `app-version` is the new one.

Changes that don't affect the app, such as this file, need no version bump.

## Testing

- `node tools/checks/browser.js` walks through the main features in Chromium with stand-ins for all external services
  (setup in its README). Run it before pushing: if it fails on GitHub, nothing is deployed. When a change alters what
  the app does, update the check in the same commit; a new external service needs a stand-in there.
- GitHub tests a pull request merged with the current `main`, so merge `main` before looking into a failure.
- Run `python3 -m http.server 8000` in the repo root and open http://localhost:8000. Opening the file directly
  does not work, because the app fetches its data.
- For other browser tests use Playwright. Cloud environments may block `unpkg.com`, `cdn.plot.ly` and
  `tile.opentopomap.org`. Then get `leaflet@1.9.4` and `plotly.js-dist-min@2.35.2` with `npm pack`, outside the
  repo, and serve those files with `context.route()`, including an `access-control-allow-origin: *` header.
- Mock Open-Meteo too, because shared cloud addresses can hit its rate limit (HTTP 429).
- Use `serviceWorkers: 'block'`, except when testing offline use.
- Worth repeating before a release. `browser.js` covers most of it, but not the case without a reference, or the
  arrival of a new version:
  - data download, then a reload without a new download prompt;
  - pins, their colours and the reference after a reload, also with no reference set;
  - two markers with reference mode on and off, for map and charts;
  - zoom below and above level 6;
  - phone width;
  - no page errors;
  - after `sw.js` changes: a reload without network, and that a new version still arrives.

## Decisions and limits

- **Malaria layer:** added in v2.6.0, removed in v2.6.1 at the owner's request. Don't bring it back unasked.
  `initData` still deletes the copy that v2.6.0 stored in browsers.
- **Earlier data source:** NASA POWER was replaced by the stored ERA5 file (#1). ERA5 here has only 30-year averages, so
  there are no year-to-year uncertainty bands.
- **Temperature chart:** one chart with a low-to-high band for every pin (owner's choice, v2.10.0). Bands overlap with many
  pins; a warning or a limit on pins may come later. Charts of differences show only the averages, because the difference
  of the lows can be above that of the highs.
- **Search:** runs on the stored lists, without a geocoding service: offline, private, and no terms that rule out commercial
  use. Points get a pin, areas are only shown on the map.
- **Base map:** only the terrain map (OpenTopoMap). The street map and the value under the cursor were removed at the
  owner's request in v2.11.0.
- **Terrain tiles:** come from the US bucket (`s3.amazonaws.com/elevation-tiles-prod`). The Frankfurt copy
  (`elevation-tiles-prod-eu`) answers 403 to public requests, last checked 2026-12-30.
- **Open-Meteo:** the free API is for non-commercial use only and needs no key. Ads, paid features or other commercial
  use would need a paid plan.
- **Coasts:** cells mix land and sea, so summer highs there read about 1 °C too low on average, in places more.
- **Below sea level:** from zoom 6, ground lower than −10 m is treated as sea (`SEA_BELOW_M`), so deep land such as the
  Dead Sea shore stays uncoloured. Pins there still work, but without extra warming below 0 m.
- **Open sea** has no data. A pin uses the nearest land cell up to 4 cells away, otherwise it shows an error.
- **Attribution is required:** keep the map credits, the footer line and the "All sources" dialog in `index.html`
  complete. The Mapzen terrain tiles need their full source list there.

## Working rules

- Agents may push straight to `main` without asking first (owner's decision, 2026-12-30). Each push goes live at once,
  so go through the release checklist, including the tests, before pushing.

<!-- The owner has not explicitly confirmed the rules below. -->

- For visible changes, send screenshots (desktop and phone) with the release message.
- Keep the app static: no build step, framework or new runtime dependency without asking.
- Keep texts in the app and docs in English, and keep the READMEs current with the code.
