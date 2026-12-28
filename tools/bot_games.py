#!/usr/bin/env python3
"""RiichiLab のボットの対局一覧（直近 N 日）を作り、① で使う data/bot-games/<slug>.json に書く。

形式は data/zero-test2.json と同じ：
  {"names":[...], "rows":["<game_id>|YYYYMMDDhhmmss|<名前の番号4つ（席順）>|<着順>|<最終持ち点>", ...], "updated": "..."}

使い方: python tools/bot_games.py "miai-b=553:Miai B" "wozuo=573:我做了错饭" --days 92 [--probe]
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
API = 'https://api.riichi.dev/api/v1'


def api(path):
    for i in range(4):
        try:
            req = urllib.request.Request(API + path, headers={'User-Agent': 'Mozilla/5.0 mahjong-dojo'})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read())
        except Exception as e:  # noqa: BLE001
            print('retry', path, e, flush=True)
            time.sleep(3 * (i + 1))
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('specs', nargs='+')
    ap.add_argument('--days', type=int, default=92)
    ap.add_argument('--probe', action='store_true')
    a = ap.parse_args()
    since = (dt.datetime.utcnow() - dt.timedelta(days=a.days)).strftime('%Y-%m-%dT%H:%M:%S')
    for spec in a.specs:
        slug, rest = spec.split('=', 1)
        bid, label = rest.split(':', 1)
        if a.probe:
            d = api(f'/bots/{bid}/games?limit=2&offset=0')
            print(json.dumps(d, ensure_ascii=False, indent=1)[:3000])
            g = (d or {}).get('games', [{}])[0]
            if g.get('game_id'):
                print(json.dumps(api(f"/games/{g['game_id']}"), ensure_ascii=False, indent=1)[:3000])
            continue
        names, idx, rows = [], {}, []
        off = 0
        while True:
            d = api(f'/bots/{bid}/games?limit=100&offset={off}')
            if not d or not d.get('games'):
                break
            off += len(d['games'])
            old = 0
            for g in d['games']:
                pa = g['played_at'].replace(' ', 'T')
                if pa < since:
                    old += 1
                    continue
                if g.get('player_count') != 4:
                    continue
                ps = g.get('players') or []
                if len(ps) != 4:
                    continue
                ps = sorted(ps, key=lambda p: p.get('seat', 0))
                ni = []
                for p in ps:
                    n = p.get('bot_name') or p.get('name') or '?'
                    if n not in idx:
                        idx[n] = len(names)
                        names.append(n)
                    ni.append(str(idx[n]))
                me = g.get('seat', 0)
                mine = ps[me] if me < 4 else {}
                rank = mine.get('rank') or g.get('rank') or 0
                score = mine.get('score') if mine.get('score') is not None else g.get('score', 0)
                rows.append(f"{g['game_id']}|{pa[:19].replace('-', '').replace('T', '').replace(':', '')}|{','.join(ni)}|{rank}|{score}")
            if old == len(d['games']):
                break
        out = ROOT / 'data/bot-games' / f'{slug}.json'
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps({'bot': label, 'id': int(bid), 'days': a.days, 'updated': dt.datetime.utcnow().isoformat(timespec='seconds') + 'Z',
                                   'names': names, 'rows': rows}, ensure_ascii=False, separators=(',', ':')))
        print(slug, label, len(rows), '局', flush=True)


if __name__ == '__main__':
    main()
