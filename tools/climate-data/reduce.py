"""Stream the WeatherBench2 ERA5 1990-2019 6-hourly climatology (0.25 deg) and reduce it to 52 weekly values.
Output: weekly025.npz with tmax, tmin, tmean, rain_mm (per week), rain_days (per week), lsm, lat, lon."""
import numpy as np, numcodecs, urllib.request, sys, time
from concurrent.futures import ThreadPoolExecutor
B = 'https://storage.googleapis.com/weatherbench2/datasets/era5-hourly-climatology/1990-2019_6h_1440x721.zarr'
E = 'https://storage.googleapis.com/weatherbench2/datasets/era5/1959-2022-6h-1440x721.zarr'
blosc = numcodecs.Blosc()
NLAT, NLON = 721, 1440

def get(url, dtype, shape):
    for attempt in range(5):
        try:
            raw = urllib.request.urlopen(url, timeout=120).read()
            return np.frombuffer(blosc.decode(raw), dtype=dtype).reshape(shape)
        except Exception as e:
            print('retry', url, e, flush=True); time.sleep(2 + 3 * attempt)
    raise RuntimeError(url)

lat = get(f'{B}/latitude/0', '<f4', (NLAT,)).astype(np.float64)
lon = get(f'{B}/longitude/0', '<f4', (NLON,)).astype(np.float64)
lsm = get(f'{E}/land_sea_mask/0.0', '<f4', (NLAT, NLON))
lat_e = get(f'{E}/latitude/0', '<f4', (NLAT,))
assert np.allclose(lat, lat_e), 'land mask grid differs'
print('lat', lat[0], lat[-1], 'lon', lon[0], lon[-1], 'land cells', (lsm > 0.01).sum(), flush=True)

doy = np.arange(1, 367)
week_of_doy = np.minimum(51, (doy - 1) // 7)
ndays = np.bincount(week_of_doy, minlength=52).astype(np.float32)
acc = {k: np.zeros((52, NLAT, NLON), np.float32) for k in ['tmax', 'tmin', 'tmean', 'rain', 'wet']}

def chunk(var, k):
    a = get(f'{B}/{var}/0.{k}.0.0', '<f4', (3, 3, NLAT, NLON))
    b = get(f'{B}/{var}/1.{k}.0.0', '<f4', (3, 3, NLAT, NLON))[:1]
    return np.concatenate([a, b], axis=0)          # 4 hours, 3 days, lat, lon

t0 = time.time()
with ThreadPoolExecutor(8) as ex:
    for var in ['2m_temperature', 'total_precipitation_24hr', 'total_precipitation_24hr_seeps_dry_fraction']:
        for k, c in enumerate(ex.map(lambda k: chunk(var, k), range(122))):
            for j in range(3):
                d = k * 3 + j                      # 0-based day of year
                w = week_of_doy[d]
                day = c[:, j]
                if var == '2m_temperature':
                    acc['tmax'][w] += day.max(0) - 273.15
                    acc['tmin'][w] += day.min(0) - 273.15
                    acc['tmean'][w] += day.mean(0) - 273.15         # mean of the 4 samples: the daily average
                elif var == 'total_precipitation_24hr':
                    acc['rain'][w] += day.mean(0) * 1000.0          # mm per day
                else:
                    acc['wet'][w] += 1.0 - day.mean(0)              # probability of a wet day (>= 0.25 mm)
            if k % 20 == 0: print(var, k, f'{time.time() - t0:.0f}s', flush=True)
out = dict(
    tmax=acc['tmax'] / ndays[:, None, None], tmin=acc['tmin'] / ndays[:, None, None],
    tmean=acc['tmean'] / ndays[:, None, None],
    rain_mm=acc['rain'] / ndays[:, None, None] * 7.0, rain_days=acc['wet'] / ndays[:, None, None] * 7.0,
)
for k, v in out.items(): print(k, 'range', float(np.nanmin(v)), float(np.nanmax(v)), 'nan', int(np.isnan(v).sum()))
np.savez(sys.argv[1], lat=lat, lon=lon, lsm=lsm, **out)
print('done', f'{time.time() - t0:.0f}s')
