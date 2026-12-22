/* Détection pièces euros v2 — vision classique robuste, sans modèle entraîné.
   Cause v1: seuil absolu "lum>122 ou saturation>55" pensé pour tapis sombre.
   Sur comptoir clair/bois/main, le fond passait le seuil, toute l'image devenait
   une seule composante rejetée (trop grande/non ronde) => 0 pièce.
   v2: soustraction du fond estimé sur les bords + candidats Otsu clair/foncé,
   fermeture morphologique (reflets/trous), remplissage des trous, choix du
   candidat le plus "rond", debug complet. Partagé navigateur + Node (tests). */
(function(root){
'use strict';
const DENOMS=[
 {v:200,label:'2 €',d:25.75,family:'bi'},{v:100,label:'1 €',d:23.25,family:'bi'},
 {v:50,label:'50 c',d:24.25,family:'gold'},{v:20,label:'20 c',d:22.25,family:'gold'},
 {v:10,label:'10 c',d:19.75,family:'gold'},{v:5,label:'5 c',d:21.25,family:'copper'},
 {v:2,label:'2 c',d:18.75,family:'copper'},{v:1,label:'1 c',d:16.25,family:'copper'}];

function median(a){a.sort((x,y)=>x-y);return a[a.length>>1]||0;}
function borderBackground(data,w,h){
  const rs=[],gs=[],bs=[],step=Math.max(1,Math.floor(Math.min(w,h)/60));
  const push=(x,y)=>{const i=(y*w+x)*4;rs.push(data[i]);gs.push(data[i+1]);bs.push(data[i+2]);};
  for(let x=0;x<w;x+=step){push(x,0);push(x,1);push(x,h-1);push(x,h-2);}
  for(let y=0;y<h;y+=step){push(0,y);push(1,y);push(w-1,y);push(w-2,y);}
  return [median(rs),median(gs),median(bs)];
}
function otsu(hist,total){
  let sum=0;for(let i=0;i<256;i++)sum+=i*hist[i];
  let sumB=0,wB=0,best=0,thr=127;
  for(let i=0;i<256;i++){wB+=hist[i];if(!wB)continue;const wF=total-wB;if(!wF)break;
    sumB+=i*hist[i];const mB=sumB/wB,mF=(sum-sumB)/wF,between=wB*wF*(mB-mF)*(mB-mF);
    if(between>best){best=between;thr=i;}}
  return thr;
}
function dilate(mask,w,h){
  const out=new Uint8Array(mask);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=y*w+x;if(mask[p])continue;
    if((x&&mask[p-1])||(x<w-1&&mask[p+1])||(y&&mask[p-w])||(y<h-1&&mask[p+w]))out[p]=1;}
  return out;
}
function erode(mask,w,h){
  const out=new Uint8Array(mask);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=y*w+x;if(!mask[p])continue;
    if(!x||!y||x===w-1||y===h-1||!mask[p-1]||!mask[p+1]||!mask[p-w]||!mask[p+w])out[p]=0;}
  return out;
}
function fillHoles(mask,w,h){
  const seen=new Uint8Array(w*h),stack=[];
  const seed=p=>{if(!mask[p]&&!seen[p]){seen[p]=1;stack.push(p);}};
  for(let x=0;x<w;x++){seed(x);seed((h-1)*w+x);}
  for(let y=0;y<h;y++){seed(y*w);seed(y*w+w-1);}
  while(stack.length){const p=stack.pop(),x=p%w,y=(p/w)|0;
    if(x)seed(p-1);if(x<w-1)seed(p+1);if(y)seed(p-w);if(y<h-1)seed(p+w);}
  const out=new Uint8Array(mask);
  for(let p=0;p<w*h;p++)if(!mask[p]&&!seen[p])out[p]=1;
  return out;
}
function classifyFamily(r,g,b){
  const mx=Math.max(r,g,b),mn=Math.min(r,g,b),sat=mx-mn;
  if(sat<34)return 'bi';
  if(r>g*1.45&&g>=b*1.05)return 'copper';
  if(r>=g&&g>b*1.12)return 'gold';
  return sat<55?'bi':'gold';
}
function components(data,mask,w,h,opts){
  const seen=new Uint8Array(w*h),found=[],rejected={small:0,big:0,shape:0,border:0};
  const stack=[];
  for(let start=0;start<w*h;start++){
    if(!mask[start]||seen[start])continue;
    let area=0,minx=w,maxx=0,miny=h,maxy=0,sr=0,sg=0,sb=0,ns=0;
    stack.length=0;stack.push(start);seen[start]=1;
    while(stack.length){
      const p=stack.pop(),x=p%w,y=(p/w)|0;area++;
      if(x<minx)minx=x;if(x>maxx)maxx=x;if(y<miny)miny=y;if(y>maxy)maxy=y;
      // couleur: échantillon en écartant reflets quasi blancs
      if((p&3)===0){const i=p*4,r=data[i],g=data[i+1],b=data[i+2];
        if(!(r>242&&g>242&&b>242)){sr+=r;sg+=g;sb+=b;ns++;}}
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=w||ny>=h)continue;
        const q=ny*w+nx;if(mask[q]&&!seen[q]){seen[q]=1;stack.push(q);}}
    }
    const bw=maxx-minx+1,bh=maxy-miny+1,diam=(bw+bh)/2;
    const aspect=bw/Math.max(bh,1),fill=area/(bw*bh);
    const touches=minx<=1||miny<=1||maxx>=w-2||maxy>=h-2;
    if(diam<opts.minSize){rejected.small++;continue;}
    if(diam>Math.min(w,h)*0.78){rejected.big++;continue;}
    if(aspect<0.58||aspect>1.72||fill<0.38){rejected.shape++;continue;}
    if(touches&&fill<0.55){rejected.border++;continue;}
    const r=ns?sr/ns:128,g=ns?sg/ns:128,b=ns?sb/ns:128;
    const family=classifyFamily(r,g,b);
    const mm=diam/Math.max(opts.pxPerMm,0.1);
    const cand=DENOMS.filter(d=>d.family===family);
    const best=cand.reduce((a,d)=>Math.abs(d.d-mm)<Math.abs(a.d-mm)?d:a,cand[0]);
    const roundness=1-Math.abs(1-aspect);
    found.push({v:best.v,x:(minx+maxx)/2/w,y:(miny+maxy)/2/h,r:diam/2/w,
      source:'camera',family,mm:Math.round(mm*10)/10,diamPx:Math.round(diam),
      score:roundness*fill,fill:Math.round(fill*100)/100});
  }
  found.sort((a,b)=>b.r-a.r);
  const coins=found.filter((c,i)=>!found.slice(0,i).some(o=>
    Math.hypot((o.x-c.x)*w,(o.y-c.y)*h)<Math.max(o.r,c.r)*w*0.65));
  return {coins,rejected};
}
function detect(data,w,h,options){
  const opts=Object.assign({sensitivity:55,minSize:18,pxPerMm:2.75*(w/640)},options||{});
  const bg=borderBackground(data,w,h);
  const hist=new Array(256).fill(0),lum=new Float32Array(w*h);
  for(let p=0;p<w*h;p++){const i=p*4;lum[p]=.299*data[i]+.587*data[i+1]+.114*data[i+2];hist[Math.round(lum[p])]++;}
  const thrOtsu=otsu(hist,w*h);
  const distThr=Math.max(16,112-opts.sensitivity); // sensibilité haute = seuil bas
  const makers=[
    ['fond-bords',p=>{const i=p*4,dr=data[i]-bg[0],dg=data[i+1]-bg[1],db=data[i+2]-bg[2];
      return Math.sqrt(dr*dr+dg*dg+db*db)>distThr;}],
    ['clair-sur-fonce',p=>lum[p]>thrOtsu+8],
    ['fonce-sur-clair',p=>lum[p]<thrOtsu-8]
  ];
  let best=null;
  const trials=[];
  for(const [name,fn] of makers){
    let mask=new Uint8Array(w*h),count=0;
    for(let p=0;p<w*h;p++)if(fn(p)){mask[p]=1;count++;}
    const ratio=count/(w*h);
    if(ratio<0.001||ratio>0.72){trials.push({name,ratio:Math.round(ratio*1000)/1000,coins:0,skipped:'masque implausible'});continue;}
    mask=fillHoles(erode(dilate(dilate(mask,w,h),w,h),w,h),w,h); // fermeture 2px + trous
    const res=components(data,mask,w,h,opts);
    const score=res.coins.reduce((s,c)=>s+c.score,0)-res.coins.length*0.05;
    trials.push({name,ratio:Math.round(ratio*1000)/1000,coins:res.coins.length,
      score:Math.round(score*100)/100,rejected:res.rejected});
    if(res.coins.length&&(!best||score>best.score))best={coins:res.coins,mask,score,method:name,rejected:res.rejected,ratio};
  }
  if(!best)return {coins:[],mask:new Uint8Array(w*h),debug:{bg,thrOtsu,distThr,trials,method:'aucune'}};
  return {coins:best.coins,mask:best.mask,debug:{bg,thrOtsu,distThr,trials,
    method:best.method,rejected:best.rejected,maskRatio:Math.round(best.ratio*1000)/1000}};
}
const api={DENOMS,detect,classifyFamily};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
root.CoinDetect=api;
})(typeof window!=='undefined'?window:globalThis);
