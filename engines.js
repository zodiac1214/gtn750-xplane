// Engine panel: every engine of the loaded aircraft side by side (twins as well as singles), live from X-Plane.
// Read only. Limits come from the aircraft's Plane Maker settings, through /engines-state.
'use strict';
const $ = (sel, root=document) => root.querySelector(sel);

// One card per reading. range(limits, seen) gives the bar's scale; it widens to fit the aircraft's limits.
const GAUGES = [
  {k:'map', label:'MAP', unit:'in Hg', range:l => [10, Math.max(35, up((l.redHigh||0)+3, 5))], fmt:v => v.toFixed(1)},
  {k:'rpm', label:'RPM', unit:'', range:l => [0, Math.max(2800, up((l.redHigh||0)*1.06, 100))], fmt:v => Math.round(v/10)*10},
  {k:'flow', label:'FF', conv:'vol', range:(l, seen) => [0, Math.max(20, up((l.redHigh||0)*1.1, 5), up(seen*1.25, 5))], fmt:v => v.toFixed(1)},
  {k:'fuelP', label:'FUEL P', unit:'PSI', optional:true, range:(l, seen) => [0, Math.max(40, up((l.redHigh||0)*1.15, 5), up(seen*1.25, 5))], fmt:v => v.toFixed(1)},
  {k:'oilP', label:'OIL P', unit:'PSI', range:l => [0, Math.max(120, up((l.redHigh||0)*1.1, 10))], fmt:v => Math.round(v)},
  {k:'oilT', label:'OIL T', conv:'temp', range:l => [40, Math.max(260, up((l.redHigh||0)+20, 10))], fmt:v => Math.round(v)},
  {k:'cht', label:'CHT', conv:'temp', range:l => [100, Math.max(500, up((l.redHigh||0)+25, 25))], fmt:v => Math.round(v)},
  {k:'egt', label:'EGT', conv:'temp', range:l => [800, Math.max(1650, up((l.redHigh||0)+50, 50))], fmt:v => Math.round(v)},
  {k:'tit', label:'TIT', conv:'temp', optional:true, range:l => [800, Math.max(1750, up((l.redHigh||0)+100, 50))], fmt:v => Math.round(v)},
];
// Unit label and shown value of a gauge in the units chosen on this device (units.js); data stays in °F and US gallons.
const unitOf = g => g.conv === 'temp' ? units.tempUnit() : g.conv === 'vol' ? units.flowUnit().toUpperCase() : g.unit;
const shown = (g, v) => g.conv === 'temp' ? units.fromF(v) : g.conv === 'vol' ? units.fromGal(v) : v;
function up(v, step) { return Math.ceil(v/step)*step; }
const num = Number.isFinite;

// 'warning' past a red line, 'caution' in a yellow range. Low limits only count while the engine runs.
function judge(v, band, running) {
  if (!num(v) || !band) return '';
  const low = running !== false;
  if (num(band.redHigh) && v >= band.redHigh) return 'warning';
  if (low && num(band.redLow) && v <= band.redLow) return 'warning';
  if (num(band.yellowHigh) && v > band.yellowHigh) return 'caution';
  if (low && num(band.yellowLow) && v < band.yellowLow) return 'caution';
  return '';
}
// Coloured strip segments [from, to, class] over the scale [min, max].
function bands(band, min, max) {
  if (!band || !Object.keys(band).length) return [];
  const out = [], rl = band.redLow, yl = band.yellowLow, yh = band.yellowHigh, rh = band.redHigh;
  let g0 = min, g1 = max;
  if (num(rl)) { out.push([min, rl, 'r']); g0 = rl; }
  if (num(yl)) { out.push([g0, yl, 'y']); g0 = yl; }
  if (num(rh)) { out.push([rh, max, 'r']); g1 = rh; }
  if (num(yh)) { out.push([yh, g1, 'y']); g1 = yh; }
  out.push([g0, g1, 'g']);
  return out.filter(([a, b]) => b > a);
}
const pct = (v, [min, max]) => Math.max(0, Math.min(100, (v-min)/(max-min)*100));

// ---- polling
let state = null, updated = 0, layout = '';
const status = $('#status'), connection = $('#connection');
async function poll() {
  if (!document.hidden) {
    try {
      const r = await fetch('/engines-state', {headers:{'X-Panel-Key':panelPairing.key()||''}, cache:'no-store', signal:AbortSignal.timeout(1800)});
      if (!r.ok) throw Error();
      state = await r.json(); updated = performance.now();
      connection.textContent = 'Engines · X-Plane';
    } catch {}
    render();
  }
  setTimeout(poll, document.hidden || !state ? 500 : 250);
}

// ---- layout: rebuilt only when the aircraft's engines change
function names(count) {
  if (count === 1) return [''];
  if (count === 2) return ['L', 'R'];
  return Array.from({length:count}, (_, i) => String(i+1));
}
function shownGauges(s) {
  return GAUGES.filter(g => {
    if (g.k === 'tit') return s.turbo && s.engines.some(e => num(e.tit));
    if (g.optional) return s.engines.some(e => num(e[g.k]));
    return true;
  });
}
function columns(n) {
  const landscape = innerWidth > innerHeight;
  if (landscape) return n;
  return innerWidth < 600 ? Math.ceil(n/3) : Math.ceil(n/2);
}
function build(s) {
  const eng = names(s.count), gauges = shownGauges(s);
  const panel = $('#panel'), grid = $('#gauges');
  grid.style.setProperty('--cols', columns(gauges.length));
  grid.innerHTML = gauges.map(g =>
    `<section class="card gauge" data-g="${g.k}" aria-label="${g.label}"><h3>${g.label}<small>${unitOf(g) || '&nbsp;'}</small></h3><div class="bars">` +
    eng.map((name, i) => `<div class="bar" data-e="${i}"><span class="eng">${name || '&nbsp;'}</span><div class="track"><div class="scale"></div><div class="fill"></div></div>` +
      `<output class="val" aria-label="${g.label}${name ? ' '+name : ''}">--</output></div>`).join('') + '</div></section>').join('');
  const cyl = $('#cyl');
  const withCyl = s.cylinders > 0 && s.engines.some(e => e.egtCyl.length || e.chtCyl.length);
  panel.classList.toggle('nocyl', !withCyl);
  cyl.hidden = !withCyl;
  cyl.innerHTML = withCyl ? s.engines.map((e, i) =>
    `<section class="card cylcard" data-e="${i}" aria-label="Cylinders${eng[i] ? ' '+eng[i] : ''}"><h2><span>${s.count === 1 ? 'CYLINDERS' : eng[i]+' ENGINE'}</span>` +
    `<span class="cylkey"><i></i>EGT<i class="w"></i>CHT ${units.tempUnit()}</span></h2><div class="cyls">` +
    Array.from({length:s.cylinders}, (_, c) => `<div class="cy" data-c="${c}"><b>${c+1}</b><div class="col"><i class="egt"></i><i class="chtmark"></i></div>` +
      `<output class="e">--</output><output class="c">--</output></div>`).join('') + '</div></section>').join('') : '';
  // Scale strips are drawn by render(), on the same range as the fills; a new layout (or aircraft) starts afresh.
  for (const g of GAUGES) { g.seen = 0; g.drawn = null; }
}
// Colour bands and redline marks of one gauge, on the range its bars fill against.
function drawScale(g, band, range) {
  for (const scale of $('#gauges').querySelectorAll(`[data-g="${g.k}"] .scale`)) {
    scale.innerHTML = bands(band, ...range).map(([a, b, c]) => `<i class="band-${c}" style="bottom:${pct(a, range)}%;top:${100-pct(b, range)}%"></i>`).join('');
    const track = scale.parentElement;
    track.querySelectorAll('.line').forEach(l => l.remove());
    for (const red of [band?.redLow, band?.redHigh]) if (num(red) && red > range[0] && red < range[1])
      track.insertAdjacentHTML('beforeend', `<i class="line" style="bottom:calc(${pct(red, range)}% - 1px)"></i>`);
  }
}

// ---- drawing
function render() {
  const live = state && performance.now()-updated < 2500;
  status.hidden = live;
  if (!live) status.textContent = state ? 'No data from X-Plane' : 'Connecting to X-Plane…';
  if (!state) return;
  const s = state, eng = names(s.count);
  const key = JSON.stringify([units.temp, units.fuel, s.count, s.cylinders, shownGauges(s).map(g => g.k), s.limits, s.engines.map(e => e.egtCyl.length)]);
  if (key !== layout) { layout = key; build(s); }
  // Gauges. Flow and fuel pressure scales follow the highest value seen, so a big engine never pins the bar.
  for (const g of shownGauges(s)) {
    const band = s.limits[g.k];
    const seen = Math.max(0, ...s.engines.map(e => num(e[g.k]) ? e[g.k] : 0));
    g.seen = Math.max(g.seen || 0, seen);
    const range = g.range(band || {}, g.seen), drawn = range.join();
    if (g.drawn !== drawn) { g.drawn = drawn; drawScale(g, band, range); }
    s.engines.forEach((e, i) => {
      const bar = $(`[data-g="${g.k}"] [data-e="${i}"]`);
      if (!bar) return;
      const v = e[g.k], level = judge(v, band, e.running);
      bar.className = 'bar ' + (num(v) ? level : 'missing') + (e.running === false ? ' off' : '');
      bar.querySelector('.fill').style.height = num(v) ? `calc(${pct(v, range)}% - 4px)` : '0';
      bar.querySelector('.val').textContent = num(v) ? g.fmt(shown(g, v)) : '--';
    });
  }
  // Cylinders: EGT column on the EGT scale, CHT mark on the CHT scale; the hottest CHT is highlighted.
  if (!$('#cyl').hidden) {
    const egtRange = GAUGES.find(g => g.k === 'egt').range(s.limits.egt || {}), chtRange = GAUGES.find(g => g.k === 'cht').range(s.limits.cht || {});
    s.engines.forEach((e, i) => {
      const card = $(`.cylcard[data-e="${i}"]`);
      if (!card) return;
      const chts = e.chtCyl.map(v => num(v) ? v : -Infinity), peak = chts.indexOf(Math.max(...chts));
      card.querySelectorAll('.cy').forEach((cell, c) => {
        const egt = e.egtCyl[c], cht = e.chtCyl[c];
        cell.className = 'cy ' + judge(cht, s.limits.cht, e.running) + (c === peak && num(cht) ? ' peak' : '');
        cell.querySelector('.egt').style.height = num(egt) ? `calc(${pct(egt, egtRange)}% - 4px)` : '0';
        const mark = cell.querySelector('.chtmark');
        mark.style.display = num(cht) ? '' : 'none';
        mark.style.bottom = `calc(${pct(cht, chtRange)}% - 1px)`;
        cell.querySelector('.e').textContent = num(egt) ? Math.round(units.fromF(egt)) : '--';
        cell.querySelector('.c').textContent = num(cht) ? Math.round(units.fromF(cht)) : '--';
      });
    });
  }
  // Fuel
  const f = s.fuel || {}, tanks = f.tanks || [];
  const list = $('#tanks');
  if (list.children.length !== tanks.length) list.innerHTML = tanks.map(t =>
    `<div class="tank"><b>${t.name}</b><div class="gl"><i></i></div><output>--</output></div>`).join('');
  tanks.forEach((t, i) => {
    const row = list.children[i];
    row.querySelector('b').textContent = t.name;  // a new aircraft may have as many tanks under other names
    const share = num(t.capacity) && t.capacity > 0 ? Math.min(1, t.gal/t.capacity) : null;
    row.classList.toggle('low', share !== null && share < .15);
    row.querySelector('i').style.width = share === null ? '0' : `calc(${share*100}% - 2px)`;
    const q = units.fromGal(t.gal);
    row.querySelector('output').textContent = num(q) ? q.toFixed(q < 100 ? 1 : 0) : '--';
    row.setAttribute('aria-label', `Tank ${t.name}: ${num(q) ? q.toFixed(1) : 'unknown'} ${units.fuel === 'L' ? 'litres' : 'gallons'}`);
  });
  const out = k => $(`[data-f="${k}"]`);
  for (const k of ['remaining', 'used', 'flow']) out(k).textContent = num(f[k]) ? units.fromGal(f[k]).toFixed(1) : '--';
  $('#fuelUnit').textContent = units.fuel === 'L' ? 'litres' : 'US gal';
  $('#flowLabel').textContent = 'TOTAL ' + units.flowUnit().toUpperCase();
  out('minutes').textContent = !num(f.minutes) ? '--:--' : f.minutes >= 6000 ? 'NA' : `${Math.floor(f.minutes/60)}:${String(Math.floor(f.minutes%60)).padStart(2, '0')}`;
  // Electrics and outside air
  const rows = [['BUS', num(s.bus) ? s.bus.toFixed(1)+' V' : '--']];
  s.engines.forEach((e, i) => rows.push([`AMPS${eng[i] ? ' '+eng[i] : ''}`, num(e.amps) ? Math.round(e.amps)+' A' : '--']));
  rows.push(['OAT', num(s.oat) ? Math.round(s.oat)+'°C' : '--']);  // OAT always in °C
  const elec = $('#elec');
  if (elec.children.length !== rows.length) elec.innerHTML = rows.map(() => '<div class="row"><span></span><output></output></div>').join('');
  rows.forEach(([label, value], i) => { elec.children[i].firstChild.textContent = label; elec.children[i].lastChild.textContent = value; });
}

addEventListener('resize', () => { if (state) $('#gauges').style.setProperty('--cols', columns(shownGauges(state).length)); });
connection.onclick = () => {
  $('#helpStatus').textContent = !state ? 'Waiting for data from X-Plane.'
    : `${state.count === 1 ? 'Single engine' : state.count+' engines'}${state.cylinders ? ', '+state.cylinders+' cylinders each' : ''}${state.turbo ? ', turbocharged' : ''}. Read only.`;
  $('#help').showModal();
};
units.onChange(() => { layout = ''; render(); });
setInterval(render, 1000);
poll();
