/* Détection pièces euros v9.2 — vision classique + calibration guidée par l'utilisateur.
   Pourquoi pas OCR : chiffres en relief, même couleur que la pièce, orientation
   aléatoire, reflets métalliques, faces nationales variées => OCR navigateur
   lourd et faux. À la place : l'utilisateur pose chaque pièce seule une fois,
   l'app mémorise son empreinte (couleur centre/anneau, contraste, texture,
   taille) sous SA lumière, SON téléphone, SON comptoir, puis compare.
   10/20/50c = même alliage doré : seul le diamètre les sépare (19,75/22,25/
   24,25 mm), d'où taille relative dans la scène + distance régulière.
   Partagé navigateur + Node (tests). */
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
const chroma=(r,g,b)=>{const s=Math.max(r+g+b,1);return [r/s,g/s,b/s];};
const lumOf=(r,g,b)=>.299*r+.587*g+.114*b;
/* Flou 3x3 (2 passes) : casse les veines fines du bois avant seuillage.
   Sans lui, chaque veine claire devient une « pièce » minuscule (test Mou
   22 déc. : 35 faux positifs 1 € sur bois veiné, 1 vraie pièce de 50 c). */
function boxBlur(data,w,h,passes){
  let src=new Uint8ClampedArray(data);
  for(let pass=0;pass<passes;pass++){
    const tmp=new Uint8ClampedArray(src),out=new Uint8ClampedArray(src);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(y*w+x)*4;
      const xl=Math.max(x-1,0)*4,xr=Math.min(x+1,w-1)*4,yi=y*w*4;
      for(let c=0;c<3;c++)tmp[i+c]=(src[yi+xl+c]+2*src[i+c]+src[yi+xr+c])/4;}
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(y*w+x)*4;
      const yu=Math.max(y-1,0)*w*4,yd=Math.min(y+1,h-1)*w*4,xi=x*4;
      for(let c=0;c<3;c++)out[i+c]=(tmp[yu+xi+c]+2*tmp[i+c]+tmp[yd+xi+c])/4;}
    src=out;
  }
  return src;
}
/* Contraste de bord : couleur médiane anneau intérieur (0,88R) vs anneau
   extérieur (1,18R). Une vraie pièce tranche sur le fond ; un bout de veine
   de bois a presque la même couleur dedans et dehors. */
function edgeContrast(data,w,h,cx,cy,radius){
  const inn=[[],[],[]],out=[[],[],[]];
  for(let a=0;a<72;a++){
    const t=a/72*Math.PI*2,cos=Math.cos(t),sin=Math.sin(t);
    const xi=Math.round(cx+cos*radius*0.88),yi=Math.round(cy+sin*radius*0.88);
    const xo=Math.round(cx+cos*radius*1.18),yo=Math.round(cy+sin*radius*1.18);
    if(xi>=0&&yi>=0&&xi<w&&yi<h){const i=(yi*w+xi)*4;inn[0].push(data[i]);inn[1].push(data[i+1]);inn[2].push(data[i+2]);}
    if(xo>=0&&yo>=0&&xo<w&&yo<h){const i=(yo*w+xo)*4;out[0].push(data[i]);out[1].push(data[i+1]);out[2].push(data[i+2]);}
  }
  if(inn[0].length<20||out[0].length<20)return 0;
  const mi=inn.map(median),mo=out.map(median);
  return Math.hypot(mi[0]-mo[0],mi[1]-mo[1],mi[2]-mo[2]);
}

/* Recentrage du cercle (capture Mou 14h01, caméra 2 sombre/floue) :
   l'ombre mange le côté gauche des pièces, le masque ne garde que la partie
   claire => bbox tronquée, cercle décalé à droite, diamètre sous-estimé,
   20c lue 50c. On cherche, autour du centroïde du masque, le cercle
   (centre ±18 % R, rayon 0,92–1,20 R) qui maximise contraste de bord +
   saturation dorée intérieure. Le vrai bord tranche même dans l'ombre. */
function interiorGold(data,w,h,cx,cy,radius){
  let s=0,n=0;
  for(let gy=-4;gy<=4;gy++)for(let gx=-4;gx<=4;gx++){
    if(gx*gx+gy*gy>16)continue;
    const x=Math.round(cx+gx*radius/5),y=Math.round(cy+gy*radius/5);
    if(x<0||y<0||x>=w||y>=h)continue;
    const i=(y*w+x)*4;s+=(data[i]-data[i+2])+(data[i+1]-data[i+2]);n++;
  }
  return n?s/n:0;
}
function refineCircle(data,w,h,cx,cy,radius,split){
  const maxShift=radius*(split?0.10:0.18);
  const baseScore=edgeContrast(data,w,h,cx,cy,radius)
    +interiorGold(data,w,h,cx,cy,radius)*0.55;
  let best={cx,cy,r:radius,score:baseScore};
  for(const rs of [0.97,1,1.05,1.10,1.16]){
    const r=radius*rs;
    for(let dy=-maxShift;dy<=maxShift+1;dy+=Math.max(2,radius*0.06))
    for(let dx=-maxShift;dx<=maxShift+1;dx+=Math.max(2,radius*0.06)){
      const x=cx+dx,y=cy+dy;
      if(x-r<1||y-r<1||x+r>=w-1||y+r>=h-1)continue;
      const score=edgeContrast(data,w,h,x,y,r)+interiorGold(data,w,h,x,y,r)*0.55
        -Math.hypot(dx,dy)*0.8-Math.abs(rs-1)*r*1.2;
      if(score>best.score)best={cx:x,cy:y,r,score};
    }
  }
  /* Garde-fou : ne bouger que si le gain est net, sinon le recentrage
     dégrade les cas propres (régressions synthétiques v7). */
  return best.score>baseScore+8?best:{cx,cy,r:radius,score:baseScore};
}

/* Empreinte d'une pièce : indépendante de la distance sauf diamRatio (faible poids).
   inner = centre (r<0,45R), outer = anneau (0,68R<r<0,95R) : sépare 1€/2€
   bimétalliques. relLum = luminosité pièce / fond. texture = écart-type relatif. */
function fingerprint(data,w,pixels,cx,cy,radius,bg){
  let ir=0,ig=0,ib=0,ni=0,orr=0,og=0,ob=0,no=0,sr=0,sg=0,sb=0,ns=0,sl=0,sl2=0;
  for(const p of pixels){
    if(p&1)continue; // 1 pixel sur 2 suffit
    const x=p%w,y=(p/w)|0,d=Math.hypot(x-cx,y-cy)/Math.max(radius,1);
    const i=p*4,r=data[i],g=data[i+1],b=data[i+2];
    if(r>246&&g>246&&b>246)continue; // reflet cramé
    sr+=r;sg+=g;sb+=b;ns++;const l=lumOf(r,g,b);sl+=l;sl2+=l*l;
    if(d<0.45){ir+=r;ig+=g;ib+=b;ni++;}
    else if(d>0.68&&d<0.96){orr+=r;og+=g;ob+=b;no++;}
  }
  if(!ns)return null;
  const mean=[sr/ns,sg/ns,sb/ns],meanL=sl/ns;
  const inner=ni?[ir/ni,ig/ni,ib/ni]:mean,outer=no?[orr/no,og/no,ob/no]:mean;
  const bgL=Math.max(lumOf(bg[0],bg[1],bg[2]),1);
  return {
    chroma:chroma(mean[0],mean[1],mean[2]),
    innerChroma:chroma(inner[0],inner[1],inner[2]),
    outerChroma:chroma(outer[0],outer[1],outer[2]),
    innerOuterLum:Math.round((lumOf(inner[0],inner[1],inner[2])/
      Math.max(lumOf(outer[0],outer[1],outer[2]),1))*1000)/1000,
    relLum:Math.round((meanL/bgL)*1000)/1000,
    texture:Math.round((Math.sqrt(Math.max(sl2/ns-meanL*meanL,0))/Math.max(meanL,1))*1000)/1000,
    diamRatio:Math.round((radius*2/w)*10000)/10000
  };
}

/* v9 capture Mou 15h16 : 1 € bimétallique lue 50 c. Cause : la famille
   était jugée sur la couleur moyenne des pixels du MASQUE — le masque métal
   ne garde que l'anneau doré, moyenne dorée => famille gold => 50 c.
   On échantillonne maintenant le DISQUE géométrique entier : centre vs
   anneau. Centre argenté désaturé (or normalisé bas) + anneau doré, ou
   l'inverse, = bimétallique, jamais une 50 c dorée homogène. */
function goldNorm(rgb){
  const lum=Math.max(lumOf(rgb[0],rgb[1],rgb[2]),1);
  return Math.round((((rgb[0]-rgb[2])+(rgb[1]-rgb[2]))/lum)*1000)/1000;
}
function fingerprintDisc(data,w,h,cx,cy,radius,bg){
  let ir=0,ig=0,ib=0,ni=0,orr=0,og=0,ob=0,no=0,sr=0,sg=0,sb=0,ns=0,sl=0,sl2=0;
  const step=Math.max(1,Math.floor(radius/28));
  for(let y=Math.max(0,Math.floor(cy-radius));y<=Math.min(h-1,Math.ceil(cy+radius));y+=step)
  for(let x=Math.max(0,Math.floor(cx-radius));x<=Math.min(w-1,Math.ceil(cx+radius));x+=step){
    const d=Math.hypot(x-cx,y-cy)/Math.max(radius,1);
    if(d>0.96)continue;
    const i=(y*w+x)*4,r=data[i],g=data[i+1],b=data[i+2];
    if(r>246&&g>246&&b>246)continue;
    sr+=r;sg+=g;sb+=b;ns++;const l=lumOf(r,g,b);sl+=l;sl2+=l*l;
    if(d<0.45){ir+=r;ig+=g;ib+=b;ni++;}
    else if(d>0.68){orr+=r;og+=g;ob+=b;no++;}
  }
  if(!ns||!ni||!no)return null;
  const mean=[sr/ns,sg/ns,sb/ns],meanL=sl/ns;
  const inner=[ir/ni,ig/ni,ib/ni],outer=[orr/no,og/no,ob/no];
  const bgL=Math.max(lumOf(bg[0],bg[1],bg[2]),1);
  const innerGold=goldNorm(inner),outerGold=goldNorm(outer);
  return {
    chroma:chroma(mean[0],mean[1],mean[2]),
    innerChroma:chroma(inner[0],inner[1],inner[2]),
    outerChroma:chroma(outer[0],outer[1],outer[2]),
    innerRGB:inner.map(v=>Math.round(v)),outerRGB:outer.map(v=>Math.round(v)),
    innerGold,outerGold,
    biScore:Math.round(Math.abs(innerGold-outerGold)*1000)/1000,
    innerOuterLum:Math.round((lumOf(inner[0],inner[1],inner[2])/
      Math.max(lumOf(outer[0],outer[1],outer[2]),1))*1000)/1000,
    relLum:Math.round((meanL/bgL)*1000)/1000,
    texture:Math.round((Math.sqrt(Math.max(sl2/ns-meanL*meanL,0))/Math.max(meanL,1))*1000)/1000,
    diamRatio:Math.round((radius*2/w)*10000)/10000
  };
}
/* Famille depuis l'empreinte disque : un centre argenté (or normalisé bas)
   dans une pièce claire = bimétallique 1/2 €, même si l'anneau doré tire
   la moyenne vers gold. Une 50 c a centre ET anneau dorés. */
function familyFromFingerprint(fp,meanRGB){
  if(fp){
    const silverInner=fp.innerGold<0.24,silverOuter=fp.outerGold<0.22;
    const goldInner=fp.innerGold>0.42,goldOuter=fp.outerGold>0.42;
    if((silverInner&&goldOuter)||(goldInner&&silverOuter))return 'bi';
    if(silverInner&&silverOuter)return 'bi';
    if(silverInner&&fp.biScore>0.16)return 'bi';
  }
  return classifyFamily(meanRGB[0],meanRGB[1],meanRGB[2]);
}
function chromaDist(a,b){return Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);}
/* Distance empreinte <-> échantillon calibré. sizeMm (si échelle connue) pèse
   fort car c'est le seul séparateur 10/20/50c et 1/2/5c. */
function fpDistance(fp,sample,coinDiamPx,pxPerMm,denomMm){
  let d=0;
  d+=chromaDist(fp.chroma,sample.chroma)*3.2;
  d+=chromaDist(fp.innerChroma,sample.innerChroma)*2.4;
  d+=chromaDist(fp.outerChroma,sample.outerChroma)*2.4;
  d+=Math.abs(Math.log(Math.max(fp.innerOuterLum,.05)/Math.max(sample.innerOuterLum,.05)))*0.55;
  d+=Math.abs(Math.log(Math.max(fp.relLum,.05)/Math.max(sample.relLum,.05)))*0.35;
  d+=Math.abs(fp.texture-sample.texture)*0.5;
  if(fp.innerGold!=null&&sample.innerGold!=null){
    d+=Math.abs(fp.innerGold-sample.innerGold)*0.9;
    d+=Math.abs(fp.outerGold-sample.outerGold)*0.9;
  }
  if(pxPerMm&&denomMm){
    const mm=coinDiamPx/pxPerMm;
    d+=Math.abs(Math.log(mm/denomMm))*2.6;
  }else if(sample.diamRatio){
    d+=Math.abs(Math.log(fp.diamRatio/sample.diamRatio))*0.7; // distance supposée proche
  }
  return d;
}
/* calibration = { "50": {samples:[fp,...]}, ... } (localStorage côté app).
   Retourne pour chaque pièce {v, confidence 0..1, matchedBy, second}. */
function classifyCoins(coins,calibration,pxPerMm){
  const cal=calibration||{};
  const calibrated=DENOMS.filter(d=>cal[d.v]&&cal[d.v].samples&&cal[d.v].samples.length);
  // Passe 1 sans échelle si pxPerMm absent mais calibration présente :
  // estimer l'échelle depuis les diamètres relatifs de la scène.
  let scale=pxPerMm||null;
  if(!scale&&calibrated.length&&coins.length){
    const ratios=[];
    for(const c of coins){
      let best=null;
      for(const d of calibrated)for(const s of cal[d.v].samples){
        const dist=fpDistance(c.fingerprint,s,c.diamCorr||c.diamPx,null,null);
        if(!best||dist<best.dist)best={dist,d};}
      if(best&&best.dist<0.55)ratios.push((c.diamCorr||c.diamPx)/best.d.d);
    }
    if(ratios.length)scale=median(ratios);
  }
  for(const c of coins){
    if(calibrated.length&&c.fingerprint){
      const perDenom=calibrated.map(d=>({d,dist:Math.min(...cal[d.v].samples.map(
        s=>fpDistance(c.fingerprint,s,c.diamCorr||c.diamPx,scale,d.d)))}))
        .sort((a,b)=>a.dist-b.dist);
      const best=perDenom[0],second=perDenom[1];
      // Calibration partielle : si la meilleure distance est mauvaise et que la
      // famille détectée n'est pas calibrée, garder le fallback famille+taille.
      const familyCalibrated=calibrated.some(d=>d.family===c.family);
      /* v9 : ne jamais laisser une calibration partielle écraser la famille.
         Mou calibre ses 50 c, puis pose une 1 € bimétallique : distance
         d'empreinte < 0,85 la lisait 50 c. Famille différente = fallback
         famille+taille (bi => 1/2 €), sauf si cette famille est calibrée. */
      const familyMismatch=best.d.family!==c.family;
      if(!familyMismatch&&(best.dist<0.85||familyCalibrated)){
        c.v=best.d.v;c.matchedBy='calibration';
        c.confidence=second?Math.max(0,Math.min(1,
          (second.dist-best.dist)/Math.max(second.dist,.001)*1.6*(best.dist<0.35?1:0.7)))
          :(best.dist<0.35?0.9:0.55);
        c.second=second?second.d.v:null;c.dist=Math.round(best.dist*1000)/1000;
        continue;
      }
    }
    c.matchedBy='famille+taille';c.confidence=0.45;c.second=null;
  }
  return {coins,scaleUsed:scale?Math.round(scale*100)/100:null,
    calibratedCount:calibrated.length};
}

function components(data,mask,w,h,opts,bg){
  const seen=new Uint8Array(w*h),found=[],partials=[],rejected={small:0,big:0,shape:0,border:0,edge:0,incoherent:0};
  const stack=[];
  /* Pièces qui se touchent (capture Mou 13h48 : 50+20+10c grandes collées
     sur bois) : le masque fusionne les voisines en une forme large rejetée
     par la circularité, il ne restait que la 50c. On coupe aux « cols » du
     profil colonnes/lignes : au contact de deux cercles, la matière
     s'effondre. Récursif, chaque morceau est jugé comme une pièce normale. */
  function splitPixels(pixels,minx,maxx,miny,maxy){
    const bw=maxx-minx+1,bh=maxy-miny+1,horiz=bw>=bh;
    const n=horiz?bw:bh,cross=horiz?bh:bw;
    if(n<cross*1.28||n>cross*4.4||n<28)return null;
    const profile=new Array(n).fill(0);
    for(const p of pixels){const x=p%w,y=(p/w)|0;profile[horiz?x-minx:y-miny]++;}
    const sm=profile.map((_,i)=>{let s2=0,c=0;
      for(let k=-3;k<=3;k++){const j=i+k;if(j>=0&&j<n){s2+=profile[j];c++;}}return s2/c;});
    let valley=-1,vv=Infinity;
    for(let i=Math.floor(n*0.20);i<=Math.ceil(n*0.80);i++)
      if(sm[i]<vv){vv=sm[i];valley=i;}
    if(valley<0)return null;
    const peakL=Math.max(...sm.slice(0,valley+1)),peakR=Math.max(...sm.slice(valley));
    if(peakL<cross*0.70||peakR<cross*0.70)return null;
    if(vv>Math.min(peakL,peakR)*0.68||vv>cross*0.82)return null;
    const cut=horiz?minx+valley:miny+valley,left=[],right=[];
    for(const p of pixels){const x=p%w,y=(p/w)|0;const c=horiz?x:y;
      if(c<cut)left.push(p);else if(c>cut)right.push(p);}
    if(left.length<pixels.length*0.16||right.length<pixels.length*0.16)return null;
    return [left,right];
  }
  function evaluate(pixels,perimKnown,depth){
    if(!pixels||!pixels.length)return;
    let minx=w,maxx=0,miny=h,maxy=0,sr=0,sg=0,sb=0,ns=0;
    for(const p of pixels){const x=p%w,y=(p/w)|0;
      if(x<minx)minx=x;if(x>maxx)maxx=x;if(y<miny)miny=y;if(y>maxy)maxy=y;
      if((p&3)===0){const i=p*4,r=data[i],g=data[i+1],b=data[i+2];
        if(!(r>242&&g>242&&b>242)){sr+=r;sg+=g;sb+=b;ns++;}}}
    const area=pixels.length,bw=maxx-minx+1,bh=maxy-miny+1;
    /* Diamètre = grand axe : téléphone incliné => pièce en ellipse, la
       hauteur est écrasée par la perspective, la largeur reste vraie. */
    const diam=Math.max(bw,bh),aspect=bw/Math.max(bh,1),fill=area/(bw*bh);
    if(diam<opts.minSize){rejected.small++;return;}
    const touchesEarly=minx<=1||miny<=1||maxx>=w-2||maxy>=h-2;
    if(depth<3&&!(touchesEarly&&Math.min(bw,bh)<diam*0.72)&&(aspect>1.30||aspect<0.77)&&fill>0.42){
      const parts=splitPixels(pixels,minx,maxx,miny,maxy);
      if(parts){for(const part of parts)evaluate(part,null,depth+1);return;}
    }
    if(diam>Math.min(w,h)*0.78){rejected.big++;return;}
    const perim=perimKnown||Math.PI*diam*1.18;
    const circularity=4*Math.PI*area/(perim*perim);
    const touches=minx<=1||miny<=1||maxx>=w-2||maxy>=h-2;
    /* v9 pièce coupée au bord du cadre (capture 15h16, pièce en haut non
       détectée) : segment de cercle plausible touchant le bord. On la
       signale en partielle NON comptée plutôt que l'ignorer en silence ou
       inventer sa valeur : l'utilisateur la remet dans le cadre. */
    if(touches&&(aspect<0.74||aspect>1.36||fill<0.62)){
      const rMean=ns?sr/ns:0,gMean=ns?sg/ns:0,bMean=ns?sb/ns:0;
      const metalish=(rMean-bMean)>18||classifyFamily(rMean,gMean,bMean)==='bi';
      if(fill>=0.50&&Math.min(bw,bh)>=diam*0.40&&diam<Math.min(w,h)*0.62&&metalish){
        const rr=diam/2;
        let pcx=(minx+maxx)/2,pcy=(miny+maxy)/2;
        if(miny<=1&&maxy<h-2)pcy=maxy-rr;
        else if(maxy>=h-2&&miny>1)pcy=miny+rr;
        if(minx<=1&&maxx<w-2)pcx=maxx-rr;
        else if(maxx>=w-2&&minx>1)pcx=minx+rr;
        const fpP=fingerprintDisc(data,w,h,pcx,pcy,rr,bg);
        partials.push({v:50,x:pcx/w,y:pcy/h,r:rr/w,diamPx:Math.round(diam),
          diamCorr:Math.round(diam),source:'camera',partial:true,
          family:familyFromFingerprint(fpP,[rMean,gMean,bMean]),
          confidence:0.3,matchedBy:'bord-du-cadre',fingerprint:fpP,
          score:fill*0.8,fill:Math.round(fill*100)/100,bw,bh});
      }else rejected.border++;
      return;
    }
    if(aspect<0.74||aspect>1.36||fill<0.54||circularity<0.50){rejected.shape++;return;}
    let cx=(minx+maxx)/2,cy=(miny+maxy)/2;
    const r=ns?sr/ns:128,g=ns?sg/ns:128,b=ns?sb/ns:128;
    /* v7 : recentrer sur le vrai bord avant de juger (ombre = bbox tronquée).
       Une pièce dorée/cuivre saturée n'est pas rejetée sur le seul contraste
       de bord : dans le noir, le bord est faible mais la teinte tranche. */
    const refined=refineCircle(data,w,h,cx,cy,diam/2,depth>0);
    cx=refined.cx;cy=refined.cy;
    /* v9 : le recentrage ne doit pas gonfler le diamètre au-delà de la bbox
       mesurée (1 € claire fusionnée au reflet bois : 165 px pour 153 réels). */
    refined.r=Math.min(refined.r,diam/2*1.12);
    const diamRef=Math.round(refined.r*2);
    const fpDisc=fingerprintDisc(data,w,h,cx,cy,refined.r,bg);
    const family=familyFromFingerprint(fpDisc,[r,g,b]);
    const edge=edgeContrast(data,w,h,cx,cy,refined.r);
    if(edge<18&&(r-b)<34){rejected.edge++;return;}
    const mm=diamRef/Math.max(opts.pxPerMm,0.1);
    const cand=DENOMS.filter(d=>d.family===family);
    const best=cand.reduce((a,d)=>Math.abs(d.d-mm)<Math.abs(a.d-mm)?d:a,cand[0]);
    const roundness=1-Math.abs(1-aspect);
    /* Correction perspective : une pièce en haut du cadre paraît plus
       petite qu'en bas si le téléphone est incliné (ellipse bh/bw<1). */
    const tiltK=bw>=bh?Math.min(0.9,Math.max(0,(1-bh/bw)*7)):0;
    const diamCorr=Math.round(diamRef*Math.min(1.18,Math.max(0.85,Math.exp(-tiltK*(cy/h-0.5)))));
    found.push({v:best.v,x:cx/w,y:cy/h,r:diamRef/2/w,diamCorr,
      source:'camera',family,mm:Math.round(mm*10)/10,diamPx:diamRef,
      score:roundness*fill*(depth?0.97:1),fill:Math.round(fill*100)/100,
      circularity:Math.round(circularity*100)/100,edge:Math.round(edge),bw,bh,
      split:depth>0,
      partial:(cx-refined.r<2||cy-refined.r<2||cx+refined.r>w-2||cy+refined.r>h-2),
      fingerprint:fpDisc||fingerprint(data,w,pixels,cx,cy,diamRef/2,bg)});
  }
  for(let start=0;start<w*h;start++){
    if(!mask[start]||seen[start])continue;
    let perim=0,pixels=[];
    stack.length=0;stack.push(start);seen[start]=1;
    while(stack.length){
      const p=stack.pop(),x=p%w,y=(p/w)|0;
      if(!x||!y||x===w-1||y===h-1||!mask[p-1]||!mask[p+1]||!mask[p-w]||!mask[p+w])perim++;
      if(pixels){pixels.push(p);if(pixels.length>260000)pixels=null;}
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=w||ny>=h)continue;
        const q=ny*w+nx;if(mask[q]&&!seen[q]){seen[q]=1;stack.push(q);}}
    }
    if(pixels)evaluate(pixels,perim,0);else rejected.big++;
  }
  found.sort((a,b)=>b.r-a.r);
  let coins=found.filter((c,i)=>!found.slice(0,i).some(o=>
    Math.hypot((o.x-c.x)*w,(o.y-c.y)*h)<Math.max(o.r,c.r)*w*0.65));
  /* Cohérence de taille : pièces euros 16,25 à 25,75 mm, ratio max 1,58.
     Tout ce qui fait moins de la moitié de la plus grande « pièce » est de
     la texture (bois, ombre, reflet), pas une pièce. */
  if(coins.length>1){
    const biggest=coins[0].diamPx;
    const kept=coins.filter(c=>c.diamPx>=biggest*0.48);
    rejected.incoherent+=coins.length-kept.length;coins=kept;
  }
  if(coins.length>14){rejected.incoherent+=coins.length-14;coins=coins.slice(0,14);}
  let partialCoins=partials.filter((c,i)=>!partials.slice(0,i).some(o=>
    Math.hypot((o.x-c.x)*w,(o.y-c.y)*h)<Math.max(o.r,c.r)*w*0.65))
    .filter(c=>!coins.some(o=>Math.hypot((o.x-c.x)*w,(o.y-c.y)*h)<Math.max(o.r,c.r)*w*0.65));
  if(coins.length&&partialCoins.length){
    const med=median(coins.map(c=>c.diamPx));
    partialCoins=partialCoins.filter(c=>c.diamPx>=med*0.45&&c.diamPx<=med*1.65);
  }
  return {coins,partialCoins:partialCoins.slice(0,4),rejected};
}
/* Sans calibration, l'échelle absolue (distance téléphone) est inconnue :
   une 20c proche fait la taille d'une 50c loin. Mais les tailles RELATIVES
   dans la scène sont fiables : 50/20/10c = 24,25/22,25/19,75 mm.
   On cherche l'affectation de valeurs (par famille) qui explique le mieux
   les diamètres mesurés, avec un faible a priori d'échelle (distance caisse
   ~20-30 cm) et de fréquence au rendu (50c > 20c > 10c, 5c >> 2c/1c).
   Photos Mou 22 déc. v4 : 50+20+10c comptées 50+50+50, 20c seule comptée
   50c, car l'échelle absolue supposée était fausse en portrait. */
const DENOM_PRIOR={gold:[0,0.003,0.006],bi:[0.004,0],copper:[0,0.02,0.04]};
function classifyRelative(coins,pxPerMmPrior){
  const groups={};
  for(const c of coins)if(c.matchedBy==='famille+taille')(groups[c.family]=groups[c.family]||[]).push(c);
  for(const [family,group] of Object.entries(groups)){
    const denoms=DENOMS.filter(d=>d.family===family);
    if(group.length>8)continue; // trop de combinaisons, garder l'absolu
    let best=null,secondScore=Infinity;
    const assign=new Array(group.length);
    (function rec(i){
      if(i===group.length){
        const logs=group.map((c,j)=>Math.log((c.diamCorr||c.diamPx)/denoms[assign[j]].d));
        const mean=logs.reduce((a,b)=>a+b,0)/logs.length;
        const residual=logs.reduce((s,l,j)=>{
          const dev=l-mean;
          /* Pièce recouverte par une voisine : diamètre mesuré = borne
             inférieure, ne pas la rétrograder 50c -> 10c (capture 15h16,
             50c du haut recouverte par les deux autres). */
          const wgt=(group[j].overlap&&dev<0)?0.22:1;
          return s+wgt*dev*dev;},0);
        const scale=Math.exp(mean);
        /* Pièce seule : aucun relatif, l'échelle supposée déciderait seule
           et se trompe (20c seule lue 10c sur photo Mou). On affaiblit
           l'échelle et on renforce la fréquence au rendu : sans calibration,
           une pièce dorée seule est devinée 50c, confiance basse affichée. */
        const single=group.length===1;
        /* v6 : a priori d'échelle affaibli dès 2 pièces — capture Mou
           13h48, pièces grandes (échelle réelle 5,9 px/mm, a priori 3,4) :
           l'a priori battait les ratios exacts 142/131/116 px et lisait
           50+50+20 au lieu de 50+20+10. Les ratios priment. */
        /* v7 : résidu doublé, a priori de fréquence quasi supprimé dès
           2 pièces. Capture 14h01 : 50+20+20c, diamètres tronqués proches,
           l'a priori « 50c fréquente » lisait 50+50. Les ratios décident,
           la fréquence ne départage que les égalités parfaites. */
        const score=residual*2
          +(single?0.12:0.015)*Math.pow(Math.log(scale/Math.max(pxPerMmPrior,0.1)),2)
          +assign.reduce((s,a)=>s+DENOM_PRIOR[family][a]*(single?3:0.15),0);
        if(!best||score<best.score){if(best)secondScore=Math.min(secondScore,best.score);
          best={score,assign:[...assign],scale,residual};}
        else secondScore=Math.min(secondScore,score);
        return;
      }
      for(let a=0;a<denoms.length;a++){assign[i]=a;rec(i+1);}
    })(0);
    /* Confiance = marge sur la 2e affectation. Marge faible (diamètres
       tronqués/flou) => confiance basse affichée ⚠️, jamais un 50c affirmé
       sur une 20c douteuse : l'utilisateur touche le cercle pour corriger. */
    const margin=secondScore-best.score;
    group.forEach((c,j)=>{
      c.v=denoms[best.assign[j]].v;c.matchedBy='tailles relatives';
      c.mm=Math.round((c.diamCorr||c.diamPx)/best.scale*10)/10;
      c.confidence=group.length===1?0.4
        :margin>0.01?0.65:margin>0.003?0.55:0.42;
    });
  }
  return coins;
}

/* v9 bimétalliques non calibrées : centre/anneau + taille croisée.
   Capture Mou 15h16 : centre argenté, anneau doré = sa 1 € ; l'inverse
   (centre doré, anneau argenté) penche 2 €. La taille relative aux autres
   pièces de la scène départage, confiance basse si les deux signaux se
   contredisent (pièce plus proche de l'objectif, lumière qui blanchit). */
function classifyBi(coins){
  const others=coins.filter(c=>c.family!=='bi'&&c.v&&DENOMS.some(d=>d.v===c.v));
  const scales=others.map(c=>(c.diamCorr||c.diamPx)/DENOMS.find(d=>d.v===c.v).d)
    .filter(s=>s>0.5&&s<30);
  const scale=scales.length>=2?median(scales):null;
  for(const c of coins){
    if(c.family!=='bi'||c.matchedBy==='calibration')continue;
    const fp=c.fingerprint||{};
    let vote100=0,vote200=0;
    if(fp.innerGold!=null&&fp.outerGold!=null){
      const diff=fp.outerGold-fp.innerGold; // >0 centre argenté/anneau doré
      if(diff>0.14)vote100+=2;else if(diff<-0.14)vote200+=2;
      else if(fp.innerGold<0.22)vote100+=1.6;else if(fp.innerGold<0.30)vote100+=0.7;
    }
    if(scale){
      const mm=(c.diamCorr||c.diamPx)/scale;
      const d100=Math.abs(Math.log(mm/23.25)),d200=Math.abs(Math.log(mm/25.75));
      if(d100<d200)vote100+=1;else vote200+=1;
      c.mm=Math.round(mm*10)/10;
    }
    if(!vote100&&!vote200)vote100+=0.5; // 1 € plus fréquente au rendu
    c.v=vote100>=vote200?100:200;
    c.matchedBy='bimétallique centre/anneau';
    c.confidence=(vote100&&vote200)?0.42:0.58;
    c.second=c.v===100?200:100;
  }
  return coins;
}
function detect(data,w,h,options){
  const opts=Object.assign({sensitivity:55,minSize:14,pxPerMm:2.45*(Math.max(w,h)/640)},options||{});
  /* Plancher relatif : une pièce de caisse cadrée normalement fait au moins
     ~7,2 % du petit côté de l'image. En dessous, c'est de la texture.
     Capture Mou : vraie pièce 158 px, faux positifs <= 38 px sur 505. */
  opts.minSize=Math.max(opts.minSize,Math.round(Math.min(w,h)*0.072));
  data=boxBlur(data,w,h,2);
  const bg=borderBackground(data,w,h);
  const hist=new Array(256).fill(0),lum=new Float32Array(w*h);
  for(let p=0;p<w*h;p++){const i=p*4;lum[p]=lumOf(data[i],data[i+1],data[i+2]);hist[Math.round(lum[p])]++;}
  const thrOtsu=otsu(hist,w*h);
  const distThr=Math.max(14,112-opts.sensitivity);
  const makers=[
    ['fond-bords',p=>{const i=p*4,dr=data[i]-bg[0],dg=data[i+1]-bg[1],db=data[i+2]-bg[2];
      return Math.sqrt(dr*dr+dg*dg+db*db)>distThr;}],
    ['fond-bords-sensible',p=>{const i=p*4,dr=data[i]-bg[0],dg=data[i+1]-bg[1],db=data[i+2]-bg[2];
      return Math.sqrt(dr*dr+dg*dg+db*db)>distThr*0.55;}],
    ['clair-sur-fonce',p=>lum[p]>thrOtsu+8],
    ['fonce-sur-clair',p=>lum[p]<thrOtsu-8],
    /* v7 capture Mou 14h01 : bois gris désaturé (r-b <= 9) sous sa caméra 2,
       pièces dorées même sombres saturées (r-b 47-63, g-b 34-41). La teinte
       métal sépare là où la luminosité échoue (ombre, flou). Cuivre inclus ;
       bimétalliques couvertes par les autres méthodes. */
    ['metal-dore-cuivre',p=>{const i=p*4,r=data[i],g=data[i+1],b=data[i+2];
      return (r-b)>22&&(g-b)>13&&r>g*0.86;}],
    ['metal-sensible',p=>{const i=p*4,r=data[i],g=data[i+1],b=data[i+2];
      return (r-b)>15&&(g-b)>9&&r>g*0.86&&(r-b)>r*0.14;}]
  ];
  let best=null;
  const trials=[],pool=[],partialPool=[];
  for(const [name,fn] of makers){
    let mask=new Uint8Array(w*h),count=0;
    for(let p=0;p<w*h;p++)if(fn(p)){mask[p]=1;count++;}
    const ratio=count/(w*h);
    if(ratio<0.001||ratio>0.72){trials.push({name,ratio:Math.round(ratio*1000)/1000,coins:0,skipped:'masque implausible'});continue;}
    mask=fillHoles(erode(dilate(dilate(erode(mask,w,h),w,h),w,h),w,h),w,h); // ouverture (veines fines) puis fermeture (reflets)
    const res=components(data,mask,w,h,opts,bg);
    /* Qualité MOYENNE, pas somme : sinon la méthode qui invente 35 pièces
       de bois bat celle qui en trouve 1 vraie (bug v3, capture Mou). */
    let score=res.coins.length
      ?res.coins.reduce((s,c)=>s+c.score,0)/res.coins.length
        +Math.min(res.coins.length,6)*0.05-Math.max(0,res.coins.length-8)*0.12-ratio*0.1
      :-1;
    if(res.coins.length>1){ // diamètres pièces euros : ratio max 25,75/16,25 = 1,58
      const ds=res.coins.map(c=>c.diamPx),ratioD=Math.max(...ds)/Math.max(Math.min(...ds),1);
      if(ratioD>1.85)score-=(ratioD-1.85)*0.8;
    }
    trials.push({name,ratio:Math.round(ratio*1000)/1000,coins:res.coins.length,
      score:Math.round(score*100)/100,rejected:res.rejected});
    if(res.coins.length&&(!best||score>best.score))best={coins:res.coins,mask,score,method:name,rejected:res.rejected,ratio};
    if(score>=0.55&&res.coins.length<=14)
      for(const c of res.coins)pool.push(Object.assign({},c,{method:name}));
    if(res.partialCoins)for(const c of res.partialCoins)partialPool.push(Object.assign({},c,{method:name}));
  }
  if(!best){
    const pc=partialPool.filter((c,i)=>!partialPool.slice(0,i).some(o=>
      Math.hypot((o.x-c.x)*w,(o.y-c.y)*h)<Math.max(o.r,c.r)*w*0.65)).slice(0,4);
    return {coins:[],partialCoins:pc,mask:new Uint8Array(w*h),debug:{bg,thrOtsu,distThr,trials,method:'aucune',minDiamPx:opts.minSize,partialCount:pc.length}};
  }
  /* v7 fusion des méthodes complémentaires (capture 14h01) : le masque
     métal voit la 20c sombre en bas à gauche mais tronque la 50c du haut
     dans l'ombre ; clair-sur-foncé voit la 50c entière mais perd la 20c
     sombre. On regroupe les candidats par centre, on garde le plus grand
     diamètre du groupe (le moins tronqué), borné pour écarter une forme
     fusionnée géante. */
  if(pool.length>best.coins.length){
    const med=median(best.coins.map(c=>c.diamPx));
    const clusters=[];
    for(const c of pool.sort((a,b)=>b.diamPx-a.diamPx)){
      if(c.diamPx>med*1.45)continue;
      const cl=clusters.find(k=>Math.hypot((k[0].x-c.x)*w,(k[0].y-c.y)*h)
        <Math.max(k[0].diamPx,c.diamPx)*0.55);
      if(cl)cl.push(c);else clusters.push([c]);
    }
    /* Famille/empreinte du candidat métal si présent : le candidat
       clair-sur-foncé voit la pièce entière mais sa couleur moyenne,
       tirée par l'ombre, la classe bimétallique (2 € sur une 20 c). */
    let merged=clusters.map(k=>{
      const coin=Object.assign({},k[0]);
      const metal=k.find(c=>c.method&&c.method.startsWith('metal'));
      if(metal){coin.family=metal.family;coin.fingerprint=metal.fingerprint;}
      /* v9 : si un candidat voit le centre argenté bimétallique, il prime
         sur le candidat métal qui ne voit que l'anneau doré (1 € lue 50 c). */
      const biCand=k.filter(c=>c.family==='bi')
        .sort((a,b)=>((b.fingerprint?.biScore)||0)-((a.fingerprint?.biScore)||0))[0];
      if(biCand){coin.family='bi';coin.fingerprint=biCand.fingerprint;}
      return coin;
    });
    if(merged.length>1){
      const big=Math.max(...merged.map(c=>c.diamPx));
      merged=merged.filter(c=>c.diamPx>=big*0.48);
    }
    if(merged.length>=best.coins.length&&merged.length<=best.coins.length+3
       &&merged.length<=14){
      best={coins:merged,mask:best.mask,score:best.score,
        method:best.method+'+fusion',rejected:best.rejected,ratio:best.ratio};
    }
  }
  for(const c of best.coins)c.overlap=best.coins.some(o=>o!==c&&
    Math.hypot((o.x-c.x)*w,(o.y-c.y)*h)<(o.r+c.r)*w*0.94);
  const cls=classifyCoins(best.coins,opts.calibration,opts.scaleKnown?opts.pxPerMm:null);
  classifyRelative(best.coins,opts.pxPerMm);
  classifyBi(best.coins);
  /* Partielles : dédoublonnées, hors pièces comptées, taille cohérente. */
  let partialCoins=partialPool.filter((c,i)=>!partialPool.slice(0,i).some(o=>
      Math.hypot((o.x-c.x)*w,(o.y-c.y)*h)<Math.max(o.r,c.r)*w*0.65))
    .filter(c=>!best.coins.some(o=>Math.hypot((o.x-c.x)*w,(o.y-c.y)*h)<Math.max(o.r,c.r)*w*0.65));
  if(best.coins.length&&partialCoins.length){
    const med=median(best.coins.map(c=>c.diamPx));
    partialCoins=partialCoins.filter(c=>c.diamPx>=med*0.45&&c.diamPx<=med*1.65);
  }
  partialCoins=partialCoins.slice(0,4);
  return {coins:best.coins,partialCoins,mask:best.mask,debug:{bg,thrOtsu,distThr,trials,partialCount:partialCoins.length,
    method:best.method,rejected:best.rejected,minDiamPx:opts.minSize,maskRatio:Math.round(best.ratio*1000)/1000,
    scaleUsed:cls.scaleUsed,calibratedCount:cls.calibratedCount}};
}
/* Calibration v9.2 : n'accepter qu'UNE pièce proche du centre, mais plus
   petite (>=10,5 % du petit côté). Capture Mou 15h52 : à distance nette
   20-25 cm la pièce ne remplit pas l'ancien cercle de 62 % ; rapprocher
   rend l'image floue. L'app zoome numériquement le centre avant analyse,
   donc une pièce nette plus petite donne une empreinte propre. */
function validateCalibrationCoin(coins,w,h){
  if(!coins||!coins.length)return {ok:false,reason:'aucune',message:'Aucune pièce vue. Fond uni, pièce seule au centre, bonne lumière, bon objectif.'};
  const sorted=[...coins].sort((a,b)=>b.diamPx-a.diamPx),coin=sorted[0];
  if(sorted[1]&&sorted[1].diamPx>=coin.diamPx*0.5)
    return {ok:false,reason:'multiple',coin,message:`${coins.length} formes vues : pose UNE seule pièce, enlève les autres.`};
  if(coin.diamPx<Math.min(w,h)*0.105)
    return {ok:false,reason:'trop-petite',coin,message:'Pièce vraiment trop petite : reste à 20–25 cm pour garder le net, centre-la dans le petit cercle. Ne rapproche pas si ça devient flou.'};
  if(Math.abs(coin.x-0.5)>0.22||Math.abs(coin.y-0.5)>0.22)
    return {ok:false,reason:'hors-centre',coin,message:'Pièce hors du centre : mets-la dans le petit cercle guide, au milieu, à 20–25 cm net.'};
  if(!coin.fingerprint)return {ok:false,reason:'empreinte',coin,message:'Empreinte impossible, réessaie.'};
  return {ok:true,coin};
}

/* v9.2 chercheur guidé calibrage : capture Mou 15h52, pièce bimétallique
   pâle sur bois gris + gros reflet, la segmentation ne la voit pas du tout.
   Mais l'utilisateur a dit la valeur et posé la pièce dans le petit cercle :
   on scanne centre (±12 % du petit côté) et rayon (diamètre 15-40 % du
   petit côté, distance nette 20-25 cm) en maximisant le contraste du bord
   réel + métal intérieur. Le reflet hors centre est hors zone de scan. */
function findGuideCoin(data,w,h){
  const bg=borderBackground(data,w,h),minSide=Math.min(w,h);
  const blurred=boxBlur(data,w,h,1);
  let best=null;
  for(let rf=0.075;rf<=0.201;rf+=0.0125){
    const radius=rf*minSide;
    for(let dy=-0.12;dy<=0.121;dy+=0.03)
    for(let dx=-0.12;dx<=0.121;dx+=0.03){
      const cx=w/2+dx*minSide,cy=h/2+dy*minSide;
      if(cx-radius<2||cy-radius<2||cx+radius>=w-2||cy+radius>=h-2)continue;
      const score=edgeContrast(blurred,w,h,cx,cy,radius)
        +Math.max(interiorGold(blurred,w,h,cx,cy,radius),0)*0.35
        -Math.hypot(dx,dy)*minSide*0.10-Math.abs(rf-0.155)*minSide*0.06;
      if(!best||score>best.score)best={cx,cy,radius,score};
    }
  }
  if(!best)return null;
  const fp=fingerprintDisc(data,w,h,best.cx,best.cy,best.radius,bg);
  if(!fp)return null;
  const mean=[0,1,2].map(i=>Math.round(
    (fp.innerRGB[i]+fp.outerRGB[i])/2));
  return {v:0,x:best.cx/w,y:best.cy/h,r:best.radius/w,
    diamPx:Math.round(best.radius*2),diamCorr:Math.round(best.radius*2),
    family:familyFromFingerprint(fp,mean),fingerprint:fp,
    source:'camera',confidence:Math.min(0.85,Math.max(0.35,best.score/70)),
    guideScore:Math.round(best.score*10)/10,matchedBy:'guide-calibrage'};
}
/* Zone réellement affichée d'une image/vidéo en object-fit:contain dans la
   scène. Capture Mou 13h48 : vidéo portrait 1440x1920 dans scène 4/3,
   bandes noires latérales, mais l'overlay dessinait sur toute la largeur :
   cercles décalés dans le noir, vraies pièces non cerclées. */
function containRect(stageW,stageH,srcW,srcH){
  const scale=Math.min(stageW/Math.max(srcW,1),stageH/Math.max(srcH,1));
  const w=srcW*scale,h=srcH*scale;
  return {x:(stageW-w)/2,y:(stageH-h)/2,w,h,scale};
}
const CALIB_MIN_RATIO=0.105,CALIB_GUIDE_RATIO=0.38;
const api={DENOMS,CALIB_MIN_RATIO,CALIB_GUIDE_RATIO,detect,classifyFamily,familyFromFingerprint,fingerprintDisc,classifyCoins,classifyRelative,classifyBi,fpDistance,validateCalibrationCoin,findGuideCoin,containRect};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
root.CoinDetect=api;
})(typeof window!=='undefined'?window:globalThis);
