/* ⑦ 判断ドリル：手本AIの対局（⑥に入っていない半荘）から「リーチ判断」と「押し引き」の場面を出題する。
   盤面は ⑥ と同じ天鳳ふうの表示（window.NZBoard）を使う。データ：data/drills.json */
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const T = (p, o = {}) => TileSVG(p, o);
  const tj = p => (window.MiaiReview ? MiaiReview.tj(p) : p);
  const base = p => p.replace('r', '');
  const HON = 'ESWNPFC';
  const SORT = p => { const b = base(p); const h = HON.indexOf(b); return h >= 0 ? 27 + h : 'mps'.indexOf(b[1]) * 9 + (+b[0]) - 1 + (p.endsWith('r') ? .5 : 0); };
  const REL = ['自分', '下家', '対面', '上家'];
  const WJ = { E: '東', S: '南', W: '西', N: '北' };
  const SLUG = { 'Miai B': 'miai', 'Laoda': 'laoda', '我做了错饭': 'wozuo' };
  const store = window.store || { get: (k, d) => { try { return JSON.parse(localStorage.getItem('dojo-' + k)) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem('dojo-' + k, JSON.stringify(v)); } catch (e) { } } };

  let Q = null, rules = {}, kind = store.get('drkind', 'riichi'), bot = store.get('drbot', 'all'), cur = null, loading = null;
  const ans = () => store.get('drans', {});
  const setAns = (id, v) => { const a = ans(); a[id] = v; store.set('drans', a); };

  async function load() {
    if (Q) return;
    if (!loading) loading = (async () => {
      const r = await fetch('data/drills.json?v=' + Date.now());
      Q = r.ok ? (await r.json()).questions : [];
      await Promise.all(Object.entries(SLUG).map(async ([b, s]) => { try { const x = await fetch(`data/${s}-rules.json`); if (x.ok) rules[b] = await x.json(); } catch (e) { } }));
    })();
    await loading;
  }
  const list = () => (Q || []).filter(q => q.kind === kind && (bot === 'all' || q.bot === bot));

  function head() {
    const L = list(), A = ans();
    const done = L.filter(q => A[q.id]), ok = done.filter(q => A[q.id].ok);
    const chip = (attr, v, lab, on) => `<button class="chip" data-${attr}="${esc(v)}" aria-pressed="${on}">${esc(lab)}</button>`;
    return `<div class="dr-bar"><div class="rules-switch">${chip('kind', 'riichi', 'リーチ判断', kind === 'riichi')}${chip('kind', 'push', '押し引き', kind === 'push')}</div>
      <div class="rules-switch">${chip('bot', 'all', 'すべて', bot === 'all')}${Object.keys(SLUG).map(b => chip('bot', b, b, bot === b)).join('')}</div>
      <p class="note" style="margin:0">全${L.length}問・解いた ${done.length}問・AIと一致 ${ok.length}問${done.length ? `（${Math.round(100 * ok.length / done.length)}%）` : ''}
      ${done.length ? ' <button class="linkish" id="drReset">最初から解き直す</button>' : ''}</p></div>`;
  }

  function boardOf(q, handHTML, askHTML) {
    const b = q.board;
    const lastRel = null;
    return NZBoard({ ...b, seats: b.seats.map((s, k) => ({ ...s, name: k ? s.name : '' })), lastRel, handHTML, askHTML });
  }
  function handHTML(q, opt) {
    const tiles = [...q.hand.slice().sort((a, b) => SORT(a) - SORT(b)), q.tsumo];
    const melds = (q.board.seats[0].melds || []).map(m => NZTiles.meldTiles(m)).join('');
    return `<span class="nz-tiles">${tiles.map((p, i) => {
      const isT = i === tiles.length - 1;
      const cls = opt.mark ? opt.mark(p, i, tiles) || '' : '';
      return `${isT ? '<span class="gap"></span>' : ''}<button data-t="${esc(p)}" data-ts="${isT ? 1 : 0}" class="${cls}" ${opt.click ? '' : 'disabled'} aria-label="${esc(tj(p))}">${T(p)}</button>`;
    }).join('')}</span><span class="nz-mymelds">${melds}</span>`;
  }
  function tagsHTML(q) {
    const b = q.board, me = b.seats[0];
    const rs = b.seats.map((s, k) => k && s.riichi ? `<span class="rtag">${REL[k]}リーチ中（${s.rturn + 1}巡目）</span>` : '').join('');
    return `<p class="nz-tags"><span>${WJ[b.bakaze]}${b.kyoku}局${b.honba ? ` ${b.honba}本場` : ''}</span><span>${q.turn}巡目</span><span>${esc(me.wind)}家（${q.oya ? '親' : '子'}）</span><span>${me.score.toLocaleString()}点・${q.rank}位</span>${rs}</p>`;
  }
  function resultText(q) {
    const r = q.result || [];
    if (!r.length) return '';
    return r.map(x => x.type === 'ryukyoku' ? `流局（自分 ${sign(x.me)}）`
      : `${REL[x.who]}が${x.tsumo ? 'ツモ' : `${REL[x.from]}からロン`}で ${x.pts.toLocaleString()}点の和了（自分 ${sign(x.me)}）`).join('、');
  }
  const sign = v => v > 0 ? '+' + v.toLocaleString() : v < 0 ? '−' + (-v).toLocaleString() : '±0';
  const pct = (a) => a && a[0] ? `${Math.round(100 * a[1] / a[0])}%（${a[0]}回中）` : '—';
  const tb = t => t <= 6 ? '1-6' : t <= 9 ? '7-9' : t <= 12 ? '10-12' : '13-';
  const tbJ = t => t <= 6 ? '1〜6巡目' : t <= 9 ? '7〜9巡目' : t <= 12 ? '10〜12巡目' : '13巡目以降';

  /* ---------- 出題 ---------- */
  function render() {
    const box = $('#drBox'); if (!box) return;
    if (!Q) { box.innerHTML = '<p class="note">読み込み中…</p>'; return; }
    const L = list(), A = ans();
    if (!L.length) { box.innerHTML = head() + '<p class="note">まだ問題がありません。</p>'; bindHead(); return; }
    if (!cur || !L.includes(cur) || (A[cur.id] && !cur._shown)) cur = L.find(q => !A[q.id]) || null;
    if (!cur) {
      box.innerHTML = head() + `<div class="rv-res"><p class="verdict ok">この条件の問題はすべて解きました。</p><p class="note">「最初から解き直す」で、もう一度挑戦できます。別のAIや、もう1つのドリルも試してみてください。</p></div>`;
      bindHead(); return;
    }
    const q = cur, a = A[q.id];
    let ask, hand, side;
    if (q.kind === 'riichi') {
      hand = handHTML(q, { mark: (p, i, tiles) => i === tiles.lastIndexOf(q.cut) ? 'cut' : '' });
      ask = `<p class="nz-q">${esc(tj(q.cut))}を切ると聴牌。リーチする？</p><div class="nz-acts"><button class="btn" data-a="reach" ${a ? 'disabled' : ''}>リーチ</button><button class="btn sub" data-a="dama" ${a ? 'disabled' : ''}>ダマ</button></div>`;
      const yaku = [q.tanyao ? '断么九' : '', ...q.yakuhai.map(y => '役牌 ' + tj(y))].filter(Boolean).join('・') || 'なし（リーチしないと和了れない）';
      side = `<div class="nz-card">${tagsHTML(q)}
        <p class="dr-facts"><span>待ち：<b>${q.waits.map(tj).join('・')}</b>（見えていない牌 ${q.wleft}枚・${q.shape}）</span><span>役：${esc(yaku)}</span><span>ドラ：${q.dora}枚</span></p>
        <p class="note">${esc(q.bot)} の対局です。リーチかダマかを選んでください。</p></div>`;
    } else {
      const rs = q.riichers.map(r => REL[r.rel]).join('・');
      hand = handHTML(q, { click: !a, mark: p => a ? markPush(q, p, a) : '' });
      ask = `<p class="nz-q">${esc(rs)}がリーチ中。何を切る？</p>`;
      side = `<div class="nz-card">${tagsHTML(q)}
        <p class="dr-facts"><span>自分の手：<b>${q.shanten === 0 ? '聴牌' : '1向聴'}</b></span></p>
        <p class="note">${esc(q.bot)} の対局です。盤面の手牌を押して、切る牌を選んでください。押すなら危険牌、降りるなら安全な牌です。</p></div>`;
    }
    box.innerHTML = head() + `<div class="nz-main"><div class="nz-wrap">${boardOf(q, hand, ask)}</div><div class="nz-side" id="drSide">${side}</div></div>`;
    bindHead();
    box.querySelectorAll('.nz-board [data-a]').forEach(b => b.addEventListener('click', () => answer(b.dataset.a)));
    if (q.kind === 'push' && !a) box.querySelectorAll('.nz-board [data-t]').forEach(b => b.addEventListener('click', ev => { ev.stopPropagation(); answer(b.dataset.t); }));
    if (a) showRes();
  }

  function catOf(q, p) { return q.kinds[base(p)] || ''; }
  function isSafe(q, p) { return catOf(q, p) === '現物'; }
  function markPush(q, p, a) {
    const c = [];
    if (base(p) === base(q.played)) c.push('best');
    if (base(p) === base(a.a)) c.push('sel');
    return c.join(' ');
  }

  function answer(v) {
    const q = cur; if (!q || ans()[q.id]) return;
    let ok, close = false;
    if (q.kind === 'riichi') ok = v === q.act;
    else { ok = base(v) === base(q.played); close = !ok && (isSafe(q, v) === isSafe(q, q.played)); }
    setAns(q.id, { a: v, ok, close, t: Date.now() });
    cur._shown = true;
    render();
  }

  function showRes() {
    const q = cur, a = ans()[q.id], R = rules[q.bot];
    let html;
    if (q.kind === 'riichi') {
      const J = { reach: 'リーチ', dama: 'ダマ' };
      const yk = (q.tanyao || q.yakuhai.length) ? '役あり' : '役なし', dk = q.dora <= 0 ? '0' : q.dora === 1 ? '1' : '2+';
      const rr = R && R.ai && R.ai.riichi || {};
      const m = q.mortal;
      html = `<p class="verdict ${a.ok ? 'ok' : 'ng'}">${a.ok ? `正解！ ${esc(q.bot)} も${J[q.act]}でした。` : `${esc(q.bot)} は${J[q.act]}でした。`}</p>
        <div class="nz-cand"><span class="lab"><span>リーチ</span>${q.act === 'reach' ? `<b class="ai">${esc(q.bot)}</b>` : ''}${a.a === 'reach' ? '<b class="me">あなた</b>' : ''}</span><span class="pct">${m.reach.toFixed(0)}%</span><span class="bar"><i style="width:${Math.round(m.reach)}%"></i></span></div>
        <div class="nz-cand"><span class="lab"><span>ダマ</span>${q.act === 'dama' ? `<b class="ai">${esc(q.bot)}</b>` : ''}${a.a === 'dama' ? '<b class="me">あなた</b>' : ''}</span><span class="pct">${m.dama.toFixed(0)}%</span><span class="bar"><i style="width:${Math.round(m.dama)}%"></i></span></div>
        <p class="note" style="margin:4px 0">数字は Mortal-S42 がこの場面でそれぞれを選ぶ確率です。</p>
        <p class="note" style="margin:8px 0 2px"><b>${esc(q.bot)} が似た場面でリーチした割合</b>（500半荘の集計）</p>
        <ul class="dr-stats"><li>${yk}・ドラ${dk === '2+' ? '2枚以上' : dk + '枚'}：${pct(rr[`役×ドラ|${yk}|${dk}`])}</li>
          <li>${q.shape}・${tbJ(q.turn)}：${pct(rr[`待ち×巡目|${q.shape}|${tb(q.turn)}`])}</li>
          <li>待ちの残り${q.wleft <= 2 ? '2枚以下' : q.wleft <= 4 ? '3〜4枚' : '5枚以上'}：${pct(rr[`残り枚数|${q.wleft <= 2 ? '0-2' : q.wleft <= 4 ? '3-4' : '5-'}`])}</li>
          <li>他家リーチ${q.others ? 'あり' : 'なし'}：${pct(rr[`他家リーチ|${q.others ? 'あり' : 'なし'}`])}</li></ul>
        <p class="note" style="margin:6px 0">この局の結果：${esc(resultText(q) || '—')}</p>`;
    } else {
      const you = a.a, ai = q.played;
      const youCat = catOf(q, you), aiCat = catOf(q, ai);
      const verdict = a.ok ? `正解！ ${esc(q.bot)} と同じ ${esc(tj(ai))} です。`
        : a.close ? `${esc(q.bot)} は ${esc(tj(ai))}。切った牌は違いますが、${q.act === 'push' ? '押す' : '降りる'}判断は同じです。`
        : `${esc(q.bot)} は ${esc(tj(ai))} で${q.act === 'push' ? '押しました' : '降りました'}。`;
      const groups = {};
      Object.entries(q.kinds).forEach(([t, c]) => { (groups[c] = groups[c] || []).push(t); });
      const order = Object.keys(groups).sort((x, y) => rank(x) - rank(y));
      const hit = q.riichers.some(r => r.waits.includes(base(you)));
      const hitAI = q.riichers.some(r => r.waits.includes(base(ai)));
      const mt = q.mortal.top.map(([t, p]) => `<div class="nz-cand"><span class="lab">${T(t, { w: 22 })}<span>${esc(tj(t))}</span>${base(t) === base(ai) ? `<b class="ai">${esc(q.bot)}</b>` : ''}${base(t) === base(you) ? '<b class="me">あなた</b>' : ''}</span><span class="pct">${p.toFixed(1)}%</span><span class="bar"><i style="width:${Math.round(p)}%"></i></span></div>`).join('');
      html = `<p class="verdict ${a.ok ? 'ok' : a.close ? 'ok' : 'ng'}">${verdict}</p>
        <p class="note" style="margin:2px 0 6px">あなた：${esc(tj(you))}（${esc(youCat)}）${hit ? ' <b style="color:#c0392b">← 当たり牌でした</b>' : ''}／${esc(q.bot)}：${esc(tj(ai))}（${esc(aiCat)}）${hitAI ? ' <b style="color:#c0392b">← 当たり牌でした</b>' : ''}</p>
        ${mt}<p class="note" style="margin:4px 0">数字は Mortal-S42 がこの牌を選ぶ確率です（上位3つ）。</p>
        <p class="note" style="margin:8px 0 2px"><b>手牌の安全度</b>（リーチ者から見て）</p>
        <ul class="dr-stats">${order.map(g => `<li>${esc(g)}：${groups[g].map(t => `<span class="dr-tl">${T(t, { w: 18 })}</span>`).join('')}</li>`).join('')}</ul>
        <p class="note" style="margin:8px 0 2px"><b>リーチ者の手牌</b></p>
        ${q.riichers.map(r => `<div class="dr-rh"><span>${REL[r.rel]}：</span>${r.hand.map(t => `<span class="dr-tl">${T(t, { w: 18 })}</span>`).join('')}<span class="note" style="margin:0 0 0 4px">待ち ${r.waits.map(tj).join('・') || '—'}</span></div>`).join('')}
        <p class="note" style="margin:6px 0">この局の結果：${esc(resultText(q) || '—')}</p>`;
    }
    $('#drSide').innerHTML = `<div class="nz-card">${tagsHTML(q)}${html}<button class="btn go" id="drNext">次の問題へ ▶ <small>(Enter)</small></button></div>`;
    $('#drNext').addEventListener('click', next);
    $('#drNext').focus({ preventScroll: true });
  }
  function rank(g) { return g === '現物' ? 0 : g.startsWith('字牌') ? 1 : g === '筋' ? 2 : 3; }
  function next() { if (cur) cur._shown = false; cur = null; render(); const b = $('#drBox'); if (b) b.scrollIntoView({ behavior: 'smooth', block: 'start' }); }

  function bindHead() {
    const box = $('#drBox');
    box.querySelectorAll('[data-kind]').forEach(b => b.addEventListener('click', () => { kind = b.dataset.kind; store.set('drkind', kind); cur = null; render(); }));
    box.querySelectorAll('[data-bot]').forEach(b => b.addEventListener('click', () => { bot = b.dataset.bot; store.set('drbot', bot); cur = null; render(); }));
    const rs = $('#drReset'); if (rs) rs.addEventListener('click', () => { if (!confirm('この条件の問題の答えを消して、最初から解き直しますか？')) return; const A = ans(); list().forEach(q => delete A[q.id]); store.set('drans', A); cur = null; render(); });
  }

  // Enter で次へ。答え合わせのあとは、卓の空いているところをタップしても次へ
  document.addEventListener('keydown', ev => {
    const p = document.getElementById('p7'); if (!p || !p.classList.contains('on')) return;
    if ((ev.key === 'Enter' || ev.key === ' ') && $('#drNext')) { ev.preventDefault(); $('#drNext').click(); }
  });
  document.addEventListener('click', ev => {
    const bd = ev.target.closest && ev.target.closest('#drBox .nz-board'); if (!bd) return;
    if (ev.target.closest('button, a')) return;
    const n = $('#drNext'); if (n) n.click();
  });

  window.drOpen = async function () { await load(); render(); };
})();
