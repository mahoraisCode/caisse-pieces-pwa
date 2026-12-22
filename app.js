const $=id=>document.getElementById(id);
const DENOMS=[{v:200,label:'2 €',d:25.75,family:'bi'},{v:100,label:'1 €',d:23.25,family:'bi'},{v:50,label:'50 c',d:24.25,family:'gold'},{v:20,label:'20 c',d:22.25,family:'gold'},{v:10,label:'10 c',d:19.75,family:'gold'},{v:5,label:'5 c',d:21.25,family:'copper'},{v:2,label:'2 c',d:18.75,family:'copper'},{v:1,label:'1 c',d:16.25,family:'copper'}];
let coins=[]; // {v,x,y,r,source,confidence}
let stream=null,lastFrame=null,deferredInstall=null,lastMask=null,lastDebug=null,autoTimer=null,calibPxPerMm=null;
const fmt=c=> (c/100).toLocaleString('fr-FR',{style:'currency',currency:'EUR'});
const cents=id=>Math.round((parseFloat($(id).value.replace(',','.'))||0)*100);

function suggestion(change){
  if(change<0)return 'Le client n’a pas donné assez.';
  if(change===0)return 'Compte exact, rien à rendre.';
  let rest=change,out=[];
  for(const d of DENOMS){const n=Math.floor(rest/d.v);if(n){out.push(`${n} × ${d.label}`);rest-=n*d.v;}}
  return 'Rendu simple : '+out.join(' + ');
}
function render(){
  const due=cents('due'),paid=cents('paid'),change=paid-due;
  $('changeDue').textContent=fmt(Math.max(change,0));
  $('suggestion').textContent=suggestion(change);
  const posed=coins.reduce((s,c)=>s+c.v,0),diff=posed-change;
  $('posedSum').textContent=fmt(posed);
  $('diff').textContent=(diff>0?'+':'')+fmt(diff);
  $('coinCount').textContent=coins.length;
  const verdict=$('verdict');
  if(!coins.length){verdict.className='verdict wait';verdict.textContent=`Pose ${fmt(Math.max(change,0))} devant la caméra.`;}
  else if(diff===0){verdict.className='verdict ok';verdict.textContent=`✅ Exact : ${fmt(posed)} — tu peux donner au client.`;navigator.vibrate?.([80,40,80]);}
  else if(diff<0){verdict.className='verdict wait';verdict.textContent=`Il manque ${fmt(-diff)}.`;}
  else{verdict.className='verdict bad';verdict.textContent=`⚠️ Trop de ${fmt(diff)}.`;}
  $('detectedList').innerHTML=coins.map((c,i)=>`<button class="chip" data-i="${i}" title="Toucher pour corriger">${DENOMS.find(d=>d.v===c.v).label}${c.source==='camera'?' 📷':''}</button>`).join('');
  document.querySelectorAll('.chip').forEach(b=>b.onclick=()=>cycleCoin(+b.dataset.i));
  drawOverlay();
}
function cycleCoin(i){
  const idx=DENOMS.findIndex(d=>d.v===coins[i].v);
  coins[i].v=DENOMS[(idx+1)%DENOMS.length].v;render();
}
['due','paid'].forEach(id=>$(id).addEventListener('input',render));
document.querySelectorAll('[data-paid]').forEach(b=>b.onclick=()=>{$('paid').value=b.dataset.paid;render();});

// Manual coins, long press removes one
for(const d of DENOMS){
  const b=document.createElement('button');b.className='coin '+d.family;b.textContent=d.label;b.title='Ajouter '+d.label;
  let timer;
  b.onclick=()=>{coins.push({v:d.v,source:'manuel'});render();};
  b.onpointerdown=()=>timer=setTimeout(()=>{const i=coins.map(c=>c.v).lastIndexOf(d.v);if(i>=0)coins.splice(i,1);render();},650);
  b.onpointerup=b.onpointerleave=()=>clearTimeout(timer);
  $('manualCoins').appendChild(b);
}
$('clearBtn').onclick=()=>{coins=[];render();};
$('nextBtn').onclick=()=>{coins=[];$('due').value='0.00';$('paid').value='0.00';render();$('due').focus();};
$('speakBtn').onclick=()=>{
  const posed=coins.reduce((s,c)=>s+c.v,0);
  const txt=posed?`Somme posée : ${fmt(posed).replace('€','euros')}. ${$('verdict').textContent}`:'Aucune pièce comptée.';
  const u=new SpeechSynthesisUtterance(txt);u.lang='fr-FR';speechSynthesis.cancel();speechSynthesis.speak(u);
};

async function startCamera(){
  try{
    stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:960}},audio:false});
    $('video').srcObject=stream;await $('video').play();
    $('camPlaceholder').style.display='none';$('camStatus').textContent='en direct';
    $('scanBtn').disabled=false;
    const track=stream.getVideoTracks()[0];
    $('torchBtn').disabled=!(track.getCapabilities?.().torch);
    $('startCam').textContent='⏹ Arrêter la caméra';
  }catch(e){
    $('camStatus').textContent='refusée / indisponible';
    alert('Caméra indisponible : '+e.message+'\n\nIl faut HTTPS ou localhost, et autoriser la caméra. Tu peux aussi utiliser le bouton Photo ou l’ajout manuel.');
  }
}
$('startCam').onclick=async()=>{
  if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;$('video').srcObject=null;$('camPlaceholder').style.display='grid';$('camStatus').textContent='arrêtée';$('scanBtn').disabled=true;$('startCam').textContent='📷 Ouvrir la caméra';return;}
  startCamera();
};
$('torchBtn').onclick=async()=>{
  const track=stream?.getVideoTracks()[0];if(!track)return;
  const cur=track.getSettings().torch||false;
  try{await track.applyConstraints({advanced:[{torch:!cur}]});}catch(e){alert('Torche non disponible sur cet appareil.');}
};

function captureCanvas(source,w,h){
  const scale=Math.min(1,800/w),c=document.createElement('canvas');
  c.width=Math.round(w*scale);c.height=Math.round(h*scale);
  c.getContext('2d').drawImage(source,0,0,c.width,c.height);return c;
}
$('scanBtn').onclick=()=>{
  const v=$('video');if(!v.videoWidth)return;
  lastFrame=captureCanvas(v,v.videoWidth,v.videoHeight);
  detectCoins(lastFrame);
};
$('photoInput').onchange=e=>{
  const f=e.target.files[0];if(!f)return;
  const img=new Image();img.onload=()=>{lastFrame=captureCanvas(img,img.naturalWidth,img.naturalHeight);
    const ph=$('photoView');ph.src=lastFrame.toDataURL('image/jpeg',.9);ph.style.display='block';
    $('camPlaceholder').style.display='none';detectCoins(lastFrame);URL.revokeObjectURL(img.src);};
  img.src=URL.createObjectURL(f);
};

/* Vision locale v2 (detection.js): soustraction fond des bords + Otsu,
   fermeture morphologique, debug. Pas un modèle entraîné: correction au toucher. */
function detectCoins(canvas){
  const w=canvas.width,h=canvas.height,ctx=canvas.getContext('2d');
  const data=ctx.getImageData(0,0,w,h).data;
  const pxPerMm=calibPxPerMm||2.75*parseFloat($('distance').value)*(w/640);
  const res=CoinDetect.detect(data,w,h,{
    sensitivity:+$('sensitivity').value,minSize:+$('minSize').value,pxPerMm});
  coins=res.coins;lastMask={mask:res.mask,w,h};lastDebug=res.debug;
  $('debugInfo').textContent=
    `Méthode ${res.debug.method} · fond rgb(${res.debug.bg.join(',')}) · `+
    `${coins.length} pièce(s) · masque ${Math.round((res.debug.maskRatio||0)*100)}% · `+
    `essais: ${res.debug.trials.map(t=>`${t.name}:${t.coins}`).join(' ')}`;
  if(!coins.length&&!autoTimer)alert('Aucune pièce détectée. Fond uni (clair ou sombre), pièces séparées à plat, cadre rempli par les pièces, bonne lumière. Active « Voir le masque » dans Réglages pour diagnostiquer, augmente la sensibilité, ou ajout manuel.');
  render();
}
$('calibBtn').onclick=()=>{
  const gold=coins.filter(c=>c.family==='gold'&&c.diamPx);
  if(!gold.length||!lastFrame){alert('Pose une seule pièce de 50 c, compte-la, puis calibre.');return;}
  const c=gold.reduce((a,b)=>b.diamPx>a.diamPx?b:a);
  calibPxPerMm=c.diamPx/24.25;
  alert(`Calibré sur 50 c : ${calibPxPerMm.toFixed(2)} px/mm. Recompte les pièces.`);
  if(lastFrame)detectCoins(lastFrame);
};
$('autoScan').onchange=e=>{
  clearInterval(autoTimer);autoTimer=null;
  if(e.target.checked){autoTimer=setInterval(()=>{const v=$('video');
    if(stream&&v.videoWidth){lastFrame=captureCanvas(v,v.videoWidth,v.videoHeight);detectCoins(lastFrame);}},900);}
};
function drawOverlay(){
  const c=$('overlay'),stage=c.parentElement.getBoundingClientRect();
  c.width=stage.width*devicePixelRatio;c.height=stage.height*devicePixelRatio;
  const ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);
  if($('showMask')?.checked&&lastMask){
    const mc=document.createElement('canvas');mc.width=lastMask.w;mc.height=lastMask.h;
    const mctx=mc.getContext('2d'),img=mctx.createImageData(lastMask.w,lastMask.h);
    for(let p=0;p<lastMask.mask.length;p++)if(lastMask.mask[p]){
      img.data[p*4]=255;img.data[p*4+1]=40;img.data[p*4+2]=40;img.data[p*4+3]=110;}
    mctx.putImageData(img,0,0);ctx.imageSmoothingEnabled=false;
    ctx.drawImage(mc,0,0,c.width,c.height);}
  ctx.lineWidth=4*devicePixelRatio;ctx.font=`bold ${18*devicePixelRatio}px system-ui`;ctx.textAlign='center';
  for(const coin of coins.filter(x=>x.source==='camera')){
    const x=coin.x*c.width,y=coin.y*c.height,r=coin.r*c.width;
    ctx.strokeStyle='#22ff88';ctx.beginPath();ctx.arc(x,y,r,0,7);ctx.stroke();
    ctx.fillStyle='#0b3d2e';const label=DENOMS.find(d=>d.v===coin.v).label;
    const tw=ctx.measureText(label).width+16*devicePixelRatio;
    ctx.fillRect(x-tw/2,y-r-30*devicePixelRatio,tw,26*devicePixelRatio);
    ctx.fillStyle='white';ctx.fillText(label,x,y-r-11*devicePixelRatio);
  }
}
$('overlay').onclick=e=>{
  const rect=e.target.getBoundingClientRect(),x=(e.clientX-rect.left)/rect.width,y=(e.clientY-rect.top)/rect.height;
  let best=-1,bd=1e9;
  coins.forEach((c,i)=>{if(c.source!=='camera')return;const d=Math.hypot(c.x-x,c.y-y);if(d<bd){bd=d;best=i;}});
  if(best>=0&&bd<.18)cycleCoin(best);
};
window.addEventListener('resize',drawOverlay);

$('datasetBtn').onclick=()=>{
  if(!lastFrame){alert('Compte d’abord une photo ou une image caméra, corrige les valeurs, puis télécharge.');return;}
  const a=document.createElement('a');a.href=lastFrame.toDataURL('image/jpeg',.92);a.download=`pieces-${Date.now()}.jpg`;a.click();
  const meta={created:new Date().toISOString(),coins:coins.map(c=>({value_cents:c.v,x:c.x??null,y:c.y??null,r:c.r??null,source:c.source}))};
  const b=document.createElement('a');b.href=URL.createObjectURL(new Blob([JSON.stringify(meta,null,2)],{type:'application/json'}));b.download=`pieces-${Date.now()}.json`;b.click();
};

window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstall=e;$('installBtn').hidden=false;});
$('installBtn').onclick=async()=>{deferredInstall?.prompt();};
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
render();
