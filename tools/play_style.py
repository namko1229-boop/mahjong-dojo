#!/usr/bin/env python3
"""手本アカウントの打ち方の特徴を、牌譜だけから場面別に集計する。

- 他家リーチを受けたとき：向聴数ごとに、現物を切る／現物以外を押す／向聴を落とす の割合
- 聴牌したとき：リーチかダマか（巡目・待ちの良し悪し・他家リーチの有無・南場の順位ごと）
- 鳴ける場面：役牌ポン・その他のポン・チーをした割合
- 序盤の捨て牌：1〜6打目の字牌・么九牌・中張牌の割合、孤立役牌を切る巡目
- 聴牌までの巡目、1向聴から聴牌になった巡目
出力: data/play-style.json
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import tenhou_stats as TS  # noqa: E402
from player_stats import load  # noqa: E402
from style_features import shanten  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
HON = 'ESWNPFC'


def k34(p: str) -> int:
    return TS.t34(p)


def cnt(hand):
    c = [0] * 34
    for p in hand:
        c[k34(p)] += 1
    return c


def waits(c, melds):
    out = []
    for t in range(34):
        if c[t] >= 4:
            continue
        c[t] += 1
        if shanten(c, melds) == -1:
            out.append(t)
        c[t] -= 1
    return out


def rank_of(scores, seat):
    return 1 + sum(1 for p in range(4) if scores[p] > scores[seat] or (scores[p] == scores[seat] and p < seat))


def tb(turn):
    return '1-6巡' if turn <= 6 else '7-12巡' if turn <= 12 else '13巡-'


class Acc(defaultdict):
    def __init__(self):
        super().__init__(lambda: [0, 0])
        self.n = defaultdict(float)

    def add(self, key, hit):
        v = self[key]
        v[0] += int(bool(hit))
        v[1] += 1


def analyze(A: Acc, ev, seat):
    st = None
    for i, e in enumerate(ev):
        t = e['type']
        if t == 'start_kyoku':
            st = {'hand': [list(h) for h in e['tehais']], 'melds': [0] * 4, 'menzen': [True] * 4, 'reach': [False] * 4,
                  'river': [[] for _ in range(4)], 'safe': [set() for _ in range(4)], 'disc': [0] * 4, 'scores': list(e['scores']),
                  'bakaze': e['bakaze'], 'kyoku': e['kyoku'], 'oya': e['oya'], 'visible': [0] * 34, 'left': 70,
                  'tenpai_turn': None, 'one_turn': None, 'pend': -1, 'first_disc': [], 'iso_yaku_cut': None}
            st['visible'][k34(e['dora_marker'])] += 1
            continue
        if st is None:
            continue
        if t == 'tsumo':
            st['hand'][e['actor']].append(e['pai'])
            st['left'] -= 1
            continue
        if t == 'dora':
            st['visible'][k34(e['dora_marker'])] += 1
            continue
        if t == 'reach':
            st['pend'] = e['actor']
            continue
        if t == 'reach_accepted':
            a = e['actor']
            st['reach'][a] = True
            st['scores'][a] -= 1000
            continue
        if t == 'dahai':
            a = e['actor']
            p = e['pai']
            h = st['hand'][a]
            if a == seat:
                decide(A, st, ev, i, e)
            if p in h:
                h.remove(p)
            st['river'][a].append(p)
            st['visible'][k34(p)] += 1
            st['disc'][a] += 1
            k = k34(p)
            st['safe'][a].add(k)  # 自分の捨て牌はその人に対して現物
            for r in range(4):
                if r != a and st['reach'][r]:
                    st['safe'][r].add(k)  # リーチ後に通った牌
            if st['pend'] == a:
                st['pend'] = -1
            # 鳴ける場面（自分以外の打牌）
            if a != seat and not st['reach'][seat]:
                call_chance(A, st, ev, i, e, seat)
            continue
        if t in ('chi', 'pon', 'daiminkan', 'ankan', 'kakan'):
            a = e['actor']
            h = st['hand'][a]
            for q in e.get('consumed', []):
                if q in h:
                    h.remove(q)
                else:
                    for x in h:
                        if x.replace('r', '') == q.replace('r', ''):
                            h.remove(x)
                            break
            if t == 'kakan' and e['pai'] in h:
                h.remove(e['pai'])
            if t in ('chi', 'pon', 'daiminkan'):
                st['melds'][a] += 1
                st['menzen'][a] = False
                for q in e['consumed']:
                    st['visible'][k34(q)] += 1
            elif t == 'ankan':
                st['melds'][a] += 1
                for q in e['consumed']:
                    st['visible'][k34(q)] += 1
            else:
                st['visible'][k34(e['pai'])] += 1
            continue
        if t in ('hora', 'ryukyoku'):
            d = e.get('deltas')
            if d:
                st['scores'] = [x + y for x, y in zip(st['scores'], d)]
            continue
        if t == 'end_kyoku':
            if st['tenpai_turn'] is not None:
                A.n['tenpai_turn_sum'] += st['tenpai_turn']
                A.n['tenpai_turn_n'] += 1
            continue


def yakuhai(st, seat, k):
    if k >= 31:
        return True
    if k == 27 + 'ESWN'.index(st['bakaze']):
        return True
    if k == 27 + (seat - st['oya']) % 4:
        return True
    return False


def decide(A: Acc, st, ev, i, e):
    """自分の打牌1回ぶんの集計。"""
    seat = e['actor']
    h = st['hand'][seat]
    m = st['melds'][seat]
    c = cnt(h)
    turn = st['disc'][seat] + 1
    before = shanten(c, m)
    p = e['pai']
    k = k34(p)
    c2 = list(c)
    c2[k] -= 1
    after = shanten(c2, m)

    # 聴牌・1向聴に初めて届いた巡目
    if after == 0 and st['tenpai_turn'] is None:
        st['tenpai_turn'] = turn
    # 序盤の捨て牌の種類
    if turn <= 6 and st['menzen'][seat] and not any(st['reach']):
        kind = '字牌' if k >= 27 else '么九' if k % 9 in (0, 8) else '中張'
        A.add(('first6', kind), True)
        A.add(('first6', '_all'), True)
        if k >= 27 and c[k] == 1:
            A.add(('iso_honor_cut', '役牌' if yakuhai(st, seat, k) else 'オタ風'), True)
            A.n['iso_honor_turn_' + ('役牌' if yakuhai(st, seat, k) else 'オタ風')] += turn

    riichi_others = [r for r in range(4) if r != seat and st['reach'][r]]
    my_reach = st['reach'][seat] or st['pend'] == seat

    # 他家リーチを受けた押し引き（自分がリーチしていないとき）
    if riichi_others and not st['reach'][seat]:
        safe = all(k in st['safe'][r] for r in riichi_others)
        sb = '聴牌' if before <= 0 else '1向聴' if before == 1 else '2向聴以上'
        if safe:
            act = '現物'
        elif after > before:
            act = '崩し（現物以外）'
        else:
            act = '押し'
        if after > before and safe:
            act = '現物（向聴を落とす）'
        A.add(('vs_riichi', sb, act), True)
        A.add(('vs_riichi', sb, '_all'), True)
        # 現物を持っていたのに押したか
        had_safe = any(all(kk in st['safe'][r] for r in riichi_others) for kk in range(34) if c[kk])
        if had_safe:
            A.add(('vs_riichi_hadsafe', sb), not safe)

    # リーチ判断：門前・未リーチで、この打牌が聴牌を取る場面
    if st['menzen'][seat] and not st['reach'][seat] and after == 0 and st['left'] >= 4 and st['scores'][seat] >= 1000:
        did = st['pend'] == seat
        w = waits(c2, m)
        remain = sum(4 - st['visible'][t] - c2[t] for t in w)
        shape = '良形（2種以上）' if len(w) >= 2 else '愚形（1種）'
        A.add(('riichi', 'all'), did)
        A.add(('riichi', 'turn', tb(turn)), did)
        A.add(('riichi', 'shape', shape), did)
        A.add(('riichi', 'remain', '残り4枚以下' if remain <= 4 else '残り5枚以上'), did)
        A.add(('riichi', 'vs', '他家リーチあり（追っかけ）' if riichi_others else '先制'), did)
        if riichi_others:
            A.add(('riichi', 'vs_shape', shape), did)
        if st['bakaze'] != 'E':
            r = rank_of(st['scores'], seat)
            A.add(('riichi', 'south_rank', f'{r}位'), did)
            if st['bakaze'] == 'S' and st['kyoku'] == 4:
                A.add(('riichi', 'all_last_rank', f'{r}位'), did)
        A.add(('riichi', 'oya', '親' if st['oya'] == seat else '子'), did)


def call_chance(A: Acc, st, ev, i, e, seat):
    p = e['pai']
    k = k34(p)
    h = st['hand'][seat]
    c = cnt(h)
    nxt = ev[i + 1] if i + 1 < len(ev) else {}
    called = nxt.get('actor') == seat and nxt.get('type') in ('chi', 'pon', 'daiminkan')
    ctype = nxt.get('type') if called else None
    sh = shanten(c, st['melds'][seat])
    sb = '聴牌' if sh <= 0 else '1向聴' if sh == 1 else '2向聴' if sh == 2 else '3向聴以上'
    if c[k] >= 2:
        y = yakuhai(st, seat, k)
        key = '役牌' if y else ('数牌' if k < 27 else 'オタ風')
        if st['menzen'][seat]:
            A.add(('pon', key, '門前から'), ctype == 'pon')
            A.add(('pon', key, '門前から', sb), ctype == 'pon')
        else:
            A.add(('pon', key, '鳴いた後'), ctype == 'pon')
    # チー（上家の打牌のみ）
    if (e['actor'] + 1) % 4 == seat and k < 27:
        n = k % 9
        ok = (n >= 2 and c[k - 2] and c[k - 1]) or (1 <= n <= 7 and c[k - 1] and c[k + 1]) or (n <= 6 and c[k + 1] and c[k + 2])
        if ok:
            A.add(('chi', '門前から' if st['menzen'][seat] else '鳴いた後'), ctype == 'chi')
            if st['menzen'][seat]:
                A.add(('chi', '門前から', sb), ctype == 'chi')


def summarize(A: Acc):
    out = dict(A.n)
    for key, v in sorted(A.items(), key=lambda x: str(x[0])):
        out[' / '.join(map(str, key)) if isinstance(key, tuple) else key] = [v[0], v[1], round(v[0] / v[1], 4) if v[1] else None]
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--per', type=int, default=800)
    args = ap.parse_args()
    TS.NAMES[:] = ['Miai B', 'Noob-bot', 'Tensei', 'Laoda', '我做了错饭']
    gl = TS.games(args.per, 420)
    S = defaultdict(Acc)
    with ThreadPoolExecutor(12) as ex:
        for (bot, gid, d, seat), ev in zip(gl, ex.map(lambda g: load(g[2], g[1]), gl)):
            if not ev:
                continue
            try:
                analyze(S[bot], ev, seat)
                S[bot].n['games'] += 1
            except Exception as err:
                print('[skip]', bot, gid, err, flush=True)
    out = {'generated': dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'),
           'bots': {b: summarize(A) for b, A in S.items()}}
    (ROOT / 'data/play-style.json').write_text(json.dumps(out, ensure_ascii=False, indent=1))
    print(json.dumps({b: v.get('games') for b, v in out['bots'].items()}))


if __name__ == '__main__':
    main()
