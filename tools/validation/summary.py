import json, sys, numpy as np, gzip, os, datetime
V = sys.argv[1]
R = json.load(open(f'{V}/results.json'))
WK = np.minimum(51, np.arange(366) // 7)
print('Warmest 3 weeks, mean bias in K (ours - station). method = our 6-hourly method applied to station obs; grid = ours - method')
for kind in ('inland', 'coast', 'mountain'):
    rs = [r for r in R if r['kind'] == kind]
    tot = np.array([r['ours_peak'] - r['truth_peak'] for r in rs])
    meth = np.array([r['method_smooth_peak'] - r['truth_peak'] for r in rs])
    grid = np.array([r['ours_peak'] - r['method_smooth_peak'] for r in rs])
    nb = np.array([r['best_neighbour_peak'] - r['truth_peak'] for r in rs])
    ann = np.array([r['annual_tmax_bias'] for r in rs]); annmin = np.array([r['annual_tmin_bias'] for r in rs])
    print(f"{kind:9s} n={len(rs):2d} total {np.nanmean(tot):+.1f} (median {np.nanmedian(tot):+.1f}, worst {np.nanmin(tot):+.1f})  method {np.nanmean(meth):+.1f}  grid {np.nanmean(grid):+.1f}"
          f"  | annual tmax {np.nanmean(ann):+.1f} tmin {np.nanmean(annmin):+.1f} | best neighbour cell total {np.nanmean(nb):+.1f}")
# Fit: grid error vs land fraction and terrain-height mismatch (coast + mountain, excluding peaks above the cell)
X, y = [], []
for r in R:
    g = r['ours_peak'] - r['method_smooth_peak']
    if np.isfinite(g): X.append([1, 1 - r['cell_lsm'], (r['cell_orog'] - r['elev']) / 1000]); y.append(g)
X, y = np.array(X), np.array(y)
c, *_ = np.linalg.lstsq(X, y, rcond=None)
print('grid error ~ %+.1f %+.1f*sea_fraction %+.1f*dz_km  (r2 %.2f)' % (*c, 1 - ((y - X @ c) ** 2).sum() / ((y - y.mean()) ** 2).sum()))
