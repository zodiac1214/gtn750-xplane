const paired = !!panelPairing.key();
// Controls are disabled without the key; say so where it cannot be missed.
if (!paired) {
  const banner = document.createElement('p');
  banner.id = 'unpaired'; banner.setAttribute('role', 'status');
  banner.textContent = 'Read only · this device is not paired. Pairing is on (require_key=1 in the plugin settings): on the PC open http://localhost:8750/pair and open the address it shows on this device.';
  document.body.append(banner);
}
let aircraft, sending = false, selectedRadio;
const dialog = document.getElementById('controls');
const editor = document.getElementById('radioFreq');
let replaceEntry = true;
const formatMHz = (khz, radio) => (khz / 1000).toFixed(radio === 'com1' ? 3 : 2);

const references = {
  bug: {name:'Selected heading',unit:'°',min:0,max:360,step:1},
  altitude: {name:'Selected altitude',unit:'ft',min:-1000,max:99999,step:100},
  vs: {name:'Vertical speed',unit:'ft/min',min:-9999,max:9999,step:100},
  ias: {name:'Indicated airspeed',unit:'kt',min:1,max:999,step:1}
};
function formatReference(key,value){
  const n=Math.round(value);
  return key==='bug'?String(n%360 || 360).padStart(3,'0')+'°':n+' '+references[key].unit;
}
// Knob and wheel turns show at once and are sent as the newest value while turning.
const dialEdits={};
function shownTarget(key){
  const edit=dialEdits[key];
  return edit && performance.now()<edit.until ? edit.value : aircraft[key];
}
function attachDial(control,pick,sync){
  let last,travel,moved=false,key,value,sent,busy=false,timer;
  const show=()=>{dialEdits[key]={value,until:performance.now()+1500};displayCockpit();};
  async function pump(){
    if(busy)return;
    busy=true;
    try{
      while(sent!==value){const v=value;await sendControl(key,v);sent=v;}
      el('feedback').textContent='';
    }catch(e){el('feedback').textContent=e.message;delete dialEdits[key];}
    finally{busy=false;if(dialEdits[key])dialEdits[key].until=performance.now()+900;}
  }
  control.style.touchAction='none';
  control.addEventListener('pointerdown',e=>{
    moved=false;key=null;
    const choice=paired && aircraft && e.isPrimary && pick();
    if(!choice)return;
    key=choice.key;value=sent=Math.round(shownTarget(key));
    control.setPointerCapture(e.pointerId);last=e;travel=0;
    timer=setTimeout(()=>{if(!moved && sync){moved=true;value=sync();show();pump();}},700);
  });
  control.addEventListener('pointermove',e=>{
    if(!key || !control.hasPointerCapture(e.pointerId))return;
    const choice=pick();
    travel+=choice.travel(e.clientX-last.clientX,e.clientY-last.clientY)/choice.pixels;last=e;
    const steps=Math.trunc(travel);
    if(!steps)return;
    travel-=steps;moved=true;clearTimeout(timer);
    const r=references[key];
    value+=steps*r.step;
    value=key==='bug'?((value%360)+360)%360:Math.max(r.min,Math.min(r.max,value));
    show();pump();
  });
  for(const type of ['pointerup','pointercancel'])control.addEventListener(type,()=>clearTimeout(timer));
  // A drag or a long press is an adjustment; only a plain tap opens the keypad.
  control.addEventListener('click',e=>{if(moved){moved=false;e.stopImmediatePropagation();e.preventDefault();}},true);
}
const turnRight=(dx,dy)=>dx-dy;
attachDial(document.querySelector('[data-target="bug"]'),()=>({key:'bug',travel:turnRight,pixels:5}),
  ()=>Math.round(aircraft.senseHdg)%360);
attachDial(document.querySelector('.gmc [data-target="altitude"]'),()=>({key:'altitude',travel:turnRight,pixels:12}),
  ()=>Math.round(aircraft.senseAlt/100)*100);
// The wheel's UP end is toward the bottom of the controller: rolling toward UP raises the nose.
attachDial(document.getElementById('pitchWheel'),()=>aircraft.IAS===2?{key:'ias',travel:(dx,dy)=>-dy,pixels:10}:
  aircraft.VS?{key:'vs',travel:(dx,dy)=>dy,pixels:14}:null);

function displayCockpit() {
  refreshMapFields();refreshActiveRow();
  const mode=aircraft?.xpdrMode;
  el('squawk').querySelector('strong').textContent=Number.isInteger(aircraft?.xpdrCode)?String(aircraft.xpdrCode).padStart(4,'0'):'----';
  el('squawk').querySelector('small').textContent=['OFF','STBY','ON','ALT','TEST','GND','TA','TA/RA'][mode]||'—';
  el('ident').disabled=!paired || sending || ![2,3,5,6,7].includes(mode);
  el('ident').classList.toggle('identActive',!!aircraft?.xpdrIdent);
  for(const b of document.querySelectorAll('[data-xpdr]')){
    b.disabled=!paired || !aircraft || sending;b.setAttribute('aria-pressed',String(Number(b.dataset.xpdr)===mode));
  }
  updateCodeEntry();
  const source=['VLOC','VLOC 2','GPS','GPS 2'][aircraft?.CDI];
  el('cdi').title='CDI · '+(source || '—');
  el('obs').textContent=aircraft?.seq===2?'SUSP':'OBS';
  el('obs').disabled=!paired || sending || aircraft?.CDI!==2 || !aircraft?.gpsFix;
  el('cdi').style.color=source?(aircraft.CDI<2?'#71fa75':'#ff5df0'):'';
  el('cdi').disabled=!paired || sending || !source;
  el('micInd').textContent = ({6:'1',7:'2'})[aircraft?.MIC] ?? '—';
  el('monInd').textContent = [1,2].filter(n=>aircraft?.['listen_com'+n]).join(' ') || '—';
  // X-Plane gps_cdi_sensitivity enumeration.
  const phase=['OCN','ENR','TERM','DPRT','MAPR','APR','RNP','LNAV','LNAV+V','L/VNAV','LP','LPV','LP+V','GLS'][aircraft?.cdiScale]||'';
  const live=document.getElementById('gpsLive');
  live.replaceChildren(...(aircraft?[[aircraft.CDI>=2&&aircraft.gpsFix?phase:'','phase'],[aircraft.seq===2?'SUSP':aircraft.seq===1?'OBS':'','mode'],
    [source||'—',aircraft.CDI<2?'vloc':'gps'],[page==='Map'?'':shownFix(aircraft.gpsFix)||'','fix']]:[]).filter(([t])=>t).map(([t,c])=>{
      const s=document.createElement('span');s.textContent=t;s.className=c;return s;}));
  // The pitch wheel shows the target it is driving: VS in VS mode, IAS in IAS mode.
  el('pitchTarget').textContent=aircraft?.VS===2?(v=>(v>0?'+':'')+v+' fpm')(Math.round(shownTarget('vs'))):aircraft?.IAS===2?formatReference('ias',shownTarget('ias')):'';
  for(const b of document.querySelectorAll('[data-target]')){
    const k=b.dataset.target;
    b.querySelector('strong').textContent=aircraft?formatReference(k,shownTarget(k)):'—';
    b.disabled=sending;
  }
  el('goAround').disabled = !paired || !aircraft || sending;
  el('apApply').disabled=!paired || !aircraft || sending;
  for (const b of document.querySelectorAll('[data-mode]')) {
    const v = aircraft?.[b.dataset.mode];
    if(b.dataset.mode==='AP'){
      if(v==null)b.removeAttribute('aria-pressed');
      else b.setAttribute('aria-pressed',String(Boolean(v)));
    }
    b.dataset.status = !v ? '' : (v === 1 && !['AP','FD','YD','TRK'].includes(b.dataset.mode) ? 'Armed' : 'Active');
    b.disabled = !aircraft || !paired || sending;
  }
  for (const w of document.querySelectorAll('.radioWin')) {
    const r = w.dataset.win;
    w.querySelector('strong').textContent = aircraft ? formatMHz(aircraft[r+'_active_khz'],r) : '—';
    w.querySelector('span').textContent = aircraft ? formatMHz(shownTarget(r+'_standby_khz'),r) : '—';
    w.querySelector('.activeKey').disabled = !aircraft || !paired || sending;
  }
  for (const b of document.querySelectorAll('[data-audio]')) {
    const key = b.dataset.audio;
    const selected = key.startsWith('mic_') ? aircraft?.MIC === (key === 'mic_com1' ? 6 : 7) : !!aircraft?.[key];
    b.setAttribute('aria-pressed', String(selected));
    b.disabled = !aircraft || !paired || sending;
  }
  syncRadioPage();stripLabels();
  document.getElementById('coupling').textContent = !aircraft ? 'X-Plane offline' : paired ? '' : 'Read only · pair from the PC';
}

async function refreshCockpit() {
  try {
    const r = await fetch('/cockpit');
    if (!r.ok) throw Error();
    const prev=aircraft;
    aircraft = await r.json();
    flightTimersTick(aircraft);
    const routeChanged=await updateRoute().catch(()=>false);
    vcalcTick();
    if (routeChanged || (aircraft.airport !== prev?.airport || aircraft.procedure !== prev?.procedure || aircraft.transition !== prev?.transition || aircraft.gpsFix !== prev?.gpsFix || aircraft.seq !== prev?.seq || aircraft.legIndex !== prev?.legIndex)) {
      await readPlan();
      if (page === 'Active Flight Plan' || page === 'Procedures') render();
      drawMap();
    }
  } catch { aircraft = null; }
  displayCockpit();
  if (page === 'DALT / TAS / Winds' && useWindSensors && !document.activeElement.matches('input')) render();
}

async function sendControl(action, value, extra={}) {
  const nav=action==='direct-to'?plan?.nav:data;
  const procedureSelection=['load-approach','activate-approach','direct-to'].includes(action) ?
    {airport:nav.airport,procedure:nav.procedure,transition:action==='direct-to'?plan.transition:selection} : {};
  const r = await fetch('/control', {method:'POST',headers:{'Content-Type':'application/json',
    'X-Panel-Key':panelPairing.key()},body:JSON.stringify({action,value,...procedureSelection,...extra})});
  if (!r.ok) throw Error((r.status === 409 || action==='route' && r.status===400) ? r.statusText : r.status === 400 ? 'Invalid control value.' : 'Check cockpit state before retrying.');
}

async function operate(fn) {
  if (sending) return;
  const msg = document.getElementById('feedback');
  // Say why nothing happened instead of ignoring the touch.
  if (!aircraft || !paired) {
    msg.textContent = !aircraft ? 'X-Plane is offline.' : 'Read only: this device is not paired. Open the pairing link from the PC (http://localhost:8750/pair) on this device.';
    return;
  }
  sending = true;
  msg.textContent = ''; displayCockpit();
  try { await fn(); }
  catch (e) { msg.textContent = e.message; }
  finally { await refreshCockpit(); sending = false; displayCockpit(); }
}

function updateCodeEntry(){
  el('xpdrSet').disabled=!paired || !aircraft || sending || !/^[0-7]{4}$/.test(el('xpdrInput').value);
}
el('goAround').onclick = () => operate(() => sendControl('TOGA'));
el('ident').onclick=()=>operate(()=>sendControl('ident'));
let replaceSquawk=true;
el('squawk').onclick=()=>{
  if(page==='Transponder')return;
  const code=aircraft?.xpdrCode;
  el('xpdrInput').value=Number.isInteger(code)?String(code).padStart(4,'0'):'';
  replaceSquawk=true;updateCodeEntry();go('Transponder');
};
for(const digit of '01234567'){
  const b=document.createElement('button');b.textContent=digit;
  b.style.setProperty('--col',Number(digit)%4);b.style.setProperty('--row',Math.floor(Number(digit)/4));
  b.onclick=()=>{
    const field=el('xpdrInput');
    if(replaceSquawk)field.value='';
    replaceSquawk=false;
    if(field.value.length<4)field.value+=digit;
    updateCodeEntry();
  };
  el('xpdrKeys').append(b);
}
el('xpdrErase').onclick=()=>{const f=el('xpdrInput');f.value=f.value.slice(0,-1);replaceSquawk=false;updateCodeEntry();};
el('xpdrVfr').onclick=()=>{el('xpdrInput').value='1200';replaceSquawk=true;updateCodeEntry();};
el('xpdrSet').onclick=()=>operate(async()=>{
  await sendControl('xpdrCode',Number(el('xpdrInput').value));
  if(page==='Transponder')el('back').click();
});
for(const b of document.querySelectorAll('[data-xpdr]'))b.onclick=()=>operate(()=>sendControl('xpdrMode',Number(b.dataset.xpdr)));
el('obs').onclick=()=>operate(()=>sendControl('gps-obs',aircraft.seq));
el('cdi').onclick=()=>operate(()=>sendControl('CDI',aircraft.CDI<2?2:0));

function openControls(section) {
  for (const panel of dialog.querySelectorAll('section')) panel.hidden = panel.id !== section;
  el('closeControls').textContent = section === 'apEditor' ? 'Cancel' : 'Back';
  dialog.showModal();
}

// COM / NAV standby entry as a GTN page: the trainer's round numeric keys (navigation.js keypad), Find, XFER and Enter.
const radioPages={'COM Standby':'com1','NAV Standby':'nav1'};
let radioState={fresh:true,value:''};
// The active half of each window flip-flops active and standby (the unit's XFER); the standby half opens the tuning keypad.
for (const b of document.querySelectorAll('[data-active]')) b.onclick = () => operate(() => sendControl('swap_' + b.dataset.active));
for (const b of document.querySelectorAll('[data-radio]')) b.onclick = () => {
  const radio = b.dataset.radio, next = radio==='com1' ? 'COM Standby' : 'NAV Standby';
  radioState = {fresh:true,value:aircraft ? formatMHz(aircraft[radio+'_standby_khz'],radio) : ''};
  if (radioPages[page]) {page = next; render();} else go(next);
};
function radioValid(v, radio) {
  const khz = Math.round(Number(v)*1000);
  return /^\d{3}(\.\d{1,3})?$/.test(v) && (radio === 'com1' ?
    khz >= 118000 && khz <= 136990 && khz%5 === 0 && khz%25 !== 20 :
    khz >= 108000 && khz <= 117950 && khz%50 === 0);
}
// The first key typed replaces the shown entry; later keys extend it. `s.fresh` records that (it also tells XFER whether the
// entry was touched). Works for the keypad's keys, a keyboard and fill() alike; `clean` shapes the text.
function freshEntry(input, s, clean = v => v) {
  let last = input.value;
  input.addEventListener('input', () => {
    let v = input.value;
    if (s.fresh && v.length > last.length && v.startsWith(last)) v = v.slice(last.length);
    s.fresh = false; input.value = last = clean(v);
    el('screen').classList.remove('found'); el('pageKey').hidden = false;
  });
}
const gtnKey = (cls, label, aria, onclick) => {
  const k = mk('button', cls, label); k.type = 'button'; k.setAttribute('aria-label', aria || label); k.onclick = onclick; return k;
};
function radioPage(screen) {
  const radio = selectedRadio = radioPages[page], com = radio === 'com1', st = radioState, name = com ? 'COM' : 'NAV';
  const input = document.createElement('input');
  input.id = 'radioFreq'; input.value = st.value; input.setAttribute('aria-label', name + ' standby frequency');
  // Digits only: the decimal point is fixed after the third digit, a leading 1 is implied, and Enter completes missing digits.
  const clean = v => {
    let d = v.replace(/\D/g, ''); if (d && d[0] !== '1') d = '1' + d;
    d = d.slice(0, com ? 6 : 5); return d.length > 3 ? d.slice(0, 3) + '.' + d.slice(3) : d;
  };
  const shown = v => {if (st.fresh) return v; const d = v.replace(/\D/g, ''); return d.slice(0, 3).padEnd(3, '_') + '.' + d.slice(3).padEnd(com ? 3 : 2, '_');};
  const tune = xfer => {
    const khz = completeFreq(input.value, com);
    if (!(khz > 0 && radioValid((khz/1000).toFixed(3), radio))) {pad.querySelector('.hint').textContent = 'Enter a valid channel in MHz.'; return;}
    operate(async () => {
      await sendControl(xfer ? (st.fresh ? 'swap_' : 'transfer_') + radio : radio + '_standby_khz', khz);
      if (!(xfer && st.fresh)) rememberFreq(radio, khz);
      if (radioPages[page]) el('back').click();
    });
  };
  const find = gtnKey('radioFind', 'Find', 'Find', () => go('Radio Find')); 
  const monitor = gtnKey('radioMonitor', 'Monitor', 'Monitor', () => {}); monitor.disabled = true; monitor.hidden = !com;
  const xfer = gtnKey('radioXfer', '↕ XFER', 'XFER', () => tune(true)); xfer.id = 'radioXfer';
  keypad(screen, input, {title: name + ' Standby', numeric: true, format: shown, blank: true, ok: () => liveRadio(), enter: () => tune(false),
    extra: mk('div', 'radioExtra', null, find, monitor, xfer)});
  const pad = screen.querySelector('.pad');
  pad.querySelector('.hint').setAttribute('role', 'status');
  freshEntry(input, st, clean);
  input.addEventListener('input', () => {st.value = input.value; pad.querySelector('.hint').textContent = '';});
  syncRadioPage();
}
// A typed entry completes to a channel: 121.5 -> 121.500, 12152 -> 121.525 (25 kHz), NAV 114.3 -> 114.30. NaN while under three digits.
function completeFreq(v, com) {
  const d = v.replace(/\D/g, ''); if (d.length < 3) return NaN;
  let f = d.slice(3);
  if (com) f = f.length === 2 ? f + (/[27]$/.test(f) ? '5' : '0') : f.padEnd(3, '0'); else f = f.padEnd(2, '0');
  return Math.round(Number(d.slice(0, 3) + '.' + f) * 1000);
}
const liveRadio = () => !!aircraft && paired && !sending;
function syncRadioPage() {
  if (!radioPages[page]) return;
  el('pageKey').disabled = !liveRadio(); el('radioXfer').disabled = !liveRadio();
}
// ---- Frequency memory: Recent and User lists live in this browser, per radio.
const freqList = (radio, kind) => {try {return JSON.parse(localStorage.getItem('gtnFreq.' + radio + '.' + kind) || '[]');} catch {return [];}};
const saveFreqList = (radio, kind, list) => {try {localStorage.setItem('gtnFreq.' + radio + '.' + kind, JSON.stringify(list));} catch {}};
const rememberFreq = (radio, khz) => saveFreqList(radio, 'recent', [khz, ...freqList(radio, 'recent').filter(k => k !== khz)].slice(0, 10));
const freqOk = (khz, radio) => radioValid((khz/1000).toFixed(3), radio);
const airportFreqs = id => getProcedure(id).then(d => d.frequencies || []).catch(() => []);
// Frequency rows as the unit draws them: name and "More Information..." beside a key with the frequency.
function freqPairs(container, freqs, onpick, enabled = true) {
  const list = mk('div', 'freqPairs');
  for (const f of freqs) {
    const info = mk('div', 'freqInfo', null, mk('b', '', f.label), mk('small', '', 'More Information...'));
    const val = mk('button', 'freqVal', formatMHz(f.khz, 'com1')); val.type = 'button';
    val.disabled = !enabled || !freqOk(f.khz, 'com1'); val.onclick = () => onpick(f, val);
    list.append(mk('div', 'freqPair', null, info, val));
  }
  if (!freqs.length) list.append(mk('p', '', 'No frequencies listed for this airport.'));
  container.append(list); return list;
}
// Waypoint Info → airport: tapping a frequency loads COM1 standby through the normal control.
function setComStandby(f, btn) {
  operate(async () => {
    await sendControl('com1_standby_khz', f.khz); rememberFreq('com1', f.khz);
    const old = btn.textContent; btn.textContent = 'Standby ✓'; setTimeout(() => {if (btn.isConnected) btn.textContent = old;}, 1800);
  });
}
// Find: Recent / Nearest / Flight Plan / User, for COM (airports) and NAV (navaids).
const findTabNames = ['Recent', 'Nearest', 'Flight Plan', 'User'];
let findTab = 'Recent', freqAirport;
function radioFind(screen) {
  const radio = selectedRadio, com = radio === 'com1', name = com ? 'COM' : 'NAV', pos = positionFix;
  screen.className = 'findPage'; el('title').hidden = true;
  const list = mk('div', 'dtoList comList'), tabs = mk('div', 'findTabs');
  const kindWord = {Recent: 'Recent', Nearest: 'Nearest ' + (com ? 'Airport' : 'VOR'), 'Flight Plan': 'Flight Plan ' + (com ? 'Airport' : 'Navaid'), User: 'User'};
  for (const t of findTabNames) {
    const b = mk('button', '', t); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(t === findTab));
    b.onclick = () => {findTab = t; render();}; tabs.append(b);
  }
  const panel = mk('section', 'comFind', null, mk('h2', '', 'Find ' + kindWord[findTab] + ' ' + name + ' Frequencies'), tabs, list);
  panel.setAttribute('aria-label', 'Find ' + name + ' Frequencies'); screen.append(panel);
  const pick = khz => {radioState = {fresh:false, value:formatMHz(khz, radio)}; el('back').click();};
  const none = text => list.append(mk('p', 'findNone', text));
  const freqKey = (khz, extra) => {
    const b = mk('button', 'freqOnly', formatMHz(khz, radio)); b.type = 'button'; b.disabled = !freqOk(khz, radio); b.onclick = () => pick(khz);
    return extra ? mk('div', 'freqUser', null, b, extra) : b;
  };
  // Airport or navaid row: identifier and name, distance and bearing, then the key that picks (or opens) its frequencies.
  const row = (r, press, label) => {
    const [t, dist] = pos ? bearingDistance(pos, r) : ['', ''];
    const arrow = mk('i', 'dtoArrow', '↑'); if (pos) arrow.style.transform = 'rotate(' + (parseFloat(t) - pos.heading) + 'deg)';
    const key = mk('button', '', label); key.type = 'button'; press(key);
    list.append(mk('div', 'findRow', null, mk('div', 'who', null, mk('b', '', r.id), mk('small', '', r.name || ''), com ? mk('i', 'aptGlyph') : ''),
      mk('div', 'where', null, mk('span', '', dist), pos ? mk('span', '', null, arrow, mk('b', '', ' ' + magnetic(parseFloat(t)))) : ''), key));
    return key;
  };
  const airportRow = r => {
    const key = row(r, k => {k.disabled = true;}, '…');
    airportFreqs(r.id).then(fs => {
      if (!key.isConnected) return;
      const ok = fs.filter(f => freqOk(f.khz, 'com1'));
      if (!fs.length) key.textContent = 'None';
      else if (fs.length === 1) {key.textContent = formatMHz(fs[0].khz, 'com1'); key.disabled = !ok.length; key.onclick = () => pick(fs[0].khz);}
      else {key.innerHTML = 'Multiple<br>FREQ'; key.disabled = false; key.onclick = () => {freqAirport = {id:r.id, name:r.name}; go('Radio Airport');};}
    });
  };
  const navaidRow = r => row(r, k => {if (Number.isFinite(r.freq) && freqOk(r.freq, 'nav1')) k.onclick = () => pick(r.freq); else k.disabled = true;},
    Number.isFinite(r.freq) ? formatMHz(r.freq, 'nav1') : '—');
  const show = r => com ? airportRow(r) : navaidRow(r);
  if (findTab === 'Recent') {
    for (const k of freqList(radio, 'recent')) list.append(freqKey(k));
    if (!list.children.length) none('None');
  } else if (findTab === 'User') {
    const add = mk('button', 'freqAdd', 'Add entry'); add.type = 'button';
    const refreshAdd = () => {
      const khz = completeFreq(radioState.value, com);
      add.textContent = radioState.value && freqOk(khz, radio) ? 'Add ' + radioState.value : 'Add entry';
      add.disabled = !(radioState.value && freqOk(khz, radio) && !freqList(radio, 'user').includes(khz));
    };
    for (const k of freqList(radio, 'user')) {
      const rm = mk('button', 'freqRemove', '✕'); rm.type = 'button'; rm.setAttribute('aria-label', 'Remove ' + formatMHz(k, radio));
      rm.onclick = () => {saveFreqList(radio, 'user', freqList(radio, 'user').filter(x => x !== k)); render();};
      list.append(freqKey(k, rm));
    }
    refreshAdd(); add.onclick = () => {saveFreqList(radio, 'user', [...freqList(radio, 'user'), completeFreq(radioState.value, com)]); render();};
    if (!list.children.length) none('None'); list.append(add);
  } else if (findTab === 'Nearest') {
    if (!pos) none('Waiting for aircraft position');
    else navGet('/points', {q:'', nearest:'1', kind:com ? 1 : 3, lat:pos.lat, lon:pos.lon}).then(rows => {
      if (!list.isConnected) return;
      for (const r of rows.slice(0, 10)) show(r);
      if (!rows.length) none('None within 200 NM');
    }).catch(() => {if (list.isConnected) none('Navigation database unavailable');});
  } else {
    const f = flightRoute, legs = f?.legs || [], ids = [];
    const add = id => {if (id && !ids.includes(id)) ids.push(id);};
    if (com) {add(f?.fields?.ADEP); legs.filter(l => l.kind === 1).forEach(l => add(l.id)); add(f?.fields?.ADES);}
    else legs.filter(l => l.kind === 3).forEach(l => add(l.id));
    if (!ids.length) none('Flight plan is empty');
    Promise.all(ids.map(id => com ?
      getProcedure(id).then(d => ({id, name:d.name, lat:d.datum_lat, lon:d.datum_lon})).catch(() => ({id})) :
      navGet('/points', {q:id, nearest:'0', kind:3, lat:pos?.lat ?? 0, lon:pos?.lon ?? 0}).then(fs => fs.find(r => r.id === id) || {id}).catch(() => ({id}))
    )).then(rows => {if (list.isConnected) rows.forEach(r => (Number.isFinite(r.lat) ? show(r) : show({...r, lat:0, lon:0})));});
  }
}
// Airport Frequencies: the unit's pop-up over the Find page; picking a frequency fills the standby entry.
function radioAirport(screen) {
  screen.className = 'findPage'; el('title').hidden = true;
  if (selectedRadio) {radioFind(screen); screen.querySelector('.comFind').inert = true; screen.append(mk('div', 'findDim'));}  // the Find page stays visible, dimmed, behind the pop-up
  screen.className = 'findPage';
  const a = freqAirport || {id:'', name:''}, list = mk('div', 'dtoList');
  const panel = mk('section', 'airFreq', null, mk('h2', '', 'Airport Frequencies'),
    mk('div', 'airId', null, mk('small', '', 'Airport:'), mk('b', '', a.id)), list);
  panel.setAttribute('aria-label', 'Airport Frequencies'); screen.append(panel);
  airportFreqs(a.id).then(fs => {
    if (!list.isConnected) return;
    freqPairs(list, fs, f => {radioState = {fresh:false, value:formatMHz(f.khz, 'com1')}; historyStack.pop(); el('back').click();});
  });
}
// ---- Top strip: station ident and type under NAV, facility name for COM, from what is already loaded.
const stationType = new Map();
let warmAt = 0;
function warmFacilities() {
  if (!positionFix || Date.now() - warmAt < 120000) return;
  warmAt = Date.now();
  navGet('/points', {q:'', nearest:'1', kind:1, lat:positionFix.lat, lon:positionFix.lon}).then(rows => rows.slice(0, 6).forEach(r => airportFreqs(r.id))).catch(() => {});
  for (const id of [flightRoute?.fields?.ADEP, flightRoute?.fields?.ADES]) if (id) airportFreqs(id);
}
const facilityKind = label => {
  const t = String(label).toUpperCase().split(/\s+/).pop();
  return ({TOWER:'TWR', GROUND:'GND', APPROACH:'APP', DEPARTURE:'DEP', CLEARANCE:'CLR', ATIS:'ATIS'})[t] || t;
};
// The nearest airport that lists this frequency, and only within 50 NM of the aircraft: a remembered airport that shares it is not "here".
function facilityFor(khz) {
  const pos = positionFix; if (!pos) return '';
  let best = '', bestNm = 50;
  for (const d of new Set([data, ...catalog.values()])) {
    const f = d?.frequencies?.find(f => f.khz === khz);
    if (!f || !Number.isFinite(d.datum_lat) || !Number.isFinite(d.datum_lon)) continue;
    const nm = parseFloat(bearingDistance(pos, {lat:d.datum_lat, lon:d.datum_lon})[1]);
    if (nm < bestNm) {bestNm = nm; best = d.airport + ' ' + facilityKind(f.label);}
  }
  return best;
}
function stripLabels() {
  warmFacilities();
  const nav = aircraft?.nav1Id || aircraft?.nav1DmeId || '';
  if (nav && !stationType.has(nav)) {
    stationType.set(nav, '');
    const pos = positionFix;
    navGet('/points', {q:nav, nearest:'0', kind:3, lat:pos?.lat ?? 0, lon:pos?.lon ?? 0})
      .then(rows => stationType.set(nav, rows.some(r => r.id === nav && (!pos || parseFloat(bearingDistance(pos, r)[1]) <= 200)) ? 'VOR' : '')).catch(() => stationType.delete(nav));
  }
  const text = {com1: aircraft ? facilityFor(aircraft.com1_active_khz) : '', nav1: nav};
  const kind = {nav1: nav && stationType.get(nav) ? nav + ' ' + stationType.get(nav) : ''};
  for (const b of document.querySelectorAll('[data-active]')) {
    const r = b.dataset.active;
    for (const [cls, value] of [['ident', text[r]], ['kind', kind[r]]]) {
      let n = b.querySelector('.' + cls);
      if (!n) {n = document.createElement('em'); n.className = cls; b.append(n);}
      if (n.textContent !== (value || '')) n.textContent = value || '';
    }
  }
}
// Audio Panel and Intercom are GTN pages now; Audio's keys keep their data-audio hooks so displayCockpit() lights them.
const openPage = name => {
  if (page === name) return;
  if (page === 'Audio Panel' || page === 'Intercom Setup') {page = name; render();} else go(name);
};
document.getElementById('audioBtn').onclick = () => openPage('Audio Panel');
function audioPage(screen) {
  screen.className = 'audioPage'; el('title').hidden = true;
  const key = (label, audio, cls = '') => {
    const b = mk('button', cls, label); b.type = 'button';
    if (audio) {b.dataset.audio = audio; b.onclick = () => operate(() => sendControl(audio, aircraft[audio] ? 0 : 1));} else notAvailable(b);
    return b;
  };
  const left = mk('div', 'audioLeft', null, mk('h2', '', 'Audio Panel'), key('Split Mode'), key('Playback Controls'), key('Cabin Speaker'), key('Speaker Volume'), key('3D Audio'));
  const mon = mk('div', 'audioCol', null, mk('small', '', 'Monitored Radios'),
    ...[['COM1', 'listen_com1'], ['COM2', 'listen_com2'], ['NAV1', 'listen_nav1'], ['NAV2', 'listen_nav2']].map(([l, a]) => key(l, a)));
  const mic = mk('div', 'audioCol', null, mk('small', '', 'MIC Selection'), key('COM1 MIC', 'mic_com1'), key('COM2 MIC', 'mic_com2'), key('Passenger Address'));
  for (const b of [...mon.querySelectorAll('button'), ...mic.querySelectorAll('button')]) b.setAttribute('aria-label', b.textContent);
  screen.append(left, mk('div', 'audioRight', null, mon, mic));
  displayCockpit();
}
const seats=['Pilot','Co-Pilot','Passenger'];
const intercom=seats.map(()=>({volume:80,auto:true,squelch:25}));
let seat=0, seatOpen=false, audioContext;
function showSeat() {
  if(!el('icsVol'))return;
  const ch=intercom[seat];
  el('icsVol').value=ch.volume; el('icsSq').value=ch.squelch; el('icsSq').disabled=ch.auto;
  el('icsAuto').setAttribute('aria-pressed',String(ch.auto));
  el('icsVolText').textContent=ch.volume+'%';el('icsSqText').textContent=ch.auto?'Auto':ch.squelch+'%';
  el('icsTitle').textContent=seats[seat]+' Audio Setup';
  [...el('seats').children].forEach((b,i)=>b.setAttribute('aria-pressed',String(seatOpen&&seat===i)));
  el('screen').classList.toggle('icsOpen',seatOpen);
  el('icsVolDown').disabled=ch.volume<=0;el('icsVolUp').disabled=ch.volume>=100;
  el('icsSqDown').disabled=ch.auto||ch.squelch<=0;el('icsSqUp').disabled=ch.auto||ch.squelch>=100;
  el('icsLevel').value=ch.volume+'% volume · '+(ch.auto?'automatic squelch':ch.squelch+'% squelch');
}
el('icsBtn').onclick=()=>openPage('Intercom Setup');
// Intercom Setup: three seat keys joined by the trainer's arrows; a seat opens its Volume / Squelch pop-up over the dimmed page.
function intercomPage(screen){
  screen.className='icsPage';el('title').hidden=true;seatOpen=false;
  const slider=(id,label)=>{const i=mk('input');i.type='range';i.min=0;i.max=100;i.id=id;i.setAttribute('aria-label',label);return i;};
  const seatsBox=mk('div','',null);seatsBox.id='seats';
  for(const [i,name] of seats.entries()){
    const b=mk('button','seat'+i,name+' VOL/SQ');b.type='button';b.onclick=()=>{seat=i;seatOpen=true;showSeat();};seatsBox.append(b);
  }
  const arrowKey=(id,label,dir,onclick)=>{const b=mk('button','icsStep '+dir);b.id=id;b.type='button';b.setAttribute('aria-label',label);b.onclick=onclick;return b;};
  const step=(key,d)=>()=>{const ch=intercom[seat];ch[key]=Math.max(0,Math.min(100,ch[key]+d));showSeat();};
  const auto=mk('button','',null,'Auto Squelch');auto.id='icsAuto';auto.type='button';
  auto.onclick=()=>{intercom[seat].auto=!intercom[seat].auto;showSeat();};
  const check=mk('button','','Test signal');check.id='icsCheck';check.type='button';
  const level=mk('output');level.id='icsLevel';
  const vol=slider('icsVol','Volume'),sq=slider('icsSq','Squelch');
  const volText=mk('b');volText.id='icsVolText';const sqText=mk('b');sqText.id='icsSqText';
  const title=mk('h3');title.id='icsTitle';
  const panel=mk('section','icsBox',null,title,
    mk('div','icsRow',null,mk('span','','Volume'),arrowKey('icsVolDown','Volume down','l',step('volume',-10)),mk('div','wedge',null,volText,vol),arrowKey('icsVolUp','Volume up','r',step('volume',10))),
    mk('div','icsRow',null,auto,arrowKey('icsSqDown','Squelch down','l',step('squelch',-10)),mk('div','wedge',null,sqText,sq),arrowKey('icsSqUp','Squelch up','r',step('squelch',10))),
    mk('div','icsTest',null,check,level));
  const arrows=['h','l','r'].map(k=>{const a=mk('i','icsArrow '+k);a.setAttribute('aria-hidden','true');return a;});
  screen.append(mk('h2','','Intercom Setup'),...arrows,seatsBox,mk('div','icsDim'),panel);
  vol.oninput=e=>{intercom[seat].volume=Number(e.target.value);showSeat();};
  sq.oninput=e=>{intercom[seat].squelch=Number(e.target.value);showSeat();};
  check.onclick=async()=>{
    const ch=intercom[seat];
    if(!ch.auto && ch.squelch>=60){el('icsLevel').value='Test signal below squelch threshold';return;}
    audioContext ??= new AudioContext(); await audioContext.resume();
    const osc=audioContext.createOscillator(),gain=audioContext.createGain(),t=audioContext.currentTime;
    osc.frequency.value=550;gain.gain.setValueAtTime(0,t);gain.gain.linearRampToValueAtTime(ch.volume/100*0.12,t+.02);
    gain.gain.linearRampToValueAtTime(0,t+.35);osc.connect(gain).connect(audioContext.destination);osc.start(t);osc.stop(t+.36);
  };
  showSeat();
}
for (const b of document.querySelectorAll('[data-mode]')) b.onclick = () =>
  operate(() => sendControl(b.dataset.mode));
document.getElementById('closeControls').onclick = () => dialog.close();
(async function pollCockpit() {
  if (!sending) await refreshCockpit();
  setTimeout(pollCockpit,document.hidden?1500:400);
})();

el('pitchWheel').onclick=()=>openControls('pitchMenu');
let editTarget, initialNumberSelected;
const apValue=el('apValue');
for(const button of document.querySelectorAll('[data-target]')){
  button.onclick=()=>{
    editTarget=button.dataset.target;
    const ref=references[editTarget];
    el('apName').textContent=ref.name;
    apValue.setAttribute('aria-label',ref.name);
    apValue.value=aircraft?String(Math.round(aircraft[editTarget]) || 0):'';
    if(editTarget==='bug' && apValue.value==='0')apValue.value='360';
    el('apUnits').textContent=ref.unit;
    el('apDown').textContent='−'+ref.step;el('apUp').textContent='+'+ref.step;
    el('apSign').disabled=ref.min>=0;
    el('apError').textContent=!paired?'Pair this tablet to set this value.':!aircraft?'X-Plane offline':'';
    openControls('apEditor');apValue.focus();apValue.select();initialNumberSelected=true;
  };
}
apValue.addEventListener('pointerdown',()=>{initialNumberSelected=false;});
apValue.addEventListener('keydown',()=>{initialNumberSelected=false;});
for(const key of ['1','2','3','4','5','6','7','8','9','±','0','⌫']){
  const button=document.createElement('button');button.textContent=key;
  if(key==='±')button.id='apSign';
  if(key==='⌫'){button.setAttribute('aria-label','Backspace');button.className='apBack';}
  button.onpointerdown=e=>e.preventDefault();
  button.onclick=()=>{
    if(key==='±'){apValue.value=apValue.value.startsWith('-')?apValue.value.slice(1):'-'+apValue.value;}
    else{
      let start=apValue.selectionStart,end=apValue.selectionEnd;
      if(key==='⌫' && initialNumberSelected)start=end=apValue.value.length;
      if(key==='⌫' && start===end)start=Math.max(0,start-1);
      if(key!=='⌫' && apValue.value.length-(end-start)>=apValue.maxLength)return;
      apValue.setRangeText(key==='⌫'?'':key,start,end,'end');
    }
    initialNumberSelected=false;apValue.focus();el('apError').textContent='';
  };
  el('apKeys').append(button);
}
for(const [button,direction] of [[el('apDown'),-1],[el('apUp'),1]]){
  button.onclick=()=>{
    const r=references[editTarget];
    let n=Number(apValue.value)+direction*r.step;
    if(!Number.isFinite(n))return;
    if(editTarget==='bug')n=((n%360)+360)%360 || 360;
    apValue.value=String(Math.max(r.min,Math.min(r.max,n)));el('apError').textContent='';
  };
}
el('apApply').onclick=()=>{
  const r=references[editTarget],n=Number(apValue.value);
  if(!/^-?\d+$/.test(apValue.value) || n<r.min || n>r.max){
    el('apError').textContent='Enter '+r.min+' to '+r.max+' '+r.unit+'.';return;
  }
  operate(async()=>{
    try{await sendControl(editTarget,n);dialog.close();}
    catch(e){el('apError').textContent=e.message;}
  });
};
apValue.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();el('apApply').click();}};

// Title icon: pick the sprite cell from the title text (the unit draws a small icon before it).
{
  const t = el('title'), icons = {'Home':0, 'Active Flight Plan':1, 'Procedures':2, 'Procedures – Approach':3, 'PROC – Approach':3, 'PROC – Departure':4, 'PROC – Arrival':5, 'Nearest':6, 'Utilities':8, 'System':9};
  const mark = () => {const i = icons[t.textContent]; if (i == null) {delete t.dataset.ti; t.style.removeProperty('--ti');} else {t.dataset.ti = i; t.style.setProperty('--ti', i);}};
  new MutationObserver(mark).observe(t, {childList:true, characterData:true, subtree:true}); mark();
}
