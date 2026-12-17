import numpy as np, json, struct, gzip, sys, os
src, outdir = sys.argv[1], sys.argv[2]
d = np.load(src)
lat, lon = d['lat'], d['lon']
order = np.argsort(np.where(lon >= 180, lon - 360, lon))  # lon -180..180
lon2 = np.where(lon >= 180, lon - 360, lon)[order]
os.makedirs(outdir, exist_ok=True)
for var in ['mean', 'max', 'min']:
    a = d[var][:, ::-1, :][:, :, order]          # week, lat (N->S), lon (W->E)
    q = np.clip(np.round((a + 70.0) * 2), 0, 254).astype(np.uint8)
    err = np.abs(q / 2.0 - 70.0 - a).max()
    hdr = {
        'format': 'reisewetter-weekly-t2m', 'version': 1, 'variable': var,
        'description': {'mean': 'weekly mean of daily mean 2 m temperature',
                        'max': 'weekly mean of daily max 2 m temperature (max of 00/06/12/18 UTC climatology; underestimates true daily max)',
                        'min': 'weekly mean of daily min 2 m temperature (min of 00/06/12/18 UTC climatology; overestimates true daily min)'}[var],
        'units': 'degC', 'decode': 'degC = byte * 0.5 - 70',
        'scale': 0.5, 'offset': -70.0,
        'weeks': 52, 'week_binning': 'week = min(51, floor((dayofyear-1)/7)) + 1',
        'nlat': int(a.shape[1]), 'nlon': int(a.shape[2]),
        'lat_first': float(lat[::-1][0]), 'lat_step': float(lat[0] - lat[1]), 'lat_lon_of_cell': 'lat = lat_first + row*lat_step, lon = lon_first + col*lon_step',
        'lon_first': float(lon2[0]), 'lon_step': float(lon2[1] - lon2[0]),
        'grid': 'cell centres; rows north->south, columns west->east',
        'layout': 'uint8[week][lat][lon]',
        'source': 'ERA5 reanalysis 1990-2019 hourly climatology, WeatherBench2 (gs://weatherbench2/datasets/era5-hourly-climatology/1990-2019_6h_512x256_equiangular_conservative.zarr)',
        'attribution': 'Contains modified Copernicus Climate Change Service information (ERA5), via WeatherBench2 (Google Research)',
    }
    hb = json.dumps(hdr, separators=(',', ':')).encode()
    hb += b' ' * (-(len(hb) + 8) % 8)
    blob = b'RWT1' + struct.pack('<I', len(hb)) + hb + q.tobytes()
    path = os.path.join(outdir, f't2m_weekly_{var}.bin')
    open(path, 'wb').write(blob)
    gz = len(gzip.compress(blob, 9))
    print(f'{var}: {len(blob)/1e6:.2f} MB raw, {gz/1e6:.2f} MB gzip, max quant err {err:.3f}')
