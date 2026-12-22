/* Mode modèle v9 (optionnel) : détecteur nano anchor-free entraîné pièces
   euros (dataset Kaggle janstaffa Apache-2.0 + scènes synthétiques),
   inférence ONNX Runtime Web, 100 % local après téléchargement du modèle.
   La vision classique + calibration reste le secours par défaut. */
(function(){
const CLASSES=[1,2,5,10,20,50,100,200],STRIDES=[8,16,32],S=320;
let session=null,loading=null;
async function load(){
  if(session)return session;
  if(loading)return loading;
  loading=(async()=>{
    if(!window.ort)throw new Error('ONNX Runtime Web non chargé (réseau requis la 1re fois)');
    ort.env.wasm.numThreads=Math.min(4,navigator.hardwareConcurrency||2);
    /* Modèle livré en base64 texte (le push GitHub du connecteur est UTF-8) */
    const b64=await (await fetch('model/nano-coins.b64.txt?v=9')).text();
    const bin=atob(b64.replace(/\s/g,''));const bytes=new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
    session=await ort.InferenceSession.create(bytes,{executionProviders:['wasm']});
    return session;
  })();
  return loading;
}
function sigmoid(x){return 1/(1+Math.exp(-x));}
async function detectModel(canvas,conf=0.35){
  const t0=performance.now();
  const sess=await load();
  /* Recadrage carré central : en portrait, le letterbox écrasait les pièces
     (vidéo Mou, pièces minuscules). Pièces au centre du cadre = grandes. */
  const side=Math.min(canvas.width,canvas.height);
  const sx=Math.round((canvas.width-side)/2),sy=Math.round((canvas.height-side)/2);
  const nw=S,nh=S,ox=0,oy=0;
  const c=document.createElement('canvas');c.width=S;c.height=S;
  const ctx=c.getContext('2d');
  ctx.drawImage(canvas,sx,sy,side,side,0,0,S,S);
  const data=ctx.getImageData(0,0,S,S).data;
  const input=new Float32Array(3*S*S);
  for(let i=0;i<S*S;i++){input[i]=data[i*4]/255;input[S*S+i]=data[i*4+1]/255;input[2*S*S+i]=data[i*4+2]/255;}
  const out=await sess.run({images:new ort.Tensor('float32',input,[1,3,S,S])});
  const dets=[];
  ['s8','s16','s32'].forEach((name,si)=>{
    const t=out[name],st=STRIDES[si],g=S/st,d=t.data; // [1,13,g,g]
    for(let y=0;y<g;y++)for(let x=0;x<g;x++){
      const idx=y*g+x,obj=sigmoid(d[4*g*g+idx]);
      let best=0,bc=0,sum=0;const probs=[];
      for(let k=0;k<8;k++){const e=Math.exp(d[(5+k)*g*g+idx]);probs.push(e);sum+=e;}
      for(let k=0;k<8;k++){const p=probs[k]/sum;if(p>best){best=p;bc=k;}}
      const score=obj*best;
      if(score<conf)continue;
      const l=Math.exp(Math.max(-2,Math.min(4,d[idx])))*st;
      const tt=Math.exp(Math.max(-2,Math.min(4,d[g*g+idx])))*st;
      const r=Math.exp(Math.max(-2,Math.min(4,d[2*g*g+idx])))*st;
      const b=Math.exp(Math.max(-2,Math.min(4,d[3*g*g+idx])))*st;
      const px=(x+0.5)*st,py=(y+0.5)*st;
      dets.push({x0:px-l,y0:py-tt,x1:px+r,y1:py+b,score,cls:bc});
    }
  });
  dets.sort((a,b)=>b.score-a.score);
  const keep=[];
  for(const d of dets){
    let ok=true;
    for(const k of keep){
      const ix=Math.max(0,Math.min(d.x1,k.x1)-Math.max(d.x0,k.x0));
      const iy=Math.max(0,Math.min(d.y1,k.y1)-Math.max(d.y0,k.y0));
      const inter=ix*iy,union=(d.x1-d.x0)*(d.y1-d.y0)+(k.x1-k.x0)*(k.y1-k.y0)-inter;
      if(union>0&&inter/union>0.45){ok=false;break;}
    }
    if(ok)keep.push(d);
  }
  const coins=keep.map(d=>({
    v:CLASSES[d.cls],source:'camera',confidence:d.score,matchedBy:'modele',
    x:(sx+((d.x0+d.x1)/2)/S*side)/canvas.width,
    y:(sy+((d.y0+d.y1)/2)/S*side)/canvas.height,
    r:((d.x1-d.x0)/2)/S*side/canvas.width,
    diamPx:((d.x1-d.x0)/S)*side
  })).filter(c=>c.x>-0.05&&c.x<1.05&&c.y>-0.05&&c.y<1.05);
  return {coins,ms:Math.round(performance.now()-t0)};
}
window.CoinModel={detectModel,load};
})();
