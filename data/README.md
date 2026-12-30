# App data

The browser downloads these files once, when the user clicks "Download climate data", and keeps them in IndexedDB:

| File | Size | Content |
|---|---|---|
| `climate-v2.bin.gz` | 15 MB (80 MB unpacked) | weekly climate values for the charts and the map overlay |
| `heights-v1.bin.gz` | 0.5 MB | mean terrain height of each climate grid cell |
| `malaria-v1.bin.gz` | 0.1 MB | malaria incidence per climate grid cell |
| `places-v1.tsv.gz` | 1.9 MB | place names, used to label markers |

`climate-manifest.json` lists each file with its size and SHA-256, under `files.<key>`. The key is also the
IndexedDB key. On each visit the app reads the manifest and offers to download any file that is missing, or whose
hash differs from the stored copy. The top-level `file`, `bytes` and `sha256` fields are for app versions before
2.1. Regenerate the manifest with `python3 tools/manifest.py data` after changing a file.

## Place names

`places-v1.tsv.gz` is a gzipped TSV, sorted by population (largest first), with one place per line:
`name`, ISO country code, latitude, longitude, population. It holds 117,589 places with a population of at least 1000,
from [GeoNames](https://www.geonames.org/) (CC BY 4.0) via the `all-the-cities` npm package. Districts of cities
(`PPLX`) and historical or abandoned places are left out.

The app picks the place that best balances size and distance: within 30 km it maximises `log10(population) - km / 8`.
Otherwise it uses the nearest place within 150 km. Above 12 km it says "near …". The country name comes from
the browser (`Intl.DisplayNames`).

Rebuild it with `npm install all-the-cities@3.1.0`, then
`node tools/places/export.js ./node_modules/all-the-cities data/places-v1.tsv.gz`.

# Climate data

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
- The climatology has four times per day (00, 06, 12, 18 UTC). Their highest and lowest values miss the
  afternoon peak and the dawn minimum: against 50 weather stations, highs were 1.5 °C too low on average
  (2.5 °C in summer) and lows 1.8 °C too high. Since v2 (`climate-v2.bin.gz`) both are corrected with a
  statistical model fitted on those stations (`tools/climate-data/correct.py`); the remaining error at
  stations not used in the fit averages 0.7 °C for highs and 0.8 °C for lows.
- Each value is the average over a 28 km cell. The app shifts a marker's temperatures from the cell's mean
  height (`heights-v1.bin.gz`) to the marker's own altitude, by 6.5 °C per km. The altitude comes from
  Open-Meteo's elevation API (Copernicus 90 m terrain model).
- Coastal cells mix land and sea, so they read milder than inland: summer highs at coastal stations are
  still about 1 °C too low on average, more where the cell is mostly sea (Cape Town, Honolulu, Wellington).
- See [`tools/validation/README.md`](../tools/validation/README.md) for the station comparison.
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
# ERA5 terrain height (geopotential_at_surface / 9.80665 of the era5 zarr above) saved as era5_orog.npy, then:
python3 tools/climate-data/correct.py weekly025.npz era5_orog.npy weekly025c.npz   # daily max/min correction
python3 tools/climate-data/pack.py weekly025c.npz data       # writes climate-v2.bin.gz and heights-v1.bin.gz
python3 tools/climate-data/check.py data/climate-v2.bin.gz   # prints a few cities
python3 tools/manifest.py data                                # updates sizes and hashes
```

When the data changes, bump the version in the file name (e.g. `climate-v3.bin.gz`) in `pack.py` and
`tools/manifest.py`, so browsers fetch the new file instead of a cached one.

## Terrain heights

`heights-v1.bin.gz`: `"RWH1"`, uint32 little-endian `nland`, then `int16[nland]` metres, in the same cell order as
the climate file. Source: ERA5 surface geopotential (`geopotential_at_surface`) divided by 9.80665.

# Malaria

`malaria-v1.bin.gz` holds three values per land cell: `malaria` (all), `malaria_pf` (*P. falciparum*) and
`malaria_pv` (*P. vivax*), as clinical cases per 1,000 people per year in 2025.

- Source: [Malaria Atlas Project](https://malariaatlas.org/), release 202608, layers
  `Malaria__202608_Global_Pf_Incidence_Rate` and `..._Pv_Incidence_Rate`, 2025, 5 km, from the WCS at
  `data.malariaatlas.org`. Licence CC BY 3.0, as given in the data site's metadata.
- Each 0.25° cell gets the mean of its modelled 5 km pixels. Cells outside the modelled area are "no transmission".
  P. falciparum pixels in sparsely populated parts of South America, which MAP masks out, are left out.
- These are model estimates for the resident population, averaged over 28 km. They are not travel advice: risk for
  a traveller depends on season, setting and precautions. Check WHO or national travel health advice.

Format: `"RWM1"`, uint32 header length, JSON header, then `uint8[nland]` per variable. Byte 0 is "outside the
modelled area"; otherwise `v = 10^(-3 + (b - 1) * 6 / 254)`. Rebuild with
`python3 tools/malaria/pack.py Pf_2025.tif Pv_2025.tif weekly025c.npz data` (needs `tifffile`); the download
URL is in the script.
