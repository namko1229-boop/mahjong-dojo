#!/usr/bin/env python3
"""Miai B（と zero-test2）の打ち方の特徴を、Mortal-S42 の推奨と比べて場面別に集計する。

data/mortal-s42.json（Mortal-S42 で1手ずつ検討した結果）と RiichiLab の牌譜を使い、
- 他家リーチを受けたときに「押す（向聴を保ち、現物以外を切る）」か「降りる（現物を切る／向聴を落とす）」か
- 聴牌したときにリーチするか、ダマにするか
- 鳴ける場面で鳴くか
を、巡目・向聴数ごとに AI（実際の行動）と Mortal-S42（推奨）で並べる。
結果は data/style-features.json に書き出し、道場サイトの④タブが読む。
"""
from __future__ import annotations

import gzip
import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mortal_review import fetch, LOG_URL, tile_index  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
YAKUHAI_BASE = {'P', 'F', 'C'}


def shanten(c: list[int], melds: int) -> int:
    best = [8]

    def dfs(i, m, t, pr):
        while i < 34 and not c[i]:
            i += 1
        if i == 34:
            s = 8 - 2 * m - min(t, 4 - m) - pr
            if s < best[0]:
                best[0] = s
            return
        if c[i] >= 3:
            c[i] -= 3; dfs(i, m + 1, t, pr); c[i] += 3
        sq = i < 27 and i % 9 <= 6
        if sq and c[i + 1] and c[i + 2]:
            c[i] -= 1; c[i + 1] -= 1; c[i + 2] -= 1; dfs(i, m + 1, t, pr); c[i] += 1; c[i + 1] += 1; c[i + 2] += 1
        if c[i] >= 2:
            c[i] -= 2
            if not pr:
                dfs(i, m, t, 1)
            dfs(i, m, t + 1, pr); c[i] += 2
        if i < 27 and i % 9 <= 7 and c[i + 1]:
            c[i] -= 1; c[i + 1] -= 1; dfs(i, m, t + 1, pr); c[i] += 1; c[i + 1] += 1
        if sq and c[i + 2]:
            c[i] -= 1; c[i + 2] -= 1; dfs(i, m, t + 1, pr); c[i] += 1; c[i + 2] += 1
        c[i] -= 1; dfs(i + 1, m, t, pr); c[i] += 1

    dfs(0, melds, 0, 0)
    b = best[0]
    if melds == 0:
        pairs = sum(1 for x in c if x >= 2)
        kinds = sum(1 for x in c if x)
        b = min(b, 6 - pairs + max(0, 7 - kinds))
        ty = sum(1 for i in range(34) if c[i] and (i >= 27 or i % 9 in (0, 8)))
        typ = 1 if any(c[i] >= 2 and (i >= 27 or i % 9 in (0, 8)) for i in range(34)) else 0
        b = min(b, 13 - ty - typ)
    return b


def base(p: str) -> str:
    return p[:-1] if p.endswith('r') else p


def turn_bucket(t: int) -> str:
    if t <= 6:
        return '1-6'
    if t <= 9:
        return '7-9'
    if t <= 12:
        return '10-12'
    return '13-'


def sh_bucket(s: int) -> str:
    return '聴牌' if s <= 0 else ('1向聴' if s == 1 else '2向聴以上')


def replay(events: list[dict]):
    """各イベントの直後の状態（席ごとの手牌・副露数・河・リーチ後の安全牌）を順に返す。"""
    st = {}
    for i, e in enumerate(events):
        t = e['type']
        if t == 'start_kyoku':
            st = {
                'hand': [list(h) for h in e['tehais']], 'melds': [0] * 4, 'open': [[] for _ in range(4)],
                'river': [[] for _ in range(4)], 'reach': [False] * 4, 'safe': [set() for _ in range(4)],
                'bakaze': e['bakaze'], 'oya': e['oya'], 'disc': [0] * 4,
            }
        elif not st:
            pass
        elif t == 'tsumo':
            st['hand'][e['actor']].append(e['pai'])
        elif t == 'dahai':
            a = e['actor']
            h = st['hand'][a]
            if e['pai'] in h:
                h.remove(e['pai'])
            st['river'][a].append(base(e['pai']))
            st['disc'][a] += 1
            for p in range(4):  # リーチ者に対する現物（リーチ者の河＋リーチ後に誰かが切った牌）
                if st['reach'][p]:
                    st['safe'][p].add(base(e['pai']))
        elif t in ('chi', 'pon', 'daiminkan', 'ankan'):
            a = e['actor']
            for p in e['consumed']:
                if p in st['hand'][a]:
                    st['hand'][a].remove(p)
            st['melds'][a] += 1
            st['open'][a].append(t)
        elif t == 'kakan':
            a = e['actor']
            if e['pai'] in st['hand'][a]:
                st['hand'][a].remove(e['pai'])
        elif t == 'reach_accepted':
            a = e['actor']
            st['reach'][a] = True
            st['safe'][a] = set(st['river'][a])
        yield i, st


def counts(hand):
    c = [0] * 34
    for p in hand:
        c[tile_index(base(p))] += 1
    return c


def idx_to_tile(k: int) -> str:
    if k >= 34:
        return '5' + 'mps'[k - 34]
    if k >= 27:
        return 'ESWNPFC'[k - 27]
    return f"{k % 9 + 1}{'mps'[k // 9]}"


def main():
    s42 = json.loads((ROOT / 'data/mortal-s42.json').read_text())
    cols = s42['cols']
    C = {k: n for n, k in enumerate(cols)}
    by_game = defaultdict(list)
    for r in s42['rows']:
        by_game[r[C['g']]].append(r)

    # 集計の器： [bot][表][キー] -> {'n','ai','mortal'}
    T = defaultdict(lambda: defaultdict(lambda: defaultdict(lambda: {'n': 0, 'ai': 0, 'mortal': 0})))
    ex = defaultdict(list)  # 代表的な場面
    used = defaultdict(int)

    for g, game in enumerate(s42['games']):
        bot = game['bot']
        seat = game['seat']
        raw = fetch(LOG_URL.format(date=game['d'].replace('-', '/'), id=game['id']))
        if raw is None:
            print('skip (no log)', game['id'])
            continue
        events = [json.loads(x) for x in gzip.decompress(raw).decode().splitlines() if x.strip()]
        rows = {r[C['i']]: r for r in by_game[g] if r[C['s']] == seat}
        if not rows:
            continue
        used[bot] += 1
        for i, st in replay(events):
            r = rows.get(i)
            if r is None or not st:
                continue
            ev = events[i]
            real, best = r[C['real']], r[C['best']]
            t = r[C['t']] + 1  # 巡目（1始まり）
            me = r[C['me']]
            hand = st['hand'][seat]
            melds = st['melds'][seat]
            own_turn = ev['type'] in ('tsumo', 'chi', 'pon') and ev.get('actor') == seat
            riichers = [p for p in range(4) if p != seat and st['reach'][p]]

            if own_turn and not me and len(hand) % 3 == 2:
                c = counts(hand)
                sh0 = shanten(c[:], melds)

                def after(k):
                    if k >= 34:
                        k = [4, 13, 22][k - 34]
                    if k > 33 or not c[k]:
                        return None
                    c2 = c[:]
                    c2[k] -= 1
                    return shanten(c2, melds)

                def is_safe(k):
                    tl = idx_to_tile(k)
                    return all(tl in st['safe'][p] for p in riichers)

                # 1) 他家リーチを受けたときの押し引き（打牌の判断のみ）
                if riichers and real <= 36 and best <= 36:
                    def cls(k):
                        a = after(k)
                        if a is not None and a > sh0:
                            return 2  # 向聴を落とす（崩す・降りる）
                        return 1 if is_safe(k) else 0  # 1: 現物で進める / 0: 現物以外で押す
                    ca, cm = cls(real), cls(best)
                    for tb, key in (('push_fold', f"{turn_bucket(t)}|{sh_bucket(sh0)}"), ('push_fold_sh', sh_bucket(sh0))):
                        cell = T[bot][tb].setdefault(key, {'n': 0, 'ai': [0, 0, 0], 'mortal': [0, 0, 0]}) if False else T[bot][tb][key]
                        if not isinstance(cell.get('ai'), list):
                            cell['ai'], cell['mortal'] = [0, 0, 0], [0, 0, 0]
                        cell['n'] += 1
                        cell['ai'][ca] += 1
                        cell['mortal'][cm] += 1
                    if ca != cm and len(ex[bot]) < 400:
                        names = ['押し', '現物で進める', '崩す']
                        ex[bot].append({'g': game['id'], 'd': game['d'], 'seat': seat, 'i': i, 't': t, 'sh': sh0,
                                        'ai': idx_to_tile(real), 'mortal': idx_to_tile(best),
                                        'type': f"AI:{names[ca]} / Mortal:{names[cm]}"})

                # 2) リーチできる聴牌でリーチするか
                if melds == 0 and not st['reach'][seat]:
                    can = any(after(k) == 0 for k in range(34) if c[k])
                    if can and (real == 37 or best == 37 or (real <= 36 and after(real) == 0)):
                        key = turn_bucket(t)
                        cell = T[bot]['riichi'][key]
                        cell['n'] += 1
                        cell['ai'] += int(real == 37)
                        cell['mortal'] += int(best == 37)
                        cell = T[bot]['riichi_opp'][('他家リーチあり' if riichers else '他家リーチなし')]
                        cell['n'] += 1
                        cell['ai'] += int(real == 37)
                        cell['mortal'] += int(best == 37)

            # 3) 他家の打牌に鳴けるとき（チー・ポン・大明槓が選べ、ロンではない）
            if (not own_turn and ev['type'] == 'dahai' and ev.get('actor') != seat and not me
                    and (real in (38, 39, 40, 41, 42, 45)) and (best in (38, 39, 40, 41, 42, 45)) and not r[C['u']]):
                pai = base(ev['pai'])
                c = counts(hand)
                sh0 = shanten(c[:], melds)
                yaku = pai in YAKUHAI_BASE or pai == st['bakaze'] or pai == 'ESWN'[(seat - st['oya']) % 4]
                kind = '役牌ポン' if yaku and real in (41, 42, 45) and best in (41, 42, 45) and c[tile_index(pai)] >= 2 else \
                    ('副露済みの手' if melds else '面前の手')
                for key in (f"{kind}|{sh_bucket(sh0)}", f"全体|{turn_bucket(t)}"):
                    cell = T[bot]['call'][key]
                    cell['n'] += 1
                    cell['ai'] += int(real != 45)
                    cell['mortal'] += int(best != 45)

    out = {'generated': s42['generated'], 'model': s42['model'], 'games': dict(used),
           'tables': {b: {k: dict(v) for k, v in tb.items()} for b, tb in T.items()},
           'examples': {b: v[:120] for b, v in ex.items()}}
    (ROOT / 'data/style-features.json').write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
    print(json.dumps(out['tables'], ensure_ascii=False, indent=1)[:6000])


if __name__ == '__main__':
    main()
