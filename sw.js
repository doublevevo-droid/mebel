const VERSION='mebel-search-v2-2-20260804-mobile-fix-2';
const STATIC_CACHE=`${VERSION}-static`;
const DATA_CACHE=`${VERSION}-data`;
const STATIC_ASSETS=['./','./index.html','./styles.css','./app.js','./search-worker.js','./config.js','./analytics.js','./image-map.js','./manifest.webmanifest','./assets/icons/icon.svg','./assets/og-cover.svg'];

self.addEventListener('install',event=>{event.waitUntil(caches.open(STATIC_CACHE).then(cache=>cache.addAll(STATIC_ASSETS)))});
self.addEventListener('activate',event=>{event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>!key.startsWith(VERSION)).map(key=>caches.delete(key)))).then(()=>self.clients.claim()))});
self.addEventListener('message',event=>{if(event.data?.type==='SKIP_WAITING')self.skipWaiting()});

async function networkFirst(request,cacheName,fallback){
  const cache=await caches.open(cacheName);
  try{const response=await fetch(request);if(response.ok)cache.put(request,response.clone());return response}catch{const cached=await cache.match(request);return cached||caches.match(fallback)}
}
async function staleWhileRevalidate(request){
  const cache=await caches.open(STATIC_CACHE);
  const cached=await cache.match(request);
  const network=fetch(request).then(response=>{if(response.ok)cache.put(request,response.clone());return response}).catch(()=>null);
  if(cached){network.catch(()=>{});return cached;}
  return (await network)||caches.match('./index.html');
}
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);
  if(url.origin!==location.origin)return;
  if(event.request.mode==='navigate'){event.respondWith(networkFirst(event.request,STATIC_CACHE,'./index.html'));return;}
  if(url.pathname.endsWith('/data.js')){event.respondWith(networkFirst(event.request,DATA_CACHE,'./data.js'));return;}
  if(url.pathname.endsWith('/app.js')||url.pathname.endsWith('/search-worker.js')){event.respondWith(networkFirst(event.request,STATIC_CACHE,'./index.html'));return;}
  event.respondWith(staleWhileRevalidate(event.request));
});
