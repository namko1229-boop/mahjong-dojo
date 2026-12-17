/* ② 自分の牌譜を、ブラウザ内の Miai で1手ずつ検討する。
   index.html の読み込み処理から window.mmSetLog(events, names, viewer) を呼ぶ。 */
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const T = (p, o = {}) => TileSVG(p, o);
  const tj = p => (window.MiaiReview ? MiaiReview.tj(p) : p);
  const HON = 'ESWNPFC';
  const WJ = { E: '東', S: '南', W: '西', N: '北' };
  const REL = ['自分', '下家', '対面', '上家'];
  const base = p => p.replace('r', '');
  const SORT = p => { const b = base(p); const h = HON.indexOf(b); return h >= 0 ? 27 + h : 'mps'.indexOf(b[1]) * 9 + (+b[0]) - 1 + (p.endsWith('r') ? .5 : 0); };
  const norm = k => (k >= 34 && k <= 36 ? [4, 13, 22][k - 34] : k);
  const tileOfK = k => k < 27 ? `${k % 9 + 1}${'mps'[Math.floor(k / 9)]}` : k < 34 ? HON[k - 27] : `5${'mps'[k - 34]}r`;

  let L = null; // { events, names, viewer, seat, results, bot }
  const store = window.store || { get: (k, d) => d, set: () => { } };

  function label(k, offer) {
    if (k < 37) return tj(tileOfK(k)) + ' を切る';
    if (k === 37) return 'リーチ';
    if (k >= 38 && k <= 40) {
      if (!offer) return 'チー';
      const n = +offer[0], s = offer[1];
      const pair = k === 38 ? [n + 1, n + 2] : k === 39 ? [n - 1, n + 1] : [n - 2, n - 1];
      return `チー（${pair.map(x => tj(x + s)).join('')}）`;
    }
    return { 41: 'ポン', 42: 'カン', 43: offer ? 'ロン' : 'ツモ和了', 44: '九種九牌で流す', 45: offer ? '見送る' : '—' }[k] || '?';
  }
  const labHTML = (k, offer) => k < 37 ? `${T(tileOfK(k), { w: 22 })}<span>${esc(tj(tileOfK(k)))}</span>` : `<span>${esc(label(k, offer))}</span>`;

  // events[i] の後の、この席の実際の行動
  function actual(ev, i, seat) {
    const n = ev[i + 1];
    if (!n) return null;
    if (n.actor === seat) {
      if (n.type === 'dahai') return Miai.tileK(n.pai);
      if (n.type === 'reach') return 37;
      if (n.type === 'chi') {
        const c = n.consumed.map(x => +x[0]).sort(), p = +n.pai[0];
        return p < c[0] ? 38 : p > c[1] ? 40 : 39;
      }
      if (n.type === 'pon') return 41;
      if (/kan/.test(n.type)) return 42;
      if (n.type === 'hora') return 43;
      return null;
    }
    if (n.type === 'hora' && n.actor === seat) return 43;
    if (n.type === 'ryukyoku' && ev[i].actor === seat) return 44;
    if (ev[i].actor !== seat) return 45; // 鳴き・ロンの判断で見送った
    return null;
  }

  function buildItems() {
    const { events: ev, seat, results } = L;
    const items = [];
    let hand = [], melds = [], bakaze = 'E', kyoku = 1, honba = 0, turn = 0, ki = -1, riichi = [false, false, false, false], oya = 0;
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i];
      if (e.type === 'start_kyoku') { hand = e.tehais[seat].slice(); melds = []; bakaze = e.bakaze; kyoku = e.kyoku; honba = e.honba; turn = 0; ki++; riichi = [false, false, false, false]; oya = e.oya; }
      else if (e.type === 'tsumo' && e.actor === seat) hand.push(e.pai);
      else if (e.type === 'dahai' && e.actor === seat) { const j = hand.indexOf(e.pai); if (j >= 0) hand.splice(j, 1); turn++; }
      else if ((e.type === 'chi' || e.type === 'pon' || e.type === 'daiminkan' || e.type === 'ankan') && e.actor === seat) { e.consumed.forEach(t => { const j = hand.indexOf(t); if (j >= 0) hand.splice(j, 1); }); melds.push(e.type === 'ankan' ? e.consumed.slice() : [e.pai, ...e.consumed]); }
      else if (e.type === 'kakan' && e.actor === seat) { const j = hand.indexOf(e.pai); if (j >= 0) hand.splice(j, 1); const m = melds.find(x => x.length === 3 && base(x[0]) === base(e.pai)); if (m) m.push(e.pai); }
      else if (e.type === 'reach_accepted') riichi[e.actor] = true;
      const r = results[i];
      if (!r || !r.acted || !(r.top_k || []).length) continue;
      const you = actual(ev, i, seat);
      if (you == null) continue;
      const m = Miai.probsK(r);
      const merged = new Map(); for (const [k, p] of m) merged.set(norm(k), (merged.get(norm(k)) || 0) + p);
      const best = [...merged.entries()].sort((a, b) => b[1] - a[1])[0];
      const pYou = merged.get(norm(you)) || 0;
      const offer = e.type === 'dahai' && e.actor !== seat ? e.pai : null;
      const kind = offer ? '鳴き・ロン判断' : (merged.has(37) || you === 37) ? 'リーチ判断' : riichi.some((x, k) => x && k !== seat) ? '他家リーチ中の打牌' : '打牌';
      let h = hand.slice(), tsumo = null;
      if (e.type === 'tsumo' && e.actor === seat) { const j = h.lastIndexOf(e.pai); if (j >= 0) { h.splice(j, 1); tsumo = e.pai; } }
      h.sort((a, b) => SORT(a) - SORT(b));
      items.push({ i, ki, bakaze, kyoku, honba, turn: turn + 1, oya: oya === seat, kind, offer, from: offer ? (e.actor - seat + 4) % 4 : null,
        you, pYou, best: best[0], pBest: best[1], ok: norm(best[0]) === norm(you), rows: [...merged.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4), hand: h, tsumo, melds: melds.map(x => x.slice()),
        rOthers: riichi.map((x, k) => x && k !== seat ? REL[(k - seat + 4) % 4] : null).filter(Boolean) });
    }
    return items;
  }

  function render() {
    const box = $('#mmBox'); if (!box || !L) return;
    const names = L.names;
    box.hidden = false;
    box.innerHTML = `<h2>Miai でこの牌譜を検討する</h2>
      <p class="note">このブラウザの中で、最新の Miai があなたの判断を1手ずつ評価します（牌譜はどこにも送りません）。半荘1回で1〜3分ほどかかります。初回だけ Miai のモデル（約50MB）を読み込みます。</p>
      <div class="row" style="gap:8px 14px;align-items:center"><span>あなたは：</span><span class="rules-switch" style="margin:0">${names.map((n, k) => `<button class="chip" data-mmseat="${k}" aria-pressed="${L.seat === k}">${esc(n || 'P' + k)}</button>`).join('')}</span></div>
      <div class="row" style="gap:8px 14px;align-items:center;margin-top:8px">${Miai.botSwitchHTML()}<button class="btn go" id="mmRun" ${L.seat == null ? 'disabled' : ''}>Miai で検討する</button></div>
      <p class="note" id="mmSt" aria-live="polite">${L.seat == null ? '先に、どのプレイヤーがあなたかを選んでください。' : ''}</p>
      <div id="mmOut"></div>`;
    box.querySelectorAll('[data-mmseat]').forEach(b => b.addEventListener('click', () => { L.seat = +b.dataset.mmseat; L.results = null; store.set('mmname', names[L.seat]); render(); }));
    $('#mmRun').addEventListener('click', run);
    if (L.results && L.bot === Miai.bot) show();
  }

  async function run() {
    const st = $('#mmSt'), btn = $('#mmRun');
    btn.disabled = true;
    const t0 = Date.now();
    const off = Miai.onStatus(() => { if (Miai.status.state === 'loading') st.textContent = Miai.statusText(); });
    try {
      L.results = await Miai.analyzeGame(L.events, L.seat, (d, t) => {
        const sec = (Date.now() - t0) / 1000, eta = d ? sec / d * (t - d) : 0;
        st.textContent = `Miai ${Miai.bot} が検討中… ${Math.round(100 * d / t)}%${d > 50 ? `（あと${Math.max(1, Math.round(eta))}秒ほど）` : ''}`;
      }, { eastOnly: L.east });
      L.bot = Miai.bot;
      st.textContent = `検討が終わりました（Miai ${Miai.bot}・${Math.round((Date.now() - t0) / 1000)}秒）。`;
      show();
    } catch (err) {
      st.textContent = 'Miai で検討できませんでした：' + (err.message || err);
    } finally { off(); btn.disabled = false; }
  }

  function show() {
    const items = buildItems();
    const out = $('#mmOut');
    if (!items.length) { out.innerHTML = '<p class="note">評価できる判断が見つかりませんでした。</p>'; return; }
    const ok = items.filter(x => x.ok).length;
    const bad = items.filter(x => x.pYou < 5);
    const kinds = ['打牌', 'リーチ判断', '鳴き・ロン判断', '他家リーチ中の打牌'].map(k => { const xs = items.filter(x => x.kind === k); return { k, n: xs.length, ok: xs.filter(x => x.ok).length, bad: xs.filter(x => x.pYou < 5).length }; }).filter(r => r.n);
    const miss = items.filter(x => !x.ok).sort((a, b) => a.pYou - b.pYou);
    out.innerHTML = `<div class="nz-card" style="margin-top:10px"><p class="verdict">Miai ${esc(L.bot)}（${esc(Miai.BOTS[L.bot])}）との一致率 ${Math.round(100 * ok / items.length)}%（${ok} / ${items.length}）・悪手 ${bad.length}回</p>
      <p class="note" style="margin:2px 0 8px">悪手は、Miai があなたの手を選ぶ確率が5%未満だった判断です。</p>
      <table class="nz-rt"><thead><tr><th>場面</th><th>判断</th><th>一致率</th><th>悪手</th></tr></thead><tbody>
      ${kinds.map(r => `<tr><td>${esc(r.k)}</td><td>${r.n}</td><td><span class="nz-rbar"><i style="width:${Math.round(100 * r.ok / r.n)}%"></i></span>${Math.round(100 * r.ok / r.n)}%</td><td>${r.bad}</td></tr>`).join('')}</tbody></table></div>
      <div class="nz-card" style="margin-top:10px"><p class="verdict">Miai と違う手を選んだ場面（${miss.length}）</p>
      <p class="note" style="margin:2px 0 6px">Miai があなたの手を選ぶ確率が低い順に並べています。「この局を見る」で、上の天鳳ビューアがその局に移ります。</p>
      <ul class="nz-miss">${miss.map((x, k) => `<li class="${x.pYou < 5 ? 'mm-bad' : ''}"><div class="nz-mtags"><span>${WJ[x.bakaze]}${x.kyoku}局${x.honba ? ` ${x.honba}本場` : ''}</span><span>${x.turn}巡目</span><span>${x.oya ? '親' : '子'}</span><span>${esc(x.kind)}</span>${x.rOthers.map(r => `<span class="rtag">${esc(r)}リーチ中</span>`).join('')}${x.pYou < 5 ? '<span class="rtag">悪手</span>' : ''}</div>
        <div class="nz-mhand">${x.hand.map(p => T(p, { w: 22 })).join('')}${x.tsumo ? '<i></i>' + T(x.tsumo, { w: 22 }) : ''}${x.melds.map(m => '<i></i>' + m.map(p => T(p, { w: 18 })).join('')).join('')}${x.offer ? `<span class="nz-moff">${esc(REL[x.from])}の打牌 ${T(x.offer, { w: 22 })}</span>` : ''}</div>
        <div class="nz-mcmp"><span class="nz-ai">Miai：${labHTML(x.best, x.offer)}<small>${x.pBest.toFixed(0)}%</small></span><span class="nz-me">あなた：${labHTML(x.you, x.offer)}<small>${x.pYou < 0.1 ? '<0.1' : x.pYou.toFixed(1)}%</small></span>
        ${L.viewer ? `<button class="btn sub" data-mmk="${x.ki}">この局を見る</button>` : ''}</div></li>`).join('')}</ul></div>`;
    out.querySelectorAll('[data-mmk]').forEach(b => b.addEventListener('click', () => { L.viewer.setKyoku(+b.dataset.mmk); const v = document.getElementById('view2'); if (v) v.scrollIntoView({ behavior: 'smooth', block: 'start' }); }));
  }

  window.mmSetLog = function (events, names, viewer, seatHint) {
    const nm = (names && names.length === 4 ? names : ['P0', 'P1', 'P2', 'P3']).map((n, k) => n || 'P' + k);
    const prev = store.get('mmname', null);
    const seat = seatHint != null && seatHint >= 0 ? seatHint : prev != null && nm.indexOf(prev) >= 0 ? nm.indexOf(prev) : null;
    // 東風戦かどうか（ルール表記があればそれを、なければ南場がなく東4局で終わっているかで判断）
    const sg = events.find(e => e.type === 'start_game') || {};
    const disp = (sg.rule && sg.rule.disp) || '';
    const east = /東/.test(disp) && !/南/.test(disp) ? true : /南/.test(disp) ? false : !events.some(e => e.type === 'start_kyoku' && e.bakaze !== 'E') && events.some(e => e.type === 'start_kyoku' && e.kyoku === 4);
    L = { events, names: nm, viewer, seat, results: null, bot: null, east };
    render();
  };
  window.addEventListener('miaibot', () => { if (L && L.results && document.getElementById('mmOut')) { L.results = null; render(); } });
})();
