"""Reduce Malaria Atlas Project incidence rasters (5 km) to the app's 0.25 deg land cells.

Inputs: the 2025 layers of Malaria__202608_Global_Pf_Incidence_Rate and ..._Pv_Incidence_Rate, fetched with
  https://data.malariaatlas.org/geoserver/ows?service=WCS&version=2.0.1&request=GetCoverage
      &coverageId=<id>&subset=time(%222025-01-01T00:00:00.000Z%22)&format=image/tiff
Bands: 0 = mean estimate (cases per person per year), 1 = mask (1 = sparsely populated, left out),
2/3 = lower/upper bound. -9999 = outside the modelled (endemic) area.
Each 0.25 deg cell gets the mean of its modelled 5 km pixels; cells without any are 'no transmission'.
Output: malaria-v1.bin.gz ('RWM1', uint32 header length, JSON header, then uint8[nland] per variable).
Usage: pack.py Pf.tif Pv.tif weekly025c.npz outdir"""
import sys, os, json, gzip, struct
import numpy as np, tifffile

pf_path, pv_path, npz, outdir = sys.argv[1:5]
d = np.load(npz)
lon = d['lon']
order = np.argsort(np.where(lon >= 180, lon - 360, lon))
mask = d['lsm'][:, order] > 0.01                       # same land cells as the climate file
NLAT, NLON = mask.shape

def to_cells(path):
    a = tifffile.imread(path, out='memmap')
    est, sparse = np.asarray(a[:, :, 0]), np.asarray(a[:, :, 1])
    valid = (est != -9999) & (sparse != 1)
    est = np.where(valid, est * 1000, 0)               # cases per 1,000 people per year
    # pixel grid: 1/24 deg, rows from 85N, cols from 180W. Cell (row, col) is centred at
    # (90 - row/4, -180 + col/4), so its pixels start at row 6*row - 123 and col 6*col - 3.
    top = 123                                           # pad north to 90.125N
    est = np.pad(est, ((top, 0), (0, 0))); valid = np.pad(valid, ((top, 0), (0, 0)))
    rows = NLAT * 6
    est = np.pad(est, ((0, max(0, rows - est.shape[0])), (0, 0)))[:rows]
    valid = np.pad(valid, ((0, max(0, rows - valid.shape[0])), (0, 0)))[:rows]
    est, valid = np.roll(est, 3, axis=1), np.roll(valid, 3, axis=1)   # start at 180.125W
    s = est.reshape(NLAT, 6, NLON, 6).sum((1, 3)); n = valid.reshape(NLAT, 6, NLON, 6).sum((1, 3))
    return np.where(n > 0, s / np.maximum(n, 1), np.nan)

pf, pv = to_cells(pf_path), to_cells(pv_path)
total = np.where(np.isnan(pf) & np.isnan(pv), np.nan, np.nan_to_num(pf) + np.nan_to_num(pv))

# Code 0 = no transmission modelled; 1..255 = log scale from 0.001 to 1000 cases per 1,000 per year.
LO, HI = -3.0, 3.0
def encode(v):
    c = 1 + np.round((np.log10(np.clip(v, 10 ** LO, 10 ** HI)) - LO) / (HI - LO) * 254)
    return np.where(np.isnan(v), 0, c).astype(np.uint8)

variables = [('malaria', total, 'P. falciparum + P. vivax'), ('malaria_pf', pf, 'P. falciparum'), ('malaria_pv', pv, 'P. vivax')]
hdr = {
    'format': 'reisewetter-malaria', 'version': 1, 'nland': int(mask.sum()), 'year': 2025,
    'units': 'clinical cases per 1,000 people per year',
    'decode': f'b = 0: outside the modelled area; else v = 10^({LO} + (b - 1) * {(HI - LO) / 254})',
    'variables': [{'name': n, 'description': desc} for n, _, desc in variables],
    'source': 'Malaria Atlas Project, release 202608: Global Pf and Pv Incidence Rate, 2025, 5 km; mean per 0.25 deg cell',
    'attribution': 'Malaria Atlas Project (malariaatlas.org), CC BY 3.0',
}
hb = json.dumps(hdr, separators=(',', ':')).encode()
blob = b'RWM1' + struct.pack('<I', len(hb)) + hb + b''.join(encode(v)[mask].tobytes() for _, v, _ in variables)
gz = gzip.compress(blob, 9, mtime=0)
os.makedirs(outdir, exist_ok=True)
open(os.path.join(outdir, 'malaria-v1.bin.gz'), 'wb').write(gz)
for n, v, _ in variables:
    land = v[mask]
    print(n, 'cells with transmission', int(np.isfinite(land).sum()), 'median', float(np.nanmedian(land)), 'max', float(np.nanmax(land)))
print(f'gzip {len(gz) / 1e6:.2f} MB')
# spot checks (cell centres)
for name, la, lo in [('Lagos', 6.5, 3.4), ('Kinshasa', -4.3, 15.3), ('Manaus', -3.1, -60.0), ('Berlin', 52.5, 13.4), ('Mombasa', -4.05, 39.67), ('Delhi', 28.6, 77.2)]:
    r, c = round((90 - la) * 4), round((lo + 180) * 4) % NLON
    print(f'  {name:9s} total {total[r, c]:.3g}  pf {pf[r, c]:.3g}  pv {pv[r, c]:.3g}')
