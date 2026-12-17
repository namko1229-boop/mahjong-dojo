#!/usr/bin/env python3
"""⑦ 判断ドリルの問題を作る。

手本の3人（Miai B / Laoda / 我做了错饭）の Mortal-S42 検討済みの対局から、
⑥ 牌譜なぞりに入っていない対局だけを使って、次の2種類の場面を抜き出す。

  riichi : 面前で聴牌が取れたとき、リーチしたか・ダマにしたか
  push   : 他家リーチを受けて1向聴以下のとき、現物以外を切った（押した）か・現物を切った（降りた）か

盤面は ⑥ と同じ天鳳ふうの表示（window.NZBoard）にそのまま渡せる形で書き出す。
出力: data/drills.json
"""
from __future__ import annotations

import argparse
import datetime as dt
import gzip
import json
import random
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mortal_review import fetch, LOG_URL  # noqa: E402
from style_features import shanten  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
HON = 'ESWNPFC'
WINDS = '東南西北'
BOTS = [('Miai B', 'data/mortal-s42-miaib.json'), ('Laoda', 'data/mortal-s42-laoda.json'),
        ('我做了错饭', 'data/mortal-s42-wozuo.json')]


def ti(p: str) -> int:
    b = p[:-1] if p.endswith('r') else p
    if b in HON:
        return 27 + HON.index(b)
    return 'mps'.index(b[1]) * 9 + int(b[0]) - 1


def base(p: str) -> str:
    return p[:-1] if p.endswith('r') else p


def dora_of(marker: str) -> int:
    i = ti(marker)
    if i < 27:
        return i // 9 * 9 + (i % 9 + 1) % 9
    if i < 31:
        return 27 + (i - 27 + 1) % 4
    return 31 + (i - 31 + 1) % 3


def tname(k: int) -> str:
    return f'{k % 9 + 1}{"mps"[k // 9]}' if k < 27 else HON[k - 27]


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


def mortal_idx(k: int) -> int:
    """Mortal の行動番号（34〜36 は赤5）を 0〜33 にそろえる"""
    return (4, 13, 22)[k - 34] if 34 <= k <= 36 else k


def load_log(game):
    raw = fetch(LOG_URL.format(date=game['d'].replace('-', '/'), id=game['id']))
    if raw is None:
        b = dt.date.fromisoformat(game['d'])
        for off in (-1, 1):
            raw = fetch(LOG_URL.format(date=(b + dt.timedelta(days=off)).strftime('%Y/%m/%d'), id=game['id']))
            if raw:
                break
    if raw is None:
        return None
    txt = (gzip.decompress(raw) if raw[:2] == b'\x1f\x8b' else raw).decode()
    return [json.loads(x) for x in txt.splitlines() if x.strip()]


def take(arr, p):
    if p in arr:
        arr.remove(p)
        return
    for j, x in enumerate(arr):
        if base(x) == base(p):
            del arr[j]
            return


def board(st, seat, names):
    """自分（seat）から見た NZBoard 用の盤面"""
    seats = []
    for rel in range(4):
        a = (seat + rel) % 4
        seats.append({'name': names[a] if rel else '', 'wind': WINDS[(a - st['oya']) % 4], 'oya': a == st['oya'],
                      'score': st['scores'][a], 'riichi': st['riichi'][a], 'rturn': st['rturn'][a],
                      'river': [dict(x) for x in st['river'][a]], 'melds': [dict(m, tiles=m['tiles'][:]) for m in st['melds'][a]],
                      'hand': len(st['hands'][a]) if rel else 0})
    return {'bakaze': st['bakaze'], 'kyoku': st['kyoku'], 'honba': st['honba'], 'kyotaku': st['kyotaku'],
            'left': st['left'], 'dora': st['dora'][:], 'seats': seats}


def rank_of(scores, seat, oya):
    order = sorted(range(4), key=lambda a: (-scores[a], (a - oya) % 4))
    return order.index(seat) + 1


def scan(ev, seat, names, R, C, gid, bot):
    """1半荘から riichi / push の候補場面を集める"""
    out = {'riichi': [], 'push': []}
    st = None
    pending = []
    for i, e in enumerate(ev):
        t = e['type']
        if t == 'start_kyoku':
            st = {'bakaze': e['bakaze'], 'kyoku': e['kyoku'], 'honba': e.get('honba', 0), 'kyotaku': e.get('kyotaku', 0),
                  'oya': e['oya'], 'scores': e['scores'][:], 'dora': [e['dora_marker']], 'hands': [h[:] for h in e['tehais']],
                  'melds': [[] for _ in range(4)], 'river': [[] for _ in range(4)], 'riichi': [False] * 4,
                  'rturn': [0] * 4, 'pend': -1, 'left': 70, 'safe': [set() for _ in range(4)], 'disc': [0] * 4}
            pending = []
            continue
        if st is None:
            continue
        if t == 'tsumo':
            a = e['actor']
            st['hands'][a].append(e['pai'])
            st['left'] -= 1
            if a == seat and i in R and i + 1 < len(ev):
                find_scenes(ev, i, st, seat, names, R[i], C, gid, bot, out, pending)
        elif t == 'dahai':
            a = e['actor']
            take(st['hands'][a], e['pai'])
            st['river'][a].append({'p': e['pai'], 'tg': bool(e.get('tsumogiri')), 'r': st['pend'] == a})
            if st['pend'] == a:
                st['pend'] = -1
            st['disc'][a] += 1
            k = ti(e['pai'])
            st['safe'][a].add(k)
            for b in range(4):
                if st['riichi'][b]:
                    st['safe'][b].add(k)
        elif t == 'reach':
            st['pend'] = e['actor']
        elif t == 'reach_accepted':
            a = e['actor']
            st['riichi'][a] = True
            st['rturn'][a] = len(st['river'][a])
            st['scores'][a] -= 1000
            st['kyotaku'] += 1
        elif t in ('chi', 'pon', 'daiminkan'):
            a = e['actor']
            for p in e['consumed']:
                take(st['hands'][a], p)
            rr = st['river'][e['target']]
            if rr:
                rr[-1]['called'] = True
            st['melds'][a].append({'t': t, 'tiles': [e['pai']] + list(e['consumed']), 'from': (e['target'] - a) % 4})
        elif t == 'ankan':
            a = e['actor']
            for p in e['consumed']:
                take(st['hands'][a], p)
            st['melds'][a].append({'t': 'ankan', 'tiles': list(e['consumed'])})
        elif t == 'kakan':
            a = e['actor']
            take(st['hands'][a], e['pai'])
            for m in st['melds'][a]:
                if m['t'] == 'pon' and base(m['tiles'][0]) == base(e['pai']):
                    m['t'] = 'kakan'
                    m['tiles'].append(e['pai'])
                    break
        elif t == 'dora':
            st['dora'].append(e['dora_marker'])
        elif t in ('hora', 'ryukyoku'):
            res = {'type': t}
            if t == 'hora':
                res.update({'who': (e['actor'] - seat) % 4, 'from': (e['target'] - seat) % 4, 'tsumo': e['actor'] == e['target'],
                            'pts': (e.get('deltas') or [0] * 4)[e['actor']], 'me': (e.get('deltas') or [0] * 4)[seat]})
            else:
                res.update({'me': (e.get('deltas') or [0] * 4)[seat]})
            for sc in pending:
                sc.setdefault('result', []).append(res)
        elif t == 'end_kyoku':
            pending = []
    return out


def find_scenes(ev, i, st, seat, names, row, C, gid, bot, out, pending):
    nxt = ev[i + 1]
    if nxt.get('actor') != seat:
        return
    hand = st['hands'][seat]
    nm = len(st['melds'][seat])
    c = counts(hand)
    top = row[C['top']] or []
    probs = {}
    for k in range(0, len(top), 2):
        probs[mortal_idx(top[k])] = probs.get(mortal_idx(top[k]), 0) + top[k + 1]
    mbest = mortal_idx(row[C['best']])
    turn = st['disc'][seat] + 1
    others_r = [b for b in range(4) if b != seat and st['riichi'][b]]
    s0 = i
    while s0 > 0 and ev[s0]['type'] != 'start_kyoku':
        s0 -= 1
    kev = []
    for e in ev[s0:i + 1]:
        if e['type'] == 'start_kyoku':
            e = dict(e, tehais=[h if k == seat else ['?'] * len(h) for k, h in enumerate(e['tehais'])])
        elif e['type'] == 'tsumo' and e['actor'] != seat:
            e = dict(e, pai='?')
        kev.append(e)
    common = {'bot': bot, 'g': gid, 'i': i, 'seat': seat, 'ev': kev, 'turn': turn, 'rank': rank_of(st['scores'], seat, st['oya']),
              'oya': st['oya'] == seat, 'hand': sorted(hand[:-1], key=lambda p: (ti(p), p.endswith('r'))), 'tsumo': hand[-1]}

    # ---- リーチ判断
    if nm == 0 and not st['riichi'][seat] and st['scores'][seat] >= 1000 and st['left'] >= 4 and len(hand) == 14:
        cuts = []
        for k in range(34):
            if c[k]:
                c[k] -= 1
                if shanten(c, 0) == 0:
                    cuts.append(k)
                c[k] += 1
        act = cut = None
        if cuts:
            if nxt['type'] == 'reach':
                d2 = ev[i + 2] if i + 2 < len(ev) else {}
                if d2.get('type') == 'dahai':
                    act, cut = 'reach', d2['pai']
            elif nxt['type'] == 'dahai' and ti(nxt['pai']) in cuts:
                act, cut = 'dama', nxt['pai']
        if act:
            k = ti(cut)
            c[k] -= 1
            w = waits(c, 0)
            seen = c[:]
            for b in range(4):
                for x in st['river'][b]:
                    seen[ti(x['p'])] += 1
                for m in st['melds'][b]:
                    for p in m['tiles']:
                        seen[ti(p)] += 1
            for d in st['dora']:
                seen[ti(d)] += 1
            left = sum(max(0, 4 - seen[y]) for y in w)
            dset = [dora_of(d) for d in st['dora']]
            dc = sum(dset.count(x) * c[x] for x in range(34)) + sum(1 for p in hand if p.endswith('r') and p != cut)
            tanyao = all(x < 27 and x % 9 not in (0, 8) for x in range(34) if c[x]) and all(y < 27 and y % 9 not in (0, 8) for y in w)
            yh = [x for x in range(34) if c[x] >= 3 and (x >= 31 or x == 27 + 'ESWN'.index(st['bakaze']) or x == 27 + (seat - st['oya']) % 4)]
            c[k] += 1
            mort = 'reach' if mbest == 37 else 'dama' if mbest < 34 and mbest in cuts else 'other'
            sc = dict(common, kind='riichi', act=act, cut=cut, waits=[tname(y) for y in w], wleft=left,
                      shape='良形' if len(w) >= 2 else '愚形', tanyao=tanyao, yakuhai=[tname(x) for x in yh], dora=dc,
                      others=len(others_r), mortal={'best': mort, 'reach': round(probs.get(37, 0), 1),
                                                    'dama': round(sum(v for kk, v in probs.items() if kk < 34 and kk in cuts), 1)},
                      board=board(st, seat, names))
            out['riichi'].append(sc)
            pending.append(sc)
            return

    # ---- 押し引き（他家リーチ中・1向聴以下・自分の打牌）
    if others_r and not st['riichi'][seat] and nxt['type'] == 'dahai':
        best_sh = 9
        for k in range(34):
            if c[k]:
                c[k] -= 1
                best_sh = min(best_sh, shanten(c, nm))
                c[k] += 1
        if best_sh > 1:
            return
        safe_all = set.intersection(*[st['safe'][b] for b in others_r])
        kinds = {}
        for k in range(34):
            if not c[k]:
                continue
            kinds[tname(k)] = classify(k, others_r, st, safe_all, c)
        has_safe = any(v == '現物' for v in kinds.values())
        has_risk = any(v not in ('現物',) for v in kinds.values())
        if not (has_safe and has_risk):
            return
        played = nxt['pai']
        act = 'fold' if ti(played) in safe_all else 'push'
        if mbest >= 34 and mbest not in (34, 35, 36) and mbest > 36:
            return  # Mortal の第一候補が打牌でない（リーチ・カンなど）
        mpush = None if mbest > 33 else (mbest not in safe_all)
        riichers = []
        for b in others_r:
            hb = st['hands'][b]
            cb = counts(hb)
            riichers.append({'rel': (b - seat) % 4, 'hand': sorted(hb, key=lambda p: (ti(p), p.endswith('r'))),
                             'melds': len(st['melds'][b]), 'waits': [tname(y) for y in waits(cb, len(st['melds'][b]))]})
        tiles_p = sorted(((tname(k), round(v, 1)) for k, v in probs.items() if k < 34), key=lambda x: -x[1])
        sc = dict(common, kind='push', act=act, played=played, shanten=best_sh, kinds=kinds,
                  mortal={'best': tname(mbest) if mbest < 34 else None, 'push': mpush, 'top': tiles_p[:3]},
                  riichers=riichers, board=board(st, seat, names))
        out['push'].append(sc)
        pending.append(sc)


def classify(k, riichers, st, safe_all, c):
    if k in safe_all:
        return '現物'
    if k >= 27:
        seen = c[k]
        for b in range(4):
            seen += sum(1 for x in st['river'][b] if ti(x['p']) == k)
            seen += sum(1 for m in st['melds'][b] for p in m['tiles'] if ti(p) == k)
        return f'字牌（見え{min(seen, 4)}枚）'
    n = k % 9
    ok = True
    for b in riichers:
        s = st['safe'][b]
        if n <= 2:
            o = k + 3 in s
        elif n >= 6:
            o = k - 3 in s
        else:
            o = (k - 3 in s) and (k + 3 in s)
        ok = ok and o
    return '筋' if ok else '無筋'


def pick(pool, n, rng, want):
    """want: [(条件, 個数)] の順に、別の対局から選ぶ"""
    rng.shuffle(pool)
    chosen, games = [], set()
    for cond, k in want:
        for sc in pool:
            if len([x for x in chosen if cond(x)]) >= k or len(chosen) >= n:
                break
            if sc in chosen or sc['g'] in games or not cond(sc):
                continue
            chosen.append(sc)
            games.add(sc['g'])
    for sc in pool:
        if len(chosen) >= n:
            break
        if sc not in chosen and sc['g'] not in games:
            chosen.append(sc)
            games.add(sc['g'])
    return chosen


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--per', type=int, default=5, help='AIごと・種類ごとの問題数')
    ap.add_argument('--scan', type=int, default=60, help='AIごとに読む対局数の上限')
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--out', default='data/drills.json')
    ap.add_argument('--same', action='store_true', help='今の問題と同じ場面のまま、データだけ作り直す')
    args = ap.parse_args()
    rng = random.Random(args.seed)
    trace_ids = set()
    ti_path = ROOT / 'data/trace/index.json'
    if ti_path.exists():
        trace_ids = {g['id'] for g in json.loads(ti_path.read_text())['games']}
    old_ids = set()
    outp = ROOT / args.out
    if outp.exists():
        try:
            old_ids = {q['gid'] for q in json.loads(outp.read_text())['questions']}
        except Exception:
            pass

    questions = []
    if args.same:
        prev = json.loads(outp.read_text())['questions']
        srcs = {b: json.loads((ROOT / p).read_text()) for b, p in BOTS}
        for q in prev:
            src = srcs[q['bot']]
            C = {k: n for n, k in enumerate(src['cols'])}
            g = next(n for n, x in enumerate(src['games']) if x['id'] == q['gid'])
            game = src['games'][g]
            rows = {r[C['i']]: r for r in src['rows'] if r[C['g']] == g and r[C['s']] == game['seat']}
            ev = load_log(game)
            got = scan(ev, game['seat'], game['p'], rows, C, g, q['bot'])
            hit = next((x for x in got[q['kind']] if x['i'] == q['i']), None)
            if not hit:
                print('missing', q['id']); questions.append(q); continue
            hit.pop('g', None)
            hit.update(gid=q['gid'], date=q['date'], id=q['id'])
            questions.append(hit)
        out = {'generated': dt.datetime.utcnow().strftime('%Y-%m-%d'), 'seed': args.seed, 'questions': questions}
        outp.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
        print('rebuilt', len(questions))
        return
    for bot, src_path in BOTS:
        src = json.loads((ROOT / src_path).read_text())
        C = {k: n for n, k in enumerate(src['cols'])}
        rows = defaultdict(dict)
        for r in src['rows']:
            g0 = src['games'][r[C['g']]]
            if g0['bot'] == bot and r[C['s']] == g0['seat']:
                rows[r[C['g']]][r[C['i']]] = r
        order = [g for g, x in enumerate(src['games']) if x['bot'] == bot and x['id'] not in trace_ids and x['id'] not in old_ids]
        rng.shuffle(order)
        pool = {'riichi': [], 'push': []}
        read = 0
        for g in order:
            if read >= args.scan:
                break
            game = src['games'][g]
            ev = load_log(game)
            if not ev:
                continue
            read += 1
            try:
                got = scan(ev, game['seat'], game['p'], rows.get(g, {}), C, g, bot)
            except Exception as ex:  # 1半荘の失敗で全体を止めない
                print('skip', game['id'], ex)
                continue
            for k in pool:
                for sc in got[k]:
                    sc['gid'] = game['id']
                    sc['date'] = game['d']
                pool[k] += got[k]
        # Mortal も同じ判断をした場面を優先（答えがぶれにくい）
        agree_r = [s for s in pool['riichi'] if s['mortal']['best'] == s['act']]
        agree_p = [s for s in pool['push'] if s['mortal']['push'] is not None and s['mortal']['push'] == (s['act'] == 'push')]
        rq = pick(agree_r or pool['riichi'], args.per, rng, [
            (lambda s: s['act'] == 'reach' and s['shape'] == '愚形', 1), (lambda s: s['act'] == 'reach' and s['shape'] == '良形', 1),
            (lambda s: s['act'] == 'dama', 2), (lambda s: s['act'] == 'reach', 3)])
        pq = pick(agree_p or pool['push'], args.per, rng, [
            (lambda s: s['act'] == 'push' and s['shanten'] == 1, 1), (lambda s: s['act'] == 'push', 2),
            (lambda s: s['act'] == 'fold', 2)])
        print(bot, 'read', read, 'riichi pool', len(pool['riichi']), 'agree', len(agree_r), 'push pool', len(pool['push']), 'agree', len(agree_p))
        for k, qs in (('riichi', rq), ('push', pq)):
            for sc in qs:
                sc.pop('g', None)
                sc['id'] = f"{sc['gid'][:8]}-{sc['i']}"
                questions.append(sc)
    out = {'generated': dt.datetime.utcnow().strftime('%Y-%m-%d'), 'seed': args.seed, 'questions': questions}
    outp.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
    print('questions', len(questions))


if __name__ == '__main__':
    main()
