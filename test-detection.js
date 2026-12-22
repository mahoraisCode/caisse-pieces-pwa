// Tests synthétiques variés: node test-detection.js
const {detect}=require('./detection.js');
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
console.log(fail?`\n${fail} échec(s)`:'\nTous les tests passent');
process.exit(fail?1:0);
