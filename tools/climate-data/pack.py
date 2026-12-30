"""Pack the corrected weekly grid (correct.py output) into the gzipped files the app downloads once:
climate-v3.bin.gz and heights-v1.bin.gz. Run tools/manifest.py afterwards."""
import numpy as np, json, struct, gzip, sys, os
src, outdir = sys.argv[1], sys.argv[2]
d = np.load(src)
lat, lon, lsm = d['lat'], d['lon'], d['lsm']
assert lat[0] > lat[-1]                                        # rows already north -> south
order = np.argsort(np.where(lon >= 180, lon - 360, lon))       # columns west -> east from -180
lon2 = np.where(lon >= 180, lon - 360, lon)[order]
fix = lambda a: a[..., order]
mask = fix(lsm) > 0.01                                         # any land in the cell
nland = int(mask.sum())
VARS = [  # name, encode(values)->float code, decode formula for the header
    ('tmax', lambda v: (v + 70) * 2, 'v = b * 0.5 - 70', 'degC', 'weekly mean of daily max 2 m temperature (max of 00/06/12/18 UTC, corrected to daily max, see correct.py)'),
    ('tmin', lambda v: (v + 70) * 2, 'v = b * 0.5 - 70', 'degC', 'weekly mean of daily min 2 m temperature (min of 00/06/12/18 UTC, corrected to daily min, see correct.py)'),
    ('tmean', lambda v: (v + 70) * 2, 'v = b * 0.5 - 70', 'degC', 'weekly mean of daily average 2 m temperature (mean of 00/06/12/18 UTC)'),
    ('rain_mm', lambda v: np.sqrt(np.maximum(v, 0)) * 9, 'v = (b / 9)^2', 'mm/week', 'mean precipitation total per week'),
    ('rain_days', lambda v: v * 36, 'v = b / 36', 'days/week', 'mean number of days per week with >= 0.25 mm precipitation'),
]
blocks, maxerr = [], {}
for name, enc, *_ in VARS:
    v = fix(d[name])[:, mask]                                  # week, land cell (row-major order)
    q = np.clip(np.round(enc(v)), 0, 255).astype(np.uint8)
    q[1:] = (q[1:].astype(np.int16) - q[:-1]).astype(np.uint8)   # week-to-week deltas (mod 256) compress 2x better
    blocks.append(q.tobytes())
hdr = {
    'format': 'reisewetter-climate', 'version': 3,
    'nlat': len(lat), 'nlon': len(lon2), 'lat_first': float(lat[0]), 'lat_step': float(lat[1] - lat[0]),
    'lon_first': float(lon2[0]), 'lon_step': float(lon2[1] - lon2[0]),
    'grid': 'cell centres; lat = lat_first + row*lat_step, lon = lon_first + col*lon_step; rows north->south',
    'weeks': 52, 'week_binning': 'week = min(51, floor((dayofyear-1)/7)) + 1',
    'nland': nland,
    'layout': 'mask bitset (nlat*nlon bits, row-major, LSB first), then per variable uint8[52][nland] where week 1 holds codes b and weeks 2..52 hold (b[w] - b[w-1]) mod 256; land cells in row-major order',
    'variables': [{'name': n, 'decode': dec, 'units': u, 'description': desc} for n, _, dec, u, desc in VARS],
    'period': '1990-2019',
    'source': 'ERA5 reanalysis hourly climatology 1990-2019 (WeatherBench2, gs://weatherbench2/datasets/era5-hourly-climatology/1990-2019_6h_1440x721.zarr); land-sea mask from gs://weatherbench2/datasets/era5/1959-2022-6h-1440x721.zarr',
    'attribution': 'Contains modified Copernicus Climate Change Service information (ERA5), via WeatherBench2 (Google Research)',
}
hb = json.dumps(hdr, separators=(',', ':')).encode()
hb += b' ' * (-(len(hb) + 8) % 8)
bits = np.packbits(mask.ravel(), bitorder='little').tobytes()
blob = b'RWC1' + struct.pack('<I', len(hb)) + hb + bits + b''.join(blocks)
gz = gzip.compress(blob, 9, mtime=0)
os.makedirs(outdir, exist_ok=True)
open(os.path.join(outdir, 'climate-v3.bin.gz'), 'wb').write(gz)
print(f'land cells {nland}, raw {len(blob)/1e6:.1f} MB, gzip {len(gz)/1e6:.1f} MB')

# Mean terrain height of each land cell (ERA5 surface geopotential / g), same cell order: 'RWH1',
# uint32 nland, int16[nland] metres. The app compares it with a marker's own altitude.
h = np.round(fix(d['orog'])[mask]).astype('<i2')
hblob = b'RWH1' + struct.pack('<I', nland) + h.tobytes()
hgz = gzip.compress(hblob, 9, mtime=0)
open(os.path.join(outdir, 'heights-v1.bin.gz'), 'wb').write(hgz)
print(f'heights gzip {len(hgz)/1e6:.2f} MB')
