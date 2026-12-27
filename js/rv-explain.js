/* ⑤ 悪手の復習カード：答えたあとに「なぜ悪手なのか」を文章で説明する。
   盤面（手牌・河・副露・ドラ）から、向聴数・受け入れ枚数・リーチ者への安全度・ドラ・待ちを計算し、
   Miai の第一候補と比べて差のある点を挙げる。 */
(function(root){
const MR=()=>root.MiaiReview;
const HON='ESWNPFC';
const REL=['自分','下家','対面','上家'];
const WIND_T={E:27,S:28,W:29,N:30};
const tj=p=>MR().tj(p);
const ix=p=>MR().idx(p);
const name34=k=>k>=27?'東南西北白發中'[k-27]:(k%9+1)+'萬筒索'[Math.floor(k/9)];
const nextDora=k=>k<27?Math.floor(k/9)*9+(k%9+1)%9:k<31?27+(k-27+1)%4:31+(k-31+1)%3;

function counts(tiles){const c=Array(34).fill(0);tiles.forEach(p=>c[ix(p)]++);return c}
function visible(sc){const v=Array(34).fill(0);const add=p=>{v[ix(p)]++};
  sc.hand.forEach(add);if(sc.tsumo)add(sc.tsumo);
  sc.rivers.forEach(r=>r.forEach(x=>{if(!x.called)add(x.p)}));
  sc.melds.forEach(ms=>ms.forEach(m=>m.tiles.forEach(add)));
  sc.dora.forEach(add);if(sc.offer)add(sc.offer.p);
  return v}
function shan(c,melds){return MR().shanten(c.slice(),melds)}
/* 13枚（またはそれ以下）の手の受け入れ */
function ukeire(c,melds,vis){const s0=shan(c,melds);let n=0;const tiles=[];
  for(let k=0;k<34;k++){const rest=4-vis[k];if(rest<=0)continue;c[k]++;const s=shan(c,melds);c[k]--;
    if(s<s0){n+=rest;tiles.push([k,rest])}}
  return {s:s0,n,tiles}}
function afterDiscard(sc,pai,vis){const c=counts(sc.tsumo?[...sc.hand,sc.tsumo]:sc.hand.slice());const k=ix(pai);if(c[k]>0)c[k]--;
  return ukeire(c,sc.melds[0].length,vis)}
function shTxt(s){return s<=0?'聴牌':s+'向聴'}
function tileList(tiles,max=7){const t=tiles.slice().sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
  return t.slice(0,max).map(([k,n])=>name34(k)).join('・')+(t.length>max?' など':'')}
/* リーチ者 r（相対席）に対する安全度 */
function safety(sc,r,pai){const k=ix(pai);const river=sc.rivers[r].map(x=>ix(x.p));
  if(river.includes(k))return {lv:0,t:'現物'};
  if(k>=27){const v=visible(sc)[k];return v>=3?{lv:1,t:`字牌（${v}枚見え）`}:v===2?{lv:2,t:'字牌（2枚見え）'}:{lv:3,t:'生牌に近い字牌'}}
  const n=k%9,base=k-n,has=d=>river.includes(base+d);
  let suji=false;if(n<=2)suji=has(n+3);else if(n>=6)suji=has(n-3);else suji=has(n-3)&&has(n+3);
  if(suji)return {lv:1,t:'筋'};
  if(n===0||n===8)return {lv:2,t:'無筋の端牌'};
  return {lv:3,t:'無筋'}}
function isDora(sc,pai){const ks=sc.dora.map(p=>nextDora(ix(p)));return ks.includes(ix(pai))||pai.endsWith('r')}
function yakuhaiFor(sc,k){if(k>=31)return true;const own=WIND_T[{東:'E',南:'S',西:'W',北:'N'}[sc.wind]];return k===WIND_T[sc.bakaze||'E']||k===own}
function optOf(agg,key){return agg.find(a=>a.k===key)}
function pct(a){return a?(a.p*100).toFixed(a.p<.01?1:1)+'%':'0%'}

function explainDiscards(sc,agg,pk,bk){const out=[];const vis=visible(sc);
  const P=optOf(agg,pk).o.e.pai,B=optOf(agg,bk).o.e.pai;
  const uP=afterDiscard(sc,P,vis),uB=afterDiscard(sc,B,vis);
  const rs=[1,2,3].filter(r=>sc.riichi[r]);
  /* 1. 向聴数 */
  if(uP.s>uB.s)out.push({w:3,t:`「${tj(P)}」を切ると手が後退します（${shTxt(uB.s)}→${shTxt(uP.s)}）。「${tj(B)}」なら${shTxt(uB.s)}のままです。`});
  else if(uP.s<uB.s)out.push({w:1,t:`「${tj(P)}」切りの方が手は進みます（${shTxt(uP.s)}、「${tj(B)}」切りは${shTxt(uB.s)}）。Miai はあえて手を戻してでも、次の点を優先していると考えられます。`,need:1,top:1});
  /* 2. 受け入れ・待ち */
  if(uP.s===uB.s){
    if(uB.s<=0){if(uB.n>uP.n)out.push({w:uB.n-uP.n>=3?3:2,t:`どちらも聴牌ですが、待ちが違います。「${tj(B)}」切りなら ${tileList(uB.tiles)} 待ちで残り${uB.n}枚、「${tj(P)}」切りだと ${tileList(uP.tiles)||'なし'} 待ちで残り${uP.n}枚です。`});
      else if(uP.n>uB.n)out.push({w:1,t:`待ちの残り枚数は「${tj(P)}」切りの方が多い（${uP.n}枚 対 ${uB.n}枚）ので、Miai は待ちの広さより、次の点を重く見ていると考えられます。`,need:1,top:1})}
    else if(uB.n>uP.n){const d=uB.n-uP.n;out.push({w:d>=8?3:d>=4?2:1,t:`どちらも${shTxt(uB.s)}ですが、受け入れ（手が進む牌の残り枚数）が「${tj(B)}」切りなら${uB.n}枚、「${tj(P)}」切りだと${uP.n}枚で、${d}枚少なくなります。「${tj(B)}」切りで増える受け入れ：${tileList(uB.tiles.filter(([k])=>!uP.tiles.some(([j])=>j===k)))||'—'}。`})}
    else if(uP.n>uB.n)out.push({w:1,t:`受け入れ枚数だけなら「${tj(P)}」切りの方が多い（${uP.n}枚 対 ${uB.n}枚）です。牌効率では悪くない手で、Miai は次の点から「${tj(B)}」を選んでいると考えられます。`,need:1,top:1});
  }
  /* 3. リーチ者への安全度 */
  for(const r of rs){const sP=safety(sc,r,P),sB=safety(sc,r,B);
    if(sP.lv>sB.lv)out.push({w:sP.lv>=3&&sB.lv<=1?3:2,t:`${REL[r]}のリーチに対して、「${tj(P)}」は${sP.t}、「${tj(B)}」は${sB.t}です。${uB.s>=1?`自分の手は${shTxt(uB.s)}で、押し返す価値は低い場面です。`:''}`});
    else if(sP.lv<sB.lv&&uB.s<=uP.s)out.push({w:1,t:`安全度は「${tj(P)}」（${sP.t}）の方が高いのですが、Miai は${uB.s<=0?'聴牌を活かして押す':'手の価値を見て前に出る'}方を選んでいます（「${tj(B)}」は${sB.t}）。`})}
  /* 4. ドラ・役牌 */
  if(isDora(sc,P)&&!isDora(sc,B))out.push({w:2,t:`「${tj(P)}」はドラ${P.endsWith('r')?'（赤）':''}です。手放すと和了ったときの打点が下がります。`});
  if(!isDora(sc,P)&&isDora(sc,B)&&uP.s>=uB.s)out.push({w:1,t:`Miai はドラの「${tj(B)}」を切ってでも、ほかの形を残す方を選んでいます。`});
  const kP=ix(P),kB=ix(B),cAll=counts(sc.tsumo?[...sc.hand,sc.tsumo]:sc.hand);
  if(kP>=27&&yakuhaiFor(sc,kP)&&cAll[kP]>=2)out.push({w:2,t:`「${tj(P)}」は役牌の対子です。切ると役（鳴いて和了れる道）がなくなります。`});
  if(kB>=27&&kP<27&&cAll[kB]===1&&!rs.length)out.push({w:1,t:`Miai は孤立した字牌「${tj(B)}」を先に処理して、数牌の「${tj(P)}」を手に残しています。`});
  if(kP>=27&&kB<27&&cAll[kP]===1&&!rs.length&&uP.s===uB.s)out.push({w:1,t:`字牌の「${tj(P)}」を先に切るのは自然に見えますが、Miai はあとで安全牌として使えるよう残し、数牌の「${tj(B)}」を先に切っています。`});
  /* 「次の点」と書いたのに理由が1つもないとき、もう一段深く調べる */
  if(out.some(x=>x.need)&&!out.some(x=>!x.need)){
    const qP=quality(sc,P,vis),qB=quality(sc,B,vis);
    if(qB.s===qP.s&&qB.q>qP.q*1.1)out.push({w:2,t:`引いたあとの形の良さが違います。手が進む牌を引いたあとの受け入れ（2段先の受け入れ）を合計すると、「${tj(B)}」切りは${Math.round(qB.q)}、「${tj(P)}」切りは${Math.round(qP.q)}です。目先の枚数より、両面などの良い形になりやすい方を残しています。`});
    const top=sc.scores.every((v,k)=>k===0||sc.scores[0]>=v),last=sc.scores.every((v,k)=>k===0||sc.scores[0]<=v);
    if(sc.bakaze!=='E'&&(top||last))out.push({w:1,t:`${sc.bakaze==='S'?'南場':'終盤'}の${top?'トップ目':'ラス目'}（${sc.scores[0].toLocaleString()}点）です。${top?'和了の早さより、放銃しにくい形や安全牌を残す価値が上がる':'和了れたときの打点が足りるかどうかが大事になる'}場面です。`});
    if(!out.some(x=>!x.need))out.push({w:1,t:`盤面から計算できる向聴数・受け入れ・安全度・ドラ・形の良さでは、はっきりした理由が見つかりませんでした。Miai は点数状況（${1+sc.scores.filter((v,k)=>k&&v>sc.scores[0]).length}位・${sc.scores[0].toLocaleString()}点）や、他家の河から読める待ち・打点まで含めて判断しているので、そうした読みの差の可能性があります。`});
  }
  return out}

/* 2段先の受け入れ：手が進む牌を引いたとき、そのあと最善に切った手の受け入れを、残り枚数で重み付けして合計 */
function quality(sc,pai,vis){const c=counts(sc.tsumo?[...sc.hand,sc.tsumo]:sc.hand.slice());const k0=ix(pai);if(c[k0]>0)c[k0]--;
  const m=sc.melds[0].length;const s0=shan(c,m);let q=0;
  for(let k=0;k<34;k++){const rest=4-vis[k];if(rest<=0)continue;c[k]++;const s1=shan(c,m);
    if(s1<s0){let best=0;for(let d=0;d<34;d++){if(!c[d])continue;c[d]--;if(shan(c,m)===s1){const u=ukeire(c,m,vis).n;if(u>best)best=u}c[d]++}q+=rest*best}
    c[k]--}
  return {s:s0,q}}

function explainAction(sc,agg,pk,bk){const out=[];const vis=visible(sc);
  const P=optOf(agg,pk).o.e,B=optOf(agg,bk).o.e;
  const rs=[1,2,3].filter(r=>sc.riichi[r]);
  const full=sc.tsumo?[...sc.hand,sc.tsumo]:sc.hand.slice();
  const bestWait=()=>{const d=P.type==='dahai'?P.pai:B.type==='dahai'?B.pai:null;if(d){const u=afterDiscard(sc,d,vis);if(u.s<=0)return {p:d,u}}
    let best=null;new Set(full).forEach(p=>{const u=afterDiscard(sc,p,vis);if(u.s<=0&&(!best||u.n>best.u.n))best={p,u}});return best};
  /* リーチ判断 */
  if(B.type==='reach'&&P.type!=='reach'){const w=bestWait();
    out.push({w:3,t:`Miai はここでリーチを選びます（${pct(optOf(agg,bk))}）。${w?`待ちは ${tileList(w.u.tiles)}（残り${w.u.n}枚）${w.u.n>=6?'と広く、':w.u.n>=4?'で、':'と狭いものの、'}`:''}${sc.j<=9?`まだ${sc.j}巡目で`:''}リーチで打点を上げる価値が高い場面です。${rs.length?'他家リーチがあっても追いかける形です。':''}`})}
  if(P.type==='reach'&&B.type!=='reach'){const w=bestWait();const why=[];
    if(w&&w.u.n<=3)why.push(`待ちが残り${w.u.n}枚と少ない`);
    if(sc.j>=13)why.push(`${sc.j}巡目と終盤で、和了れる見込みが小さい`);
    if(rs.length)why.push(`${rs.map(r=>REL[r]).join('・')}のリーチを受けている`);
    const top=sc.scores.every((s,k)=>k===0||sc.scores[0]>=s);if(top&&(sc.bakaze==='S'||sc.bakaze==='W'))why.push('南場のトップ目で、無理に打点を上げる必要がない');
    out.push({w:3,t:`Miai はここでリーチしません（ダマの方が${pct(optOf(agg,bk))}）。${why.length?why.join('、')+'ためです。':'役があってダマでも和了れる手は、リーチで待ちを知らせるより、ダマで和了りやすさを優先する場面です。'}`})}
  /* 鳴き判断 */
  const callT=['chi','pon','daiminkan'];
  if(sc.offer&&(callT.includes(P.type)||callT.includes(B.type))){
    const c13=counts(sc.hand);const m0=sc.melds[0].length;const s0=shan(c13,m0);
    const sAfter=e=>{const c=c13.slice();e.consumed.forEach(p=>c[ix(p)]--);let best=9;for(let k=0;k<34;k++)if(c[k]){c[k]--;best=Math.min(best,shan(c,m0+1));c[k]++}return best};
    if(callT.includes(P.type)&&!callT.includes(B.type)){const s1=sAfter(P);
      out.push({w:3,t:`Miai は鳴かずに見送ります（${pct(optOf(agg,bk))}）。${s1>=s0?`鳴いても手は進みません（${shTxt(s0)}のまま）。`:`鳴けば${shTxt(s0)}→${shTxt(s1)}に進みますが、`}鳴くと手牌が減って守りにくくなり、${P.type==='chi'?'リーチや門前の役を失って打点も下がります。':'打点も下がりやすくなります。'}${rs.length?'リーチを受けている場面ではなおさらです。':''}`})}
    if(callT.includes(B.type)&&!callT.includes(P.type)){const s1=sAfter(B);const k=ix(sc.offer.p);
      out.push({w:3,t:`Miai はここで${B.type==='chi'?'チー':B.type==='pon'?'ポン':'カン'}します（${pct(optOf(agg,bk))}）。${s1<s0?`鳴けば${shTxt(s0)}→${shTxt(s1)}に進みます。`:''}${k>=27&&yakuhaiFor(sc,k)?`「${tj(sc.offer.p)}」は役牌で、鳴けば役が確定します。`:''}${isDora(sc,sc.offer.p)?'ドラを使った手で、速さを優先する価値があります。':''}`})}
  }
  if(!out.length){out.push({w:1,t:`Miai は「${optOf(agg,bk).o.label}」を${pct(optOf(agg,bk))}、「${optOf(agg,pk).o.label}」を${pct(optOf(agg,pk))}と見ています。`})}
  return out}

/* pk: 説明したい手（実戦の手やあなたの答え）、bk: Miai の第一候補 */
function explain(sc,agg,pk,bk){if(!pk||pk===bk)return [];
  const a=optOf(agg,pk),b=optOf(agg,bk);if(!a||!b)return [];
  let L;
  try{L=a.o.e.type==='dahai'&&b.o.e.type==='dahai'?explainDiscards(sc,agg,pk,bk):explainAction(sc,agg,pk,bk)}catch(e){L=[]}
  if(!L.length){const sc0=sc.scores;const rank=1+sc0.filter((s,k)=>k&&s>sc0[0]).length;
    L.push({w:1,t:`向聴数・受け入れ・安全度では大きな差がありません。Miai は${rank}位目（${sc0[0].toLocaleString()}点）という点数状況や、和了ったときの打点まで含めて「${b.o.label}」を選んでいます。`})}
  L.sort((x,y)=>(y.top?1:0)-(x.top?1:0)||y.w-x.w);return L}

root.RvExplain={explain,safety,ukeire,visible};
})(typeof window!=='undefined'?window:globalThis);
