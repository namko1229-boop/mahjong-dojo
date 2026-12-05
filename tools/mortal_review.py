#!/usr/bin/env python3
"""RiichiLab の牌譜を Mortal 型AI（Mortal-S42）で1手ずつ検討する。

各対局の4席それぞれについて、判断が必要な場面ごとに
「実際の行動」「モデルが最善とした行動」「Q値の差」「確率」を記録し、
JSON にまとめて書き出す。道場サイトの④タブがこの JSON を読む。

使い方（GitHub Actions から実行）:
  python tools/mortal_review.py --s42 s42 --games 40 --out data/mortal-s42.json
"""
from __future__ import annotations

import argparse
import datetime as dt
import gzip
import json
import math
import os
import sys
import time
import urllib.request
from pathlib import Path

LOG_URL = 'https://logs.riichi.dev/mjai-logs/{date}/{id}.jsonl.gz'
NAMES_URL = 'https://tettyan809-dotcom.github.io/riichilab-tenhou/names/{date}.json'
TAU = 0.1  # mjai-reviewer と同じ softmax 温度
HONORS = 'ESWNPFC'
ROOT = Path(__file__).resolve().parent.parent


def fetch(url: str) -> bytes | None:
    req = urllib.request.Request(url, headers={'User-Agent': 'mahjong-dojo-review'})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
        except Exception:
            pass
        time.sleep(2 * (attempt + 1))
    return None


def tile_index(pai: str) -> int:
    if pai in HONORS:
        return 27 + HONORS.index(pai)
    return 'mps'.index(pai[1]) * 9 + int(pai[0]) - 1


def num(pai: str) -> int:
    return tile_index(pai) % 9 if pai not in HONORS else -1


def action_index(ev: dict | None) -> int:
    """実際の mjai イベントを Mortal の行動番号（0〜45）に変換する。"""
    if ev is None:
        return 45  # 見送り
    t = ev['type']
    if t == 'dahai':
        pai = ev['pai']
        if pai.endswith('r'):
            return 34 + 'mps'.index(pai[1])
        return tile_index(pai)
    if t == 'reach':
        return 37
    if t == 'chi':
        p = num(ev['pai'])
        c = sorted(num(x) for x in ev['consumed'])
        if c[0] > p:
            return 38  # 鳴いた牌が一番小さい
        if c[1] < p:
            return 40  # 鳴いた牌が一番大きい
        return 39
    if t == 'pon':
        return 41
    if t in ('daiminkan', 'ankan', 'kakan'):
        return 42
    if t == 'hora':
        return 43
    if t == 'ryukyoku':
        return 44
    return -1


def masked(ev: dict, seat: int) -> dict:
    """その席から見える情報だけにする（他家の手牌・ツモは '?'）。"""
    t = ev['type']
    if t == 'start_kyoku':
        e = dict(ev)
        e['tehais'] = [h if i == seat else ['?'] * len(h) for i, h in enumerate(ev['tehais'])]
        return e
    if t == 'tsumo' and ev['actor'] != seat:
        return {**ev, 'pai': '?'}
    return ev


def review_seat(engine, events: list[dict], seat: int, with_top: bool = False) -> list[dict]:
    from libriichi.mjai import Bot
    bot = Bot(engine, seat)
    out = []
    kyoku = ''
    turn = 0
    others_reach = 0
    reached = [False] * 4
    for i, ev in enumerate(events):
        t = ev['type']
        if t == 'start_game':
            ev = {'type': 'start_game', 'names': ['p0', 'p1', 'p2', 'p3']}
        if t == 'start_kyoku':
            kyoku = '東南西北'['ESWN'.index(ev['bakaze'])] + str(ev['kyoku']) + '局' + (f"{ev['honba']}本場" if ev['honba'] else '')
            turn = 0
            reached = [False] * 4
        if t == 'reach_accepted':
            reached[ev['actor']] = True
        if t == 'dahai' and ev['actor'] == seat:
            turn += 1
        raw = bot.react(json.dumps(masked(ev, seat)))
        if raw is None:
            continue
        reaction = json.loads(raw)
        meta = reaction.get('meta') or {}
        q = meta.get('q_values')
        bits = meta.get('mask_bits')
        if not q or bits is None:
            continue
        legal = [k for k in range(46) if bits >> k & 1]
        qmap = dict(zip(legal, q))
        # 実際の行動を後ろの出来事から探す
        nxt = events[i + 1] if i + 1 < len(events) else None
        uncertain = False
        own_turn = (t in ('tsumo', 'chi', 'pon', 'reach') and ev.get('actor') == seat)
        if own_turn:
            real_ev = nxt if nxt and nxt.get('actor') == seat else None
            if real_ev is None:
                continue
        else:
            # 他家の打牌・加槓への反応（鳴く／ロン／見送る）
            real_ev = None
            j = i + 1
            while j < len(events) and events[j]['type'] in ('chi', 'pon', 'daiminkan', 'hora'):
                if events[j].get('actor') == seat:
                    real_ev = events[j]
                    break
                j += 1
            if real_ev is None and any(e['type'] in ('pon', 'daiminkan', 'hora') for e in events[i + 1:j]):
                uncertain = True  # 他家のポン・カン・ロンが優先され、この席の意思が記録に残らない
        real = action_index(real_ev)
        if real not in qmap:
            continue
        best = max(qmap, key=qmap.get)
        mx = max(q)
        exps = {k: math.exp((v - mx) / TAU) for k, v in qmap.items()}
        z = sum(exps.values())
        top = []
        if with_top:  # 盤面表示用に、上位3候補と確率を残す
            for k in sorted(qmap, key=qmap.get, reverse=True)[:3]:
                top += [k, round(100 * exps[k] / z, 2)]
        out.append({
            'i': i, 'top': top,
            's': seat, 'k': kyoku, 't': turn,
            'sh': meta.get('shanten'),
            'rr': sum(1 for p in range(4) if p != seat and reached[p]),
            'me': int(reached[seat]),
            'n': len(legal), 'real': real, 'best': best,
            'ql': round(qmap[best] - qmap[real], 4),
            'pr': round(100 * exps[real] / z, 2),
            'pb': round(100 * exps[best] / z, 2),
            **({'u': 1} if uncertain else {}),
        })
    return out


def games_miai(n: int, days: int = 10, name: str = 'Miai B') -> list[dict]:
    found = []
    today = dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).date()
    for back in range(0, days):
        d = (today - dt.timedelta(days=back)).isoformat()
        raw = fetch(NAMES_URL.format(date=d))
        if not raw:
            continue
        for gid, v in json.loads(raw).items():
            p = v.split('|')
            if len(p) == 4 and name in p:
                found.append({'id': gid, 'd': d, 'p': p})
        if len(found) >= n * 2:
            break
    return found


def games_zero(n: int) -> list[dict]:
    j = json.loads((ROOT / 'data' / 'zero-test2.json').read_text())
    out = []
    for row in j['rows']:
        gid, at, ps, *_ = row.split('|')
        out.append({'id': gid, 'd': f'{at[:4]}-{at[4:6]}-{at[6:8]}', 'p': [j['names'][int(x)] for x in ps.split(',')]})
    return out


def load_log(g: dict) -> list[dict] | None:
    base = dt.date.fromisoformat(g['d'])
    for off in (0, -1, 1):
        d = (base + dt.timedelta(days=off)).strftime('%Y/%m/%d')
        raw = fetch(LOG_URL.format(date=d, id=g['id']))
        if raw:
            text = gzip.decompress(raw).decode() if raw[:2] == b'\x1f\x8b' else raw.decode()
            return [json.loads(l) for l in text.splitlines() if l.strip()]
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--s42', required=True, help='Mortal-S42 を展開したフォルダ')
    ap.add_argument('--games', type=int, default=40, help='各AIの対局数')
    ap.add_argument('--out', default='data/mortal-s42.json')
    ap.add_argument('--bots', default='Miai B,zero-test2', help='検討するAI（カンマ区切り）')
    ap.add_argument('--seat-only', action='store_true', help='AIの席だけを検討する（相手の席は省く）')
    ap.add_argument('--days', type=int, default=10, help='Miai B の対局を探す日数')
    ap.add_argument('--append', action='store_true', help='既存の出力に、指定したAIの分だけを追加・差し替えする')
    args = ap.parse_args()

    s42 = Path(args.s42).resolve()
    sys.path.insert(0, str(s42))
    sys.path.insert(0, str(s42 / 'runtime' / 'mortal'))
    import torch
    torch.set_num_threads(os.cpu_count() or 2)
    from inference import load_engine
    engine = load_engine('cpu')
    identity = json.loads((s42 / 'model-identity.json').read_text())

    result = {'model': 'Mortal-S42 (S42.8k)', 'model_sha256': identity.get('sha256'),
              'tau': TAU, 'generated': dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'),
              'games': [], 'decisions': []}
    wanted = [b.strip() for b in args.bots.split(',') if b.strip()]
    for bot in wanted:
        src = games_zero if bot == 'zero-test2' else (lambda n, b=bot: games_miai(n, args.days, b))
        cands = src(args.games)
        done = 0
        for g in cands:
            if done >= args.games:
                break
            events = load_log(g)
            if not events:
                continue
            gi = len(result['games'])
            t0 = time.time()
            try:
                decs = []
                bot_seat = g['p'].index(bot)
                for seat in ([bot_seat] if args.seat_only else range(4)):
                    for d in review_seat(engine, events, seat, with_top=(seat == bot_seat)):
                        d['g'] = gi
                        decs.append(d)
            except Exception as e:  # 1局の失敗で全体を止めない
                print(f'[skip] {bot} {g["id"]}: {e}', flush=True)
                continue
            result['games'].append({'bot': bot, 'id': g['id'], 'd': g['d'], 'p': g['p'], 'seat': g['p'].index(bot)})
            result['decisions'].extend(decs)
            done += 1
            print(f'{bot} {done}/{args.games} {g["id"][:8]} {len(decs)}判断 {time.time() - t0:.1f}s', flush=True)

    # サイトで読みやすいよう、選択肢が1つしかない判断を除いて配列形式に詰める
    kyokus, kidx, rows = [], {}, []
    for d in result['decisions']:
        if d['n'] <= 1:
            continue
        if d['k'] not in kidx:
            kidx[d['k']] = len(kyokus)
            kyokus.append(d['k'])
        rows.append([d['g'], d['s'], kidx[d['k']], d['t'], d['sh'] if d['sh'] is not None else -9, d['rr'], d['me'],
                     d['n'], d['real'], d['best'], round(d['ql'], 3), round(d['pr'], 2), d.get('u', 0),
                     d['i'], d['top']])
    packed = {k: result[k] for k in ('model', 'model_sha256', 'tau', 'generated', 'games')}
    packed.update(format='v2', kyoku=kyokus,
                  cols=['g', 's', 'k', 't', 'sh', 'rr', 'me', 'n', 'real', 'best', 'ql', 'pr', 'u', 'i', 'top'], rows=rows)
    out = ROOT / args.out
    out.parent.mkdir(parents=True, exist_ok=True)
    if args.append and out.exists():
        old = json.loads(out.read_text())
        oc = {c: i for i, c in enumerate(old['cols'])}
        keep = [i for i, g in enumerate(old['games']) if g['bot'] not in wanted]
        remap = {gi: n for n, gi in enumerate(keep)}
        games = [old['games'][i] for i in keep]
        kyokus, kidx = [], {}

        def kid(k):
            if k not in kidx:
                kidx[k] = len(kyokus)
                kyokus.append(k)
            return kidx[k]
        rows2 = []
        for r in old['rows']:
            if r[oc['g']] in remap:
                r = list(r)
                r[oc['g']] = remap[r[oc['g']]]
                r[oc['k']] = kid(old['kyoku'][r[oc['k']]])
                rows2.append(r)
        off = len(games)
        for r in packed['rows']:
            r = list(r)
            r[0] += off
            r[2] = kid(packed['kyoku'][r[2]])
            rows2.append(r)
        games += packed['games']
        packed.update(games=games, kyoku=kyokus, rows=rows2)
    out.write_text(json.dumps(packed, ensure_ascii=False, separators=(',', ':')))
    print(f'wrote {out} games={len(result["games"])} decisions={len(rows)}')


if __name__ == '__main__':
    main()
