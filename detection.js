/* Détection pièces euros v10 — la pièce de 1 € sert de règle.
   Le téléphone bouge : la taille en pixels ne veut rien dire seule. La 1 €
   (centre argenté, anneau doré) se reconnaît à ses deux couleurs, sans
   connaître l'échelle. Son diamètre officiel (23,25 mm) donne donc l'échelle
   de CHAQUE photo, et toutes les autres pièces se mesurent en millimètres.
   Sans 1 € visible : valeur inconnue (v:null), jamais une valeur inventée.
   Étapes : contours -> centres (Hough) -> ellipses -> tri -> repère 1 € ->
   mesure fine -> valeur (taille + couleur). Partagé navigateur + Node. */
(function(root){
'use strict';
/* Diamètres officiels : BCE, https://www.ecb.europa.eu/euro/coins/common/html/index.en.html */
const DENOMS=[
 {v:200,label:'2 €',d:25.75,family:'bi'},{v:100,label:'1 €',d:23.25,family:'bi'},
 {v:50,label:'50 c',d:24.25,family:'gold'},{v:20,label:'20 c',d:22.25,family:'gold'},
 {v:10,label:'10 c',d:19.75,family:'gold'},{v:5,label:'5 c',d:21.25,family:'copper'},
 {v:2,label:'2 c',d:18.75,family:'copper'},{v:1,label:'1 c',d:16.25,family:'copper'}];
const REF_MM=23.25;
const median=a=>{const b=[...a].sort((x,y)=>x-y);return b.length?b[b.length>>1]:0;};
/* ---------- 1. Contours ---------- */
function gradients(data,w,h){
  // flou binomial 3x3 puis Sobel ; on garde le canal de plus fort gradient
  const n=w*h,gx=new Float32Array(n),gy=new Float32Array(n),mag=new Float32Array(n);
  const a=new Float32Array(n),b=new Float32Array(n);
  for(let c=0;c<3;c++){
    for(let y=0;y<h;y++){const o=y*w;for(let x=0;x<w;x++){const p=o+x,l=x?p-1:p,r=x<w-1?p+1:p;
      a[p]=(data[l*4+c]+2*data[p*4+c]+data[r*4+c])/4;}}
    for(let y=0;y<h;y++){const o=y*w,u=y?-w:0,d=y<h-1?w:0;for(let x=0;x<w;x++){const p=o+x;b[p]=(a[p+u]+2*a[p]+a[p+d])/4;}}
    for(let y=1;y<h-1;y++)for(let x=1,p=y*w+1;x<w-1;x++,p++){
      const X=(b[p-w+1]+2*b[p+1]+b[p+w+1]-b[p-w-1]-2*b[p-1]-b[p+w-1])/8;
      const Y=(b[p+w-1]+2*b[p+w]+b[p+w+1]-b[p-w-1]-2*b[p-w]-b[p-w+1])/8;
      const m=X*X+Y*Y;if(m>mag[p]){mag[p]=m;gx[p]=X;gy[p]=Y;}}
  }
  for(let p=0;p<n;p++)mag[p]=Math.sqrt(mag[p]);
  return {gx,gy,mag,w,h};
}
function shrink(data,w,h,k){
  const W=Math.floor(w/k),H=Math.floor(h/k),out=new Uint8ClampedArray(W*H*4);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++)for(let c=0;c<3;c++){let s=0;
    for(let j=0;j<k;j++)for(let i=0;i<k;i++)s+=data[((y*k+j)*w+x*k+i)*4+c];out[(y*W+x)*4+c]=s/(k*k);}
  return {data:out,w:W,h:H};
}
function percentile(arr,q){const hist=new Uint32Array(1024);let n=0;
  for(let i=0;i<arr.length;i+=3){hist[Math.min(1023,(arr[i]*8)|0)]++;n++;}
  let s=0;for(let i=0;i<1024;i++){s+=hist[i];if(s>=n*q)return i/8;}return 128;}
/* Centres possibles : chaque point de contour vote le long de son gradient. */
function houghSeeds(G,minR,maxR){
  const {gx,gy,mag,w,h}=G,thr=Math.max(3,percentile(mag,0.88)),seeds=[];
  const bands=[];for(let r=minR;r<maxR;r*=1.6)bands.push([r,Math.min(maxR,r*1.75)]);
  for(const [r0,r1] of bands){
    const acc=new Float32Array(w*h),nr=Math.floor(r1-r0)+1,wt=new Float32Array(nr);for(let i=0;i<nr;i++)wt[i]=1/(r0+i);
    for(let y=1;y<h-1;y++)for(let x=1,p=y*w+1;x<w-1;x++,p++){
      const m=mag[p];if(m<thr)continue;const dx=gx[p]/m,dy=gy[p]/m;
      for(let s=-1;s<=1;s+=2){const sx=s*dx,sy=s*dy;let X=x+.5+sx*r0,Y=y+.5+sy*r0;
        for(let i=0;i<nr;i++,X+=sx,Y+=sy){if(X<0||Y<0||X>=w||Y>=h)break; // sorti : ne revient pas
          acc[(Y|0)*w+(X|0)]+=wt[i];}}}
    // lissage 5x5 separable
    const t=new Float32Array(w*h),a=new Float32Array(w*h);
    for(let y=0;y<h;y++)for(let x=2;x<w-2;x++){const p=y*w+x;t[p]=acc[p-2]+acc[p-1]+acc[p]+acc[p+1]+acc[p+2];}
    for(let y=2;y<h-2;y++)for(let x=0;x<w;x++){const p=y*w+x;a[p]=t[p-2*w]+t[p-w]+t[p]+t[p+w]+t[p+2*w];}
    const peaks=[],R=Math.max(3,Math.round(r0*0.45));
    for(let y=2;y<h-2;y++)for(let x=2;x<w-2;x++){const p0=y*w+x,v=a[p0];if(v<1.2)continue;
      if(a[p0-1]>=v||a[p0+1]>v||a[p0-w]>=v||a[p0+w]>v)continue;let ok=true; // pré-tri : la plupart s'arrêtent ici
      for(let j=-R;j<=R&&ok;j+=1)for(let i=-R;i<=R;i+=1){const X=x+i,Y=y+j;if(X<0||Y<0||X>=w||Y>=h)continue;
        const q=a[Y*w+X];if(q>v||(q===v&&(j<0||(j===0&&i<0)))){ok=false;break;}}
      if(ok)peaks.push({x,y,v,r0,r1});}
    peaks.sort((p,q)=>q.v-p.v);seeds.push(...peaks.slice(0,26));
  }
  return seeds;
}
/* ---------- 2. Ellipse precise ---------- */
const RAYS=72,COS=[],SIN=[];for(let i=0;i<RAYS;i++){COS.push(Math.cos(i/RAYS*2*Math.PI));SIN.push(Math.sin(i/RAYS*2*Math.PI));}
function solve5(M,v){const n=5;for(let i=0;i<n;i++){let p=i;for(let j=i+1;j<n;j++)if(Math.abs(M[j][i])>Math.abs(M[p][i]))p=j;
    if(Math.abs(M[p][i])<1e-10)return null;[M[i],M[p]]=[M[p],M[i]];[v[i],v[p]]=[v[p],v[i]];
    for(let j=i+1;j<n;j++){const f=M[j][i]/M[i][i];for(let k=i;k<n;k++)M[j][k]-=f*M[i][k];v[j]-=f*v[i];}}
  const x=new Array(n);for(let i=n-1;i>=0;i--){let s=v[i];for(let k=i+1;k<n;k++)s-=M[i][k]*x[k];x[i]=s/M[i][i];}return x;}
function fitEllipse(pts,cx,cy,s){
  // centre deplace penalise legerement : A x2+Bxy+Cy2+Dx+Ey=1 (coord. normalisees)
  const M=Array.from({length:5},()=>new Array(5).fill(0)),v=new Array(5).fill(0);
  for(const q of pts){const x=(q.x-cx)/s,y=(q.y-cy)/s,f=[x*x,x*y,y*y,x,y],g=q.w;
    for(let i=0;i<5;i++){v[i]+=g*f[i];for(let j=0;j<5;j++)M[i][j]+=g*f[i]*f[j];}}
  // regularisation vers le cercle (occlusion, peu de points)
  const lam=pts.length*0.01;M[0][0]+=lam;M[2][2]+=lam;M[0][2]-=lam;M[2][0]-=lam;M[1][1]+=lam;
  const p=solve5(M,v);if(!p)return null;const [A,B,C,D,E]=p,den=4*A*C-B*B;if(!(den>1e-6))return null;
  const x0=(B*E-2*C*D)/den,y0=(B*D-2*A*E)/den,F=1+A*x0*x0+B*x0*y0+C*y0*y0;
  const tr=(A+C)/2,df=Math.sqrt(((A-C)/2)**2+B*B/4),l1=tr-df,l2=tr+df;
  if(!(l1>0&&F>0))return null;
  const a=Math.sqrt(F/l1)*s,b=Math.sqrt(F/l2)*s,th=0.5*Math.atan2(-B,C-A); // grand axe
  return {cx:cx+x0*s,cy:cy+y0*s,a,b,th};
}
function ellR(e,cos,sin){const c=cos*Math.cos(e.th)+sin*Math.sin(e.th),d=-cos*Math.sin(e.th)+sin*Math.cos(e.th);
  return 1/Math.sqrt(c*c/(e.a*e.a)+d*d/(e.b*e.b));}
function radial(G,x,y,cos,sin){const X=x|0,Y=y|0;if(x<1||y<1||X>=G.w-2||Y>=G.h-2)return -1;
  const fx=x-X,fy=y-Y,p=Y*G.w+X;let gx=0,gy=0;
  const a=(1-fx)*(1-fy),b=fx*(1-fy),c=(1-fx)*fy,d=fx*fy;
  gx=G.gx[p]*a+G.gx[p+1]*b+G.gx[p+G.w]*c+G.gx[p+G.w+1]*d;gy=G.gy[p]*a+G.gy[p+1]*b+G.gy[p+G.w]*c+G.gy[p+G.w+1]*d;
  return Math.abs(gx*cos+gy*sin);}
/* rayons les mieux soutenus autour d'un centre */
function radiiAt(G,x,y,r0,r1,T){
  const N=36,prof=[];for(let r=r0;r<=r1;r+=Math.max(0.5,r0*0.03)){let s=0,n=0;
    for(let i=0;i<RAYS;i+=RAYS/N){const v=radial(G,x+COS[i]*r,y+SIN[i]*r,COS[i],SIN[i]);if(v<0)continue;n++;s+=Math.min(1,v/T);}
    prof.push([r,n>N*0.5?s/n:0]);}
  const sm=prof.map((p,i)=>(prof[Math.max(0,i-1)][1]+2*p[1]+prof[Math.min(prof.length-1,i+1)][1])/4),out=[];
  for(let i=0;i<sm.length;i++)if(sm[i]>0.25&&sm[i]>=(sm[i-1]??0)&&sm[i]>=(sm[i+1]??0))out.push({r:prof[i][0],s:sm[i]});
  return out.sort((a,b)=>b.s-a.s).slice(0,4);
}
function support(G,e,T,tol){let ok=0,n=0,str=0;const pts=[];
  for(let i=0;i<RAYS;i++){const R=ellR(e,COS[i],SIN[i]);let best=-1,br=0;const d=Math.max(1.2,R*tol);let inside=false;
    const co=COS[i],si=SIN[i];
    for(let t=-d;t<=d+.01;t+=0.5){const v=radial(G,e.cx+co*(R+t),e.cy+si*(R+t),co,si);if(v<0)continue;inside=true;
      const q=v*(1-0.35*Math.abs(t)/d);if(q>best){best=q;br=R+t;}}
    if(!inside)continue;n++;const q=Math.min(1,best/T);str+=q;if(q>0.45){ok++;pts.push({x:e.cx+COS[i]*br,y:e.cy+SIN[i]*br,w:q,i});}}
  return {s:n?str/n:0,frac:n?ok/n:0,vis:n/RAYS,pts};}
function refine(G,x,y,r,T){let e={cx:x,cy:y,a:r,b:r,th:0},best=null;
  for(const tol of [0.16,0.10,0.06,0.04,0.03]){const s=support(G,e,T,tol);if(s.pts.length<18)break;
    let f=fitEllipse(s.pts,e.cx,e.cy,r);if(!f)break;
    // rejet des points aberrants puis nouvel ajustement
    const res=s.pts.map(p=>{const dx=p.x-f.cx,dy=p.y-f.cy,R=Math.hypot(dx,dy)||1;return Math.abs(R-ellR(f,dx/R,dy/R));});
    const md=[...res].sort((a,b)=>a-b)[res.length>>1],keep=s.pts.filter((p,i)=>res[i]<=Math.max(0.8,2.2*md));
    if(keep.length>=18)f=fitEllipse(keep,f.cx,f.cy,r)||f;
    if(f.b/f.a<0.55||f.a>r*1.45||f.b<r*0.6||Math.hypot(f.cx-x,f.cy-y)>r*0.45)break;e=f;}
  const s=support(G,e,T,0.03);return Object.assign(e,{s:s.s,frac:s.frac,vis:s.vis});}
function findCoins(data,w,h,opt){
  const minSide=Math.min(w,h),minR=(opt&&opt.minR)||minSide*0.034,maxR=minSide*0.27;
  const k=Math.max(1,Math.round(Math.max(w,h)/480)),S=k>1?shrink(data,w,h,k):{data,w,h};
  const Gs=gradients(S.data,S.w,S.h),G=k>1?gradients(data,w,h):Gs;
  const Ts=Math.max(6,percentile(Gs.mag,0.93)),T=Math.max(5,percentile(G.mag,0.93));
  const seeds=houghSeeds(Gs,Math.max(6,minR/k),maxR/k),cand=[];
  for(const q of seeds)for(const o of radiiAt(Gs,q.x,q.y,Math.max(5,q.r0*0.85),q.r1*1.1,Ts)){
    const X=(q.x+.5)*k,Y=(q.y+.5)*k,R=o.r*k;
    const e=refine(G,X,Y,R,T);
    if(e.a<minR||e.a>maxR*1.1||e.frac<0.5||e.s<0.42||e.vis<0.45)continue;cand.push(e);}
  // regroupe les ellipses concentriques : garder la plus grande bien soutenue
  cand.sort((p,q)=>q.s*q.frac-p.s*p.frac);const kept=[];
  const dup=(p,q)=>Math.hypot(p.cx-q.cx,p.cy-q.cy)<Math.max(p.a,q.a)*0.6;
  while(cand.length){const top=cand.shift(),conc=[top];
    for(let i=cand.length-1;i>=0;i--)if(Math.hypot(cand[i].cx-top.cx,cand[i].cy-top.cy)<Math.max(top.a,cand[i].a)*0.16){conc.push(cand[i]);cand.splice(i,1);}
    const q=e=>e.s*e.frac,mx=Math.max(...conc.map(q));
    const e=conc.filter(c=>q(c)>=mx*0.72).sort((p,r)=>r.a-p.a)[0];
    e.q=q(e);kept.push(e);}
  kept.sort((p,q)=>q.q-p.q);const out=[];for(const e of kept)if(!out.some(o=>dup(o,e)))out.push(e);
  return {coins:out,T,G};
}

/* ---------- 3. Couleurs ---------- */
/* zone annulaire [t0,t1] de la pièce : couleur médiane */
function zoneColor(data,w,h,e,t0,t1){const ch=[[],[],[]];
  for(let i=0;i<60;i++){const co=Math.cos(i*Math.PI/30),si=Math.sin(i*Math.PI/30),R=ellR(e,co,si);
    for(let j=0;j<=5;j++){const t=t0+(t1-t0)*j/5,x=Math.round(e.cx+co*R*t),y=Math.round(e.cy+si*R*t);
      if(x<0||y<0||x>=w||y>=h)continue;const p=(y*w+x)*4;for(let c=0;c<3;c++)ch[c].push(data[p+c]);}}
  return ch.map(median);}
const logRatios=c=>[Math.log((c[0]+4)/(c[1]+4)),Math.log((c[1]+4)/(c[2]+4))];
function measureColor(data,w,h,e){
  const I=logRatios(zoneColor(data,w,h,e,0,.6)),O=logRatios(zoneColor(data,w,h,e,.8,.92)),es=[];
  for(let i=0;i<60;i++){const co=Math.cos(i*Math.PI/30),si=Math.sin(i*Math.PI/30),R=ellR(e,co,si);
    const P=t=>{const x=Math.round(e.cx+co*R*t),y=Math.round(e.cy+si*R*t);return x<0||y<0||x>=w||y>=h?-1:(y*w+x)*4;};
    const m=P(.93),n=P(1.07);if(m>=0&&n>=0)es.push(Math.hypot(data[m]-data[n],data[m+1]-data[n+1],data[m+2]-data[n+2]));}
  e.edge=median(es);e.inn=I;e.out=O;e.rg=(I[0]+O[0])/2;e.gb=(I[1]+O[1])/2;
  e.bi=O[1]-I[1]; // anneau plus jaune que le centre : 1 € ; l'inverse : 2 €
  return e;}
/* 2 € sur table claire : l'anneau argenté se voit à peine, seul le centre doré
   est trouvé et ressemble à une 10 c. On cherche un second bord, faible mais
   régulier, à 25,75/18,75 = 1,37 fois le rayon ; s'il existe, c'est la pièce. */
function promoteRing(G,data,w,h,c){
  if(c.gb-c.rg<.05||Math.abs(c.bi)>.115)return c;
  const at=f=>{const v=[];for(let i=0;i<RAYS;i++){const R=ellR(c,COS[i],SIN[i])*f;let b=-1;
      for(let t=-.02;t<=.021;t+=.01){const q=radial(G,c.cx+COS[i]*R*(1+t),c.cy+SIN[i]*R*(1+t),COS[i],SIN[i]);if(q>b)b=q;}
      if(b>=0)v.push(b);}return v.length>RAYS*.6?median(v):0;};
  let bf=0,bv=0;for(let f=1.28;f<=1.461;f+=.02){const v=at(f);if(v>bv){bv=v;bf=f;}}
  if(bv<RING.min||bv<RING.ratio*Math.max(at(1.17),at(1.62)))return c;
  const e=Object.assign({},c,{a:c.a*bf,b:c.b*bf});measureColor(data,w,h,e);
  return e.bi<-.115?Object.assign(e,{edge:Math.max(e.edge,c.edge)}):c;}
const RING={min:4,ratio:2};
/* ---------- 4. Mesure fine, même forme pour toutes les pièces ---------- */
function commonShape(L){const X=[],Y=[];for(const c of L){const k=1-c.b/c.a;X.push(k*Math.cos(2*c.th));Y.push(k*Math.sin(2*c.th));}
  const x=median(X),y=median(Y);return {k:Math.min(.45,Math.hypot(x,y)),th:Math.atan2(y,x)/2};}
function refit(G,data,c,sh,others){
  const N=RAYS,unit={a:1,b:1-sh.k,th:sh.th},U=COS.map((_,i)=>ellR(unit,COS[i],SIN[i])),NX=[],NY=[];
  const ct=Math.cos(sh.th),st=Math.sin(sh.th),{w,h}=G,T=20;
  for(let i=0;i<N;i++){const u=COS[i]*ct+SIN[i]*st,v=(-COS[i]*st+SIN[i]*ct)/((1-sh.k)**2),n=Math.hypot(u,v);
    NX.push((u*ct-v*st)/n);NY.push((u*st+v*ct)/n);}
  const score=(x,y,r)=>{let t=0,n=0;for(let i=0;i<N;i++){const v=radial(G,x+COS[i]*r*U[i],y+SIN[i]*r*U[i],NX[i],NY[i]);
    if(v<0)continue;n++;t+=v/(v+T);}return n>N*.45?t/n:0;};
  const climb=(x,y,r)=>{let b=score(x,y,r);for(let s=Math.max(1,r*.03);s>=.2;s/=2){let mv=true,it=0;
    while(mv&&it++<12){mv=false;for(const [dx,dy,dr] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]){
      const q=score(x+dx*s,y+dy*s,r+dr*s);if(q>b){b=q;x+=dx*s;y+=dy*s;r+=dr*s;mv=true;}}}}
    return {x,y,r,q:b};};
  const px=(x,y)=>{x=Math.round(x);y=Math.round(y);if(x<1||y<1||x>=w-1||y>=h-1)return null;const p=(y*w+x)*4,o=[0,0,0];
    for(const q of [p,p-4,p+4,p-w*4,p+w*4])for(let k=0;k<3;k++)o[k]+=data[q+k]/5;return o;};
  const D=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
  /* vrai bord extérieur : dehors ressemble au fond, dedans non (évite de
     prendre le listel, le centre d'une bicolore ou l'ombre pour le bord) */
  const isEdge=o=>{const rel=[];for(let i=0;i<N;i+=1.25){const j=i|0,R=o.a*U[j],P=t=>px(o.cx+COS[j]*R*t,o.cy+SIN[j]*R*t);
      const X=o.cx+COS[j]*R*1.2,Y=o.cy+SIN[j]*R*1.2;if(others.some(z=>z!==c&&Math.hypot(X-z.cx,Y-z.cy)<z.a*1.1))continue;
      const B=P(1.28),I=P(.94),O=P(1.06);if(!B||!I||!O)continue;const i1=D(I,B),o1=D(O,B);rel.push((i1-o1)/(i1+o1+15));}
    return rel.length>8?median(rel):0;};
  const s0=Math.sqrt(c.a*c.b/(1-sh.k)),opts=[];
  for(const f of SCALES){const o=climb(c.cx,c.cy,s0*f);
    if(Math.hypot(o.x-c.cx,o.y-c.cy)<s0*(f>1.25?.45:.3)&&!opts.some(p=>Math.abs(p.a-o.r)<.8))
      opts.push({cx:o.x,cy:o.y,a:o.r,b:o.r*(1-sh.k),th:sh.th,s:o.q});}
  for(const o of opts)o.sc=o.s+.2*isEdge(o);
  return opts.sort((p,q)=>q.sc-p.sc);}
const SCALES=[.86,.92,.97,1,1.04,1.09,1.15,1.22,1.32,1.42];
/* ---------- 5. Valeur ---------- */
const ERR=[-.06,-.045,-.03,-.015,0,.015,.03,.045,.06,.075,.09];
const PRM={mu:.015,se:.04,sig:.8,t:-.06,sl:6,oq:8,sure:1.5};
function denomCost(c,mm,d){
  let k=Math.min(12,((mm-d.d)/PRM.sig)**2/2);
  if(d.v===200)k+=Math.max(0,(c.bi+.10)*40);
  else if(d.v===100)k+=Math.max(0,(.12-c.bi)*40);
  else{k+=Math.max(0,(Math.abs(c.bi)-.12)*25);const z=(c.hue-PRM.t)*PRM.sl;
    k+=d.family==='copper'?Math.log(1+Math.exp(z)):Math.log(1+Math.exp(-z));}
  return k;}
/* Le capteur d'inclinaison donne la normale de la table dans le repère image
   (nx vers la droite, ny vers le haut, nz vers l'objectif) : une pièce plus
   loin paraît plus petite, on remet tout à la distance de la 1 €. */
function depthScale(tilt,w,h,focal){if(!tilt)return ()=>1;const f=focal||.75*Math.max(w,h);
  return (x,y)=>Math.max(.3,tilt.nz-tilt.nx*(x-w/2)/f+tilt.ny*(y-h/2)/f);}
function tiltFromOrientation(beta,gamma,angle){
  const b=beta*Math.PI/180,g=gamma*Math.PI/180;let x=-Math.cos(b)*Math.sin(g),y=Math.sin(b);const z=Math.cos(b)*Math.cos(g);
  const a=((angle||0)%360+360)%360;if(a===90)[x,y]=[-y,x];else if(a===180)[x,y]=[-x,-y];else if(a===270)[x,y]=[y,-x];
  return z>.5?{nx:x,ny:y,nz:z}:null;}
function solve(ref,coins,opt){
  const {w,h,tilt}=opt,sc=depthScale(tilt,w,h,opt.focal);let best=null;
  /* cuivre ou doré : comparé à l'anneau doré de la 1 €, sous la même lumière.
     Une lampe jaune décale toutes les pièces pareil, l'écart reste (v11 :
     les 5 c passaient pour des 20 c sous éclairage chaud). */
  const ring=ref.out[1]-ref.out[0];for(const c of coins)c.hue=c.gb-c.rg-ring;
  /* e = erreur commune de mesure de la 1 € (ombre, tranche visible) : la
     cohérence des autres pièces entre elles permet de la corriger */
  for(const ro of ref.opts)for(const e of ERR){const pen=PRM.oq*(ref.opts[0].sc-ro.sc)+((e-PRM.mu)/PRM.se)**2/2,rs=ro.a/sc(ro.cx,ro.cy)*(1-e);let tot=pen;const pick=[];
    for(const c of coins){const alt={};let b=null;
      for(const o of c.opts){const mm=o.a/sc(o.cx,o.cy)/rs*REF_MM;for(const d of DENOMS){
        const k=denomCost(c,mm,d)+PRM.oq*(c.opts[0].sc-o.sc);if(!(alt[d.v]<=k))alt[d.v]=k;if(!b||k<b.k)b={k,d,mm,o};}}
      b.alt=alt;tot+=b.k;pick.push(b);}
    const s={tot,pick,ro};s.i=0;(best=best||[]).push(s);}
  best.sort((a,b)=>a.tot-b.tot);const B=best[0];
  /* marge = surcoût de la meilleure explication où la pièce vaut autre chose */
  B.margin=coins.map((c,i)=>{let m=1e9;for(const s of best)for(const v in s.pick[i].alt)
    if(+v!==B.pick[i].d.v)m=Math.min(m,s.tot-s.pick[i].k+s.pick[i].alt[v]);return m-B.tot;});
  return B;}
/* Taille minimale adaptée au repère : cherche d'abord des pièces de taille
   normale ; téléphone loin (1 € petite ou introuvable), on recommence plus
   petit, avec la 1 € comme plancher (la 1 c fait 0,70 fois la 1 €). */
function detect(data,w,h,options){
  const side=Math.min(w,h),run=minR=>detectOnce(data,w,h,Object.assign({},options,{minR}));
  const refR=r=>r.hasRef?r.debug.ref/2:0;
  const first=run(side*.034),a=refR(first);
  if(a*.6>=side*.034)return first;
  if(a)return run(Math.max(side*.018,a*.6));
  /* en continu : pas de recherche plus petite. Une 1 € si petite serait trop
     loin pour mesurer, et le fond peut imiter une minuscule 1 €. */
  if(options&&options.live)return first;
  const far=run(side*.02),b=refR(far);
  if(!b||b>side*.075)return first;
  return run(Math.max(side*.018,b*.6));
}
/* Une passe. coins: {v|null,x,y,r,ry,th,mm,confidence,isRef}. */
function detectOnce(data,w,h,options){
  const opt=Object.assign({w,h,tilt:null},options||{}),raw=findCoins(data,w,h,opt),G=raw.G;
  let L=raw.coins.filter(c=>c.q>=.6);for(const c of L)measureColor(data,w,h,c);
  L=L.map(c=>promoteRing(G,data,w,h,c)).filter(c=>c.edge>=22);
  const strong=L.length?Math.max(...L.map(c=>c.q*Math.min(90,c.edge))):0;
  L=L.filter(c=>c.q*Math.min(90,c.edge)>=Math.max(FILT.abs,strong*FILT.rel));
  const debug={raw:raw.coins.length,kept:L.length,ref:null};
  const outside=e=>{const m=e.a*.04;return e.cx-e.a<-m||e.cy-e.a<-m||e.cx+e.a>w+m||e.cy+e.a>h+m;};
  const fmt=(e,x)=>Object.assign({source:'camera',x:e.cx/w,y:e.cy/h,r:e.a/w,ry:e.b/w,th:e.th,diamPx:Math.round(2*e.a)},x);
  const partial=L.filter(outside);L=L.filter(c=>!outside(c));
  const refs=L.filter(c=>c.bi>.115&&c.rg<.62).sort((p,q)=>refScore(q)-refScore(p));
  if(!refs.length)return {coins:L.map(c=>fmt(c,{v:null,confidence:0,isRef:false})),partialCoins:partial.map(c=>fmt(c,{v:null,partial:true})),hasRef:false,debug};
  const rough=refs[0];
  /* tri par taille : une vraie pièce fait entre 16 et 26 mm */
  L=L.filter(c=>{const mm=c.a/rough.a*REF_MM;return c===rough||(mm>10.5&&mm<30);});
  const sh=commonShape(L);for(const c of L)c.opts=refit(G,data,c,sh,L);
  if(!rough.opts.length)rough.opts=[Object.assign({s:0,sc:0},rough)];
  let rest=L.filter(c=>c!==rough&&c.opts.length);
  if(opt.hook)opt.hook(rough,rest);
  let S=solve(rough,rest,opt);
  /* rien d'une pièce connue (taille + couleur) : faux rond, on retire */
  const good=rest.filter((c,i)=>{const p=S.pick[i];return !(p.k>FILT.cost&&c.q*Math.min(90,c.edge)<strong*.7);});
  if(good.length!==rest.length){rest=good;S=solve(rough,rest,opt);}
  const overlap=(a,b)=>Math.hypot(a.cx-b.cx,a.cy-b.cy)<(a.a+b.a)*.9;
  const placed=[S.ro,...S.pick.map(p=>p.o)];
  const coins=[fmt(S.ro,{v:100,mm:REF_MM,confidence:Math.min(.99,.6+rough.bi),isRef:true,family:'bi'})];
  rest.forEach((c,i)=>{const p=S.pick[i],o=p.o,m=S.margin[i],ov=placed.some(z=>z!==o&&overlap(z,o));
    let conf=m/(m+PRM.sure);if(p.k>5||ov)conf=Math.min(conf,.4);
    coins.push(fmt(o,{v:p.d.v,family:p.d.family,mm:Math.round(p.mm*10)/10,confidence:conf,overlap:ov,isRef:false}));});
  if(coins.slice(1).some((c,i)=>overlap(S.ro,S.pick[i].o)))coins.forEach(c=>{if(!c.isRef)c.confidence=Math.min(c.confidence,.4);});
  /* 1 € minuscule à l'image : l'anneau d'une 2 € ne fait plus que 3 pixels */
  const far=S.ro.a*2<Math.min(w,h)*.075;if(far)coins.forEach(c=>{if(!c.isRef)c.confidence=Math.min(c.confidence,.4);});
  Object.assign(debug,{kept:coins.length,ref:Math.round(S.ro.a*2),tilt:Math.round(Math.acos(1-sh.k)*180/Math.PI)});
  return {coins,partialCoins:partial.map(c=>fmt(c,{v:null,partial:true})),hasRef:true,far,debug};
}
const FILT={abs:20,rel:.33,cost:6};
const refScore=c=>c.q*Math.min(1,c.edge/60)*Math.min(1,c.bi/.2);
/* Zone réellement affichée (object-fit:contain) */
function containRect(stageW,stageH,srcW,srcH){
  const scale=Math.min(stageW/Math.max(srcW,1),stageH/Math.max(srcH,1)),w=srcW*scale,h=srcH*scale;
  return {x:(stageW-w)/2,y:(stageH-h)/2,w,h,scale};}
const api={DENOMS,REF_MM,detect,containRect,tiltFromOrientation,_p:{PRM,FILT,solve}};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
root.CoinDetect=api; // page ou worker
})(typeof window!=='undefined'?window:globalThis);
