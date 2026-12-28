#!/usr/bin/env python3
"""Bundle public index.html and standalone admin.html cleanly for offline Desktop distribution."""
import base64
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'dist' / 'لوحه تحكم سكا.html'
OUT.parent.mkdir(parents=True, exist_ok=True)

def read(rel):
    return (ROOT / rel).read_text(encoding='utf-8')

def inline_page(src_file):
    html = read(src_file)
    def sub_css(m):
        href = m.group(1)
        if href.startswith('http'): return m.group(0)
        rel = href.split('?', 1)[0]
        return f'<style>\n/* {rel} */\n{read(rel)}\n</style>'
    def sub_js(m):
        src = m.group(1)
        if src.startswith('http'): return m.group(0)
        rel = src.split('?', 1)[0]
        return f'<script>\n/* {rel} */\n{read(rel)}\n</script>'
    html = re.sub(r'<link\s+rel="stylesheet"\s+href="([^"]+)">', sub_css, html)
    html = re.sub(r'<script\s+src="([^"]+)"></script>', sub_js, html)
    for img_path in (ROOT / 'assets').glob('*.webp'):
        b64 = base64.b64encode(img_path.read_bytes()).decode('ascii')
        html = html.replace(f'assets/{img_path.name}', f'data:image/webp;base64,{b64}')
    return html

OUT.write_text(inline_page('admin.html'), encoding='utf-8')
print(f'Bundled Admin -> {OUT} ({OUT.stat().st_size // 1024} KB)')
