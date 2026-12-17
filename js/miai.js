/* Miai（Miai Mahjong by nanomena, https://riichi.miai.moe/）をブラウザ内で動かす共通部品。
   エンジン：Mikiri（MIT）、モデル：riichi-4p-2612（Miai Model License 1.0）。
   window.Miai を公開する：
     Miai.bot / Miai.setBot('A'|'B'|'C')   順位の重みの設定（A=トップ重視, B=バランス, C=ラス回避）
     Miai.evalAt(events, i, seat)            events[i] の時点で seat が判断する場面を評価（top_k を返す）
     Miai.analyzeGame(events, seat, onProg)  1半荘を通して評価（events と同じ長さの配列）
     Miai.botSwitchHTML(id)                  A/B/C の切り替えボタン
   他家の手牌とツモは ? に伏せてから渡す（AIは自分の席から見える情報だけで判断する）。 */
(function () {
  const BASE = new URL('./', document.baseURI);
  const MODEL = new URL('models/riichi-4p-2612.safetensors', BASE).href;
  const SHA = '00c647edef44bccef45b5df36ee5f2181fc6070bd26253968461dcb3892bae04';
  const WASM = new URL('vendor/mikiri/dist/mikiri.mjs', BASE).href;
  const WGSL = new URL('vendor/mikiri/wgsl/mikiri_v1.wgsl', BASE).href;
  const SDK = new URL('vendor/mikiri/dist/index.js', BASE).href;
  const BOTS = { A: 'トップ重視', B: 'バランス', C: 'ラス回避' };
  const get = (k, d) => { try { const v = localStorage.getItem('dojo-' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const set = (k, v) => { try { localStorage.setItem('dojo-' + k, JSON.stringify(v)); } catch (e) { } };

  let bot = get('miaibot', 'B');
  if (!BOTS[bot]) bot = 'B';
  const pool = new Map();          // `${seat}|${bot}` -> Promise<client>
  const order = [];                // 古いものから閉じる
  const MAX = 2;
  let queue = Promise.resolve();   // ワーカーへの要求は1つずつ
  const listeners = new Set();
  let status = { state: 'idle', loaded: 0, total: null, backend: null, error: null };
  const emit = () => listeners.forEach(f => { try { f(status); } catch (e) { } });

  let sdk = null;
  const loadSdk = () => sdk || (sdk = import(SDK));

  function mask(e, seat) {
    if (e.type === 'start_game') return { type: 'start_game', names: e.names };
    if (e.type === 'start_kyoku') return { ...e, tehais: e.tehais.map((h, k) => k === seat ? h : h.map(() => '?')) };
    if (e.type === 'tsumo' && e.actor !== seat) return { ...e, pai: '?' };
    return e;
  }

  async function client(seat, b, east) {
    const key = seat + '|' + b + '|' + (east ? 1 : 0);
    if (pool.has(key)) return pool.get(key);
    while (order.length >= MAX) {
      const old = order.shift();
      const p = pool.get(old); pool.delete(old);
      p.then(c => c.close()).catch(() => { });
    }
    const p = (async () => {
      const { MikiriClient } = await loadSdk();
      status = { ...status, state: 'loading', error: null }; emit();
      const c = await MikiriClient.create({
        modelUrl: MODEL, wasmUrl: WASM, wgslUrl: WGSL, expectedSha256: SHA, cacheKey: 'miai-4p-2612',
        seat, bot: b, eastOnly: !!east, topK: 8, backend: 'auto',
        onDownloadProgress: (loaded, total) => { status = { ...status, state: 'loading', loaded, total }; emit(); },
      });
      status = { ...status, state: 'ready', backend: c.backend }; emit();
      return c;
    })();
    p.catch(err => { pool.delete(key); const j = order.indexOf(key); if (j >= 0) order.splice(j, 1); status = { ...status, state: 'error', error: String(err && err.message || err) }; emit(); });
    pool.set(key, p); order.push(key);
    return p;
  }

  function serial(fn) {
    const r = queue.then(fn, fn);
    queue = r.catch(() => { });
    return r;
  }

  // events[i] の直後に seat が下す判断を評価する。events[i] は seat のツモ、または他家の打牌など（鳴き判断）。
  function evalAt(events, i, seat, opt = {}) {
    const b = opt.bot || bot;
    return serial(async () => {
      const c = await client(seat, b);
      let s = i;
      while (s > 0 && events[s].type !== 'start_kyoku') s--;
      const head = events.find(e => e.type === 'start_game');
      await c.resetHand();
      const seq = [];
      if (head && s > 0) seq.push(mask(head, seat));
      for (let k = s; k <= i; k++) seq.push(mask(events[k], seat));
      // 自分のリーチ宣言の直後（reach の次の打牌）は宣言と一緒に決まるので、宣言の場面を評価する
      const r = await c.feed(seq, { withOutcome: !!opt.outcome });
      return decorate(r);
    });
  }

  function analyzeGame(events, seat, onProgress, opt = {}) {
    const b = opt.bot || bot;
    return serial(async () => {
      const c = await client(seat, b, opt.eastOnly);
      await c.resetHand();
      const ev = events.map(e => mask(e, seat));
      const out = await c.analyzeLog(ev, { onProgress: (d, t) => onProgress && onProgress(d, t) });
      return out.map(decorate);
    });
  }

  // top_k に、牌（打牌）・種類を付けておく
  function decorate(r) {
    if (!r) return r;
    (r.top_k || []).forEach(t => {
      const m = t.mjai || {};
      t.kind = m.type || (t.label || '').split(' ')[0];
      t.tile = m.pai || null;
      if (/^reach/.test(t.label || '')) { t.kind = 'reach'; const mm = /reach[_ ]?(?:dahai)?\s*([0-9][mps]r?|[ESWNPFC])/.exec(t.label); if (mm) t.tile = mm[1]; }
      if (t.kind === 'none') t.kind = 'skip';
    });
    return r;
  }

  // Mortal と同じ行動番号に直す（0〜33 牌, 34〜36 赤5, 37 リーチ, 38〜40 チー, 41 ポン, 42 カン, 43 和了, 44 流局, 45 見送り）
  const HON = 'ESWNPFC';
  const tileK = p => { if (!p) return -1; if (p.endsWith('r')) return 34 + 'mps'.indexOf(p[1]); const h = HON.indexOf(p); return h >= 0 ? 27 + h : 'mps'.indexOf(p[1]) * 9 + (+p[0]) - 1; };
  function toK(t) {
    const l = t.label || '';
    if (t.kind === 'reach') return 37;
    if (t.kind === 'dahai') return tileK(t.tile);
    if (/^chi_low/.test(l)) return 38;
    if (/^chi_mid/.test(l)) return 39;
    if (/^chi_high/.test(l)) return 40;
    if (t.kind === 'chi') return 39;
    if (t.kind === 'pon') return 41;
    if (/kan/.test(t.kind)) return 42;
    if (t.kind === 'hora' || /^(tsumo|ron|hora)/.test(l)) return 43;
    if (t.kind === 'ryukyoku' || /^ryukyoku|kyushu/.test(l)) return 44;
    if (t.kind === 'skip') return 45;
    return -1;
  }
  // top_k を {行動番号: 確率%} に（リーチは宣言牌をまとめて合計）
  function probsK(r) {
    const m = new Map();
    ((r && r.top_k) || []).forEach(t => { const k = toK(t); if (k < 0) return; m.set(k, (m.get(k) || 0) + t.prob * 100); });
    return m;
  }

  function setBot(b) {
    if (!BOTS[b] || b === bot) return;
    bot = b; set('miaibot', b);
    document.querySelectorAll('[data-miaibot]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.miaibot === b)));
    window.dispatchEvent(new CustomEvent('miaibot', { detail: b }));
  }
  function botSwitchHTML() {
    return `<span class="miai-sw" role="group" aria-label="Miai の設定">${Object.entries(BOTS).map(([k, v]) =>
      `<button class="chip" type="button" data-miaibot="${k}" aria-pressed="${k === bot}" title="Miai ${k}：${v}">${k}<small>${v}</small></button>`).join('')}</span>`;
  }
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-miaibot]'); if (b) setBot(b.dataset.miaibot); });

  function statusText() {
    if (status.state === 'loading') {
      const mb = x => (x / 1048576).toFixed(1);
      return status.total ? `Miai を読み込み中… ${mb(status.loaded)} / ${mb(status.total)} MB（初回のみ）` : 'Miai を準備中…';
    }
    if (status.state === 'error') return 'Miai を動かせませんでした：' + status.error;
    if (status.state === 'ready') return `Miai 準備完了（${status.backend === 'webgpu' ? 'GPU' : 'CPU'}で計算）`;
    return '';
  }

  function paintUI() {
    document.querySelectorAll('[data-miai-switch]').forEach(x => { if (!x.firstChild) x.innerHTML = botSwitchHTML(); });
    const t = status.state === 'ready' || status.state === 'idle' ? '' : statusText();
    document.querySelectorAll('.nz-mst, .miai-status').forEach(x => { x.textContent = t ? '（' + t + '）' : ''; });
  }
  listeners.add(paintUI);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', paintUI); else paintUI();

  window.Miai = {
    get bot() { return bot; }, BOTS, setBot, toK, probsK, tileK, botSwitchHTML, evalAt, analyzeGame, mask,
    onStatus(f) { listeners.add(f); return () => listeners.delete(f); }, paintUI, statusText, get status() { return status; },
    credit: 'Miai Mahjong by nanomena（riichi.miai.moe）／エンジン Mikiri（MIT）／モデル Miai Model License 1.0',
  };
})();
