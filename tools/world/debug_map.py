# Top-down debug render of public/world -> reports/world_map.png (dev aid; run with python3 -I).
import json, glob, sys, os
from PIL import Image, ImageDraw
root = sys.argv[1]; out = sys.argv[2]
crop = [float(v) for v in sys.argv[3].split(',')] if len(sys.argv) > 3 else None
m = json.load(open(f'{root}/public/world/manifest.json'))
b = m['bounds']; minX, minZ, maxX, maxZ = b['minX']-100, b['minZ']-100, b['maxX']+100, b['maxZ']+100
if crop: minX, minZ, maxX, maxZ = crop
S = 2000 / (maxX - minX)
W, H = int((maxX-minX)*S), int((maxZ-minZ)*S)
img = Image.new('RGB', (W, H), (30, 30, 34)); d = ImageDraw.Draw(img)
P = lambda x, z: ((x-minX)*S, (z-minZ)*S)
roads = json.load(open(f'{root}/public/world/roads.json'))
zones = json.load(open(f'{root}/public/world/zones.json'))
zc = {'pedestrian': (90, 60, 90), 'nightmarket': (120, 70, 20), 'temple': (130, 30, 30), 'park': (30, 80, 40), 'redbrick': (150, 60, 40), 'market': (90, 80, 30)}
for z in zones:
    if z['kind'] in zc: d.polygon([P(*p) for p in z['poly']], fill=zc[z['kind']])
for s in roads['segments']:
    w = max(1, s['width']*S)
    col = (200, 120, 200) if s['pedOnly'] else (110, 110, 120) if s['cls'] in ('alley', 'service') else (150, 150, 160)
    d.line([P(*p) for p in s['pts']], fill=col, width=int(w))
bc = {'osm': (210, 190, 150), 'tpe': (120, 200, 230), 'infill': (170, 150, 130)}
for f in glob.glob(f'{root}/public/world/chunk_*.json'):
    c = json.load(open(f))
    for bd in c['buildings']:
        col = bc[bd['src']]
        if bd['style'] == 'temple': col = (230, 60, 40)
        if bd['style'] == 'octagon': col = (255, 0, 0)
        if bd['style'] == 'redbrick': col = (200, 80, 60)
        d.polygon([P(*p) for p in bd['poly']], fill=col, outline=(60, 50, 40))
        for e in bd['arcade']:
            p, q = bd['poly'][e], bd['poly'][(e+1) % len(bd['poly'])]
            d.line([P(*p), P(*q)], fill=(255, 220, 0), width=2)
for n in roads['nodes']:
    if n['signal'] >= 0:
        x, y = P(n['x'], n['z']); d.ellipse([x-3, y-3, x+3, y+3], fill=(0, 255, 0))
for wb in roads['waitBoxes']:
    x, y = P(wb['x'], wb['z']); col = (0, 200, 255) if wb['kind'] == 'scooterStop' else (255, 0, 255)
    d.rectangle([x-2, y-2, x+2, y+2], fill=col)
for p in m['places']:
    x, y = P(p['x'], p['z']); d.ellipse([x-6, y-6, x+6, y+6], outline=(255, 255, 255), width=2)
bb = [P(b['minX'], b['minZ']), P(b['maxX'], b['maxZ'])]
d.rectangle(bb, outline=(255, 80, 80), width=2)
img.save(out); print('saved', out, W, H)
