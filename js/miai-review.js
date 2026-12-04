/* Miai の検討結果（/api/reviews/<id> の JSON）を、自分の打牌の振り返り用に要約する。
   ブラウザ（AI道場）でも、そのまま動くように依存なしで書いている。 */
(function(root){
const HON='ESWNPFC',HONJ='東南西北白發中';
const idx=p=>{const b=p.replace('r','');const h=HON.indexOf(b);if(h>=0)return 27+h;return 'mps'.indexOf(b[1])*9+(+b[0])-1};
const tj=p=>{if(!p)return '';const b=p.replace('r','');const h=HON.indexOf(b);if(h>=0)return HONJ[h];return b[0]+'萬筒索'['mps'.indexOf(b[1])]+(p.endsWith('r')?'赤':'')};
function handStr(tiles){const g={m:[],p:[],s:[],z:[]};tiles.slice().sort((a,b)=>idx(a)-idx(b)||(a.endsWith('r')?-1:1)).forEach(p=>{const b=p.replace('r','');if(HON.includes(b))g.z.push(b);else g[b[1]].push(p.endsWith('r')?'0':b[0])});
  return ['m','p','s'].map(s=>g[s].length?g[s].join('')+s:'').join('')+g.z.join('')}
/* 向聴数（副露の数を考える。七対子・国士は面前のみ） */
function shanten(c,melds){let best=8;
  const dfs=(i,m,t,pr)=>{while(i<34&&!c[i])i++;
    if(i===34){const tt=Math.min(t,4-m);const s=8-2*m-tt-pr;if(s<best)best=s;return}
    if(c[i]>=3){c[i]-=3;dfs(i,m+1,t,pr);c[i]+=3}
    const sq=i<27&&i%9<=6;
    if(sq&&c[i+1]&&c[i+2]){c[i]--;c[i+1]--;c[i+2]--;dfs(i,m+1,t,pr);c[i]++;c[i+1]++;c[i+2]++}
    if(c[i]>=2){c[i]-=2;if(!pr)dfs(i,m,t,1);dfs(i,m,t+1,pr);c[i]+=2}
    if(i<27&&i%9<=7&&c[i+1]){c[i]--;c[i+1]--;dfs(i,m,t+1,pr);c[i]++;c[i+1]++}
    if(sq&&c[i+2]){c[i]--;c[i+2]--;dfs(i,m,t+1,pr);c[i]++;c[i+2]++}
    c[i]--;dfs(i+1,m,t,pr);c[i]++};
  dfs(0,melds,0,0);
  if(!melds){let pairs=0,kinds=0,ty=0,typ=0;for(let i=0;i<34;i++){if(c[i])kinds++;if(c[i]>=2)pairs++;const term=i>=27||i%9===0||i%9===8;if(term&&c[i]){ty++;if(c[i]>=2)typ=1}}
    best=Math.min(best,6-pairs+Math.max(0,7-kinds),13-ty-typ)}
  return best}
function actLabel(e){if(!e)return '?';switch(e.type){
  case 'dahai':return tj(e.pai)+(e.tsumogiri?'（ツモ切り）':'');
  case 'reach':return 'リーチ';
  case 'chi':return 'チー（'+e.consumed.map(tj).join('')+'）';
  case 'pon':return 'ポン（'+tj(e.pai)+'）';
  case 'daiminkan':return '大明槓（'+tj(e.pai)+'）';
  case 'ankan':return '暗槓（'+tj(e.consumed[0])+'）';
  case 'kakan':return '加槓（'+tj(e.pai)+'）';
  case 'hora':return '和了';
  case 'ryukyoku':return '九種九牌';
  case 'none':return '見送り';
  default:return e.type}}
function kind(d){const ts=d.options.map(o=>o.event&&o.event.type);
  if(ts.includes('hora'))return '和了';
  if(ts.some(t=>t==='chi'||t==='pon'||t==='daiminkan'))return '鳴き';
  if(ts.includes('reach'))return 'リーチ';
  if(ts.includes('ankan')||ts.includes('kakan'))return 'カン';
  return '打牌'}
const phaseOf=j=>j<=6?'序盤（1〜6巡）':j<=12?'中盤（7〜12巡）':'終盤（13巡〜）';
const WIND={E:'東',S:'南',W:'西',N:'北'};
function summarize(review,id){
  const rv=review.review||review;const seat=rv.seat;const ev=rv.events;
  const dmap=new Map();rv.decisions.forEach(d=>dmap.set(d.at,d));
  let hand=[],melds=0,label='',kyokuNo=-1,disc=0,oya=0,riichi=[false,false,false,false],scores=[],doraM=[];
  const items=[];
  for(let i=0;i<ev.length;i++){const e=ev[i];
    switch(e.type){
      case 'start_kyoku':kyokuNo++;hand=e.tehais[seat].slice();melds=0;disc=0;oya=e.oya;riichi=[false,false,false,false];scores=e.scores.slice();doraM=[e.dora_marker];
        label=`${WIND[e.bakaze]}${e.kyoku}局`+(e.honba?` ${e.honba}本場`:'');break;
      case 'tsumo':if(e.actor===seat)hand.push(e.pai);break;
      case 'dahai':if(e.actor===seat){const k=hand.indexOf(e.pai);if(k>=0)hand.splice(k,1);disc++}break;
      case 'chi':case 'pon':case 'daiminkan':if(e.actor===seat){e.consumed.forEach(p=>{const k=hand.indexOf(p);if(k>=0)hand.splice(k,1)});melds++}break;
      case 'ankan':if(e.actor===seat){e.consumed.forEach(p=>{const k=hand.indexOf(p);if(k>=0)hand.splice(k,1)});melds++}break;
      case 'kakan':if(e.actor===seat){const k=hand.indexOf(e.pai);if(k>=0)hand.splice(k,1)}break;
      case 'reach_accepted':riichi[e.actor]=true;if(e.scores)scores=e.scores.slice();break;
      case 'dora':doraM.push(e.dora_marker);break;
      case 'hora':case 'ryukyoku':if(e.scores)scores=e.scores.slice();break;
    }
    const d=dmap.get(i);if(!d||!d.options||d.options.length<2)continue;
    const c=Array(34).fill(0);hand.forEach(p=>c[idx(p)]++);
    const sh=shanten(c,melds);
    const pl=d.options[d.played];const best=d.options[0];
    const opp=riichi.some((r,k)=>r&&k!==seat);
    items.push({at:d.at,ky:kyokuNo,label,j:disc+1,kind:kind(d),sh,opp,own:riichi[seat],oya:oya===seat,
      m:!!d.matched,b:!!d.bad,real:actLabel(pl&&pl.event),pr:pl?+pl.p.toFixed(4):0,
      cand:d.options.slice(0,3).map(o=>[actLabel(o.event),+o.p.toFixed(4)]),
      hand:handStr(hand),melds,dora:doraM.map(tj).join(''),score:scores[seat]})}
  /* 集計 */
  const agg=f=>{const L=items.filter(f);return {n:L.length,m:L.filter(x=>x.m).length,b:L.filter(x=>x.b).length}};
  const by=(key,vals)=>vals.map(v=>[v,agg(x=>key(x)===v)]).filter(([,a])=>a.n);
  const res=rv.results||[];
  const fin=ev.filter(e=>e.type==='hora'||e.type==='ryukyoku').map(e=>e.scores).filter(Boolean).pop()||null;
  let place=null;if(fin){const me=fin[seat];place=1+fin.filter((s,k)=>s>me||(s===me&&k<seat)).length}
  return {id,names:rv.names,seat,mode:rv.mode,miai:rv.summary||null,final:fin,place,
    total:agg(()=>true),
    byKind:by(x=>x.kind,['打牌','リーチ','鳴き','カン','和了']),
    byPhase:by(x=>phaseOf(x.j),['序盤（1〜6巡）','中盤（7〜12巡）','終盤（13巡〜）']),
    byOpp:by(x=>x.opp?'他家リーチあり':'他家リーチなし',['他家リーチなし','他家リーチあり']),
    bySh:by(x=>x.own?'自分リーチ後':x.sh<=0?'聴牌':x.sh===1?'1向聴':'2向聴以上',['聴牌','1向聴','2向聴以上','自分リーチ後']),
    items};
}
root.MiaiReview={summarize,handStr,tj};
})(typeof window!=='undefined'?window:globalThis);
