/* 天鳳形式（tenhou.net/6 の JSON）を MJAI 形式のイベント列に変換する。
   window.tenhouToMjai(json) -> { events, names } */
(function () {
  const HON = ['E', 'S', 'W', 'N', 'P', 'F', 'C'];
  const tile = v => {
    v = +v;
    if (v >= 51 && v <= 53) return '5' + 'mps'[v - 51] + 'r';
    if (v >= 41 && v <= 47) return HON[v - 41];
    const s = Math.floor(v / 10) - 1, n = v % 10;
    if (s < 0 || s > 2 || n < 1) throw new Error('牌の番号が読めません：' + v);
    return n + 'mps'[s];
  };
  const base = p => p.replace('r', '');
  const pairs = str => { const out = []; for (let i = 0; i < str.length; i += 2) out.push(str.slice(i, i + 2)); return out; };

  // 鳴きの文字列を読む（例 "c121113"、"12p1212"、"m39393939"、"k37373737"、"424242a42"）
  function parseMeld(s) {
    const m = /[cpmka]/.exec(s);
    if (!m) throw new Error('鳴きの表記が読めません：' + s);
    const at = m.index, kind = m[0];
    const called = s.slice(at + 1, at + 3);
    const rest = (s.slice(0, at) + s.slice(at + 3));
    return { kind, at, called: tile(called), others: pairs(rest).map(tile) };
  }
  const relFromPos = (kind, at) => kind === 'c' ? 3 : kind === 'p' || kind === 'k' ? ({ 0: 3, 2: 2, 4: 1 })[at] : kind === 'm' ? ({ 0: 3, 2: 2, 6: 1 })[at] : 0;

  window.tenhouToMjai = function (json) {
    const j = typeof json === 'string' ? JSON.parse(json) : json;
    if (!j || !Array.isArray(j.log)) throw new Error('天鳳形式の JSON ではありません（log がありません）');
    const names = (j.name || []).slice(0, 4);
    const N = names.filter(x => x !== '').length === 3 ? 3 : 4;
    if (N !== 4) throw new Error('三人麻雀の牌譜にはまだ対応していません');
    const ev = [{ type: 'start_game', names }];
    for (const row of j.log) {
      const [head, scores, dora, ura] = row;
      const [kk, honba, kyotaku] = head;
      const hai = [0, 1, 2, 3].map(p => row[4 + p * 3].map(tile));
      const take = [0, 1, 2, 3].map(p => row[5 + p * 3].slice());
      const disc = [0, 1, 2, 3].map(p => row[6 + p * 3].slice());
      const res = row[16] || ['流局'];
      const oya = kk % 4;
      const doras = dora.map(tile);
      let doraUsed = 1;
      ev.push({ type: 'start_kyoku', bakaze: 'ESWN'[Math.floor(kk / 4)], kyoku: kk % 4 + 1, honba, kyotaku, oya,
        scores: scores.slice(0, 4), dora_marker: doras[0], tehais: hai.map(h => h.slice()) });
      const hands = hai.map(h => h.slice());
      const tp = [0, 0, 0, 0], dp = [0, 0, 0, 0];
      const take1 = (p, t) => hands[p].push(t);
      const drop = (p, t) => { let i = hands[p].indexOf(t); if (i < 0) i = hands[p].findIndex(x => base(x) === base(t)); if (i >= 0) hands[p].splice(i, 1); };
      const newDora = () => { if (doraUsed < doras.length) ev.push({ type: 'dora', dora_marker: doras[doraUsed++] }); };
      let cur = oya, last = null, lastActor = -1, pendingReach = -1, guard = 0, drawn = null, pendingDora = 0;
      const done = p => tp[p] >= take[p].length && dp[p] >= disc[p].length;

      // 1手番：ツモ（または鳴き）→ 打牌（暗槓・加槓ならリンシャンを引いてもう一度）
      while (guard++ < 1000) {
        // 直前の打牌を誰かが鳴いたか（ポン・カンが優先、チーは下家）
        let caller = -1;
        if (last != null) {
          for (let d = 1; d <= 3; d++) {
            const q = (lastActor + d) % 4, x = take[q][tp[q]];
            if (typeof x !== 'string') continue;
            const m = parseMeld(x);
            if ((m.kind === 'p' || m.kind === 'm') && (lastActor - q + 4) % 4 === relFromPos(m.kind, m.at) && base(m.called) === base(last)) { caller = q; break; }
          }
          if (caller < 0) {
            const q = (lastActor + 1) % 4, x = take[q][tp[q]];
            if (typeof x === 'string' && x.includes('c')) { const m = parseMeld(x); if (base(m.called) === base(last)) caller = q; }
          }
        }
        const nextP = last == null ? cur : (lastActor + 1) % 4;
        const more = caller >= 0 || (tp[nextP] < take[nextP].length && typeof take[nextP][tp[nextP]] !== 'string');
        if (!more) {
          // 局の終わり：ロンされたリーチ宣言牌はリーチ不成立
          const ronOnLast = res[0] === '和了' && res.slice(2).some((x, k) => k % 2 === 0 && Array.isArray(x) && x[0] !== x[1] && x[1] === lastActor);
          if (pendingReach >= 0 && !ronOnLast) ev.push({ type: 'reach_accepted', actor: pendingReach });
          pendingReach = -1;
          break;
        }
        if (pendingReach >= 0) { ev.push({ type: 'reach_accepted', actor: pendingReach }); pendingReach = -1; }
        if (pendingDora) { newDora(); pendingDora = 0; }
        let p;
        if (caller >= 0) {
          p = caller;
          const m = parseMeld(take[p][tp[p]++]);
          const type = m.kind === 'c' ? 'chi' : m.kind === 'p' ? 'pon' : 'daiminkan';
          ev.push({ type, actor: p, target: lastActor, pai: m.called, consumed: m.others });
          m.others.forEach(t => drop(p, t));
          if (type === 'daiminkan') {
            dp[p]++; // 天鳳では大明槓の打牌欄に 0 が入る
            if (tp[p] >= take[p].length) break;
            drawn = tile(take[p][tp[p]++]); take1(p, drawn);
            ev.push({ type: 'tsumo', actor: p, pai: drawn });
            newDora();
          } else drawn = null;
        } else {
          p = last == null ? cur : (lastActor + 1) % 4;
          if (tp[p] >= take[p].length) break;          // 山が尽きた・和了で終わり
          const x = take[p][tp[p]];
          if (typeof x === 'string') break;             // ありえない並び（念のため）
          tp[p]++;
          drawn = tile(x); take1(p, drawn);
          ev.push({ type: 'tsumo', actor: p, pai: drawn });
        }
        // 打牌（暗槓・加槓が続くことがある）
        let discarded = false;
        while (dp[p] < disc[p].length) {
          const y = disc[p][dp[p]++];
          if (typeof y === 'string' && /[ak]/.test(y)) {
            const m = parseMeld(y);
            if (m.kind === 'a') {
              const cons = [...m.others, m.called];
              ev.push({ type: 'ankan', actor: p, pai: cons[0], consumed: cons });
              cons.forEach(t => drop(p, t));
              newDora();
            } else {
              ev.push({ type: 'kakan', actor: p, pai: m.called, consumed: m.others });
              drop(p, m.called);
              pendingDora = 2; // 加槓のドラはリンシャンを引いた後にめくる
            }
            if (tp[p] >= take[p].length) { discarded = false; last = null; break; } // 槍槓・嶺上開花など
            drawn = tile(take[p][tp[p]++]); take1(p, drawn);
            ev.push({ type: 'tsumo', actor: p, pai: drawn });
            if (pendingDora === 2) { newDora(); pendingDora = 0; }
            continue;
          }
          let reach = false, v = y;
          if (typeof y === 'string' && y[0] === 'r') { reach = true; v = y.slice(1); }
          v = +v;
          if (v === 0) continue;
          const tsumogiri = v === 60;
          const t = tsumogiri ? drawn : tile(v);
          if (reach) { ev.push({ type: 'reach', actor: p }); pendingReach = p; }
          ev.push({ type: 'dahai', actor: p, pai: t, tsumogiri });
          drop(p, t);
          last = t; lastActor = p; discarded = true;
          break;
        }
        if (!discarded) { if (done(p) || dp[p] >= disc[p].length) break; }
      }
      // 結果
      if (res[0] === '和了') {
        for (let k = 1; k + 1 < res.length; k += 2) {
          const deltas = res[k], info = res[k + 1];
          const who = info[0], from = info[1];
          ev.push({ type: 'hora', actor: who, target: from, pai: who === from ? (hands[who][hands[who].length - 1] || last) : last, deltas: deltas.slice(0, 4), ura_markers: (ura || []).map(tile) });
        }
      } else {
        ev.push({ type: 'ryukyoku', deltas: (res[1] || [0, 0, 0, 0]).slice(0, 4) });
      }
      ev.push({ type: 'end_kyoku' });
    }
    ev.push({ type: 'end_game' });
    return { events: ev, names };
  };
})();
