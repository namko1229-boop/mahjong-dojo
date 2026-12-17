#!/usr/bin/env python3
"""④ の検討を Miai（Mikiri CLI）で作り直す。

data/mortal-s42.json と同じ対局・同じ判断（行）について、Mortal-S42 の推奨の代わりに
Miai の推奨と確率を入れた行を作る。列の形は mortal-s42.json と同じ。
  best : Miai の第一候補（Mortal と同じ行動番号）
  pr   : 実際の手を Miai が選ぶ確率（%）
  ql   : 第一候補と実際の手の確率の差（0〜1。Mortal の Q 損失の代わり）
  top  : 上位6つ [行動, 確率%, ...]

  python tools/miai_review.py --cli mikiri-cli --model riichi-4p-2612.safetensors --bot B --shard 0 --shards 10 --out part.json
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from drills import load_log  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
HON = 'ESWNPFC'


def tile_k(p):
    if p.endswith('r'):
        return 34 + 'mps'.index(p[1])
    if p in HON:
        return 27 + HON.index(p)
    return 'mps'.index(p[1]) * 9 + int(p[0]) - 1


def norm(k):
    return (4, 13, 22)[k - 34] if 34 <= k <= 36 else k


def to_k(t):
    m = t.get('mjai') or {}
    typ = m.get('type') or t.get('label', '').split(' ')[0]
    lab = t.get('label', '')
    if typ in ('reach_dahai', 'reach') or lab.startswith('reach'):
        return 37
    if typ == 'dahai':
        return tile_k(m['pai'])
    if lab.startswith('chi_low'):
        return 38
    if lab.startswith('chi_mid'):
        return 39
    if lab.startswith('chi_high'):
        return 40
    if typ == 'chi':
        return 39
    if typ == 'pon':
        return 41
    if 'kan' in typ:
        return 42
    if typ == 'hora' or re.match(r'^(tsumo|ron|hora)', lab):
        return 43
    if typ == 'ryukyoku' or lab.startswith('ryukyoku') or 'kyushu' in lab:
        return 44
    if typ == 'none' or lab == 'pass':
        return 45
    return -1


def run_seat(cli, model, bot, ev, seat):
    lines = []
    for e in ev:
        if e['type'] == 'start_kyoku':
            e = dict(e, tehais=[h if k == seat else ['?'] * len(h) for k, h in enumerate(e['tehais'])])
        elif e['type'] == 'tsumo' and e['actor'] != seat:
            e = dict(e, pai='?')
        lines.append(json.dumps(e, ensure_ascii=False))
    p = subprocess.run([cli, '--model', model, '--seat', str(seat), '--bot', bot, '--analyze', '--top-k', '8'],
                       input='\n'.join(lines) + '\n', capture_output=True, text=True)
    if p.returncode != 0:
        raise RuntimeError(p.stderr[-500:])
    return [json.loads(x) for x in p.stdout.splitlines() if x.strip()]


def probs(res):
    m = defaultdict(float)
    for t in res.get('top_k') or []:
        k = to_k(t)
        if k >= 0:
            m[k] += t['prob'] * 100
    return m


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cli', required=True)
    ap.add_argument('--model', required=True)
    ap.add_argument('--bot', required=True)
    ap.add_argument('--shard', type=int, default=0)
    ap.add_argument('--shards', type=int, default=1)
    ap.add_argument('--src', default='data/mortal-s42.json')
    ap.add_argument('--out', required=True)
    ap.add_argument('--limit', type=int, default=0)
    args = ap.parse_args()
    src = json.loads((ROOT / args.src).read_text())
    C = {k: n for n, k in enumerate(src['cols'])}
    by_game = defaultdict(list)
    for r in src['rows']:
        by_game[r[C['g']]].append(r)
    games = [g for g in range(len(src['games'])) if g % args.shards == args.shard]
    if args.limit:
        games = games[:args.limit]
    out_rows = []
    for n, g in enumerate(games):
        game = src['games'][g]
        ev = load_log(game)
        if not ev:
            print('no log', game['id'])
            continue
        seats = sorted({r[C['s']] for r in by_game[g]})
        with ThreadPoolExecutor(4) as ex:
            res = dict(zip(seats, ex.map(lambda s: run_seat(args.cli, args.model, args.bot, ev, s), seats)))
        for r in by_game[g]:
            s, i, real = r[C['s']], r[C['i']], r[C['real']]
            out = res[s]
            if i >= len(out):
                continue
            ri = out[i]
            m = probs(ri)
            if not m and ev[i]['type'] == 'reach' and i > 0:
                # リーチ宣言の後の打牌は、宣言と一緒に決まっている（直前のツモの結果から宣言牌を取る）
                pm = defaultdict(float)
                for t in out[i - 1].get('top_k') or []:
                    mj = t.get('mjai') or {}
                    if (mj.get('type') == 'reach_dahai' or t.get('label', '').startswith('reach')) and mj.get('pai'):
                        pm[tile_k(mj['pai'])] += t['prob']
                tot = sum(pm.values())
                m = defaultdict(float, {k: v / tot * 100 for k, v in pm.items()}) if tot else m
            if not m:
                continue
            merged = defaultdict(float)
            for k, v in m.items():
                merged[norm(k)] += v
            best_n = max(merged, key=merged.get)
            best = max((k for k in m if norm(k) == best_n), key=lambda k: m[k])
            p_real = merged.get(norm(real), 0.0)
            row = list(r)
            row[C['best']] = best
            row[C['pr']] = round(p_real, 2)
            row[C['ql']] = round((merged[best_n] - p_real) / 100, 4)
            top = sorted(m.items(), key=lambda x: -x[1])[:6]
            row[C['top']] = [x for kv in top for x in (kv[0], round(kv[1], 2))]
            out_rows.append(row)
        print(f'{n + 1}/{len(games)} {game["id"]} rows {len(out_rows)}', flush=True)
    Path(args.out).write_text(json.dumps({'bot': args.bot, 'rows': out_rows}, separators=(',', ':')))


if __name__ == '__main__':
    main()
