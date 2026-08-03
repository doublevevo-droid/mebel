(() => {
  'use strict';
  const config=globalThis.APP_CONFIG?.analytics || {provider:'none'};
  const queue=[];
  const clean=value=>typeof value==='string'?value.slice(0,120):value;
  function loadScript(src,attrs={}){if(!src)return;const script=document.createElement('script');script.defer=true;script.src=src;Object.entries(attrs).forEach(([key,value])=>script.setAttribute(key,value));document.head.append(script)}
  if(config.provider==='plausible'&&config.domain){loadScript(config.scriptUrl||'https://plausible.io/js/script.js',{'data-domain':config.domain});globalThis.plausible=globalThis.plausible||function(){(globalThis.plausible.q=globalThis.plausible.q||[]).push(arguments)}}
  if(config.provider==='umami'&&config.scriptUrl&&config.domain){loadScript(config.scriptUrl,{'data-website-id':config.domain})}
  function track(name,props={}){
    const safeProps=Object.fromEntries(Object.entries(props).map(([key,value])=>[key,clean(value)]));
    if(config.provider==='plausible'&&globalThis.plausible)globalThis.plausible(name,{props:safeProps});
    else if(config.provider==='umami'&&globalThis.umami?.track)globalThis.umami.track(name,safeProps);
    else {queue.push({name,props:safeProps,time:Date.now()});if(queue.length>100)queue.shift();}
  }
  globalThis.AppAnalytics={track,getDebugEvents:()=>[...queue]};
})();
