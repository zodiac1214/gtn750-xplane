// A function of the real unit that this panel does not provide: shown dimmed, and a touch says so
// in the feedback toast instead of doing nothing. Returns the button.
function notAvailable(b,name){
  name=(name||b.getAttribute('aria-label')||b.textContent).replace(/\s+/g,' ').trim();
  b.disabled=false;b.classList.add('na');b.setAttribute('aria-disabled','true');
  const text=name+' is not available in this panel.';
  b.title=text;b.dataset.na=name;
  b.onclick=e=>{
    e?.preventDefault();
    const m=document.getElementById('feedback');m.textContent=text;
    clearTimeout(notAvailable.timer);notAvailable.timer=setTimeout(()=>{if(m.textContent===text)m.textContent='';},3500);
  };
  return b;
}
const windFields = [
  ['alt','Indicated altitude · ft',-1500,40000], ['baro','Barometer · inHg',25,35],
  ['cas','Calibrated airspeed · kt',1,400], ['tat','Total air temperature · °C',-80,60],
  ['trk','Track · °',0,360], ['hdg','Heading · °',0,360], ['gs','Ground speed · kt',0,500]
];
// How the trainer captions each key: caption, unit, blank mask; `sign` and `dot` enable ± and . on its keypad.
const windMeta = {
  alt:{caption:'Indicated ALT',unit:'FT',blank:'_____',sign:true}, baro:{caption:'BARO',unit:'IN',blank:'__.__',dot:true},
  cas:{caption:'CAS',unit:'KT',blank:'___'}, tat:{caption:'TAT',unit:'°C',blank:'___',sign:true},
  trk:{caption:'TRK',unit:'°',blank:'___'}, hdg:{caption:'HDG',unit:'°',blank:'___'}, gs:{caption:'Ground Speed',unit:'KT',blank:'___'}
};
const windValues = {};
function windResult({alt,baro,cas,tat,trk,hdg,gs}) {
  const pressure = baro/29.92126 * (1-0.0065*alt*0.3048/288.15)**5.25588;
  const impact = (1+0.2*(cas/661.4788)**2)**3.5-1;
  const mach = Math.sqrt(5*((1+impact/pressure)**(2/7)-1));
  const temp = (tat+273.15)/(1+0.2*mach**2)/288.15;
  const tas = 661.4788*mach*Math.sqrt(temp);
  const densityAlt = (1-(pressure/temp)**(1/4.25588))*288.15/0.0065/0.3048;
  const rad = Math.PI/180;
  const east = tas*Math.sin(hdg*rad)-gs*Math.sin(trk*rad);
  const north = tas*Math.cos(hdg*rad)-gs*Math.cos(trk*rad);
  const speed = Math.hypot(east,north);
  return {tas,densityAlt,speed,from:(Math.atan2(east,north)/rad+360)%360,
    head:east*Math.sin(hdg*rad)+north*Math.cos(hdg*rad)};
}
let useWindSensors=false, windEdit;
// Utilities menu as trainer tiles; tools this panel does not have are marked not available.
function utilities(grid,button){
  grid.classList.add('utilTiles');
  for(const [label,next] of [['VCALC','VCALC'],['Trip Planning'],['Fuel Planning','Fuel Planning'],['DALT / TAS / Winds','DALT / TAS / Winds'],
    ['RAIM Prediction'],['Flight Timers','Flight Timers'],['Scheduled Messages'],['Checklists'],['Logs'],['Clean Screen']]){
    const tile=button(label,()=>go(next));tile.dataset.tile=label;
    if(!next)notAvailable(tile);
  }
}
function winds(screen,grid) {
  el('title').textContent='Utilities – DALT / TAS / Winds';
  grid.classList.add('windsGrid');
  const sensed=useWindSensors && aircraft ? {alt:aircraft.senseAlt,hdg:aircraft.senseHdg,trk:aircraft.senseTrk,gs:aircraft.senseGs*1.943844} : {};
  const values={...windValues,...sensed};
  const sensor=document.createElement('button');sensor.textContent='Use Sensor Data';sensor.className='windSensor';
  sensor.setAttribute('aria-pressed',String(useWindSensors));
  sensor.onclick=()=>{useWindSensors=!useWindSensors;render();};
  const keys={};
  for(const [k,name,min,max] of windFields) {
    const m=windMeta[k],key=document.createElement('div'),cap=document.createElement('small'),input=document.createElement('input');
    key.className='windKey';key.dataset.key=k;cap.textContent=m.caption;
    input.type='number';input.min=min;input.max=max;input.step='any';input.inputMode='none';input.placeholder=m.blank;
    input.setAttribute('aria-label',name);
    input.disabled=k in sensed;input.value=input.disabled ? Math.round(sensed[k]) : windValues[k] ?? '';
    const unit=document.createElement('i');unit.textContent=m.unit;if(m.unit==='°')unit.className='deg';
    const value=document.createElement('span');
    if(k==='trk'||k==='hdg'){
      // Course values read as three digits (005) on the unit; the number input keeps the plain value.
      const wrap=document.createElement('span'),shown=document.createElement('b');wrap.className='numWrap';shown.className='padded';shown.setAttribute('aria-hidden','true');
      const paint=()=>{shown.textContent=input.value!==''&&Number.isFinite(+input.value)?String(Math.round(+input.value)).padStart(3,'0'):'';};
      input.classList.add('padHold');input.addEventListener('input',paint);paint();wrap.append(input,shown);value.append(wrap,unit);
    }else value.append(input,unit);
    key.append(cap,value);keys[k]=key;
    key.onclick=()=>{if(input.disabled)return;windEdit=k;go('Winds Entry');};
    input.oninput=()=>{values[k]=windValues[k]=input.validity.valid?input.valueAsNumber:NaN;update();};
  }
  const note=document.createElement('p');note.className='windNote';note.textContent='FOR PLANNING PURPOSES ONLY';
  grid.append(note,keys.alt,keys.baro,sensor,keys.cas,keys.tat,keys.trk,keys.hdg,keys.gs);
  // Results in the trainer's caption-over-value form; the sentence stays in a live region for screen readers.
  const out=document.createElement('p');out.className='srOnly';out.setAttribute('aria-live','polite');
  const results=document.createElement('div');results.className='windResults';
  const cell=(caption,unit)=>{
    const c=document.createElement('div'),s=document.createElement('small'),v=document.createElement('b'),u=document.createElement('i');
    u.textContent=unit;if(unit==='°')u.className='deg';c.append(s,v,u);s.textContent=caption;results.append(c);return {c,s,v,u};
  };
  const r={dalt:cell('Density ALT','FT'),tas:cell('TAS','KT'),dir:cell('Wind Direction','°'),spd:cell('Wind Speed','KT'),head:cell('Head Wind Component','KT')};
  for(const [n,c] of Object.entries(r))c.c.className='windRes '+n;
  screen.append(results,out);
  function update() {
    for(const [n,mask] of [['dalt','_____'],['tas','___'],['dir','___'],['spd','___'],['head','___']])r[n].v.textContent=mask;
    r.head.s.textContent='Head Wind Component';
    if (useWindSensors && !aircraft) {out.textContent="X-Plane sensor data unavailable.";return;}
    if (windFields.some(([k])=>!Number.isFinite(values[k]))) {out.textContent='Enter all seven fields.';return;}
    const w=windResult(values), round=Math.round;
    const dir=round(w.from)%360 || 360;
    out.textContent='Density altitude '+round(w.densityAlt)+' ft · TAS '+round(w.tas)+' kt · Wind '+
      (round(w.speed) ? 'from '+dir+'° at '+round(w.speed)+' kt' : 'calm')+
      ' · '+Math.abs(round(w.head))+' kt '+(w.head<0?'tailwind':'headwind');
    r.dalt.v.textContent=round(w.densityAlt);r.tas.v.textContent=round(w.tas);
    r.dir.v.textContent=round(w.speed)?String(dir).padStart(3,'0'):'---';r.spd.v.textContent=round(w.speed);
    r.head.s.textContent=w.head<0?'Tail Wind Component':'Head Wind Component';r.head.v.textContent=Math.abs(round(w.head));
  }
  update();
}
// Keypad for one wind field; Enter stores it and returns to the page.
function windsEntry(screen){
  const k=windEdit,field=windFields.find(f=>f[0]===k);
  if(!field){page='DALT / TAS / Winds';render();return;}
  const [,,min,max]=field,m=windMeta[k],st={fresh:true};
  const input=document.createElement('input');input.value=windValues[k]??'';input.setAttribute('aria-label',m.caption+' entry');
  const valid=()=>input.value!=='' && Number.isFinite(Number(input.value)) && Number(input.value)>=min && Number(input.value)<=max;
  const sign=document.createElement('button');sign.type='button';sign.className='padSign';sign.textContent='+/-';sign.setAttribute('aria-label','Plus or minus');
  sign.onclick=()=>{input.value=input.value.startsWith('-')?input.value.slice(1):'-'+input.value;input.dispatchEvent(new Event('input'));};
  keypad(screen,input,{title:m.caption+' ('+m.unit+')',numeric:true,dot:m.dot,ok:valid,
    enter:()=>{windValues[k]=Number(input.value);el('back').click();},extra:m.sign?sign:undefined});
  freshEntry(input,st,v=>v.replace(m.sign?/[^\d.-]|(?!^)-/g:/[^\d.]/g,'').replace(/(\..*)\./,'$1').slice(0,8));
  const enter=el('pageKey');input.addEventListener('input',()=>{enter.disabled=!valid();});
}
let trackUp=localStorage.getItem("gtnMapOrientation")!=="north",lastTrack=null;
let mapRange=20, positionFix,shorelines=[];
// Selectable ranges of the GTN map, in NM. The range ring is drawn at the selected value.
const mapRanges=[250,400,500,750,1000,1500,2500].map(ft=>ft/6076.115).concat([.5,.75,1,1.5,2.5,4,5,7.5,10,15,25,40,50,75,100,150,250]);
let rangeIndex=Math.min(mapRanges.length-1,Math.max(0,Number(localStorage.getItem('gtnMapRange')??15)||0));
function zoomMap(step){
  rangeIndex=Math.max(0,Math.min(mapRanges.length-1,rangeIndex+step));
  localStorage.setItem('gtnMapRange',rangeIndex);drawMap();
}
const rangeLabel=nm=>nm<.45?Math.round(nm*6076.115/50)*50+' FT':Number(nm.toFixed(2))+' NM';
// Racetrack for a hold: inbound course (true) to the fix, turns to the given side.
function holdPath(lat,lon,course,turn,legNm,radiusNm){
  const c=course*Math.PI/180,d=[Math.sin(c),Math.cos(c)],side=turn==='L'?-1:1,r=[side*d[1],-side*d[0]];
  const pts=[[-legNm*d[0],-legNm*d[1]],[0,0]];
  const arc=(cx,cy,flip)=>{
    for(let i=1;i<=12;i++){
      const a=Math.PI*i/12,u=-Math.cos(a)*flip,v=Math.sin(a)*flip;
      pts.push([cx+radiusNm*(u*r[0]+v*d[0]),cy+radiusNm*(u*r[1]+v*d[1])]);
    }
  };
  arc(radiusNm*r[0],radiusNm*r[1],1);
  arc(radiusNm*r[0]-legNm*d[0],radiusNm*r[1]-legNm*d[1],-1);
  const cos=Math.max(.025,Math.cos(lat*Math.PI/180));
  return pts.map(([x,y])=>[lat+y/60,lon+x/60/cos]);
}
function holdGeometry(leg,coord){
  const kt=aircraft?.senseGs*1.94384>60?aircraft.senseGs*1.94384:100;
  const radius=kt/165; // calibrated to the X-Plane G1000 hold (1.3 NM wide at 107 kt); standard rate would be kt/188
  return holdPath(coord[0],coord[1],(leg.course??0)-(aircraft?.magVar??0),leg.turn,leg.nm??(leg.minutes??1)*kt/60,radius);
}
// Flat-earth helpers for procedure geometry (distances of tens of NM at most).
const mapOffset=(p,bearing,nm)=>{const c=bearing*Math.PI/180;return [p[0]+nm*Math.cos(c)/60,p[1]+nm*Math.sin(c)/60/Math.max(.025,Math.cos(p[0]*Math.PI/180))];};
const mapBearing=(p,q)=>{const dy=(q[0]-p[0])*60,dx=(q[1]-p[1])*60*Math.max(.025,Math.cos(p[0]*Math.PI/180));return {brg:(Math.atan2(dx,dy)*180/Math.PI+360)%360,nm:Math.hypot(dx,dy)};};
// Points on an arc about `centre` from bearing b0 sweeping `sweep` degrees (+ clockwise); radius runs from r0 to r1.
function mapArc(centre,r0,r1,b0,sweep){
  const n=Math.max(2,Math.ceil(Math.abs(sweep)/4)),pts=[];
  for(let i=0;i<=n;i++)pts.push(mapOffset(centre,b0+sweep*i/n,r0+(r1-r0)*i/n));
  return pts;
}
const mapSweep=(b0,b1,turn)=>{const cw=((b1-b0)%360+360)%360;return turn==='L'?cw-360||-360:turn==='R'?cw:(cw>180?cw-360:cw);};
// Procedure turn: out along the course, 45 degree barb to the coded side, 180 degree turn back, intercept inbound.
function procedureTurn(fix,course,turn,dist){
  const t=turn==='L'?-1:1,out=Math.min(dist||5,5),r=.8,deg=Math.PI/180;
  const dir=h=>[Math.sin(h*deg),Math.cos(h*deg)],right=h=>[Math.cos(h*deg),-Math.sin(h*deg)];
  const add=(p,v,k)=>[p[0]+v[0]*k,p[1]+v[1]*k];
  const p1=add([0,0],dir(course),out),h2=course+45*t,p2=add(p1,dir(h2),2),s=-t;
  const centre=add(p2,right(h2),r*s),pts=[[0,0],p1,p2];
  for(let a=20;a<=180;a+=20)pts.push(add(centre,right(h2+s*a),-r*s));
  const p3=pts.at(-1),d=dir(h2+s*180),b=dir(course),det=d[0]*b[1]-d[1]*b[0];
  if(Math.abs(det)>.05){const k=(-p3[0]*b[1]+p3[1]*b[0])/det;if(k>0)pts.push(add(p3,d,k));}
  pts.push([0,0]);
  const cos=Math.max(.025,Math.cos(fix[0]*deg));
  return pts.map(([x,y])=>[fix[0]+y/60,fix[1]+x/60/cos]);
}
// Points of a procedure for drawing: [{pts:[[lat,lon]...],missed,hold,index}]; `paths.end` is where the last leg stopped.
function procedurePaths(route,nav,start=null){
  const paths=[],mag=aircraft?.magVar??0;let prev=start,missed=false;
  route.forEach((leg,index)=>{
    const coord=nav.coords[leg.fix],type=leg.type,course=leg.course!=null?leg.course-mag:null;
    const add=(pts,extra)=>paths.push({pts,missed,index,...extra});
    const stub=nm=>{if(prev&&course!=null){const end=mapOffset(prev,course,nm);add([prev,end]);prev=end;}};
    if(type[0]==='H'&&coord){add(holdGeometry(leg,coord),{hold:true});prev=coord;}
    else if(type==='RF'&&coord&&prev&&leg.center?.lat!=null){
      const c=[leg.center.lat,leg.center.lon],a=mapBearing(c,prev),b=mapBearing(c,coord);
      add([prev,...mapArc(c,a.nm,b.nm,a.brg,mapSweep(a.brg,b.brg,leg.turn)),coord]);prev=coord;
    }else if(type==='AF'&&coord&&prev&&leg.navaid?.lat!=null){
      const c=[leg.navaid.lat,leg.navaid.lon],a=mapBearing(c,prev),b=mapBearing(c,coord),r=leg.radius??b.nm;
      add([prev,...mapArc(c,r,r,a.brg,mapSweep(a.brg,b.brg,leg.turn)),coord]);prev=coord;
    }else if(type==='PI'&&coord&&course!=null){
      if(prev&&mapBearing(prev,coord).nm>.05)add([prev,coord]);
      add(procedureTurn(coord,course,leg.turn,leg.dist));prev=coord;
    }else if((type==='FD'||type==='FC')&&coord){
      if(prev&&mapBearing(prev,coord).nm>.05)add([prev,coord]);
      prev=coord;if(course!=null&&leg.dist)stub(leg.dist);
    }else if(type==='FA'&&coord){
      if(prev&&mapBearing(prev,coord).nm>.05)add([prev,coord]);
      prev=coord;stub(1.5);
    }else if(coord&&['TF','DF','CF','IF'].includes(type)){
      if(prev&&type!=='IF')add([prev,coord]);
      prev=coord;
    }else if(['CA','VA','CD','VD'].includes(type)&&!coord)stub(1.5); // ponytail: fixed 1.5 NM stub; use the GPS pseudo-waypoint if exact length matters
    else if(type==='VM'&&!coord)stub(3);
    else if(['CI','VI','CR','VR'].includes(type)&&!coord){/* intercepts the next leg: keep going from here */}
    else if(coord&&prev&&type!=='IF'&&type[0]!=='H'){add([prev,coord]);prev=coord;}
    else prev=coord||null;
    if(leg.role==='M')missed=true;
  });
  paths.end=prev;
  return paths;
}
const near=(p,q,e=.004)=>{const a=Array.isArray(q)?q:[q.lat,q.lon];return Math.abs(p[0]-a[0])+Math.abs(p[1]-a[1])<e;};
// SID or STAR of the loaded plan as drawable geometry (null until /terminal has answered or when it is not loaded).
const terminalCache=new Map();
function terminalGeometry(family){
  const f=flightRoute?.fields||{},name=f[family],airport=f[family==='SID'?'ADEP':'ADES'];
  if(!name||!airport)return null;
  const key=airport+'/'+family;
  if(!terminalCache.has(key)){
    terminalCache.set(key,null);
    fetch('/terminal?'+new URLSearchParams({airport,family})).then(r=>r.ok?r.json():Promise.reject()).then(v=>{terminalCache.set(key,v);drawMap();}).catch(()=>setTimeout(()=>terminalCache.delete(key),30000));
  }
  const proc=terminalCache.get(key)?.[name];
  if(!proc)return null;
  const rwName=f[family==='SID'?'DEPRWY':'DESRWY']||'',rw=proc.runways[rwName]??proc.runways['RW'+rwName]??[];
  const tr=proc.transitions[f[family+'TRANS']]||[];
  const seq=family==='SID'?[...rw,...proc.common,...tr]:[...tr,...proc.common,...rw];
  const nav={coords:proc.coords},start=family==='SID'?proc.coords['RW'+rwName.replace(/^RW/,'')]??null:null;
  const paths=procedurePaths(seq,nav,start);
  return {paths,coords:proc.coords,ids:new Set(seq.map(l=>l.fix).filter(id=>proc.coords[id]&&!/^RW/.test(id))),seq};
}
const mapLand='#417b41',mapWater='#000083';
// While a hold is flown the GPS's active fix is an internal racetrack waypoint (H02D); the pilot sees the hold fix instead (the leg before the run of H rows).
const racetrackId=/^H\d\d[A-Z]$/;
function holdFixLeg(fix){
  if(!racetrackId.test(fix||''))return null;
  const rows=flightRoute?.legs||[];let i=rows.findIndex(r=>r.id===fix);
  if(i<0)return null;
  while(i>0&&racetrackId.test(rows[i-1].id))i--;
  return i>0?rows[i-1]:null;
}
const shownFix=fix=>holdFixLeg(fix)?.id??fix;
let previewZoom=1; // In/Out softkeys of the preview pages: 1 = fitted, halved/doubled per press
function zoomPreview(step,redraw){previewZoom=Math.max(1/16,Math.min(16,previewZoom*(step<0?.5:2)));redraw();}
// Centre and half-spans (NM) that fit a preview's paths; `min` is the smallest half-height shown.
function previewFit(id,coords,paths,seq,home,min){
  const pts=paths.flatMap(q=>q.pts);if(home)pts.push(home);
  if(!pts.length)return {id,coords,paths,seq,home,min,center:positionFix?[positionFix.lat,positionFix.lon]:null,dx:0,dy:0};
  const lats=pts.map(q=>q[0]),lons=pts.map(q=>q[1]),mid=[(Math.min(...lats)+Math.max(...lats))/2,(Math.min(...lons)+Math.max(...lons))/2];
  return {id,coords,paths,seq,home,min,center:mid,dy:(Math.max(...lats)-Math.min(...lats))*30,dx:(Math.max(...lons)-Math.min(...lons))*30*Math.cos(mid[0]*Math.PI/180)};
}
// Hold at Waypoint preview: the racetrack (cyan) and the line through the fix on the inbound course (white).
function holdPreview(){
  const h=holdForm,p=h.point,kt=holdSpeed(),leg=h.minutes*kt/60,inbound=h.dir==='Inbound'?h.course:(h.course+180)%360,tc=inbound-(aircraft?.magVar??0),fix=[p.lat,p.lon];
  const paths=[{pts:[mapOffset(fix,tc+180,leg*1.5),mapOffset(fix,tc,leg*.8)],color:'#fff',width:3},{pts:holdPath(p.lat,p.lon,tc,h.turn,leg,kt/165),color:'#1fe4f4',width:2,hold:true}];
  return previewFit(p.id,{[p.id]:fix},paths,[],null,.5);
}
// Fitted geometry of the SID/STAR chosen on the Departure/Arrival page (terminalForm), for the preview map.
function terminalPreview(){
  const t=terminalForm,proc=t?.options?.[t.name],up=t.family==='SID',home=t.airportPoint?[t.airportPoint.lat,t.airportPoint.lon]:null,coords={};
  let paths=[],seq=[];
  if(proc){
    const rw=proc.runways[t.rw]||[],tr=proc.transitions[t.transition]||[];
    seq=up?[...rw,...proc.common,...tr]:[...tr,...proc.common,...rw];
    paths=procedurePaths(seq,{coords:proc.coords},up?proc.coords['RW'+t.rw.replace(/^RW/,'')]??null:null);
    for(const l of seq)if(l.fix&&proc.coords[l.fix]&&!/^RW/.test(l.fix))coords[l.fix]=proc.coords[l.fix];
  }
  return previewFit(t.airport,coords,paths,seq,home,1.5);
}
fetch('/coast.json').then(r=>r.json()).then(v=>{shorelines=v;drawMap();}).catch(()=>{});
// Size to draw a canvas at, and its pixels per unit of that size. In the cockpit the whole page is scaled (bezel.js):
// drawings keep the GTN's own pixels there and only get sharper.
let panelScale=1;
function canvasSize(canvas){
  const box=canvas.getBoundingClientRect();
  return {w:Math.round(box.width/panelScale),h:Math.round(box.height/panelScale),dpr:(devicePixelRatio||1)*panelScale};
}
function drawMap() {
  const canvas=document.getElementById('movingMap');
  if(!canvas || (!positionFix && !data?.coords)) return;
  const {w,h,dpr}=canvasSize(canvas);
  if(w<1||h<1)return;
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
  }
  const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);
  const preview=canvas.dataset.preview==='true';
  const displayed=plan ?? gpsPlan;
  const kindOf=canvas.dataset.terminal,term=preview&&kindOf?(kindOf==='hold'?holdPreview():kindOf==='wpt'?wptPreview():terminalPreview()):null;
  const nav=term?{coords:term.coords,airport:term.id}:(preview?data:(displayed?.nav ?? data)) ?? {coords:{},airport:''};
  const center=term?term.center:(!preview && positionFix ? [positionFix.lat,positionFix.lon] : null) ?? nav.coords[nav.runway] ?? (Number.isFinite(nav.datum_lat) && Number.isFinite(nav.datum_lon) ? [nav.datum_lat,nav.datum_lon] : Object.values(nav.coords)[0]);
  if(!center){ctx.clearRect(0,0,w,h);ctx.fillStyle="white";ctx.fillText("No mapped procedure for "+nav.airport,12,24);return;}
  const ringRadius=Math.min(w,h)*.36,ringNm=preview?null:(typeof weatherRing==='function'&&weatherRing())||mapRanges[rangeIndex];
  mapRange=ringNm?ringNm*h/(2*ringRadius):term?Math.max(term.min,term.dy,term.dx*h/w)*1.6*previewZoom:12*previewZoom;
  const [lat,lon]=center, scale=h/(2*mapRange);
  const cos=Math.max(.025,Math.cos(lat*Math.PI/180));
  if(!preview && aircraft?.senseGs>.5 && Number.isFinite(aircraft.trueTrack))lastTrack=aircraft.trueTrack;
  const rotation=(!preview && trackUp?(lastTrack??positionFix?.heading??0):0)*Math.PI/180;
  const cr=Math.cos(rotation),sr=Math.sin(rotation);
  const extentLat=mapRange/60*(Math.abs(cr)+w/h*Math.abs(sr));
  const extentLon=mapRange/60/cos*(Math.abs(sr)+w/h*Math.abs(cr));
  function xy(a,b){
    const east=(b-lon)*60*cos*scale,north=(a-lat)*60*scale;
    return [w/2+east*cr-north*sr,h/2-east*sr-north*cr];
  }
  function point(a,b){return xy(a,lon+((b-lon+540)%360)-180);}
  // Flat Garmin basemap: green land, deep-blue water. Water polygons and an elevation tint draw it; the widest ranges only have coast lines (islands filled).
  ctx.fillStyle=mapRange>140?mapWater:mapLand;ctx.fillRect(0,0,w,h);
  if(mapRange>140){
    const land=new Path2D(),coast=new Path2D();
    for(const [[west,south,east,north],line] of shorelines){
      if(north<lat-extentLat || south>lat+extentLat || east<lon-extentLon || west>lon+extentLon) continue;
      const path=line[0]+''===line.at(-1)+''?land:coast; // open coast chunks are only outlined, not filled
      line.forEach(([b,a],i)=>path[i?'lineTo':'moveTo'](...xy(a,b)));
    }
    ctx.fillStyle=mapLand;ctx.fill(land,'evenodd');ctx.strokeStyle='#6fae6f';ctx.lineWidth=1;ctx.stroke(land);ctx.stroke(coast);
  }
  const nearby=drawGeography(ctx,lat,lon,extentLat,extentLon,xy);
  if(!preview&&typeof drawMapWeather==='function')drawMapWeather(ctx,point,w,h);
  const transition=preview?selection:(displayed?.transition ?? selection);
  const route=transition&&!term?legs(transition,nav):[];
  const paths=term?term.paths:procedurePaths(route,nav);
  const trace=pts=>{ctx.beginPath();pts.forEach((p,i)=>ctx[i?'lineTo':'moveTo'](...point(...p)));ctx.stroke();};
  for(const path of paths){
    ctx.strokeStyle=preview?path.color||(path.missed?'#8b9096':'#fff'):'#d5dce3';ctx.lineWidth=path.width||(path.missed?1.5:preview?4:2);
    ctx.setLineDash(path.missed&&!path.hold?[6,4]:[]);trace(path.pts);
  }
  ctx.setLineDash([]);
  const holdName=/^H\d\d[A-Z]$/;
  let routeLine=[],terminalPaths=[];
  if(!preview && coupled && flightRoute?.legs){
    // The white route follows the GPS's own expanded plan; a loaded SID/STAR is replaced by its CIFP geometry.
    const primary=flightRoute.legs.filter(r=>r.segment===0).sort((a,b)=>a.index-b.index);
    const line=primary.length>1?primary:flightRoute.enroute;
    const run=(proc,from)=>{ // [first,last] indices of the leg run that is this procedure's fixes (small gaps allowed)
      const known=r=>proc.ids.has(r.id)&&near(proc.coords[r.id],r,.02);
      const idx=[...line.keys()];let first=-1,last=-1;
      for(const i of from>0?idx.slice().reverse():idx){
        if(known(line[i])){if(last<0)last=i;first=i;}
        else if(last>=0&&Math.abs(i-first)>2)break;
      }
      return last<0?null:[Math.min(first,last),Math.max(first,last)];
    };
    const sid=terminalGeometry('SID'),star=terminalGeometry('STAR');
    const sr=sid&&run(sid,0),tr=star&&run(star,1);
    let a=0,z=line.length-1,tail=null;
    if(sr&&(!tr||sr[1]<tr[0])){a=sr[1];terminalPaths.push(...sid.paths);}
    if(tr&&tr[0]>a){z=tr[0];tail=tr[1];terminalPaths.push(...star.paths);}
    routeLine=[line.slice(a,z+1)];
    if(tail!==null)routeLine.push(line.slice(tail));
    ctx.strokeStyle='#d5dce3';ctx.lineWidth=2;
    for(const part of routeLine){ctx.beginPath();part.forEach((r,i)=>ctx[i?'lineTo':'moveTo'](...point(r.lat,r.lon)));ctx.stroke();}
    for(const path of terminalPaths){ctx.setLineDash([]);trace(path.pts);}
    routeLine.labels=[...line,...[sid,star].filter(Boolean).flatMap(g=>g.seq.filter(l=>g.coords[l.fix]&&!/^RW/.test(l.fix)).map(l=>({id:l.fix,lat:g.coords[l.fix][0],lon:g.coords[l.fix][1]})))];
  }
  // Keep waypoint names clear of the corner data fields and the leg strip.
  const labels=preview?[]:[[0,0,125,62],[w-125,0,w,62],[0,h-72,135,h],[w-135,h-72,w,h],[w*.22,h-50,w*.78,h]];
  ctx.font='bold 15px Arial';ctx.lineJoin='round';
  // box: the trainer's white label plate with black text (route and procedure fixes); otherwise plain text with a dark halo.
  function label(x,y,id,color,box){
    const pad=box?5:2,width=ctx.measureText(id).width+2*pad;
    if(x<0||x>w||y<0||y>h)return;
    for(const dy of [-7,17,-23]){
      const left=x+6,top=y+dy-13-(box?2:0),height=box?20:16;
      if(left+width>w||top<0||top+height>h||labels.some(([l,t,r,b])=>left<r&&left+width>l&&top<b&&top+height>t))continue;
      labels.push([left,top,left+width,top+height]);
      if(box){
        ctx.beginPath();ctx.roundRect(left,top,width,height,3);ctx.fillStyle='#fff';ctx.fill();ctx.lineWidth=1.5;ctx.strokeStyle='#1c262c';ctx.stroke();
        ctx.fillStyle='#000';ctx.fillText(id,left+pad,top+height-5);
      }else{ctx.lineWidth=3;ctx.strokeStyle='#102329';ctx.strokeText(id,left+pad-2,y+dy);ctx.fillStyle=color;ctx.fillText(id,left+pad-2,y+dy);}
      break;
    }
  }
  const waypoint=(x,y)=>{ // cyan triangle, as the trainer's fix symbol
    ctx.beginPath();ctx.moveTo(x,y-6);ctx.lineTo(x+5.5,y+4);ctx.lineTo(x-5.5,y+4);ctx.closePath();
    ctx.fillStyle='#19d3ee';ctx.fill();ctx.lineWidth=1;ctx.strokeStyle='#0b3a46';ctx.stroke();
  };
  if(!preview && coupled && flightRoute){
    const named=new Set();
    for(const r of routeLine.labels||flightRoute.enroute){
      if(!r.id||holdName.test(r.id)||/^\(/.test(r.id)||named.has(r.id))continue;
      named.add(r.id);const [x,y]=point(r.lat,r.lon);if(x>=0&&x<=w&&y>=0&&y<=h)waypoint(x,y);label(x,y,r.id,'#f9cdff',true);
    }
  }
  for(const [id,coord] of Object.entries(nav.coords)){
    const [x,y]=point(...coord);waypoint(x,y);label(x,y,id,'#fff',true);
  }
  if(preview){ // altitude flags of constrained legs, then the airport itself
    const seq=term?term.seq:route;
    for(const leg of seq){
      const coord=nav.coords[leg.fix],text=(leg.constraint||'').replace(/^[+-]\s*/,'').replace(/ ?ft$/i,'');
      if(!coord||!text)continue;
      const [x,y]=point(...coord);
      ctx.font='bold 13px Arial';const tw=ctx.measureText(text).width,bw=tw+30;
      if(x<0||x>w||y<0||y>h)continue;
      ctx.beginPath();ctx.roundRect(x-bw+6,y+8,bw,22,4);ctx.fillStyle='#000';ctx.fill();ctx.lineWidth=1.5;ctx.strokeStyle='#e8edf0';ctx.stroke();
      ctx.fillStyle='#fff';ctx.fillText(text,x-bw+12,y+24);ctx.font='bold 9px Arial';ctx.fillText('FT',x-bw+12+tw+2,y+24);
      ctx.fillStyle='#9aa0a6';ctx.fillRect(x-bw+12,y+26,bw-12,2);
      ctx.font='bold 15px Arial';
    }
    if(term?.home){
      const [x,y]=point(...term.home);ctx.beginPath();ctx.arc(x,y,6,0,7);ctx.fillStyle='#2f8fe0';ctx.fill();ctx.lineWidth=1.5;ctx.strokeStyle='#fff';ctx.stroke();
      ctx.font='bold 15px Arial';label(x,y,term.id,'#000',true);
    }
  }
  for(const [id,a,b,city,kind] of preview?[]:nearby){
    if(kind && nav.coords[id]?.every((v,i)=>Math.abs(v-[a,b][i])<.0001))continue;
    const [x,y]=point(a,b);if(x<0||x>w||y<0||y>h)continue;
    if(kind){
      const radio=kind===2||kind===3;
      ctx.strokeStyle=radio?'#75dcff':'#9fe3ee';ctx.lineWidth=1.5;ctx.beginPath();
      if(radio)ctx.arc(x,y,4,0,Math.PI*2);
      else {ctx.moveTo(x,y-3);ctx.lineTo(x+3.5,y+3);ctx.lineTo(x-3.5,y+3);ctx.closePath();}
      ctx.stroke();ctx.font='bold 12px Arial';if(radio||mapRanges[rangeIndex]<=5)label(x,y,id,ctx.strokeStyle);continue;
    }
    ctx.strokeStyle=city?'#dbd4b5':'#cde6ea';ctx.lineWidth=2;ctx.beginPath();ctx.arc(x,y,city?2:4,0,7);ctx.stroke();
    ctx.font=city?'12px Arial':'bold 14px Arial';
    label(x,y,id,city?'#efe8d3':'#e3f4f7');
  }
  if(!preview && coupled && aircraft?.gpsFix && positionFix){
    const targets=(flightRoute?.legs||[]).filter(r=>r.id===aircraft.gpsFix);
    const identified=targets.length===1 || targets.length>1 && targets.every(r=>Math.abs(r.lat-targets[0].lat)+Math.abs(r.lon-targets[0].lon)<.001);
    const target=targets.find(r=>r.segment===2&&r.index===aircraft.legIndex)||(identified?targets[0]:null);
    const dto=flightRoute?.direct;
    const direct=target&&dto?.id===target.id&&Math.abs(dto.lat-target.lat)+Math.abs(dto.lon-target.lon)<.003;
    const prior=target&&flightRoute.legs.find(r=>r.segment===target.segment && r.index===target.index-1);
    const straight=target?.segment===2&&displayed?legs(displayed.transition,displayed.nav)[target.index]?.type:null;
    const origin=direct?positionFix:(target?.segment===0||['CF','TF','DF','RF','AF'].includes(straight)?prior:null);
    const curved=!direct&&origin&&[...terminalPaths,...paths].find(p=>p.pts.length>2&&!p.hold&&near(p.pts.at(-1),target));
    const holding=!direct&&target?.segment===2&&straight?.[0]==='H'&&paths.find(p=>p.hold&&p.index===target.index);
    if(holding||curved){ctx.strokeStyle='#ff37ef';ctx.lineWidth=4;trace((holding||curved).pts);}
    else if(origin){
      const [ox,oy]=point(origin.lat,origin.lon);
      ctx.beginPath();ctx.moveTo(ox,oy);
      if(direct){
        const a=origin.lat*Math.PI/180,b=target.lat*Math.PI/180,d=(target.lon-origin.lon)*Math.PI/180;
        const angle=Math.atan2(Math.sin(d)*Math.cos(b),Math.cos(a)*Math.sin(b)-Math.sin(a)*Math.cos(b)*Math.cos(d));
        const len=Math.min(Math.hypot(w,h),aircraft.distance*scale);
        if(aircraft.distance*scale>Math.hypot(w,h))ctx.lineTo(ox+Math.sin(angle-rotation)*len,oy-Math.cos(angle-rotation)*len);
        else ctx.lineTo(...point(target.lat,target.lon));
      }else ctx.lineTo(...point(target.lat,target.lon));
      ctx.strokeStyle='#ff37ef';ctx.lineWidth=4;ctx.stroke();
    }
  }
  if(!preview){
    const orient=document.getElementById('orientation');
    if(orient){orient.querySelector('b').style.transform='rotate('+(-rotation)+'rad)';orient.querySelector('i').style.transform='rotate('+rotation+'rad)';orient.querySelector('small').textContent=trackUp?'TRK UP':'N UP';}
    const radius=ringRadius;
    ctx.save();ctx.translate(w/2,h/2);ctx.strokeStyle='#eee';ctx.lineWidth=1;
    ctx.shadowColor='black';ctx.shadowBlur=2;ctx.beginPath();ctx.arc(0,0,radius,0,Math.PI*2);ctx.stroke();
    for(let deg=0;deg<360;deg+=30){
      const a=deg*Math.PI/180-rotation,dx=Math.sin(a),dy=-Math.cos(a);
      ctx.beginPath();ctx.moveTo(dx*radius,dy*radius);ctx.lineTo(dx*(radius-6),dy*(radius-6));ctx.stroke();
      if(deg%90===0){ctx.font='bold 11px Arial';ctx.textAlign='center';ctx.fillStyle='white';ctx.fillText(['N','E','S','W'][deg/90],dx*(radius-13),dy*(radius-13)+3);}
    }
    const radiusNm=radius/scale;
    ctx.font='bold 10px Arial';ctx.fillStyle='white';ctx.textAlign='right';
    ctx.fillText(rangeLabel(radiusNm),-radius*.7,-radius*.7);
    ctx.restore();
  }
  if(!preview&&typeof drawMapTraffic==='function')drawMapTraffic(ctx,point,rotation,w,h);
  if(positionFix){
    const [x,y]=point(positionFix.lat,positionFix.lon);
    ctx.save();ctx.translate(x,y);ctx.rotate((positionFix.heading||0)*Math.PI/180-rotation);if(!preview)ctx.scale(1.7,1.7);
    ctx.beginPath();for(const [i,[a,b]] of [[0,-11],[2,-2],[10,3],[10,5],[2,3],[2,8],[5,10],[0,9],[-5,10],[-2,8],[-2,3],[-10,5],[-10,3],[-2,-2]].entries())ctx[i?'lineTo':'moveTo'](a,b);
    ctx.closePath();ctx.shadowColor='rgba(0,0,0,.55)';ctx.shadowBlur=4;ctx.shadowOffsetY=2;ctx.strokeStyle='#2a3338';ctx.lineWidth=1.2;ctx.stroke();ctx.fillStyle='#f4f6f8';ctx.fill();ctx.restore();
  }
  if(preview){ // north arrow, as the trainer's preview maps show it
    ctx.save();ctx.translate(26,34);ctx.beginPath();ctx.moveTo(0,-20);ctx.lineTo(15,17);ctx.lineTo(0,9);ctx.lineTo(-15,17);ctx.closePath();
    ctx.shadowColor='rgba(0,0,0,.6)';ctx.shadowBlur=3;const g=ctx.createLinearGradient(-15,-20,15,17);g.addColorStop(0,'#f4f7fa');g.addColorStop(1,'#9fadba');ctx.fillStyle=g;ctx.fill();
    ctx.shadowBlur=0;ctx.fillStyle='#000';ctx.font='bold 13px Arial';ctx.textAlign='center';ctx.fillText('N',0,8);ctx.restore();
  }
  const desired=Math.min(w*.16,90)/scale;
  const inFeet=desired<1, units=inFeet?6076.115:1;
  const magnitude=10**Math.floor(Math.log10(desired*units));
  const length=([5,2,1].find(n=>n*magnitude<=desired*units)||1)*magnitude;
  const right=w-7,left=right-length/units*scale,bottom=h-(canvas.dataset.tight?16:78);
  ctx.save();ctx.strokeStyle='white';ctx.fillStyle='white';ctx.shadowColor='#101720';ctx.shadowBlur=3;
  ctx.beginPath();ctx.moveTo(left,bottom-4);ctx.lineTo(left,bottom);ctx.lineTo(right,bottom);ctx.lineTo(right,bottom-4);ctx.stroke();
  ctx.font='bold 12px Arial';ctx.textAlign='right';ctx.fillText(length+(inFeet?' FT':' NM'),right,bottom-6);ctx.restore();
}

const fieldNames={
  DME:'NAV1 station distance',GS:'Ground speed',DIS:'Distance to active waypoint',ETE:'Time enroute to active waypoint',
  ETA:'Arrival at active waypoint', 'DIS to Dest':'Distance to destination',
  'ETE to Dest':'Time enroute to destination','ETA at Dest':'Arrival at destination',
  'ACTV WPT':'Active waypoint',DEST:'Destination airport',BRG:'Bearing to active waypoint',
  DTK:'Desired track',TRK:'Ground track',Time:'Simulator time (UTC)',OFF:'Hide field'
};
const defaultFields=['DTK','TRK','GS','DIS'];
let mapFields=defaultFields.slice(),editFields=false,fieldSlot=0;
try{
  const saved=JSON.parse(localStorage.getItem('gtnMapFields'));
  if(Array.isArray(saved)&&saved.length===4&&saved.every(x=>Object.hasOwn(fieldNames,x)))mapFields=saved;
}catch{}
function navigationValue(field,a){
  if(!a)return '—';
  const speed=a.senseGs*1.94384449;
  const dist=a.gpsFix?a.distance:null, dest=a.destDistance;
  const distance=field.includes('Dest')?dest:dist;
  const seconds=Number.isFinite(distance)&&distance>=0&&speed>=1?distance/speed*3600:null;
  const clock=t=>new Date(Math.round(t)*1000).toISOString().slice(11,16)+'Z';
  const angle=n=>String(Math.round(n)%360||360).padStart(3,'0')+'°';
  if(field==='DME')return a.nav1HasDme && Number.isFinite(a.nav1DmeNm) && a.nav1DmeNm>=0
    ? [a.nav1DmeId,a.nav1DmeNm.toFixed(1)+' NM'].filter(Boolean).join(' ') : '—';
  if(field==='GS')return Number.isFinite(speed)?Math.round(speed)+' kt':'—';
  if(field==='DIS'||field==='DIS to Dest')return Number.isFinite(distance)&&distance>=0?distance.toFixed(1)+' NM':'—';
  if(field.startsWith('ETE')){
    if(seconds===null)return '—';
    const t=Math.round(seconds);
    return t<3600?Math.floor(t/60)+'m '+String(t%60).padStart(2,'0')+'s':Math.floor(t/3600)+'h '+Math.floor(t%3600/60)+'m';
  }
  if(field.startsWith('ETA'))return seconds!==null&&Number.isFinite(a.utc)?clock(a.utc+seconds):'—';
  if(field==='Time')return Number.isFinite(a.utc)?clock(a.utc):'—';
  if(field==='DTK')return a.gpsFix&&Number.isFinite(a.desiredTrack)?angle(a.desiredTrack):'—';
  if(field==='TRK')return speed>=1&&Number.isFinite(a.senseTrk)?angle(a.senseTrk):'—';
  if(field==='BRG')return a.gpsFix&&Number.isFinite(a.bearing)?angle(a.bearing):'—';
  if(field==='ACTV WPT')return shownFix(a.gpsFix)||'—';
  if(field==='DEST')return a.airport||'—';
  return '—';
}
function refreshMapFields(){
  const strip=document.getElementById('legStrip');
  if(strip){
    const fix=aircraft?.gpsFix,rows=flightRoute?.legs||[], matches=rows.filter(r=>r.id===fix);
    const dto=flightRoute?.direct;
    const isDirect=r=>dto?.id===r.id && (dto.index!=null
      ? dto.index===r.index && dto.segment===r.segment
      : Math.abs(dto.lat-r.lat)+Math.abs(dto.lon-r.lon)<.003);
    const active=matches.length===1?matches[0]:matches.find(isDirect)
      ||matches.find(r=>r.segment===2 && r.index===aircraft?.legIndex);
    const i=active?rows.indexOf(active):-1;
    const direct=active?isDirect(active):!!fix && dto?.id===fix;
    const [from,to,next]=strip.firstChild.children;
    const procLeg=active?.segment===2&&gpsPlan?legs(gpsPlan.transition,gpsPlan.nav)[active.index]:null;
    const inHold=!!holdFixLeg(fix),hold=procLeg?.type[0]==='H'||inHold;
    from.textContent=hold?'Hold':direct?'D→':i>0&&rows[i-1].id!==fix?rows[i-1].id+' →':'';
    from.classList.toggle('holdTag',hold);
    to.textContent=shownFix(fix)||'—';
    next.textContent=!hold&&!inHold&&i>=0 && rows[i+1]?.id?'→ '+rows[i+1].id:'';
    const pointer=strip.querySelector('i'), dots=aircraft?.gpsDots;
    pointer.hidden=!fix || !Number.isFinite(dots);
    if(!pointer.hidden)pointer.style.left=(50+Math.max(-2.5,Math.min(2.5,dots))*17)+'%';
  }
  for(const b of document.querySelectorAll('[data-map-slot]')){
    const name=mapFields[Number(b.dataset.mapSlot)];
    b.hidden=name==='OFF'&&!editFields;
    b.firstChild.textContent=name;
    const shown=navigationValue(name,aircraft),unit=shown.match(/^(.+?)\s?(kt|NM)$/);
    b.lastChild.textContent=unit?unit[1]:shown;b.lastChild.dataset.unit=unit?unit[2].toUpperCase():'';
    b.setAttribute('aria-label','Change '+['upper left','upper right','lower left','lower right'][b.dataset.mapSlot]+' field, '+name);
  }
}
const reliefTiles=new Map(),fixCells=new Map(),terrainTiles=new Map(),airportCells=new Map(),waterCells=new Map(),contextTiles=new Map();
function tileEntry(cache,key,load){
  if(!cache.has(key)){
    if(cache.size>=(cache===terrainTiles || cache===reliefTiles?10:120))cache.delete(cache.keys().next().value);
    cache.set(key,null);
    load().then(value=>{cache.set(key,value);drawMap();}).catch(()=>{
      setTimeout(()=>{if(cache.get(key)===null)cache.delete(key);},30000);
    });
  }
  return cache.get(key);
}
const layoutCache=new Map();
function drawAirportSurface(ctx,layout,xy,pixelsPerMetre){
  ctx.save();
  ctx.fillStyle='#677077';
  for(const rings of layout.pavements){
    ctx.beginPath();
    for(const ring of rings){
      if(!ring.length)continue;
      const pts=ring.map(n=>[xy(n[0],n[1]),n.length===4?xy(n[2],n[3]):null]);
      ctx.moveTo(...pts[0][0]);
      for(let i=0;i<pts.length;i++){
        const [a,out]=pts[i],[b,handle]=pts[(i+1)%pts.length];
        if(out||handle)ctx.bezierCurveTo(...(out||a),...(handle?[2*b[0]-handle[0],2*b[1]-handle[1]]:b),...b);
        else ctx.lineTo(...b);
      }
      ctx.closePath();
    }
    ctx.fill('evenodd');
  }
  const labels=[];
  ctx.strokeStyle='#e5c85a';ctx.lineWidth=1;
  for(const [from,to,name] of layout.taxiways){
    const [x,y]=xy(...from),[xx,yy]=xy(...to);
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(xx,yy);ctx.stroke();
    if(mapRange<=1.25 && name && name.length<=5 && Math.hypot(xx-x,yy-y)>35)
      labels.push([name,(x+xx)/2,(y+yy)/2]);
  }
  const text=(name,x,y)=>{
    ctx.font='bold 11px Arial';ctx.textAlign='center';ctx.lineWidth=3;ctx.strokeStyle='#222b32';
    ctx.strokeText(name,x,y);ctx.fillStyle='white';ctx.fillText(name,x,y);
  };
  const used=[];
  for(const [name,x,y] of labels){
    if(used.some(([a,b])=>Math.abs(x-a)<32 && Math.abs(y-b)<15))continue;
    text(name,x,y);used.push([x,y]);
  }
  for(const [width,id1,a,b,id2,c,d] of layout.runways){
    const [x,y]=xy(a,b),[xx,yy]=xy(c,d);
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(xx,yy);
    ctx.lineWidth=Math.max(4,width*pixelsPerMetre);ctx.strokeStyle='#e1e6e9';ctx.stroke();
    ctx.lineWidth=Math.max(2,ctx.lineWidth-2);ctx.strokeStyle='#414951';ctx.stroke();
    if(Math.hypot(xx-x,yy-y)>50){text(id1,x,y);text(id2,xx,yy);}
  }
  ctx.restore();
}
// Topo tint of one degree cell from its 64 x 64 peak-elevation grid (south row first): the trainer's green, through olive, to tan, with a soft NW-lit shade.
const elevationTiles=new Map(),elevationRamp=[[0,[65,123,65]],[120,[68,124,50]],[400,[110,131,34]],[900,[150,150,52]],[1600,[179,154,88]],[3000,[205,184,138]]];
function elevationColour(m){
  const r=elevationRamp,f=r.findIndex(([e])=>e>=m),i=f<0?r.length-1:Math.max(1,f),[e0,c0]=r[i-1],[e1,c1]=r[i],t=Math.max(0,Math.min(1,(m-e0)/(e1-e0)));
  return c0.map((v,k)=>v+(c1[k]-v)*t);
}
function elevationCanvas(grid){
  const c=document.createElement('canvas');c.width=c.height=64;
  const g=c.getContext('2d'),im=g.createImageData(64,64),at=(x,y)=>grid[Math.max(0,Math.min(63,y))][Math.max(0,Math.min(63,x))]??0;
  for(let y=0;y<64;y++)for(let x=0;x<64;x++){
    const m=grid[y][x],o=((63-y)*64+x)*4;
    if(m===null||m<=0)continue;
    const shade=1+Math.max(-.3,Math.min(.3,(at(x+1,y)-at(x-1,y)-at(x,y+1)+at(x,y-1))*.0002));
    const col=elevationColour(m);
    im.data[o]=col[0]*shade;im.data[o+1]=col[1]*shade;im.data[o+2]=col[2]*shade;im.data[o+3]=255;
  }
  g.putImageData(im,0,0);return c;
}
function drawGeography(ctx,lat,lon,halfHeight,halfWidth,xy){
  const wrap=n=>((n+180)%360+360)%360-180;
  const airports=[],layouts=[];
  const west=lon-halfWidth,east=lon+halfWidth,south=Math.max(-90,lat-halfHeight),north=Math.min(90,lat+halfHeight);
  // Limit airport queries on polar views where many longitude cells converge.
  if((east-west)*(north-south)>80)return airports;
  for(let y=Math.floor(south);y<north;y++)for(let x=Math.floor(west);x<east;x++){
    const key=y+'/'+wrap(x);
    if(mapRange<=80 && (east-west)<8){
      const tint=tileEntry(elevationTiles,key,async()=>{
        const r=await fetch('/elevation?'+new URLSearchParams({lat:y,lon:wrap(x)}));if(!r.ok)throw Error();
        const grid=await r.json();return grid?elevationCanvas(grid):false;
      });
      if(tint){
        const [left,top]=xy(y+1,x),[eastX,eastY]=xy(y+1,x+1),[southX,southY]=xy(y,x);
        ctx.save();ctx.transform(eastX-left,eastY-top,southX-left,southY-top,left,top);
        ctx.drawImage(tint,0,0,1,1);ctx.restore();
      }
    }
    if(mapRange<=20){
      const fixes=tileEntry(fixCells,key,async()=>{
        const r=await fetch('/map/fixes/'+key);if(!r.ok)throw Error();return r.json();
      });
      for(const [id,a,b,kind] of fixes||[])airports.push([id,a,b,false,kind]);
    }
    if(mapRange<=140){
      const polygons=tileEntry(waterCells,key,async()=>{
        const r=await fetch('/map/water/'+key);if(!r.ok)throw Error();return r.json();
      });
      ctx.fillStyle=mapWater;
      for(const rings of polygons||[]){
        ctx.beginPath();
        for(const ring of rings){
          ring.forEach(([a,b],i)=>ctx[i?'lineTo':'moveTo'](...xy(b,a+x-wrap(x))));
          ctx.closePath();
        }
        ctx.fill('evenodd');
      }
    }
    const cell=tileEntry(airportCells,key,async()=>{
      const r=await fetch('/map/airports/'+key);if(!r.ok)throw Error();return r.json();
    });
    for(const [id,a,b,runways] of cell||[]){
      airports.push([id,a,b]);
      if(mapRange>10)continue;
      if(mapRange<=2.5 && Math.abs(a-lat)<=halfHeight+.06 && Math.abs(wrap(b-lon))<=halfWidth+.1){
        const layout=tileEntry(layoutCache,id,async()=>{
          const r=await fetch('/map/layout/'+encodeURIComponent(id));if(!r.ok)throw Error();return r.json();
        });
        if(layout)layouts.push(layout);
      }
      for(const [a1,b1,a2,b2] of runways||[]){
        const start=xy(a1,b1+x-wrap(x)),end=xy(a2,b2+x-wrap(x));
        ctx.beginPath();ctx.moveTo(...start);ctx.lineTo(...end);
        ctx.strokeStyle='#e6e9da';ctx.lineWidth=4;ctx.stroke();
        ctx.strokeStyle='#49535d';ctx.lineWidth=2;ctx.stroke();
      }
    }
  }
  for(let y=Math.floor(south/5)*5;y<north;y+=5)for(let x=Math.floor(west/5)*5;x<east;x+=5){
    const key=y+'/'+wrap(x);
    const context=tileEntry(contextTiles,key,async()=>{
      const r=await fetch('/map/context/'+key);if(!r.ok)throw Error();
      return r.json();
    });
    if(!context)continue;
    ctx.beginPath();ctx.strokeStyle='rgba(222,222,206,.5)';ctx.lineWidth=.85;
    for(const road of context.roads){
      let previous=null;
      for(const [a,b] of road){
        const lon=a+x-wrap(x);
        if(previous && Math.max(previous[0],lon)>=west && Math.min(previous[0],lon)<=east && Math.max(previous[1],b)>=south && Math.min(previous[1],b)<=north){
          ctx.moveTo(...xy(previous[1],previous[0]));ctx.lineTo(...xy(b,lon));
        }
        previous=[lon,b];
      }
    }
    ctx.stroke();for(const place of context.places)airports.push([...place,true]);
  }
  const pixelsPerMetre=Math.hypot(...xy(lat+1,lon).map((v,i)=>v-xy(lat,lon)[i]))/111120;
  for(const layout of layouts)drawAirportSurface(ctx,layout,(a,b)=>xy(a,lon+wrap(b-lon)),pixelsPerMetre);
  return airports;
}
