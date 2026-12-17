# Weekly temperature climatology

Three files with a global climatology of 2 m air temperature, one value per grid cell for each of 52 weeks:

| File | Content |
|---|---|
| `t2m_weekly_mean.bin` | weekly average of the daily mean temperature |
| `t2m_weekly_max.bin` | weekly average of the daily max (approximate, see below) |
| `t2m_weekly_min.bin` | weekly average of the daily min (approximate, see below) |

Each file is 6.8 MB raw and about 1.9 MB with gzip. GitHub Pages serves it compressed.

## Source

ERA5 reanalysis, 1990–2019, from the WeatherBench2 hourly climatology published by Google Research:
`gs://weatherbench2/datasets/era5-hourly-climatology/1990-2019_6h_512x256_equiangular_conservative.zarr`.
Grid: 512 × 256 cells (0.703°, about 78 km at the equator). It covers land and sea.

Attribution: *Contains modified Copernicus Climate Change Service information (ERA5), via WeatherBench2.*

**Max/min caveat:** the source has four values per day (00, 06, 12 and 18 UTC), so the daily max and min are the
largest and smallest of those four. This underestimates the real daily range, usually by 1–4 °C, depending on
how the four times fall in local time.

## Binary format

```
bytes 0..3   "RWT1"
bytes 4..7   uint32 little-endian: header length N
bytes 8..8+N JSON header (padded with spaces)
rest         uint8[52][nlat][nlon]   week-major, rows north→south, columns west→east
```

- Decoding a value: `°C = byte * scale + offset`, with scale 0.5 and offset −70.
- Cell centres: `lat = lat_first + row * lat_step` (`lat_step` is negative) and `lon = lon_first + col * lon_step`.
- Weeks use the same bins as the charts in `app.js`: `week = min(51, floor((dayOfYear - 1) / 7)) + 1`.

JS sketch:

```js
const buf = await (await fetch('data/t2m_weekly_mean.bin')).arrayBuffer();
const n = new DataView(buf).getUint32(4, true);
const hdr = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n)));
const grid = new Uint8Array(buf, 8 + n);              // store `buf` in IndexedDB as-is
const value = (week, row, col) => grid[(week - 1) * hdr.nlat * hdr.nlon + row * hdr.nlon + col] * hdr.scale + hdr.offset;
```

## Rebuilding

Scripts are in `tools/temperature-data/`. Run them from a scratch directory:

```
tools/temperature-data/download.sh                          # ~440 MB into ./chunks
python3 tools/temperature-data/reduce.py chunks             # writes ./weekly.npz
python3 tools/temperature-data/pack.py weekly.npz data      # writes the .bin files
python3 tools/temperature-data/check.py data                # spot-check a few cities
```

Requirements: `numpy`, `numcodecs`, and `pillow` for `preview.py`.
