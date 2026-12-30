"""Correct the 6-hourly daily max/min of weekly025.npz towards true daily max/min.

The ERA5 climatology has 4 samples per day (00/06/12/18 UTC), so 'max of 4' misses the afternoon
peak and 'min of 4' the dawn minimum: compared with 50 GHCN stations, tmax was 1.5 K too low on
average (2.5 K in summer) and tmin 1.8 K too high. The correction below was fitted on station data
(tools/validation/fit_correction.py) and reduces the mean absolute error to 0.7 K (tmax) and
0.8 K (tmin) in leave-one-station-out tests. Features: daily range of the 4 samples, how far the
samples are from the usual time of the peak (14:30) or of sunrise in local solar time, noon sun
height, and the week's anomaly to the annual mean.

The daily average (tmean) needs no correction: at 11 stations the mean of these 4 samples was within
0.4 K of the 24-hour mean (0.12 K on average). It is only kept between the corrected min and max.

Usage: correct.py weekly025.npz era5_orography.npy out.npz"""
import sys
import numpy as np

COEF_MAX = [0.915, -0.041, 0.038, 0.010, 0.761, 0.020]
COEF_MIN = [-0.532, -0.294, -0.126, 0.007, 1.072, 0.076]

src, orog_path, out = sys.argv[1:4]
d = dict(np.load(src))
lat, lon = d['lat'], d['lon']
tmax, tmin = d['tmax'].astype(np.float64), d['tmin'].astype(np.float64)   # week, lat, lon

doy = np.arange(52) * 7 + 3.5
decl = np.radians(23.44) * np.sin(2 * np.pi * (doy - 81) / 365)
LAT = np.radians(lat)[None, :, None]
DEC = decl[:, None, None]
sun = np.clip(np.cos(LAT - DEC), 0, 1)                              # sin of noon sun elevation
lst = (np.arange(4)[:, None] * 6 + lon[None, :] / 15) % 24           # local solar time of the samples
def nearest(target):                                                  # hours from target to nearest sample
    diff = np.abs(lst[:, None, None, :] - target[None])
    return np.min(np.minimum(diff, 24 - diff), axis=0)
cosw = np.clip(-np.tan(LAT) * np.tan(DEC), -1, 1)
sunrise = 12 - np.degrees(np.arccos(cosw)) / 15                       # week, lat, 1
p_max = nearest(np.full((1, 1, 1), 14.5)) ** 2                        # 1, 1, lon
p_min = nearest(sunrise) ** 2                                         # week, lat, lon
rng = tmax - tmin
anom_max = tmax - tmax.mean(0, keepdims=True)
anom_min = anom_max                                                # the fit used the tmax anomaly for both
a = COEF_MAX
cmax = a[0] + a[1] * rng + a[2] * p_max + a[3] * p_max * rng + a[4] * sun + a[5] * anom_max
b = COEF_MIN
cmin = b[0] + b[1] * rng + b[2] * p_min + b[3] * p_min * rng + b[4] * sun + b[5] * anom_min
cmax, cmin = np.clip(cmax, -1, 4), np.clip(cmin, -4, 1)              # stay within what the stations covered
land = d['lsm'] > 0.01
for name, c in (('tmax', cmax), ('tmin', cmin)):
    v = c[:, land]
    print(f'{name} correction on land: mean {v.mean():+.2f}, 5-95% {np.quantile(v, .05):+.2f} .. {np.quantile(v, .95):+.2f}')
d['tmax'] = (tmax + cmax).astype(np.float32)
d['tmin'] = np.minimum(tmin + cmin, d['tmax'] - 0.5).astype(np.float32)
d['tmean'] = np.clip(d['tmean'], d['tmin'], d['tmax'])
d['orog'] = np.load(orog_path).astype(np.float32)
np.savez(out, **d)
