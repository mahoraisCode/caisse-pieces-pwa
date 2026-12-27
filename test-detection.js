// node test-detection.js — scènes synthétiques vues par une caméra qui bouge.
const {detect,containRect,tiltFromOrientation,DENOMS}=require('./detection.js');
const gold=[205,165,55],copper=[180,95,55],silver=[190,190,195];
const SPEC={200:[silver,gold,.73],100:[gold,silver,.71],50:[gold],20:[gold],10:[gold],5:[copper],2:[copper],1:[copper]};
const D=Object.fromEntries(DENOMS.map(d=>[d.v,d.d])),W=720,H=960,F=.75*H;
let seed=5;const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
/* coins: [valeur, x mm, y mm] (y vers le bas) ; dist mm ; beta/gamma degrés */
function shot(coins,{dist=250,beta=0,gamma=0,bg=[215,208,195],light=1,tint=[1,1,1]}={}){
  const data=new Uint8ClampedArray(W*H*4),n=tiltFromOrientation(beta,gamma,0);
  // repère de la table dans le repère caméra (x droite, y haut, z vers l'objectif)
  const N=[n.nx,n.ny,n.nz],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  let U=[1-N[0]*N[0],-N[0]*N[1],-N[0]*N[2]];const l=Math.hypot(...U);U=U.map(v=>v/l);
  const V=[N[1]*U[2]-N[2]*U[1],N[2]*U[0]-N[0]*U[2],N[0]*U[1]-N[1]*U[0]],C=[0,0,-dist];
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const acc=[0,0,0];
    for(const o of [.25,.75]){const r=[(x+o-W/2)/F,-(y+1-o-H/2)/F,-1],t=dot(C,N)/dot(r,N),P=[r[0]*t-C[0],r[1]*t-C[1],r[2]*t-C[2]];
      const X=dot(P,U),Y=-dot(P,V);let col=bg,sh=1;
      for(const [v,cx,cy] of coins){const q=Math.hypot(X-cx,Y-cy)/(D[v]/2);if(q>1)continue;
        const s=SPEC[v];col=s[1]&&q<s[2]?s[1]:s[0];sh=.85+.2*(1-q);break;}
      for(let c=0;c<3;c++)acc[c]+=col[c]*sh*light*tint[c]/2;}
    const i=(y*W+x)*4,z=(rnd()-.5)*10;for(let c=0;c<3;c++)data[i+c]=acc[c]+z;data[i+3]=255;}
  return data;}
let fail=0;const check=(name,ok,info='')=>{if(!ok)fail++;console.log(`${ok?'OK  ':'FAIL'} ${name} ${info}`);};
const read=(coins,o={},tilt=null)=>{const r=detect(shot(coins,o),W,H,{tilt});
  return {r,refs:r.coins.filter(c=>c.isRef).length,vals:r.coins.filter(c=>!c.isRef).map(c=>c.v).sort((a,b)=>b-a).join('+')};};
const REF=[100,0,-60];
const sets={'50c seule':[[50,0,0]],'20c seule':[[20,0,0]],'10c seule':[[10,0,0]],
  '4x50c':[[50,-22,-15],[50,22,-15],[50,-22,25],[50,22,25]],'4x20c':[[20,-22,-15],[20,22,-15],[20,-22,25],[20,22,25]],
  '2e+50+20+10+5+2+1':[[200,-30,-25],[50,0,-25],[20,30,-25],[10,-30,8],[5,0,8],[2,30,8],[1,0,38]]};
for(const [name,set] of Object.entries(sets))for(const dist of [160,230,300]){
  const exp=set.map(c=>c[0]).sort((a,b)=>b-a).join('+'),g=read([REF,...set],{dist});
  check(`${name} à ${dist} mm`,g.refs===1&&g.vals===exp,`[${g.vals}]`);}
/* Trop loin : jamais de total affirmé */
for(const [name,set] of Object.entries(sets)){const g=read([REF,...set],{dist:420});
  check(`${name} à 420 mm : signalé trop loin`,!g.r.hasRef||(g.r.far&&g.r.coins.every(c=>c.isRef||c.confidence<.5)),`[${g.vals}]`);}
{const g=read([[50,-20,0],[20,20,0]]);check('sans 1 € : valeurs inconnues',!g.r.hasRef&&g.r.coins.length===2&&g.r.coins.every(c=>c.v===null));}
{const g=read([]);check('table vide',g.r.coins.length===0);}
{const g=read([REF,[100,0,0],[50,30,20]]);check('deux 1 € : une seule témoin',g.refs===1&&g.vals==='100+50',`[${g.vals}]`);}
{const g=read([REF,[50,-20,0],[20,20,0]],{light:.5,bg:[70,60,50]});check('sombre, fond foncé',g.vals==='50+20',`[${g.vals}]`);}
for(const bg of [[235,235,235],[215,208,195],[120,85,60],[40,45,50],[60,90,150]]){const g=read([REF,[200,-20,0],[10,20,0]],{bg});
  check(`2 € et 10 c sur fond ${bg}`,g.vals==='200+10',`[${g.vals}]`);}
/* Lampe jaune ou lumière bleue : 5 c (cuivre) et 20 c (doré) n'ont que 1 mm
   d'écart, seule la couleur les sépare. */
for(const [nom,tint] of [['jaune',[1.12,1,.72]],['très jaune',[1.2,1,.55]],['bleue',[.85,1,1.15]]]){
  const g=read([REF,[5,-20,0],[20,20,0],[5,0,30]],{tint});check(`5 c et 20 c, lumière ${nom}`,g.vals==='20+5+5',`[${g.vals}]`);}
/* Téléphone penché : le capteur doit corriger, dans les deux sens. */
const far=[[100,0,-50],[50,-20,45],[20,22,45],[10,0,5]];
for(const [beta,gamma] of [[20,0],[-20,0],[0,18]]){
  const tilt=tiltFromOrientation(beta,gamma,0),g=read(far,{beta,gamma,dist:300},tilt);
  const err=Math.max(...g.r.coins.filter(c=>!c.isRef).map(c=>Math.abs(c.mm-D[c.v])));
  check(`penché ${beta}/${gamma}° avec capteur`,g.vals==='50+20+10',`[${g.vals}] écart max ${err.toFixed(1)} mm`);}
{const p=tiltFromOrientation(0,20,90),q=tiltFromOrientation(20,0,0);
 check('capteur en paysage',Math.abs(p.nx)<1e-9&&Math.abs(Math.abs(p.ny)-q.ny)<1e-9);}
{const r=containRect(800,600,675,900);check('zone affichée portrait',Math.abs(r.x-175)<.01&&r.h===600);}
console.log(fail?`\n${fail} échec(s)`:'\nTous les tests passent');process.exit(fail?1:0);
