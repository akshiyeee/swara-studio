//DSP-START
const NOTE=['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
const SWARA=['Sa','re','Re','ga','Ga','ma','Ma′','Pa','dha','Dha','ni','Ni'];
const pcOf=m=>((Math.round(m)%12)+12)%12;
const midiName=m=>NOTE[pcOf(m)]+(Math.floor(Math.round(m)/12)-1);
const clamp=(x,a=0,b=100)=>Math.max(a,Math.min(b,x));
const tick=()=>new Promise(r=>setTimeout(r,0));
const median=a=>{if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);const h=s.length>>1;return s.length%2?s[h]:(s[h-1]+s[h])/2};
const pct=(a,p)=>{if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.max(0,Math.round(p*(s.length-1))))]};
const mean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:0;
const std=a=>{const m=mean(a);return Math.sqrt(mean(a.map(v=>(v-m)**2)))};
function wmean(vals,w){let s=0,t=0;for(let i=0;i<vals.length;i++){s+=vals[i]*w[i];t+=w[i]}return t?s/t:0}
function linfit(y){const n=y.length;let sx=0,sy=0,sxy=0,sxx=0;for(let i=0;i<n;i++){sx+=i;sy+=y[i];sxy+=i*y[i];sxx+=i*i}const d=n*sxx-sx*sx||1;const b=(n*sxy-sx*sy)/d;return{b,a:(sy-b*sx)/n}}

const KMAJ=[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88];
const KMIN=[6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17];
function corr(a,b){const ma=mean(a),mb=mean(b);let n=0,da=0,db=0;for(let i=0;i<12;i++){n+=(a[i]-ma)*(b[i]-mb);da+=(a[i]-ma)**2;db+=(b[i]-mb)**2}return n/Math.sqrt(da*db||1)}
function findKey(hist){let best={r:-2};for(let k=0;k<12;k++){const rot=i=>hist[(i+k)%12];const h=[...Array(12)].map((_,i)=>rot(i));const a=corr(h,KMAJ),b=corr(h,KMIN);if(a>best.r)best={pc:k,mode:'major',r:a};if(b>best.r)best={pc:k,mode:'minor',r:b}}return best}
const keyName=k=>NOTE[k.pc]+(k.mode==='minor'?' minor':' major');

/* ---------- pitch tracking (YIN) ---------- */
async function trackPitch(x,sr,onProg){
  const hop=Math.round(sr*0.02),W=Math.round(sr*0.035);
  const tauMin=Math.max(2,Math.floor(sr/1100)),tauMax=Math.min(W-2,Math.ceil(sr/65));
  const n=Math.max(0,Math.floor((x.length-W-tauMax-2)/hop));
  const dbs=new Float32Array(n);
  for(let i=0;i<n;i++){const o=i*hop;let e=0;for(let j=0;j<W;j++){const v=x[o+j];e+=v*v}dbs[i]=10*Math.log10(e/W+1e-12)}
  const gate=Math.max(-60,pct(Array.from(dbs),0.95)-38);
  const F=new Array(n);const cm=new Float32Array(tauMax+2);
  for(let i=0;i<n;i++){
    const o=i*hop;let f0=0,clar=0;
    if(dbs[i]>gate){
      let run=0;cm[0]=1;
      for(let tau=1;tau<=tauMax+1;tau++){let s=0;for(let j=0;j<W;j++){const d=x[o+j]-x[o+j+tau];s+=d*d}run+=s;cm[tau]=run>0?s*tau/run:1}
      let t=-1;
      for(let tau=tauMin;tau<=tauMax;tau++){if(cm[tau]<0.15){while(tau+1<=tauMax&&cm[tau+1]<cm[tau])tau++;t=tau;break}}
      if(t<0){let mn=1e9;for(let tau=tauMin;tau<=tauMax;tau++)if(cm[tau]<mn){mn=cm[tau];t=tau}if(mn>0.3)t=-1}
      if(t>0){const a=cm[t-1],b=cm[t],c=cm[t+1];const den=a-2*b+c;const sh=den?Math.max(-1,Math.min(1,(a-c)/(2*den))):0;f0=sr/(t+sh);clar=1-b}
    }
    F[i]={t:(o+W/2)/sr,f0,clar,db:dbs[i]};
    if(i%250===0){onProg&&onProg(i/n);await tick()}
  }
  return {F,hop:hop/sr,gate};
}

/* ---------- vocal analysis ---------- */
function analyseVocal(T,opts={}){
  const {F,hop}=T;const strict=!!opts.strict;
  F.forEach(f=>{f.m=f.f0>0?69+12*Math.log2(f.f0/440):null;f.note=-1});
  // octave-error repair against local median
  const raw=F.map(f=>f.m);
  for(let i=0;i<F.length;i++){if(raw[i]==null)continue;const w=[];for(let k=Math.max(0,i-6);k<=Math.min(F.length-1,i+6);k++)if(raw[k]!=null)w.push(raw[k]);const md=median(w);const d=raw[i]-md;if(Math.abs(d)>8)F[i].m=raw[i]-12*Math.round(d/12)}
  // 3-point median smoothing
  const sm=F.map(f=>f.m);for(let i=1;i<F.length-1;i++){if(sm[i-1]!=null&&sm[i]!=null&&sm[i+1]!=null)F[i].m=median([sm[i-1],sm[i],sm[i+1]])}
  const voiced=F.filter(f=>f.m!=null);
  if(voiced.length<20)throw new Error('No clear singing voice found in this file. Try a recording where the voice is louder than the music.');
  // reference tuning (singers rarely sit on A440)
  let sx=0,sy=0;voiced.forEach(f=>{const a=2*Math.PI*(f.m-Math.round(f.m));sx+=Math.cos(a)*f.clar;sy+=Math.sin(a)*f.clar});
  const offset=Math.atan2(sy,sx)/(2*Math.PI);
  // note segmentation: held notes vs transitions
  const minDur=strict?0.12:0.16;const notes=[];let cur=null;
  const close=()=>{if(cur){cur.idx.push(...cur.pend);cur.pend=[];if(cur.idx.length*hop>=minDur)notes.push(cur)}cur=null};
  for(let i=0;i<F.length;i++){
    const f=F[i];if(f.m==null){close();continue}
    if(cur){const ref=median(cur.idx.slice(-10).map(k=>F[k].m));const d=f.m-ref;
      if(Math.abs(d)>1.1){close()}else if(Math.abs(d)>0.6){cur.pend.push(i);if(cur.pend.length>=4&&cur.pend.every(k=>Math.sign(F[k].m-ref)===Math.sign(d))){const keep=cur.pend;cur.pend=[];close();cur={idx:keep,pend:[]};continue}continue}
      else if(cur.pend.length){cur.idx.push(...cur.pend);cur.pend=[]}}
    if(!cur)cur={idx:[],pend:[]};cur.idx.push(i);
  }
  close();
  notes.forEach((n,ni)=>{
    const ms=n.idx.map(k=>F[k].m);const L=ms.length;
    n.t0=F[n.idx[0]].t;n.t1=F[n.idx[L-1]].t+hop;n.dur=n.t1-n.t0;
    const mid=ms.slice(Math.floor(L*0.2),Math.max(Math.floor(L*0.2)+1,Math.ceil(L*0.8)));
    n.center=mean(mid);n.target=Math.round(n.center-offset)+offset;n.err=(n.center-n.target)*100;
    n.clar=mean(n.idx.map(k=>F[k].clar));n.db=mean(n.idx.map(k=>F[k].db));
    // jitter around a short moving average
    const ma=ms.map((_,i)=>mean(ms.slice(Math.max(0,i-2),i+3)));
    const jr=ms.map((v,i)=>v-ma[i]).slice(Math.floor(L*0.15),Math.max(Math.floor(L*0.15)+2,Math.ceil(L*0.85)));n.jitter=std(jr)*100;
    // vibrato on longer notes
    n.vib=null;
    if(n.dur>=0.5){const fit=linfit(ms);const det=ms.map((v,i)=>v-(fit.a+fit.b*i));const cross=[];for(let i=1;i<det.length;i++)if((det[i-1]<0)!==(det[i]<0))cross.push(i);
      const ivs=[];for(let i=1;i<cross.length;i++)ivs.push(cross[i]-cross[i-1]);const rate=ivs.length?1/(2*median(ivs)*hop):0;const ext=Math.sqrt(2)*std(det)*100;
      if(rate>=3.8&&rate<=8.5&&ext>=18&&ext<=180&&cross.length>=4){const iv=[];for(let i=1;i<cross.length;i++)iv.push(cross[i]-cross[i-1]);n.vib={rate,ext,cv:std(iv)/(mean(iv)||1)}}}
    // sustain drift and droop
    n.drift=null;n.droop=0;
    if(n.dur>=0.6){const core=n.vib?ms.map((_,i)=>mean(ms.slice(Math.max(0,i-4),i+5))):ms;const fit=linfit(core);n.drift=fit.b*(L-1)*100;
      const endS=core.slice(Math.floor(L*0.8));const midS=core.slice(Math.floor(L*0.3),Math.floor(L*0.7));n.droop=(mean(endS)-mean(midS))*100}
    n.idx.forEach(k=>F[k].note=ni);
  });
  if(!notes.length)throw new Error('We heard sound but no held notes. Try a recording with clearer sustained singing.');
  // key and tonic
  const hist=new Array(12).fill(0);notes.forEach(n=>hist[pcOf(n.target-offset)]+=n.dur);
  const key=findKey(hist);const tonic=opts.tonic!=null?opts.tonic:key.pc;
  // phrases (voiced runs, gaps >= 0.25s split)
  const phrases=[];let p=null,lastV=-1;
  for(let i=0;i<F.length;i++){if(F[i].m==null)continue;if(p&&(F[i].t-F[lastV].t)>0.25){p.t1=F[lastV].t+hop;phrases.push(p);p=null}if(!p)p={t0:F[i].t,i0:i};p.i1=i;lastV=i}
  if(p){p.t1=F[lastV].t+hop;phrases.push(p)}
  phrases.forEach((ph,pi)=>{ph.dur=ph.t1-ph.t0;ph.gapBefore=pi?ph.t0-phrases[pi-1].t1:null;
    const pn=notes.filter(n=>n.t0>=ph.t0-0.01&&n.t1<=ph.t1+0.05);ph.notes=pn;
    const dbsP=[];for(let i=ph.i0;i<=ph.i1;i++)if(F[i].m!=null)dbsP.push(F[i].db);
    const tail=[];for(let i=ph.i1;i>=ph.i0&&F[i].t>ph.t1-0.35;i--)if(F[i].m!=null)tail.push(F[i].db);
    ph.tailDrop=median(dbsP)-mean(tail);const last=pn[pn.length-1];
    ph.weakEnd=!!last&&((last.droop<-18&&ph.tailDrop>4)||last.droop<-30||(last.clar<0.72&&ph.tailDrop>8));
    ph.long=ph.dur>(strict?10:12);ph.suggest=null;
    if(ph.long&&pn.length>2){let best=null;const mid=(ph.t0+ph.t1)/2;for(let k=1;k<pn.length;k++){const t=pn[k].t0;if(best==null||Math.abs(t-mid)<Math.abs(best-mid))best=t}ph.suggest=best}
  });
  // range
  const centers=notes.map(n=>n.center),w=notes.map(n=>n.dur);
  const expanded=[];notes.forEach(n=>{for(let k=0;k<Math.max(1,Math.round(n.dur/0.05));k++)expanded.push(n.center)});
  const range={min:Math.min(...centers),max:Math.max(...centers),low:pct(expanded,0.05),high:pct(expanded,0.95),cLow:pct(expanded,0.15),cHigh:pct(expanded,0.85)};
  // strain: high notes that lose steadiness or clarity
  const medJ=median(notes.map(n=>n.jitter)),medC=median(notes.map(n=>n.clar));
  notes.forEach(n=>{n.strained=n.center>=range.cHigh&&(n.jitter>medJ*1.6+3||n.clar<medC-0.07)});
  const strained=notes.filter(n=>n.strained);
  // scores
  const tol=strict?6:10;
  const absErr=notes.map(n=>Math.abs(n.err));const mae=wmean(absErr,w);const bias=wmean(notes.map(n=>n.err),w);
  const pitch=clamp(100-Math.max(0,mae-tol)*2.3);
  const stabN=notes.map(n=>n.vib?clamp(100-Math.max(0,n.vib.cv-0.12)*120):clamp(100-Math.max(0,n.jitter-(strict?4:6))*4.5));
  const stability=wmean(stabN,w);
  const longN=notes.filter(n=>n.drift!=null);
  const sustain=longN.length?wmean(longN.map(n=>clamp(100-Math.max(0,Math.abs(n.drift)-(strict?8:12))*1.3-Math.max(0,-n.droop-15)*1.1)),longN.map(n=>n.dur)):null;
  const vibN=notes.filter(n=>n.vib);
  const vibrato=vibN.length?wmean(vibN.map(n=>{const v=n.vib;return clamp(100-Math.max(0,Math.abs(v.rate-5.8)-0.9)*22-(v.ext<25?(25-v.ext)*1.5:v.ext>115?(v.ext-115)*0.8:0)-Math.max(0,v.cv-0.12)*70)}),vibN.map(n=>n.dur)):null;
  const clarAll=mean(voiced.map(f=>f.clar));
  const tone=clamp(50+(clarAll-0.75)*250);
  const weak=phrases.filter(p=>p.weakEnd).length,longC=phrases.filter(p=>p.long).length;
  const breath=clamp(100-(phrases.length?weak/phrases.length:0)*55-longC*8);
  const scores={pitch,stability,sustain,vibrato,tone,breath};
  const W8={pitch:.35,stability:.15,sustain:.12,tone:.14,breath:.12,vibrato:.12};
  let s=0,t=0;for(const k in W8)if(scores[k]!=null){s+=scores[k]*W8[k];t+=W8[k]}
  const overall=Math.round(s/t);
  // room check
  const allDb=F.map(f=>f.db);const noise=pct(allDb,0.1),sig=pct(allDb,0.9);
  const worst=[...notes].filter(n=>Math.abs(n.err)>(strict?15:20)).sort((a,b)=>Math.abs(b.err)*b.dur-Math.abs(a.err)*a.dur).slice(0,4);
  const lastOf=new Set(phrases.filter(p=>p.weakEnd&&p.notes.length).map(p=>p.notes[p.notes.length-1]));
  worst.forEach(n=>{n.cause=n.strained||n.center>=range.cHigh+0.5?'strain':(lastOf.has(n)||n.droop<-20)?'breath':Math.abs(n.err)>40?'ear':'placement'});
  const longest=Math.max(...notes.map(n=>n.dur));
  return {F,hop,dur:F.length?F[F.length-1].t+hop:0,offset,key,tonic,notes,phrases,range,strained,scores,overall,mae,bias,clarAll,
    vibInfo:vibN.length?{rate:wmean(vibN.map(n=>n.vib.rate),vibN.map(n=>n.dur)),ext:wmean(vibN.map(n=>n.vib.ext),vibN.map(n=>n.dur)),count:vibN.length}:null,
    room:{snr:sig-noise,noise},worst,longest,strict};
}

/* ---------- FFT ---------- */
function fft(re,im){const n=re.length;for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t}}
  for(let len=2;len<=n;len<<=1){const ang=-2*Math.PI/len,wr=Math.cos(ang),wi=Math.sin(ang),h=len>>1;for(let i=0;i<n;i+=len){let cr=1,ci=0;for(let j=0;j<h;j++){const a=i+j,b=a+h;const xr=re[b]*cr-im[b]*ci,xi=re[b]*ci+im[b]*cr;re[b]=re[a]-xr;im[b]=im[a]-xi;re[a]+=xr;im[a]+=xi;const t=cr*wr-ci*wi;ci=cr*wi+ci*wr;cr=t}}}}
function stft(x,N,hop,cb){const win=new Float64Array(N);for(let i=0;i<N;i++)win[i]=0.5-0.5*Math.cos(2*Math.PI*i/N);const re=new Float64Array(N),im=new Float64Array(N),mag=new Float64Array(N/2);const n=Math.max(0,Math.floor((x.length-N)/hop)+1);
  return {n,run:async(onProg)=>{for(let f=0;f<n;f++){const o=f*hop;for(let i=0;i<N;i++){re[i]=x[o+i]*win[i];im[i]=0}fft(re,im);for(let k=0;k<N/2;k++)mag[k]=Math.hypot(re[k],im[k]);cb(f,mag,(o+N/2));if(f%120===0){onProg&&onProg(f/n);await tick()}}}}}

/* ---------- chords, tempo, key ---------- */
const QUAL=[{s:'',iv:[0,4,7],w:[1,.9,.8],pen:0},{s:'m',iv:[0,3,7],w:[1,.9,.8],pen:0},{s:'7',iv:[0,4,7,10],w:[1,.85,.75,.6],pen:.035},{s:'m7',iv:[0,3,7,10],w:[1,.85,.75,.6],pen:.035}];
const TPL=[];for(let r=0;r<12;r++)QUAL.forEach((q,qi)=>{const v=new Array(12).fill(0);q.iv.forEach((iv,k)=>v[(r+iv)%12]=q.w[k]);const nn=Math.hypot(...v);TPL.push({root:r,q:qi,v:v.map(a=>a/nn),pen:q.pen})});
const chordLabel=(root,q)=>NOTE[(root%12+12)%12]+QUAL[q].s;

async function analyseSong(x,sr,onProg){
  // 1) onset envelope for tempo
  const env=[];const N1=1024,H1=256;let prev=null;
  const s1=stft(x,N1,H1,(f,mag)=>{const kmax=Math.min(mag.length,Math.floor(4000*N1/sr));const cur=new Float64Array(kmax);let fl=0;for(let k=1;k<kmax;k++){cur[k]=Math.log(1+100*mag[k]);if(prev)fl+=Math.max(0,cur[k]-prev[k])}prev=cur;env.push(fl)});
  await s1.run(p=>onProg&&onProg(p*0.35));
  const fps=sr/H1;const E=env.map((v,i)=>{const a=Math.max(0,i-Math.round(fps*0.5)),b=Math.min(env.length,i+Math.round(fps*0.5));let s=0;for(let k=a;k<b;k++)s+=env[k];return Math.max(0,v-s/(b-a))});
  const maxLag=Math.ceil(fps*60/55);const ac=new Float64Array(maxLag+2);for(let l=1;l<=maxLag+1;l++){let s=0;for(let i=0;i+l<E.length;i++)s+=E[i]*E[i+l];ac[l]=s}
  let bpm=100,bs=-1;for(let b=60;b<=190;b+=0.5){const lag=60*fps/b;const l0=Math.floor(lag),fr=lag-l0;if(l0+1>maxLag+1)continue;let v=ac[l0]*(1-fr)+ac[l0+1]*fr;
    const l2=lag*2,m0=Math.floor(l2);if(m0+1<=maxLag+1)v+=0.5*(ac[m0]*(1-(l2-m0))+ac[m0+1]*(l2-m0));const pr=Math.exp(-0.5*(Math.log2(b/110)/0.85)**2);if(v*pr>bs){bs=v*pr;bpm=b}}
  const P=60*fps/bpm;let ph=0,phs=-1;for(let o=0;o<P;o+=0.5){let s=0;for(let t=o;t<E.length;t+=P)s+=E[Math.round(t)]||0;if(s>phs){phs=s;ph=o}}
  const dur=x.length/sr;const beats=[];for(let t=ph;t/fps<dur;t+=P)beats.push(t/fps);
  if(!beats.length||beats[0]>0.05)beats.unshift(0);beats.push(dur);
  // 2) chroma
  const N2=4096,H2=1024;const chroma=[],bass=[],ctime=[],cen=[];let tunS=0,tunC=0;
  const kLo=Math.ceil(55*N2/sr),kHi=Math.floor(2100*N2/sr),kB=Math.floor(220*N2/sr);
  const bin2m=new Float64Array(kHi+1);for(let k=1;k<=kHi;k++)bin2m[k]=69+12*Math.log2(k*sr/N2/440);
  const s2=stft(x,N2,H2,(f,mag,c)=>{const ch=new Float64Array(12),bs=new Float64Array(12);let e=0;
    for(let k=kLo;k<=kHi;k++){const m=mag[k];e+=m*m;if(m>mag[k-1]&&m>mag[k+1]&&k>kLo){const fr=bin2m[k]-Math.round(bin2m[k]);tunS+=Math.sin(2*Math.PI*fr)*m;tunC+=Math.cos(2*Math.PI*fr)*m}}
    chroma.push({mag:Float64Array.from(mag.subarray(0,kHi+2))});ctime.push(c/sr);cen.push(e)});
  await s2.run(p=>onProg&&onProg(0.35+p*0.5));
  const tuning=Math.atan2(tunS,tunC)/(2*Math.PI);
  for(let f=0;f<chroma.length;f++){const mag=chroma[f].mag;const ch=new Float64Array(12),bs=new Float64Array(12);
    for(let k=kLo;k<=kHi;k++){const m=Math.sqrt(mag[k]);const p=pcOf(bin2m[k]-tuning);ch[p]+=m;if(k<=kB)bs[p]+=m}
    chroma[f]=ch;bass.push(bs)}
  // 3) beat-synchronous chroma
  const B=beats.length-1;const bc=[],bb=[],be=[];let fi=0;
  for(let b=0;b<B;b++){const c=new Float64Array(12),s=new Float64Array(12);let e=0,cnt=0;while(fi<ctime.length&&ctime[fi]<beats[b])fi++;let j=fi;while(j<ctime.length&&ctime[j]<beats[b+1]){for(let p=0;p<12;p++){c[p]+=chroma[j][p];s[p]+=bass[j][p]}e+=cen[j];cnt++;j++}
    if(!cnt&&ctime.length){const k=Math.min(ctime.length-1,fi);for(let p=0;p<12;p++){c[p]=chroma[k][p];s[p]=bass[k][p]}e=cen[k];cnt=1}
    const nc=Math.hypot(...c)||1,ns=Math.max(...s)||1;bc.push(Array.from(c,v=>v/nc));bb.push(Array.from(s,v=>v/ns));be.push(e/(cnt||1))}
  const medE=median(be)||1;
  // 4) Viterbi over beats
  const S=TPL.length+1,SW=0.22;let score=new Float64Array(S),bp=[];
  const emis=b=>{const out=new Float64Array(S);for(let s=0;s<TPL.length;s++){const t=TPL[s];let d=0;for(let p=0;p<12;p++)d+=bc[b][p]*t.v[p];out[s]=d-t.pen+0.12*bb[b][t.root]}out[S-1]=be[b]<medE*0.06?1.2:0.25;return out};
  for(let b=0;b<B;b++){const em=emis(b);const ns=new Float64Array(S),bk=new Int16Array(S);let mx=-1e9,ai=0;for(let s=0;s<S;s++)if(score[s]>mx){mx=score[s];ai=s}
    for(let s=0;s<S;s++){if(b===0||score[s]>=mx-SW){ns[s]=score[s]+em[s];bk[s]=s}else{ns[s]=mx-SW+em[s];bk[s]=ai}}score=ns;bp.push(bk)}
  const path=new Array(B);let best=0;for(let s=1;s<S;s++)if(score[s]>score[best])best=s;for(let b=B-1;b>=0;b--){path[b]=best;best=bp[b][best]}
  const beatChord=path.map(s=>s===S-1?null:{root:TPL[s].root,q:TPL[s].q});
  // segments
  const segs=[];for(let b=0;b<B;b++){const c=beatChord[b];const key=c?c.root+'_'+c.q:'N';const last=segs[segs.length-1];if(last&&last.key===key){last.t1=beats[b+1];last.b1=b}else segs.push({key,c,t0:beats[b],t1:beats[b+1],b0:b,b1:b})}
  // key
  const kh=new Array(12).fill(0);bc.forEach((c,b)=>c.forEach((v,p)=>kh[p]+=v*(beats[b+1]-beats[b])));
  const key=findKey(kh);
  // downbeat: choose offset where chord changes land on bar starts
  let off=0,ob=-1;for(let o=0;o<4;o++){let c=0;for(let b=1;b<B;b++){const a=beatChord[b-1],d=beatChord[b];const ch=(a?a.root+'_'+a.q:'N')!==(d?d.root+'_'+d.q:'N');if(ch&&(b-o)%4===0)c++}if(c>ob){ob=c;off=o}}
  onProg&&onProg(1);
  return {bpm,beats,beatChord,segs,key,tuning,downbeat:off,dur};
}

/* ---------- guitar, capo ---------- */
const OPEN={'C':[-1,3,2,0,1,0],'A':[-1,0,2,2,2,0],'G':[3,2,0,0,0,3],'E':[0,2,2,1,0,0],'D':[-1,-1,0,2,3,2],'Am':[-1,0,2,2,1,0],'Em':[0,2,2,0,0,0],'Dm':[-1,-1,0,2,3,1],'A7':[-1,0,2,0,2,0],'E7':[0,2,0,1,0,0],'D7':[-1,-1,0,2,1,2],'G7':[3,2,0,0,0,1],'C7':[-1,3,2,3,1,0],'B7':[-1,2,1,2,0,2],'Am7':[-1,0,2,0,1,0],'Em7':[0,2,0,0,0,0],'Dm7':[-1,-1,0,2,1,1]};
const PLAIN=['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'].map(n=>n.replace('♯','#'));
function guitarShape(root,q){const nm=PLAIN[root]+QUAL[q].s;if(OPEN[nm])return{frets:OPEN[nm],open:true};
  const fe=(root-4+12)%12||12,fa=(root-9+12)%12||12;
  const E=[[0,2,2,1,0,0],[0,2,2,0,0,0],[0,2,0,1,0,0],[0,2,0,0,0,0]][q],A=[[-1,0,2,2,2,0],[-1,0,2,2,1,0],[-1,0,2,0,2,0],[-1,0,2,0,1,0]][q];
  const useE=fe<=fa;const f=useE?fe:fa;const base=useE?E:A;return{frets:base.map(v=>v<0?-1:v+f),barre:f,open:false}}
const EASY=new Set(Object.keys(OPEN));
function bestCapo(segs){const tot={};segs.forEach(s=>{if(!s.c)return;const k=s.c.root+'_'+s.c.q;tot[k]=(tot[k]||0)+(s.t1-s.t0)});
  let best={c:0,score:-1};for(let c=0;c<=7;c++){let e=0,a=0;for(const k in tot){const [r,q]=k.split('_').map(Number);const nm=PLAIN[(r-c+12)%12]+QUAL[q].s;a+=tot[k];if(EASY.has(nm))e+=tot[k]}const sc=a?e/a-c*0.015:0;if(sc>best.score+1e-9)best={c,score:sc,frac:a?e/a:0}}return best}

/* ---------- demo synthesis ---------- */
function synthVocal(sr){
  const phr=[[[62,.9],[64,.5],[66,.8],[67,1.1],[69,1.6]],[[71,.55],[69,.5],[67,.75,-28],[66,1.5,0,1]],[[64,.6],[66,.6],[64,.5],[62,2.2]]];
  const gaps=[.4,.5,.4];const segs=[];let t=.4;
  phr.forEach((p,pi)=>{p.forEach(([m,d,det=0,droop=0],ni)=>{segs.push({t0:t,t1:t+d,m:m+det/100,droop,first:ni===0,pi,last:ni===p.length-1});t+=d});t+=gaps[pi]});
  const N=Math.ceil((t+.3)*sr);const out=new Float32Array(N);let ph=0,si=0;let seed=7;const rnd=()=>{seed=(seed*16807)%2147483647;return seed/2147483647-.5};
  const pStart=[],pEnd=[];segs.forEach(s=>{if(s.first)pStart[s.pi]=s.t0;if(s.last)pEnd[s.pi]=s.t1});
  for(let i=0;i<N;i++){const tt=i/sr;while(si<segs.length-1&&tt>=segs[si].t1)si++;const s=segs[si];
    const pi=s.pi;if(tt<pStart[pi]||tt>pEnd[pi]){out[i]=rnd()*0.002;continue}
    let m=s.m;const prevS=si>0&&segs[si-1].pi===pi?segs[si-1]:null;const into=tt-s.t0;
    if(prevS&&into<0.08)m=prevS.m+(s.m-prevS.m)*(0.5-0.5*Math.cos(Math.PI*into/0.08));
    if(s.first&&into<0.12)m-=0.6*(1-into/0.12);
    const d=s.t1-s.t0;if(d>=1&&into>0.3)m+=Math.min(1,(into-0.3)/0.3)*0.42*Math.sin(2*Math.PI*5.6*(into-0.3));
    if(s.droop&&into>d*0.65)m-=0.4*(into-d*0.65)/(d*0.35);
    const f=440*Math.pow(2,(m-69)/12);ph+=2*Math.PI*f/sr;
    let a=Math.min(1,(tt-pStart[pi])/0.05)*Math.min(1,(pEnd[pi]-tt)/0.08);if(pi===1&&tt>pEnd[pi]-0.9)a*=0.45+0.55*(pEnd[pi]-tt)/0.9;
    out[i]=a*0.32*(Math.sin(ph)+0.55*Math.sin(2*ph)+0.35*Math.sin(3*ph)+0.18*Math.sin(4*ph)+0.1*Math.sin(5*ph))/2.2+rnd()*0.004*a}
  return out}
function synthSong(sr){
  const bpm=96,bt=60/bpm;const prog=[[43,[55,59,62],[74,71,74,79]],[38,[54,57,62],[74,69,66,69]],[40,[52,55,59],[71,67,71,76]],[36,[52,55,60],[72,67,64,67]]];
  const bars=8,N=Math.ceil((bars*4*bt+1)*sr);const L=new Float32Array(N),R=new Float32Array(N);const pans=[-.75,.7,-.2];
  for(let b=0;b<bars;b++){const [bass,tri,mel]=prog[b%4];for(let k=0;k<4;k++){const t0=(b*4+k)*bt;const i0=Math.floor(t0*sr),i1=Math.min(N,Math.floor((t0+bt)*sr));
    for(let i=i0;i<i1;i++){const t=(i-i0)/sr;const dec=Math.exp(-t*3.2);let l=0,r=0;
      tri.forEach((m,j)=>{const f=440*Math.pow(2,(m-69)/12);const v=dec*0.09*(Math.sin(2*Math.PI*f*t)+0.4*Math.sin(4*Math.PI*f*t)+0.15*Math.sin(6*Math.PI*f*t));const p=pans[j];l+=v*(1-p)/2*1.6;r+=v*(1+p)/2*1.6});
      const fb=440*Math.pow(2,(bass-69)/12);const bv=Math.exp(-t*2.5)*0.16*(Math.sin(2*Math.PI*fb*t)+0.3*Math.sin(4*Math.PI*fb*t));
      const kick=(k%2===0)?Math.exp(-t*28)*0.35*Math.sin(2*Math.PI*(50+60*Math.exp(-t*40))*t):0;
      const fm=440*Math.pow(2,(mel[k]-69+0.12*Math.sin(2*Math.PI*5.5*t)*Math.min(1,t*3))/12);const mv=Math.min(1,t/0.03)*Math.min(1,(bt-t)/0.05)*0.11*(Math.sin(2*Math.PI*fm*t)+0.4*Math.sin(4*Math.PI*fm*t));
      L[i]+=l+bv+kick+mv;R[i]+=r+bv+kick+mv}}}
  return [L,R]}
//DSP-END

/* ================= UI ================= */
const $=s=>document.querySelector(s);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=t=>{if(!isFinite(t))t=0;const m=Math.floor(t/60),s=Math.floor(t%60);return m+':'+String(s).padStart(2,'0')};
const css=k=>getComputedStyle(document.documentElement).getPropertyValue(k).trim();
async function useCap(n){try{return window.claude&&window.claude.use?await window.claude.use(n):null}catch(e){return null}}
const caps={sample:useCap('sample'),downloads:useCap('downloads')};

/* tabs with bookmarkable hash */
function showTab(name){const sing=name!=='instrumental';$('#singing').hidden=!sing;$('#instrumental').hidden=sing;$('#tabSinging').setAttribute('aria-selected',sing);$('#tabInstr').setAttribute('aria-selected',!sing);
  if(!sing&&!S.songStarted){S.songStarted=true;loadDemoSong()}if(sing)requestAnimationFrame(drawPitch)}
$('#tabSinging').onclick=()=>{showTab('singing');try{history.replaceState(null,'','#singing')}catch(e){}};
$('#tabInstr').onclick=()=>{showTab('instrumental');try{history.replaceState(null,'','#instrumental')}catch(e){}};

const S={A:null,B:null,song:null,history:[],demoV:true,demoI:true,tr:0,capo:0,diag:'guitar',lyrics:[],ltimes:[],syncing:false,kara:null,songBuf:null,songFile:null,vFile:null,locked:false,songStarted:false};

/* audio helpers */
async function decodeFile(file){const ab=await file.arrayBuffer();const oc=new OfflineAudioContext(1,1,44100);return await oc.decodeAudioData(ab)}
async function toMono(buf,sr,maxSec=480){const len=Math.ceil(Math.min(buf.duration,maxSec)*sr);const oc=new OfflineAudioContext(1,len,sr);const s=oc.createBufferSource();s.buffer=buf;s.connect(oc.destination);s.start();return (await oc.startRendering()).getChannelData(0)}
function makeBuffer(chs,sr){const b=new AudioBuffer({length:chs[0].length,numberOfChannels:chs.length,sampleRate:sr});chs.forEach((c,i)=>b.copyToChannel(c,i));return b}
function wavBlob(ab){const ch=ab.numberOfChannels,len=ab.length,sr=ab.sampleRate;const buf=new ArrayBuffer(44+len*ch*2);const v=new DataView(buf);const w=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i))};
  w(0,'RIFF');v.setUint32(4,36+len*ch*2,true);w(8,'WAVE');w(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,ch,true);v.setUint32(24,sr,true);v.setUint32(28,sr*ch*2,true);v.setUint16(32,ch*2,true);v.setUint16(34,16,true);w(36,'data');v.setUint32(40,len*ch*2,true);
  const data=[...Array(ch)].map((_,i)=>ab.getChannelData(i));let o=44;for(let i=0;i<len;i++)for(let c=0;c<ch;c++){const s=Math.max(-1,Math.min(1,data[c][i]));v.setInt16(o,s<0?s*0x8000:s*0x7fff,true);o+=2}return new Blob([buf],{type:'audio/wav'})}
let actx=null;function ctx(){if(!actx)actx=new (window.AudioContext||window.webkitAudioContext)();if(actx.state==='suspended')actx.resume();return actx}
function tone(m,t0,d,gain=0.18){const c=ctx(),o=c.createOscillator(),g=c.createGain();const real=new Float32Array([0,1,.45,.25,.12,.06]);o.setPeriodicWave(c.createPeriodicWave(real,new Float32Array(real.length)));o.frequency.value=440*Math.pow(2,(m-69)/12);
  g.gain.setValueAtTime(0,t0);g.gain.linearRampToValueAtTime(gain,t0+0.04);g.gain.setValueAtTime(gain,t0+Math.max(0.05,d-0.08));g.gain.linearRampToValueAtTime(0,t0+d);o.connect(g).connect(c.destination);o.start(t0);o.stop(t0+d+0.05)}
function pluck(m){const c=ctx(),sr=c.sampleRate,f=440*Math.pow(2,(m-69)/12),n=Math.round(sr*2.5),b=c.createBuffer(1,n,sr),d=b.getChannelData(0),P=Math.round(sr/f);for(let i=0;i<P;i++)d[i]=Math.random()*2-1;for(let i=P;i<n;i++)d[i]=0.996*0.5*(d[i-P]+d[i-P+1<i?i-P+1:i-P]);const s=c.createBufferSource(),g=c.createGain();g.gain.value=0.5;s.buffer=b;s.connect(g).connect(c.destination);s.start()}
let stopSeq=null;function playSeq(steps){if(stopSeq)stopSeq();const c=ctx();let t=c.currentTime+0.05;const nodes=[];steps.forEach(([m,d])=>{if(m!=null)tone(m,t,d);t+=d});const tmr=setTimeout(()=>{stopSeq=null},(t-c.currentTime)*1000);stopSeq=()=>{clearTimeout(tmr);actx&&actx.close();actx=null;stopSeq=null}}

/* player */
function makePlayer(p,onFrame){const a=$('#'+p+'Audio'),btn=$('#'+p+'Play'),sp=$('#'+p+'Speed'),tm=$('#'+p+'Time'),info=$('#'+p+'Loop');const st={A:null,B:null};const hint=info.textContent;
  a.preservesPitch=true;a.mozPreservesPitch=true;a.webkitPreservesPitch=true;
  btn.onclick=()=>{a.paused?a.play().catch(()=>{}):a.pause()};
  a.addEventListener('play',()=>{btn.textContent='Pause';a.playbackRate=+sp.value;loop()});a.addEventListener('pause',()=>{btn.textContent='Play'});
  sp.onchange=()=>{a.playbackRate=+sp.value};
  const upd=()=>{info.textContent=st.B!=null?`Looping ${fmt(st.A)}–${fmt(st.B)} at ${sp.value}×`:st.A!=null?`Loop starts at ${fmt(st.A)}. Play, then tap “Loop to here”.`:hint;onFrame&&onFrame(a.currentTime,st)};
  $('#'+p+'A').onclick=()=>{st.A=a.currentTime;if(st.B!=null&&st.B<=st.A)st.B=null;upd()};
  $('#'+p+'B').onclick=()=>{if(st.A==null)st.A=0;st.B=Math.max(st.A+0.3,a.currentTime);a.currentTime=st.A;upd()};
  $('#'+p+'Clr').onclick=()=>{st.A=st.B=null;upd()};
  function loop(){if(st.B!=null&&a.currentTime>=st.B)a.currentTime=st.A;tm.textContent=fmt(a.currentTime)+' / '+fmt(a.duration);onFrame&&onFrame(a.currentTime,st);if(!a.paused)requestAnimationFrame(loop)}
  a.addEventListener('loadedmetadata',()=>{tm.textContent='0:00 / '+fmt(a.duration)});a.addEventListener('seeked',()=>{tm.textContent=fmt(a.currentTime)+' / '+fmt(a.duration);onFrame&&onFrame(a.currentTime,st)});
  return{audio:a,st,seek(t,play){a.currentTime=Math.max(0,t);onFrame&&onFrame(t,st);if(play)a.play().catch(()=>{})},src(u){a.pause();st.A=st.B=null;upd();a.src=u},loopRange(t0,t1,speed){st.A=Math.max(0,t0);st.B=t1;if(speed){sp.value=String(speed);a.playbackRate=speed}a.currentTime=st.A;upd();a.play().catch(()=>{})}}}

/* progress bars */
function prog(id,v){const el=$(id);el.hidden=v==null;if(v!=null)el.firstElementChild.style.width=Math.round(v*100)+'%'}

/* ---------- storage: private db with local fallback ---------- */
const store={col:null,ready:null,mode:'local',
  init(){return this.ready||(this.ready=(async()=>{const db=await useCap('db'),user=await useCap('user');if(db&&user){try{const id=await user.id();if(id){this.col=db.collection('data/users/'+id);this.mode='cloud'}}catch(e){}}})())},
  async list(){await this.init();if(this.col){try{const s=await this.col.orderBy('ts','asc').limit(500).get();return s.docs.map(d=>d.data())}catch(e){}}try{return JSON.parse(localStorage.getItem('swara.sessions')||'[]')}catch(e){return[]}},
  async add(rec){await this.init();if(this.col){try{await this.col.doc('s'+rec.ts).set(rec);return'cloud'}catch(e){}}try{const a=JSON.parse(localStorage.getItem('swara.sessions')||'[]');a.push(rec);localStorage.setItem('swara.sessions',JSON.stringify(a.slice(-300)));return'local'}catch(e){return'none'}}};

/* ================= SINGING UI ================= */
NOTE.forEach((n,i)=>$('#vTonic').insertAdjacentHTML('beforeend',`<option value="${i}">${n}</option>`));
const vPlayer=makePlayer('vp',(t)=>{S.playT=t;drawPitch()});

$('#vFile').onchange=e=>{const f=e.target.files[0];if(!f)return;S.vFile=f;S.locked=false;$('#vFileName').textContent=f.name;$('#vGo').disabled=false;if(!$('#vSong').value)$('#vSong').value=f.name.replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ').slice(0,60);$('#vStatus').textContent='Ready. Press “Analyse my singing”.';$('#vStatus').classList.remove('err')};
$('#vGo').onclick=async()=>{if(!S.vFile||S.locked)return;const strict=$('#vAudition').checked;$('#vGo').disabled=true;
  try{$('#vStatus').classList.remove('err');$('#vStatus').textContent='Decoding audio…';prog('#vProg',0.02);
    const buf=await decodeFile(S.vFile);if(buf.duration>480)$('#vStatus').textContent='Long file: analysing the first 8 minutes…';
    const x=await toMono(buf,11025);
    $('#vStatus').textContent='Listening to every note…';
    const T=await trackPitch(x,11025,p=>prog('#vProg',0.05+p*0.9));
    const tv=$('#vTonic').value;const A=analyseVocal(T,{strict,tonic:tv==='auto'?null:+tv});A.song=($('#vSong').value||'Untitled').trim();A.date=Date.now();
    S.A=A;S.demoV=false;vPlayer.src(URL.createObjectURL(S.vFile));
    const rec={ts:A.date,song:A.song,songKey:A.song.toLowerCase(),overall:A.overall,scores:A.scores,durationSec:Math.round(A.dur),comfortLow:A.range.cLow,comfortHigh:A.range.cHigh,low:A.range.low,high:A.range.high,strained:A.strained.length,audition:strict};
    const where=await store.add(rec);S.history.push(rec);
    $('#vStatus').textContent=strict?'Audition round complete. This mark is final for this take.':'Done. Scroll down for your results.';
    $('#vStoreNote').textContent=where==='cloud'?'Saved to your private progress record.':where==='local'?'Saved in this browser only.':'Could not save this take.';
    if(strict){S.locked=true}else $('#vGo').disabled=false;
    renderVocal();
  }catch(err){$('#vStatus').textContent=err.message||'This file could not be read. Try an MP3, M4A or WAV.';$('#vStatus').classList.add('err');$('#vGo').disabled=false}
  prog('#vProg',null)};

function scoreWord(v){return v>=90?'Excellent':v>=80?'Strong':v>=68?'Good':v>=55?'Developing':'Needs work'}
function swaraOf(m,A){return SWARA[((Math.round(m-A.offset)-A.tonic)%12+12)%12]}

function renderVocal(){const A=S.A;if(!A)return;
  $('#vDemoFlag').hidden=!S.demoV;
  $('#vOverall').textContent=A.overall;$('#vOverallLbl').textContent=(A.strict?'Audition · ':'')+scoreWord(A.overall);
  $('#vRingArc').style.strokeDashoffset=326.7*(1-A.overall/100);
  const sc=A.scores;const vi=A.vibInfo;
  const rows=[['Pitch',sc.pitch,`${Math.round(A.mae)}¢ average miss on held notes${Math.abs(A.bias)>6?`, leaning ${A.bias>0?'sharp':'flat'}`:''}`],
    ['Steadiness',sc.stability,'How still your held notes are'],
    ['Sustain',sc.sustain,sc.sustain==null?'No notes long enough to judge':`Longest held note ${A.longest.toFixed(1)}s`],
    ['Vibrato',sc.vibrato,vi?`${vi.rate.toFixed(1)} Hz, ±${Math.round(vi.ext/2)}¢ on ${vi.count} note${vi.count>1?'s':''}`:'Mostly straight tone (a style choice, not marked)'],
    ['Tone',sc.tone,`Clarity ${(A.clarAll*100).toFixed(0)}%. Lower means breathier`],
    ['Breath',sc.breath,`${A.phrases.filter(p=>p.weakEnd).length} of ${A.phrases.length} phrases fade at the end`]];
  $('#vMetrics').innerHTML=rows.map(([n,v,d])=>`<div class="metric ${v==null?'na':''}"><span class="name">${n}</span><span class="bar"><i style="width:${v==null?0:Math.round(v)}%"></i></span><span class="v">${v==null?'–':Math.round(v)}</span><span class="note">${esc(d)}</span></div>`).join('');
  const r=A.room;const roomChip=r.snr>=25?`<span class="chip good">Clean recording</span>`:r.snr>=15?`<span class="chip warn">Some background noise</span>`:`<span class="chip bad">Noisy room: results are less reliable</span>`;
  $('#vChips').innerHTML=`<span class="chip">Key <b>${keyName(A.key)}</b></span><span class="chip">Sa <b>${NOTE[A.tonic]}</b></span><span class="chip">Tuning <b>${A.offset>=0?'+':''}${Math.round(A.offset*100)}¢</b> from A440</span><span class="chip">Range <b>${midiName(A.range.min)}–${midiName(A.range.max)}</b></span>${roomChip}`;
  $('#vRoom').innerHTML=S.demoV?'':`<span class="faint" style="font-size:12.5px">Mic and room check: ${r.snr>=25?'background is quiet, analysis should be accurate.':r.snr>=15?'some background noise. Record closer to the mic if you can.':'lots of background noise. Move somewhere quieter or closer to the mic.'}</span>`;
  renderTeacher();drawPitch();renderBreath();renderRange();renderWarm();renderHealth();renderProgress();drawCard();renderSongsIntro();
  $('#vSongs').innerHTML='';$('#vSongsStatus').textContent='';}

function causeText(n,A){return{strain:'This sits near the top of your range, so tension is likely pulling it. Lighten the volume and keep the jaw loose here.',breath:'This comes at the end of a phrase as the air runs low. Take a deeper breath before the phrase, or add one earlier.',ear:'A wide miss usually means the target was not clear in your head. Hum it against the drone once before singing.',placement:'A small, steady offset. Picture the note slightly '+(n.err>0?'lower':'higher')+' as you arrive.'}[n.cause]}
function renderTeacher(){const A=S.A,sc=A.scores;const good=[],fix=[];
  const best=Object.entries(sc).filter(([,v])=>v!=null).sort((a,b)=>b[1]-a[1]);const label={pitch:'pitch',stability:'steadiness',sustain:'sustain',vibrato:'vibrato',tone:'tone',breath:'breath control'};
  if(best[0])good.push(`Your strongest area in this take is ${label[best[0][0]]}${best[1]&&best[1][1]>=75?`, with ${label[best[1][0]]} close behind`:''}. That is a real foundation to build on.`);
  if(sc.pitch>=85)good.push(`Your held notes land within about ${Math.round(A.mae)} cents of centre on average, which is close to what a trained ear hears as perfectly in tune.`);
  else fix.push(`Your held notes miss by about ${Math.round(A.mae)} cents on average${Math.abs(A.bias)>6?`, and you tend to sit ${A.bias>0?'sharp':'flat'}`:''}. Slides and gamakas are not counted against you. Only the notes you settle on are marked.`);
  if(sc.breath<75)fix.push(`Some phrase endings fade or drop in pitch. That is almost always breath support rather than your ear, so the fix is in the body: breathe low before each line and keep the ribs open to the last word.`);
  if(sc.sustain!=null&&sc.sustain<75)fix.push(`Long notes drift as you hold them. Keep the air steady and think of the note travelling forward, not down.`);
  if(A.strained.length>=2)fix.push(`${A.strained.length} of your top notes lose steadiness or clarity. Reach for them lighter, not louder. If the song sits high for you, the key finder below suggests a better key.`);
  if(A.vibInfo&&sc.vibrato>=80)good.push(`Your vibrato is relaxed and even at ${A.vibInfo.rate.toFixed(1)} Hz, a healthy, natural speed.`);
  if(A.vibInfo&&sc.vibrato<70)fix.push(`Your vibrato is ${A.vibInfo.rate>6.8?'a little fast, which can come from throat tension':A.vibInfo.rate<4.8?'slow and wide. Try narrowing it with lighter breath pressure':'uneven. Let it start a moment after the note settles'}.`);
  const lead=A.overall>=85?'Beautiful work.':A.overall>=70?'This is a solid take.':A.overall>=55?'Good effort. There is a clear path to improve here.':'Thank you for singing this. Every take teaches us something.';
  $('#vTeacher').innerHTML=`<p>${lead} ${esc(good.join(' '))}</p>`+(fix.length?`<p>${esc(fix.slice(0,3).join(' '))}</p>`:`<p>I have nothing major to fix in this take. Now aim for the same quality on a harder song.</p>`);
  $('#vOff').innerHTML=A.worst.length?A.worst.map(n=>`<li><div><b>${fmt(n.t0)} · ${swaraOf(n.target,A)} (${midiName(n.target-A.offset)})</b> <span class="num" style="color:${n.err>0?'var(--sharp)':'var(--flat)'}">${n.err>0?'+':''}${Math.round(n.err)}¢ ${n.err>0?'sharp':'flat'}</span><div class="why">${esc(causeText(n,A))}</div></div><button class="btn sm" data-loop="${n.t0}|${n.t1}">Practise</button></li>`).join(''):`<li><div>No held note missed by more than ${A.strict?15:20} cents. Lovely.</div></li>`;
  $('#vAskStatus').textContent='';}
$('#vOff').onclick=e=>{const b=e.target.closest('[data-loop]');if(!b)return;const [t0,t1]=b.dataset.loop.split('|').map(Number);vPlayer.loopRange(t0-0.6,t1+0.4,0.75)};

caps.sample.then(s=>{if(s){$('#vAskTeacher').hidden=false;$('#vSongsGo').disabled=false}else{$('#vSongsCard').hidden=true}});
$('#vAskTeacher').onclick=async()=>{const s=await caps.sample;if(!s||!S.A)return;const A=S.A;const btn=$('#vAskTeacher');btn.disabled=true;$('#vAskStatus').textContent='Writing your note…';
  const facts={song:A.song,key:keyName(A.key),sa:NOTE[A.tonic],audition:A.strict,overall:A.overall,scores:Object.fromEntries(Object.entries(A.scores).map(([k,v])=>[k,v==null?null:Math.round(v)])),avgMissCents:Math.round(A.mae),leaning:Math.abs(A.bias)>6?(A.bias>0?'sharp':'flat'):'centred',vibrato:A.vibInfo?{rateHz:+A.vibInfo.rate.toFixed(1),widthCents:Math.round(A.vibInfo.ext)}:'mostly straight tone',comfortableRange:midiName(A.range.cLow)+'–'+midiName(A.range.cHigh),phrases:A.phrases.length,phrasesFadingAtEnd:A.phrases.filter(p=>p.weakEnd).length,strainedHighNotes:A.strained.length,longestHeldNoteSec:+A.longest.toFixed(1),notesOff:A.worst.map(n=>({time:fmt(n.t0),swara:swaraOf(n.target,A),note:midiName(n.target-A.offset),cents:Math.round(n.err),likelyCause:n.cause}))};
  const prompt=`You are a warm, encouraging Indian-music and playback-singing teacher reviewing a student's recorded take. Measurements from the analysis (JSON):\n${JSON.stringify(facts)}\n\nWrite feedback as the friendly teacher, addressing the student as "you". Rules: 140-190 words, plain text, 3 short paragraphs, no headings, no markdown, no bullet symbols. Paragraph 1: what genuinely went well. Paragraph 2: the two most important fixes, explaining WHY notes went off using the likelyCause and phrase data (breath support vs strain at the top vs ear vs placement) and one concrete exercise for each. Paragraph 3: a short encouraging close with one goal for the next take. Treat slides and gamakas as style, never as mistakes. Only use the numbers given; do not invent new measurements.`;
  try{const r=await s(prompt,{onText:({text})=>{$('#vTeacher').innerHTML=text.split(/\n\s*\n/).map(p=>`<p>${esc(p.trim())}</p>`).join('')},cache:false});$('#vTeacher').innerHTML=r.text.split(/\n\s*\n/).map(p=>`<p>${esc(p.trim())}</p>`).join('');$('#vAskStatus').textContent='Written by Claude from this take’s measurements.'}
  catch(e){$('#vAskStatus').textContent=e&&e.code==='rate_limited'?'Too many requests just now. Try again in a minute.':e&&e.code==='not_granted'?'Claude feedback is not allowed on this page.':'Could not get a note right now.';renderTeacherKeepStatus()}
  btn.disabled=false};
function renderTeacherKeepStatus(){const st=$('#vAskStatus').textContent;renderTeacher();$('#vAskStatus').textContent=st}

/* pitch graph */
function drawPitch(){const A=S.A;if(!A||$('#singing').hidden)return;const cv=$('#vGraph'),wrap=$('#vGraphWrap');const dpr=window.devicePixelRatio||1;
  const Wd=Math.max(wrap.clientWidth-2,Math.ceil(A.dur*64)),H=280;if(cv.width!==Math.round(Wd*dpr)||cv.height!==H*dpr){cv.width=Math.round(Wd*dpr);cv.height=H*dpr;cv.style.width=Wd+'px';cv.style.height=H+'px'}
  const g=cv.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,Wd,H);
  const ms=A.notes.map(n=>n.center);const lo=Math.floor(Math.min(...ms)-1.5),hi=Math.ceil(Math.max(...ms)+1.5);const padL=58,padB=22,padT=10;
  const X=t=>padL+t/A.dur*(Wd-padL-12),Y=m=>padT+(hi-m)/(hi-lo)*(H-padT-padB);
  const cLine=css('--line'),cMuted=css('--muted'),cFaint=css('--faint'),cGold=css('--gold'),cIn=css('--in'),cSh=css('--sharp'),cFl=css('--flat');
  g.font='11px Manrope, sans-serif';g.textBaseline='middle';
  for(let n=lo;n<=hi;n++){const m=n+A.offset;const deg=((n-A.tonic)%12+12)%12;const y=Y(m);g.strokeStyle=deg===0||deg===7?'rgba(214,180,106,.28)':cLine;g.lineWidth=deg===0?1.4:1;g.beginPath();g.moveTo(padL,y);g.lineTo(Wd,y);g.stroke();
    g.fillStyle=deg===0?cGold:deg===7?cGold:cMuted;g.fillText(SWARA[deg],6,y);g.fillStyle=cFaint;g.fillText(midiName(n),28,y)}
  // time ticks
  g.fillStyle=cFaint;g.textBaseline='alphabetic';const step=A.dur>120?20:A.dur>40?10:5;for(let t=0;t<=A.dur;t+=step){g.fillText(fmt(t),X(t)-10,H-6)}
  // breath gaps
  A.phrases.forEach(p=>{if(p.suggest){g.strokeStyle=cGold;g.setLineDash([4,4]);g.lineWidth=1.2;g.beginPath();g.moveTo(X(p.suggest),padT);g.lineTo(X(p.suggest),H-padB);g.stroke();g.setLineDash([])}});
  // pitch line
  const F=A.F;g.lineCap='round';g.lineJoin='round';
  for(let i=1;i<F.length;i++){const a=F[i-1],b=F[i];if(a.m==null||b.m==null||b.t-a.t>0.05)continue;let col=cFaint,lw=1.4;
    if(b.note>=0&&a.note===b.note){const e=A.notes[b.note].err;col=Math.abs(e)<=15?cIn:e>0?cSh:cFl;lw=2.6}
    g.strokeStyle=col;g.lineWidth=lw;g.beginPath();g.moveTo(X(a.t),Y(a.m));g.lineTo(X(b.t),Y(b.m));g.stroke()}
  // strain markers and weak endings
  A.strained.forEach(n=>{g.fillStyle=cSh;g.beginPath();g.arc(X((n.t0+n.t1)/2),Y(n.center)-10,3,0,7);g.fill()});
  A.phrases.forEach(p=>{if(p.weakEnd){g.fillStyle=css('--warn');g.font='10px Manrope, sans-serif';g.fillText('fades',X(p.t1)-14,H-padB-4)}});
  // loop range + playhead
  const st=vPlayer.st;if(st.A!=null){g.fillStyle='rgba(214,180,106,.08)';g.fillRect(X(st.A),padT,X(st.B!=null?st.B:A.dur)-X(st.A),H-padT-padB)}
  if(S.playT!=null){const x=X(S.playT);g.strokeStyle=cGold;g.lineWidth=1.5;g.beginPath();g.moveTo(x,padT);g.lineTo(x,H-padB);g.stroke();
    if(!vPlayer.audio.paused){const vw=wrap.clientWidth;if(x>wrap.scrollLeft+vw*0.8||x<wrap.scrollLeft)wrap.scrollLeft=x-vw*0.3}}
  cv.onclick=e=>{const r=cv.getBoundingClientRect();const t=(e.clientX-r.left-padL)/(Wd-padL-12)*A.dur;if(t>=0)vPlayer.seek(Math.min(A.dur,t))}}
window.addEventListener('resize',()=>{drawPitch()});

function renderBreath(){const A=S.A;const ph=A.phrases;const weak=ph.filter(p=>p.weakEnd).length;
  $('#vBreathSum').textContent=`${ph.length} phrase${ph.length>1?'s':''}, average ${(mean(ph.map(p=>p.dur))).toFixed(1)}s each. ${weak?`${weak} fade at the end, which points to breath running low.`:'Your phrase endings stay supported.'}`;
  $('#vBreath').innerHTML=ph.map((p,i)=>{const tags=[p.weakEnd?'<span class="chip warn">Fades at end</span>':'',p.long?'<span class="chip bad">Very long</span>':'',p.suggest?`<span class="chip">Try a breath at <b>${fmt(p.suggest)}</b></span>`:''].join(' ');
    return`<li><span class="t">${fmt(p.t0)}</span><span class="d">Phrase ${i+1} · ${p.dur.toFixed(1)}s${p.gapBefore!=null?` · ${p.gapBefore.toFixed(1)}s breath before`:''}<br>${tags}</span><button class="btn sm" data-ph="${p.t0}|${p.t1}">Loop</button></li>`}).join('')}
$('#vBreath').onclick=e=>{const b=e.target.closest('[data-ph]');if(!b)return;const [a,c]=b.dataset.ph.split('|').map(Number);vPlayer.loopRange(a-0.3,c+0.3,1)};

function comfortFromHistory(){const A=S.A;const h=S.history.filter(r=>r.comfortHigh!=null).slice(-10);const lows=h.map(r=>r.comfortLow),highs=h.map(r=>r.comfortHigh);
  if(!S.demoV||!h.length){lows.push(A.range.cLow);highs.push(A.range.cHigh)}return{lo:median(lows),hi:median(highs),n:h.length}}
function renderRange(){const A=S.A,c=comfortFromHistory();const k0=36,k1=84;const W=560,H=70;let s=`<svg viewBox="0 0 ${W} ${H+24}" role="img" aria-label="Piano range from C2 to C6"><title>Your range on the piano</title>`;
  const whites=[];for(let m=k0;m<=k1;m++)if(![1,3,6,8,10].includes(m%12))whites.push(m);const ww=W/whites.length;const xOf=m=>{let i=whites.findIndex(w=>w>=Math.round(m));return i<0?W:i*ww};
  s+=`<rect x="${xOf(A.range.min)}" y="0" width="${Math.max(ww,xOf(A.range.max)-xOf(A.range.min)+ww)}" height="${H}" fill="rgba(214,180,106,.12)"/>`;
  s+=`<rect x="${xOf(c.lo)}" y="0" width="${Math.max(ww,xOf(c.hi)-xOf(c.lo)+ww)}" height="${H}" fill="rgba(124,198,160,.22)"/>`;
  whites.forEach((m,i)=>{s+=`<rect x="${i*ww+.5}" y="0" width="${ww-1}" height="${H}" fill="none" stroke="#3a3528"/>`;if(m%12===0)s+=`<text x="${i*ww+2}" y="${H+15}" font-size="11" fill="#a59c88">C${m/12-1}</text>`});
  for(let m=k0;m<=k1;m++)if([1,3,6,8,10].includes(m%12)){const i=whites.findIndex(w=>w>m);s+=`<rect x="${i*ww-ww*0.3}" y="0" width="${ww*0.6}" height="${H*0.6}" fill="#0e0d0b"/>`}
  s+='</svg>';$('#vRangeSvg').innerHTML=`<div class="scrollx" style="padding:8px">${s}</div><div class="legend" style="margin-top:6px"><span><i style="background:var(--in)"></i>Comfortable range${c.n>1?` (from ${c.n} takes)`:''}</span><span><i style="background:var(--gold)"></i>Used in this take</span></div>`;
  // key finder
  const songHigh=A.range.high,songLow=A.range.low;let shift=0;
  if(songHigh>c.hi+1||A.strained.length>=3)shift=-Math.max(1,Math.round(songHigh-c.hi-0.5));else if(songLow<c.lo-1)shift=Math.round(c.lo-songLow);
  shift=Math.max(-6,Math.min(6,shift));const newKey={pc:(A.key.pc+shift+12)%12,mode:A.key.mode};
  $('#vKeyStats').innerHTML=`<div class="stat"><div class="k">Song key</div><div class="v">${NOTE[A.key.pc]}</div><div class="s">${A.key.mode}</div></div><div class="stat"><div class="k">Comfortable</div><div class="v" style="font-size:24px">${midiName(c.lo)}–${midiName(c.hi)}</div><div class="s">where your voice is easiest</div></div><div class="stat"><div class="k">Best key for you</div><div class="v">${NOTE[newKey.pc]}</div><div class="s">${shift===0?'keep the original':`${Math.abs(shift)} semitone${Math.abs(shift)>1?'s':''} ${shift>0?'up':'down'}`}</div></div>`;
  $('#vKeyAdvice').textContent=shift<0?`The highest notes in this song sit above your comfortable range${A.strained.length?' and some sounded strained':''}. Singing it in ${keyName(newKey)} keeps the climax in your sweet spot.`:shift>0?`The low notes dip below your comfortable range. Moving to ${keyName(newKey)} gives them more body.`:'This song already sits well in your voice.'}

const EXERCISES={pitch:{t:'Drone matching',d:'Sing Sa, Pa, upper Sa slowly. Hold each until it stops wobbling against the reference.',seq:[[0,1.5],[7,1.5],[12,1.5],[7,1.5],[0,2]]},
  stability:{t:'Long Sa',d:'Hold Sa for 8 slow counts with an even, quiet tone. Rest, then repeat on Pa.',seq:[[0,4],[null,.6],[7,4]]},
  sustain:{t:'Messa di voce on Pa',d:'Start soft, swell to medium, return to soft, all on one breath and one pitch.',seq:[[7,5]]},
  vibrato:{t:'Straight tone into vibrato',d:'Hold Ga straight for 2 counts, then let the vibrato bloom naturally without pushing.',seq:[[4,4]]},
  tone:{t:'Lip-trill sirens',d:'Lip trill from Sa up to Pa and back, keeping the sound even. Clears breathiness fast.',seq:[[0,.4],[2,.4],[4,.4],[5,.4],[7,.8],[5,.4],[4,.4],[2,.4],[0,.8]]},
  breath:{t:'4-4-8 breathing, then a long phrase',d:'Breathe in for 4, hold for 4, hiss out for 8. Then sing Sa Re Ga Ma Pa Ma Ga Re Sa on one breath.',seq:[[0,.5],[2,.5],[4,.5],[5,.5],[7,.5],[5,.5],[4,.5],[2,.5],[0,1]]}};
function saMidi(){const A=S.A;let m=Math.round(A.range.cLow-A.offset);while(((m-A.tonic)%12+12)%12)m++;return m}
function renderWarm(){const A=S.A;const order=Object.entries(A.scores).filter(([,v])=>v!=null).sort((a,b)=>a[1]-b[1]).map(([k])=>k);const pick=['tone',...order.filter(k=>k!=='tone')].slice(0,1).concat(order.filter(k=>k!=='tone').slice(0,2));
  const list=[...new Set(pick)].slice(0,3);$('#vWarm').innerHTML=list.map(k=>{const e=EXERCISES[k];return`<li><span class="d"><b>${e.t}</b><br><span class="muted">${e.d}</span></span><button class="btn sm" data-ex="${k}">Play tones</button></li>`}).join('')}
$('#vWarm').onclick=e=>{const b=e.target.closest('[data-ex]');if(!b)return;const sa=saMidi();playSeq(EXERCISES[b.dataset.ex].seq.map(([o,d])=>[o==null?null:sa+o,d]))};

function renderHealth(){const A=S.A;const today=new Date().toDateString();const secs=S.history.filter(r=>new Date(r.ts).toDateString()===today).reduce((s,r)=>s+(r.durationSec||0),0)+(S.demoV?0:0);
  const min=Math.round(secs/60);$('#vHealthMin').textContent=`${min} min analysed`;const m=$('#vHealthMeter');m.className='meter'+(min>=60?' bad':min>=40?' warn':'');m.firstElementChild.style.width=Math.min(100,min/75*100)+'%';
  const strain=A.strained.length;let msg=strain>=3?`${strain} high notes in this take sounded strained. Give your voice 15 minutes of rest, sip warm water, and come back with a lighter approach.`:min>=60?'You have sung a lot today. Rest your voice for the evening. Tomorrow’s practice will be better for it.':min>=40?'Good amount of practice today. Take a 10-minute break before the next take.':'Your voice is fresh. A normal practice session is fine.';
  if(S.demoV)msg='Your daily singing time and strain warnings appear here once you analyse your own takes.';$('#vHealthMsg').textContent=msg}

function renderProgress(){const sel=$('#vProgSong');const songs=[...new Set(S.history.map(r=>r.songKey))];const cur=S.A&&!S.demoV?S.A.song.toLowerCase():sel.value||'__all';
  sel.innerHTML=`<option value="__all">All songs</option>`+songs.map(k=>{const r=S.history.find(x=>x.songKey===k);return`<option value="${esc(k)}">${esc(r.song)}</option>`}).join('');sel.value=songs.includes(cur)?cur:'__all';drawProgress()}
$('#vProgSong').onchange=drawProgress;
function drawProgress(){const k=$('#vProgSong').value;const h=S.history.filter(r=>k==='__all'||r.songKey===k);
  if(!h.length){$('#vProgChart').innerHTML=`<div class="empty">Your takes appear here after you analyse them. Sing the same song a few times to see the trend.</div>`;$('#vProgList').innerHTML='';return}
  const W=600,H=180,pl=34,pb=24,pt=12,pr=14;const X=i=>pl+(h.length===1?(W-pl-pr)/2:i/(h.length-1)*(W-pl-pr)),Y=v=>pt+(100-v)/100*(H-pt-pb);
  let s=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Overall score per take"><title>Overall score per take</title>`;[25,50,75,100].forEach(v=>{s+=`<line x1="${pl}" x2="${W-pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="#2e2a20"/><text x="4" y="${Y(v)+4}" font-size="11" fill="#6f6858">${v}</text>`});
  const pts=h.map((r,i)=>`${X(i)},${Y(r.overall)}`).join(' ');s+=`<polygon points="${X(0)},${Y(0)} ${pts} ${X(h.length-1)},${Y(0)}" fill="rgba(214,180,106,.08)"/><polyline points="${pts}" fill="none" stroke="#d6b46a" stroke-width="2.2"/>`;
  h.forEach((r,i)=>{const last=i===h.length-1;s+=`<circle cx="${X(i)}" cy="${Y(r.overall)}" r="${last?5:3.2}" fill="${r.audition?'#e8896a':'#d6b46a'}"/>`;if(last)s+=`<text x="${Math.min(X(i),W-30)}" y="${Y(r.overall)-10}" font-size="12" fill="#efe8d8" text-anchor="middle">${r.overall}</text>`});
  s+='</svg>';const first=h[0].overall,last=h[h.length-1].overall;$('#vProgChart').innerHTML=`<div class="scrollx" style="padding:6px">${s}</div><p class="muted" style="margin:6px 0 0">${h.length} take${h.length>1?'s':''}${h.length>1?`. ${last>=first?`Up ${last-first} points`:`Down ${first-last} points`} since the first. Red dots are audition rounds.`:'.'}</p>`;
  $('#vProgList').innerHTML=h.slice(-6).reverse().map(r=>`<li><span class="t">${new Date(r.ts).toLocaleDateString(undefined,{day:'numeric',month:'short'})}</span><span class="d">${esc(r.song)}${r.audition?' · audition':''}<br><span class="muted">Pitch ${Math.round(r.scores.pitch)} · Breath ${Math.round(r.scores.breath)} · Tone ${Math.round(r.scores.tone)}</span></span><span class="num" style="color:var(--gold);font-size:18px">${r.overall}</span></li>`).join('')}

/* duet / compare */
$('#vFileB').onchange=async e=>{const f=e.target.files[0];if(!f||!S.A)return;$('#vFileBName').textContent=f.name;$('#vBStatus').textContent='Analysing the second take…';$('#vBStatus').classList.remove('err');
  try{const buf=await decodeFile(f);const x=await toMono(buf,11025);const T=await trackPitch(x,11025,p=>$('#vBStatus').textContent=`Analysing the second take… ${Math.round(p*100)}%`);S.B=analyseVocal(T,{tonic:S.A.tonic});S.B.name=f.name;$('#vBStatus').textContent='';renderCompare()}
  catch(err){$('#vBStatus').textContent=err.message||'Could not read that file.';$('#vBStatus').classList.add('err')}};
function renderCompare(){const A=S.A,B=S.B;if(!B)return;const keys=[['Overall','overall'],['Pitch','pitch'],['Steadiness','stability'],['Sustain','sustain'],['Vibrato','vibrato'],['Tone','tone'],['Breath','breath']];
  const v=(X,k)=>k==='overall'?X.overall:X.scores[k];const cell=x=>x==null?'–':Math.round(x);
  $('#vCompare').innerHTML=`<table class="cmp"><thead><tr><th></th><th class="num">Current</th><th class="num">Second</th></tr></thead><tbody>${keys.map(([n,k])=>{const a=v(A,k),b=v(B,k);const w=a!=null&&b!=null?(a>b+2?'a':b>a+2?'b':''):'';return`<tr><td>${n}</td><td class="num" style="${w==='a'?'color:var(--gold)':''}">${cell(a)}</td><td class="num" style="${w==='b'?'color:var(--gold)':''}">${cell(b)}</td></tr>`}).join('')}<tr><td>Range</td><td class="num">${midiName(A.range.min)}–${midiName(A.range.max)}</td><td class="num">${midiName(B.range.min)}–${midiName(B.range.max)}</td></tr></tbody></table>`;
  $('#vCmpWrap').hidden=false;const cv=$('#vCmpGraph'),dpr=window.devicePixelRatio||1,W=Math.max(300,$('#vCmpWrap').clientWidth-2),H=160;cv.width=W*dpr;cv.height=H*dpr;cv.style.width=W+'px';cv.style.height=H+'px';const g=cv.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);
  const all=[...A.notes,...B.notes].map(n=>n.center);const lo=Math.min(...all)-1,hi=Math.max(...all)+1;const D=Math.max(A.dur,B.dur);
  const line=(X,col)=>{g.strokeStyle=col;g.lineWidth=1.8;g.beginPath();let pen=false;X.F.forEach((f,i)=>{if(f.m==null){pen=false;return}const x=8+f.t/D*(W-16),y=8+(hi-f.m)/(hi-lo)*(H-16);pen?g.lineTo(x,y):g.moveTo(x,y);pen=true});g.stroke()};
  line(A,css('--gold'));line(B,css('--flat'));g.fillStyle=css('--gold');g.font='11px Manrope';g.fillText('Current',10,14);g.fillStyle=css('--flat');g.fillText('Second take',70,14)}

/* score card */
function drawCard(){const A=S.A,cv=$('#vCard'),g=cv.getContext('2d');const W=1080,H=1350;
  const bg=g.createLinearGradient(0,0,0,H);bg.addColorStop(0,'#17140e');bg.addColorStop(1,'#0b0a08');g.fillStyle=bg;g.fillRect(0,0,W,H);
  g.strokeStyle='rgba(214,180,106,.35)';g.lineWidth=2;g.strokeRect(40,40,W-80,H-80);
  g.fillStyle='#d6b46a';g.font='64px Italiana, Georgia, serif';g.textAlign='center';g.fillText('Swara Studio',W/2,150);
  g.fillStyle='#a59c88';g.font='600 26px Manrope, sans-serif';g.fillText((A.strict?'AUDITION ROUND · ':'')+new Date(A.date||Date.now()).toLocaleDateString(undefined,{day:'numeric',month:'long',year:'numeric'}).toUpperCase(),W/2,200);
  g.fillStyle='#efe8d8';g.font='48px Italiana, Georgia, serif';g.fillText((A.song||'Example take').slice(0,34),W/2,280);
  const cx=W/2,cy=520,r=170;g.lineWidth=22;g.strokeStyle='#2e2a20';g.beginPath();g.arc(cx,cy,r,0,7);g.stroke();g.strokeStyle='#d6b46a';g.lineCap='round';g.beginPath();g.arc(cx,cy,r,-Math.PI/2,-Math.PI/2+2*Math.PI*A.overall/100);g.stroke();
  g.fillStyle='#efe8d8';g.font='170px Italiana, Georgia, serif';g.fillText(A.overall,cx,cy+58);g.fillStyle='#a59c88';g.font='600 26px Manrope';g.fillText(scoreWord(A.overall).toUpperCase(),cx,cy+120);
  const rows=[['Pitch','pitch'],['Steadiness','stability'],['Sustain','sustain'],['Vibrato','vibrato'],['Tone','tone'],['Breath','breath']];g.textAlign='left';
  rows.forEach(([n,k],i)=>{const y=800+i*72;const v=A.scores[k];g.fillStyle='#efe8d8';g.font='600 30px Manrope';g.fillText(n,140,y);g.fillStyle='#2e2a20';g.fillRect(380,y-16,440,12);g.fillStyle='#d6b46a';g.fillRect(380,y-16,440*(v||0)/100,12);g.textAlign='right';g.font='500 30px JetBrains Mono, monospace';g.fillStyle='#efe8d8';g.fillText(v==null?'–':Math.round(v),940,y);g.textAlign='left'});
  g.textAlign='center';g.fillStyle='#a59c88';g.font='26px Manrope';g.fillText(`Key ${keyName(A.key)}  ·  Range ${midiName(A.range.min)}–${midiName(A.range.max)}`,W/2,1265)}
async function saveFile(name,blob){const d=await caps.downloads;if(d){const r=await d.save({filename:name,data:blob});return r.status}const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},4000);return'saved'}
$('#vSaveCard').onclick=()=>{$('#vCard').toBlob(async b=>{try{await saveFile(`swara-${(S.A.song||'take').replace(/[^\w]+/g,'-').toLowerCase()}.png`,b);$('#vCardStatus').textContent='Saved. Post it with your take.'}catch(e){$('#vCardStatus').textContent=e&&e.code==='cancelled'?'':'Could not save the card.'}},'image/png')};

/* song suggestions */
function renderSongsIntro(){const c=comfortFromHistory();$('#vSongsIntro').textContent=`Your comfortable range is ${midiName(c.lo)} to ${midiName(c.hi)}. Pick a language and Claude will suggest well-known songs whose melody sits there.`}
$('#vSongsGo').onclick=async()=>{const s=await caps.sample;if(!s)return;const c=comfortFromHistory();const btn=$('#vSongsGo');btn.disabled=true;$('#vSongsStatus').textContent='Finding songs…';$('#vSongs').innerHTML='';
  try{const list=await s.json(`A singer's comfortable vocal range is ${midiName(c.lo)} to ${midiName(c.hi)} (scientific pitch). Their voice lands most easily around ${midiName((c.lo+c.hi)/2)}. Suggest 6 well-known ${$('#vLang').value==='Any'?'':$('#vLang').value+' '}songs (film or popular) whose original melody fits this range well, mixing easier and more challenging picks. Return ONLY a JSON array of objects with keys "title", "artist", "why" (one short sentence about range or difficulty). Do not invent songs; prefer famous ones.`,{modelTier:'default'});
    $('#vSongs').innerHTML=(Array.isArray(list)?list:[]).slice(0,8).map(x=>`<li><b>${esc(x.title||'')}</b><span>${esc(x.artist||'')}${x.why?' · '+esc(x.why):''}</span></li>`).join('');$('#vSongsStatus').textContent='Suggestions from Claude. Check the key against the key finder before you commit.'}
  catch(e){$('#vSongsStatus').textContent=e&&e.code==='rate_limited'?'Too many requests just now. Try again in a minute.':'Could not get suggestions right now.'}btn.disabled=false};

/* ================= INSTRUMENTAL UI ================= */
const iPlayer=makePlayer('ip',t=>{S.iT=t;highlightBar(t);highlightLine(t)});
for(let c=0;c<=7;c++)$('#iCapo').insertAdjacentHTML('beforeend',`<option value="${c}">${c?('Fret '+c):'None'}</option>`);
$('#iFile').onchange=e=>{const f=e.target.files[0];if(!f)return;S.songFile=f;$('#iFileName').textContent=f.name;$('#iGo').disabled=false;$('#iStatus').textContent='Ready. Press “Find the chords”.';$('#iStatus').classList.remove('err')};
$('#iGo').onclick=async()=>{if(!S.songFile)return;$('#iGo').disabled=true;$('#iStatus').classList.remove('err');
  try{$('#iStatus').textContent='Decoding audio…';prog('#iProg',0.02);const buf=await decodeFile(S.songFile);S.songBuf=buf;S.kara=null;$('#iKaraPlay').hidden=$('#iKaraSave').hidden=true;$('#iKaraStatus').textContent='';
    iPlayer.src(URL.createObjectURL(S.songFile));S.demoI=false;await runSong()}
  catch(err){$('#iStatus').textContent=err.message||'This file could not be read. Try an MP3, M4A or WAV.';$('#iStatus').classList.add('err')}
  $('#iGo').disabled=false;prog('#iProg',null)};
$('#iUseReduced').onchange=async()=>{if(!S.songBuf)return;$('#iUseReduced').disabled=true;try{await runSong()}catch(e){}$('#iUseReduced').disabled=false};

function stereoInfo(buf){if(buf.numberOfChannels<2)return{mono:true};const L=buf.getChannelData(0),R=buf.getChannelData(1);let m=0,s=0;for(let i=0;i<L.length;i+=7){const a=L[i],b=R[i];m+=(a+b)**2;s+=(a-b)**2}return{mono:s/(m||1)<0.002,ratio:s/(m||1)}}
async function karaoke(buf){const oc=new OfflineAudioContext(2,buf.length,buf.sampleRate);const src=oc.createBufferSource();src.buffer=buf;const sp=oc.createChannelSplitter(2);src.connect(sp);
  const gL=oc.createGain();gL.gain.value=0.5;const gR=oc.createGain();gR.gain.value=-0.5;sp.connect(gL,0);sp.connect(gR,1);const side=oc.createGain();gL.connect(side);gR.connect(side);
  const hp=oc.createBiquadFilter();hp.type='highpass';hp.frequency.value=140;side.connect(hp);const inv=oc.createGain();inv.gain.value=-1;hp.connect(inv);
  const mL=oc.createGain();mL.gain.value=0.5;const mR=oc.createGain();mR.gain.value=0.5;sp.connect(mL,0);sp.connect(mR,1);const mid=oc.createGain();mL.connect(mid);mR.connect(mid);
  const lp=oc.createBiquadFilter();lp.type='lowpass';lp.frequency.value=140;mid.connect(lp);const mg=oc.createChannelMerger(2);hp.connect(mg,0,0);lp.connect(mg,0,0);inv.connect(mg,0,1);lp.connect(mg,0,1);mg.connect(oc.destination);src.start();
  const out=await oc.startRendering();let pk=0;for(let c=0;c<2;c++){const d=out.getChannelData(c);for(let i=0;i<d.length;i++)pk=Math.max(pk,Math.abs(d[i]))}const g=pk>0?0.95/pk:1;for(let c=0;c<2;c++){const d=out.getChannelData(c);for(let i=0;i<d.length;i++)d[i]*=g}return out}

async function runSong(){const buf=S.songBuf;let src=buf;
  if($('#iUseReduced').checked){const si=stereoInfo(buf);if(si.mono){$('#iStatus').textContent='This recording is mono, so the voice cannot be separated. Using the full mix.'}else{if(!S.kara){$('#iStatus').textContent='Reducing the vocal…';S.kara=await karaoke(buf);showKaraReady()}src=S.kara}}
  $('#iStatus').textContent='Finding tempo, key and chords…';const x=await toMono(src,11025);const R=await analyseSong(x,11025,p=>prog('#iProg',p));S.song=R;
  const best=bestCapo(R.segs);S.capoBest=best;S.capo=best.c;S.tr=0;$('#iTr').textContent='0';$('#iCapo').value=String(S.capo);
  $('#iStatus').textContent=S.demoI?'':'Done. Your chord chart is below.';renderSong()}

function shapeName(c){return chordLabel(c.root+S.tr-S.capo,c.q)}
function soundName(c){return chordLabel(c.root+S.tr,c.q)}
function renderSong(){const R=S.song;if(!R)return;$('#iDemoFlag').hidden=!S.demoI;
  const k={pc:(R.key.pc+S.tr+12)%12,mode:R.key.mode};const uniq=new Set(R.segs.filter(s=>s.c).map(s=>s.key));
  $('#iSummary').innerHTML=`<div class="stat"><div class="k">Key</div><div class="v">${keyName(k).replace(' major','').replace(' minor','m')}</div><div class="s">${k.mode}${S.tr?` · transposed ${S.tr>0?'+':''}${S.tr}`:''}</div></div><div class="stat"><div class="k">Tempo</div><div class="v num">${Math.round(R.bpm)}</div><div class="s">beats per minute</div></div><div class="stat"><div class="k">Chords</div><div class="v num">${uniq.size}</div><div class="s">different chords</div></div><div class="stat"><div class="k">Capo</div><div class="v">${S.capoBest.c?S.capoBest.c:'None'}</div><div class="s">${Math.round(S.capoBest.frac*100)}% open shapes</div></div>`;
  $('#iCapoNote').textContent=S.capo?`Capo on fret ${S.capo}. Chord names below are the shapes you play; the song sounds ${S.tr?'in the transposed key':'as recorded'}.`:'No capo. Chord names below are as they sound.'+(Math.abs(R.tuning)>0.15?` The recording is tuned ${R.tuning>0?'sharp':'flat'} by about ${Math.round(Math.abs(R.tuning)*100)} cents.`:'');
  renderBars();renderDiag();renderSheet();renderStrings()}
$('#iTrDown').onclick=()=>{S.tr=Math.max(-6,S.tr-1);$('#iTr').textContent=S.tr;renderSong()};
$('#iTrUp').onclick=()=>{S.tr=Math.min(6,S.tr+1);$('#iTr').textContent=S.tr;renderSong()};
$('#iCapo').onchange=e=>{S.capo=+e.target.value;renderSong()};

function renderBars(){const R=S.song;const B=R.beatChord.length;const off=R.downbeat;const bars=[];
  if(off>0)bars.push({b0:0,b1:off-1,pickup:true});for(let b=off;b<B;b+=4)bars.push({b0:b,b1:Math.min(B-1,b+3)});
  S.bars=bars.map((bar,i)=>{const names=[];for(let b=bar.b0;b<=bar.b1;b++){const c=R.beatChord[b];const n=c?shapeName(c):'—';if(names[names.length-1]!==n)names.push(n)}return{...bar,t0:R.beats[bar.b0],t1:R.beats[bar.b1+1],names,n:bar.pickup?'pickup':String(i+(off>0?0:1))}});
  $('#iBars').innerHTML=S.bars.map((b,i)=>`<button class="bar-cell" data-i="${i}"><span class="bn">${b.n} · ${fmt(b.t0)}</span><span class="ch">${esc(b.names[0])}${b.names.length>1?` <small>${esc(b.names.slice(1,3).join(' · '))}</small>`:''}</span></button>`).join('');S.onBar=-1;highlightBar(S.iT||0)}
$('#iBars').onclick=e=>{const b=e.target.closest('.bar-cell');if(!b)return;iPlayer.seek(S.bars[+b.dataset.i].t0)};
function highlightBar(t){if(!S.bars)return;let i=S.bars.findIndex(b=>t>=b.t0&&t<b.t1);if(i===S.onBar)return;const els=$('#iBars').children;if(S.onBar>=0&&els[S.onBar])els[S.onBar].classList.remove('on');if(i>=0&&els[i])els[i].classList.add('on');S.onBar=i}

function guitarSVG(fr){const played=fr.filter(f=>f>0);const minF=played.length?Math.min(...played):1,maxF=played.length?Math.max(...played):3;const base=maxF<=4?1:minF;const W=110,H=130,x0=18,y0=26,sw=(W-36)/5,fh=20;
  let s=`<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">`;s+=base===1?`<rect x="${x0}" y="${y0-3}" width="${sw*5}" height="3" fill="#efe8d8"/>`:`<text x="2" y="${y0+fh/2+4}" font-size="11" fill="#a59c88">${base}fr</text>`;
  for(let i=0;i<=4;i++)s+=`<line x1="${x0}" x2="${x0+sw*5}" y1="${y0+i*fh}" y2="${y0+i*fh}" stroke="#4a4436"/>`;for(let i=0;i<6;i++)s+=`<line x1="${x0+i*sw}" x2="${x0+i*sw}" y1="${y0}" y2="${y0+4*fh}" stroke="#6f6858"/>`;
  const barF=played.length>=4&&fr.filter(f=>f===minF).length>=2&&minF>1?minF:null;if(barF){const strs=fr.map((f,i)=>f===barF?i:-1).filter(i=>i>=0);const a=Math.min(...strs),b=Math.max(...strs);const y=y0+(barF-base+0.5)*fh;s+=`<rect x="${x0+a*sw-5}" y="${y-6}" width="${(b-a)*sw+10}" height="12" rx="6" fill="#d6b46a"/>`}
  fr.forEach((f,i)=>{const x=x0+i*sw;if(f<0)s+=`<text x="${x}" y="${y0-8}" font-size="11" fill="#a59c88" text-anchor="middle">×</text>`;else if(f===0)s+=`<circle cx="${x}" cy="${y0-11}" r="4" fill="none" stroke="#efe8d8"/>`;else if(f!==barF)s+=`<circle cx="${x}" cy="${y0+(f-base+0.5)*fh}" r="6.5" fill="#d6b46a"/>`});
  return s+'</svg>'}
function keysSVG(root,q){const tones=QUAL[q].iv.map(i=>(root+i)%12);const W=154,H=70;const wk=[0,2,4,5,7,9,11];let s=`<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">`;const ww=W/14;
  for(let o=0;o<2;o++)wk.forEach((p,i)=>{const on=tones.includes(p);s+=`<rect x="${(o*7+i)*ww+.5}" y="0" width="${ww-1}" height="${H}" rx="2" fill="${on?'#d6b46a':'#e9e2d0'}"/>`});
  const bk=[[1,1],[3,2],[6,4],[8,5],[10,6]];for(let o=0;o<2;o++)bk.forEach(([p,i])=>{const on=tones.includes(p);s+=`<rect x="${(o*7+i)*ww-ww*0.3}" y="0" width="${ww*0.6}" height="${H*0.6}" rx="2" fill="${on?'#b8913f':'#0e0d0b'}"/>`});
  return s+'</svg>'}
function renderDiag(){const R=S.song;const tot={};R.segs.forEach(s=>{if(!s.c)return;tot[s.key]=(tot[s.key]||0)+(s.t1-s.t0)});const keys=Object.keys(tot).sort((a,b)=>tot[b]-tot[a]).slice(0,10);
  $('#iDiag').innerHTML=keys.map(k=>{const [r,q]=k.split('_').map(Number);const c={root:r,q};const sr=(r+S.tr-S.capo+120)%12;const sh=guitarShape(sr,q);
    return`<figure><figcaption>${esc(shapeName(c))}${S.capo?`<small>sounds ${esc(soundName(c))}</small>`:''}</figcaption>${S.diag==='guitar'?guitarSVG(sh.frets):keysSVG((r+S.tr+120)%12,q)}</figure>`}).join('')||'<div class="empty">No chords found.</div>'}
$('#dGuitar').onclick=()=>{S.diag='guitar';$('#dGuitar').setAttribute('aria-pressed','true');$('#dKeys').setAttribute('aria-pressed','false');renderDiag()};
$('#dKeys').onclick=()=>{S.diag='keys';$('#dKeys').setAttribute('aria-pressed','true');$('#dGuitar').setAttribute('aria-pressed','false');renderDiag()};

/* lyric sync */
try{const d=localStorage.getItem('swara.lyrics');if(d)$('#iLyrics').value=d}catch(e){}
$('#iLyrics').oninput=()=>{try{localStorage.setItem('swara.lyrics',$('#iLyrics').value)}catch(e){}};
$('#iSyncGo').onclick=()=>{const lines=$('#iLyrics').value.split('\n').map(s=>s.trim()).filter(Boolean);if(!lines.length){$('#iSyncStatus').textContent='Paste some lyrics first.';return}
  S.lyrics=lines;S.ltimes=[];S.syncing=true;$('#iTap').hidden=false;$('#iSyncStop').hidden=false;$('#iSyncGo').hidden=true;$('#iSyncStatus').textContent='';updTap();iPlayer.seek(0,true)};
function updTap(){$('#iTapInfo').textContent=S.ltimes.length<S.lyrics.length?`Line ${S.ltimes.length+1} of ${S.lyrics.length}: “${S.lyrics[S.ltimes.length].slice(0,48)}”`:''}
$('#iTap').onclick=()=>{if(!S.syncing)return;S.ltimes.push(iPlayer.audio.currentTime);if(S.ltimes.length>=S.lyrics.length)endSync();else updTap();renderSheet()};
$('#iSyncStop').onclick=endSync;
function endSync(){S.syncing=false;$('#iTap').hidden=true;$('#iSyncStop').hidden=true;$('#iSyncGo').hidden=false;$('#iSyncGo').textContent='Sync again';$('#iSyncStatus').textContent=S.ltimes.length?`Synced ${S.ltimes.length} line${S.ltimes.length>1?'s':''}. Press Play to follow along.`:'';renderSheet()}
function renderSheet(){const R=S.song;if(!R||!S.ltimes.length){$('#iSheet').innerHTML='';return}const n=S.ltimes.length;
  $('#iSheet').innerHTML=S.ltimes.map((t0,i)=>{const t1=i+1<n?S.ltimes[i+1]:Math.min(R.dur,t0+8);let last=-99;const chips=R.segs.filter(s=>s.c&&s.t1>t0+0.05&&s.t0<t1).map(s=>{let p=Math.max(0,(s.t0-t0)/(t1-t0))*100;if(p<last+12)p=last+12;last=p;return p<=94?`<span style="left:${p}%">${esc(shapeName(s.c))}</span>`:''}).join('');
    return`<div class="lline" data-t="${t0}"><div class="chords">${chips}</div><div class="words">${esc(S.lyrics[i])}</div></div>`}).join('');S.onLine=-1}
$('#iSheet').onclick=e=>{const l=e.target.closest('.lline');if(l)iPlayer.seek(+l.dataset.t)};
function highlightLine(t){if(!S.ltimes.length||S.syncing)return;let i=-1;for(let k=0;k<S.ltimes.length;k++)if(t>=S.ltimes[k])i=k;if(i===S.onLine)return;const els=$('#iSheet').children;if(S.onLine>=0&&els[S.onLine])els[S.onLine].classList.remove('on');if(i>=0&&els[i])els[i].classList.add('on');S.onLine=i}

/* karaoke */
function showKaraReady(){const url=URL.createObjectURL(wavBlob(S.kara));S.karaBlob=null;$('#iKaraAudio').src=url;$('#iKaraPlay').hidden=false;$('#iKaraSave').hidden=false;$('#iKaraStatus').textContent='Karaoke track ready. Some reverb from the original vocal may remain.'}
$('#iKara').onclick=async()=>{if(!S.songBuf)return;const si=stereoInfo(S.songBuf);if(si.mono){$('#iKaraStatus').textContent='This recording is mono, so the vocal cannot be separated with this method.';return}
  $('#iKara').disabled=true;$('#iKaraStatus').textContent='Removing the vocal…';try{S.kara=S.kara||await karaoke(S.songBuf);showKaraReady()}catch(e){$('#iKaraStatus').textContent='Could not process this file.'}$('#iKara').disabled=false};
$('#iKaraPlay').onclick=()=>{const a=$('#iKaraAudio');if(a.paused){iPlayer.audio.pause();a.play().catch(()=>{});$('#iKaraPlay').textContent='Pause karaoke'}else{a.pause();$('#iKaraPlay').textContent='Play karaoke'}};
$('#iKaraAudio').onended=()=>{$('#iKaraPlay').textContent='Play karaoke'};
$('#iKaraSave').onclick=async()=>{if(!S.kara)return;$('#iKaraStatus').textContent='Preparing the WAV file…';
  try{await saveFile(((S.songFile?S.songFile.name.replace(/\.[^.]+$/,''):'example')+'-karaoke.wav').replace(/[^\w.-]+/g,'-'),wavBlob(S.kara));$('#iKaraStatus').textContent='Saved. For personal practice only.'}catch(e){$('#iKaraStatus').textContent=e&&e.code==='cancelled'?'':'Could not save the file.'}};

/* tuner */
function renderStrings(){const names=[['E',40],['A',45],['D',50],['G',55],['B',59],['e',64]];$('#iStrings').innerHTML=names.map(([n,m])=>`<button class="btn" data-m="${m}">${n}<span class="faint" style="font-size:11px">${midiName(m)}</span></button>`).join('')}
$('#iStrings').onclick=e=>{const b=e.target.closest('[data-m]');if(b)pluck(+b.dataset.m)};
$('#iDrone').onclick=()=>{if(!S.song)return;const r=(S.song.key.pc+S.tr+12)%12;const m=48+r;if(stopSeq){stopSeq();$('#iDrone').textContent='Play key drone';return}playSeq([[m,6]]);tone(m+7,ctx().currentTime+0.05,6,0.08);$('#iDrone').textContent='Stop drone';setTimeout(()=>{$('#iDrone').textContent='Play key drone'},6100)};


/* ================= LIVE MIC ================= */
function yinFrame(x,sr){const W=Math.floor(x.length/2),tauMin=Math.floor(sr/1200),tauMax=Math.min(W-2,Math.ceil(sr/60));let e=0;for(let j=0;j<W;j++)e+=x[j]*x[j];if(e/W<1e-5)return null;
  const cm=new Float32Array(tauMax+2);let run=0;cm[0]=1;for(let t=1;t<=tauMax+1;t++){let s=0;for(let j=0;j<W;j++){const d=x[j]-x[j+t];s+=d*d}run+=s;cm[t]=run>0?s*t/run:1}
  let t=-1;for(let k=tauMin;k<=tauMax;k++){if(cm[k]<0.12){while(k+1<=tauMax&&cm[k+1]<cm[k])k++;t=k;break}}if(t<0)return null;
  const a=cm[t-1],b=cm[t],c=cm[t+1],den=a-2*b+c,sh=den?Math.max(-1,Math.min(1,(a-c)/(2*den))):0;return{f0:sr/(t+sh),clar:1-b}}
const MIC_OPTS={audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}};
function micError(e){return e&&e.name==='NotAllowedError'?'Microphone blocked. Allow mic access in your browser’s site settings and try again.':!window.isSecureContext?'The mic only works on https pages, such as GitHub Pages.':'No microphone was found.'}
function liveLoop(an,sr,onPitch){const N=an.fftSize,buf=new Float32Array(N),dec=4,ds=new Float32Array(N/dec);let id=0,sm=null;
  const step=()=>{an.getFloatTimeDomainData(buf);for(let i=0;i<ds.length;i++){let s=0;for(let k=0;k<dec;k++)s+=buf[i*dec+k];ds[i]=s/dec}const p=yinFrame(ds,sr/dec);
    if(p){const m=69+12*Math.log2(p.f0/440);sm=sm==null||Math.abs(m-sm)>0.8?m:sm*0.7+m*0.3;onPitch(sm,p.f0)}else onPitch(null);id=requestAnimationFrame(step)};step();return()=>cancelAnimationFrame(id)}
function needle(el,c){el.style.left=(50+Math.max(-50,Math.min(50,c)))+'%'}

const rec={stream:null,mr:null,chunks:[],stop:null,t0:0,tm:null};
$('#vRec').onclick=async()=>{if(rec.mr){rec.mr.stop();return}
  try{rec.stream=await navigator.mediaDevices.getUserMedia(MIC_OPTS)}catch(e){$('#vStatus').textContent=micError(e);$('#vStatus').classList.add('err');return}
  const c=ctx();const src=c.createMediaStreamSource(rec.stream);const an=c.createAnalyser();an.fftSize=2048;src.connect(an);
  const tv=$('#vTonic').value;rec.stop=liveLoop(an,c.sampleRate,(m)=>{if(m==null){$('#vLiveCents').textContent='';return}const n=Math.round(m),cents=Math.round((m-n)*100);
    $('#vLiveNote').firstChild.textContent=midiName(m);$('#vLiveSw').textContent=tv==='auto'?'':SWARA[((n-+tv)%12+12)%12];$('#vLiveCents').textContent=(cents>0?'+':'')+cents+'¢';needle($('#vLiveNeedle'),cents)});
  rec.chunks=[];rec.mr=new MediaRecorder(rec.stream);rec.mr.ondataavailable=e=>{if(e.data.size)rec.chunks.push(e.data)};
  rec.mr.onstop=()=>{rec.stop&&rec.stop();clearInterval(rec.tm);rec.stream.getTracks().forEach(t=>t.stop());const type=rec.mr.mimeType||'audio/webm';const ext=type.includes('mp4')?'m4a':type.includes('ogg')?'ogg':'webm';
    const f=new File(rec.chunks,`Live take ${new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}.${ext}`,{type});rec.mr=null;$('#vLive').hidden=true;$('#vRec').textContent='● Record live';
    S.vFile=f;S.locked=false;$('#vFileName').textContent=f.name;if(!$('#vSong').value)$('#vSong').value='Live take';$('#vGo').disabled=false;$('#vGo').click()};
  rec.mr.start(1000);rec.t0=Date.now();rec.tm=setInterval(()=>{$('#vRecTime').textContent=fmt((Date.now()-rec.t0)/1000)},250);
  $('#vLive').hidden=false;$('#vRec').textContent='■ Stop and analyse';$('#vStatus').textContent='';$('#vStatus').classList.remove('err')};

const tun={stream:null,stop:null};
$('#iTuner').onclick=async()=>{if(tun.stream){tun.stop();tun.stream.getTracks().forEach(t=>t.stop());tun.stream=null;$('#iTuner').textContent='Start tuner';$('#iTuneHz').textContent='press start';return}
  try{tun.stream=await navigator.mediaDevices.getUserMedia(MIC_OPTS)}catch(e){$('#iTuneStatus').textContent=micError(e);return}
  $('#iTuneStatus').textContent='';const c=ctx();const src=c.createMediaStreamSource(tun.stream);const an=c.createAnalyser();an.fftSize=4096;src.connect(an);
  tun.stop=liveLoop(an,c.sampleRate,(m,f)=>{if(m==null)return;const n=Math.round(m),cents=Math.round((m-n)*100);$('#iTuneNote').firstChild.textContent=midiName(m);$('#iTuneHz').textContent=f.toFixed(1)+' Hz';$('#iTuneCents').textContent=(cents>0?'+':'')+cents+'¢';
    $('#iTuneCents').style.color=Math.abs(cents)<=5?'var(--in)':'var(--faint)';needle($('#iTuneNeedle'),cents)});$('#iTuner').textContent='Stop tuner'};
if(!navigator.mediaDevices||!window.MediaRecorder){$('#vRec').hidden=true;$('#iTuner').disabled=true;$('#iTuneStatus').textContent='This browser has no microphone support.'}

/* ================= DEMOS ================= */
async function loadDemoVocal(){try{const sr=22050;const x=synthVocal(sr);const buf=makeBuffer([x],sr);vPlayer.src(URL.createObjectURL(wavBlob(buf)));
  const m=await toMono(buf,11025);const T=await trackPitch(m,11025);const A=analyseVocal(T,{});A.song='Example take';A.date=Date.now();if(S.demoV){S.A=A;renderVocal()}}catch(e){$('#vStatus').textContent='The example could not load in this browser. Upload a recording to begin.'}}
async function loadDemoSong(){try{const sr=22050;const [L,R]=synthSong(sr);const buf=makeBuffer([L,R],sr);if(!S.demoI)return;S.songBuf=buf;iPlayer.src(URL.createObjectURL(wavBlob(buf)));await runSong()}catch(e){$('#iStatus').textContent='The example could not load in this browser. Upload a song to begin.'}}

(async()=>{const h=(location.hash||'').slice(1);showTab(h==='instrumental'?'instrumental':'singing');await loadDemoVocal();
  try{S.history=await store.list();$('#vStoreNote').textContent=store.mode==='cloud'?'Your takes are kept in a private record only you can see.':'Your takes are kept in this browser.'}catch(e){}if(S.A)renderProgress(),renderHealth()})();
