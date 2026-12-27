'use strict';
const $=id=>document.getElementById(id);
const APP_VERSION='v11.1';
const DENOMS=CoinDetect.DENOMS,COIN_ORDER=[200,100,50,20,10,5,2,1],BILLS=[500,1000,2000,5000,10000,20000,50000];
const CAM_KEY='caisseCameraId',SETTINGS_KEY='caisseSettingsV10';
const fmt=c=>(c/100).toLocaleString('fr-FR',{style:'currency',currency:'EUR'});
const coinName=v=>DENOMS.find(d=>d.v===v).label;
const app=$('app'),video=$('video');

/* ---------- État ---------- */
let mode='cam';            // cam | man
let target=null;           // somme à rendre en centimes, null = pas saisie
let coins=[],partials=[];  // lus par la caméra
let manual=[];             // billets et pièces saisis, dans l'ordre
let scan='idle';           // idle | none | noref | ok
let tooFar=false,frozen=null; // frozen : null | 'edit' | 'photo'
let celebrated=null,skipUntil=0;
let settings={countRef:false,autoScan:true,soundOn:true};
try{Object.assign(settings,JSON.parse(localStorage.getItem(SETTINGS_KEY)||'{}'));}catch(e){}
for(const k of ['countRef','autoScan','soundOn']){$(k).checked=!!settings[k];
  $(k).addEventListener('change',()=>{settings[k]=$(k).checked;
    try{localStorage.setItem(SETTINGS_KEY,JSON.stringify(settings));}catch(e){}
    if(k==='autoScan')kick();render();});}

const sum=a=>a.reduce((s,v)=>s+v,0),isBill=v=>v>=500;
/* La 1 € repère n'entre dans la somme que si la case est cochée. Une seule
   1 € sert de repère : les autres 1 € posées sont toujours comptées. */
const counted=()=>coins.filter(c=>!c.isRef||settings.countRef);
const isDoubt=c=>c.v==null||(!c.isRef&&!c.fixed&&c.confidence<.5);
/* Caméra : pièces vues + billets saisis (la caméra ne voit pas les billets).
   Manuel : seulement ce qui est saisi. Jamais une pièce comptée deux fois. */
function reading(){
  if(mode==='man')return {total:sum(manual),any:manual.length>0,known:true,sure:true};
  const list=counted(),bills=sum(manual.filter(isBill));
  return {total:sum(list.map(c=>c.v||0))+bills,any:list.length>0||bills>0,
    known:scan!=='noref'&&!list.some(c=>c.v==null),sure:!list.some(isDoubt)&&!partials.length};
}
function stateOf(r){
  if(target==null)return 'none';
  if(!r.known)return 'under';
  if(r.total<target)return 'under';
  if(r.total>target)return 'over';
  return r.sure?'exact':'check';
}

/* ---------- Affichage ---------- */
function render(){
  const r=reading(),st=stateOf(r),gap=target==null?0:r.total-target;
  app.dataset.mode=mode;app.dataset.state=st;
  $('posedSum').textContent=r.known?fmt(r.total):'?';
  $('dueSum').textContent=target==null?'Saisir':fmt(target);
  $('diff').textContent=st==='none'?'':st==='exact'?'✓':st==='check'?'✓ ?':!r.known?'−':(gap<0?'− ':'+ ')+fmt(Math.abs(gap));
  $('diff').setAttribute('aria-label',{none:'',exact:'Somme exacte',check:'Exact à vérifier',under:'Il manque '+fmt(Math.abs(gap)),over:'Trop de '+fmt(Math.abs(gap))}[st]);
  const skipping=Date.now()<skipUntil;
  $('nextBtn').textContent=skipping?'Passer quand même ?':st==='exact'?'✓ Valider':'Valider';
  const bills=manual.filter(isBill);
  $('billBtn').textContent=bills.length?'Billets '+sum(bills)/100+' €':'+ Billet';
  for(const b of document.querySelectorAll('[data-add]')){const n=manual.filter(v=>v===+b.dataset.add).length;
    let tag=b.querySelector('.n');if(n&&!tag){tag=document.createElement('span');tag.className='n';b.append(tag);}
    if(tag){tag.hidden=!n;tag.textContent='×'+n;}}
  $('undoBtn').disabled=$('clearBtn').disabled=!manual.length;$('billUndo').disabled=!bills.length;
  $('camOff').hidden=!!stream||frozen==='photo';
  $('resumeBtn').hidden=!frozen||!$('picker').hidden||!$('billPop').hidden;
  $('scanBtn').hidden=settings.autoScan||!!frozen||!stream||!$('billPop').hidden;
  $('startCam').textContent=stream?'⏹ Arrêter la caméra':'📷 Ouvrir la caméra';
  $('scanOpt').disabled=!stream;
  const m=message(st);$('msg').hidden=!m;if($('msg').textContent!==m)$('msg').textContent=m;
  drawOverlay();
  if(st==='exact'){const key=target+':'+mode;if(celebrated!==key){celebrated=key;celebrate();}}
  else if(st!=='check')celebrated=null;
}
function message(st){
  if(mode!=='cam'||(!stream&&frozen!=='photo'))return '';
  if(scan==='noref')return 'Je ne vois pas la 1 €. Pose-la à côté des pièces, ou rapproche le téléphone.';
  if(partials.length)return 'Une pièce dépasse du cadre : elle n’est pas comptée.';
  if(coins.some(c=>c.v==null))return 'Touche les pièces « ? » pour choisir leur valeur.';
  if(scan==='none')return 'Aucune pièce vue. Pose-les à plat avec une 1 €, ou rapproche le téléphone.';
  if(tooFar)return 'Rapproche le téléphone.';
  if(tiltDeg()>15)return 'Mets le téléphone bien à plat au-dessus des pièces.';
  if(st==='check')return 'Somme juste, mais vérifie les pièces « ? ».';
  return '';
}
/* Zone de l'image affichée : la vidéo remplit le cadre, la photo est entière. */
function viewRect(){
  const s=$('camPane').getBoundingClientRect();
  if(frozen==='photo'&&lastFrame)return CoinDetect.containRect(s.width,s.height,lastFrame.width,lastFrame.height);
  return {x:0,y:0,w:s.width,h:s.height};
}
function drawOverlay(){
  const c=$('overlay'),W=c.clientWidth,H=c.clientHeight;if(!W||!H)return;
  const dpr=window.devicePixelRatio||1,cw=Math.round(W*dpr),ch=Math.round(H*dpr);
  if(c.width!==cw||c.height!==ch){c.width=cw;c.height=ch;}
  const g=c.getContext('2d'),v=viewRect();g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,W,H);
  g.font='800 17px system-ui,sans-serif';g.textAlign='center';g.textBaseline='middle';
  const ring=(k,color,dash,label)=>{const x=v.x+k.x*v.w,y=v.y+k.y*v.h,r=k.r*v.w;
    for(const [lw,col] of [[7,'#0009'],[4,color]]){g.lineWidth=lw;g.strokeStyle=col;g.setLineDash(dash);
      g.beginPath();g.ellipse(x,y,r,(k.ry??k.r)*v.w,k.th||0,0,7);g.stroke();}
    g.setLineDash([]);const tw=g.measureText(label).width+14,lx=Math.min(Math.max(x,tw/2+2),W-tw/2-2),ly=Math.min(Math.max(y,14),H-14);
    g.fillStyle='#10231be0';g.beginPath();g.roundRect?g.roundRect(lx-tw/2,ly-13,tw,26,6):g.rect(lx-tw/2,ly-13,tw,26);g.fill();
    g.fillStyle=color;g.fillText(label,lx,ly+1);};
  for(const k of partials)ring(k,'#ffffff',[4,8],'bord');
  for(const k of coins)k.isRef?ring(k,'#6cc4ff',[],settings.countRef?'1 €':'repère')
    :isDoubt(k)?ring(k,'#ffffff',[9,7],k.v==null?'?':coinName(k.v)+' ?'):ring(k,'#5dff9e',[],coinName(k.v));
}

/* ---------- Son et vibration ---------- */
let audio=null;
function unlockAudio(){try{audio=audio||new (window.AudioContext||window.webkitAudioContext)();if(audio.state==='suspended')audio.resume();}catch(e){}}
function celebrate(){
  if(!settings.soundOn)return;
  try{navigator.vibrate?.([70,50,120]);}catch(e){}
  if(!audio||audio.state!=='running')return;
  [[880,0],[1318.5,.11]].forEach(([f,t])=>{const o=audio.createOscillator(),g=audio.createGain(),a=audio.currentTime+t;
    o.frequency.value=f;g.gain.setValueAtTime(.0001,a);g.gain.exponentialRampToValueAtTime(.35,a+.012);g.gain.exponentialRampToValueAtTime(.0001,a+.17);
    o.connect(g).connect(audio.destination);o.start(a);o.stop(a+.19);});
}
addEventListener('pointerdown',()=>{unlockAudio();if(stream)watchTilt();},{capture:true});

/* ---------- Modes ---------- */
function setMode(m){
  if(m===mode)return;mode=m;closePops();skipUntil=0;celebrated=null;
  $('tabCam').setAttribute('aria-selected',m==='cam');$('tabMan').setAttribute('aria-selected',m==='man');
  $('camPane').hidden=m!=='cam';$('manPane').hidden=m!=='man';
  if(m==='cam'){clearReading();startCamera();}else stopCamera();
  render();
}
$('tabCam').onclick=()=>setMode('cam');$('tabMan').onclick=()=>setMode('man');
function clearReading(){coins=[];partials=[];scan='idle';tooFar=false;frozen=null;reads=[];epoch++;$('photoView').hidden=true;$('picker').hidden=true;}

/* ---------- Saisie manuelle ---------- */
const add=v=>{manual.push(v);skipUntil=0;try{navigator.vibrate?.(12);}catch(e){}render();};
const removeLast=test=>{const i=manual.findLastIndex?manual.findLastIndex(test):manual.map(test).lastIndexOf(true);if(i>=0)manual.splice(i,1);render();};
/* Appui court = ajouter, appui long = retirer une. */
function addButton(parent,v){
  const b=document.createElement('button');b.type='button';b.dataset.add=v;
  b.className=isBill(v)?'bill b'+v/100:'coin v'+v+' '+DENOMS.find(d=>d.v===v).family;
  b.textContent=isBill(v)?v/100+' €':coinName(v);
  let timer=0,long=false;
  b.onpointerdown=()=>{long=false;timer=setTimeout(()=>{long=true;removeLast(x=>x===v);},500);};
  b.onpointerup=b.onpointerleave=b.onpointercancel=()=>clearTimeout(timer);
  b.oncontextmenu=e=>e.preventDefault();
  b.onclick=()=>{if(long){long=false;return;}add(v);};
  parent.append(b);
}
BILLS.forEach(v=>{addButton($('bills'),v);addButton($('billPopList'),v);});
COIN_ORDER.forEach(v=>addButton($('manualCoins'),v));
$('undoBtn').onclick=()=>removeLast(()=>true);$('billUndo').onclick=()=>removeLast(isBill);
$('billClose').onclick=()=>{closePops();render();};
$('clearBtn').onclick=()=>{manual=[];render();};
$('billBtn').onclick=()=>{const open=$('billPop').hidden;closePops();$('billPop').hidden=!open;$('billBtn').setAttribute('aria-expanded',open);render();};
function closePops(){$('billPop').hidden=true;$('picker').hidden=true;$('billBtn').setAttribute('aria-expanded',false);}

/* ---------- Valider : client suivant ---------- */
$('nextBtn').onclick=()=>{
  const st=stateOf(reading());
  /* somme pas exacte : un second appui est demandé, pour éviter l'erreur */
  if((st==='under'||st==='over')&&Date.now()>=skipUntil){skipUntil=Date.now()+3000;render();setTimeout(render,3050);return;}
  const had=target!=null;target=null;manual=[];skipUntil=0;celebrated=null;closePops();clearReading();render();kick();
  if(had)openAmount();
};

/* ---------- Clavier : somme à rendre ---------- */
const entry={due:0,price:0,paid:0};let field='due',calc=false,fresh=true;
const dlg=$('amount');
const entryValue=()=>calc?entry.paid-entry.price:entry.due;
function renderAmount(){
  $('segDirect').setAttribute('aria-pressed',!calc);$('segCalc').setAttribute('aria-pressed',calc);$('paidQuick').hidden=!calc;
  for(const b of dlg.querySelectorAll('.amt')){const f=b.dataset.field;b.hidden=(f==='due')===calc;b.classList.toggle('active',f===field);
    b.querySelector('strong').textContent=fmt(entry[f]);}
  const v=entryValue();$('amountOk').disabled=v<=0;
  $('amountOk').textContent=!calc?'OK':v>0?'OK, rendre '+fmt(v):entry.paid&&v<0?'Il manque '+fmt(-v):'OK';
}
function openAmount(){if(dlg.open)return;closePops();closeSheet();entry.due=target||0;entry.price=entry.paid=0;field=calc?'price':'due';fresh=true;renderAmount();dlg.showModal();}
/* Comme un terminal de paiement : 2 5 0 donne 2,50 € */
function key(k){
  let v=fresh&&k!=='del'?0:entry[field];fresh=false;
  v=k==='del'?Math.floor(v/10):k==='00'?v*100:v*10+ +k;
  if(v<=999999)entry[field]=v;renderAmount();
}
for(const k of ['1','2','3','4','5','6','7','8','9','00','0','del']){const b=document.createElement('button');b.type='button';
  b.textContent=k==='del'?'⌫':k;if(k==='del')b.setAttribute('aria-label','Effacer');b.onclick=()=>key(k);$('keys').append(b);}
for(const v of BILLS){const b=document.createElement('button');b.type='button';b.className='bill b'+v/100;b.textContent=v/100+' €';
  b.onclick=()=>{entry.paid=v;field='paid';fresh=true;renderAmount();};$('paidQuick').append(b);}
$('segDirect').onclick=()=>{calc=false;field='due';fresh=true;renderAmount();};
$('segCalc').onclick=()=>{calc=true;field='price';fresh=true;renderAmount();};
dlg.querySelectorAll('.amt').forEach(b=>b.onclick=()=>{field=b.dataset.field;fresh=true;renderAmount();});
function confirmAmount(){const v=entryValue();if(v<=0)return;target=v;celebrated=null;skipUntil=0;dlg.close();render();}
$('amountOk').onclick=confirmAmount;$('amountCancel').onclick=()=>dlg.close();
dlg.addEventListener('keydown',e=>{
  if(/^\d$/.test(e.key))key(e.key);else if(e.key==='Backspace')key('del');
  else if(e.key==='Enter'){e.preventDefault();confirmAmount();}});
dlg.addEventListener('close',()=>kick());
$('enterBtn').onclick=$('dueBtn').onclick=openAmount;

/* ---------- Options ---------- */
function closeSheet(){$('options').hidden=$('sheetBack').hidden=true;$('optBtn').setAttribute('aria-expanded',false);}
$('optBtn').onclick=()=>{$('options').hidden=$('sheetBack').hidden=false;$('optBtn').setAttribute('aria-expanded',true);$('optClose').focus({preventScroll:true});};
$('optClose').onclick=$('sheetBack').onclick=closeSheet;
addEventListener('keydown',e=>{if(e.key==='Escape'){closeSheet();closePops();render();}});
$('speakBtn').onclick=()=>{const r=reading(),st=stateOf(r),gap=target==null?0:Math.abs(r.total-target);
  const u=new SpeechSynthesisUtterance(!r.known?'Je ne peux pas encore mesurer les pièces.':
    fmt(r.total)+{none:'',exact:', exact',check:', à vérifier',under:', il manque '+fmt(gap),over:', trop de '+fmt(gap)}[st]);
  u.lang='fr-FR';speechSynthesis.cancel();speechSynthesis.speak(u);};

/* ---------- Caméra ---------- */
let stream=null,facing='environment',camId=0,wake=null;
async function listCameras(){
  try{const cams=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='videoinput'),sel=$('cameraSelect'),saved=localStorage.getItem(CAM_KEY)||'';
    sel.replaceChildren(new Option('Arrière par défaut',''),...cams.map((c,i)=>new Option(c.label||'Caméra '+(i+1),c.deviceId)));
    if(cams.some(c=>c.deviceId===saved))sel.value=saved;}catch(e){}
}
function stopCamera(){camId++;stream?.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;epoch++;$('torchBtn').disabled=true;
  wake?.release?.().catch(()=>{});wake=null;}
async function startCamera(){
  stopCamera();const id=camId;$('camOffText').textContent='Ouverture de la caméra…';$('camOffBtn').hidden=true;render();
  const size={width:{ideal:1920},height:{ideal:1440},focusMode:{ideal:'continuous'},exposureMode:{ideal:'continuous'}};
  const dev=localStorage.getItem(CAM_KEY)||'',tries=[];if(dev)tries.push({deviceId:{exact:dev},...size});
  tries.push({facingMode:{ideal:facing},...size},true);let s=null,err=null;
  for(const v of tries){try{s=await navigator.mediaDevices.getUserMedia({video:v,audio:false});break;}catch(e){err=e;if(e.name==='NotAllowedError')break;}
    if(id!==camId)return;}
  if(id!==camId||mode!=='cam'){s?.getTracks().forEach(t=>t.stop());return;}
  $('camOffBtn').hidden=false;
  if(!s){$('camOffText').textContent=err?.name==='NotAllowedError'?'La caméra est bloquée. Autorise-la dans les réglages du navigateur, ou passe en Manuel.':'Caméra indisponible. Réessaie, ou passe en Manuel.';render();return;}
  try{video.srcObject=s;await video.play();}catch(e){if(id!==camId)return;}
  if(id!==camId){s.getTracks().forEach(t=>t.stop());return;}
  stream=s;$('camOffText').textContent='Caméra arrêtée.';
  const track=s.getVideoTracks()[0],set=track.getSettings?.()||{};
  track.addEventListener('ended',()=>{if(stream===s){stopCamera();render();}});
  $('torchBtn').disabled=!track.getCapabilities?.().torch;
  if(set.deviceId)try{localStorage.setItem(CAM_KEY,set.deviceId);}catch(e){}
  listCameras();watchTilt();navigator.wakeLock?.request('screen').then(w=>{if(id===camId)wake=w;else w.release();}).catch(()=>{});
  render();kick();
}
$('camOffBtn').onclick=startCamera;
$('startCam').onclick=()=>{closeSheet();if(stream){clearReading();stopCamera();render();}else if(mode!=='cam')setMode('cam');else{clearReading();startCamera();}};
$('flipCam').onclick=()=>{facing=facing==='environment'?'user':'environment';localStorage.removeItem(CAM_KEY);closeSheet();
  if(mode!=='cam')setMode('cam');else{clearReading();startCamera();}};
$('cameraSelect').onchange=e=>{e.target.value?localStorage.setItem(CAM_KEY,e.target.value):localStorage.removeItem(CAM_KEY);if(mode==='cam'){clearReading();startCamera();}};
$('torchBtn').onclick=async()=>{const t=stream?.getVideoTracks()[0];if(!t)return;try{await t.applyConstraints({advanced:[{torch:!t.getSettings().torch}]});}catch(e){$('torchBtn').disabled=true;}};
/* Retour dans l'app : le téléphone coupe la caméra en arrière-plan. */
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){if(stream&&frozen!=='photo'){stopCamera();resumeOnShow=true;}}
  else if(resumeOnShow){resumeOnShow=false;if(mode==='cam')startCamera();}});
let resumeOnShow=false;

/* Inclinaison : corrige la perspective (voir detection.js). */
let orient=null,tiltAsked=false;
async function watchTilt(){
  if(tiltAsked||!window.DeviceOrientationEvent)return;tiltAsked=true;
  try{if(DeviceOrientationEvent.requestPermission&&await DeviceOrientationEvent.requestPermission()!=='granted')return;}
  catch(e){tiltAsked=false;return;} // iPhone : redemandé au prochain toucher
  addEventListener('deviceorientation',e=>{if(e.beta!=null&&e.gamma!=null)orient={beta:e.beta,gamma:e.gamma,t:Date.now()};});
}
function currentTilt(){if(facing!=='environment'||!orient||Date.now()-orient.t>1500)return null;
  return CoinDetect.tiltFromOrientation(orient.beta,orient.gamma,screen.orientation?.angle??window.orientation??0);}
function tiltDeg(){if(frozen||facing!=='environment'||!orient||Date.now()-orient.t>1500)return 0;const t=currentTilt();return t?Math.acos(Math.min(1,t.nz))*180/Math.PI:90;}

/* ---------- Analyse ---------- */
let worker=null,jobs=new Map(),jobId=0;
try{worker=new Worker('worker.js?v=11.1');
  worker.onmessage=e=>{const j=jobs.get(e.data.id);if(!j)return;jobs.delete(e.data.id);e.data.error?j.no(new Error(e.data.error)):j.ok(e.data.r);};
  worker.onerror=()=>{worker=null;for(const j of jobs.values())j.no(new Error('worker'));jobs.clear();};}catch(e){worker=null;}
function detect(canvas,opt){
  const {width:w,height:h}=canvas,data=canvas.getContext('2d',{willReadFrequently:true}).getImageData(0,0,w,h).data;
  if(!worker)return Promise.resolve(CoinDetect.detect(data,w,h,opt));
  return new Promise((ok,no)=>{const id=++jobId;jobs.set(id,{ok,no});worker.postMessage({id,buf:data.buffer,w,h,opt},[data.buffer]);});
}
/* On n'analyse que ce qui est visible dans le cadre : rien n'est compté hors écran. */
function grab(){
  const s=$('camPane').getBoundingClientRect(),vw=video.videoWidth,vh=video.videoHeight;if(!vw||!s.width||!s.height)return null;
  const k=Math.max(s.width/vw,s.height/vh),sw=s.width/k,sh=s.height/k,z=Math.min(1,1000/Math.max(sw,sh)),c=document.createElement('canvas');
  c.width=Math.round(sw*z);c.height=Math.round(sh*z);
  c.getContext('2d',{willReadFrequently:true}).drawImage(video,(vw-sw)/2,(vh-sh)/2,sw,sh,0,0,c.width,c.height);
  return {c,focal:.75*Math.max(vw,vh)*z};
}
const signature=r=>(r.hasRef?'R':'-')+r.partialCoins.length+':'+r.coins.map(c=>c.v??0).sort((a,b)=>a-b).join();
let reads=[],epoch=0,running=false,once=false,lastFrame=null,lastThumb=null;
const canScan=()=>mode==='cam'&&stream&&!frozen&&!dlg.open&&!document.hidden&&$('options').hidden&&(settings.autoScan||once);
/* Boucle : une lecture n'est affichée que si deux images récentes sont
   d'accord ; après trois désaccords, elle est affichée comme incertaine. */
async function kick(){
  if(running)return;running=true;
  try{while(canScan()){
    const e=epoch,g=grab();if(!g){await pause(150);continue;}
    const r=await detect(g.c,{tilt:currentTilt(),focal:g.focal,live:true});
    if(e===epoch&&!frozen&&mode==='cam'){
      const sig=signature(r),same=reads.some(x=>x===sig);reads.push(sig);
      if(same||reads.length>=4){if(!same)r.coins.forEach(c=>{if(!c.isRef)c.confidence=Math.min(c.confidence,.4);});
        reads=[sig];apply(r,g.c);once=false;}
    }
    await pause(60);}
  }catch(err){$('debugInfo').textContent='Erreur d’analyse : '+err.message;setTimeout(kick,800);}
  finally{running=false;}
}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function apply(r,canvas){
  /* même pièce au même endroit : certitude lissée, pour ne pas clignoter */
  for(const c of r.coins){const o=coins.find(p=>p.v===c.v&&p.v!=null&&p.isRef===c.isRef&&Math.hypot(p.x-c.x,(p.y-c.y)*canvas.height/canvas.width)<c.r*.6);
    if(o)c.confidence=.5*o.confidence+.5*c.confidence;}
  /* sans 1 €, rien n'est mesurable : un message suffit, pas de cercles « ? » */
  coins=r.hasRef?r.coins:[];partials=r.hasRef?r.partialCoins:[];tooFar=!!r.far;scan=!r.coins.length?'none':r.hasRef?'ok':'noref';
  lastFrame=canvas;lastThumb=thumb(canvas);$('overlay').classList.remove('moved');
  $('debugInfo').textContent=`${coins.length} pièce(s), repère ${r.hasRef?r.debug.ref+' px':'absent'}. `+
    coins.filter(c=>c.mm&&!c.isRef).map(c=>`${coinName(c.v)} : ${c.mm} mm, sûr à ${Math.round(c.confidence*100)} %`).join(' ; ');
  render();
}
/* Téléphone ou pièces déplacés depuis l'analyse : les cercles s'effacent. */
const tc=document.createElement('canvas');tc.width=24;tc.height=32;
function thumb(src){const g=tc.getContext('2d',{willReadFrequently:true});g.drawImage(src,0,0,24,32);const d=g.getImageData(0,0,24,32).data,o=[];for(let i=0;i<d.length;i+=4)o.push((d[i]+d[i+1]+d[i+2])/3);return o;}
setInterval(()=>{if(mode!=='cam'||!stream||frozen||!lastThumb||!coins.length||document.hidden)return;
  const g=grab();if(!g)return;const t=thumb(g.c),m=sum(t)/t.length-sum(lastThumb)/t.length;
  $('overlay').classList.toggle('moved',sum(t.map((v,i)=>Math.abs(v-lastThumb[i]-m)))/t.length>11);},300);
function scanNow(){closeSheet();if(!stream)return;if(frozen)clearReading();reads=[];once=true;render();kick();}
$('scanBtn').onclick=$('scanOpt').onclick=scanNow;
$('resumeBtn').onclick=()=>{clearReading();render();if(stream){once=!settings.autoScan;kick();}else startCamera();};
$('photoInput').onchange=async e=>{
  const f=e.target.files[0];e.target.value='';if(!f)return;closeSheet();resumeOnShow=false;
  if(mode!=='cam')setMode('cam');
  let b;try{b=await createImageBitmap(f);}catch(err){$('debugInfo').textContent='Photo illisible.';return;}
  clearReading();const z=Math.min(1,1000/Math.max(b.width,b.height)),c=document.createElement('canvas');c.width=Math.round(b.width*z);c.height=Math.round(b.height*z);
  c.getContext('2d',{willReadFrequently:true}).drawImage(b,0,0,c.width,c.height);b.close();
  frozen='photo';lastFrame=c;$('photoView').src=c.toDataURL('image/jpeg',.9);$('photoView').hidden=false;render();
  const r=await detect(c,{});if(frozen==='photo'&&lastFrame===c)apply(r,c);
};

/* ---------- Corriger une pièce au toucher ---------- */
let picked=null;
$('overlay').onclick=e=>{
  if(!$('billPop').hidden){closePops();render();return;}
  const s=$('overlay').getBoundingClientRect(),v=viewRect(),x=e.clientX-s.left-v.x,y=e.clientY-s.top-v.y;let best=null,bd=1e9;
  if(!$('overlay').classList.contains('moved'))for(const c of coins){const d=Math.hypot(c.x*v.w-x,c.y*v.h-y);if(d<bd){bd=d;best=c;}}
  if(!best||bd>Math.max(26,best.r*v.w*1.2)){refocus();return;}
  picked=best;if(!frozen)freeze();
  $('pickerTitle').textContent=best.isRef?'Repère 1 €. Autre pièce ?':'Quelle pièce est-ce ?';
  for(const b of $('pickerCoins').children)b.classList.toggle('current',+b.dataset.pick===best.v);
  closePops();$('picker').classList.toggle('top',best.y*v.h+v.y>s.height*.5);$('picker').hidden=false;render();
};
/* L'image analysée reste affichée pendant la correction : cercles et pièces
   correspondent, même si le téléphone bouge. */
function freeze(){frozen='edit';epoch++;$('photoView').src=lastFrame.toDataURL('image/jpeg',.85);$('photoView').hidden=false;}
for(const v of COIN_ORDER){const b=document.createElement('button');b.type='button';b.className='coin v'+v+' '+DENOMS.find(d=>d.v===v).family;b.dataset.pick=v;b.textContent=coinName(v);
  b.onclick=()=>{if(!picked)return;
    if(picked.isRef&&v!==100){ // le repère était faux : les autres mesures ne valent plus rien
      picked.isRef=false;coins.forEach(c=>{if(!c.fixed)c.v=null;});}
    picked.v=v;picked.fixed=true;closePops();render();};$('pickerCoins').append(b);}
$('pickerDrop').onclick=()=>{const ref=picked?.isRef;coins=coins.filter(c=>c!==picked);if(ref)coins.forEach(c=>{if(!c.fixed)c.v=null;});closePops();render();};
$('pickerClose').onclick=()=>{closePops();render();};
async function refocus(){const t=stream?.getVideoTracks()[0];if(!t)return;
  try{const c=t.getCapabilities?.()||{},m=c.focusMode?.includes('single-shot')?'single-shot':c.focusMode?.includes('continuous')?'continuous':null;if(m)await t.applyConstraints({advanced:[{focusMode:m}]});}catch(e){}}

/* ---------- Exemple, installation, mise à jour ---------- */
$('datasetBtn').onclick=()=>{
  if(!lastFrame){$('debugInfo').textContent='Compte d’abord des pièces, puis télécharge.';return;}
  const save=(href,name)=>{const a=document.createElement('a');a.href=href;a.download=name;a.click();},n='pieces-'+Date.now();
  save(lastFrame.toDataURL('image/jpeg',.92),n+'.jpg');
  const meta={created:new Date().toISOString(),version:APP_VERSION,coins:coins.map(c=>({value_cents:c.v,x:c.x,y:c.y,r:c.r,mm:c.mm??null,isRef:!!c.isRef,corrected:!!c.fixed}))};
  save(URL.createObjectURL(new Blob([JSON.stringify(meta,null,2)],{type:'application/json'})),n+'.json');
};
let deferredInstall=null;
addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstall=e;$('installBtn').hidden=false;});
$('installBtn').onclick=()=>deferredInstall?.prompt();
$('appVersion').textContent=APP_VERSION;
if('serviceWorker' in navigator){
  const hadSW=!!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js?v=11.1',{updateViaCache:'none'}).then(r=>r.update()).catch(()=>{});
  navigator.serviceWorker.addEventListener('controllerchange',()=>{ // jamais pendant un client
    if(hadSW&&target==null&&!dlg.open&&!manual.length)location.reload();else if(hadSW)$('updateBtn').hidden=false;});
}
fetch('version.json?ts='+Date.now(),{cache:'no-store'}).then(r=>r.json()).then(v=>{if(v.version&&v.version!==APP_VERSION)$('updateBtn').hidden=false;}).catch(()=>{});
$('updateBtn').onclick=async()=>{try{for(const k of await caches.keys())await caches.delete(k);await (await navigator.serviceWorker?.getRegistration())?.update();}catch(e){}location.reload();};

new ResizeObserver(()=>{if(!frozen&&coins.length){epoch++;reads=[];coins=[];partials=[];scan='idle';render();}else drawOverlay();}).observe($('camPane'));
/* reprise de la boucle après la fermeture des options */
new MutationObserver(()=>kick()).observe($('options'),{attributes:true,attributeFilter:['hidden']});
render();startCamera();
