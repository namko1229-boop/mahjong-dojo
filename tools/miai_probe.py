#!/usr/bin/env python3
"""Miai（Mikiri）で1半荘を検討してみる確認用スクリプト。
他家の手牌とツモは ? に伏せて、AIの席から見た情報だけを渡す。"""
import json, subprocess, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from drills import load_log

cli, model, bot = sys.argv[1], sys.argv[2], sys.argv[3]
src = json.loads(Path('data/mortal-s42-miaib.json').read_text())
game = next(g for g in src['games'] if g['bot'] == 'Miai B')
ev = load_log(game)
seat = game['seat']
lines = []
for e in ev:
    e = dict(e)
    if e['type'] == 'start_kyoku':
        e['tehais'] = [h if i == seat else ['?'] * len(h) for i, h in enumerate(e['tehais'])]
    elif e['type'] == 'tsumo' and e['actor'] != seat:
        e['pai'] = '?'
    lines.append(json.dumps(e, ensure_ascii=False))
t = time.time()
p = subprocess.run([cli, '--model', model, '--seat', str(seat), '--bot', bot, '--analyze', '--top-k', '3'],
                   input='\n'.join(lines) + '\n', capture_output=True, text=True)
dt = time.time() - t
out = [x for x in p.stdout.splitlines() if x.strip()]
print('game', game['id'], 'seat', seat, 'events', len(lines), 'outputs', len(out), 'seconds', round(dt, 2), 'rc', p.returncode)
print('stderr', p.stderr[-2000:])
shown = 0
for i, o in enumerate(out):
    if '"acted":true' in o.replace(' ', '') or shown < 3:
        print(i, lines[i][:160])
        print('   ->', o[:1500])
        shown += 1
    if shown >= 8:
        break
