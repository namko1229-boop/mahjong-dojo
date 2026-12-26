#!/usr/bin/env python3
"""天鳳のプレイヤーの対局一覧（nodocchi）を取り、牌譜（mjlog）をまとめて保存する。

使い方:
  python tools/tenhou_player.py probe 未払い      … 一覧の内訳を表示
  python tools/tenhou_player.py fetch 未払い      … 牌譜を data/players/<slug>/ に保存
"""
from __future__ import annotations

import collections
import datetime as dt
import gzip
import json
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UA = {'User-Agent': 'Mozilla/5.0 (mahjong-dojo study tool)'}


def get(url: str, tries: int = 4) -> bytes:
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            if i == tries - 1:
                raise
            print('  retry', url[:80], e)
            time.sleep(3 * (i + 1))
    return b''


def listing(name: str) -> list[dict]:
    raw = get('https://nodocchi.moe/api/listuser.php?name=' + urllib.parse.quote(name))
    return json.loads(raw)['list']


def ts(g):
    return dt.datetime.fromtimestamp(int(g['starttime']), dt.timezone(dt.timedelta(hours=9)))


def probe(name: str):
    L = listing(name)
    print('total', len(L))
    print('keys', sorted(L[0].keys()))
    c = collections.Counter()
    for g in L:
        c[(g.get('playernum'), g.get('playlength'), g.get('sctype'), g.get('playerlevel'), ts(g).year)] += 1
    for k, v in sorted(c.items(), key=lambda x: (str(x[0][4]), str(x[0]))):
        print('pn,len,sctype,level,year', k, v)
    for g in L[:3] + L[-5:]:
        print(json.dumps(g, ensure_ascii=False))
    # 牌譜の取得を試す
    for g in L[-2:]:
        url = g.get('url', '')
        lid = urllib.parse.parse_qs(urllib.parse.urlparse(url).query).get('log', [''])[0]
        print('url', url, 'id', lid)
        if lid:
            try:
                x = get('https://tenhou.net/0/log/?' + lid)
                print('  mjlog bytes', len(x), x[:160])
            except Exception as e:  # noqa: BLE001
                print('  mjlog error', e)


def fetch_all(name: str, slug: str):
    out = ROOT / 'data/players' / slug
    (out / 'logs').mkdir(parents=True, exist_ok=True)
    L = listing(name)
    idx = []
    have = {p.name.split('.')[0] for p in (out / 'logs').glob('*.xml.gz')}
    n_new = n_err = 0
    for g in L:
        url = g.get('url', '')
        lid = urllib.parse.parse_qs(urllib.parse.urlparse(url).query).get('log', [''])[0]
        if not lid:
            continue
        players = [g.get(f'player{i}') for i in range(1, 5) if g.get(f'player{i}')]
        pts = [g.get(f'player{i}ptr') for i in range(1, 5) if g.get(f'player{i}')]
        row = {'id': lid, 'url': url, 't': ts(g).strftime('%Y-%m-%d %H:%M'), 'pn': int(g.get('playernum', 4)),
               'len': int(g.get('playlength', 2)), 'sc': g.get('sctype'), 'lv': g.get('playerlevel'),
               'rate': g.get('rate'), 'players': players, 'pts': pts}
        idx.append(row)
        if lid in have:
            continue
        try:
            x = get('https://tenhou.net/0/log/?' + lid)
            if b'<mjloggm' not in x[:200]:
                raise ValueError('not mjlog: ' + x[:80].decode('utf-8', 'replace'))
            (out / 'logs' / f'{lid}.xml.gz').write_bytes(gzip.compress(x))
            n_new += 1
            time.sleep(0.4)
        except Exception as e:  # noqa: BLE001
            n_err += 1
            row['err'] = str(e)[:120]
            print('  error', lid, e)
    (out / 'index.json').write_text(json.dumps({'name': name, 'updated': dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'),
                                                'games': idx}, ensure_ascii=False, indent=0))
    print('games', len(idx), 'new', n_new, 'errors', n_err)


if __name__ == '__main__':
    mode, name = sys.argv[1], sys.argv[2]
    if mode == 'probe':
        probe(name)
    else:
        fetch_all(name, sys.argv[3] if len(sys.argv) > 3 else 'mibarai')
