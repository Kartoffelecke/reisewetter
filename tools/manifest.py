"""Write data/climate-manifest.json: size and SHA-256 of every file the app downloads once.
The app compares each hash with its stored copy and offers to download what is missing or changed."""
import hashlib, json, os, sys
DATA = sys.argv[1] if len(sys.argv) > 1 else 'data'
FILES = {  # key in IndexedDB -> file in data/ (bump the version in the name when the content changes)
    'climate': {'file': 'climate-v3.bin.gz', 'label': 'ERA5 climate 1990-2019, 0.25 deg'},
    'heights': {'file': 'heights-v1.bin.gz', 'label': 'ERA5 terrain height per grid cell'},
    'places': {'file': 'places-v2.tsv.gz', 'label': 'GeoNames places with population >= 1000'},
    'areas': {'file': 'areas-v1.tsv.gz', 'label': 'Countries, regions and landforms for the search (Natural Earth)'},
}
files = {}
for key, info in FILES.items():
    b = open(os.path.join(DATA, info['file']), 'rb').read()
    files[key] = dict(info, bytes=len(b), sha256=hashlib.sha256(b).hexdigest())
manifest = {
    'version': 2,
    'files': files,
    # Fields read by app versions before 2.1 (single climate file).
    'file': files['climate']['file'], 'bytes': files['climate']['bytes'], 'sha256': files['climate']['sha256'],
}
json.dump(manifest, open(os.path.join(DATA, 'climate-manifest.json'), 'w'), indent=2)
print(json.dumps(manifest, indent=2))
