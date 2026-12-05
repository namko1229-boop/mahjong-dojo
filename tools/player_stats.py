#!/usr/bin/env python3
"""雀魂の成績画面（牌譜屋）と同じような指標を、RiichiLab の AI について牌譜から集計する。

対象：Miai B（data/mortal-s42-miaib.json の500局）、zero-test2（全261局）、Noob-bot（名前表から直近の対局）。
出力: data/player-stats.json
"""
from __future__ import annotations

import datetime as dt
import gzip
import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mortal_review import fetch, LOG_URL, games_miai  # noqa: E402
from miai_rules import counts, waits  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def load(date: dt.date, gid: str):
    for off in (0, -1, 1):
        raw = fetch(LOG_URL.format(date=(date + dt.timedelta(days=off)).strftime('%Y/%m/%d'), id=gid))
        if raw:
            return [json.loads(x) for x in (gzip.decompress(raw) if raw[:2] == b'\x1f\x8b' else raw).decode().splitlines() if x.strip()]
    return None


def games():
    m = json.loads((ROOT / 'data/mortal-s42-miaib.json').read_text())
    for g in m['games']:
        yield 'Miai B', g['id'], dt.date.fromisoformat(g['d']), g['seat']
    z = json.loads((ROOT / 'data/zero-test2.json').read_text())
    zi = z['names'].index('zero-test2')
    for row in z['rows']:
        gid, ts, ps = row.split('|')[:3]
        seats = [int(x) for x in ps.split(',')]
        if zi in seats:
            yield 'zero-test2', gid, dt.date(int(ts[:4]), int(ts[4:6]), int(ts[6:8])), seats.index(zi)
    for g in games_miai(400, 14, 'Noob-bot')[:400]:
        yield 'Noob-bot', g['id'], dt.date.fromisoformat(g['d']), g['p'].index('Noob-bot')


def new():
    return defaultdict(float)


def main():
    S = defaultdict(new)
    for bot, gid, d, seat in games():
        ev = load(d, gid)
        if not ev:
            continue
        A = S[bot]
        A['games'] += 1
        st = None
        last_dahai = None
        final = None
        for i, e in enumerate(ev):
            t = e['type']
            if t == 'start_kyoku':
                st = {'hand': [list(h) for h in e['tehais']], 'melds': [0] * 4, 'called': [False] * 4,
                      'reach': [False] * 4, 'reach_turn': [None] * 4, 'disc': [0] * 4, 'first_reach': None,
                      'after_reach': [False] * 4, 'ippatsu': [False] * 4, 'oya': e['oya']}
                A['kyoku'] += 1
                continue
            if st is None:
                continue
            if t == 'tsumo':
                st['hand'][e['actor']].append(e['pai'])
            elif t == 'dahai':
                a = e['actor']
                if e['pai'] in st['hand'][a]:
                    st['hand'][a].remove(e['pai'])
                st['disc'][a] += 1
                if st['ippatsu'][a] and not (i >= 1 and ev[i - 1]['type'] == 'reach'):
                    st['ippatsu'][a] = False
                last_dahai = e
            elif t == 'reach_accepted':
                a = e['actor']
                st['reach'][a] = True
                st['ippatsu'][a] = True
                st['reach_turn'][a] = st['disc'][a]
                if a == seat:
                    A['riichi'] += 1
                    A['riichi_turn'] += st['disc'][a]
                    A['senseki'] += int(not any(st['reach'][p] for p in range(4) if p != a))
                elif st['reach'][seat]:
                    st['after_reach'][seat] = True
            elif t in ('chi', 'pon', 'daiminkan', 'ankan', 'kakan'):
                a = e['actor']
                for p in e.get('consumed', [e.get('pai')]) if t != 'kakan' else [e['pai']]:
                    if p in st['hand'][a]:
                        st['hand'][a].remove(p)
                if t != 'kakan':
                    st['melds'][a] += 1
                if t in ('chi', 'pon', 'daiminkan'):
                    st['called'][a] = True
                st['ippatsu'] = [False] * 4
            elif t == 'hora':
                a, tg = e['actor'], e['target']
                gain = e['deltas'][seat]
                A['kyoku_pts'] += gain
                if a == seat:
                    A['hora'] += 1
                    A['hora_pts'] += gain
                    A['hora_turn'] += st['disc'][a] + int(bool(e.get('tsumo') or tg == a))
                    A['tsumo'] += int(e.get('tsumo') or tg == a)
                    if st['reach'][seat]:
                        A['riichi_hora'] += 1
                        A['riichi_income'] += gain
                        A['ippatsu'] += int(st['ippatsu'][seat])
                    elif st['called'][seat]:
                        A['furo_hora'] += 1
                    else:
                        A['dama_hora'] += 1
                elif tg == seat and not e.get('tsumo'):
                    A['houju'] += 1
                    A['houju_pts'] += -gain
                    A['houju_riichi'] += int(st['reach'][seat])
                    A['houju_furo'] += int(st['called'][seat])
                    if st['reach'][seat]:
                        A['riichi_houju'] += 1
                        A['riichi_outgo'] += -gain
                    if st['called'][seat]:
                        A['furo_houju'] += 1
                elif tg == a and st['oya'] == seat and a != seat and -gain >= 6000:
                    pass
                st['_ended'] = True
                if 'scores' in e:
                    final = e['scores']
            elif t == 'ryukyoku':
                A['ryukyoku'] += 1
                d = e.get('deltas') or [0] * 4
                A['kyoku_pts'] += d[seat]
                ten = d[seat] > 0 if any(d) else bool(waits(counts(st['hand'][seat]), st['melds'][seat]))
                A['ryu_tenpai'] += int(ten)
                if st['reach'][seat]:
                    A['riichi_ryu'] += 1
                if st['called'][seat]:
                    A['furo_ryu'] += 1
                if 'scores' in e:
                    final = e['scores']
            elif t == 'end_kyoku':
                A['furo_kyoku'] += int(st['called'][seat])
                A['riichi_kyoku'] += int(st['reach'][seat])
                A['oikakerare'] += int(st['after_reach'][seat])
            elif t == 'end_game' and e.get('scores'):
                final = e['scores']
        if final:
            me = final[seat]
            rank = 1 + sum(1 for p in range(4) if final[p] > me or (final[p] == me and p < seat))
            A[f'r{rank}'] += 1
            A['rank_sum'] += rank
            A['tobi'] += int(me < 0)
    out = {}
    for bot, A in S.items():
        k = A['kyoku'] or 1
        g = A['games'] or 1
        f = lambda a, b: round(100 * a / b, 2) if b else None  # noqa: E731
        out[bot] = {
            '対局数': int(A['games']), '局数': int(A['kyoku']),
            '1位率': f(A['r1'], g), '2位率': f(A['r2'], g), '3位率': f(A['r3'], g), '4位率': f(A['r4'], g),
            '平均順位': round(A['rank_sum'] / g, 3), '飛び率': f(A['tobi'], g),
            '和了率': f(A['hora'], k), '放銃率': f(A['houju'], k), '副露率': f(A['furo_kyoku'], k), '立直率': f(A['riichi_kyoku'], k),
            'ダマ和了率（全局に対する面前ダマ和了）': f(A['dama_hora'], k), 'ツモ率': f(A['tsumo'], A['hora']),
            '流局率': f(A['ryukyoku'], k), '流局聴牌率': f(A['ryu_tenpai'], A['ryukyoku']),
            '平均和了': round(A['hora_pts'] / A['hora']) if A['hora'] else None,
            '平均放銃': round(A['houju_pts'] / A['houju']) if A['houju'] else None,
            '和了巡数': round(A['hora_turn'] / A['hora'], 2) if A['hora'] else None,
            '立直和了': f(A['riichi_hora'], A['riichi']), '立直放銃': f(A['riichi_houju'], A['riichi']),
            '立直収入': round(A['riichi_income'] / A['riichi_hora']) if A['riichi_hora'] else None,
            '立直流局': f(A['riichi_ryu'], A['riichi']), '先制率': f(A['senseki'], A['riichi']),
            '追っかけ率': f(A['riichi'] - A['senseki'], A['riichi']), '追っかけられ率': f(A['oikakerare'], A['riichi']),
            '一発率': f(A['ippatsu'], A['riichi_hora']), '立直巡目': round(A['riichi_turn'] / A['riichi'], 2) if A['riichi'] else None,
            '副露後和了率': f(A['furo_hora'], A['furo_kyoku']), '副露後放銃率': f(A['furo_houju'], A['furo_kyoku']),
            '副露後流局率': f(A['furo_ryu'], A['furo_kyoku']),
            '放銃時立直率': f(A['houju_riichi'], A['houju']), '放銃時副露率': f(A['houju_furo'], A['houju']),
            '打点効率': round(A['hora_pts'] / k), '銃点損失': round(A['houju_pts'] / k), '局収支': round(A['kyoku_pts'] / k),
        }
    (ROOT / 'data/player-stats.json').write_text(json.dumps(out, ensure_ascii=False, indent=1))
    print(json.dumps(out, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
