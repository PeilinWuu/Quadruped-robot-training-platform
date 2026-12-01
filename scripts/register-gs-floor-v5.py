"""Idempotent registration of the local V5 review artifact."""
from pathlib import Path
p=Path('tools/gs-mesh/collision-review.html');s=p.read_text(encoding='utf-8')
if "'v5-floor'" not in s:
    s=s.replace('<select id="version">','<select id="version"><option value="v5-floor">V5 floor refinement</option>')
    s=s.replace("'v4-median'];","'v4-median','v5-floor'];")
    s=s.replace('const base=version===',"const base=version==='v5-floor'?'/data/gs-mesh/office_01-v5/floor/':version===")
    s=s.replace('link.href=version===',"link.href=version==='v5-floor'?'/data/gs-mesh/office_01-v5/index.html':version===")
    p.write_text(s,encoding='utf-8')
p=Path('scripts/verify-gs-collision-review.mjs');s=p.read_text(encoding='utf-8')
if "'v5-floor'" not in s:
    s=s.replace("'v4-median'].includes", "'v4-median','v5-floor'].includes")
    s=s.replace('const out=version===',"const out=version==='v5-floor'?'data/gs-mesh/office_01-v5/floor/collision-audit':version===")
    s=s.replace('await page.goto(version===',"await page.goto(version==='v5-floor'?'http://127.0.0.1:5173/data/gs-mesh/office_01-v5/index.html':version===")
    p.write_text(s,encoding='utf-8')
