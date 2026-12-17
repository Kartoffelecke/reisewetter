import numpy as np, json, struct, sys
def load(p):
    b = open(p, 'rb').read(); assert b[:4] == b'RWT1'
    n = struct.unpack('<I', b[4:8])[0]; h = json.loads(b[8:8+n])
    a = np.frombuffer(b[8+n:], np.uint8).reshape(52, h['nlat'], h['nlon']) * h['scale'] + h['offset']
    return h, a
D = sys.argv[1]
H = {v: load(f'{D}/t2m_weekly_{v}.bin') for v in ['min', 'mean', 'max']}
def at(v, lat, lon, wk):
    h, a = H[v]
    i = int(round((lat - h['lat_first']) / h['lat_step'])); j = int(round((lon - h['lon_first']) / h['lon_step'])) % h['nlon']
    return a[wk - 1, i, j]
for name, la, lo in [('Berlin', 52.52, 13.40), ('Dubai', 25.20, 55.27), ('Sydney', -33.87, 151.21), ('Reykjavik', 64.15, -21.94), ('Bangkok', 13.75, 100.5)]:
    print(f'{name:10s}', '  '.join(f'wk{w:2d}: {at("min",la,lo,w):5.1f}/{at("mean",la,lo,w):5.1f}/{at("max",la,lo,w):5.1f}' for w in (2, 29)))
