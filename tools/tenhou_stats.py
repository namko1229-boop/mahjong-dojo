#!/usr/bin/env python3
"""天鳳の成績サイト（NoDoubt など）と同じ並びの指標を、RiichiLab の AI について牌譜から集計する。

役は mahjong ライブラリで和了形から判定し、ドラ・赤・裏は手牌から数える。
出力: data/tenhou-stats.json
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import traceback
import urllib.parse
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from player_stats import load  # noqa: E402

from mahjong.hand_calculating.hand import HandCalculator  # noqa: E402
from mahjong.hand_calculating.hand_config import HandConfig, OptionalRules  # noqa: E402
from mahjong.meld import Meld  # noqa: E402
from mahjong.shanten import Shanten  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
HON = 'ESWNPFC'
CALC = HandCalculator()
SHANTEN = Shanten()
OPT = OptionalRules(has_open_tanyao=True, has_aka_dora=True)


def t34(p: str) -> int:
    b = p.replace('r', '')
    if b in HON:
        return 27 + HON.index(b)
    return 'mps'.index(b[1]) * 9 + int(b[0]) - 1


def dora_of(ind: str) -> int:
    k = t34(ind)
    if k < 27:
        return k - k % 9 + (k % 9 + 1) % 9
    if k < 31:
        return 27 + (k - 27 + 1) % 4
    return 31 + (k - 31 + 1) % 3


class Alloc:
    """mjai の牌を 136 枚表現の番号に割り当てる（赤5は各色の最初の1枚）。"""

    def __init__(self):
        self.used = set()

    def get(self, p: str) -> int:
        k = t34(p)
        if p.endswith('r') and 4 * k not in self.used:
            self.used.add(4 * k)
            return 4 * k
        for c in range(4 * k + (1 if k in (4, 13, 22) else 0), 4 * k + 4):
            if c not in self.used:
                self.used.add(c)
                return c
        for c in range(4 * k, 4 * k + 4):
            if c not in self.used:
                self.used.add(c)
                return c
        raise ValueError('tile overflow ' + p)


def yaku_names(hand: list[str], melds: list[dict], win: str, cfg: dict) -> tuple[list[str], bool] | None:
    al = Alloc()
    ms = []
    all_ids = []
    for m in melds:
        ids = [al.get(p) for p in m['tiles']]
        all_ids += ids
        if m['t'] == 'chi':
            ms.append(Meld(Meld.CHI, ids, opened=True))
        elif m['t'] == 'pon':
            ms.append(Meld(Meld.PON, ids, opened=True))
        else:
            ms.append(Meld(Meld.KAN, ids, opened=m['t'] != 'ankan'))
    hand_ids = [al.get(p) for p in hand]
    win_id = None
    for p, i in zip(hand, hand_ids):
        if p == win:
            win_id = i
    if win_id is None:
        for p, i in zip(hand, hand_ids):
            if p.replace('r', '') == win.replace('r', ''):
                win_id = i
    if win_id is None:
        return None
    config = HandConfig(options=OPT, **cfg)
    r = CALC.estimate_hand_value(all_ids + hand_ids, win_id, melds=ms or None, dora_indicators=None, config=config)
    if r.error:
        return None
    return [y.name.lower() for y in r.yaku], any(getattr(y, 'is_yakuman', False) for y in r.yaku)


NAMES = ['Miai B', 'Noob-bot', 'Tensei', 'Laoda', '我做了错饭', 'Nyckelfågeln']


API = 'https://api.riichi.dev/api/v1'
KNOWN_IDS = {'Miai B': 553, 'Noob-bot': 322, 'Tensei': 552}


def api(path: str):
    from mortal_review import fetch
    raw = fetch(API + path)
    if not raw:
        return None
    j = json.loads(raw)
    return j.get('data') if j.get('ok') else None


def bot_id(name: str):
    if name in KNOWN_IDS:
        return KNOWN_IDS[name]
    for q in (f'/bots?search={urllib.parse.quote(name)}', '/bots?limit=2000', '/bots'):
        d = api(q)
        items = d if isinstance(d, list) else (d or {}).get('bots') or (d or {}).get('items') or []
        for b in items:
            if b.get('name') == name:
                return b['id']
    # 名前表から対局を1つ見つけ、その対局の参加者からIDを取る
    from mortal_review import fetch, NAMES_URL
    today = dt.date.today()
    for b in range(0, 120):
        raw = fetch(NAMES_URL.format(date=(today - dt.timedelta(days=b)).isoformat()))
        if not raw:
            continue
        for gid, v in json.loads(raw).items():
            if name in v.split('|'):
                g = api(f'/games/{gid}') or {}
                for p in g.get('players', []):
                    if p.get('bot_name') == name:
                        return p['bot_id']
    # 最近の対局から名前で探す
    for off in range(0, 3000, 100):
        d = api(f'/games?limit=100&offset={off}') or []
        for g in d:
            for p in g.get('players', []):
                if p.get('bot_name') == name:
                    return p['bot_id']
    return None


DISC = {}


def games(per: int, days: int):
    """RiichiLab の API から、各アカウントの新しい順の対局を per 局ずつ集める。"""
    out = []
    for spec in NAMES:
        # 「表示名=ID@開始..終了」の形なら、ID と期間（UTC の日時、ISO 形式）で絞る
        n, bid, since, until = spec, None, '', '9999'
        if '=' in spec:
            n, rest = spec.split('=', 1)
            rng = ''
            if '@' in rest:
                rest, rng = rest.split('@', 1)
            bid = int(rest)
            if rng:
                since, _, until = rng.partition('..')
                until = until or '9999'
        bid = bid if bid is not None else bot_id(n)
        if bid is None:
            print(n, 'のIDが見つからない', flush=True)
            continue
        got = []
        off = 0
        while len(got) < per:
            d = api(f'/bots/{bid}/games?limit=100&offset={off}')
            if not d or not d.get('games'):
                break
            off += len(d['games'])
            stop = bool(since) and all(x['played_at'].replace(' ', 'T') < since for x in d['games'])
            for g in d['games']:
                if g.get('player_count') != 4 or len(got) >= per:
                    continue
                pa = g['played_at'].replace(' ', 'T')
                if not (since <= pa < until):
                    continue
                got.append((n, g['game_id'], dt.date.fromisoformat(g['played_at'][:10]), g['seat']))
                DISC.setdefault(n, [0, 0])
                DISC[n][0] += 1
                DISC[n][1] += int(bool(g.get('is_disconnected')))
            if len(got) >= per or stop:
                break
        print(n, f'id={bid}', len(got), '局を見つけた', flush=True)
        out += got
    return out


def rank_of(scores, seat):
    return 1 + sum(1 for p in range(4) if scores[p] > scores[seat] or (scores[p] == scores[seat] and p < seat))


def analyze(A, ev, seat):
    A['games'] += 1
    scores = [25000] * 4
    st = None
    al_rank = None
    prev = None
    for i, e in enumerate(ev):
        t = e['type']
        if t == 'start_kyoku':
            scores = list(e['scores'])
            st = {'hand': [list(h) for h in e['tehais']], 'melds': [[] for _ in range(4)], 'called': [False] * 4,
                  'reach': [False] * 4, 'ippatsu': [False] * 4, 'double': [False] * 4, 'disc': [0] * 4,
                  'any_call': False, 'oya': e['oya'], 'bakaze': e['bakaze'], 'honba': e.get('honba', 0),
                  'kyotaku': e.get('kyotaku', 0), 'dora': [e['dora_marker']], 'left': 70, 'last_tsumo': [None] * 4,
                  'last_dahai': None, 'last_offer': None, 'pend': -1}
            A['kyoku'] += 1
            if e['bakaze'] == 'S' and e['kyoku'] == 4 and al_rank is None:
                al_rank = rank_of(scores, seat)
            prev = e
            continue
        if st is None:
            continue
        if t == 'tsumo':
            st['hand'][e['actor']].append(e['pai'])
            st['last_tsumo'][e['actor']] = e['pai']
            st['left'] -= 1
        elif t == 'dahai':
            a = e['actor']
            h = st['hand'][a]
            if e['pai'] in h:
                h.remove(e['pai'])
            if st['pend'] == a:
                st['pend'] = -1
            elif st['ippatsu'][a]:
                st['ippatsu'][a] = False
            st['disc'][a] += 1
            st['last_dahai'] = e
            st['last_offer'] = e['pai']
        elif t == 'reach':
            a = e['actor']
            st['pend'] = a
            if st['disc'][a] == 0 and not st['any_call']:
                st['double'][a] = True
        elif t == 'reach_accepted':
            a = e['actor']
            st['reach'][a] = True
            st['ippatsu'][a] = True
            st['kyotaku'] += 1
            scores[a] -= 1000
            if a == seat:
                A['riichi'] += 1
                A['riichi_first'] += int(not any(st['reach'][p] for p in range(4) if p != a))
        elif t in ('chi', 'pon', 'daiminkan', 'ankan', 'kakan'):
            a = e['actor']
            h = st['hand'][a]
            if t == 'kakan':
                st['last_offer'] = e['pai']
                if e['pai'] in h:
                    h.remove(e['pai'])
                for m in st['melds'][a]:
                    if m['t'] == 'pon' and m['tiles'][0].replace('r', '') == e['pai'].replace('r', ''):
                        m['t'] = 'kakan'
                        m['tiles'].append(e['pai'])
            else:
                for p in e['consumed']:
                    if p in h:
                        h.remove(p)
                    else:
                        for q in h:
                            if q.replace('r', '') == p.replace('r', ''):
                                h.remove(q)
                                break
                tiles = list(e['consumed']) + ([e['pai']] if t != 'ankan' else [])
                st['melds'][a].append({'t': t, 'tiles': tiles})
            if t in ('chi', 'pon', 'daiminkan'):
                st['called'][a] = True
            if t in ('daiminkan', 'ankan', 'kakan') and a == seat:
                A['kan'] += 1
            st['any_call'] = True
            st['ippatsu'] = [False] * 4
        elif t == 'dora':
            st['dora'].append(e['dora_marker'])
        elif t == 'hora':
            a, tg = e['actor'], e['target']
            d = e['deltas']
            for k in range(4):
                scores[k] += d[k]
            A['kyoku_pts'] += d[seat]
            if a == seat:
                tsumo = a == tg
                win = st['last_tsumo'][a] if tsumo else st['last_offer']
                hand = list(st['hand'][a]) + ([] if tsumo else [win])
                kyo = st['kyotaku'] * 1000 + st['honba'] * 300
                A['hora'] += 1
                A['hora_pts'] += d[seat] - kyo
                A['hora_kyo'] += kyo
                A['hora_turn'] += st['disc'][a] + 1
                A['tsumo'] += int(tsumo)
                menzen = all(m['t'] == 'ankan' for m in st['melds'][a])
                if st['called'][a]:
                    A['furo_hora'] += 1
                    A['furo_hora_pts'] += d[seat] - kyo
                if menzen and not st['reach'][a]:
                    A['dama'] += 1
                if st['reach'][a]:
                    A['riichi_hora'] += 1
                    A['ippatsu'] += int(st['ippatsu'][a])
                st['kyotaku'] = 0
                # ドラ・赤・裏
                tiles = hand + [p for m in st['melds'][a] for p in m['tiles']]
                ds = [dora_of(x) for x in st['dora']]
                A['dora'] += sum(ds.count(t34(p)) for p in tiles)
                A['aka'] += sum(1 for p in tiles if p.endswith('r'))
                if st['reach'][a]:
                    us = [dora_of(x) for x in e.get('ura_markers') or []]
                    u = sum(us.count(t34(p)) for p in tiles)
                    A['ura'] += u
                    A['ura_all'] += u
                # 役
                pw = (a - st['oya']) % 4
                rinshan = tsumo and prev is not None and prev['type'] == 'tsumo' and i >= 2 and ev[i - 2]['type'] in ('ankan', 'kakan', 'daiminkan')
                chankan = (not tsumo) and prev is not None and (prev['type'] == 'kakan' or (prev['type'] == 'hora' and i >= 2 and ev[i - 2]['type'] == 'kakan'))
                cfg = dict(is_tsumo=tsumo, is_riichi=st['reach'][a] and not st['double'][a], is_daburu_riichi=st['double'][a],
                           is_ippatsu=st['ippatsu'][a], is_rinshan=rinshan, is_chankan=chankan,
                           is_haitei=tsumo and st['left'] == 0 and not rinshan, is_houtei=(not tsumo) and st['left'] == 0,
                           player_wind=27 + pw, round_wind=27 + 'ESWN'.index(st['bakaze']))
                try:
                    y = yaku_names(hand, st['melds'][a], win, cfg) if win else None
                except Exception:
                    y = None
                    if A['yaku_err_shown'] < 3:
                        A['yaku_err_shown'] += 1
                        traceback.print_exc()
                if y is not None:
                    names, ym = y
                    A['yaku_n'] += 1
                    has = lambda *ks: any(any(k in n for k in ks) for n in names)  # noqa: E731
                    A['y_some'] += int(has('honitsu', 'chinitsu'))
                    A['y_sanshoku'] += int(has('sanshoku doujun', 'sanshoku'))  # 三色同刻は稀なのでまとめる
                    A['y_tanyao'] += int(has('tanyao'))
                    A['y_chanta'] += int(has('chanta', 'junchan'))
                    A['y_toitoi'] += int(has('toitoi'))
                    A['y_chiitoi'] += int(has('chiitoitsu'))
                    A['y_pinfu'] += int(has('pinfu'))
                    A['y_rinshan'] += int(has('rinshan'))
                    A['y_yakuman'] += int(ym)
            elif tg == seat:
                A['houju'] += 1
                A['houju_pts'] += -d[seat]
        elif t == 'ryukyoku':
            d = e.get('deltas') or [0] * 4
            for k in range(4):
                scores[k] += d[k]
            A['ryu'] += 1
            A['ryu_pts'] += d[seat]
            A['kyoku_pts'] += d[seat]
            if any(d):
                ten = d[seat] > 0
            else:
                c = [0] * 34
                for p in st['hand'][seat]:
                    c[t34(p)] += 1
                try:
                    ten = SHANTEN.calculate_shanten(c) == 0
                except Exception:
                    ten = False
            A['ryu_ten'] += int(ten)
        elif t == 'end_kyoku':
            A['furo_kyoku'] += int(st['called'][seat])
        prev = e
    r = rank_of(scores, seat)
    A[f'r{r}'] += 1
    A['tobi'] += int(scores[seat] < 0)
    if al_rank is not None:
        if al_rank > 1:
            A['al_n_up'] += 1
            A['al_up'] += int(r < al_rank)
        if al_rank < 4:
            A['al_n_down'] += 1
            A['al_down'] += int(r > al_rank)


def summarize(A):
    k, g, h = A['kyoku'] or 1, A['games'] or 1, A['hora'] or 1
    rh = A['riichi_hora'] or 1
    yn = A['yaku_n'] or 1
    p = lambda a, b: round(a / b, 4) if b else None  # noqa: E731
    t1, t2, t4 = A['r1'] / g, A['r2'] / g, A['r4'] / g
    hora_rate, houju_rate = A['hora'] / k, A['houju'] / k
    hora_avg = A['hora_pts'] / h
    houju_avg = A['houju_pts'] / (A['houju'] or 1)
    return {
        'games': int(A['games']), 'kyoku': int(A['kyoku']),
        '副露率': p(A['furo_kyoku'], k), '飛び率': p(A['tobi'], g), '流局平得': round(A['ryu_pts'] / (A['ryu'] or 1), 1),
        '流聴率': p(A['ryu_ten'], A['ryu']), '回線切り率': 0.0, '平均槓': round(A['kan'] / k, 4),
        'トップ率': p(A['r1'], g), 'ラス率': p(A['r4'], g), '連対率': p(A['r1'] + A['r2'], g),
        'AL逆転率': p(A['al_up'], A['al_n_up']), 'AL逆転され率': p(A['al_down'], A['al_n_down']),
        '平順': round((A['r1'] + 2 * A['r2'] + 3 * A['r3'] + 4 * A['r4']) / g, 4),
        '安定段位': round((6 * t1 + 3 * t2) / t4 - 2, 2) if t4 else None,
        'アガリ率': round(hora_rate, 4), 'アガリ平得': round(hora_avg), '副露アガリ平得': round(A['furo_hora_pts'] / (A['furo_hora'] or 1)),
        'アガリ度': round(hora_rate * hora_avg), 'アガリ巡目': round(A['hora_turn'] / h, 2), '役満率': p(A['y_yakuman'], yn),
        'ツモ率': p(A['tsumo'], h), 'ダマ率': p(A['dama'], h), 'アガリ平均供託': round(A['hora_kyo'] / h),
        'リーチ率': p(A['riichi'], k), 'リーチ先制率': p(A['riichi_first'], A['riichi']), 'リーチ成功率': p(A['riichi_hora'], A['riichi']),
        '放銃率': round(houju_rate, 4), '放銃平得': round(houju_avg), '放銃度': round(houju_rate * houju_avg),
        '一発率': p(A['ippatsu'], rh), '染め率': p(A['y_some'], yn), '三色率': p(A['y_sanshoku'], yn), '断么率': p(A['y_tanyao'], yn),
        '全帯率': p(A['y_chanta'], yn), '対子率': p(A['y_toitoi'], yn), '七対率': p(A['y_chiitoi'], yn), '平和率': p(A['y_pinfu'], yn),
        '平均赤': round(A['aka'] / h, 4), '平均裏': round(A['ura'] / rh, 4), '平均ドラ': round((A['dora'] + A['aka'] + A['ura_all']) / h, 4), '平均表ドラ': round(A['dora'] / h, 4),
        'アガリ放銃差': round(hora_rate - houju_rate, 4), 'アガリ放銃度差': round(hora_rate * hora_avg - houju_rate * houju_avg),
        '局収支': round(A['kyoku_pts'] / k, 2), '鳴き防御': round(A['furo_kyoku'] / k - houju_rate, 4), '嶺上率': p(A['y_rinshan'], yn),
        '_役を判定できた和了': int(A['yaku_n']), '_和了': int(A['hora']),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--per', type=int, default=100000)
    ap.add_argument('--days', type=int, default=420)
    ap.add_argument('--only', default='', help='カンマ区切り。指定したアカウントだけ集計して既存の結果に足す')
    ap.add_argument('--local', default='', help='slug:表示名。data/players/<slug>/mjai の天鳳牌譜を集計して既存の結果に足す')
    args = ap.parse_args()
    S = defaultdict(lambda: defaultdict(float))
    if args.local:
        slug, label = args.local.split(':', 1)
        for p in sorted((ROOT / 'data/players' / slug / 'mjai').glob('*.json')):
            g = json.loads(p.read_text())
            try:
                analyze(S[label], g['events'], g['seat'])
                for k in range(4):
                    if k != g['seat']:
                        analyze(S[label + '・同卓'], g['events'], k)
            except Exception as e:
                print('[skip]', g['id'], e, flush=True)
        old = json.loads((ROOT / 'data/tenhou-stats.json').read_text())
        old['bots'][label] = summarize(S[label])
        old['bots'][label + '・同卓'] = summarize(S[label + '・同卓'])
        (ROOT / 'data/tenhou-stats.json').write_text(json.dumps(old, ensure_ascii=False, indent=1))
        print(json.dumps(old['bots'][label], ensure_ascii=False, indent=1))
        return
    from concurrent.futures import ThreadPoolExecutor
    if args.only:
        NAMES[:] = [n.strip() for n in args.only.split(';' if ';' in args.only else ',') if n.strip()]
    gl = games(args.per, args.days)
    with ThreadPoolExecutor(12) as ex:
        for (bot, gid, d, seat), ev in zip(gl, ex.map(lambda g: load(g[2], g[1]), gl)):
            if not ev:
                continue
            try:
                analyze(S[bot], ev, seat)
            except Exception as e:
                print('[skip]', bot, gid, e, flush=True)
            if S[bot]['games'] % 200 == 0:
                print(bot, int(S[bot]['games']), flush=True)
    out = {'generated': dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'),
           'bots': {b: summarize(A) for b, A in S.items()}}
    for b, v in out['bots'].items():
        if b in DISC and DISC[b][0]:
            v['回線切り率'] = round(DISC[b][1] / DISC[b][0], 6)
    if args.only:
        old = json.loads((ROOT / 'data/tenhou-stats.json').read_text())
        old['bots'].update(out['bots'])
        old['generated'] = out['generated']
        out = old
    (ROOT / 'data/tenhou-stats.json').write_text(json.dumps(out, ensure_ascii=False, indent=1))
    print(json.dumps(out, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
