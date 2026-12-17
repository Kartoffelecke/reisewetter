# Climate data

`climate-v1.bin.gz` (15 MB, 80 MB unpacked) holds everything the app shows: the charts and the map overlay.
The browser downloads it once when the user clicks "Download climate data" and keeps it in IndexedDB.
`climate-manifest.json` gives its size, version and SHA-256. The app reads the manifest on each visit and offers
an update when the hash differs from the stored copy.

## Content

For every land grid cell, 52 weekly values of:

| Variable | Meaning | Decoding of a byte `b` |
|---|---|---|
| `tmax` | average daily maximum temperature, °C | `b * 0.5 - 70` |
| `tmin` | average daily minimum temperature, °C | `b * 0.5 - 70` |
| `rain_mm` | average precipitation per week, mm | `(b / 9)²` |
| `rain_days` | average number of days per week with ≥ 0.25 mm | `b / 36` |

Weeks use the same bins as the charts: `week = min(51, floor((dayOfYear - 1) / 7)) + 1`.

## Source and limitations

- ERA5 reanalysis, 30-year climatology 1990–2019, as published by Google Research in WeatherBench2:
  `gs://weatherbench2/datasets/era5-hourly-climatology/1990-2019_6h_1440x721.zarr`.
  The land-sea mask comes from `gs://weatherbench2/datasets/era5/1959-2022-6h-1440x721.zarr`.
- Grid: 0.25° (1440 × 721 cells, about 28 km). Only cells with any land are stored (384,107 cells). Open sea is not covered.
- **Attribution:** Contains modified Copernicus Climate Change Service information (ERA5), via WeatherBench2.
- Daily max/min are the highest and lowest of four times per day (00, 06, 12, 18 UTC). This underestimates the
  real daily range, typically by 1–4 °C, depending on how those times fall in local time.
- Coastal cells mix land and sea, so they read milder than inland.
- Rain days use a fixed 0.25 mm threshold. ERA5 tends to produce too many light-rain days, so counts run high
  in dry places (for example about 1 day per week in Dubai in January).
- These are 30-year averages only: there is no year-to-year spread.

## Binary format (after gunzip)

```
bytes 0..3      "RWC1"
bytes 4..7      uint32 little-endian: header length N
next N bytes    JSON header (grid, variables, source; padded with spaces)
mask            ceil(nlat * nlon / 8) bytes: bit i (LSB first) is set if cell i (row-major,
                rows north→south from lat_first, columns west→east from lon_first) is stored
per variable    uint8[52][nland], land cells in row-major order. Week 1 holds the byte codes;
                weeks 2..52 hold the difference to the previous week, mod 256 (halves the gzip size)
```

Cell centres: `lat = lat_first + row * lat_step` (`lat_step` is negative), `lon = lon_first + col * lon_step`.
`app.js` (`parseClimate`) is the reference decoder.

## Rebuilding

```
pip install numpy numcodecs
python3 tools/climate-data/reduce.py weekly025.npz           # streams ~18 GB from Google Cloud, about 1 minute
python3 tools/climate-data/pack.py weekly025.npz data        # writes climate-v1.bin.gz and climate-manifest.json
python3 tools/climate-data/check.py data/climate-v1.bin.gz   # prints a few cities
```

When the data changes, bump the version in the file name (`climate-v2.bin.gz`) in `pack.py`,
so browsers fetch the new file instead of a cached one.
