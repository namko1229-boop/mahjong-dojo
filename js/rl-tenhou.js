/* RiichiLab の牌譜を読み込み、天鳳形式（tenhou.net/6 の JSON）に変換する部品。log.html で使う。
   変換は「RiichiLab→天鳳 自動再生」（tettyan809-dotcom.github.io/riichilab-tenhou）の仕組みと同じ。 */
(function(){
const LOG=(d,id)=>`https://logs.riichi.dev/mjai-logs/${d}/${id}.jsonl.gz`;
const NAMES='https://tettyan809-dotcom.github.io/riichilab-tenhou/names/';
async function gunzipText(buf){const u8=new Uint8Array(buf);if(u8[0]===0x1f&&u8[1]===0x8b)return await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).text();return new TextDecoder().decode(u8)}
function mjaiToTenhou(text,names){
  const HON={E:41,S:42,W:43,N:44,P:45,F:46,C:47};
  const t=p=>{if(p in HON)return HON[p];const n=+p[0],s='mps'.indexOf(p[1]);return(p.endsWith('r')&&n===5)?51+s:(s+1)*10+n};
  const ts=p=>String(t(p));
  const ev=text.split('\n').map(l=>l.trim()).filter(Boolean).map(l=>JSON.parse(l));
  const first=ev.find(e=>e.type==='start_kyoku');
  if(!first)throw new Error('局の開始（start_kyoku）が見つかりません');
  const N=first.tehais.length,pad=a=>{const r=a.slice();while(r.length<4)r.push(0);return r};
  const log=[],summary=[];let k=null;
  for(const e of ev){switch(e.type){
    case 'start_kyoku':k={h:e.tehais.map(x=>x.map(t)),d:[[],[],[],[]],c:[[],[],[],[]],dora:[t(e.dora_marker)],ura:[],head:['ESWN'.indexOf(e.bakaze)*4+e.kyoku-1,e.honba,e.kyotaku],scores:pad(e.scores||Array(N).fill(N===3?35000:25000)),riichi:null,oya:e.oya,res:null,label:'東南西北'['ESWN'.indexOf(e.bakaze)]+e.kyoku+'局'+(e.honba?` ${e.honba}本場`:'')};break;
    case 'tsumo':k.d[e.actor].push(t(e.pai));break;
    case 'dahai':{let v=e.tsumogiri?60:t(e.pai);if(k.riichi===e.actor){v='r'+v;k.riichi=null}k.c[e.actor].push(v);break}
    case 'reach':k.riichi=e.actor;break;
    case 'chi':k.d[e.actor].push('c'+ts(e.pai)+e.consumed.map(ts).join(''));break;
    case 'pon':{const rel=(e.target-e.actor+N)%N,lst=e.consumed.map(ts);const pos=N===4?({3:0,2:1,1:2})[rel]:({2:0,1:2})[rel];lst.splice(pos,0,'p'+ts(e.pai));k.d[e.actor].push(lst.join(''));break}
    case 'daiminkan':{const rel=(e.target-e.actor+N)%N,lst=e.consumed.map(ts);const pos=N===4?({3:0,2:1,1:3})[rel]:({2:0,1:3})[rel];lst.splice(pos,0,'m'+ts(e.pai));k.d[e.actor].push(lst.join(''));k.c[e.actor].push(0);break}
    case 'ankan':{const c=e.consumed.map(ts);k.c[e.actor].push(c[0]+c[1]+c[2]+'a'+c[3]);break}
    case 'kakan':{const nz=v=>v>50?(v-50)*10+5:v,want=nz(t(e.pai));const pon=k.d[e.actor].find(x=>typeof x==='string'&&x.includes('p')&&nz(+x.slice(x.indexOf('p')+1,x.indexOf('p')+3))===want);let s;if(pon){const i=pon.indexOf('p');s=pon.slice(0,i)+'k'+ts(e.pai)+pon.slice(i+1)}else{const c=e.consumed.map(ts);s=c[0]+c[1]+'k'+ts(e.pai)+c[2]}k.c[e.actor].push(s);break}
    case 'kita':k.c[e.actor].push('f44');break;
    case 'dora':k.dora.push(t(e.dora_marker));break;
    case 'hora':{const a=e.actor,tg=e.target,d=e.deltas,hb=k.head[1],oya=k.oya;let txt;if(a!==tg)txt=(-d[tg]-300*hb)+'点';else if(a===oya)txt=(-d[(a+1)%N]-100*hb)+'点∀';else{const ko=d.findIndex((x,i)=>i!==a&&i!==oya);txt=(-d[ko]-100*hb)+'-'+(-d[oya]-100*hb)+'点'}const info=[a,tg,a,txt];if(k.res&&k.res[0]==='和了')k.res.push(pad(d),info);else k.res=['和了',pad(d),info];if(e.ura_markers&&e.ura_markers.length)k.ura=e.ura_markers.map(t);k.out=`${(names[a]||'P'+a)} ${a===tg?'ツモ':'ロン'} ${txt.replace('∀',' オール')}`;break}
    case 'ryukyoku':k.res=['流局',pad(e.deltas||Array(N).fill(0))];k.out='流局';break;
    case 'end_kyoku':{const row=[k.head,k.scores,k.dora,k.ura];for(let i=0;i<4;i++)row.push(i<N?k.h[i]:[],k.d[i],k.c[i]);row.push(k.res||['流局',[0,0,0,0]]);log.push(row);summary.push({label:k.label,out:k.out||'—'});break}
  }}
  const nm=[0,1,2,3].map(i=>i<N?(names[i]||'P'+i):'');
  return {json:{title:['RiichiLab',''],name:nm,rule:{disp:(N===3?'三':'')+'RiichiLab',aka:1},log},players:N,summary};
}
const ymd=dt=>`${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
// 対局の日付（YYYY-MM-DD）とIDから、牌譜（MJAI の文字列）と対局者名を取る。日付は前後1日も探す
async function loadRL(d,id){
  const base=new Date(d+'T00:00:00');let text=null,day=null;
  for(const off of [0,-1,1]){const dt=new Date(base);dt.setDate(dt.getDate()+off);const dd=ymd(dt);
    try{const r=await fetch(LOG(dd.replace(/-/g,'/'),id));if(r.ok){text=await gunzipText(await r.arrayBuffer());day=dd;break}}catch(e){}}
  if(!text)throw new Error('RiichiLab に牌譜が見つかりませんでした');
  let names=null;
  for(const dd of [d,day]){try{const r=await fetch(NAMES+dd+'.json');if(r.ok){const m=await r.json();if(m[id]){names=m[id].split('|');break}}}catch(e){}}
  return {text,names:names||[],day};
}
window.RLTenhou={loadRL,mjaiToTenhou};
})();
