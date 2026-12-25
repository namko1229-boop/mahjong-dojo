/* ◎ 未払いに学ぶ：天鳳・鳳凰卓の 未払い の全牌譜の一覧・検討と、打ち方の特徴 */
(function(){
const $=s=>document.querySelector(s);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const SLUG='mibarai',NAME='未払い';
const BASE=`data/players/${SLUG}/`;
let G=[],STATS=null,EXTRA=null,filt={rank:0,q:'',sort:'new'},page=0;const PER=30;
const store={get:(k,d)=>{try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v)}catch(e){return d}},set:(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}};
const seen=()=>store.get('mb-seen',{});
const WIND=['東','南','西','北'];

/* あなたの成績（以前いただいた天鳳の成績・165半荘） */
const YOU={'アガリ率':.236,'放銃率':.125,'副露率':.336,'リーチ率':.200,'ダマ率':.088,'リーチ成功率':.481,'流聴率':.447,'トップ率':.279,'ラス率':.236,'平順':2.442,'ツモ率':.341,'games':165};

function pct(v,d=1){return v==null?'—':(v*100).toFixed(d)+'%'}
function num(v){return v==null?'—':Math.round(v).toLocaleString()}

function statsHTML(){if(!STATS)return '';
  const B=STATS.bots;const cols=[[NAME,B[NAME]],['鳳凰卓の同卓者',B[NAME+'・同卓']],['あなた',YOU],['Miai B',B['Miai B']],['我做了错饭',B['我做了错饭']]].filter(c=>c[1]);
  const rows=[['半荘数','games',v=>num(v)],['平均順位','平順',v=>v==null?'—':v.toFixed(3)],['トップ率','トップ率',pct],['ラス率','ラス率',pct],['安定段位（鳳凰卓の式）','安定段位',v=>v==null?'—':v.toFixed(2)],
    ['和了率','アガリ率',pct],['放銃率','放銃率',pct],['平均和了','アガリ平得',num],['平均放銃','放銃平得',num],['局収支','局収支',num],
    ['副露率','副露率',pct],['リーチ率','リーチ率',pct],['リーチ成功率','リーチ成功率',pct],['ダマ率（和了のうち）','ダマ率',pct],['ツモ率（和了のうち）','ツモ率',pct],['流局時聴牌率','流聴率',pct]];
  return `<div class="scroll"><table class="cmp mb-cmp"><thead><tr><th></th>${cols.map(c=>`<th${c[0]===NAME?' class="me"':''}>${esc(c[0])}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(([lab,k,f])=>`<tr><th>${esc(lab)}</th>${cols.map(c=>`<td${c[0]===NAME?' class="me"':''}>${f(c[1][k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="note">未払いと同卓者は鳳凰卓（四麻・東南戦）の${num(B[NAME]&&B[NAME].games)}半荘から、Miai B と我做了错饭は RiichiLab の対局から、同じ定義で集計しました。「あなた」は以前いただいた天鳳の成績（165半荘）の値で、集計の定義が少し違うことがあります。</p>`}

function extraHTML(){if(!EXTRA)return '';const a=EXTRA.ai,o=EXTRA.opp;
  const sum=x=>Object.values(x||{}).reduce((s,v)=>s+v,0);
  const H=sum(a.hora),Ho=sum(o.hora);
  const sty=['リーチ','副露','ダマ'];
  const avg=(x,k)=>x.hora&&x.hora[k]?Math.round(x.hora_pts[k]/x.hora[k]):null;
  const bk=['〜1600','2000〜3200','3900〜7700','満貫','跳満','倍満以上'];
  const ys=['立直','門前清自摸和','役牌','断幺九','平和','一発','混一色','三色同順','一盃口','七対子','対々和','一気通貫'];
  const Y=sum(a.hora),Yo=sum(o.hora);
  const hj=sum(a.houju_vs),hjo=sum(o.houju_vs);
  return `<div class="mb-grid">
  <div class="mb-card"><h4>和了の内訳</h4><table class="mini"><tr><th></th><th>未払い</th><th>同卓者</th></tr>
    ${sty.map(s=>`<tr><th>${s}</th><td>${pct((a.hora[s]||0)/H)}<small> 平均${num(avg(a,s))}</small></td><td>${pct((o.hora[s]||0)/Ho)}<small> 平均${num(avg(o,s))}</small></td></tr>`).join('')}</table></div>
  <div class="mb-card"><h4>和了の点数（子の点数に直して）</h4><table class="mini"><tr><th></th><th>未払い</th><th>同卓者</th></tr>
    ${bk.map(b=>`<tr><th>${b}</th><td>${pct((a.hora_bucket[b]||0)/H)}</td><td>${pct((o.hora_bucket[b]||0)/Ho)}</td></tr>`).join('')}</table></div>
  <div class="mb-card"><h4>和了に付いた役</h4><table class="mini"><tr><th></th><th>未払い</th><th>同卓者</th></tr>
    ${ys.map(y=>`<tr><th>${y}</th><td>${pct((a.yaku[y]||0)/Y)}</td><td>${pct((o.yaku[y]||0)/Yo)}</td></tr>`).join('')}</table></div>
  <div class="mb-card"><h4>放銃した相手の手</h4><table class="mini"><tr><th></th><th>未払い</th><th>同卓者</th></tr>
    ${sty.map(s=>`<tr><th>${s}へ</th><td>${pct((a.houju_vs[s]||0)/hj)}</td><td>${pct((o.houju_vs[s]||0)/hjo)}</td></tr>`).join('')}
    <tr><th>自分が面前</th><td>${pct((a.houju_self['面前']||0)/hj)}</td><td>${pct((o.houju_self['面前']||0)/hjo)}</td></tr>
    <tr><th>自分がリーチ中</th><td>${pct((a.houju_self['リーチ中']||0)/hj)}</td><td>${pct((o.houju_self['リーチ中']||0)/hjo)}</td></tr>
    <tr><th>自分が副露中</th><td>${pct((a.houju_self['副露中']||0)/hj)}</td><td>${pct((o.houju_self['副露中']||0)/hjo)}</td></tr></table></div>
  <div class="mb-card"><h4>鳴き</h4><table class="mini"><tr><th></th><th>未払い</th><th>同卓者</th></tr>
    <tr><th>最初の鳴きの巡目</th><td>${(a.first_call_turn.sum/a.first_call_turn.n).toFixed(1)}巡</td><td>${(o.first_call_turn.sum/o.first_call_turn.n).toFixed(1)}巡</td></tr>
    <tr><th>最初の鳴きがポン</th><td>${pct(a.first_call_kind['ポン']/a.first_call_turn.n)}</td><td>${pct(o.first_call_kind['ポン']/o.first_call_turn.n)}</td></tr></table></div>
  <div class="mb-card"><h4>流局したときの聴牌</h4><table class="mini"><tr><th></th><th>未払い</th><th>同卓者</th></tr>
    <tr><th>聴牌していた</th><td>${pct(a.ryukyoku.tenpai/a.ryukyoku.n)}</td><td>${pct(o.ryukyoku.tenpai/o.ryukyoku.n)}</td></tr>
    ${['リーチ','副露','面前ダマ'].map(s=>`<tr><th>うち${s}</th><td>${pct((a.ryukyoku_tenpai_style[s]||0)/a.ryukyoku.tenpai)}</td><td>${pct((o.ryukyoku_tenpai_style[s]||0)/o.ryukyoku.tenpai)}</td></tr>`).join('')}</table></div>
  </div>`}

function listHTML(){const S=seen();
  let L=G.slice();if(filt.rank)L=L.filter(g=>g.rank===filt.rank);
  if(filt.q){const q=filt.q.toLowerCase();L=L.filter(g=>g.t.includes(q)||g.names.some(n=>n.toLowerCase().includes(q)))}
  if(filt.sort==='new')L.reverse();else if(filt.sort==='pts')L.sort((a,b)=>b.pts[b.seat]-a.pts[a.seat]);else if(filt.sort==='low')L.sort((a,b)=>a.pts[a.seat]-b.pts[b.seat]);
  const n=L.length,pages=Math.max(1,Math.ceil(n/PER));if(page>=pages)page=pages-1;
  const part=L.slice(page*PER,page*PER+PER);
  return `<p class="note">${n}半荘${filt.rank?`（${filt.rank}着だけ）`:''}・${page+1}/${pages}ページ</p>
  <div class="scroll"><table class="cmp mb-list"><thead><tr><th>日時</th><th></th><th>着順</th><th>持ち点</th><th>pt</th><th>席</th><th>R</th><th>同卓</th></tr></thead><tbody>
  ${part.map(g=>{const s=g.seat;const others=g.names.filter((_,k)=>k!==s);
    return `<tr class="${S[g.id]?'seen':''}"><td>${esc(g.t.slice(2))}</td><td class="acts"><button class="btn sm go" data-miai="${esc(g.id)}">Miaiで検討</button><a class="btn sm sub" href="https://tenhou.net/0/?log=${esc(g.id)}&tw=${s}" target="_blank" rel="noopener" data-seen="${esc(g.id)}">天鳳で見る</a><button class="btn sm sub" data-copy="${esc(g.id)}" title="Miai Riichi Viewer や Mahjong AI Review に貼れるリンクをコピー">リンク</button></td><td class="r${g.rank}">${g.rank}着</td><td>${g.final[s].toLocaleString()}</td><td>${g.pts[s]>0?'+':''}${g.pts[s].toFixed(1)}</td><td>${WIND[s]}家</td><td>${g.rate?Math.round(g.rate):'—'}</td><td class="opp">${others.map(esc).join('・')}</td></tr>`}).join('')}
  </tbody></table></div>
  <div class="row" style="justify-content:center;gap:8px"><button class="btn sub" id="mbPrev" ${page?'':'disabled'}>◀ 前へ</button><button class="btn sub" id="mbNext" ${page<pages-1?'':'disabled'}>次へ ▶</button></div>`}

function bindList(){const box=$('#mbList');
  box.querySelectorAll('[data-miai]').forEach(b=>b.addEventListener('click',()=>openMiai(b.dataset.miai)));
  box.querySelectorAll('[data-seen]').forEach(a=>a.addEventListener('click',()=>{const S=seen();S[a.dataset.seen]=Date.now();store.set('mb-seen',S);setTimeout(renderList,300)}));
  box.querySelectorAll('[data-copy]').forEach(b=>b.addEventListener('click',async()=>{const g=G.find(x=>x.id===b.dataset.copy);const url=`https://tenhou.net/0/?log=${g.id}&tw=${g.seat}`;
    try{await navigator.clipboard.writeText(url);b.textContent='コピー済み'}catch(e){prompt('このリンクをコピーしてください',url)}setTimeout(()=>b.textContent='リンク',1500)}));
  const pv=$('#mbPrev'),nx=$('#mbNext');if(pv)pv.addEventListener('click',()=>{page--;renderList()});if(nx)nx.addEventListener('click',()=>{page++;renderList()})}
function renderList(){$('#mbList').innerHTML=listHTML();bindList()}

async function openMiai(id){const g=G.find(x=>x.id===id);
  const S=seen();S[id]=Date.now();store.set('mb-seen',S);
  try{const r=await fetch(BASE+'t6/'+id+'.json');if(!r.ok)throw 0;const t=await r.text();
    $('#mine').value=t;if(window.dojoShow)window.dojoShow('t2');history.replaceState(null,'','#mine');
    window.mbSeatHint=g?g.seat:null;$('#load2').click();setTimeout(()=>$('#p2').scrollIntoView({behavior:'smooth',block:'start'}),100)}
  catch(e){alert('牌譜を読み込めませんでした')}}

async function init(){const box=$('#mbBox');if(!box)return;
  try{
    const [g,s,x]=await Promise.all([fetch(BASE+'games.json').then(r=>r.json()),fetch('data/tenhou-stats.json').then(r=>r.json()).catch(()=>null),fetch(BASE+'extra.json').then(r=>r.json()).catch(()=>null)]);
    G=g.games;STATS=s;EXTRA=x;
  }catch(e){box.innerHTML='<p class="note">データを読み込めませんでした。</p>';return}
  const r=[1,2,3,4].map(k=>G.filter(x=>x.rank===k).length);const n=G.length;
  const rates=G.map(x=>x.rate).filter(Boolean);
  $('#mbHead').innerHTML=`<p class="mb-sum"><b>${n}半荘</b>（${esc(G[0].t.slice(0,10))}〜${esc(G[n-1].t.slice(0,10))}・天鳳 鳳凰卓）　平均順位 <b>${((r[0]+2*r[1]+3*r[2]+4*r[3])/n).toFixed(3)}</b>　1着 ${r[0]}・2着 ${r[1]}・3着 ${r[2]}・4着 ${r[3]}　R ${Math.round(Math.min(...rates))}〜${Math.round(Math.max(...rates))}</p>`;
  $('#mbStats').innerHTML=statsHTML()+extraHTML();
  $('#mbFilter').innerHTML=`<label>着順 <select id="mbRank"><option value="0">すべて</option><option value="1">1着</option><option value="2">2着</option><option value="3">3着</option><option value="4">4着</option></select></label>
    <label>並び <select id="mbSort"><option value="new">新しい順</option><option value="old">古い順</option><option value="pts">ptの高い順</option><option value="low">ptの低い順</option></select></label>
    <label>検索 <input type="text" id="mbQ" placeholder="日付・相手の名前" style="width:150px"></label>`;
  $('#mbRank').addEventListener('change',e=>{filt.rank=+e.target.value;page=0;renderList()});
  $('#mbSort').addEventListener('change',e=>{filt.sort=e.target.value;page=0;renderList()});
  $('#mbQ').addEventListener('input',e=>{filt.q=e.target.value.trim();page=0;renderList()});
  renderList();
}
window.mbInit=init;
if(document.readyState!=='loading')init();else document.addEventListener('DOMContentLoaded',init);
})();
