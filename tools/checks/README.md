# Release checks

These run in GitHub Actions on every pull request and before every deployment (`.github/workflows/checks.yml`). If one
fails, the site is not published and the previous version stays online.

- `versions.js`: the app version is the same in its four places, and `sw.js` stores the same Leaflet and Plotly files
  that `index.html` loads.
- `browser.js`: opens the app in Chromium and goes through start, data download, reload, two places with forecast,
  reference mode, stored pins, the search, the detailed map, a phone screen with its chart pane, and offline use. Any page error fails the check. Open-Meteo and the
  map tiles are stand-ins, and Leaflet and Plotly come from npm, so an outage elsewhere cannot block a release. This
  also means that the check does not notice if one of those services changes or goes down.

The screenshots of each run are attached to it under "Artifacts".

## Running them yourself

```
node tools/checks/versions.js

npm install --prefix ../reisewetter-checks playwright@1.63.0 leaflet@1.9.4 plotly.js-dist-min@2.35.2
../reisewetter-checks/node_modules/.bin/playwright install --only-shell chromium
NODE_PATH=../reisewetter-checks/node_modules SCREENSHOTS=/tmp/reisewetter node tools/checks/browser.js
```

Needs Node 22.2 or newer. When you change the Leaflet or Plotly version in the app, change it in `checks.yml` too.
