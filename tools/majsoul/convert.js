// 雀魂の牌譜レコード（デコード済みのオブジェクト）を MJAI 形式のイベント列に変換する。
// records: [{ name: 'RecordNewRound' など, data: {...} }]、head: RecordGame（accounts など）
'use strict';

const HON = { 1: 'E', 2: 'S', 3: 'W', 4: 'N', 5: 'P', 6: 'F', 7: 'C' };

// 雀魂の牌（"1m"〜"9m"、"0m"=赤5、"1z"〜"7z"）→ MJAI
function tile(t) {
  const n = t[0], s = t[1];
  if (s === 'z') return HON[n];
  if (n === '0') return '5' + s + 'r';
  return n + s;
}
const base = p => p.replace('r', '');

function convert(head, records) {
  const names = ['', '', '', ''];
  (head.accounts || []).forEach(a => { names[a.seat || 0] = a.nickname || ''; });
  const ev = [{ type: 'start_game', names }];
  let doraCount = 0, pendingReach = -1, lastDiscard = null, lastActor = -1, oya = 0, open = false;
  const hands = [[], [], [], []];
  const take = (p, t) => { const h = hands[p]; let i = h.indexOf(t); if (i < 0) i = h.findIndex(x => base(x) === base(t)); if (i >= 0) h.splice(i, 1); };
  const doras = list => { (list || []).slice(doraCount).forEach(d => ev.push({ type: 'dora', dora_marker: tile(d) })); doraCount = Math.max(doraCount, (list || []).length); };
  const accept = liqi => { if (liqi && pendingReach >= 0 && liqi.seat === pendingReach) { ev.push({ type: 'reach_accepted', actor: pendingReach }); } pendingReach = -1; };
  const endKyoku = () => { if (open) { ev.push({ type: 'end_kyoku' }); open = false; } };

  for (const { name, data: d } of records) {
    switch (name) {
      case 'RecordNewRound': {
        endKyoku();
        oya = d.ju;
        const tiles = [d.tiles0, d.tiles1, d.tiles2, d.tiles3].map(x => (x || []).map(tile));
        // 親は14枚配られている：13枚を配牌、最後の1枚を最初のツモにする
        const first = tiles[oya].length === 14 ? tiles[oya].pop() : null;
        const dm = (d.doras && d.doras.length ? d.doras : [d.dora]).filter(Boolean);
        doraCount = dm.length;
        for (let p = 0; p < 4; p++) hands[p] = tiles[p].slice();
        ev.push({ type: 'start_kyoku', bakaze: 'ESWN'[d.chang], kyoku: d.ju + 1, honba: d.ben, kyotaku: d.liqibang,
          oya, scores: (d.scores || []).slice(0, 4), dora_marker: tile(dm[0]), tehais: tiles });
        open = true; pendingReach = -1; lastDiscard = null;
        if (first) { hands[oya].push(first); ev.push({ type: 'tsumo', actor: oya, pai: first }); }
        break;
      }
      case 'RecordDealTile': {
        accept(d.liqi);
        const t = tile(d.tile);
        hands[d.seat].push(t);
        ev.push({ type: 'tsumo', actor: d.seat, pai: t });
        doras(d.doras);
        break;
      }
      case 'RecordDiscardTile': {
        let t = tile(d.tile);
        if (d.moqie) {
          // ツモ切りなのに直前のツモと牌が違うのは、親の最初の打牌（配牌14枚のどれがツモか分からない）。ツモの牌を合わせる
          let k = ev.length - 1;
          while (k >= 0 && !(ev[k].type === 'tsumo' && ev[k].actor === d.seat) && ev[k].type !== 'start_kyoku') k--;
          if (k >= 0 && ev[k].type === 'tsumo' && ev[k].pai !== t && ev[k - 1] && ev[k - 1].type === 'start_kyoku') {
            const sk = ev[k - 1], h = sk.tehais[d.seat], j = h.findIndex(x => x === t);
            if (j >= 0) { h[j] = ev[k].pai; ev[k].pai = t; }
          }
        }
        if (d.is_liqi || d.is_wliqi) { ev.push({ type: 'reach', actor: d.seat }); pendingReach = d.seat; }
        take(d.seat, t);
        ev.push({ type: 'dahai', actor: d.seat, pai: t, tsumogiri: !!d.moqie });
        lastDiscard = t; lastActor = d.seat;
        doras(d.doras);
        break;
      }
      case 'RecordChiPengGang': {
        accept(d.liqi);
        const ts = d.tiles.map(tile);
        const fi = (d.froms || []).findIndex(f => f !== d.seat);
        const pai = fi >= 0 ? ts[fi] : lastDiscard;
        const consumed = ts.filter((_, i) => i !== fi);
        const type = d.type === 0 ? 'chi' : d.type === 1 ? 'pon' : 'daiminkan';
        consumed.forEach(t => take(d.seat, t));
        ev.push({ type, actor: d.seat, target: fi >= 0 ? d.froms[fi] : lastActor, pai, consumed });
        break;
      }
      case 'RecordAnGangAddGang': {
        const t = tile(d.tiles);
        if (d.type === 3) {
          // 暗槓：手牌から同じ牌を4枚（赤を含む）
          const cons = hands[d.seat].filter(x => base(x) === base(t)).slice(0, 4);
          while (cons.length < 4) cons.push(base(t));
          cons.forEach(x => take(d.seat, x));
          ev.push({ type: 'ankan', actor: d.seat, pai: cons[0], consumed: cons });
        } else {
          const held = hands[d.seat].find(x => base(x) === base(t)) || t;
          take(d.seat, held);
          ev.push({ type: 'kakan', actor: d.seat, pai: held, consumed: [base(t), base(t), base(t)] });
        }
        doras(d.doras);
        break;
      }
      case 'RecordHule': {
        pendingReach = -1;
        const deltas = (d.delta_scores || []).slice(0, 4);
        (d.hules || []).forEach(h => {
          ev.push({ type: 'hora', actor: h.seat, target: h.zimo ? h.seat : lastActor, pai: tile(h.hu_tile), deltas,
            ura_markers: (h.li_doras || []).map(tile) });
        });
        endKyoku();
        break;
      }
      case 'RecordNoTile': {
        if (pendingReach >= 0) { ev.push({ type: 'reach_accepted', actor: pendingReach }); pendingReach = -1; }
        const deltas = [0, 0, 0, 0];
        (d.scores || []).forEach(s => (s.delta_scores || []).forEach((v, i) => { deltas[i] += v; }));
        ev.push({ type: 'ryukyoku', deltas });
        endKyoku();
        break;
      }
      case 'RecordLiuJu': {
        accept(d.liqi);
        ev.push({ type: 'ryukyoku', deltas: [0, 0, 0, 0] });
        endKyoku();
        break;
      }
      default:
        break;
    }
  }
  endKyoku();
  ev.push({ type: 'end_game' });
  return { events: ev, names };
}

// 共有URLの牌譜IDを、雀魂の内部IDに戻す（"241201-..." の形でないときは文字をずらして戻す）
function paipuId(input) {
  const m = String(input).match(/paipu=([^&\s#]+)/);
  let id = (m ? m[1] : String(input)).trim().split('_')[0];
  if (/^\d{6}-[0-9a-f]{8}-/.test(id)) return id;
  let out = '';
  for (let i = 0; i < id.length; i++) {
    const c = id.charCodeAt(i);
    let v = -1;
    if (c >= 48 && c < 58) v = c - 48; else if (c >= 97 && c < 123) v = c - 97 + 10;
    if (v < 0) { out += id[i]; continue; }
    v = (v + 55 - i) % 36;
    out += v < 10 ? String.fromCharCode(v + 48) : String.fromCharCode(v - 10 + 97);
  }
  return out;
}

module.exports = { convert, paipuId, tile };
