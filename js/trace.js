/* ⑥ AI牌譜なぞり：AIの席から半荘を進め、AIが判断する場面ごとに自分で選んでから答え合わせする。
   index.html の $ / esc / store / TileSVG / MiaiReview.tj を使う。 */
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const T = (p, o = {}) => TileSVG(p, o);
  const tj = p => (window.MiaiReview ? MiaiReview.tj(p) : p);
  const HON = 'ESWNPFC';
  const WJ = { E: '東', S: '南', W: '西', N: '北' };
  const WINDS = ['東', '南', '西', '北'];
  const REL = ['自分', '下家', '対面', '上家'];
  const SORT = p => { const b = p.replace('r', ''); const h = HON.indexOf(b); return h >= 0 ? 27 + h : 'mps'.indexOf(b[1]) * 9 + (+b[0]) - 1 + (p.endsWith('r') ? .5 : 0); };
  const base = p => p.replace('r', '');
  const tileIdx = p => { if (p.endsWith('r')) return 34 + 'mps'.indexOf(p[1]); const h = HON.indexOf(p); return h >= 0 ? 27 + h : 'mps'.indexOf(p[1]) * 9 + (+p[0]) - 1; };
  const idxTile = k => k < 27 ? `${k % 9 + 1}${'mps'[Math.floor(k / 9)]}` : k < 34 ? HON[k - 27] : `5${'mps'[k - 34]}r`;
  const norm = k => (k >= 34 && k <= 36 ? [4, 13, 22][k - 34] : k);
  const store = window.store || { get: (k, d) => { try { return JSON.parse(localStorage.getItem('dojo-' + k)) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem('dojo-' + k, JSON.stringify(v)); } catch (e) { } } };

  let IX = null, G = null, pos = 0, stops = [], cur = -1, answer = null, mode = 'all';
  const cache = {};

  /* ---------- 牌譜を頭から pos まで再生して、盤面を作る ---------- */
  function replay(ev, upto) {
    let st = null;
    const take = (arr, p) => { let k = arr.indexOf(p); if (k < 0) k = arr.findIndex(x => base(x) === base(p)); if (k >= 0) arr.splice(k, 1); };
    for (let i = 0; i <= upto && i < ev.length; i++) {
      const e = ev[i];
      switch (e.type) {
        case 'start_kyoku':
          st = { bakaze: e.bakaze, kyoku: e.kyoku, honba: e.honba || 0, kyotaku: e.kyotaku || 0, oya: e.oya, scores: e.scores.slice(),
            dora: [e.dora_marker], hands: e.tehais.map(h => h.slice()), melds: [[], [], [], []], river: [[], [], [], []],
            riichi: [false, false, false, false], rturn: [0, 0, 0, 0], pend: -1, left: 70, last: null, result: null, start: i };
          break;
        case 'tsumo': st.hands[e.actor].push(e.pai); st.left--; st.last = { a: e.actor, p: e.pai, t: 'tsumo' }; break;
        case 'dahai': { const a = e.actor; take(st.hands[a], e.pai);
          st.river[a].push({ p: e.pai, tg: !!e.tsumogiri, r: st.pend === a }); if (st.pend === a) st.pend = -1; st.last = { a, p: e.pai, t: 'dahai' }; break; }
        case 'reach': st.pend = e.actor; break;
        case 'reach_accepted': st.riichi[e.actor] = true; st.rturn[e.actor] = st.river[e.actor].length; st.scores[e.actor] -= 1000; st.kyotaku++; break;
        case 'chi': case 'pon': case 'daiminkan': { const a = e.actor; e.consumed.forEach(p => take(st.hands[a], p));
          const rr = st.river[e.target]; if (rr.length) rr[rr.length - 1].called = true;
          st.melds[a].push({ t: e.type, tiles: [e.pai, ...e.consumed], from: (e.target - a + 4) % 4 }); st.last = { a, t: e.type }; break; }
        case 'ankan': { const a = e.actor; e.consumed.forEach(p => take(st.hands[a], p)); st.melds[a].push({ t: 'ankan', tiles: e.consumed.slice() }); break; }
        case 'kakan': { const a = e.actor; take(st.hands[a], e.pai); const m = st.melds[a].find(m => m.t === 'pon' && base(m.tiles[0]) === base(e.pai)); if (m) { m.t = 'kakan'; m.tiles.push(e.pai); } break; }
        case 'dora': st.dora.push(e.dora_marker); break;
        case 'hora': case 'ryukyoku': {
          const r = st.result || { list: [], deltas: [0, 0, 0, 0] };
          if (e.type === 'hora') { const h = st.hands[e.actor].slice(); if (e.actor !== e.target && st.last && st.last.p) h.push(st.last.p); r.list.push({ a: e.actor, t: e.target, hand: h, ura: e.ura_markers || [] }); }
          else r.draw = true;
          if (e.deltas) e.deltas.forEach((d, k) => { r.deltas[k] += d; st.scores[k] += d; });
          if (e.deltas && st.kyotaku && e.type === 'hora') st.kyotaku = 0;
          st.result = r; break; }
      }
    }
    return st;
  }

  /* ---------- 判断の種類と止まる場所 ---------- */
  const opts = d => { const o = new Map(); const top = d[4] || []; for (let k = 0; k < top.length; k += 2) o.set(top[k], top[k + 1]); if (!o.has(d[1])) o.set(d[1], null); return o; };
  const isAct = d => [...opts(d).keys()].some(k => k >= 37);
  function buildStops() {
    const ev = G.events; const dm = new Map(G.decisions.map(d => [d[0], d]));
    const out = [];
    let bakaze = 'E';
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i];
      if (e.type === 'start_kyoku') bakaze = e.bakaze;
      const d = dm.get(i);
      if (d) {
        const ownTurn = (e.type === 'tsumo' || e.type === 'chi' || e.type === 'pon' || e.type === 'reach') && e.actor === G.seat;
        const ok = mode === 'all' || (mode === 'own' && ownTurn) || (mode === 'act' && isAct(d)) || (mode === 'south' && bakaze !== 'E');
        if (ok) out.push({ i, d, own: ownTurn });
      }
      if (e.type === 'end_kyoku' || e.type === 'end_game') {
        const prev = out[out.length - 1];
        if (!(prev && prev.end)) out.push({ i, end: true, last: e.type === 'end_game' });
      }
    }
    return out;
  }

  /* ---------- 保存 ---------- */
  const saveKey = () => 'nz:' + G.id;
  const saved = () => store.get(saveKey(), { ans: {}, pos: 0 });
  function save(fn) { const s = saved(); fn(s); store.set(saveKey(), s); }


  /* ---------- Miai（ブラウザ内）で判断を評価 ---------- */
  const mcache = new Map(), mdone = new Map();
  const mkey = i => G.id + '|' + i + '|' + (window.Miai ? Miai.bot : '');
  function miaiFor(i) {
    if (!window.Miai || !G) return null;
    const key = mkey(i);
    if (!mcache.has(key)) {
      const e = G.events[i];
      const decl = e.type === 'reach' && e.actor === G.seat;
      const p = Miai.evalAt(G.events, decl ? i - 1 : i, G.seat).then(r => {
        let m = Miai.probsK(r);
        if (decl) {
          m = new Map(); let tot = 0;
          (r.top_k || []).filter(t => t.kind === 'reach').forEach(t => { const k = Miai.tileK(t.tile); m.set(k, (m.get(k) || 0) + t.prob); tot += t.prob; });
          if (tot > 0) for (const [k, v] of m) m.set(k, v / tot * 100);
        }
        mdone.set(key, m);
        return m;
      });
      p.catch(() => mcache.delete(key));
      mcache.set(key, p);
    }
    return mcache.get(key);
  }
  const mget = (m, k) => { let v = 0, hit = false; for (const [kk, p] of m) if (norm(kk) === norm(k)) { v += p; hit = true; } return hit ? v : null; };
  function miaiRows(m, real, a, ctx) {
    const rows = [...m.entries()].reduce((acc, [k, p]) => { const n = norm(k); const f = acc.find(x => norm(x[0]) === n); if (f) f[1] += p; else acc.push([k, p]); return acc; }, [])
      .filter(([, p]) => p >= 0.05).sort((x, y) => y[1] - x[1]).slice(0, 5);
    const youIn = rows.some(([k]) => norm(k) === norm(a.k));
    const row = (k, p, you) => `<div class="nz-cand ${you && !a.ok ? 'you' : ''}"><span class="lab">${labHTML(k, ctx)}${norm(k) === norm(real) ? '<b class="ai">AI</b>' : ''}${you ? '<b class="me">あなた</b>' : ''}</span><span class="pct">${p == null ? '≒0' : p < 0.1 ? '<0.1' : p.toFixed(1)}%</span><span class="bar"><i style="width:${Math.round(p || 0)}%"></i></span></div>`;
    return rows.map(([k, p]) => row(k, p, norm(k) === norm(a.k))).join('') + (youIn ? '' : row(a.k, mget(m, a.k), true));
  }
  function fillMiai(stop, a, ctx) {
    const box = document.getElementById('nzMiai'); if (!box) return;
    const p = miaiFor(stop.i); if (!p) { box.innerHTML = '<p class="note">Miai を読み込めませんでした。</p>'; return; }
    const show = m => {
      const el = document.getElementById('nzMiai'); if (!el || el.dataset.i !== String(stop.i) || el.dataset.b !== Miai.bot) return;
      el.innerHTML = miaiRows(m, stop.d[1], a, ctx);
      const pAI = mget(m, stop.d[1]), pMe = mget(m, a.k);
      save(s => { if (s.ans[stop.i]) s.ans[stop.i].m = { b: Miai.bot, ai: pAI, me: pMe }; });
    };
    const done = mdone.get(mkey(stop.i));
    if (done) show(done); else p.then(show, err => { const el = document.getElementById('nzMiai'); if (el) el.innerHTML = `<p class="note">Miai の計算に失敗しました：${esc(err.message || err)}</p>`; });
  }
  /* ---------- 行動の表示名 ---------- */
  function label(k, sc) {
    if (k < 37) return tj(idxTile(k)) + ' を切る';
    if (k === 37) return 'リーチ';
    if (k >= 38 && k <= 40) {
      const p = sc.offer ? sc.offer.p : null;
      if (!p) return 'チー';
      const n = +p[0], s = p[1];
      const pair = k === 38 ? [n + 1, n + 2] : k === 39 ? [n - 1, n + 1] : [n - 2, n - 1];
      return `チー（${pair.map(x => x + s).map(tj).join('')}）`;
    }
    return { 41: 'ポン', 42: 'カン', 43: sc.offer ? 'ロン' : 'ツモ和了', 44: '九種九牌で流す', 45: sc.offer ? '見送る' : '—' }[k] || '?';
  }
  function labHTML(k, sc) { return k < 37 ? `${T(idxTile(k), { w: 22 })}<span>${esc(tj(idxTile(k)))}</span>` : `<span>${esc(label(k, sc))}</span>`; }

  /* ---------- 盤面（天鳳ふうの配置） ---------- */
  function meldTiles(m, cls) {
    const tiles = m.tiles.slice(); let side = -1;
    if (m.t !== 'ankan') { side = m.from === 3 ? 0 : m.from === 2 ? 1 : tiles.length - 1; const called = tiles.shift(); tiles.splice(side, 0, called); }
    return `<span class="nz-meld">${tiles.map((p, i) => `<span class="nz-t${i === side ? ' rr' : ''}">${T(m.t === 'ankan' && (i === 0 || i === 3) ? 'back' : p, { rot: i === side })}</span>`).join('')}</span>`;
  }
  function seatLayer(st, abs, rel, view) {
    const rot = [0, -90, 180, 90][rel];
    const rv = st.river[abs];
    const rows = []; for (let k = 0; k < rv.length; k += 6) rows.push(rv.slice(k, k + 6));
    if (rows.length > 3) { rows[2] = rows.slice(2).flat(); rows.length = 3; }
    const lastDahai = st.last && st.last.t === 'dahai' && st.last.a === abs ? rv.length - 1 : -1;
    let n = 0;
    const river = rows.map(r => `<div class="nz-row">${r.map(x => { const me = n++; return `<span class="nz-t${x.r ? ' rr' : ''}${x.called ? ' called' : ''}${me === lastDahai ? ' last' : ''}">${T(x.p, { rot: x.r })}</span>`; }).join('')}</div>`).join('');
    const meldHTML = st.melds[abs].map(m => meldTiles(m)).join('');
    const wind = WINDS[(abs - st.oya + 4) % 4];
    let edge;
    if (rel === 0) edge = `<div class="nz-hand">${view.handHTML}</div>`;
    else edge = `<div class="nz-edge"><span class="nz-backs">${st.hands[abs].map(() => `<span class="nz-t">${T('back')}</span>`).join('')}</span><span class="nz-melds">${meldHTML}</span></div>`;
    return `<div class="nz-layer" style="transform:rotate(${rot}deg)">
      <div class="nz-score${st.oya === abs ? ' oya' : ''}${st.riichi[abs] ? ' rch' : ''}"><b>${wind}</b> ${st.scores[abs].toLocaleString()}${st.riichi[abs] ? ' <i class="nz-stick"></i>' : ''}</div>
      ${rel ? `<div class="nz-name">${esc(G.p[abs])}</div>` : ''}
      <div class="nz-river">${river}</div>${edge}</div>`;
  }
  function boardHTML(st, view) {
    const me = G.seat;
    const layers = [0, 1, 2, 3].map(rel => seatLayer(st, (me + rel) % 4, rel, view)).join('');
    return `<div class="nz-board">${layers}
      <div class="nz-center"><div class="nz-kyoku">${WJ[st.bakaze]}${st.kyoku}局</div><div class="nz-sub">${st.honba}本場・供託${st.kyotaku}</div>
        <div class="nz-sub">残り ${st.left}</div><div class="nz-dora">${st.dora.map(p => `<span class="nz-t">${T(p)}</span>`).join('')}${Array.from({ length: Math.max(0, 5 - st.dora.length) }, () => `<span class="nz-t">${T('back')}</span>`).join('')}</div></div>
      ${view.askHTML ? `<div class="nz-ask">${view.askHTML}</div>` : ''}
      ${view.banner ? `<div class="nz-banner">${esc(view.banner)}</div>` : ''}
    </div>`;
  }

  /* ---------- pos の時点の自分の手牌 ---------- */
  function myHand(st, e) {
    const me = G.seat;
    let hand = st.hands[me].slice(), tsumo = null;
    if (e && e.type === 'tsumo' && e.actor === me) { const k = hand.lastIndexOf(e.pai); if (k >= 0) { hand.splice(k, 1); tsumo = e.pai; } }
    hand.sort((a, b) => SORT(a) - SORT(b));
    return { hand, tsumo };
  }
  function handHTML(st, e, opt = {}) {
    const { hand, tsumo } = myHand(st, e);
    const tiles = tsumo ? [...hand, tsumo] : hand;
    return `<span class="nz-tiles">${tiles.map((p, i) => {
      const k = tileIdx(p); const isT = tsumo && i === tiles.length - 1;
      const cls = [opt.sel != null && norm(opt.sel) === norm(k) ? 'sel' : '', opt.best != null && norm(opt.best) === norm(k) ? 'best' : ''].join(' ');
      return `${isT ? '<span class="gap"></span>' : ''}<button data-k="${k}" class="${cls}" ${opt.click ? '' : 'disabled'} aria-label="${esc(tj(p))}">${T(p)}</button>`;
    }).join('')}</span><span class="nz-mymelds">${st.melds[G.seat].map(m => meldTiles(m)).join('')}</span>`;
  }

  /* ---------- 描画 ---------- */
  let playing = null; // 自動再生のタイマー
  function headHTML() {
    const S = saved();
    const decided = stops.filter(s => !s.end);
    const done = decided.filter(s => S.ans[s.i]);
    const okN = done.filter(s => S.ans[s.i].ok).length;
    return `<div class="nz-bar"><b>${esc(G.bot)}</b><span>${esc(G.d)}・${G.place}着</span>
      <span>答えた判断 ${done.length}/${decided.length}・一致 ${okN}（${done.length ? Math.round(okN / done.length * 100) : 0}%）</span>
      <span class="sp"></span>
      <label class="nz-speed">速さ <select id="nzSpeed">${[['-1', '手動（→／スペース）'], ['900', '自動・ゆっくり'], ['500', '自動・ふつう'], ['220', '自動・速い'], ['0', '飛ばす']].map(([v, l]) => `<option value="${v}" ${String(speed) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <button class="btn sub" id="nzPrev" ${cur <= 0 && !playing ? 'disabled' : ''}>◀ 前へ</button>
      <button class="btn sub" id="nzReview">振り返り</button>
      <button class="btn sub" id="nzRestart">最初から</button></div>`;
  }
  function paint(pos, view, side) {
    const st = replay(G.events, pos);
    view.handHTML = view.handHTML || handHTML(st, G.events[pos]);
    const ev0 = G.events[pos];
    if (ev0 && ev0.type === 'reach_accepted') view.banner = `${ev0.actor === G.seat ? '自分（' + G.bot + '）' : REL[(ev0.actor - G.seat + 4) % 4]} リーチ！`;
    $('#nzBox').innerHTML = headHTML() + `<div class="nz-main"><div class="nz-wrap">${boardHTML(st, view)}</div><div class="nz-side">${side || ''}</div></div>`;
    bindBar();
    return st;
  }

  function riichiTags(st) {
    return [1, 2, 3].map(rel => (G.seat + rel) % 4).filter(a => st.riichi[a]).map(a => `<span class="rtag">${REL[(a - G.seat + 4) % 4]}リーチ中（${st.rturn[a]}巡目）</span>`).join('');
  }
  function situation(st, pos) {
    return [`${st.river[G.seat].length + 1}巡目`, `${WINDS[(G.seat - st.oya + 4) % 4]}家（${st.oya === G.seat ? '親' : '子'}）`,
      ''].filter(Boolean).map(t => `<span>${esc(t)}</span>`).join('') + riichiTags(st);
  }

  function render() {
    stopPlay();
    const stop = stops[cur];
    if (!stop) { $('#nzBox').innerHTML = headHTML() + '<p class="note">止まる場面がありません。モードを変えてください。</p>'; bindBar(); return; }
    const S = saved();
    const e = G.events[stop.i];
    const st0 = replay(G.events, stop.i);
    if (stop.end) {
      const r = st0.result; const lines = [];
      if (r) { r.list.forEach(h => { const who = REL[(h.a - G.seat + 4) % 4], from = REL[(h.t - G.seat + 4) % 4]; lines.push(`${who}（${esc(G.p[h.a])}）が${h.a === h.t ? 'ツモ' : `${from}からロン`}`); }); if (r.draw) lines.push('流局'); }
      const dl = r ? r.deltas.map((d, k) => ({ d, k })).filter(x => x.d).map(x => `${REL[(x.k - G.seat + 4) % 4]} ${x.d > 0 ? '+' : ''}${x.d.toLocaleString()}`).join('<br>') : '';
      const wh = r && r.list[0] ? `<div class="nz-win">${r.list[0].hand.slice().sort((a, b) => SORT(a) - SORT(b)).map(p => T(p, { w: 20 })).join('')}${st0.melds[r.list[0].a].map(m => '<i></i>' + m.tiles.map(p => T(p, { w: 18 })).join('')).join('')}</div>` : '';
      paint(stop.i, {}, `<div class="nz-card"><p class="verdict">${stop.last ? '対局終了' : '局の結果'}</p><p>${lines.join('<br>') || '—'}</p>${wh}<p class="note">${dl}</p>
        ${stop.last ? `<p class="note">最終：<br>${G.p.map((n, k) => `${esc(n)} ${G.scores[k].toLocaleString()}`).join('<br>')}</p><button class="btn go" id="nzEndReview">この半荘を振り返る</button>` : '<button class="btn go" id="nzNext">次の局へ ▶ <small>(Enter)</small></button>'}</div>`);
      bindNext(); const er = $('#nzEndReview'); if (er) er.addEventListener('click', () => showReview('game')); return;
    }
    const d = stop.d; const o = opts(d); const a = S.ans[stop.i];
    let q, acts, click = false, offer = null;
    if (stop.own) {
      click = !a;
      q = e.type === 'reach' ? 'リーチ宣言牌は？' : st0.riichi[G.seat] ? 'リーチ中。どうする？' : '何を切る？';
      const ro = [1, 2, 3].map(r => (G.seat + r) % 4).filter(x => st0.riichi[x]).map(x => REL[(x - G.seat + 4) % 4]);
      if (ro.length && !st0.riichi[G.seat]) q = `${ro.join('・')}がリーチ中。${q}`;
      const menzen = st0.melds[G.seat].every(m => m.t === 'ankan');
      const set = new Set([...o.keys()].filter(k => k >= 37));
      if (e.type === 'tsumo' && menzen && !st0.riichi[G.seat] && d[5] === 0 && st0.scores[G.seat] >= 1000) set.add(37);
      acts = [...set].sort((x, y) => x - y);
    } else if (e.type === 'dahai' || e.type === 'kakan') {
      offer = { p: e.pai, from: (e.actor - G.seat + 4) % 4, kakan: e.type === 'kakan' };
      q = `${REL[offer.from]}の ${tj(offer.p)} をどうする？`;
      const set = new Set([...o.keys()]); set.add(45);
      acts = [...set].sort((x, y) => (x === 45) - (y === 45) || x - y);
    } else { q = 'どうする？'; acts = [...o.keys()].filter(k => k >= 37); }
    const ctx = { offer };
    const view = {
      handHTML: handHTML(st0, e, { click, sel: a ? a.k : null, best: a ? d[1] : null }),
      askHTML: `<p class="nz-q">${esc(q)}</p><div class="nz-acts">${acts.map(k => `<button class="btn ${k === 45 ? 'sub' : ''}" data-k="${k}" ${a ? 'disabled' : ''}>${esc(label(k, ctx))}</button>`).join('')}</div>`
    };
    let side = `<div class="nz-card"><p class="nz-tags">${situation(st0)}</p><p class="note">${stop.own ? '盤面の手牌を押して切る牌を選びます。リーチなどはボタンで選びます。' : '鳴くか見送るかをボタンで選びます。'}</p></div>`;
    if (a) side = resHTML(stop, a, ctx);
    paint(stop.i, view, side);
    if (a) fillMiai(stop, a, ctx); else miaiFor(stop.i);
    $('#nzBox').querySelectorAll('.nz-board [data-k]').forEach(b => b.addEventListener('click', () => { if (!saved().ans[stop.i]) pick(+b.dataset.k); }));
    if (a) bindNext();
  }

  function resHTML(stop, a, ctx) {
    const d = stop.d; const o = opts(d); const real = d[1];
    const rows = [...o.entries()].filter(([, p]) => p !== null).sort((x, y) => y[1] - x[1]);
    const youIn = rows.some(([k]) => norm(k) === norm(a.k));
    const row = (k, p, you) => `<div class="nz-cand ${you && !a.ok ? 'you' : ''}"><span class="lab">${labHTML(k, ctx)}${norm(k) === norm(real) ? '<b class="ai">AI</b>' : ''}${you ? '<b class="me">あなた</b>' : ''}</span><span class="pct">${p == null ? '≒0' : p.toFixed(1)}%</span><span class="bar"><i style="width:${Math.round(p || 0)}%"></i></span></div>`;
    return `<div class="nz-card"><p class="verdict ${a.ok ? 'ok' : 'ng'}">${a.ok ? `${esc(G.bot)}と同じ！` : `${esc(G.bot)}は<br>「${esc(label(real, ctx))}」`}</p>
      ${a.ok ? '' : `<p class="note" style="margin:0 0 4px">あなた：${esc(label(a.k, ctx))}</p>`}
      <p class="note" style="margin:4px 0 2px">Miai ${window.Miai ? Miai.bot : ''}（${window.Miai ? Miai.BOTS[Miai.bot] : ''}）がそれぞれを選ぶ確率</p>
      <div id="nzMiai" data-i="${stop.i}" data-b="${window.Miai ? Miai.bot : ''}">${window.Miai && mdone.get(mkey(stop.i)) ? miaiRows(mdone.get(mkey(stop.i)), real, a, ctx) : `<p class="note nz-wait">Miai が計算中…<span class="nz-mst"></span></p>`}</div>
      <button class="btn go" id="nzNext">次へ ▶ <small>(Enter)</small></button></div>`;
  }

  function pick(k) {
    const stop = stops[cur]; const ok = norm(k) === norm(stop.d[1]);
    save(s => { s.ans[stop.i] = { k, ok }; });
    render();
  }

  /* ---------- 再生：次の止まる場面まで、1打ずつ進める（手動は →／スペース、自動は一定間隔） ---------- */
  let speed = -1; // -1 は手動
  let step = null; // {frames, k, go}
  const VISIBLE = new Set(['dahai', 'chi', 'pon', 'daiminkan', 'ankan', 'kakan', 'reach_accepted', 'start_kyoku']);
  function stopPlay() { if (playing) { clearTimeout(playing); playing = null; } step = null; }
  function showFrame() {
    const f = step.frames[step.k];
    const manual = speed < 0;
    const rt = riichiTags(replay(G.events, f));
    paint(f, {}, `<div class="nz-card">${rt ? `<p class="nz-tags">${rt}</p>` : ''}<p class="note">${manual ? '<b>→</b> キーか <b>スペース</b> で1打進みます（<b>←</b> で1打戻る）。スマホは卓の空いているところをタップでも進みます。' : '再生中…'}</p>
      <p class="note">次の判断まで あと${step.frames.length - step.k}打</p>
      ${manual ? '<button class="btn go" id="nzStep">1打進む ▶</button>' : ''}<button class="btn sub" id="nzSkip">次の判断まで飛ばす ⏭</button></div>`);
    const sk = $('#nzSkip'); if (sk) sk.addEventListener('click', () => { const g = step.go; stopPlay(); g(); });
    const st = $('#nzStep'); if (st) st.addEventListener('click', () => advance());
  }
  function advance() {
    if (!step) return;
    step.k++;
    if (step.k >= step.frames.length) { const g = step.go; stopPlay(); g(); return; }
    showFrame();
    if (speed > 0) playing = setTimeout(advance, G.events[step.frames[step.k]].type === 'start_kyoku' ? speed * 2 : speed);
  }
  function back() { if (step && step.k > 0) { step.k--; showFrame(); } }
  function playTo(n) {
    stopPlay();
    if (n >= stops.length) return;
    const from = stops[cur] ? stops[cur].i + 1 : 0, to = stops[n].i;
    const go = () => { cur = n; save(s => { s.pos = stops[cur].i; }); render(); };
    const frames = [];
    for (let p = from; p < to; p++) if (VISIBLE.has(G.events[p].type)) frames.push(p);
    if (!speed || !frames.length) { go(); return; }
    step = { frames, k: 0, go };
    showFrame();
    if (speed > 0) playing = setTimeout(advance, speed);
  }

  /* キー操作：Enter で「次へ」、→／スペースで1打進む、← で1打戻る */
  document.addEventListener('keydown', ev => {
    const panel = document.getElementById('p6');
    if (!panel || !panel.classList.contains('on') || !G) return;
    const tag = (ev.target.tagName || '').toLowerCase();
    if (tag === 'select' || tag === 'input' || tag === 'textarea' || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const next = $('#nzNext');
    if (ev.key === 'Enter') { if (next) { ev.preventDefault(); next.click(); } return; }
    if (ev.key === 'ArrowRight' || ev.key === ' ') {
      if (step) { ev.preventDefault(); stopPlayTimerOnly(); advance(); }
      else if (next) { ev.preventDefault(); next.click(); }
      else if (ev.key === ' ') ev.preventDefault();
      return;
    }
    if (ev.key === 'ArrowLeft' && step) { ev.preventDefault(); stopPlayTimerOnly(); back(); }
  });
  /* スマホ向け：卓の空いているところをタップすると、スペースキーと同じ動き（1打進む／次へ） */
  document.addEventListener('click', ev => {
    const board = ev.target.closest && ev.target.closest('#nzBox .nz-board');
    if (!board || !G) return;
    if (ev.target.closest('button, a, select, input, [data-k]')) return;
    if (window.getSelection && String(window.getSelection())) return;
    const next = $('#nzNext');
    if (step) { stopPlayTimerOnly(); advance(); }
    else if (next) next.click();
  });
  function stopPlayTimerOnly() { if (playing) { clearTimeout(playing); playing = null; } }

  function bindNext() { const nb = $('#nzNext'); if (nb) { nb.addEventListener('click', () => playTo(cur + 1)); nb.focus({ preventScroll: true }); nb.title = 'Enter キーでも進みます'; } }
  function bindBar() {
    const rv = $('#nzReview'); if (rv) rv.addEventListener('click', () => showReview('game'));
    const p = $('#nzPrev'); if (p) p.addEventListener('click', () => { stopPlay(); cur = Math.max(0, cur - 1); save(s => { s.pos = stops[cur].i; }); render(); });
    const r = $('#nzRestart'); if (r) r.addEventListener('click', () => { stopPlay(); if (!confirmReset()) return; store.set(saveKey(), { ans: {}, pos: 0 }); cur = 0; renderList(); render(); });
    const sp = $('#nzSpeed'); if (sp) sp.addEventListener('change', () => { speed = +sp.value; store.set('nzspeed', speed); sp.blur(); if (step) { stopPlayTimerOnly(); showFrame(); if (speed > 0) playing = setTimeout(advance, speed); else if (speed === 0) { const g = step.go; stopPlay(); g(); } } });
  }
  const confirmReset = () => { const s = saved(); return !Object.keys(s.ans).length || window.confirm('この半荘の答えを消して、最初からやり直しますか？'); };


  /* ---------- 振り返り：AIと違う手を選んだ場面 ---------- */
  function infoOf(g, i, d) {
    const st = replay(g.events, i);
    const e = g.events[i];
    const own = e.actor === g.seat && ['tsumo', 'chi', 'pon', 'reach'].includes(e.type);
    const o = opts(d);
    let kind;
    if (!own) kind = '鳴き判断';
    else if (o.has(43) || d[1] === 43) kind = '和了判断';
    else if (o.has(37) || d[1] === 37) kind = 'リーチ判断';
    else kind = '打牌';
    const sh = d[5];
    const shb = sh <= 0 ? '聴牌' : sh === 1 ? '1向聴' : '2向聴以上';
    const turn = st.river[g.seat].length + 1;
    const rOthers = [1, 2, 3].map(r => (g.seat + r) % 4).filter(a => st.riichi[a]);
    const offer = !own && (e.type === 'dahai' || e.type === 'kakan') ? { p: e.pai, from: (e.actor - g.seat + 4) % 4 } : null;
    return { st, e, own, kind, shb, turn, rOthers, offer, bakaze: st.bakaze, kyoku: st.kyoku, oya: st.oya === g.seat, d };
  }
  const cats = [
    ['打牌（2向聴以上）', x => x.kind === '打牌' && x.shb === '2向聴以上'],
    ['打牌（1向聴）', x => x.kind === '打牌' && x.shb === '1向聴'],
    ['打牌（聴牌）', x => x.kind === '打牌' && x.shb === '聴牌'],
    ['他家リーチ中の打牌', x => x.own && x.rOthers.length > 0 && x.kind !== '和了判断'],
    ['リーチ判断', x => x.kind === 'リーチ判断'],
    ['鳴き判断', x => x.kind === '鳴き判断'],
    ['和了判断', x => x.kind === '和了判断'],
    ['序盤（1〜6巡）', x => x.turn <= 6],
    ['中盤（7〜12巡）', x => x.turn >= 7 && x.turn <= 12],
    ['終盤（13巡〜）', x => x.turn >= 13],
    ['東場', x => x.bakaze === 'E'],
    ['南場', x => x.bakaze !== 'E'],
    ['親のとき', x => x.oya]];

  async function collect(games) {
    const items = [];
    for (const gi of games) {
      const s = store.get('nz:' + gi.id, { ans: {} });
      const keys = Object.keys(s.ans);
      if (!keys.length) continue;
      if (!cache[gi.id]) cache[gi.id] = await (await fetch(gi.file)).json();
      const g = cache[gi.id];
      const dm = new Map(g.decisions.map(d => [d[0], d]));
      for (const k of keys) {
        const i = +k, d = dm.get(i);
        if (!d) continue;
        const x = infoOf(g, i, d);
        x.a = s.ans[k]; x.g = g; x.i = i;
        items.push(x);
      }
    }
    return items;
  }

  function trendLines(items) {
    const L = [];
    const r = items.filter(x => x.kind === 'リーチ判断' && !x.a.ok);
    const aiR = r.filter(x => x.d[1] === 37).length, meR = r.filter(x => x.a.k === 37).length;
    if (aiR || meR) L.push(`リーチ判断のズレ ${r.length}回：AIはリーチ・あなたはしない ${aiR}回／あなたはリーチ・AIはしない ${meR}回`);
    const c = items.filter(x => x.kind === '鳴き判断' && !x.a.ok);
    const aiC = c.filter(x => x.d[1] !== 45 && x.a.k === 45).length, meC = c.filter(x => x.d[1] === 45 && x.a.k !== 45).length;
    if (aiC || meC) L.push(`鳴き判断のズレ ${c.length}回：AIは鳴く・あなたは見送り ${aiC}回／あなたは鳴く・AIは見送り ${meC}回`);
    const p = items.filter(x => x.own && x.rOthers.length && x.kind === '打牌' && !x.a.ok);
    if (p.length) {
      const safeK = x => x.rOthers.every(a => x.st.river[a].some(t => norm(tileIdx(t.p)) === norm(x.a.k)) || false);
      const aiSafe = x => x.rOthers.every(a => x.st.river[a].some(t => norm(tileIdx(t.p)) === norm(x.d[1])));
      const mePush = p.filter(x => !safeK(x) && aiSafe(x)).length, aiPush = p.filter(x => safeK(x) && !aiSafe(x)).length;
      L.push(`他家リーチ中の打牌のズレ ${p.length}回：AIは現物・あなたは現物以外 ${mePush}回／あなたは現物・AIは現物以外 ${aiPush}回（現物はリーチ者の捨て牌で判定）`);
    }
    const hon = items.filter(x => x.kind === '打牌' && !x.a.ok && x.turn <= 6);
    const meHon = hon.filter(x => x.a.k >= 27 && x.a.k < 34 && !(x.d[1] >= 27 && x.d[1] < 34)).length;
    const aiHon = hon.filter(x => x.d[1] >= 27 && x.d[1] < 34 && !(x.a.k >= 27 && x.a.k < 34)).length;
    if (meHon || aiHon) L.push(`序盤の打牌のズレ ${hon.length}回：あなたが字牌・AIは数牌 ${meHon}回／AIが字牌・あなたは数牌 ${aiHon}回`);
    return L;
  }

  async function showReview(scope) {
    stopPlay();
    const box = $('#nzBox');
    box.innerHTML = '<p class="note">集計しています…</p>';
    const games = scope === 'all' ? IX.games : IX.games.filter(x => x.id === G.id);
    const items = await collect(games);
    if (!items.length) { box.innerHTML = '<p class="note">まだ答えた場面がありません。</p>' + backBtn(); bindBack(); return; }
    const miss = items.filter(x => !x.a.ok);
    const rows = cats.map(([n, f]) => { const xs = items.filter(f); const ok = xs.filter(x => x.a.ok).length; return { n, all: xs.length, ok, miss: xs.length - ok, rate: xs.length ? ok / xs.length : null }; }).filter(r => r.all);
    const worst = rows.filter(r => r.all >= 5).sort((a, b) => a.rate - b.rate).slice(0, 3).map(r => r.n);
    const title = scope === 'all' ? `全対局の振り返り（${new Set(items.map(x => x.g.id)).size}半荘）` : `この半荘の振り返り（${esc(G.bot)} ${esc(G.d)}・${G.place}着）`;
    const okAll = items.length - miss.length;
    box.innerHTML = `<div class="nz-review">
      <div class="nz-bar"><b>${title}</b><span>答えた判断 ${items.length}・一致 ${okAll}（${Math.round(okAll / items.length * 100)}%）</span><span class="sp"></span>${backBtn()}</div>
      ${worst.length ? `<p class="nz-worst">ズレが多い場面：<b>${worst.map(esc).join('・')}</b></p>` : ''}
      <div class="nz-rv-grid"><div class="nz-card"><p class="verdict">場面別の一致率</p>
        <table class="nz-rt"><thead><tr><th>場面</th><th>答えた</th><th>一致率</th><th>ズレ</th></tr></thead><tbody>
        ${rows.map(r => `<tr class="${worst.includes(r.n) ? 'bad' : ''}"><td>${esc(r.n)}</td><td>${r.all}</td><td><span class="nz-rbar"><i style="width:${Math.round(r.rate * 100)}%"></i></span>${Math.round(r.rate * 100)}%</td><td>${r.miss}</td></tr>`).join('')}
        </tbody></table></div>
      <div class="nz-card"><p class="verdict">ズレ方の傾向</p>${trendLines(items).map(l => `<p>${esc(l)}</p>`).join('') || '<p class="note">目立つ傾向はまだありません。</p>'}
        <p class="note">答えた場面が増えるほど、傾向ははっきりします。</p></div></div>
      <div class="nz-card"><p class="verdict">AIと違う手を選んだ場面（${miss.length}）</p>
        <div class="nz-filter">${['すべて', ...rows.filter(r => r.miss).map(r => r.n)].map((n, k) => `<button class="chip" data-f="${esc(n)}" aria-pressed="${k === 0}">${esc(n)}</button>`).join('')}</div>
        <ul class="nz-miss">${miss.map((x, k) => missRow(x, k)).join('')}</ul></div></div>`;
    bindBack();
    box.querySelectorAll('.nz-filter .chip').forEach(b => b.addEventListener('click', () => {
      box.querySelectorAll('.nz-filter .chip').forEach(c => c.setAttribute('aria-pressed', c === b));
      const f = b.dataset.f, fn = (cats.find(c => c[0] === f) || [null, () => true])[1];
      box.querySelectorAll('.nz-miss li').forEach((li, k) => { li.style.display = f === 'すべて' || fn(miss[k]) ? '' : 'none'; });
    }));
    box.querySelectorAll('.nz-miss [data-go]').forEach(b => b.addEventListener('click', async () => {
      const x = miss[+b.dataset.go];
      if (!G || G.id !== x.g.id) await open(x.g.id, true);
      const k = stops.findIndex(s => s.i === x.i);
      if (k < 0) { mode = 'all'; store.set('nzmode', 'all'); $('#nzMode').value = 'all'; stops = buildStops(); }
      cur = stops.findIndex(s => s.i === x.i); render();
      $('#nzBox').scrollIntoView({ block: 'start', behavior: 'smooth' });
    }));
  }
  function missRow(x, k) {
    const g = x.g;
    const ctx = { offer: x.offer };
    const ev = g.events[x.i];
    const { hand, tsumo } = (() => { const me = g.seat; let h = x.st.hands[me].slice(), t = null; if (ev.type === 'tsumo' && ev.actor === me) { const j = h.lastIndexOf(ev.pai); if (j >= 0) { h.splice(j, 1); t = ev.pai; } } h.sort((a, b) => SORT(a) - SORT(b)); return { hand: h, tsumo: t }; })();
    const tags = [`${WJ[x.bakaze]}${x.kyoku}局`, `${x.turn}巡目`, x.oya ? '親' : '子', x.kind === '打牌' ? x.shb : x.kind,
      ...x.rOthers.map(a => `${REL[(a - g.seat + 4) % 4]}リーチ中`)];
    const pr = opts(x.d);
    const mm = x.a.m;
    const pAI = mm ? mm.ai : pr.get(x.d[1]), pMeV = mm ? mm.me : ((([...pr.entries()].find(([kk]) => norm(kk) === norm(x.a.k))) || [])[1]);
    const who = mm ? `Miai ${mm.b}` : 'Mortal';
    return `<li><div class="nz-mtags">${G && IX.games.length > 1 ? `<b>${esc(g.bot)} ${esc(g.d)}</b>` : ''}${tags.map(t => `<span class="${/リーチ中/.test(t) ? 'rtag' : ''}">${esc(t)}</span>`).join('')}</div>
      <div class="nz-mhand">${hand.map(p => T(p, { w: 22 })).join('')}${tsumo ? '<i></i>' + T(tsumo, { w: 22 }) : ''}${x.offer ? `<span class="nz-moff">${esc(REL[x.offer.from])}の打牌 ${T(x.offer.p, { w: 22 })}</span>` : ''}</div>
      <div class="nz-mcmp"><span class="nz-ai">AI：${labHTML(x.d[1], ctx)}${pAI != null ? `<small>${who} ${pAI.toFixed(0)}%</small>` : ''}</span><span class="nz-me">あなた：${labHTML(x.a.k, ctx)}${pMeV != null ? `<small>${who} ${pMeV.toFixed(0)}%</small>` : ''}</span>
      <button class="btn sub" data-go="${k}">盤面で見る</button></div></li>`;
  }
  const backBtn = () => G ? '<button class="btn sub" id="nzBack">盤面に戻る</button>' : '';
  function bindBack() { const b = $('#nzBack'); if (b) b.addEventListener('click', () => render()); }

  async function open(id, noplay) {
    stopPlay();
    const g = IX.games.find(x => x.id === id);
    $('#nzBox').innerHTML = '<p class="note">牌譜を読み込んでいます…</p>';
    if (!cache[id]) cache[id] = await (await fetch(g.file)).json();
    G = cache[id];
    stops = buildStops();
    const p = saved().pos || 0;
    let k = stops.findIndex(s => s.i >= p); if (k < 0) k = 0;
    renderList();
    if (noplay) { cur = k; return; }
    if (k === 0 && !Object.keys(saved().ans).length) { cur = -1; playTo(0); } else { cur = k; render(); }
    $('#nzBox').scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function renderList() {
    const ul = $('#nzGames');
    ul.innerHTML = IX.games.map(g => {
      const s = store.get('nz:' + g.id, { ans: {} });
      const n = Object.keys(s.ans).length; const ok = Object.values(s.ans).filter(x => x.ok).length;
      return `<li><button class="nz-g ${G && G.id === g.id ? 'on' : ''}" data-id="${esc(g.id)}"><b>${esc(g.bot)}</b><span>${esc(g.d)}・${g.place}着（${g.scores[g.seat].toLocaleString()}点）</span>
        <span class="mute">${g.p.map((x, k) => k === g.seat ? `<u>${esc(x)}</u>` : esc(x)).join(' / ')}</span>
        <span class="mute">${n ? `答えた判断 ${n}・一致 ${Math.round(ok / n * 100)}%` : `判断 ${g.n}回・未着手`}</span></button></li>`;
    }).join('');
    ul.querySelectorAll('.nz-g').forEach(b => b.addEventListener('click', () => open(b.dataset.id)));
    let ra = document.getElementById('nzReviewAll');
    if (!ra) { ra = document.createElement('button'); ra.id = 'nzReviewAll'; ra.className = 'btn sub'; ra.textContent = '全対局の振り返り（AIと違う手を選んだ場面）'; ul.after(ra); ra.addEventListener('click', () => showReview('all')); }
  }

  let loaded = false;
  async function nzOpen() {
    if (loaded) return; loaded = true;
    try { IX = await (await fetch('data/trace/index.json')).json(); IX.games = IX.games.filter(g => g.bot !== 'Laoda'); } catch (e) { $('#nzGames').innerHTML = '<li class="note">対局データを読み込めませんでした。</li>'; return; }
    mode = store.get('nzmode', 'all'); $('#nzMode').value = mode;
    speed = store.get('nzspeed', -1);
    renderList();
  }
  /* ⑤ など他の画面から、同じ盤面を描くための入口。席は 0=自分 1=下家 2=対面 3=上家 */
  window.NZBoard = function (m) {
    const keep = G;
    G = { seat: 0, p: m.seats.map(x => x.name || ''), bot: '' };
    const st = {
      bakaze: m.bakaze, kyoku: m.kyoku, honba: m.honba || 0, kyotaku: m.kyotaku || 0, left: m.left, dora: m.dora,
      oya: m.seats.findIndex(x => x.oya), scores: m.seats.map(x => x.score), river: m.seats.map(x => x.river),
      melds: m.seats.map(x => x.melds), hands: m.seats.map(x => Array.from({ length: x.hand || 0 }, () => 'back')),
      riichi: m.seats.map(x => !!x.riichi), rturn: m.seats.map(x => x.rturn || 0),
      last: m.lastRel != null ? { t: 'dahai', a: m.lastRel } : null
    };
    if (st.oya < 0) st.oya = 0;
    try { return boardHTML(st, { handHTML: m.handHTML || '', askHTML: m.askHTML || '', banner: m.banner || '' }); } finally { G = keep; }
  };
  window.NZTiles = { T, tj, SORT, meldTiles };
  window.addEventListener('miaibot', () => { if (G && document.getElementById('nzMiai')) render(); });
  window.nzOpen = nzOpen;
  window.nzSetMode = m => { mode = m; store.set('nzmode', m); if (G) { const i = stops[cur] ? stops[cur].i : 0; stops = buildStops(); let k = stops.findIndex(s => s.i >= i); cur = k < 0 ? 0 : k; render(); } };
})();
