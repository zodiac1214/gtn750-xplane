// Traffic: the GTN 750 traffic page and the traffic overlay on the moving map. The plugin reads nearby
// aircraft from X-Plane's TCAS target table (/traffic): X-Plane's AI planes, and multiplayer or online
// traffic from plugins that feed TCAS. Symbols follow the usual TIS/TAS conventions:
//   hollow diamond  other traffic
//   filled diamond  proximate traffic (within 6 NM and ±1,200 ft)
//   yellow circle   traffic advisory (TA): close, or closing within 30 s, and within ±800 ft
// with the relative altitude in hundreds of feet above (traffic above) or below (traffic below) the
// symbol, and an arrow when the target climbs or descends at 500 fpm or more.
let traffic=null,trafficFailed=false;
// Outer ranges of the traffic page, each with its inner ring, in NM.
const trafficRanges=[[.75,2],[2,6],[6,12],[12,24],[24,40]];
let trafficRange=Math.min(trafficRanges.length-1,Math.max(0,Number(localStorage.getItem('gtnTrafficRange')??1)||0));
// Altitude filter: the band of relative altitudes shown, in feet. Traffic advisories are always shown.
const trafficFilters={Normal:[-2700,2700],Above:[-2700,9000],Below:[-9000,2700],Unrestricted:[-Infinity,Infinity]};
let trafficFilter=trafficFilters[localStorage.getItem('gtnTrafficFilter')]?localStorage.getItem('gtnTrafficFilter'):'Normal';
let mapTraffic=localStorage.getItem('gtnMapTraffic')!=='off';

// 'ta', 'proximate' or 'other'.
function trafficKind(t,own){
  if(t.onGround)return 'other';
  const rel=Math.abs(t.relAlt);
  if(rel<=800){
    if(t.distance<=.55)return 'ta';
    // Closest point of approach with both aircraft holding track and speed (east/north, NM and kt).
    const rad=Math.PI/180,b=t.bearing*rad;
    const px=t.distance*Math.sin(b),py=t.distance*Math.cos(b);
    const vx=t.gs*Math.sin(t.track*rad)-(own?.gs||0)*Math.sin((own?.track||0)*rad);
    const vy=t.gs*Math.cos(t.track*rad)-(own?.gs||0)*Math.cos((own?.track||0)*rad);
    const v2=vx*vx+vy*vy,hours=v2>0?-(px*vx+py*vy)/v2:-1;
    if(hours>0&&hours*3600<=30&&Math.hypot(px+vx*hours,py+vy*hours)<=.55)return 'ta';
  }
  return t.distance<=6&&rel<=1200?'proximate':'other';
}
// The targets to draw, nearest last so they draw on top; ground traffic only while the user is on the ground too.
function shownTraffic(){
  if(!traffic?.targets)return [];
  const [low,high]=trafficFilters[trafficFilter];
  return traffic.targets.map(t=>({...t,kind:trafficKind(t,traffic)}))
    .filter(t=>(!t.onGround||traffic.onGround)&&(t.kind==='ta'||t.relAlt>=low&&t.relAlt<=high))
    .sort((a,b)=>({ta:2,proximate:1,other:0}[a.kind]-{ta:2,proximate:1,other:0}[b.kind])||b.distance-a.distance);
}
function trafficSymbol(ctx,x,y,t,size=1){
  const color=t.kind==='ta'?'#ffd200':'#f2f5f7',s=7*size;
  ctx.save();ctx.translate(x,y);ctx.lineWidth=2;ctx.strokeStyle=color;ctx.fillStyle=color;
  ctx.shadowColor='rgba(0,0,0,.8)';ctx.shadowBlur=3;
  ctx.beginPath();
  if(t.kind==='ta')ctx.arc(0,0,s,0,Math.PI*2);
  else{ctx.moveTo(0,-s*1.2);ctx.lineTo(s,0);ctx.lineTo(0,s*1.2);ctx.lineTo(-s,0);ctx.closePath();}
  if(t.kind==='other'){ctx.fillStyle='#000';ctx.fill();ctx.stroke();}else ctx.fill();
  // Relative altitude in hundreds of feet: above the symbol when the target is above, below when it is below.
  const hundreds=Math.round(t.relAlt/100),above=t.relAlt>=0;
  const text=(hundreds<0?'-':'+')+String(Math.abs(hundreds)).padStart(2,'0');
  ctx.font='bold '+Math.round(14*size)+'px Arial';ctx.textAlign='center';ctx.textBaseline=above?'bottom':'top';ctx.fillStyle=color;
  ctx.fillText(text,0,above?-s*1.3:s*1.3);
  if(Math.abs(t.vs)>=500){ // climb or descent arrow to the right of the symbol
    const up=t.vs>0,ax=s+7*size,h=9*size;
    ctx.beginPath();ctx.moveTo(ax,up?h:-h);ctx.lineTo(ax,up?-h:h);ctx.stroke();
    ctx.beginPath();ctx.moveTo(ax-4*size,up?-h+5*size:h-5*size);ctx.lineTo(ax,up?-h:h);ctx.lineTo(ax+4*size,up?-h+5*size:h-5*size);ctx.stroke();
  }
  ctx.restore();
}
function ownShip(ctx,x,y,scale){
  ctx.save();ctx.translate(x,y);ctx.scale(scale,scale);
  ctx.beginPath();for(const [i,[a,b]] of [[0,-11],[2,-2],[10,3],[10,5],[2,3],[2,8],[5,10],[0,9],[-5,10],[-2,8],[-2,3],[-10,5],[-10,3],[-2,-2]].entries())ctx[i?'lineTo':'moveTo'](a,b);
  ctx.closePath();ctx.strokeStyle='#2a3338';ctx.lineWidth=1.2;ctx.stroke();ctx.fillStyle='#f4f6f8';ctx.fill();ctx.restore();
}

function trafficPage(screen){
  screen.className='trafficPage';
  const cv=document.createElement('canvas');cv.id='trafficView';cv.setAttribute('aria-label','Traffic display');cv.setAttribute('role','img');
  const list=document.createElement('p');list.id='trafficList';list.className='srOnly';list.setAttribute('aria-live','polite');
  screen.append(cv,list);
  el('softkeys').classList.add('zoomKeys');
  el('rangeIn').onclick=()=>zoomTraffic(-1);el('rangeOut').onclick=()=>zoomTraffic(1);
  // The altitude filter key on the display, as the unit's touch keys: a tap steps to the next band.
  const filter=document.createElement('button');filter.id='trafficFilter';
  const show=()=>{filter.replaceChildren(document.createElement('small'),document.createElement('strong'));
    filter.firstChild.textContent='Altitude Filter';filter.lastChild.textContent=trafficFilter;filter.setAttribute('aria-label','Altitude filter: '+trafficFilter);};
  filter.onclick=()=>{
    const names=Object.keys(trafficFilters);trafficFilter=names[(names.indexOf(trafficFilter)+1)%names.length];
    localStorage.setItem('gtnTrafficFilter',trafficFilter);show();drawTraffic();
  };
  show();screen.append(filter);
  drawTraffic();
  return true;
}
function zoomTraffic(step){
  trafficRange=Math.max(0,Math.min(trafficRanges.length-1,trafficRange+step));
  localStorage.setItem('gtnTrafficRange',String(trafficRange));drawTraffic();
}
function drawTraffic(){
  const cv=document.getElementById('trafficView');if(!cv)return;
  const {w,h,dpr}=canvasSize(cv);if(w<1||h<1)return;
  if(cv.width!==Math.round(w*dpr)||cv.height!==Math.round(h*dpr)){cv.width=Math.round(w*dpr);cv.height=Math.round(h*dpr);}
  const ctx=cv.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.fillStyle='#000';ctx.fillRect(0,0,w,h);
  const [inner,outer]=trafficRanges[trafficRange];
  const cx=w/2,cy=h/2,radius=Math.min(w,h)/2-22,scale=radius/outer;
  const heading=traffic?.heading??0,rad=Math.PI/180;
  // Heading-up compass ring, the inner ring dashed, with their ranges.
  ctx.strokeStyle='#d8dde2';ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(cx,cy,radius,0,Math.PI*2);ctx.stroke();
  ctx.setLineDash([6,6]);ctx.beginPath();ctx.arc(cx,cy,inner*scale,0,Math.PI*2);ctx.stroke();ctx.setLineDash([]);
  ctx.font='bold 13px Arial';ctx.textAlign='center';ctx.textBaseline='middle';
  for(let deg=0;deg<360;deg+=30){
    const a=(deg-heading)*rad,dx=Math.sin(a),dy=-Math.cos(a);
    ctx.beginPath();ctx.moveTo(cx+dx*radius,cy+dy*radius);ctx.lineTo(cx+dx*(radius-(deg%90?6:10)),cy+dy*(radius-(deg%90?6:10)));ctx.stroke();
    if(deg%90===0){ctx.fillStyle='#fff';ctx.fillText(['N','E','S','W'][deg/90],cx+dx*(radius-20),cy+dy*(radius-20));}
  }
  // Lubber line and heading box at the top of the ring.
  ctx.beginPath();ctx.moveTo(cx,cy-radius-2);ctx.lineTo(cx-6,cy-radius-12);ctx.lineTo(cx+6,cy-radius-12);ctx.closePath();ctx.fillStyle='#fff';ctx.fill();
  ctx.font='bold 12px Arial';ctx.fillStyle='#d8dde2';ctx.textAlign='left';
  const label=nm=>(nm<1?String(nm).replace(/^0/,''):nm)+' NM';
  ctx.fillText(label(outer),cx+radius*.72+4,cy-radius*.72);ctx.fillText(label(inner),cx+inner*scale*.72+4,cy-inner*scale*.72);
  ownShip(ctx,cx,cy,1.3);
  // Status, altitude filter and the TRAFFIC annunciation.
  ctx.font='bold 15px Arial';ctx.textBaseline='top';ctx.textAlign='left';
  const status=trafficFailed||!traffic?['NO DATA','#ffd200']:traffic.available?['TRAFFIC OPERATING','#3ee06d']:['TRAFFIC UNAVAILABLE','#ffd200'];
  ctx.fillStyle=status[1];ctx.fillText(status[0],8,6);
  const shown=shownTraffic(),list=document.getElementById('trafficList');
  if(shown.some(t=>t.kind==='ta')){
    ctx.font='bold 18px Arial';ctx.textAlign='center';const tw=ctx.measureText('TRAFFIC').width+16;
    ctx.fillStyle='#ffd200';ctx.fillRect(8,h-32,tw,24);ctx.fillStyle='#000';ctx.textBaseline='middle';ctx.fillText('TRAFFIC',8+tw/2,h-20);
  }
  for(const t of shown){
    const a=(t.bearing-heading)*rad,d=t.distance*scale;
    if(d>radius){ // off scale: a traffic advisory shows as half a circle on the ring, the rest are left out
      if(t.kind!=='ta')continue;
      const x=cx+Math.sin(a)*radius,y=cy-Math.cos(a)*radius;
      ctx.save();ctx.beginPath();ctx.arc(cx,cy,radius,0,Math.PI*2);ctx.clip();trafficSymbol(ctx,x,y,t);ctx.restore();continue;
    }
    trafficSymbol(ctx,cx+Math.sin(a)*d,cy-Math.cos(a)*d,t);
  }
  if(list)list.textContent=shown.length?shown.slice().reverse().map(t=>`${t.id||'Traffic'} ${t.kind==='ta'?'traffic advisory, ':''}${t.distance.toFixed(1)} NM, ${t.relAlt>=0?'+':''}${Math.round(t.relAlt/100)*100} ft`).join('; '):'No traffic';
}
// The traffic overlay of the moving map, drawn by drawMap() with its own projection.
function drawMapTraffic(ctx,point,rotation,w,h){
  if(!mapTraffic)return;
  for(const t of shownTraffic()){
    const [x,y]=point(t.lat,t.lon);
    if(x<-10||x>w+10||y<-10||y>h+10)continue;
    trafficSymbol(ctx,x,y,t,.9);
  }
}
async function pollTraffic(){
  const watching=page==='Traffic'||page==='Map'&&mapTraffic;
  if(watching&&!document.hidden){
    try{
      const r=await fetch('/traffic',{cache:'no-store',signal:AbortSignal.timeout(2500)});
      if(!r.ok)throw Error();
      traffic=await r.json();trafficFailed=false;
    }catch{traffic=null;trafficFailed=true;}
    if(page==='Traffic')drawTraffic();else if(page==='Map')drawMap();
  }
  setTimeout(pollTraffic,watching?1000:500);
}
addEventListener('DOMContentLoaded',pollTraffic);
