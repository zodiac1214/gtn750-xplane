// Single-engine monitor (/single-engine): one engine's power, cylinders, oil, electrics and fuel, read from /engine.
// It used to sit beside the GTN 750; it now has its own page in the panel switcher.
const el=id=>document.getElementById(id);
const engineFields=[
  ['enginePower', [
    ['map','MAP','inHg',1], ['rpm','RPM','',0], ['power','Power','%',0]
  ]],
  ['engineSystems', [
    ['oilT','Oil temp','°F',0], ['oilP','Oil press','psi',0],
    ['bus','Bus','V',1], ['amps','Battery','A',1], ['oat','OAT','°C',0]
  ]],
  ['engineFuel', [
    ['flow','Fuel flow','gph',1], ['used','Fuel used','gal',1],
    ['remaining','Remaining','gal',1], ['minutes','Endurance','h:mm',0]
  ]]
];
// Readings shown in the units chosen on this device (units.js). Data comes in °F (engine), °C (outside air) and US gallons.
const CONV={oilT:'F',egt:'F',cht:'F',tit:'F',// OAT stays in °C, as pilots read it; engine temperatures follow the units key.
flow:'gal',used:'gal',remaining:'gal'};
const toShown=(key,n)=>({F:units.fromF,C:units.fromC,gal:units.fromGal}[CONV[key]]||(v=>v))(n);
const unitLabel=(key,unit)=>CONV[key]==='F'||CONV[key]==='C'?units.tempUnit():CONV[key]==='gal'?(key==='flow'?units.flowUnit():units.fuelUnit()):unit;
// EDM-style gauges (landscape layout): arc dials for MAP and RPM, horizontal bars for oil and fuel flow.
// Arc scales adapt to the redline: MAP covers redlines above 40 (turbo), RPM stays a round number above the redline.
const ARCS={map:{lo:10,step:10,minor:2,unit:'In Hg'},rpm:{lo:500,step:500,minor:100}};
function arcScale(key,band){
  const red=band?.redHigh,{lo,step,minor,unit}=ARCS[key];
  const hi=key==='map'?(red>40?Math.ceil((red+1)/5)*5:40):Math.max(3000,Math.ceil((red+100)/500)*500||0);
  return {lo,hi,step,minor,unit};
}
const BARS={oilP:{lo:0,hi:120},oilT:{lo:100,hi:250},flow:{lo:0,hi:20}};
const svgNode=(name,attrs={},text)=>{
  const node=document.createElementNS('http://www.w3.org/2000/svg',name);
  for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
  if(text!==undefined)node.textContent=text;
  return node;
};
const ARC_C=[100,100];
const arcPoint=(radius,fraction)=>{const angle=Math.PI*(1-fraction);return [ARC_C[0]+radius*Math.cos(angle),ARC_C[1]-radius*Math.sin(angle)];};
const arcPath=(radius,from,to)=>{const [x0,y0]=arcPoint(radius,from),[x1,y1]=arcPoint(radius,to);return 'M'+x0.toFixed(2)+' '+y0.toFixed(2)+'A'+radius+' '+radius+' 0 0 1 '+x1.toFixed(2)+' '+y1.toFixed(2);};
const arcLine=(r0,r1,f,attrs)=>{const [x0,y0]=arcPoint(r0,f),[x1,y1]=arcPoint(r1,f);return svgNode('path',{d:'M'+x0.toFixed(1)+' '+y0.toFixed(1)+'L'+x1.toFixed(1)+' '+y1.toFixed(1),...attrs});};
// JPI-style dial: thick band (radius 60, 10 thick), white ticks and numerals outside it, a white triangle on the outer edge.
function arcGauge(key){
  const svg=svgNode('svg',{viewBox:'-8 0 216 112','aria-hidden':'true',class:'arc'});
  svg.append(svgNode('path',{d:arcPath(60,0,1),class:'arcTrack'}),svgNode('g',{class:'arcZones'}),svgNode('g',{class:'arcScale'}),
    svgNode('path',{d:'M0 -55L-4.5 -46H4.5Z',class:'arcPointer',transform:'translate(100 100)'}));
  return svg;
}
const clampFraction=(value,lo,hi)=>Math.max(0,Math.min(1,(value-lo)/(hi-lo)));
// Normal range green, yellow/red beyond the model limits; no limits means no colour.
function zoneStops(band,lo,hi){
  if(!band)return [];
  const f=v=>Number.isFinite(v)?clampFraction(v,lo,hi):null,
    redLow=f(band.redLow),yellowLow=f(band.yellowLow),yellowHigh=f(band.yellowHigh),redHigh=f(band.redHigh);
  const greenFrom=yellowLow??redLow??0,greenTo=yellowHigh??redHigh??1,stops=[];
  if(redLow!==null)stops.push(['#ff6865',0,redLow]);
  if(yellowLow!==null)stops.push(['#ffcc45',redLow??0,yellowLow]);
  stops.push(['#53d65d',greenFrom,greenTo]);
  if(yellowHigh!==null)stops.push(['#ffcc45',yellowHigh,redHigh??1]);
  if(redHigh!==null)stops.push(['#ff6865',redHigh,1]);
  return stops.filter(([,from,to])=>to>from);
}
function barGauge(key){
  const {lo,hi}=BARS[key],gauge=document.createElement('div');
  gauge.className='hgauge';gauge.setAttribute('aria-hidden','true');
  gauge.innerHTML='<i class="zones"></i><i class="ptr"></i><span class="lo">'+lo+'</span><span class="hi">'+hi+'</span>';
  return gauge;
}
function drawArc(key,data){
  const svg=document.querySelector('[data-field="'+key+'"] svg'),n=data?.[key],band=engineLimits[key];
  const {lo,hi,step,minor}=arcScale(key,band),stops=zoneStops(band,lo,hi).filter(([color])=>color!=='#ff6865'),signature=JSON.stringify([lo,hi,stops,band?.redHigh,band?.redLow]);
  const zones=svg.querySelector('.arcZones'),scale=svg.querySelector('.arcScale');
  if(zones.dataset.sig!==signature){
    zones.dataset.sig=signature;zones.replaceChildren();scale.replaceChildren();
    for(const [color,from,to] of stops)zones.append(svgNode('path',{d:arcPath(60,from,to),stroke:color,class:'arcBand'}));
    const reds=[band?.redHigh,band?.redLow].filter(Number.isFinite).map(v=>clampFraction(v,lo,hi));
    for(const f of reds)zones.append(arcLine(53,68,f,{class:'arcRedline'}));
    const frac=v=>(v-lo)/(hi-lo);
    for(let v=lo;v<=hi+1e-6;v+=minor)scale.append(arcLine(66,v%step?68:71,frac(v),{class:v%step?'arcMinor':'arcMajor'}));
    for(let v=key==='map'?lo:lo+step;v<hi-1e-6;v+=step){
      if(Number.isFinite(band?.redHigh)&&Math.abs(frac(v)-frac(band.redHigh))<.11)continue;
      const f=frac(v),[x,y]=arcPoint(92,f);
      scale.append(svgNode('text',{x:x.toFixed(1),y:(y+4.5).toFixed(1),class:'arcTick'},v));
    }
    // The redline number sits on the same ring as the scale numbers and takes the place of a scale number too close to it.
    if(Number.isFinite(band?.redHigh)){
      const [x,y]=arcPoint(92,clampFraction(band.redHigh,lo,hi));
      scale.append(svgNode('text',{x:x.toFixed(1),y:(y+4.5).toFixed(1),class:'arcRedNum'},Number(band.redHigh.toFixed(1))));
    }
  }
  const pointer=svg.querySelector('.arcPointer');
  if(Number.isFinite(n)){
    pointer.setAttribute('transform','translate(100 100) rotate('+(180*clampFraction(n,lo,hi)-90).toFixed(1)+')');
    pointer.style.display='';
  }else pointer.style.display='none';
}
function drawGauges(data){
  for(const key of Object.keys(ARCS))drawArc(key,data);
  for(const [key,{lo,hi}] of Object.entries(BARS)){
    const gauge=document.querySelector('[data-field="'+key+'"] .hgauge'),n=data?.[key];
    const stops=zoneStops(engineLimits[key],lo,hi);
    gauge.firstChild.style.background=stops.length?'linear-gradient(to right,'+stops.map(([color,from,to])=>color+' '+100*from+'%,'+color+' '+100*to+'%').join(',')+')':'';
    gauge.querySelector('.lo').textContent=Math.round(toShown(key,lo));gauge.querySelector('.hi').textContent=Math.round(toShown(key,hi));
    const pointer=gauge.querySelector('.ptr');
    pointer.style.display=Number.isFinite(n)?'':'none';
    if(Number.isFinite(n))pointer.style.left=100*clampFraction(n,lo,hi)+'%';
  }
}
for(const [id,fields] of engineFields){
  for(const [key,label,unit] of fields){
    const group=document.createElement('div'), term=document.createElement('dt'), reading=document.createElement('dd');
    const value=document.createElement('strong'), unitEl=document.createElement('small');
    term.textContent=label;
    if(ARCS[key]?.unit)term.append(Object.assign(document.createElement('small'),{textContent:ARCS[key].unit}));
    value.dataset.engine=key;value.textContent='—';unitEl.textContent=unitLabel(key,unit);unitEl.dataset.unit=key;
    reading.append(value,unitEl);group.append(term,reading);group.dataset.field=key;
    if(ARCS[key])group.prepend(arcGauge(key));
    if(BARS[key])group.append(barGauge(key));
    el(id).append(group);
  }
}
let engineLimits={};
function engineAlert(value,band){
  if(!band || !Number.isFinite(value))return '';
  if(value<=band.redLow || value>=band.redHigh)return 'red';
  if(value<band.yellowLow || value>band.yellowHigh)return 'yellow';
  return '';
}
function applyEngineAlert(node,value,band){
  const severity=engineAlert(value,band);
  node.dataset.alert=severity;
  if(severity)node.setAttribute('aria-label',node.textContent+' '+severity+' limit');
  else node.removeAttribute('aria-label');
}
function limitTable(){
  const rows=el('engineLimitRows'),missing=[];
  rows.replaceChildren();
  for(const [key,label,unit] of [...engineFields.flatMap(([,fields])=>fields),['egt','EGT','°F'],['cht','CHT','°F']].map(([k,l,u])=>[k,l,unitLabel(k,u)])){
    const band=engineLimits[key];
    if(!band){missing.push(label);continue;}
    const row=rows.insertRow();
    row.insertCell().textContent=[label,unit].filter(Boolean).join(' · ');
    for(const color of ['yellow','red']){
      const thresholds=[],low=band[color+'Low'],high=band[color+'High'];
      const shown=v=>Number(toShown(key,v).toFixed(CONV[key]?0:2));
      if(Number.isFinite(low))thresholds.push((color==='red'?'≤ ':'< ')+shown(low));
      if(Number.isFinite(high))thresholds.push((color==='red'?'≥ ':'> ')+shown(high));
      row.insertCell().textContent=thresholds.join(' / ')||'—';
    }
  }
  el('engineNoLimits').textContent=missing.length?'No model limit: '+missing.join(', '):'';
}
el('showEngineLimits').onclick=()=>{limitTable();el('engineLimits').showModal();};
let lastEngine=null;
function renderEngine(data){
  lastEngine=data;
  engineLimits=data?.limits||{};
  if(el('engineLimits').open)limitTable();
  for(const [,fields] of engineFields) for(const [key,,,digits] of fields){
    const n=data?.[key];
    let text='—';
    if(Number.isFinite(n)){
      const mins=Math.floor(n);
      const v=toShown(key,n);
      // ponytail: 100 h+ only happens with the engine stopped or near zero flow; same cutoff as engines.js.
      text=key==='minutes'?(mins>=6000?'NA':Math.floor(mins/60)+':'+String(mins%60).padStart(2,'0')):(Math.abs(v)<0.5*10**-digits?0:v).toFixed(digits);
    }
    const value=document.querySelector('[data-engine="'+key+'"]');
    value.textContent=text;applyEngineAlert(value,n,engineLimits[key]);
    // Oil readings inside their limits read green at a glance.
    if(['oilT','oilP'].includes(key) && engineLimits[key] && Number.isFinite(n) && !value.dataset.alert)value.dataset.alert='green';
  }
  drawGauges(data);
  const [head,egt,cht]=el('cylinders').rows;
  const count=Math.max(data?.egt?.length||0,data?.cht?.length||0);
  for(const [row,values] of [[head,null],[egt,data?.egt],[cht,data?.cht]]){
    const cells=Math.max(1,count);
    while(row.cells.length>cells+1)row.deleteCell(-1);
    for(let i=0;i<cells;i++){
      let cell=row.cells[i+1];
      if(!cell){
        cell=document.createElement(row===head?'th':'td');
        if(row===head)cell.scope='col';
        row.append(cell);
      }
      if(row===head){
        cell.textContent=count?i+1:'—';
      }else{
        const temperature=values?.[i];
        cell.textContent=Number.isFinite(temperature)?Math.round(units.fromF(temperature)):'—';
        applyEngineAlert(cell,temperature,engineLimits[row===egt?'egt':'cht']);
        cell.style.setProperty('--level',scaleLevel(temperature,row===egt?EGT_SCALE:CHT_SCALE)+'%');
      }
    }
  }
  renderChart(data?.egt||[],data?.cht||[],count,data?.tit||[]);
}
// Unit labels that do not change with the data: field units, cylinder headings, the chart's axes.
function unitLabels(){
  for(const small of document.querySelectorAll('small[data-unit]'))small.textContent=unitLabel(small.dataset.unit,small.textContent);
  const t=units.tempUnit();
  el('cylinders').tHead.rows[0].cells[0].textContent='CYL '+t;
  el('cylinders').setAttribute('aria-label','Cylinder temperatures in degrees '+(units.temp==='C'?'Celsius':'Fahrenheit'));
  el('engineChart').querySelector('.chartHead').firstChild.textContent='Cylinders '+t+' ';
  for(const [kind,values] of [['egt',[1700,1350,1000]],['cht',[500,300,100]]])
    el('engineChart').querySelectorAll('.axis.'+kind+' span').forEach((span,i)=>span.textContent=Math.round(units.fromF(values[i])));
}
units.onChange(()=>{unitLabels();if(el('engineLimits').open)limitTable();renderEngine(lastEngine);});
unitLabels();
// Fixed analyzer scales (°F) keep bars comparable from one sample to the next. Values off the scale pin to its ends.
const EGT_SCALE=[1000,1700],CHT_SCALE=[100,500],TIT_SCALE=[1000,1750];
const scaleLevel=(value,[low,high])=>Number.isFinite(value)?Math.max(1.5,Math.min(100,100*(value-low)/(high-low))):0;
function chartColumn(i){
  const column=document.createElement('div');
  column.className='cyl';column.style.setProperty('--c',i+2);
  column.innerHTML='<b class="val egt"></b><div class="bars"><span class="track egt"><i></i></span><span class="track cht"><i></i></span></div><b class="val cht"></b><em>'+(i+1)+'</em>';
  return column;
}
let chartSelected=null,chartSample=[[],[],0,[]];
el('engineChart').addEventListener('click',event=>{
  const column=event.target.closest('.cyl');
  if(!column)return;
  const index=[...el('engineChart').getElementsByClassName('cyl')].indexOf(column);
  chartSelected=chartSelected===index?null:index;
  renderChart(...chartSample);
});
function renderChart(egt,cht,count,tit=[]){
  chartSample=[egt,cht,count,tit];
  const chart=el('engineChart'),columns=chart.getElementsByClassName('cyl'),n=count?Math.min(count,12):4;
  while(columns.length>n)columns[columns.length-1].remove();
  while(columns.length<n)chart.append(chartColumn(columns.length));
  chart.style.setProperty('--n',n);
  chart.dataset.dense=n>8?'1':'';chart.dataset.empty=count?'':'1';
  for(const [kind,scale] of [['egt',EGT_SCALE],['cht',CHT_SCALE]]){
    const band=engineLimits[kind]||{};
    for(const [name,key] of [['rl','redHigh'],['yl','yellowHigh']])
      chart.style.setProperty('--'+kind+'-'+name,Number.isFinite(band[key])?100*(band[key]-scale[0])/(scale[1]-scale[0])+'%':'-50%');
  }
  const hottest=values=>{
    const known=values.filter(Number.isFinite);
    return known.length>1?values.indexOf(Math.max(...known)):-1;
  };
  const hot={egt:hottest(egt),cht:hottest(cht)},spread=egt.filter(Number.isFinite);
  el('egtDif').textContent='DIF '+(spread.length>1?Math.round(units.deltaF(Math.max(...spread)-Math.min(...spread))):'—');
  const selected=chartSelected!==null&&chartSelected<n?chartSelected:Math.max(0,hot.cht);
  for(const [kind,values] of [['egt',egt],['cht',cht]])
    el('sel'+kind).textContent=Number.isFinite(values[selected])?Math.round(units.fromF(values[selected])):'—';
  renderTit(chart,tit,n);
  const chtBand=engineLimits.cht||{};
  el('chtLimit').textContent=Number.isFinite(chtBand.redHigh)?Math.round(units.fromF(chtBand.redHigh)):'';
  for(let i=0;i<n;i++)columns[i].lastElementChild.toggleAttribute('data-sel',i===selected);
  for(let i=0;i<n;i++)for(const [kind,values,scale] of [['egt',egt,EGT_SCALE],['cht',cht,CHT_SCALE]]){
    const temperature=values[i],value=columns[i].querySelector('.val.'+kind),track=columns[i].querySelector('.track.'+kind);
    value.textContent=Number.isFinite(temperature)?Math.round(units.fromF(temperature)):'—';
    applyEngineAlert(value,temperature,engineLimits[kind]);
    value.toggleAttribute('data-hot',hot[kind]===i);
    track.dataset.alert=value.dataset.alert;track.toggleAttribute('data-hot',hot[kind]===i);
    track.style.setProperty('--level',scaleLevel(temperature,scale)+'%');
  }
}
// Turbo engines only: a white TIT bar (one per turbo) to the right of the last cylinder, own 1000-1750 scale, red limit line.
function renderTit(chart,tit,n){
  const values=tit.filter(Number.isFinite).slice(0,2),band=engineLimits.tit||{};
  for(const old of chart.querySelectorAll('.tit'))old.remove();
  chart.dataset.tit=values.length?'1':'';
  if(!values.length)return;
  const [low,high]=TIT_SCALE,pct=v=>100*(v-low)/(high-low)+'%',column=n+2;
  chart.style.setProperty('--tit-rl',Number.isFinite(band.redHigh)?pct(band.redHigh):'-50%');
  const add=(tag,cls,row,html)=>{const node=document.createElement(tag);node.className='tit '+cls;node.style.gridColumn=column;node.style.gridRow=row;node.innerHTML=html;chart.append(node);return node;};
  const text=values.length>1?['L','R']:['',''];
  values.forEach((v,i)=>{
    const node=add('b','val',i+2,(text[i]?'<small>'+text[i]+'</small>':'')+Math.round(units.fromF(v)));
    applyEngineAlert(node,v,band);
  });
  if(values.length===1)add('small','lbl',3,'TIT');
  const bars=add('div','bars',4,'');
  values.forEach(v=>{
    const track=document.createElement('span');track.className='track tit';
    track.innerHTML='<i></i>';track.style.setProperty('--level',scaleLevel(v,TIT_SCALE)+'%');
    applyEngineAlert(track,v,band);bars.append(track);
  });
  bars.insertAdjacentHTML('beforeend','<s class="hi">'+Math.round(units.fromF(high))+'</s><s class="lo">'+Math.round(units.fromF(low))+'</s>'+(Number.isFinite(band.redHigh)?'<u>'+Math.round(units.fromF(band.redHigh))+'</u>':''));
  add('em','',5,'T');
}
(async function pollEngine(){
  if(!document.hidden){
    try{
      const response=await fetch('/engine',{cache:'no-store',signal:AbortSignal.timeout(3000)});
      if(!response.ok)throw Error();
      renderEngine(await response.json());
      el('connection').textContent='X-Plane · live';
    }catch{renderEngine(null);el('connection').textContent='X-Plane not answering · retrying';}
  }
  setTimeout(pollEngine,1500);
})();

// Fit: the monitor is laid out at a design size (at least 420 × 470 CSS pixels) and zoomed to fill the space above the
// footer. Its shape follows the screen within limits, so a landscape tablet gets a wider chart and a phone a taller one.
function fitMonitor(){
  const monitor=el('engineMonitor'),main=document.querySelector('main'),style=getComputedStyle(main);
  const W=main.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight),H=main.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom)-4;
  // Beside the GTN (framed) the design size follows the frame more closely, so readings are not zoomed down as far.
  // ponytail: 450 is the least height where the bottom row fits and the cylinder bars stay readable (414 clips at 400).
  const framed=document.documentElement.classList.contains('framed'),minH=framed?450:470,minW=framed?380:420;
  const aspect=Math.max(.45,Math.min(1.7,W/H)),h=Math.max(minH,minW/aspect),w=h*aspect,z=Math.min(W/w,H/h);
  monitor.style.width=w+'px';monitor.style.height=h+'px';monitor.style.zoom=z;
  monitor.style.setProperty('--arc',Math.round(Math.min(150,Math.max(100,h*.2)))+'px');
}
// Beside the GTN the units key sits by Limits, inside the monitor, not in a footer the frame may not show.
addEventListener('DOMContentLoaded',()=>{
  const key=document.getElementById('unitsKey');
  if(key && document.documentElement.classList.contains('framed'))document.querySelector('.powerGroup h2').append(key);
});
addEventListener('resize',fitMonitor);fitMonitor();
