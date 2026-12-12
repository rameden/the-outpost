// The desktop wallpapers' scenes: the drawing kit, every scene and what renders one. desktop.html
// draws the stills with it (README.md), and the panel's kiosk frame plays the twelve it shows on the
// box's small screen live (desktop/panel/preload.ts bundles this file), so a still and its moving
// picture come from the same code. A classic script, since desktop.html is opened from file://,
// where a module can't be loaded: it leaves OutpostWallpapers on the page (on globalThis when bundled).
//
// A scene is one function that draws a whole frame at the time TM (seconds; 0 for a still). What
// doesn't move goes in still(key, fn): drawn straight for a still, and for a moving picture drawn
// once on a layer of its own and laid down from it each frame after. What a scene works out once
// (a route, a ring's dashes, every stroke's path) goes in memo(key, fn). Everything random is
// seeded, so TM=0 is the still exactly.
var OutpostWallpapers=(function(){
const TAU=Math.PI*2,PI=Math.PI;
let g,SC=1,seed=1,W=1280,H=720;
const rnd=()=>{seed=(Math.imul(seed,1664525)+1013904223)|0;return(seed>>>0)/4294967296};
const rr=(a,b)=>a+(b-a)*rnd();
const CREAM='#F3EDE0',AMBER='#f0a640',DK='#1b1626',SKIN='#f6d7b0';
const CREW={quartermaster:'#f0a640',scout:'#93c47d',scribe:'#ada2f2',artificer:'#e8935f',warden:'#8fb0ea',pilot:'#7cb7c4'};
const ROLES=Object.keys(CREW);
const NEON=['#29e6ff','#ff3d9a','#ffd166'];
const rgb=h=>{const n=parseInt(h.slice(1),16);return[n>>16,n>>8&255,n&255]};
const rgba=(h,a)=>`rgba(${rgb(h)},${a})`;
const mix=(a,b,t)=>{const A=rgb(a),B=rgb(b);return`rgb(${A.map((v,i)=>Math.round(v+(B[i]-v)*t))})`};
const ramp=(c,t)=>{const x=Math.min(.9999,Math.max(0,t))*(c.length-1),i=x|0;return mix(c[i],c[i+1],x-i)};
const shade=(h,f)=>`rgb(${rgb(h).map(v=>Math.min(255,Math.round(v*f)))})`;
function grad(x0,y0,x1,y1,...st){const q=g.createLinearGradient(x0,y0,x1,y1);st.forEach((s,i)=>q.addColorStop(i/(st.length-1),s));return q}
function fill(s){g.fillStyle=s;g.fillRect(0,0,W,H)}
function glow(x,y,r,col,a){const q=g.createRadialGradient(x,y,0,x,y,r);q.addColorStop(0,rgba(col,a));q.addColorStop(1,rgba(col,0));g.fillStyle=q;g.fillRect(x-r,y-r,2*r,2*r)}
function circ(x,y,r,f,s,lw){g.beginPath();g.arc(x,y,r,0,TAU);if(f){g.fillStyle=f;g.fill()}if(s){g.strokeStyle=s;g.lineWidth=lw||1;g.stroke()}}
function ell(x,y,rx,ry,f,s,lw){g.beginPath();g.ellipse(x,y,rx,ry,0,0,TAU);if(f){g.fillStyle=f;g.fill()}if(s){g.strokeStyle=s;g.lineWidth=lw||1;g.stroke()}}
function box(x,y,w,h,r,f,s=DK,lw=3){g.beginPath();g.roundRect(x,y,w,h,r);if(f){g.fillStyle=f;g.fill()}if(s){g.strokeStyle=s;g.lineWidth=lw;g.stroke()}}
function line(pts,s,lw){g.beginPath();pts.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.strokeStyle=s;g.lineWidth=lw;g.stroke()}
function poly(pts,f,s,lw){g.beginPath();pts.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.closePath();if(f){g.fillStyle=f;g.fill()}if(s){g.strokeStyle=s;g.lineWidth=lw||1;g.stroke()}}
function sh(col,b){g.shadowColor=col;g.shadowBlur=b*SC}
function stars(n,sd,ymax=H,col='#ffffff'){seed=sd;for(let i=0;i<n;i++){const x=rr(0,W),y=rr(0,ymax),r=Math.pow(rnd(),3)*1.3+.3;circ(x,y,r,rgba(col,rr(.25,.95)))}}
function wave(sd,n=5,int=false){seed=sd;const t=[...Array(n)].map((_,i)=>[int?i+1:rr(.6,1.4)*(i+1),rr(0,TAU),1/(i+1)]);return x=>t.reduce((s,[f,p,a])=>s+a*Math.sin(x*f+p),0)}
function ridge(y0,amp,sd,freq,f,s,lw=1){const w=wave(sd),fn=x=>y0-amp*w(x*freq);g.beginPath();g.moveTo(-5,H+5);for(let x=-5;x<=W+5;x+=2)g.lineTo(x,fn(x));g.lineTo(W+5,H+5);g.closePath();if(f){g.fillStyle=f;g.fill()}if(s){g.strokeStyle=s;g.lineWidth=lw;g.stroke()}return fn}
function field(sd,n=7){seed=sd;const t=[...Array(n)].map(()=>{const a=rr(0,TAU),f=rr(.004,.013);return[Math.cos(a)*f,Math.sin(a)*f,rr(0,TAU),rr(.5,1)]});return(x,y)=>t.reduce((s,[kx,ky,p,a])=>s+a*Math.sin(x*kx+y*ky+p),0)}
function contours(f,levels,step=3){const nx=Math.ceil(W/step)+1,ny=Math.ceil(H/step)+1,v=new Float32Array(nx*ny);
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)v[j*nx+i]=f(i*step,j*step);
  for(const L of levels){g.beginPath();for(let j=0;j<ny-1;j++)for(let i=0;i<nx-1;i++){const a=v[j*nx+i],b=v[j*nx+i+1],c=v[(j+1)*nx+i+1],d=v[(j+1)*nx+i],x=i*step,y=j*step,p=[];
    if((a<L)!=(b<L))p.push([x+step*(L-a)/(b-a),y]);if((b<L)!=(c<L))p.push([x+step,y+step*(L-b)/(c-b)]);
    if((d<L)!=(c<L))p.push([x+step*(L-d)/(c-d),y+step]);if((a<L)!=(d<L))p.push([x,y+step*(L-a)/(d-a)]);
    if(p.length>=2){g.moveTo(...p[0]);g.lineTo(...p[1]);if(p.length==4){g.moveTo(...p[2]);g.lineTo(...p[3])}}}g.stroke()}}
function through(pts){g.beginPath();g.moveTo(...pts[0]);for(let i=0;i<pts.length-1;i++){const p0=pts[Math.max(0,i-1)],p1=pts[i],p2=pts[i+1],p3=pts[Math.min(pts.length-1,i+2)];g.bezierCurveTo(p1[0]+(p2[0]-p0[0])/6,p1[1]+(p2[1]-p0[1])/6,p2[0]-(p3[0]-p1[0])/6,p2[1]-(p3[1]-p1[1])/6,p2[0],p2[1])}}
// A scene drawn on its own layer, so it can be cut into (scanlines) before it lands.
function layer(fn,alpha=1,dx=0,dy=0){const cv=document.createElement('canvas');cv.width=W*SC;cv.height=H*SC;const pg=g;g=cv.getContext('2d');g.scale(SC,SC);fn();g=pg;g.save();g.globalAlpha=alpha;g.drawImage(cv,dx,dy,W,H);g.restore()}

// The logo: thick half-rings on the left, thin lines on the right, an amber heart and one satellite.
function mark(x,y,S,ink=CREAM,amb=AMBER){const u=S/200;g.save();g.translate(x,y);g.scale(u,u);g.fillStyle=ink;
  for(const[a,b]of[[66.5,90],[42.5,61.5],[20.5,37.5]]){g.beginPath();g.arc(0,0,b,PI/2,PI*1.5);g.arc(0,0,a,PI*1.5,PI/2,true);g.closePath();g.fill()}
  g.strokeStyle=ink;g.lineWidth=3;g.lineCap='butt';
  for(const r of[40,64]){g.beginPath();g.arc(0,0,r,-PI/2,PI/2);g.stroke()}
  g.beginPath();g.arc(0,0,88.5,-PI/2,-.94);g.stroke();g.beginPath();g.arc(0,0,88.5,-.63,PI/2);g.stroke();
  circ(0,0,15.5,amb);circ(62.58,-62.58,9,amb);g.restore()}
function lookout(x,y,s,ink=CREAM,lit=AMBER,body='#0b1024'){g.save();g.translate(x,y);g.scale(s,s);g.lineCap='round';g.lineJoin='round';
  glow(0,-53,70,lit,.45);
  for(const p of[[[-14,0],[-8,-44]],[[14,0],[8,-44]],[[-13,-8],[10,-28]],[[13,-8],[-10,-28]],[[-10,-28],[8,-44]],[[10,-28],[-8,-44]],[[-17,-44],[17,-44]],[[0,-74],[0,-86]]])line(p,ink,1.6);
  g.fillStyle=body;g.fillRect(-11,-62,22,18);g.strokeStyle=ink;g.lineWidth=1.6;g.strokeRect(-11,-62,22,18);
  g.fillStyle=lit;g.fillRect(-8,-58,6,9);g.fillRect(2,-58,6,9);
  poly([[-15,-62],[0,-74],[15,-62]],body,ink,1.6);circ(0,-88,2.2,lit);g.restore()}

// ---------- the crew, as characters ----------
function head(role){const col=CREW[role];g.lineJoin='round';
  if(role=='scribe')circ(0,-2,29,shade(col,.78),DK,3);
  if(role=='pilot'){box(-28,-8,12,27,6,'#7a4a2a');box(16,-8,12,27,6,'#7a4a2a')}
  circ(0,0,24,SKIN,DK,3);
  circ(-8,2,3.2,DK);circ(9,2,3.2,DK);circ(-15,9,4,'rgba(230,110,100,.45)');circ(16,9,4,'rgba(230,110,100,.45)');
  g.beginPath();g.arc(.5,7,6,.15*PI,.85*PI);g.strokeStyle=DK;g.lineWidth=2.4;g.lineCap='round';g.stroke();
  const dome=(r,cy,f)=>{g.beginPath();g.arc(0,cy,r,PI,0);g.closePath();g.fillStyle=f;g.fill();g.strokeStyle=DK;g.lineWidth=3;g.stroke()};
  const goggles=y=>{box(-25,y-3,50,6,2,'#3a3344',DK,2);circ(-9,y,8,'#9fe8ff',DK,3);circ(9,y,8,'#9fe8ff',DK,3);circ(-11,y-2,2.2,'#fff');circ(7,y-2,2.2,'#fff')};
  switch(role){
    case'quartermaster':dome(25,-8,shade(col,.72));box(-31,-13,62,9,4,col);circ(0,-22,4.5,'#fff3c4',DK,2);break;
    case'scout':box(-16,-42,32,28,10,shade(col,.62));ell(0,-14,37,7.5,shade(col,.8),DK,3);box(-16,-23,32,5,0,'#f3e3c0',null);break;
    case'scribe':g.beginPath();g.arc(0,-2,29,PI,0);g.arc(0,8,27,-.2,PI+.2,true);g.closePath();g.fillStyle=col;g.fill();g.strokeStyle=DK;g.lineWidth=3;g.stroke();break;
    case'artificer':dome(25,-6,'#7a3b1d');goggles(-15);break;
    case'warden':dome(26,-4,'#c9d3e6');box(-3.5,-6,7,15,2,'#c9d3e6',DK,2.4);box(-5,-40,10,13,3,col);break;
    case'pilot':dome(25.5,-3,'#7a4a2a');goggles(-16);break}}
function chr(role,x,y,s=1,flip=false){const col=CREW[role];g.save();g.translate(x,y);g.scale(flip?-s:s,s);g.lineJoin='round';g.lineCap='round';
  ell(0,2,32,6,'rgba(0,0,0,.28)');
  if(role=='pilot'){g.beginPath();g.moveTo(-8,-48);g.bezierCurveTo(-30,-58,-36,-34,-58,-46);g.strokeStyle=DK;g.lineWidth=13;g.stroke();g.strokeStyle='#e2563b';g.lineWidth=8;g.stroke()}
  box(-15,-14,11,15,4,DK);box(4,-14,11,15,4,DK);
  box(-30,-44,12,25,6,shade(col,.85));
  box(-23,-50,46,40,14,col);g.fillStyle=shade(col,.6);g.fillRect(-21.5,-26,43,6);circ(0,-23,3.5,'#fff3c4',DK,1.6);
  switch(role){
    case'quartermaster':box(20,-44,22,28,3,'#f3e3c0');for(const yy of[-36,-30,-24])line([[25,yy],[37,yy]],shade(col,.6),2);break;
    case'scout':box(24,-40,30,9,3,'#c9a25a');box(50,-42,7,13,2,'#8a6a2a');break;
    case'scribe':line([[28,-20],[42,-62]],DK,3);g.save();g.translate(41,-58);g.rotate(.33);ell(0,-10,6,16,'#fff',DK,2.4);g.restore();break;
    case'artificer':line([[28,-20],[40,-58]],DK,10);line([[28,-20],[40,-58]],'#c9d3e6',5);circ(41,-61,9,'#c9d3e6',DK,3);circ(43,-66,4,col);break;
    case'warden':g.beginPath();g.moveTo(16,-46);g.lineTo(44,-46);g.lineTo(44,-30);g.quadraticCurveTo(44,-16,30,-10);g.quadraticCurveTo(16,-16,16,-30);g.closePath();g.fillStyle='#c9d3e6';g.fill();g.strokeStyle=DK;g.lineWidth=3;g.stroke();circ(30,-31,6,col,DK,2);break;
    case'pilot':if(1){box(22,-40,10,10,5,SKIN)}break}
  box(19,-44,12,25,6,col);
  if(role=='pilot')box(-16,-54,32,9,4,'#e2563b');
  g.translate(0,-70);head(role);g.restore()}
function pine(x,y,s,col){g.save();g.translate(x,y);g.scale(s,s);g.fillStyle=shade(col,.6);g.fillRect(-3,-8,6,10);for(const[w,b,t]of[[22,-6,-34],[18,-24,-50],[13,-40,-64]])poly([[-w,b],[0,t],[w,b]],col);g.restore()}
function cloud(x,y,s,a=1){g.save();g.translate(x,y);g.scale(s,s);g.globalAlpha=a;const b=[[-60,0,34],[-22,-22,44],[26,-14,38],[64,2,30],[0,6,40]];
  g.fillStyle='#cfe6f5';for(const[cx,cy,r]of b)circ(cx,cy+9,r,'#cfe6f5');for(const[cx,cy,r]of b)circ(cx,cy,r,'#ffffff');g.restore()}

// The points along the curve through() draws, each with how far along the curve it is, and where
// each of pts falls (knots): a route to walk. at(s) is the place s along it.
function trace(pts,n=20){const out=[],knots=[0],b=(a,c,d,e,t)=>{const u=1-t;return u*u*u*a+3*u*u*t*c+3*u*t*t*d+t*t*t*e};let len=0;
  for(let i=0;i<pts.length-1;i++){const p0=pts[Math.max(0,i-1)],p1=pts[i],p2=pts[i+1],p3=pts[Math.min(pts.length-1,i+2)];
    for(let k=i?1:0;k<=n;k++){const t=k/n,x=b(p1[0],p1[0]+(p2[0]-p0[0])/6,p2[0]-(p3[0]-p1[0])/6,p2[0],t),y=b(p1[1],p1[1]+(p2[1]-p0[1])/6,p2[1]-(p3[1]-p1[1])/6,p2[1],t);
      if(out.length){const q=out[out.length-1];len+=Math.hypot(x-q[0],y-q[1])}out.push([x,y,len])}
    knots.push(len)}
  return{len,knots,at(s){s=Math.max(0,Math.min(len,s));let lo=0,hi=out.length-1;while(hi-lo>1){const m=(lo+hi)>>1;out[m][2]<=s?lo=m:hi=m}const a=out[lo],c=out[hi],t=(s-a[2])/((c[2]-a[2])||1);return[a[0]+(c[0]-a[0])*t,a[1]+(c[1]-a[1])*t]}}}
// Moving: the route's dashes march to the summit, and a walker goes up it from the trailhead in 84
// seconds, each outpost ringing as it's passed and the summit when it's reached; then it sets off again.
function paper(D){const d=W/1280,disc=D?'#1b1815':'#16213f',ring=D?'#efe7da':'#fffcf6',ink=D?AMBER:'#b4572a',dot=D?CREAM:'#2a231c';
  const{A,B,pts,tr}=memo('route',()=>{const n=Math.round(2+3*d),A=[W*.1,H*.9],B=[W*.83,H*.35],L=Math.hypot(B[0]-A[0],B[1]-A[1]),nx=-(B[1]-A[1])/L,ny=(B[0]-A[0])/L,pts=[];seed=23;
    for(let i=0;i<=n+1;i++){const t=i/(n+1),o=i&&i<=n?(i%2?1:-1)*rr(45,115):0;pts.push([A[0]+(B[0]-A[0])*t+nx*o,A[1]+(B[1]-A[1])*t+ny*o])}
    return{A,B,pts,tr:trace(pts)}}),[bx,by]=B;
  still('map',()=>{fill(D?'#13110f':'#f5efe4');const f=field(21);g.lineCap='round';const minor=[],major=[];for(let L=-4;L<=4.01;L+=.25)(Math.abs(L%1)<.01?major:minor).push(L);
    g.strokeStyle=D?rgba(CREAM,.13):rgba('#9e7a4a',.34);g.lineWidth=.8;contours(f,minor,1.5);g.strokeStyle=D?rgba(CREAM,.34):rgba('#9e5c0c',.5);g.lineWidth=1.4;contours(f,major,1.5);
    if(D)glow(bx,by,300,AMBER,.16)});
  const lap=TM%100,s=Math.min(1,lap/84)*tr.len;
  if(D&&TM)glow(bx,by,240,AMBER,.1*(.5-.5*Math.cos(TM*TAU/9)));
  g.lineCap='round';through(pts);g.setLineDash([10,8]);g.lineDashOffset=-TM*5;g.strokeStyle=ink;g.lineWidth=2.4;g.stroke();g.setLineDash([]);g.lineDashOffset=0;
  circ(A[0],A[1],5,dot);
  if(TM&&lap<84){const[x,y]=tr.at(s);circ(x,y,10,rgba(ink,.35));circ(x,y,5,dot)}
  if(TM)tr.knots.slice(1,-1).forEach((k,i)=>{const age=(s-k)/tr.len*84;if(age>0&&age<3){const[x,y]=pts[i+1];circ(x,y,19+age*13,null,rgba(ink,.7*(1-age/3)),2)}});
  pts.slice(1,-1).forEach(([x,y])=>{circ(x,y,D?18:19,ring);circ(x,y,16,disc);mark(x,y,25)});
  if(TM)for(const o of[0,2.5]){const age=lap-84-o;if(age>0&&age<8)circ(bx,by,62+age*22,null,rgba(ink,.6*(1-age/8)),2.5)}
  g.save();sh(D?'rgba(240,166,64,.5)':'rgba(60,40,20,.35)',24);circ(bx,by,D?60:64,D?AMBER:ring);g.restore();circ(bx,by,56,disc);mark(bx,by,88);
  still('edge',()=>{const v=g.createRadialGradient(W/2,H/2,W*.23,W/2,H/2,W*.64);v.addColorStop(0,D?'rgba(0,0,0,0)':'rgba(120,90,50,0)');v.addColorStop(1,D?'rgba(0,0,0,.5)':'rgba(120,90,50,.22)');fill(v)})}

const SCENES={
// ================= classic =================
'classic-system'(){fill('#070a14');glow(380,300,700,'#3b2a66',.38);glow(1040,540,620,'#1c3a6b',.38);glow(840,110,430,'#6a3a7a',.2);stars(900,3);
  const cx=410,cy=372,w=wave(9,4,true),P=(i,a)=>{const r=(95+i*62)*(1+Math.min(.07,.012*i)*w(a+i*.35));return[cx+r*Math.cos(a)*1.22,cy+r*Math.sin(a)*.8]};
  for(let i=0;i<15;i++){g.strokeStyle=rgba(CREAM,Math.max(.05,.22-.011*i));g.lineWidth=1;g.beginPath();for(let k=0;k<=360;k++){const[x,y]=P(i,k/360*TAU);k?g.lineTo(x,y):g.moveTo(x,y)}g.closePath();g.stroke()}
  glow(cx,cy,300,AMBER,.42);glow(cx,cy,120,'#ffd9a0',.35);mark(cx,cy,128);
  [[1,-.7],[2,.55],[3,-.18],[5,.32],[7,-.42],[9,.1]].forEach(([i,a],k)=>{const[x,y]=P(i,a),c=CREW[ROLES[k]],r=7+((k*5)%4);glow(x,y,r*5,c,.5);circ(x,y,r,c,'#070a14',2)})},
'classic-beacon'(){fill(grad(0,0,0,H,'#050813','#0e1736','#272650'));glow(300,200,520,'#4a2f6e',.32);glow(900,320,620,'#23407a',.28);stars(750,5,470);
  glow(1010,165,260,CREAM,.16);mark(1010,165,112);
  const r1=ridge(430,46,11,.006,'#1c2249',rgba(CREAM,.2));seed=77;for(const x of[150,610,820,1190]){glow(x,r1(x)-3,22,AMBER,.7);circ(x,r1(x)-3,1.6,'#ffd9a0')}
  ridge(492,54,12,.005,'#151b3c',rgba(CREAM,.16));const r3=ridge(556,42,13,.007,'#0e1330',rgba(CREAM,.2));
  lookout(330,r3(330)+3,1.25);
  for(let j=0;j<9;j++)ridge(606+j*15,24-j*1.5,14,.004,'#090d24',rgba(CREAM,.2-j*.018))},
'classic-paper'(){paper(false)},
'classic-paper-dark'(){paper(true)},
// ================= neo-modern =================
// Moving: each crew dot swings slowly along its own ring, inside the part of it the screen shows, and the heart breathes.
'neo-split'(){const cx=W*.625,cy=H/2,u=2.2,navy='#101b3a',paper='#efe7da',far=Math.hypot(W,H)/u;
  const thin=[40,64,88.5];for(let r=107.25;r<far;r+=29.5)thin.push(r);
  still('rings',()=>{g.fillStyle=paper;g.fillRect(0,0,cx,H);g.fillStyle=navy;g.fillRect(cx,0,W-cx,H);
    const bands=[[20.5,37.5],[42.5,61.5],[66.5,90]];for(let a=95;a<far;a+=29.5)bands.push([a,a+24.5]);
    g.save();g.beginPath();g.rect(0,0,cx,H);g.clip();g.fillStyle=navy;for(const[a,b]of bands){g.beginPath();g.arc(cx,cy,b*u,0,TAU);g.arc(cx,cy,a*u,0,TAU,true);g.fill()}g.restore();
    g.save();g.beginPath();g.rect(cx,0,W-cx,H);g.clip();for(const r of thin)circ(cx,cy,r*u,null,paper,3.6);g.restore()});
  const dots=memo('dots',()=>{const cols=[AMBER,CREW.scout,CREW.scribe,CREW.artificer,CREW.warden,CREW.pilot],out=[];seed=44;let n=0;
    thin.forEach((r,i)=>{if(i<2||(i>8&&i%2))return;const R=r*u;let a=-PI/4,lo=0,hi=1.35;
      if(i>2){hi=R>H/2-30?Math.asin((H/2-30)/R):1.35;lo=R>W-cx-30?Math.acos((W-cx-30)/R):0;if(lo>=hi)return;a=rr(lo,hi)*(rnd()<.5?-1:1)}
      out.push({R,a,amp:Math.min(Math.abs(a)-lo,hi-Math.abs(a),150/R),per:38+hash(i*7+1)*40,col:cols[n++%cols.length]})});return out});
  g.save();g.beginPath();g.rect(cx,0,W-cx,H);g.clip();
  for(const p of dots){const a=p.a+p.amp*Math.sin(TM*TAU/p.per),x=cx+p.R*Math.cos(a),y=cy+p.R*Math.sin(a);circ(x,y,23,navy);circ(x,y,16,p.col)}g.restore();
  circ(cx,cy,15.5*u*(1+.07*(.5-.5*Math.cos(TM*TAU/8))),'#d9982b')},
// Moving: every few seconds one tile makes a quarter turn and stays there (a tile whose shape looks
// the same turned, a circle or a target, dips and comes back instead). The seams and the logo keep still.
'neo-blocks'(v){v=v&&v.C?v:{};const C=v.C||['#16213f','#d9982b','#b4572a','#3f7d3a','#6a55c9','#3d5f9e','#2f6f7d','#efe7da','#efe7da','#2a231c'];
  const shape=({x,y,w,h,t,bg,fg,f2,cn},rot=0,sc=1)=>{g.save();g.beginPath();g.rect(x,y,w,h);g.clip();g.fillStyle=bg;g.fillRect(x,y,w,h);const s=Math.min(w,h),mx=x+w/2,my=y+h/2;
    if(rot||sc!=1){g.translate(mx,my);g.rotate(rot);g.scale(sc,sc);g.translate(-mx,-my)}
    switch(t){case 0:circ(cn[0],cn[1],s,fg);circ(cn[0],cn[1],s*.45,f2);break;case 1:circ(mx,my,s*.38,fg);break;
      case 2:for(const[r,c]of[[.46,fg],[.36,bg],[.28,fg],[.18,bg],[.1,f2]])circ(mx,my,s*r,c);break;
      case 3:circ(x,my,s/2,fg);circ(x+w,my,s/2,f2);break;case 4:g.fillStyle=fg;for(let i=0;i<4;i++)g.fillRect(x-w,y+h*(i*2+.5)/8,3*w,h/8);break;
      case 5:circ(cn[0],cn[1],s*.72,fg);circ(2*mx-cn[0],2*my-cn[1],s*.72,fg);break;
      case 6:g.fillStyle=fg;for(const[i,j]of[[.27,.27],[.73,.27],[.27,.73],[.73,.73]])circ(x+w*i,y+h*j,s*.13,fg);break}g.restore()};
  // Three groups of 6×6 tiles repeat. Every group has the same shapes on its border (a target on each corner,
  // two circles on each side), each drawn about the seam, so whichever group sits next door completes them.
  const T=120,G=6,N=v.N||[['#16213f',[[.5,'#d9982b'],[.22,'#efe7da']]],['#6a55c9',[[.46,'#efe7da'],[.36,'#6a55c9'],[.28,'#b4572a'],[.18,'#6a55c9'],[.1,'#efe7da']]],
    ['#efe7da',[[.5,'#3f7d3a'],[.22,'#16213f']]],['#2a231c',[[.46,'#3d5f9e'],[.36,'#2a231c'],[.28,'#efe7da'],[.18,'#2a231c'],[.1,'#d9982b']]],
    ['#b4572a',[[.85,'#efe7da'],[.62,'#16213f'],[.38,'#d9982b'],[.16,'#16213f']]]];
  const seam=(x,y,cx,cy,[bg,rings])=>{g.save();g.beginPath();g.rect(x,y,T,T);g.clip();g.fillStyle=bg;g.fillRect(x,y,T,T);for(const[r,c]of rings)circ(cx,cy,r*T,c);g.restore()};
  const mi=G*Math.max(0,Math.round((W*.625/T-3)/G))+2,mj=Math.round(H/2/T)-1,oy=(((mj-2)%G)-G)%G*T,gc=Math.ceil(W/(G*T)),gr=Math.ceil((H-oy)/(G*T));
  const st=memo('plan',()=>{const tiles=[],seams=[];
    const tile=(x,y,w,h,t)=>{const bg=C[(rnd()*C.length)|0];let fg;do fg=C[(rnd()*C.length)|0];while(fg==bg);let f2;do f2=C[(rnd()*C.length)|0];while(f2==bg||f2==fg);
      tiles.push({x,y,w,h,t,bg,fg,f2,cn:[[x,y],[x+w,y],[x+w,y+h],[x,y+h]][(rnd()*4)|0]})};
    const group=(k,X,Y)=>{seed=(v.seed||611)+k*37;const occ=new Set(),at=(i,j)=>[X+i*T,Y+j*T],put=(i,j,cx,cy,n)=>{occ.add(i+','+j);seams.push([...at(i,j),cx,cy,N[n]])};
      for(const[r,n]of[[1,0],[4,1]]){put(0,r,X,Y+(r+.5)*T,n);put(5,r,X+G*T,Y+(r+.5)*T,n)}
      for(const[c,n]of[[1,2],[4,3]]){put(c,0,X+(c+.5)*T,Y,n);put(c,5,X+(c+.5)*T,Y+G*T,n)}
      for(const[i,j]of[[0,0],[5,0],[0,5],[5,5]])put(i,j,X+(i?G*T:0),Y+(j?G*T:0),4);
      for(let b=0,t=0;b<2&&t<200;t++){const i=1+((rnd()*3)|0),j=1+((rnd()*3)|0),ks=[[i,j],[i+1,j],[i,j+1],[i+1,j+1]].map(p=>p.join());if(ks.some(q=>occ.has(q)))continue;ks.forEach(q=>occ.add(q));tile(...at(i,j),2*T,2*T,(rnd()*7)|0);b++}
      for(let j=0;j<G;j++)for(let i=0;i<G;i++)if(!occ.has(i+','+j)){const edge=!i||!j||i==5||j==5;tile(...at(i,j),T,T,edge?[1,2,6][(rnd()*3)|0]:(rnd()*7)|0)}};
    for(let b=0;b<gr;b++)for(let a=0;a<gc;a++)group((a+2*b)%3,a*G*T,oy+b*G*T);
    // The tiles that may turn: the ones on the screen and clear of the logo's block.
    const free=tiles.map((p,i)=>i).filter(i=>{const p=tiles[i];return p.x<W&&p.y<H&&p.y+p.h>0&&!(p.x<(mi+2)*T&&p.x+p.w>mi*T&&p.y<(mj+2)*T&&p.y+p.h>mj*T)});
    return{tiles,seams,free,turned:new Uint16Array(tiles.length),upTo:0}}),{tiles,seams,free}=st;
  still('tiles',()=>{fill(v.bg||'#efe7da');for(const s of seams)seam(...s);for(const p of tiles)shape(p)});
  if(TM&&free.length){const PER=2.8,DUR=1.9,k=Math.floor(TM/PER),pick=q=>free[(hash(q*7919+(v.seed||611))*free.length)|0];
    for(let q=st.upTo+1;q<k;q++)st.turned[pick(q)]++;st.upTo=Math.max(st.upTo,k-1);
    const now=k>=1?pick(k):-1,e=ease((TM-k*PER)/DUR);
    for(const i of free){const p=tiles[i],round=p.t==1||p.t==2,on=i==now;if(!on&&(round||!(st.turned[i]%4)))continue;
      round?shape(p,0,1-.24*Math.sin(PI*e)):shape(p,(st.turned[i]+(on?e:0))*PI/2)}}
  const L=v.logo||['#16213f','#efe7da','#d9982b'];g.fillStyle=L[0];g.fillRect(mi*T,mj*T,2*T,2*T);mark((mi+1)*T,(mj+1)*T,177,L[1],L[2])},
// Two more versions of Neo Blocks: the same three-group build, with other colours and other groups.
'neo-blocks-night'(){SCENES['neo-blocks']({bg:'#0f1a36',seed:823,logo:['#efe7da','#16213f','#b4572a'],
  C:['#16213f','#16213f','#0f1a36','#2a231c','#1d2b52','#d9982b','#b4572a','#6a55c9','#3d5f9e','#2f6f7d','#efe7da'],
  N:[['#0f1a36',[[.5,'#d9982b'],[.22,'#0f1a36']]],['#6a55c9',[[.46,'#16213f'],[.36,'#6a55c9'],[.28,'#d9982b'],[.18,'#6a55c9'],[.1,'#efe7da']]],
    ['#16213f',[[.5,'#2f6f7d'],[.22,'#efe7da']]],['#2a231c',[[.46,'#3d5f9e'],[.36,'#2a231c'],[.28,'#b4572a'],[.18,'#2a231c'],[.1,'#d9982b']]],
    ['#1d2b52',[[.85,'#b4572a'],[.62,'#0f1a36'],[.38,'#d9982b'],[.16,'#efe7da']]]]})},
'neo-blocks-ember'(){SCENES['neo-blocks']({bg:'#efe7da',seed:947,logo:['#16213f','#efe7da','#d9982b'],
  C:['#efe7da','#efe7da','#e4d6bd','#d9982b','#b4572a','#8a3d1f','#2a231c','#16213f'],
  N:[['#16213f',[[.5,'#d9982b'],[.22,'#efe7da']]],['#b4572a',[[.46,'#efe7da'],[.36,'#b4572a'],[.28,'#16213f'],[.18,'#b4572a'],[.1,'#efe7da']]],
    ['#efe7da',[[.5,'#b4572a'],[.22,'#2a231c']]],['#2a231c',[[.46,'#d9982b'],[.36,'#2a231c'],[.28,'#efe7da'],[.18,'#2a231c'],[.1,'#b4572a']]],
    ['#d9982b',[[.85,'#efe7da'],[.62,'#16213f'],[.38,'#b4572a'],[.16,'#efe7da']]]]})},
// Moving: the bands widen out from the sun, a new one rising in the middle as the outermost fades (the
// colours keep their places), the planet crosses the sky on its arc and the stars dim and come back.
'neo-sunrise'(){const d=H/720,cx=W*.344,hy=H*.658,bw=d>1?40:60,n=Math.round(420*d/bw),R=n*bw,cols=['#3d5f9e','#6a55c9','#9b4ea3','#b4572a','#d9782b','#f0a640','#F3EDE0'];
  fill('#0f1a36');g.fillStyle='#0a1228';g.fillRect(0,hy,W,H-hy);
  const ph=(TM/16)%1;
  for(let i=0;i<=n;i++){const r=R-(i-ph)*bw;if(r<=0)continue;const c=ramp(cols,(i-ph)/(n-1));g.globalAlpha=i?1:1-ph;g.beginPath();g.arc(cx,hy,r,PI,0);g.closePath();g.fillStyle=c;g.fill();
    if(r>bw*.2){g.beginPath();g.arc(cx,hy,r-bw*.2,0,PI);g.strokeStyle=c;g.lineWidth=2.2;g.stroke()}}
  g.globalAlpha=1;
  const Ro=R+100,gap=13/Ro+.035,a=-PI+((PI-.8+TM*PI/300)%PI);g.strokeStyle=rgba(CREAM,.55);g.lineWidth=2;
  if(a-gap>-PI){g.beginPath();g.arc(cx,hy,Ro,PI,a-gap);g.stroke()}if(a+gap<0){g.beginPath();g.arc(cx,hy,Ro,a+gap,0);g.stroke()}
  g.save();g.beginPath();g.rect(0,0,W,hy);g.clip();circ(cx+Ro*Math.cos(a),hy+Ro*Math.sin(a),13,AMBER);g.restore();
  line([[0,hy],[W,hy]],CREAM,2);
  const stars=memo('stars',()=>{const out=[];seed=12;for(let i=0;i<60*W*H/921600;i++){const x=rr(0,W),y=rr(20,hy-30);if(Math.hypot(x-cx,y-hy)>R+140)out.push([x,y,rr(1,2.6),rr(.4,.9),5+hash(i)*9])}return out});
  for(const[x,y,r,al,per]of stars)circ(x,y,r,rgba(CREAM,al*(1-.6*(.5-.5*Math.cos(TM*TAU/per)))))},
// ================= cyberpunk =================
'cyber-grid'(){const hy=430;fill('#07021a');g.fillStyle=grad(0,0,0,hy,'#06021a','#1a0638','#4a0f5c','#c42a86');g.fillRect(0,0,W,hy);stars(320,7,300);
  const cx=640,cy=318,R=186;g.save();g.beginPath();g.arc(cx,cy,R,0,TAU);g.clip();g.fillStyle=grad(0,cy-R,0,cy+R,'#ffe27a','#ff9a3d','#ff2e88','#b0189a');
  g.fillRect(cx-R,cy-R,2*R,R-6);let y=cy-6;for(let i=0;i<9;i++){const gap=5+i*2.4,keep=24-i*1.6;y+=gap;g.fillRect(cx-R,y,2*R,keep);y+=keep}g.restore();
  g.save();sh('#29e6ff',14);g.strokeStyle='#29e6ff';g.lineWidth=2;for(const r of[214,246]){g.beginPath();g.arc(cx,cy,r,-PI/2,r==246?-.86:.45);g.stroke();if(r==246){g.beginPath();g.arc(cx,cy,r,-.72,.45);g.stroke()}}
  circ(cx+246*Math.cos(-.79),cy+246*Math.sin(-.79),8,'#ffe27a');g.restore();
  seed=17;const pts=[[-5,hy]];for(let x=-5;x<=W+60;x+=rr(28,66)){const d=Math.min(1,Math.abs(x-640)/640);pts.push([x,hy-rr(6,26)-d*d*rr(70,150)])}pts.push([W+5,hy]);
  g.save();sh('#ff3d9a',12);poly(pts,'#0b0320','#ff4fd8',1.6);g.restore();
  {const k=pts.findIndex(p=>p[0]>214),a=pts[k-1],b=pts[k],ly=a[1]+(b[1]-a[1])*(214-a[0])/(b[0]-a[0]);lookout(214,ly+3,1.1,'#29e6ff','#ffe27a','#0b0320')}
  g.fillStyle=grad(0,hy,0,H,'#1a0638','#05010f');g.fillRect(0,hy,W,H-hy);
  g.save();g.beginPath();g.rect(0,hy,W,H-hy);g.clip();sh('#29e6ff',8);g.strokeStyle=rgba('#29e6ff',.8);g.lineWidth=1.3;
  for(let i=0;i<=16;i++){const yy=hy+(H-hy)*Math.pow(i/16,2.3);g.beginPath();g.moveTo(0,yy);g.lineTo(W,yy);g.stroke()}
  for(let i=-40;i<=40;i++){g.beginPath();g.moveTo(640+i*16,hy);g.lineTo(640+i*170,H);g.stroke()}g.restore();
  g.save();g.translate(640,hy);g.scale(1,.12);glow(0,0,700,'#ff3d9a',.75);g.restore()},
'cyber-city'(){fill(grad(0,0,0,H,'#04030d','#100a2c','#2b1050','#5b1a5e'));glow(920,420,640,'#ff2e88',.26);glow(240,460,520,'#19d3ff',.2);stars(160,2,260);
  const bld=(sd,col,hmin,hmax,wmin,wmax,lit,a)=>{seed=sd;let x=-20;while(x<W){const w=rr(wmin,wmax),h=rr(hmin,hmax),y=H-h;g.fillStyle=col;g.fillRect(x,y,w,h);
    if(rnd()<.35)g.fillRect(x+w/2-1,y-rr(14,40),2,42);
    for(let wy=y+8;wy<H-8;wy+=11)for(let wx=x+6;wx<x+w-8;wx+=9)if(rnd()<lit){g.fillStyle=rgba(NEON[(rnd()*3)|0],rr(.3,1)*a);g.fillRect(wx,wy,4,6)}x+=w+rr(-2,5)}};
  bld(41,'#170d3a',150,300,40,90,.12,.45);
  const holo=(ink,amb)=>()=>{mark(900,236,330,ink,amb);g.globalCompositeOperation='destination-out';g.fillStyle='#000';for(let y=60;y<420;y+=4)g.fillRect(700,y,400,1.5);seed=5;for(let i=0;i<5;i++)g.fillRect(700,rr(80,400),400,rr(2,7))};
  glow(900,236,300,'#29e6ff',.2);layer(holo('#ff3d9a','#ff3d9a'),.55,-5,0);layer(holo('#29e6ff','#ffd166'),.9,3,0);
  
  bld(42,'#0e0726',170,360,50,110,.2,.75);
  g.fillStyle='#07041a';g.fillRect(286,372,112,348);seed=9;for(let wy=384;wy<710;wy+=11)for(let wx=294;wx<388;wx+=9)if(rnd()<.3){g.fillStyle=rgba(NEON[(rnd()*3)|0],rr(.4,1));g.fillRect(wx,wy,4,6)}
  lookout(342,372,1.5,'#ffd166','#ff3d9a','#07041a');
  bld(43,'#07041a',70,250,60,130,.28,1);
  g.save();seed=3;for(let i=0;i<7;i++){const x=rr(60,1220),y=rr(500,640),c=NEON[i%3];sh(c,16);g.fillStyle=c;g.fillRect(x,y,4,rr(30,70))}g.restore();
  seed=8;g.lineCap='round';for(let i=0;i<520;i++){const x=rr(-40,W),y=rr(-20,H),l=rr(10,34);line([[x,y],[x+l*.22,y+l]],`rgba(190,225,255,${rr(.05,.2)})`,.8)}
  g.fillStyle=grad(0,600,0,H,'rgba(255,46,136,0)','rgba(255,46,136,.28)');g.fillRect(0,600,W,120)},
// Moving: the reticle's rings turn against each other, a light runs down each crew member's trace to
// its box, the logo glitches now and then and the bars across it jump to new places.
'cyber-hud'(){const d=H/720,cx=W*.67,cy=H/2,cy2='rgba(41,230,255,';
  still('board',()=>{fill('#04060c');for(let y=16;y<H;y+=32)for(let x=16;x<W;x+=32)circ(x,y,.9,cy2+'.16)');
    seed=31;for(let i=0;i<46*W*H/921600;i++){const x=Math.round(rr(0,W)/32)*32+16,y=Math.round(rr(0,H)/32)*32+16,l1=((rnd()*6)|0)*32+64,dg=((rnd()*4)|0)*32+32,sx=rnd()<.5?1:-1,sy=rnd()<.5?1:-1,l2=((rnd()*5)|0)*32,ex=x+sx*(l1+dg+l2),ey=y+sy*dg;
      if(Math.hypot(x-cx,y-cy)<340||Math.hypot(ex-cx,ey-cy)<340||Math.hypot(x+sx*l1-cx,y-cy)<340)continue;line([[x,y],[x+sx*l1,y],[x+sx*(l1+dg),ey],[ex,ey]],cy2+'.14)',1.2);circ(x,y,3.2,'#04060c',cy2+'.3)',1.2);g.fillStyle=cy2+'.3)';g.fillRect(ex-2.5,ey-2.5,5,5)}
    glow(cx,cy,460,'#19d3ff',.12);glow(cx,cy,300,'#ff2e88',.1)});
  const ta=TM*.02,aa=-TM*.045;
  g.save();g.strokeStyle=cy2+'.6)';for(let i=0;i<120;i++){const a=i/120*TAU+ta,r0=206,r1=i%5?212:220;g.lineWidth=i%5?1:1.8;g.beginPath();g.moveTo(cx+r0*Math.cos(a),cy+r0*Math.sin(a));g.lineTo(cx+r1*Math.cos(a),cy+r1*Math.sin(a));g.stroke()}
  sh('#29e6ff',10);g.lineWidth=2.4;for(const[a,b]of[[-.3,.5],[.8,1.5],[2.2,3.4],[3.9,5.2]]){g.beginPath();g.arc(cx,cy,236,a+aa,b+aa);g.stroke()}
  g.strokeStyle='rgba(255,61,154,.7)';g.setLineDash([3,9]);g.lineDashOffset=-TM*3;g.lineWidth=1.6;g.beginPath();g.arc(cx,cy,256,0,TAU);g.stroke();g.restore();
  const tr=ROLES.map((role,i)=>{const a=PI-(i-2.5)*.33,sx=cx+256*Math.cos(a),sy=cy+256*Math.sin(a),ty=H*(.153+.139*i),nx=W*.117+((i*83)%170)*d;return{role,c:CREW[role],sx,sy,ty,nx,mx:sx-Math.abs(ty-sy)}});
  still('traces',()=>{
    if(d>1){g.save();g.strokeStyle=cy2+'.35)';g.lineWidth=1.2;g.setLineDash([2,10]);g.beginPath();g.arc(cx,cy,310,0,TAU);g.stroke();g.setLineDash([]);
      for(const[r,a,b]of[[330,-1.2,-.2],[330,1.9,2.9],[420,.3,1.3],[420,3.5,4.6],[560,-.5,.4],[560,2.6,3.3]]){g.beginPath();g.arc(cx,cy,r,a,b);g.stroke();for(const e of[a,b])circ(cx+r*Math.cos(e),cy+r*Math.sin(e),3,'#29e6ff')}g.restore()}
    g.font='600 10px ui-monospace,Menlo,monospace';g.textBaseline='middle';
    for(const{role,c,sx,sy,ty,nx,mx}of tr){
      g.save();sh(c,10);line([[sx,sy],[mx,ty],[nx+14,ty]],c,1.8);circ(sx,sy,3.5,c);g.fillStyle='#04060c';g.fillRect(nx-9,ty-9,18,18);g.strokeStyle=c;g.lineWidth=2;g.strokeRect(nx-9,ty-9,18,18);g.fillStyle=c;g.fillRect(nx-4,ty-4,8,8);g.restore();
      g.fillStyle=rgba(c,.85);g.textAlign='right';g.fillText(role.toUpperCase().split('').join(' '),nx-18,ty)}
    seed=14;for(let i=0;i<5*d;i++){const a=rr(-.9,.9),sx=cx+256*Math.cos(a),sy=cy+256*Math.sin(a),ty=sy+rr(-90,90)*d,mx=sx+Math.abs(ty-sy);line([[sx,sy],[mx,ty],[W,ty]],cy2+'.35)',1.2);circ(sx,sy,2.5,'#29e6ff')}});
  if(TM)tr.forEach(({c,sx,sy,ty,nx,mx},i)=>{const t=TM-i*1.3;if(t<0)return;const u=(t%8)/2.6;
    if(u<1){const l1=Math.hypot(mx-sx,ty-sy),l2=Math.abs(nx+14-mx),s=u*(l1+l2),x=s<l1?sx+(mx-sx)*s/l1:mx+(nx+14-mx)*(s-l1)/l2,y=s<l1?sy+(ty-sy)*s/l1:ty;glow(x,y,18,c,.9);circ(x,y,2.4,'#ffffff')}
    else if(u<1.6){g.fillStyle=rgba(c,.85*(1.6-u)/.6);g.fillRect(nx-9,ty-9,18,18)}});
  const off=glitch(6);
  g.save();g.globalCompositeOperation='lighter';mark(cx-off,cy,330,'#ff2e88','#ff2e88');mark(cx+off,cy,330,'#19e6ff','#19e6ff');g.restore();circ(cx,cy,25,'#ffd166');circ(cx+103.3,cy-103.3,14.5,'#ffd166');
  const bars=memo('bars',()=>{const out=[];seed=19;for(let i=0;i<9;i++){const y=cy+rr(-240,240),x=cx+rr(-230,60),al=rr(.35,.8),w=rr(40,190),h=rr(1.5,5);out.push([x,y,al,w,h,4+hash(i+40)*7])}return out});
  bars.forEach(([x,y,al,w,h,per],i)=>{const e=Math.floor(TM/per);if(e){x+=(hash(i*131+e)-.5)*150;y+=(hash(i*17+e*7+3)-.5)*60;w*=.5+hash(i*5+e*11);if(TM-e*per<.12)al=1}g.fillStyle=rgba(NEON[i%2],al);g.fillRect(x,y,w,h)});
  still('top',()=>{g.font='600 10px ui-monospace,Menlo,monospace';g.textBaseline='middle';
    for(const[x,y,sx,sy]of[[28,28,1,1],[W-28,28,-1,1],[28,H-28,1,-1],[W-28,H-28,-1,-1]])line([[x,y+26*sy],[x,y],[x+26*sx,y]],cy2+'.7)',2);
    g.fillStyle=cy2+'.7)';g.textAlign='left';g.fillText('O U T P O S T  / /  C R E W  0 6  O N L I N E',44,H-40);
    g.fillStyle='rgba(0,0,0,.2)';for(let y=0;y<H;y+=3)g.fillRect(0,y,W,1)})},
// ================= game =================
'game-camp'(){fill('#f08a4b');g.fillStyle=grad(0,0,0,480,'#111742','#33276b','#8a3f6e','#f08a4b');g.fillRect(0,0,W,480);stars(260,4,300,'#fff3d6');
  glow(1050,150,230,'#ffe9b0',.32);circ(1050,150,70,'#2a2358');mark(1050,150,112,'#fff3d6',AMBER);
  ridge(420,44,31,.004,'#4a3478');const r2=ridge(478,34,32,.005,'#2c2a5c');
  seed=51;for(let x=20;x<W;x+=rr(26,70))pine(x,r2(x)+6,rr(.7,1.3),'#1c2a4d');
  const r3=ridge(566,14,33,.003,'#1d3a3d');lookout(1085,r3(1085)+4,3.1,'#f3e3c0','#ffc45a','#2a2358');
  seed=52;for(const x of[60,140,960,1210])pine(x,r3(x)+8,rr(1.5,2),'#14292f');
  const tent=(x,y,s,c)=>{g.save();g.translate(x,y);g.scale(s,s);g.lineJoin='round';poly([[-66,0],[0,-86],[66,0]],c,DK,3.5);poly([[-18,0],[0,-54],[18,0]],shade(c,.45),DK,3);line([[0,-86],[0,-108]],DK,3.5);poly([[0,-108],[22,-101],[0,-94]],'#e2563b',DK,2.5);g.restore()};
  tent(250,r3(250)+26,1.25,CREW.scribe);tent(430,r3(430)+16,.95,CREW.warden);
  ridge(646,8,34,.004,'#12262a');
  const fx=660,fy=662;glow(fx,fy-30,330,'#ffb347',.42);glow(fx,fy-30,120,'#ffe27a',.4);
  g.save();g.translate(fx,fy);g.lineJoin='round';g.save();g.rotate(.2);box(-36,-9,72,14,7,'#7a4a2a');g.restore();g.save();g.rotate(-.2);box(-36,-9,72,14,7,'#8a5a34');g.restore();
  const fl=(s,c)=>{g.beginPath();g.moveTo(0,-74*s);g.bezierCurveTo(30*s,-40*s,34*s,-6,0,-4);g.bezierCurveTo(-34*s,-6,-22*s,-34*s,-12*s,-46*s);g.bezierCurveTo(-8*s,-36*s,-2*s,-50*s,0,-74*s);g.fillStyle=c;g.fill()};
  fl(1.15,'#e2563b');g.strokeStyle=DK;g.lineWidth=3;g.stroke();fl(.82,'#f59a3d');fl(.5,'#ffe27a');g.restore();
  seed=53;for(let i=0;i<16;i++)circ(fx+rr(-70,70),fy-rr(80,230),rr(1.2,3),rgba('#ffd27a',rr(.4,1)));
  chr('scout',352,676,1.3);chr('quartermaster',462,686,1.42);chr('scribe',568,676,1.3);
  chr('artificer',756,676,1.3,true);chr('warden',862,686,1.42,true);chr('pilot',972,676,1.3,true);
  seed=54;for(let i=0;i<14;i++){const x=rr(0,W),y=rr(500,640);glow(x,y,9,'#d8ff9a',.7);circ(x,y,1.3,'#f4ffd0')}},
'game-pixel'(){const P=(x,y,w,h,c)=>{g.fillStyle=c;g.fillRect(x*8,y*8,w*8,h*8)};const GY=70;
  const sky=['#1b1440','#2a1a5e','#4a2378','#7a2f85','#b8457e','#e8685f','#f59a55','#fbc56a'];sky.forEach((c,i)=>{P(0,i*9,160,9,c);if(i)for(let x=0;x<160;x+=2)P(x,i*9,1,1,sky[i-1])});
  seed=61;for(let i=0;i<46;i++)P((rnd()*160)|0,(rnd()*30)|0,1,1,'#fff3d6');
  const sx=112,sy=44,R=16;for(let dy=-R;dy<=R;dy++){if(dy>1&&dy%4==2)continue;const hw=Math.floor(Math.sqrt(R*R-dy*dy));P(sx-hw,sy+dy,hw*2,1,dy<-6?'#fff6c8':dy<4?'#ffe27a':'#ffb347')}
  P(sx+13,sy-15,2,2,'#fff6c8');
  for(const[x,y,w]of[[14,18,12],[18,16,6],[60,26,16],[64,24,8],[136,14,10]])P(x,y,w,2,'#f7b8c2');
  let w=wave(62);for(let x=0;x<160;x+=2){const h=Math.floor(14+9*w(x*.07));P(x,GY-h,2,h,'#6a2f7e')}
  w=wave(63);for(let x=0;x<160;x+=2){const h=Math.floor(7+5*w(x*.11));P(x,GY-h,2,h,'#43245f')}
  const tree=x=>{P(x+3,GY-3,1,3,'#3a2416');[[3,1],[2,3],[2,3],[1,5],[1,5],[0,7],[0,7]].forEach(([o,ww],i)=>P(x+o,GY-10+i,ww,1,i%2?'#1f4a3a':'#2a6a4a'))};
  for(const x of[2,24,45,79,97,152])tree(x);
  // the lookout
  const tx=130;P(tx+1,GY-16,1,16,'#f3e3c0');P(tx+9,GY-16,1,16,'#f3e3c0');for(let i=0;i<4;i++){P(tx+2+i*2,GY-4-i*3,1,1,'#f3e3c0');P(tx+8-i*2,GY-4-i*3,1,1,'#f3e3c0')}
  P(tx-1,GY-17,13,1,'#f3e3c0');P(tx,GY-25,11,8,'#2a1a3e');P(tx+2,GY-23,3,4,'#ffd166');P(tx+6,GY-23,3,4,'#ffd166');P(tx-1,GY-26,13,1,'#f3e3c0');P(tx+1,GY-27,9,1,'#f3e3c0');P(tx+3,GY-28,5,1,'#f3e3c0');P(tx+5,GY-33,1,5,'#f3e3c0');P(tx+6,GY-33,4,3,'#f0a640');
  P(0,GY,160,2,'#4fae5a');P(0,GY+2,160,18,'#5a3a2a');seed=64;for(let i=0;i<70;i++)P((rnd()*160)|0,GY,1,1,'#8fe07a');
  for(let i=0;i<60;i++)P((rnd()*160)|0,GY+3+((rnd()*15)|0),rnd()<.3?2:1,1,rnd()<.5?'#472c20':'#73503a');P(0,GY+2,160,1,'#3d7d44');
  const HEAD={quartermaster:['...HHHHHH...','..HHHYYHHH..','.HHHHHHHHHH.','...SSSSSS...','...SKSSKS...','...SSSSSS...','....SSSS....'],
    scout:['....HHHH....','...HHHHHH...','HHHHHHHHHHHH','...SSSSSS...','...SKSSKS...','...SSSSSS...','....SSSS....'],
    scribe:['...HHHHHH...','..HHHHHHHH..','..HHSSSSHH..','..HSSSSSSH..','..HSKSSKSH..','..HSSSSSSH..','...HSSSSH...'],
    artificer:['...RRRRRR...','..RRRRRRRR..','..GGWGGWGG..','...SSSSSS...','...SKSSKS...','...SSSSSS...','....SSSS....'],
    warden:['....YYYY....','...HHHHHH...','..HHHHHHHH..','..HSSHHSSH..','..HSKHHKSH..','...SSSSSS...','....SSSS....'],
    pilot:['...PPPPPP...','..PPPPPPPP..','..PGWGGWGP..','..PSSSSSSP..','..PSKSSKSP..','..PSSSSSSP..','....SSSS....']};
  const BODY=['..BBBBBBBB..','.BBBBBBBBBB.','.SBBBBBBBBS.','..DDDYYDDD..','..BBBBBBBB..','...LL..LL...','...LL..LL...','..KKK..KKK..'];
  ROLES.forEach((role,i)=>{const col=CREW[role],x0=12+i*18,y0=GY-15,hat={quartermaster:shade(col,.6),scout:'#3f6b34',scribe:shade(col,.72),warden:'#c9d3e6'}[role];
    const pal={S:SKIN,K:DK,B:col,D:shade(col,.6),H:hat,Y:role=='warden'?col:'#ffe08a',G:'#3a3344',W:'#9fe8ff',R:'#7a3b1d',P:'#7a4a2a',L:'#2a2140',C:'#e2563b'};
    const rows=[...HEAD[role],...BODY];if(role=='pilot')rows[7]='..CCCCCCCC..';
    P(x0+1,GY,10,1,'#3d7d44');rows.forEach((r,j)=>[...r].forEach((ch,k)=>{if(ch!='.')P(x0+k,y0+j,1,1,pal[ch])}));
    if(role=='pilot'){P(x0-2,y0+7,3,1,'#e2563b');P(x0-3,y0+8,2,1,'#e2563b')}
    if(role=='quartermaster'){P(x0-2,y0-8,1,23,'#f3e3c0');P(x0-1,y0-8,6,4,'#f0a640');P(x0+1,y0-7,2,2,'#fff6c8')}
    if(role=='scribe'){P(x0+11,y0+5,1,5,'#fff');P(x0+12,y0+3,1,3,'#fff')}
    if(role=='artificer'){P(x0+11,y0+6,1,5,'#c9d3e6');P(x0+10,y0+4,3,2,'#c9d3e6')}
    if(role=='warden'){P(x0+9,y0+8,4,4,'#c9d3e6');P(x0+10,y0+12,2,1,'#c9d3e6');P(x0+10,y0+9,2,2,col)}
    if(role=='scout'){P(x0+11,y0+9,3,1,'#c9a25a')}})},
'game-flight'(){fill(grad(0,0,0,H,'#2a86dc','#62b8f0','#bfe6f6','#fde9c4'));
  glow(180,140,340,'#fff4c2',.6);circ(180,140,86,'#f6a623');mark(180,140,124,'#fff8e6','#e2563b');
  cloud(1040,120,1.2,.9);cloud(560,90,.7,.8);cloud(120,400,1.1,.85);cloud(880,560,1.6,.95);cloud(380,610,1,.9);cloud(1210,400,.8,.8);
  const r1=ridge(676,22,41,.004,'#7fcf8a');lookout(1150,r1(1150)+2,1.1,'#2f6b46','#fff4c2','#bfe6c4');ridge(704,12,42,.006,'#4fae6a');
  const balloon=(x,y,s,role)=>{const c=CREW[role];g.save();g.translate(x,y);g.scale(s,s);g.lineJoin='round';
    for(const sx of[-16,16])line([[sx,-52],[sx*.85,-20]],DK,2.4);
    g.beginPath();g.arc(0,-122,62,PI*.82,PI*.18);g.lineTo(17,-52);g.lineTo(-17,-52);g.closePath();g.fillStyle=c;g.fill();g.save();g.clip();ell(0,-122,24,80,shade(c,.78));ell(0,-122,62,80,null,shade(c,.78),5);g.fillStyle='rgba(255,255,255,.25)';g.fillRect(-70,-190,140,22);g.restore();g.strokeStyle=DK;g.lineWidth=3.5;g.stroke();
    g.save();g.translate(0,-32);g.scale(.5,.5);head(role);g.restore();box(-17,-22,34,24,5,'#a8733f');line([[-17,-12],[17,-12]],DK,2);g.restore()};
  balloon(330,330,.95,'quartermaster');balloon(530,250,.6,'scribe');balloon(1130,300,.75,'warden');balloon(990,470,.55,'artificer');balloon(150,620,.7,'scout');
  g.save();g.translate(700,400);g.rotate(-.14);g.scale(1.7,1.7);g.lineJoin='round';g.lineCap='round';
  g.strokeStyle='rgba(255,255,255,.6)';for(const[y,l]of[[-20,90],[6,130],[30,70]])line([[-190-l,y],[-190,y]],'rgba(255,255,255,.6)',4);
  for(const[a,b]of[[[-30,-74],[-36,22]],[[52,-74],[46,22]],[[-30,-74],[46,22]]])line([a,b],DK,4);
  line([[30,22],[44,56]],DK,5);line([[58,22],[48,56]],DK,5);
  poly([[-150,-6],[-176,-52],[-142,-52],[-116,-12]],'#f0a640',DK,3.5);
  g.beginPath();g.moveTo(98,-28);g.quadraticCurveTo(120,0,98,28);g.lineTo(-40,26);g.quadraticCurveTo(-130,16,-166,3);g.lineTo(-166,-9);g.quadraticCurveTo(-100,-26,-40,-30);g.closePath();g.fillStyle='#e2563b';g.fill();g.strokeStyle=DK;g.lineWidth=3.5;g.stroke();
  line([[-130,-2],[86,-2]],'#fff3d6',5);circ(-70,-2,11,'#fff3d6',DK,2.5);circ(-70,-2,5,'#f0a640');
  box(-178,-8,52,10,5,'#f0a640',DK,3);box(92,-27,22,54,8,'#d8dde6',DK,3.5);
  g.beginPath();g.moveTo(-8,-52);g.bezierCurveTo(-40,-66,-52,-36,-92,-56);g.strokeStyle=DK;g.lineWidth=13;g.stroke();g.strokeStyle='#fff3d6';g.lineWidth=8;g.stroke();
  g.save();g.translate(-2,-50);g.scale(.8,.8);head('pilot');g.restore();
  g.beginPath();g.arc(8,-30,26,-PI*.5,-.05);g.strokeStyle=DK;g.lineWidth=3;g.stroke();g.fillStyle='rgba(159,232,255,.45)';g.fill();
  box(-74,-86,170,14,7,'#f0a640',DK,3.5);box(-66,16,150,13,6,'#f0a640',DK,3.5);
  circ(46,60,14,DK);circ(46,60,5,'#d8dde6');
  ell(122,0,6,64,'rgba(255,255,255,.4)','rgba(27,22,38,.35)',2);circ(118,0,7,'#f0a640',DK,3);g.restore()},
};
// ================= second batch: three in the family of the chosen five, two further out
Object.assign(SCENES,{
// Moving: each crew dot rides the middle line of the weave it sits on, through one tile's arc after
// another; a line that leaves the screen sends its dot back the way it came, and a closed one keeps it going round.
'neo-weave'(){const navy='#101b3a',paper='#efe7da',T=80,cols=Math.ceil(W/T),rows=Math.ceil(H/T),cols6=[AMBER,CREW.scout,CREW.scribe,CREW.artificer,CREW.warden,CREW.pilot];
  const{turn,dots}=memo('weave',()=>{const turn=[],at=[];seed=91;for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){turn.push(rnd()<.5);if(rnd()<.06)at.push([i,j])}
    // Edges of a tile: 0 top, 1 right, 2 bottom, 3 left. A tile joins top to left and bottom to right, or top to right and left to bottom.
    const mid=(i,j,e)=>[[i*T+T/2,j*T],[i*T+T,j*T+T/2],[i*T+T/2,j*T+T],[i*T,j*T+T/2]][e];
    const walk=(i,j,e,i0,j0)=>{const segs=[];let closed=false;for(let n=0;n<600&&i>=0&&j>=0&&i<cols&&j<rows;n++){const o=turn[j*cols+i],out=o?[3,2,1,0][e]:[1,0,3,2][e],x=i*T,y=j*T,
        c=(e==0||out==0)?(e==3||out==3?[x,y]:[x+T,y]):(e==3||out==3?[x,y+T]:[x+T,y+T]),p=mid(i,j,e),q=mid(i,j,out),a0=Math.atan2(p[1]-c[1],p[0]-c[0]);let da=Math.atan2(q[1]-c[1],q[0]-c[0])-a0;if(da>PI)da-=TAU;if(da<-PI)da+=TAU;
        segs.push([c[0],c[1],a0,da]);if(out==0)j--;else if(out==1)i++;else if(out==2)j++;else i--;e=(out+2)%4;if(i==i0&&j==j0&&e==0){closed=true;break}}return{segs,closed}};
    return{turn,dots:at.map(([i,j],k)=>{const f=walk(i,j,0,i,j),b=f.closed?{segs:[]}:walk(i,j-1,2,-1,-1);
      return{home:[i*T+T/2,j*T],col:cols6[k%6],closed:f.closed,start:b.segs.length,dir:k%2?-1:1,segs:[...b.segs.reverse().map(([x,y,a,da])=>[x,y,a+da,-da]),...f.segs]}})}});
  still('weave',()=>{fill(navy);g.lineCap='butt';for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){const x=i*T,y=j*T,cs=turn[j*cols+i]?[[x,y,0],[x+T,y+T,PI]]:[[x+T,y,PI/2],[x,y+T,PI*1.5]];
    for(const[cx,cy,a]of cs)for(const[r,lw]of[[26,2.4],[40,9],[54,2.4]]){g.beginPath();g.arc(cx,cy,r,a,a+PI/2);g.strokeStyle=paper;g.lineWidth=lw;g.stroke()}}});
  for(const{home,col,closed,start,dir,segs}of dots){let[x,y]=home;const n=segs.length;
    if(TM&&n){let s=start+dir*TM*.3;if(closed)s=((s%n)+n)%n;else{s=((s%(2*n))+2*n)%(2*n);if(s>n)s=2*n-s}const k=Math.min(n-1,s|0),[cx,cy,a,da]=segs[k],b=a+da*(s-k);x=cx+T/2*Math.cos(b);y=cy+T/2*Math.sin(b)}
    circ(x,y,17,navy);circ(x,y,11,col)}
  const mi=Math.round(cols*.625)-2,mj=Math.floor(rows/2)-2;circ((mi+2)*T,(mj+2)*T,172,paper);circ((mi+2)*T,(mj+2)*T,163,navy);mark((mi+2)*T,(mj+2)*T,236,paper,'#d9982b')},
// Moving: every ring of dashes turns at its own slow pace, one way or the other.
'neo-radar'(){const cx=W*.3,cy=H*.6,far=Math.max(...[[0,0],[W,0],[0,H],[W,H]].map(([x,y])=>Math.hypot(x-cx,y-cy)));
  still('ground',()=>{fill('#13110f');glow(cx,cy,520,AMBER,.1)});
  const rings=memo('rings',()=>{const crew=[CREW.scout,CREW.scribe,CREW.artificer,CREW.warden,CREW.pilot],out=[];seed=77;
    for(let r=150,k=0;r<far+30;r+=40,k++){let a=rr(0,TAU);const end=a+TAU,dashes=[];for(;;){let len=rr(120,900)/r;const gap=(18+rr(16,70))/r;if(a+len>end-gap)len=end-gap-a;if(len<=.01)break;
      const p=rnd(),c=p<.42?'#2b2621':p<.62?'#efe7da':p<.75?AMBER:crew[(rnd()*5)|0];dashes.push([a,len,c,rnd()<.25?3:18]);a+=len+gap}
      out.push({r,dashes,turn:(hash(k*13+5)<.5?-1:1)*(5+hash(k*29+3)*9)/r})}return out});
  g.lineCap='round';
  for(const{r,dashes,turn}of rings){const o=TM*turn;for(const[a,len,c,lw]of dashes){g.beginPath();g.arc(cx,cy,r,a+o,a+o+len);g.strokeStyle=c;g.lineWidth=lw;g.stroke()}}
  mark(cx,cy,220)},
// Moving: a survey line comes down the grid every so often, each crew member's ping goes out in a
// ring, the arcs round the logo turn and the logo glitches now and then.
'cyber-topo'(){const cy2='rgba(41,230,255,',mx=W*.7,my=H*.45;
  still('grid',()=>{fill('#04060c');glow(W*.25,H*.7,700,'#ff2e88',.1);glow(mx,my,700,'#19d3ff',.12);
    const f=field(57),minor=[],major=[];for(let L=-4;L<=4.01;L+=.2)(Math.abs(L-Math.round(L))<.01?major:minor).push(L);g.lineCap='round';
    g.strokeStyle=cy2+'.3)';g.lineWidth=1;contours(f,minor,1.5);g.strokeStyle='rgba(255,61,154,.8)';g.lineWidth=2;contours(f,major,1.5);
    for(let y=80;y<H;y+=160)for(let x=80;x<W;x+=160){line([[x-5,y],[x+5,y]],cy2+'.45)',1);line([[x,y-5],[x,y+5]],cy2+'.45)',1)}
    circ(mx,my,190,'#04060c')});
  const lap=TM%26;if(lap>0&&lap<14){const y=-60+lap/14*(H+180);g.save();g.beginPath();g.rect(0,0,W,H);g.arc(mx,my,190,0,TAU);g.clip('evenodd');g.fillStyle=grad(0,y-120,0,y,cy2+'0)',cy2+'.13)');g.fillRect(0,y-120,W,120);line([[0,y],[W,y]],cy2+'.6)',1.4);g.restore()}
  const aa=TM*.035;g.save();g.lineCap='round';g.strokeStyle=cy2+'.7)';g.lineWidth=2;sh('#29e6ff',10);for(const[a,b]of[[-.3,.9],[1.3,2.6],[3.1,4.4],[4.8,5.6]]){g.beginPath();g.arc(mx,my,176,a+aa,b+aa);g.stroke()}g.restore();
  circ(mx,my,190,null,'rgba(255,61,154,.7)',1.4);
  const off=glitch(5);
  g.save();g.globalCompositeOperation='lighter';mark(mx-off,my,250,'#ff2e88','#ff2e88');mark(mx+off,my,250,'#19e6ff','#19e6ff');g.restore();circ(mx,my,19,'#ffd166');circ(mx+78,my-78,11,'#ffd166');
  const pts=memo('crew',()=>{const pts=[];seed=8;ROLES.forEach(()=>{let x,y,t=0;do{x=rr(140,W-260);y=rr(120,H-140)}while(t++<200&&(Math.hypot(x-mx,y-my)<330||pts.some(([a,b])=>Math.hypot(x-a,y-b)<300)));pts.push([x,y])});return pts});
  still('crew',()=>{const f=field(57);g.lineCap='round';g.font='600 10px ui-monospace,Menlo,monospace';g.textBaseline='middle';g.textAlign='left';
    ROLES.forEach((role,i)=>{const[x,y]=pts[i],c=CREW[role];
      g.save();sh(c,10);circ(x,y,5,c);circ(x,y,15,null,c,1.6);g.setLineDash([3,7]);circ(x,y,30,null,c,1.2);g.setLineDash([]);line([[x+22,y-22],[x+44,y-44],[x+70,y-44]],c,1.4);g.restore();
      g.fillStyle=rgba(c,.9);g.fillText(role.toUpperCase().split('').join(' '),x+76,y-44);g.fillStyle=rgba(c,.5);g.fillText((f(x,y)*412+1800|0)+' M',x+76,y-30)})});
  if(TM)ROLES.forEach((role,i)=>{const t=TM-i*.9;if(t<0)return;const age=t%5.4;if(age<2.6){const[x,y]=pts[i];circ(x,y,15+age/2.6*62,null,rgba(CREW[role],.8*(1-age/2.6)),1.8)}});
  still('top',()=>{g.lineCap='round';g.font='600 10px ui-monospace,Menlo,monospace';g.textBaseline='middle';g.textAlign='left';
    for(const[x,y,sx,sy]of[[28,28,1,1],[W-28,28,-1,1],[28,H-28,1,-1],[W-28,H-28,-1,-1]])line([[x,y+26*sy],[x,y],[x+26*sx,y]],cy2+'.7)',2);
    g.fillStyle=cy2+'.7)';g.fillText('O U T P O S T  / /  S U R V E Y  G R I D  0 6',44,H-40);
    g.fillStyle='rgba(0,0,0,.2)';for(let y=0;y<H;y+=3)g.fillRect(0,y,W,1)})},
// Moving: the ripples travel round the bands and out through them, and the bands swell and settle in turn.
'wild-agate'(){const cx=W*.62,cy=H*.5,bw=24,far=Math.hypot(W,H),C=['#101b3a','#ff2e88','#ffd166','#efe7da','#19c8e6','#6a55c9','#101b3a','#f0a640','#b4572a','#efe7da','#3f7d3a'],N=KEEP?480:900;
  // Each wave is a few sines of whole frequencies (wave(5,5,true) and wave(9,4,true)), kept as tables
  // round the circle so a frame is sums and no sines.
  const{w1,w2,cs,sn}=memo('waves',()=>{const terms=(sd,n,m)=>{seed=sd;return[...Array(n)].map((_,i)=>{const f=i+1,p=rr(0,TAU),s=new Float64Array(N+1),c=new Float64Array(N+1);for(let k=0;k<=N;k++){s[k]=Math.sin(f*m*k/N*TAU);c[k]=Math.cos(f*m*k/N*TAU)}return{f,p,a:1/f,s,c}})};
    const cs=new Float64Array(N+1),sn=new Float64Array(N+1);for(let k=0;k<=N;k++){cs[k]=Math.cos(k/N*TAU);sn[k]=Math.sin(k/N*TAU)}return{w1:terms(5,5,1),w2:terms(9,4,3),cs,sn}});
  // A band that reaches past every corner at its narrowest covers the screen: nothing bigger shows.
  const reach=Math.max(...[[0,0],[W,0],[0,H],[W,H]].map(([x,y])=>Math.hypot(x-cx,y-cy))),top=Math.min(Math.ceil(far/bw/.45),Math.ceil(reach/.4/bw)+1),A=new Float64Array(18),B=new Float64Array(18);
  fill(C[0]);for(let i=top;i>=4;i--){const R=i*bw*(1+.014*(Math.sin(TM*.25-i*.22)+Math.sin(i*.22))),o1=i*.012+TM*.012,o2=-i*.03+TM*.06;let n=0;
    for(const[ts,o,amp]of[[w1,o1,.2],[w2,o2,.05]])for(const t of ts){A[n]=amp*t.a*Math.cos(t.f*o+t.p);B[n]=amp*t.a*Math.sin(t.f*o+t.p);n++}
    g.beginPath();for(let k=0;k<=N;k++){let q=1,n=0;for(const t of w1){q+=t.s[k]*A[n]+t.c[k]*B[n];n++}for(const t of w2){q+=t.s[k]*A[n]+t.c[k]*B[n];n++}const r=R*q;k?g.lineTo(cx+r*cs[k],cy+r*sn[k]):g.moveTo(cx+r*cs[k],cy+r*sn[k])}
    g.closePath();g.fillStyle=C[(i*7+((i/5)|0))%C.length];g.fill()}
  circ(cx,cy,150,'#101b3a');circ(cx,cy,150,null,'#efe7da',3);mark(cx,cy,230)},
// Moving: every stroke runs a little way on down its own line of the flow, drawn out from where it
// began, and starts again there once it has run off the end. Each keeps its own pace, so they soon
// fall out of step; half as many again join in over the first half minute, to keep the picture as
// full as the still while some are always between runs.
'wild-flow'(){const cx=W*.66,cy=H*.48,C=['#19e6ff','#6a55c9','#ff2e88','#f0a640','#ffd166','#efe7da'];
  still('ground',()=>{fill('#0b0a12');glow(cx,cy,800,'#6a55c9',.16)});
  const strokes=memo('strokes',()=>{const f=field(33),f2=field(71),out=[],moving=KEEP||TM;seed=3;const n=2200*W*H/921600;
    for(let i=0;i<n*(moving?1.4:1);i++){let x=rr(-60,W+60),y=rr(-60,H+60);const c=ramp(C,(f2(x*.6,y*.6)+2.6)/5.2+rr(-.06,.06)),steps=rr(40,150)|0,lw=Math.pow(rnd(),2)*4.5+.8,al=rr(.55,1);
      if(Math.hypot(x-cx,y-cy)<200)continue;const max=moving?(steps*1.6|0)+20:steps,p=new Float32Array(2*max+2);p[0]=x;p[1]=y;let m=1;
      for(let k=0;k<max;k++){const a=f(x,y)*1.25,dx=x-cx,dy=y-cy,dd=Math.hypot(dx,dy),t=Math.exp(-dd/420),vx=Math.cos(a)*(1-t)-dy/dd*t,vy=Math.sin(a)*(1-t)+dx/dd*t,l=Math.hypot(vx,vy)||1;x+=vx/l*4;y+=vy/l*4;if(Math.hypot(x-cx,y-cy)<190)break;p[2*m]=x;p[2*m+1]=y;m++}
      out.push({p,m,steps,c,lw,al,rate:2.5+hash(i)*3.5,late:i>=n,at:hash(i+9001)})}return out});
  // Played, a stroke is drawn through every third of its points with plain joins: a third of the work, and the same to look at.
  const hop=KEEP?3:1;g.lineCap='round';g.lineJoin=KEEP?'bevel':'round';const come=Math.min(1,TM/30);
  for(const{p,m,steps,c,lw,al,rate,late,at}of strokes){if(m<2)continue;const cyc=m-1+steps,h=((late?at*cyc:steps)+TM*rate)%cyc,a=Math.max(0,h-steps),b=Math.min(m-1,h);if(b-a<.01)continue;
    const ia=a|0,fa=a-ia,ib=Math.min(m-2,b|0),fb=b-ib;g.beginPath();g.moveTo(p[2*ia]+(p[2*ia+2]-p[2*ia])*fa,p[2*ia+1]+(p[2*ia+3]-p[2*ia+1])*fa);
    for(let k=ia+1;k<=ib;k+=hop)g.lineTo(p[2*k],p[2*k+1]);if(fb>0||hop>1)g.lineTo(p[2*ib]+(p[2*ib+2]-p[2*ib])*fb,p[2*ib+1]+(p[2*ib+3]-p[2*ib+1])*fb);
    g.globalAlpha=late?al*come:al;g.strokeStyle=c;g.lineWidth=lw;g.stroke()}
  g.globalAlpha=1;circ(cx,cy,160,'#0b0a12');mark(cx,cy,240)},
});

function render(name,k,d=1,w=0,h=0,t=0){TM=t;H=720*d;const sc=w?h/H:k/d,cv=document.createElement('canvas');W=w?w/sc:1280*d;cv.width=w||1280*k;cv.height=w?h:720*k;const pg=g,ps=SC;g=cv.getContext('2d');SC=sc;g.scale(sc,sc);SCENES[name]();g=pg;SC=ps;W=1280;H=720;TM=0;return cv}

// ---------- time, and what a moving picture keeps between frames ----------
let TM=0,KEEP=null;
function fresh(){g.lineCap='butt';g.lineJoin='miter';g.lineWidth=1;g.globalAlpha=1;g.globalCompositeOperation='source-over';g.setLineDash([]);g.lineDashOffset=0;g.shadowBlur=0;g.shadowColor='rgba(0,0,0,0)';g.textAlign='start';g.textBaseline='alphabetic'}
function still(key,fn){
  if(!KEEP){g.save();fresh();fn();g.restore();return}
  let cv=KEEP.get('still:'+key);
  if(!cv){cv=document.createElement('canvas');cv.width=g.canvas.width;cv.height=g.canvas.height;const pg=g;g=cv.getContext('2d');g.scale(SC,SC);fn();g=pg;KEEP.set('still:'+key,cv)}
  g.save();g.setTransform(1,0,0,1,0,0);g.globalAlpha=1;g.globalCompositeOperation='source-over';g.shadowBlur=0;g.drawImage(cv,0,0);g.restore()}
function memo(key,fn){if(!KEEP)return fn();if(!KEEP.has(key))KEEP.set(key,fn());return KEEP.get(key)}
const ease=x=>x<0?0:x>1?1:x*x*(3-2*x);
const hash=n=>{let x=Math.imul(n|0,0x9E3779B1);x^=x>>>15;x=Math.imul(x,0x85EBCA6B);x^=x>>>13;return(x>>>0)/4294967296};
// How far apart the cyber logos' two colours sit: where they were drawn, but for a third of a second
// every eight or so, when they jump about.
function glitch(base){const k=Math.floor(TM/8),dt=TM-(k*8+3+hash(k*31+7)*4);return dt>0&&dt<.35?base-3+hash(Math.floor(dt/.05)+k*97)*14:base}

// The scenes the kiosk's frame plays: the twelve that were drawn for its screen.
const LIVE=['classic-paper-dark','neo-split','neo-blocks','neo-blocks-night','neo-blocks-ember','neo-sunrise','cyber-hud','neo-weave','neo-radar','cyber-topo','wild-agate','wild-flow'];
// A moving picture of a scene on a canvas of your own (its width and height are the picture's):
// frame(t) draws it at t seconds. The art keeps its size against the canvas's height, as render's
// w and h do, at d=1.
function play(name,cv){const keep=new Map(),ctx=cv.getContext('2d');
  return{frame(t){const pg=g,ps=SC,pk=KEEP;g=ctx;H=720;SC=cv.height/H;W=cv.width/SC;TM=t;KEEP=keep;g.setTransform(SC,0,0,SC,0,0);fresh();
    try{SCENES[name]()}finally{g=pg;SC=ps;KEEP=pk;TM=0;W=1280;H=720}}}}
return{names:Object.keys(SCENES),LIVE,render,play};
})();
globalThis.OutpostWallpapers=OutpostWallpapers;
