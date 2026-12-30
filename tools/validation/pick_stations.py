"""Pick ISD + GHCN station pairs for a named list of sites."""
import csv, json, math, sys
D = sys.argv[1]
SITES = [  # (label, ISD name pattern, ISD country, kind)
 ('Samsun', 'SAMSUN', 'TU', 'coast'), ('Ordu', 'ORDU', 'TU', 'coast'), ('Giresun', 'GIRESUN', 'TU', 'coast'),
 ('Trabzon', 'TRABZON', 'TU', 'coast'), ('Rize', 'RIZE', 'TU', 'coast'), ('Sinop', 'SINOP', 'TU', 'coast'),
 ('Antalya', 'ANTALYA', 'TU', 'coast'), ('Izmir', 'IZMIR/GUZELYALI', 'TU', 'coast'),
 ('Lisbon', 'LISBOA', 'PO', 'coast'), ('Porto', 'PORTO/SERRA', 'PO', 'coast'), ('Porto Santo (island)', 'PORTO SANTO', 'PO', 'coast'),
 ('Naples', 'NAPOLI', 'IT', 'coast'), ('Genoa', 'GENOVA SESTRI', 'IT', 'coast'), ('Split', 'SPLIT', 'HR', 'coast'),
 ('Marseille', 'MARSEILLE', 'FR', 'coast'), ('Nice', 'NICE', 'FR', 'coast'), ('Brest', 'BREST', 'FR', 'coast'),
 ('Bergen', 'BERGEN/FLORIDA', 'NO', 'coast'), ('Aberdeen', 'ABERDEEN DYCE', 'GB', 'coast'), ('Athens', 'ATHINAI', 'GR', 'coast'),
 ('Tel Aviv', 'BEN GURION', 'IS', 'coast'), ('Alexandria', 'ALEXANDRIA', 'EG', 'coast'),
 ('San Francisco', 'SAN FRANCISCO INTERNATIONAL', 'US', 'coast'), ('Los Angeles', 'LOS ANGELES INTERNATIONAL', 'US', 'coast'),
 ('San Diego', 'SAN DIEGO INTERNATIONAL', 'US', 'coast'), ('Seattle', 'SEATTLE-TACOMA', 'US', 'coast'),
 ('Boston', 'GEN E L LOGAN', 'US', 'coast'), ('Miami', 'MIAMI INTERNATIONAL', 'US', 'coast'), ('Honolulu', 'HONOLULU', 'US', 'coast'),
 ('Lima', 'JORGE CHAVEZ', 'PE', 'coast'), ('Cape Town', 'CAPE TOWN', 'SF', 'coast'), ('Sydney', 'SYDNEY (OBSERVATORY', 'AS', 'coast'),
 ('Perth', 'PERTH METRO', 'AS', 'coast'), ('Wellington', 'WELLINGTON', 'NZ', 'coast'), ('Mumbai', 'BOMBAY / COLABA', 'IN', 'coast'),
 ('Hong Kong', 'HONG KONG INTL', 'HK', 'coast'), ('Tokyo', 'TOKYO', 'JA', 'coast'), ('Vancouver', 'VANCOUVER INTL', 'CA', 'coast'),
 ('Innsbruck', 'INNSBRUCK', 'AU', 'mountain'), ('Davos', 'DAVOS', 'CH', 'mountain'), ('Saentis', 'SAENTIS', 'CH', 'mountain'),
 ('Zugspitze', 'ZUGSPITZE', 'GM', 'mountain'), ('Sion', 'SION', 'CH', 'mountain'), ('Bolzano', 'BOLZANO', 'IT', 'mountain'),
 ('Denver', 'DENVER INTERNATIONAL', 'US', 'mountain'), ('Salt Lake City', 'SALT LAKE CITY', 'US', 'mountain'),
 ('Flagstaff', 'FLAGSTAFF', 'US', 'mountain'), ('Mexico City', 'MEXICO CITY', 'MX', 'mountain'),
 ('Bogota', 'EL DORADO', 'CO', 'mountain'), ('Quito', 'QUITO', 'EC', 'mountain'), ('La Paz', 'EL ALTO', 'BL', 'mountain'),
 ('Nairobi', 'JOMO KENYATTA', 'KE', 'mountain'), ('Kathmandu', 'TRIBHUVAN', 'NP', 'mountain'), ('Lhasa', 'LHASA', 'CN', 'mountain'),
 ('Erzurum', 'ERZURUM', 'TU', 'mountain'), ('Tehran', 'MEHRABAD', 'IR', 'mountain'), ('Johannesburg', 'JOHANNESBURG', 'SF', 'mountain'),
 ('Berlin', 'BERLIN/DAHLEM', 'GM', 'inland'), ('Madrid', 'MADRID RETIRO', 'SP', 'inland'), ('Warsaw', 'WARSZAWA', 'PL', 'inland'),
 ('Budapest', 'BUDAPEST', 'HU', 'inland'), ('Moscow', 'MOSKVA', 'RS', 'inland'), ('Kyiv', 'BORYSPIL', 'UP', 'inland'),
 ('Ankara', 'ANKARA/CENTRAL', 'TU', 'inland'), ('Chicago', "CHICAGO O'HARE", 'US', 'inland'),
 ('Kansas City', 'KANSAS CITY INTERNATIONAL', 'US', 'inland'), ('Dallas', 'DALLAS/FT WORTH', 'US', 'inland'),
 ('Paris', 'ORLY', 'FR', 'inland'), ('Vienna', 'WIEN/HOHE WARTE', 'AU', 'inland'), ('Bucharest', 'BUCURESTI', 'RO', 'inland'),
]
isd = list(csv.DictReader(open(f'{D}/isd-history.csv')))
def ov(r):  # years overlapping 1990-2019
    try: b, e = int(r['BEGIN'][:4]), int(r['END'][:4])
    except: return 0
    return max(0, min(e, 2019) - max(b, 1990) + 1)
# GHCN stations with TMAX years in 1990-2019
inv = {}
for line in open(f'{D}/ghcnd-inventory.txt'):
    sid, el, a, b = line[:11], line[31:35], int(line[36:40]), int(line[41:45])
    if el == 'TMAX': inv[sid] = max(0, min(b, 2019) - max(a, 1990) + 1)
gh = []
for line in open(f'{D}/ghcnd-stations.txt'):
    sid = line[:11]
    if inv.get(sid, 0) >= 15: gh.append((sid, float(line[12:20]), float(line[21:30]), float(line[31:37]), line[41:71].strip()))
def km(a, b, c, d):
    return 111.2 * math.hypot(a - c, (b - d) * math.cos(math.radians(a)))
out = []
for label, pat, ctry, kind in SITES:
    cands = [r for r in isd if r['CTRY'] == ctry and pat in r['STATION NAME'] and r['LAT'] and ov(r) >= 8]
    if not cands: print('NO ISD', label); continue
    r = max(cands, key=ov)
    lat, lon, elev = float(r['LAT']), float(r['LON']), float(r['ELEV(M)'] or 'nan')
    g = min(gh, key=lambda s: km(lat, lon, s[1], s[2]))
    d = km(lat, lon, g[1], g[2])
    if d > 15: print('NO GHCN near', label, g, round(d)); g = None
    out.append(dict(label=label, kind=kind, usaf=r['USAF'], wban=r['WBAN'], isd_name=r['STATION NAME'], lat=lat, lon=lon, elev=elev,
                    isd_years=ov(r), begin=r['BEGIN'], end=r['END'],
                    ghcn=g[0] if g else None, ghcn_name=g[4] if g else None, ghcn_km=round(d, 1), ghcn_years=inv.get(g[0]) if g else None))
    print(label, r['USAF'], r['WBAN'], r['STATION NAME'], ov(r), '|', g and g[0], g and g[4], round(d, 1), g and inv[g[0]])
json.dump(out, open(f'{D}/../sites.json', 'w'), indent=1)
