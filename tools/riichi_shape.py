#!/usr/bin/env python3
"""リーチの待ちの形（良形率・多面率など）を、Miai B・zero-test2 と同卓の相手ボットで集計する。

良形の定義は2通り出す：
- 多面：待ちが2種類以上
- 良形（枚数）：リーチ時に自分から見えていない待ち牌が6枚以上
出力: data/riichi-shape.json
"""
from __future__ import annotations

import datetime as dt
import gzip
import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mortal_review import fetch, LOG_URL  # noqa: E402
from miai_rules import ti, counts, waits, tb  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def load(date: dt.date, gid: str):
    for off in (0, -1, 1):
        raw = fetch(LOG_URL.format(date=(date + dt.timedelta(days=off)).strftime('%Y/%m/%d'), id=gid))
        if raw:
            return [json.loads(x) for x in (gzip.decompress(raw) if raw[:2] == b'\x1f\x8b' else raw).decode().splitlines() if x.strip()]
    return None


def games():
    m = json.loads((ROOT / 'data/mortal-s42-miaib.json').read_text())
    for g in m['games']:
        yield 'Miai B', g['id'], dt.date.fromisoformat(g['d']), g['seat']
    z = json.loads((ROOT / 'data/zero-test2.json').read_text())
    zi = z['names'].index('zero-test2')
    for row in z['rows']:
        gid, ts, ps = row.split('|')[:3]
        seats = [int(x) for x in ps.split(',')]
        if zi in seats:
            yield 'zero-test2', gid, dt.date(int(ts[:4]), int(ts[4:6]), int(ts[6:8])), seats.index(zi)


def main():
    acc = defaultdict(lambda: defaultdict(lambda: [0, 0]))
    nwait = defaultdict(list)
    used = defaultdict(int)
    for bot, gid, d, seat in games():
        ev = load(d, gid)
        if not ev:
            continue
        used[bot] += 1
        st = None
        for i, e in enumerate(ev):
            t = e['type']
            if t == 'start_kyoku':
                st = {'hand': [list(h) for h in e['tehais']], 'seen': [ti(e['dora_marker'])], 'disc': [0] * 4, 'melds': [0] * 4}
                continue
            if st is None:
                continue
            if t == 'tsumo':
                st['hand'][e['actor']].append(e['pai'])
            elif t == 'dora':
                st['seen'].append(ti(e['dora_marker']))
            elif t == 'dahai':
                a = e['actor']
                if e['pai'] in st['hand'][a]:
                    st['hand'][a].remove(e['pai'])
                st['seen'].append(ti(e['pai']))
                st['disc'][a] += 1
                if i >= 1 and ev[i - 1]['type'] == 'reach' and ev[i - 1].get('actor') == a:
                    who = f'{bot}' if a == seat else f'{bot}の相手'
                    c = counts(st['hand'][a])
                    w = waits(c[:], st['melds'][a])
                    if not w:
                        continue
                    vis = [0] * 34
                    for k in st['seen']:
                        vis[k] += 1
                    left = sum(max(0, 4 - c[y] - vis[y]) for y in w)
                    turn = st['disc'][a]
                    for key in ('全体', f'巡目|{tb(turn)}'):
                        acc[who][f'多面|{key}'][0] += 1
                        acc[who][f'多面|{key}'][1] += int(len(w) >= 2)
                        acc[who][f'良形（残り6枚以上）|{key}'][0] += 1
                        acc[who][f'良形（残り6枚以上）|{key}'][1] += int(left >= 6)
                    nwait[who].append(left)
            elif t in ('chi', 'pon', 'daiminkan', 'ankan'):
                a = e['actor']
                for p in e['consumed']:
                    if p in st['hand'][a]:
                        st['hand'][a].remove(p)
                    if t != 'ankan':
                        st['seen'].append(ti(p))
                    else:
                        st['seen'].append(ti(p))
                st['melds'][a] += 1
            elif t == 'kakan':
                a = e['actor']
                if e['pai'] in st['hand'][a]:
                    st['hand'][a].remove(e['pai'])
                st['seen'].append(ti(e['pai']))
    out = {'games': dict(used), 'acc': {w: dict(v) for w, v in acc.items()},
           'avg_left': {w: round(sum(v) / len(v), 2) for w, v in nwait.items() if v}}
    (ROOT / 'data/riichi-shape.json').write_text(json.dumps(out, ensure_ascii=False, indent=1))
    print(json.dumps(out, ensure_ascii=False)[:3000])


if __name__ == '__main__':
    main()
