import pickle, numpy as np
D = pickle.load(open('fitdata.pkl', 'rb'))
wk = np.arange(52); doy = wk * 7 + 3.5
decl = np.radians(23.44) * np.sin(2 * np.pi * (doy - 81) / 365)
def feats(lat, lon, m6, n6, kind):
    r = m6 - n6
    lst = (np.arange(4) * 6 + lon / 15) % 24
    circ = lambda t: np.min(np.minimum(abs(lst - t), 24 - abs(lst - t)))
    sun = np.cos(np.radians(lat) - decl)       # sin of noon sun elevation
    # day length (hours), for the time of sunrise
    cosw = np.clip(-np.tan(np.radians(lat)) * np.tan(decl), -1, 1); dl = 2 * np.degrees(np.arccos(cosw)) / 15
    rise = 12 - dl / 2
    dmin = np.array([np.min(np.minimum(abs(lst - t), 24 - abs(lst - t))) for t in rise])
    pmax = circ(14.5) ** 2 * np.ones(52)
    anom = m6 - m6.mean()
    if kind == 'max': cols = [np.ones(52), r, pmax, pmax * r, sun, anom]
    else: cols = [np.ones(52), r, dmin ** 2, dmin ** 2 * r, sun, anom]
    return np.stack(cols, 1)
for kind, base, truth in (('max', 'm6', 'tx'), ('min', 'n6', 'tn')):
    X = [feats(d['lat'], d['lon'], d['m6'], d['n6'], kind) for d in D]
    Y = [d[truth] - d[base] for d in D]
    def fit(idx):
        x = np.concatenate([X[i] for i in idx]); y = np.concatenate([Y[i] for i in idx]); ok = np.isfinite(y)
        return np.linalg.lstsq(x[ok], y[ok], rcond=None)[0]
    allc = fit(range(len(D)))
    err0, err = [], []
    for i in range(len(D)):
        c = fit([j for j in range(len(D)) if j != i])
        e = X[i] @ c - Y[i]; ok = np.isfinite(e)
        err.append(e[ok]); err0.append(-Y[i][ok])
    e = np.concatenate(err); e0 = np.concatenate(err0)
    print(kind, 'coef', np.round(allc, 3))
    print(f'  uncorrected: bias {e0.mean():+.2f} mean abs {abs(e0).mean():.2f} | corrected (leave-one-station-out): bias {e.mean():+.2f} mean abs {abs(e).mean():.2f} p90 {np.quantile(abs(e), .9):.2f}')
    # summer-peak only
    pk = [int(np.nanargmax(d['tx'])) for d in D]
    ep = np.array([err[i][min(pk[i], len(err[i]) - 1)] for i in range(len(D))])
    print(f'  warmest week, corrected: bias {ep.mean():+.2f} mean abs {abs(ep).mean():.2f}')
    np.save(f'coef_{kind}.npy', allc)
