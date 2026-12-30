"""Compare app climate (ERA5 weekly) with station data. Usage: analyse.py VALDIR WEEKLY_NPZ OROG_NPY"""
import json, gzip, csv, sys, os, math
import numpy as np
V, NPZ, OROG = sys.argv[1:4]
d = np.load(NPZ); lsm = d['lsm']; lat = d['lat']; lon = d['lon']; orog = np.load(OROG)
land = lsm > 0.01
sites = json.load(open(f'{V}/sites.json'))
WK = np.minimum(51, np.arange(366) // 7)  # 0-based doy -> week

def find_cell(la, lo):  # same as app.js findCell(lat, lon, 4)
    row = int(np.clip(round((la - lat[0]) / (lat[1] - lat[0])), 0, len(lat) - 1))
    col = int(round((lo - lon[0]) / (lon[1] - lon[0]))) % len(lon)
    cl = math.cos(math.radians(la))
    for r in range(5):
        best = None
        for dr in range(-r, r + 1):
            for dc in range(-r, r + 1):
                if max(abs(dr), abs(dc)) != r: continue
                rr, cc = row + dr, (col + dc) % len(lon)
                if not (0 <= rr < len(lat)) or not land[rr, cc]: continue
                dd = dr * dr + (dc * cl) ** 2
                if best is None or dd < best[0]: best = (dd, rr, cc)
        if best: return best[1], best[2]
    return None

def doy0(y, m, dd):
    import datetime
    return (datetime.date(y, m, dd) - datetime.date(y, 1, 1)).days

def ghcn_weekly(path):
    acc = {e: [[] for _ in range(52)] for e in ('TMAX', 'TMIN')}
    with open(path) as f:
        for row in csv.reader(f):
            if row[2] not in acc or row[5]: continue
            y = int(row[1][:4])
            if not 1990 <= y <= 2019: continue
            acc[row[2]][WK[doy0(y, int(row[1][4:6]), int(row[1][6:8]))]].append(int(row[3]) / 10)
    out = {}
    for e, ws in acc.items():
        out[e] = np.array([np.mean(w) if len(w) >= 40 else np.nan for w in ws])
    out['years'] = None
    return out

def isd_weekly(s):
    hours = {h: np.zeros((366, 2)) for h in (0, 6, 12, 18)}
    dmax = [[] for _ in range(52)]; years = 0
    for y in range(1990, 2020):
        p = f"{V}/dl/isd/{s['usaf']}-{s['wban']}-{y}.gz"
        if not os.path.exists(p): continue
        years += 1
        day = {}
        for line in gzip.open(p, 'rt'):
            yy, m, dd, h, t = int(line[0:4]), int(line[5:7]), int(line[8:10]), int(line[11:13]), int(line[13:19])
            if t == -9999: continue
            t /= 10; k = doy0(yy, m, dd)
            if h in hours: hours[h][k] += (t, 1)
            day.setdefault(k, []).append(t)
        for k, ts in day.items():
            if len(ts) >= 16: dmax[WK[k]].append(max(ts))
    clim = np.stack([np.where(hours[h][:, 1] >= 5, hours[h][:, 0] / np.maximum(hours[h][:, 1], 1), np.nan) for h in (0, 6, 12, 18)])
    clim[:, 365] = np.where(np.isnan(clim[:, 365]), clim[:, 364], clim[:, 365])
    def weekly_max(c):
        dm = np.nanmax(c, axis=0) if not np.isnan(c).all() else None
        if np.isnan(c).any(axis=0).mean() > 0.2: return np.full(52, np.nan)  # too many gaps
        return np.array([np.nanmean(dm[WK == w]) for w in range(52)]), np.array([np.nanmean(np.nanmin(c, 0)[WK == w]) for w in range(52)])
    raw = weekly_max(clim)
    # WeatherBench2-style smoothing: +-30 day running mean of the day-of-year climatology, per hour
    pad = np.concatenate([clim[:, -30:], clim, clim[:, :30]], axis=1)
    sm = np.stack([[np.nanmean(pad[h, k:k + 61]) for k in range(366)] for h in range(4)])
    smooth = weekly_max(sm)
    return dict(years=years, m6=raw[0] if isinstance(raw, tuple) else raw, m6min=raw[1] if isinstance(raw, tuple) else raw,
                m6s=smooth[0] if isinstance(smooth, tuple) else smooth,
                dmax=np.array([np.mean(w) if len(w) >= 40 else np.nan for w in dmax]))

rows = []
for s in sites:
    cell = find_cell(s['lat'], s['lon'] % 360)
    r, c = cell
    ours = d['tmax'][:, r, c]; ours_min = d['tmin'][:, r, c]
    # neighbourhood: warmest-summer cell among land cells within 1 cell, and most-land cell
    nb = [(rr, cc % 1440) for rr in range(r - 1, r + 2) for cc in range(c - 1, c + 2) if land[rr, cc % 1440]]
    isd = isd_weekly(s)
    g = ghcn_weekly(f"{V}/dl/ghcn/{s['ghcn']}.csv") if s['ghcn'] else None
    truth = g['TMAX'] if g is not None and np.isfinite(g['TMAX']).sum() >= 45 else None
    truth_src = 'GHCN' if truth is not None else 'ISD hourly max'
    if truth is None: truth = isd['dmax']
    if np.isfinite(truth).sum() < 45: print('skip', s['label']); continue
    pk = int(np.nanargmax(truth))
    win = [(pk + k) % 52 for k in (-1, 0, 1)]  # warmest 3 weeks of the station
    f = lambda a: float(np.nanmean(a[win])) if a is not None and np.isfinite(a[win]).all() else float('nan')
    tmin_truth = g['TMIN'] if g is not None and np.isfinite(g['TMIN']).sum() >= 45 else None
    rows.append(dict(
        label=s['label'], kind=s['kind'], station=s['isd_name'], ghcn=s['ghcn_name'], truth_src=truth_src,
        lat=s['lat'], lon=s['lon'], elev=s['elev'], cell_lat=float(lat[r]), cell_lon=float(lon[c]),
        cell_lsm=float(lsm[r, c]), cell_orog=float(orog[r, c]), isd_years=isd['years'],
        peak_week=pk + 1,
        truth_peak=f(truth), method_peak=f(isd['m6']), method_smooth_peak=f(isd['m6s']), ours_peak=f(ours),
        best_neighbour_peak=max(float(np.mean(d['tmax'][win, rr, cc])) for rr, cc in nb),
        most_land_neighbour=max(nb, key=lambda x: lsm[x]) and float(np.mean(d['tmax'][win, *max(nb, key=lambda x: lsm[x])])),
        most_land_lsm=float(max(lsm[x] for x in nb)),
        annual_tmax_bias=float(np.nanmean(ours - truth)),
        annual_tmin_bias=float(np.nanmean(ours_min - tmin_truth)) if tmin_truth is not None else float('nan'),
        ours_weekly=[round(float(x), 1) for x in ours], truth_weekly=[None if np.isnan(x) else round(float(x), 1) for x in truth],
        method_weekly=[None if np.isnan(x) else round(float(x), 1) for x in isd['m6']],
    ))
    x = rows[-1]
    print(f"{x['label']:22s} {x['kind']:8s} truth {x['truth_peak']:5.1f} method {x['method_peak']:5.1f}/{x['method_smooth_peak']:5.1f} ours {x['ours_peak']:5.1f} "
          f"lsm {x['cell_lsm']:.2f} dz {x['cell_orog'] - x['elev']:+5.0f} nbmax {x['best_neighbour_peak']:5.1f}", flush=True)
json.dump(rows, open(f'{V}/results.json', 'w'), indent=1)
