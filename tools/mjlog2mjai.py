#!/usr/bin/env python3
"""天鳳の牌譜（mjlog の XML）→ MJAI 形式のイベント列（RiichiLab の牌譜と同じ形）。

四麻のみ。変換した結果は data/players/<slug>/mjai/<id>.json に置く（convert_dir）。
"""
from __future__ import annotations

import gzip
import json
import re
import sys
import urllib.parse
from pathlib import Path

HON = ['E', 'S', 'W', 'N', 'P', 'F', 'C']
RYU = {None: 'exhaustive_draw', 'nm': 'nagashi_mangan', 'yao9': 'kyushukyuhai', 'reach4': 'suucha_riichi',
       'ron3': 'sanchaho', 'kaze4': 'suufon_renda', 'kan4': 'suukaikan'}


def pai(i: int) -> str:
    if i == 16:
        return '5mr'
    if i == 52:
        return '5pr'
    if i == 88:
        return '5sr'
    k = i // 4
    if k < 27:
        return f"{k % 9 + 1}{'mps'[k // 9]}"
    return HON[k - 27]


def meld(who: int, m: int):
    """(種類, target, 鳴いた牌の番号, 使った手牌の番号)"""
    if m & 0x4:  # チー
        t = (m & 0xFC00) >> 10
        r = t % 3
        t //= 3
        t = t // 7 * 9 + t % 7
        offs = [(m >> 3) & 3, (m >> 5) & 3, (m >> 7) & 3]
        ids = [(t + i) * 4 + offs[i] for i in range(3)]
        called = ids[r]
        return 'chi', (who + 3) % 4, called, [x for x in ids if x != called]
    if m & 0x8 or m & 0x10:  # ポン・加槓
        t = (m & 0xFE00) >> 9
        r = t % 3
        t //= 3
        unused = (m >> 5) & 3
        ids = [t * 4 + i for i in range(4) if i != unused]
        if m & 0x8:
            called = ids[r]
            return 'pon', (who + (m & 3)) % 4, called, [x for x in ids if x != called]
        return 'kakan', None, t * 4 + unused, ids
    if m & 0x20:
        return 'nuki', None, None, []
    hai0 = (m & 0xFF00) >> 8
    t = hai0 // 4
    ids = [t * 4 + i for i in range(4)]
    rel = m & 3
    if rel == 0:
        return 'ankan', None, None, ids
    return 'daiminkan', (who + rel) % 4, hai0, [x for x in ids if x != hai0]


TAG = re.compile(r'<(\w+)([^>]*?)/?>')
ATTR = re.compile(r'(\w+)="([^"]*)"')


def convert(xml: str):
    """→ (events, meta)。meta = {names, final, pts, lobby, rule}"""
    ev: list[dict] = []
    names = ['', '', '', '']
    meta: dict = {}
    last_draw = [None] * 4
    drew = [False] * 4
    pending_reach = None
    scores = [25000] * 4
    for m in TAG.finditer(xml):
        tag, a = m.group(1), dict(ATTR.findall(m.group(2)))
        if tag == 'GO':
            meta['go'] = int(a.get('type', 0))
            meta['lobby'] = a.get('lobby')
        elif tag == 'UN' and 'n0' in a:
            names = [urllib.parse.unquote(a.get(f'n{i}', '')) for i in range(4)]
            meta['dan'] = a.get('dan')
            meta['rate'] = a.get('rate')
            if not ev:
                ev.append({'type': 'start_game', 'names': names})
        elif tag == 'INIT':
            if not ev:
                ev.append({'type': 'start_game', 'names': names})
            seed = [int(x) for x in a['seed'].split(',')]
            k = seed[0]
            scores = [int(x) * 100 for x in a['ten'].split(',')]
            hais = [sorted(int(x) for x in a[f'hai{i}'].split(',')) for i in range(4)]
            ev.append({'type': 'start_kyoku', 'bakaze': 'ESWN'[k // 4], 'dora_marker': pai(seed[5]), 'honba': seed[1],
                       'kyoku': k % 4 + 1, 'kyotaku': seed[2], 'oya': int(a['oya']), 'scores': scores[:],
                       'tehais': [[pai(x) for x in h] for h in hais]})
            last_draw = [None] * 4
            drew = [False] * 4
        elif re.fullmatch(r'[TUVW]\d+', tag):
            s = 'TUVW'.index(tag[0])
            x = int(tag[1:])
            ev.append({'type': 'tsumo', 'actor': s, 'pai': pai(x)})
            last_draw[s] = x
            drew = [False] * 4
            drew[s] = True
        elif re.fullmatch(r'[DEFG]\d+', tag):
            s = 'DEFG'.index(tag[0])
            x = int(tag[1:])
            ev.append({'type': 'dahai', 'actor': s, 'pai': pai(x), 'tsumogiri': bool(drew[s] and last_draw[s] == x)})
            drew = [False] * 4
            if pending_reach == s:
                pass
        elif tag == 'N':
            who = int(a['who'])
            kind, tgt, called, cons = meld(who, int(a['m']))
            drew = [False] * 4
            if kind in ('chi', 'pon', 'daiminkan'):
                ev.append({'type': kind, 'actor': who, 'target': tgt, 'pai': pai(called), 'consumed': [pai(x) for x in cons]})
            elif kind == 'kakan':
                ev.append({'type': 'kakan', 'actor': who, 'pai': pai(called), 'consumed': [pai(x) for x in cons]})
            elif kind == 'ankan':
                ev.append({'type': 'ankan', 'actor': who, 'consumed': [pai(x) for x in cons]})
        elif tag == 'REACH':
            who = int(a['who'])
            if a.get('step') == '1':
                ev.append({'type': 'reach', 'actor': who})
                pending_reach = who
            else:
                d = [0] * 4
                d[who] = -1000
                if 'ten' in a:
                    scores = [int(x) * 100 for x in a['ten'].split(',')]
                ev.append({'type': 'reach_accepted', 'actor': who, 'deltas': d, 'scores': scores[:]})
                pending_reach = None
        elif tag == 'DORA':
            ev.append({'type': 'dora', 'dora_marker': pai(int(a['hai']))})
        elif tag == 'AGARI':
            sc = [int(x) for x in a['sc'].split(',')]
            deltas = [sc[2 * i + 1] * 100 for i in range(4)]
            ura = [pai(int(x)) for x in a['doraHaiUra'].split(',')] if a.get('doraHaiUra') else []
            ten = [int(x) for x in a['ten'].split(',')]
            h = {'type': 'hora', 'actor': int(a['who']), 'target': int(a['fromWho']), 'deltas': deltas,
                 'ura_markers': ura, 'fu': ten[0], 'points': ten[1]}
            if a.get('yaku'):
                y = [int(x) for x in a['yaku'].split(',')]
                h['yaku'] = [[y[i], y[i + 1]] for i in range(0, len(y), 2)]
            if a.get('yakuman'):
                h['yakuman'] = [int(x) for x in a['yakuman'].split(',')]
            ev.append(h)
            nxt = xml[m.end():m.end() + 8]
            if not nxt.startswith('<AGARI'):
                ev.append({'type': 'end_kyoku'})
            if 'owari' in a:
                _owari(a['owari'], meta)
        elif tag == 'RYUUKYOKU':
            sc = [int(x) for x in a['sc'].split(',')]
            deltas = [sc[2 * i + 1] * 100 for i in range(4)]
            tenpai = [f'hai{i}' in a for i in range(4)]
            ev.append({'type': 'ryukyoku', 'reason': RYU.get(a.get('type'), a.get('type')), 'deltas': deltas, 'tenpai': tenpai})
            ev.append({'type': 'end_kyoku'})
            if 'owari' in a:
                _owari(a['owari'], meta)
    ev.append({'type': 'end_game'})
    meta['names'] = names
    return ev, meta


def _owari(s: str, meta: dict):
    v = s.split(',')
    meta['final'] = [int(v[2 * i]) * 100 for i in range(4)]
    meta['pts'] = [float(v[2 * i + 1]) for i in range(4)]


def convert_dir(slug: str, player: str):
    root = Path(__file__).resolve().parent.parent / 'data/players' / slug
    out = root / 'mjai'
    out.mkdir(exist_ok=True)
    idx = json.loads((root / 'index.json').read_text())
    rows = []
    for g in idx['games']:
        p = root / 'logs' / f"{g['id']}.xml.gz"
        if not p.exists():
            continue
        xml = gzip.decompress(p.read_bytes()).decode('utf-8')
        if '<mjloggm' not in xml:
            continue
        ev, meta = convert(xml)
        if len([n for n in meta['names'] if n]) != 4:
            continue
        seat = meta['names'].index(player) if player in meta['names'] else None
        if seat is None:
            continue
        fin = meta.get('final') or [0] * 4
        order = sorted(range(4), key=lambda i: (-fin[i], i))
        rank = order.index(seat) + 1
        (out / f"{g['id']}.json").write_text(json.dumps({'id': g['id'], 'seat': seat, 'names': meta['names'], 'events': ev},
                                                        ensure_ascii=False, separators=(',', ':')))
        rows.append({'id': g['id'], 'url': g.get('url'), 't': g['t'], 'seat': seat, 'rank': rank, 'final': fin, 'pts': meta.get('pts'),
                     'names': meta['names'], 'rate': g.get('rate'), 'go': meta.get('go'),
                     'kyoku': sum(1 for e in ev if e['type'] == 'start_kyoku')})
    rows.sort(key=lambda r: r['t'])
    (root / 'games.json').write_text(json.dumps({'player': player, 'games': rows}, ensure_ascii=False, separators=(',', ':')))
    print('converted', len(rows))


if __name__ == '__main__':
    convert_dir(sys.argv[1] if len(sys.argv) > 1 else 'mibarai', sys.argv[2] if len(sys.argv) > 2 else '未払い')
