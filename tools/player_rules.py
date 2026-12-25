#!/usr/bin/env python3
"""天鳳のプレイヤー（例：未払い）の牌譜で、Miai B・我做了错饭 と同じ「法則」の集計をする。

miai_rules / miai_rules2 / miai_rules3 の process() をそのまま使うので、項目は
data/miai-rules*.json・wozuo-rules*.json と同じ形になる。'opp' は同卓の鳳凰卓の人間3人ぶん。
Mortal の推奨（vs_mortal・mortal）は無いので空になる。

使い方: python tools/player_rules.py mibarai
出力: data/players/<slug>/rules.json・rules2.json・rules3.json
"""
from __future__ import annotations

import json
import sys
import traceback
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import miai_rules as R1  # noqa: E402
import miai_rules2 as R2  # noqa: E402
import miai_rules3 as R3  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def games(slug):
    d = ROOT / 'data/players' / slug / 'mjai'
    for p in sorted(d.glob('*.json')):
        g = json.loads(p.read_text())
        yield g['id'], g['seat'], g['events']


def main(slug):
    out_dir = ROOT / 'data/players' / slug
    W = {who: defaultdict(R1.Acc) for who in ('ai', 'opp')}
    M = {who: defaultdict(R1.Mean) for who in ('ai', 'opp')}
    S = defaultdict(R1.Acc)
    kyoku_n = {'ai': 0, 'opp': 0}
    A2 = {w: defaultdict(R2.Acc) for w in ('ai', 'opp', 'mortal', 'ai_m')}
    A3 = {w: defaultdict(R2.Acc) for w in ('ai', 'opp', 'mortal', 'ai_m')}
    used = [0, 0, 0]
    err = [0, 0, 0]
    for gid, seat, ev in games(slug):
        for n, f in enumerate((lambda: R1.process(ev, seat, {}, {}, W, M, S, kyoku_n),
                               lambda: R2.process(ev, seat, {}, {}, A2),
                               lambda: R3.process(ev, seat, {}, {}, A3))):
            try:
                f()
                used[n] += 1
            except Exception:
                err[n] += 1
                if err[n] <= 2:
                    print('[error]', n + 1, gid)
                    traceback.print_exc()
    o1 = {'games': used[0], 'errors': err[0], 'kyoku': kyoku_n,
          'ai': {k: v.out() for k, v in W['ai'].items()}, 'opp': {k: v.out() for k, v in W['opp'].items()},
          'ai_mean': {k: v.out() for k, v in M['ai'].items()}, 'opp_mean': {k: v.out() for k, v in M['opp'].items()}}
    (out_dir / 'rules.json').write_text(json.dumps(o1, ensure_ascii=False, separators=(',', ':')))
    for n, A, name in ((1, A2, 'rules2.json'), (2, A3, 'rules3.json')):
        o = {'games': used[n], 'errors': err[n], **{w: {k: v.out() for k, v in A[w].items()} for w in ('ai', 'opp')}}
        (out_dir / name).write_text(json.dumps(o, ensure_ascii=False, separators=(',', ':')))
    print('games', used, 'errors', err)


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'mibarai')
