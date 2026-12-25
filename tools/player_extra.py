#!/usr/bin/env python3
"""天鳳プレイヤーの牌譜から、天鳳の和了情報（役・符・点数）を使う集計をする。

本人（ai）と同卓の3人（opp）を同じ定義で数える。
出力: data/players/<slug>/extra.json
"""
from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
YAKU = ['門前清自摸和', '立直', '一発', '槍槓', '嶺上開花', '海底摸月', '河底撈魚', '平和', '断幺九', '一盃口',
        '自風 東', '自風 南', '自風 西', '自風 北', '場風 東', '場風 南', '場風 西', '場風 北', '役牌 白', '役牌 發', '役牌 中',
        '両立直', '七対子', '混全帯幺九', '一気通貫', '三色同順', '三色同刻', '三槓子', '対々和', '三暗刻', '小三元', '混老頭',
        '二盃口', '純全帯幺九', '混一色', '清一色', '人和', '天和', '地和', '大三元', '四暗刻', '四暗刻単騎', '字一色', '緑一色',
        '清老頭', '九蓮宝燈', '純正九蓮宝燈', '国士無双', '国士無双十三面', '大四喜', '小四喜', '四槓子', 'ドラ', '裏ドラ', '赤ドラ']
GROUP = {'自風': '役牌', '場風': '役牌', '役牌': '役牌'}


def yname(i):
    n = YAKU[i] if i < len(YAKU) else str(i)
    return GROUP.get(n.split(' ')[0], n)


def tier(p):
    if p >= 24000:
        return '倍満以上'
    if p >= 18000 or (12000 <= p < 18000 and False):
        return '跳満'
    return None


def bucket(points, oya):
    m = points / (1.5 if oya else 1)
    if m >= 16000:
        return '倍満以上'
    if m >= 12000:
        return '跳満'
    if m >= 8000:
        return '満貫'
    if m >= 3900:
        return '3900〜7700'
    if m >= 2000:
        return '2000〜3200'
    return '〜1600'


def main(slug):
    d = ROOT / 'data/players' / slug / 'mjai'
    A = {w: defaultdict(Counter) for w in ('ai', 'opp')}
    for p in sorted(d.glob('*.json')):
        g = json.loads(p.read_text())
        me = g['seat']
        st = None
        for e in g['events']:
            t = e['type']
            if t == 'start_kyoku':
                st = {'oya': e['oya'], 'reach': [False] * 4, 'furo': [False] * 4, 'turn': [0] * 4, 'first_call': [None] * 4,
                      'bakaze': e['bakaze'], 'kyoku': e['kyoku'], 'scores': e['scores'][:]}
                for s in range(4):
                    A['ai' if s == me else 'opp']['n']['kyoku'] += 1
            elif st is None:
                continue
            elif t == 'dahai':
                st['turn'][e['actor']] += 1
            elif t == 'reach_accepted':
                st['reach'][e['actor']] = True
            elif t in ('chi', 'pon', 'daiminkan'):
                a = e['actor']
                if not st['furo'][a]:
                    st['first_call'][a] = st['turn'][a] + 1
                    w = 'ai' if a == me else 'opp'
                    A[w]['first_call_turn']['sum'] += st['turn'][a] + 1
                    A[w]['first_call_turn']['n'] += 1
                    kind = 'ポン' if t == 'pon' else 'チー' if t == 'chi' else 'カン'
                    A[w]['first_call_kind'][kind] += 1
                st['furo'][a] = True
            elif t == 'hora':
                a, tg = e['actor'], e['target']
                w = 'ai' if a == me else 'opp'
                style = 'リーチ' if st['reach'][a] else '副露' if st['furo'][a] else 'ダマ'
                pts = e.get('points', 0)
                A[w]['hora'][style] += 1
                A[w]['hora_pts'][style] += pts
                A[w]['hora_bucket'][bucket(pts, a == st['oya'])] += 1
                A[w]['hora_bucket_' + style][bucket(pts, a == st['oya'])] += 1
                A[w]['hora_tsumo']['tsumo' if a == tg else 'ron'] += 1
                ys = Counter()
                for yi, han in e.get('yaku', []):
                    if yi >= 52:
                        A[w]['dora'][YAKU[yi]] += han
                        continue
                    ys[yname(yi)] += 1
                for y in e.get('yakuman', []):
                    ys['役満'] += 1
                for y in ys:
                    A[w]['yaku'][y] += 1
                    A[w]['yaku_' + style][y] += 1
                if a != tg:
                    w2 = 'ai' if tg == me else 'opp'
                    vs = 'リーチ' if st['reach'][a] else '副露' if st['furo'][a] else 'ダマ'
                    A[w2]['houju_vs'][vs] += 1
                    A[w2]['houju_pts'][vs] += pts
                    A[w2]['houju_self'][('リーチ中' if st['reach'][tg] else '副露中' if st['furo'][tg] else '面前')] += 1
            elif t == 'ryukyoku':
                ten = e.get('tenpai') or [False] * 4
                for s in range(4):
                    w = 'ai' if s == me else 'opp'
                    A[w]['ryukyoku']['n'] += 1
                    A[w]['ryukyoku']['tenpai'] += int(bool(ten[s]))
                    if ten[s]:
                        A[w]['ryukyoku_tenpai_style']['リーチ' if st['reach'][s] else '副露' if st['furo'][s] else '面前ダマ'] += 1
    out = {w: {k: dict(v) for k, v in A[w].items()} for w in A}
    (ROOT / 'data/players' / slug / 'extra.json').write_text(json.dumps(out, ensure_ascii=False, indent=0))
    print(json.dumps(out['ai'], ensure_ascii=False)[:1500])


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'mibarai')
