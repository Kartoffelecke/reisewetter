"""Fit correction of the 6-hourly method (max/min of 4 smoothed climatological samples) to true daily max/min."""
import json, gzip, os, csv, datetime, numpy as np, pickle
R = {r['label']: r for r in json.load(open('results.json'))}
sites = [s for s in json.load(open('sites.json')) if s['label'] in R and R[s['label']]['truth_src'] == 'GHCN']
WK = np.minimum(51, np.arange(366) // 7)
def doy0(y, m, d): return (datetime.date(y, m, d) - datetime.date(y, 1, 1)).days
data = []
for s in sites:
    acc = np.zeros((4, 366, 2))
    for y in range(1990, 2020):
        p = f"dl/isd/{s['usaf']}-{s['wban']}-{y}.gz"
        if not os.path.exists(p): continue
        for line in gzip.open(p, 'rt'):
            h = int(line[11:13]); t = int(line[13:19])
            if h % 6 or t == -9999: continue
            acc[h // 6, doy0(int(line[0:4]), int(line[5:7]), int(line[8:10]))] += (t / 10, 1)
    if (acc[:, :, 1] < 5).mean() > 0.2: continue
    cl = acc[:, :, 0] / np.maximum(acc[:, :, 1], 1)
    pad = np.concatenate([cl[:, -30:], cl, cl[:, :30]], 1)
    cl = np.stack([np.convolve(pad[h], np.ones(61) / 61, 'valid') for h in range(4)])
    m6 = np.array([cl.max(0)[WK == w].mean() for w in range(52)]); n6 = np.array([cl.min(0)[WK == w].mean() for w in range(52)])
    tr = {e: [[] for _ in range(52)] for e in ('TMAX', 'TMIN')}
    for row in csv.reader(open(f"dl/ghcn/{s['ghcn']}.csv")):
        if row[2] in tr and not row[5] and 1990 <= int(row[1][:4]) <= 2019:
            tr[row[2]][WK[doy0(int(row[1][:4]), int(row[1][4:6]), int(row[1][6:8]))]].append(int(row[3]) / 10)
    tx = np.array([np.mean(v) if len(v) >= 40 else np.nan for v in tr['TMAX']]); tn = np.array([np.mean(v) if len(v) >= 40 else np.nan for v in tr['TMIN']])
    data.append(dict(label=s['label'], lat=s['lat'], lon=s['lon'], m6=m6, n6=n6, tx=tx, tn=tn))
    print(s['label'], flush=True)
pickle.dump(data, open('fitdata.pkl', 'wb'))
