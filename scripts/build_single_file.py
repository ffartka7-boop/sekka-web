#!/usr/bin/env python3
"""Bundle BOTH separate pages (index.html + admin.html) into one offline portable
Desktop HTML file (`لوحه تحكم سكا.html`) with inlined CSS, JS, and WebP images.
On web/GitHub Pages, index.html and admin.html remain two genuinely separate pages!"""
import base64
import pathlib
import re
import sys

ROOT = pathlib.Path('/home/antigravity/sekka-web')
OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'dist' / 'لوحه تحكم سكا.html'
OUT.parent.mkdir(parents=True, exist_ok=True)

def read(rel):
    return (ROOT / rel).read_text(encoding='utf-8')

def extract_body(html):
    m = re.search(r'<body[^>]*>(.*?)</body>', html, re.S)
    body = m.group(1)
    # strip external script tags & toast stack (we mount one shared toast stack)
    body = re.sub(r'<script\s+src="[^"]+"></script>\s*', '', body)
    body = re.sub(r'<div class="toast-stack"[^>]*></div>\s*', '', body)
    return body.strip()

pub_html = read('index.html')
adm_html = read('admin.html')

pub_body = extract_body(pub_html)
adm_body = extract_body(adm_html)
# Deduplicate IDs shared only between register modals by prefixing pub/adm wrappers?
# Better: remove duplicate register-modal from admin_body since public_body already has register-modal,
# wait — public register-modal has reg-paused-notice which admin doesn't mind, so keep ONE register-modal outside!
pub_body = re.sub(r'<!-- Partner Registration Native Dialog -->.*?</dialog>', '', pub_body, flags=re.S)

css_all = '\n'.join([
    f'/* {p} */\n' + read(p)
    for p in ['styles/tokens.css', 'styles/main.css', 'styles/dashboard.css']
])

js_shared = '\n'.join([
    f'/* {p} */\n' + read(p)
    for p in ['js/data.js', 'js/supabase-client.js', 'js/auth.js', 'js/charts.js']
])

js_site = read('js/site.js')
js_admin = read('js/admin.js')

bundle = f'''<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light dark">
  <script>
    try {{
      const s = localStorage.getItem('sekka-color-scheme');
      if (s === 'light' || s === 'dark') document.querySelector('meta[name="color-scheme"]').content = s;
    }} catch (_) {{}}
    window.__SEKKA_SINGLE_FILE__ = true;
  </script>
  <title>سِكّة — الموقع التعريفي ولوحة التحكم (نسخة مستقلة)</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@500;600;700;800&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" rel="stylesheet">
  <style>
{css_all}
  </style>
</head>
<body>
  <div id="bundle-public-page">
{pub_body}
  </div>

  <div id="bundle-admin-page" hidden>
{adm_body}
  </div>

  <div class="toast-stack" id="toast-stack" aria-live="polite" aria-atomic="true"></div>

  <script>
    window.__SEKKA_SWITCH_TO_ADMIN__ = function () {{
      document.getElementById('bundle-public-page').hidden = true;
      document.getElementById('bundle-admin-page').hidden = false;
      window.dispatchEvent(new Event('sekka-auth-change'));
      window.scrollTo({{ top: 0 }});
    }};
    window.__SEKKA_SWITCH_TO_PUBLIC__ = function () {{
      document.getElementById('bundle-admin-page').hidden = true;
      document.getElementById('bundle-public-page').hidden = false;
      window.dispatchEvent(new StorageEvent('storage', {{ key: window.SEKKA_STORAGE_KEY }}));
      window.scrollTo({{ top: 0 }});
    }};
  </script>
  <script>
{js_shared}
  </script>
  <script>
{js_site}
  </script>
  <script>
{js_admin}
  </script>
</body>
</html>
'''

for img_path in (ROOT / 'assets').glob('*.webp'):
    rel = f'assets/{img_path.name}'
    b64 = base64.b64encode(img_path.read_bytes()).decode('ascii')
    bundle = bundle.replace(rel, f'data:image/webp;base64,{b64}')

OUT.write_text(bundle, encoding='utf-8')
print(f'Bundled -> {OUT} ({OUT.stat().st_size // 1024} KB)')
