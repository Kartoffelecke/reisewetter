# Reisewetter

An interactive, client-side travel weather comparison map. Click anywhere on the world map to drop a marker; the app plots weekly average max/min temperature, rain days and rainfall for that location so you can compare multiple destinations side by side. A colour overlay shows any of these values worldwide for a selected week.

Live demo: https://kartoffelecke.github.io/reisewetter/

## How it works

- Pure static HTML/CSS/JS — no backend, no build step, no dependencies to install.
- Map: [Leaflet](https://leafletjs.com/) + OpenStreetMap tiles.
- Charts: [Plotly.js](https://plotly.com/javascript/).
- Climate data: ERA5 1990–2019 climatology at 0.25° (Copernicus C3S, via Google Research's WeatherBench2), reduced to weekly values and shipped as one 15 MB file in `data/`. Each browser downloads it once and keeps it in IndexedDB; after that, no network requests are needed for the data. See [`data/README.md`](data/README.md) for the format, limitations and how to rebuild it.

## Running locally

```
python3 -m http.server 8000
```

Then open `http://localhost:8000`.

## AI authorship

This entire project — code, styling, aggregation logic, and CI/deploy setup — was written by Claude (Anthropic's AI coding assistant), based on a series of prompts describing the desired features. No hand-written code is included.
