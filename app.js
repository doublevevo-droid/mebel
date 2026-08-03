(() => {
  'use strict';

  const DATA = globalThis.CATALOG_DATA || [];
  const META = globalThis.CATALOG_META || {types:[],collections:[],typeCounts:[],collectionCounts:[]};
  const IMAGES = globalThis.PRODUCT_IMAGES || {};
  const CONFIG = globalThis.APP_CONFIG || {};
  const IDX = {code:0,name:1,price:2,unit:3,weight:4,type:5,collection:6};
  const $ = (selector, root=document) => root.querySelector(selector);
  const $$ = (selector, root=document) => [...root.querySelectorAll(selector)];
  const money = new Intl.NumberFormat('ru-RU', {style:'currency',currency:'RUB',maximumFractionDigits:0});
  const number = new Intl.NumberFormat('ru-RU');
  const norm = value => String(value ?? '').toLowerCase().replaceAll('ё','е').replace(/[×*]/g,'х').replace(/[^a-zа-я0-9]+/gi,' ').trim().replace(/\s+/g,' ');
  const escapeHTML = value => String(value ?? '').replace(/[&<>'"]/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[char]));
  const escapeRegExp = value => String(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const productKey = product => `${product[IDX.code]}|${product[IDX.name]}`;
  const typeName = product => META.types[product[IDX.type]] || 'Прочее';
  const collectionName = product => META.collections[product[IDX.collection]] || 'Без коллекции';
  const initials = text => String(text).split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join('').toUpperCase();
  const colors = ['#246bfd','#00a67e','#8b5cf6','#e87920','#d946ef','#0ea5e9','#ef4444','#84a512','#f59e0b','#64748b','#ec4899','#14b8a6','#7c3aed','#6b7280'];
  const minBound = Number(META.minPrice) || 0;
  const maxBound = Number(META.maxPrice) || 100000;
  const productIndexByKey = new Map(DATA.map((product,index)=>[productKey(product),index]));
  const productIndexByCode = new Map(DATA.map((product,index)=>[String(product[IDX.code]),index]));

  // Тот же устойчивый поиск используется как резервный режим, когда Web Worker
  // недоступен (например, при открытии index.html напрямую через file://).
  const SEARCH_ALIASES = {
    'гардероб':'шкаф','гардеробный':'шкаф','шкап':'шкаф','шкав':'шкаф','шакф':'шкаф','шаф':'шкаф','шкафчик':'шкаф',
    'тумбочка':'тумба','тумбочки':'тумба','комот':'комод','камод':'комод','комад':'комод','коммот':'комод','коммод':'комод',
    'кухонный':'кухня','кухонная':'кухня','кухонные':'кухня','кухон':'кухня',
    'кроватька':'кровать','кроватка':'кровать','кровати':'кровать',
    'столик':'стол','столы':'стол','столешка':'столешница',
    'полочка':'полка','полки':'полка','стелаж':'стеллаж',
    'прихожка':'прихожая','гостинка':'гостиная','детская':'детский',
    'фасадик':'фасад','фасады':'фасад','пеналчик':'пенал'
  };
  const SEARCH_EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
  const SEARCH_RU = 'йцукенгшщзхъфывапролджэячсмитьбюё';
  const SEARCH_EN_TO_RU = Object.fromEntries([...SEARCH_EN].map((char,index)=>[char,SEARCH_RU[index]]));
  const SEARCH_RU_TO_EN = Object.fromEntries([...SEARCH_RU].map((char,index)=>[char,SEARCH_EN[index]]));
  const canonicalSearchToken = token => SEARCH_ALIASES[token] || token;
  const swapSearchLayout = (text,map) => [...String(text).toLowerCase()].map(char=>map[char] ?? char).join('');
  const uniqueSearchValues = values => [...new Set(values.filter(Boolean))];

  function searchQueryVariants(input){
    const original=norm(input);
    if(!original)return [{text:'',kind:'original',tokens:[]}];
    const variants=[{text:original,kind:'original'}];
    const russian=norm(swapSearchLayout(original,SEARCH_EN_TO_RU));
    const english=norm(swapSearchLayout(original,SEARCH_RU_TO_EN));
    if(russian&&russian!==original)variants.push({text:russian,kind:'layout'});
    if(english&&english!==original)variants.push({text:english,kind:'layout'});
    const synonym=original.split(' ').map(canonicalSearchToken).join(' ');
    if(synonym!==original)variants.push({text:synonym,kind:'synonym'});
    return uniqueSearchValues(variants.map(item=>`${item.text}|${item.kind}`)).map(value=>{
      const separator=value.lastIndexOf('|');
      const text=value.slice(0,separator),kind=value.slice(separator+1);
      return {text,kind,tokens:text.split(' ').filter(Boolean)};
    });
  }

  function boundedSearchDistance(a,b,max){
    if(a===b)return 0;
    if(Math.abs(a.length-b.length)>max)return max+1;
    if(!a.length||!b.length)return Math.max(a.length,b.length);
    let previousPrevious=null;
    let previous=new Uint8Array(b.length+1),current=new Uint8Array(b.length+1);
    for(let column=0;column<=b.length;column++)previous[column]=column;
    for(let row=1;row<=a.length;row++){
      current[0]=row;let rowMinimum=current[0];
      for(let column=1;column<=b.length;column++){
        const cost=a[row-1]===b[column-1]?0:1;
        let value=Math.min(current[column-1]+1,previous[column]+1,previous[column-1]+cost);
        if(previousPrevious&&row>1&&column>1&&a[row-1]===b[column-2]&&a[row-2]===b[column-1]){
          value=Math.min(value,previousPrevious[column-2]+1);
        }
        current[column]=value;rowMinimum=Math.min(rowMinimum,value);
      }
      if(rowMinimum>max)return max+1;
      previousPrevious=previous;previous=current;current=new Uint8Array(b.length+1);
    }
    return previous[b.length];
  }

  const fallbackSearchRecords=DATA.map((product,index)=>{
    const name=norm(product[IDX.name]),code=norm(product[IDX.code]);
    const blob=`${name} ${code} ${norm(typeName(product))} ${norm(collectionName(product))}`;
    return {index,name,code,blob,tokens:uniqueSearchValues(blob.split(' '))};
  });

  function fallbackTokenScore(term,record){
    if(record.code===term)return {score:0,fuzzy:false};
    if(record.name===term)return {score:1,fuzzy:false};
    if(record.name.startsWith(term))return {score:3,fuzzy:false};
    if(record.code.startsWith(term))return {score:4,fuzzy:false};
    const position=record.blob.indexOf(term);
    if(position>=0)return {score:8+Math.min(12,position/70),fuzzy:false};
    let best=Infinity;
    for(const token of record.tokens){
      if((term.length>=3&&token.startsWith(term))||(token.length>=3&&term.startsWith(token)&&term.length-token.length<=3))best=Math.min(best,12+Math.abs(token.length-term.length));
    }
    if(Number.isFinite(best))return {score:best,fuzzy:false};
    if(term.length<4)return null;
    const maximum=term.length>=8?2:1;
    for(const token of record.tokens){
      if(Math.abs(token.length-term.length)>maximum||token[0]!==term[0])continue;
      const distance=boundedSearchDistance(term,token,maximum);
      if(distance<=maximum)best=Math.min(best,24+distance*5+Math.abs(token.length-term.length));
    }
    return Number.isFinite(best)?{score:best,fuzzy:true}:null;
  }

  function fallbackRecordScore(record,variants){
    let best=null;
    for(const variant of variants){
      if(!variant.text)return {score:record.index,kind:'original',fuzzy:false,synonym:false,variant:''};
      let score=variant.kind==='original'?0:variant.kind==='synonym'?7:11;
      let fuzzy=false,synonym=false,matched=true;
      for(const rawTerm of variant.tokens){
        const term=canonicalSearchToken(rawTerm);synonym ||= term!==rawTerm;
        const result=fallbackTokenScore(term,record);
        if(!result){matched=false;break;}
        score+=result.score;fuzzy ||= result.fuzzy;
      }
      if(!matched)continue;
      if(record.name===variant.text)score-=20;
      if(record.code===variant.text)score-=22;
      const corrected=variant.tokens.map(canonicalSearchToken).join(' ');
      if(!best||score<best.score)best={score,kind:variant.kind,fuzzy,synonym,variant:corrected||variant.text};
    }
    return best;
  }

  const store = {
    get(key, fallback){try{return JSON.parse(localStorage.getItem(key)) ?? fallback}catch{return fallback}},
    set(key, value){try{localStorage.setItem(key,JSON.stringify(value))}catch{}},
    remove(key){try{localStorage.removeItem(key)}catch{}}
  };
  const track = (name, props={}) => globalThis.AppAnalytics?.track?.(name, props);
  const debounce = (fn, delay=120) => {let timer;return (...args)=>{clearTimeout(timer);timer=setTimeout(()=>fn(...args),delay)}};
  const params = new URLSearchParams(location.search);
  const initialTypes = (params.get('type') || '').split(',').filter(type=>META.types.includes(type));

  const state = {
    q:params.get('q') || '',
    min:Math.max(minBound,Number(params.get('min')) || minBound),
    max:Math.min(maxBound,Number(params.get('max')) || maxBound),
    types:new Set(initialTypes),
    collection:META.collections.includes(params.get('collection')) ? params.get('collection') : '',
    sort:['relevance','priceAsc','priceDesc','nameAsc'].includes(params.get('sort')) ? params.get('sort') : 'relevance',
    view:params.get('view') || store.get('view','grid'),
    favoritesOnly:params.get('fav') === '1',
    withWeight:params.get('weight') === '1',
    favorites:new Set(store.get('favorites',[])),
    compare:new Set(store.get('compare',[])),
    recent:store.get('recentProducts',[]),
    filtered:[],
    typeCounts:[...(META.typeCounts || [])],
    collectionCounts:[...(META.collectionCounts || [])],
    limit:48,
    suggestionIndex:-1,
    currentProductIndex:null,
    workerReady:false,
    searching:false,
    searchMeta:{usedFuzzy:false,usedLayout:false,usedSynonym:false,bestVariant:''}
  };
  if(state.min>state.max) [state.min,state.max]=[state.max,state.min];

  const els = {
    hero:$('#hero'),stickySearch:$('#stickySearch'),stickyInput:$('#stickySearchInput'),stickyClear:$('#stickyClear'),
    search:$('#searchInput'),clearSearch:$('#clearSearch'),suggestions:$('#searchSuggestions'),searchWrap:$('#searchWrap'),voice:$('#voiceSearch'),queryHelper:$('#queryHelper'),
    minInput:$('#minPriceInput'),maxInput:$('#maxPriceInput'),minRange:$('#minPriceRange'),maxRange:$('#maxPriceRange'),rangeDual:$('#rangeDual'),histogram:$('#priceHistogram'),
    typeFilter:$('#typeFilter'),collectionSearch:$('#collectionSearch'),collectionOptions:$('#collectionOptions'),clearCollection:$('#clearCollection'),sort:$('#sortSelect'),
    grid:$('#productGrid'),count:$('#resultCount'),load:$('#loadMore'),empty:$('#emptyState'),emptyText:$('#emptyText'),status:$('#searchStatus'),
    activeFilters:$('#activeFilters'),favoritesOnly:$('#favoritesOnly'),withWeight:$('#withWeight'),favCount:$('#favoritesCount'),compareCount:$('#compareCount'),
    compareBar:$('#compareBar'),compareMini:$('#compareMini'),compareSummary:$('#compareSummary'),compareDialog:$('#compareDialog'),compareTable:$('#compareTable'),
    productDialog:$('#productDialog'),productBody:$('#productDialogBody'),productPrev:$('#productPrev'),productNext:$('#productNext'),
    filtersPanel:$('#filtersPanel'),filtersBackdrop:$('#filtersBackdrop'),applyCount:$('#applyResultCount'),toast:$('#toast'),recentSection:$('#recentSection'),recentRow:$('#recentRow'),
    quickTypes:$('#quickTypes'),quickTypesShell:$('#quickTypesShell'),quickTypesPrev:$('#quickTypesPrev'),quickTypesNext:$('#quickTypesNext'),openFiltersButton:$('#openFilters')
  };

  let worker;
  let workerFailed=false;
  let searchId=0;
  let suggestId=0;
  let latestSearchId=0;
  let latestSuggestId=0;
  let toastTimer;
  let mobileSnapshot=null;
  let mobileScrollY=0;
  let quickTypePointerStart=null;
  let quickTypeDragged=false;
  let pendingInitialProduct=params.get('product') || '';
  let reloading=false;

  function init(){
    setMeta();
    setupPrice();
    setupTypes();
    setupQuickTypes();
    setupQuickTypeScroller();
    setupCollection();
    bindEvents();
    applyTheme();
    setView(state.view,false);
    syncAllControls();
    updateCounters();
    updateCompareUI();
    renderRecent();
    renderSkeletons();
    setupWorker();
    setupStickySearch();
    setupVoice();
    setupServiceWorker();
    restoreScroll();
  }

  function setMeta(){
    $('#updatedLabel').textContent=`цены от ${META.updated || 'последнего обновления'}`;
    $('#heroProducts').textContent=number.format(META.count || DATA.length);
    $('#heroTypes').textContent=number.format(META.types.length);
    $('#heroMedian').textContent=money.format(META.medianPrice || 0);
    document.documentElement.style.setProperty('--catalog-count',DATA.length);
  }

  function setupWorker(){
    if(!('Worker' in window)){workerFailed=true;runFallbackSearch(false);return;}
    try{
      worker=new Worker('./search-worker.js?v=20260804-mobile-fix-2');
      worker.onmessage=handleWorkerMessage;
      worker.onerror=()=>{workerFailed=true;els.status.textContent='Упрощённый режим поиска';runFallbackSearch(false)};
    }catch{
      workerFailed=true;runFallbackSearch(false);
    }
  }

  function handleWorkerMessage(event){
    const message=event.data || {};
    if(message.type==='ready'){
      state.workerReady=true;
      renderHistogram(message.histogram || []);
      requestSearch(false,'initial');
      return;
    }
    if(message.type==='searchResult'){
      if(message.id!==latestSearchId) return;
      applySearchResult(message,Boolean(message.preview));
      return;
    }
    if(message.type==='suggestResult'){
      if(message.id!==latestSuggestId) return;
      renderSuggestions(message);
      return;
    }
    if(message.type==='error'){
      workerFailed=true;
      runFallbackSearch(false);
    }
  }

  function getSearchFilters(){
    return {q:state.q,min:state.min,max:state.max,types:[...state.types],collection:state.collection,sort:state.sort,favoritesOnly:state.favoritesOnly,withWeight:state.withWeight,favorites:[...state.favorites]};
  }

  function requestSearch(preview=false, reason='filter'){
    setFilterSummaries();
    if(workerFailed){runFallbackSearch(preview);return;}
    if(!state.workerReady) return;
    const id=++searchId;
    latestSearchId=id;
    state.searching=true;
    if(!preview){els.status.textContent='Поиск…';els.grid.setAttribute('aria-busy','true');}
    worker.postMessage({type:'search',id,preview,filters:getSearchFilters()});
    if(reason!=='initial') track('filter_change',{reason,query:state.q ? 'yes':'no'});
  }

  function applySearchResult(result, preview){
    state.searching=false;
    state.typeCounts=result.typeCounts || state.typeCounts;
    state.collectionCounts=result.collectionCounts || state.collectionCounts;
    updateFacetCounts();
    if(preview){
      els.applyCount.textContent=number.format(result.indices.length);
      $('#mobileFilterSummary').textContent=`Подходят ${number.format(result.indices.length)} товаров`;
      return;
    }
    state.filtered=result.indices || [];
    state.searchMeta={usedFuzzy:result.usedFuzzy,usedLayout:result.usedLayout,usedSynonym:result.usedSynonym,bestVariant:result.bestVariant};
    state.limit=Math.max(48,Math.min(state.limit,state.filtered.length || 48));
    els.grid.removeAttribute('aria-busy');
    els.status.textContent='';
    els.count.textContent=number.format(state.filtered.length);
    els.applyCount.textContent=number.format(state.filtered.length);
    renderActiveFilters();
    renderProducts();
    renderQueryHelper();
    updateURL();
    if(state.q){rememberSearch(state.q);track('search',{results:state.filtered.length,zero:state.filtered.length===0,fuzzy:Boolean(result.usedFuzzy||result.usedLayout||result.usedSynonym)});}
    if(pendingInitialProduct){
      const index=productIndexByCode.get(pendingInitialProduct);
      pendingInitialProduct='';
      if(index!==undefined) openProduct(index,false);
    }
  }

  function runFallbackSearch(preview){
    const variants=searchQueryVariants(state.q),scored=[];
    let usedFuzzy=false,usedLayout=false,usedSynonym=false,bestVariant='',bestVariantScore=Infinity;
    for(let index=0;index<DATA.length;index++){
      const product=DATA[index],price=Number(product[IDX.price])||0,key=productKey(product);
      if(price<state.min||price>state.max)continue;
      if(state.types.size&&!state.types.has(typeName(product)))continue;
      if(state.collection&&collectionName(product)!==state.collection)continue;
      if(state.favoritesOnly&&!state.favorites.has(key))continue;
      if(state.withWeight&&!(Number(product[IDX.weight])>0))continue;
      const result=fallbackRecordScore(fallbackSearchRecords[index],variants);
      if(!result)continue;
      scored.push([index,result.score]);
      if(result.score<bestVariantScore){
        bestVariantScore=result.score;bestVariant=result.variant;
        usedFuzzy=result.fuzzy;usedLayout=result.kind==='layout';usedSynonym=result.kind==='synonym'||result.synonym;
      }
    }
    if(state.sort==='priceAsc')scored.sort((a,b)=>DATA[a[0]][IDX.price]-DATA[b[0]][IDX.price]);
    else if(state.sort==='priceDesc')scored.sort((a,b)=>DATA[b[0]][IDX.price]-DATA[a[0]][IDX.price]);
    else if(state.sort==='nameAsc')scored.sort((a,b)=>String(DATA[a[0]][IDX.name]).localeCompare(String(DATA[b[0]][IDX.name]),'ru'));
    else if(state.q)scored.sort((a,b)=>a[1]-b[1]||DATA[a[0]][IDX.price]-DATA[b[0]][IDX.price]);
    applySearchResult({indices:scored.map(item=>item[0]),typeCounts:META.typeCounts,collectionCounts:META.collectionCounts,usedFuzzy,usedLayout,usedSynonym,bestVariant},preview);
  }

  function setupPrice(){
    const step=Math.max(1,Math.round((maxBound-minBound)/1200));
    for(const range of [els.minRange,els.maxRange]){range.min=minBound;range.max=maxBound;range.step=step;}
    const presets=[['до 1 000',minBound,1000],['1–5 тыс.',1000,5000],['5–15 тыс.',5000,15000],['15–40 тыс.',15000,40000],['от 40 тыс.',40000,maxBound]];
    $('#pricePresets').innerHTML=presets.map(([label,min,max])=>`<button type="button" data-min="${min}" data-max="${max}">${label}</button>`).join('');
  }

  function renderHistogram(values){
    if(!values.length){els.histogram.hidden=true;return;}
    const max=Math.max(...values,1);
    els.histogram.innerHTML=values.map(value=>`<i style="height:${Math.max(5,Math.round(value/max*100))}%"></i>`).join('');
    updateHistogramRange();
  }

  function updateHistogramRange(){
    const bars=$$('i',els.histogram),from=(state.min-minBound)/(maxBound-minBound||1),to=(state.max-minBound)/(maxBound-minBound||1);
    bars.forEach((bar,index)=>{const point=index/(bars.length-1||1);bar.classList.toggle('is-out',point<from||point>to)});
  }

  function setupTypes(){
    els.typeFilter.innerHTML=META.types.map((type,index)=>`<label class="check-row"><input type="checkbox" value="${escapeHTML(type)}"><span class="fake-check"></span><span>${escapeHTML(type)}</span><small data-type-count="${index}">${number.format(state.typeCounts[index] || 0)}</small></label>`).join('');
  }

  function setupQuickTypes(){
    els.quickTypes.innerHTML=META.types.map(type=>`<button class="quick-chip" type="button" data-type="${escapeHTML(type)}">${escapeHTML(type)}</button>`).join('');
    requestAnimationFrame(updateQuickTypeScroller);
  }

  function setupQuickTypeScroller(){
    const scrollStep=direction=>{
      const distance=Math.max(220,Math.round(els.quickTypes.clientWidth*.72));
      els.quickTypes.scrollBy({left:distance*direction,behavior:'smooth'});
    };
    els.quickTypesPrev.addEventListener('click',()=>scrollStep(-1));
    els.quickTypesNext.addEventListener('click',()=>scrollStep(1));
    els.quickTypes.addEventListener('scroll',()=>requestAnimationFrame(updateQuickTypeScroller),{passive:true});
    els.quickTypes.addEventListener('keydown',event=>{
      if(event.key==='ArrowRight'){event.preventDefault();scrollStep(1)}
      else if(event.key==='ArrowLeft'){event.preventDefault();scrollStep(-1)}
      else if(event.key==='Home'){event.preventDefault();els.quickTypes.scrollTo({left:0,behavior:'smooth'})}
      else if(event.key==='End'){event.preventDefault();els.quickTypes.scrollTo({left:els.quickTypes.scrollWidth,behavior:'smooth'})}
    });
    els.quickTypes.addEventListener('pointerdown',event=>{
      if(event.pointerType==='mouse')return;
      quickTypePointerStart={x:event.clientX,y:event.clientY};quickTypeDragged=false;
    },{passive:true});
    els.quickTypes.addEventListener('pointermove',event=>{
      if(!quickTypePointerStart)return;
      if(Math.abs(event.clientX-quickTypePointerStart.x)>8||Math.abs(event.clientY-quickTypePointerStart.y)>8)quickTypeDragged=true;
    },{passive:true});
    const finishPointer=()=>{setTimeout(()=>{quickTypePointerStart=null;quickTypeDragged=false},0)};
    els.quickTypes.addEventListener('pointerup',finishPointer,{passive:true});
    els.quickTypes.addEventListener('pointercancel',finishPointer,{passive:true});
    addEventListener('resize',debounce(updateQuickTypeScroller,80),{passive:true});
    if('ResizeObserver' in window)new ResizeObserver(updateQuickTypeScroller).observe(els.quickTypes);
  }

  function updateQuickTypeScroller(){
    const max=Math.max(0,els.quickTypes.scrollWidth-els.quickTypes.clientWidth);
    const overflow=max>4;
    els.quickTypesShell.classList.toggle('has-overflow',overflow);
    els.quickTypesShell.classList.toggle('is-at-start',!overflow||els.quickTypes.scrollLeft<=3);
    els.quickTypesShell.classList.toggle('is-at-end',!overflow||els.quickTypes.scrollLeft>=max-3);
    els.quickTypesPrev.disabled=!overflow||els.quickTypes.scrollLeft<=3;
    els.quickTypesNext.disabled=!overflow||els.quickTypes.scrollLeft>=max-3;
  }

  function setupCollection(){
    els.collectionSearch.value=state.collection;
  }

  function renderCollectionOptions(query=''){
    const q=norm(query);
    const rows=META.collections.map((name,index)=>({name,index,count:state.collectionCounts[index] || 0})).filter(item=>!q||norm(item.name).includes(q)).sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'ru'));
    els.collectionOptions.innerHTML=rows.length?rows.map(item=>`<button class="collection-option ${state.collection===item.name?'is-selected':''}" type="button" role="option" aria-selected="${state.collection===item.name}" data-collection="${escapeHTML(item.name)}"><span>${highlight(item.name,query)}</span><small>${number.format(item.count)}</small></button>`).join(''):'<div class="collection-empty">Коллекции не найдены</div>';
  }

  function updateFacetCounts(){
    $$('[data-type-count]',els.typeFilter).forEach(node=>{node.textContent=number.format(state.typeCounts[Number(node.dataset.typeCount)] || 0)});
    if(!els.collectionOptions.hidden)renderCollectionOptions(els.collectionSearch.value);
  }

  function syncAllControls(){
    els.search.value=state.q;els.stickyInput.value=state.q;els.sort.value=state.sort;
    els.favoritesOnly.checked=state.favoritesOnly;els.withWeight.checked=state.withWeight;
    syncPrice();syncTypeInputs();syncQuickTypes();syncCollection();setFilterSummaries();
    els.clearSearch.classList.toggle('is-hidden',!state.q);
  }

  function syncPrice(){
    els.minInput.value=state.min;els.maxInput.value=state.max;els.minRange.value=state.min;els.maxRange.value=state.max;
    const span=maxBound-minBound||1,from=(state.min-minBound)/span*100,to=(state.max-minBound)/span*100;
    els.rangeDual.style.setProperty('--from',`${Math.max(0,from)}%`);els.rangeDual.style.setProperty('--to',`${Math.min(100,to)}%`);
    updateHistogramRange();
  }
  function syncTypeInputs(){$$('input[type="checkbox"]',els.typeFilter).forEach(input=>input.checked=state.types.has(input.value))}
  function syncQuickTypes(){$$('[data-type]',$('#quickTypes')).forEach(button=>button.classList.toggle('is-active',state.types.has(button.dataset.type)))}
  function syncCollection(){els.collectionSearch.value=state.collection;els.clearCollection.hidden=!state.collection;if(!els.collectionOptions.hidden)renderCollectionOptions('')}
  function parsePrice(value){return Math.max(minBound,Math.min(maxBound,Number(String(value).replace(/\D/g,''))||0))}

  function setFilterSummaries(){
    $('#priceFilterSummary').textContent=state.min===minBound&&state.max===maxBound?'Весь диапазон':`${number.format(state.min)}–${number.format(state.max)} ₽`;
    $('#typeFilterSummary').textContent=state.types.size?`${state.types.size} выбрано`:'Все типы';
    $('#collectionFilterSummary').textContent=state.collection||'Все';
    const extra=Number(state.favoritesOnly)+Number(state.withWeight);$('#extraFilterSummary').textContent=extra?`${extra} выбрано`:'Без ограничений';
  }

  function bindEvents(){
    const queryChanged=debounce(()=>{state.q=els.search.value.trim();state.limit=48;syncSearchInputs('hero');hideQueryHelper();requestSearch(false,'query');requestSuggestions();},100);
    const stickyChanged=debounce(()=>{state.q=els.stickyInput.value.trim();state.limit=48;syncSearchInputs('sticky');requestSearch(false,'query');},100);
    els.search.addEventListener('input',queryChanged);
    els.stickyInput.addEventListener('input',stickyChanged);
    els.search.addEventListener('focus',()=>requestSuggestions(true));
    els.search.addEventListener('keydown',handleSuggestionKeys);
    els.clearSearch.addEventListener('click',clearQuery);
    els.stickyClear.addEventListener('click',clearQuery);
    document.addEventListener('click',event=>{if(!els.searchWrap.contains(event.target))hideSuggestions();if(!$('#collectionCombobox').contains(event.target))hideCollectionOptions()});
    document.addEventListener('keydown',event=>{
      if(((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k')||(event.key==='/'&&!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName))){event.preventDefault();els.search.focus();els.search.select();}
      if(event.key==='Escape'){hideSuggestions();hideCollectionOptions();if(els.filtersPanel.classList.contains('is-open'))closeFilters(true);}
    });

    els.minRange.addEventListener('input',()=>changeRange('min',Number(els.minRange.value),true));
    els.maxRange.addEventListener('input',()=>changeRange('max',Number(els.maxRange.value),true));
    els.minInput.addEventListener('change',()=>changeRange('min',parsePrice(els.minInput.value),false));
    els.maxInput.addEventListener('change',()=>changeRange('max',parsePrice(els.maxInput.value),false));
    const rangePreview=debounce(()=>queueFilterSearch('price'),65);
    function changeRange(which,value,live){if(which==='min')state.min=Math.min(value,state.max);else state.max=Math.max(value,state.min);syncPrice();setFilterSummaries();state.limit=48;live?rangePreview():queueFilterSearch('price')}
    $('#pricePresets').addEventListener('click',event=>{const button=event.target.closest('button');if(!button)return;state.min=Number(button.dataset.min);state.max=Number(button.dataset.max);syncPrice();queueFilterSearch('price_preset')});
    $('#resetPrice').addEventListener('click',()=>{state.min=minBound;state.max=maxBound;syncPrice();queueFilterSearch('price_reset')});

    els.typeFilter.addEventListener('change',event=>{if(!event.target.matches('input'))return;event.target.checked?state.types.add(event.target.value):state.types.delete(event.target.value);state.limit=48;syncQuickTypes();queueFilterSearch('type')});
    $('#clearTypes').addEventListener('click',()=>{state.types.clear();syncTypeInputs();syncQuickTypes();queueFilterSearch('type_reset')});
    els.quickTypes.addEventListener('click',event=>{if(quickTypeDragged)return;const button=event.target.closest('[data-type]');if(!button)return;const type=button.dataset.type;state.types.has(type)?state.types.delete(type):state.types.add(type);syncTypeInputs();syncQuickTypes();button.scrollIntoView({behavior:'smooth',block:'nearest',inline:'center'});state.limit=48;requestSearch(false,'quick_type');$('#catalog').scrollIntoView({behavior:'smooth',block:'start'});});

    els.collectionSearch.addEventListener('focus',()=>showCollectionOptions());
    els.collectionSearch.addEventListener('input',showCollectionOptions);
    els.collectionSearch.addEventListener('keydown',event=>{if(event.key==='Enter'){const first=$('.collection-option',els.collectionOptions);if(first){event.preventDefault();selectCollection(first.dataset.collection)}}else if(event.key==='Escape')hideCollectionOptions()});
    els.collectionOptions.addEventListener('click',event=>{const button=event.target.closest('[data-collection]');if(button)selectCollection(button.dataset.collection)});
    els.clearCollection.addEventListener('click',()=>selectCollection(''));

    els.sort.addEventListener('change',()=>{state.sort=els.sort.value;state.limit=48;requestSearch(false,'sort')});
    els.favoritesOnly.addEventListener('change',()=>{state.favoritesOnly=els.favoritesOnly.checked;state.limit=48;queueFilterSearch('favorites_only')});
    els.withWeight.addEventListener('change',()=>{state.withWeight=els.withWeight.checked;state.limit=48;queueFilterSearch('weight')});
    $('#resetAll').addEventListener('click',()=>resetAll(true));
    $('#mobileResetAll').addEventListener('click',resetFiltersOnly);
    $('#emptyReset').addEventListener('click',()=>resetAll(true));
    $('#emptyShowAll').addEventListener('click',()=>{state.q='';state.limit=48;syncSearchInputs();requestSearch(false,'empty_show_all')});

    $('#gridView').addEventListener('click',()=>setView('grid'));
    $('#listView').addEventListener('click',()=>setView('list'));
    els.load.addEventListener('click',()=>{state.limit+=48;renderProducts();track('load_more',{visible:Math.min(state.limit,state.filtered.length)})});
    els.grid.addEventListener('click',handleCardAction);
    els.recentRow.addEventListener('click',event=>{const button=event.target.closest('[data-index]');if(button)openProduct(Number(button.dataset.index))});
    $('#clearRecent').addEventListener('click',()=>{state.recent=[];store.set('recentProducts',[]);renderRecent()});

    $('#favoritesToggle').addEventListener('click',()=>{if(!state.favoritesOnly&&!state.favorites.size){toast('Избранное пока пусто');return;}state.favoritesOnly=!state.favoritesOnly;els.favoritesOnly.checked=state.favoritesOnly;requestSearch(false,'favorites_top');$('#catalog').scrollIntoView({behavior:'smooth',block:'start'})});
    $('#compareToggle').addEventListener('click',openCompare);
    $('#openCompare').addEventListener('click',openCompare);
    $('#clearCompare').addEventListener('click',clearCompare);
    els.compareMini.addEventListener('click',event=>{const button=event.target.closest('[data-key]');if(button){state.compare.delete(button.dataset.key);persistCompare();updateCompareUI();renderProducts()}});
    els.compareTable.addEventListener('click',event=>{const button=event.target.closest('[data-remove-compare]');if(button){state.compare.delete(button.dataset.removeCompare);persistCompare();updateCompareUI();renderCompare();renderProducts()}});

    $('#shareSearch').addEventListener('click',shareSearch);
    $('#exportCsv').addEventListener('click',exportCsv);
    $('#themeToggle').addEventListener('click',toggleTheme);
    els.openFiltersButton.addEventListener('click',openFilters);
    $('#closeFilters').addEventListener('click',()=>closeFilters(true));
    els.filtersBackdrop.addEventListener('click',()=>closeFilters(true));
    $('#applyFilters').addEventListener('click',applyMobileFilters);
    $('#backToTop').addEventListener('click',()=>scrollTo({top:0,behavior:'smooth'}));
    addEventListener('scroll',debounce(()=>{$('#backToTop').classList.toggle('is-visible',scrollY>700);saveScroll()},80),{passive:true});

    els.productBody.addEventListener('click',handleProductDialogAction);
    els.productPrev.addEventListener('click',()=>navigateProduct(-1));
    els.productNext.addEventListener('click',()=>navigateProduct(1));
    els.productDialog.addEventListener('close',closeProductRoute);
    $('#reloadApp').addEventListener('click',activateWaitingWorker);
  }

  function queueFilterSearch(reason){setFilterSummaries();if(isMobileFilterEditing())requestSearch(true,reason);else requestSearch(false,reason)}
  function isMobileFilterEditing(){return matchMedia('(max-width:900px)').matches&&els.filtersPanel.classList.contains('is-open')}

  function selectCollection(collection){state.collection=collection;hideCollectionOptions();syncCollection();state.limit=48;queueFilterSearch('collection')}
  function showCollectionOptions(){renderCollectionOptions(els.collectionSearch.value);els.collectionOptions.hidden=false;els.collectionSearch.setAttribute('aria-expanded','true')}
  function hideCollectionOptions(){els.collectionOptions.hidden=true;els.collectionSearch.setAttribute('aria-expanded','false');if(state.collection)els.collectionSearch.value=state.collection;else if(document.activeElement!==els.collectionSearch)els.collectionSearch.value=''}

  function syncSearchInputs(source){if(source!=='hero')els.search.value=state.q;if(source!=='sticky')els.stickyInput.value=state.q;els.clearSearch.classList.toggle('is-hidden',!state.q)}
  function clearQuery(){state.q='';state.limit=48;syncSearchInputs();hideSuggestions();requestSearch(false,'query_clear');els.search.focus()}

  function requestSuggestions(force=false){
    const q=els.search.value.trim();
    if(!q){renderRecentSuggestions();return;}
    if(!force&&q.length<2){hideSuggestions();return;}
    if(workerFailed||!state.workerReady){renderFallbackSuggestions(q);return;}
    const id=++suggestId;latestSuggestId=id;worker.postMessage({type:'suggest',id,q});
  }

  function renderRecentSuggestions(){
    const recent=store.get('recentSearches',[]);
    if(!recent.length){hideSuggestions();return;}
    els.suggestions.innerHTML=`<div class="suggestion-heading">Недавние запросы</div>${recent.slice(0,6).map(query=>`<button class="suggestion" type="button" data-query="${escapeHTML(query)}"><b>${escapeHTML(query)}</b><small>Повторить поиск</small></button>`).join('')}`;
    showSuggestionsBox();
  }

  function renderSuggestions(result){
    const query=els.search.value.trim();
    if(!query){renderRecentSuggestions();return;}
    let html='';
    if(result.types?.length) html+=`<div class="suggestion-heading">Типы мебели</div>${result.types.map(index=>`<button class="suggestion" type="button" data-suggest-type="${escapeHTML(META.types[index])}"><b>${highlight(META.types[index],query)}</b><small>Показать категорию</small><span class="suggestion-kind">Тип</span></button>`).join('')}`;
    if(result.collections?.length) html+=`<div class="suggestion-heading">Коллекции</div>${result.collections.map(index=>`<button class="suggestion" type="button" data-suggest-collection="${escapeHTML(META.collections[index])}"><b>${highlight(META.collections[index],query)}</b><small>${number.format(state.collectionCounts[index]||0)} товаров</small><span class="suggestion-kind">Коллекция</span></button>`).join('')}`;
    if(result.products?.length) html+=`<div class="suggestion-heading">Товары</div>${result.products.map(index=>{const product=DATA[index];return `<button class="suggestion" type="button" data-product-index="${index}"><b>${highlight(product[IDX.name],query)}</b><small>${escapeHTML(typeName(product))} · ${escapeHTML(product[IDX.code])}</small><span class="suggestion-price">${money.format(product[IDX.price])}</span></button>`}).join('')}`;
    els.suggestions.innerHTML=html||'<div class="collection-empty">Подсказок нет — нажмите Enter для поиска</div>';
    showSuggestionsBox();
  }

  function renderFallbackSuggestions(query){
    const variants=searchQueryVariants(query),scored=[];
    for(let index=0;index<fallbackSearchRecords.length;index++){
      const result=fallbackRecordScore(fallbackSearchRecords[index],variants);
      if(result)scored.push([index,result.score]);
    }
    scored.sort((a,b)=>a[1]-b[1]||DATA[a[0]][IDX.price]-DATA[b[0]][IDX.price]);
    const normalized=norm(query),maximum=normalized.length>=8?2:1;
    const collections=META.collections.map((name,index)=>({index,value:norm(name)})).filter(item=>item.value.includes(normalized)||(normalized.length>=4&&boundedSearchDistance(normalized,item.value,maximum)<=maximum)).slice(0,4).map(item=>item.index);
    const types=META.types.map((name,index)=>({index,value:norm(name)})).filter(item=>item.value.includes(normalized)||(normalized.length>=4&&boundedSearchDistance(normalized,item.value,maximum)<=maximum)).slice(0,3).map(item=>item.index);
    renderSuggestions({products:scored.slice(0,7).map(item=>item[0]),collections,types});
  }

  function showSuggestionsBox(){els.suggestions.hidden=false;els.search.setAttribute('aria-expanded','true');state.suggestionIndex=-1}
  function hideSuggestions(){els.suggestions.hidden=true;els.search.setAttribute('aria-expanded','false');state.suggestionIndex=-1}

  els.suggestions.addEventListener('click',event=>{
    const queryButton=event.target.closest('[data-query]');if(queryButton){chooseQuery(queryButton.dataset.query);return;}
    const typeButton=event.target.closest('[data-suggest-type]');if(typeButton){state.types=new Set([typeButton.dataset.suggestType]);syncTypeInputs();syncQuickTypes();hideSuggestions();requestSearch(false,'suggest_type');$('#catalog').scrollIntoView({behavior:'smooth'});return;}
    const collectionButton=event.target.closest('[data-suggest-collection]');if(collectionButton){state.collection=collectionButton.dataset.suggestCollection;syncCollection();hideSuggestions();requestSearch(false,'suggest_collection');$('#catalog').scrollIntoView({behavior:'smooth'});return;}
    const productButton=event.target.closest('[data-product-index]');if(productButton){hideSuggestions();openProduct(Number(productButton.dataset.productIndex));}
  });

  function chooseQuery(query){state.q=query;state.limit=48;syncSearchInputs();hideSuggestions();rememberSearch(query);requestSearch(false,'suggest_query')}
  function handleSuggestionKeys(event){
    const items=$$('button',els.suggestions);if(!items.length)return;
    if(event.key==='ArrowDown'){event.preventDefault();state.suggestionIndex=(state.suggestionIndex+1)%items.length}
    else if(event.key==='ArrowUp'){event.preventDefault();state.suggestionIndex=(state.suggestionIndex-1+items.length)%items.length}
    else if(event.key==='Enter'){
      if(state.suggestionIndex>=0){event.preventDefault();items[state.suggestionIndex].click()}
      else if(els.search.value.trim()){state.q=els.search.value.trim();rememberSearch(state.q);hideSuggestions();requestSearch(false,'enter')}
      return;
    }else return;
    items.forEach((item,index)=>item.classList.toggle('is-active',index===state.suggestionIndex));items[state.suggestionIndex]?.scrollIntoView({block:'nearest'});
  }
  function rememberSearch(query){if(!query)return;const recent=store.get('recentSearches',[]).filter(item=>item!==query);recent.unshift(query);store.set('recentSearches',recent.slice(0,8))}

  function renderQueryHelper(){
    const meta=state.searchMeta;
    if(!state.q||!(meta.usedFuzzy||meta.usedLayout||meta.usedSynonym)){hideQueryHelper();return;}
    const parts=[];if(meta.usedLayout)parts.push('неверную раскладку');if(meta.usedFuzzy)parts.push('возможные опечатки');if(meta.usedSynonym)parts.push('исправление названия');
    const corrected=meta.bestVariant&&norm(meta.bestVariant)!==norm(state.q)?`Показаны результаты для «${meta.bestVariant}». `:'';
    els.queryHelper.textContent=corrected+`Поиск учёл ${parts.join(', ')}.`;els.queryHelper.hidden=false;
  }
  function hideQueryHelper(){els.queryHelper.hidden=true;els.queryHelper.textContent=''}

  function renderSkeletons(){els.grid.innerHTML=Array.from({length:9},()=>'<div class="product-card" aria-hidden="true"><div class="product-visual"></div><div class="product-body"><div class="product-meta">Загрузка каталога</div><h3>Подготавливаем быстрый поиск…</h3></div></div>').join('')}

  function renderProducts(){
    const visible=state.filtered.slice(0,state.limit);
    els.grid.innerHTML=visible.map(index=>cardHTML(DATA[index],index)).join('');
    els.empty.hidden=state.filtered.length!==0;
    els.load.hidden=state.filtered.length<=state.limit;
    if(!state.filtered.length){els.emptyText.textContent=state.q?'Попробуйте убрать часть запроса, проверить фильтры или показать весь каталог.':'Расширьте диапазон цены или снимите часть фильтров.';track('zero_results',{query:state.q||'(no query)'})}
    const note=$('#resultNote');
    if(state.filtered.length>5000){note.hidden=false;note.textContent=`Найдено ${number.format(state.filtered.length)} позиций. Добавьте название, коллекцию или тип мебели для более точной выдачи.`}else note.hidden=true;
  }

  function productImage(product){return IMAGES[String(product[IDX.code])] || IMAGES[productKey(product)] || ''}
  function cardHTML(product,index){
    const key=productKey(product),favorite=state.favorites.has(key),compared=state.compare.has(key),type=typeName(product),collection=collectionName(product),weight=Number(product[IDX.weight])||0;
    const color=colors[product[IDX.type]%colors.length],image=productImage(product),ozon=ozonUrl(product);
    return `<article class="product-card" data-index="${index}" style="--type-color:${color}">
      <button class="product-card__open" data-action="details" type="button" aria-label="Подробнее: ${escapeHTML(product[IDX.name])}"></button>
      <div class="card-tools"><button class="card-icon ${favorite?'is-active':''}" data-action="favorite" type="button" title="${favorite?'Убрать из избранного':'В избранное'}" aria-label="${favorite?'Убрать из избранного':'В избранное'}"><svg><use href="#i-heart"/></svg></button><button class="card-icon ${compared?'compare-active':''}" data-action="compare" type="button" title="Сравнить" aria-label="Добавить к сравнению"><svg><use href="#i-scale"/></svg></button></div>
      <div class="product-visual ${image?'has-image':''}">${image?`<img src="${escapeHTML(image)}" alt="${escapeHTML(product[IDX.name])}" loading="lazy">`:`<span class="type-icon">${escapeHTML(initials(type))}</span><small>${escapeHTML(collection)}</small>`}</div>
      <div class="product-body"><div class="product-meta"><span class="type-badge">${escapeHTML(type)}</span>${weight>0?`<span>${number.format(weight)} кг</span>`:''}</div><h3 title="${escapeHTML(product[IDX.name])}">${highlight(product[IDX.name],state.q)}</h3><div class="product-code"><span>арт. ${escapeHTML(product[IDX.code])}</span><button class="copy-code" data-action="copy" type="button" title="Скопировать артикул"><svg><use href="#i-copy"/></svg></button><button class="text-button" data-action="details" type="button">Подробнее</button></div></div>
      <div class="product-footer"><div class="price"><b>${money.format(product[IDX.price])}</b><small>за ${escapeHTML(product[IDX.unit])}</small></div><a class="ozon-button button" data-action="ozon" href="${ozon}" target="_blank" rel="noopener noreferrer nofollow" aria-label="Найти ${escapeHTML(product[IDX.name])} на Ozon">Найти на Ozon</a></div>
    </article>`;
  }

  function highlight(text,query){
    const terms=norm(query).split(' ').filter(term=>term.length>1).slice(0,5);let output=escapeHTML(text);for(const term of terms)output=output.replace(new RegExp(`(${escapeRegExp(term)})`,'ig'),'<mark>$1</mark>');return output;
  }

  function handleCardAction(event){
    const action=event.target.closest('[data-action]');if(!action)return;
    const card=action.closest('.product-card');if(!card)return;
    const index=Number(card.dataset.index),product=DATA[index],key=productKey(product),name=action.dataset.action;
    if(name==='details'){openProduct(index);return;}
    if(name==='favorite'){toggleFavorite(key);return;}
    if(name==='compare'){toggleCompare(key);return;}
    if(name==='copy'){copyText(product[IDX.code]);toast('Артикул скопирован');track('copy_code',{code:product[IDX.code]});return;}
    if(name==='ozon'){store.set('lastCatalogScroll',{y:scrollY,time:Date.now()});track('ozon_click',{code:product[IDX.code],type:typeName(product)});}
  }

  function toggleFavorite(key){
    state.favorites.has(key)?state.favorites.delete(key):state.favorites.add(key);store.set('favorites',[...state.favorites]);updateCounters();
    if(state.favoritesOnly)requestSearch(false,'favorite_change');else renderProducts();
    toast(state.favorites.has(key)?'Добавлено в избранное':'Удалено из избранного');track('favorite',{added:state.favorites.has(key)});
  }
  function toggleCompare(key){
    if(state.compare.has(key))state.compare.delete(key);else if(state.compare.size<4)state.compare.add(key);else return toast('Можно сравнить не более 4 товаров');
    persistCompare();updateCompareUI();renderProducts();track('compare',{count:state.compare.size});
  }
  function updateCounters(){els.favCount.textContent=number.format(state.favorites.size);els.compareCount.textContent=number.format(state.compare.size)}
  function persistCompare(){store.set('compare',[...state.compare]);updateCounters()}
  function findByKey(key){const index=productIndexByKey.get(key);return index===undefined?null:DATA[index]}

  function updateCompareUI(){
    const products=[...state.compare].map(findByKey).filter(Boolean);els.compareBar.hidden=!products.length;els.compareSummary.textContent=products.length?`${products.length} из 4 выбрано`:'Выберите до 4 товаров';
    els.compareMini.innerHTML=products.map(product=>`<button data-key="${escapeHTML(productKey(product))}" title="Удалить из сравнения">${escapeHTML(product[IDX.name])}</button>`).join('');updateCounters();
  }
  function clearCompare(){state.compare.clear();persistCompare();updateCompareUI();renderProducts()}
  function openCompare(){if(!state.compare.size)return toast('Добавьте товары к сравнению');renderCompare();els.compareDialog.showModal();track('compare_open',{count:state.compare.size})}

  function renderCompare(){
    const products=[...state.compare].map(findByKey).filter(Boolean);if(!products.length){els.compareDialog.close();return;}
    const specs=products.map(extractSpecs);
    const rows=[
      ['Название',(p)=>`<div class="compare-name">${escapeHTML(p[IDX.name])}</div><button class="compare-remove" data-remove-compare="${escapeHTML(productKey(p))}">Удалить</button>`],
      ['Цена',(p)=>`<b>${money.format(p[IDX.price])}</b>`],
      ['Тип',(p)=>escapeHTML(typeName(p))],
      ['Коллекция',(p)=>escapeHTML(collectionName(p))],
      ['Размеры',(_p,i)=>escapeHTML(specs[i].dimensions||'—')],
      ['Материал',(_p,i)=>escapeHTML(specs[i].material||'—')],
      ['Цвет / исполнение',(_p,i)=>escapeHTML(specs[i].color||'—')],
      ['Артикул',(p)=>escapeHTML(p[IDX.code])],
      ['Вес',(p)=>Number(p[IDX.weight])>0?`${number.format(p[IDX.weight])} кг`:'—'],
      ['Ozon',(p)=>`<a class="button ozon-button" href="${ozonUrl(p)}" target="_blank" rel="noopener noreferrer nofollow">Найти на Ozon</a>`]
    ];
    els.compareTable.innerHTML=`<table class="compare-table"><tbody>${rows.map(([heading,render])=>{const values=products.map((p,i)=>render(p,i));const plain=products.map((p,i)=>norm(i===0&&heading==='Название'?p[IDX.name]:values[i].replace(/<[^>]+>/g,'')));const different=new Set(plain).size>1;return `<tr><th>${heading}</th>${values.map(value=>`<td class="${different?'is-different':''}">${value}</td>`).join('')}</tr>`}).join('')}</tbody></table>`;
  }

  function renderActiveFilters(){
    const chips=[];if(state.q)chips.push(['q',`Поиск: ${state.q}`]);if(state.min!==minBound||state.max!==maxBound)chips.push(['price',`${money.format(state.min)} — ${money.format(state.max)}`]);state.types.forEach(type=>chips.push([`type:${type}`,type]));if(state.collection)chips.push(['collection',state.collection]);if(state.favoritesOnly)chips.push(['fav','Только избранное']);if(state.withWeight)chips.push(['weight','С указанным весом']);
    els.activeFilters.innerHTML=chips.map(([key,label])=>`<span class="active-chip">${escapeHTML(label)}<button type="button" data-remove-filter="${escapeHTML(key)}" aria-label="Убрать фильтр"><svg><use href="#i-x"/></svg></button></span>`).join('');
    $('#activeFilterCount').textContent=chips.length;$('#activeFilterCount').style.visibility=chips.length?'visible':'hidden';
    $$('[data-remove-filter]',els.activeFilters).forEach(button=>button.addEventListener('click',()=>removeFilter(button.dataset.removeFilter)));
  }
  function removeFilter(key){
    if(key==='q'){state.q='';syncSearchInputs()}
    else if(key==='price'){state.min=minBound;state.max=maxBound;syncPrice()}
    else if(key.startsWith('type:')){state.types.delete(key.slice(5));syncTypeInputs();syncQuickTypes()}
    else if(key==='collection'){state.collection='';syncCollection()}
    else if(key==='fav'){state.favoritesOnly=false;els.favoritesOnly.checked=false}
    else if(key==='weight'){state.withWeight=false;els.withWeight.checked=false}
    state.limit=48;requestSearch(false,'remove_filter');
  }

  function resetFiltersOnly(triggerSearch=true){state.min=minBound;state.max=maxBound;state.types.clear();state.collection='';state.favoritesOnly=false;state.withWeight=false;syncPrice();syncTypeInputs();syncQuickTypes();syncCollection();els.favoritesOnly.checked=false;els.withWeight.checked=false;if(triggerSearch)queueFilterSearch('mobile_reset')}
  function resetAll(includeQuery){if(includeQuery)state.q='';resetFiltersOnly(false);state.sort='relevance';state.limit=48;els.sort.value=state.sort;syncSearchInputs();requestSearch(false,'reset_all')}

  function setView(view,persist=true){state.view=view==='list'?'list':'grid';els.grid.classList.toggle('is-list',state.view==='list');$('#gridView').classList.toggle('is-active',state.view==='grid');$('#listView').classList.toggle('is-active',state.view==='list');if(persist)store.set('view',state.view);updateURL()}

  function serializeFilterSnapshot(){return {min:state.min,max:state.max,types:[...state.types],collection:state.collection,favoritesOnly:state.favoritesOnly,withWeight:state.withWeight,typeCounts:[...state.typeCounts],collectionCounts:[...state.collectionCounts]}}
  function restoreFilterSnapshot(snapshot){if(!snapshot)return;state.min=snapshot.min;state.max=snapshot.max;state.types=new Set(snapshot.types);state.collection=snapshot.collection;state.favoritesOnly=snapshot.favoritesOnly;state.withWeight=snapshot.withWeight;state.typeCounts=[...(snapshot.typeCounts||state.typeCounts)];state.collectionCounts=[...(snapshot.collectionCounts||state.collectionCounts)];syncPrice();syncTypeInputs();syncQuickTypes();syncCollection();updateFacetCounts();els.favoritesOnly.checked=state.favoritesOnly;els.withWeight.checked=state.withWeight;setFilterSummaries()}
  function openFilters(){
    if(els.filtersPanel.classList.contains('is-open'))return;
    mobileSnapshot=serializeFilterSnapshot();
    mobileScrollY=window.scrollY;
    document.body.style.setProperty('--locked-scroll-y',`${-mobileScrollY}px`);
    document.body.classList.add('is-locked');
    els.filtersPanel.classList.add('is-open');
    els.filtersBackdrop.classList.add('is-open');
    els.filtersPanel.setAttribute('aria-modal','true');
    els.filtersPanel.scrollTop=0;
    els.applyCount.textContent=number.format(state.filtered.length);
    $('#mobileFilterSummary').textContent=`Сейчас показано ${number.format(state.filtered.length)} товаров`;
    setTimeout(()=>$('#closeFilters').focus({preventScroll:true}),30);
  }
  function closeFilters(revert){
    if(!els.filtersPanel.classList.contains('is-open'))return;
    if(revert)restoreFilterSnapshot(mobileSnapshot);
    mobileSnapshot=null;
    hideCollectionOptions();
    els.filtersPanel.classList.remove('is-open');
    els.filtersBackdrop.classList.remove('is-open');
    els.filtersPanel.removeAttribute('aria-modal');
    document.body.classList.remove('is-locked');
    document.body.style.removeProperty('--locked-scroll-y');
    const previousScrollBehavior=document.documentElement.style.scrollBehavior;
    document.documentElement.style.scrollBehavior='auto';
    window.scrollTo(0,mobileScrollY);
    requestAnimationFrame(()=>{
      window.scrollTo(0,mobileScrollY);
      els.openFiltersButton.focus({preventScroll:true});
      requestAnimationFrame(()=>{document.documentElement.style.scrollBehavior=previousScrollBehavior});
    });
  }
  function applyMobileFilters(){requestSearch(false,'mobile_apply');closeFilters(false);track('mobile_filters_apply')}

  function cleanOzonQuery(product){
    let name=String(product[IDX.name]).replace(/^\s+/,'').replace(/\([^)]*\d{2}\.\d{2}[^)]*\)/g,' ').replace(/\bисп\.?\s*№?\s*\d+\b/gi,' ').replace(/\bарт\.?\s*[a-zа-я0-9-]+\b/gi,' ').replace(/\s+/g,' ').trim();
    if(name.length>110) name=name.slice(0,110).replace(/\s+\S*$/,'');
    return name || `${typeName(product)} ${collectionName(product)}`;
  }
  function ozonUrl(product){return `https://www.ozon.ru/search/?text=${encodeURIComponent(cleanOzonQuery(product))}`}

  function extractSpecs(product){
    const name=String(product[IDX.name]);
    const dimensionsMatch=name.match(/(\d{2,4})\s*[xх×*]\s*(\d{2,4})(?:\s*[xх×*]\s*(\d{2,4}))?/i);
    const dimensions=dimensionsMatch?dimensionsMatch.slice(1).filter(Boolean).join(' × '):'';
    const materialWords=['ЛДСП','МДФ','металл','стекло','пластик','массив','фанера','ткань','велюр','экокожа'];
    const material=materialWords.filter(word=>new RegExp(word,'i').test(name)).join(', ');
    const parentheses=[...name.matchAll(/\(([^)]+)\)/g)].map(match=>match[1].trim()).filter(text=>text&&!/^\d+[.\d\s/-]+$/.test(text));
    let color=parentheses.at(-1)||'';if(color.length>100)color=color.slice(0,97)+'…';
    const features=['с доводчиком','подсветка','угловой','навесной','напольный','раздвижной','модульный','зеркало'].filter(word=>norm(name).includes(norm(word))).join(', ');
    return {dimensions,material,color,features};
  }

  function openProduct(index,pushRoute=true){
    const product=DATA[index];if(!product)return;
    state.currentProductIndex=index;renderProductDialog(product,index);rememberProduct(index);renderRecent();
    if(!els.productDialog.open)els.productDialog.showModal();
    if(pushRoute)updateURL({product:product[IDX.code]});
    document.title=`${product[IDX.name]} — MEBEL SEARCH`;
    updateProductSchema(product);
    track('product_open',{code:product[IDX.code],type:typeName(product)});
  }

  function renderProductDialog(product,index){
    const specs=extractSpecs(product),type=typeName(product),collection=collectionName(product),color=colors[product[IDX.type]%colors.length],image=productImage(product),key=productKey(product),favorite=state.favorites.has(key),compared=state.compare.has(key),query=cleanOzonQuery(product);
    const similar=findSimilar(index,4);
    els.productBody.innerHTML=`<div class="detail-grid" style="--detail-color:${color}">
      <div class="detail-visual">${image?`<img src="${escapeHTML(image)}" alt="${escapeHTML(product[IDX.name])}">`:`<span class="detail-monogram">${escapeHTML(initials(type))}</span>`}</div>
      <div class="detail-copy"><span class="overline">${escapeHTML(type)} · ${escapeHTML(collection)}</span><h2>${escapeHTML(product[IDX.name])}</h2><div class="detail-sub"><span>Артикул ${escapeHTML(product[IDX.code])}</span><span>•</span><span>Цена обновлена ${escapeHTML(META.updated || 'по прайс-листу')}</span></div>
        <div class="detail-price">${money.format(product[IDX.price])}</div><div class="detail-price-note">за ${escapeHTML(product[IDX.unit])}; наличие и итоговую стоимость уточняйте у продавца</div>
        <div class="detail-actions"><a class="button ozon-button" data-dialog-action="ozon" href="${ozonUrl(product)}" target="_blank" rel="noopener noreferrer nofollow">Найти на Ozon <svg><use href="#i-external"/></svg></a><button class="button button--soft" data-dialog-action="favorite" type="button"><svg><use href="#i-heart"/></svg>${favorite?'В избранном':'В избранное'}</button><button class="button button--soft" data-dialog-action="compare" type="button"><svg><use href="#i-scale"/></svg>${compared?'В сравнении':'Сравнить'}</button><button class="button button--soft" data-dialog-action="copy-info" type="button"><svg><use href="#i-copy"/></svg>Скопировать</button></div>
        <div class="spec-list"><div><span>Тип</span><b>${escapeHTML(type)}</b></div><div><span>Коллекция</span><b>${escapeHTML(collection)}</b></div><div><span>Размеры из названия</span><b>${escapeHTML(specs.dimensions||'Не указаны')}</b></div><div><span>Материал из названия</span><b>${escapeHTML(specs.material||'Не указан')}</b></div><div><span>Цвет / исполнение</span><b>${escapeHTML(specs.color||'Не указано')}</b></div><div><span>Вес</span><b>${Number(product[IDX.weight])>0?`${number.format(product[IDX.weight])} кг`:'Не указан'}</b></div>${specs.features?`<div><span>Особенности</span><b>${escapeHTML(specs.features)}</b></div>`:''}<div><span>Поисковый запрос Ozon</span><b>${escapeHTML(query)}</b></div></div>
        <div class="detail-note"><svg><use href="#i-info"/></svg><span>Фотографии, остатки, точные размеры и материалы отсутствуют в исходном прайс-листе. Проект поддерживает подключение изображений через <code>image-map.js</code>.</span></div>
      </div>
    </div>${similar.length?`<div class="similar-block"><h3>Похожие товары</h3><div class="similar-grid">${similar.map(item=>`<button class="similar-card" data-similar-index="${item.index}" type="button"><b>${escapeHTML(item.product[IDX.name])}</b><span>${money.format(item.product[IDX.price])} · ${escapeHTML(collectionName(item.product))}</span></button>`).join('')}</div></div>`:''}`;
    const position=state.filtered.indexOf(index);els.productPrev.disabled=position<=0;els.productNext.disabled=position<0||position>=state.filtered.length-1;
  }

  function findSimilar(index,limit){
    const product=DATA[index],collection=collectionName(product),type=typeName(product),price=Number(product[IDX.price])||0,candidates=[];
    for(let i=0;i<DATA.length;i++){if(i===index)continue;const other=DATA[i];const sameCollection=collection!=='Без коллекции'&&collectionName(other)===collection;const sameType=typeName(other)===type;if(!sameCollection&&!sameType)continue;const score=(sameCollection?0:100000)+Math.abs((Number(other[IDX.price])||0)-price);candidates.push({index:i,product:other,score})}
    candidates.sort((a,b)=>a.score-b.score);return candidates.slice(0,limit);
  }

  function handleProductDialogAction(event){
    const similar=event.target.closest('[data-similar-index]');if(similar){openProduct(Number(similar.dataset.similarIndex));return;}
    const action=event.target.closest('[data-dialog-action]');if(!action||state.currentProductIndex===null)return;
    const product=DATA[state.currentProductIndex],key=productKey(product),name=action.dataset.dialogAction;
    if(name==='favorite'){toggleFavorite(key);renderProductDialog(product,state.currentProductIndex)}
    else if(name==='compare'){toggleCompare(key);renderProductDialog(product,state.currentProductIndex)}
    else if(name==='copy-info'){copyText(`${product[IDX.name]}\nАртикул: ${product[IDX.code]}\nЦена: ${money.format(product[IDX.price])}\nТип: ${typeName(product)}\nКоллекция: ${collectionName(product)}\nПоиск Ozon: ${cleanOzonQuery(product)}`);toast('Информация о товаре скопирована')}
    else if(name==='ozon'){track('ozon_click',{code:product[IDX.code],source:'detail'})}
  }

  function navigateProduct(direction){const position=state.filtered.indexOf(state.currentProductIndex);const next=state.filtered[position+direction];if(next!==undefined)openProduct(next)}
  function closeProductRoute(){state.currentProductIndex=null;document.title='MEBEL SEARCH — быстрый каталог мебели';$('#productSchema')?.remove();updateURL({product:null})}
  function rememberProduct(index){const key=productKey(DATA[index]);state.recent=[key,...state.recent.filter(item=>item!==key)].slice(0,10);store.set('recentProducts',state.recent)}
  function renderRecent(){const items=state.recent.map(key=>({key,index:productIndexByKey.get(key)})).filter(item=>item.index!==undefined).slice(0,8);els.recentSection.hidden=!items.length;els.recentRow.innerHTML=items.map(item=>{const product=DATA[item.index];return `<button class="recent-card" data-index="${item.index}" type="button"><b>${escapeHTML(product[IDX.name])}</b><span>${money.format(product[IDX.price])} · ${escapeHTML(collectionName(product))}</span></button>`}).join('')}

  function updateProductSchema(product){
    $('#productSchema')?.remove();const script=document.createElement('script');script.type='application/ld+json';script.id='productSchema';script.textContent=JSON.stringify({'@context':'https://schema.org','@type':'Product',name:product[IDX.name],sku:String(product[IDX.code]),category:typeName(product),description:`${typeName(product)}, коллекция ${collectionName(product)}`,offers:{'@type':'Offer',price:String(product[IDX.price]),priceCurrency:'RUB',url:location.href}});document.head.append(script);
  }

  function updateURL(options={}){
    const query=new URLSearchParams();if(state.q)query.set('q',state.q);if(state.min!==minBound)query.set('min',state.min);if(state.max!==maxBound)query.set('max',state.max);if(state.types.size)query.set('type',[...state.types].join(','));if(state.collection)query.set('collection',state.collection);if(state.sort!=='relevance')query.set('sort',state.sort);if(state.view!=='grid')query.set('view',state.view);if(state.favoritesOnly)query.set('fav','1');if(state.withWeight)query.set('weight','1');
    const existingProduct=new URLSearchParams(location.search).get('product');const product=Object.prototype.hasOwnProperty.call(options,'product')?options.product:existingProduct;if(product)query.set('product',product);
    const url=`${location.pathname}${query.size?'?'+query.toString():''}${location.hash}`;try{history.replaceState(null,'',url)}catch{}$('#canonicalLink').href=CONFIG.siteUrl?`${CONFIG.siteUrl.replace(/\/$/,'')}${location.pathname}`:location.href.split('?')[0];
  }

  async function shareSearch(){updateURL({product:null});const url=location.href;try{if(navigator.share)await navigator.share({title:'Мебельный каталог',url});else{await copyText(url);toast('Ссылка на подборку скопирована')}track('share_search',{results:state.filtered.length})}catch(error){if(error.name!=='AbortError')toast('Не удалось поделиться ссылкой')}}
  function exportCsv(){const products=state.filtered.map(index=>DATA[index]);if(!products.length)return toast('Нет данных для экспорта');const header=['Артикул','Наименование','Цена, ₽','Единица','Вес, кг','Тип','Коллекция','Поиск Ozon'];const csv='\uFEFF'+[header,...products.map(product=>[product[IDX.code],product[IDX.name],product[IDX.price],product[IDX.unit],product[IDX.weight]??'',typeName(product),collectionName(product),cleanOzonQuery(product)])].map(row=>row.map(value=>`"${String(value).replaceAll('"','""')}"`).join(';')).join('\n');const blob=new Blob([csv],{type:'text/csv;charset=utf-8'}),anchor=document.createElement('a');anchor.href=URL.createObjectURL(blob);anchor.download=`mebel-catalog-${new Date().toISOString().slice(0,10)}.csv`;anchor.click();setTimeout(()=>URL.revokeObjectURL(anchor.href),1000);toast(`Экспортировано: ${number.format(products.length)}`);track('export_csv',{rows:products.length})}
  async function copyText(text){if(navigator.clipboard&&isSecureContext)return navigator.clipboard.writeText(text);const textarea=document.createElement('textarea');textarea.value=text;document.body.append(textarea);textarea.select();document.execCommand('copy');textarea.remove()}

  function setupVoice(){const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;if(!Recognition){els.voice.hidden=true;return;}const recognition=new Recognition();recognition.lang='ru-RU';recognition.interimResults=false;els.voice.addEventListener('click',()=>{try{recognition.start();toast('Говорите название мебели')}catch{}});recognition.onresult=event=>{state.q=event.results[0][0].transcript;syncSearchInputs();rememberSearch(state.q);requestSearch(false,'voice');track('voice_search')};recognition.onerror=()=>toast('Голосовой поиск недоступен')}

  function setupStickySearch(){
    if(!('IntersectionObserver' in window))return;
    const observer=new IntersectionObserver(entries=>{const show=!entries[0].isIntersecting&&matchMedia('(min-width:901px)').matches;els.stickySearch.hidden=!show},{rootMargin:'-70px 0px 0px'});observer.observe(els.hero);
  }

  function applyTheme(){const saved=store.get('theme','system'),dark=saved==='dark'||(saved==='system'&&matchMedia('(prefers-color-scheme:dark)').matches);document.documentElement.dataset.theme=dark?'dark':'light'}
  function toggleTheme(){const dark=document.documentElement.dataset.theme==='dark';store.set('theme',dark?'light':'dark');applyTheme()}
  function toast(message){clearTimeout(toastTimer);els.toast.textContent=message;els.toast.classList.add('is-visible');toastTimer=setTimeout(()=>els.toast.classList.remove('is-visible'),2300)}

  function setupServiceWorker(){
    if(!('serviceWorker' in navigator)||!location.protocol.startsWith('http'))return;
    navigator.serviceWorker.register('./sw.js').then(registration=>{
      if(registration.waiting)showUpdate(registration);
      registration.addEventListener('updatefound',()=>{const installing=registration.installing;installing?.addEventListener('statechange',()=>{if(installing.state==='installed'&&navigator.serviceWorker.controller)showUpdate(registration)})});
      navigator.serviceWorker.addEventListener('controllerchange',()=>{if(reloading)return;reloading=true;location.reload()});
      globalThis.__swRegistration=registration;
    }).catch(()=>{});
  }
  function showUpdate(registration){globalThis.__swRegistration=registration;$('#updateBanner').hidden=false}
  function activateWaitingWorker(){globalThis.__swRegistration?.waiting?.postMessage({type:'SKIP_WAITING'})}

  function saveScroll(){try{sessionStorage.setItem('catalogScroll',JSON.stringify({y:scrollY,url:location.pathname+location.search,time:Date.now()}))}catch{}}
  function restoreScroll(){try{const saved=JSON.parse(sessionStorage.getItem('catalogScroll'));if(saved&&Date.now()-saved.time<30*60*1000&&!pendingInitialProduct)setTimeout(()=>scrollTo(0,saved.y||0),250)}catch{}}

  init();
})();
