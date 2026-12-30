#!/usr/bin/env python3
"""Package clean Cloudflare Pages deployment archive (`موقع ويب سكة.zip`).
Places index.html, admin.html, _headers, _redirects, robots.txt, 404.html,
assets/, styles/, and js/ directly at the ZIP root for instant Drag & Drop
on Cloudflare Pages Direct Upload."""
import pathlib
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'dist' / 'موقع ويب سكة.zip'
OUT.parent.mkdir(parents=True, exist_ok=True)

ROOT_FILES = [
    'index.html',
    'admin.html',
    'privacy.html',
    'terms.html',
    '404.html',
    '_headers',
    '_redirects',
    'robots.txt',
    'sitemap.xml',
    'manifest.webmanifest',
]
INCLUDE_DIRS = ['assets', 'styles', 'js']

with zipfile.ZipFile(OUT, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for rel in ROOT_FILES:
        p = ROOT / rel
        if not p.exists():
            raise FileNotFoundError(f'Missing required web file: {p}')
        zf.write(p, arcname=rel)
    # تضمين أي ملف إثبات ملكية لجوجل في الجذر تلقائياً إن وُجد
    for gp in sorted(ROOT.glob('google*.html')):
        if gp.is_file():
            zf.write(gp, arcname=gp.name)
    for d in INCLUDE_DIRS:
        for p in sorted((ROOT / d).rglob('*')):
            if p.is_file() and not p.name.startswith('.'):
                zf.write(p, arcname=str(p.relative_to(ROOT)))

print(f'Created Cloudflare Pages package: {OUT} ({OUT.stat().st_size // 1024} KB)')
with zipfile.ZipFile(OUT, 'r') as zf:
    for info in zf.infolist():
        print(f'  {info.filename:38s} {info.file_size:>8d} B')
