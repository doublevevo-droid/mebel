'use strict';
importScripts('./data.js');

const DATA = globalThis.CATALOG_DATA || [];
const META = globalThis.CATALOG_META || {types:[],collections:[]};
const IDX = {code:0,name:1,price:2,unit:3,weight:4,type:5,collection:6};
const norm = value => String(value ?? '').toLowerCase().replaceAll('ё','е').replace(/[×*]/g,'х').replace(/[^a-zа-я0-9]+/gi,' ').trim().replace(/\s+/g,' ');
const unique = arr => [...new Set(arr.filter(Boolean))];

const EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
const RU = 'йцукенгшщзхъфывапролджэячсмитьбюё';
const enToRu = Object.fromEntries([...EN].map((c,i)=>[c,RU[i]]));
const ruToEn = Object.fromEntries([...RU].map((c,i)=>[c,EN[i]]));
const swapLayout = (text,map) => [...text.toLowerCase()].map(c=>map[c] ?? c).join('');

const SYNONYMS = {
  'гардероб':'шкаф','гардеробный':'шкаф','шкап':'шкаф','шкав':'шкаф','шакф':'шкаф','шаф':'шкаф','шкафчик':'шкаф',
  'тумбочка':'тумба','тумбочки':'тумба','комот':'комод','камод':'комод','комад':'комод','коммот':'комод','коммод':'комод',
  'кухонный':'кухня','кухонная':'кухня','кухонные':'кухня','кухон':'кухня',
  'кроватька':'кровать','кроватка':'кровать','кровати':'кровать',
  'столик':'стол','столы':'стол','столешка':'столешница',
  'полочка':'полка','полки':'полка','стелаж':'стеллаж',
  'прихожка':'прихожая','гостинка':'гостиная','детская':'детский',
  'фасадик':'фасад','фасады':'фасад','пеналчик':'пенал'
};
const canonicalToken = t => SYNONYMS[t] || t;

const RECORDS = DATA.map((p,index) => {
  const type = META.types[p[IDX.type]] || 'Прочее';
  const collection = META.collections[p[IDX.collection]] || 'Без коллекции';
  const name = norm(p[IDX.name]);
  const code = norm(p[IDX.code]);
  const typeNorm = norm(type);
  const collectionNorm = norm(collection);
  const blob = `${name} ${code} ${typeNorm} ${collectionNorm}`;
  return {index,name,code,type,typeNorm,collection,collectionNorm,blob,tokens:unique(blob.split(' '))};
});

const codeMap = new Map();
RECORDS.forEach(r => { if(r.code) codeMap.set(r.code,r.index); });

function queryVariants(input){
  const original = norm(input);
  if(!original) return [{text:'',kind:'original'}];
  const variants = [{text:original,kind:'original'}];
  const ru = norm(swapLayout(original,enToRu));
  const en = norm(swapLayout(original,ruToEn));
  if(ru && ru !== original) variants.push({text:ru,kind:'layout'});
  if(en && en !== original) variants.push({text:en,kind:'layout'});
  const synonym = original.split(' ').map(canonicalToken).join(' ');
  if(synonym !== original) variants.push({text:synonym,kind:'synonym'});
  return unique(variants.map(v=>`${v.text}|${v.kind}`)).map(x=>{const [text,kind]=x.split('|');return {text,kind,tokens:text.split(' ').filter(Boolean)}});
}

function boundedDistance(a,b,max){
  // Ограниченное расстояние Дамерау—Левенштейна: учитывает замену,
  // пропуск, лишний символ и перестановку соседних букв (например, «шакф»).
  if(a===b) return 0;
  if(Math.abs(a.length-b.length)>max) return max+1;
  if(!a.length || !b.length) return Math.max(a.length,b.length);
  let prevPrev = null;
  let prev = new Uint8Array(b.length+1), cur = new Uint8Array(b.length+1);
  for(let j=0;j<=b.length;j++) prev[j]=j;
  for(let i=1;i<=a.length;i++){
    cur[0]=i; let rowMin=cur[0];
    for(let j=1;j<=b.length;j++){
      const cost=a[i-1]===b[j-1]?0:1;
      let value=Math.min(cur[j-1]+1,prev[j]+1,prev[j-1]+cost);
      if(prevPrev && i>1 && j>1 && a[i-1]===b[j-2] && a[i-2]===b[j-1]){
        value=Math.min(value,prevPrev[j-2]+1);
      }
      cur[j]=value;
      if(value<rowMin) rowMin=value;
    }
    if(rowMin>max) return max+1;
    prevPrev=prev;
    prev=cur;
    cur=new Uint8Array(b.length+1);
  }
  return prev[b.length];
}

function tokenScore(term, record){
  if(record.code === term) return {score:0,fuzzy:false};
  if(record.name === term) return {score:1,fuzzy:false};
  if(record.name.startsWith(term)) return {score:3,fuzzy:false};
  if(record.code.startsWith(term)) return {score:4,fuzzy:false};
  const pos=record.blob.indexOf(term);
  if(pos>=0) return {score:8+Math.min(12,pos/70),fuzzy:false};
  let best=999;
  for(const token of record.tokens){
    if((term.length>=3&&token.startsWith(term))||(token.length>=3&&term.startsWith(token)&&term.length-token.length<=3)) best=Math.min(best,12+Math.abs(token.length-term.length));
  }
  if(best<999) return {score:best,fuzzy:false};
  if(term.length<4) return null;
  const max=term.length>=8?2:1;
  for(const token of record.tokens){
    if(Math.abs(token.length-term.length)>max || token[0]!==term[0]) continue;
    const d=boundedDistance(term,token,max);
    if(d<=max) best=Math.min(best,24+d*5+Math.abs(token.length-term.length));
  }
  return best<999?{score:best,fuzzy:true}:null;
}

function recordScore(record,variants){
  let best=null;
  for(const variant of variants){
    if(!variant.text) return {score:record.index,kind:'original',fuzzy:false,variant:''};
    let score=variant.kind==='original'?0:variant.kind==='synonym'?7:11;
    let fuzzy=false, synonym=false, ok=true;
    for(const rawTerm of variant.tokens){
      const term=canonicalToken(rawTerm);
      synonym ||= term!==rawTerm;
      const result=tokenScore(term,record);
      if(!result){ok=false;break;}
      score+=result.score; fuzzy ||= result.fuzzy;
    }
    if(!ok) continue;
    if(record.name===variant.text) score-=20;
    if(record.code===variant.text) score-=22;
    const corrected=variant.tokens.map(canonicalToken).join(' ');
    if(!best || score<best.score) best={score,kind:variant.kind,fuzzy,synonym,variant:corrected||variant.text};
  }
  return best;
}

function basePass(p,filters,{ignoreType=false,ignoreCollection=false}={}){
  const price=Number(p[IDX.price])||0;
  if(price<filters.min || price>filters.max) return false;
  const type=META.types[p[IDX.type]] || 'Прочее';
  const collection=META.collections[p[IDX.collection]] || 'Без коллекции';
  if(!ignoreType && filters.types?.length && !filters.types.includes(type)) return false;
  if(!ignoreCollection && filters.collection && collection!==filters.collection) return false;
  if(filters.favoritesOnly && !filters.favorites?.includes(`${p[IDX.code]}|${p[IDX.name]}`)) return false;
  if(filters.withWeight && !(Number(p[IDX.weight])>0)) return false;
  return true;
}

function matchesQuery(index,variants){return recordScore(RECORDS[index],variants)}

function search(message){
  const filters=message.filters;
  const variants=queryVariants(filters.q);
  const scored=[];
  let usedFuzzy=false,usedLayout=false,usedSynonym=false,bestVariant='',bestVariantScore=Infinity;
  for(let i=0;i<DATA.length;i++){
    const p=DATA[i];
    if(!basePass(p,filters)) continue;
    const result=matchesQuery(i,variants);
    if(!result) continue;
    scored.push([i,result.score]);
    if(result.score<bestVariantScore){
      bestVariantScore=result.score;bestVariant=result.variant;
      usedFuzzy=result.fuzzy;usedLayout=result.kind==='layout';usedSynonym=result.kind==='synonym'||result.synonym;
    }
  }
  const sort=filters.sort;
  if(sort==='priceAsc') scored.sort((a,b)=>DATA[a[0]][IDX.price]-DATA[b[0]][IDX.price]);
  else if(sort==='priceDesc') scored.sort((a,b)=>DATA[b[0]][IDX.price]-DATA[a[0]][IDX.price]);
  else if(sort==='nameAsc') scored.sort((a,b)=>String(DATA[a[0]][IDX.name]).localeCompare(String(DATA[b[0]][IDX.name]),'ru'));
  else if(filters.q) scored.sort((a,b)=>a[1]-b[1] || DATA[a[0]][IDX.price]-DATA[b[0]][IDX.price]);

  const typeCounts=new Array(META.types.length).fill(0);
  const collectionCounts=new Array(META.collections.length).fill(0);
  for(let i=0;i<DATA.length;i++){
    const p=DATA[i];
    if(basePass(p,filters,{ignoreType:true}) && matchesQuery(i,variants)) typeCounts[p[IDX.type]]++;
    if(basePass(p,filters,{ignoreCollection:true}) && matchesQuery(i,variants)) collectionCounts[p[IDX.collection]]++;
  }

  return {indices:scored.map(x=>x[0]),typeCounts,collectionCounts,usedFuzzy,usedLayout,usedSynonym,bestVariant};
}

function suggestions(q){
  const variants=queryVariants(q);
  const scored=[];
  for(let i=0;i<RECORDS.length;i++){
    const r=recordScore(RECORDS[i],variants);
    if(r) scored.push([i,r.score]);
  }
  scored.sort((a,b)=>a[1]-b[1] || DATA[a[0]][IDX.price]-DATA[b[0]][IDX.price]);
  const products=scored.slice(0,7).map(([index])=>index);
  const nq=norm(q);
  const collections=META.collections.map((name,index)=>({name,index,norm:norm(name)})).filter(x=>x.norm.includes(nq)||boundedDistance(nq,x.norm,2)<=2).slice(0,4).map(x=>x.index);
  const types=META.types.map((name,index)=>({name,index,norm:norm(name)})).filter(x=>x.norm.includes(nq)||boundedDistance(nq,x.norm,2)<=2).slice(0,3).map(x=>x.index);
  return {products,collections,types};
}

function histogram(){
  const bins=28, counts=new Array(bins).fill(0);
  const min=META.minPrice||0,max=META.maxPrice||1,span=max-min||1;
  for(const p of DATA){const price=Number(p[IDX.price])||0;const x=Math.min(bins-1,Math.max(0,Math.floor((price-min)/span*bins)));counts[x]++;}
  return counts;
}

self.postMessage({type:'ready',count:DATA.length,histogram:histogram()});
self.onmessage=e=>{
  const {type,id}=e.data||{};
  try{
    if(type==='search') self.postMessage({type:'searchResult',id,preview:Boolean(e.data.preview),...search(e.data)});
    else if(type==='suggest') self.postMessage({type:'suggestResult',id,...suggestions(e.data.q||'')});
  }catch(error){self.postMessage({type:'error',id,message:error?.message||String(error)});}
};
