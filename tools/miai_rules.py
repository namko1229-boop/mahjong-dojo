#!/usr/bin/env python3
"""Miai B の打ち方から「人が真似できる法則」を探すための集計。

入力: data/mortal-s42-miaib.json（Miai B の席だけを Mortal-S42 で検討した結果）と RiichiLab の牌譜。
同じ卓の相手ボット（3席）を基準として並べ、Mortal-S42 の推奨とも比べる。
出力: data/miai-rules.json
"""
from __future__ import annotations

import gzip
import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mortal_review import fetch, LOG_URL  # noqa: E402
from style_features import shanten  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
HON = 'ESWNPFC'


def ti(p: str) -> int:
    b = p[:-1] if p.endswith('r') else p
    if b in HON:
        return 27 + HON.index(b)
    return 'mps'.index(b[1]) * 9 + int(b[0]) - 1


def dora_of(marker: str) -> int:
    i = ti(marker)
    if i < 27:
        return i // 9 * 9 + (i % 9 + 1) % 9
    if i < 31:
        return 27 + (i - 27 + 1) % 4
    return 31 + (i - 31 + 1) % 3


def tb(t: int) -> str:
    return '1-6' if t <= 6 else '7-9' if t <= 9 else '10-12' if t <= 12 else '13-'


class Acc:
    """割合の集計：key -> [分母, 分子]"""
    def __init__(self):
        self.d = defaultdict(lambda: [0, 0])

    def add(self, key, hit):
        c = self.d[key]
        c[0] += 1
        c[1] += int(bool(hit))

    def out(self):
        return {k: v for k, v in sorted(self.d.items())}


class Mean:
    def __init__(self):
        self.d = defaultdict(lambda: [0, 0.0])

    def add(self, key, v):
        c = self.d[key]
        c[0] += 1
        c[1] += v

    def out(self):
        return {k: [v[0], round(v[1] / v[0], 2) if v[0] else None] for k, v in sorted(self.d.items())}


def counts(tiles):
    c = [0] * 34
    for p in tiles:
        c[ti(p)] += 1
    return c


def waits(c13, melds):
    out = []
    for y in range(34):
        if c13[y] >= 4:
            continue
        c13[y] += 1
        if shanten(c13, melds) == -1:
            out.append(y)
        c13[y] -= 1
    return out


def isolated(c, k):
    if c[k] != 1:
        return False
    if k >= 27:
        return True
    lo, hi = k // 9 * 9, k // 9 * 9 + 8
    return not any(c[j] for j in range(max(lo, k - 2), min(hi, k + 2) + 1) if j != k)


def main():
    import argparse
    import traceback
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', default='data/mortal-s42-miaib.json')
    ap.add_argument('--bot', default='Miai B', help='集計するAI')
    ap.add_argument('--out', default='data/miai-rules.json')
    args = ap.parse_args()
    p = ROOT / args.src
    if not p.exists():
        print('入力がないため data/mortal-s42.json で代用します')
        p = ROOT / 'data/mortal-s42.json'
    src = json.loads(p.read_text())
    C = {k: n for n, k in enumerate(src['cols'])}
    rows_by = defaultdict(dict)
    for r in src['rows']:
        g0 = src['games'][r[C['g']]]
        if g0['bot'] == args.bot and r[C['s']] == g0['seat']:
            rows_by[r[C['g']]][r[C['i']]] = r
    src['games'] = [dict(x, _skip=(x['bot'] != args.bot)) for x in src['games']]
    errors = 0

    W = {who: defaultdict(Acc) for who in ('ai', 'opp')}   # 割合
    M = {who: defaultdict(Mean) for who in ('ai', 'opp')}  # 平均
    S = defaultdict(Acc)  # Miai B の判断に対する Mortal-S42 の推奨（同じ場面）
    used = 0
    kyoku_n = {'ai': 0, 'opp': 0}

    for g, game in enumerate(src['games']):
        if game.get('_skip'):
            continue
        seat_ai = game['seat']
        raw = None
        for d in (game['d'],):
            raw = fetch(LOG_URL.format(date=d.replace('-', '/'), id=game['id']))
        if raw is None:
            import datetime as dt
            base = dt.date.fromisoformat(game['d'])
            for off in (-1, 1):
                raw = fetch(LOG_URL.format(date=(base + dt.timedelta(days=off)).strftime('%Y/%m/%d'), id=game['id']))
                if raw:
                    break
        if raw is None:
            continue
        ev = [json.loads(x) for x in (gzip.decompress(raw) if raw[:2] == b'\x1f\x8b' else raw).decode().splitlines() if x.strip()]
        R = rows_by.get(g, {})
        try:
            process(ev, seat_ai, R, C, W, M, S, kyoku_n)
            used += 1
        except Exception:
            errors += 1
            if errors <= 3:
                traceback.print_exc()

    out = {'model': src.get('model'), 'generated': src.get('generated'), 'games': used, 'errors': errors, 'kyoku': kyoku_n,
           'ai': {k: v.out() for k, v in W['ai'].items()}, 'opp': {k: v.out() for k, v in W['opp'].items()},
           'ai_mean': {k: v.out() for k, v in M['ai'].items()}, 'opp_mean': {k: v.out() for k, v in M['opp'].items()},
           'vs_mortal': {k: v.out() for k, v in S.items()}}
    (ROOT / args.out).write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
    print('games', used, 'errors', errors)


def process(ev, seat_ai, R, C, W, M, S, kyoku_n):
    if True:
        st = None
        for i, e in enumerate(ev):
            t = e['type']
            if t == 'start_kyoku':
                st = {'hand': [list(h) for h in e['tehais']], 'mt': [[] for _ in range(4)], 'melds': [0] * 4,
                      'calls': [0] * 4, 'disc': [0] * 4, 'reach': [False] * 4, 'dora': [dora_of(e['dora_marker'])],
                      'bakaze': e['bakaze'], 'oya': e['oya'], 'kyoku': e['kyoku'], 'scores': e['scores'][:],
                      'first_call': [None] * 4}
                for s in range(4):
                    kyoku_n['ai' if s == seat_ai else 'opp'] += 1
                continue
            if st is None:
                continue
            who = lambda s: 'ai' if s == seat_ai else 'opp'  # noqa: E731

            def dora_cnt(s):
                ts = st['hand'][s] + st['mt'][s]
                return sum(st['dora'].count(ti(p)) for p in ts) + sum(1 for p in ts if p.endswith('r'))

            if t == 'dora':
                st['dora'].append(dora_of(e['dora_marker']))
            elif t == 'tsumo':
                s = e['actor']
                st['hand'][s].append(e['pai'])
                nxt = ev[i + 1] if i + 1 < len(ev) else {}
                # --- リーチできる聴牌での選択（面前・未リーチ・持ち点1000以上）
                if st['melds'][s] == 0 and not st['reach'][s] and st['scores'][s] >= 1000 and sum(1 for x in st['hand'][s]) == 14:
                    c = counts(st['hand'][s])
                    tenpai_cuts = []
                    for k in range(34):
                        if c[k]:
                            c[k] -= 1
                            if shanten(c, 0) == 0:
                                tenpai_cuts.append(k)
                            c[k] += 1
                    if tenpai_cuts and nxt.get('actor') == s:
                        act = None
                        cut = None
                        if nxt['type'] == 'reach':
                            act = 'reach'
                            d2 = ev[i + 2] if i + 2 < len(ev) else {}
                            cut = ti(d2['pai']) if d2.get('type') == 'dahai' else None
                        elif nxt['type'] == 'dahai' and ti(nxt['pai']) in tenpai_cuts:
                            act = 'dama'
                            cut = ti(nxt['pai'])
                        if act and cut is not None:
                            c[cut] -= 1
                            w = waits(c, 0)
                            seen = c[:]
                            for s2 in range(4):
                                for p in st['mt'][s2]:
                                    seen[ti(p)] += 1
                            left = sum(max(0, 4 - seen[y]) for y in w)
                            dc = dora_cnt(s) - (1 if cut in st['dora'] else 0)
                            tanyao = all((k < 27 and k % 9 not in (0, 8)) for k in range(34) for _ in range(c[k])) and all(y < 27 and y % 9 not in (0, 8) for y in w)
                            yakuhai = any(c[k] >= 3 for k in range(31, 34)) or c[27 + 'ESWN'.index(st['bakaze'])] >= 3 or c[27 + (s - st['oya']) % 4] >= 3
                            c[cut] += 1
                            turn = st['disc'][s] + 1
                            wq = '良形' if len(w) >= 2 else '愚形'
                            yaku = '役あり' if (tanyao or yakuhai) else '役なし'
                            dk = '0' if dc <= 0 else '1' if dc == 1 else '2+'
                            others = any(st['reach'][p] for p in range(4) if p != s)
                            for key in (f'待ち|{wq}', f'巡目|{tb(turn)}', f'待ち×巡目|{wq}|{tb(turn)}', f'役|{yaku}',
                                        f'ドラ|{dk}', f'役×ドラ|{yaku}|{dk}', f'他家リーチ|{"あり" if others else "なし"}',
                                        f'親子|{"親" if s == st["oya"] else "子"}', f'残り枚数|{"0-2" if left <= 2 else "3-4" if left <= 4 else "5-"}'):
                                W[who(s)]['riichi'].add(key, act == 'reach')
                                if s == seat_ai and i in R:
                                    S['riichi_' + key].add('mortal', R[i][C['best']] == 37)
                                    S['riichi_' + key].add('ai', act == 'reach')
            elif t == 'dahai':
                s = e['actor']
                h = st['hand'][s]
                # --- 序盤の孤立牌の切り順（1〜9巡目、切った牌が孤立牌のとき、その種類）
                c = counts(h)
                k = ti(e['pai'])
                turn = st['disc'][s] + 1
                if turn <= 9 and st['melds'][s] == 0 and isolated(c, k):
                    if k in st['dora']:
                        kind = 'ドラ'
                    elif k >= 31 or k == 27 + 'ESWN'.index(st['bakaze']) or k == 27 + (s - st['oya']) % 4:
                        kind = '役牌'
                    elif k >= 27:
                        kind = 'オタ風'
                    elif k % 9 in (0, 8):
                        kind = '1・9牌'
                    elif k % 9 in (1, 7):
                        kind = '2・8牌'
                    else:
                        kind = '3〜7牌'
                    M[who(s)]['iso_turn'].add(kind, turn)
                    W[who(s)]['iso_kind'].add(f'{tb(turn)}|{kind}', True)
                # 孤立したドラを持っているとき、その巡で切ったか
                for dk in set(st['dora']):
                    if c[dk] == 1 and isolated(c, dk) and turn <= 12:
                        W[who(s)]['iso_dora_cut'].add(tb(turn), k == dk)
                        if s == seat_ai and (i - 1) in R and R[i - 1][C['best']] <= 33:
                            S['iso_dora_' + tb(turn)].add('ai', k == dk)
                            S['iso_dora_' + tb(turn)].add('mortal', R[i - 1][C['best']] == dk)
                if e['pai'] in h:
                    h.remove(e['pai'])
                st['disc'][s] += 1
                # --- 他家の打牌に鳴けるか（チー・ポン）→ 鳴いたか
                for s2 in range(4):
                    if s2 == s or st['reach'][s2]:
                        continue
                    c2 = counts(st['hand'][s2])
                    can_pon = c2[k] >= 2
                    can_chi = False
                    if s2 == (s + 1) % 4 and k < 27:
                        n = k % 9
                        for a, b in ((-2, -1), (-1, 1), (1, 2)):
                            if 0 <= n + a <= 8 and 0 <= n + b <= 8 and c2[k + a] and c2[k + b]:
                                can_chi = True
                    if not (can_pon or can_chi):
                        continue
                    nx = ev[i + 1] if i + 1 < len(ev) else {}
                    called = nx.get('type') in ('chi', 'pon', 'daiminkan') and nx.get('actor') == s2
                    other_call = nx.get('type') in ('pon', 'daiminkan', 'hora') and nx.get('actor') != s2
                    if other_call:
                        continue
                    sh0 = shanten(c2[:], st['melds'][s2])
                    dc = dora_cnt(s2)
                    yakuhai = k >= 31 or k == 27 + 'ESWN'.index(st['bakaze']) or k == 27 + (s2 - st['oya']) % 4
                    shb = '聴牌' if sh0 <= 0 else '1向聴' if sh0 == 1 else '2向聴' if sh0 == 2 else '3向聴以上'
                    menz = '面前' if st['melds'][s2] == 0 else '副露済み'
                    dk = '0' if dc <= 0 else '1' if dc == 1 else '2+'
                    keys = [f'{menz}|{shb}', f'{menz}|ドラ{dk}']
                    if yakuhai and can_pon:
                        keys.append(f'役牌ポン|{tb(st["disc"][s2] + 1)}')
                    elif menz == '面前':
                        keys.append(f'面前・役牌以外|ドラ{dk}|{shb}')
                    for key in keys:
                        W[who(s2)]['call'].add(key, called)
                    if s2 == seat_ai and i in R and not R[i][C['u']]:
                        for key in keys:
                            S['call_' + key].add('ai', called)
                            S['call_' + key].add('mortal', R[i][C['best']] in (38, 39, 40, 41, 42))
            elif t in ('chi', 'pon', 'daiminkan', 'ankan'):
                s = e['actor']
                for p in e['consumed']:
                    if p in st['hand'][s]:
                        st['hand'][s].remove(p)
                st['mt'][s] += e['consumed'] + ([e['pai']] if 'pai' in e and t != 'ankan' else [])
                st['melds'][s] += 1
                if t != 'ankan':
                    st['calls'][s] += 1
                    if st['first_call'][s] is None:
                        st['first_call'][s] = st['disc'][s] + 1
                        M[who(s)]['first_call_turn'].add('全体', st['disc'][s] + 1)
            elif t == 'kakan':
                s = e['actor']
                if e['pai'] in st['hand'][s]:
                    st['hand'][s].remove(e['pai'])
                st['mt'][s].append(e['pai'])
            elif t == 'reach_accepted':
                st['reach'][e['actor']] = True
                st['scores'] = e.get('scores', st['scores'])
            elif t == 'hora':
                s = e['actor']
                gain = e['deltas'][s]
                route = 'リーチ' if st['reach'][s] else ('副露' if st['calls'][s] else '面前ダマ')
                M[who(s)]['agari_pts'].add(route, gain)
                M[who(s)]['agari_pts'].add('全体', gain)
                M[who(s)]['agari_turn'].add(route, st['disc'][s])
                W[who(s)]['agari_route'].add(route, True)
                ron = not e.get('tsumo') and e.get('target') not in (None, s)
                for s2 in range(4):
                    W[who(s2)]['agari_rate'].add('全体', s2 == s)
                    W[who(s2)]['dealin'].add('全体', ron and s2 == e['target'])
                    if ron and s2 == e['target']:
                        M[who(s2)]['dealin_pts'].add('全体', -e['deltas'][s2])
                for s2 in range(4):
                    if st['reach'][s2]:
                        W[who(s2)]['riichi_result'].add('和了', s2 == s)
                        W[who(s2)]['riichi_result'].add('放銃', s2 == e.get('target') and not e.get('tsumo') and s2 != s)
                st = st  # 同じ局でダブロンがある
            elif t == 'ryukyoku':
                for s2 in range(4):
                    W[who(s2)]['agari_rate'].add('全体', False)
                    W[who(s2)]['dealin'].add('全体', False)
                    if st['reach'][s2]:
                        W[who(s2)]['riichi_result'].add('和了', False)
                        W[who(s2)]['riichi_result'].add('放銃', False)
            elif t == 'end_kyoku':
                for s2 in range(4):
                    W[who(s2)]['call_kyoku'].add('副露した局', st['calls'][s2] > 0)
                    W[who(s2)]['riichi_kyoku'].add('リーチした局', st['reach'][s2])



if __name__ == '__main__':
    main()
