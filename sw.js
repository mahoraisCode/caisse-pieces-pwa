/* v9.2 : network-first. Avant (cache-first), le téléphone de Mou servait une
   ancienne version des jours après la correction : faux positifs minuscules
   d'une v3 alors que la v5 était en ligne, impossible à voir sans badge.
   Maintenant : réseau d'abord (toujours la dernière version en ligne),
   cache seulement en secours hors ligne. */
const CACHE='caisse-pieces-v9.2';
const ASSETS=['.','index.html','style.css?v=9.2','app.js?v=9.2','detection.js?v=9.2','model.js?v=9.2','version.json','manifest.webmanifest','icons/icon.svg'];
self.addEventListener('install',e=>e.waitUntil(
  caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(
  caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k))))
    .then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET')return;
  e.respondWith(
    fetch(e.request).then(r=>{
      const copy=r.clone();
      caches.open(CACHE).then(c=>c.put(e.request,copy)).catch(()=>{});
      return r;
    }).catch(()=>caches.match(e.request,{ignoreSearch:true})
      .then(r=>r||caches.match('index.html',{ignoreSearch:true})))
  );
});
