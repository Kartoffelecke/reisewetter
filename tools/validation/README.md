# Station comparison

Checks the app's climate data against weather stations, and fits the daily max/min correction in
`tools/climate-data/correct.py`.

Data (all public, NOAA on AWS):
- `ghcnd-stations.txt`, `ghcnd-inventory.txt` and `csv/by_station/<id>.csv` from `noaa-ghcn-pds.s3.amazonaws.com`
  (GHCN-Daily: measured daily max/min, the reference);
- `isd-history.csv` and `isd-lite/data/<year>/<usaf>-<wban>-<year>.gz` from `noaa-isd-pds.s3.amazonaws.com`
  (hourly observations, used to apply the app's 4-times-a-day method to station data).

Put the station lists in `dl/`, then from that directory's parent:

```
python3 pick_stations.py dl            # 70 coastal, mountain and inland sites -> sites.json
# download the ISD-lite years 1990-2019 into dl/isd/ and GHCN files into dl/ghcn/ for those sites
python3 compare.py . weekly025.npz era5_orog.npy   # -> results.json, one line per site
python3 summary.py .                    # bias by site type, split into method and grid error
python3 collect_fit_data.py && python3 fit_correction.py   # fits the correction, leave-one-station-out test
```

Result for the 1990-2019 data before the correction (warmest 3 weeks, app minus station):

| Sites | Error | From the 4-times-a-day method | From the 28 km grid |
|---|---|---|---|
| inland (13) | -2.1 °C | -2.5 | +0.2 |
| coast (36) | -2.9 °C | -1.9 | -1.1 |
| mountain (17) | ±5.2 °C (mean absolute) | -2.4 | height difference: -6.4 °C per km |

After the correction and the per-marker height shift: inland -0.1 °C (mean absolute 0.5), coast -0.4 (1.6),
mountain -0.4 (0.9).
