#!/usr/bin/env python3
"""配牌が悪いときの立ち回りを集計する。

AIの席の配牌（13枚）を一般形の向聴数で分け、局ごとの結果と、その局の打ち方を比べる。

  配牌の分け方 : 2向聴以下 / 3向聴 / 4向聴 / 5向聴以上
  別の切り口   : バラバラ配牌（字牌・1・9牌が7枚以上、かつ対子とターツの合計が2つ以下）
                 愚形ターツが多い配牌（カンチャン・ペンチャンが3つ以上、両面が1つ以下）

集計すること
  結果   : 和了率・放銃率・流局時の聴牌率・局収支・和了点・放銃点
  手の進め方 : 6・9・12巡目の向聴数、聴牌した割合と巡目、リーチ率、副露率と最初の副露の巡目
  和了の形   : 七対子・染め手・役牌・断么九・対々和・国士・リーチ
  手組み    : 序盤6打の内訳（役牌・オタ風・1・9・2・8・3〜7・ドラ）と、同じ場面の Mortal-S42 の推奨
  手の方向  : 9巡目に染め手寄り（1色＋字牌が10枚以上）か、七対子寄り（七対子の向聴数が一般形より小さい）か
  守り      : 自分が聴牌する前に他家リーチを受けた局で、その後に現物を切った割合と、放銃した割合

出力: data/bad-haipai-<slug>.json
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from drills import load_log, ti, base, dora_of  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
HON = 'ESWNPFC'


def std_shanten(c, melds=0):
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
    return best[0]


def chiitoi_sh(c):
    pairs = sum(1 for x in c if x >= 2)
    kinds = sum(1 for x in c if x)
    return 6 - pairs + max(0, 7 - kinds)


def kokushi_sh(c):
    ty = sum(1 for i in range(34) if c[i] and (i >= 27 or i % 9 in (0, 8)))
    typ = 1 if any(c[i] >= 2 and (i >= 27 or i % 9 in (0, 8)) for i in range(34)) else 0
    return 13 - ty - typ


def any_sh(c, melds):
    s = std_shanten(c, melds)
    if melds == 0:
        s = min(s, chiitoi_sh(c), kokushi_sh(c))
    return s


def counts(tiles):
    c = [0] * 34
    for p in tiles:
        c[ti(p)] += 1
    return c


def yaochu(k):
    return k >= 27 or k % 9 in (0, 8)


def blocks(c):
    """対子・両面・愚形ターツの数（貪欲に数える目安）"""
    c = c[:]
    pairs = ryan = gu = 0
    for k in range(34):  # 面子を先に抜く
        while c[k] >= 3:
            c[k] -= 3
        if k < 27 and k % 9 <= 6:
            while c[k] and c[k + 1] and c[k + 2]:
                c[k] -= 1; c[k + 1] -= 1; c[k + 2] -= 1
    for k in range(34):
        if c[k] >= 2:
            pairs += 1; c[k] -= 2
    for k in range(27):
        n = k % 9
        while c[k] and n <= 7 and c[k + 1]:
            c[k] -= 1; c[k + 1] -= 1
            if n in (0, 7):
                gu += 1
            else:
                ryan += 1
        while c[k] and n <= 6 and c[k + 2]:
            c[k] -= 1; c[k + 2] -= 1; gu += 1
    return pairs, ryan, gu


def cat(k, dora, bakaze, jikaze):
    if k in dora:
        return 'ドラ'
    if k >= 27:
        return '役牌' if (k >= 31 or k == bakaze or k == jikaze) else 'オタ風'
    n = k % 9
    return '1・9' if n in (0, 8) else '2・8' if n in (1, 7) else '3〜7'


def some(c, melds_tiles):
    """1色＋字牌の最大枚数"""
    allc = c[:]
    for p in melds_tiles:
        allc[ti(p)] += 1
    hon = sum(allc[27:])
    return max(sum(allc[s * 9:s * 9 + 9]) for s in range(3)) + hon, sum(allc)


def agari_forms(c, melds, win_k, riichi, bakaze, jikaze):
    """和了形のおおまかな分類（役の判定は簡易）"""
    forms = []
    allc = c[:]
    for m in melds:
        for p in m['tiles']:
            allc[ti(p)] += 1
    closed = all(m['t'] == 'ankan' for m in melds)
    if riichi:
        forms.append('リーチ')
    if closed and not melds and sum(1 for x in c if x == 2) == 7:
        forms.append('七対子')
    if closed and not melds and kokushi_sh(counts_minus(c, win_k)) == 0 and all(c[k] for k in range(34) if yaochu(k)):
        forms.append('国士無双')
    suits = [s for s in range(3) if sum(allc[s * 9:s * 9 + 9])]
    if len(suits) == 1:
        forms.append('清一色' if sum(allc[27:]) == 0 else '混一色')
    yh = [k for k in range(27, 34) if allc[k] >= 3 and (k >= 31 or k == bakaze or k == jikaze)]
    if yh:
        forms.append('役牌')
    if all(not yaochu(k) for k in range(34) if allc[k]):
        forms.append('断么九')
    if not any(m['t'] == 'chi' for m in melds) and sum(1 for x in c if x == 2) == 1 and all(x in (0, 2, 3) for x in c) and '七対子' not in forms:
        forms.append('対々和')
    return forms


def counts_minus(c, k):
    c2 = c[:]
    c2[k] -= 1
    return c2


def mortal_idx(k: int) -> int:
    return (4, 13, 22)[k - 34] if 34 <= k <= 36 else k


class Acc:
    def __init__(self):
        self.n = defaultdict(int)
        self.s = defaultdict(float)

    def add(self, key, v=1.0, n=1):
        self.n[key] += n
        self.s[key] += v

    def out(self):
        return {k: [self.n[k], round(self.s[k], 3)] for k in sorted(self.n)}


def bucket(sh):
    return '2向聴以下' if sh <= 2 else '3向聴' if sh == 3 else '4向聴' if sh == 4 else '5向聴以上'


def analyze(ev, seat, R, C, acc):
    st = None
    for i, e in enumerate(ev):
        t = e['type']
        if t == 'start_kyoku':
            h = e['tehais'][seat]
            c = counts(h)
            sh = std_shanten(c[:])
            pairs, ryan, gu = blocks(c)
            yc = sum(c[k] for k in range(34) if yaochu(k))
            groups = [bucket(sh)]
            if yc >= 7 and pairs + ryan + gu <= 2:
                groups.append('バラバラ配牌')
            if gu >= 3 and ryan <= 1:
                groups.append('愚形ターツが多い配牌')
            if chiitoi_sh(c) <= 3 and chiitoi_sh(c) < sh:
                groups.append('対子が多い配牌')
            groups.append('全体')
            st = {'groups': groups, 'hand': list(h), 'melds': [], 'disc': 0, 'riichi': False, 'others_riichi': None,
                  'tenpai_turn': None, 'called': None, 'bakaze': 27 + 'ESWN'.index(e['bakaze']),
                  'jikaze': 27 + (seat - e['oya']) % 4, 'dora': [dora_of(e['dora_marker'])], 'safe': set(),
                  'rseat': None, 'tenpai_turn_at_r': None, 'oya': e['oya'] == seat}
            for g in groups:
                acc['kyoku'].add(g)
                acc['haipai'].add(g + '|向聴', sh)
                acc['haipai'].add(g + '|字牌・1・9の枚数', yc)
            continue
        if st is None:
            continue
        a = e.get('actor')
        G = st['groups']
        if t == 'tsumo' and a == seat:
            st['hand'].append(e['pai'])
            # 序盤6打：AIの打牌と Mortal の推奨の内訳
            if st['disc'] < 6 and i in R and i + 1 < len(ev) and ev[i + 1].get('type') == 'dahai' and ev[i + 1].get('actor') == seat:
                ka = ti(ev[i + 1]['pai'])
                mb = mortal_idx(R[i][C['best']])
                for g in G:
                    acc['early_ai'].add(g + '|' + cat(ka, st['dora'], st['bakaze'], st['jikaze']))
                    acc['early_ai'].add(g + '|計')
                    if mb < 34:
                        acc['early_mortal'].add(g + '|' + cat(mb, st['dora'], st['bakaze'], st['jikaze']))
                        acc['early_mortal'].add(g + '|計')
                        acc['agree'].add(g + '|序盤', 1 if mb == ka else 0)
            if i in R and i + 1 < len(ev) and ev[i + 1].get('type') == 'dahai' and ev[i + 1].get('actor') == seat:
                mb = mortal_idx(R[i][C['best']])
                if mb < 34:
                    for g in G:
                        acc['agree'].add(g + '|全体', 1 if mb == ti(ev[i + 1]['pai']) else 0)
        elif t == 'dahai':
            pk = ti(e['pai'])
            if a == seat:
                if e['pai'] in st['hand']:
                    st['hand'].remove(e['pai'])
                else:
                    for j, x in enumerate(st['hand']):
                        if base(x) == base(e['pai']):
                            del st['hand'][j]; break
                st['disc'] += 1
                c = counts(st['hand'])
                nm = len(st['melds'])
                s_any = any_sh(c[:], nm)
                if st['tenpai_turn'] is None and s_any == 0:
                    st['tenpai_turn'] = st['disc']
                if st['disc'] in (6, 9, 12):
                    for g in G:
                        acc['shanten'].add(f'{g}|{st["disc"]}巡目', s_any)
                if st['disc'] == 9:
                    mt = [p for m in st['melds'] for p in m['tiles']]
                    sm, tot = some(c, mt)
                    for g in G:
                        acc['dir'].add(g + '|染め手寄り', 1 if sm >= 10 else 0)
                        acc['dir'].add(g + '|七対子寄り', 1 if nm == 0 and chiitoi_sh(c) < std_shanten(c[:], 0) else 0)
                        acc['dir'].add(g + '|字牌を2枚以上残す', 1 if sum(c[27:]) >= 2 else 0)
                if st['rseat'] is not None and st['tenpai_turn_at_r'] is None:
                    # 他家リーチを受けた時点で自分が聴牌していなかった局の、その後の打牌
                    for g in G:
                        acc['defense'].add(g + '|現物を切った', 1 if pk in st['safe'] else 0)
            if st['rseat'] is not None:
                st['safe'].add(pk)
            if st.get('pend_seat') == a:
                st['pend_seat'] = None
        elif t == 'reach':
            if a == seat:
                st['riichi'] = True
            st['pend_seat'] = a
        elif t == 'reach_accepted' and a != seat and st['rseat'] is None and not st['riichi']:
            st['rseat'] = a
            st['tenpai_turn_at_r'] = st['tenpai_turn']
            st['safe'] = set()
            # リーチ者の河を現物に
            k = i
            while k >= 0 and ev[k]['type'] != 'start_kyoku':
                if ev[k]['type'] == 'dahai' and ev[k]['actor'] == a:
                    st['safe'].add(ti(ev[k]['pai']))
                k -= 1
            if st['tenpai_turn_at_r'] is None:
                for g in G:
                    acc['defense'].add(g + '|局数')
        elif t in ('chi', 'pon', 'daiminkan', 'ankan', 'kakan') and a == seat:
            if t == 'kakan':
                for m in st['melds']:
                    if m['t'] == 'pon' and base(m['tiles'][0]) == base(e['pai']):
                        m['t'] = 'kakan'; m['tiles'].append(e['pai'])
                for j, x in enumerate(st['hand']):
                    if base(x) == base(e['pai']):
                        del st['hand'][j]; break
            else:
                for p in e['consumed']:
                    for j, x in enumerate(st['hand']):
                        if x == p or base(x) == base(p):
                            del st['hand'][j]; break
                tiles = list(e['consumed']) + ([e['pai']] if t != 'ankan' else [])
                st['melds'].append({'t': t, 'tiles': tiles})
                if t != 'ankan' and st['called'] is None:
                    st['called'] = st['disc'] + 1
                    kk = ti(e['pai'])
                    for g in G:
                        acc['call'].add(g + '|最初の副露の巡目', st['called'])
                        acc['call'].add(g + '|最初の副露が役牌ポン', 1 if t == 'pon' and kk >= 27 and (kk >= 31 or kk == st['bakaze'] or kk == st['jikaze']) else 0)
        elif t == 'dora':
            st['dora'].append(dora_of(e['dora_marker']))
        elif t in ('hora', 'ryukyoku'):
            d = (e.get('deltas') or [0] * 4)[seat]
            if st.get('done'):
                continue
            st['done'] = True
            win = t == 'hora' and e['actor'] == seat
            deal = t == 'hora' and e['target'] == seat and e['actor'] != seat
            for g in G:
                acc['res'].add(g + '|和了', 1 if win else 0)
                acc['res'].add(g + '|放銃', 1 if deal else 0)
                acc['res'].add(g + '|局収支', d)
                acc['res'].add(g + '|リーチ', 1 if st['riichi'] else 0)
                acc['res'].add(g + '|副露', 1 if st['called'] else 0)
                acc['res'].add(g + '|聴牌した', 1 if st['tenpai_turn'] else 0)
                if st['tenpai_turn']:
                    acc['res'].add(g + '|聴牌の巡目', st['tenpai_turn'])
                if win:
                    acc['res'].add(g + '|和了点', d)
                    acc['res'].add(g + '|和了の巡目', st['disc'] + (0 if e.get('tsumo') else 1))
                if deal:
                    acc['res'].add(g + '|放銃点', -d)
                if t == 'ryukyoku':
                    c = counts(st['hand'])
                    acc['res'].add(g + '|流局時聴牌', 1 if any_sh(c[:], len(st['melds'])) == 0 else 0)
                if st['rseat'] is not None and st['tenpai_turn_at_r'] is None:
                    acc['defense'].add(g + '|リーチ後に放銃', 1 if deal else 0)
                    acc['defense'].add(g + '|リーチ後に和了', 1 if win else 0)
            if win:
                hand = st['hand'][:]
                if e.get('tsumo') is not True and e['target'] != seat:
                    # ロン牌を加える（直前の打牌）
                    k = i - 1
                    while k >= 0 and ev[k]['type'] != 'dahai':
                        k -= 1
                    if k >= 0:
                        hand.append(ev[k]['pai'])
                c = counts(hand)
                forms = agari_forms(c, st['melds'], ti(hand[-1]) if hand else 0, st['riichi'], st['bakaze'], st['jikaze'])
                for g in G:
                    acc['forms'].add(g + '|計')
                    for f in forms:
                        acc['forms'].add(g + '|' + f)
        elif t == 'end_kyoku':
            st = None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--bot', required=True)
    ap.add_argument('--src', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--games', type=int, default=500)
    args = ap.parse_args()
    src = json.loads((ROOT / args.src).read_text())
    C = {k: n for n, k in enumerate(src['cols'])}
    rows = defaultdict(dict)
    for r in src['rows']:
        g0 = src['games'][r[C['g']]]
        if g0['bot'] == args.bot and r[C['s']] == g0['seat']:
            rows[r[C['g']]][r[C['i']]] = r
    acc = defaultdict(Acc)
    read = 0
    for g, game in enumerate(src['games']):
        if game['bot'] != args.bot:
            continue
        if read >= args.games:
            break
        ev = load_log(game)
        if not ev:
            continue
        read += 1
        try:
            analyze(ev, game['seat'], rows.get(g, {}), C, acc)
        except Exception as ex:
            print('skip', game['id'], repr(ex))
        if read % 50 == 0:
            print('read', read, flush=True)
    out = {'bot': args.bot, 'games': read, **{k: v.out() for k, v in acc.items()}}
    (ROOT / args.out).write_text(json.dumps(out, ensure_ascii=False, indent=0))
    print('done', read)


if __name__ == '__main__':
    main()
