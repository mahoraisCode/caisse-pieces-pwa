const $=id=>document.getElementById(id);
const APP_VERSION='v9.2';
let sourceDims={w:4,h:3}; // dimensions réelles vidéo/photo analysée (overlay)
const DENOMS=[{v:200,label:'2 €',d:25.75,family:'bi'},{v:100,label:'1 €',d:23.25,family:'bi'},{v:50,label:'50 c',d:24.25,family:'gold'},{v:20,label:'20 c',d:22.25,family:'gold'},{v:10,label:'10 c',d:19.75,family:'gold'},{v:5,label:'5 c',d:21.25,family:'copper'},{v:2,label:'2 c',d:18.75,family:'copper'},{v:1,label:'1 c',d:16.25,family:'copper'}];
let coins=[]; // {v,x,y,r,source,confidence}
let partialCoins=[]; // pièces coupées au bord : signalées, NON comptées (v9)
let stream=null,lastFrame=null,deferredInstall=null,lastMask=null,lastDebug=null,autoTimer=null;
let facing='environment',calibTarget=null,calibGuided=false;
const CALIB_KEY='caisseCalibrationV1',CAM_KEY='caisseCameraId';
let calibration={};
try{calibration=JSON.parse(localStorage.getItem(CALIB_KEY)||'{}');}catch(e){calibration={};}
const saveCalibration=()=>localStorage.setItem(CALIB_KEY,JSON.stringify(calibration));
/* Réglages : migration v7. D'anciens réglages (sensibilité/taille min) ont pu
   produire les faux positifs minuscules de la capture 13h48 ; on repart des
   valeurs par défaut v7, calibration et caméra conservées. */
const SETTINGS_KEY='caisseSettingsV7',SETTINGS_VER_KEY='caisseSettingsVersion';
(function migrateSettings(){
  try{
    if(localStorage.getItem(SETTINGS_VER_KEY)!=='7'){
      ['caisseSettings','caisseSensitivity','caisseMinSize','sensitivity','minSize']
        .forEach(k=>localStorage.removeItem(k));
      localStorage.removeItem(SETTINGS_KEY);
      localStorage.setItem(SETTINGS_VER_KEY,'7');
    }
    const saved=JSON.parse(localStorage.getItem(SETTINGS_KEY)||'null');
    if(saved){
      if(saved.sensitivity!=null)$('sensitivity').value=saved.sensitivity;
      if(saved.minSize!=null)$('minSize').value=saved.minSize;
      if(saved.distance)$('distance').value=saved.distance;
      $('autoScan').checked=!!saved.autoScan;
      $('showMask').checked=!!saved.showMask;
    }
  }catch(e){}
  const persist=()=>{try{localStorage.setItem(SETTINGS_KEY,JSON.stringify({
    sensitivity:+$('sensitivity').value,minSize:+$('minSize').value,
    distance:$('distance').value,autoScan:$('autoScan').checked,
    showMask:$('showMask').checked}));}catch(e){}};
  ['sensitivity','minSize','distance','autoScan','showMask']
    .forEach(id=>$(id).addEventListener('change',persist));
})();
$('appVersion').textContent=APP_VERSION;
$('footerVersion').textContent=APP_VERSION;
const calibratedCount=()=>DENOMS.filter(d=>calibration[d.v]?.samples?.length).length;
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
  if(partialCoins.length){
    verdict.className='verdict wait';
    verdict.textContent=`⚠️ ${partialCoins.length} pièce(s) au bord du cadre NON comptée(s) : remets-la entièrement dans le cadre, puis recompte.`;}
  else if(!coins.length){verdict.className='verdict wait';verdict.textContent=`Pose ${fmt(Math.max(change,0))} devant la caméra.`;}
  else if(diff===0&&coins.some(c=>c.source==='camera'&&c.confidence!=null&&c.confidence<0.5)){
    /* Somme juste mais pièce douteuse (20c/50c floues, capture 14h01) :
       ne pas affirmer, demander vérification/toucher le cercle. */
    verdict.className='verdict wait';
    verdict.textContent=`⚠️ ${fmt(posed)} — mais une pièce est douteuse (⚠️), vérifie avant de donner.`;}
  else if(diff===0){verdict.className='verdict ok';verdict.textContent=`✅ Exact : ${fmt(posed)} — tu peux donner au client.`;navigator.vibrate?.([80,40,80]);}
  else if(diff<0){verdict.className='verdict wait';verdict.textContent=`Il manque ${fmt(-diff)}.`;}
  else{verdict.className='verdict bad';verdict.textContent=`⚠️ Trop de ${fmt(diff)}.`;}
  $('detectedList').innerHTML=partialCoins.map(c=>`<span class="chip" title="Pièce coupée au bord, non comptée">⚠️ bord du cadre</span>`).join('')+coins.map((c,i)=>`<button class="chip" data-i="${i}" title="Toucher pour corriger">${DENOMS.find(d=>d.v===c.v).label}${c.source==='camera'?' 📷':''}${c.source==='camera'&&c.confidence!=null?' '+Math.round(c.confidence*100)+'%':''}${c.source==='camera'&&c.confidence<0.5?' ⚠️':''}</button>`).join('');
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
$('clearBtn').onclick=()=>{coins=[];partialCoins=[];render();};
$('nextBtn').onclick=()=>{coins=[];partialCoins=[];$('due').value='0.00';$('paid').value='0.00';render();$('due').focus();};
$('speakBtn').onclick=()=>{
  const posed=coins.reduce((s,c)=>s+c.v,0);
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
      `${settings.facingMode?' · '+settings.facingMode:''}. Objectif principal arrière, 20–25 cm, image nette d’abord : ne rapproche pas si ça devient flou, évite le grand-angle. Touche la pièce à l’écran pour relancer le point si ton téléphone l’accepte.`;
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
  const scale=Math.min(1,900/Math.max(w,h)),c=document.createElement('canvas'); // downscale: casse la texture bois, plus rapide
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
  const img=new Image();img.onload=()=>{setStageAspect(img.naturalWidth,img.naturalHeight);
    lastFrame=captureCanvas(img,img.naturalWidth,img.naturalHeight);
    const ph=$('photoView');ph.src=lastFrame.toDataURL('image/jpeg',.9);ph.style.display='block';
    $('camPlaceholder').style.display='none';detectCoins(lastFrame);URL.revokeObjectURL(img.src);};
  img.src=URL.createObjectURL(f);
};

/* Vision locale v2 (detection.js): soustraction fond des bords + Otsu,
   fermeture morphologique, debug. Pas un modèle entraîné: correction au toucher. */
function runDetect(canvas,useCalibration=true){
  const w=canvas.width,h=canvas.height,ctx=canvas.getContext('2d');
  const data=ctx.getImageData(0,0,w,h).data;
  const pxPerMm=2.45*parseFloat($('distance').value)*(Math.max(w,h)/640); // a priori d'échelle faible, les tailles relatives priment
  return CoinDetect.detect(data,w,h,{
    sensitivity:+$('sensitivity').value,minSize:+$('minSize').value,pxPerMm,
    calibration:useCalibration?calibration:null,scaleKnown:false});
}
async function detectCoins(canvas){
  sourceDims={w:canvas.width,h:canvas.height};
  if($('useModel')?.checked&&window.CoinModel){
    try{
      $('modelInfo').textContent='🤖 Modèle : chargement/inférence…';
      const r=await CoinModel.detectModel(canvas,0.5);
      coins=r.coins;lastMask=null;
      /* v9 garde modèle : le modèle nano lit une 1 € bimétallique en 50 c
         (capture 15h16). Le classique voit le centre argenté : s'il trouve
         une bimétallique au même endroit, sa valeur prime. Les pièces
         coupées au bord viennent aussi du classique. */
      try{
        const classic=runDetect(canvas,true);
        partialCoins=classic.partialCoins||[];
        for(const mc of coins){
          const bi=(classic.coins||[]).find(c=>c.family==='bi'&&
            Math.hypot((c.x-mc.x)*canvas.width,(c.y-mc.y)*canvas.height)
              <Math.max(c.r,mc.r)*canvas.width*0.8);
          if(bi&&mc.v<100){mc.v=bi.v;mc.family='bi';
            mc.confidence=Math.min(mc.confidence??0.58,0.58);
            mc.matchedBy='modèle+bimétallique';}
        }
      }catch(e){partialCoins=[];}
      $('debugInfo').textContent=`${APP_VERSION} · mode modèle nano · ${coins.length} pièce(s) · ${r.ms} ms sur ce téléphone · confiance affichée par pièce`;
      $('modelInfo').textContent='🤖 Mode modèle actif. Doute = cercle orange, touche le cercle pour corriger. Décoche pour revenir au classique+calibration.';
      if(!coins.length&&!autoTimer)alert('Modèle : aucune pièce détectée. Pièces grandes, séparées, bonne lumière — ou décoche le mode modèle pour le classique.');
      render();return;
    }catch(e){
      $('modelInfo').textContent='🤖 Modèle indisponible ('+e.message+') — retour vision classique.';
      $('useModel').checked=false;
    }
  }
  const res=runDetect(canvas,true);
  /* Défense en profondeur : même si un vieux detection.js traîne en cache,
     aucune pièce minuscule ne passe (plancher 7,2 % + cohérence de taille). */
  const floor=Math.round(Math.min(canvas.width,canvas.height)*0.072);
  coins=res.coins.filter(c=>c.diamPx>=floor);
  if(coins.length>1){const big=Math.max(...coins.map(c=>c.diamPx));
    coins=coins.filter(c=>c.diamPx>=big*0.48);}
  partialCoins=res.partialCoins||[];
  const filtered=res.coins.length-coins.length;
  lastMask={mask:res.mask,w:canvas.width,h:canvas.height};lastDebug=res.debug;
  $('debugInfo').textContent=
    `${APP_VERSION} · méthode ${res.debug.method} · fond rgb(${res.debug.bg.join(',')}) · `+
    (filtered?`${filtered} minuscule(s) filtrée(s) · `:'')+
    `${coins.length} pièce(s)${partialCoins.length?' + '+partialCoins.length+' au bord non comptée(s)':''} · calibration ${res.debug.calibratedCount||0}/8 · `+
    `échelle ${res.debug.scaleUsed||'?'} px/mm · diamètre min ${res.debug.minDiamPx||'?'}px · masque ${Math.round((res.debug.maskRatio||0)*100)}% · `+
    `essais: ${res.debug.trials.map(t=>`${t.name}:${t.coins}`).join(' ')}`;
  if(!coins.length&&!autoTimer)alert('Aucune pièce détectée. Fond uni (clair ou sombre), pièces séparées à plat, cadre rempli par les pièces, bonne lumière, bon objectif (pas grand-angle). Active « Voir le masque » dans Réglages, augmente la sensibilité, ou ajout manuel.');
  render();
}

/* Calibration guidée : une pièce seule par capture, empreinte en localStorage. */
function syncCalibSticky(){
  const bar=$('calibSticky');if(!bar)return;
  const d=DENOMS.find(x=>x.v===calibTarget);
  bar.hidden=!d;
  if(d)$('calibStickyText').textContent=
    `🎯 Calibrage ${calibratedCount()}/8 — ${d.label} seule, nette à 20–25 cm, dans le petit cercle.`;
  $('calibCaptureSticky').disabled=$('calibCapture').disabled;
}
function renderCalibration(){
  $('calibProgress').textContent=calibratedCount()+'/8 calibrées';
  $('calibGuide').style.display=calibTarget?'grid':'none';
  $('calibCoins').innerHTML='';
  for(const d of DENOMS){
    const n=calibration[d.v]?.samples?.length||0;
    const b=document.createElement('button');
    b.className='coin '+d.family+(calibTarget===d.v?' selected':'');
    b.innerHTML=`${d.label}<small>${n?'✓ ×'+n:'à faire'}</small>`;
    b.onclick=()=>{calibTarget=d.v;$('calibCapture').disabled=false;
      $('calibInstruction').className='verdict wait';
      $('calibInstruction').textContent=`Pose UNE pièce de ${d.label} seule, nette à 20–25 cm, dans le petit cercle guide. Pas besoin de le remplir : si ça devient flou, recule. Puis Capturer.`;
      renderCalibration();};
    $('calibCoins').appendChild(b);
  }
  syncCalibSticky();
}
$('calibCaptureSticky').onclick=()=>$('calibCapture').click();
/* Zoom numérique centre pour le calibrage v9.2 : à 20-25 cm net, la pièce
   est petite dans le cadre (capture Mou 15h52) et rapprocher = flou.
   On recadre le centre (72 %) et on l'agrandit à la taille d'analyse ;
   coordonnées et diamRatio sont ramenés à l'image d'origine ensuite. */
function centerZoomCanvas(canvas,ratio=0.72){
  const cw=Math.round(canvas.width*ratio),ch=Math.round(canvas.height*ratio);
  const x0=Math.round((canvas.width-cw)/2),y0=Math.round((canvas.height-ch)/2);
  const c=document.createElement('canvas');c.width=canvas.width;c.height=canvas.height;
  const ctx=c.getContext('2d');ctx.imageSmoothingEnabled=true;
  ctx.drawImage(canvas,x0,y0,cw,ch,0,0,c.width,c.height);
  return {canvas:c,x0,y0,cw,ch,zoom:canvas.width/cw};
}
$('calibCapture').onclick=()=>{
  if(!calibTarget)return;
  const v=$('video');
  let canvas=null;
  if(stream&&v.videoWidth)canvas=captureCanvas(v,v.videoWidth,v.videoHeight);
  else if(lastFrame)canvas=lastFrame;
  if(!canvas){alert('Ouvre d’abord la caméra (ou prends une photo), pose la pièce seule, puis Capturer.');return;}
  lastFrame=canvas;
  const zoom=centerZoomCanvas(canvas);
  const res=runDetect(zoom.canvas,false);
  lastMask=null; // masque du zoom centre : ne pas le dessiner sur l'image entière
  let check=CoinDetect.validateCalibrationCoin(res.coins,zoom.canvas.width,zoom.canvas.height);
  if(!check.ok&&check.reason!=='multiple'){
    /* v9.2 : pièce pâle non segmentée (capture Mou 15h52) — chercheur
       guidé dans le petit cercle, valeur déjà dite par l'utilisateur. */
    try{
      const zctx=zoom.canvas.getContext('2d');
      const zdata=zctx.getImageData(0,0,zoom.canvas.width,zoom.canvas.height).data;
      const guide=CoinDetect.findGuideCoin(zdata,zoom.canvas.width,zoom.canvas.height);
      if(guide&&guide.guideScore>=50)check={ok:true,coin:guide,viaGuide:true};
    }catch(e){}
  }
  if(check.coin){ // retour aux coordonnées de l'image d'origine (overlay)
    const c=check.coin;
    c.x=(zoom.x0+c.x*zoom.cw)/canvas.width;
    c.y=(zoom.y0+c.y*zoom.ch)/canvas.height;
    c.r=c.r*zoom.cw/canvas.width;
    c.diamPx=Math.round(c.diamPx*zoom.cw/canvas.width);
    if(c.fingerprint)c.fingerprint.diamRatio=
      Math.round(c.fingerprint.diamRatio*zoom.cw/canvas.width*10000)/10000;
  }
  if(!check.ok){
    $('calibStatus').textContent='❌ '+check.message;
    $('calibInstruction').className='verdict bad';
    $('calibInstruction').textContent=check.message;
    coins=check.coin?[check.coin]:[];render();return;
  }
  const coin=check.coin;
  const entry=calibration[calibTarget]||{samples:[]};
  entry.samples.push(coin.fingerprint);
  if(entry.samples.length>6)entry.samples=entry.samples.slice(-6);
  entry.updated=new Date().toISOString();
  calibration[calibTarget]=entry;saveCalibration();
  const d=DENOMS.find(x=>x.v===calibTarget);
  coins=[Object.assign({},coin,{v:calibTarget,confidence:1,matchedBy:'calibration'})];
  $('calibStatus').textContent=
    `✅ ${d.label} mémorisée (${entry.samples.length} capture(s), zoom centre ×${zoom.zoom.toFixed(1)}${check.viaGuide?', chercheur guidé':''}, diamètre vu ${coin.diamPx}px à distance nette). `+
    'Refais pile/face si tu veux, ou Pièce suivante.';
  $('calibInstruction').className='verdict ok';
  $('calibInstruction').textContent=`${d.label} calibrée ✓ — ${calibratedCount()}/8 pièces connues.`;
  renderCalibration();render();updateCalibOnboarding();
  if(calibGuided){
    if(calibratedCount()===8){
      calibGuided=false;
      $('calibInstruction').className='verdict ok';
      $('calibInstruction').textContent='🎉 Calibrage terminé : 8/8. Pose maintenant les pièces du rendu et Compter.';
      document.querySelector('.cameraCard')?.scrollIntoView({behavior:'smooth',block:'start'});
    }else{
      const next=DENOMS.find(d=>!calibration[d.v]?.samples?.length);
      if(next){calibTarget=next.v;$('calibCapture').disabled=false;
        $('calibInstruction').className='verdict wait';
        $('calibInstruction').textContent=`✓ ${calibratedCount()}/8 — maintenant UNE pièce de ${next.label} seule, nette à 20–25 cm, dans le petit cercle guide, puis Capturer.`;
        renderCalibration();}
    }
  }
};
$('calibNext').onclick=()=>{
  const next=DENOMS.find(d=>!calibration[d.v]?.samples?.length)||DENOMS[0];
  calibTarget=next.v;$('calibCapture').disabled=false;
  $('calibInstruction').className='verdict wait';
  $('calibInstruction').textContent=calibratedCount()===8
    ?'8/8 calibrées 🎉 Pose maintenant plusieurs pièces et Compter.'
    :`Pose UNE pièce de ${next.label} seule, nette à 20–25 cm, dans le petit cercle guide. Pas besoin de le remplir : si ça devient flou, recule. Puis Capturer.`;
  renderCalibration();
};
$('calibReset').onclick=()=>{
  if(!confirm('Effacer toute la calibration mémorisée sur ce téléphone ?'))return;
  calibration={};saveCalibration();calibTarget=null;$('calibCapture').disabled=true;
  $('calibStatus').textContent='Calibration effacée. L’app devine par famille + taille.';
  renderCalibration();updateCalibOnboarding(true);
};
renderCalibration();
if(calibratedCount())$('calibStatus').textContent=
  `Calibration retrouvée : ${calibratedCount()}/8 pièces. Même fond, même distance, même objectif qu’à la calibration = meilleurs résultats.`;
$('autoScan').onchange=e=>{
  clearInterval(autoTimer);autoTimer=null;
  if(e.target.checked){autoTimer=setInterval(()=>{const v=$('video');
    if(stream&&v.videoWidth){lastFrame=captureCanvas(v,v.videoWidth,v.videoHeight);detectCoins(lastFrame);}},900);}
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
  if($('showMask')?.checked&&lastMask){
    const mc=document.createElement('canvas');mc.width=lastMask.w;mc.height=lastMask.h;
    const mctx=mc.getContext('2d'),img=mctx.createImageData(lastMask.w,lastMask.h);
    for(let p=0;p<lastMask.mask.length;p++)if(lastMask.mask[p]){
      img.data[p*4]=255;img.data[p*4+1]=40;img.data[p*4+2]=40;img.data[p*4+3]=110;}
    mctx.putImageData(img,0,0);ctx.imageSmoothingEnabled=false;
    ctx.drawImage(mc,rect.x*dpr,rect.y*dpr,rect.w*dpr,rect.h*dpr);}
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
    const doute=coin.confidence!=null&&coin.confidence<0.5;
    ctx.strokeStyle=doute?'#ffb020':'#22ff88';
    ctx.beginPath();ctx.arc(x,y,r,0,7);ctx.stroke();
    ctx.fillStyle=doute?'#7a4d00':'#0b3d2e';
    const label=DENOMS.find(d=>d.v===coin.v).label+(doute?' ?':'');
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
  const meta={created:new Date().toISOString(),coins:coins.map(c=>({value_cents:c.v,x:c.x??null,y:c.y??null,r:c.r??null,source:c.source}))};
  const b=document.createElement('a');b.href=URL.createObjectURL(new Blob([JSON.stringify(meta,null,2)],{type:'application/json'}));b.download=`pieces-${Date.now()}.json`;b.click();
};

window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstall=e;$('installBtn').hidden=false;});
$('installBtn').onclick=async()=>{deferredInstall?.prompt();};
/* Mise à jour forcée : SW network-first + updateViaCache none + rechargement
   unique quand le nouveau SW prend la main. Fini l'ancienne version servie
   en silence depuis le cache (capture 13h48). */
if('serviceWorker' in navigator){
  navigator.serviceWorker.register('sw.js?v=9.2',{updateViaCache:'none'})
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

/* v9.2 — onboarding calibrage dès l’arrivée (demande Mou).
   Calibration incomplète (<8/8) : écran bloquant au chargement, choix
   explicite calibrer ou passer (avec avertissement). Passer ne bloque
   pas définitivement : bandeau « Reprendre » permanent, et la demande
   revient à la prochaine ouverture tant que ce n’est pas 8/8.
   Calibration complète reconnue : aucun écran, usage direct. */
function nextCalibDenom(){return DENOMS.find(d=>!calibration[d.v]?.samples?.length)||null;}
function updateCalibOnboarding(showOverlay=false){
  const n=calibratedCount(),next=nextCalibDenom();
  $('onboardingCount').textContent=`${n}/8 calibrées`;
  $('onboardingBar').style.width=(n/8*100)+'%';
  $('onboardingSteps').innerHTML=DENOMS.map(d=>{
    const done=!!calibration[d.v]?.samples?.length;
    const cur=next&&d.v===next.v;
    return `<div class="onboardingStep${done?' done':''}${cur?' current':''}">${d.label}<small>${done?'✓ fait':cur?'à faire maintenant':'à faire'}</small></div>`;
  }).join('');
  $('onboardingNext').textContent=n===0
    ?'8 pièces, environ 2 minutes. Commence par la pièce de '+(next?next.label:'')+'.'
    :n<8?`Calibration retrouvée : ${n}/8. Il reste ${8-n} pièce(s), prochaine : ${next.label}.`
    :'Calibration complète : 8/8 🎉';
  $('onboardingStart').textContent=n===0?'📷 Commencer le calibrage':'📷 Reprendre le calibrage ('+n+'/8)';
  const incomplete=n<8;
  $('calibBanner').hidden=!incomplete||!$('calibOnboarding').hidden;
  if(incomplete)$('calibBannerText').textContent=
    `⚠️ Calibrage incomplet : ${n}/8 — valeurs devinées, vérifie avant de donner.`;
  if(showOverlay&&incomplete){
    $('onboardingMain').hidden=false;$('onboardingWarn').hidden=true;
    $('calibOnboarding').hidden=false;$('calibBanner').hidden=true;
    document.body.style.overflow='hidden';
    setTimeout(()=>$('onboardingStart').focus(),50);
  }
  if(!incomplete){
    $('calibOnboarding').hidden=true;$('calibBanner').hidden=true;
    document.body.style.overflow='';
  }
}
async function startGuidedCalibration(){
  calibGuided=true;
  $('calibOnboarding').hidden=true;document.body.style.overflow='';
  updateCalibOnboarding();
  const next=nextCalibDenom();
  if(next){calibTarget=next.v;$('calibCapture').disabled=false;
    $('calibInstruction').className='verdict wait';
    $('calibInstruction').textContent=`Pose UNE pièce de ${next.label} seule, nette à 20–25 cm, dans le petit cercle guide. Pas besoin de le remplir : si ça devient flou, recule. Puis Capturer. (${calibratedCount()}/8)`;}
  renderCalibration();
  if(!stream)await startCamera();
  document.querySelector('.cameraCard')?.scrollIntoView({behavior:'smooth',block:'start'});
}
$('onboardingStart').onclick=startGuidedCalibration;
$('calibBannerBtn').onclick=startGuidedCalibration;
$('onboardingSkip').onclick=()=>{
  $('onboardingMain').hidden=true;$('onboardingWarn').hidden=false;
  setTimeout(()=>$('onboardingBack').focus(),50);
};
$('onboardingBack').onclick=()=>{
  $('onboardingWarn').hidden=true;$('onboardingMain').hidden=false;
  setTimeout(()=>$('onboardingStart').focus(),50);
};
$('onboardingSkipConfirm').onclick=()=>{
  calibGuided=false;
  $('calibOnboarding').hidden=true;document.body.style.overflow='';
  updateCalibOnboarding();
};
updateCalibOnboarding(true);
render();
