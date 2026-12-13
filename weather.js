// Weather: the GTN 750 weather page, its menu, the METAR list and report pages, and the precipitation
// overlay of the moving map. The plugin samples X-Plane 12's own weather on a 41 × 41 grid, 5 NM apart,
// around the aircraft (/weather), and adds a METAR for each nearby airport: the one X-Plane last
// downloaded when it has one, else a report written from the simulated weather at the airport.
// Like the GTN's datalink weather it is a picture that refreshes about once a minute.
let wx=null,wxFailed=false,wxImage=null,wxImageKey='',wxFlags=[],wxAirport=null,wxLegend=false;
// Range ring of the weather page, in NM: the grid reaches 100 NM each way.
const weatherRanges=[5,10,15,25,40,50,75,100];
let weatherRange=Math.min(weatherRanges.length-1,Math.max(0,Number(localStorage.getItem('gtnWeatherRange')??5)||0));
const wxSetting=(key,fallback)=>{const v=localStorage.getItem(key);return v===null?fallback:v==='on';};
let wxPrecip=wxSetting('gtnWxPrecip',true),wxTops=wxSetting('gtnWxTops',false),wxMetars=wxSetting('gtnWxMetars',true);
let mapNexrad=wxSetting('gtnMapNexrad',false);
// Precipitation levels (X-Plane's precipitation ratio, %) and their colors, rain then snow.
const wxRain=[[5,'#3fd43f','Light'],[15,'#139213','Light'],[30,'#f2e600','Moderate'],[45,'#ff9000','Moderate'],[60,'#e60000','Heavy'],[80,'#d400d4','Extreme']];
const wxSnow=[[5,'#a9dcff','Light'],[30,'#4f93ff','Moderate'],[60,'#2a3fe0','Heavy']];
// Cloud tops, hundreds of feet.
const wxTopColors=[[0,'#5d6b78','Below 10,000 ft'],[100,'#8fa0b0','10,000 ft'],[200,'#c3ced8','20,000 ft'],[300,'#f2f5f8','30,000 ft and above']];
const wxCategory={VFR:'#26d03c',MVFR:'#2f8bff',IFR:'#ff2a2a',LIFR:'#ff3fe6','':'#c9d1d5'};

function weatherRing(){return page==='Weather'?weatherRanges[weatherRange]:null;}
function zoomWeather(step){
  weatherRange=Math.max(0,Math.min(weatherRanges.length-1,weatherRange+step));
  localStorage.setItem('gtnWeatherRange',String(weatherRange));drawMap();
}
function wxColor(levels,v){let c=null;for(const [min,color] of levels)if(v>=min)c=color;return c;}

// The grid as a small picture, smoothed between samples: each sample is `k` pixels from the next and
// the color comes from the interpolated value, so the level edges are contours, not squares.
function wxPicture(kind){
  const key=[kind,wx.lat,wx.lon,wx.zulu,wx.precip.length].join(':');
  if(wxImage&&wxImageKey===key)return wxImage;
  const n=wx.size,k=6,size=(n-1)*k+1,cv=document.createElement('canvas');cv.width=cv.height=size;
  const g=cv.getContext('2d'),img=g.createImageData(size,size),values=kind==='tops'?wx.tops:wx.precip;
  const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  const at=(r,c)=>values[r*n+c]*(kind==='tops'&&wx.cover[r*n+c]<25?0:1);
  for(let y=0;y<size;y++){
    const fr=(size-1-y)/k,r0=Math.min(n-2,Math.floor(fr)),ty=fr-r0;
    for(let x=0;x<size;x++){
      const fc=x/k,c0=Math.min(n-2,Math.floor(fc)),tx=fc-c0;
      const v=(at(r0,c0)*(1-tx)+at(r0,c0+1)*tx)*(1-ty)+(at(r0+1,c0)*(1-tx)+at(r0+1,c0+1)*tx)*ty;
      let color;
      if(kind==='tops')color=v>=1?wxColor(wxTopColors,v):null;
      else{const near=(Math.round(fr))*n+Math.round(fc);color=wxColor(wx.snow[near]?wxSnow:wxRain,v);}
      if(!color)continue;
      const i=(y*size+x)*4,[R,G,B]=rgb(color);
      img.data[i]=R;img.data[i+1]=G;img.data[i+2]=B;img.data[i+3]=kind==='tops'?150:215;
    }
  }
  g.putImageData(img,0,0);wxImage=cv;wxImageKey=key;return cv;
}
// Called by drawMap() over the basemap, with the map's own projection.
function drawMapWeather(ctx,point,w,h){
  const onPage=page==='Weather';
  wxFlags=[];
  if(!(onPage||page==='Map'&&mapNexrad)||!wx?.available)return;
  const n=wx.size,mid=(n-1)/2,sp=wx.spacing,cos=Math.max(.05,Math.cos(wx.lat*Math.PI/180));
  const latOf=r=>wx.lat+(r-mid)*sp/60,lonOf=c=>wx.lon+(c-mid)*sp/(60*cos);
  const kind=onPage&&wxTops?'tops':(onPage?wxPrecip:true)?'precip':null;
  const [x0,y0]=point(latOf(n-1),lonOf(0)),[x1,y1]=point(latOf(n-1),lonOf(1)),[x2,y2]=point(latOf(n-2),lonOf(0));
  if(kind){
    const img=wxPicture(kind),k=(img.width-1)/(n-1);
    ctx.save();ctx.transform((x1-x0)/k,(y1-y0)/k,(x2-x0)/k,(y2-y0)/k,x0,y0);
    ctx.imageSmoothingEnabled=true;ctx.globalAlpha=onPage?1:.8;ctx.drawImage(img,-.5,-.5);ctx.restore();
  }
  if(!onPage)return;
  // Edge of the sampled area.
  ctx.save();ctx.strokeStyle='rgba(230,236,240,.55)';ctx.setLineDash([8,6]);ctx.lineWidth=1.5;ctx.beginPath();
  [[n-1,0],[n-1,n-1],[0,n-1],[0,0]].forEach(([r,c],i)=>ctx[i?'lineTo':'moveTo'](...point(latOf(r),lonOf(c))));
  ctx.closePath();ctx.stroke();ctx.restore();
  if(wxMetars)for(const a of wx.airports||[]){
    const [x,y]=point(a.lat,a.lon);
    if(x<-10||x>w+10||y<-10||y>h+10)continue;
    // A flag on a pole, in the color of the flight category.
    ctx.save();ctx.translate(x,y);ctx.lineWidth=2;ctx.strokeStyle='#0b0f12';ctx.fillStyle=wxCategory[a.category]??wxCategory[''];
    ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(0,-20);ctx.stroke();
    ctx.beginPath();ctx.rect(0,-20,13,9);ctx.fill();ctx.lineWidth=1;ctx.stroke();
    ctx.restore();
    wxFlags.push({x:x+5,y:y-12,a});
  }
}
// The page's own status and keys, over the map.
function weatherPage(screen,grid){
  screen.className='mapPage weatherPage';grid.remove();
  const view=document.createElement('div');view.className='mapView';screen.prepend(view);
  const canvas=document.createElement('canvas');canvas.id='movingMap';canvas.setAttribute('aria-label','Weather map');view.append(canvas);
  const status=document.createElement('p');status.id='wxStatus';status.setAttribute('role','status');view.append(status);
  const keys=document.createElement('div');keys.id='wxKeys';view.append(keys);
  for(const [label,fn] of [['Menu',()=>go('Weather Menu')],['Legend',()=>{wxLegend=!wxLegend;showWeatherLegend();}],['METARs',()=>go('METAR List')]]){
    const b=document.createElement('button');b.textContent=label;b.onclick=fn;keys.append(b);
  }
  const legend=document.createElement('section');legend.id='wxLegend';legend.setAttribute('aria-label','Weather legend');view.append(legend);
  canvas.onclick=e=>{ // a METAR flag opens its report
    const box=canvas.getBoundingClientRect(),x=(e.clientX-box.left)/panelScale,y=(e.clientY-box.top)/panelScale;
    let best=null,dist=24;
    for(const f of wxFlags){const d=Math.hypot(f.x-x,f.y-y);if(d<dist){dist=d;best=f.a;}}
    if(best){wxAirport=best.id;go('METAR');}
  };
  el('softkeys').classList.add('zoomKeys');
  el('rangeIn').onclick=()=>zoomWeather(-1);el('rangeOut').onclick=()=>zoomWeather(1);
  showWeatherStatus();showWeatherLegend();drawMap();
}
function showWeatherStatus(){
  const s=document.getElementById('wxStatus');if(!s)return;
  if(wxFailed||!wx){s.textContent=wxFailed?'WEATHER DATA UNAVAILABLE':'Loading weather…';s.className=wxFailed?'warn':'';return;}
  const minutes=Math.floor((wx.age||0)/60);
  s.className='';s.textContent=(wxTops?'Cloud Tops':wxPrecip?'Precipitation':'Weather')+' · X-Plane · '+(minutes<1?'now':minutes+' min');
}
function showWeatherLegend(){
  const box=document.getElementById('wxLegend');if(!box)return;
  box.hidden=!wxLegend;if(!wxLegend)return;
  const row=(color,text)=>{const r=document.createElement('div');const i=document.createElement('i');i.style.background=color;r.append(i,text);return r;};
  const head=t=>{const h=document.createElement('h3');h.textContent=t;return h;};
  box.replaceChildren();
  if(wxTops){box.append(head('Cloud Tops'));for(const [,c,t] of wxTopColors)box.append(row(c,t));}
  else if(wxPrecip){
    box.append(head('Rain'));for(const i of [0,2,4,5])box.append(row(wxRain[i][1],wxRain[i][2]));
    if(wx?.snow?.some(Boolean)){box.append(head('Snow'));for(const [,c,t] of wxSnow)box.append(row(c,t));}
  }
  if(wxMetars){box.append(head('METAR'));for(const k of ['VFR','MVFR','IFR','LIFR'])box.append(row(wxCategory[k],k));}
}
function weatherMenu(button){
  const set=(key,v)=>localStorage.setItem(key,v?'on':'off');
  button('Precipitation · '+(wxPrecip?'On':'Off'),()=>{wxPrecip=!wxPrecip;if(wxPrecip)wxTops=false;set('gtnWxPrecip',wxPrecip);set('gtnWxTops',wxTops);render();});
  button('Cloud Tops · '+(wxTops?'On':'Off'),()=>{wxTops=!wxTops;if(wxTops)wxPrecip=false;set('gtnWxPrecip',wxPrecip);set('gtnWxTops',wxTops);render();});
  button('METAR Flags · '+(wxMetars?'On':'Off'),()=>{wxMetars=!wxMetars;set('gtnWxMetars',wxMetars);render();});
  button(trackUp?'Orientation · Track Up':'Orientation · North Up',()=>{trackUp=!trackUp;localStorage.setItem('gtnMapOrientation',trackUp?'track':'north');render();});
}
function metarList(screen){
  screen.className='wxList';
  const list=document.createElement('div');list.className='dtoList';screen.append(list);
  if(!wx?.airports?.length){const p=document.createElement('p');p.textContent=wxFailed?'Weather data unavailable.':wx?'No airports within 100 NM.':'Loading weather…';screen.append(p);return;}
  for(const a of wx.airports){
    const b=document.createElement('button');b.className='wxRow';
    const dot=document.createElement('i');dot.style.background=wxCategory[a.category]??wxCategory[''];
    const id=document.createElement('strong');id.textContent=a.id;
    const cat=document.createElement('span');cat.textContent=a.category||'—';
    const dist=document.createElement('span');dist.textContent=a.distance.toFixed(1)+' NM';
    const text=document.createElement('small');text.textContent=a.metar;
    b.append(dot,id,cat,dist,text);b.setAttribute('aria-label',`${a.id} ${a.category||''} ${a.distance.toFixed(0)} NM`);
    b.onclick=()=>{wxAirport=a.id;go('METAR');};list.append(b);
  }
}
// METAR decoding for the report page.
function decodeMetar(text){
  const out=[],sky=[],wxWords=[];
  const words={'-':'light ','+':'heavy ',VC:'nearby ',TS:'thunderstorm with ',SH:'showers of ',FZ:'freezing ',RA:'rain ',SN:'snow ',DZ:'drizzle ',GR:'hail ',GS:'small hail ',PL:'ice pellets ',BR:'mist ',FG:'fog ',HZ:'haze ',FU:'smoke ',SQ:'squalls ',BL:'blowing ',DR:'drifting ',MI:'shallow ',BC:'patches ',UP:'unknown precipitation ',IC:'ice crystals ',SG:'snow grains '};
  const tokens=text.split(' RMK')[0].trim().split(/\s+/).slice(1);
  let vis=null;
  for(let i=0;i<tokens.length;i++){
    const t=tokens[i];let m;
    if(/^\d{6}Z$/.test(t))out.push(['Observed',`Day ${t.slice(0,2)}, ${t.slice(2,4)}:${t.slice(4,6)} UTC`]);
    else if(m=t.match(/^(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)$/)){
      const unit=m[4]==='KT'?'kt':'m/s';
      out.push(['Wind',+m[2]===0?'Calm':`${m[1]==='VRB'?'Variable':m[1]+'°'} at ${+m[2]} ${unit}${m[3]?`, gusts ${+m[3]} ${unit}`:''}`]);
    }
    else if(t==='CAVOK'){vis='10 km or more';sky.push('No significant clouds');}
    else if(/^\d{4}$/.test(t))vis=t==='9999'?'10 km or more':(+t>=5000?(+t/1000)+' km':(+t)+' m');
    else if(/^\d+$/.test(t)&&/^\d\/\dSM$/.test(tokens[i+1]||'')){vis=t+' '+tokens[++i].replace('SM','')+' SM';}
    else if(m=t.match(/^(M|P)?(\d+(?:\/\d+)?)SM$/))vis=(m[1]==='M'?'Less than ':m[1]==='P'?'More than ':'')+m[2]+' SM';
    else if(m=t.match(/^(FEW|SCT|BKN|OVC|VV)(\d{3})(CB|TCU)?$/))
      sky.push(`${{FEW:'Few',SCT:'Scattered',BKN:'Broken',OVC:'Overcast',VV:'Vertical visibility'}[m[1]]} ${(+m[2]*100).toLocaleString('en-US')} ft${m[3]==='CB'?' cumulonimbus':m[3]==='TCU'?' towering cumulus':''}`);
    else if(['CLR','SKC','NSC','NCD'].includes(t))sky.push('Clear');
    else if(m=t.match(/^(M?\d{2})\/(M?\d{2})?$/)){
      const c=v=>v?(+v.replace('M','-'))+'°C':'—';out.push(['Temperature',c(m[1])],['Dew point',c(m[2])]);
    }
    else if(m=t.match(/^Q(\d{4})$/))out.push(['Altimeter',`${+m[1]} hPa (${(+m[1]/33.8639).toFixed(2)} inHg)`]);
    else if(m=t.match(/^A(\d{4})$/))out.push(['Altimeter',`${(+m[1]/100).toFixed(2)} inHg (${Math.round(+m[1]/100*33.8639)} hPa)`]);
    else if(/^(-|\+|VC)?(MI|BC|DR|BL|SH|TS|FZ)?((RA|SN|DZ|GR|GS|PL|IC|SG|UP|BR|FG|HZ|FU|SQ)+)$/.test(t)){
      let s='',rest=t;
      for(let guard=0;rest&&guard<8;guard++){const k=Object.keys(words).find(w=>rest.startsWith(w));if(!k)break;s+=words[k];rest=rest.slice(k.length);}
      wxWords.push(s.trim().replace(/^./,ch=>ch.toUpperCase()));
    }
  }
  const at=out.findIndex(r=>r[0]==='Wind');
  const insert=[];if(vis)insert.push(['Visibility',vis]);if(wxWords.length)insert.push(['Weather',wxWords.join(', ')]);if(sky.length)insert.push(['Clouds',sky.join('\n')]);
  out.splice(at<0?out.length:at+1,0,...insert);
  return out;
}
function metarPage(screen){
  screen.className='wxReport';
  const a=wx?.airports?.find(r=>r.id===wxAirport);
  el('title').textContent=(wxAirport||'')+' METAR';
  if(!a){const p=document.createElement('p');p.textContent=wxFailed?'Weather data unavailable.':'No report for '+(wxAirport||'this airport')+'.';screen.append(p);return;}
  const head=document.createElement('header');
  const flag=document.createElement('b');flag.textContent=a.category||'—';flag.style.background=wxCategory[a.category]??wxCategory[''];
  const name=document.createElement('span');name.textContent=a.name+' · '+a.distance.toFixed(1)+' NM';
  head.append(flag,name);
  const raw=document.createElement('pre');raw.textContent=a.metar;
  const source=document.createElement('small');
  source.textContent=a.source==='downloaded'?'The METAR X-Plane last downloaded. The simulated weather may have moved on since.':'Written from X-Plane\'s current weather at the airport: X-Plane has no downloaded report for it.';
  const table=document.createElement('dl');
  for(const [k,v] of decodeMetar(a.metar)){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=k;dd.textContent=v;table.append(dt,dd);}
  screen.append(head,raw,table,source);
}
async function pollWeather(){
  const watching=['Weather','METAR List','METAR'].includes(page)||page==='Map'&&mapNexrad;
  if(watching&&!document.hidden){
    try{
      const r=await fetch('/weather',{cache:'no-store',signal:AbortSignal.timeout(20000)});
      if(!r.ok)throw Error();
      wx=await r.json();wxFailed=false;
    }catch{wxFailed=true;}
    if(page==='Weather'){showWeatherStatus();drawMap();}
    else if(page==='Map')drawMap();
    else if(page==='METAR List'||page==='METAR')render();
  }
  setTimeout(pollWeather,watching&&!wxFailed&&wx?20000:watching?3000:700);
}
addEventListener('DOMContentLoaded',pollWeather);
