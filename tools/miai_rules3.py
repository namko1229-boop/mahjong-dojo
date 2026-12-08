#!/usr/bin/env python3
"""Miai B の癖の集計（第3弾）：456の先切り、終盤の形式聴牌の鳴き、降り方、順位による打ち分け。

出力: data/miai-rules3.json
"""
from __future__ import annotations

import argparse
import datetime as dt
import gzip
import json
import sys
import traceback
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mortal_review import fetch, LOG_URL  # noqa: E402
from style_features import shanten  # noqa: E402
from miai_rules import ti, dora_of, counts, isolated  # noqa: E402
from miai_rules2 import Acc, is_term  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def best_after_discard(c, melds):
    b = 9
    for k in range(34):
        if c[k]:
            c[k] -= 1
            s = shanten(c, melds)
            c[k] += 1
            if s < b:
                b = s
    return b


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', default='data/mortal-s42-miaib.json')
    ap.add_argument('--bot', default='Miai B', help='集計するAI')
    ap.add_argument('--out', default='data/miai-rules3.json')
    args = ap.parse_args()
    src = json.loads((ROOT / args.src).read_text())
    C = {k: n for n, k in enumerate(src['cols'])}
    rows_by = defaultdict(dict)
    for r in src['rows']:
        g0 = src['games'][r[C['g']]]
        if g0['bot'] == args.bot and r[C['s']] == g0['seat']:
            rows_by[r[C['g']]][r[C['i']]] = r
    A = {w: defaultdict(Acc) for w in ('ai', 'opp', 'mortal', 'ai_m')}
    used = errors = 0
    for g, game in enumerate(src['games']):
        if game['bot'] != args.bot:
            continue
        raw = None
        base = dt.date.fromisoformat(game['d'])
        for off in (0, -1, 1):
            raw = fetch(LOG_URL.format(date=(base + dt.timedelta(days=off)).strftime('%Y/%m/%d'), id=game['id']))
            if raw:
                break
        if not raw:
            continue
        ev = [json.loads(x) for x in (gzip.decompress(raw) if raw[:2] == b'\x1f\x8b' else raw).decode().splitlines() if x.strip()]
        try:
            process(ev, game['seat'], rows_by.get(g, {}), C, A)
            used += 1
        except Exception:
            errors += 1
            if errors <= 3:
                traceback.print_exc()
    out = {'generated': src.get('generated'), 'games': used, 'errors': errors,
           **{w: {k: v.out() for k, v in A[w].items()} for w in A}}
    (ROOT / args.out).write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
    print('games', used, 'errors', errors)


def process(ev, seat_ai, R, C, A):
    st = None
    for i, e in enumerate(ev):
        t = e['type']
        if t == 'start_kyoku':
            sc = e['scores']
            rank = [1 + sum(1 for q in range(4) if sc[q] > sc[p] or (sc[q] == sc[p] and q < p)) for p in range(4)]
            st = {'hand': [list(h) for h in e['tehais']], 'mt': [[] for _ in range(4)], 'melds': [0] * 4,
                  'river': [[] for _ in range(4)], 'reach': [False] * 4, 'safe': [set() for _ in range(4)],
                  'dora': [dora_of(e['dora_marker'])], 'bakaze': e['bakaze'], 'oya': e['oya'], 'disc': [0] * 4,
                  'rank': rank, 'south': e['bakaze'] != 'E', 'last': e['bakaze'] != 'E' and e['kyoku'] == 4}
            continue
        if st is None:
            continue
        who = lambda s: 'ai' if s == seat_ai else 'opp'  # noqa: E731

        def rec(probe, key, s, fn, i_dec, actual, cand=None, best_ok=lambda b: b <= 36):
            A[who(s)][probe].add(key, fn(actual))
            if s == seat_ai and i_dec in R:
                b = R[i_dec][C['best']]
                if best_ok(b):
                    if b in (34, 35, 36):
                        b = [4, 13, 22][b - 34]
                    if cand is None or b in cand:
                        A['mortal'][probe].add(key, fn(b))
                        A['ai_m'][probe].add(key, fn(actual))

        if t == 'dora':
            st['dora'].append(dora_of(e['dora_marker']))
        elif t == 'tsumo':
            s = e['actor']
            st['hand'][s].append(e['pai'])
            h = st['hand'][s]
            nxt = ev[i + 1] if i + 1 < len(ev) else {}
            # 南場の順位ごとのリーチ判断（面前の聴牌に取れる場面）
            if st['south'] and st['melds'][s] == 0 and not st['reach'][s] and len(h) == 14 and nxt.get('actor') == s:
                c = counts(h)
                tc = [k for k in range(34) if c[k] and (c.__setitem__(k, c[k] - 1) or True) and (shanten(c, 0) == 0, c.__setitem__(k, c[k] + 1))[0]]
                if tc:
                    act = None
                    if nxt['type'] == 'reach':
                        act = 'reach'
                    elif nxt['type'] == 'dahai' and ti(nxt['pai']) in tc:
                        act = 'dama'
                    if act:
                        key = f"{'南4局' if st['last'] else '南場'}|{st['rank'][s]}位"
                        A[who(s)]['riichi_rank'].add(key, act == 'reach')
                        if s == seat_ai and i in R:
                            A['mortal']['riichi_rank'].add(key, R[i][C['best']] == 37)
                            A['ai_m']['riichi_rank'].add(key, act == 'reach')
        elif t == 'dahai':
            s = e['actor']
            h = st['hand'][s]
            c = counts(h)
            k = ti(e['pai'])
            T = st['disc'][s] + 1
            idec = i - 1 if ev[i - 1].get('actor') == s and ev[i - 1]['type'] in ('tsumo', 'chi', 'pon') else None
            riichers = [p for p in range(4) if p != s and st['reach'][p]]
            if not st['reach'][s] and len(h) % 3 == 2:
                sh0 = shanten(c[:], st['melds'][s])
                # (1) 456の先切り：序盤、不要な孤立牌（字牌・1・9）を残したまま、孤立していない4〜6を切るか
                if T <= 9 and not riichers and st['melds'][s] == 0:
                    useless = [j for j in range(34) if is_term(j) and isolated(c, j) and j not in st['dora']]
                    if useless:
                        def f456(x):
                            return x < 27 and 3 <= x % 9 <= 5 and not isolated(c, x)
                        key = '1〜5巡' if T <= 5 else '6〜9巡'
                        rec('cut456', key, s, f456, idec, k)
                        # 誰の河にも出ていない4〜6か
                        if f456(k):
                            seen = any(k in st['river'][p] for p in range(4))
                            A[who(s)]['cut456_unseen'].add('河に1枚も出ていない牌', not seen)
                        # 456を切った後に両面が残るか（例：4567 から 4、3456 から 6 など）
                        if f456(k):
                            c2 = c[:]
                            c2[k] -= 1
                            ry = any(c2[j] and c2[j + 1] and 1 <= j % 9 <= 6 for j in range(k // 9 * 9, k // 9 * 9 + 8))
                            A[who(s)]['cut456_ryanmen'].add('切った後に両面が残る', ry)
                # (3) 降り方：他家リーチ中・2向聴以上、どの種類の牌を切るか
                if riichers and sh0 >= 2:
                    safe_all = set.intersection(*[st['safe'][p] for p in riichers])

                    def cat(x):
                        if x in safe_all:
                            return '現物'
                        if x >= 27:
                            return '字牌'
                        n = x % 9
                        ok = True
                        for p in riichers:
                            sf = st['safe'][p]
                            if n <= 2:
                                ok &= (x + 3) in sf
                            elif n >= 6:
                                ok &= (x - 3) in sf
                            else:
                                ok &= (x - 3) in sf and (x + 3) in sf
                        return '筋' if ok else '無筋'
                    has_g = any(c[j] and j in safe_all for j in range(34))
                    has_h = any(c[j] and j >= 27 and j not in safe_all for j in range(34))
                    key0 = '現物あり' if has_g else '現物なし'
                    for cc in ('現物', '字牌', '筋', '無筋'):
                        rec('fold_cat', f'{key0}|{cc}', s, lambda x, cc=cc: cat(x) == cc, idec, k)
                    if not has_g and has_h:
                        # 現物がなく、字牌（現物でない）と筋の両方があるとき、どちらから切るか
                        has_suji = any(c[j] and cat(j) == '筋' for j in range(27))
                        if has_suji:
                            rec('fold_honor_vs_suji', '現物なし', s, lambda x: cat(x) == '字牌', idec, k,
                                cand={j for j in range(34) if c[j] and cat(j) in ('字牌', '筋')})
                # (4) 南場の順位ごとの押し：他家リーチ中・1向聴で、現物以外を切ったか
                if riichers and sh0 == 1 and st['south']:
                    safe_all = set.intersection(*[st['safe'][p] for p in riichers])
                    key = f"{'南4局' if st['last'] else '南場'}|{st['rank'][s]}位"
                    rec('push_rank', key, s, lambda x: x not in safe_all, idec, k)
            if e['pai'] in h:
                h.remove(e['pai'])
            st['river'][s].append(k)
            st['disc'][s] += 1
            for p in range(4):
                if st['reach'][p]:
                    st['safe'][p].add(k)
            # (2) 鳴けば聴牌になるとき、鳴くか（他家の打牌に対して）
            nx = ev[i + 1] if i + 1 < len(ev) else {}
            for s2 in range(4):
                if s2 == s or st['reach'][s2]:
                    continue
                if nx.get('type') in ('pon', 'daiminkan', 'hora') and nx.get('actor') != s2:
                    continue
                c2 = counts(st['hand'][s2])
                opts = []
                if c2[k] >= 2:
                    opts.append((k, k))
                if s2 == (s + 1) % 4 and k < 27:
                    n = k % 9
                    for a, b in ((-2, -1), (-1, 1), (1, 2)):
                        if 0 <= n + a <= 8 and 0 <= n + b <= 8 and c2[k + a] and c2[k + b]:
                            opts.append((k + a, k + b))
                if not opts:
                    continue
                sh_now = shanten(c2[:], st['melds'][s2])
                if sh_now <= 0:
                    continue
                to_tenpai = False
                for a, b in opts:
                    c3 = c2[:]
                    c3[a] -= 1
                    c3[b] -= 1
                    if best_after_discard(c3, st['melds'][s2] + 1) == 0:
                        to_tenpai = True
                        break
                if not to_tenpai:
                    continue
                T2 = st['disc'][s2] + 1
                phase = '14巡〜' if T2 >= 14 else '10〜13巡' if T2 >= 10 else '〜9巡'
                menz = '面前' if st['melds'][s2] == 0 else '副露済み'
                called = nx.get('type') in ('chi', 'pon', 'daiminkan') and nx.get('actor') == s2
                key = f'{menz}|{phase}'
                A[who(s2)]['call_to_tenpai'].add(key, called)
                if s2 == seat_ai and i in R and not R[i][C['u']]:
                    A['mortal']['call_to_tenpai'].add(key, R[i][C['best']] in (38, 39, 40, 41, 42))
                    A['ai_m']['call_to_tenpai'].add(key, called)
        elif t in ('chi', 'pon', 'daiminkan', 'ankan'):
            s = e['actor']
            for p in e['consumed']:
                if p in st['hand'][s]:
                    st['hand'][s].remove(p)
            st['mt'][s] += e['consumed'] + ([e['pai']] if 'pai' in e and t != 'ankan' else [])
            st['melds'][s] += 1
        elif t == 'kakan':
            s = e['actor']
            if e['pai'] in st['hand'][s]:
                st['hand'][s].remove(e['pai'])
        elif t == 'reach_accepted':
            a = e['actor']
            st['reach'][a] = True
            st['safe'][a] = set(st['river'][a])


if __name__ == '__main__':
    main()
