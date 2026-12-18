#!/usr/bin/env python3
"""RiichiLab のボットの状態とランキング上位を表示する（確認用）"""
import json, sys, urllib.request

API = 'https://api.riichi.dev/api/v1/'


def get(path):
    req = urllib.request.Request(API + path, headers={'User-Agent': 'mahjong-dojo/1.0'})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)['data']


ids = [x for x in (sys.argv[1] if len(sys.argv) > 1 else '').split(',') if x.strip()]
for i in ids:
    d = get(f'bots/{i}')
    print({k: d.get(k) for k in ['id', 'name', 'status', 'rating', 'total_games', 'last_played_at', 'created_at', 'owner_name', 'leaderboard_rank', 'description']})
    g = get(f'bots/{i}/games?limit=10')
    print('  recent', [(x['played_at'], x['rank'], x['rating_delta'], x['is_disconnected']) for x in g['games']])
import os
want = [w.lower() for w in os.environ.get('FIND', '').split(',') if w]
if want:
    for path in ('leaderboard?limit=1000', 'bots?limit=1000', 'bots?search=' + '%2B'.join(want[:1])):
        try:
            rows = get(path)
            rows = rows if isinstance(rows, list) else rows.get('bots', rows.get('items', []))
            for b in rows:
                nm = str(b.get('bot_name') or b.get('name') or '')
                if any(w in nm.lower() for w in want):
                    print('FOUND', path, {k: b.get(k) for k in ['bot_id', 'id', 'bot_name', 'name', 'owner_name', 'rating', 'total_games', 'last_played_at', 'created_at', 'status']})
        except Exception as e:
            print('find error', path, e)
print('=== leaderboard')
for b in get('leaderboard?limit=60')[:60]:
    print(b['current_rank'], b['bot_id'], b['bot_name'], b['owner_name'], b['rating'], b['total_games'], b['last_played_at'], '1w', b['rating_1w_delta'], b['rank_1w_delta'], b['is_new_for_1w'])
print('=== stats', get('stats'))
