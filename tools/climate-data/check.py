"""Decode the packed file the same way the app does and print a few known places."""
import numpy as np, json, struct, gzip, sys
b = gzip.decompress(open(sys.argv[1], 'rb').read())
n = struct.unpack('<I', b[4:8])[0]; h = json.loads(b[8:8+n]); p = 8 + n
NL, NO = h['nlat'], h['nlon']; nb = (NL * NO + 7) // 8
mask = np.unpackbits(np.frombuffer(b[p:p+nb], np.uint8), bitorder='little')[:NL*NO].astype(bool); p += nb
idx = np.full(NL * NO, -1); idx[mask] = np.arange(mask.sum())
dec = {'tmax': lambda q: q * 0.5 - 70, 'tmin': lambda q: q * 0.5 - 70, 'tmean': lambda q: q * 0.5 - 70, 'rain_mm': lambda q: (q / 9) ** 2, 'rain_days': lambda q: q / 36}
V = {}
for v in h['variables']:
    q = np.frombuffer(b[p:p + 52 * h['nland']], np.uint8).reshape(52, -1); q = (np.cumsum(q.astype(np.int64), axis=0) % 256).astype(float); V[v['name']] = dec[v['name']](q); p += 52 * h['nland']
assert p == len(b)
def at(la, lo):
    r = round((la - h['lat_first']) / h['lat_step']); c = round((lo - h['lon_first']) / h['lon_step']) % NO
    return idx[r * NO + c]
print('place        week  tmax  tmin tmean  rain_mm rain_days')
for name, la, lo in [('Berlin', 52.52, 13.40), ('London', 51.5, -0.12), ('Dubai', 25.20, 55.27), ('Sydney', -33.87, 151.21), ('Bangkok', 13.75, 100.5), ('Mumbai', 19.08, 72.88), ('Denver', 39.74, -104.99)]:
    i = at(la, lo)
    if i < 0: print(name, 'sea cell'); continue
    for w in (2, 29):
        print(f'{name:10s} {w:4d} {V["tmax"][w-1,i]:5.1f} {V["tmin"][w-1,i]:5.1f} {V["tmean"][w-1,i]:5.1f} {V["rain_mm"][w-1,i]:8.1f} {V["rain_days"][w-1,i]:6.2f}')
print('annual rain mm: Berlin %.0f London %.0f Mumbai %.0f' % tuple(V['rain_mm'][:, at(*c)].sum() for c in [(52.52, 13.4), (51.5, -0.12), (19.08, 72.88)]))
