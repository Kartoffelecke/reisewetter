import numpy as np, json, struct, sys
from PIL import Image, ImageDraw
b = open(sys.argv[1], 'rb').read(); n = struct.unpack('<I', b[4:8])[0]; h = json.loads(b[8:8+n])
a = np.frombuffer(b[8+n:], np.uint8).reshape(52, h['nlat'], h['nlon']) * 0.5 - 70
stops = np.array([-40, -20, -10, 0, 10, 20, 30, 40.])
cols = np.array([[49,54,149],[69,117,180],[116,173,209],[224,243,248],[254,224,144],[253,174,97],[215,48,39],[120,0,40.]])
def rgb(t): return np.stack([np.interp(t, stops, cols[:, k]) for k in range(3)], -1).astype(np.uint8)
tiles = []
for wk, label in [(2, 'Week 2 (mid Jan)'), (29, 'Week 29 (mid Jul)')]:
    im = Image.fromarray(rgb(a[wk - 1])); d = ImageDraw.Draw(im); d.text((6, 4), label, fill=(0, 0, 0)); tiles.append(im)
out = Image.new('RGB', (512, 512 + 4), 'white'); out.paste(tiles[0], (0, 0)); out.paste(tiles[1], (0, 260))
out.save(sys.argv[2])
