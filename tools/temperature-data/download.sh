#!/usr/bin/env bash
# Downloads the ERA5 1990-2019 2 m temperature climatology (6-hourly, 512x256 grid)
# from the public WeatherBench2 bucket into ./chunks (~440 MB).
set -euo pipefail
B=https://storage.googleapis.com/weatherbench2/datasets/era5-hourly-climatology/1990-2019_6h_512x256_equiangular_conservative.zarr
mkdir -p chunks
for v in latitude/0 longitude/0 hour/0 dayofyear/0; do curl -sf "$B/$v" -o "chunks/${v//\//_}"; done
for d in $(seq 0 12); do curl -sf --retry 3 "$B/2m_temperature/0.$d.0.0" -o "chunks/t2m_$d" & done
wait
