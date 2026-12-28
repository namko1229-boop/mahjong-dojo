#!/usr/bin/env python3
"""RiichiLab のボットの対局一覧（直近 N 日）を作り、① で使う data/bot-games/<slug>.json に書く。

形式（v2）：
  {"v":2, "rows":["<game_id>|YYYYMMDDhhmmss（UTC）|<席>|<着順>|<最終持ち点>", ...], "updated": "..."}
  相手の名前は一覧に入れず、牌譜を開いたときに牌譜の start_game から読む。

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
                j = json.loads(r.read())
                return j.get('data', j) if isinstance(j, dict) else j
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
    since = (dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) - dt.timedelta(days=a.days)).strftime('%Y-%m-%dT%H:%M:%S')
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
        rows = []
        off = 0
        cur = None
        seen = set()
        while True:
            d = api(f'/bots/{bid}/games?limit=100' + (f'&cursor={cur}' if cur else f'&offset={off}'))
            if not d or not d.get('games'):
                break
            new = [g for g in d['games'] if g['game_id'] not in seen]
            if not new:
                break
            seen.update(g['game_id'] for g in new)
            off += len(d['games'])
            if off >= 2000 and d.get('next_cursor'):
                cur = d['next_cursor']
            elif cur and d.get('next_cursor'):
                cur = d['next_cursor']
            d['games'] = new
            old = 0
            for g in d['games']:
                pa = g['played_at'].replace(' ', 'T')
                if pa < since:
                    old += 1
                    continue
                if g.get('player_count') != 4:
                    continue
                rows.append(f"{g['game_id']}|{pa[:19].replace('-', '').replace('T', '').replace(':', '')}|{g.get('seat', 0)}|{g.get('rank') or 0}|{g.get('score') or 0}")
            if old == len(d['games']) or not d.get('has_more', True):
                break
        out = ROOT / 'data/bot-games' / f'{slug}.json'
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps({'bot': label, 'id': int(bid), 'days': a.days, 'updated': dt.datetime.now(dt.timezone.utc).replace(tzinfo=None).isoformat(timespec='seconds') + 'Z',
                                   'v': 2, 'rows': rows}, ensure_ascii=False, separators=(',', ':')))
        print(slug, label, len(rows), '局', flush=True)


if __name__ == '__main__':
    main()
