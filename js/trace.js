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
  function seatLayer(st, abs, rel, isSelf, sc) {
    const rot = [0, -90, 180, 90][rel];
    const rv = st.river[abs];
    const rows = []; for (let k = 0; k < rv.length; k += 6) rows.push(rv.slice(k, k + 6));
    if (rows.length > 3) { rows[2] = rows.slice(2).flat(); rows.length = 3; }
    const lastDahai = st.last && st.last.t === 'dahai' && st.last.a === abs ? rv.length - 1 : -1;
    let n = 0;
    const river = rows.map(r => `<div class="nz-row">${r.map(x => { const me = n++; return `<span class="nz-t${x.r ? ' rr' : ''}${x.called ? ' called' : ''}${x.tg ? ' tg' : ''}${me === lastDahai ? ' last' : ''}">${T(x.p, { rot: x.r })}</span>`; }).join('')}</div>`).join('');
    const ms = st.melds[abs];
    const meldHTML = ms.map(m => {
      const tiles = m.tiles.slice(); let side = -1;
      if (m.t !== 'ankan') { side = m.from === 3 ? 0 : m.from === 2 ? 1 : tiles.length - 1; const called = tiles.shift(); tiles.splice(side, 0, called); }
      return `<span class="nz-meld">${tiles.map((p, i) => `<span class="nz-t${i === side ? ' rr' : ''}">${T(m.t === 'ankan' && (i === 0 || i === 3) ? 'back' : p, { rot: i === side })}</span>`).join('')}</span>`;
    }).join('');
    const wind = WINDS[(abs - st.oya + 4) % 4];
    const name = G.p[abs];
    const edge = isSelf ? '' : `<div class="nz-edge"><span class="nz-backs">${st.hands[abs].map(() => `<span class="nz-t">${T('back')}</span>`).join('')}</span><span class="nz-melds">${meldHTML}</span></div>`;
    return `<div class="nz-layer" style="transform:rotate(${rot}deg)">
      <div class="nz-score${st.oya === abs ? ' oya' : ''}"><b>${wind}</b> ${st.scores[abs].toLocaleString()}${st.riichi[abs] ? ' <i class="nz-stick"></i>' : ''}</div>
      <div class="nz-name">${esc(isSelf ? name + '（なぞる席）' : name)}</div>
      <div class="nz-river">${river}</div>${edge}</div>`;
  }
  function board(st, sc) {
    const me = G.seat;
    const layers = [0, 1, 2, 3].map(rel => seatLayer(st, (me + rel) % 4, rel, rel === 0, sc)).join('');
    const label = `${WJ[st.bakaze]}${st.kyoku}局`;
    return `<div class="nz-board">${layers}
      <div class="nz-center"><div class="nz-kyoku">${label}</div><div class="nz-sub">${st.honba}本場・供託${st.kyotaku}</div>
        <div class="nz-sub">残り ${st.left}</div><div class="nz-dora">${st.dora.map(p => `<span class="nz-t">${T(p)}</span>`).join('')}${Array.from({ length: Math.max(0, 5 - st.dora.length) }, () => `<span class="nz-t">${T('back')}</span>`).join('')}</div></div>
    </div>`;
  }

  /* ---------- 画面 ---------- */
  function scene(stop) {
    const e = G.events[stop.i];
    const st = replay(G.events, stop.i);
    const me = G.seat;
    let hand = st.hands[me].slice(), tsumo = null, offer = null;
    if (!stop.end) {
      if (e.type === 'tsumo' && e.actor === me) { const k = hand.lastIndexOf(e.pai); hand.splice(k, 1); tsumo = e.pai; }
      if (e.type === 'dahai' && e.actor !== me) offer = { p: e.pai, from: (e.actor - me + 4) % 4 };
      if (e.type === 'kakan' && e.actor !== me) offer = { p: e.pai, from: (e.actor - me + 4) % 4, kakan: true };
    }
    hand.sort((a, b) => SORT(a) - SORT(b));
    return { st, e, hand, tsumo, offer };
  }

  function render() {
    const box = $('#nzBox');
    if (!G) { box.innerHTML = ''; return; }
    const stop = stops[cur];
    const S = saved();
    const decided = stops.filter(s => !s.end);
    const done = decided.filter(s => S.ans[s.i]);
    const okN = done.filter(s => S.ans[s.i].ok).length;
    const head = `<div class="nz-bar"><b>${esc(G.bot)}</b><span>${esc(G.d)}・${G.place}着</span>
      <span>答えた判断 ${done.length}/${decided.length}・AIと一致 ${okN}（${done.length ? Math.round(okN / done.length * 100) : 0}%）</span>
      <span class="sp"></span><button class="btn sub" id="nzPrev" ${cur <= 0 ? 'disabled' : ''}>◀ 前へ</button>
      <button class="btn sub" id="nzRestart">最初から</button></div>`;
    if (!stop) { box.innerHTML = head + '<p class="note">止まる場面がありません。モードを変えてください。</p>'; bindBar(); return; }
    const sc = scene(stop);
    const { st, hand, tsumo, offer } = sc;
    let q = '', handBtns = false, acts = [];
    if (stop.end) {
      const r = st.result;
      const lines = [];
      if (r) {
        r.list.forEach(h => {
          const who = REL[(h.a - G.seat + 4) % 4], from = REL[(h.t - G.seat + 4) % 4];
          lines.push(`${who}（${esc(G.p[h.a])}）が${h.a === h.t ? 'ツモ' : `${from}からロン`}`);
        });
        if (r.draw) lines.push('流局');
      }
      const dl = r ? r.deltas.map((d, k) => ({ d, k })).filter(x => x.d).map(x => `${REL[(x.k - G.seat + 4) % 4]} ${x.d > 0 ? '+' : ''}${x.d.toLocaleString()}`).join('・') : '';
      const winHand = r && r.list[0] ? `<div class="rv-hand" style="margin-top:6px">${r.list[0].hand.slice().sort((a, b) => SORT(a) - SORT(b)).map(p => T(p, { w: 30 })).join('')}${st.melds[r.list[0].a].map(m => `<span class="gap"></span>${m.tiles.map(p => T(p, { w: 26 })).join('')}`).join('')}</div>` : '';
      box.innerHTML = head + `<div class="nz-wrap">${board(st, sc)}</div>
        <div class="rv-res"><p class="verdict">${stop.last ? '対局終了' : '局の結果'}</p><p style="margin:2px 0">${lines.join('、') || '—'}</p>
        <p class="note" style="margin:2px 0">${esc(dl)}</p>${winHand}
        ${stop.last ? `<p style="margin:6px 0 0">最終：${G.p.map((n, k) => `${esc(n)} ${G.scores[k].toLocaleString()}`).join('・')}</p>` : ''}
        <div class="row" style="margin-top:8px">${stop.last ? '' : '<button class="btn go" id="nzNext">次の局へ</button>'}</div></div>`;
      bindBar(); const nb = $('#nzNext'); if (nb) nb.addEventListener('click', () => go(cur + 1));
      return;
    }
    const d = stop.d; const o = opts(d);
    const a = S.ans[stop.i];
    if (stop.own) {
      handBtns = true;
      q = sc.e.type === 'reach' ? 'リーチを宣言しました。宣言牌は？' : st.riichi[G.seat] ? 'リーチ中です。どうする？' : '何を切る？（ボタンの行動もある）';
      const menzen = st.melds[G.seat].every(m => m.t === 'ankan');
      const set = new Set([...o.keys()].filter(k => k >= 37));
      if (sc.e.type === 'tsumo' && menzen && !st.riichi[G.seat] && d[5] === 0 && st.scores[G.seat] >= 1000) set.add(37);
      acts = [...set].sort((x, y) => x - y);
      if (st.riichi[G.seat]) handBtns = true;
    } else if (offer) {
      q = `${REL[offer.from]}が ${tj(offer.p)} を${offer.kakan ? '加槓' : '切り'}ました。どうする？`;
      const set = new Set([...o.keys()]); set.add(45);
      acts = [...set].sort((x, y) => (x === 45) - (y === 45) || x - y);
    } else {
      q = 'どうする？'; acts = [...o.keys()].filter(k => k >= 37);
    }
    const tiles = tsumo ? [...hand, tsumo] : hand;
    const realK = d[1];
    const handHTML = tiles.map((p, i) => {
      const k = tileIdx(p); const isT = tsumo && i === tiles.length - 1;
      const cls = [a && norm(a.k) === norm(k) && a.k < 37 ? 'sel' : '', a && norm(realK) === norm(k) ? 'best' : ''].join(' ');
      return `${isT ? '<span class="gap"></span>' : ''}<button data-k="${k}" class="${cls}" ${a || !handBtns ? 'disabled' : ''} aria-label="${esc(tj(p))}">${T(p, { w: 44 })}</button>`;
    }).join('') + st.melds[G.seat].map(m => `<span class="gap"></span><span class="rv-meld">${m.tiles.map((p, i) => T(m.t === 'ankan' && (i === 0 || i === 3) ? 'back' : p, { w: 32, rot: m.t !== 'ankan' && i === 0 })).join('')}</span>`).join('');
    box.innerHTML = head + `<div class="nz-wrap">${board(st, sc)}</div>
      <div class="rv-me nz-me"><p class="rv-q">${esc(q)}</p>
        ${offer ? `<div class="nz-offer">${T(offer.p, { w: 40 })}<span>${esc(REL[offer.from])}の${offer.kakan ? '加槓' : '打牌'}</span></div>` : ''}
        <div class="rv-hand">${handHTML}</div>
        <div class="rv-acts">${acts.map(k => `<button class="btn ${k === 45 ? 'sub' : ''}" data-k="${k}" ${a ? 'disabled' : ''}>${esc(label(k, { offer }))}</button>`).join('')}</div>
        <div class="rv-tags" style="color:#d9e8dc">${[`${st.river[G.seat].length + 1}巡目`, `${WINDS[(G.seat - st.oya + 4) % 4]}家`, st.riichi.some((r, k) => r && k !== G.seat) ? '他家リーチあり' : ''].filter(Boolean).map(t => `<span style="background:rgba(0,0,0,.2)">${esc(t)}</span>`).join('')}</div>
      </div><div id="nzRes"></div>`;
    bindBar();
    box.querySelectorAll('.nz-me [data-k]').forEach(b => b.addEventListener('click', () => { if (!saved().ans[stop.i]) pick(+b.dataset.k); }));
    if (a) showRes(stop, sc, a);
  }

  function showRes(stop, sc, a) {
    const d = stop.d; const o = opts(d); const real = d[1];
    const rows = [...o.entries()].filter(([, p]) => p !== null).sort((x, y) => y[1] - x[1]);
    const ctx = { offer: sc.offer };
    const youIn = rows.some(([k]) => norm(k) === norm(a.k));
    $('#nzRes').innerHTML = `<div class="rv-res"><p class="verdict ${a.ok ? 'ok' : 'ng'}">${a.ok ? `${esc(G.bot)}と同じです。` : `${esc(G.bot)}は「${esc(label(real, ctx))}」を選びました。`}</p>
      ${a.ok ? '' : `<p style="margin:0 0 6px">あなたの選択：${esc(label(a.k, ctx))}</p>`}
      <p class="note" style="margin:2px 0 4px">参考：Mortal-S42 がそれぞれを選ぶ確率</p>
      <div class="rv-cands">${rows.map(([k, p]) => `<div class="rv-cand ${norm(k) === norm(a.k) && !a.ok ? 'you' : ''}"><span class="lab">${labHTML(k, ctx)}${norm(k) === norm(real) ? `<b style="font-size:12px;color:#1f7a45">${esc(G.bot)}</b>` : ''}${norm(k) === norm(a.k) ? '<b style="color:var(--red);font-size:12px">あなた</b>' : ''}</span><span class="bar"><i style="width:${Math.round(p)}%"></i></span><span>${p.toFixed(1)}%</span></div>`).join('')}
      ${youIn ? '' : `<div class="rv-cand you"><span class="lab">${labHTML(a.k, ctx)}<b style="color:var(--red);font-size:12px">あなた</b></span><span class="bar"><i style="width:0"></i></span><span>ほぼ0%</span></div>`}</div>
      <div class="row" style="margin-top:8px"><button class="btn go" id="nzNext">次へ</button></div></div>`;
    $('#nzNext').addEventListener('click', () => go(cur + 1));
    $('#nzNext').focus({ preventScroll: true });
  }

  function pick(k) {
    const stop = stops[cur]; const real = stop.d[1];
    const ok = norm(k) === norm(real);
    save(s => { s.ans[stop.i] = { k, ok }; });
    render();
  }

  function go(n) {
    cur = Math.max(0, Math.min(stops.length - 1, n));
    save(s => { s.pos = stops[cur] ? stops[cur].i : 0; });
    render();
    const b = $('#nzBox'); if (b && b.getBoundingClientRect().top < 0) b.scrollIntoView({ block: 'start' });
  }

  function bindBar() {
    const p = $('#nzPrev'); if (p) p.addEventListener('click', () => go(cur - 1));
    const r = $('#nzRestart'); if (r) r.addEventListener('click', () => { if (!confirmReset()) return; store.set(saveKey(), { ans: {}, pos: 0 }); go(0); renderList(); });
  }
  const confirmReset = () => { const s = saved(); return !Object.keys(s.ans).length || window.confirm('この半荘の答えを消して、最初からやり直しますか？'); };

  async function open(id) {
    const g = IX.games.find(x => x.id === id);
    $('#nzBox').innerHTML = '<p class="note">牌譜を読み込んでいます…</p>';
    if (!cache[id]) cache[id] = await (await fetch(g.file)).json();
    G = cache[id];
    stops = buildStops();
    const p = saved().pos || 0;
    let k = stops.findIndex(s => s.i >= p); if (k < 0) k = 0;
    cur = k; renderList(); render();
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
    renderList();
  }
  document.addEventListener('DOMContentLoaded', () => { });
  window.nzOpen = nzOpen;
  window.nzSetMode = m => { mode = m; store.set('nzmode', m); if (G) { const i = stops[cur] ? stops[cur].i : 0; stops = buildStops(); let k = stops.findIndex(s => s.i >= i); cur = k < 0 ? 0 : k; render(); } };
})();
