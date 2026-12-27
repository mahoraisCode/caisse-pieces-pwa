/* Analyse hors du fil principal : les boutons restent réactifs en continu. */
importScripts('detection.js?v=11.1');
onmessage=e=>{const {id,buf,w,h,opt}=e.data;
  try{postMessage({id,r:CoinDetect.detect(new Uint8ClampedArray(buf),w,h,opt)});}
  catch(err){postMessage({id,error:err.message});}};
