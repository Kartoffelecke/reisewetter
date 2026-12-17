import numpy as np, numcodecs, sys, os
D = sys.argv[1]
blosc = numcodecs.Blosc()
def rd(name, dtype, shape):
    raw = blosc.decode(open(os.path.join(D, name), 'rb').read())
    return np.frombuffer(raw, dtype=dtype).reshape(shape)
lat = rd('latitude_0', '<f8', (256,)); lon = rd('longitude_0', '<f8', (512,))
hour = rd('hour_0', '<i8', (4,)); doy = rd('dayofyear_0', '<i8', (366,))
print('lat', lat[:3], lat[-3:], 'lon', lon[:3], lon[-3:], 'hour', hour, 'doy', doy[:3], doy[-3:])
parts = [rd(f't2m_{i}', '<f4', (4, 30, 512, 256)) for i in range(13)]
t = np.concatenate(parts, axis=1)[:, :366] - 273.15   # hour, doy, lon, lat  (degC)
print('nan count', np.isnan(t).sum())
daily_mean = t.mean(axis=0); daily_max = t.max(axis=0); daily_min = t.min(axis=0)
week = np.minimum(51, (doy - 1) // 7)                  # same binning as app.js
out = {}
for name, arr in [('mean', daily_mean), ('max', daily_max), ('min', daily_min)]:
    w = np.stack([arr[week == k].mean(axis=0) for k in range(52)])   # week, lon, lat
    w = w.transpose(0, 2, 1)                                          # week, lat, lon
    out[name] = w
    print(name, 'range', w.min(), w.max())
np.savez(os.path.join(D, '..', 'weekly.npz'), lat=lat, lon=lon, **out)
