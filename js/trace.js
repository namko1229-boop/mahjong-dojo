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
            riichi: [false, false, false, false], pend: -1, left: 70, last: null, result: null, start: i };
          break;
        case 'tsumo': st.hands[e.actor].push(e.pai); st.left--; st.last = { a: e.actor, p: e.pai, t: 'tsumo' }; break;
        case 'dahai': { const a = e.actor; take(st.hands[a], e.pai);
          st.river[a].push({ p: e.pai, tg: !!e.tsumogiri, r: st.pend === a }); if (st.pend === a) st.pend = -1; st.last = { a, p: e.pai, t: 'dahai' }; break; }
        case 'reach': st.pend = e.actor; break;
        case 'reach_accepted': st.riichi[e.actor] = true; st.scores[e.actor] -= 1000; st.kyotaku++; break;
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
      <div class="nz-score${st.oya === abs ? ' oya' : ''}"><b>${wind}</b> ${st.scores[abs].toLocaleString()}${st.riichi[abs] ? ' <i class="nz-stick"></i>' : ''}</div>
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
      <button class="btn sub" id="nzRestart">最初から</button></div>`;
  }
  function paint(pos, view, side) {
    const st = replay(G.events, pos);
    view.handHTML = view.handHTML || handHTML(st, G.events[pos]);
    $('#nzBox').innerHTML = headHTML() + `<div class="nz-main"><div class="nz-wrap">${boardHTML(st, view)}</div><div class="nz-side">${side || ''}</div></div>`;
    bindBar();
    return st;
  }

  function situation(st, pos) {
    return [`${st.river[G.seat].length + 1}巡目`, `${WINDS[(G.seat - st.oya + 4) % 4]}家（${st.oya === G.seat ? '親' : '子'}）`,
      st.riichi.some((r, k) => r && k !== G.seat) ? '他家リーチあり' : ''].filter(Boolean).map(t => `<span>${esc(t)}</span>`).join('');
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
        ${stop.last ? `<p class="note">最終：<br>${G.p.map((n, k) => `${esc(n)} ${G.scores[k].toLocaleString()}`).join('<br>')}</p>` : '<button class="btn go" id="nzNext">次の局へ ▶ <small>(Enter)</small></button>'}</div>`);
      bindNext(); return;
    }
    const d = stop.d; const o = opts(d); const a = S.ans[stop.i];
    let q, acts, click = false, offer = null;
    if (stop.own) {
      click = !a;
      q = e.type === 'reach' ? 'リーチ宣言牌は？' : st0.riichi[G.seat] ? 'リーチ中。どうする？' : '何を切る？';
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
      <p class="note" style="margin:4px 0 2px">参考：Mortal-S42 の確率</p>
      ${rows.map(([k, p]) => row(k, p, norm(k) === norm(a.k))).join('')}${youIn ? '' : row(a.k, null, true)}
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
    paint(f, {}, `<div class="nz-card"><p class="note">${manual ? '<b>→</b> キーか <b>スペース</b> で1打進みます（<b>←</b> で1打戻る）。' : '再生中…'}</p>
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
  function stopPlayTimerOnly() { if (playing) { clearTimeout(playing); playing = null; } }

  function bindNext() { const nb = $('#nzNext'); if (nb) { nb.addEventListener('click', () => playTo(cur + 1)); nb.focus({ preventScroll: true }); nb.title = 'Enter キーでも進みます'; } }
  function bindBar() {
    const p = $('#nzPrev'); if (p) p.addEventListener('click', () => { stopPlay(); cur = Math.max(0, cur - 1); save(s => { s.pos = stops[cur].i; }); render(); });
    const r = $('#nzRestart'); if (r) r.addEventListener('click', () => { stopPlay(); if (!confirmReset()) return; store.set(saveKey(), { ans: {}, pos: 0 }); cur = 0; renderList(); render(); });
    const sp = $('#nzSpeed'); if (sp) sp.addEventListener('change', () => { speed = +sp.value; store.set('nzspeed', speed); sp.blur(); if (step) { stopPlayTimerOnly(); showFrame(); if (speed > 0) playing = setTimeout(advance, speed); else if (speed === 0) { const g = step.go; stopPlay(); g(); } } });
  }
  const confirmReset = () => { const s = saved(); return !Object.keys(s.ans).length || window.confirm('この半荘の答えを消して、最初からやり直しますか？'); };

  async function open(id) {
    stopPlay();
    const g = IX.games.find(x => x.id === id);
    $('#nzBox').innerHTML = '<p class="note">牌譜を読み込んでいます…</p>';
    if (!cache[id]) cache[id] = await (await fetch(g.file)).json();
    G = cache[id];
    stops = buildStops();
    const p = saved().pos || 0;
    let k = stops.findIndex(s => s.i >= p); if (k < 0) k = 0;
    renderList();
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
  }

  let loaded = false;
  async function nzOpen() {
    if (loaded) return; loaded = true;
    try { IX = await (await fetch('data/trace/index.json')).json(); } catch (e) { $('#nzGames').innerHTML = '<li class="note">対局データを読み込めませんでした。</li>'; return; }
    mode = store.get('nzmode', 'all'); $('#nzMode').value = mode;
    speed = store.get('nzspeed', -1);
    renderList();
  }
  window.nzOpen = nzOpen;
  window.nzSetMode = m => { mode = m; store.set('nzmode', m); if (G) { const i = stops[cur] ? stops[cur].i : 0; stops = buildStops(); let k = stops.findIndex(s => s.i >= i); cur = k < 0 ? 0 : k; render(); } };
})();
