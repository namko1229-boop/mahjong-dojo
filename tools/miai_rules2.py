#!/usr/bin/env python3
"""Miai B の「踏み込んだ癖」を探す集計（第2弾）。

1手ごとに、AIが選んだ牌と、同じ場面で Mortal-S42 が勧めた牌を、具体的な選択肢の型で比べる。
基準として同じ卓の相手ボット（3席）の選択も数える（相手は牌譜から実際の選択だけを見る）。
出力: data/miai-rules2.json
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
from miai_rules import ti, dora_of, counts, waits, isolated, tb  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def is_term(k):
    return k >= 27 or k % 9 in (0, 8)


def is_simple37(k):
    return k < 27 and 2 <= k % 9 <= 6


def chiitoi_sh(c):
    pairs = sum(1 for x in c if x >= 2)
    kinds = sum(1 for x in c if x)
    return 6 - pairs + max(0, 7 - kinds)


def taatsu_type(c, k):
    """k が「2枚だけの孤立したターツ」の片割れなら、その種類を返す。"""
    if k >= 27 or c[k] != 1:
        return None
    s, n = k // 9 * 9, k % 9
    nb = [j for j in range(s + max(0, n - 2), s + min(8, n + 2) + 1) if j != k and c[j]]
    if len(nb) != 1 or c[nb[0]] != 1:
        return None
    o = nb[0]
    # 相手側にも他の隣がないこと
    on = o % 9
    nb2 = [j for j in range(s + max(0, on - 2), s + min(8, on + 2) + 1) if j not in (o, k) and c[j]]
    if nb2:
        return None
    lo, hi = sorted((n, on))
    if hi - lo == 2:
        return 'カンチャン'
    if (lo, hi) in ((0, 1), (7, 8)):
        return 'ペンチャン'
    return '両面'


class Acc:
    def __init__(self):
        self.d = defaultdict(lambda: [0, 0])

    def add(self, key, hit):
        c = self.d[key]
        c[0] += 1
        c[1] += int(bool(hit))

    def out(self):
        return {k: v for k, v in sorted(self.d.items())}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', default='data/mortal-s42-miaib.json')
    ap.add_argument('--bot', default='Miai B', help='集計するAI')
    ap.add_argument('--out', default='data/miai-rules2.json')
    args = ap.parse_args()
    p = ROOT / args.src
    if not p.exists():
        p = ROOT / 'data/mortal-s42.json'
    src = json.loads(p.read_text())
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
    last_dahai = None
    for i, e in enumerate(ev):
        t = e['type']
        if t == 'start_kyoku':
            st = {'hand': [list(h) for h in e['tehais']], 'mt': [[] for _ in range(4)], 'melds': [0] * 4,
                  'river': [[] for _ in range(4)], 'reach': [False] * 4, 'dora': [dora_of(e['dora_marker'])],
                  'markers': [ti(e['dora_marker'])], 'bakaze': e['bakaze'], 'oya': e['oya'], 'disc': [0] * 4,
                  'scores': e['scores'][:]}
            continue
        if st is None:
            continue
        who = lambda s: 'ai' if s == seat_ai else 'opp'  # noqa: E731

        def visible(k, s):
            """s から見えている枚数（自分の手牌は除く）"""
            v = st['markers'].count(k)
            for s2 in range(4):
                v += st['river'][s2].count(k)
                v += sum(1 for p in st['mt'][s2] if ti(p) == k)
            return v

        def yakuhai(k, s):
            return k >= 31 or k == 27 + 'ESWN'.index(st['bakaze']) or k == 27 + (s - st['oya']) % 4

        def record(probe, key, s, chosen_fn, i_dec, actual, cand=None):
            """chosen_fn(tile_index)->bool を、AI・相手・Mortal で数える。
            cand があるときは、Mortal の推奨がその候補の中にある場面だけを Mortal 側に数える。"""
            A[who(s)][probe].add(key, chosen_fn(actual))
            if s == seat_ai and i_dec in R:
                b = R[i_dec][C['best']]
                if b <= 36:
                    if b >= 34:
                        b = [4, 13, 22][b - 34]
                    if cand is None or b in cand:
                        A['mortal'][probe].add(key, chosen_fn(b))
                        if cand is not None:
                            A['ai_m'][probe].add(key, chosen_fn(actual))

        if t == 'dora':
            st['dora'].append(dora_of(e['dora_marker']))
            st['markers'].append(ti(e['dora_marker']))
        elif t == 'tsumo':
            s = e['actor']
            st['hand'][s].append(e['pai'])
            h = st['hand'][s]
            c = counts(h)
            nxt = ev[i + 1] if i + 1 < len(ev) else {}
            # 暗槓できるとき
            if any(x == 4 for x in c) and nxt.get('actor') == s:
                A[who(s)]['ankan'].add('リーチ中' if st['reach'][s] else '通常', nxt.get('type') == 'ankan')
            # 聴牌取らず：面前・未リーチで聴牌に取れるのに、取らなかったか
            if not st['reach'][s] and st['melds'][s] == 0 and len(h) == 14 and nxt.get('actor') == s:
                tc = []
                for k in range(34):
                    if c[k]:
                        c[k] -= 1
                        if shanten(c, 0) == 0:
                            tc.append(k)
                        c[k] += 1
                if tc and nxt.get('type') in ('dahai', 'reach'):
                    act = ti(ev[i + 2]['pai']) if nxt['type'] == 'reach' and i + 2 < len(ev) and ev[i + 2].get('type') == 'dahai' else (ti(nxt['pai']) if nxt['type'] == 'dahai' else None)
                    if act is not None:
                        key = tb(st['disc'][s] + 1)
                        record('tenpai_skip', key, s, lambda k: k not in tc, i, act)
                        # 七対子の聴牌
                        c2 = c[:]
                        c2[act] -= 1
                        if act in tc and chiitoi_sh(c2) == 0 and shanten(c2, 0) == 0:
                            A[who(s)]['chiitoi_tenpai'].add('聴牌のうち七対子', True)
                        elif act in tc:
                            A[who(s)]['chiitoi_tenpai'].add('聴牌のうち七対子', False)
        elif t == 'dahai':
            s = e['actor']
            h = st['hand'][s]
            c = counts(h)
            k = ti(e['pai'])
            T = st['disc'][s] + 1
            idec = i - 1 if i >= 1 and ev[i - 1].get('actor') == s and ev[i - 1]['type'] in ('tsumo', 'chi', 'pon') else None
            if idec is None and i >= 2 and ev[i - 1]['type'] == 'reach' and ev[i - 2].get('actor') == s:
                idec = i - 2
            anyreach = any(st['reach'])
            if not st['reach'][s] and len(h) % 3 == 2:
                iso_h = [j for j in range(27, 34) if c[j] == 1]
                sh0 = shanten(c[:], st['melds'][s])
                # P1: 序盤、孤立字牌を持ったまま、ブロックの中の 3〜7 を先に切るか
                if T <= 8 and not anyreach and iso_h and st['melds'][s] == 0:
                    def p1(x):
                        return is_simple37(x) and not isolated(c, x)
                    record('simple_first', tb(T), s, p1, idec, k)
                    # 両面の先切り：切った牌が 3〜7 で、残りに同じ色の隣が2枚以上つながる（例 4556 の 4 など）は除き、単純化して数える
                # P2: 生牌と見えている字牌（同じ種類：オタ風どうし／役牌どうし）が両方孤立しているとき、どちらを切るか
                if len(iso_h) >= 2 and k in iso_h:
                    for cat in ('オタ風', '役牌'):
                        grp = [j for j in iso_h if (yakuhai(j, s) if cat == '役牌' else not yakuhai(j, s))]
                        live = [j for j in grp if visible(j, s) == 0]
                        seen = [j for j in grp if visible(j, s) >= 1]
                        if live and seen and k in grp:
                            record('honor_live', cat, s, lambda x, live=live: x in live, idec, k, set(grp))
                # P5: ドラ表示牌の隣（ドラそば）の孤立数牌と、それ以外の孤立数牌が両方あるとき
                iso_n = [j for j in range(27) if isolated(c, j) and j not in st['dora']]
                near = [j for j in iso_n if any(d < 27 and d // 9 == j // 9 and 0 < abs(d % 9 - j % 9) <= 2 for d in st['dora'])]
                far = [j for j in iso_n if j not in near and is_term(j) == False]
                near = [j for j in near if not is_term(j)]
                if near and far and k in near + far and T <= 12:
                    record('dora_soba', tb(T), s, lambda x, near=near: x in near, idec, k, set(near + far))
                # P8: ペンチャンとカンチャンの両方があり、どちらかを崩すとき
                types = {}
                for j in range(27):
                    tt = taatsu_type(c, j)
                    if tt:
                        types.setdefault(tt, []).append(j)
                if 'ペンチャン' in types and 'カンチャン' in types:
                    if k in types['ペンチャン'] + types['カンチャン']:
                        record('penchan_first', '1向聴以下' if sh0 <= 1 else '2向聴以上', s, lambda x, P=types['ペンチャン']: x in P, idec, k, set(types['ペンチャン'] + types['カンチャン']))
                if 'カンチャン' in types and '両面' in types and k in types['カンチャン'] + types['両面']:
                    record('kanchan_vs_ryanmen', '全体', s, lambda x, K=types['カンチャン']: x in K, idec, k, set(types['カンチャン'] + types['両面']))
                # P11: 中盤・誰もリーチしていない・面前1向聴で、ほぼ安全な字牌（2枚以上見えている）を抱えているか
                if 7 <= T <= 12 and not anyreach and st['melds'][s] == 0 and sh0 == 1:
                    safe_h = [j for j in iso_h if visible(j, s) >= 2]
                    if safe_h:
                        record('keep_safe', tb(T), s, lambda x, S=safe_h: x not in S, idec, k)
                # P3c: タンヤオ寄りの切り：孤立した1・9牌と、ブロックに入っている1・9牌以外がある面前の手で、ブロックの外の端牌…
                # 1・9牌を含むターツ（12・89・13・79）と、孤立した字牌がある序盤、どちらを先に切るか
                if T <= 8 and st['melds'][s] == 0 and iso_h:
                    term_t = [j for j in range(27) if is_term(j) and c[j] == 1 and taatsu_type(c, j) in ('ペンチャン', 'カンチャン')]
                    if term_t and k in term_t + iso_h:
                        record('term_taatsu_vs_honor', tb(T), s, lambda x, TT=term_t: x in TT, idec, k, set(term_t + iso_h))
            # 宣言牌
            if ev[i - 1]['type'] == 'reach' and ev[i - 1].get('actor') == s:
                cat = '字牌' if k >= 27 else '1・9' if k % 9 in (0, 8) else '2・8' if k % 9 in (1, 7) else '3・7' if k % 9 in (2, 6) else '4〜6'
                A[who(s)]['riichi_tile'].add(cat, True)
                # 待ちの形（筋ひっかけ・字牌単騎）
                c2 = c[:]
                c2[k] -= 1
                w = waits(c2, st['melds'][s])
                river = list(st['river'][s]) + [k]
                if len(w) == 1:
                    y = w[0]
                    hook = y < 27 and any(r < 27 and r // 9 == y // 9 and abs(r % 9 - y % 9) == 3 for r in river)
                    A[who(s)]['riichi_gukei'].add('筋ひっかけ', hook)
                    A[who(s)]['riichi_gukei'].add('字牌待ち', y >= 27)
            if e['pai'] in h:
                h.remove(e['pai'])
            st['river'][s].append(ti(e['pai']))
            st['disc'][s] += 1
            last_dahai = e
            # 大明槓できるとき
            for s2 in range(4):
                if s2 != s and not st['reach'][s2] and counts(st['hand'][s2])[k] == 3:
                    nx = ev[i + 1] if i + 1 < len(ev) else {}
                    if nx.get('type') in ('pon', 'daiminkan') and nx.get('actor') != s2:
                        continue
                    A[who(s2)]['daiminkan'].add('全体', nx.get('type') == 'daiminkan' and nx.get('actor') == s2)
        elif t in ('chi', 'pon', 'daiminkan', 'ankan'):
            s = e['actor']
            for p in e['consumed']:
                if p in st['hand'][s]:
                    st['hand'][s].remove(p)
            st['mt'][s] += e['consumed'] + ([e['pai']] if 'pai' in e and t != 'ankan' else [])
            st['melds'][s] += 1
            if t in ('chi', 'pon'):
                allt = [ti(p) for p in st['hand'][s] + st['mt'][s]]
                yao = sum(1 for x in allt if is_term(x))
                simple_call = not is_term(ti(e['pai']))
                A[who(s)]['kuitan'].add('鳴いた直後に手牌がすべて中張牌' if simple_call else '（么九牌を鳴いた）', yao == 0)
                A[who(s)]['kuitan_call_share'].add('チー・ポンのうち喰いタン形', yao == 0)
        elif t == 'kakan':
            s = e['actor']
            if e['pai'] in st['hand'][s]:
                st['hand'][s].remove(e['pai'])
            st['mt'][s].append(e['pai'])
        elif t == 'reach_accepted':
            st['reach'][e['actor']] = True
        elif t == 'hora':
            s = e['actor']
            tiles = [ti(p) for p in st['hand'][s] + st['mt'][s]]
            if not e.get('tsumo') and last_dahai is not None:
                tiles.append(ti(last_dahai['pai']))
            tan = all(not is_term(x) for x in tiles)
            route = 'リーチ' if st['reach'][s] else ('副露' if st['melds'][s] else '面前')
            A[who(s)]['tanyao_agari'].add('全体', tan)
            A[who(s)]['tanyao_agari'].add(route, tan)
            pts = e['deltas'][s]
            A[who(s)]['agari_ge8000'].add('断么九形' if tan else 'それ以外', pts >= 7700)


if __name__ == '__main__':
    main()
