#!/usr/bin/env python3
"""「AI牌譜なぞり」用に、AIの半荘を数局ぶん取り出して data/trace/ に書き出す。

data/mortal-s42.json に入っている対局から、各AIごとに
トップ・2着・3着以下の対局を1つずつ（足りなければ先頭から）選び、
牌譜（mjai の出来事）と、AIの席での Mortal-S42 の上位候補を1つのファイルにまとめる。

使い方: python tools/trace_logs.py --per-bot 3
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mortal_review import load_log, ROOT  # noqa: E402

KEEP = {'start_game', 'start_kyoku', 'tsumo', 'dahai', 'chi', 'pon', 'daiminkan', 'ankan', 'kakan',
        'reach', 'reach_accepted', 'dora', 'hora', 'ryukyoku', 'end_kyoku', 'end_game'}


def final_place(events: list[dict], seat: int) -> tuple[int, list[int]]:
    scores = None
    for e in events:
        if e['type'] == 'start_kyoku':
            scores = list(e['scores'])
        if e['type'] in ('hora', 'ryukyoku') and e.get('deltas') and scores:
            scores = [a + b for a, b in zip(scores, e['deltas'])]
        if e.get('scores'):
            scores = list(e['scores'])
    if not scores:
        return 0, []
    order = sorted(range(4), key=lambda s: (-scores[s], s))
    return order.index(seat) + 1, scores


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--per-bot', type=int, default=5)
    ap.add_argument('--bots', default='Miai B,Laoda,我做了错饭')
    ap.add_argument('--srcs', default='data/mortal-s42.json,data/mortal-s42-wozuo.json',
                    help='検討結果のファイル（カンマ区切り）。AIごとに、そのAIを含む最初のファイルを使う')
    args = ap.parse_args()

    SRCS = [json.loads((ROOT / f).read_text()) for f in args.srcs.split(',') if f.strip() and (ROOT / f.strip()).exists()]
    src = SRCS[0]
    out_dir = ROOT / 'data/trace'
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in out_dir.glob('*.json'):
        old.unlink()  # 前回の対局は入れ替える
    index = {'model': src['model'], 'games': []}

    for bot in [b.strip() for b in args.bots.split(',') if b.strip()]:
        src = next((x for x in SRCS if any(g['bot'] == bot for g in x['games'])), None)
        if src is None:
            print(bot, 'の検討結果がない', flush=True)
            continue
        col = {c: i for i, c in enumerate(src['cols'])}
        cands = [(gi, g) for gi, g in enumerate(src['games']) if g['bot'] == bot]
        picked: dict[str, tuple] = {}
        spare = []
        for gi, g in cands:
            if len(picked) >= args.per_bot:
                break
            events = load_log(g)
            if not events or not any(e['type'] == 'start_kyoku' and e['bakaze'] == 'S' for e in events):
                continue  # 南場まで行った半荘だけ
            place, scores = final_place(events, g['seat'])
            slot = {1: 'top', 2: 'second', 3: 'third', 4: 'fourth'}[place]
            item = (gi, g, events, place, scores)
            if slot not in picked:
                picked[slot] = item
            else:
                spare.append(item)
        chosen = list(picked.values())
        while len(chosen) < args.per_bot and spare:
            chosen.append(spare.pop(0))
        chosen.sort(key=lambda x: x[3])

        for gi, g, events, place, scores in chosen:
            ev = []
            for e in events:
                if e['type'] not in KEEP:
                    continue
                e = {k: v for k, v in e.items() if k not in ('meta',)}
                ev.append(e)
            # 元の出来事番号 → 絞り込み後の番号
            remap, j = {}, 0
            for i, e in enumerate(events):
                if e['type'] in KEEP:
                    remap[i] = j
                    j += 1
            decs = []
            for r in src['rows']:
                if r[col['g']] != gi or r[col['s']] != g['seat']:
                    continue
                i = r[col['i']]
                if i not in remap:
                    continue
                decs.append([remap[i], r[col['real']], r[col['best']], r[col['pr']], r[col['top']], r[col['sh']]])
            name = f"{g['id']}.json"
            (out_dir / name).write_text(json.dumps(
                {'bot': bot, 'id': g['id'], 'd': g['d'], 'p': g['p'], 'seat': g['seat'], 'place': place,
                 'scores': scores, 'cols': ['i', 'real', 'best', 'pr', 'top', 'sh'], 'decisions': decs, 'events': ev},
                ensure_ascii=False, separators=(',', ':')))
            index['games'].append({'bot': bot, 'id': g['id'], 'd': g['d'], 'p': g['p'], 'seat': g['seat'],
                                   'place': place, 'scores': scores, 'file': f'data/trace/{name}',
                                   'n': len(decs)})
            print(bot, g['id'][:8], f'{place}着', len(decs), '判断', flush=True)

    # RiichiLab のレート（表示用）
    import urllib.request
    ids = {'Miai B': 553, 'Laoda': 663, 'Noob-bot': 322, 'Tensei': 552, '我做了错饭': 573}
    index['ratings'] = {}
    for b in {g['bot'] for g in index['games']}:
        if b in ids:
            try:
                req = urllib.request.Request(f'https://api.riichi.dev/api/v1/bots/{ids[b]}', headers={'User-Agent': 'Mozilla/5.0 mahjong-dojo'})
                d = json.load(urllib.request.urlopen(req, timeout=30))['data']
                index['ratings'][b] = {'rating': d.get('rating'), 'games': d.get('total_games')}
                print(b, index['ratings'][b], flush=True)
            except Exception as e:  # noqa: BLE001
                print('rating', b, e, flush=True)
    (out_dir / 'index.json').write_text(json.dumps(index, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
