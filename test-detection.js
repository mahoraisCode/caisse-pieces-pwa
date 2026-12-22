// Tests synthétiques variés: node test-detection.js
const {detect,validateCalibrationCoin,findGuideCoin,containRect,CALIB_MIN_RATIO,CALIB_GUIDE_RATIO}=require('./detection.js');
function scene(w,h,bg,coins,noise){
  const data=new Uint8ClampedArray(w*h*4);let seed=42;
  const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
  for(let p=0;p<w*h;p++){const n=noise?(rnd()-.5)*noise:0;
    data[p*4]=bg[0]+n;data[p*4+1]=bg[1]+n;data[p*4+2]=bg[2]+n;data[p*4+3]=255;}
  for(const c of coins){
    // ombre douce décalée
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      if(Math.hypot(x-c.x-4,y-c.y-5)<c.r){const i=(y*w+x)*4;
        data[i]*=.82;data[i+1]*=.82;data[i+2]*=.82;}}
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const d=Math.hypot(x-c.x,y-c.y);if(d>c.r)continue;const i=(y*w+x)*4;
      const shade=.82+.3*(1-d/c.r),refl=d<c.r*.32?55:0; // reflet central
      const col=(c.inner&&d<c.r*.58)?c.inner:c.col; // bimétallique 1€/2€
      data[i]=Math.min(255,col[0]*shade+refl);
      data[i+1]=Math.min(255,col[1]*shade+refl);
      data[i+2]=Math.min(255,col[2]*shade+refl);}
  }
  return data;
}
const gold=[205,165,55],copper=[180,95,55],silver=[190,190,195];
const pxPerMm=2.75; // 50c = 24.25mm -> r=33px
const cases=[
 ['tapis sombre 4x50c',[25,35,30],[[110,110],[250,110],[110,260],[250,260]].map(([x,y])=>({x,y,r:33,col:gold})),4,200],
 ['comptoir clair 4x50c',[225,220,205],[[110,110],[250,110],[110,260],[250,260]].map(([x,y])=>({x,y,r:33,col:gold})),4,200],
 ['bois clair mixte',[190,150,105],[{x:100,y:110,r:33,col:gold},{x:240,y:110,r:26,col:copper},{x:370,y:110,r:32,col:silver}],3,null],
 ['fond blanc petites pieces loin',[240,240,240],[[90,90],[190,90],[90,190],[190,190]].map(([x,y])=>({x,y,r:17,col:gold})),4,null],
 ['bruit fort fond gris',[150,150,150],[[120,120],[280,120],[200,280]].map(([x,y])=>({x,y,r:33,col:gold})),3,150,36],
 ['aucune piece fond clair',[225,220,205],[],0,0],
];
let fail=0;
for(const [name,bg,coins,expCount,expSum,noise] of cases){
  const w=480,h=380,data=scene(w,h,bg,coins,noise||10);
  const opts={sensitivity:55,minSize:18,pxPerMm:coins[0]&&coins[0].r===17?1.4:pxPerMm};
  const {coins:found,debug}=detect(data,w,h,opts);
  const sum=found.reduce((s,c)=>s+c.v,0);
  const ok=found.length===expCount&&(expSum===null||sum===expSum);
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} ${name}: ${found.length} pièce(s), somme ${sum}c, méthode ${debug.method}, valeurs [${found.map(c=>c.v)}]`);
  if(!ok)console.log('  debug',JSON.stringify(debug.trials));
}
/* Calibration guidée simulée : chaque pièce seule (comme Mou à la caisse),
   puis scène mixte lumière légèrement différente. 10/20/50c même doré :
   seul le diamètre sépare. 1€ centre doré/anneau argenté, 2€ inverse. */
const W=480,H=380,BG=[215,208,195];
const coinSpec={200:{r:35,col:gold,inner:silver},100:{r:32,col:silver,inner:gold},
 50:{r:33,col:gold},20:{r:31,col:gold},10:{r:27,col:gold},
 5:{r:29,col:copper},2:{r:26,col:copper},1:{r:22,col:copper}};
const calibration={};
for(const [v,spec] of Object.entries(coinSpec)){
  const data=scene(W,H,BG,[{x:240,y:190,...spec}],10);
  const {coins:found}=detect(data,W,H,{sensitivity:55,minSize:14,pxPerMm});
  if(found.length!==1||!found[0].fingerprint){fail++;console.log(`FAIL calibration ${v}c: ${found.length} pièce(s)`);continue;}
  calibration[v]={samples:[found[0].fingerprint]};
}
console.log(`calibration simulée: ${Object.keys(calibration).length}/8 empreintes`);
const mixed=[{v:200,x:90,y:90},{v:100,x:240,y:90},{v:50,x:390,y:90},
 {v:20,x:90,y:240},{v:10,x:200,y:240},{v:5,x:310,y:240},{v:2,x:410,y:240}];
{
  const data=scene(W,H,[205,198,188],mixed.map(m=>({x:m.x,y:m.y,...coinSpec[m.v]})),14);
  const {coins:found,debug}=detect(data,W,H,{sensitivity:55,minSize:14,pxPerMm,calibration});
  const got=found.map(c=>c.v).sort((a,b)=>b-a),exp=mixed.map(m=>m.v).sort((a,b)=>b-a);
  const ok=JSON.stringify(got)===JSON.stringify(exp);
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} scène mixte calibrée 7 pièces: [${got}] attendu [${exp}] échelle ${debug.scaleUsed} confiances [${found.map(c=>Math.round(c.confidence*100))}]`);
}
{
  // 4x50c calibrées = 2,00 € (exemple Mou)
  const data=scene(W,H,BG,[[110,110],[250,110],[110,260],[250,260]].map(([x,y])=>({x,y,...coinSpec[50]})),10);
  const {coins:found}=detect(data,W,H,{sensitivity:55,minSize:14,pxPerMm,calibration});
  const sum=found.reduce((s,c)=>s+c.v,0),ok=found.length===4&&sum===200;
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} calibré 4x50c: ${found.length} pièce(s), somme ${sum}c`);
}
/* Bois veiné (régression capture Mou 22 déc. : 35 faux positifs 1 € sur
   texture bois, 1 vraie pièce 50 c). Veines verticales ondulées + bruit. */
function woodScene(w,h,coins){
  const data=new Uint8ClampedArray(w*h*4);let seed=7;
  const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const grain=Math.sin(x*0.55+Math.sin(y*0.02)*6)*16+Math.sin(x*0.13+y*0.011)*20
      +Math.sin((x+y)*0.045)*10+(rnd()-.5)*22;
    const i=(y*w+x)*4;
    data[i]=112+grain;data[i+1]=84+grain*0.8;data[i+2]=62+grain*0.6;data[i+3]=255;}
  for(const c of coins)for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const d=Math.hypot(x-c.x,y-c.y);if(d>c.r)continue;const i=(y*w+x)*4;
    const shade=.85+.25*(1-d/c.r);
    data[i]=205*shade;data[i+1]=165*shade;data[i+2]=55*shade;}
  return data;
}
{
  // portrait comme la capture Mou : 1 pièce 50 c grande sur bois veiné
  const data=woodScene(505,660,[{x:200,y:375,r:78}]);
  const {coins:found,debug}=detect(data,505,660,{sensitivity:55,minSize:18,pxPerMm:156/24.25});
  const ok=found.length===1&&found[0].v===50;
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} bois veiné portrait 1x50c: ${found.length} pièce(s) [${found.map(c=>c.v)}] méthode ${debug.method} minDiam ${debug.minDiamPx}px`);
}
{
  const data=woodScene(505,660,[]);
  const {coins:found}=detect(data,505,660,{sensitivity:55,minSize:18,pxPerMm:6.4});
  const ok=found.length===0;
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} bois veiné sans pièce: ${found.length} pièce(s) (0 attendu)`);
}
{
  const data=woodScene(480,380,[[110,110],[250,110],[110,260],[250,260]].map(([x,y])=>({x,y,r:33})));
  const {coins:found}=detect(data,480,380,{sensitivity:55,minSize:18,pxPerMm});
  const sum=found.reduce((s,c)=>s+c.v,0),ok=found.length===4&&sum===200;
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} bois veiné 4x50c: ${found.length} pièce(s), somme ${sum}c`);
}
/* Validation calibration : grande, au centre, seule — sinon rejet explicite. */
{
  const good=detect(scene(W,H,BG,[{x:240,y:190,...coinSpec[50]}],10),W,H,{sensitivity:55,minSize:14,pxPerMm});
  const v1=validateCalibrationCoin(good.coins,W,H);
  const small=detect(scene(W,H,BG,[{x:240,y:190,r:16,col:gold}],10),W,H,{sensitivity:55,minSize:14,pxPerMm});
  const v2=validateCalibrationCoin(small.coins,W,H);
  const off=detect(scene(W,H,BG,[{x:90,y:190,...coinSpec[50]}],10),W,H,{sensitivity:55,minSize:14,pxPerMm});
  const v3=validateCalibrationCoin(off.coins,W,H);
  const multi=detect(scene(W,H,BG,[{x:150,y:190,...coinSpec[50]},{x:330,y:190,...coinSpec[50]}],10),W,H,{sensitivity:55,minSize:14,pxPerMm});
  const v4=validateCalibrationCoin(multi.coins,W,H);
  const ok=v1.ok&&!v2.ok&&v2.reason==='trop-petite'&&!v3.ok&&v3.reason==='hors-centre'&&!v4.ok&&v4.reason==='multiple';
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} validation calibration: bonne=${v1.ok} petite=${v2.reason} hors-centre=${v3.reason} multiple=${v4.reason}`);
}

/* Tailles relatives sans calibration (photos réelles Mou 22 déc. v5) :
   échelle absolue inconnue/fausse, mais 50/20/10c se séparent par leurs
   diamètres relatifs. Échelle réelle 2,0 px/mm, a priori faux 3,45. */
{
  const data=scene(W,H,BG,[{x:110,y:190,r:24,col:gold},{x:240,y:190,r:22,col:gold},{x:370,y:190,r:20,col:gold}],10);
  const {coins:found}=detect(data,W,H,{sensitivity:55,minSize:14,pxPerMm:3.45});
  const got=found.map(c=>c.v).sort((a,b)=>b-a);
  const ok=JSON.stringify(got)==='[50,20,10]';
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} relatif 50+20+10c échelle inconnue: [${got}] diam [${found.map(c=>c.diamPx)}] somme ${found.reduce((s,c)=>s+c.v,0)}c`);
}
{
  const data=scene(W,H,BG,[[110,110],[250,110],[180,260]].map(([x,y])=>({x,y,r:35,col:gold})),10);
  const {coins:found}=detect(data,W,H,{sensitivity:55,minSize:14,pxPerMm:3.45});
  const sum=found.reduce((s,c)=>s+c.v,0),ok=found.length===3&&sum===150;
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} relatif 3x50c: ${found.length} pièce(s), somme ${sum}c`);
}

/* v6 régression capture Mou 13h48 : 50+20+10c GRANDES, collées, portrait
   bois veiné. Avant : 20+10 fusionnées rejetées, seule la 50c comptée,
   et a priori d'échelle faux lisait 50+50+20. Attendu 3 pièces, 80c. */
{
  const data=woodScene(675,900,[{x:180,y:450,r:73},{x:320,y:450,r:67},{x:447,y:450,r:60}]);
  const {coins:found,debug}=detect(data,675,900,{sensitivity:55,minSize:30,pxPerMm:3.44});
  const got=found.map(c=>c.v).sort((a,b)=>b-a),sum=found.reduce((s,c)=>s+c.v,0);
  const ok=JSON.stringify(got)==='[50,20,10]'&&sum===80;
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} v6 collées grandes 50+20+10c portrait bois: [${got}] diam [${found.map(c=>c.diamPx)}] somme ${sum}c méthode ${debug.method}`);
}
/* v6 overlay : vidéo portrait dans scène paysage = bandes latérales,
   le centre de l'image doit tomber au centre de la scène, pas décalé. */
{
  const r=containRect(800,600,675,900);
  const cx=r.x+0.5*r.w,cy=r.y+0.5*r.h;
  const ok=Math.abs(cx-400)<0.01&&Math.abs(cy-300)<0.01&&r.x>100&&r.h===600;
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} v6 containRect portrait: rect x=${r.x} y=${r.y} ${r.w}x${r.h} centre ${cx},${cy}`);
}

/* v7 régression capture Mou 14h01 : 50+20+20c, caméra 2 sombre/floue,
   bois gris désaturé, 20c collées en bas, ombre à gauche. Avant : 2 cercles
   décalés à droite étiquetés 50+50c, 20c bas-gauche manquée. Attendu :
   3 pièces, somme 90c. Échelle réelle ~3 px/mm, a priori faux 3,45. */
{
  const darkGold=[165,140,75];
  const data=scene(480,640,[88,90,90],[
    {x:240,y:190,r:36,col:darkGold},
    {x:172,y:380,r:33,col:darkGold},{x:238,y:380,r:33,col:darkGold}],8);
  const {coins:found,debug}=detect(data,480,640,{sensitivity:55,minSize:30,pxPerMm:3.45});
  const got=found.map(c=>c.v).sort((a,b)=>b-a),sum=found.reduce((s,c)=>s+c.v,0);
  const ok=found.length===3&&sum===90;
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} v7 sombre 50+20+20c bois gris: [${got}] diam [${found.map(c=>c.diamPx)}] somme ${sum}c méthode ${debug.method}`);
}


/* v9 capture Mou 15h16 : 1 € bimétallique (centre argenté, anneau doré)
   lue 50 c, trois 50 c, pièce coupée en haut du cadre non détectée.
   Cause : famille jugée sur la moyenne du masque métal (anneau doré seul).
   v9 : empreinte disque centre/anneau, garde calibration/modèle, partielle
   au bord signalée non comptée. */
{
  const bi100={r:32,col:gold,inner:silver}; // centre argenté, anneau doré (Mou)
  const data=scene(W,H,BG,[{x:110,y:190,...bi100},
    {x:240,y:110,...coinSpec[50]},{x:370,y:190,...coinSpec[50]},{x:240,y:280,...coinSpec[50]}],10);
  const {coins:found}=detect(data,W,H,{sensitivity:55,minSize:14,pxPerMm:3.45});
  const got=found.map(c=>c.v).sort((a,b)=>b-a),sum=found.reduce((s,c)=>s+c.v,0);
  const ok=JSON.stringify(got)==='[100,50,50,50]'&&sum===250;
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} v9 1€ bimétallique + 3x50c: [${got}] somme ${sum}c familles [${found.map(c=>c.family)}]`);
}
{
  const bi200={r:35,col:silver,inner:gold}; // centre doré, anneau argenté
  const data=scene(W,H,BG,[{x:240,y:190,...bi200}],10);
  const {coins:found}=detect(data,W,H,{sensitivity:55,minSize:14,pxPerMm:3.45});
  const ok=found.length===1&&found[0].v===200&&found[0].family==='bi';
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} v9 2€ bimétallique inverse seule: [${found.map(c=>c.v)}] famille ${found[0]?.family}`);
}
{
  // Calibration partielle : seules les 50 c calibrées, une 1 € ne doit
  // jamais être écrasée en 50 c par la calibration.
  const bi100={r:32,col:gold,inner:silver};
  const data=scene(W,H,BG,[{x:140,y:190,...bi100},{x:340,y:190,...coinSpec[50]}],10);
  const {coins:found}=detect(data,W,H,{sensitivity:55,minSize:14,pxPerMm:3.45,
    calibration:{50:calibration[50]}});
  const got=found.map(c=>c.v).sort((a,b)=>b-a);
  const ok=JSON.stringify(got)==='[100,50]';
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} v9 calibration 50c seule + 1€: [${got}] (1€ pas écrasée en 50c)`);
}
{
  // Pièce coupée en haut du cadre : signalée partielle, NON comptée.
  const data=scene(W,H,BG,[{x:240,y:8,r:33,col:gold},
    {x:140,y:220,...coinSpec[50]},{x:340,y:220,...coinSpec[50]}],10);
  const res=detect(data,W,H,{sensitivity:55,minSize:14,pxPerMm:3.45});
  const sum=res.coins.reduce((s,c)=>s+c.v,0);
  const ok=res.coins.length===2&&sum===100&&(res.partialCoins||[]).length>=1;
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} v9 pièce coupée haut du cadre: comptées ${res.coins.length} somme ${sum}c partielles ${(res.partialCoins||[]).length}`);
}


/* v9.2 capture Mou 15h52 : pièce nette à 20-25 cm, petite dans l'ancien
   cercle guide de 62 % ; rapprocher = flou. Guide réduit à 38 %, seuil
   calibration abaissé à 10,5 % du petit côté, zoom numérique du centre
   côté app. Une pièce nette de diamètre ~12,6 % du petit côté doit passer. */
{
  const data=scene(W,H,BG,[{x:240,y:190,r:24,col:gold}],10);
  const found=detect(data,W,H,{sensitivity:55,minSize:14,pxPerMm});
  const v=validateCalibrationCoin(found.coins,W,H);
  const ok=v.ok&&CALIB_GUIDE_RATIO===0.38&&CALIB_MIN_RATIO===0.105;
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} v9.2 pièce nette plus petite acceptée: ok=${v.ok} diam=${found.coins[0]?.diamPx}px guide=${CALIB_GUIDE_RATIO} seuil=${CALIB_MIN_RATIO}`);
}
{
  // Portrait bois, pièce seule au centre à distance nette (type capture Mou)
  const data=woodScene(675,900,[{x:338,y:450,r:62}]);
  const found=detect(data,675,900,{sensitivity:55,minSize:30,pxPerMm:3.44});
  const v=validateCalibrationCoin(found.coins,675,900);
  const ok=v.ok&&found.coins.length===1;
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} v9.2 portrait bois pièce seule nette: ${found.coins.length} pièce(s) validation=${v.ok} diam=${found.coins[0]?.diamPx}px`);
}

{
  // Chercheur guidé : pièce bimétallique pâle sur bois gris (capture Mou),
  // et refus du bois sans pièce (score sous le seuil app 50).
  const pale=scene(675,900,[88,82,76],
    [{x:358,y:492,r:102,col:[120,115,108],inner:[137,120,86]}],8);
  const g=findGuideCoin(pale,675,900);
  const empty=findGuideCoin(woodScene(675,900,[]),675,900);
  const ok=g&&g.guideScore>=50&&Math.abs(g.x-0.53)<0.06&&Math.abs(g.y-0.55)<0.06
    &&empty.guideScore<50;
  if(!ok)fail++;
  console.log(`${ok?'OK  ':'FAIL'} v9.2 chercheur guidé pièce pâle: score=${g?.guideScore} centre=${g?.x.toFixed(2)},${g?.y.toFixed(2)} diam=${g?.diamPx}px bois-vide=${empty.guideScore}`);
}
console.log(fail?`\n${fail} échec(s)`:'\nTous les tests passent');
process.exit(fail?1:0);
