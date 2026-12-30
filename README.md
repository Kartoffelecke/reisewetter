# Reisewetter

An interactive, client-side travel weather comparison map. Click anywhere on the world map, or search for a place, to drop a marker; the app plots weekly temperature (the average as a line, in a band from the average daily low to the average daily high), rain days and rainfall for that location so you can compare multiple destinations side by side. Markers are labelled with the nearest city or town and stay on the map between visits: the browser stores them, including which one is the reference. A colour overlay shows the highs, the lows or the rain worldwide for a selected week. Click its legend to choose the colour scale and range. When "Forecast" is on, each marker also shows the [Open-Meteo](https://open-meteo.com/) 16-day forecast (dashed) and the ECMWF EC46 outlook to about six weeks (dotted, with the 10–90 % range of its 51 runs in the tooltip); in the temperature chart these lines are the daily average, and the tooltip lists the forecast lows and highs. These come live from Open-Meteo's free API and are cached in the browser for 3 hours. The charts run from January into February of the next year (the repeated weeks are faded), so zooming and forecasts can cross New Year; drag across a chart to zoom all three, or use "Next 6 weeks".

The search box on the map finds cities and towns as well as countries, regions, islands, mountains, lakes and similar. It also understands names in German and nine other European languages for the better-known places, and ignores accents; add a region or country to narrow it down ("Paris, Texas"). A city or a mountain peak gets a marker, while a larger area is only shown on the map, because its climate differs from place to place. The search uses lists stored in the browser, so it works offline and sends nothing to a server.

Each marker's temperatures are adjusted to its own altitude (from Open-Meteo's elevation service), which matters in valleys and on mountains; the base map is a terrain map with contour lines (OpenTopoMap). While a colour overlay is shown the base map turns pale grey, so the colours match the legend; the legend has an opacity slider (on phones it is in the colour dialog that opens from the legend). From zoom level 6 the overlay is drawn at terrain resolution: each pixel blends the nearby 28 km climate cells and, for temperatures, is shifted to the ground height (6.5 °C per km, heights from the public Mapzen terrain tiles on AWS), with a soft hill shading. Valleys then show warmer than the peaks around them.

On phones the map fills the screen and the charts are in a pane at the bottom: tap its handle or pull it up, first to the temperature chart, then over the whole map. In the pane, swipe up or down to scroll and sideways across a chart to zoom.

Once opened, the app also works offline: a service worker (`sw.js`) keeps the app files, the Leaflet and Plotly libraries and up to 3,000 recently viewed map and terrain tiles, and the climate data stays stored in the browser. Without a connection, forecasts and the altitude of new pins are not available, and map areas not viewed before stay blank. The app can be added to a phone's home screen. All data sources and their credits are listed under "All sources" in the footer.

On every release, bump the version in `index.html` (three places) and `VERSION` in `sw.js`.

One place is the reference (★, the first marker by default; click ☆ on another chip or "Set as reference" in its popup to change it). By default the map then colours every place as warmer (red) or colder (blue) than the reference in the selected week, wetter (teal) or drier (brown) for rain, and the charts show each place's difference to the reference, which becomes the zero line. The temperature chart then compares the averages, without bands; the tooltip has the differences of the lows and highs. Both can be switched off under the markers ("Compared to ★ …: Map / Charts"); the choice is remembered. In relative charts the forecast is the difference between the two places' forecasts on the same dates; its ± combines both spreads as if they were independent.

Live demo: https://kartoffelecke.github.io/reisewetter/

## How it works

- Pure static HTML/CSS/JS — no backend, no build step, no dependencies to install.
- Map: [Leaflet](https://leafletjs.com/) + OpenTopoMap tiles (OpenStreetMap data).
- Charts: [Plotly.js](https://plotly.com/javascript/).
- Climate data: ERA5 1990–2019 climatology at 0.25° (Copernicus C3S, via Google Research's WeatherBench2), reduced to weekly values and shipped as one 18 MB file in `data/`, plus 2.6 MB of place names from GeoNames and Natural Earth. Each browser downloads it once and keeps it in IndexedDB; after that, no network requests are needed for the data. See [`data/README.md`](data/README.md) for the format, limitations and how to rebuild it.

## Releasing

Bump the version in four places: in `index.html` the `app-version` meta tag and the `?v=` on `app.js` and `style.css`, and
in `sw.js` the `VERSION` constant. Otherwise browsers can keep the old files for up to 10 minutes, and the offline copy is
not renewed properly. The footer shows the version and has a "Reload latest version" button.

Every push to `main` first runs automatic checks: the four versions must match, and the app must work in a browser. The
site is only published if they pass. They also run on pull requests; see [`tools/checks/README.md`](tools/checks/README.md).

## Running locally

```
python3 -m http.server 8000
```

Then open `http://localhost:8000`.

## AI authorship

This entire project — code, styling, aggregation logic, and CI/deploy setup — was written by Claude (Anthropic's AI coding assistant), based on a series of prompts describing the desired features. No hand-written code is included.
