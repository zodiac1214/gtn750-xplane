// The GTN 750 in the X-Plane cockpit (plugin/src/unit.cpp). The plugin opens the GTN page as /in-sim in X-Plane's own browser,
// 840 x 808 GTN pixels for the whole unit: the screen part of it is drawn on the 3D unit, all of it is the pop-up.
// This file scales the page to that size and gives it the unit's bezel: HOME, Direct-To, the volume knob and the two right
// knobs, worked from the pop-up here and from the 3D cockpit through gtnBezel(). Tablets and phones never run it.
if (inSim) (() => {
  const root = document.documentElement, main = document.querySelector('main'), bezel = document.querySelector('.bezel');
  function fit() {
    panelScale = innerWidth / 840;  // drawMap() and drawTraffic() draw sharper, not smaller
    main.style.transform = 'scale(' + panelScale + ')';
    drawMap(); drawTraffic();
  }
  addEventListener('resize', fit); fit();

  // ---- What the knobs do
  // The right knobs tune COM standby, or NAV after a push, unless a name is being typed.
  let radio = 'com1';
  const bands = {com1: {low: 118, high: 136, step: 25}, nav1: {low: 108, high: 117, step: 50}};
  const legend = document.createElement('div');
  legend.id = 'knobLegend'; el('softkeys').append(legend);
  function aim(next) {
    radio = next;
    const nav = radio === 'nav1';
    root.classList.toggle('navKnob', nav);
    legend.textContent = nav ? 'Nav Freq – Psh Com' : 'Com Freq – Psh Nav';
  }
  aim('com1');

  // A turning knob shows its new value at once and sends the newest one, like the autopilot dials (attachDial in cockpit.js).
  const dials = {};
  async function dial(key, value) {
    const d = dials[key] ??= {};
    d.value = value;
    const hold = ms => {dialEdits[key] = {value: d.value, until: performance.now() + ms};};
    hold(1500); displayCockpit();
    if (d.busy) return;
    d.busy = true;
    try {
      while (d.sent !== d.value) {const v = d.value; await sendControl(key, v); d.sent = v;}
      hold(900); el('feedback').textContent = '';
    } catch (e) {el('feedback').textContent = e.message; delete dialEdits[key];}
    finally {d.busy = false; delete d.sent;}
  }
  const live = () => {if (aircraft && paired) return true; operate(() => {}); return false;};  // operate() says why not

  function tune(part, step) {
    if (!live()) return;
    const {low, high, step: channel} = bands[radio], key = radio + '_standby_khz', now = Math.round(shownTarget(key));
    let mhz = Math.floor(now / 1000), khz = now % 1000;
    if (part === 'outer') {const n = high - low + 1; mhz = low + (((mhz - low + step) % n) + n) % n;}
    else khz = ((step > 0 ? Math.floor(khz / channel) : Math.ceil(khz / channel)) * channel + step * channel + 1000) % 1000;
    const next = mhz * 1000 + khz;
    if (radioPages[page] === radio) {radioState = {fresh: true, value: formatMHz(next, radio)}; render();}
    dial(key, next);
  }
  // On the letter keypad the small knob changes the last character; the large one adds or removes one.
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  function spell(pad, part, step) {
    const text = pad.querySelector('input').value, last = letters.indexOf(text.slice(-1));
    const press = c => [...pad.querySelectorAll('.keys button')].find(b => b.textContent === c)?.click();
    if (part === 'outer' && step < 0) return pad.querySelector('.back').click();
    if (part === 'outer' || !text) return press('A');
    pad.querySelector('.back').click();
    press(letters[(last + step + letters.length) % letters.length]);
  }
  const letterPad = () => document.querySelector('#screen:not(.found) .pad:not(.num)');

  let volumeTimer;
  function showVolume(text) {
    const win = document.querySelector('[data-active="' + radio + '"]');
    let n = win.querySelector('.volume');
    if (!n) {n = document.createElement('em'); n.className = 'volume'; win.append(n);}
    for (const other of document.querySelectorAll('em.volume')) if (other !== n) other.textContent = '';
    n.textContent = text;
    clearTimeout(volumeTimer); volumeTimer = setTimeout(() => {n.textContent = '';}, 2500);
  }
  function volume(step) {
    if (!live()) return;
    const key = radio + '_volume', edit = dialEdits[key];
    const now = edit && performance.now() < edit.until ? edit.value : Math.round(aircraft[key] * 100);
    const next = Math.max(0, Math.min(100, now + 5 * step));
    showVolume('VOL ' + next + '%'); dial(key, next);
  }
  function volumePush() {
    if (!live()) return;
    if (radio === 'com1') return showVolume('AUTO SQ');  // X-Plane's COM radios have no squelch to open
    const on = !aircraft.listen_nav1;
    operate(() => sendControl('listen_nav1', on ? 1 : 0)).then(() => showVolume(on ? 'ID ON' : 'ID OFF'));
  }

  let holdTimer, transferred;
  const actions = {
    home: {down: () => el('home').dispatchEvent(new PointerEvent('pointerdown')), up: () => {el('home').dispatchEvent(new PointerEvent('pointerup')); el('home').click();}},
    dto: {up: () => el('dto').click()},
    volume: {up: volumePush, turn: volume},
    outer: {turn: step => {const pad = letterPad(); if (pad) spell(pad, 'outer', step); else tune('outer', step);}},
    inner: {
      turn: step => {const pad = letterPad(); if (pad) spell(pad, 'inner', step); else tune('inner', step);},
      down: () => {transferred = false; holdTimer = setTimeout(() => {transferred = true; if (live()) operate(() => sendControl('swap_' + radio));}, 700);},
      up: () => {
        clearTimeout(holdTimer);
        if (transferred) return;
        if (letterPad()) {if (!el('pageKey').disabled) el('pageKey').click();}
        else aim(radio === 'com1' ? 'nav1' : 'com1');
      }
    }
  };

  // ---- The bezel of the pop-up
  const face = {home: el('home'), dto: el('dto')}, angle = {};
  function show(part, event, step) {
    if (event === 'turn') {
      angle[part] = (angle[part] || 0) + 15 * step;
      face[part].firstChild.style.transform = 'rotate(' + angle[part] + 'deg)';
    } else face[part].classList.toggle('pressed', event === 'down');
  }
  function act(part, event, step = 0) {
    if (!face[part]) return;
    show(part, event, step);
    actions[part][event]?.(step);
  }
  window.gtnBezel = act;  // from the 3D cockpit: gtnBezel('inner', 'turn', -1), gtnBezel('home', 'down')
  // The 3D unit moves along with the pop-up.
  const tell = (part, event, step = 0) => window.xplane?.gtnBezel?.({part, event, step});
  const worked = (part, event, step) => {act(part, event, step); tell(part, event, step);};

  for (const part of ['home', 'dto']) {  // these two keep the page's own handlers
    const key = face[part];
    key.addEventListener('pointerdown', e => {if (!e.isTrusted) return; key.setPointerCapture(e.pointerId); show(part, 'down'); tell(part, 'down');});
    for (const end of ['pointerup', 'pointercancel']) key.addEventListener(end, e => {if (!e.isTrusted) return; show(part, 'up'); tell(part, 'up');});
  }
  // The middle of a knob pushes it; its left and right rim turn it, and so does the mouse wheel.
  for (const [part, label, pushes] of [['volume', 'Volume knob', true], ['outer', 'Large right knob', false], ['inner', 'Small right knob', true]]) {
    const knob = face[part] = document.createElement('div');
    knob.className = 'knob ' + part; knob.setAttribute('role', 'button'); knob.setAttribute('aria-label', label);
    knob.append(document.createElement('i')); bezel.append(knob);
    let pushed = false, repeat;
    const stop = () => {clearTimeout(repeat); if (pushed) {pushed = false; worked(part, 'up');}};
    knob.addEventListener('pointerdown', e => {
      if (e.button) return;
      e.preventDefault(); knob.setPointerCapture(e.pointerId);
      const box = knob.getBoundingClientRect(), x = e.clientX - box.left - box.width / 2, y = e.clientY - box.top - box.height / 2;
      if (pushes && Math.hypot(x, y) < box.width * .26) {pushed = true; return worked(part, 'down');}
      const step = x < 0 ? -1 : 1;
      const turn = wait => {worked(part, 'turn', step); repeat = setTimeout(turn, wait, 70);};
      turn(450);
    });
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) knob.addEventListener(end, stop);
    let travel = 0;
    knob.addEventListener('wheel', e => {
      e.preventDefault();
      travel += e.deltaY;
      if (Math.abs(travel) < 20) return;
      worked(part, 'turn', travel < 0 ? 1 : -1); travel = 0;
    }, {passive: false});
  }
  addEventListener('contextmenu', e => e.preventDefault());

  // The aircraft's electrical bus: a dark screen without it, and the Home page when it comes back.
  window.gtnPower = on => {
    if (on && root.classList.contains('unpowered')) {historyStack = []; page = 'Home'; render();}
    root.classList.toggle('unpowered', !on);
  };
})();
