// 雀魂（日本サーバー）の牌譜を取り出して MJAI 形式で保存する。GitHub Actions で動かす。
//   node tools/majsoul/fetch.js <牌譜URLまたはID> <出力ファイル>
// 環境変数（GitHub の Secrets に保存する）：
//   MS_UID       Yostar の UserInfo.ID
//   MS_TOKEN     Yostar の UserInfo.Token
//   MS_DEVICE_ID トークンを発行したときの DeviceID
// 取り出し用のアカウントで雀魂にログインする（同じアカウントでブラウザから遊んでいると、そちらは切断される）。
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const protobuf = require('protobufjs');
const WebSocket = require('ws');
const { convert, paipuId } = require('./convert');

const GAME = 'https://game.mahjongsoul.com/';
const ORIGIN = 'https://game.mahjongsoul.com';
const SDK = 'https://jp-sdk-api.yostarplat.com';
const SDK_VERSION = '4.16.2';
const SDK_SALT = '347467131a466f6865d7f2662e38841fbe2adb23';
const OAUTH_TYPE = 21; // 日本サーバーの Yostar ログイン
const UNITY_RES = process.env.MS_UNITY_RESOURCE_VERSION || '0.16.213';

const die = m => { throw new Error(m); };
const randv = () => String(Date.now() + Math.floor(Math.random() * Date.now()));

async function getJSON(url, init = {}) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
  const t = await r.text();
  try { return JSON.parse(t); } catch (e) { die(`JSON ではない応答（${r.status}）：${url} ${t.slice(0, 200)}`); }
}

// Yostar の認証サーバーで、保存しておいたトークンから今回のセッショントークンを得る
async function yostarSession(uid, token, deviceId) {
  const head = { Region: 'JP', PID: 'JP-MJ', Channel: 'web', Platform: 'pc', Version: SDK_VERSION, Lang: 'jp', DeviceID: deviceId, UID: uid, Token: token, Time: Math.floor(Date.now() / 1000) };
  const body = {};
  const sign = crypto.createHash('md5').update(JSON.stringify(head) + JSON.stringify(body) + SDK_SALT).digest('hex').toUpperCase();
  const res = await getJSON(SDK + '/user/quick-login', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: JSON.stringify({ Head: head, Sign: sign }) }, body: JSON.stringify(body) });
  if (Number(res.Code) !== 200 || !res.Data || !res.Data.UserInfo) die('Yostar のログインに失敗しました：' + JSON.stringify(res).slice(0, 300));
  return { uid: String(res.Data.UserInfo.ID || uid), token: res.Data.UserInfo.Token };
}

async function serverContext() {
  const ver = await getJSON(`${GAME}version.json?randv=${randv()}`);
  const version = ver.version || die('version.json が読めません');
  const html = await fetch(GAME + 'index.html').then(r => r.text()).catch(() => '');
  const product = (html.match(/productVersion:\s*["']([^"']+)["']/) || [])[1];
  const resource = version.replace(/\.w$/, '');
  const codeDir = String(ver.code || '').split('/')[0];
  const [config, res] = await Promise.all([getJSON(`${GAME}${codeDir}/config.json`), getJSON(`${GAME}resversion${version}.json`)]);
  const prefix = (res.res && res.res['res/proto/liqi.json'] || {}).prefix || die('liqi.json の場所が分かりません');
  const gw = (config.ip || []).flatMap(x => x.gateways || [])[0] || die('ゲートウェイが見つかりません');
  const routes = await getJSON(`${gw.url.replace(/\/+$/, '')}/api/clientgate/routes?platform=Web&version=${encodeURIComponent(version)}&lang=jp&randv=${randv()}`);
  const liqi = await getJSON(`${GAME}${prefix.replace(/^\/+/, '')}/res/proto/liqi.json`);
  const rc = liqi.nested.lq.nested.ReqRequestConnection;
  if (rc && !rc.fields.platform) rc.fields.platform = { type: 'string', id: 6 };
  const verStrings = [...new Set([`WebGL_2022-${UNITY_RES}`, product && `WebGL-${product}`, product && `web-${product}`, `web-${resource}`].filter(Boolean))];
  return {
    root: protobuf.Root.fromJSON(liqi),
    routes: ((routes.data || {}).routes || []).filter(r => r.id && r.domain),
    verStrings, clientVersion: Object.fromEntries(Object.entries({ package: product, resource: `${UNITY_RES}.W` }).filter(([, v]) => v)),
  };
}

function channel(url, Wrapper) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { origin: ORIGIN, perMessageDeflate: false });
    const wait = new Map();
    let id = 1;
    const t = setTimeout(() => { ws.terminate(); reject(new Error('接続がタイムアウトしました')); }, 15000);
    ws.on('error', e => { clearTimeout(t); reject(e); wait.forEach(w => w.reject(e)); });
    ws.on('close', () => wait.forEach(w => w.reject(new Error('接続が切れました'))));
    ws.on('message', buf => {
      buf = Buffer.from(buf);
      if (buf[0] !== 3) return; // 応答以外（通知）は使わない
      const w = wait.get(buf.readUInt16LE(1)); if (!w) return;
      wait.delete(buf.readUInt16LE(1));
      try { w.resolve(Wrapper.decode(buf.subarray(3))); } catch (e) { w.reject(e); }
    });
    ws.on('open', () => {
      clearTimeout(t);
      resolve({
        rpc(name, bytes) {
          const rid = id; id = id % 60000 + 1;
          const h = Buffer.from([2, rid & 255, rid >> 8]);
          const body = Buffer.from(Wrapper.encode(Wrapper.create({ name, data: bytes })).finish());
          return new Promise((res, rej) => {
            const to = setTimeout(() => { wait.delete(rid); rej(new Error('応答がありません：' + name)); }, 20000);
            wait.set(rid, { resolve: v => { clearTimeout(to); res(v); }, reject: e => { clearTimeout(to); rej(e); } });
            ws.send(Buffer.concat([h, body]));
          });
        },
        close() { try { ws.close(); } catch (e) { } },
      });
    });
  });
}

async function login(ctx, cred) {
  const T = n => ctx.root.lookupType('lq.' + n);
  const errs = [];
  for (const route of ctx.routes.sort(() => Math.random() - 0.5)) {
    for (const vs of ctx.verStrings) {
      let ch;
      try {
        ch = await channel(`wss://${route.domain}/gateway`, ctx.root.lookupType('Wrapper'));
        const call = async (method, req, payload, res) => {
          const w = await ch.rpc(method, T(req).encode(T(req).create(payload)).finish());
          const out = T(res).toObject(T(res).decode(w.data), { defaults: false, longs: Number });
          if (out.error && out.error.code) die(`${method} がエラー：${JSON.stringify(out.error)}`);
          return out;
        };
        await call('.lq.Route.requestConnection', 'ReqRequestConnection', { type: 1, route_id: route.id, timestamp: Date.now(), platform: 'Web' }, 'ResRequestConnection');
        await call('.lq.Route.heartbeat', 'ReqHeartbeat', { delay: 0, no_operation_counter: 0, platform: 11, network_quality: 0 }, 'ResHeartbeat');
        const auth = await call('.lq.Lobby.oauth2Auth', 'ReqOauth2Auth', { type: OAUTH_TYPE, code: cred.token, uid: cred.uid, client_version_string: vs }, 'ResOauth2Auth');
        const at = auth.access_token || die('oauth2Auth の結果にトークンがありません');
        const chk = await call('.lq.Lobby.oauth2Check', 'ReqOauth2Check', { type: OAUTH_TYPE, access_token: at }, 'ResOauth2Check');
        if (!chk.has_account) die('雀魂のアカウントが見つかりません');
        const lg = await call('.lq.Lobby.oauth2Login', 'ReqOauth2Login', {
          type: OAUTH_TYPE, access_token: at, reconnect: false, random_key: crypto.randomUUID(), client_version: ctx.clientVersion, client_version_string: vs,
          currency_platforms: [1, 3, 5, 9, 12], tag: 'jp',
          device: { platform: 'pc', hardware: 'pc', os: 'linux', os_version: 'linux', is_browser: true, software: 'Chrome', sale_platform: 'web', screen_width: 1920, screen_height: 1080, screen_type: 2,
            user_agent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36' },
        }, 'ResLogin');
        if (!lg.account) die('ログインできませんでした');
        console.log(`ログインしました（経路 ${route.id}・${vs}）`);
        return { call, vs, close: () => ch.close() };
      } catch (e) {
        errs.push(`${route.id}/${vs}: ${e.message}`);
        if (ch) ch.close();
      }
    }
  }
  die('すべての経路でログインに失敗しました：\n' + errs.join('\n'));
}

async function fetchRecord(ctx, s, uuid) {
  const res = await s.call('.lq.Lobby.fetchGameRecord', 'ReqGameRecord', { game_uuid: uuid, client_version_string: s.vs }, 'ResGameRecord');
  let data = res.data;
  if ((!data || !data.length) && res.data_url) data = Buffer.from(await (await fetch(res.data_url)).arrayBuffer());
  if (!data || !data.length) die('牌譜のデータがありません（ID を確かめてください）：' + uuid);
  const Wrapper = ctx.root.lookupType('Wrapper');
  const outer = Wrapper.decode(Buffer.from(data));
  const D = ctx.root.lookupType('lq.GameDetailRecords');
  const det = D.toObject(D.decode(outer.data), { defaults: false, longs: Number, bytes: Buffer });
  const raw = det.actions && det.actions.length ? det.actions.filter(a => a.type === 1 && a.result).map(a => a.result) : (det.records || []);
  const records = raw.map(b => {
    const w = Wrapper.decode(b);
    const name = w.name.replace(/^\.?lq\./, '');
    const T = ctx.root.lookupType('lq.' + name);
    return { name, data: T.toObject(T.decode(w.data), { defaults: true, longs: Number, arrays: true }) };
  });
  return { head: res.head, records };
}

async function main() {
  const [input, out] = process.argv.slice(2);
  if (!input || !out) die('使い方：node tools/majsoul/fetch.js <牌譜URL> <出力ファイル>');
  const uuid = paipuId(input);
  console.log('牌譜ID：' + uuid);
  const { MS_UID, MS_TOKEN, MS_DEVICE_ID } = process.env;
  if (!MS_UID || !MS_TOKEN || !MS_DEVICE_ID) die('Secrets（MS_UID・MS_TOKEN・MS_DEVICE_ID）が設定されていません');
  const cred = await yostarSession(MS_UID, MS_TOKEN, MS_DEVICE_ID);
  const ctx = await serverContext();
  const s = await login(ctx, cred);
  try {
    // 共有URLのIDが変換済みかどうか分からないときのために、元のIDでも試す
    const raw = (String(input).match(/paipu=([^&\s#]+)/) || [, String(input)])[1].trim().split('_')[0];
    let got = null, lastErr = null;
    for (const id of [...new Set([uuid, raw])]) {
      try { got = await fetchRecord(ctx, s, id); console.log('取り出した牌譜ID：' + id); break; } catch (e) { lastErr = e; console.log(`ID ${id}：${e.message}`); }
    }
    if (!got) throw lastErr;
    const { head, records } = got;
    const { events, names } = convert(head, records);
    const mode = head.config && head.config.mode ? head.config.mode.mode : null;
    const json = { uuid, names, mode, east: mode === 1 || mode === 11, start: head.start_time, events };
    fs.writeFileSync(out, JSON.stringify(json));
    console.log(`保存しました：${out}（${names.join('・')}、${events.length}イベント）`);
  } finally { s.close(); }
}

main().catch(e => { console.error('失敗：' + (e && e.message || e)); process.exit(1); });
