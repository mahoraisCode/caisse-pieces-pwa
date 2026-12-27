const $=id=>document.getElementById(id);
const APP_VERSION='v10';
let sourceDims={w:4,h:3}; // dimensions réelles vidéo/photo analysée (overlay)
const DENOMS=[{v:200,label:'2 €',d:25.75,family:'bi'},{v:100,label:'1 €',d:23.25,family:'bi'},{v:50,label:'50 c',d:24.25,family:'gold'},{v:20,label:'20 c',d:22.25,family:'gold'},{v:10,label:'10 c',d:19.75,family:'gold'},{v:5,label:'5 c',d:21.25,family:'copper'},{v:2,label:'2 c',d:18.75,family:'copper'},{v:1,label:'1 c',d:16.25,family:'copper'}];
let coins=[]; // {v,x,y,r,source,confidence}
let partialCoins=[]; // pièces coupées au bord : signalées, NON comptées (v9)
let stream=null,lastFrame=null,deferredInstall=null,lastDebug=null,autoTimer=null;
let facing='environment',scanState='idle',busy=false,scanId=0,tooFar=false; // idle | ok | noref | none
const CAM_KEY='caisseCameraId',SETTINGS_KEY='caisseSettingsV10';
/* v10 : une 1 € témoin remplace le calibrage. Par défaut elle est EN PLUS du
   rendu, donc non comptée ; la case la fait compter si elle en fait partie. */
try{const saved=JSON.parse(localStorage.getItem(SETTINGS_KEY)||'null');
  if(saved)$('countRef').checked=!!saved.countRef;
  ['caisseCalibrationV1','caisseSettingsV7','caisseSettingsVersion'].forEach(k=>localStorage.removeItem(k));}catch(e){}
$('countRef').addEventListener('change',()=>{
  try{localStorage.setItem(SETTINGS_KEY,JSON.stringify({countRef:$('countRef').checked}));}catch(e){}
  render();});
const counted=()=>coins.filter(c=>!c.isRef||$('countRef').checked);
const isDoubt=c=>c.v==null||(c.source==='camera'&&!c.isRef&&!c.fixed&&(c.confidence??0)<0.5);
$('appVersion').textContent=APP_VERSION;
$('footerVersion').textContent=APP_VERSION;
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
  const list=counted(),posed=list.reduce((s,c)=>s+(c.v||0),0),diff=posed-change;
  const unknown=list.filter(c=>c.v==null).length,doubt=list.filter(isDoubt).length;
  $('posedSum').textContent=(unknown?'≥ ':'')+fmt(posed);
  $('diff').textContent=unknown?'?':(diff>0?'+':'')+fmt(diff);
  $('coinCount').textContent=list.length;
  const verdict=$('verdict'),say=(cls,t)=>{verdict.className='verdict '+cls;verdict.textContent=t;};
  if(scanState==='noref'&&unknown)
    say('bad','🪙 Je ne vois pas la 1 € témoin : pose une pièce de 1 € à côté, bien visible, puis recompte. Sans elle, je ne peux pas mesurer les pièces.');
  else if(partialCoins.length)
    say('wait',`⚠️ ${partialCoins.length} pièce(s) au bord du cadre NON comptée(s) : remets-la entièrement dans le cadre, puis recompte.`);
  else if(unknown)say('wait',`⚠️ ${unknown} pièce(s) inconnue(s) : touche le cercle pour choisir la valeur.`);
  else if(!list.length)say('wait',`Pose ${fmt(Math.max(change,0))} devant la caméra${$('countRef').checked?'':', avec une 1 € témoin en plus'}.`);
  else if(doubt&&tooFar)say('wait',`🔍 ${fmt(posed)} à vérifier : téléphone trop loin, rapproche-toi puis recompte.`);
  else if(doubt)
    say('wait',`⚠️ ${fmt(posed)} à vérifier : ${doubt} pièce(s) pas sûre(s), en orange. Touche-la pour corriger, ou recompte bien au-dessus.`);
  else if(diff===0){say('ok',`✅ Exact : ${fmt(posed)} — tu peux donner au client.`+(coins.some(c=>c.isRef)&&!$('countRef').checked?' Garde la 1 € témoin.':''));navigator.vibrate?.([80,40,80]);}
  else if(diff<0)say('wait',`Il manque ${fmt(-diff)}.`);
  else say('bad',`⚠️ Trop de ${fmt(diff)}.`);
  $('detectedList').innerHTML=partialCoins.map(()=>'<span class="chip" title="Pièce coupée au bord, non comptée">⚠️ bord du cadre</span>').join('')
    +coins.map((c,i)=>`<button class="chip${c.isRef?' refChip':''}" data-i="${i}" title="Toucher pour corriger">${coinLabel(c)}${c.source==='camera'?' 📷':''}${isDoubt(c)?' ⚠️':''}</button>`).join('');
  document.querySelectorAll('button.chip').forEach(b=>b.onclick=()=>cycleCoin(+b.dataset.i));
  drawOverlay();
}
function coinLabel(c){
  if(c.v==null)return '?';
  const l=DENOMS.find(d=>d.v===c.v).label;
  return c.isRef?l+($('countRef').checked?' (repère)':' témoin, non comptée'):l;
}
/* Correction au toucher. Toucher le repère : ce n'était pas une 1 €, donc
   toutes les mesures faites avec lui deviennent incertaines. */
function cycleCoin(i){
  const c=coins[i];
  if(c.isRef){
    if(!confirm('Cette pièce sert de repère 1 €. Ce n’est pas une 1 € ?'))return;
    c.isRef=false;c.v=null;coins.forEach(o=>{if(o.source==='camera'&&!o.fixed)o.v=null;});scanState='noref';render();return;
  }
  const idx=DENOMS.findIndex(d=>d.v===c.v);
  if(c.source==='camera'&&isDoubt(c)&&c.v!=null&&confirm(`C’est bien une pièce de ${DENOMS[idx].label} ?`)){c.fixed=true;render();return;}
  c.v=DENOMS[(idx+1)%DENOMS.length].v;c.fixed=true;render();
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
$('clearBtn').onclick=()=>{scanId++;coins=[];partialCoins=[];scanState='idle';render();};
$('nextBtn').onclick=()=>{scanId++;coins=[];partialCoins=[];scanState='idle';$('due').value='0.00';$('paid').value='0.00';render();$('due').focus();};
$('speakBtn').onclick=()=>{
  const posed=counted().reduce((s,c)=>s+(c.v||0),0);
  const txt=posed?`Somme posée : ${fmt(posed).replace('€','euros')}. ${$('verdict').textContent}`:'Aucune pièce comptée.';
  const u=new SpeechSynthesisUtterance(txt);u.lang='fr-FR';speechSynthesis.cancel();speechSynthesis.speak(u);
};

/* Choix appareil photo Android : enumerateDevices (libellés après autorisation),
   persistance deviceId, bascule avant/arrière, torche selon objectif. */
async function listCameras(){
  try{
    const devices=await navigator.mediaDevices.enumerateDevices();
    const cams=devices.filter(d=>d.kind==='videoinput');
    const sel=$('cameraSelect'),saved=localStorage.getItem(CAM_KEY)||'';
    sel.innerHTML='<option value="">Arrière par défaut</option>'+cams.map((c,i)=>
      `<option value="${c.deviceId}">${c.label||('Caméra '+(i+1))}</option>`).join('');
    if(saved&&cams.some(c=>c.deviceId===saved))sel.value=saved;
    return cams;
  }catch(e){return [];}
}
function setStageAspect(w,h){
  if(!w||!h)return;
  sourceDims={w,h};
  const stage=$('overlay').parentElement,ratio=w/h;
  stage.style.aspectRatio=w+' / '+h;
  /* Portrait : largeur limitée par la hauteur d'écran, sinon la scène
     déborde ou écrase la vidéo entre bandes noires (capture 13h48). */
  stage.style.width=ratio<1?`min(100%, calc(72vh * ${ratio}))`:'100%';
}
function stopStream(){
  if(stream)stream.getTracks().forEach(t=>t.stop());
  stream=null;$('video').srcObject=null;
}
async function startCamera(){
  watchTilt();
  stopStream();
  const deviceId=$('cameraSelect').value||localStorage.getItem(CAM_KEY)||'';
  const attempts=[];
  if(deviceId)attempts.push({deviceId:{exact:deviceId},width:{ideal:1920},height:{ideal:1440},focusMode:{ideal:'continuous'},exposureMode:{ideal:'continuous'}});
  attempts.push({facingMode:{ideal:facing},width:{ideal:1920},height:{ideal:1440},focusMode:{ideal:'continuous'},exposureMode:{ideal:'continuous'}});
  attempts.push(true);
  let lastErr=null;
  for(const video of attempts){
    try{stream=await navigator.mediaDevices.getUserMedia({video,audio:false});break;}
    catch(e){lastErr=e;stream=null;}
  }
  if(!stream){
    $('camStatus').textContent='refusée / indisponible';
    alert('Caméra indisponible : '+(lastErr?.message||'')+'\n\nIl faut HTTPS ou localhost, et autoriser la caméra. Tu peux aussi utiliser le bouton Photo ou l’ajout manuel.');
    return;
  }
  try{
    $('video').srcObject=stream;await $('video').play();
    setStageAspect($('video').videoWidth,$('video').videoHeight);
    $('photoView').style.display='none';
    $('camPlaceholder').style.display='none';$('camStatus').textContent='en direct';
    $('scanBtn').disabled=false;
    const track=stream.getVideoTracks()[0],settings=track.getSettings?.()||{};
    $('torchBtn').disabled=!(track.getCapabilities?.().torch);
    $('startCam').textContent='⏹ Arrêter la caméra';
    if(settings.deviceId)localStorage.setItem(CAM_KEY,settings.deviceId);
    await listCameras();
    if(settings.deviceId)$('cameraSelect').value=settings.deviceId;
    const label=$('cameraSelect').selectedOptions[0]?.textContent||track.label||'caméra';
    $('camInfo').textContent=`Objectif : ${label} · ${settings.width||$('video').videoWidth}×${settings.height||$('video').videoHeight}`+
      `${settings.facingMode?' · '+settings.facingMode:''}. Objectif principal arrière, image nette d’abord, évite le grand-angle. Touche la pièce à l’écran pour relancer le point si ton téléphone l’accepte.`;
  }catch(e){
    $('camStatus').textContent='erreur lecture';
    alert('Caméra ouverte mais lecture impossible : '+e.message);
  }
}
$('startCam').onclick=async()=>{
  if(stream){stopStream();$('camPlaceholder').style.display='grid';$('camStatus').textContent='arrêtée';$('scanBtn').disabled=true;$('torchBtn').disabled=true;$('startCam').textContent='📷 Ouvrir la caméra';return;}
  startCamera();
};
$('cameraSelect').onchange=e=>{
  if(e.target.value)localStorage.setItem(CAM_KEY,e.target.value);
  else localStorage.removeItem(CAM_KEY);
  if(stream)startCamera();
};
$('flipCam').onclick=()=>{
  facing=facing==='environment'?'user':'environment';
  localStorage.removeItem(CAM_KEY);$('cameraSelect').value='';
  if(stream)startCamera();
  else $('camInfo').textContent='Prochaine ouverture : caméra '+(facing==='environment'?'arrière':'avant')+'.';
};
navigator.mediaDevices?.addEventListener?.('devicechange',listCameras);
listCameras();
$('video').addEventListener('click',async()=>{
  const track=stream?.getVideoTracks()[0];if(!track)return;
  try{
    const caps=track.getCapabilities?.()||{},adv={};
    if(caps.focusMode?.includes('single-shot'))adv.focusMode='single-shot';
    else if(caps.focusMode?.includes('continuous'))adv.focusMode='continuous';
    if(caps.exposureMode?.includes('continuous'))adv.exposureMode='continuous';
    if(Object.keys(adv).length)await track.applyConstraints({advanced:[adv]});
  }catch(e){/* focus tactile non supporté : les conseils 20-25 cm restent */}
});
$('torchBtn').onclick=async()=>{
  const track=stream?.getVideoTracks()[0];if(!track)return;
  const cur=track.getSettings().torch||false;
  try{await track.applyConstraints({advanced:[{torch:!cur}]});}catch(e){alert('Torche non disponible sur cet appareil.');}
};

function captureCanvas(source,w,h){
  const scale=Math.min(1,1000/Math.max(w,h)),c=document.createElement('canvas');
  c.width=Math.round(w*scale);c.height=Math.round(h*scale);
  c.getContext('2d',{willReadFrequently:true}).drawImage(source,0,0,c.width,c.height);return c;
}
/* Capteur d'inclinaison : une pièce plus loin paraît plus petite. Avec
   l'angle du téléphone, on corrige. Sans capteur : on suppose bien au-dessus. */
let orient=null,tiltOn=false;
async function watchTilt(){
  if(tiltOn||!window.DeviceOrientationEvent)return;tiltOn=true;
  try{if(DeviceOrientationEvent.requestPermission&&await DeviceOrientationEvent.requestPermission()!=='granted')return;}catch(e){return;}
  addEventListener('deviceorientation',e=>{
    if(e.beta==null||e.gamma==null)return;orient={beta:e.beta,gamma:e.gamma,t:Date.now()};
    const tilt=currentTilt(),deg=tilt?Math.acos(Math.min(1,tilt.nz))*180/Math.PI:90,el=$('tiltInfo');
    if(!stream){el.hidden=true;return;}
    el.hidden=false;el.className='tiltInfo '+(deg<12?'ok':'bad');
    el.textContent=deg<12?'✓ Bien au-dessus':`📐 Penché de ${Math.round(deg)}° : mets le téléphone à plat au-dessus`;
  });
}
function currentTilt(){
  if(facing!=='environment'||!orient||Date.now()-orient.t>1500)return null;
  return CoinDetect.tiltFromOrientation(orient.beta,orient.gamma,screen.orientation?.angle??window.orientation??0);
}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function runDetect(canvas,tilt){
  const w=canvas.width,h=canvas.height;
  return CoinDetect.detect(canvas.getContext('2d',{willReadFrequently:true}).getImageData(0,0,w,h).data,w,h,{tilt});
}
const signature=r=>(r.hasRef?'R':'-')+r.partialCoins.length+':'+r.coins.map(c=>c.v??0).sort((a,b)=>a-b).join(',');
/* Caméra : jusqu'à 3 images. Deux lectures identiques = retenu ; sinon la
   lecture est affichée comme incertaine. */
async function scanVideo(){
  const v=$('video');if(busy||!stream||!v.videoWidth)return;
  $('photoView').style.display='none';setStageAspect(v.videoWidth,v.videoHeight);
  busy=true;const id=++scanId;$('scanBtn').disabled=true;$('scanBtn').textContent='⏳ Analyse…';
  try{
    const seen=[];let chosen=null;
    for(let i=0;i<3&&!chosen;i++){
      await pause(i?120:30);if(id!==scanId||!stream)return;
      const tilt=currentTilt(),frame=captureCanvas(v,v.videoWidth,v.videoHeight),r=runDetect(frame,tilt),sig=signature(r);
      const same=seen.find(o=>o.sig===sig);seen.push({r,sig,frame});
      if(same)chosen=seen[seen.length-1];
    }
    if(id!==scanId)return;
    if(!chosen){
      chosen=seen.sort((a,b)=>(b.r.hasRef-a.r.hasRef)||b.r.coins.length-a.r.coins.length)[0];
      chosen.r.coins.forEach(c=>{if(!c.isRef)c.confidence=Math.min(c.confidence,.4);});
    }
    showResult(chosen.r,chosen.frame);
  }catch(e){$('debugInfo').textContent='Erreur analyse : '+e.message;}
  finally{busy=false;$('scanBtn').textContent='🔎 Compter les pièces';$('scanBtn').disabled=!stream;}
}
function showResult(r,canvas){
  lastFrame=canvas;sourceDims={w:canvas.width,h:canvas.height};lastDebug=r.debug;
  coins=coins.filter(c=>c.source==='manuel').concat(r.coins);partialCoins=r.partialCoins;
  tooFar=!!r.far;scanState=!r.coins.length?'none':r.hasRef?'ok':'noref';
  $('debugInfo').textContent=`${APP_VERSION} · ${r.coins.length} pièce(s) · repère 1 € : ${r.hasRef?r.debug.ref+' px':'non trouvé'} · mesures : `+
    (r.coins.filter(c=>c.mm).map(c=>`${DENOMS.find(d=>d.v===c.v).label}=${c.mm} mm (${Math.round(c.confidence*100)}%)`).join(', ')||'aucune');
  render();
  if(!r.coins.length)$('verdict').textContent='Aucune pièce vue. Rapproche-toi, image nette, bonne lumière, pièces à plat et séparées.';
}
$('scanBtn').onclick=scanVideo;
$('photoInput').onchange=e=>{
  const f=e.target.files[0];if(!f)return;
  const img=new Image();img.onload=()=>{
    scanId++;clearInterval(autoTimer);autoTimer=null;$('autoScan').checked=false;
    setStageAspect(img.naturalWidth,img.naturalHeight);
    const canvas=captureCanvas(img,img.naturalWidth,img.naturalHeight),ph=$('photoView');
    ph.src=canvas.toDataURL('image/jpeg',.9);ph.style.display='block';$('camPlaceholder').style.display='none';
    showResult(runDetect(canvas,null),canvas);URL.revokeObjectURL(img.src);};
  img.src=URL.createObjectURL(f);e.target.value='';
};
$('autoScan').onchange=e=>{
  clearInterval(autoTimer);autoTimer=null;
  if(e.target.checked)autoTimer=setInterval(scanVideo,2500);
};
function drawOverlay(){
  /* v7 : mesurer le canvas lui-même (pas le parent) — si la scène a été
     redimensionnée après le comptage (rotation, barre d'adresse Android,
     changement d'objectif), les cercles suivent la zone réellement peinte. */
  const c=$('overlay'),stage=c.getBoundingClientRect();
  if(!stage.width||!stage.height)return;
  c.width=Math.round(stage.width*devicePixelRatio);
  c.height=Math.round(stage.height*devicePixelRatio);
  const ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);
  /* Zone réellement affichée (object-fit:contain) : sans elle, vidéo
     portrait = cercles décalés dans les bandes noires (capture 13h48). */
  const rect=CoinDetect.containRect(stage.width,stage.height,sourceDims.w,sourceDims.h);
  const dpr=devicePixelRatio;
  ctx.lineWidth=4*dpr;ctx.font=`bold ${18*dpr}px system-ui`;ctx.textAlign='center';
  for(const coin of partialCoins){
    const x=(rect.x+coin.x*rect.w)*dpr,y=(rect.y+coin.y*rect.h)*dpr,r=coin.r*rect.w*dpr;
    ctx.strokeStyle='#ff7043';ctx.setLineDash([10*dpr,8*dpr]);
    ctx.beginPath();ctx.arc(x,y,r,0,7);ctx.stroke();ctx.setLineDash([]);
    ctx.fillStyle='#7a2d00';const label='⚠ bord';
    const tw=ctx.measureText(label).width+16*dpr;
    const lx=Math.min(Math.max(x,tw/2+2),c.width-tw/2-2);
    const ly=Math.min(Math.max(y+r+4*dpr,2),c.height-30*dpr);
    ctx.fillRect(lx-tw/2,ly,tw,26*dpr);
    ctx.fillStyle='white';ctx.fillText(label,lx,ly+19*dpr);
  }
  for(const coin of coins.filter(x=>x.source==='camera')){
    const x=(rect.x+coin.x*rect.w)*dpr,y=(rect.y+coin.y*rect.h)*dpr,r=coin.r*rect.w*dpr;
    const doute=isDoubt(coin);
    ctx.strokeStyle=coin.isRef?'#35a7ff':doute?'#ffb020':'#22ff88';
    ctx.beginPath();ctx.ellipse(x,y,r,(coin.ry??coin.r)*rect.w*dpr,coin.th||0,0,7);ctx.stroke();
    ctx.fillStyle=coin.isRef?'#0b3f6b':doute?'#7a4d00':'#0b3d2e';
    const label=coin.v==null?'?':(DENOMS.find(d=>d.v===coin.v).label+(coin.isRef?' repère':doute?' ?':''));
    const tw=ctx.measureText(label).width+16*dpr;
    const lx=Math.min(Math.max(x,tw/2+2),c.width-tw/2-2);
    const ly=Math.max(y-r-30*dpr,2);
    ctx.fillRect(lx-tw/2,ly,tw,26*dpr);
    ctx.fillStyle='white';ctx.fillText(label,lx,ly+19*dpr);
  }
}
$('overlay').onclick=e=>{
  const el=e.target,rectEl=el.getBoundingClientRect();
  const rect=CoinDetect.containRect(rectEl.width,rectEl.height,sourceDims.w,sourceDims.h);
  const sx=((e.clientX-rectEl.left)-rect.x)/rect.w;
  const sy=((e.clientY-rectEl.top)-rect.y)/rect.h;
  let best=-1,bd=1e9;
  coins.forEach((c,i)=>{if(c.source!=='camera')return;
    const d=Math.hypot((c.x-sx)*sourceDims.w,(c.y-sy)*sourceDims.h);
    if(d<bd){bd=d;best=i;}});
  if(best>=0&&bd<coins[best].r*sourceDims.w*1.4)cycleCoin(best);
};
window.addEventListener('resize',drawOverlay);
window.addEventListener('orientationchange',()=>setTimeout(drawOverlay,150));
/* Scène redimensionnée (barre d'adresse, objectif, rotation) : repeindre.
   Vidéo qui change de résolution en cours de flux (Android caméra 2) :
   réaligner le format de scène sur les vraies dimensions. */
if(window.ResizeObserver)new ResizeObserver(()=>drawOverlay())
  .observe($('overlay').parentElement);
$('video').addEventListener('resize',()=>{
  if($('video').videoWidth)setStageAspect($('video').videoWidth,$('video').videoHeight);
  drawOverlay();
});

$('datasetBtn').onclick=()=>{
  if(!lastFrame){alert('Compte d’abord une photo ou une image caméra, corrige les valeurs, puis télécharge.');return;}
  const a=document.createElement('a');a.href=lastFrame.toDataURL('image/jpeg',.92);a.download=`pieces-${Date.now()}.jpg`;a.click();
  const meta={created:new Date().toISOString(),coins:coins.map(c=>({value_cents:c.v,x:c.x??null,y:c.y??null,r:c.r??null,source:c.source,isRef:!!c.isRef}))};
  const b=document.createElement('a');b.href=URL.createObjectURL(new Blob([JSON.stringify(meta,null,2)],{type:'application/json'}));b.download=`pieces-${Date.now()}.json`;b.click();
};

window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstall=e;$('installBtn').hidden=false;});
$('installBtn').onclick=async()=>{deferredInstall?.prompt();};
/* Mise à jour forcée : SW network-first + updateViaCache none + rechargement
   unique quand le nouveau SW prend la main. Fini l'ancienne version servie
   en silence depuis le cache (capture 13h48). */
if('serviceWorker' in navigator){
  navigator.serviceWorker.register('sw.js?v=10',{updateViaCache:'none'})
    .then(reg=>reg.update()).catch(()=>{});
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    try{
      if(sessionStorage.getItem('caisseReloadedFor')!==APP_VERSION){
        sessionStorage.setItem('caisseReloadedFor',APP_VERSION);
        location.reload();
      }
    }catch(e){}
  });
}
fetch('version.json?ts='+Date.now(),{cache:'no-store'})
  .then(r=>r.json())
  .then(v=>{if(v.version&&v.version!==APP_VERSION)$('updateBanner').hidden=false;})
  .catch(()=>{});
$('updateBtn').onclick=async()=>{
  try{
    const ks=await caches.keys();
    await Promise.all(ks.map(k=>caches.delete(k)));
    const reg=await navigator.serviceWorker?.getRegistration();
    await reg?.update();
  }catch(e){}
  location.reload();
};

render();
