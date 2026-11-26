"""Independent upstream encoder/decoder; development only, never bundled.

Run with numpy, opencv-python-headless==4.12.0.88, PyWavelets==1.8.0, Pillow.
Generate fixtures: python tests/reference/benchmark-watermarks.py
Check output .rgba: python tests/reference/benchmark-watermarks.py /tmp/reduced
The source pictures are fictional patterns/bundled practice photography, NOT
claims about current AI vendors. No cloud requests or user photos are used.
"""
from pathlib import Path
import sys, json, hashlib
import cv2
import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / 'invisible-watermark'))
from maxDct import EmbedMaxDct

ROOT = HERE.parents[1]
FIXTURES = ROOT / 'tests/fixtures/watermarks'
payload = b'TEST'
bits = np.unpackbits(np.frombuffer(payload, dtype=np.uint8))
reference = EmbedMaxDct(bits, wmLen=len(bits))

if len(sys.argv) > 1:
    results = []
    for path in sorted(Path(sys.argv[1]).glob('*.rgba')):
        name = path.stem.split('-')[0]
        before = np.fromfile(FIXTURES / (name + '.rgba'), np.uint8).reshape(256, 256, 4)
        after = np.fromfile(path, np.uint8).reshape(256, 256, 4)
        decoded = reference.decode(after[:, :, :3][:, :, ::-1].copy())
        mse = float(np.mean((after[:, :, :3].astype(float) - before[:, :, :3]) ** 2))
        results.append({'file': path.name, 'matching_bits': int(np.sum(decoded == bits)), 'total_bits': len(bits), 'psnr_db': round(10 * np.log10(255**2 / mse), 2) if mse else None})
    print(json.dumps(results, indent=2))
else:
    y, x = np.mgrid[:256, :256]
    patterns = {
        'lake': np.asarray(Image.open(ROOT / 'public/samples/lake.jpg').convert('RGB').resize((256, 256))),
        'village': np.asarray(Image.open(ROOT / 'public/samples/village.jpg').convert('RGB').resize((256, 256))),
        'coast': np.asarray(Image.open(ROOT / 'public/samples/coast.jpg').convert('RGB').resize((256, 256))),
    }
    records = []
    for name, rgb in patterns.items():
        encoded = reference.encode(rgb[:, :, ::-1].copy())
        decoded = reference.decode(encoded)
        rgba = np.concatenate([encoded[:, :, ::-1], np.full((256, 256, 1), 255, np.uint8)], axis=-1)
        raw = rgba.tobytes(); (FIXTURES / (name + '.rgba')).write_bytes(raw)
        records.append({'name':name, 'matching_bits_before':int(np.sum(decoded == bits)), 'sha256':hashlib.sha256(raw).hexdigest()})
    info = {'width':256, 'height':256, 'payload':payload.decode(), 'bits':len(bits), 'scheme':'ShieldMnt invisible-watermark dwtDct, default scale 36', 'reference_sha256':hashlib.sha256((HERE / 'invisible-watermark/maxDct.py').read_bytes()).hexdigest(), 'fixtures':records}
    (FIXTURES / 'manifest.json').write_text(json.dumps(info, indent=2) + '\n')
    print(json.dumps(info, indent=2))
