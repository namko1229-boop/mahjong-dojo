#!/usr/bin/env python3
"""miai_review.py の分割結果をまとめて data/miai-review-<bot>.json を作る（mortal-s42.json と同じ形）。"""
import glob, json, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
src = json.loads((ROOT / 'data/mortal-s42.json').read_text())
import datetime as dt
for bot in sys.argv[1:]:
    rows = []
    for f in sorted(glob.glob(f'parts/**/part-{bot}-*.json', recursive=True)):
        rows += json.loads(Path(f).read_text())['rows']
    C = {k: n for n, k in enumerate(src['cols'])}
    rows.sort(key=lambda r: (r[C['g']], r[C['i']], r[C['s']]))
    out = {k: v for k, v in src.items() if k != 'rows'}
    out.update(model=f'Miai {bot}（riichi-4p-2612）', model_sha256='00c647edef44bccef45b5df36ee5f2181fc6070bd26253968461dcb3892bae04',
               generated=dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'), rows=rows, source='Miai Mahjong by nanomena')
    out.pop('tau', None)
    (ROOT / f'data/miai-review-{bot}.json').write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
    print(bot, len(rows))
