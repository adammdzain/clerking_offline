#!/usr/bin/env python3
"""Makes the quick-launch tile pictures (top band of each form's page 1). Re-run when a form PDF changes."""
import io
from pathlib import Path

import fitz  # PyMuPDF
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
FORMS = {'serial': 'serial_chart.pdf', 'pat301': 'per_pat_301.pdf', 'ra301': 'per_ss_ra301.pdf'}
W, H = 320, 128  # 2x the tile's 160x64 CSS px

for name, pdf in FORMS.items():
    page = fitz.open(ROOT / 'assets' / pdf)[0]
    zoom = W / page.rect.width
    clip = fitz.Rect(0, 0, page.rect.width, H / zoom)
    png = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), clip=clip).tobytes('png')
    out = ROOT / 'assets' / f'thumb-{name}.webp'
    Image.open(io.BytesIO(png)).convert('RGB').save(out, 'WEBP', quality=80)
    print(out.relative_to(ROOT), out.stat().st_size, 'bytes')
